/**
 * shopping_item: one listing page read with the site's item reader, or the
 * default JSON-LD Product reader, plus the first `images` photos attached.
 * Card marketplaces are refused: their listing URL is a product page shared
 * by every seller, so no single offer can be read from it.
 */

import { ErrorCode } from "../../enums.js";
import { McpyError } from "../../errors.js";
import type { CallScope, Engine } from "../../engine/engine.js";
import { absoluteUrl, normalize } from "../../sites/normalize.js";
import { readItemPage } from "../../sites/readers/item.js";
import type { ItemFacts } from "../../sites/types.js";
import { fetchAndRead } from "./fetch-site.js";
import { ShoppingItemResultSchema, type ShoppingItemResult } from "./item-schema.js";
import { fetchPhotos } from "./photos.js";
import { combined, siteForUrl, type Op } from "./service.js";

const clip = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const texts = (vs: readonly string[] | undefined, max: number) => {
  const out = [...new Set((vs ?? []).map((v) => clip(v, max)).filter((v): v is string => !!v))].slice(0, 20);
  return out.length ? out : undefined;
};
const record = (r: Record<string, unknown> | undefined, keyMax: number, valueMax: number) => {
  const out = Object.fromEntries(
    Object.entries(r ?? {})
      .filter(([k, v]) => k.trim() && v !== null && v !== undefined && String(v).trim())
      .map(([k, v]) => [k.trim().slice(0, keyMax), String(v).trim().slice(0, valueMax)]),
  );
  return Object.keys(out).length ? out : undefined;
};

/** The listing page's own facts, each checked on its own: one bad field never fails the call. */
function facts(item: ItemFacts | undefined) {
  const policy = item?.returnPolicy;
  const returnPolicy = policy && (policy.returnable !== undefined || clip(policy.description, 1_000)) ? { returnable: policy.returnable, description: clip(policy.description, 1_000) } : undefined;
  return {
    measurements: record(item?.measurements, 100, 200),
    condition_notes: texts(item?.conditionNotes, 500),
    defects: texts(item?.defects, 500),
    return_policy: returnPolicy,
  };
}

export async function shoppingItemOp(engine: Engine, input: { url: string; images: number; max_age: number }, scope: CallScope): Op<ShoppingItemResult> {
  const startedAt = Date.now();
  const site = siteForUrl(input.url);
  if (!site) throw new McpyError(ErrorCode.InvalidInput, "not a listing on a supported shopping site", ["pass a url from shopping_search"]);
  if (site.product && !site.item) {
    throw new McpyError(ErrorCode.InvalidInput, "this site's listings are offers on a shared product page; shopping_search already returns every offer's fields", [
      "use the listing from shopping_search",
    ]);
  }
  const req = site.item?.request(input.url) ?? { url: input.url };
  const got = await fetchAndRead(engine, site, req, (p) => (site.item ? site.item.read(p) : readItemPage(p)), scope, input.max_age);
  const outcome = got.outcome;
  if (outcome.kind !== "results" || !outcome.rows[0]) {
    const why = outcome.kind === "failed" ? `${outcome.failure}: ${outcome.detail}` : "no listing on the page";
    throw new McpyError(ErrorCode.UpstreamFailed, `could not read the listing (${why})`);
  }
  const base = got.finalUrl ?? input.url;
  const r0 = outcome.rows[0];
  const listing = normalize(site, { ...r0, url: r0.url ?? input.url, details: undefined }, base);
  if (!listing) throw new McpyError(ErrorCode.UpstreamFailed, "the page is not a listing on this site");
  const images = [...new Set((r0.images ?? []).map((u) => absoluteUrl(u, base)).filter((u): u is string => !!u))].slice(0, 24);
  const wanted = images.length ? images : listing.image ? [listing.image] : [];
  const { photos, failures } = input.images ? await fetchPhotos(engine, wanted.slice(0, input.images), scope, input.max_age) : { photos: [], failures: [] };
  const served = got.served ?? combined([]);
  const result = ShoppingItemResultSchema.parse({
    ...listing,
    description: clip(r0.description, 10_000),
    images: images.length ? images : undefined,
    details: record(r0.details, 100, 500),
    ...facts(r0.item),
    photos: photos.length ? photos : undefined,
    photo_failures: failures.length ? failures : undefined,
    observed_at: new Date().toISOString(),
    meta: { cache: served.cache, latency_ms: Date.now() - startedAt, attempts: served.attempts },
  });
  // Photo bytes are not output an agent reads as text.
  const outputChars = JSON.stringify({ ...result, photos: result.photos?.map(({ data: _d, ...p }) => p) }).length;
  return { result, served, outputChars };
}
