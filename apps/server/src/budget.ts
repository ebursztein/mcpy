/**
 * Daily spending caps per client. Each client's spend for the current UTC
 * day lives in its own Durable Object (one instance per client name), so
 * every Worker isolate sees the same total. Over its cap, a client keeps
 * the cache and the free sources; paid sources are skipped until midnight
 * UTC. Costs are mcpy's per-call estimates, not provider invoices.
 *
 * A configured client's cap is checked before an operation and added to after
 * it: a request already in flight when the cap is crossed still finishes, so a
 * client can overshoot by its concurrent requests' cost. Signed-in people are
 * strangers, so theirs is taken instead (`takeSpend`): each paid attempt is
 * counted before it runs, and nothing overshoots.
 */

import type { SpendCheck } from "mcpy";
import { z } from "zod";

/** Minimal Durable Object types, so this module also runs under Node tests. */
export interface BudgetStorageLike {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
}
export interface BudgetStub {
  fetch(request: Request): Promise<Response>;
}
export interface BudgetNamespaceLike {
  idFromName(name: string): unknown;
  get(id: never): BudgetStub;
}

const BudgetPath = { Spent: "/spent", Add: "/add", Take: "/take", Give: "/give" } as const;
const STATE_KEY = "today";
const ORIGIN = "https://budget.internal";

const DaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const AddSchema = z.object({ day: DaySchema, usd: z.number().positive().max(1_000) });
const TakeSchema = AddSchema.extend({ cap: z.number().min(0) });
/** A take's answer: whether it fit, the totals around it, and whether it is the day's first refusal. */
const TakenSchema = z.object({ taken: z.boolean(), usd: z.number().min(0), before: z.number().min(0), firstRefusal: z.boolean() });
const SpentSchema = z.object({ usd: z.number().min(0) });
/** An add's answer: the new total and the exact total it replaced. */
const AddedSchema = z.object({ usd: z.number().min(0), before: z.number().min(0) });
const StateSchema = z.object({ day: DaySchema, usd: z.number().min(0), refused: z.boolean().optional() });

export const utcDay = (now: Date) => now.toISOString().slice(0, 10);

/** Seconds until the next UTC midnight, when every cap resets. */
export function secondsUntilReset(now: Date): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1_000));
}

/**
 * One client's running total for one day. Only today's total is kept:
 * history is in Analytics Engine. Adds run one at a time (the runtime's
 * input gate already orders them; the queue makes it explicit), so
 * concurrent requests never lose an update.
 */
export class ClientBudget {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly state: { storage: BudgetStorageLike }) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === BudgetPath.Spent) {
      const day = DaySchema.safeParse(url.searchParams.get("day"));
      if (!day.success) return new Response("bad day", { status: 400 });
      return Response.json({ usd: (await this.today(day.data)).usd });
    }
    const body = await request.json().catch(() => undefined);
    if (url.pathname === BudgetPath.Add || url.pathname === BudgetPath.Give) {
      const add = AddSchema.safeParse(body);
      if (!add.success) return new Response("bad body", { status: 400 });
      const { day, usd } = add.data;
      return Response.json(await this.inTurn(() => this.move(day, url.pathname === BudgetPath.Add ? usd : -usd)));
    }
    if (url.pathname === BudgetPath.Take) {
      const take = TakeSchema.safeParse(body);
      if (!take.success) return new Response("bad body", { status: 400 });
      return Response.json(await this.inTurn(() => this.take(take.data)));
    }
    return new Response("not found", { status: 404 });
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = this.queue.then(work);
    this.queue = done.catch(() => undefined);
    return done;
  }

  private async move(day: string, usd: number) {
    const now = await this.today(day);
    const total = Math.max(0, now.usd + usd);
    await this.state.storage.put(STATE_KEY, { ...now, usd: total });
    return { usd: total, before: now.usd };
  }

  private async take({ day, usd, cap }: z.infer<typeof TakeSchema>) {
    const now = await this.today(day);
    // Float sums of the same costs may differ in the last digits: a hair over still fits.
    if (now.usd + usd <= cap + 1e-9) return { taken: true, firstRefusal: false, ...(await this.move(day, usd)) };
    if (!now.refused) await this.state.storage.put(STATE_KEY, { ...now, refused: true });
    return { taken: false, firstRefusal: !now.refused, usd: now.usd, before: now.usd };
  }

  private async today(day: string): Promise<z.infer<typeof StateSchema>> {
    const saved = StateSchema.safeParse(await this.state.storage.get(STATE_KEY));
    return saved.success && saved.data.day === day ? saved.data : { day, usd: 0 };
  }
}

