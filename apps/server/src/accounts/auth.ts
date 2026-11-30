/**
 * Sign-in (Better Auth on D1): GitHub, Google and Apple for people, and OAuth
 * for MCP clients, which sign a person in and then call /mcp as them.
 *
 * Better Auth owns who someone is. What they may do (role, tools, cap) is
 * ours: people.ts. API keys are ours too (keys.ts).
 */

import { oauthProvider } from "@better-auth/oauth-provider";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { appleClientSecret } from "./apple.js";
import { ACCESS_TOKEN_PREFIX, AUTH_PATH, mcpResource, SCOPES, SignInPage, type AccountsConfig } from "./config.js";
import { hashToken } from "./hash.js";

const DAY_SECONDS = 86_400;

async function socialProviders({ env }: AccountsConfig): Promise<NonNullable<BetterAuthOptions["socialProviders"]>> {
  const { GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, APPLE_SERVICES_ID, APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY } = env;
  return {
    ...(GITHUB_CLIENT_ID && GITHUB_CLIENT_SECRET ? { github: { clientId: GITHUB_CLIENT_ID, clientSecret: GITHUB_CLIENT_SECRET } } : {}),
    ...(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET ? { google: { clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET } } : {}),
    ...(APPLE_SERVICES_ID && APPLE_TEAM_ID && APPLE_KEY_ID && APPLE_PRIVATE_KEY
      ? { apple: { clientId: APPLE_SERVICES_ID, clientSecret: await appleClientSecret({ servicesId: APPLE_SERVICES_ID, teamId: APPLE_TEAM_ID, keyId: APPLE_KEY_ID, privateKey: APPLE_PRIVATE_KEY }) } }
      : {}),
  };
}

export async function createAuth(database: D1Database, config: AccountsConfig) {
  return betterAuth({
    appName: "Omni Toolkit",
    baseURL: config.siteUrl,
    basePath: AUTH_PATH,
    secret: config.secret,
    database: database as unknown as NonNullable<BetterAuthOptions["database"]>,
    socialProviders: await socialProviders(config),
    // Apple posts its answer from its own origin.
    trustedOrigins: [config.siteUrl, "https://appleid.apple.com"],
    // Provider tokens are never used after sign-in: keep none of them readable.
    account: { encryptOAuthTokens: true },
    session: { expiresIn: 30 * DAY_SECONDS, updateAge: DAY_SECONDS },
    // An unverified email could be anyone's: whoever claimed one first would lock its owner out.
    databaseHooks: { user: { create: { before: async (user) => user.emailVerified } } },
    // Our own limiter guards these routes (http/accounts.ts): Better Auth's would count per isolate.
    rateLimit: { enabled: false },
    telemetry: { enabled: false },
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
    plugins: [
      oauthProvider({
        loginPage: SignInPage.Login,
        consentPage: SignInPage.Consent,
        scopes: SCOPES,
        grantTypes: ["authorization_code", "refresh_token"],
        // Opaque tokens, looked up on every call (tokens.ts): disconnecting an app stops it at once.
        disableJwtPlugin: true,
        prefix: { opaqueAccessToken: ACCESS_TOKEN_PREFIX },
        storeTokens: { hash: (token) => hashToken(token) },
        // MCP clients register themselves (RFC 7591); registering grants nothing until a person consents.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        resources: [mcpResource(config.siteUrl)],
        enforcePerClientResources: false,
        clientPrivileges: () => false,
        resourcePrivileges: () => false,
        // A client whose refresh answer was lost may ask again.
        refreshTokenReuseInterval: 60,
      }),
    ],
  });
}

export type Auth = Awaited<ReturnType<typeof createAuth>>;
