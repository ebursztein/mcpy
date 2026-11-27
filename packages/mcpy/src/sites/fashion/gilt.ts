/**
 * Gilt (US flash-sale designer retail, some pre-owned). The JSON endpoints
 * of Gilt's discovery client: /api/v3.5/catalog/products (search, 0-based
 * page, hideSoldOut) and /api/v4/products/<productContextId> (the item).
 * No custom header is sent, so every page source can fetch them: Gilt
 * answers direct requests with a DataDome challenge; mcpy's fallback
 * chain fetches them (probed 2026-11-26: 3 attempts, $0.004), which replaces
 * Shopishka's Firecrawl retry. Gilt sells new retail goods and pre-owned
 * ones without saying which on the row, so a grade is set only when the
 * description states one ("Condition: excellent"). Sizes are the ones in
 * stock. Ported from Shopishka with its recorded fixtures.
 */

import { z } from "zod";
import { GradeBasis } from "../../services/shopping/fashion-schema.js";
import { ListingStatus } from "../../services/shopping/schema.js";
import { looksBlocked, text } from "../readers/html.js";
import { bodyJson } from "../readers/json.js";
import { q } from "../readers/values.js";
import { SiteKind, type RawListing, type ReadOutcome, type ShoppingSite, type SitePage } from "../types.js";
import { conditionOf, gradeOf, measurementsIn } from "./grades.js";

const BASE = "https://www.gilt.com";
const PAGE_SIZE = 48;

const optionalText = z.string().nullish();
const Product = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
  productPage: z.string().min(1),
  brand: optionalText,
  listPriceMin: z.number().nullish(),
  msrpMin: z.number().nullish(),
  showMsrp: z.boolean().nullish(),
  inventory: z.number().nullish(),
  totalInventory: z.number().nullish(),
  imageUrls: z.record(z.string(), z.string()).nullish(),
  shortDescription: optionalText,
  class: optionalText,
  department: optionalText,
  division: z.array(z.string()).nullish(),
  skus: z.array(z.object({ sizeDisplay: optionalText, size: optionalText, colorDisplay: optionalText, color: optionalText, inventory: z.number().nullish(), features: optionalText })).nullish(),
  isFinalSale: z.boolean().nullish(),
  returnMessage: optionalText,
  enrichedFeatures: z.array(z.object({ title: z.string(), content: z.string() })).nullish(),
  attributes: z.object({ colors: z.array(z.object({ display_value: optionalText, images_zoom: z.array(z.string()).nullish(), images_detail: z.array(z.string()).nullish() })).nullish() }).nullish(),
});
type Product = z.infer<typeof Product>;
const SearchBody = z.object({ data: z.array(Product), meta: z.object({ currentPage: z.number().int(), totalPages: z.number().int() }) });
const ItemBody = z.object({ data: Product });

/** Search colorDisplay can be a swatch image URL rather than a color name. */
const isUrl = (v: string): boolean => /^(?:https?:)?\/\//i.test(v);

function describe(p: Product): string {
  return [...new Set([p.shortDescription, ...(p.enrichedFeatures ?? []).map((f) => f.content), ...(p.skus ?? []).map((s) => s.features)].filter((v): v is string => !!v))]
    .map((v) => text(v.replace(/<\/li>/gi, ".</li>").replace(/<br\s*\/?>/gi, "\n")) ?? "")
    .filter(Boolean)
    .join("\n");
}

