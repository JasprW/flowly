import { expect, test, vi } from "vitest";
import { logFailure } from "./error-report";

vi.mock("./error-report", () => ({ logFailure: vi.fn() }));
import { llmReviewer, parseReviewOutput, reviewPrompt } from "./review-session";
import type { LlmReviewInput } from "./auto-review";

test("review output: lenient JSON, unknown ids and bad entries dropped, one verdict per id, quote kept", () => {
  const text =
    'Here you go:\n```json\n{"items":[{"id":"a","verdict":"fail","detail":"Missing test","file":"x.ts","line":4},{"id":"zzz","verdict":"pass","detail":""},{"id":"b","verdict":"maybe","detail":""},{"id":"a","verdict":"pass","detail":"dup"},{"id":"c","verdict":"na","detail":"n/a","line":0},{"id":"d","verdict":"fail","detail":"No button","quote":" add a Rerun button "}]}\n```';
  expect(parseReviewOutput(text, ["a", "b", "c", "d"])).toEqual([
    { id: "a", verdict: "fail", detail: "Missing test", file: "x.ts", line: 4 },
    { id: "c", verdict: "na", detail: "n/a" },
    { id: "d", verdict: "fail", detail: "No button", quote: "add a Rerun button" },
  ]);
  expect(() => parseReviewOutput("no json here", ["a"])).toThrow(/not JSON/);
  expect(() => parseReviewOutput('{"x":1}', ["a"])).toThrow(/no items list/);
});

const base: LlmReviewInput = {
  task: { id: "t", title: "Add login", description: "Desc", type: "feature", workspaceId: "w" },
  checks: [
    { id: "goal", kind: "goal", text: "The change does what the user asked." },
    { id: "g1", kind: "guideline", text: "Every new UI string is in all catalogs", quote: "新文案也要进所有语言" },
    { id: "i1", kind: "item", text: "Rerun keeps the scroll position", quote: "滚动位置丢了" },
  ],
  acceptance: [{ id: "a", text: "Login works", done: true, by: "agent", at: "x" }],
  deliveryNote: "Done",
  outputs: ["https://pr"],
  commands: ["Tests: passed", "E2E: failed (observing)"],
  diff: "DIFF",
  parentAgentId: "a",
};

test("review prompt carries the card, acceptance list, note, commands, every check with the user's words, the evidence rule and the diff", () => {
  const prompt = reviewPrompt(base);
  for (const part of [
    "Title: Add login",
    "Acceptance list (the agent's own claim, context only)\n- [x] Login works",
    "Delivery note (the agent's own report, context only)\nDone",
    "- https://pr",
    "E2E: failed (observing)",
    "- id: g1\n  kind: project guideline\n  check: Every new UI string is in all catalogs\n  user's words: 新文案也要进所有语言",
    "- id: i1\n  kind: this card's own item",
    "A fail without file or quote is discarded.",
    "## Diff\nDIFF",
    "Read-only",
  ])
    expect(prompt).toContain(part);
  // The project's guidance is gone: the provider loads AGENTS.md / CLAUDE.md itself (GUARDRAILS-SPEC §6.3).
  expect(prompt).not.toContain("Project guidance");
  expect(prompt).not.toContain("rework round");
});

test("round 2 reviews only the changes since the previous delivery and shows each check's previous result (§6.3)", () => {
  const prompt = reviewPrompt({ ...base, incremental: true, checks: [{ ...base.checks[1]!, previous: { state: "failed", detail: "zh-TW missing" } }] });
  expect(prompt).toContain("This card was reviewed before: the diff holds only what changed since the previous delivery");
  expect(prompt).toContain("previous result: failed — zh-TW missing");
  const graded = reviewPrompt({ ...base, incremental: true, checks: [{ ...base.checks[1]!, previous: { state: "failed", severity: "major", detail: "zh-TW missing" } }] });
  expect(graded).toContain("previous result: failed (major) — zh-TW missing");
});

test("the built-in check's input: the user's words in order, or a note when they could not be read; nothing without it", () => {
  const said = reviewPrompt({ ...base, conversation: ["Do A.", "A can wait."] });
  expect(said).toContain("## What the user said in this card's sessions (oldest first)\n[1] Do A.\n\n[2] A can wait.");
  expect(reviewPrompt({ ...base, conversation: null })).toContain("(conversation unavailable)");
  expect(reviewPrompt(base)).not.toContain("What the user said");
  // A shared directory: the built-in check is told other cards' changes may be in the diff (§4.2).
  expect(reviewPrompt({ ...base, shared: true })).toContain("may belong to another card");
  expect(reviewPrompt(base)).not.toContain("may belong to another card");
  expect(reviewPrompt({ ...base, shared: true, checks: [base.checks[1]!] })).not.toContain("may belong to another card");
});

