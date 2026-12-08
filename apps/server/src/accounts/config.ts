/**
 * Settings for signed-in people. Sign-in is on when the ACCOUNTS database,
 * SITE_URL and AUTH_SECRET are all set; a deployment without them serves the
 * keys in MCPY_CLIENTS only. A provider is offered when its credentials are set.
 */

import { z } from "zod";
import { csv, secret, usd } from "../env-vars.js";

const signInProvider = z.enum(["github", "google", "apple"]);
export const SignInProvider = signInProvider.enum;
export const SignInProviderSchema = signInProvider;
export type SignInProvider = z.infer<typeof SignInProviderSchema>;

/** What a person without a cap of their own may spend a day, and what all of them may spend together. */
const PERSON_DAILY_BUDGET_USD = 0.25;
const SIGNED_IN_DAILY_BUDGET_USD = 5;
/**
 * What each of their calls costs before any paid source runs, cache hits and free sources included:
 * the Worker, storage and log behind every call. A few times Cloudflare's own cost of a call.
 */
const PERSON_CALL_FEE_USD = 0.00001;

export const AccountsVars = {
  /** The website's origin, e.g. https://omnitoolkit.app: where people sign in and MCP clients connect. */
  SITE_URL: z
    .url({ protocol: /^https?$/ })
    .refine((v) => new URL(v).pathname === "/" && !new URL(v).search, "must be an origin, e.g. https://omnitoolkit.app")
    .transform((v) => new URL(v).origin)
    .optional(),
  /** Signs session cookies and encrypts stored secrets. `openssl rand -base64 32`. */
  AUTH_SECRET: z.string().min(32).optional(),
  GITHUB_CLIENT_ID: secret,
  GITHUB_CLIENT_SECRET: secret,
  GOOGLE_CLIENT_ID: secret,
  GOOGLE_CLIENT_SECRET: secret,
  /** Sign in with Apple: the Services ID, and the key its client secret is signed with (the .p8 file's text). */
  APPLE_SERVICES_ID: secret,
  APPLE_TEAM_ID: secret,
  APPLE_KEY_ID: secret,
  APPLE_PRIVATE_KEY: secret,
  /** Accounts that are admins, as provider:account-id (github:12345). The id is the provider's, never an email. */
  ADMIN_ACCOUNTS: csv(z.string().regex(/^(github|google|apple):.+$/, "must be provider:account-id, e.g. github:12345")),
  /** The address people's emails come from, e.g. hello@omnitoolkit.app; its domain must be enabled for sending. */
  EMAIL_FROM: z.email().optional(),
  PERSON_DAILY_BUDGET_USD: usd.default(PERSON_DAILY_BUDGET_USD),
  SIGNED_IN_DAILY_BUDGET_USD: usd.default(SIGNED_IN_DAILY_BUDGET_USD),
  /** Counted against a person's budget for every call they make; admins pay none. 0 turns it off. */
  PERSON_CALL_FEE_USD: usd.default(PERSON_CALL_FEE_USD),
};

const AccountsEnvSchema = z.object(AccountsVars);
export type AccountsEnv = z.infer<typeof AccountsEnvSchema>;

/** The settings sign-in needs, all present. */
export interface AccountsConfig {
  siteUrl: string;
  secret: string;
  env: AccountsEnv;
}

export function accountsConfig(env: AccountsEnv): AccountsConfig | undefined {
  return env.SITE_URL && env.AUTH_SECRET ? { siteUrl: env.SITE_URL, secret: env.AUTH_SECRET, env } : undefined;
}

/** The providers whose credentials are set, in the order the sign-in page offers them. */
export function signInProviders(env: AccountsEnv): SignInProvider[] {
  const set: Record<SignInProvider, boolean> = {
    github: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
    google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    apple: Boolean(env.APPLE_SERVICES_ID && env.APPLE_TEAM_ID && env.APPLE_KEY_ID && env.APPLE_PRIVATE_KEY),
  };
  return SignInProviderSchema.options.filter((p) => set[p]);
}

/** Where MCP clients connect, and what their access tokens are for. */
export const mcpResource = (siteUrl: string) => `${siteUrl}/mcp`;

/** Where Better Auth's routes are. */
export const AUTH_PATH = "/api/auth";
/** The one scope: calling the tools as the person. MCP clients get no name or email. */
export const MCP_SCOPE = "mcp";
export const SCOPES = [MCP_SCOPE, "offline_access"];
/** Marks an OAuth access token, so nothing else is looked up as one. */
export const ACCESS_TOKEN_PREFIX = "ota_";
/** The website's pages the OAuth flow sends a person to. */
export const SignInPage = { Login: "/sign-in", Consent: "/consent" } as const;
