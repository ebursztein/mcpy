# One MCP: folding Shopishka and Realty into mcpy

Status (2026-11-26): Part 1 (Shopishka) is built, steps 1 to 6; step 7 (cutover) is ready and waits on a deploy. Realty moves into mcpy next.

## Where we are

| | mcpy (tools.ly.tl) | Shopishka (shopishka.ly.tl) | Realty (real.ly.tl) |
| --- | --- | --- | --- |
| Shape | Stateless SDK + Worker; engine with cache, fallback chain, breaker, budgets, usage log | Stateless Worker, ~1.8k lines, 3 tools | Stateful Worker, ~14.6k lines: D1, KV, R2, queue, daily cron, 5 tools |
| Domain | web fetch/grep/search, papers, shopping (~60 marketplaces: eBay, cards, Vinted, leboncoin, Mercari...), crypto | Fashion resale: The RealReal (GraphQL), Poshmark (embedded state), Gilt (JSON, DataDome, Firecrawl retry) | Paris property qualification: BAN/cadastre/BDNB identity, DVF comps, DPE, risks, rent control, portal ads (PAP, SeLoger, Figaro, Bien'ici) |
| Auth | `MCPY_CLIENTS` named keys, per-client rate limit and daily budget | Per-friend secret URL, hashed in KV | One shared key (Elie only) |
| Network | `HttpClient` + engine providers (direct, Firecrawl, Bright Data, Browser Run) | Own fetch; own Firecrawl fallback for Gilt | `sources/client.ts` (KV cache, retry, zod); own Firecrawl for portals |

Three Firecrawl integrations, three auth schemes, three usage stories. The goal: one MCP
endpoint, one auth/budget/usage system, one fetch engine; each domain keeps the data model it needs.

## Principles

1. **One front door.** Every agent connects to `omnitoolkit.app/mcp` (formerly `tools.ly.tl/mcp`). Shopishka and Realty stop being
   MCP servers.
2. **Stateless things move into the SDK; stateful things stay a backend.** Shopishka is a set of
   marketplace adapters: it becomes mcpy sites. Realty is a data system (D1 graph, ingestion,
   tracking queue): it stays its own Worker and is reached over a service binding. Moving D1,
   queues and cron into a stateless SDK would break both architectures.
3. **One network path.** Anything that reads a third-party page goes through mcpy's engine (so
   Gilt's DataDome and the portals' bot walls get the fallback chain, site routes, cache and
   per-client cost accounting for free).
4. **Tools per client.** Friends who use Shopishka today must not see Elie's property data.
   Each client is given a list of tool names before any Realty tool lands on mcpy.
5. **Country is a domain, not a provider.** French and US real estate share search and listing
   shapes, but qualification (DVF, DPE, encadrement des loyers vs. assessor records, FEMA flood,
   HUD rents) differs enough to be separate tools.

## Target tool surface

Grouped by area for reading; access is granted per tool, not per group.

| Area | Tools | Backed by |
| --- | --- | --- |
| `web` | `web_fetch`, `web_grep`, `web_search` | SDK (today) |
| `papers` | `paper_search` | SDK (today) |
| `shopping` | `shopping_search`, `shopping_cards`, **`shopping_fashion`**, **`shopping_similar`**, `shopping_item` | SDK; Shopishka's stores become sites |
| `crypto` | `crypto_market`, `crypto_coin` | SDK (today) |
| `property` | **`property_search`**, **`property_listing`** | SDK: portal sites for FR and US, same site model as shopping |
| `realty_fr` | **`fr_property_lookup`**, **`fr_property_dossier`**, **`fr_comps`**, **`fr_rent_check`** | Realty Worker over a service binding |
| `realty_us` | **`us_property_lookup`**, **`us_property_dossier`** (later: `us_comps`, `us_rent_check`) | SDK services over US public data (stateless to start) |
| `usage` | `usage`, `usage_log` | Server (today) |

