/**
 * How shopping_similar turns one listing into a search and ranks what comes
 * back, per mode. Ported from Shopishka: the query is built from the item's
 * brand, category, colors and title; candidates are scored on shared title
 * words, brand, category, colors and shape words (toe, heel, bag type...).
 */

import { z } from "zod";
import { enumOf } from "../../enums.js";
import type { Listing } from "./schema.js";

const similarMode = enumOf({ Exact: "exact", Style: "style", Cheaper: "cheaper", SameBrand: "same_brand", SameCategory: "same_category", SameShape: "same_shape" } as const);
export const SimilarMode = similarMode.values;
export const SimilarModeSchema = similarMode.schema;
export type SimilarMode = z.infer<typeof SimilarModeSchema>;

/** The parts of a listing similarity looks at. */
export interface Item {
  title: string;
  brand?: string;
  colors?: readonly string[];
  /** The store's category path, most specific last. */
  category?: string;
  description?: string;
  price?: Listing["price"];
}

export function itemOf(l: Listing & { description?: string }): Item {
  const category = l.details?.["Category"]?.split(/\s*>\s*/).filter(Boolean).at(-1);
  return { title: l.title, brand: l.brand, colors: l.colors, category, description: l.description, price: l.price };
}

const SHAPES = [
  ["over the knee", "knee high", "mid calf", "ankle", "tall boot"],
  ["pointed toe", "round toe", "square toe", "almond toe", "open toe"],
  ["stiletto", "block heel", "stacked heel", "kitten heel", "wedge", "flat"],
  ["riding boot", "western boot", "combat boot", "chelsea boot"],
  ["tote", "shoulder bag", "crossbody", "clutch", "bucket bag", "hobo", "satchel", "backpack", "flap bag"],
  ["mini dress", "midi dress", "maxi dress"],
  ["wide leg", "straight leg", "skinny", "bootcut", "flare"],
] as const;

export function shapesOf(item: Item): string[] {
  const text = `${item.title} ${item.description ?? ""}`.toLowerCase().replace(/[-_]/g, " ");
  return SHAPES.map((group) => group.find((f) => text.includes(f))).filter((f): f is NonNullable<typeof f> => !!f);
}

const words = (v: string): Set<string> => new Set(v.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

/** The search one listing becomes, per mode. */
export function similarQuery(item: Item, mode: SimilarMode): string {
  const title = item.title.split(/\s+/).slice(0, 8).join(" ");
  const colors = (item.colors ?? []).slice(0, 2);
  const shapes = shapesOf(item);
  const parts: (string | undefined)[] = {
    exact: [item.brand, title],
    same_brand: [item.brand, item.category],
    same_category: [item.category, ...colors],
    same_shape: shapes.length ? [...shapes] : [title],
    cheaper: [item.category, ...colors, title],
    style: [item.category, ...colors, title],
  }[mode];
  // Each word once: "CHANEL Chanel Classic Flap" searches as "CHANEL Classic Flap".
  const seen = new Set<string>();
  return parts
    .filter((p): p is string => !!p)
    .join(" ")
    .split(/\s+/)
    .filter((w) => {
      const k = w.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .join(" ")
    .slice(0, 300);
}

const same = (a: string | undefined, b: string | undefined): boolean => !!a && !!b && a.toLowerCase() === b.toLowerCase();

export function isCheaper(candidate: Item, source: Item): boolean {
  return !!source.price && !!candidate.price && source.price.currency === candidate.price.currency && candidate.price.amount < source.price.amount;
}

/** No shape group where the two disagree, and at least one shape in common (any candidate when the source states none). */
export function compatibleShape(candidate: Item, source: Item): boolean {
  const from = new Set(shapesOf(source));
  if (!from.size) return true;
  const to = new Set(shapesOf(candidate));
  for (const group of SHAPES) {
    const a = group.find((f) => from.has(f));
    const b = group.find((f) => to.has(f));
    if (a && b && a !== b) return false;
  }
  return [...from].some((f) => to.has(f));
}

export function similarity(candidate: Item, source: Item, mode: SimilarMode): number {
  const a = words(candidate.title);
  const b = words(source.title);
  const overlap = [...a].filter((w) => b.has(w)).length;
  let score = overlap / Math.max(1, new Set([...a, ...b]).size);
  if (same(candidate.brand, source.brand)) score += mode === SimilarMode.SameBrand || mode === SimilarMode.Exact ? 3 : 1;
  if (same(candidate.category, source.category)) score += 2;
  if ((candidate.colors ?? []).some((c) => (source.colors ?? []).includes(c))) score += 1;
  if (mode === SimilarMode.SameShape) {
    const from = new Set(shapesOf(source));
    score += shapesOf(candidate).filter((f) => from.has(f)).length * 3;
  }
  if (mode === SimilarMode.Cheaper && isCheaper(candidate, source)) score += 2;
  return score;
}
