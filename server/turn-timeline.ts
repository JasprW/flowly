import type { PaseoApi } from "@getpaseo/client";
import { lastTurn } from "../shared/summary";
import { logFailure } from "./error-report";

/**
 * The entries of one turn, by the `turnId` Paseo puts on them. A turn that a background task woke has no user
 * message of its own, so "from the last user message on" would hand it the previous turn's (GUARDRAILS-SPEC §4.1).
 * Without a turn id (the hook gave none, or an older host puts none on entries) it falls back to the last turn.
 */
export function turnEntries<E extends { turnId?: string; item?: { type: string } | null }>(entries: readonly E[], turnId?: string | null) {
  const items = (list: readonly E[]) => list.flatMap((e) => (e.item ? [e.item] : []));
  if (turnId && entries.some((e) => e.turnId)) return items(entries.filter((e) => e.turnId === turnId));
  return lastTurn(items(entries));
}

/** How far back one turn is read: `pages` tail pages of `page` entries. */
const page = 200;
const pages = 50;

type Entry = { turnId?: string; item?: { type: string } | null };
type Page = { entries: Entry[]; epoch?: string; hasOlder?: boolean; startCursor?: unknown; error?: string | null; reset?: boolean; staleCursor?: boolean };

/**
 * The items of the turn that just ended. The `agent.turn.after` hook's `timeline` is always empty
 * (deprecated), so the turn is read from the newest timeline pages: the entries with the hook's `turnId`.
 * A turn with many tool calls runs over one page, and its opening message says who started it, so older
 * pages are read until one reaches the turn before. A failed read gives an empty turn.
 */
export async function turnTimeline<T extends { type: string }>(
  paseo: PaseoApi,
  agentId: string,
  turnId?: string | null,
): Promise<readonly T[]> {
  try {
    const timeline = paseo.agents.ref(agentId).timeline;
    const tail = (await timeline.refetch({ direction: "tail", limit: page, projection: "projected" })) as unknown as Page;
    let entries = tail.entries;
    let last = tail;
    // Some entries carry no turn id; the oldest one that does tells whether this page starts inside the turn.
    for (let n = 1; turnId && n < pages && last.hasOlder && last.startCursor && entries.find((e) => e.turnId)?.turnId === turnId; n++) {
      let older: Page;
      try {
        older = (await timeline.refetch({ direction: "before", cursor: last.startCursor, limit: page, projection: "projected" } as never)) as unknown as Page;
      } catch (e) {
        // The SDK throws the response's error: keep the pages already read.
        logFailure("Flowly older timeline page not read:", e);
        break;
      }
      if (older.error || older.reset || older.staleCursor || older.epoch !== tail.epoch || !older.entries.length) break;
      entries = [...older.entries, ...entries];
      last = older;
    }
    return turnEntries(entries, turnId) as unknown as T[];
  } catch (e) {
    logFailure("Flowly turn timeline not read:", e);
    return [];
  }
}
