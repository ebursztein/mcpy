/**
 * GET query strings are untyped text. Each route's own input schema says what
 * a field is, so `marketplaces=ebay,cardmarket` becomes a list where the tool
 * takes a list and `language=fr` stays one value where it takes one value.
 *
 *   lists:    comma-separated or repeated (sites=a.com,b.org or sites=a.com&sites=b.org)
 *   numbers:  max_results=20, min_price=12.5
 *   booleans: literal=true
 *   maps:     JSON (attributes={"Set":["Base Set"]})
 *
 * Anything else is passed as text; the schema then validates it, and refuses
 * a parameter the tool does not take.
 */

import type { z } from "zod";

type Kind = "text" | "number" | "boolean" | "list" | "map";
type Def = { type: string; innerType?: z.ZodType; in?: z.ZodType; out?: z.ZodType; element?: z.ZodType; shape?: Record<string, z.ZodType> };

const defOf = (schema: z.ZodType): Def => (schema as unknown as { _zod: { def: Def } })._zod.def;

/** The schema under its wrappers (optional, default, refine, preprocess...). */
function core(schema: z.ZodType): z.ZodType {
  let s = schema;
  for (let depth = 0; depth < 20; depth++) {
    const def = defOf(s);
    if (def.innerType) s = def.innerType;
    else if (def.type === "pipe" && def.in && def.out) s = defOf(def.in).type === "transform" ? def.out : def.in;
    else return s;
  }
  return s;
}

function kindOf(schema: z.ZodType): { kind: Kind; item?: Kind } {
  const def = defOf(core(schema));
  switch (def.type) {
    case "number":
      return { kind: "number" };
    case "boolean":
      return { kind: "boolean" };
    case "array":
      return { kind: "list", item: def.element ? kindOf(def.element).kind : "text" };
    case "object":
    case "record":
      return { kind: "map" };
    default:
      return { kind: "text" };
  }
}

function scalar(kind: Kind | undefined, v: string): unknown {
  if (kind === "number" && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (kind === "boolean" && (v === "true" || v === "false")) return v === "true";
  if (kind === "map") {
    try {
      return JSON.parse(v) as unknown;
    } catch {
      return v;
    }
  }
  return v;
}

/** The fields an input schema takes, by name. */
export function fieldsOf(schema: z.ZodType): Record<string, z.ZodType> {
  return defOf(core(schema)).shape ?? {};
}

/** Query parameters as the input the route's schema expects. */
export function fromQuery(params: URLSearchParams, schema: z.ZodType): Record<string, unknown> {
  const fields = fieldsOf(schema);
  const out: Record<string, unknown> = {};
  for (const key of new Set(params.keys())) {
    if (key === "key") continue; // credentials, not input
    const values = params.getAll(key);
    const field = fields[key];
    const { kind, item } = field ? kindOf(field) : { kind: undefined, item: undefined };
    if (kind === "list") {
      out[key] = values
        .flatMap((v) => v.split(","))
        .map((v) => v.trim())
        .filter(Boolean)
        .map((v) => scalar(item, v));
    } else {
      // A repeated single value stays a list, so the schema reports it.
      const read = values.map((v) => scalar(kind, v));
      out[key] = read.length === 1 ? read[0] : read;
    }
  }
  return out;
}