function row(p: Product, item = false): RawListing {
  const inStock = (p.skus ?? []).filter((s) => (s.inventory ?? 0) > 0);
  const description = describe(p);
  const grade = gradeOf(/\bcondition\s*:\s*(pristine|excellent|very good|good|fair|poor|new with tags|like new|new)\b/i.exec(description)?.[1]);
  const sources = p.imageUrls ?? {};
  const gallery = (p.attributes?.colors ?? []).flatMap((c) => c.images_zoom ?? c.images_detail ?? []);
  const images = [...gallery, sources["PRODUCT_LIST_MOBILE_HIGH_RES"], sources["PRODUCT_LIST_MOBILE_HIGH_RES_ALT"], sources["PRODUCT_LIST"], sources["PRODUCT_LIST_ALT"]].filter((u): u is string => !!u);
  const stock = p.totalInventory ?? p.inventory;
  const msrp = p.showMsrp && p.msrpMin ? p.msrpMin / 100 : undefined;
  return {
    url: new URL(p.productPage, BASE).href,
    id: String(p.id),
    title: text(p.name) ?? p.name,
    price: p.listPriceMin ? p.listPriceMin / 100 : undefined,
    currency: "USD",
    condition: conditionOf(grade),
    grade,
    gradeBasis: grade ? GradeBasis.StoreGrade : undefined,
    status: stock === undefined || stock === null ? undefined : stock > 0 ? ListingStatus.Available : ListingStatus.SoldOut,
    brand: p.brand,
    sizes: inStock.map((s) => s.sizeDisplay ?? s.size),
    colors: [...inStock.map((s) => s.color ?? s.colorDisplay), ...(p.attributes?.colors ?? []).map((c) => c.display_value)].filter((c) => c && !isUrl(c)),
    image: sources["PRODUCT_LIST_MOBILE"] ?? sources["PRODUCT_LIST"] ?? images[0],
    images: item ? [...new Set(images)] : undefined,
    description: item ? description || undefined : undefined,
    details: { Category: [...(p.division ?? []), p.department, p.class].filter(Boolean).join(" > ") || undefined, "Compare at": msrp ? `$${msrp}` : undefined, "Final sale": p.isFinalSale ?? undefined },
  };
}

function parse<S extends z.ZodType>(page: SitePage, schema: S): { ok: z.infer<S> } | { outcome: ReadOutcome } {
  if (looksBlocked(page.content)) return { outcome: { kind: "failed", failure: "blocked", detail: "DataDome challenge" } };
  const parsed = schema.safeParse(bodyJson(page.content));
  return parsed.success ? { ok: parsed.data } : { outcome: { kind: "failed", failure: "redesigned", detail: "not Gilt's product JSON" } };
}

function readItem(page: SitePage): ReadOutcome {
  const got = parse(page, ItemBody);
  if ("outcome" in got) return got.outcome;
  const p = got.ok.data;
  const fit = (p.enrichedFeatures ?? []).filter((f) => /size\s*&\s*fit|measurements/i.test(f.title)).map((f) => text(f.content) ?? "").join("\n");
  const measured = measurementsIn(fit);
  return {
    kind: "results",
    rows: [
      {
        ...row(p, true),
        item: {
          measurements: fit ? { ...measured, "Size & fit": fit.slice(0, 200) } : undefined,
          // Not final sale alone does not establish that the item can be returned.
          returnPolicy: p.returnMessage || p.isFinalSale !== undefined ? { returnable: p.isFinalSale === true ? false : undefined, description: p.returnMessage ? text(p.returnMessage) : undefined } : undefined,
        },
      },
    ],
  };
}

export const gilt: ShoppingSite = {
  key: "gilt",
  host: "www.gilt.com",
  country: "us",
  currency: "USD",
  language: "en",
  kind: SiteKind.Shop,
  listingId: (url) => (url.pathname.startsWith("/p/") ? (url.searchParams.get("productContextId") ?? undefined) : undefined),
  // The item is read by its id alone (item.request), so any /p/ path serves.
  itemUrl: (id) => (/^\d{1,16}$/.test(id) ? `${BASE}/p/item/?productContextId=${id}` : undefined),
  search: (sq) => ({ url: `${BASE}/api/v3.5/catalog/products?q=${q(sq.query)}&pageSize=${PAGE_SIZE}&page=${sq.page - 1}&hideSoldOut=true` }),
  read(page) {
    const got = parse(page, SearchBody);
    if ("outcome" in got) return got.outcome;
    const { data, meta } = got.ok;
    if (!data.length) return { kind: "empty" };
    return { kind: "results", rows: data.map((p) => row(p)), hasMore: meta.currentPage + 1 < meta.totalPages };
  },
  item: {
    request(url) {
      const id = new URL(url).searchParams.get("productContextId") ?? "";
      return { url: `${BASE}/api/v4/products/${/^\d{1,16}$/.test(id) ? id : "0"}` };
    },
    read: readItem,
  },
};
