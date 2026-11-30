/** A signed-in person's own pages: their budget, analytics, keys, connected apps and top-up requests. */

import { Hono } from "hono";
import { ErrorCode, McpyError } from "mcpy";
import { createKey, listKeys, NewKeySchema, revokeKey } from "../accounts/keys.js";
import { underCeiling, type Person } from "../accounts/people.js";
import { LEAST_PAID_USD, SIGNED_IN_BUDGET } from "../accounts/spending.js";
import { disconnectApp, listApps } from "../accounts/tokens.js";
import { askTopUp, NewTopUpSchema, topUpsOf } from "../accounts/topups.js";
import { secondsUntilReset, spentToday } from "../budget.js";
import { ALL_TOOLS } from "../clients.js";
import { fromQuery } from "../query.js";
import type { AppEnv } from "../http/context.js";
import { json } from "../rest.js";
import { AnalyticsInputSchema } from "../usage/analytics.js";
import { analyticsOf, usageLogFor, whose } from "../usage/api.js";
import { UsageLogInputSchema } from "../usage/schema.js";
import { alertOwner } from "../http/owner-alerts.js";
import { bodyOf, parsed, usageOf, type SiteContext } from "./context.js";

const ViewSchema = AnalyticsInputSchema.extend({ client: UsageLogInputSchema.shape.client });

async function budgetOf(c: SiteContext, person: Person) {
  const { BUDGET: budget } = c.env;
  const now = new Date();
  const resets = { cap_usd: person.capUsd, resets_in_seconds: secondsUntilReset(now) };
  if (!budget) return { ...resets, spent_usd: 0, paused: true, everyone_paused: true };
  const [spent, everyone] = await Promise.all([spentToday(budget, person.clientName, now), spentToday(budget, SIGNED_IN_BUDGET, now)]);
  return { ...resets, spent_usd: spent, paused: person.capUsd - spent < LEAST_PAID_USD, everyone_paused: underCeiling(person) && c.get("config").SIGNED_IN_DAILY_BUDGET_USD - everyone < LEAST_PAID_USD };
}

export const accountRoutes = new Hono<AppEnv>();

accountRoutes.get("/me", async (c) => {
  const person = c.get("person");
  return json({
    client: person.clientName,
    name: person.name,
    email: person.email,
    ...(person.image ? { image: person.image } : {}),
    accounts: person.accounts.map((a) => a.split(":")[0]),
    role: person.role,
    tools: person.tools ?? ALL_TOOLS,
    budget: await budgetOf(c, person),
    mcp_url: `${c.get("accounts").config.siteUrl}/mcp`,
  });
});

accountRoutes.get("/analytics", async (c) => {
  const { days, client } = parsed(ViewSchema, fromQuery(new URL(c.req.url).searchParams, ViewSchema));
  const usage = usageOf(c);
  return json(await analyticsOf(whose(c.get("client"), client, usage), days, usage.log));
});

accountRoutes.get("/log", async (c) => json(await usageLogFor(c.get("client"), fromQuery(new URL(c.req.url).searchParams, UsageLogInputSchema), usageOf(c))));

accountRoutes.get("/keys", async (c) => json({ keys: await listKeys(c.get("accounts").db, c.get("person").userId) }));
accountRoutes.post("/keys", async (c) => {
  const { label } = await bodyOf(c, NewKeySchema);
  return json(await createKey(c.get("accounts").db, c.get("person").userId, label), 201);
});
accountRoutes.delete("/keys/:id", async (c) => {
  await revokeKey(c.get("accounts").db, c.get("person").userId, c.req.param("id"));
  return json({ ok: true });
});

accountRoutes.get("/apps", async (c) => json({ apps: await listApps(c.get("accounts").db, c.get("person").userId) }));
accountRoutes.delete("/apps/:id", async (c) => {
  await disconnectApp(c.get("accounts").db, c.get("person").userId, c.req.param("id"));
  return json({ ok: true });
});

accountRoutes.get("/topups", async (c) => json({ topups: await topUpsOf(c.get("accounts").db, c.get("person").userId) }));
accountRoutes.post("/topups", async (c) => {
  const person = c.get("person");
  const ask = await bodyOf(c, NewTopUpSchema);
  if (ask.budget_usd <= person.capUsd) throw new McpyError(ErrorCode.InvalidInput, `your daily budget is already $${person.capUsd.toFixed(2)}: ask for more than that`);
  await askTopUp(c.get("accounts").db, person.userId, ask);
  alertOwner(c, {
    title: `Omni Toolkit: ${person.name} asks for $${ask.budget_usd.toFixed(2)} a day`,
    message: `${person.name} <${person.email}> (${person.clientName}) has $${person.capUsd.toFixed(2)} a day and asks for $${ask.budget_usd.toFixed(2)}: ${ask.note}\n${c.get("accounts").config.siteUrl}/admin`,
  });
  return json({ ok: true }, 201);
});
