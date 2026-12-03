/**
 * Giving one of an admin's keys a user of its own: an app's calls, spending
 * and history then stand apart from the admin's. The key keeps its value and
 * its tools; its daily limit becomes the user's budget. No one signs in as
 * such a user: it has no account, and an admin manages it on the People page.
 */

import { ErrorCode, McpyError } from "mcpy";
import { z } from "zod";
import type { ServerEnv } from "../env.js";
import { moveSpend, spentToday, type BudgetNamespaceLike } from "../budget.js";
import { moveKeyUsage } from "../usage/api.js";
import { randomId } from "./hash.js";
import type { Person } from "./people.js";
import { keyBudget } from "./spending.js";

/** A name that cannot receive mail (RFC 2606), so no sign-in can ever claim it. */
const emailOf = (clientName: string) => `${clientName}@apps.invalid`;

const KeyRowSchema = z.object({ label: z.string(), cap_usd: z.number().nullable(), admin: z.number(), moved: z.number(), user_id: z.string(), client_name: z.string(), accounts: z.number() });

export interface SplitKey {
  label: string;
  /** The new user's client name. */
  client: string;
}

/**
 * Safe to ask again: a key that already has its own user answers with it, so
 * that what follows (spending, history) can be finished after a failure.
 */
export async function splitKey(db: D1Database, owner: Person, id: string, config: Pick<ServerEnv, "PERSON_DAILY_BUDGET_USD">, now = Date.now()): Promise<SplitKey> {
  const row = await db
    .prepare(
      `SELECT k.label, k.cap_usd, k.admin, k.moved, k.user_id, p.client_name, (SELECT COUNT(*) FROM account a WHERE a.userId = k.user_id) AS accounts
       FROM api_key k JOIN person p ON p.user_id = k.user_id WHERE k.id = ? AND k.revoked_at IS NULL`,
    )
    .bind(id)
    .first();
  const key = row ? KeyRowSchema.parse(row) : undefined;
  if (key && key.accounts === 0) return { label: key.label, client: key.client_name };
  if (!key || key.user_id !== owner.userId) throw new McpyError(ErrorCode.NotFound, "no such key");
  if (key.admin) throw new McpyError(ErrorCode.InvalidInput, "an admin key stays with its admin");
  if (key.cap_usd === null) throw new McpyError(ErrorCode.InvalidInput, "set a daily limit first: it becomes the new user's budget");
  const userId = randomId(32);
  const client = `u-${randomId(8)}`;
  // What a moved key could spend was added to its admin's budget (move-keys.ts): it leaves with the key.
  const left = Math.max(Math.min(owner.capUsd, config.PERSON_DAILY_BUDGET_USD), Math.round((owner.capUsd - key.cap_usd) * 100) / 100);
  const date = new Date(now).toISOString();
  // All of it or none: a key must never be without a person. A key that went elsewhere meanwhile leaves nothing behind.
  const still = "WHERE EXISTS (SELECT 1 FROM api_key WHERE id = ? AND user_id = ? AND revoked_at IS NULL)";
  const [, , , taken] = await db.batch([
    db.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) SELECT ?, ?, ?, 0, ?, ? ${still}`).bind(userId, key.label, emailOf(client), date, date, id, owner.userId),
    db.prepare(`INSERT INTO person (user_id, client_name, cap_usd, approved_at, created_at, last_seen_at) SELECT ?, ?, ?, ?, ?, ? ${still}`).bind(userId, client, key.cap_usd, now, now, now, id, owner.userId),
    ...(key.moved ? [db.prepare(`UPDATE person SET cap_usd = ? WHERE user_id = ? AND EXISTS (SELECT 1 FROM api_key WHERE id = ? AND user_id = ? AND revoked_at IS NULL)`).bind(left, owner.userId, id, owner.userId)] : [db.prepare("SELECT 1")]),
    // Its person's budget is its limit now: one to change, not two.
    db.prepare("UPDATE api_key SET user_id = ?, cap_usd = NULL WHERE id = ? AND user_id = ? AND revoked_at IS NULL").bind(userId, id, owner.userId),
  ]);
  if (!taken?.meta.changes) throw new McpyError(ErrorCode.NotFound, "no such key");
  return { label: key.label, client };
}

/** The bindings the rest of a move needs: today's spending and the call history. */
export interface SplitStores {
  BUDGET?: BudgetNamespaceLike | undefined;
  USAGE?: BudgetNamespaceLike | undefined;
}

/**
 * The whole move, for the website and the admin API alike: the key's user,
 * then today's spending, then its history. Asked again, it finishes what is left.
 */
export async function giveKeyOwnUser(db: D1Database, stores: SplitStores, owner: Person, id: string, config: Pick<ServerEnv, "PERSON_DAILY_BUDGET_USD">): Promise<SplitKey> {
  const split = await splitKey(db, owner, id, config);
  if (stores.BUDGET) {
    const own = keyBudget(owner.clientName, id);
    // Read and given back at once: asked again, there is nothing left to move.
    await moveSpend(stores.BUDGET, await spentToday(stores.BUDGET, own), [own, owner.clientName], split.client);
  }
  if (stores.USAGE) await moveKeyUsage(stores.USAGE, owner.clientName, split.label, split.client);
  return split;
}
