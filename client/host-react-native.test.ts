import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

// The app brings its own React Native, newer than the pinned types: 0.86 (Paseo 0.23 phones) has no `absoluteFillObject`.
// Spreading the missing value types fine and works on web, but leaves the view without a size on phones.
test("client code uses StyleSheet.absoluteFill, which every host has", () => {
  const dir = import.meta.dirname;
  const uses = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts") && readFileSync(join(dir, f), "utf8").includes("absoluteFillObject"));
  expect(uses).toEqual([]);
});
