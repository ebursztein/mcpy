/**
 * People's API keys, for scripts and URL-only agents: shown once, stored
 * hashed, revoked at once. A key acts as its person, under its own cap too
 * when it has one, and as an admin only when it was made for that.
 */

import { ErrorCode, McpyError } from "mcpy";
import { z } from "zod";
import { LabelSchema, type ClientTool } from "../clients.js";
import { hashToken, randomId, randomToken } from "./hash.js";
import { PERSON_COLUMNS, PERSON_JOIN, readTools, toPerson, type PeopleConfig, type Person } from "./people.js";

export const KEY_PREFIX = "otk_";
export const MAX_KEYS = 20;
const START_CHARS = KEY_PREFIX.length + 4;
const LAST_USED_STEP_MS = 60_000;

const capUsd = z.number().min(0).max(1_000).nullable();
export const NewKeySchema = z.strictObject({ label: LabelSchema, cap_usd: capUsd.default(null), admin: z.boolean().default(false) });
export type NewKey = z.output<typeof NewKeySchema>;
export const KeyChangeSchema = z.strictObject({ cap_usd: capUsd });

const flag = z.number().transform((n) => n === 1);
const KeySchema = z.object({ id: z.string(), label: z.string(), start: z.string(), created_at: z.number(), last_used_at: z.number().nullable(), cap_usd: z.number().nullable(), admin: flag });
export type ApiKey = z.output<typeof KeySchema>;

export async function listKeys(db: D1Database, userId: string): Promise<ApiKey[]> {
  const { results } = await db.prepare("SELECT id, label, start, created_at, last_used_at, cap_usd, admin FROM api_key WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC, label").bind(userId).all();
  return results.map((r) => KeySchema.parse(r));
}

/** Give keys moved before their first characters were kept those characters. */
export async function fillStarts(db: D1Database, userId: string, starts: ReadonlyMap<string, string>): Promise<void> {
  const { results } = await db.prepare("SELECT id, hash FROM api_key WHERE user_id = ? AND start = ''").bind(userId).all<{ id: string; hash: string }>();
  const updates = results.flatMap(({ id, hash }) => (starts.has(hash) ? [db.prepare("UPDATE api_key SET start = ? WHERE id = ?").bind(starts.get(hash), id)] : []));
  if (updates.length) await db.batch(updates);
}

/** The new key, readable only here. */
export async function createKey(db: D1Database, userId: string, key: NewKey, now = Date.now()): Promise<{ key: string; id: string }> {
  const secret = KEY_PREFIX + randomToken();
  const id = randomId(16);
  // The count and the label are checked by the insert itself, so two requests at once cannot both pass.
  const added = await db
    .prepare(
      `INSERT OR IGNORE INTO api_key (id, user_id, label, hash, start, created_at, cap_usd, admin)
       SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM api_key WHERE user_id = ? AND moved = 0) < ?`,
    )
    .bind(id, userId, key.label, await hashToken(secret), secret.slice(0, START_CHARS), now, key.cap_usd, key.admin ? 1 : 0, userId, MAX_KEYS)
    .run();
  if (added.meta.changes > 0) return { key: secret, id };
  const keys = await listKeys(db, userId);
  throw new McpyError(ErrorCode.InvalidInput, keys.some((k) => k.label === key.label) ? `you already have a key named ${key.label}` : `at most ${MAX_KEYS} keys: revoke one first`);
}

const orNotFound = (result: D1Result) => {
  if (result.meta.changes === 0) throw new McpyError(ErrorCode.NotFound, "no such key");
};

export async function changeKey(db: D1Database, userId: string, id: string, change: z.output<typeof KeyChangeSchema>): Promise<void> {
  orNotFound(await db.prepare("UPDATE api_key SET cap_usd = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL").bind(change.cap_usd, id, userId).run());
}

/** Revoked at once. A moved key's row is kept, under a name that frees its label: see the migration. */
export async function revokeKey(db: D1Database, userId: string, id: string, now = Date.now()): Promise<void> {
  const [kept, gone] = await db.batch([
    db.prepare("UPDATE api_key SET revoked_at = ?, label = label || '~' || id WHERE id = ? AND user_id = ? AND moved = 1 AND revoked_at IS NULL").bind(now, id, userId),
    db.prepare("DELETE FROM api_key WHERE id = ? AND user_id = ? AND moved = 0").bind(id, userId),
  ]);
  if (!kept!.meta.changes) orNotFound(gone!);
}

const FoundKeySchema = z.object({ key_id: z.string(), label: z.string(), last_used_at: z.number().nullable(), key_cap_usd: z.number().nullable(), key_admin: flag, key_tools: z.string().nullable(), revoked_at: z.number().nullable() });

export interface FoundKey {
  person: Person;
  id: string;
  label: string;
  capUsd?: number;
  admin: boolean;
  tools?: ClientTool[];
  revoked: boolean;
  /** Notes that it was used: run it after the response. */
  used: () => Promise<void>;
}

/** Whose key it is, when anyone's. */
export async function personOfKey(db: D1Database, key: string, config: PeopleConfig, now = Date.now()): Promise<FoundKey | undefined> {
  const row = await db
    .prepare(
      `SELECT k.id AS key_id, k.label, k.last_used_at, k.cap_usd AS key_cap_usd, k.admin AS key_admin, k.tools AS key_tools, k.revoked_at, ${PERSON_COLUMNS}
       FROM ${PERSON_JOIN} JOIN api_key k ON k.user_id = p.user_id WHERE k.hash = ?`,
    )
    .bind(await hashToken(key))
    .first();
  if (!row) return undefined;
  const found = FoundKeySchema.parse(row);
  return {
    person: toPerson(row, config),
    id: found.key_id,
    label: found.label,
    ...(found.key_cap_usd === null ? {} : { capUsd: found.key_cap_usd }),
    admin: found.key_admin,
    ...(found.key_tools === null ? {} : { tools: readTools(found.key_tools) }),
    revoked: found.revoked_at !== null,
    used: async () => {
      if (found.last_used_at !== null && now - found.last_used_at < LAST_USED_STEP_MS) return;
      await db.prepare("UPDATE api_key SET last_used_at = ? WHERE id = ?").bind(now, found.key_id).run();
    },
  };
}
