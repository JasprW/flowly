import type { PaseoApi } from "@getpaseo/client";
import type { TimelineCursor } from "../shared/session-tail";
import { t } from "../shared/i18n";
import { workspaceSession } from "./session";

/*
 * Rewinding a session to one of the user's messages (SESSION-PANE-SPEC §8). `rewind` is in the plugin SDK from
 * Paseo 0.23; the pinned SDK does not type it and older hosts do not have it, so it is checked before every use.
 */
export type RewindMode = "conversation" | "files" | "both";
/** The message to return to; `clipped`: `text` is not all of it. `before` is the timeline position right before it. */
export type RewindTarget = { messageId: string; text: string; clipped: boolean; before: TimelineCursor | null };
type Rewindable = { rewind?: (options: { messageId: string; mode: RewindMode }) => Promise<void> };
type RewindAgent = { id: string; archivedAt?: string | null; capabilities?: Readonly<Record<string, boolean | undefined>> };

const capability: readonly [RewindMode, string][] = [
  ["conversation", "supportsRewindConversation"],
  ["files", "supportsRewindFiles"],
  ["both", "supportsRewindBoth"],
];

/** The ways this session can be rewound; empty when it cannot. */
export function rewindModes(paseo: Pick<PaseoApi, "agents">, agent: RewindAgent | undefined): RewindMode[] {
  if (!agent || agent.archivedAt || typeof (paseo.agents.ref(agent.id) as Rewindable).rewind !== "function") return [];
  return capability.filter(([, flag]) => agent.capabilities?.[flag] === true).map(([mode]) => mode);
}

/** Rewinds, and returns the message's full text for the message box (null when the conversation stays as it is). */
export async function rewindSession(
  paseo: PaseoApi,
  session: { agentId: string; workspaceId: string },
  target: RewindTarget,
  mode: RewindMode,
): Promise<string | null> {
  await workspaceSession(paseo, session.agentId, session.workspaceId, true);
  const ref = paseo.agents.ref(session.agentId);
  let text = target.text;
  // The transcript holds long messages clipped; once rewound, the full text is gone, so read it first or do not rewind.
  if (mode !== "files" && target.clipped) {
    const page = target.before && (await ref.timeline.refetch({ direction: "after", cursor: target.before, limit: 1, projection: "projected" }));
    const item = page?.entries[0]?.item as { messageId?: unknown; clientMessageId?: unknown; text?: unknown } | undefined;
    if ((item?.messageId !== target.messageId && item?.clientMessageId !== target.messageId) || typeof item.text !== "string")
      throw new Error(t("Not rewound: the full text of this message could not be read."));
    text = item.text;
  }
  await (ref as unknown as Required<Rewindable>).rewind({ messageId: target.messageId, mode });
  return mode === "files" ? null : text;
}