Realty's `portal_page` tool disappears: it is `property_listing` (and `web_fetch` for anything else).

## Part 1: Shopishka into mcpy shopping (first, to retire Shopishka)

Decided 2026-11-26: one shopping service, several small tools. Each vertical is a public schema
(a slice of one internal query) and a few lines that call the same search; no parameter is added
to `shopping_search` for a vertical.

| Tool | Input | Status |
| --- | --- | --- |
| `shopping_search` | generic filters only (16): query, marketplaces, sort, min/max_price, condition, format, seller_country, seller, category, attributes, facets, title_match, max_results, cursor, max_age | done: card parts moved out; refuses them with `invalid_input` |
| `shopping_cards` | the generic ones minus condition, plus game, card_condition, language | done (`services/shopping/cards.ts`, `/v1/shopping/cards`); `max_products` removed, 3 product pages per site per call |
| `shopping_fashion` | query, marketplaces (default RealReal, Poshmark, Gilt, Vinted, eBay), grade (default very good or better), size, size_system, color, sort, min/max_price, max_results, cursor, max_age | done (`fashion.ts`, `/v1/shopping/fashion`) |
| `shopping_similar` | marketplace, id, mode (exact, style, cheaper, same_brand, same_category, same_shape), marketplaces, max_results; reads the item, picks the vertical, searches | done (`similar.ts`, `/v1/shopping/similar`): each site that supports it builds the listing URL from an id (`itemUrl`: the fashion stores, Vinted, eBay); RealReal ids are its slugs |
| `shopping_item` | url, max_age, images (photos attached, default 1, up to 4) | done: measurements, condition_notes, defects, return_policy, photos |

Search tools attach no photos; an agent calls `shopping_item` for the ones it wants to see.

Steps:

1. Split `shopping_cards` out of `shopping_search`; cardy's prompt updated. **Done.**
   Steps 2 to 6 are done too (2026-11-26); `docs/shopping/stores-fashion.md` records each store.
2. **Fashion sites**: `sites/fashion/{therealreal,poshmark,gilt}.ts`. RealReal: its storefront
   GraphQL; Poshmark: embedded `__INITIAL_STATE__`, detail from the embedded record + JSON-LD;
   Gilt: its JSON endpoints, with the engine's fallback chain replacing Shopishka's Firecrawl retry.
   Port Shopishka's fixtures into contract tests; record each in `docs/shopping/stores-fashion.md`.
3. **`shopping_fashion`**: fashion `grade` scale (`new | pristine | excellent | very_good | good |
   fair | poor`, best first, with `grade_basis` store_grade or seller_claim on the row), size,
   size_system and color filters applied by the site or on the rows.
4. **`shopping_item`**: measurements, condition notes, disclosed defects, return policy; photos
   attached as MCP image content (`images`).
5. **`shopping_similar`**.
6. **Tools per client** (a list of tool names per key), so friends get only the fashion tools.
7. **Cutover**: an mcpy key per friend (client name = their Shopishka label). No redirect from
   the old links: Shopishka is not redeployed. To do, in order: deploy mcpy; add
   `<friend>:<key>:shopping_fashion+shopping_similar+shopping_item` to `MCPY_CLIENTS`; send each
   friend their mcpy link; then delete the Shopishka Worker and its KV.

Later, cheap because they are just sites: Vestiaire Collective, Grailed, Depop, ThredUp, Rebag,
Fashionphile.

## Part 2: Realty France behind mcpy

1. **Service binding** `REALTY_FR` from the mcpy Worker to the `realty` Worker (no public hop, no
   shared key in URLs). Realty keeps `/api/*` and its key for its own use; `/mcp` is deprecated.
2. **Tools in `apps/server`**, not the SDK: `fr_*` tools are thin, one-to-one onto Realty's routes
   (the rule Realty already has). Input schemas are ported from `@realty/domain` (copy the zod, do
   not import across repos); output is Realty's `?format=text` rendering plus its JSON. A
   `realty-fr.ts` module in the server registers them, each gated by the client's tool list.
