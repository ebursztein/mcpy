# Self-service omnitoolkit.app

Status (2026-11-30): steps 1 to 4 built and tested; step 5 (MCP sign-in) built and tested against a local
client, not yet from Claude and ChatGPT; step 6 (cutover) waits for a deploy (`docs/SELF-SERVICE.md`).

Built differently from the plan below, on purpose:

- **API keys and roles are ours**, not Better Auth's API key and admin plugins: a key is five columns and one
  lookup, where the plugin writes to the database on every call and rate-limits by default, and the admin
  plugin adds impersonation and password routes nobody needs.
- **Sessions never authenticate `/v1` or `/mcp`**; the website has its own `/api/site` routes.
- **OAuth tokens are opaque**, looked up on each call, so disconnecting an app works at once.
- **New people wait for approval** (decided 2026-11-30), and the owner's `MCPY_CLIENTS` keys move into the
  owner's account, so **accounts are now asked before `MCPY_CLIENTS`**, which is the fallback.
- **A top-up asks for a new daily budget**; approving it sets the person's cap.
- **Plain Vite**, served as Worker assets, rather than `@cloudflare/vite-plugin`.
- **Open questions, as built** (both are vars): the ceiling is $5; a new person has every tool in `USER_TOOLS`.

## Why

Today every person is a line in the `MCPY_CLIENTS` secret: the owner makes a key, edits the
secret, redeploys and sends a URL with the key in it. Caps are a var. Nobody can see their own
usage without an MCP client. People should be able to sign in, see what they used and spent,
manage their own keys and ask for more budget, without the owner doing anything but approving
top-ups.

## What people get

- **Sign in** with Google, Apple or GitHub. No allowlist: anyone who signs in is a user, with
  the user role's tools (`USER_TOOLS`) and a low default daily cap. Exceptions (the owner as
  admin, a higher cap, other tools) are set per person on the admin page.
- **Connect an MCP client by signing in** (Claude, ChatGPT): paste `https://omnitoolkit.app/mcp`,
  sign in once; the client keeps and refreshes its token. Keys stay for scripts and URL-only
  agents.
- **Analytics** for the signed-in person (below).
- **Keys and budget**: create, list and revoke their API keys; ask for a top-up.

## Stack

The house stack, as in `mine` (deepmine.dev):

| Part | Choice |
| --- | --- |
| Worker routing | Hono |
| Accounts, sessions, social sign-in, API keys, roles | Better Auth on D1 |
| MCP sign-in (OAuth 2.1 for MCP clients) | Better Auth's OAuth provider plugin; fallback: Cloudflare's `workers-oauth-provider` with Better Auth doing the login |
| Website | `apps/web`: React 19, Vite with `@cloudflare/vite-plugin`, Tailwind v4, Untitled UI (React Aria Components, `@untitledui/icons`) |
| Charts | ApexCharts (`react-apexcharts`), as in `mine` |
| Tables | TanStack Table + TanStack Virtual |
| Data fetching | TanStack Query |

One Worker serves the API, `/mcp`, the auth routes and the website's static assets on
omnitoolkit.app, so sign-in cookies are same-origin. This reverses ARCHITECTURE's "the server
serves no pages" (2026-11-25): that rule kept the API Worker small while the only pages were the
owner's; a self-service site needs its pages next to its auth. The SDK is unchanged: it never sees
accounts, only a client name, its tools and its cap.

## Pages

### Analytics

Period picker: today, 7 days, 30 days (usage is kept 30 days).

```
[ Spent today / cap ]  [ Calls ]  [ Cache hit rate ]  [ Errors ]

Row 1  Requests over time, stacked bar per tool                     (full width)
Row 2  Top sites, vertical bars          (2/3, two rows tall) | Calls by tool type (pie)
                                                              | Cost per API key (bars)
Row 3  Cost over time, stacked per tool (2/3)                 | Cost per tool (pie)
Row 4  Call log: virtualized table; filters for tool, site, errors, paid
```

Tool types group the tools: search (`web_search`, `paper_search`), fetch (`web_fetch`,
`web_grep`), shopping (`shopping_*`), crypto (`crypto_*`), usage.

### Keys and budget

