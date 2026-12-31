import { expect, test, vi } from "vitest";
import type { PaseoApi } from "@getpaseo/client";
import { startedByUser } from "../shared/agent-habits";
import { turnTimeline } from "./turn-timeline";

vi.mock("./error-report", () => ({ logFailure: vi.fn() }));

const paseoWith = (refetch: (...args: unknown[]) => unknown) =>
  ({ agents: { ref: () => ({ timeline: { refetch } }) } }) as unknown as PaseoApi;

test("the turn is the last one of the newest page", async () => {
  const refetch = vi.fn(async () => ({
    entries: [
      { item: { type: "user_message", text: "old" } },
      { item: { type: "assistant_message", text: "old reply" } },
      { item: { type: "user_message", text: "new" } },
      { item: { type: "tool_call", name: "Bash" } },
      { item: { type: "assistant_message", text: "new reply" } },
    ],
  }));
  const turn = await turnTimeline<{ type: string }>(paseoWith(refetch), "agent-1");
  expect(turn.map((i) => i.type)).toEqual(["user_message", "tool_call", "assistant_message"]);
  expect(refetch).toHaveBeenCalledWith({ direction: "tail", limit: 200, projection: "projected" });
});

test("a turn a background task woke is not handed the rework message before it", async () => {
  const entry = (turnId: string, type: string, text = "") => ({ turnId, item: { type, text } });
  const refetch = vi.fn(async () => ({
    entries: [
      entry("foreground-1", "user_message", "[Flowly auto review · rework 1/4]\nFix these."),
      entry("foreground-1", "assistant_message", "started the build"),
      entry("autonomous-2", "tool_call"),
      entry("autonomous-2", "assistant_message", "delivered"),
    ],
  }));
  const paseo = paseoWith(refetch);
  const woken = await turnTimeline<{ type: string; text: string }>(paseo, "a", "autonomous-2");
  expect(woken.map((i) => i.type)).toEqual(["tool_call", "assistant_message"]);
  expect(startedByUser(woken)).toBe(false);
  // Without the hook's turn id the rework message is back, and it is still not the user's.
  const last = await turnTimeline<{ type: string; text: string }>(paseo, "a", null);
  expect(last[0].type).toBe("user_message");
  expect(startedByUser(last)).toBe(false);
});

test("entries without turn ids fall back to the last turn", async () => {
  const refetch = vi.fn(async () => ({ entries: [{ item: { type: "user_message", text: "go" } }, { item: { type: "tool_call" } }] }));
  const turn = await turnTimeline<{ type: string }>(paseoWith(refetch), "a", "foreground-1");
  expect(turn.map((i) => i.type)).toEqual(["user_message", "tool_call"]);
});

test("a failed read gives an empty turn", async () => {
  const turn = await turnTimeline<{ type: string }>(paseoWith(async () => { throw new Error("gone"); }), "a");
  expect(turn).toEqual([]);
});
