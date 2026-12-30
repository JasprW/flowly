/** Geometry of the full-screen image viewer (IMAGE-VIEWER-SPEC §3). Points and offsets are measured from the viewport's centre. */
export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
/** `scale` is relative to the image's own size; `x`/`y` move its centre. */
export type Zoom = Point & { scale: number };

const maxLayoutEdge = 4096;
/**
 * The part of its own size an image is laid out at. iOS decodes at layout size, so the layout holds the detail
 * zooming shows; very large images are capped. Zoom always counts from the image's own size.
 */
export function layoutScale(image: Size) {
  return Math.min(1, maxLayoutEdge / Math.max(image.width, image.height));
}

/** Up to Android 14 a bitmap over 100 MB cannot be drawn; at 4 bytes per pixel this stays just below. */
const maxFullPixels = 25_000_000;
/** Whether Android shows a reduced copy (`decoded`) of an image that can be shown at its own size. */
export function hasFullSize(image: Size, decoded: Size) {
  return image.width > decoded.width && image.width * image.height <= maxFullPixels;
}

/** Whether `scale` shows more screen pixels than the reduced copy has. */
export function needsFullSize(scale: number, image: Size, decoded: Size, pixelRatio: number) {
  return image.width * scale * pixelRatio > decoded.width;
}

/**
 * Android's bitmap cache ignores how an image was decoded, so the same address would return the reduced copy.
 * Only embedded images are reduced; an extra parameter in the data URI makes another address with the same bytes.
 */
export function fullSizeUri(uri: string) {
  return uri.replace(/^data:([^;,]*)/, "data:$1;size=full");
}

/** The whole image in view; small images are never upscaled. */
export function fitScale(image: Size, view: Size) {
  return Math.min(1, view.width / image.width, view.height / image.height);
}

export function maxScale(image: Size, view: Size) {
  return Math.max(2, fitScale(image, view) * 8);
}

/** An image larger than the view always covers it; a smaller one stays centred. */
export function clampZoom(zoom: Zoom, image: Size, view: Size): Zoom {
  const scale = Math.max(fitScale(image, view), Math.min(maxScale(image, view), zoom.scale));
  const limitX = Math.max(0, (image.width * scale - view.width) / 2);
  const limitY = Math.max(0, (image.height * scale - view.height) / 2);
  return { scale, x: Math.max(-limitX, Math.min(limitX, zoom.x)), y: Math.max(-limitY, Math.min(limitY, zoom.y)) };
}

/** Scales by `factor`, keeping the image point under `at` in place. */
export function zoomAt(zoom: Zoom, factor: number, at: Point, image: Size, view: Size): Zoom {
  const scale = clampZoom({ ...zoom, scale: zoom.scale * factor }, image, view).scale;
  const ratio = scale / zoom.scale;
  return clampZoom({ scale, x: at.x - (at.x - zoom.x) * ratio, y: at.y - (at.y - zoom.y) * ratio }, image, view);
}

/** Double click or double tap: from the fitted image to its actual size (or 2.5× when that is no real step), and back. */
export function toggleZoom(zoom: Zoom, at: Point, image: Size, view: Size): Zoom {
  const fit = fitScale(image, view);
  if (zoom.scale > fit * 1.01) return { scale: fit, x: 0, y: 0 };
  return zoomAt(zoom, fit <= 0.67 ? 1 / fit : 2.5, at, image, view);
}

export function insideImage(zoom: Zoom, at: Point, image: Size) {
  return Math.abs(at.x - zoom.x) <= (image.width * zoom.scale) / 2 && Math.abs(at.y - zoom.y) <= (image.height * zoom.scale) / 2;
}
