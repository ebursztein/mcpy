/** Requests for a bigger daily budget: one open per person, decided by an admin. */

import { ErrorCode, McpyError } from "mcpy";
import { z } from "zod";
import { randomId } from "./hash.js";

const topUpStatus = z.enum(["pending", "approved", "refused"]);
export const TopUpStatus = topUpStatus.enum;
export const TopUpStatusSchema = topUpStatus;
export type TopUpStatus = z.infer<typeof TopUpStatusSchema>;

export const MAX_TOP_UP_USD = 100;

export const NewTopUpSchema = z.strictObject({
  budget_usd: z.number().positive().max(MAX_TOP_UP_USD),
  note: z.string().trim().min(1).max(500),
});
/** An approval may set another budget than the one asked for. */
export const TopUpDecisionSchema = z.strictObject({
  status: z.enum([TopUpStatus.approved, TopUpStatus.refused]),
  budget_usd: z.number().positive().max(1_000).optional(),
});

const TopUpSchema = z.object({
  id: z.string(),
  client: z.string(),
  budget_usd: z.number(),
  note: z.string(),
  status: TopUpStatusSchema,
  created_at: z.number(),
  decided_at: z.number().nullable(),
});
export type TopUp = z.infer<typeof TopUpSchema>;

const SELECT = "SELECT t.id, p.client_name AS client, t.budget_usd, t.note, t.status, t.created_at, t.decided_at FROM top_up t JOIN person p ON p.user_id = t.user_id";

export async function askTopUp(db: D1Database, userId: string, ask: z.infer<typeof NewTopUpSchema>, now = Date.now()): Promise<void> {
  const added = await db
    .prepare("INSERT OR IGNORE INTO top_up (id, user_id, budget_usd, note, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(randomId(16), userId, ask.budget_usd, ask.note, now)
    .run();
  if (added.meta.changes === 0) throw new McpyError(ErrorCode.InvalidInput, "you already have a request waiting for an answer");
}

/** A person's requests, newest first. */
export async function topUpsOf(db: D1Database, userId: string): Promise<TopUp[]> {
  const { results } = await db.prepare(`${SELECT} WHERE t.user_id = ? ORDER BY t.created_at DESC LIMIT 20`).bind(userId).all();
  return results.map((r) => TopUpSchema.parse(r));
}

/** Everyone's requests: the open ones first, then the newest. */
export async function listTopUps(db: D1Database): Promise<TopUp[]> {
  const { results } = await db.prepare(`${SELECT} ORDER BY t.status = 'pending' DESC, t.created_at DESC LIMIT 100`).all();
  return results.map((r) => TopUpSchema.parse(r));
}

/** Decide an open request; approving one sets the person's cap in the same transaction. */
export async function decideTopUp(db: D1Database, id: string, decision: z.infer<typeof TopUpDecisionSchema>, now = Date.now()): Promise<void> {
  const approve = decision.status === TopUpStatus.approved;
  const raise = db
    .prepare("UPDATE person SET cap_usd = COALESCE(?, (SELECT budget_usd FROM top_up WHERE id = ?)) WHERE user_id = (SELECT user_id FROM top_up WHERE id = ? AND status = 'pending')")
    .bind(decision.budget_usd ?? null, id, id);
  const close = db.prepare("UPDATE top_up SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending'").bind(decision.status, now, id);
  const done = await db.batch(approve ? [raise, close] : [close]);
  if (done.at(-1)?.meta.changes === 0) throw new McpyError(ErrorCode.NotFound, "no open request with this id");
}
