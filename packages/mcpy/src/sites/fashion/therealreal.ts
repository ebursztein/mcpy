/**
 * The RealReal (US consignment, every item graded by the store). Probed
 * 2026-11-26 through mcpy's fetcher: the storefront's GraphQL endpoint
 * (api.therealreal.com/graphql, header x-trr-version: 1) answers a plain
 * POST. productsSearch pages by an opaque cursor (pageInfo.endCursor); its
 * rows carry an empty slug, so the listing URL's last segment is the slug
 * product(slug) takes. In search the Condition attribute is the grade
 * ("Fair", "As Is"); on the item, product.condition is the grade and the
 * Condition attribute holds the inspector's notes. No sort or price filter
 * is sent: mcpy applies them on the rows. Ported from Shopishka.
 */

import { z } from "zod";
import { HttpMethod } from "../../enums.js";
import { GradeBasis } from "../../services/shopping/fashion-schema.js";
import { ListingStatus } from "../../services/shopping/schema.js";
import { bodyJson } from "../readers/json.js";
import { text } from "../readers/html.js";
import { SiteKind, type RawListing, type ReadOutcome, type ShoppingSite, type SitePage } from "../types.js";
import { conditionOf, defectsIn, gradeOf } from "./grades.js";

const ENDPOINT = "https://api.therealreal.com/graphql";
const PAGE_SIZE = 48;
const PRODUCT = "id slug name url condition availability images { url } price { final { formatted usdCents } original { formatted usdCents } }";
const SEARCH = `query McpySearch($query: String!, $first: Int!, $after: String) { productsSearch(query: $query, first: $first, after: $after, currency: USD, savedSizes: false) { edges { node { ${PRODUCT} brandUnion { ... on Artist { name } ... on Designer { name } } attributes { label type values } } } pageInfo { endCursor hasNextPage } } }`;
const DETAIL = `query McpyDetail($slug: String!) { product(slug: $slug) { ${PRODUCT} description brand { name } attributes { label type values measurement } returnPolicy { returnable description } } }`;

const Money = z.object({ formatted: z.string().nullish(), usdCents: z.number().nullish() }).nullish();
const Product = z.object({
  id: z.union([z.string(), z.number()]).nullish(),
  slug: z.string().nullish(),
  name: z.string().nullish(),
  url: z.string().nullish(),
  condition: z.string().nullish(),
  availability: z.string().nullish(),
  description: z.string().nullish(),
  brand: z.object({ name: z.string().nullish() }).nullish(),
  brandUnion: z.object({ name: z.string().nullish() }).nullish(),
  images: z.array(z.object({ url: z.string().nullish() })).nullish(),
  attributes: z.array(z.object({ label: z.string().nullish(), type: z.string().nullish(), values: z.array(z.string()).nullish(), measurement: z.boolean().nullish() })).nullish(),
  price: z.object({ final: Money, original: Money }).nullish(),
  returnPolicy: z.object({ returnable: z.boolean().nullish(), description: z.string().nullish() }).nullish(),
});
type Product = z.infer<typeof Product>;
const Errors = z.array(z.object({ message: z.string().nullish() })).nullish();
const SearchBody = z.object({
  data: z.object({ productsSearch: z.object({ edges: z.array(z.object({ node: Product.nullish() })), pageInfo: z.object({ endCursor: z.string().nullish(), hasNextPage: z.boolean().nullish() }).nullish() }).nullish() }).nullish(),
  errors: Errors,
});
const DetailBody = z.object({ data: z.object({ product: Product.nullish() }).nullish(), errors: Errors });

const STATUSES: Readonly<Record<string, ListingStatus>> = { AVAILABLE: ListingStatus.Available, ON_HOLD: ListingStatus.Reserved, SOLD: ListingStatus.SoldOut, UNAVAILABLE: ListingStatus.SoldOut };

const slugOf = (url: string): string | undefined => {
  try {
    return new URL(url).pathname.split("/").filter(Boolean).at(-1);
  } catch {
    return undefined;
  }
};

const values = (p: Product, label: string): string[] => p.attributes?.find((a) => a.label === label)?.values ?? [];

/** Short Condition values are grades ("Fair", "As Is"); long ones are the inspector's notes. */
const isGradeWord = (v: string): boolean => v.length <= 20 && gradeOf(v) !== undefined;

