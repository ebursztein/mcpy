/**
 * Listing photos for shopping_item, fetched through mcpy's HttpClient (every
 * hop past the private-address guard, the body capped) and cached like
 * pages. A photo that fails is reported, never fails the item.
 */

import { ErrorCode } from "../../enums.js";
import { ProviderFailure, toMcpyError } from "../../errors.js";
import type { CallScope, Engine } from "../../engine/engine.js";
import { assertPublicHttpUrl, sha256Hex } from "../../http/url.js";
import { MAX_PHOTO_BYTES, type Photo } from "./item-schema.js";
import { photoSize } from "./photo-size.js";

const PHOTO_TIMEOUT_MS = 10_000;
const PHOTO_TTL_SECONDS = 86_400;

export interface PhotoFailure {
  url: string;
  reason: string;
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function photo(engine: Engine, url: string, scope: CallScope, maxAgeSeconds: number): Promise<Photo> {
  assertPublicHttpUrl(url);
  const key = `photo:v1:${await sha256Hex(url)}`;
  const served = await engine.cached<Photo>(key, () => PHOTO_TTL_SECONDS, maxAgeSeconds, scope, async (deadlineAt) => {
    const res = await engine.http.bytes(
      { url, headers: { Accept: "image/avif,image/webp,image/jpeg,image/png,image/*" }, acceptContentType: (t) => /^image\//i.test(t) },
      { signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS), deadlineAt: Math.min(deadlineAt, Date.now() + PHOTO_TIMEOUT_MS), maxBytes: MAX_PHOTO_BYTES, telemetry: scope.telemetry, parent: scope.parent },
    );
    if (res.status !== 200) throw new ProviderFailure(ErrorCode.UpstreamFailed, `HTTP ${res.status}`, res.status);
    if (!res.bytes.byteLength) throw new ProviderFailure(ErrorCode.BadResponse, "empty image");
    const mime = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    const value: Photo = { url, mime_type: mime, bytes: res.bytes.byteLength, ...photoSize(res.bytes, mime), data: base64(res.bytes) };
    return { value, provider: "direct", attempts: [], costUsd: 0, salvaged: false };
  });
  return served.value;
}

/** The photos at `urls`, in order, each attached or reported. */
export async function fetchPhotos(engine: Engine, urls: readonly string[], scope: CallScope, maxAgeSeconds: number): Promise<{ photos: Photo[]; failures: PhotoFailure[] }> {
  const settled = await Promise.allSettled(urls.map((u) => photo(engine, u, scope, maxAgeSeconds)));
  const photos: Photo[] = [];
  const failures: PhotoFailure[] = [];
  settled.forEach((s, i) => {
    if (s.status === "fulfilled") photos.push(s.value);
    else {
      const e = toMcpyError(s.reason);
      failures.push({ url: urls[i]!, reason: (e.code === ErrorCode.TooLarge ? "larger than 1 MB" : e.message).slice(0, 200) });
    }
  });
  return { photos, failures };
}