test("the reviewer's model: the Review model, else the summary models, never the project's agent model (§6.3)", async () => {
  const tried: string[] = [];
  const paseo = {
    providers: {
      listAvailable: async () => ({ providers: [{ provider: "claude", available: true }] }),
      listModels: async () => ({ models: [{ id: "claude-haiku-5-5" }, { id: "claude-opus-5-5" }] }),
    },
    workspaces: {
      ref: () => ({
        agents: {
          create: async (input: { config: { provider: string } }) => {
            tried.push(input.config.provider);
            return { id: "r", waitForFinish: async () => ({ status: "idle", lastMessage: '{"items":[]}' }) };
          },
        },
      }),
    },
  };
  const review = (reviewModel: string) =>
    llmReviewer({ reviewSettings: async () => ({ reviewModel }), summaryModels: async () => ["claude/claude-haiku-5-5"], remove: async () => undefined })(base, paseo as never);
  expect((await review("")).model).toBe("claude/claude-haiku-5-5");
  expect((await review("claude/claude-opus-5-5")).model).toBe("claude/claude-opus-5-5");
  expect(tried).toEqual(["claude/claude-haiku-5-5", "claude/claude-opus-5-5"]);
});

test("background tasks the delivering session left running go into the review input; none adds nothing (§4.4)", () => {
  const prompt = reviewPrompt({ ...base, backgroundWork: ["shell: npm test (since 2026-11-11T00:00:00Z)"] });
  expect(prompt).toContain("## Background tasks still running in the delivering session\n- shell: npm test");
  expect(prompt).toContain("treat that claim as unverified");
  expect(reviewPrompt({ ...base, backgroundWork: [] })).not.toContain("Background tasks");
  expect(reviewPrompt(base)).not.toContain("Background tasks");
});

test("the card's images are listed by path under the description, nothing without them (CARD-IMAGES-SPEC §5)", () => {
  expect(reviewPrompt(base)).not.toContain("Card images");
  const prompt = reviewPrompt({ ...base, task: { ...base.task, images: ["/d/card-images/t/img-1.png"] } });
  expect(prompt).toContain("Card images (part of the description; view each with your image tool): /d/card-images/t/img-1.png");
});

test.each([
  ["claude/claude-opus-5-5", "high", "high"],
  ["claude/claude-opus-5-5", "removed", undefined],
  ["claude/claude-opus-5-5", "", undefined],
  ["", "high", undefined],
])("review reasoning %s/%s is applied only when advertised by the explicit model", async (reviewModel, reviewThinking, expected) => {
  const configs: Record<string, unknown>[] = [];
  const paseo = {
    providers: {
      listAvailable: async () => ({ providers: [{ provider: "claude", available: true }] }),
      listModels: async () => ({ models: [{ id: "claude-opus-5-5", thinkingOptions: [{ id: "high", label: "High" }] }] }),
    },
    workspaces: { ref: () => ({ agents: { create: async (input: { config: Record<string, unknown> }) => {
      configs.push(input.config);
      return { id: "review", waitForFinish: async () => ({ status: "idle", lastMessage: '{"items":[]}' }) };
    } } }) },
  };
  await llmReviewer({
    reviewSettings: async () => ({ reviewModel, reviewThinking }),
    summaryModels: async () => ["claude/claude-opus-5-5"],
    remove: async () => undefined,
  })(base, paseo as never);
  expect(configs).toEqual([{ provider: "claude/claude-opus-5-5", modeId: "plan", ...(expected ? { thinkingOptionId: expected } : {}) }]);
});


test.each(["error response", "exception"])("review still runs with default reasoning after metadata %s", async (failure) => {
  vi.mocked(logFailure).mockClear();
  let calls = 0;
  const configs: Record<string, unknown>[] = [];
  const paseo = {
    providers: {
      listAvailable: async () => ({ providers: [{ provider: "claude", available: true }] }),
      listModels: async () => {
        if (++calls === 1) return { models: [{ id: "claude-opus-5-5" }] };
        if (failure === "exception") throw new Error("Metadata unavailable");
        return { error: "Metadata unavailable", models: [] };
      },
    },
    workspaces: { ref: () => ({ agents: { create: async (input: { config: Record<string, unknown> }) => {
      configs.push(input.config);
      return { id: "review", waitForFinish: async () => ({ status: "idle", lastMessage: '{"items":[]}' }) };
    } } }) },
  };
  const result = await llmReviewer({
    reviewSettings: async () => ({ reviewModel: "claude/claude-opus-5-5", reviewThinking: "high" }),
    summaryModels: async () => [],
    remove: async () => undefined,
  })(base, paseo as never);
  expect(result.model).toBe("claude/claude-opus-5-5");
  expect(configs).toEqual([{ provider: "claude/claude-opus-5-5", modeId: "plan" }]);
  expect(logFailure).toHaveBeenCalledOnce();
});

