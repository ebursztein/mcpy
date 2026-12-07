# Fashion stores (from Shopishka)

Ported 2026-11-26 from the Shopishka Worker, probed through mcpy's own fetcher
the same day. Readers: `packages/mcpy/src/sites/fashion/`; fixtures:
`packages/mcpy/test/fixtures/shopping/fashion/`; contract tests:
`test/shopping/fashion-sites.test.ts`; live: `test/live/fashion.live.test.ts`.

| Key | Source | Pages | Applied by the site | Grade |
| --- | --- | --- | --- | --- |
| `therealreal` | `POST api.therealreal.com/graphql` (`productsSearch`, `product(slug)`), header `x-trr-version: 1`; direct fetch answers | opaque cursor (`pageInfo.endCursor`), 48 per page | nothing: sort and price are mcpy's on the rows | store grade: search's Condition attribute, the item's `condition` ("As Is" is poor); the item's Condition attribute is the inspector's notes |
| `poshmark` | `poshmark.com/search?type=listings` and `/listing/<slug>-<id>`, rows in `window.__INITIAL_STATE__`; direct fetch answers | `max_id=N` (`page=` is ignored: Shopishka repeated page 1), 48 per page | sort (`sort_by=added_desc`, `price_asc`, `price_desc`); `price[]` and `condition` are dropped by a redirect | seller's code: `nwt`/`nwot`/`ret` new, `uln` excellent, `ug` good, `uf` fair; otherwise the seller's written claim |
| `gilt` | `www.gilt.com/api/v3.5/catalog/products` and `/api/v4/products/<productContextId>`; DataDome blocks direct fetches, the fallback chain gets through (3 attempts, about $0.004) | 0-based page, 48 per page, `hideSoldOut=true` | nothing | only when the description states one: Gilt mixes retail and pre-owned |

Ids: RealReal's is the listing slug (what `product(slug)` takes), Poshmark's
the 24-hex listing id, Gilt's the productContextId; each site's `itemUrl`
turns one back into its listing page for `shopping_similar`.

Search rows carry no photos; `shopping_item` attaches them. Vinted's condition
scale also maps onto the grade (`neuf` new, `très bon état` very good, `bon
état` good, `satisfaisant` fair).

Still to add, cheap because each is just a site: Vestiaire Collective, Grailed,
Depop, ThredUp, Rebag, Fashionphile.
