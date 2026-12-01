/** The client a signed-in person's credential runs as: an API key anywhere, an OAuth access token on /mcp only. */

import { enumOf } from "mcpy";
import type { Client } from "../clients.js";
import type { ServerEnv } from "../env.js";
import type { Accounts } from "./accounts.js";
import { ACCESS_TOKEN_PREFIX, mcpResource } from "./config.js";
import { personOfKey } from "./keys.js";
import { clientOfPerson, markSeen, type Person } from "./people.js";
import { personOfToken } from "./tokens.js";

const MAX_CREDENTIAL_CHARS = 200;
const MAX_LABEL_CHARS = 40;

/** An app's name as a usage label: "Claude Code" is claude-code. */
export function appLabel(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, MAX_LABEL_CHARS).replace(/-+$/, "") || "app";
}

const standing = enumOf({
  /** May call the tools. */
  Good: "good",
  /** Signed in, and waiting for an admin's approval. */
  Waiting: "waiting",
  /** Blocked, or the key was revoked: refused like an unknown key, and looked up nowhere else. */
  Refused: "refused",
} as const);
export const Standing = standing.values;
export type Standing = (typeof Standing)[keyof typeof Standing];

export interface Resolved {
  standing: Standing;
  client: Client;
  /** The person, when this is the first time they are seen. */
  newcomer?: Person;
  /** Bookkeeping (last used, last seen) for after the response. */
  after: () => Promise<void>;
}

const standingOf = (person: Person): Standing => (person.blocked ? Standing.Refused : person.approved ? Standing.Good : Standing.Waiting);

/** Undefined: no account's key, and no valid token. */
export async function resolvePerson(accounts: Accounts, config: ServerEnv, credential: string | undefined, isMcp: boolean): Promise<Resolved | undefined> {
  if (!credential || credential.length > MAX_CREDENTIAL_CHARS) return undefined;
  const { db } = accounts;
  if (credential.startsWith(ACCESS_TOKEN_PREFIX)) {
    const found = isMcp ? await personOfToken(db, credential, mcpResource(accounts.config.siteUrl), config) : undefined;
    if (!found) return undefined;
    return { standing: standingOf(found.person), client: clientOfPerson(found.person, { label: appLabel(found.app) }), ...(found.isNew ? { newcomer: found.person } : {}), after: () => markSeen(db, found.person) };
  }
  // Any other key: one made here, or one moved here from MCPY_CLIENTS.
  const found = await personOfKey(db, credential, config);
  if (!found) return undefined;
  const { id, capUsd, admin, tools } = found;
  return {
    standing: found.revoked ? Standing.Refused : standingOf(found.person),
    client: clientOfPerson(found.person, { label: found.label, key: { id, admin, ...(capUsd === undefined ? {} : { capUsd }), ...(tools ? { tools } : {}) } }),
    after: async () => void (await Promise.all([found.used(), markSeen(db, found.person)])),
  };
}
