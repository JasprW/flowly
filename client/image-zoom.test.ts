import { expect, test } from "vitest";
import { clampZoom, fitScale, insideImage, layoutScale, maxScale, toggleZoom, zoomAt } from "./image-zoom";

const view = { width: 1000, height: 800 };
const large = { width: 4000, height: 2000 };
const small = { width: 200, height: 100 };
const fitted = { scale: 0.25, x: 0, y: 0 };

test("fits a large image and leaves a small one at its own size", () => {
  expect(fitScale(large, view)).toBe(0.25);
  expect(fitScale(small, view)).toBe(1);
  expect(maxScale(small, view)).toBe(8);
});

test("zooming keeps the image point under the pointer in place", () => {
  const start = { scale: 1, x: 100, y: -50 };
  const at = { x: 200, y: 120 };
  const next = zoomAt(start, 1.5, at, large, view);
  expect(next.scale).toBe(1.5);
  expect((at.x - next.x) / next.scale).toBeCloseTo((at.x - start.x) / start.scale);
  expect((at.y - next.y) / next.scale).toBeCloseTo((at.y - start.y) / start.scale);
});

test("scale stays between fit and the maximum, and fit is centred", () => {
  expect(zoomAt({ scale: 1, x: 900, y: 300 }, 0.001, { x: 400, y: 0 }, large, view)).toEqual(fitted);
  expect(zoomAt(fitted, 1000, { x: 0, y: 0 }, large, view).scale).toBe(maxScale(large, view));
});

test("a dragged image cannot leave the view", () => {
  expect(clampZoom({ scale: 1, x: 9999, y: -9999 }, large, view)).toEqual({ scale: 1, x: 1500, y: -600 });
  expect(clampZoom({ scale: 1, x: 50, y: 50 }, small, view)).toEqual({ scale: 1, x: 0, y: 0 });
});

test("double tap goes to actual size and back; a small image is enlarged", () => {
  const zoomed = toggleZoom(fitted, { x: 0, y: 0 }, large, view);
  expect(zoomed.scale).toBe(1);
  expect(toggleZoom(zoomed, { x: 0, y: 0 }, large, view)).toEqual(fitted);
  expect(toggleZoom({ scale: 1, x: 0, y: 0 }, { x: 0, y: 0 }, small, view).scale).toBe(2.5);
});

test("a very large image is laid out smaller but still zooms to its own size", () => {
  const huge = { width: 8192, height: 4096 };
  expect(layoutScale(huge)).toBe(0.5);
  expect(layoutScale(large)).toBe(1);
  expect(toggleZoom({ scale: fitScale(huge, view), x: 0, y: 0 }, { x: 0, y: 0 }, huge, view).scale).toBeCloseTo(1);
  expect(maxScale(huge, view)).toBe(2);
});

test("tells the image from the backdrop around it", () => {
  expect(insideImage(fitted, { x: 499, y: 249 }, large)).toBe(true);
  expect(insideImage(fitted, { x: 0, y: 260 }, large)).toBe(false);
});
