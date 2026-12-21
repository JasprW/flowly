import type { PaseoApi } from "@getpaseo/client";
import type { TaskProjectMove } from "../shared/model";
import { touches } from "../shared/links";
import { repoMatcher } from "./repos";
import type { BoardStore } from "./store";
import type { WrapupService } from "./wrapup";
import { logFailure } from "./error-report";

/** The side stores a move rewrites after the board commit (TASK-MOVE-PROJECT-SPEC §3.5). */
export type MoveFollowers = {
  notes: (taskId: string, projectId: string) => Promise<{ notes: number; kept: number }>;
  moveNotes: (taskId: string, from: string, to: string) => Promise<{ notes: number; items: number; kept: number }>;
  moveFlow: (from: string, to: string, taskId: string) => Promise<unknown>;
  afterMove: () => Promise<unknown>;
  /** A finished-card memory review of the card is running or waiting: its notes would land in the old project. */
  reviewing: (taskId: string) => boolean;
};

/** Move a card to another project (TASK-MOVE-PROJECT-SPEC). */
export class TaskMover {
  constructor(
    readonly store: BoardStore,
    readonly wrapups: Pick<WrapupService, "check">,
    readonly followers: MoveFollowers,
  ) {}

  /** Blockers: sessions still working in its workspace, a running or waiting automatic review. */
  private async blockers(id: string, paseo: PaseoApi) {
    const board = await this.store.read();
    const task = board.tasks.find((t) => t.id === id);
    if (!task) throw new Error("Task not found.");
    const blockers = task.workspaceId.startsWith("unbound-") ? [] : [...(await this.wrapups.check(id, paseo, "delete")).blockers];
    if (task.review?.state === "running" || task.reviewWaiting)
      blockers.push("An automatic review of this card is running. Wait for it to finish first.");
    if (this.followers.reviewing(id)) blockers.push("A memory review of this card is running. Wait for it to finish first.");
    return blockers;
  }

  /** Whether the card's workspace directory is inside the target's repositories (§3.2). */
  private async keepsWorkspace(workspaceId: string, repos: string[], paseo: PaseoApi) {
    return (await this.workspace(workspaceId, repos, paseo)).keep;
  }
  /** Whether the binding stays, and the workspace directory "./" artifact targets are relative to. */
  private async workspace(workspaceId: string, repos: string[], paseo: PaseoApi) {
    if (workspaceId.startsWith("unbound-")) return { keep: false, directory: null };
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    if (!workspace?.workspaceDirectory) return { keep: false, directory: null };
    return { keep: (await repoMatcher(repos)(workspace.workspaceDirectory)).length > 0, directory: workspace.workspaceDirectory };
  }

  async check(id: string, paseo: PaseoApi) {
    const board = await this.store.read();
    const task = board.tasks.find((t) => t.id === id);
    if (!task) throw new Error("Task not found.");
    const source = board.projects.find((p) => p.id === task.projectId);
    if (!source) throw new Error("Project not found.");
    const blockers = await this.blockers(id, paseo);
    if (task.archivedAt || source.archivedAt) blockers.unshift("Archived cards and projects cannot be moved.");
    const notes = await this.followers.notes(id, source.id).catch(() => ({ notes: 0, kept: 0 }));
    const targets = [];
    for (const p of board.projects) {
      if (p.id === source.id || p.archivedAt) continue;
      targets.push({ projectId: p.id, title: p.title, detach: !(await this.keepsWorkspace(task.workspaceId, p.repos, paseo)) && !task.workspaceId.startsWith("unbound-") });
    }
    return {
      taskId: task.id,
      revision: task.revision,
      blockers,
      ideas: board.ideas.filter((i) => i.taskId === id).length,
      notes: notes.notes,
      notesKept: notes.kept,
      links: board.links.filter((l) => touches(l, id)).length,
      targets,
    };
  }

  async move(input: TaskProjectMove, paseo: PaseoApi) {
    const board = await this.store.read();
    const task = board.tasks.find((t) => t.id === input.id);
    if (!task) throw new Error("Task not found.");
    const target = board.projects.find((p) => p.id === input.projectId);
    if (!target) throw new Error("Project not found.");
    const blockers = await this.blockers(input.id, paseo);
    if (blockers.length) throw new Error(blockers[0]);
    const { keep, directory } = await this.workspace(task.workspaceId, target.repos, paseo);
    const moved = await this.store.moveTaskToProject(input, keep, directory, () => this.followers.reviewing(input.id));
    const incomplete: ("memory" | "flow")[] = [];
    const notes = await this.followers.moveNotes(moved.task.id, moved.from, target.id).catch((e) => {
      logFailure("Flowly project memory not moved:", e, moved.task.id);
      incomplete.push("memory");
      return { notes: 0, items: 0, kept: 0 };
    });
    // Rerunning is safe (the target deduplicates by id): one retry leaves no copy in both logs after a passing failure.
    await this.followers
      .moveFlow(moved.from, target.id, moved.task.id)
      .catch(() => this.followers.moveFlow(moved.from, target.id, moved.task.id))
      .catch((e) => {
        logFailure("Kanban flow log not moved:", e, moved.task.id);
        incomplete.push("flow");
      });
    await this.followers.afterMove().catch((e) => logFailure("Kanban session bindings not cleaned:", e));
    return {
      id: moved.task.id,
      projectId: target.id,
      status: moved.task.status,
      detached: moved.detached,
      moved: { ideas: moved.ideas, notes: notes.notes, items: notes.items },
      notesKept: notes.kept,
      linksRemoved: moved.linksRemoved,
      backup: moved.backup,
      incomplete,
    };
  }
}
