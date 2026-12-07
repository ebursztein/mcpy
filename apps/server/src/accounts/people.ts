/**
 * Signed-in people: what each may do (role, tools, daily cap) and the Client
 * a request of theirs runs as. A person is created the first time they are
 * seen, with the user role, its tools and the default cap.
 */

import { z } from "zod";
import { ClientRole, ClientRoleSchema, ClientToolSchema, type Client, type ClientTool } from "../clients.js";
import type { ServerEnv } from "../env.js";
import { randomId } from "./hash.js";

export type PeopleConfig = Pick<ServerEnv, "ADMIN_ACCOUNTS" | "USER_TOOLS" | "ADMIN_TOOLS" | "PERSON_DAILY_BUDGET_USD">;

/** A person's client name; MCPY_CLIENTS may not use the form (clients.ts). */
export { isPersonName } from "../clients.js";

const LAST_SEEN_STEP_MS = 3_600_000;

const PersonRowSchema = z.object({
  user_id: z.string(),
  client_name: z.string(),
  role: ClientRoleSchema,
  tools: z.string().nullable(),
  cap_usd: z.number().nullable(),
  blocked: z.number(),
  approved_at: z.number().nullable(),
  created_at: z.number(),
  last_seen_at: z.number(),
  name: z.string(),
  email: z.string(),
  image: z.string().nullable(),
  accounts: z.string().nullable(),
});

export interface Person {
  userId: string;
  clientName: string;
  name: string;
  email: string;
  image?: string;
  /** provider:account-id of each way they sign in. */
  accounts: string[];
  role: ClientRole;
  /** No one signs in as it: an app's own user (split-key.ts), whose owner is the server's. */
  isApp: boolean;
  /** Admin because ADMIN_ACCOUNTS names them: the admin page cannot change that. */
  adminByConfig: boolean;
  /** Set for them alone; undefined: every tool of their role. */
  ownTools?: ClientTool[];
  /** The tools they have; undefined: every one. */
  tools?: ClientTool[];
  /** Set for them alone; undefined: the default. */
  ownCapUsd?: number;
  capUsd: number;
  blocked: boolean;
  /** Until an admin approves them, a person may sign in and nothing else. */
  approved: boolean;
  createdAt: number;
  lastSeenAt: number;
}

/** Every column of a person, to be joined to whatever found them (a session, a key, a token). */
export const PERSON_COLUMNS = `p.user_id, p.client_name, p.role, p.tools, p.cap_usd, p.blocked, p.approved_at, p.created_at, p.last_seen_at, u.name, u.email, u.image,
  (SELECT group_concat(a.providerId || ':' || a.accountId, char(10)) FROM account a WHERE a.userId = p.user_id) AS accounts`;
export const PERSON_JOIN = `person p JOIN "user" u ON u.id = p.user_id`;

/** Tool names this version does not know are dropped: a tool removed later must not lock anyone out. */
export const readTools = (stored: string): ClientTool[] => stored.split("+").flatMap((t) => ClientToolSchema.safeParse(t).data ?? []);

export function toPerson(row: unknown, config: PeopleConfig): Person {
  const r = PersonRowSchema.parse(row);
  const accounts = r.accounts?.split("\n") ?? [];
  const adminByConfig = accounts.some((a) => config.ADMIN_ACCOUNTS.includes(a));
  const role = adminByConfig ? ClientRole.Admin : r.role;
  const allowed = role === ClientRole.Admin ? config.ADMIN_TOOLS : config.USER_TOOLS;
  const own = r.tools === null ? undefined : readTools(r.tools);
  // A person's own list never reaches past their role's, whatever it was when it was set.
  const tools = own ? own.filter((t) => !allowed.length || allowed.includes(t)) : allowed.length ? [...allowed] : undefined;
  return {
    userId: r.user_id,
    clientName: r.client_name,
    name: r.name,
    email: r.email,
    ...(r.image ? { image: r.image } : {}),
    accounts,
    role,
    isApp: accounts.length === 0,
    adminByConfig,
    ...(own ? { ownTools: own } : {}),
    ...(tools ? { tools } : {}),
    ...(r.cap_usd === null ? {} : { ownCapUsd: r.cap_usd }),
    capUsd: r.cap_usd ?? config.PERSON_DAILY_BUDGET_USD,
    blocked: r.blocked === 1,
    approved: role === ClientRole.Admin || r.approved_at !== null,
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at,
  };
}

/** Whether they share the ceiling: a user on the default cap. A cap an admin set is the admin's own decision. */
export const underCeiling = (person: Person): boolean => person.role === ClientRole.User && person.ownCapUsd === undefined;

export interface Through {
  /** The key's label, or the app's name. */
  label: string;
  /** Set for a key; an app acts as its person in full. */
  key?: { id: string; capUsd?: number; admin: boolean; tools?: ClientTool[] };
}

