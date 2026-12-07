/** The budgets a signed-in person's request is held to, and the one its caller is told about. */

import type { Context } from "hono";
import { keyBudget, personSpendLimit, SIGNED_IN_BUDGET, type Allowance } from "../accounts/spending.js";
import type { CapWatch } from "../budget.js";
import type { Client } from "../clients.js";
import { alertHooks, pagerFor } from "../pager.js";
import type { AppEnv } from "./context.js";

type PersonClient = Client & { person: NonNullable<Client["person"]> };

/** The narrowest budget first: a key's own, then the person's, then the ceiling. */
function allowancesOf(c: Context<AppEnv>, { name, label, person }: PersonClient): Allowance[] {
  const config = c.get("config");
  const watch = (who: string, capUsd: number): { watch?: CapWatch } => {
    const { capWatch } = alertHooks(pagerFor(c.env, config), who, capUsd, config.CAP_WARNING_PERCENT, c.get("telemetry"));
    return capWatch ? { watch: capWatch } : {};
  };
  const ceiling = config.SIGNED_IN_DAILY_BUDGET_USD;
  return [
    // The owner hears of their own keys' and apps' caps (an app of theirs stopping); a person's small cap is no news.
    ...(person.key?.capUsd === undefined ? [] : [{ budget: keyBudget(name, person.key.id), capUsd: person.key.capUsd, ...(person.ownsServer ? watch(label ?? name, person.key.capUsd) : {}) }]),
    { budget: name, capUsd: person.capUsd, ...(person.ownsServer || person.app ? watch(person.app ?? name, person.capUsd) : {}) },
    ...(person.underCeiling ? [{ budget: SIGNED_IN_BUDGET, capUsd: ceiling, ...watch("signed-in people", ceiling) }] : []),
  ];
}

export function personBudget(c: Context<AppEnv>, client: PersonClient) {
  const allowances = allowancesOf(c, client);
  const own = allowances[0]!;
  return { spendLimit: personSpendLimit(c.env.BUDGET, allowances), capUsd: own.capUsd, budget: own.budget };
}

export const isPerson = (client: Client): client is PersonClient => client.person !== undefined;

/** Whose requests share a rate limit: a client's, except that an admin's keys (their apps) each have their own. */
export const rateKey = (client: Client): string => (client.person?.ownsServer && client.person.key ? `${client.name}/${client.person.key.id}` : client.name);

