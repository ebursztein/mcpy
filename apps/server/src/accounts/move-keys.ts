/**
 * Moving the keys in MCPY_CLIENTS into an admin's account: the same key
 * values, so nothing that uses them changes, each under its old cap and with
 * the role and tools it had. The database then answers for them (resolve.ts).
 */

import { capFor } from "../budget.js";
import { ClientRole, configuredClients, type Client } from "../clients.js";
import type { ServerEnv } from "../env.js";
import { hashToken, randomId } from "./hash.js";
import type { Person } from "./people.js";

/** A key's name in the account: the client's, with the key's own label after it. */
export const movedLabel = (client: Client): string => (client.label ? `${client.name}-${client.label}` : client.name).slice(0, 63);

const capOf = (client: Client, config: ServerEnv) => capFor(client.name, config.DAILY_BUDGET_USD, config.CLIENT_DAILY_BUDGETS_USD);

/** A key's first characters, to tell it from others: what is left of it stays unguessable. */
const START_CHARS = 4;

/** The first characters of moved keys the settings still hold, by the key's hash. */
export async function movedStarts(config: ServerEnv): Promise<Map<string, string>> {
  return new Map(await Promise.all(configuredClients(config).map(async (c) => [await hashToken(c.key), c.key.slice(0, START_CHARS)] as const)));
}

export interface ServerKey {
  client: string;
  label: string;
  admin: boolean;
  /** Null: no cap. */
  cap_usd: number | null;
  moved: boolean;
}

/** Every key in MCPY_CLIENTS, and whether an account has it already. Never the key itself. */
export async function serverKeys(db: D1Database, config: ServerEnv): Promise<ServerKey[]> {
  const clients = configuredClients(config);
  const { results } = await db.prepare("SELECT hash FROM api_key WHERE moved = 1").all<{ hash: string }>();
  const moved = new Set(results.map((r) => r.hash));
  return Promise.all(
    clients.map(async (c) => ({ client: c.name, label: movedLabel(c), admin: c.role === ClientRole.Admin, cap_usd: capOf(c, config) ?? null, moved: moved.has(await hashToken(c.key)) })),
  );
}

/** Configured client names with a key no account has yet. */
export const unmovedClients = (keys: readonly ServerKey[]): string[] => [...new Set(keys.filter((k) => !k.moved).map((k) => k.client))];

/**
 * Move every key not moved yet. The person's own cap grows by what the keys
 * could spend, so nothing that worked stops: each key stays under its own cap.
 * Keys of one client shared its cap, so each of them carries it in full.
 */
export async function moveKeys(db: D1Database, person: Person, config: ServerEnv, now = Date.now()): Promise<{ moved: string[] }> {
  const clients = configuredClients(config);
  const { results: own } = await db.prepare("SELECT label, hash FROM api_key WHERE user_id = ?").bind(person.userId).all<{ label: string; hash: string }>();
  const labels = new Set(own.map((k) => k.label));
  const already = new Set((await db.prepare("SELECT hash FROM api_key").all<{ hash: string }>()).results.map((k) => k.hash));
  const inserts: D1PreparedStatement[] = [];
  const moved: string[] = [];
  const caps = new Map<string, number>();
  for (const client of clients) {
    const hash = await hashToken(client.key);
    if (already.has(hash)) continue;
    let label = movedLabel(client);
    for (let i = 2; labels.has(label); i++) label = `${movedLabel(client).slice(0, 60)}-${i}`;
    labels.add(label);
    const cap = capOf(client, config);
    if (cap !== undefined) caps.set(client.name, cap);
    inserts.push(
      db
        .prepare("INSERT INTO api_key (id, user_id, label, hash, start, created_at, cap_usd, admin, tools, moved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)")
        .bind(randomId(16), person.userId, label, hash, client.key.slice(0, START_CHARS), now, cap ?? null, client.role === ClientRole.Admin ? 1 : 0, client.tools?.join("+") ?? null),
    );
    moved.push(label);
  }
  if (!inserts.length) return { moved };
  const raise = [...caps.values()].reduce((sum, cap) => sum + cap, 0);
  // All of it or none: a key in the database without the cap it needs would stop working.
  await db.batch([...inserts, db.prepare("UPDATE person SET cap_usd = ? WHERE user_id = ?").bind(Math.round((person.capUsd + raise) * 100) / 100, person.userId)]);
  return { moved };
}
