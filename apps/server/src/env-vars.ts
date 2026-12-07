/** Readers for Worker vars: always strings, often unset. Shared by the server's settings (env.ts) and the accounts' (accounts/config.ts). */

import { z } from "zod";

/** Comma-separated list; `fallback` applies when the var is unset or empty. */
export const csv = <T extends z.ZodType<unknown, string>>(item: T, fallback: z.output<T>[] = []) =>
  z
    .string()
    .optional()
    .transform((v) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(item))
    .transform((list) => (list.length ? list : fallback));

export const intVar = (min: number, max: number, fallback: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? fallback : Number(v)))
    .pipe(z.number().int().min(min).max(max));

export const boolVar = z
  .enum(["true", "false"])
  .optional()
  .transform((v) => v === "true");

export const secret = z.string().min(1).optional();

/** Estimated USD per UTC day. */
export const usd = z.coerce.number().min(0).max(10_000);
