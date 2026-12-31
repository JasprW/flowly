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

/**
 * The items of the turn that just ended. The `agent.turn.after` hook's `timeline` is always empty
 * (deprecated), so the turn is read from the newest timeline page: the entries with the hook's `turnId`.
 * The page is 200 entries, not 20: a turn with many tool calls must still reach its user message.
 * A failed read gives an empty turn.
 */
export async function turnTimeline<T extends { type: string }>(
  paseo: PaseoApi,
  agentId: string,
  turnId?: string | null,
): Promise<readonly T[]> {
  try {
    const page = await paseo.agents.ref(agentId).timeline.refetch({ direction: "tail", limit: 200, projection: "projected" });
    return turnEntries(page.entries, turnId) as unknown as T[];
  } catch (e) {
    logFailure("Flowly turn timeline not read:", e);
    return [];
  }
}
