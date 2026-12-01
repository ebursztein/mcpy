/**
 * Poshmark (US peer-to-peer resale; the seller grades the item). Probed
 * 2026-11-26 through mcpy's fetcher: /search serves the rows server-rendered
 * in window.__INITIAL_STATE__.$_search.gridData (48 per page, more.
 * is_next_max_id_present for a next page), and a listing page has the same
 * record under $_listing_details.listingDetails beside a JSON-LD Product.
 *
 * Pages are max_id=N: `page=2` is ignored and answers page 1 again (the bug
 * Shopishka had). sort_by=added_desc / price_asc / price_desc is applied;
 * price[] and condition are dropped by a redirect, so mcpy filters those on
 * the rows. The record's condition is a code from Poshmark's scale (nwt,
 * uln "like new", ug "good"); a row without one keeps the seller's own claim
 * from the title or description. Ported from Shopishka.
 */

import { FashionGrade, GradeBasis } from "../../services/shopping/fashion-schema.js";
import { ListingStatus, ShoppingSort } from "../../services/shopping/schema.js";
import { decodeEntities, jsonLd, looksBlocked } from "../readers/html.js";
import { assigned, pick } from "../readers/json.js";
import { q, str } from "../readers/values.js";
import { SiteKind, type RawListing, type ReadOutcome, type ShoppingSite, type SitePage } from "../types.js";
import { conditionOf, defectsIn, gradeOf, measurementsIn, sellerClaim } from "./grades.js";

const BASE = "https://poshmark.com";

const SORTS: Partial<Record<string, string>> = {
  [ShoppingSort.Newest]: "added_desc",
  [ShoppingSort.PriceLow]: "price_asc",
  [ShoppingSort.PriceHigh]: "price_desc",
  [ShoppingSort.Relevance]: "",
};

/** Poshmark's condition codes on our scale. */
const GRADES: Readonly<Record<string, FashionGrade>> = {
  nwt: FashionGrade.New,
  nwot: FashionGrade.New,
  ret: FashionGrade.New,
  uln: FashionGrade.Excellent,
  ug: FashionGrade.Good,
  uf: FashionGrade.Fair,
};

const STATUSES: Readonly<Record<string, ListingStatus>> = { available: ListingStatus.Available, reserved: ListingStatus.Reserved, sold_out: ListingStatus.SoldOut, not_for_sale: ListingStatus.SoldOut };

interface Picture {
  url?: string;
  url_large?: string;
}
interface Money {
  val?: string;
  currency_code?: string;
}
interface PoshListing {
  id?: string;
  title?: string;
  description?: string;
  price_amount?: Money;
  original_price_amount?: Money;
  size?: string;
  size_obj?: { display?: string; size_system?: string };
  brand?: string;
  condition?: string | null;
  inventory?: { status?: string };
  cover_shot?: Picture;
  pictures?: Picture[];
  colors?: { name?: string }[];
  catalog?: { department_obj?: { display?: string }; category_obj?: { display?: string }; category_feature_objs?: { display?: string }[] };
  creator_username?: string;
  first_published_at?: string;
}

/** Poshmark's listing slug: the title's words joined by "-". */
export function poshmarkSlug(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-");
}

