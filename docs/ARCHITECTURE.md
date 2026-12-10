# mcpy architecture

mcpy gives agents web tools (fetch, grep, search), scholarly paper search, shopping, crypto market data, stock data and real estate through one SDK. The SDK
hides which backend serves a request; the hosted server and the MCP endpoint
are thin layers on top of it.

## Layers

```
 MCP (/mcp)      REST (/v1/*)      your code
      \              |              /
       '---------- SDK: createMcpy() ----------'   public API: zod schemas in, zod schemas out
                         |
                       Engine                      cache, fallback chain, deadline,
                         |                         circuit breaker, context limits, telemetry
                  Provider adapters                one folder per backend
                         |
                Unified HTTP client                timeout, retry + backoff, Retry-After,
                         |                         size cap, user-agent profiles, zod-validated JSON
                      network
```

Rules, each enforced by tests where possible:

1. **Callers never see providers.** Public inputs have no provider field and
   public outputs carry no provider name. Provider ids appear only in
   telemetry, logs and the operator-only `/v1/admin/providers` endpoint.
2. **MCP and REST use the SDK only.** They import from `mcpy`, never from
   engine or provider modules.
3. **Providers make HTTP calls only through the unified HTTP client**, never
   `fetch` directly. Every JSON response is parsed with a zod schema.
4. **Everything is typed with zod.** Inputs, outputs, env config, provider
   responses and REST client responses. Categorical values are `z.enum`s
   with exported constants, never free strings.
5. **Modules stay under 300 lines.** A test fails the build otherwise.
6. **One folder per provider**: `providers/<name>/{index,schemas,...}.ts`.
7. **Inputs are strict and validated by the SDK.** Every public input schema is
   built with `strictInput` (api/input.ts): a parameter the tool does not take
   is refused by name, never dropped. MCP tools register `advertised(schema)`,
   the same JSON Schema with a validator that accepts anything, so the MCP
   server hands raw arguments to the SDK and a bad call gets mcpy's error body
   and a usage-log row like any other. REST GET reads query strings by the
   route's schema (apps/server/src/query.ts): lists, numbers, booleans, JSON maps.
8. **Removing a parameter is backward compatible.** ChatGPT and Claude desktop
   keep the tool list they saw when the connector was added and send its
   parameters until someone refreshes the connector; the MCP server cannot make
   them refetch (it is stateless, so it does not advertise `listChanged`). A
   removed tuning knob goes through `retired(schema, keys)`: accepted, dropped,
   no longer advertised. A removed filter is refused with a hint naming where
   it went. The usage log's `app` column (the caller's User-Agent) shows which
   program sent a stale call.
9. **Minimal tools, maximal quality.** A domain gets one tool per thing a caller
   asks about, never one per source or data category. Each tool aggregates
   every source that knows a field, reconciles them into one curated answer
   (which value won and why, disagreements kept when they matter, derived
   figures such as an estimate with its range and evidence) and answers the
   question whole in one call. Adding a tool needs a reason no existing tool
   can answer it.

## Cache

Everything mcpy keeps between calls goes through one small module, `src/cache/`:

- **The cache** (`layered.ts`): `LayeredCache` is the only cache the SDK takes or exports:
  `new LayeredCache({ kv, memory, memoryTtlSeconds })`. Its two layers (`store.ts`, internal)
  are the isolate's memory and, when `kv` is given, Cloudflare KV; callers never choose one.
  Without `kv` it is memory only (dev, tests, Node); `memory: false` and no `kv` keeps nothing.
  The server passes the `CACHE` namespace and memory bounds of 2,000 entries, 8M characters,
  none over 512k.
  - Reads try memory first; a KV hit is copied to memory. Reads that reach KV together (until a
    turn of the event loop passes with no new key) share one bulk get (up to 100 keys a request;
    a batch's 64 lookups go in one): a fetch reads its page alone, so a hit costs
    no extra keys, and only after a miss reads its site's route and paused flag, together, in
    one request (two KV round trips on a miss instead of three). KV bills every key read
    ($0.50 a million past 10M a month), bulk or not, so batching saves latency, not money;
    what saves reads is memory, and not reading the route and paused flag on a hit.
  - Writes go to both. With KV behind it, memory keeps an entry at most 60 s (KV's own
    propagation delay), so another isolate's change shows as soon as KV would show it.
  - Memory keeps one deep-frozen copy made from the same JSON text KV stores: both layers serve
    the same value, a memory hit costs no parsing, and changing a served value throws instead
    of changing the next caller's (the schemas below hand callers fresh objects anyway).
  - A page's pin is written once per version: a pin already there is not written again.
    Writes cost ten times reads ($5 a million past 1M a month) and are capped at one a
    second per key.
- **Spaces** (`spaces.ts`): the whole inventory of what is cached, one `CacheName` per kind
  (`page`, `pin`, `search`, `papers`, `listings`, `crypto:market`, `crypto:coin`,
  `crypto:table`, `stock:quote`, `stock:history`, `stock:fundamentals`, `stock:directory`, `realestate:fr:*` (one a part),
  `route`, `paid-failed`) with its version in `CACHE_VERSIONS`. A key is
  `v<version>:<name>:<id>`, so a key read off a log says what it holds. Bump a version when what
  a space stores changes shape or meaning: old entries are then never read again. Every space has
  a zod schema each value read back must pass: exact for pages, pins, routes, paused sites and
  `crypto_coin`'s coins; for values typed by interfaces (search hits, papers, listings, crypto
  sources), `requiredFields` checks the fields a value cannot do without and keeps the rest.
