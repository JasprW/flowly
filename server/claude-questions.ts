/**
 * What the user answered to each question of a Claude `AskUserQuestion` call, by session and tool call id
 * (AUTO-REVIEW-SPEC §4.2, PROJECT-MEMORY-SPEC §4.0). Paseo 0.22 keeps such a call in the timeline as plain text, where a
 * later question cannot be told from a paragraph of an answer, so the pairs come from the permission hooks: the
 * questions from the request, the answers from its resolution. In memory only and never written: after a plugin reload
 * they are gone and `questionAnswers` marks an unclear text as unsure.
 */
import { put } from "./async-questions";

type Pair = { ask: string; text: string };
type Request = { id?: unknown; name?: unknown; kind?: unknown; input?: unknown; metadata?: unknown };
type Resolution = { behavior?: unknown; updatedInput?: unknown };

const record = (v: unknown) => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");

export class ClaudeQuestions {
  /** Asked and not yet answered: session → request id → the tool call and its questions. */
  private readonly pending = new Map<string, Map<string, { callId: string; questions: { question: string; header: string }[] }>>();
  /** Answered: session → tool call id → the answered questions, in the order asked. */
  private readonly answered = new Map<string, Map<string, readonly Pair[]>>();

  /** Keeps the questions of a Claude question request; anything else is ignored. */
  remember(agentId: string, request: Request): void {
    if (request.name !== "AskUserQuestion" || request.kind !== "question" || typeof request.id !== "string") return;
    const callId = str(record(request.metadata).toolUseId);
    const asked = record(request.input).questions;
    if (!callId || !Array.isArray(asked)) return;
    put(this.pending, agentId, request.id, { callId, questions: asked.map((q) => ({ question: str(record(q).question), header: str(record(q).header) })) });
  }

  /** Pairs the answers with their questions by the full question, or by the header when that key is missing (a blank answer stays blank). */
  resolved(agentId: string, requestId: string, resolution: Resolution): void {
    const open = this.pending.get(agentId)?.get(requestId);
    if (!open) return;
    this.pending.get(agentId)!.delete(requestId);
    if (resolution.behavior !== "allow") return;
    const answers = record(record(resolution.updatedInput).answers);
    const pairs = open.questions
      .map((q) => ({ ask: q.question.trim(), text: str(answers[q.question] ?? answers[q.header]).trim() }))
      .filter((p) => p.ask && p.text);
    if (pairs.length) put(this.answered, agentId, open.callId, pairs);
  }

  /** The answered questions of a tool call; undefined when the hooks did not see it answered. */
  answers(agentId: string, callId: string): readonly Pair[] | undefined {
    return this.answered.get(agentId)?.get(callId);
  }
}
