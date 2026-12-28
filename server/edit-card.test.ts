import { afterEach, expect, test } from "vitest";
import { rm } from "node:fs/promises";
import { agentFixture } from "./agent-fixture";
import { statuses } from "../shared/model";
import { latestDelivery } from "./auto-review";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((p) => rm(p, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })));
});

async function setup() {
  const x = await agentFixture();
  roots.push(x.root);
  const stamp = new Date().toISOString();
  const card = (id: string, projectId: string, extra: Record<string, unknown> = {}) => ({
    id,
    projectId,
    workspaceId: `w-${id}`,
    sourcePath: x.a,
    repoPaths: [],
    title: `Card ${id}`,
    description: "",
    status: "todo" as const,
    priority: "normal" as const,
    position: 1,
    revision: 1,
    operationId: `create-${id}`,
    createdAt: stamp,
    updatedAt: stamp,
    archivedAt: null,
    tags: [{ tag: "human-tag", by: "human" as const, at: stamp }],
    ...extra,
  });
  await x.store.mutate((board) => {
    board.projects.push({ ...board.projects[0], id: "q", paseoProjectId: "other-native", title: "Other project", primaryPath: x.b, repos: [x.b] });
    board.tasks.push(card("other", "p"), card("foreign", "q", { sourcePath: x.b }), card("archived", "p", { archivedAt: stamp }));
  });
  const moved: { previous: string; status: string }[] = [];
  x.service.onCardStatus = (previous, task) => moved.push({ previous, status: task.status });
  const ctx = await x.service.get(x.identity);
  const base = { expectedRevision: ctx.revision, request: ctx.request, note: "Triage from the Notion comparison." };
  return { ...x, base, moved };
}

test("edits another card of the same project as the agent and runs the after-status hook", async () => {
  const x = await setup();
  const result = await x.service.editCard(x.identity, {
    ...x.base,
    cardId: "other",
    cardRevision: 1,
    title: "[Compliance Nr. 6] Other",
    priority: "high",
    status: "cancelled",
    addTags: ["compliance"],
  });
  expect(result.card).toMatchObject({
    title: "[Compliance Nr. 6] Other",
    priority: "high",
    status: "cancelled",
    tags: ["human-tag", "compliance"],
    revision: 2,
  });
  expect(x.moved).toEqual([{ previous: "todo", status: "cancelled" }]);
  const board = await x.store.read();
  const events = board.events.filter((e) => e.taskId === "other");
  expect(events.map((e) => [e.action, e.actor, e.agentId])).toEqual([
    ["status_changed", "agent", "actor"],
    ["tags_changed", "agent", "actor"],
  ]);
  expect(events[0].note).toBe("Triage from the Notion comparison.");
  // The session's own card is untouched, so its signed request stays valid.
  expect(board.tasks.find((t) => t.id === "t")!.revision).toBe(1);
});

