import { ErrorCode } from "../enums.js";
import { McpyError } from "../errors.js";

const PRIVATE_HOST = [
  /^localhost$/i,
  /\.localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /\.home\.arpa$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // carrier-grade NAT
  /^0\./,
  /^192\.0\.0\./, // IETF protocol assignments
  /^192\.0\.2\./, // documentation
  /^198\.(1[89])\./, // benchmarking
  /^198\.51\.100\./, // documentation
  /^203\.0\.113\./, // documentation
  /^(22[4-9]|23\d)\./, // multicast
  /^(24\d|25[0-5])\./, // reserved and broadcast
];

/** IPv6 literals (brackets stripped) that are loopback, unspecified, private or IPv4-mapped. */
const PRIVATE_IPV6 = [
  /^::1?$/, // loopback, unspecified
  /^f[cd][0-9a-f]{2}:/i, // unique local
  /^fe[89ab][0-9a-f]:/i, // link local
  /^ff[0-9a-f]{2}:/i, // multicast
  /^::ffff:/i, // IPv4-mapped
  /^64:ff9b:/i, // NAT64
  /^2001:db8:/i, // documentation
];

/** Lowercased host with brackets and a trailing root dot removed ("localhost." is "localhost"). */
function canonicalHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
}

export function isPrivateHost(hostname: string): boolean {
  const host = canonicalHost(hostname);
  if (host.includes(":")) return PRIVATE_IPV6.some((re) => re.test(host));
  return PRIVATE_HOST.some((re) => re.test(host));
}

/**
 * Accept only public http(s) URLs. Workers cannot reach private networks,
 * but paid providers might, and there is no reason to proxy such requests.
 */
export function assertPublicHttpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new McpyError(ErrorCode.InvalidTarget, `invalid URL: ${raw}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new McpyError(ErrorCode.InvalidTarget, `unsupported scheme: ${url.protocol}`);
  }
  if (url.username || url.password) {
    throw new McpyError(ErrorCode.InvalidTarget, "URLs with credentials are not allowed");
  }
  if (isPrivateHost(url.hostname)) {
    throw new McpyError(ErrorCode.InvalidTarget, `refusing private or local host: ${url.hostname}`);
  }
  return url;
}

/** Stable cache identity for a URL: drop the fragment, sort query params. */
export function normalizeUrl(raw: string): string {
  const url = new URL(raw);
  url.hash = "";
  url.searchParams.sort();
  return url.toString();
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function isHtml(contentType: string): boolean {
  return /text\/html|application\/xhtml/i.test(contentType);
}

export function isMarkdown(contentType: string): boolean {
  return /markdown/i.test(contentType);
}

export function isTextual(contentType: string): boolean {
  if (!contentType) return true;
  return /^text\/|json|xml|javascript|ecmascript|yaml|csv|markdown/i.test(contentType);
}

const REDACTED = "REDACTED";
/** Query and fragment names whose values are credentials, matched lowercase with separators removed (accessKey, api_key, X-Amz-Signature). */
const SECRET_PARAM = /(key|token|secret|signature|sig|password|passwd|pwd|auth|authorization|credentials?|session|sessionid)$/;
/** Hosts that put the credential in the path, and which segment holds it (getblock.io/<token>/, mainnet.infura.io/v3/<id>). */
const PATH_CREDENTIALS: readonly [host: string, segment: number][] = [
  ["getblock.io", 0],
  ["infura.io", 1],
  ["alchemy.com", 1],
  ["quiknode.pro", 0],
];

function secretName(name: string): boolean {
  let decoded = name;
  try {
    decoded = decodeURIComponent(name.replace(/\+/g, " "));
  } catch {
    // a malformed escape: match the name as written
  }
  return SECRET_PARAM.test(decoded.toLowerCase().replace(/[^a-z0-9]/g, ""));
}

/** `a=1&apikey=x` with every secret value replaced, the rest exactly as written. */
function redactPairs(pairs: string): string {
  return pairs
    .split("&")
    .map((pair) => {
      const eq = pair.indexOf("=");
      return eq > 0 && eq < pair.length - 1 && secretName(pair.slice(0, eq)) ? `${pair.slice(0, eq + 1)}${REDACTED}` : pair;
    })
    .join("&");
}

function redactUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  let changed = false;
  if (url.username || url.password) {
    url.username = "";
    url.password = "";
    changed = true;
  }
  const host = url.hostname.toLowerCase();
  const rule = PATH_CREDENTIALS.find(([suffix]) => host === suffix || host.endsWith(`.${suffix}`));
  if (rule) {
    const segments = url.pathname.split("/");
    if (segments[rule[1] + 1]) {
      segments[rule[1] + 1] = REDACTED;
      url.pathname = segments.join("/");
      changed = true;
    }
  }
  for (const part of ["search", "hash"] as const) {
    const value = url[part].slice(1);
    const redacted = redactPairs(value);
    if (redacted !== value) {
      url[part] = redacted;
      changed = true;
    }
  }
  return changed ? url.href : raw;
}

/**
 * `text` with the credentials in every URL it contains blanked: user info,
 * query and fragment values named like a key, token, secret or signature, and
 * the path token of hosts known to put one there. Safe to log or store;
 * a URL with nothing to hide is returned exactly as written.
 */
export function redactSecrets(text: string): string {
  return text.replace(/\bhttps?:\/\/[^\s"'<>`]+/gi, redactUrl);
}
