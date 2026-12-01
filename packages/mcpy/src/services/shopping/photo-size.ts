/**
 * Width and height read from an image's header bytes (PNG, JPEG, WebP), so
 * an attached photo says its size without decoding it. Ported from
 * Shopishka. Unknown formats and truncated headers give no size.
 */

const u32 = (b: Uint8Array, o: number): number => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
const u24le = (b: Uint8Array, o: number): number => b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16);
const ascii = (b: Uint8Array, o: number, n: number): string => String.fromCharCode(...b.subarray(o, o + n));

function jpeg(b: Uint8Array): { width?: number; height?: number } {
  let o = 2;
  while (o + 8 < b.length) {
    if (b[o] !== 0xff) {
      o += 1;
      continue;
    }
    const marker = b[o + 1]!;
    const length = (b[o + 2]! << 8) | b[o + 3]!;
    if (marker >= 0xc0 && marker <= 0xc3 && length >= 7) return { height: (b[o + 5]! << 8) | b[o + 6]!, width: (b[o + 7]! << 8) | b[o + 8]! };
    if (length < 2) break;
    o += length + 2;
  }
  return {};
}

function webp(b: Uint8Array): { width?: number; height?: number } {
  const chunk = ascii(b, 12, 4);
  if (chunk === "VP8X" && b.length >= 30) return { width: 1 + u24le(b, 24), height: 1 + u24le(b, 27) };
  if (chunk === "VP8 " && b.length >= 30 && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { width: ((b[27]! << 8) | b[26]!) & 0x3fff, height: ((b[29]! << 8) | b[28]!) & 0x3fff };
  if (chunk === "VP8L" && b.length >= 25 && b[20] === 0x2f) return { width: 1 + b[21]! + ((b[22]! & 0x3f) << 8), height: 1 + (b[22]! >> 6) + (b[23]! << 2) + ((b[24]! & 0x0f) << 10) };
  return {};
}

export function photoSize(bytes: Uint8Array, mimeType: string): { width?: number; height?: number } {
  let size: { width?: number; height?: number } = {};
  if (mimeType === "image/png" && bytes.length >= 24 && ascii(bytes, 1, 3) === "PNG") size = { width: u32(bytes, 16), height: u32(bytes, 20) };
  else if (mimeType === "image/jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8) size = jpeg(bytes);
  else if (mimeType === "image/webp" && bytes.length >= 16 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") size = webp(bytes);
  return size.width && size.height ? size : {};
}