test("refuses the own card, other projects, archived cards, stale revisions and human tags without writing", async () => {
  const x = await setup();
  const before = JSON.stringify(await x.store.read());
  await expect(x.service.editCard(x.identity, { ...x.base, cardId: "t", cardRevision: 1, title: "x" })).rejects.toMatchObject({
    code: "INVALID_INPUT",
  });
  await expect(
    x.service.editCard(x.identity, { ...x.base, cardId: "foreign", cardRevision: 1, title: "x" }),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(
    x.service.editCard(x.identity, { ...x.base, cardId: "archived", cardRevision: 1, title: "x" }),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  await expect(
    x.service.editCard(x.identity, { ...x.base, cardId: "other", cardRevision: 7, title: "x" }),
  ).rejects.toMatchObject({ code: "REVISION_CONFLICT" });
  await expect(
    x.service.editCard(x.identity, { ...x.base, cardId: "other", cardRevision: 1, title: "x", removeTags: ["human-tag"] }),
  ).rejects.toMatchObject({ code: "TAG_FORBIDDEN" });
  await expect(x.service.editCard(x.identity, { ...x.base, cardId: "other", cardRevision: 1 })).rejects.toMatchObject({
    code: "INVALID_INPUT",
  });
  await expect(
    x.service.editCard({ ...x.identity, agentId: "second" }, { ...x.base, cardId: "other", cardRevision: 1, title: "x" }),
  ).rejects.toMatchObject({ code: "SESSION_MISMATCH" });
  expect(JSON.stringify(await x.store.read())).toBe(before);
  expect(x.moved).toEqual([]);
});

test("refuses a request older than the write window", async () => {
  const x = await setup();
  const before = JSON.stringify(await x.store.read());
  x.advance(16 * 60 * 1000);
  await expect(
    x.service.editCard(x.identity, { ...x.base, cardId: "other", cardRevision: 1, title: "x" }),
  ).rejects.toMatchObject({ code: "REQUEST_EXPIRED" });
  expect(JSON.stringify(await x.store.read())).toBe(before);
});

test("refuses when this session's own card is finished or archived", async () => {
  const x = await setup();
  const finish = (patch: Record<string, unknown>) =>
    x.store.mutate((board) => {
      Object.assign(board.tasks.find((t) => t.id === "t")!, patch);
    });
  // A fresh signed request, so the refusal comes from the card's state and not from a stale revision.
  const fresh = async () => {
    const ctx = await x.service.get(x.identity);
    return { ...x.base, expectedRevision: ctx.revision, request: ctx.request, cardId: "other", cardRevision: 1 };
  };
  for (const status of ["done", "cancelled"]) {
    await finish({ status, revision: 2 });
    await expect(x.service.editCard(x.identity, { ...(await fresh()), title: "x" })).rejects.toMatchObject({
      code: "TASK_FINISHED",
    });
  }
  await finish({ status: "todo", revision: 3, archivedAt: new Date().toISOString() });
  await expect(x.service.editCard(x.identity, { ...(await fresh()), title: "x" })).rejects.toMatchObject({
    code: "ARCHIVED",
  });
  await finish({ archivedAt: null, revision: 4 });
  await x.store.mutate((board) => {
    Object.assign(board.projects[0], { archivedAt: new Date().toISOString() });
  });
  await expect(x.service.editCard(x.identity, { ...(await fresh()), title: "x" })).rejects.toMatchObject({
    code: "ARCHIVED",
  });
  // Only the fixture's own status edits landed; no card edit was written and no hook ran.
  expect((await x.store.read()).tasks.find((t) => t.id === "other")).toMatchObject({ title: "Card other", revision: 1 });
  expect((await x.store.read()).events.filter((e) => e.taskId !== "t")).toHaveLength(0);
  expect(x.moved).toEqual([]);
});

test("a status that is not enabled in the project is refused like a move on the board", async () => {
  const x = await setup();
  await x.store.mutate((board) => {
    board.projects[0].lanes = statuses.map((status) => ({ status, enabled: status !== "cancelled" }));
  });
  const before = JSON.stringify(await x.store.read());
  await expect(
    x.service.editCard(x.identity, {
      ...x.base,
      cardId: "other",
      cardRevision: 1,
      title: "Retitled anyway",
      status: "cancelled",
    }),
  ).rejects.toMatchObject({ code: "STATUS_UNAVAILABLE" });
  expect(JSON.stringify(await x.store.read())).toBe(before);
  expect(x.moved).toEqual([]);
});

test("a refused tag change leaves the fields of the same edit unwritten", async () => {
  const x = await setup();
  const before = JSON.stringify(await x.store.read());
  await expect(
    x.service.editCard(x.identity, {
      ...x.base,
      cardId: "other",
      cardRevision: 1,
      title: "Rewritten",
      status: "cancelled",
      removeTags: ["human-tag"],
    }),
  ).rejects.toMatchObject({ code: "TAG_FORBIDDEN" });
  expect(JSON.stringify(await x.store.read())).toBe(before);
  expect(x.moved).toEqual([]);
});

test("a human edit before a tag-only call returns REVISION_CONFLICT and writes nothing", async () => {
  const x = await setup();
  await x.store.editTask({ id: "other", revision: 1, title: "Renamed by a person", actor: "human" });
  const before = JSON.stringify(await x.store.read());
  // The revision is compared inside the write transaction, so a human edit never loses to a tag-only edit.
  await expect(
    x.service.editCard(x.identity, { ...x.base, cardId: "other", cardRevision: 1, addTags: ["compliance"] }),
  ).rejects.toMatchObject({ code: "REVISION_CONFLICT" });
  expect(JSON.stringify(await x.store.read())).toBe(before);
});

test("a malformed tag is TAG_INVALID and a repeated tag edit writes nothing the second time", async () => {
  const x = await setup();
  const before = JSON.stringify(await x.store.read());
  await expect(
    x.service.editCard(x.identity, { ...x.base, cardId: "other", cardRevision: 1, addTags: ["not a tag!"] }),
  ).rejects.toMatchObject({ code: "TAG_INVALID" });
  expect(JSON.stringify(await x.store.read())).toBe(before);
  // A tag does not bump the card's revision (CARD-TAGS-SPEC §3), so the same call is safe to retry.
  const once = await x.service.editCard(x.identity, { ...x.base, cardId: "other", cardRevision: 1, addTags: ["compliance"] });
  expect(once.card).toMatchObject({ tags: ["human-tag", "compliance"], revision: 1 });
  const settled = JSON.stringify(await x.store.read());
  const twice = await x.service.editCard(x.identity, { ...x.base, cardId: "other", cardRevision: 1, addTags: ["compliance"] });
  expect(twice.card).toMatchObject({ tags: ["human-tag", "compliance"], revision: 1 });
  expect(JSON.stringify(await x.store.read())).toBe(settled);
});

test("moving a card another session delivered keeps Rerun and rework with that session", async () => {
  const x = await setup();
  // The card's own session delivered it, as flowly_update_status records a delivery.
  await x.store.mutate((board) => {
    board.tasks.find((t) => t.id === "other")!.status = "in_review";
    board.events.push({
      id: "own-delivery",
      taskId: "other",
      actor: "agent",
      agentId: "own-session",
      action: "status_changed",
      from: "development",
      to: "in_review",
      at: new Date().toISOString(),
    });
  });
  await x.service.editCard(x.identity, { ...x.base, cardId: "other", cardRevision: 1, status: "development" });
  await x.service.editCard(x.identity, { ...x.base, cardId: "other", cardRevision: 2, status: "in_review" });
  const board = await x.store.read();
  const task = board.tasks.find((t) => t.id === "other")!;
  expect(task.status).toBe("in_review");
  expect(latestDelivery(board, task)).toMatchObject({ agentId: "own-session", from: "development", eventId: "own-delivery" });
  // The editing session stays visible in the card's activity.
  const edits = board.events.filter((e) => e.taskId === "other" && e.id !== "own-delivery");
  expect(edits.map((e) => [e.action, e.actor, e.agentId, e.to, e.otherCard])).toEqual([
    ["status_changed", "agent", "actor", "development", true],
    ["status_changed", "agent", "actor", "in_review", true],
  ]);
});

test("moving a card no session delivered to In review gives it no session to rework", async () => {
  const x = await setup();
  await x.service.editCard(x.identity, { ...x.base, cardId: "other", cardRevision: 1, status: "in_review" });
  const board = await x.store.read();
  const task = board.tasks.find((t) => t.id === "other")!;
  expect(task.status).toBe("in_review");
  expect(latestDelivery(board, task)).toBeNull();
});

test("a tag-only edit records its note in full, and refuses a note that does not fit beside the tag change", async () => {
  const x = await setup();
  const before = JSON.stringify(await x.store.read());
  // The tag change "+compliance" and a space come first, so the longest note that fits is 10000 - 12 characters.
  await expect(
    x.service.editCard(x.identity, { ...x.base, cardId: "other", cardRevision: 1, addTags: ["compliance"], note: "n".repeat(10000 - 11) }),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(JSON.stringify(await x.store.read())).toBe(before);
  const note = "n".repeat(10000 - 12);
  await x.service.editCard(x.identity, { ...x.base, cardId: "other", cardRevision: 1, addTags: ["compliance"], note });
  const event = (await x.store.read()).events.find((e) => e.taskId === "other" && e.action === "tags_changed")!;
  expect(event.note).toBe(`+compliance ${note}`);
});
