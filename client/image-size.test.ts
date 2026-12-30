import { expect, test } from "vitest";
import { embeddedSize } from "./image-size";

const uri = (type: string, data: string) => `data:image/${type};base64,${data}`;
const bytes = (...parts: (number[] | string)[]) => Buffer.concat(parts.map((p) => (typeof p === "string" ? Buffer.from(p, "latin1") : Buffer.from(p)))).toString("base64");
const size = { width: 2268, height: 1643 };

// The first bytes Pillow writes for a 2268×1643 image.
test.each([
  ["png", "iVBORw0KGgoAAAANSUhEUgAACNwAAAZrCAIAAABK5K9kAAAqdklEQVR4nOzB"],
  ["gif", "R0lGODdh3AhrBoEAAAAAAAAAAAAAAAAAACwAAAAA3AhrBkAI/wABCBxIsKDB"],
  ["webp", "UklGRjYaAABXRUJQVlA4ICoaAABQFgOdASrcCGsGPm02mUmkIyKhIAgAgA2J"],
  ["webp", "UklGRrwAAABXRUJQVlA4TLAAAAAv24iaAQcQEf0PACjS//8U0f/U//73v//9"],
  ["webp", "UklGRvwaAABXRUJQVlA4WAoAAAAQAAAA2wgAagYAQUxQSKwAAAABB1CyiAgA"],
])("reads the size of a %s", (type, data) => {
  expect(embeddedSize(uri(type, data))).toEqual(size);
});

test("finds a JPEG's frame behind a large EXIF block, a Huffman table and padding", () => {
  const exif = [0xff, 0xe1, 0xc0, 0x00, ...Array<number>(0xc000 - 2).fill(0xff)];
  const table = [0xff, 0xc4, 0x00, 0x04, 1, 2];
  const frame = [0xff, 0xff, 0xc2, 0x00, 0x11, 8, 0x06, 0x6b, 0x08, 0xdc, 3];
  expect(embeddedSize(uri("jpeg", bytes([0xff, 0xd8], exif, table, frame)))).toEqual(size);
});

test("says nothing about broken, cut off or linked images", () => {
  expect(embeddedSize(uri("jpeg", bytes([0xff, 0xd8, 0xff, 0xe1, 0xc0, 0x00])))).toBeNull();
  expect(embeddedSize(uri("jpeg", bytes([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x00, 0xff, 0xe1])))).toBeNull();
  expect(embeddedSize(uri("png", "iVBORw0KGgo="))).toBeNull();
  expect(embeddedSize(uri("bmp", bytes("BM anything else")))).toBeNull();
  expect(embeddedSize("https://example.com/a.png")).toBeNull();
});
