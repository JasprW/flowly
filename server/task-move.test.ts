import { afterEach, expect, test, vi } from "vitest";
import { appendFile, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PaseoApi } from "@getpaseo/client";
import { BoardStore } from "./store";
import { createLink } from "./links";
import { FlowLog } from "./flow-log";
import { guardrailsStore, moveTaskGuardrails } from "./guardrails";
import { TaskMover } from "./task-move";
import { emptyCounts, type GuardrailEntry } from "../shared/guardrails";
import { statuses, type Task } from "../shared/model";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((p) => rm(p, { recursive: true, force: true })));
});
const at = "2026-12-20T00:00:00.000Z";
const card = (id: string, projectId: string, extra: Partial<Task> = {}): Task => ({
  id, projectId, workspaceId: `w-${id}`, sourcePath: `/${projectId}`, repoPaths: [`/${projectId}`], title: id.toUpperCase(),
  description: "", status: "in_review", priority: "normal", position: 0, revision: 3, operationId: `o-${id}`,
  createdAt: at, updatedAt: at, archivedAt: null, ...extra,
});

async function setup() {
  const root = await mkdtemp(join(tmpdir(), "flowly-move-test-"));
  roots.push(root);
  const store = new BoardStore(root);
  await store.mutate((board) => {
    for (const p of ["p", "q"])
      board.projects.push({
        id: p, title: `Project ${p}`, description: "", paseoProjectId: `n-${p}`, primaryPath: `/${p}`, repos: [`/${p}`],
        revision: 1, createdAt: at, updatedAt: at, archivedAt: null,
      });
    board.tasks.push(card("a", "p", { ownsWorkspace: true, baseRef: "main" }), card("b", "p"), card("c", "q", { status: "in_review", position: 4 }));
    board.ideas.push(
      { id: "i-own", taskId: "a", projectId: "p", agentId: "x", eventId: "e1", title: "Own", detail: "", rationale: "", context: "", status: "open", createdAt: at, updatedAt: at },
      { id: "i-other", taskId: "b", projectId: "p", agentId: "x", eventId: "e2", title: "Other", detail: "", rationale: "", context: "", status: "accepted", acceptedTaskId: "a", createdAt: at, updatedAt: at },
    );
    board.artifacts.push({ id: "art", taskId: "a", projectId: "p", role: "output", kind: "url", target: "https://example.com/pr/1", title: "PR", note: "", createdBy: "agent", agentId: "x", createdAt: at, updatedAt: at });
    board.artifacts.push({ id: "art-file", taskId: "a", projectId: "p", role: "output", kind: "file", target: "./docs/spec.md", title: "Spec", note: "", createdBy: "agent", agentId: "x", createdAt: at, updatedAt: at });
    board.workpads.push({ taskId: "a", projectId: "p", revision: 1, acceptance: [{ id: "x", text: "Works", done: false, by: "agent", at }], updatedAt: at, updatedBy: "agent" });
  });
  await createLink(store, { kind: "blocks", from: "a", to: "b" });
  return { root, store };
}

test("the move rewrites only the card's own records, removes its links and detaches it (§3.4)", async () => {
  const { root, store } = await setup();
  const result = await store.moveTaskToProject({ id: "a", revision: 3, projectId: "q", status: "in_review" }, false, "/ws/a");
  const board = await store.read();
  const a = board.tasks.find((t) => t.id === "a")!;
  expect(a).toMatchObject({ projectId: "q", status: "in_review", position: 5, revision: 4, workspaceId: "unbound-a", sourcePath: "/q", repoPaths: ["/q"] });
  expect(a.ownsWorkspace).toBeUndefined();
  expect(a.baseRef).toBeUndefined();
  expect(result).toMatchObject({ from: "p", detached: true, ideas: 1, linksRemoved: 1 });
  expect(board.ideas.map((i) => [i.id, i.projectId])).toEqual([["i-own", "q"], ["i-other", "p"]]);
  expect(board.artifacts.map((x) => [x.id, x.projectId, x.target])).toEqual([
    ["art", "q", "https://example.com/pr/1"],
    // A detached card's workspace file keeps pointing at the same file (absolute in the old workspace).
    ["art-file", "q", "/ws/a/docs/spec.md"],
  ]);
  expect(board.workpads[0].projectId).toBe("q");
  expect(board.links).toEqual([]);
  expect(board.tasks.find((t) => t.id === "b")!.revision).toBe(3);
  expect(board.events.filter((e) => e.action === "unlinked").map((e) => [e.taskId, e.note])).toEqual([
    ["b", "Blocked by: A"],
    ["a", "Blocks: B"],
  ]);
  expect(board.events.filter((e) => e.action === "moved").map((e) => e.note)).toEqual(["Moved from Project p to Project q; detached from its workspace"]);
  const backup = JSON.parse(await readFile(result.backup, "utf8"));
  expect(backup).toMatchObject({ from: "p", to: "q", tasks: [{ id: "a", projectId: "p", workspaceId: "w-a" }] });
  expect(result.backup.startsWith(join(root, "removed"))).toBe(true);
});

