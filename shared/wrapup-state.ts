import type { BoardEvent } from "./model";

const wrapActions = new Set(["wrapped_up", "workspace_auto_archived"]);

/** In a `workspace_restored` note: the workspace is back, but its archived sessions could not be listed. */
export const sessionsPending = "sessions still to restore";

/**
 * The card's latest wrap-up, while it still applies: not followed by a
 * workspace restore (one with sessions still to restore does not end it, so
 * Unwrap can be pressed again) or a move back to an unfinished status. Null otherwise.
 */
export function currentWrapup(events: readonly BoardEvent[], taskId: string): BoardEvent | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.taskId !== taskId) continue;
    if (wrapActions.has(e.action)) return e;
    if (e.action === "workspace_restored" && !e.note?.includes(sessionsPending)) return null;
    if (e.action === "status_changed" && e.to && e.to !== "done" && e.to !== "cancelled") return null;
  }
  return null;
}
