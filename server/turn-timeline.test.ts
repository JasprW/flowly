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

test("a turn longer than one page is read back to the message that opened it (§3.7)", async () => {
  const entry = (turnId: string | undefined, type: string, text = "") => ({ ...(turnId ? { turnId } : {}), item: { type, text } });
  const calls = (turnId: string, n: number) => Array.from({ length: n }, () => entry(turnId, "tool_call"));
  const run = async (opening: ReturnType<typeof entry>[]) => {
    // Three pages, newest last; an entry without a turn id leads the middle one.
    const pages = [
      { epoch: "e", hasOlder: true, startCursor: "c2", entries: calls("long", 200) },
      { epoch: "e", hasOlder: true, startCursor: "c1", entries: [entry(undefined, "system"), ...calls("long", 199)] },
      { epoch: "e", hasOlder: true, startCursor: "c0", entries: [entry("before", "user_message", "An older request."), ...opening, ...calls("long", 5)] },
    ];
    let n = 0;
    const refetch = vi.fn(async () => pages[n++]!);
    const turn = await turnTimeline<{ type: string; text: string }>(paseoWith(refetch), "a", "long");
    return { turn, refetch };
  };
  const person = await run([entry("long", "user_message", "Build the export page.")]);
  expect(person.refetch).toHaveBeenCalledTimes(3);
  expect(person.refetch).toHaveBeenLastCalledWith({ direction: "before", cursor: "c1", limit: 200, projection: "projected" });
  expect(startedByUser(person.turn)).toBe(true);
  // A background task woke this one: the request of the turn before is not its opening message.
  const woken = await run([]);
  expect(woken.turn).toHaveLength(404);
  expect(startedByUser(woken.turn)).toBe(false);
});

test("an older page that cannot be read keeps what was read", async () => {
  let n = 0;
  const refetch = async () => {
    // The SDK throws the response's error.
    if (n++) throw new Error("gone");
    return { epoch: "e", hasOlder: true, startCursor: "c", entries: [{ turnId: "t", item: { type: "tool_call" } }] };
  };
  expect(await turnTimeline(paseoWith(refetch), "a", "t")).toHaveLength(1);
});
