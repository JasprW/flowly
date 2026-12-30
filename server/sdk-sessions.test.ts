import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { appendFile, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PaseoApi } from "@getpaseo/client";

// Paseo 0.23 offers these calls in the SDK; older hosts need the local connection (PASEO-0.23-SPEC).
const local = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("./local-daemon", async (original) => ({ ...(await original<typeof import("./local-daemon")>()), openLocalDaemon: local.open }));

import { setHostPaseo } from "./host-paseo";
import { daemonNativeAttention } from "./session-reads";
import { daemonRemoveAgent, removeLeftSessions } from "./summarizer-remove";
import { daemonWorkspaceRecovery } from "./workspace-restore";
import { daemonRevive } from "./background-workspace";

const state = { kind: "recoverable", workspaceId: "w", workspaceName: "Card", action: "restore", branch: null };
const pages: Record<string, unknown> = {
  first: {
    entries: [
      { agent: { id: "a1", workspaceId: "w", archivedAt: "2026-12-30T00:00:00.000Z", labels: { flowly: "summarizer" } } },
      { agent: { id: "live", workspaceId: "w", archivedAt: null } },
    ],
    pageInfo: { nextCursor: "next" },
  },
  next: {
    entries: [
      { agent: { id: "a2", workspaceId: "w", archivedAt: "2026-12-30T00:00:00.000Z" } },
      { agent: { id: "other", workspaceId: "x", archivedAt: "2026-12-30T00:00:00.000Z" } },
    ],
    pageInfo: { nextCursor: null },
  },
};
const list = async (options?: { page?: { cursor?: string } }) => pages[options?.page?.cursor ?? "first"];

/** A host's SDK; `missing` leaves out calls an older one does not have. */
function sdk(missing: string[] = []) {
  const log: string[] = [];
  const handle = (id: string, names: string[]) =>
    Object.fromEntries(names.filter((n) => !missing.includes(n)).map((n) => [n, async () => (log.push(`${n} ${id}`), n === "inspectRecovery" ? state : undefined)]));
  const paseo = {
    agents: { list, ref: (id: string) => handle(id, ["unarchive", "clearAttention"]) },
    workspaces: { ref: (id: string) => handle(id, ["inspectRecovery", "restore"]) },
  } as unknown as PaseoApi;
  return { log, paseo };
}

const client = {
  inspectWorkspaceRecovery: vi.fn(async () => state),
  restoreWorkspace: vi.fn(async () => undefined),
  fetchAgents: vi.fn(list),
  fetchAgent: vi.fn(async () => null),
  refreshAgent: vi.fn(async () => undefined),
  clearAgentAttention: vi.fn(async () => undefined),
  deleteAgent: vi.fn(async () => undefined),
  close: vi.fn(async () => undefined),
};

beforeEach(() => {
  vi.clearAllMocks();
  local.open.mockResolvedValue(client);
});
afterEach(() => setHostPaseo(null));

test("on Paseo 0.23 a restore run uses the SDK only", async () => {
  const { log, paseo } = sdk();
  const run = await daemonWorkspaceRecovery("/home").connect(paseo);
  expect(await run.inspect("w")).toEqual(state);
  await run.restore("w");
  expect((await run.archivedSessions("w")).map((s) => s.id)).toEqual(["a1", "a2"]);
  await run.reviveSession("a2");
  await run.close();
  expect(log).toEqual(["inspectRecovery w", "restore w", "unarchive a2"]);
  expect(local.open).not.toHaveBeenCalled();
});

test("the background workspace is brought back through the SDK too", async () => {
  const { log, paseo } = sdk();
  await expect(daemonRevive(daemonWorkspaceRecovery("/home"))("w", paseo)).resolves.toBe("restored");
  expect(log).toEqual(["inspectRecovery w", "restore w"]);
  expect(local.open).not.toHaveBeenCalled();
});

test.each(["unarchive", "restore", "inspectRecovery"])("a host without %s restores over the local connection", async (name) => {
  const { log, paseo } = sdk([name]);
  const run = await daemonWorkspaceRecovery("/home").connect(paseo);
  await run.restore("w");
  expect((await run.archivedSessions("w")).map((s) => s.id)).toEqual(["a1", "a2"]);
  await run.reviveSession("a1");
  await run.close();
  expect(client.restoreWorkspace).toHaveBeenCalledWith("w");
  expect(client.refreshAgent).toHaveBeenCalledWith("a1");
  expect(client.close).toHaveBeenCalledTimes(1);
  expect(log).toEqual([]);
});

