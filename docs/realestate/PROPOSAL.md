# Real estate research in mcpy: US and France

Status: `realestate_fr_property` built 2026-11-29; the other three tools are proposals (§7). Research done with mcpy itself (`web_search`, `web_fetch`,
`web_grep`, `shopping_search`); every source marked **verified** answered a live mcpy call that day.
Inspiration: `~/git/realty` (Paris qualification system, 5 MCP tools, ~30 sources).

The goal is everything an agent needs to research real estate: where a property is and what
it is, what it is exposed to, what it sold and rents for, how its market moves, what is listed
now, what money costs, the ways to invest, and the rules that change the answer.

## 1. What realty already teaches us

Realty is Paris-only and stateful (D1, queues, ingestion), but its contract decisions carry over:

- **Resolve first, then everything keys off one canonical place** (address → BAN point → parcel →
  BDNB building). Every other tool takes the resolved place, not a raw string.
- **Coverage is explicit.** Closed comps report which départements are loaded, so an empty answer
  reads as missing data, never as a quiet market. mcpy's "missing is missing, never zero".
- **Say what kind of figure it is.** Asking price vs recorded sale vs portal rent sample vs legal
  rent cap; flat DPE never presented as the building's; area-placed ads kept out of radius stats.
  This is a `basis` enum, not a provider name, so it fits "callers never see providers".
- **Like-for-like.** Comps measured against close matches (surface, rooms, floor), summarized apart
  from the radius market.
- **Free JSON beats paid rendering.** Bien'ici's own JSON endpoints serve listings for free; PAP,
  SeLoger and Figaro go through Firecrawl.

What realty should keep: the Paris dossier, listing tracking, rent-order PDF parsing. What mcpy
should own: curated, national-scale property and market answers for each country (§6),
that realty and any agent call. Realty then calls mcpy for listings and anything outside Paris.

## 2. Data sources

### France

| Need | Source | Access | Status |
| --- | --- | --- | --- |
| Geocode | BAN / Géoplateforme `data.geopf.fr/geocodage` | free, keyless | in realty |
| Parcel | IGN apicarto cadastre | free | in realty |
| Building facts | BDNB `api.bdnb.io` | free tier | in realty |
| Energy (DPE) | ADEME data-fair DPE dataset | free | in realty |
| Copropriété | RNIC (data.gouv tabular API) | free | in realty |
| Closed sales | DVF: `files.data.gouv.fr/geo-dvf/latest/csv/<year>/communes/<dep>/<insee>.csv` (one small file per commune, so no ingestion needed), `dvf-api.data.gouv.fr` | free | in realty (Paris only) |
| Risks | Géorisques `georisques.gouv.fr/api/v1` (GASPAR, flood, clay, radon, sites) | free, keyless | **verified** (Paris: flood, hazardous transport) |
| Planning | Géoplateforme WFS (PLU, SUP) | free | in realty |
| Rent caps | Paris open data, prefect orders (Paris, Lille, Lyon, Bordeaux, Montpellier...) | free | Paris in realty |
| Observed rents | OLL, Carte des loyers (ministry, per commune, on data.gouv) | free | OLL in realty; Carte candidate |
| Price indices | Notaires (immodecret stats), INSEE-Notaires index | free | in realty |
| Listings | Bien'ici `realEstateAds.json` | free JSON | **verified** |
| Listings | PAP, SeLoger, Figaro, leboncoin pages | paid render | in realty (Firecrawl) |
| STR | Inside Airbnb, Paris STR registry | free | in realty |
| Mortgage rates | Observatoire Crédit Logement/CSA (monthly; 3.49% avg Oct 2026), Banque de France Webstat | free | found |
| SCPI yields | data.gouv "Taux de distribution des SCPI, année par année"; ASPIM yearly (2025 avg 4.91%) | free | found |

### United States

