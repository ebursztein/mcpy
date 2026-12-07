/**
 * The fashion parts of a listing and of a search: the resale grade scale,
 * sizes and colors. Stores state these in their own words; each site's
 * reader maps them here, and a word it cannot place is left out rather than
 * guessed (it stays in the row's details).
 */

import { z } from "zod";
import { enumOf } from "../../enums.js";
import { enumSet } from "../common.js";

/** Resale grade, best first: The RealReal's scale, which Poshmark's and Vinted's map onto. */
const fashionGrade = enumOf({
  New: "new",
  Pristine: "pristine",
  Excellent: "excellent",
  VeryGood: "very_good",
  Good: "good",
  Fair: "fair",
  Poor: "poor",
} as const);
export const FashionGrade = fashionGrade.values;
export const FashionGradeSchema = fashionGrade.schema;
export type FashionGrade = z.infer<typeof FashionGradeSchema>;
/** Best first, so "this grade or better" is an index comparison. */
export const FASHION_GRADE_ORDER: readonly FashionGrade[] = fashionGrade.schema.options;

/** Who stated the grade: the store after inspecting the item, or the seller. */
const gradeBasis = enumOf({ StoreGrade: "store_grade", SellerClaim: "seller_claim" } as const);
export const GradeBasis = gradeBasis.values;
export const GradeBasisSchema = gradeBasis.schema;
export type GradeBasis = z.infer<typeof GradeBasisSchema>;

const sizeSystem = enumOf({ Us: "us", Uk: "uk", Eu: "eu", It: "it", Fr: "fr", Jp: "jp" } as const);
export const SizeSystem = sizeSystem.values;
export const SizeSystemSchema = sizeSystem.schema;
export type SizeSystem = z.infer<typeof SizeSystemSchema>;

const color = enumOf({
  Black: "black",
  White: "white",
  Cream: "cream",
  Beige: "beige",
  Tan: "tan",
  Brown: "brown",
  Grey: "grey",
  Red: "red",
  Pink: "pink",
  Orange: "orange",
  Yellow: "yellow",
  Green: "green",
  Blue: "blue",
  Purple: "purple",
  Gold: "gold",
  Silver: "silver",
  Multi: "multi",
} as const);
export const Color = color.values;
export const ColorSchema = color.schema;
export type Color = z.infer<typeof ColorSchema>;

/** Store color names that are another name for one of ours. */
const COLOR_WORDS: Readonly<Record<string, Color>> = {
  gray: Color.Grey,
  navy: Color.Blue,
  burgundy: Color.Red,
  ivory: Color.Cream,
  camel: Color.Tan,
  multicolor: Color.Multi,
  "multi-color": Color.Multi,
  multicolour: Color.Multi,
};

/** A store's color name as one of ours, or undefined when it is not one. */
export function colorOf(name: string | undefined): Color | undefined {
  const word = name?.trim().toLowerCase();
  if (!word) return undefined;
  const parsed = ColorSchema.safeParse(word);
  return parsed.success ? parsed.data : COLOR_WORDS[word];
}

/** The fashion parts of a search query; only shopping_fashion takes them. */
export const fashionShape = {
  grade: FashionGradeSchema.optional().describe("This grade or better"),
  size: z.array(z.string().trim().min(1).max(20)).min(1).max(10).optional().describe('Sizes as the store states them, any matching, e.g. ["8", "8.5"], ["M"], ["One Size"]'),
  size_system: SizeSystemSchema.optional().describe("Which system size is in; listings stating another system are dropped"),
  color: enumSet(ColorSchema, 5).optional().describe("Any of these colors"),
};
