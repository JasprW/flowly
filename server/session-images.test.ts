import { afterEach, expect, test, vi } from "vitest";
import type { PaseoApi } from "@getpaseo/client";
import { mkdtemp, realpath, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BoardStore } from "./store";
import { SessionImageService } from "./session-images";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((p) => rm(p, { recursive: true, force: true })));
});

async function setup(transcript: string, workspaceId = "w") {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ultra-images-")));
  roots.push(root);
  const store = new BoardStore(join(root, "data"));
  const now = new Date().toISOString();
  await store.mutate((b) => {
    b.projects.push({ id: "p", paseoProjectId: "n", title: "P", description: "", primaryPath: root, repos: [root], revision: 1, createdAt: now, updatedAt: now, archivedAt: null });
    b.tasks.push({ id: "t", projectId: "p", workspaceId: "w", sourcePath: root, repoPaths: [root], title: "T", description: "", status: "todo", priority: "normal", position: 0, revision: 1, operationId: "o", createdAt: now, updatedAt: now, archivedAt: null });
  });
  const png = join(root, "shot.png");
  await writeFile(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  await writeFile(join(root, "secret.txt"), "nope");
  const paseo = {
    agents: {
      ref: () => ({
        refresh: async () => ({ agent: { id: "a", workspaceId } }),
        timeline: { refetch: async () => ({ entries: [{ item: { type: "user_message", text: transcript.replace("$PNG", png) } }] }) },
      }),
    },
  } as unknown as PaseoApi;
  return { service: new SessionImageService(store), paseo, png, root };
}

test("serves an image referenced by the session's transcript as a data URI", async () => {
  const x = await setup("see [Image: source: $PNG]");
  const { dataUri } = await x.service.read({ taskId: "t", agentId: "a", src: x.png }, x.paseo);
  expect(dataUri).toBe("data:image/png;base64,iVBORw==");
});

test("refuses images not in the transcript, other workspaces and non-images", async () => {
  const x = await setup("nothing here");
  await expect(x.service.read({ taskId: "t", agentId: "a", src: x.png }, x.paseo)).rejects.toThrow(/not part of this session/);
  const y = await setup("see $PNG", "other");
  await expect(y.service.read({ taskId: "t", agentId: "a", src: y.png }, y.paseo)).rejects.toThrow(/different workspace/);
  await expect(y.service.read({ taskId: "t", agentId: "a", src: join(y.root, "secret.txt") }, y.paseo)).rejects.toThrow(/Not a local image/);
  await expect(y.service.read({ taskId: "t", agentId: "a", src: "https://x/y.png" }, y.paseo)).rejects.toThrow(/Not a local image/);
});

test("an image file that is gone is a plain answer, not a system error", async () => {
  const x = await setup("see [Image: source: $PNG]");
  await unlink(x.png);
  const error = await x.service.read({ taskId: "t", agentId: "a", src: x.png }, x.paseo).catch((e: unknown) => e);
  expect((error as Error).message).toBe("The image file no longer exists.");
  expect((error as NodeJS.ErrnoException).code).toBeUndefined();
});

/** A timeline the host serves at most `cap` entries at a time, whatever limit is asked for. */
function paged(x: Awaited<ReturnType<typeof setup>>, texts: string[], cap: number, onRead = () => {}) {
  let reads = 0;
  const paseo = {
    agents: {
      ref: () => ({
        refresh: async () => ({ agent: { id: "a", workspaceId: "w" } }),
        timeline: {
          refetch: async ({ cursor }: { cursor?: { epoch: string; seq: number } }) => {
            reads++;
            onRead();
            const end = cursor ? cursor.seq : texts.length;
            const start = Math.max(0, end - cap);
            return { epoch: "e", entries: texts.slice(start, end).map((text) => ({ item: { type: "assistant_message", text } })), startCursor: { epoch: "e", seq: start }, hasOlder: start > 0 };
          },
        },
      }),
    },
  } as unknown as PaseoApi;
  return { read: () => x.service.read({ taskId: "t", agentId: "a", src: x.png }, paseo), reads: () => reads };
}

test("finds an image far back in a long session, and still refuses one that is nowhere in it", async () => {
  const x = await setup("");
  const filler = Array.from({ length: 700 }, (_, i) => `message ${i}`);
  const long = paged(x, [`![shot](${x.png})`, ...filler], 100);
  // Opening a long session asks for many images at once: the pages are read once, not per image.
  await Promise.all([long.read(), long.read(), long.read()]);
  expect(long.reads()).toBe(8);
  const y = await setup("");
  await expect(paged(y, filler, 100).read()).rejects.toThrow(/not part of this session/);
});

test("however long the session is, it is read to its start, and slow reads are still shared", async () => {
  const x = await setup("");
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    // 251 pages at 200 ms each take far longer than the reuse time.
    const long = paged(x, [`![shot](${x.png})`, ...Array.from({ length: 250 }, (_, i) => `message ${i}`)], 1, () => vi.advanceTimersByTime(200));
    await Promise.all([long.read(), long.read(), long.read()]);
    expect(long.reads()).toBe(251);
  } finally {
    vi.useRealTimers();
  }
});

test("an image added right after the session was read is found", async () => {
  const x = await setup("");
  const texts = ["hello"];
  const live = paged(x, texts, 100);
  await expect(live.read()).rejects.toThrow(/not part of this session/);
  texts.push(`![shot](${x.png})`);
  await expect(live.read()).resolves.toMatchObject({ dataUri: expect.any(String) });
});

test("a session rewound while it is read keeps nothing of what was read before", async () => {
  const x = await setup("");
  const page = (text: string, hasOlder: boolean, extra = {}) => ({ epoch: "e", entries: [{ item: { type: "assistant_message", text } }], startCursor: { epoch: "e", seq: 5 }, hasOlder, ...extra });
  let rewound = false;
  const refetch = async ({ cursor }: { cursor?: unknown }) => {
    if (!cursor) return rewound ? page("hello", false) : page(`![shot](${x.png})`, true);
    rewound = true;
    return page("", false, { reset: true });
  };
  const paseo = { agents: { ref: () => ({ refresh: async () => ({ agent: { id: "a", workspaceId: "w" } }), timeline: { refetch } }) } } as unknown as PaseoApi;
  await expect(x.service.read({ taskId: "t", agentId: "a", src: join(x.root, "other.png") }, paseo)).rejects.toThrow(/not part of this session/);
  await expect(x.service.read({ taskId: "t", agentId: "a", src: x.png }, paseo)).rejects.toThrow(/not part of this session/);
});