| Need | Source | Access | Status |
| --- | --- | --- | --- |
| Geocode + FIPS, tract | Census Geocoder `geocoding.geo.census.gov` | free, keyless | **verified** |
| Demographics, rents, values by tract | Census ACS API | free key | found |
| Rent benchmarks | HUD Fair Market Rents / Small Area FMR by ZIP | free token, 60/min | found |
| Flood zone | FEMA NFHL ArcGIS `.../NFHL/MapServer/28/query` | free, keyless | **verified** (Miami Beach: zone AE, BFE 8) |
| Disasters, claims | OpenFEMA API | free, keyless | found |
| Market series | Zillow Research CSVs (ZHVI, ZORI, inventory, by metro/county/city/ZIP) | free, keyless | **verified** |
| Market series | Redfin Data Center (weekly/monthly tracker, by ZIP/neighborhood) | free downloads | page verified; S3 file URLs to confirm |
| Price index | FHFA HPI | free CSV | candidate |
| Mortgage rates | FRED `fredgraph.csv?id=MORTGAGE30US` | free, keyless | **verified** (7.21%, 2026-11-25) |
| Parcels, owners, assessments | County open data (NYC PLUTO + ACRIS + rolling sales on Socrata, Cook, LA...) | free, per county | **verified** (NYC PLUTO) |
| National records, AVM, comps | RentCast (50 req/month free, $74/1,000), ATTOM (trial, then contract), Cotality, Regrid parcels | paid | found |
| Listings | Zillow search pages | paid escalation | **verified** ($0.0043, 3 attempts, 15 s) |
| One home (value, rent, tax, history, similar sales) | Zillow page by address: `zillow.com/homes/<address>_rb/` | paid escalation | **verified** on 3 homes, 2 states, 2026-11-29 ($0.0038 to $0.0043) |
| One home, second opinion | Redfin home page | paid escalation | page loads ($0.0043); its fields not read yet |
| Listings | Redfin `stingray` JSON | blocked | **failed**: 403, 429, then a 402 from a paid source |
| Listings gateway | RealtyAPI (35 portals incl. Zillow, Redfin, Realtor, StreetEasy; 250 free/month; $0.005/call prepaid, or $49 for 20,000) | paid | found |
| MLS | RESO Web API | MLS membership + license only | out of reach |

There is no free national US source for recorded sales or parcels. That is the biggest asymmetry
with France, where DVF gives every sale since 2014 for free. US closed comps need either a paid
key or county-by-county adapters.

### RentCast: not needed to start

Read 2026-11-28 (docs and pricing, through mcpy). One key, US only:

| RentCast gives | Caveat |
| --- | --- |
| Property records, 150M+: attributes, HOA fee, features, zoning, owner, tax assessments and tax paid | field availability varies by county |
| Sale history and last sale price | **no prices in non-disclosure states** (Texas, Utah and about ten others), by its own docs |
| Value and rent AVM with a range and comps | comps are **listings** (asking prices), not closed sales |
| Active sale and rent listings, all 50 states, with days on market and MLS number | |
| ZIP market stats and monthly history: price, rent, $/sqft, days on market, listing counts, by type and bedrooms | built from **listings**: asking, not closed; ZIP only |
| Its own MCP server | thin, one tool per endpoint: what §6 is designed not to be |

Pricing: 50 requests a month free, then $74 for 1,000 ($0.06 over), $199 for 5,000 ($0.03),
$449 for 25,000 ($0.015). A property answer needs about four requests (record, value AVM, rent AVM,
listing), so ~$0.30 on the first tier ($0.074 a request) and ~$0.16 on the second ($0.04) before
caching; records keep for a
week, AVMs and listings for a day.

What it does not cover, so the free sources stay: hazards (FEMA NFHL, OpenFEMA), closed-sale
market series (Zillow ZHVI, Redfin sold data, FHFA), mortgage rates (FRED), official rent
benchmarks (HUD FMR/SAFMR), demographics (ACS), rules. And they check it: an AVM is compared with
the index-adjusted last sale and the closed market, and the answer says when they disagree.
France: nothing; DVF and the French sources stand.

## 3. Existing services and MCP servers

| Service | What it does | Use it or build? |
| --- | --- | --- |
| **data.gouv.fr MCP** (`https://mcp.data.gouv.fr/mcp`, official, keyless, experimental) | catalog search, query tabular resources | **Connect it** next to mcpy for long-tail French datasets (INSEE, fiscal income). Not a DVF query engine: raw files only |
| **Normi** (normi.fr) | DVF + DPE + BDNB as REST and MCP, comps, zonal stats, credits | Reference design for FR comps tools; paid |
| immoapi.app, moteurimmo | DVF APIs / listing aggregation | Alternatives, paid |
| **HasData Zillow MCP** | hosted, 2 read-only tools: search sale/rent/sold, read one property | Shows the minimum useful US listing contract |
| agentic-ops/real-estate-mcp (AGPL, demo) | search, valuation, mortgage math, investment analysis; Census and RentCast adapters | Ideas only; AGPL and demo-grade |
| necalli/real-estate-mcp | Redfin search, detail, market data | Ideas only |
| RentCast (with its own MCP), ATTOM, RealtyAPI | paid US APIs | none to start; RealtyAPI is the fallback if portal pages stop answering, RentCast only if its records prove worth ~70x the price (§2) |
| Realty (ours) | Paris dossier | Keep; make it an mcpy client |