3. **Realty reads pages through mcpy.** Replace `sources/firecrawl.ts` and `portal-page.ts`'s
   direct calls with a call to mcpy (`REST /v1/fetch` over a service binding the other way, with a
   `realty` client key). Realty's harvest queue then pays through mcpy's budget, gets cheap-first
   fallback, site routes and cost per domain. Its other sources (BAN, BDNB, DVF API, Géorisques...)
   are clean public APIs: leave them on `sources/client.ts`.
4. **Live ads via `property_search`** (Part 3): Realty's harvester can call it instead of keeping
   its own PAP/Figaro search readers, so one set of portal readers serves both the stateless tool
   and Realty's stored comps.

## Part 3: `property_search` / `property_listing` (FR and US)

A second vertical on the shopping machinery: same `ShoppingSite`-style contract (site builds the
URL, never fetches; reader; normalize; per-site report; cursor), different schema.

- **Refactor first**: split `services/shopping` into a vertical-agnostic marketplace core (fan-out,
  per-site reports, cursor, bounds, title match) and the goods vertical. This is the main design
  work and should land as its own change with no behaviour change (the shopping test suites prove it).
- **Schema** (`schemas-property.ts`): `transaction` enum `sale | rent`, `property_type` enum,
  `min/max_price`, `min/max_area_m2`, `rooms`, `bedrooms`, `location` (postcode / city / bbox).
  Rows: price, area (m² for FR, ft² converted and stated for US), rooms, position with
  `position_basis`, energy class where the country has one, agency/owner, photos.
- **FR sites**: Bien'ici (JSON API), PAP, SeLoger, Figaro Immobilier, leboncoin immobilier. Port
  Realty's readers (`sources/{bienici,pap,seloger,figaro}.ts`) and their fixtures.
- **US sites**: Redfin, Realtor.com, Zillow (all bot-walled: this is where the engine's render
  providers earn their cost; record each verdict as `docs/shopping/` does).

## Part 4: Realty US (new)

Stateless SDK services first, a stateful backend only if we start tracking US properties.

- `us_property_lookup`: Census geocoder → normalized address, county FIPS, tract.
- `us_property_dossier`: FEMA NFHL flood zone, Census ACS for the tract (income, tenure), FHFA HPI
  trend, HUD Fair Market Rents (token), county assessor where a county publishes an open parcel API
  (start with the counties Elie cares about), live comps from `property_search` sold/active.
- No closed-sales dataset like DVF exists nationally; say so in coverage exactly as `fr_comps`
  reports `coverage`, so an empty answer reads as missing data.

## Part 5: platform changes in mcpy (prerequisites)

1. **Tools per client** (done): `MCPY_CLIENTS` entries end with a `+`-joined list of tool names.
   `tools/list` and REST routes enforce it; a client without a list keeps every tool.
2. **Service-binding tool modules** in `apps/server` with the usage recorder and telemetry applied
   to them like SDK calls (tool, client, duration, status), so Realty calls show in the dashboard.
3. **Image content blocks** in the MCP layer (Part 1, step 6).

## Order and size

1. Shopishka: Part 1, steps 1 to 7, until the Shopishka Worker is retired.
2. Realty: moved into mcpy (Parts 2 and 3), then US real estate (Part 4).

## Open questions

1. Is "US real estate" a real need now (which cities/counties?), or a placeholder for later? It
   decides whether Part 4 starts with search only.
2. Should Realty move into the mcpy monorepo eventually (shared HttpClient, telemetry, the 300-line
   and provider rules), or stay its own repo behind the binding? This plan works either way; a move
   is pnpm → npm and Biome alignment, worth doing only if both keep growing.
3. Shopishka's strict "exclude a store that can't enforce the filter": keep as an opt-in, or drop?
4. Do the friends need thumbnails in ChatGPT (it is their main UX), i.e. on by default for their
   clients?
