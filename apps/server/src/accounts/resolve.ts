/** The client a signed-in person's credential runs as: an API key anywhere, an OAuth access token on /mcp only. */

import type { Client } from "../clients.js";
import type { ServerEnv } from "../env.js";
import type { Accounts } from "./accounts.js";
import { ACCESS_TOKEN_PREFIX, mcpResource } from "./config.js";
import { KEY_PREFIX, personOfKey } from "./keys.js";
import { clientOfPerson, markSeen, type Person } from "./people.js";
import { personOfToken } from "./tokens.js";

const MAX_CREDENTIAL_CHARS = 200;
const MAX_LABEL_CHARS = 40;

/** An app's name as a usage label: "Claude Code" is claude-code. */
export function appLabel(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, MAX_LABEL_CHARS).replace(/-+$/, "") || "app";
}

export interface Resolved {
  client: Client;
  /** The person, when this is the first time they are seen. */
  newcomer?: Person;
  /** Bookkeeping (last used, last seen) for after the response. */
  after: () => Promise<void>;
}

/** Undefined: nobody's, expired, revoked, or a blocked person's. */
export async function resolvePerson(accounts: Accounts, config: ServerEnv, credential: string | undefined, isMcp: boolean): Promise<Resolved | undefined> {
  if (!credential || credential.length > MAX_CREDENTIAL_CHARS) return undefined;
  const { db } = accounts;
  if (credential.startsWith(KEY_PREFIX)) {
    const found = await personOfKey(db, credential, config);
    if (!found || found.person.blocked) return undefined;
    return { client: clientOfPerson(found.person, found.label), after: async () => void (await Promise.all([found.used(), markSeen(db, found.person)])) };
  }
  if (isMcp && credential.startsWith(ACCESS_TOKEN_PREFIX)) {
    const found = await personOfToken(db, credential, mcpResource(accounts.config.siteUrl), config);
    if (!found || found.person.blocked) return undefined;
    return { client: clientOfPerson(found.person, appLabel(found.app)), ...(found.isNew ? { newcomer: found.person } : {}), after: () => markSeen(db, found.person) };
  }
  return undefined;
}