## 4. Ways to invest (what an agent should be able to research)

Descriptive, not advice: these are the vehicles a research tool set must cover.

| Vehicle | US | France | Data mcpy already has or would need |
| --- | --- | --- | --- |
| Direct ownership (live in / rent long / rent furnished / short-term) | LLC, 30-year fixed loans | résidence principale, location nue, meublée (LMNP/LMP), SCI (IR or IS) | everything in §5 |
| Listed real estate | REITs, REIT ETFs (VNQ, O...) | SIIC on Euronext (Gecina, Covivio...) | **already there**: `stock_quote`, `stock_history`, `stock_fundamentals` (EDGAR is US only) |
| Non-listed funds | non-traded REITs, eREITs (Fundrise, RealtyMogul) | SCPI, OPCI, unit-linked real estate in assurance-vie | new: fund table (yield, price per share, vacancy, fees) |
| Fractional / crowdfunding | Arrived, syndications (often accredited only) | AMF-regulated platforms (Anaxago, Homunity, ClubFunding) | platform stats; delays and defaults are material and under-reported |
| Other structures | 1031 exchange, DSCR loans | nue-propriété / démembrement, viager | rules, not data |

## 5. What to know (the rules that change the answer)

France:
- **DPE rental ban**: G-rated homes cannot be newly let or renewed since 2025, F from 2028, E from
  2034 (verified). DPE calculation reform in 2026 (electricity coefficient) re-rates many flats.
- **Rent control** (encadrement) in Paris and a list of cities, plus IRL-indexed revisions.
- **Furnished letting**: since the 2025 finance law, LMNP depreciation is added back into the
  capital gain on sale (verified). The Le Meur law (2024) tightened tourist rentals: lower micro-BIC
  allowance, DPE requirement, local quotas.
- **Acquisition costs**: notary fees ~7-8% in the existing stock (départements may now charge up
  to 5% transfer duty). Lending: HCSF caps of 35% debt-to-income and 25 years.
- **Holding**: taxe foncière, copropriété charges and the multi-year works plan, IFI above €1.3M of
  net real estate. Capital gains exempt after 22 years (income tax) and 30 (social charges).

United States:
- **Insurance and climate**: flood zone (FEMA) drives mandatory flood insurance on mortgaged homes
  in SFHA; FL and CA insurance markets are the hidden carrying cost.