- Create a key with a label (claude, chatgpt, script); it is shown once, with a copy button and
  the connector URL. Keys are stored hashed, so a key cannot be shown again: the list shows its
  label, first characters, created and last used. A lost key is replaced, not recovered.
- Revoke: immediate.
- Ask for a top-up: amount and a note. The owner gets a Pushover alert and approves it on the
  admin page, which raises the person's cap.

### Admin (owner)

People (who signed in, with which provider, last seen), their role, tools and cap; top-up requests
to approve or refuse; every person's analytics. dash.ly.tl is a separate app and stays out of this.

## Server changes

1. **Usage queries the charts need**, in `usage/log.ts` and `usage/schema.ts`:
   - day x tool counts and cost (`by_day_tool`) for the two stacked charts;
   - totals per key label (`by_key`);
   - a cursor for `usage_log` (`before`: the last row's time and id), so the table can page past
     500 rows.
2. **Clients from the database.** A request's client is resolved, in order: a session cookie
   (website), an OAuth access token (MCP clients), a Better Auth API key, then `MCPY_CLIENTS` (the
   owner's keys, cardy, deepmine). Each resolves to the same `Client` shape (name, label, role,
   tools, cap), so rate limits, caps, usage and tool gating do not change.
3. **Caps from the database**: a person's cap is their row's, else `DAILY_BUDGET_USD` for
   signed-in users ($0.25, decided 2026-11-27); `CLIENT_DAILY_BUDGETS_USD` keeps covering `MCPY_CLIENTS`.
4. **A daily ceiling across all signed-in users** (`SIGNED_IN_DAILY_BUDGET_USD`, default $5): one
   Durable Object counter. Reaching it stops signed-in users, not key clients. Free accounts are
   cheap to make, so a per-person cap alone does not bound spending.
5. **A first-sign-in alert** through the existing pager, so the owner sees who showed up.

## Identity

A person is their provider identity (GitHub user id, Apple `sub`, Google `sub`), not their email:
Apple may give a relay address, and emails change. Better Auth links providers that verify the same
email to one person. The client name used in usage and telemetry is a stable short id
(`u-<8 chars>`), never the email.

## Steps

1. **Hono** (done). `apps/server/src/index.ts` assembles a Hono app; the request pipeline is
   `src/http/pipeline.ts`, the `/v1` routes `src/rest.ts`, the MCP endpoint `src/http/mcp.ts`.
   No behavior change: the unit and e2e suites pass unchanged, plus `test/unit/pipeline.test.ts`
   for the error, config, health and exact-path cases.
2. **D1 and Better Auth**: schema and migrations, Google, Apple and GitHub sign-in, the API key and
   admin plugins, client resolution (server change 2), caps (3), the ceiling (4), the alert (5).
   Tested with fake providers.
3. **Usage queries** (server change 1).
4. **`apps/web`**: the Vite app on Untitled UI; sign-in, analytics, keys and budget, admin.
5. **MCP sign-in** with the OAuth provider plugin, then a real connection from Claude and from
   ChatGPT against a preview deployment.
6. **Cutover**: deploy; friends sign in instead of receiving keys; `MCPY_CLIENTS` keeps only the
   owner's keys, cardy and deepmine; the skill and `cardy-prompt.md` move to omnitoolkit.app.

## Needs from the owner

- A D1 database for accounts (created by wrangler on first deploy, or `wrangler d1 create`).
- **GitHub**: an OAuth App, callback `https://omnitoolkit.app/api/auth/callback/github`.
- **Apple**: a Services ID with Sign in with Apple, domain omnitoolkit.app, return URL
  `https://omnitoolkit.app/api/auth/callback/apple`, and a Sign in with Apple key (`.p8`, key id,
  team id). The Worker signs Apple's client secret from the key, so it never expires on its own.
- **Google**: a Google Cloud OAuth client (web), redirect
  `https://omnitoolkit.app/api/auth/callback/google`, consent screen published (not testing).
- Secrets for each in `apps/server/.dev.vars` and `wrangler secret put`.

The callback paths are Better Auth's defaults (`/api/auth/callback/<provider>`), so they replace
the `/oauth/<provider>/callback` paths given earlier.

## Open questions

1. The daily ceiling across all signed-in users ($5 proposed). The default cap per person is $0.25.
2. Should signed-in users get every tool in `USER_TOOLS`, or start with fewer (fashion only)?
