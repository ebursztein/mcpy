/**
 * Tool outputs are open: their JSON Schema never says additionalProperties:
 * false. MCP clients keep the tool list they fetched (ChatGPT for days) and
 * check each answer against it, so a closed output schema turns every field
 * added later into a failed call until the client refreshes (crypto's
 * `unavailable`, 2026-12-08). Inputs stay strict (input.ts); validation of
 * what we send is unchanged.
 */

import type { StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import type { z } from "zod";

/** `schema` with every additionalProperties: false removed, at any depth. */
function opened(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(opened);
  if (!schema || typeof schema !== "object") return schema;
  return Object.fromEntries(Object.entries(schema).filter(([k, v]) => !(k === "additionalProperties" && v === false)).map(([k, v]) => [k, opened(v)]));
}

/** A tool's output schema as advertised: the same validation, a JSON Schema that lets fields be added. */
export function openOutput<S extends z.ZodType>(schema: S): StandardSchemaWithJSON<z.input<S>, z.output<S>> {
  const standard = schema["~standard"];
  return {
    "~standard": {
      ...standard,
      jsonSchema: {
        input: (options) => opened(standard.jsonSchema.input(options)) as Record<string, unknown>,
        output: (options) => opened(standard.jsonSchema.output(options)) as Record<string, unknown>,
      },
    },
  } as StandardSchemaWithJSON<z.input<S>, z.output<S>>;
}