- **Property tax** varies by state and reassessment rule (California's Prop 13 vs annual reassessment).
- **Rental tax**: residential depreciation over 27.5 years, recapture on sale, passive loss limits,
  1031 exchanges to defer gains.
- **Foreign owners**: FIRPTA withholding of 15% of the gross price on sale (verified, IRS); France
  residents also file in France under the US-France treaty.
- **Local rules**: rent control and just-cause (NY, CA AB 1482, OR), STR bans and registries
  (NYC Local Law 18), HOA covenants.

These are not tools: the property tools report the rules that bite one home and the market tools the rules in
force at a place (§6), next to the figures they change (a G-rated flat's rent, an SFHA home's cost).

## 6. Four tools: a property and a market, per country

A caller asks about one of two things: **a property** (this flat, this house, this ad) or **a
market** (this place, this kind of home). mcpy answers each in one call, whole, from every source
that knows anything about it, merged and curated. Sources are the inventory in §2; none of them is
a tool. Listings, risks, sales, rents and rates are not tools either: they are what the answers
are made of.

The two questions are asked of two countries whose facts differ: a Carrez m² and a DPE class
against square feet and HOA dues, DVF's every sale against county deeds, a legal rent cap against
HUD's Fair Market Rent, a cadastral parcel against an APN. One schema for both would be a union of
nullable fields, half of them empty on every answer. So each country gets its own pair, with a
schema exact for that country and a description in its own terms:

| Question | United States | France |
| --- | --- | --- |
| One home | `realestate_us_property` | `realestate_fr_property` |
| One market | `realestate_us_market` | `realestate_fr_market` |

Naming: the SDK namespaces them (`mcpy.realestate.usProperty()`, `.usMarket()`, `.frProperty()`,
`.frMarket()`; mcpy's first namespace) and REST mirrors it (`/v1/realestate/us/property`). MCP
names stay flat with the domain first, like `stock_quote`: Claude's tool names allow only letters,
digits, `_` and `-`, so `realestate.us_property` cannot be an MCP name. France ships first and
alone; the US pair follows without touching it.

Shared, defined once (as crypto defines a coin's measures once): the section layout below, a
`coverage` per section (what was answered, what could not be and why), a `basis` per figure
(`recorded_sale`, `asking_price`, `index`, `official_reference`, `estimate`), the `conflict` shape,
the estimate shape (value, range, confidence, evidence). Each country fills it in its own units and
currency (m² and EUR; sqft and USD). As everywhere in mcpy: no provider names, categorical values
as `z.enum`s, answers under 50,000 characters. The tables below list both countries' sources per
section; each tool uses its own.

### `realestate_us_property`, `realestate_fr_property`: everything about one home

Input: an address, a listing URL or a point; optionally the facts the caller knows (surface,
rooms, floor, asking price), which sharpen the comparison.

| Section | What the caller gets | Merged from |
| --- | --- | --- |
| Place | canonical address, point and its precision, admin codes (FIPS, tract, ZIP; INSEE, IRIS, parcel) | BAN, cadastre; Census Geocoder |
| Facts | one value per field (type, surface, rooms, beds/baths, year, floor, lots, HOA or copro charges, energy class, heating), each with its basis; a `conflict` when sources disagree beyond tolerance (ad says 65 m², DPE says 58 m²: the ad likely counts non-Carrez area) | listing page, DPE, BDNB, RNIC; county assessor, portal page |
| Risks | one normalized list: hazard (`flood`, `coastal_flood`, `wildfire`, `earthquake`, `clay_shrink`, `radon`, `landslide`, `industrial`...), level (`none` to `very_high`), regulatory flag (SFHA, PPR) | Géorisques; FEMA NFHL, OpenFEMA |
| History | this property's recorded sales and its past listings with price cuts | DVF (same parcel and lot); county deeds, portal price history |
| Value | **one estimate with a range and a confidence**, and the evidence: the like-for-like sales used, each time-adjusted by the local index to today, plus the index-adjusted last sale and the local asking-to-closed gap | DVF, Notaires, Zillow/Redfin indices; county sales, portal estimates |
| Rent | **one estimate with a range**; a legal cap, where one applies, bounds it and says so | rent orders, OLL, Carte des loyers; HUD SAFMR, ACS, ZORI, rental ads |
| Costs and rules | property tax, charges, insurance flags; the rules that bite *this* home (G-rated: cannot be let; rent-capped zone; STR restrictions; SFHA: flood insurance required on a mortgage) | DPE timeline, city orders; FEMA, local registries |
| The ad (URL given) | asking price, days listed, price cuts, and asking vs the estimate (over or under, in %) | the portal page |

Curation rules: a field has one value and the reason it won (precedence per field, e.g. DPE over
ad for surface, assessor over portal for year); an area-placed ad never enters a radius statistic;
a flat's DPE is never the building's; comps are like-for-like first, radius market apart; an
estimate never hides how thin its evidence is.

### `realestate_us_market`, `realestate_fr_market`: everything about one place and segment

Input: a place at any level (ZIP, city, county, metro; quartier, arrondissement, commune,
département) or a point and radius; a segment (type, rooms, area range); buy or rent; a window.

| Section | What the caller gets | Merged from |
| --- | --- | --- |
| Now | one figure per measure, each with a defined meaning: closed price per m², asking price per m², asking-to-closed gap, rent per m² (observed and capped), gross yield, inventory, days on market, sale-to-list, share of price cuts | DVF, Notaires, Bien'ici and portal ads; Zillow, Redfin, county sales |
| Trend | one series per measure (monthly or quarterly), year-on-year and five-year change; series from several sources stitched with their basis, disagreements kept when they matter | DVF, Notaires index; ZHVI, ZORI, Redfin, FHFA |
| For sale now | the matching ads, deduplicated across portals (one home, one row), each priced against the closed market, best value first, with a cursor | Bien'ici, PAP, SeLoger, Figaro, leboncoin; Zillow, Realtor.com, Redfin, gateway fallback |
| Money | mortgage rates now and their trend; price-to-income for the place | Crédit Logement, Banque de France; FRED; INSEE Filosofi, ACS |
| People | population, income, vacancy, owner share, short-term rental density | INSEE, Inside Airbnb; ACS, Inside Airbnb |
| Rules here | what is in force at this place: rent control, STR rules, transfer tax rate, DPE timeline | city and prefect orders, département DMTO; state and city rules |

Listings live inside the market tools because "what is for sale here" is a market question, and inside
the property tools when the caller hands mcpy an ad. Neither belongs in `shopping_search`: a leboncoin
search for "appartement Paris 11" came back empty with 35 rows dropped by `title_match` (titles
say "Appartement 3 pièces 65 m²", not the place), and real estate filters on area, rooms and
energy class. The shopping machinery (per-region sites, readers, normalize, per-site reports,
cursor, listing-API fallback) is reused underneath.

### What an answer costs

Measured through mcpy on 2026-11-28/29 unless marked estimated; a cached answer costs nothing.

| Tool | Cost per uncached call | What is paid |
| --- | --- | --- |
| `realestate_fr_property` | $0; ~$0.004 for a PAP, SeLoger, Figaro or leboncoin ad URL (estimated, one render) | official sources and Bien'ici are free |
| `realestate_fr_market` | $0; up to ~$0.02 with the four paid portals (estimated) | DVF, rents, rates and Bien'ici are free |
| `realestate_us_property` | ~$0.004; ~$0.008 with Redfin as second opinion | Zillow page; the rest is free |
| `realestate_us_market` | ~$0.004 with listings, $0 without | one Zillow search page; series are free |

With RentCast a US property would be ~$0.16 to ~$0.30, so a $1 daily cap buys 3 to 6 homes instead
of over 100. A listing search that ends in failure still costs ~$0.006. The paid calls use the
fetch sources mcpy already has; no new fixed cost.

### Out of scope

- **Listed real estate** (REITs, REIT ETFs, SIIC) is already answered by `stock_quote`,
  `stock_history` and `stock_fundamentals`; check that Euronext tickers (GFC.PA) answer and say so
  in the descriptions.
- **Funds and platforms** (SCPI, OPCI, crowdfunding): not a property and not a place. Revisit once
  the two tools ship; until then the data.gouv SCPI dataset is one `web_fetch` away.
- **Calculators**: payments, yields and cash flow are the model's job, from the figures returned.

### How aggregation works

- **Sources are internal**: each is an adapter returning partial facts with a basis and a date;
  each is cached on its own terms (DVF a day, an index a week, an ad an hour) and calls compose
  cached parts, as stock quotes do.
- **Merge per field**: every capable source is asked at once; a per-field precedence picks the
  winner; values within tolerance agree; beyond it the answer carries a `conflict`.
- **Derived figures state their method**: time-adjusted comps (index ratio), the asking-to-closed
  gap, the estimate's range from the spread of adjusted comps, the yield from rent and price.
- **One home, one row**: ads are fingerprinted across portals (surface, rooms, floor, position,
  price band), as realty does with its marketing episodes.

## 7. Order

1. **Built** (2026-11-29; `docs/ARCHITECTURE.md`, Real estate) `realestate_fr_property`: port realty's sources and its curation (comps, DPE, rent, risks) to
   national scale, with DVF read per cadastral section.
2. `realestate_fr_market`: DVF aggregates, Notaires index, French portals.
3. `realestate_us_property`: Census, FEMA, county records (NYC first), portal pages.
4. `realestate_us_market`: Zillow and Redfin series, FRED, ACS, US portals.

## 8. Open decisions

- **No paid data subscription** (recommended): Zillow pages answer what RentCast would for ~1/70 of
  the price. Accepted with it: portals' terms forbid automated reads and a page can change or
  block; the answer then falls back to free sources and `coverage` says so.
- **Realty**: keep it as the Paris system (tracking, rent-order PDFs, ingestion) calling
  mcpy's `realestate_fr_property` and `realestate_fr_market` (recommended), or fold it in.
- **Redfin**: its JSON endpoint failed every source (403, 429, then 402). The usage log does not
  say which source sent the 402; worth checking before concluding Redfin is unreachable.