/** The client a person's requests run as, and what they came through (none: the website itself). */
export function clientOfPerson(person: Person, through?: Through): Client {
  const key = through?.key;
  // A key acts as an admin only when it was made for that, and only while its person is one.
  // Its own list never reaches past its person's tools.
  const tools = key?.tools ? key.tools.filter((t) => !person.tools || person.tools.includes(t)) : person.tools;
  const role = key && !key.admin ? ClientRole.User : person.role;
  return {
    name: person.clientName,
    key: "",
    role,
    ...(through ? { label: through.label } : {}),
    ...(tools ? { tools } : {}),
    person: {
      userId: person.userId,
      capUsd: person.capUsd,
      underCeiling: underCeiling(person),
      ownsServer: person.role === ClientRole.Admin,
      ...(person.isApp ? { app: person.name } : {}),
      ...(key ? { key: { id: key.id, ...(key.capUsd === undefined ? {} : { capUsd: key.capUsd }) } } : {}),
    },
  };
}

async function findPerson(db: D1Database, userId: string, config: PeopleConfig): Promise<Person | undefined> {
  const row = await db.prepare(`SELECT ${PERSON_COLUMNS} FROM ${PERSON_JOIN} WHERE p.user_id = ?`).bind(userId).first();
  return row ? toPerson(row, config) : undefined;
}

/** The person signed in as `userId`, created when this is the first time they are seen. */
export async function personOf(db: D1Database, userId: string, config: PeopleConfig, now = Date.now()): Promise<{ person: Person; isNew: boolean }> {
  const known = await findPerson(db, userId, config);
  if (known) return { person: known, isNew: false };
  // Another request may create them first: then the name generated here is not used.
  const added = await db
    .prepare("INSERT OR IGNORE INTO person (user_id, client_name, created_at, last_seen_at) VALUES (?, ?, ?, ?)")
    .bind(userId, `u-${randomId(8)}`, now, now)
    .run();
  const person = await findPerson(db, userId, config);
  if (!person) throw new Error("the signed-in person could not be created");
  return { person, isNew: added.meta.changes > 0 };
}

/** Note that the person was here, at most once an hour. */
export async function markSeen(db: D1Database, person: Person, now = Date.now()): Promise<void> {
  if (now - person.lastSeenAt < LAST_SEEN_STEP_MS) return;
  await db.prepare("UPDATE person SET last_seen_at = ? WHERE user_id = ?").bind(now, person.userId).run();
}

/** People per page of the admin list: each costs a budget read, and a request may make only so many. */
export const PEOPLE_PAGE = 50;

export const PeopleQuerySchema = z.strictObject({
  page: z.number().int().min(1).max(10_000).default(1),
  search: z.string().trim().max(100).optional().describe("Part of a name, email or client name"),
});

/** One page of people: those waiting for approval first, then the last seen. */
export async function listPeople(db: D1Database, config: PeopleConfig, { page, search }: z.output<typeof PeopleQuerySchema>): Promise<{ people: Person[]; total: number }> {
  const like = `%${(search ?? "").replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const where = "WHERE u.name LIKE ?1 ESCAPE '\\' OR u.email LIKE ?1 ESCAPE '\\' OR p.client_name LIKE ?1 ESCAPE '\\'";
  const [rows, count] = await Promise.all([
    db.prepare(`SELECT ${PERSON_COLUMNS} FROM ${PERSON_JOIN} ${where} ORDER BY p.approved_at IS NULL AND p.role = 'user' AND p.blocked = 0 DESC, p.last_seen_at DESC, p.user_id LIMIT ?2 OFFSET ?3`).bind(like, PEOPLE_PAGE, (page - 1) * PEOPLE_PAGE).all(),
    db.prepare(`SELECT COUNT(*) AS n FROM ${PERSON_JOIN} ${where}`).bind(like).first<number>("n"),
  ]);
  return { people: rows.results.map((r) => toPerson(r, config)), total: count ?? 0 };
}

export async function personByClient(db: D1Database, clientName: string, config: PeopleConfig): Promise<Person | undefined> {
  const row = await db.prepare(`SELECT ${PERSON_COLUMNS} FROM ${PERSON_JOIN} WHERE p.client_name = ?`).bind(clientName).first();
  return row ? toPerson(row, config) : undefined;
}

/** What an admin may set for one person; null puts the default back. */
export const PersonChangeSchema = z.strictObject({
  role: ClientRoleSchema.optional(),
  tools: z.array(ClientToolSchema).min(1).nullable().optional(),
  cap_usd: z.number().min(0).max(1_000).nullable().optional(),
  blocked: z.boolean().optional(),
  approved: z.literal(true).optional(),
});
export type PersonChange = z.infer<typeof PersonChangeSchema>;

export async function changePerson(db: D1Database, clientName: string, change: PersonChange, now = Date.now()): Promise<void> {
  const sets: [string, string | number | null][] = [];
  if (change.role !== undefined) sets.push(["role", change.role]);
  if (change.tools !== undefined) sets.push(["tools", change.tools === null ? null : [...new Set(change.tools)].join("+")]);
  if (change.cap_usd !== undefined) sets.push(["cap_usd", change.cap_usd]);
  if (change.approved) sets.push(["approved_at", now]);
  if (change.blocked !== undefined) sets.push(["blocked", change.blocked ? 1 : 0]);
  if (!sets.length) return;
  await db
    .prepare(`UPDATE person SET ${sets.map(([column]) => `${column} = ?`).join(", ")} WHERE client_name = ?`)
    .bind(...sets.map(([, value]) => value), clientName)
    .run();
}