async function ask(stub: BudgetStub, path: string, body?: unknown): Promise<unknown> {
  const init = body === undefined ? undefined : { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } };
  const response = await stub.fetch(new Request(`${ORIGIN}${path}`, init));
  if (!response.ok) throw new Error(`budget object answered HTTP ${response.status}`);
  return response.json();
}

function stubFor(ns: BudgetNamespaceLike, client: string): BudgetStub {
  return ns.get(ns.idFromName(client) as never);
}

/** What `client` has spent today, in estimated USD. */
export function spentToday(ns: BudgetNamespaceLike, client: string, now = new Date()): Promise<number> {
  return ask(stubFor(ns, client), `${BudgetPath.Spent}?day=${utcDay(now)}`).then((body) => SpentSchema.parse(body).usd);
}

/** Hooks for a client's day total passing its warning line and its cap. */
export interface CapWatch {
  /** Fraction of the cap that counts as running low, e.g. 0.8. */
  warnAt: number;
  onCapNear?: (spentUsd: number) => Promise<void>;
  onCapReached?: (spentUsd: number) => Promise<void>;
}

/**
 * The SDK's view of one client's cap. Each hook in `watch` runs once per day:
 * the budget object applies adds one at a time and returns the exact total
 * each one replaced, so only one add crosses a given line. An add that jumps
 * both lines reports only the cap.
 */
export function dailySpendLimit(ns: BudgetNamespaceLike, client: string, capUsd: number, now: () => Date = () => new Date(), watch?: CapWatch): SpendCheck {
  return {
    allows: async () => (await spentToday(ns, client, now())) < capUsd,
    record: async (usd) => {
      const added = AddedSchema.parse(await ask(stubFor(ns, client), BudgetPath.Add, { day: utcDay(now()), usd }));
      if (!watch) return;
      if (crossed(added.before, added.usd, capUsd)) await watch.onCapReached?.(added.usd);
      else if (crossed(added.before, added.usd, capUsd * watch.warnAt)) await watch.onCapNear?.(added.usd);
    },
  };
}

/** Count `usd` against a client's cap for today if it fits; `watch` hears of the warning line and of the day's first refusal. */
export async function takeSpend(ns: BudgetNamespaceLike, client: string, usd: number, capUsd: number, watch?: CapWatch, now = new Date()): Promise<boolean> {
  const answer = TakenSchema.parse(await ask(stubFor(ns, client), BudgetPath.Take, { day: utcDay(now), usd, cap: capUsd }));
  if (answer.firstRefusal) await watch?.onCapReached?.(answer.usd);
  else if (answer.taken && watch && crossed(answer.before, answer.usd, capUsd * watch.warnAt)) await watch.onCapNear?.(answer.usd);
  return answer.taken;
}

/** Give back what a take counted: the attempt it was for does not run. */
export async function giveBack(ns: BudgetNamespaceLike, client: string, usd: number, now = new Date()): Promise<void> {
  await ask(stubFor(ns, client), BudgetPath.Give, { day: utcDay(now), usd });
}

/** Count `usd` of today's spending under other budgets: what `from` counted, `to` counts instead. */
export async function moveSpend(ns: BudgetNamespaceLike, usd: number, from: readonly string[], to: string, now = new Date()): Promise<void> {
  if (usd <= 0) return;
  const body = { day: utcDay(now), usd };
  // Counted first, given back last: a failure between them leaves a budget too full, never too empty.
  await ask(stubFor(ns, to), BudgetPath.Add, body);
  for (const name of from) await ask(stubFor(ns, name), BudgetPath.Give, body);
}

/** Whether the add that moved the day's total from `before` to `after` is the one that reached `line`. */
export const crossed = (before: number, after: number, line: number) => before < line && after >= line;

/** A client's daily cap in USD, or undefined when it has none. */
export function capFor(client: string, defaultCap: number | undefined, overrides: ReadonlyMap<string, number | undefined>): number | undefined {
  return overrides.has(client) ? overrides.get(client) : defaultCap;
}

export interface SpendingRow {
  client: string;
  /** Undefined: no cap. */
  cap_usd?: number;
  spent_usd: number;
}

/** Today's spend for every configured client (admin view). */
export async function spendingReport(
  ns: BudgetNamespaceLike,
  clients: readonly string[],
  defaultCap: number | undefined,
  overrides: ReadonlyMap<string, number | undefined>,
  now = new Date(),
): Promise<{ day: string; resets_in_seconds: number; clients: SpendingRow[] }> {
  const rows = await Promise.all(
    clients.map(async (client) => ({ client, cap_usd: capFor(client, defaultCap, overrides), spent_usd: round(await spentToday(ns, client, now)) })),
  );
  return { day: utcDay(now), resets_in_seconds: secondsUntilReset(now), clients: rows.sort((a, b) => b.spent_usd - a.spent_usd) };
}

const round = (usd: number) => Math.round(usd * 10_000) / 10_000;
