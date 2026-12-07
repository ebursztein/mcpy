/**
 * The objects of a big JSON array one at a time: parsing the whole text at once
 * takes ten times its size in memory (a dense section of deeds is 5.7 MB, and a
 * Worker has 128 MB for every request it serves).
 */

import { ErrorCode } from "../enums.js";
import { ProviderFailure } from "../errors.js";
import type { ProviderCall } from "./types.js";

/** Each object of the first array in `text`, parsed on its own. Throws a SyntaxError when the text is cut or is no such array. */
export function* objectsOf(text: string): Generator<unknown> {
  const open = text.indexOf("[");
  if (open < 0) throw new SyntaxError("no array");
  let depth = 0;
  let start = 0;
  let quoted = false;
  for (let i = open + 1; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (quoted) {
      if (c === 92) i++; // the escaped character
      else if (c === 34) quoted = false;
    } else if (c === 34) quoted = true;
    else if (c === 123 && depth++ === 0) start = i;
    else if (c === 125 && --depth === 0) yield JSON.parse(text.slice(start, i + 1));
    else if (c === 93 && depth === 0) return;
  }
  throw new SyntaxError("the array is cut");
}

/** GET a JSON answer and read the objects of its array, keeping what `pick` returns for each. */
export async function getRows<T>(url: string, maxBytes: number, pick: (row: unknown) => T | undefined, call: ProviderCall, source: string): Promise<T[]> {
  const res = await call.http.send({ url, headers: { accept: "application/json" } }, { ...call.context, maxBytes: Math.max(maxBytes, call.context.maxBytes) });
  if (res.status >= 400) throw new ProviderFailure(ErrorCode.UpstreamFailed, `HTTP ${res.status} from ${source}`, res.status);
  const out: T[] = [];
  try {
    for (const row of objectsOf(res.text)) {
      const kept = pick(row);
      if (kept !== undefined) out.push(kept);
    }
  } catch (err) {
    if (err instanceof SyntaxError) throw new ProviderFailure(ErrorCode.BadResponse, `unexpected ${source} response: ${err.message}`, res.status);
    throw err;
  }
  return out;
}
