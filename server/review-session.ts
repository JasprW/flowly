import { createHidden } from "./background-agent";
import type { PaseoApi } from "@getpaseo/client";
import { SUMMARIZER_LABELS, readOnlyConfig, type SummarySettings } from "../shared/summary";
import { autoReviewLimits } from "../shared/model";
import { GOAL_ID, conversationLine, freshMark, isFresh } from "../shared/auto-review";
import { daemonRemoveAgent, type RemoveAgent } from "./summarizer-remove";
import { runSummaryModels } from "./summary-models";
import { logFailure } from "./error-report";
import type { EarlierFinding, LlmReview, LlmReviewInput, LlmVerdict } from "./auto-review";
import { taskMetadata } from "./session-metadata";

/**
 * The review session (GUARDRAILS-SPEC §6.3, AUTO-REVIEW-SPEC §4.4): a temporary session in the card's workspace that
 * judges the built-in check, the guidelines in scope and the card's own items at once, then is hard-deleted like the
 * summarizer (AGENTS.md exception). Agent-facing English.
 */

export const reviewOutputSchema = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "verdict", "detail"],
        properties: {
          id: { type: "string" },
          verdict: { type: "string", enum: ["pass", "fail", "na", "needs_user"] },
          severity: { type: "string", enum: ["blocker", "major", "minor"] },
          detail: { type: "string" },
          file: { type: "string" },
          line: { type: "integer" },
          quote: { type: "string" },
        },
      },
    },
  },
} as const;

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
const kindLabel = { goal: "built-in check", guideline: "project guideline", item: "this card's own item" } as const;

/** One finding of the previous round on one line. */
const earlierLine = (f: EarlierFinding) =>
  `${f.state}${f.severity ? ` (${f.severity})` : ""}${f.detail ? ` — ${f.detail.replace(/\s+/g, " ")}` : ""}${f.file ? ` [${f.file}${f.line ? `:${f.line}` : ""}]` : ""}`;

