import { expect, test } from "vitest";
import { asyncQuestionLimits } from "./async-questions";
import { ClaudeQuestions } from "./claude-questions";

const ask = (id: string, toolUseId: string | undefined, ...questions: { question: string; header?: string }[]) => ({
  id: `permission-${id}`,
  name: "AskUserQuestion",
  kind: "question",
  input: { questions },
  ...(toolUseId ? { metadata: { toolUseId } } : {}),
});
const allow = (answers: Record<string, unknown>) => ({ behavior: "allow", updatedInput: { answers } });

test("pairs each question with its own answer under the tool call's id", () => {
  const q = new ClaudeQuestions();
  q.remember("a1", ask("x", "toolu_1", { question: "Keep the API?", header: "Scope" }, { question: "Skipped?", header: "Other" }, { question: "Which name?", header: "Name" }));
  expect(q.answers("a1", "toolu_1")).toBeUndefined();
  // By the full question first, then the header (older clients); a question left empty has no answer.
  q.resolved("a1", "permission-x", allow({ Scope: "No", "Keep the API?": " Yes\n\nfor now ", Other: " ", Name: "Rerun" }));
  expect(q.answers("a1", "toolu_1")).toEqual([
    { ask: "Keep the API?", text: "Yes\n\nfor now" },
    { ask: "Which name?", text: "Rerun" },
  ]);
  expect(q.answers("a2", "toolu_1")).toBeUndefined();
  // Left blank on purpose: never the answer of another question with the same header.
  q.remember("a1", ask("y", "toolu_2", { question: "Anything else?", header: "Scope" }, { question: "Keep the CLI?", header: "Scope" }));
  q.resolved("a1", "permission-y", allow({ "Anything else?": "", Scope: "No", "Keep the CLI?": "No" }));
  expect(q.answers("a1", "toolu_2")).toEqual([{ ask: "Keep the CLI?", text: "No" }]);
});

test("keeps nothing for other requests, dismissals and requests without a tool call id, and stays within its limits", () => {
  const q = new ClaudeQuestions();
  q.remember("a1", { ...ask("b", "toolu_b", { question: "Q?" }), name: "Bash" });
  q.remember("a1", ask("n", undefined, { question: "Q?" }));
  q.remember("a1", ask("d", "toolu_d", { question: "Q?" }));
  q.resolved("a1", "permission-b", allow({ "Q?": "A" }));
  q.resolved("a1", "permission-n", allow({ "Q?": "A" }));
  q.resolved("a1", "permission-d", { behavior: "deny" });
  expect(["toolu_b", "toolu_d"].map((id) => q.answers("a1", id))).toEqual([undefined, undefined]);
  for (let i = 0; i <= asyncQuestionLimits.perSession; i++) {
    q.remember("a1", ask(`${i}`, `t${i}`, { question: "Q?" }));
    q.resolved("a1", `permission-${i}`, allow({ "Q?": "A" }));
  }
  expect(q.answers("a1", "t0")).toBeUndefined();
  expect(q.answers("a1", "t1")).toEqual([{ ask: "Q?", text: "A" }]);
});