test("a kept workspace stays bound; a changed lane is in the event note", async () => {
  const { store } = await setup();
  await store.moveTaskToProject({ id: "a", revision: 3, projectId: "q", status: "todo" }, true);
  const board = await store.read();
  const a = board.tasks.find((t) => t.id === "a")!;
  expect(a).toMatchObject({ workspaceId: "w-a", ownsWorkspace: true, status: "todo", position: 0 });
  expect(board.events.find((e) => e.action === "moved")!.note).toBe("Moved from Project p to Project q; In review → Todo");
});

test("stale revision, same or unknown project, archived card, disabled lane and running review write nothing", async () => {
  const { root, store } = await setup();
  const revision = (await store.read()).revision;
  await expect(store.moveTaskToProject({ id: "a", revision: 2, projectId: "q", status: "todo" }, false)).rejects.toThrow("Revision conflict");
  await expect(store.moveTaskToProject({ id: "a", revision: 3, projectId: "p", status: "todo" }, false)).rejects.toThrow("already in this project");
  await expect(store.moveTaskToProject({ id: "a", revision: 3, projectId: "z", status: "todo" }, false)).rejects.toThrow("Project not found");
  await expect(store.moveTaskToProject({ id: "nope", revision: 3, projectId: "q", status: "todo" }, false)).rejects.toThrow("Task not found");
  await store.mutate((board) => {
    board.projects.find((p) => p.id === "q")!.lanes = statuses.map((status) => ({ status, enabled: status !== "design" }));
  });
  await expect(store.moveTaskToProject({ id: "a", revision: 3, projectId: "q", status: "design" }, false)).rejects.toThrow("Design is not a lane in this project.");
  await store.mutate((board) => {
    board.tasks.find((t) => t.id === "a")!.reviewWaiting = { eventId: "e", agentId: "x", from: "development", since: at };
  });
  await expect(store.moveTaskToProject({ id: "a", revision: 3, projectId: "q", status: "todo" }, false)).rejects.toThrow("automatic review");
  await store.mutate((board) => {
    delete board.tasks.find((t) => t.id === "a")!.reviewWaiting;
  });
  // A memory review that starts while the backup is written is caught right before the first change, and the backup goes.
  const removed = join(root, "removed");
  const backups = async () => (await readdir(removed).catch(() => [] as string[])).length;
  // Reports a review only once the backup exists, so an earlier check would let the move through.
  const startsDuringBackup = () => existsSync(removed) && readdirSync(removed).length > 0;
  expect(await backups()).toBe(0);
  await expect(store.moveTaskToProject({ id: "a", revision: 3, projectId: "q", status: "todo" }, false, null, startsDuringBackup)).rejects.toThrow("memory review");
  expect(await backups()).toBe(0);
  // A workspace file whose absolute path would exceed the target limit refuses the detaching move.
  await expect(store.moveTaskToProject({ id: "a", revision: 3, projectId: "q", status: "todo" }, false, "/" + "d".repeat(1990))).rejects.toThrow("too long");
  await store.mutate((board) => {
    const a = board.tasks.find((t) => t.id === "a")!;
    a.archivedAt = at;
  });
  await expect(store.moveTaskToProject({ id: "a", revision: 3, projectId: "q", status: "todo" }, false)).rejects.toThrow("Archived");
  const board = await store.read();
  expect(board.tasks.find((t) => t.id === "a")!.projectId).toBe("p");
  expect(board.links).toHaveLength(1);
  expect(board.revision).toBe(revision + 4);
});

function note(id: string, sources: string[], extra: Partial<GuardrailEntry> = {}): GuardrailEntry {
  return {
    id, projectId: "p", kind: "note", noteKind: "decision", text: `Note ${id}`, state: "active", stateAt: at, counts: emptyCounts(),
    sources: sources.map((taskId) => ({ taskId, at })), source: { taskId: sources[0] }, by: "agent", revision: 1, createdAt: at, updatedAt: at, ...extra,
  };
}

test("guardrails: notes the card alone sourced move, shared notes and guidelines stay, items and clues follow (§3.5)", async () => {
  const root = await mkdtemp(join(tmpdir(), "flowly-move-guardrails-"));
  roots.push(root);
  const store = guardrailsStore(root);
  await store.update((s) => {
    s.entries.push(note("solo", ["a"]), note("shared", ["a", "b"]), note("foreign", ["b"]), { ...note("rule", ["a"]), kind: "guideline", noteKind: undefined, text: "Rule", by: "learned" });
    s.items.push({ id: "it", projectId: "p", taskId: "a", text: "Check", quote: "", shape: {}, count: 1, state: "open", createdAt: at, updatedAt: at } as never);
    s.clues.push({ id: "cl", taskId: "a", projectId: "p", at, kind: "message", text: "hi" });
    return { value: undefined, changed: true };
  });
  const result = await moveTaskGuardrails(store, "a", "p", "q", at);
  expect(result).toEqual({ notes: 1, items: 1, kept: 1 });
  const state = await store.read();
  expect(state.entries.map((e) => [e.id, e.projectId])).toEqual([["solo", "q"], ["shared", "p"], ["foreign", "p"], ["rule", "p"]]);
  expect(state.entries[0].revision).toBe(2);
  expect(state.items[0].projectId).toBe("q");
  expect(state.clues[0].projectId).toBe("q");
});

