import { expect, test } from "vitest";
import { previewSurface } from "./artifacts";

test("what the daemon read decides where an artifact opens, not its name", () => {
  expect(previewSurface("out/latest", "image")).toBe("viewer");
  expect(previewSurface("out/assets.png", "directory")).toBe("sheet");
  expect(previewSurface("out/huge.png", "unsupported")).toBe("sheet");
  expect(previewSurface("out/notes.md", "text")).toBe("sheet");
});

test("the name only places the loading state", () => {
  expect(previewSurface("out/shot.PNG")).toBe("viewer");
  expect(previewSurface("out/notes.md")).toBe("sheet");
});
