# Running the website

People sign in at `SITE_URL`, get a daily budget, make keys and connect MCP clients; admins set
budgets and tools. It is off until the `ACCOUNTS` database, `SITE_URL` and `AUTH_SECRET` all exist,
and everything in `MCPY_CLIENTS` works the same either way. How it is built: ARCHITECTURE,
"Accounts and the website".

## Turn it on (omnitoolkit.app; `--env lytl`)

Run from `apps/server`.

1. **Database.** `npx wrangler d1 create mcpy-lytl-accounts`, then put the printed `database_id` in
   the `lytl` environment's `d1_databases` entry in `wrangler.jsonc` (an id is not a secret), and
   create its tables: `npm run db:migrate -- --env lytl`.
2. **Sign-in providers.** At least one; each is offered once its credentials are set.
   - **GitHub**: Settings > Developer settings > OAuth Apps. Callback
     `https://omnitoolkit.app/api/auth/callback/github`. Secrets `GITHUB_CLIENT_ID`,
     `GITHUB_CLIENT_SECRET`.
   - **Google**: Google Cloud console, OAuth client (web application), redirect
     `https://omnitoolkit.app/api/auth/callback/google`, consent screen published. Secrets
     `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
   - **Apple**: a Services ID with Sign in with Apple, domain `omnitoolkit.app`, return URL
     `https://omnitoolkit.app/api/auth/callback/apple`, and a Sign in with Apple key. Secrets
     `APPLE_SERVICES_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` (the `.p8` file's text).
     The Worker signs Apple's client secret itself, so it never expires.
3. **Secrets.** `npx wrangler secret put AUTH_SECRET --env lytl` with the output of
   `openssl rand -base64 32`, then each provider's. Keep `AUTH_SECRET`: changing it signs everyone out
   and makes the provider tokens it encrypted unreadable (nothing uses them).
4. **Who is admin.** `ADMIN_ACCOUNTS=github:<your numeric id>` (a var; the id is in
   `https://api.github.com/users/<login>`). It is a provider's account id, never an email.
5. **What a new person gets.** `USER_TOOLS` (unset: every tool), `PERSON_DAILY_BUDGET_USD` (0.25 a day
   each) and `SIGNED_IN_DAILY_BUDGET_USD` (5 a day shared by everyone on that default; admins and people whose
   budget you set are outside it).
6. **Deploy**: `npm run deploy -- --env lytl` from the repo root.

Then check: sign in, see People in the menu (you are admin), make a key and call `/v1/usage` with it,
and add `https://omnitoolkit.app/mcp` as a connector in Claude and in ChatGPT.

Deploying first and doing steps 1 to 5 later is safe: the site answers 404 until they are done. If the
tables are missing, sign-in and people's credentials fail; `MCPY_CLIENTS` keys never read the database.

## Day to day

- A first sign-in and a budget request each send a Pushover alert (when Pushover is set up). Requests are
  answered on the People page; approving one sets the person's daily budget.
- **Block** stops a person's keys, apps and pages at once. Nothing is deleted.
- The shared ceiling pages once when it runs low and once when it stops someone; one person reaching their own
  cap does not page.

## A new Better Auth version

`test/unit/accounts-parts.test.ts` fails when the installed version needs a table or column the
migrations do not create. Add a numbered migration, run `db:migrate`, then deploy.

## Locally

```bash
npm run db:migrate:local -w @mcpy/server
npm run dev          # the Worker and the built site on http://localhost:8787
npm run dev -w @mcpy/web   # the site with live reload on http://localhost:5173, for work on its looks
```

Set `SITE_URL=http://localhost:8787` and `AUTH_SECRET` in `.dev.vars`; a GitHub OAuth app of your own
with callback `http://localhost:8787/api/auth/callback/github` signs you in. Sign-in only works on
`SITE_URL`'s own address.