export function reviewPrompt(input: LlmReviewInput): string {
  const acceptance = input.acceptance.length ? input.acceptance.map((a) => `- [${a.done ? "x" : " "}] ${a.text}`).join("\n") : "(none)";
  return [
    "You are Flowly's automatic reviewer for one delivered Kanban card. Judge each check below against this delivery.",
    "Read-only: do not edit, create or delete files and do not run commands that change anything. You may read files in the working directory to check details.",
    "Judge every check on its own; one failing check must not make others fail. Verdicts: pass (it is met), fail (it is not met; say exactly what is missing or wrong), na (it does not apply to this change, for example it is about UI text and the change has none), needs_user (the agent cannot meet it by changing code or files: it needs the user's decision, a device or account, another team, or something that already happened and cannot be redone; detail says exactly what the person must do).",
    "Give every fail and needs_user a severity: blocker (the delivery breaks something or misses the core of what the user asked), major (a real defect the user or their users would hit in normal use, or a missed requirement the user would send the work back for), minor (worth mentioning, but the user would not send the work back for it: wording, style, a small inconsistency, an optional improvement, or a problem that needs a rare race, malformed or hostile input or an unusual environment and neither loses data nor exposes a secret). Only blocker and major send the work back; be strict about what is major.",
    'An action that needs the user\'s go-ahead (deploying, releasing, merging, pushing, sending messages, changing live or shared systems) and that the conversation does not give, and a verification that needs a live environment or a physical device the agent cannot use, are needs_user, never fail.',
    'Report every blocker and major problem in this one round, do not hold any back for a later round: when one check (usually "goal") has several separate problems, give one entry per problem, all with that check\'s id.',
    "Project guidelines and the card's own items come from what the user sent earlier work back for; their user's words show what they meant.",
    "Every fail needs evidence (needs_user does not), one of: file (a file in the diff that is wrong, or an existing repository file that misses something, with line when you can), or quote (the words of the card or of the user that the delivery does not meet). A fail without file or quote is discarded.",
    "detail: one or two sentences a developer can act on.",
    // §4.2: in a shared directory the diff can hold other cards' work.
    ...(input.shared && input.checks.some((c) => c.id === GOAL_ID)
      ? [
          'This workspace is shared with other cards (not a worktree): changes in the diff that have nothing to do with this card may belong to another card. Do not fail "goal" for them; fail it only when something the user asked for is missing or wrong.',
        ]
      : []),
    // §6.3 step 1 (E3): in a shared directory the commands' results do not decide and may come from other cards' work.
    ...(input.shared && input.commands.length
      ? ["The commands ran in this shared directory and do not decide this review: a failure there may come from another card's work or the machine's load. Do not fail a check only because a command failed."]
      : []),
    // §6.3 step 2 (E1): a disputed finding is judged again, but not repeated without new evidence.
    ...(input.checks.some((c) => c.dispute)
      ? [
          'A check marked "disputed" failed in an earlier round and the agent disputed that finding. Judge it again: do not fail it for the same finding unless you have new evidence the agent\'s reason does not answer, and then say in detail what is new. A different problem with the check is judged as usual.',
        ]
      : []),
    // §3.4: the delivery named a worktree; the session's own working directory is the card's workspace, not the code.
    ...(input.worktree
      ? [`The delivered code is in the git worktree ${input.worktree}, not in your working directory: read files there. The commands ran there and the diff below is its branch's change.`]
      : []),
    // §6.3: from round 2 only the changes since the previous delivery are shown.
    ...(input.incremental
      ? [
          "This card was reviewed before: the diff holds only what changed since the previous delivery, and each check shows its previous result. Re-check only the checks that did not pass last time (a previous minor result counts as passed), and look only for regressions these changes introduced. A check that still fails as it did last time keeps its severity; only a new problem that these changes did not cause may be at most minor. A check may list several previous findings: re-check each one and report every one that still holds, one entry each. Each check below says whether its verdict is required or may be left out: a check marked \"may be left out\" needs no verdict unless you find a regression in it (its previous result stays otherwise); every check marked \"required\" needs one.",
          ...(input.conversation?.some(isFresh)
            ? [`The user wrote the messages marked ${freshMark} after that review: judge in full what they ask for, and quote their words in any finding about it.`]
            : []),
          // §3.6: with the previous review's snapshot, the files this round actually changed.
          ...(input.changedThisRound
            ? [
                !input.changedThisRound.length
                  ? "This round changed no files; every file in the diff was already changed at the previous delivery."
                  : (input.changedThisRoundTotal ?? 0) > input.changedThisRound.length
                    ? `This round actually changed ${input.changedThisRoundTotal} files; the first ${input.changedThisRound.length} are listed, and a diff file not listed may also be this round's work: ${input.changedThisRound.join(", ")}`
                    : `Files this round actually changed (other files in the diff were already changed at the previous delivery and are not this round's work): ${input.changedThisRound.join(", ")}`,
              ]
            : []),
        ]
      : []),
    `Reply only with JSON: {"items":[{"id","verdict","severity"?,"detail","file"?,"line"?,"quote"?}]}, one entry per check id${input.incremental ? " you judge" : ""} (more only for separate problems of one check).`,
    "",
    `## Card\nTitle: ${input.task.title}\nType: ${input.task.type ?? "(none)"}\nDescription:\n${cut(input.task.description || "(none)", 4000)}${input.task.images?.length ? `\nCard images (part of the description; view each with your image tool): ${input.task.images.join(", ")}` : ""}`,
    // The built-in check's yardstick (§4.2): the user's own words and answers to the agent's questions, oldest first; a later one replaces an earlier one.
    ...(input.conversation !== undefined
      ? [
          `## What the user said in this card's sessions (oldest first)\n${
            input.conversation === null ? "(conversation unavailable)" : input.conversation.length ? input.conversation.map((m, i) => `[${i + 1}] ${conversationLine(m)}`).join("\n\n") : "(no messages)"
          }`,
        ]
      : []),
    `## Acceptance list (the agent's own claim, context only)\n${cut(acceptance, 6000)}`,
    `## Delivery note (the agent's own report, context only)\n${cut(input.deliveryNote || "(none)", 3000)}`,
    `## Deliverables\n${input.outputs.length ? input.outputs.map((o) => `- ${o}`).join("\n") : "(none)"}`,
    `## Commands\n${input.commands.length ? input.commands.map((c) => `- ${c}`).join("\n") : "(none)"}`,
    // §4.4: background tasks the delivering session left running; their results are not part of this delivery.
    ...(input.backgroundWork?.length
      ? [
          `## Background tasks still running in the delivering session\n${input.backgroundWork.map((w) => `- ${w}`).join("\n")}\nThese had not finished when this review started, so their results are not part of the delivery. When the delivery or a check relies on one of them (for example the note says tests pass while that test run is still going), treat that claim as unverified.`,
        ]
      : []),
    `## Checks\n${input.checks
      .map((c) =>
        [
          `- id: ${c.id}`,
          `  kind: ${kindLabel[c.kind]}`,
          `  check: ${c.text.replace(/\n/g, " ")}`,
          ...(c.quote ? [`  user's words: ${c.quote.replace(/\s+/g, " ")}`] : []),
          ...(c.verdict ? [`  verdict: ${c.verdict === "required" ? "required" : "may be left out"}`] : []),
          ...(c.previous ? [`  previous result: ${earlierLine(c.previous)}`, ...(c.previous.also ?? []).map((f) => `  previous result also: ${earlierLine(f)}`)] : []),
          ...(c.dispute
            ? [
                `  disputed: the round ${c.dispute.round} finding was ${c.dispute.finding ? `"${c.dispute.finding.replace(/\s+/g, " ")}"` : "not kept"}`,
                `  agent's reason: ${c.dispute.reason.replace(/\s+/g, " ")}`,
              ]
            : []),
        ].join("\n"),
      )
      .join("\n")}`,
    `## Diff\n${input.diff}`,
  ].join("\n\n");
}

