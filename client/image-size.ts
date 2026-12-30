import type { Size } from "./image-zoom";

const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * The size in the file header of an embedded (base64) PNG, JPEG, GIF or WebP, before any EXIF rotation; null when it cannot be told.
 * Android's `Image.getSize` refuses data URIs. Only the bytes asked for are decoded, so a large image costs nothing.
 */
export function embeddedSize(uri: string): Size | null {
  const start = /^data:[^,]*;base64,/.exec(uri.slice(0, 200))?.[0].length;
  if (!start) return null;
  const digit = (at: number) => digits.indexOf(uri.charAt(at));
  /** NaN past the end, which fails every comparison below. */
  const byte = (i: number) => {
    const at = start + Math.floor(i / 3) * 4 + (i % 3);
    const high = digit(at);
    const low = digit(at + 1);
    if (high < 0 || low < 0 || at + 1 >= uri.length) return NaN;
    const shift = (i % 3) * 2;
    return ((high << (2 + shift)) | (low >> (4 - shift))) & 255;
  };
  const text = (i: number, length: number) => Array.from({ length }, (_, n) => String.fromCharCode(byte(i + n))).join("");
  const big = (i: number) => byte(i) * 256 + byte(i + 1);
  const little = (i: number) => byte(i) + byte(i + 1) * 256;
  const size = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null);

  if (text(1, 3) === "PNG") return size(big(16) * 65536 + big(18), big(20) * 65536 + big(22));
  if (text(0, 3) === "GIF") return size(little(6), little(8));
  if (text(0, 4) === "RIFF" && text(8, 4) === "WEBP") {
    const kind = text(12, 4);
    if (kind === "VP8X") return size(1 + little(24) + byte(26) * 65536, 1 + little(27) + byte(29) * 65536);
    if (kind === "VP8L") return size(1 + (little(21) & 0x3fff), 1 + (((little(23) << 2) | (byte(22) >> 6)) & 0x3fff));
    return kind === "VP8 " ? size(little(26) & 0x3fff, little(28) & 0x3fff) : null;
  }
  if (big(0) !== 0xffd8) return null;
  // JPEG: skip from segment to segment up to the frame header (SOF), which holds the size.
  for (let at = 2; byte(at) === 0xff; ) {
    const marker = byte(at + 1);
    if (marker === 0xff) at += 1; // padding
    else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return size(big(at + 7), big(at + 5));
    else at += 2 + big(at + 2);
  }
  return null;
}
