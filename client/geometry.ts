import type { Status } from "../shared/model";

export type Point = { x: number; y: number };
export type Rect = Point & { width: number; height: number };
export type ColumnBounds = { status: Status; x: number; width: number };
export const columnWidth = 280;
export const columnGap = 12;

export function columnAtPoint(
  point: Point,
  viewport: Rect,
  scrollX: number,
  columns: ColumnBounds[],
): Status | null {
  if (
    point.x < viewport.x ||
    point.x >= viewport.x + viewport.width ||
    point.y < viewport.y ||
    point.y >= viewport.y + viewport.height
  )
    return null;
  const x = point.x - viewport.x + scrollX;
  return columns.find((c) => x >= c.x && x < c.x + c.width)?.status ?? null;
}

export function edgeScroll(
  point: Point,
  viewport: Rect,
  offset: number,
  contentWidth: number,
): number {
  if (
    point.y < viewport.y ||
    point.y >= viewport.y + viewport.height ||
    point.x < viewport.x ||
    point.x >= viewport.x + viewport.width
  )
    return offset;
  const edge = Math.min(48, viewport.width / 4);
  const localX = point.x - viewport.x;
  const step = localX < edge ? -18 : localX > viewport.width - edge ? 18 : 0;
  return Math.max(
    0,
    Math.min(Math.max(0, contentWidth - viewport.width), offset + step),
  );
}

/**
 * The board's scroll offset that brings a lane (`x`, `width` in content coordinates) into view: its left edge `inset`
 * from the viewport's, or with `center` the lane centred, and then only when it is not already fully visible (null:
 * leave the board where it is). Clamped to the scrollable range.
 */
export function laneRevealOffset(
  lane: { x: number; width: number },
  offset: number,
  viewportWidth: number,
  contentWidth: number,
  { center = false, inset = 0 }: { center?: boolean; inset?: number } = {},
): number | null {
  if (center && lane.x >= offset && lane.x + lane.width <= offset + viewportWidth) return null;
  const target = center ? lane.x + lane.width / 2 - viewportWidth / 2 : lane.x - inset;
  const next = Math.min(Math.max(0, contentWidth - viewportWidth), Math.max(0, target));
  return next === offset ? null : next;
}

/**
 * The lane list's scroll offset that brings a card (`y`, `height` in the list's content) into view, `inset` from the
 * nearest edge; null when it is already fully visible. Never negative.
 */
export function cardRevealOffset(
  card: { y: number; height: number },
  offset: number,
  listHeight: number,
  inset = 0,
): number | null {
  if (card.y >= offset && card.y + card.height <= offset + listHeight) return null;
  const next = Math.max(0, card.y < offset ? card.y - inset : card.y + card.height + inset - listHeight);
  return next === offset ? null : next;
}

export function drawerWidth(preferred: number, surfaceWidth: number): number {
  const max = Math.min(720, Math.max(340, surfaceWidth - 312));
  return Math.max(340, Math.min(max, preferred));
}

export function isCompactLayout(width: number): boolean {
  // Use the same layout everywhere; unmeasured surfaces start compact.
  return width < 760;
}

export type CardBounds = { id: string; y: number; height: number };
export type DropSlot = {
  index: number;
  beforeId: string | null;
  afterId: string | null;
  lineY: number | null;
};

/** Insertion slot for a pointer at `contentY` in a column's scroll content; the dragged card is ignored. */
export function dropSlot(
  contentY: number,
  cards: CardBounds[],
  draggedId: string,
  gap: number,
): DropSlot {
  const others = cards.filter((c) => c.id !== draggedId);
  let index = others.findIndex((c) => contentY < c.y + c.height / 2);
  if (index < 0) index = others.length;
  const next = others[index],
    last = others[others.length - 1];
  return {
    index,
    beforeId: next?.id ?? null,
    afterId: !next && last ? last.id : null,
    lineY: next ? next.y - gap / 2 : last ? last.y + last.height + gap / 2 : null,
  };
}

/** Column content y for a window point, given the list's window top and vertical scroll. */
export function contentY(pointY: number, listTop: number, scrollY: number) {
  return pointY - listTop + scrollY;
}

