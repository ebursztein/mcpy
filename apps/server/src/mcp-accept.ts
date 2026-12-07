/**
 * The MCP transport answers with JSON or an event stream and refuses (406) a
 * client that does not name both. A missing Accept or a wildcard accepts both
 * (RFC 9110, 12.5.1) but names neither: Postman and curl send exactly that.
 */

const MCP_ACCEPT = "application/json, text/event-stream";

/** Whether the header accepts any media type; a weight of 0 refuses it. */
function acceptsAnything(accept: string | null): boolean {
  if (!accept?.trim()) return true;
  return accept.split(",").some((range) => {
    const [type, ...params] = range.split(";").map((part) => part.trim().toLowerCase());
    return type === "*/*" && !params.some((p) => /^q=0(\.0*)?$/.test(p));
  });
}

/** The request, naming both MCP media types when it accepts any. */
export function nameMcpMediaTypes(request: Request): Request {
  if (!acceptsAnything(request.headers.get("Accept"))) return request;
  const named = new Request(request);
  named.headers.set("Accept", MCP_ACCEPT);
  return named;
}
