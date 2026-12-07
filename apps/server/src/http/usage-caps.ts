/** Any client's daily cap, for the usage views: a configured one's from the settings, a person's from their account. */

import type { Context } from "hono";
import { accountsFor } from "../accounts/accounts.js";
import { personByClient } from "../accounts/people.js";
import { capFor } from "../budget.js";
import { isPersonName } from "../clients.js";
import type { AppEnv } from "./context.js";

export function usageCaps(c: Context<AppEnv>): (name: string) => Promise<number | undefined> {
  const config = c.get("config");
  return async (name) => {
    if (!isPersonName(name)) return capFor(name, config.DAILY_BUDGET_USD, config.CLIENT_DAILY_BUDGETS_USD);
    const client = c.get("client");
    if (client?.person && client.name === name) return client.person.capUsd;
    const accounts = accountsFor(c.env, config);
    return accounts && (await personByClient(accounts.db, name, config))?.capUsd;
  };
}