/** `tasks.place` input for a drop, or null when outside the board, unmeasured in its own column, or staying in place. */
export function placementUpdate(
  task: { id: string; revision: number; status: Status },
  target: Status | null,
  slot: DropSlot | null,
  columnIds: string[],
) {
  if (!target || (!slot && target === task.status)) return null;
  const index = slot?.index ?? columnIds.filter((id) => id !== task.id).length;
  if (target === task.status && columnIds.indexOf(task.id) === index) return null;
  return {
    id: task.id,
    revision: task.revision,
    status: target,
    beforeId: slot?.beforeId ?? null,
    afterId: slot?.afterId ?? null,
  };
}

/**
 * Index a dragged list row lands on: the number of other rows whose centre is
 * above the dragged row's centre after moving it by `dy`.
 */
export function listDropIndex(heights: readonly number[], from: number, dy: number, gap = 0): number {
  let top = 0;
  const centres = heights.map((h) => {
    const centre = top + h / 2;
    top += h + gap;
    return centre;
  });
  const moved = centres[from] + dy;
  return centres.filter((c, i) => i !== from && c < moved).length;
}

/** How far row `index` slides aside while row `from` is held over `to`. */
export function listShift(index: number, from: number, to: number, size: number): number {
  if (index === from) return 0;
  if (from < to && index > from && index <= to) return -size;
  if (to < from && index >= to && index < from) return size;
  return 0;
}

/**
 * How much of a view the on-screen keyboard covers: its bottom edge minus the
 * keyboard's top edge (both in window coordinates). Zero when the host already
 * resized the window (Android adjustResize) or moved the view out of the way.
 */
export function keyboardOverlap(viewBottom: number, keyboardTop: number | null): number {
  if (keyboardTop === null) return 0;
  return Math.max(0, Math.round(viewBottom - keyboardTop));
}

/** Line height of a Label of font size `size` (client/ui.tsx). */
export function textLineHeight(size: number): number {
  return Math.round(size * 1.45);
}

/**
 * The least height a chip menu needs to show its tallest possible row whole: one label line and at most `detailLines`
 * detail lines (line heights given, scaled by the system font scale like the text itself, each line rounded up to whole
 * pixels as Android draws it), the row's 4 + 4 padding and its `rowMin` (44 on touch screens, 40 elsewhere), plus the
 * menu's padding (4 + 4) and border (1 + 1). Rounded up to a whole dp.
 */
export function menuMinHeight({
  label,
  detail,
  detailLines,
  rowMin,
  fontScale = 1,
  pixelRatio = 1,
}: {
  label: number;
  detail: number;
  detailLines: number;
  rowMin: number;
  fontScale?: number;
  pixelRatio?: number;
}): number {
  const line = (height: number) => Math.ceil(height * fontScale * pixelRatio - 1e-6) / pixelRatio;
  return Math.max(rowMin, Math.ceil(line(label) + detailLines * line(detail) + 8 - 1e-6)) + 10;
}

/**
 * Height left for an upward chip menu (PASEO-0.16-SPEC §3.4a): the space between the top of the area it may cover and
 * the chip's top, minus the gap (the menu's 6 px offset and a margin), capped at `cap`; null when not even `min` (one
 * whole row, see menuMinHeight) fits, so the caller makes room instead of letting the menu's top leave the area.
 */
export function upwardMenuHeight(
  chipTop: number,
  areaTop: number,
  { cap = 420, min = 69, gap = 14 }: { cap?: number; min?: number; gap?: number } = {},
): number | null {
  const room = Math.floor(chipTop - areaTop - gap);
  return room < min ? null : Math.min(cap, room);
}

/**
 * Where an upward chip menu sits inside the area that holds it (PASEO-0.16-SPEC §3.4a): its left edge at the chip's,
 * moved left so `minWidth` still fits `edge` from the area's right side; its bottom `gap` above the chip's top; its width
 * kept inside the area. Chip and area are window coordinates.
 */
export function upwardMenuAnchor(
  chip: { x: number; top: number },
  area: { x: number; y: number; width: number; height: number },
  { minWidth = 240, maxWidth = 320, edge = 8, gap = 6 }: { minWidth?: number; maxWidth?: number; edge?: number; gap?: number } = {},
): { left: number; bottom: number; minWidth: number; maxWidth: number } {
  const left = Math.max(0, Math.min(Math.round(chip.x - area.x), Math.floor(area.width - minWidth - edge)));
  const width = Math.max(0, Math.min(maxWidth, Math.floor(area.width - left - edge)));
  return { left, bottom: Math.round(area.y + area.height - chip.top + gap), minWidth: Math.min(minWidth, width), maxWidth: width };
}
