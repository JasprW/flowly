import type { PaseoAgent, PaseoApi } from "@getpaseo/client";
import type { BoardStore } from "./store";
import { isSummarizer } from "../shared/summary";
import { workspaceAgents } from "./workspace-agents";

/** Archived sessions of card workspaces, read on the daemon so a phone never decodes them (PERFORMANCE-SPEC §3). */
export class ArchivedSessionsService {
  constructor(readonly store: BoardStore) {}

  async list(taskId: string, paseo: PaseoApi): Promise<PaseoAgent[]> {
    const board = await this.store.read();
    const task = board.tasks.find((t) => t.id === taskId);
    if (!task) throw new Error("Task not found.");
    return (await workspaceAgents(paseo, [task.workspaceId])).filter((a) => a.archivedAt && !isSummarizer(a));
  }

  /** Ids of the archived, non-summarizer sessions in any card's workspace (the Task chip's scan). */
  async refs(paseo: PaseoApi): Promise<{ id: string; workspaceId: string }[]> {
    const board = await this.store.read();
    const agents = await workspaceAgents(paseo, board.tasks.map((t) => t.workspaceId));
    return agents.filter((a) => a.archivedAt && !isSummarizer(a)).map((a) => ({ id: a.id, workspaceId: a.workspaceId! }));
  }
}