test("needs_user and severity (AUTO-REVIEW-SPEC §3.6): parsed for fail and needs_user only; a bad severity is dropped", () => {
  const text = JSON.stringify({
    items: [
      { id: "a", verdict: "fail", severity: "minor", detail: "Wording", file: "x.ts" },
      { id: "b", verdict: "needs_user", severity: "major", detail: "Test on the phone" },
      { id: "c", verdict: "pass", severity: "blocker", detail: "ok" },
      { id: "d", verdict: "fail", severity: "huge", detail: "Bug", file: "y.ts" },
    ],
  });
  expect(parseReviewOutput(text, ["a", "b", "c", "d"])).toEqual([
    { id: "a", verdict: "fail", severity: "minor", detail: "Wording", file: "x.ts" },
    { id: "b", verdict: "needs_user", severity: "major", detail: "Test on the phone" },
    { id: "c", verdict: "pass", detail: "ok" },
    { id: "d", verdict: "fail", detail: "Bug", file: "y.ts" },
  ]);
  const prompt = reviewPrompt(base);
  expect(prompt).toContain("needs_user (the agent cannot meet it by changing code or files");
  expect(prompt).toContain("Give every fail and needs_user a severity: blocker");
  expect(prompt).toContain("Every fail needs evidence (needs_user does not)");
  const rework = reviewPrompt({ ...base, incremental: true });
  expect(rework).toContain("Re-check only the checks that did not pass last time (a previous minor result counts as passed), and look only for regressions these changes introduced. A check that still fails as it did last time keeps its severity; only a new problem that these changes did not cause may be at most minor.");
  expect(rework).not.toContain("look for new problems");
});

test("rework prompt lists this round's changed files and says when the list is cut (AUTO-REVIEW-SPEC §3.6)", () => {
  const full = reviewPrompt({ ...base, incremental: true, changedThisRound: ["a.ts"], changedThisRoundTotal: 1 });
  expect(full).toContain("Files this round actually changed (other files in the diff were already changed at the previous delivery and are not this round's work): a.ts");
  const cut = reviewPrompt({ ...base, incremental: true, changedThisRound: ["a.ts", "b.ts"], changedThisRoundTotal: 250 });
  expect(cut).toContain("This round actually changed 250 files; the first 2 are listed, and a diff file not listed may also be this round's work: a.ts, b.ts");
  expect(cut).not.toContain("are not this round's work");
  expect(reviewPrompt({ ...base, incremental: true, changedThisRound: [], changedThisRoundTotal: 0 })).toContain("This round changed no files");
  expect(reviewPrompt({ ...base, incremental: true })).not.toContain("this round actually changed");
});

test("several entries of one check are kept together; its problems win over a pass (§3.6)", () => {
  const out = parseReviewOutput(
    JSON.stringify({ items: [{ id: "goal", verdict: "pass", detail: "a" }, { id: "goal", verdict: "fail", detail: "b" }, { id: "goal", verdict: "needs_user", detail: "c" }, { id: "goal", verdict: "pass", detail: "d" }] }),
    ["goal"],
  );
  expect(out).toEqual([{ id: "goal", verdict: "fail", detail: "b", also: [{ id: "goal", verdict: "needs_user", detail: "c" }] }]);
});

test("a major problem listed after many minor ones is not cut before the judge ranks them (§3.6)", () => {
  const minor = Array.from({ length: 30 }, (_, n) => ({ id: "goal", verdict: "fail", severity: "minor", detail: `nit ${n}` }));
  const out = parseReviewOutput(JSON.stringify({ items: [...minor, { id: "goal", verdict: "fail", severity: "major", detail: "The button is missing." }] }), ["goal"]);
  expect(out[0]!.also).toHaveLength(30);
  expect(out[0]!.also!.at(-1)).toMatchObject({ severity: "major", detail: "The button is missing." });
});

test("the prompt asks for every problem at once, hands authorization to the user and marks new requests (§3.6)", () => {
  const prompt = reviewPrompt({ ...base, incremental: true, conversation: ["Old ask", { text: "New ask", fresh: true }] });
  expect(prompt).toContain("Report every blocker and major problem in this one round");
  expect(prompt).toContain("are needs_user, never fail");
  expect(prompt).toContain("[2] (new since the previous review) New ask");
  expect(prompt).toContain("judge in full what they ask for");
  expect(reviewPrompt({ ...base, incremental: true, conversation: ["Old ask"] })).not.toContain("judge in full what they ask for");
});