const money = (m: Money | undefined): number | undefined => {
  const n = Number(m?.val);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

function row(l: PoshListing, item = false): RawListing | undefined {
  if (!l.id || !l.title) return undefined;
  const title = decodeEntities(l.title);
  const description = l.description ? decodeEntities(l.description) : undefined;
  const claim = sellerClaim(`${title}\n${description ?? ""}`);
  const grade = GRADES[l.condition ?? ""] ?? gradeOf(claim);
  const original = money(l.original_price_amount);
  const category = [l.catalog?.department_obj?.display, l.catalog?.category_obj?.display, ...(l.catalog?.category_feature_objs ?? []).map((c) => c.display)].filter(Boolean).join(" > ");
  const pictures = [l.cover_shot, ...(l.pictures ?? [])].map((p) => p?.url_large ?? p?.url).filter((u): u is string => !!u);
  return {
    url: `${BASE}/listing/${poshmarkSlug(title)}-${l.id}`,
    id: l.id,
    title,
    description,
    price: money(l.price_amount),
    currency: l.price_amount?.currency_code ?? "USD",
    condition: conditionOf(grade),
    grade,
    gradeBasis: grade ? GradeBasis.SellerClaim : undefined,
    status: STATUSES[l.inventory?.status ?? ""],
    postedAt: l.first_published_at,
    seller: l.creator_username,
    brand: l.brand ? decodeEntities(l.brand) : undefined,
    sizes: [l.size_obj?.display ?? l.size],
    sizeSystem: l.size_obj?.size_system,
    colors: (l.colors ?? []).map((c) => c.name),
    image: l.cover_shot?.url ?? pictures[0],
    images: item ? [...new Set(pictures)] : undefined,
    details: { Category: category || undefined, "Seller's condition": claim, "Original price": original ? `$${original}` : undefined },
  };
}

function readItem(page: SitePage): ReadOutcome {
  if (looksBlocked(page.content)) return { kind: "failed", failure: "blocked", detail: "challenge page" };
  const record = pick(assigned(page.content, "__INITIAL_STATE__"), ["$_listing_details", "listingDetails"]) as PoshListing | undefined;
  const product = jsonLd(page.content, "Product")[0];
  const fromLd: PoshListing | undefined = product
    ? { id: str(product["productID"]) ?? str(product["sku"]), title: str(product["name"]), description: str(product["description"], 10_000), price_amount: { val: str(pick(product, ["offers", "price"])), currency_code: str(pick(product, ["offers", "priceCurrency"])) } }
    : undefined;
  const r = row(record ?? fromLd ?? {}, true);
  if (!r) return { kind: "failed", failure: "redesigned", detail: "no listing record and no JSON-LD Product" };
  const description = record?.description ?? fromLd?.description;
  const claim = sellerClaim(`${r.title ?? ""}\n${description ?? ""}`);
  return {
    kind: "results",
    rows: [{ ...r, description, item: { measurements: measurementsIn(description), conditionNotes: claim ? [claim] : undefined, defects: defectsIn(description) } }],
  };
}

export const poshmark: ShoppingSite = {
  key: "poshmark",
  host: "poshmark.com",
  country: "us",
  currency: "USD",
  language: "en",
  kind: SiteKind.Marketplace,
  // Poshmark matches the description and the brand too.
  matchesLoosely: true,
  listingId: (url) => /^\/listing\/.*?([a-f0-9]{24})$/i.exec(url.pathname)?.[1],
  // Poshmark redirects /listing/item-<id> to the listing's own slug.
  itemUrl: (id) => (/^[a-f0-9]{24}$/i.test(id) ? `${BASE}/listing/item-${id}` : undefined),
  search(sq) {
    const sort = SORTS[sq.sort];
    return {
      url: `${BASE}/search?query=${q(sq.query)}&type=listings${sort ? `&sort_by=${sort}` : ""}${sq.page > 1 ? `&max_id=${sq.page}` : ""}`,
      applies: { sort: sort !== undefined },
    };
  },
  read(page) {
    if (looksBlocked(page.content)) return { kind: "failed", failure: "blocked", detail: "challenge page" };
    const grid = pick(assigned(page.content, "__INITIAL_STATE__"), ["$_search", "gridData"]) as { data?: PoshListing[]; more?: { is_next_max_id_present?: boolean } } | undefined;
    if (!grid || !Array.isArray(grid.data)) return { kind: "failed", failure: "redesigned", detail: "no $_search.gridData in the page state" };
    const rows = grid.data.map((l) => row(l)).filter((r): r is RawListing => !!r);
    if (!rows.length) return { kind: "empty" };
    return { kind: "results", rows, hasMore: grid.more?.is_next_max_id_present === true };
  },
  item: { request: (url) => ({ url }), read: readItem },
};