/**
 * Lenient: models sometimes wrap JSON in prose or a code fence. Unknown ids and bad entries are dropped. Several entries
 * of one id are one check with several problems: its fail and needs_user entries are kept together in `also`.
 */
export function parseReviewOutput(text: string | null | undefined, ids: readonly string[]): LlmVerdict[] {
  if (!text) throw new Error("The review session returned nothing.");
  const start = text.indexOf("{"),
    end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("The review session's output is not JSON.");
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new Error("The review session's output is not valid JSON.");
  }
  const list = (raw as { items?: unknown; rules?: unknown })?.items ?? (raw as { rules?: unknown })?.rules;
  if (!Array.isArray(list)) throw new Error("The review session's output has no items list.");
  const out: LlmVerdict[] = [];
  const problem = (v: Pick<LlmVerdict, "verdict">) => v.verdict === "fail" || v.verdict === "needs_user";
  for (const item of list as Record<string, unknown>[]) {
    const id = typeof item?.id === "string" ? item.id : "";
    const verdict = item?.verdict;
    if (!ids.includes(id) || (verdict !== "pass" && verdict !== "fail" && verdict !== "na" && verdict !== "needs_user")) continue;
    const severity = item.severity;
    const entry: LlmVerdict = {
      id,
      verdict,
      ...((verdict === "fail" || verdict === "needs_user") && (severity === "blocker" || severity === "major" || severity === "minor") ? { severity } : {}),
      detail: typeof item.detail === "string" ? item.detail.slice(0, autoReviewLimits.detail) : "",
      ...(typeof item.file === "string" && item.file ? { file: item.file } : {}),
      ...(typeof item.line === "number" && Number.isInteger(item.line) && item.line > 0 ? { line: item.line } : {}),
      ...(typeof item.quote === "string" && item.quote.trim() ? { quote: item.quote.trim().slice(0, 300) } : {}),
    };
    const at = out.findIndex((v) => v.id === id);
    if (at < 0) out.push(entry);
    else if (problem(entry)) {
      const first = out[at]!;
      // A problem replaces a pass or na entry of the same check.
      if (!problem(first)) out[at] = entry;
      // All of them: the judge ranks before it keeps the weightiest, so a late major is not lost.
      else first.also = [...(first.also ?? []), entry];
    }
  }
  return out;
}

/** The review runner: the Review model (Settings → Models), else the summary models; never the project's agent model (§6.3). */
export function llmReviewer(options: {
  reviewSettings: () => Promise<Pick<SummarySettings, "reviewModel" | "reviewThinking">>;
  summaryModels: () => Promise<string[]>;
  remove?: RemoveAgent;
  timeoutMs?: number;
}): LlmReview {
  const remove = options.remove ?? daemonRemoveAgent();
  return async (input: LlmReviewInput, paseo: PaseoApi, signal?: AbortSignal) => {
    const settings = await options.reviewSettings();
    const chosen = settings.reviewModel;
    const models = chosen ? [chosen] : await options.summaryModels();
    const ids = input.checks.map((c) => c.id);
    const { model, output } = await runSummaryModels(paseo, models, {
      create: async (model) => {
        let thinkingOptionId: string | undefined;
        if (chosen === model && settings.reviewThinking) {
          try {
            const slash = model.indexOf("/");
            const result = await paseo.providers.listModels(model.slice(0, slash));
            if (result.error) throw new Error(result.error);
            const info = result.models?.find((m) => m.id === model.slice(slash + 1));
            if (info?.thinkingOptions?.some((o) => o.id === settings.reviewThinking)) thinkingOptionId = settings.reviewThinking;
          } catch (error) {
            // The optional reasoning lookup must not prevent review with the model's default.
            logFailure("Flowly review reasoning lookup failed:", error);
          }
        }
        return createHidden((hidden) => paseo.workspaces.ref(input.task.workspaceId).agents.create({
          ...hidden,
          parent: input.parentAgentId,
          config: { ...readOnlyConfig(model), ...(thinkingOptionId ? { thinkingOptionId } : {}) },
          title: `Flowly review · ${input.task.title}`.slice(0, 120),
          labels: { ...SUMMARIZER_LABELS, "flowly-task": input.task.id, "flowly-review": "1" },
          ...taskMetadata(input.task.id),
          prompt: reviewPrompt(input),
          outputSchema: reviewOutputSchema as unknown as Record<string, unknown>,
        }));
      },
      parse: (text) => parseReviewOutput(text, ids),
      remove,
      timeoutMs: options.timeoutMs ?? 15 * 60 * 1000,
      signal,
    });
    return { model, verdicts: output };
  };
}
