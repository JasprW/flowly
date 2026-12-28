import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BoardStore } from "./store";
import { BoardService } from "./service";
import { runPaseo } from "./paseo-cli";

vi.mock("./paseo-cli", () => ({ runPaseo: vi.fn() }));
const run = vi.mocked(runPaseo);

let dir = "";
let store: BoardStore;
let service: BoardService;
const now = new Date().toISOString();
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "flowly-rename-paseo-"));
  run.mockReset().mockResolvedValue("{}");
  store = new BoardStore(join(dir, "data"));
  service = new BoardService(store);
  await store.mutate((b) => {
    b.projects.push({ id: "p", paseoProjectId: "native", title: "Old", description: "", primaryPath: "/r", repos: ["/r"], revision: 1, createdAt: now, updatedAt: now, archivedAt: null });
  });
});
afterEach(() => rm(dir, { recursive: true, force: true }));

test("a changed title renames the native project, even one that looks like an option", async () => {
  const saved = await service.updateProject({ id: "p", revision: 1, title: "--reset" });
  expect(saved.paseoNameError).toBeUndefined();
  expect(run).toHaveBeenCalledTimes(1);
  const args = run.mock.calls[0][0];
  expect(args.slice(0, 2)).toEqual(["project", "rename"]);
  expect(args.slice(args.indexOf("--"))).toEqual(["--", "native", "--reset"]);
});

test("an edit that keeps the title never touches Paseo", async () => {
  await service.updateProject({ id: "p", revision: 1, title: "Old", description: "new", workpad: false });
  expect(run).not.toHaveBeenCalled();
});

test("a refused board edit never touches Paseo", async () => {
  await expect(service.updateProject({ id: "p", revision: 9, title: "New" })).rejects.toThrow("Revision conflict");
  expect(run).not.toHaveBeenCalled();
});

test("a Paseo failure is reported while the board rename stands", async () => {
  // What `paseo project rename --json` 0.22.4 prints, with the desktop app's log line before it.
  const stderr = `[1228/160346.391584:ERROR:node_main.cc:154] Node.js environment variables are disabled.\n${JSON.stringify({ error: { code: "PROJECT_RENAME_FAILED", message: "Project not found" } }, null, 2)}\n`;
  run.mockRejectedValue(Object.assign(new Error("failed"), { stderr }));
  const saved = await service.updateProject({ id: "p", revision: 1, title: "New" });
  expect(saved.paseoNameError).toBe("Project not found");
  expect((await store.read()).projects[0]).toMatchObject({ title: "New", revision: 2 });
  expect((await store.read()).projects[0]).not.toHaveProperty("paseoNameError");
});
