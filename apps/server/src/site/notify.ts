/** Telling a person something by email, after the response; a failure is logged, never seen by the admin. */

import { LogLevel } from "mcpy";
import { Attr } from "mcpy/telemetry";
import { sendEmail } from "../accounts/email.js";
import type { Person } from "../accounts/people.js";
import { workerCtx } from "../http/context.js";
import type { SiteContext } from "./context.js";

export const canEmail = (c: SiteContext): boolean => Boolean(c.env.EMAIL && c.get("config").EMAIL_FROM);

/** Whether an email was set on its way. */
export function emailPerson(c: SiteContext, person: Person, message: { subject: string; text: string }): boolean {
  const { EMAIL: binding } = c.env;
  const from = c.get("config").EMAIL_FROM;
  if (!binding || !from) return false;
  const failed = (err: unknown) => c.get("base").log(LogLevel.Error, "email failed", { [Attr.Reason]: err instanceof Error ? err.message : String(err) });
  workerCtx(c).waitUntil(sendEmail(binding, from, person.email, message).catch(failed));
  return true;
}
