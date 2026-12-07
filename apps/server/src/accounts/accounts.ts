/** A deployment's accounts: the database, and Better Auth when a request needs it. */

import type { Env, ServerEnv } from "../env.js";
import { APPLE_SECRET_TTL_SECONDS } from "./apple.js";
import type { Auth } from "./auth.js";
import { accountsConfig, type AccountsConfig } from "./config.js";

export interface Accounts {
  db: D1Database;
  config: AccountsConfig;
  /** Loaded on the first sign-in request of the isolate: tool calls never pay for it. */
  auth(): Promise<Auth>;
}

/** Apple's signed secret is renewed well before it expires. */
const AUTH_MAX_AGE_MS = (APPLE_SECRET_TTL_SECONDS * 1_000) / 2;

const ready = new WeakMap<object, { auth: Auth; madeAt: number }>();

async function authFor(env: Env, db: D1Database, config: AccountsConfig): Promise<Auth> {
  const held = ready.get(env);
  if (held && Date.now() - held.madeAt < AUTH_MAX_AGE_MS) return held.auth;
  const { createAuth } = await import("./auth.js");
  const auth = await createAuth(db, config);
  // Kept only once set up: a Worker request may not wait on I/O another request started.
  await auth.$context;
  ready.set(env, { auth, madeAt: Date.now() });
  return auth;
}

/** Undefined when sign-in is not set up (no ACCOUNTS database, SITE_URL or AUTH_SECRET). */
export function accountsFor(env: Env, config: ServerEnv): Accounts | undefined {
  const settings = accountsConfig(config);
  const db = env.ACCOUNTS;
  return settings && db ? { db, config: settings, auth: () => authFor(env, db, settings) } : undefined;
}