function row(p: Product, item = false): RawListing | undefined {
  if (!p.url || !p.name) return undefined;
  const conditionValues = values(p, "Condition");
  const grade = gradeOf(p.condition) ?? gradeOf(conditionValues.find(isGradeWord));
  const shoe = values(p, "Shoe Size");
  const sizes = shoe.length ? shoe : values(p, "Size");
  const final = p.price?.final?.usdCents ?? undefined;
  const original = p.price?.original?.usdCents ?? undefined;
  const skip = new Set(["Condition", "Color", "Size", "Shoe Size"]);
  const other = Object.fromEntries((p.attributes ?? []).filter((a) => a.label && a.values?.length && !skip.has(a.label) && !a.measurement).map((a) => [a.label!, a.values!.join(", ")]));
  const images = (p.images ?? []).map((i) => i.url).filter((u): u is string => !!u);
  return {
    url: p.url,
    // The slug is the id: product(slug) reads the item by it.
    id: slugOf(p.url),
    title: p.name,
    price: final !== undefined ? final / 100 : undefined,
    currency: "USD",
    condition: conditionOf(grade),
    grade,
    gradeBasis: grade ? GradeBasis.StoreGrade : undefined,
    status: STATUSES[p.availability ?? ""],
    brand: p.brand?.name ?? p.brandUnion?.name,
    sizes,
    sizeSystem: shoe.length ? "us" : undefined,
    colors: values(p, "Color"),
    image: images[0],
    images: item ? images : undefined,
    details: {
      ...other,
      Condition: p.condition ?? conditionValues.find(isGradeWord),
      "Original price": original !== undefined && original !== final ? p.price?.original?.formatted : undefined,
    },
  };
}

function graphqlFailure(errors: z.infer<typeof Errors>): ReadOutcome | undefined {
  return errors?.length ? { kind: "failed", failure: "redesigned", detail: `GraphQL: ${(errors[0]?.message ?? "error").slice(0, 150)}` } : undefined;
}

function readItem(page: SitePage): ReadOutcome {
  const parsed = DetailBody.safeParse(bodyJson(page.content));
  if (!parsed.success) return { kind: "failed", failure: "redesigned", detail: "not the product JSON" };
  const failure = graphqlFailure(parsed.data.errors);
  if (failure) return failure;
  const p = parsed.data.data?.product;
  if (!p) return { kind: "empty" };
  const r = row(p, true);
  if (!r) return { kind: "failed", failure: "redesigned", detail: "product without url or name" };
  const notes = values(p, "Condition").filter((v) => !isGradeWord(v));
  const description = p.description ? text(p.description.replace(/<\/li>/gi, ".</li>")) : undefined;
  const measured = (p.attributes ?? []).filter((a) => a.measurement && a.label && a.values?.length);
  return {
    kind: "results",
    rows: [
      {
        ...r,
        description,
        item: {
          measurements: measured.length ? Object.fromEntries(measured.map((a) => [a.label!, a.values!.join(", ")])) : undefined,
          conditionNotes: notes.length ? notes : undefined,
          defects: defectsIn(notes.join("\n")),
          returnPolicy: p.returnPolicy ? { returnable: p.returnPolicy.returnable ?? undefined, description: p.returnPolicy.description ?? undefined } : undefined,
        },
      },
    ],
  };
}

const graphql = (operationName: string, query: string, variables: object) => ({
  url: ENDPOINT,
  method: HttpMethod.Post,
  body: JSON.stringify({ operationName, query, variables }),
  headers: { "x-trr-version": "1", Accept: "application/json" },
});

export const therealreal: ShoppingSite = {
  key: "therealreal",
  host: "api.therealreal.com",
  listingHosts: ["www.therealreal.com"],
  country: "us",
  currency: "USD",
  language: "en",
  kind: SiteKind.Shop,
  pagesByCursor: true,
  listingId: (url) => (/^\/products\//.test(url.pathname) ? slugOf(url.href) : undefined),
  itemUrl: (id) => (/^[a-z0-9][a-z0-9-]{0,199}$/.test(id) ? `https://www.therealreal.com/products/${id}` : undefined),
  search: (sq) => graphql("McpySearch", SEARCH, { query: sq.query, first: PAGE_SIZE, after: sq.cursor ?? null }),
  read(page) {
    const parsed = SearchBody.safeParse(bodyJson(page.content));
    if (!parsed.success) return { kind: "failed", failure: "redesigned", detail: "not the productsSearch JSON" };
    const failure = graphqlFailure(parsed.data.errors);
    if (failure) return failure;
    const connection = parsed.data.data?.productsSearch;
    if (!connection) return { kind: "failed", failure: "redesigned", detail: "no productsSearch" };
    const rows = connection.edges.map((e) => (e.node ? row(e.node) : undefined)).filter((r): r is RawListing => !!r);
    if (!rows.length) return { kind: "empty" };
    const next = connection.pageInfo?.hasNextPage ? (connection.pageInfo.endCursor ?? undefined) : undefined;
    return { kind: "results", rows, hasMore: next !== undefined, nextCursor: next };
  },
  item: {
    request: (url) => graphql("McpyDetail", DETAIL, { slug: slugOf(url) ?? "" }),
    read: readItem,
  },
};
