/** What the owner hears about accounts, by Pushover when it is set up. Sent after the response. */

import type { Context } from "hono";
import type { Person } from "../accounts/people.js";
import { pageSafely, PushPriority, type Push } from "../alerts.js";
import { pagerFor } from "../pager.js";
import { workerCtx, type AppEnv } from "./context.js";

export function alertOwner(c: Context<AppEnv>, push: Omit<Push, "priority">): void {
  const pager = pagerFor(c.env, c.get("config"));
  if (pager) workerCtx(c).waitUntil(pageSafely(() => pager.send({ ...push, priority: PushPriority.Normal }), c.get("base")));
}

/** Once per person, wherever they were first seen: on the website, or through an app they signed in to. */
export function alertNewcomer(c: Context<AppEnv>, person: Person): void {
  if (person.approved) return;
  const site = c.get("config").SITE_URL;
  alertOwner(c, {
    title: `Omni Toolkit: ${person.name} wants in`,
    message: `${person.name} <${person.email}> signed in (${person.accounts.join(", ")}) as ${person.clientName} and waits for your approval: ${site}/admin`,
  });
}
