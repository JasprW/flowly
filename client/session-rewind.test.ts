import { describe, expect, test, vi } from "vitest";
import type { PaseoApi } from "@getpaseo/client";
import { TAIL_TEXT_MAX, slimTimeline } from "../shared/session-tail";
import { rewindModes, rewindSession } from "./session-rewind";

const all = { supportsRewindConversation: true, supportsRewindFiles: true, supportsRewindBoth: true };

function host(options: { workspaceId?: string; archivedAt?: string | null; supported?: boolean; entry?: object } = {}) {
  const rewind = vi.fn(async (_: { messageId: string; mode: string }) => undefined);
  const refetch = vi.fn(async (_: object) => ({ entries: options.entry ? [{ item: options.entry }] : [] }));
  const paseo = {
    agents: {
      ref: () => ({
        refresh: async () => ({ agent: { id: "a", workspaceId: options.workspaceId ?? "w", archivedAt: options.archivedAt ?? null } }),
        timeline: { refetch },
        ...(options.supported === false ? {} : { rewind }),
      }),
    },
  } as unknown as PaseoApi;
  return { paseo, rewind, refetch };
}

describe("rewindModes", () => {
  const { paseo } = host();
  test("lists what the provider supports", () => {
    expect(rewindModes(paseo, { id: "a", capabilities: all })).toEqual(["conversation", "files", "both"]);
    expect(rewindModes(paseo, { id: "a", capabilities: { supportsRewindConversation: true, supportsRewindFiles: false } })).toEqual(["conversation"]);
    expect(rewindModes(paseo, { id: "a", capabilities: { supportsRewindBoth: true } })).toEqual(["both"]);
  });
  test("is empty without a session, for an archived one, without capabilities and on a host before 0.23", () => {
    expect(rewindModes(paseo, undefined)).toEqual([]);
    expect(rewindModes(paseo, { id: "a", archivedAt: "2026-12-30T00:00:00Z", capabilities: all })).toEqual([]);
    expect(rewindModes(paseo, { id: "a" })).toEqual([]);
    expect(rewindModes(host({ supported: false }).paseo, { id: "a", capabilities: all })).toEqual([]);
  });
});

describe("rewindSession", () => {
  const session = { agentId: "a", workspaceId: "w" };
  const target = { messageId: "m", text: "Fix the bug", clipped: false, before: { epoch: "e", seq: 4 } };

  test("returns the message's text when the conversation is rewound, null for files only", async () => {
    const x = host();
    expect(await rewindSession(x.paseo, session, target, "conversation")).toBe("Fix the bug");
    expect(await rewindSession(x.paseo, session, target, "both")).toBe("Fix the bug");
    expect(await rewindSession(x.paseo, session, target, "files")).toBe(null);
    expect(x.rewind.mock.calls.map(([o]) => o)).toEqual(["conversation", "both", "files"].map((mode) => ({ messageId: "m", mode })));
    expect(x.refetch).not.toHaveBeenCalled();
  });
  test("refuses a session of another workspace or an archived one", async () => {
    for (const x of [host({ workspaceId: "other" }), host({ archivedAt: "2026-12-30T00:00:00Z" })]) {
      await expect(rewindSession(x.paseo, session, target, "conversation")).rejects.toThrow();
      expect(x.rewind).not.toHaveBeenCalled();
    }
  });
  test("reads a clipped message in full before it is gone, also when blanks at the cut make it shorter than the limit", async () => {
    const full = `${"x".repeat(TAIL_TEXT_MAX - 50)}${"\n".repeat(100)}the end`;
    const [{ item }] = slimTimeline([{ item: { type: "user_message", messageId: "m", text: full } }]);
    expect(item.text!.length).toBeLessThan(TAIL_TEXT_MAX);
    const x = host({ entry: { messageId: "m", text: full } });
    expect(await rewindSession(x.paseo, session, { ...target, text: item.text!, clipped: !!item.clipped }, "conversation")).toBe(full);
    expect(x.refetch).toHaveBeenCalledWith(expect.objectContaining({ direction: "after", cursor: target.before, limit: 1 }));
    expect(x.refetch.mock.invocationCallOrder[0]).toBeLessThan(x.rewind.mock.invocationCallOrder[0]);
  });
  test("does not rewind the conversation when the full text cannot be read; files alone still can", async () => {
    const clipped = { ...target, clipped: true };
    for (const [x, at] of [[host(), clipped], [host({ entry: { messageId: "other", text: "no" } }), clipped], [host({ entry: { messageId: "m", text: "yes" } }), { ...clipped, before: null }]] as const) {
      for (const mode of ["conversation", "both"] as const) await expect(rewindSession(x.paseo, session, at, mode)).rejects.toThrow("Not rewound");
      expect(x.rewind).not.toHaveBeenCalled();
      expect(await rewindSession(x.paseo, session, at, "files")).toBe(null);
    }
  });
});
