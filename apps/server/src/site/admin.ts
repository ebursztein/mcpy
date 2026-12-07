/** The owner's pages: people, what each may do, and the top-ups they ask for. */

import { Hono } from "hono";
import { ErrorCode, McpyError } from "mcpy";
import { approvedEmail } from "../accounts/email.js";
import { splitKey } from "../accounts/split-key.js";
import { moveKeys, serverKeys, unmovedClients } from "../accounts/move-keys.js";
import { changePerson, listPeople, PEOPLE_PAGE, PeopleQuerySchema, PersonChangeSchema, personByClient, underCeiling, type Person } from "../accounts/people.js";
import { keyBudget, SIGNED_IN_BUDGET } from "../accounts/spending.js";
import { decideTopUp, listTopUps, TopUpDecisionSchema } from "../accounts/topups.js";
import { moveSpend, spentToday } from "../budget.js";
import { ALL_TOOLS, ClientRole, clientNames, configuredClients } from "../clients.js";
import type { AppEnv } from "../http/context.js";
import { fromQuery } from "../query.js";
import { json } from "../rest.js";
import { moveKeyUsage, moveUsage } from "../usage/api.js";
import { emailPerson } from "./notify.js";
import { adminOnly, bodyOf, parsed, usageOf } from "./context.js";

const view = (person: Person, spentUsd: number) => ({
  client: person.clientName,
  name: person.name,
  email: person.email,
  ...(person.image ? { image: person.image } : {}),
  accounts: person.accounts,
  role: person.role,
  is_app: person.isApp,
  admin_by_config: person.adminByConfig,
  own_tools: person.ownTools ?? null,
  own_cap_usd: person.ownCapUsd ?? null,
  cap_usd: person.capUsd,
  spent_usd: spentUsd,
  under_ceiling: underCeiling(person),
  blocked: person.blocked,
  approved: person.approved,
  created_at: person.createdAt,
  last_seen_at: person.lastSeenAt,
});

export const adminRoutes = new Hono<AppEnv>();
adminRoutes.use("*", adminOnly);

adminRoutes.get("/people", async (c) => {
  const config = c.get("config");
  const budget = c.env.BUDGET;
  const spent = async (name: string) => (budget ? spentToday(budget, name) : 0);
  const { people, total } = await listPeople(c.get("accounts").db, config, parsed(PeopleQuerySchema, fromQuery(new URL(c.req.url).searchParams, PeopleQuerySchema)));
  return json({
    people: await Promise.all(people.map(async (p) => view(p, await spent(p.clientName)))),
    total,
    page_size: PEOPLE_PAGE,
    everyone: { spent_usd: await spent(SIGNED_IN_BUDGET), cap_usd: config.SIGNED_IN_DAILY_BUDGET_USD },
    default_cap_usd: config.PERSON_DAILY_BUDGET_USD,
    tools: { [ClientRole.User]: config.USER_TOOLS.length ? config.USER_TOOLS : ALL_TOOLS, [ClientRole.Admin]: config.ADMIN_TOOLS.length ? config.ADMIN_TOOLS : ALL_TOOLS },
    // Clients whose key is still in the settings: their usage can be looked at too.
    configured_clients: unmovedClients(await serverKeys(c.get("accounts").db, config)),
  });
});

adminRoutes.patch("/people/:client", async (c) => {
  const config = c.get("config");
  const { db } = c.get("accounts");
  const client = c.req.param("client");
  const change = await bodyOf(c, PersonChangeSchema);
  const person = await personByClient(db, client, config);
  if (!person) throw new McpyError(ErrorCode.NotFound, `no person named ${client}`);
  // An admin who demotes or blocks themself may leave no one able to undo it.
  if (person.userId === c.get("person").userId && (change.blocked || change.role === ClientRole.User)) throw new McpyError(ErrorCode.InvalidInput, "you cannot block or demote yourself");
  if (person.adminByConfig && (change.blocked || change.role === ClientRole.User)) throw new McpyError(ErrorCode.InvalidInput, "ADMIN_ACCOUNTS makes them an admin: remove them there first");
  // An app's key never acts as an admin: the role would only lift its limits.
  if (person.isApp && change.role === ClientRole.Admin) throw new McpyError(ErrorCode.InvalidInput, "an app cannot be an admin");
  const allowed = (change.role ?? person.role) === ClientRole.Admin ? config.ADMIN_TOOLS : config.USER_TOOLS;
  const outside = change.tools?.filter((t) => allowed.length && !allowed.includes(t)) ?? [];
  if (outside.length) throw new McpyError(ErrorCode.InvalidInput, `their role may not have: ${outside.join(", ")}`);
  await changePerson(db, client, change);
  // Their first approval only: they are told once, with the budget they were given.
  const approved = change.approved && !person.approved ? await personByClient(db, client, config) : undefined;
  return json({ ok: true, emailed: approved ? emailPerson(c, approved, approvedEmail(approved, c.get("accounts").config.siteUrl)) : false });
});

adminRoutes.get("/topups", async (c) => json({ topups: await listTopUps(c.get("accounts").db) }));
adminRoutes.post("/topups/:id", async (c) => {
  await decideTopUp(c.get("accounts").db, c.req.param("id"), await bodyOf(c, TopUpDecisionSchema));
  return json({ ok: true });
});

adminRoutes.get("/server-keys", async (c) => json({ keys: await serverKeys(c.get("accounts").db, c.get("config")) }));
/** Every key in MCPY_CLIENTS, and its history, into the admin's own account. Safe to ask again: it moves what is left. */
adminRoutes.post("/server-keys/move", async (c) => {
  const config = c.get("config");
  const person = c.get("person");
  const result = await moveKeys(c.get("accounts").db, person, config);
  if (c.env.USAGE) for (const name of clientNames(configuredClients(config))) await moveUsage(usageOf(c).log, name, person.clientName);
  return json(result);
});
/** One of the admin's keys into a user of its own, with today's spending and its history. Safe to ask again: it moves what is left. */
adminRoutes.post("/keys/:id/split", async (c) => {
  const owner = c.get("person");
  const id = c.req.param("id");
  const { label, client } = await splitKey(c.get("accounts").db, owner, id, c.get("config"));
  if (c.env.BUDGET) {
    const own = keyBudget(owner.clientName, id);
    // Read and given back at once: asked again, there is nothing left to move.
    await moveSpend(c.env.BUDGET, await spentToday(c.env.BUDGET, own), [own, owner.clientName], client);
  }
  if (c.env.USAGE) await moveKeyUsage(c.env.USAGE, owner.clientName, label, client);
  return json({ label, client });
});
