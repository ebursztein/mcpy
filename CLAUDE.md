# mcpy: working rules

Read `docs/ARCHITECTURE.md` before changing code. The short version:

## Designing tools: minimal tools, maximal quality

Combining data is mcpy's whole job. A new domain gets as few tools as the
questions it answers (one per thing a caller asks about: a property, a market),
never one tool per source or per data category. Every tool:

- **Aggregates**: asks every source that knows a field and merges them into one
  answer, field by field, instead of returning each source's view side by side.
- **Curates**: reconciles conflicts (says which value won and why, and keeps the
  disagreement when it matters), drops what is wrong or irrelevant, and turns
  raw rows into the figures a caller needs (one estimate with its range and the
  evidence behind it, not 40 rows to average).
- **Is whole**: one call answers the question; no section filters that make
  the caller assemble the answer from several calls.

Split a question by country only when the countries' facts differ enough that
one schema would be a union of mostly empty fields (real estate:
`realestate_us_property` / `realestate_fr_property`); each still aggregates every
source for its country, and the shared shapes (coverage, basis, estimate) are
defined once. MCP names are flat, domain first (`stock_quote`,
`realestate_fr_market`): Claude tool names allow no dots.

Before proposing or adding a tool, ask whether an existing or planned tool
should answer it instead. Proposing a list of thin per-source tools is wrong.

- `packages/mcpy` is the SDK (published to npm as `mcpy`). `apps/server` is
  the Cloudflare Worker built on it; `apps/web` is its website. The server imports only the public SDK
  entry points (`mcpy`, `mcpy/providers`, `mcpy/mcp`, `mcpy/telemetry`).
- Callers never see provider names. Public schemas have no provider field.
- Providers call the network only through `HttpClient`; JSON is parsed with zod.
- Categorical values are `z.enum`s with exported constants. No free-form
  strings for things with a fixed set of values.
- Every source file stays under 300 lines (`test/structure.test.ts` enforces it).
- Every bug fix lands with a regression test in `test/regression/`.
- Never commit secrets. Local secrets live in `apps/server/.dev.vars` (gitignored).

Commands (from the repo root):

```bash
npm test            # unit, contract, regression, structure, perf
npm run test:e2e    # boots the Worker locally and exercises MCP + REST against elie.net
npm run test:live   # real provider APIs (needs keys in apps/server/.dev.vars)
npm run typecheck
npm run build       # builds the SDK to packages/mcpy/dist and the website to apps/web/dist
```
