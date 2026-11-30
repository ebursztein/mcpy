/** The API keys people make for scripts and URL-only agents: shown once, stored hashed, revoked at once. */

import { ErrorCode, McpyError } from "mcpy";
import { z } from "zod";
import { LabelSchema } from "../clients.js";
import { hashToken, randomId, randomToken } from "./hash.js";
import { PERSON_COLUMNS, PERSON_JOIN, toPerson, type PeopleConfig, type Person } from "./people.js";

/** Marks a key as a person's, so MCPY_CLIENTS keys and OAuth tokens never look one up. */
export const KEY_PREFIX = "otk_";
export const MAX_KEYS = 20;
const START_CHARS = KEY_PREFIX.length + 4;
const LAST_USED_STEP_MS = 60_000;

export const NewKeySchema = z.strictObject({ label: LabelSchema });

const KeySchema = z.object({ id: z.string(), label: z.string(), start: z.string(), created_at: z.number(), last_used_at: z.number().nullable() });
export type ApiKey = z.infer<typeof KeySchema>;

export async function listKeys(db: D1Database, userId: string): Promise<ApiKey[]> {
  const { results } = await db.prepare("SELECT id, label, start, created_at, last_used_at FROM api_key WHERE user_id = ? ORDER BY created_at DESC, id").bind(userId).all();
  return results.map((r) => KeySchema.parse(r));
}

/** The new key, readable only here. */
export async function createKey(db: D1Database, userId: string, label: string, now = Date.now()): Promise<{ key: string; id: string }> {
  const key = KEY_PREFIX + randomToken();
  const id = randomId(16);
  // The count and the label are checked by the insert itself, so two requests at once cannot both pass.
  const added = await db
    .prepare(
      `INSERT OR IGNORE INTO api_key (id, user_id, label, hash, start, created_at)
       SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM api_key WHERE user_id = ?) < ?`,
    )
    .bind(id, userId, label, await hashToken(key), key.slice(0, START_CHARS), now, userId, MAX_KEYS)
    .run();
  if (added.meta.changes > 0) return { key, id };
  const keys = await listKeys(db, userId);
  throw new McpyError(ErrorCode.InvalidInput, keys.some((k) => k.label === label) ? `you already have a key named ${label}` : `at most ${MAX_KEYS} keys: revoke one first`);
}

export async function revokeKey(db: D1Database, userId: string, id: string): Promise<void> {
  const gone = await db.prepare("DELETE FROM api_key WHERE id = ? AND user_id = ?").bind(id, userId).run();
  if (gone.meta.changes === 0) throw new McpyError(ErrorCode.NotFound, "no such key");
}

const FoundKeySchema = z.object({ key_id: z.string(), label: z.string(), last_used_at: z.number().nullable() });

/** Whose key it is, when anyone's. `used` notes that it was used: run it after the response. */
export async function personOfKey(db: D1Database, key: string, config: PeopleConfig, now = Date.now()): Promise<{ person: Person; label: string; used: () => Promise<void> } | undefined> {
  const row = await db
    .prepare(`SELECT k.id AS key_id, k.label, k.last_used_at, ${PERSON_COLUMNS} FROM ${PERSON_JOIN} JOIN api_key k ON k.user_id = p.user_id WHERE k.hash = ?`)
    .bind(await hashToken(key))
    .first();
  if (!row) return undefined;
  const found = FoundKeySchema.parse(row);
  return {
    person: toPerson(row, config),
    label: found.label,
    used: async () => {
      if (found.last_used_at !== null && now - found.last_used_at < LAST_USED_STEP_MS) return;
      await db.prepare("UPDATE api_key SET last_used_at = ? WHERE id = ?").bind(now, found.key_id).run();
    },
  };
}