test("attention is cleared with the caller's connection, or the plugin's own when no RPC asked", async () => {
  const caller = sdk();
  const plugin = sdk();
  setHostPaseo(plugin.paseo);
  await (await daemonNativeAttention("/home").connect(caller.paseo)).clear(["a1", "a2"]);
  expect(caller.log).toEqual(["clearAttention a1", "clearAttention a2"]);
  const startup = await daemonNativeAttention("/home").connect();
  expect((await startup.agents()).map((a) => a.id)).toEqual(["a1", "live", "a2", "other"]);
  await startup.clear(["a1"]);
  expect(plugin.log).toEqual(["clearAttention a1"]);
  expect(local.open).not.toHaveBeenCalled();
});

test("a host without clearAttention, or without its own connection, clears over the local connection", async () => {
  const { log, paseo } = sdk(["clearAttention"]);
  await (await daemonNativeAttention("/home").connect(paseo)).clear(["a1", "a2"]);
  expect(client.clearAgentAttention).toHaveBeenCalledWith(["a1", "a2"]);
  const startup = await daemonNativeAttention("/home").connect();
  expect((await startup.agents()).map((a) => a.id)).toEqual(["a1", "live", "a2", "other"]);
  expect(local.open).toHaveBeenCalledTimes(2);
  expect(log).toEqual([]);
});

test("a finished temporary session is deleted through the SDK", async () => {
  const archive = vi.fn(async () => ({}));
  const remove = vi.fn(async () => undefined);
  await daemonRemoveAgent()({ id: "child", archive, delete: remove });
  expect(remove).toHaveBeenCalledTimes(1);
  expect(archive).not.toHaveBeenCalled();
  expect(local.open).not.toHaveBeenCalled();
});

test("a session the SDK cannot delete is archived, without the local connection", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const archive = vi.fn(async () => ({}));
  await daemonRemoveAgent()({ id: "child", archive, delete: async () => Promise.reject(new Error("denied")) });
  expect(archive).toHaveBeenCalledTimes(1);
  expect(local.open).not.toHaveBeenCalled();
  error.mockRestore();
});

test("a session left by a plugin reload is deleted through the SDK at the next start", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const dir = await mkdtemp(join(tmpdir(), "flowly-left-"));
  try {
    const disposed = async () => Promise.reject(new Error("Daemon client is disposed"));
    const remove = daemonRemoveAgent(undefined, () => dir);
    for (const id of ["gone", "busy", "child"]) await remove({ id, archive: disposed, delete: disposed, current: () => ({ background: true }) } as never);
    const deleted: string[] = [];
    let busy = true;
    const paseo = {
      agents: { ref: (id: string) => ({
        refresh: async () => (id === "gone" ? null : { agent: { id } }),
        delete: async () => {
          if (id === "busy" && busy) throw new Error("busy");
          deleted.push(id);
        },
      }) },
    } as unknown as PaseoApi;
    await removeLeftSessions(paseo, dir);
    expect(deleted).toEqual(["child"]);
    busy = false;
    await removeLeftSessions(paseo, dir);
    expect(deleted).toEqual(["child", "busy"]);
    expect(await readdir(dir)).toEqual([]);
    expect(local.open).not.toHaveBeenCalled();
  } finally {
    error.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

test("an id stays on the list until its session is confirmed gone, also when the plugin exits midway", async () => {
  const dir = await mkdtemp(join(tmpdir(), "flowly-left-"));
  const file = join(dir, "left-sessions.txt");
  try {
    await writeFile(file, "a\nb\n");
    const seen: string[] = [];
    let reachedB = () => {};
    const atB = new Promise<void>((resolve) => (reachedB = resolve));
    let finishB = () => {};
    const paseo = {
      agents: { ref: (id: string) => ({
        refresh: async () => ({ agent: { id } }),
        delete: async () => {
          seen.push(await readFile(file, "utf8"));
          if (id !== "b") return;
          reachedB();
          await new Promise<void>((resolve) => (finishB = resolve));
        },
      }) },
    } as unknown as PaseoApi;
    const run = removeLeftSessions(paseo, dir);
    await atB;
    // An exit here leaves "b" for the next start; one noted meanwhile is kept too.
    expect(seen).toEqual(["a\nb\n", "b\n"]);
    await appendFile(file, "c\n");
    finishB();
    await run;
    expect(await readFile(file, "utf8")).toBe("c\n");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("on an older host a temporary session is deleted over the local connection", async () => {
  await daemonRemoveAgent()({ id: "child", archive: async () => ({}) });
  expect(client.deleteAgent).toHaveBeenCalledWith("child");
});
