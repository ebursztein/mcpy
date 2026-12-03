/**
 * Tool inputs are strict: a parameter the tool does not take is an error,
 * never silently dropped (an agent that sends `game` to the wrong tool must
 * hear about it). Every public input schema is built with `strictInput`.
 *
 * MCP clients get the same JSON Schema (with additionalProperties: false),
 * but validation stays in the SDK (`Mcpy.run`) rather than the MCP server, so
 * a bad call is answered with mcpy's error body and recorded like any other.
 */

import type { StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ErrorCode } from "../enums.js";
import { McpyError } from "../errors.js";

export const UNSUPPORTED_PARAMETER = "unsupported parameter";

/**
 * z.strictObject whose unknown-key message names each key, with a hint for
 * the ones callers are known to send by mistake ("use shopping_cards").
 */
export function strictInput<T extends z.ZodRawShape>(shape: T, hints: Readonly<Record<string, string>> = {}) {
  return z.strictObject(shape, {
    error: (issue) => (issue.code === "unrecognized_keys" ? issue.keys.map((k) => `${k}: ${hints[k] ?? UNSUPPORTED_PARAMETER}`).join("; ") : undefined),
  });
}

/**
 * Accept and drop parameters a tool no longer takes. MCP clients keep the tool
 * list they saw when the connector was added (ChatGPT, Claude desktop) and send
 * the old parameters until someone refreshes it, so removing a parameter that
 * changed nothing about the answer (a tuning knob) must not break them. A
 * parameter that narrowed the answer (a filter) is refused with a hint instead.
 * The advertised JSON Schema stays the current one; TypeScript callers see the
 * current input type.
 */
export function retired<S extends z.ZodType>(schema: S, keys: readonly string[]): S {
  const drop = (value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const rest: Record<string, unknown> = { ...(value as Record<string, unknown>) };
    for (const key of keys) delete rest[key];
    return rest;
  };
  return z.preprocess(drop, schema) as unknown as S;
}

/**
 * The schema as the MCP server sees it: the same JSON Schema for tools/list,
 * and a validator that accepts anything, so the raw arguments reach the
 * handler and `Mcpy.run` validates (and the usage log records) them.
 */
export function advertised<S extends z.ZodType>(schema: S): StandardSchemaWithJSON<z.input<S>, z.input<S>> {
  return {
    "~standard": {
      version: 1,
      vendor: "mcpy",
      validate: (value: unknown) => ({ value: value as z.input<S> }),
      jsonSchema: schema["~standard"].jsonSchema,
    },
  } as StandardSchemaWithJSON<z.input<S>, z.input<S>>;
}

/** The caller-facing error for input a schema refused: one detail per problem. */
export function invalidInput(error: z.ZodError): McpyError {
  // An unknown-key issue's message already names each key (strictInput); a nested one
  // ("requests.3") gets its path in front of each key, so the caller knows which.
  const at = (path: PropertyKey[]) => (path.length ? `${path.join(".")}.` : "");
  const details = error.issues.map((i) =>
    i.code === "unrecognized_keys"
      ? i.message
          .split("; ")
          .map((part) => at(i.path) + part)
          .join("; ")
      : `${i.path.join(".") || "input"}: ${i.message}`,
  );
  const unsupported = error.issues.every((i) => i.code === "unrecognized_keys");
  return new McpyError(ErrorCode.InvalidInput, unsupported ? UNSUPPORTED_PARAMETER : "invalid input", details);
}