test("flow log: the card's lines leave the source log and join the target's", async () => {
  const root = await mkdtemp(join(tmpdir(), "flowly-move-flow-"));
  roots.push(root);
  const flow = new FlowLog(root);
  const ev = (id: string, taskId: string) => ({ id, at, taskId, actor: "human" as const, action: "created" });
  await flow.append([ev("1", "a"), ev("2", "b")], { tasks: [card("a", "p"), card("b", "p")] });
  await appendFile(flow.path("p"), "{not json\n");
  expect(await flow.moveTask("p", "q", "a")).toBe(1);
  expect((await flow.read("p")).map((e) => e.id)).toEqual(["2"]);
  // An unreadable line of the source stays as it was.
  expect(await readFile(flow.path("p"), "utf8")).toContain("{not json\n");
  expect((await flow.read("q")).map((e) => e.id)).toEqual(["1"]);
});

function paseoWith(directory: string | null) {
  return {
    workspaces: { ref: () => ({ refresh: async () => (directory ? { workspaceDirectory: directory } : null) }) },
  } as unknown as PaseoApi;
}

test("TaskMover: preflight counts and blockers; the move keeps a workspace inside the target and runs the followers", async () => {
  const { root, store } = await setup();
  await store.mutate((board) => {
    const q = board.projects.find((p) => p.id === "q")!;
    q.primaryPath = root;
    q.repos = [root];
    board.tasks.find((t) => t.id === "c")!.sourcePath = root;
    board.tasks.find((t) => t.id === "c")!.repoPaths = [root];
  });
  const followers = {
    notes: vi.fn(async () => ({ notes: 2, kept: 1 })),
    moveNotes: vi.fn(async () => ({ notes: 2, items: 0, kept: 1 })),
    moveFlow: vi.fn(async () => 1),
    afterMove: vi.fn(async () => undefined),
    reviewing: vi.fn(() => false),
  };
  let blockers: string[] = ["1 session is still running. Stop or wait for it first."];
  const mover = new TaskMover(store, { check: async () => ({ blockers }) } as never, followers);
  const check = await mover.check("a", paseoWith("/elsewhere"));
  expect(check).toMatchObject({ revision: 3, ideas: 1, notes: 2, notesKept: 1, links: 1, blockers, targets: [{ projectId: "q", title: "Project q", detach: true }] });
  await expect(mover.move({ id: "a", revision: 3, projectId: "q", status: "todo" }, paseoWith(root))).rejects.toThrow("still running");
  expect((await store.read()).tasks.find((t) => t.id === "a")!.projectId).toBe("p");
  blockers = [];
  followers.reviewing.mockReturnValueOnce(true);
  expect((await mover.check("a", paseoWith(root))).blockers).toEqual(["A memory review of this card is running. Wait for it to finish first."]);
  const moved = await mover.move({ id: "a", revision: 3, projectId: "q", status: "todo" }, paseoWith(root));
  expect(moved).toMatchObject({ projectId: "q", detached: false, moved: { ideas: 1, notes: 2, items: 0 }, notesKept: 1, linksRemoved: 1 });
  expect((await store.read()).tasks.find((t) => t.id === "a")!.workspaceId).toBe("w-a");
  expect(followers.moveNotes).toHaveBeenCalledWith("a", "p", "q");
  expect(followers.moveFlow).toHaveBeenCalledWith("p", "q", "a");
  expect(followers.afterMove).toHaveBeenCalled();
});

test("TaskMover: a follower failure does not undo the move", async () => {
  const { store } = await setup();
  const flow = vi.fn().mockRejectedValueOnce(new Error("busy")).mockResolvedValue(1);
  const mover = new TaskMover(store, { check: async () => ({ blockers: [] }) } as never, {
    notes: async () => ({ notes: 0, kept: 0 }),
    moveNotes: async () => { throw new Error("disk"); },
    moveFlow: flow,
    afterMove: async () => undefined,
    reviewing: () => false,
  });
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const moved = await mover.move({ id: "a", revision: 3, projectId: "q", status: "in_review" }, paseoWith(null));
  error.mockRestore();
  // The memory failure is reported; the flow log succeeded on its retry.
  expect(moved).toMatchObject({ detached: true, moved: { notes: 0 }, incomplete: ["memory"] });
  expect((await store.read()).tasks.find((t) => t.id === "a")!.projectId).toBe("q");
  // The flow log move is retried once.
  expect(flow).toHaveBeenCalledTimes(2);
});
