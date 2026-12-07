/**
 * shopping_item: one listing read from its own page, with what only the page
 * states (full description, every photo, item specifics and, for fashion,
 * measurements, condition notes, disclosed defects and the return policy).
 * Photos are attached: over MCP as image content beside the listing, over
 * REST as base64 in `photos`.
 */

import { z } from "zod";
import { strictInput } from "../../api/input.js";
import { enumOf } from "../../enums.js";
import { maxAgeField, ResultMetaSchema } from "../../schemas.js";
import { TimestampSchema, UrlSchema } from "../common.js";
import { ListingSchema } from "./schema.js";

export const MAX_ATTACHED_PHOTOS = 4;
/** A photo larger than this is listed in images but not attached. */
export const MAX_PHOTO_BYTES = 1_000_000;

export const ShoppingItemInputSchema = strictInput({
  url: UrlSchema.describe("A listing url from shopping_search, shopping_cards, shopping_fashion or shopping_similar"),
  images: z.number().int().min(0).max(MAX_ATTACHED_PHOTOS).default(1).describe("Photos to attach (the first ones), 0 for none"),
  max_age: maxAgeField(900),
});

const ReturnPolicySchema = z.object({
  returnable: z.boolean().optional().describe("Absent when the store does not say"),
  description: z.string().max(1_000).optional(),
});

/** The image types MCP clients show: a photo in any other (AVIF, SVG...) is reported as a failure. */
const photoMime = enumOf({ Jpeg: "image/jpeg", Png: "image/png", Webp: "image/webp", Gif: "image/gif" } as const);
export const PhotoMime = photoMime.values;
export const PhotoMimeSchema = photoMime.schema;
export type PhotoMime = z.infer<typeof PhotoMimeSchema>;

export const PhotoSchema = z.object({
  url: UrlSchema,
  mime_type: PhotoMimeSchema,
  bytes: z.number().int().positive(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  data: z.string().optional().describe("Base64; over MCP the photo is an image content block instead"),
});
export type Photo = z.infer<typeof PhotoSchema>;

export const ShoppingItemResultSchema = ListingSchema.omit({ details: true, match: true }).extend({
  description: z.string().max(10_000).optional(),
  images: z.array(UrlSchema).max(24).optional(),
  details: z.record(z.string().min(1).max(100), z.string().max(500)).optional(),
  measurements: z.record(z.string().min(1).max(100), z.string().max(200)).optional().describe("As the store states them, e.g. Heel: 3.5 in"),
  condition_notes: z.array(z.string().min(1).max(500)).max(20).optional().describe("The store's or seller's own words on the condition"),
  defects: z.array(z.string().min(1).max(500)).max(20).optional().describe("Wear and flaws the listing discloses"),
  return_policy: ReturnPolicySchema.optional(),
  photos: z.array(PhotoSchema).max(MAX_ATTACHED_PHOTOS).optional(),
  photo_failures: z.array(z.object({ url: UrlSchema, reason: z.string().max(200) })).max(MAX_ATTACHED_PHOTOS).optional(),
  observed_at: TimestampSchema,
  meta: ResultMetaSchema,
});

export type ShoppingItemInput = z.input<typeof ShoppingItemInputSchema>;
export type ShoppingItemResult = z.infer<typeof ShoppingItemResultSchema>;