- **Reads and writes** (`shared.ts`, `SharedCache`, the engine's `cache`): one envelope for
  every entry (value, provider, write time), the caller's `max_age` applied on read, and no
  exceptions: a backend error, an invalid entry or a stale one is a miss. A write runs after the
  response when the call can defer, and is awaited otherwise (pins pass no `defer`). Engine
  operations and services use `engine.cached(space, id, ttl, maxAge, scope, run)`; the route,
  paused-source and pin stores call `read`/`write` directly.
- **Debugging**: every read and write logs one record on the call's trace with
  `mcpy.cache.name`, `mcpy.cache.key`, `mcpy.cache.event` (`hit`, `miss`, `stale`, `invalid`,
  `bypass`, `stored`, `failed`), `mcpy.cache.tier` (`memory` or `kv`, the layer that answered)
  and `mcpy.cache.age_s` or `mcpy.cache.ttl_s`. Hits and misses are debug records
  (`LOG_LEVEL=debug`); `failed` and `invalid` are warnings at every level.
- **Hit rates**: every operation span carries its cache reads by outcome,
  `mcpy.cache.reads.memory`, `.kv` and `.missed` (miss, stale, invalid or failed; bypassed reads
  are not counted), and Analytics Engine stores them as double6, double7 and double8. A layer's
  hit rate is its count over the three summed. Route and paused-site reads count too, and most
  of them miss by design: most sites have no route, and few are ever paused.
  `GET /v1/admin/cache?cache_key=<key>` (admins only; not `key`, which carries API keys) shows
  the entry under a key from a log: its space and version, whether the code still reads that
  version, the provider, write time and age, and the first 20,000 characters of its value.

## Shopping: services, sites, fetcher

The shopping tools add a layer between the API and the engine. `shopping_cards` is
`shopping_search` with the trading-card parts (`game`, `card_condition`, `language`) and without
`condition`; `shopping_fashion` is it with the fashion parts (`grade`, `size`, `size_system`,
`color`, `fashion-schema.ts`) and without the general-goods ones. All are slices of one internal
query (`schema.ts`, `cards.ts`, `fashion.ts`) run by the same service, so a vertical adds a schema,
not a code path. Each tool refuses another's parts by name ("use shopping_fashion") rather than
dropping them.

- **Fashion** (`sites/fashion/`, ported from Shopishka): The RealReal (storefront GraphQL, store
  grades), Poshmark (embedded page state, the seller's grade code; pages are `max_id`) and Gilt
  (catalog JSON behind DataDome, fetched by the fallback chain). Grades sit on one scale, best
  first (`FASHION_GRADE_ORDER`), with `grade_basis` saying who graded; Vinted maps onto it too.
  `grades.ts` reads grades, seller claims, disclosed defects and measurements from text.
- **shopping_item** reads the item page (`site.item`, else JSON-LD) and attaches the first
  `images` photos (`photos.ts`: HttpClient `bytes()`, 1 MB cap, cached a day). Over MCP each photo
  is an image content block and `structuredContent` drops the bytes; REST returns base64.
- **shopping_similar** (`similar.ts`, `similar-rank.ts`) takes a listing's marketplace and id
  (the site's `itemUrl` builds its page: fashion stores, Vinted, eBay), reads it, picks its vertical
  (fashion stores in the listing's grade or better, a card site's game, else its own site),
  builds a query per mode, runs the shared search once and ranks the window (no cursor).

```
MCP / REST -> Mcpy facade -> services/shopping -> sites/<site> -> engine.page() -> providers -> HttpClient
                              (input, merge,     (URLs, filters,  (cache, fallback,
                               reports, cursor)   page readers)    render, breaker)
```

- **Service** (`services/shopping/`): validates the input, asks each requested
  site for its search request, fetches it through the engine, hands the page
  back to the site's reader, normalizes the rows, applies the filters the site
  could not, interleaves sites and reports per site (`ok`, `empty`, `failed`
  with `blocked`/`redesigned`/`redirected`/`truncated`/`timeout`/`upstream_failed`,
  `ignored` request parts, and `cost_usd` from a per-site part of the call's
  `SpendMeter`). A failed site never fails the call.
- **Title match** (`title-match.ts`): sites flagged `matchesLoosely` (any
  word, descriptions, n-grams) have rows whose title lacks the query dropped
  (`title_match` auto = all_words); the report counts them as `unmatched`.
- **One listing, one row** (`merge.ts`): sites in one `listingPool` (the eBay
  sites) show the same listing under the same id, priced per site. The merge
  keeps the row not marked `price_converted` (eBay's price for a listing from
  abroad), and counts dropped duplicates as consumed for the cursor.
- **Sites** (`sites/<region>/`): one `ShoppingSite` per marketplace key
  (`ebay_de`, `cardmarket`, `leboncoin`...). A site knows its URLs, which
  filters its URL applies, and how to read its result page; it never fetches.
  Card marketplaces return product links; the service opens up to
  3 product pages per site per call (the cursor walks the rest) and every seller's offer becomes a listing.
  Shared readers: `sites/readers/` (embedded JSON, JSON-LD, HTML cards, values).
- **Normalize** (`sites/normalize.ts`): a row is a listing only if its URL is
  on the site's host(s) with a listing id and a title; every other field is
  validated and dropped on its own if bad, never the row.
- **Fetcher**: the engine's page path, unchanged: the universal cache
  (`max_age`), site routes, fallback chain, render providers. Sites prefer
  their own JSON APIs and embedded state (free) over rendering (paid).
- **Feeds** (first): a site may declare a `feed`, a free source tried
  before its search page (the eBay stores: eBay's Browse search, through
  PicClick, with the store's country and currency). Any failure hands over
  to the page; an empty answer stands. `searchSource` in `fetch-site.ts`
  runs feed, page, listing API in that order.
- **Generic filters**: every listing filter (`condition`, `format`,
  `language`, `game`, `seller_country`, `seller`, `category`, `attributes`)
  reaches the site in `SiteQuery`; the site claims what it applied in
  `SiteRequest.applies`, and `filters.ts` filters the rest on the rows or
  reports it in `ignored` (category and attributes exist only on the site's
  side). A site may return `facets` (categories, item specifics with
  counts), reported when the caller asks.
- **Listing APIs** (last resort): a site may declare an `api` read (today the
  six eBay sites). When every page source failed for its search page
  (`blocked`, `timeout`, `upstream_failed`; not `redesigned` or `redirected`,
  and not over budget), the service asks the engine's listing sources
  (`createMcpy({ listings })`, the server's `LISTING_PROVIDERS`) for the same
  market, sort, bounds and page. Their rows are thinner than the page's, so
  the page reader stays the main path. Contract: `providers/listing-types.ts`.
- **Paging**: `next_cursor` holds one position per site (search page or the
  site's own token, rows already returned, product pages already opened, retries).
  Continuation calls reread the cached page (up to the page cache TTL, 1 h by
  default), so offsets point at the same rows; a transient failure past page 1
  keeps the site's place for up to two retries.
- **Bounds**: 4 sites fetched at once, at most 20 product pages per call, a 90 s
  whole-call deadline (a site still running is reported as timed out).
- Every store's chosen path and live verdict is recorded in `docs/shopping/`.

## Crypto: market and coin days

`crypto_market` (`mcpy.cryptoMarket`, `/v1/crypto/market`) lists coins as they are now with the
whole-market totals; `crypto_coin` (`mcpy.cryptoCoin`, `/v1/crypto/coin`) gives a few coins day
by day. Contract: `schemas-crypto.ts`; sources: `providers/crypto-types.ts`; service:
`services/crypto/`.

- **Sources** (all free):
  Coin Metrics' community API for complete days (network for BTC, BCH, LTC, DOGE, ZEC, XMR, ETC,
  DASH; prices for more), CoinGecko (`COINGECKO_API_KEY`, a demo key shared with deepmine: 30
  calls a minute) for totals, prices of every coin and a year of daily closes, miningpoolstats
  for the live network of ~490 mined coins (its data file only answers with the `t` its homepage
  links to, so the homepage is read first; its whole table is kept 5 minutes and shared by every
  call), Kaspa's public API for KAS's complete days (15-minute hashrate samples, averaged per day;
  the subsidy read off coinbases), Dash Core Group's Insight explorer for DASH's coinbase payout
  per block, mempool.space (BTC) and litecoinspace.org (LTC) for the network now (hashrate,
  difficulty, block time: the second live source beside miningpoolstats, whose outage on
  2026-12-08 left every coin without them) and a complete day's difficulty at its last block (each
  coin's whole retarget history, one call: the last retarget timed before the next UTC midnight).
  An explorer whose newest daily hashrate is older than yesterday has stopped following the chain
  and is refused: mcpy never serves a stale network figure. A source that knows only some coins
  (`CryptoProvider.symbols`) is not asked about others. `CRYPTO_PROVIDERS` default: `coinmetrics,kaspa,dash,mempool,coingecko,miningpoolstats`. mempool.space now and then leaves a Worker's request unanswered, so its reads give up after 4 s and a stalled explorer costs only its own coin's figures.
- **Missing figures**: a live row of a coin whose miners mcpy knows lists, under `unavailable`,
  each network figure (hashrate, difficulty, block time, hashprice) no source could give now, so a
  source being down reads as missing data, never as zero or a quiet network.
- **Merge**: every capable source is asked at once, each through its own chain; answers are
  merged field by field, the first source in configured order with a value winning. One source
  failing never fails the call while another answered.
- **Days**: each is `complete` (the UTC day is over; final) or `live` (today, with `as_of`).
  A complete day's hashrate comes from its own blocks; a live one is the network's estimate.
  Callers sum complete days only. Two volumes never share a name: `volume_24h_usd` is trading volume
  across all tracked markets (complete and live days alike), `reported_spot_volume_usd` the spot
  volume exchanges report (complete days), counted differently and several times lower.
- **One name per measure**: `schemas-crypto.ts` defines a coin's facts and figures once; a market
  row and a live day carry exactly the same figures (built by one function), and a complete day
  uses the same names wherever the measure is the same. A test fails if the two tools drift.
- **Miners and hashprice** (`rules.ts`): what miners receive is known per coin (carried over
  from deepmine's registry: ZEC 80% of the subsidy and 40% of fees since NU7, DASH a quarter of
  each block's coinbase payout and no usable fee figure). Coins without a rule get no miner fields and no
  hashprice, never a guess. Hashprice is USD a day per H/s; live days count new coins only.
- **Block figures come from data** (`issuance.ts`, the kaspa and dash sources), never from a
  schedule or constant in `rules.ts`. A reward is a step function, so a window is read with few
  requests (`providers/step-fill.ts`): two equal readings settle every point between them. A source's block time target is reported only when the measured block time is
  within 2× of it: a stale one (ZEC's 75 s after NU7's 25 s) is left out. Where no live source
  states a coin's issuance (ZEC), it is the latest complete day's coins per block × 86,400 ÷ the
  live block time.
- **Bounds**: 40 day rows a call (coins × days; `from`/`to` for longer histories) and 40 market
  coins: a complete day with every figure at full precision is about 1,100 characters, a
  full market row about 1,060, so a full answer stays under the 50,000-character ceiling. Every answer is cached at least 5 minutes, whatever `max_age` says; a window ended two
  days ago is kept a day.
- **Tracing**: the usage log writes one `crypto_coin` row per coin and kind of day
  (`store` = "ZEC complete") with the source behind it; every result's `meta.call_id` is its log
  id, so a caller can have an admin look a figure's source up.

## Stocks: quotes, history and fundamentals

`stock_quote` (`mcpy.stockQuote`, `/v1/stocks/quote`), `stock_history` (`mcpy.stockHistory`,
`/v1/stocks/history`) and `stock_fundamentals` (`mcpy.stockFundamentals`,
`/v1/stocks/fundamentals`). Contract: `schemas-stocks.ts`; sources: `providers/stock-types.ts`;
service: `services/stocks/`.

- **No crypto**: crypto has its own tools (`crypto_coin`, `crypto_market`), so two tools never
  quote a coin differently. A crypto pair (`isCryptoPair`: a coin against a currency or a coin,
  BTC-USD, ETH-BTC; a one-letter share class like BRK-B is not one) is refused by the input
  schema, before any source is asked; a symbol a source reports as crypto is refused after. A
  bare coin symbol that a listed instrument also uses (BTC: Grayscale's Bitcoin Mini Trust ETF)
  is answered, with a `warning` (`coinSymbolWarning`, worked out per answer, never cached) naming
  what it is and where the coin's price is.
- **Sources** (`STOCK_PROVIDERS`, default `yahoo,nasdaq,alphavantage,edgar`): Yahoo's chart API
  (keyless, worldwide: stocks, ETFs, funds, indices, currencies, crypto pairs; one call per symbol
  gives the quote in its meta and the bars; no session needed, unlike its quote API, which wants
  cookies and a crumb and answers 429 once an address asks often), Nasdaq's quote API (US stocks
  and ETFs, keyless; answers a Worker only with a browser user agent; figures are display text;
  its history lags a session or two), Alpha Vantage (`ALPHAVANTAGE_API_KEY`, 25 requests a day,
  one a second: the last resort, at most 5 symbols a call) and SEC EDGAR for filings (keyless; one
  company-concept call per XBRL tag, since the whole company-facts file is several MB; tickers map
  to company ids through SEC's ticker list, kept a day; SEC refuses a user agent linking to
  github.com, so EDGAR sends its own, `mcpy/1.0 (+https://www.npmjs.com/package/mcpy)`, naming no
  deployment; `SEC_USER_AGENT` replaces it).
- **Order, not merge**: unlike crypto, a later source only answers what earlier ones did not know.
  Quotes go down the list symbol by symbol; history and fundamentals take the first source with an
  answer. A source failing moves on; the call fails only when no source answered.
- **Caching**: each symbol's quote is its own entry (a day; `max_age`, default 60 s, decides what
  is young enough), so overlapping calls share entries and their reads reach KV as one bulk get.
  A history window's daily bars are kept a week once the window is past, an hour while it reaches
  today; week and month bars are built from them (`aggregate`), so sources and intervals agree.
  Fundamentals are kept a day, worked out for 10 years and cut to each call's `years`.
- **Filings** (`filings.ts`): fiscal years are 10-K periods of 350 to 380 days (52- and 53-week
  years); for one period the latest filing's value wins (restatements) and `filed` is the first
  filing that reported it. A measure reads several tags, preferred first (revenue moved from
  `Revenues` or `SalesRevenueNet` to `RevenueFromContractWithCustomerExcludingAssessedTax`).
  Shares outstanding are the cover page's count, else the balance sheet's (companies with several
  share classes state the cover count per class, which the API leaves out).
- **Bounds**: 25 symbols a quote call; 400 bars a history call, enforced on input by span (550
  days of day bars, 2,750 of week bars, 30 years of month bars); 10 fiscal years.

## Real estate: one property, whole

`realestate_fr_property` (`mcpy.realestate.frProperty`, `/v1/realestate/fr/property`). Contract:
`schemas-realestate.ts` (what every country shares: basis, confidence, estimate, fact, coverage,
hazards) and `schemas-realestate-fr.ts`; sources: `providers/realestate-fr-types.ts`; service:
`services/realestate/` (shared) and `services/realestate/fr/`. Design and order of the other
tools: `docs/realestate/PROPOSAL.md`.

- **One answer**: the place is settled first (`place.ts`), then every part is asked at once
  (`gather.ts`, `parts.ts`), each cached on its own terms (a building a month, deeds a week, an ad
  an hour, whatever `max_age` allows) and failing alone into `coverage`. `empty` means every source
  answered and had nothing; `unavailable` says nothing about the home.
- **Precision decides what may be said**: `address` reads the building, its energy diagnoses and the
  parcel's sales; `nearby` (a street, an ad's blurred disk up to 500 m) compares around a point but
  never attributes a building; `town` gives market and rent levels only.
- **Facts** (`subject.ts`): one value each by precedence (caller, energy diagnosis, listing...;
  the building register first for the year), disagreements beyond tolerance kept as `conflicts`. A
  flat's energy class is its own diagnosis, matched by area and floor, or none.
- **Value** (`comparables.ts`, `price-index.ts`, `value.ts`): like-for-like deeds (DVF, by cadastral
  section: fresher than the yearly files) in the nearest ring holding 12, brought to the latest
  month with six-month medians of the town (the département when it sells under 40 in six months),
  weighted median and middle 60%. Backtest of 2,592 sales after July 2025, each from earlier sales
  only (2026-11-29): median error 10% in Paris 11, 13 to 18% for flats in five other places, 21 to
  23% for houses; confidence `high` 8 to 18%, `low` 14 to 23%; 53 to 67% sold inside the range.
  Condition is unknown to every register, which is most of what is left.
- **Rent** (`rent.ts`, `rent-cap.ts`): current ads and the ministry's indicator blended by how many
  ads there are; the cap is the order in force for the zone, era and rooms. Caps exclude charges and
  ads include them: they are compared only when ads state both.
- **Ads are checked** (`ad-check.ts`): portals file cellars, parking spaces, life annuities, managed
  residence units and flatshare rooms as flats. A decision model reads the nearest 60 ads that could
  enter a figure (title, price, area, rooms, the first 700 characters of the agency's text) and those
  it calls something else leave the asking prices and rents; the figure's `method` says how many.
  Without a model every ad is kept; when it fails, `coverage` says the ads were not all checked. The
  questions are tested on 279 labelled live ads (`test/live/ad-check.live.test.ts`).
- **Law is dated** (`rules.ts`): every rule carries its source and `verified_on`; a pending bill is
  described, never applied. Re-read the sources before editing. As of 2026-11-29: rent control to
  2028-11-24 (law 2026-1072), energy rental ban in force with a repeal voted at first reading.
- **Not covered**: sales in Alsace-Moselle and Mayotte (not in DVF); ads on other portals; Grenoble's
  rent zones have no published outline, so its cap is given only where one zone covers the town.
- **Licences**: rent caps come from Loyer Conforme's compilation (ODbL: attribute it when
  redistributing); BAN, DVF, DPE, RNIC, Géorisques and the carte des loyers are Licence Ouverte.

## Reliability

| Concern | Mechanism |
| --- | --- |
| Provider down or blocked | Fallback chain: next provider on error, HTTP 401/403/429/5xx from the target, or a bot challenge (judged on page title, challenge markup on small pages, challenge wording on tiny pages). Nothing else: a 200 is the site's answer however short |
| Sites that block cheap providers | Site routes: once a later page provider serves a site (hostname + format), the next fetch starts with it, so a blocked direct fetch or browser attempt is not paid for on every call. The providers it skips move to the end of the chain, never out of it. Routes live in the cache for `siteRouteTtlSeconds` (default 15 minutes), then the cheap providers get another chance |
| Failed escalations | When every paid page source failed for a site (host + format), the site gets its free sources only for `paidFailureTtlSeconds` (default 15 minutes), then the paid ones get another try: a poll every minute no longer pays for the same failures on every call (deepmine, 2026-11-27). The call fails with `upstream_failed` saying the paid sources are paused |
| Live reads that must stay free | `free_only` on fetch and grep keeps paid sources out of the call: the cache and free sources answer, and if they cannot it is an ordinary `upstream_failed` (`no_providers` when no free source can serve the request at all). For callers with other sources for a figure, which treat it as one failed source |
| Definitive answers | 404/405/410 stop the chain; so does an API's own refusal (a 401/403 whose body is a small JSON value with no bot-wall markers, e.g. Kryptex's `{"detail":"You do not have permission..."}`), returned with its status and body; so do an unsafe target and an unsupported content type (no paid fallback) |
| Short pages | Served as is and cached, whatever their kind: mcpy does not take a short HTML page for a JavaScript shell (example.com paid a browser on every call until 2026-11-27). A page that needs its scripts run is fetched with `render: true` |
| Transient failures | Retry with exponential backoff and jitter on network errors, 408, 429, 5xx; honors `Retry-After`; programming errors are never retried |
| Slow providers | Per-attempt timeout enforced by the engine (even if a provider ignores its abort signal), capped by an overall deadline |
| Flapping providers | Circuit breaker counting only thrown provider failures, never verdicts about the target page. Providers whose failures reflect the target (direct fetch) opt out. Skipped for a cooldown; never when every provider is open |
| Unsafe targets (SSRF) | Only public http(s) URLs. Redirects are followed by hand and every hop is checked. Hosted providers (Firecrawl, Bright Data, Browser Run) follow redirects on their side, outside this guard |
| Huge or binary pages | Content type checked before download; byte cap on every upstream body |
| Grep patterns | RE2 (re2js): linear time, so no pattern can stall the server; `literal` mode for plain text |
| Large pages | Fetch `script`: the caller's JavaScript module runs on the whole page and only its JSON result is returned (still paginated). The server loads each script as its own module with the Worker Loader binding (Workers cannot eval a string), keyed by the script's hash so a warm isolate is reused. Pages longer than one call carry a `tip` pointing at it |
| Pages read in parts | A page longer than one part is also stored under its own version key (a hash of the copy), written before the first part returns; later parts pass `version` and read exactly that copy. The shared cache entry cannot promise this: it is written after the response, KV may serve an older copy for a while, and another call can replace it. A part whose copy is gone fails with `version_expired` |
| LLM context | Hard caps on returned characters (50,000 per call), pagination, grep with bounded context and windowed long lines, short search snippets, `truncated` flags |
| Search coverage | Search providers declare capabilities (types, recency, site filters, depth); requests go only to providers that can honor them. Country, language and device are hints. Providers are tried in order, cheapest first (Serpent, Bright Data); an empty answer is final, and only a failing source (out of credit, down, timed out) moves on to the next (since 2026-12-10: paying the next source after an empty answer rescued 13 of 87 searches). There is no thorough mode for web search (it paid every source on each search, removed 2026-12-07); `mode` is retired. Results are deduplicated by normalized URL |
| JavaScript pages | `render: true` sends a fetch only to providers that run a real browser (Cloudflare Browser Rendering through its Workers binding, then Firecrawl); `wait_ms` gives the page time to finish. Without it, a script shell is served as is, however short: mcpy does not guess, the caller asks |
| Requests beyond a GET | `method` (GET, HEAD, POST, PUT, PATCH, DELETE), `body` (writes only) and `headers` go only to providers that declare they can send them (`PageCapabilities.methods`); any method but GET reaches only a direct request, never a paid fallback. A caller's POST or PATCH is retried only after 408, 425 or 429, never after a 5xx or a lost connection; PUT and DELETE are idempotent and retry as GETs do. A 303 (but after a HEAD), and a 301/302 after a POST, turn the request into a GET without its body; other redirects keep both. Caller headers cannot set `Host`, `Content-Length` or connection headers |
| Cost estimates | Providers estimate per request where the bill depends on it (Firecrawl search: 2 credits per 10 results), so caps see what a call really costs |
| Many requests at once | `fetchBatch` / `POST /v1/fetch/batch` (up to 64; every request starts at once, so the cache lookups share one bulk KV get and hits answer right away; a miss waits for the batch's `SitePacer` before calling its site (the engine's `scope.admit`, after the cache read and before the chain, whose deadline starts then): at most 6 in flight, the Worker runtime's own limit, so no request's timeout runs in its queue; 4 per host, under a browser's 6; identical reads fetched once; none sent past a 25 s deadline) runs each request through the same `fetch` (`runFetchBatch`): the SDK over its own, the server over its recording API, so caching, `free_only`, the spending cap and one usage row per request (written together) are what a single fetch gets. A batch of N counts N against the per-key rate limit (`chargeCalls`: the binding counts one per call to it), checked before any of it runs. A request that fails is answered with its error in place |
| Repeat requests | Cache keyed by normalized URL / query, storing the page as fetched (scripts run on it afterwards, so a new script never refetches); every call (fetch, grep, search, papers) says how old an answer it accepts with one shared `max_age` field, 0 skipping the cache, for every method: a page is keyed by what it asked (method, URL, body, headers). A write (POST, PUT, PATCH, DELETE) without `max_age` always reaches the site, since only safe methods are cacheable by default (RFC 9110); a JSON-RPC read passes its own; written after the response when the host offers `defer` (Workers `waitUntil`); empty search results kept 60 s only |

## Observability

The SDK emits through a `Telemetry` interface modeled on OpenTelemetry: spans
(`mcpy.fetch`, `mcpy.attempt`, `http.client`), counters/histograms, and
structured log records with OTel semantic attribute names. Adapters:

- `OtlpExporter`: OTLP/HTTP JSON traces and logs to any collector
  (Cloudflare Traces, Grafana, Honeycomb, ...), flushed after the response.
- `AnalyticsEngineSink`: one data point per call/attempt for cheap SQL metrics.
- `ConsoleLogger`: JSON lines (Workers Logs picks these up).
- `OpenTelemetryBridge`: forwards to `@opentelemetry/api` when the host app
  already has an OTel SDK registered (Node).

Every record carries `request.id` and `client.name` (the name bound to the API
key that made the call).

## Decision models

A decision model (`providers/decision-types.ts`) answers typed questions about a state with
probabilities: yes_no, choice or score, up to 64 at once. Services ask through
`services/decide.ts`: models in order, 3 s each (`decisionTimeoutMs`), the spending limit applies,
and the same question is answered from the cache for a week. It throws when no model answered;
callers that can do without go on without. `providers/workers-ai` runs Cloudflare's Clef on the
Worker's `AI` binding, with clef_flash when clef is slow or busy.

`services/judge.ts` asks one yes/no question of each of many rows: 12 rows a call, 3 calls at once
(measured on listings), each row's answer the probability of yes, or nothing when its batch failed.
Its users are the shopping searches and the real estate ad check (above); a service supplies what
the model sees of a row and the question, and decides what a score does.

The shopping searches (`shopping_search`, `shopping_cards`, `shopping_fashion`) score listings
(`services/shopping/match.ts`; `shopping_similar` ranks by its own rules): each row gets `match`, and
`match_status` says whether they all did. Rows are never dropped unless the caller sets
`min_match`, and only `sort: relevance` is reordered. The model sees title, price and condition,
never the seller, and judges what the seller states, not whether an item is genuine.

## The server's request pipeline

`apps/server` is a Hono app; `src/index.ts` only assembles it. Every `/mcp` and `/v1/*` request
runs the middleware in `src/http/pipeline.ts`, in order: `configured` (validated config, 500
"server misconfigured" otherwise), `traced` (request id, span, telemetry flushed once the body is
sent), `preflight` (`/mcp` only: a CORS preflight needs no key), `authenticated` (401, failures
rate-limited per IP), `limited` (the client's rate limit) and `withSdk` (the SDK as this client
calls it, its usage recorded and its cap enforced). Each step stores what it found on the Hono
context (`src/http/context.ts`), so routes read the client, telemetry and SDK instead of
rebuilding them. The `/v1` routes are `src/rest.ts` (every response carries the rate-limit policy, every
operation its cache, cost and budget headers); the MCP endpoint is `src/http/mcp.ts`.
Anything unexpected is answered "internal error" with the request id, and the span records it.
`/health` runs none of this.

## Clients and auth

`MCPY_CLIENTS` maps names to keys (`name[/label]:key[:admin][:tools]`; keys may contain ":").
A `+`-joined list of tool names (the SDK's `ToolName`s plus the server's `usage` and `usage_log`)
limits a client's tools: `registerMcpyTools(server, api, { tools })` mounts only those, and REST
answers 403 on every other route. An unknown name is refused at startup. `USER_TOOLS` and
`ADMIN_TOOLS` (comma separated; unset: every tool) are the most each role may be given: a client
without a list gets its role's tools, and one whose list goes beyond them is refused at startup.
`/v1/admin/providers` and `/v1/admin/spending` are the admin role's alone, whatever its tools;
`/v1/admin/dashboard` reads usage, so it also needs `usage`.
A name may own several labeled keys (one per app); everything below (rate
limit, cap, usage) is per name, and the label only marks log rows.
A key is accepted as `Authorization: Bearer`, `X-API-Key`, or `?key=` (for
URL-only web agents). Each client has its own rate limit (Workers Rate
Limiting binding) and shows up by name in logs, traces and metrics. Failed
authentications are rate-limited per client IP. No keys configured means
every request is rejected. Cloudflare invocation logs are off because they
record full URLs, `?key=` included; mcpy's own logs never contain queries.
Request ids are always generated server-side.

Each client can also have a daily spending cap (`DAILY_BUDGET_USD`,
overridden per client by `CLIENT_DAILY_BUDGETS_USD`). The SDK takes a
`SpendLimit` in its call context: before an operation's first paid attempt
it asks the limit once, and over the cap it skips paid providers (free ones
and the cache still answer; if nothing does, `budget_exceeded`). Every
operation reports what its attempts cost, failed ones included. The server's
limit keeps each client's total for the UTC day in its own Durable Object
(`ClientBudget`). Costs are the providers' per-call estimates.
REST operation responses carry the call's cache status and cost, and the client's
spend, cap, remaining and reset as headers (`apps/server/src/call-headers.ts`; README lists them).

Usage: the server wraps the SDK it hands each request (usage/recorder.ts)
so every call yields log rows from its input and result: tool, query (URL or
search text), the other args as JSON (headers, body, script and cursor are
never logged), domain, store (one row per store for shopping_search and shopping_cards, with
that store's cost), status, error code and `error_detail` (the message and
details the caller got, from `toMcpyError`, so never an unexpected error's
own text), cache hit, attempts, duration and cost. The cost
comes through a spend limit wrapping the client's own, so failed calls count
too. Rows are written after the response to one `UsageLog` Durable Object
(one SQLite table for every client, 30 days); the `usage` / `usage_log`
tools and `/v1/usage` routes are SQL over it. A client sees only its own
rows; admins may ask for one client or all. The website reads running totals kept as rows arrive (`usage/rollup.ts`:
per hour and tool, per day and site, by client and key; built from the log the first time), never the log
itself except to list calls. The backend that served a call
comes from the SDK's `onServed` call-context hook (per store for shopping)
and is stored as an opaque number; only admins are shown its name.

Dashboard data: the admin-only `/v1/admin/dashboard` gives every client's
summary, the client x tool and day x tool stacks (usage/stacks.ts) and today's
spend per cap. The pages live elsewhere: the maintainers' dashboard (dash.ly.tl,
its own repository, behind Cloudflare Access) reads this route and
`/v1/usage/log` over a service binding with an admin key. The lytl deployment
answers on omnitoolkit.app and tools.ly.tl only (`workers_dev` and `preview_urls` off). Page
attempt spans also carry the target host, so telemetry has cost per domain too.

Owner alerts: the call context can also carry an `onQuota` sink. The chain
calls it when a paid provider fails with 402 (`out_of_credits`) or 429
(`rate_limited`); the alert names the provider, so it is for the host, never
for callers. The server's sink (`apps/server/src/alerts.ts`) pushes to
Pushover once per provider and kind per cooldown. The budget pushes once
when an add moves a client's day total past its warning line
(`CAP_WARNING_PERCENT` of the cap) and once when it passes the cap (the
budget object returns the exact total each add replaced, so float sums
cannot fire either twice).

## Accounts and the website

People sign in on the website (`apps/web`) and get keys, MCP access and a small daily budget with no
one adding them. Off unless the `ACCOUNTS` database, `SITE_URL` and `AUTH_SECRET` are all set
(`docs/SELF-SERVICE.md`). The SDK knows nothing of it: a signed-in person's request is a `Client` like
any other, with a `person` on it.

- **Who**: Better Auth on D1 (`accounts/auth.ts`): GitHub, Google, Apple, sessions, and OAuth for MCP
  clients. Loaded on the first sign-in request of an isolate, so tool calls never pay for it.
- **What they may do** is ours (`accounts/people.ts`): role, tools, cap. A person is named `u-` and 8
  characters in usage and telemetry, never their email; `MCPY_CLIENTS` may not use the form. They are
  created when first seen, and wait: until an admin approves them, with a budget and tools, they can
  sign in and nothing else (403 "waiting for approval"). `ADMIN_ACCOUNTS` names admins by provider account id and is read on every
  request. A person's tools never reach past their role's.
- **Credentials** (`accounts/resolve.ts`): an API key (stored as a SHA-256, works on `/v1` and `/mcp`) or an
  OAuth access token (`ota_`, opaque, `/mcp` only, checked against its expiry, its resource, its app and the
  person's standing consent on every call). So revoking, disconnecting and blocking take effect on the next
  request. `MCPY_CLIENTS` is asked when no account knows the key, and when the database cannot answer. A key
  may have its own daily cap and tools, and acts as an admin only when made for it. A session cookie works on
  `/api/site` and `/api/auth` only, never on `/v1` or `/mcp`: no other site can spend a person's budget
  through their browser. Changes on `/api/site` also need the site's own `Origin`.
- **Moving the server's keys** (`accounts/move-keys.ts`): an admin moves every `MCPY_CLIENTS` key into their
  account, same value, cap, role and tools, with its usage filed under `client` or `client-label`. The
  admin's own cap grows by the moved caps. The secret may keep the keys, as the fallback for a database
  outage; a revoked moved key is remembered, so the secret cannot let it back in. An admin's keys each have
  their own rate limit, and their caps page the owner, as configured clients' do.
- **An app's own user** (`accounts/split-key.ts`): an admin gives one of their keys a person of its own, with no
  account to sign in with. The key's cap becomes the person's; today's spending and the key's rows move too.
  Its cap still pages the owner, by the key's name.
- **Spending** (`accounts/spending.ts`): each person's cap (theirs, else `PERSON_DAILY_BUDGET_USD`), and one
  ceiling shared by everyone on the default cap (`SIGNED_IN_DAILY_BUDGET_USD`, the `@signed-in` budget
  object), because free accounts are cheap to make. Admins, and people whose cap an admin set, are outside
  it. Configured clients are trusted, so their cap is checked once and may be overshot by calls in flight
  (`SpendCheck`); people are not, so each paid attempt is counted before it runs (`SpendTake`), and a burst
  cannot pass a cap. When the budget cannot answer, a person gets free sources only.
- **Call fee** (`usage/recorder.ts`): every call a person makes, cache hits and free sources included, first
  takes `PERSON_CALL_FEE_USD` (default $0.00001) from their budgets, for the Worker, storage and log behind
  it. A person whose budget cannot hold it is refused `budget_exceeded` until midnight UTC, cache included.
  Admins and their own keys pay none; an app given its own user does. People never see it apart: it is part of
  a call's `cost_usd`, so their usage adds up to what their budget counts. The log keeps the fee part as
  `fee_usd`, shown to admins only; a budget that cannot answer waives it.
- **MCP sign-in** (`http/oauth.ts`): a 401 on `/mcp` names the protected-resource metadata, which names the
  authorization server; clients register themselves, and registering grants nothing until a person
  consents. The one scope is `mcp`: apps get no name or email. All of it answers on `SITE_URL`'s host only.
- **The site's API** (`src/site`) is `/api/site`; its pages are static files the Worker serves at a fixed
  list of paths (`site/pages.ts`), with a strict content security policy and no framing
  (`apps/web/public/_headers`). This reverses the 2026-11-25 rule that the server serves no pages: a
  self-service site needs its pages on its sign-in's origin. dash.ly.tl stays a separate app.
- **`apps/web`**: React, Tailwind, Untitled UI (copied into `src/untitled`, their style, not ours),
  ApexCharts, TanStack Query, Table and Virtual. A tool's color is a shade of its family's hue
  (`lib/tools.ts`), and every chart has a table view.

## User agents

Requests use a `UserAgentProfile` enum (`mcpy`, `chrome`,
`mobile`, `safari`, `firefox`, `googlebot`). The honest
`mcpy` profile is the default. Callers may choose a profile per call; the
engine can also retry a blocked direct fetch with a browser profile before
paying for the next provider.

## Tests

| Suite | What | Runs |
| --- | --- | --- |
| unit | every module with stubs | always |
| regression | one test per bug found in production or review | always |
| contract | provider adapters against recorded fixtures, validated by zod | always |
| structure | 300-line limit, no provider imports in MCP/REST, no raw `fetch` in providers | always |
| perf | latency budgets (cache hit, extraction) and response-size budgets | always |
| e2e | real Worker in workerd, MCP + REST, against elie.net | `npm run test:e2e` |
| live | real provider APIs | when provider keys are set |
