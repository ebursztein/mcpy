/**
 * The OAuth access tokens MCP clients call /mcp with, and the apps a person
 * has connected. A token works while it is unexpired, unrevoked, for /mcp, and
 * its person's consent to its app still stands: disconnecting stops it at once.
 */

import { z } from "zod";
import { ACCESS_TOKEN_PREFIX, MCP_SCOPE } from "./config.js";
import { hashToken } from "./hash.js";
import { PERSON_COLUMNS, personOf, toPerson, type PeopleConfig, type Person } from "./people.js";

const jsonList = z
  .string()
  .nullable()
  .transform((v) => (v === null ? undefined : z.array(z.string()).parse(JSON.parse(v))));
const FoundTokenSchema = z.object({ token_user: z.string(), app: z.string().nullable(), token_scopes: jsonList, token_resources: jsonList, user_id: z.string().nullable() });

export async function personOfToken(db: D1Database, token: string, resource: string, config: PeopleConfig, now = Date.now()): Promise<{ person: Person; isNew: boolean; app: string } | undefined> {
  const row = await db
    .prepare(
      `SELECT t.userId AS token_user, c.name AS app, t.scopes AS token_scopes, t.resources AS token_resources, ${PERSON_COLUMNS}
       FROM oauthAccessToken t
       JOIN oauthClient c ON c.clientId = t.clientId
       JOIN "user" u ON u.id = t.userId
       LEFT JOIN person p ON p.user_id = t.userId
       WHERE t.token = ? AND t.expiresAt > ? AND t.revoked IS NULL AND COALESCE(c.disabled, 0) = 0
         AND EXISTS (SELECT 1 FROM oauthConsent s WHERE s.clientId = t.clientId AND s.userId = t.userId)`,
    )
    .bind(await hashToken(token.slice(ACCESS_TOKEN_PREFIX.length)), new Date(now).toISOString())
    .first();
  if (!row) return undefined;
  const found = FoundTokenSchema.parse(row);
  if (!found.token_scopes?.includes(MCP_SCOPE)) return undefined;
  // A client that named no resource gets a token for the only one there is.
  if (found.token_resources?.length && !found.token_resources.includes(resource)) return undefined;
  // Their first sign-in may have been the app's: no page of ours has seen them yet.
  const { person, isNew } = found.user_id === null ? await personOf(db, found.token_user, config, now) : { person: toPerson(row, config), isNew: false };
  return { person, isNew, app: found.app ?? "app" };
}

const AppSchema = z.object({ client_id: z.string(), name: z.string().nullable(), connected_at: z.string(), last_token_at: z.string().nullable() });

/** The apps a person has let in, newest first. */
export async function listApps(db: D1Database, userId: string) {
  const { results } = await db
    .prepare(
      `SELECT s.clientId AS client_id, c.name, MIN(s.createdAt) AS connected_at,
         (SELECT MAX(t.createdAt) FROM oauthAccessToken t WHERE t.clientId = s.clientId AND t.userId = s.userId) AS last_token_at
       FROM oauthConsent s JOIN oauthClient c ON c.clientId = s.clientId WHERE s.userId = ? GROUP BY s.clientId ORDER BY connected_at DESC`,
    )
    .bind(userId)
    .all();
  return results.map((r) => AppSchema.parse(r));
}

/** Take back a person's consent and every token it gave. */
export async function disconnectApp(db: D1Database, userId: string, clientId: string): Promise<void> {
  await db.batch(["oauthConsent", "oauthAccessToken", "oauthRefreshToken"].map((table) => db.prepare(`DELETE FROM ${table} WHERE userId = ? AND clientId = ?`).bind(userId, clientId)));
}
