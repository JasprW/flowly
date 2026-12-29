import type { PaseoApi } from "@getpaseo/client";
import { readFile, stat, realpath } from "node:fs/promises";
import { extname } from "node:path";
import type { BoardStore } from "./store";
import { displayableImage, localImagePath } from "../shared/images";

const MAX_BYTES = 8 * 1024 * 1024;
const mime: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

/** How long what was read of a session is reused, from its last page: opening one asks for all its images at once. */
const REUSE_MS = 15_000;

type Cursor = { epoch: string; seq: number };
type Scan = { at: number; text: string; epoch?: string; cursor?: Cursor; done: boolean };

/**
 * Serves images referenced by a card session's own transcript (pasted images
 * live as local paths on the daemon machine, which clients cannot read). Not a
 * general file reader: the path must be an image file referenced in that
 * session's timeline, and the session must belong to the card.
 */
export class SessionImageService {
  private scans = new Map<string, Scan>();
  private searches = new Map<string, Promise<unknown>>();
  constructor(readonly store: BoardStore) {}

  /** Whether the session's timeline mentions `needle`. One search at a time per session, so they share the pages. */
  private mentions(agentId: string, needle: string, paseo: PaseoApi) {
    const search = (this.searches.get(agentId) ?? Promise.resolve()).catch(() => undefined).then(() => this.search(agentId, needle, paseo));
    this.searches.set(agentId, search);
    const settled = () => {
      if (this.searches.get(agentId) === search) this.searches.delete(agentId);
    };
    search.then(settled, settled);
    return search;
  }

  private async search(agentId: string, needle: string, paseo: PaseoApi) {
    for (const [id, scan] of this.scans) if (Date.now() - scan.at >= REUSE_MS) this.scans.delete(id);
    const reused = this.scans.get(agentId);
    if (reused && (reused.text.includes(needle) || (await this.readBack(agentId, reused, needle, paseo)))) return true;
    // Nothing reused, or the image is newer than what was read.
    const scan: Scan = { at: Date.now(), text: "", done: false };
    this.scans.set(agentId, scan);
    return this.readBack(agentId, scan, needle, paseo);
  }

  /** Reads older pages until one mentions `needle` or the session starts. Paseo 0.23 caps a page at 200 entries or 512 KB, whatever the limit. */
  private async readBack(agentId: string, scan: Scan, needle: string, paseo: PaseoApi) {
    while (!scan.done) {
      const page = await paseo.agents.ref(agentId).timeline.refetch({
        ...(scan.cursor ? { direction: "before", cursor: scan.cursor } : { direction: "tail" }),
        limit: 500,
        projection: "projected",
      });
      const entries = page.entries || [];
      // Every page must start earlier than the one before, so the search always ends.
      const moved = !!page.startCursor && (!scan.cursor || page.startCursor.seq < scan.cursor.seq);
      // Rewritten while reading: what was read may no longer be in the session.
      if (page.reset || page.staleCursor || (scan.epoch !== undefined && page.epoch !== scan.epoch)) {
        this.scans.delete(agentId);
        return false;
      }
      const text = JSON.stringify(entries);
      scan.text += text;
      scan.epoch = page.epoch;
      scan.cursor = page.startCursor ?? undefined;
      scan.done = !page.hasOlder || !entries.length || !moved;
      scan.at = Date.now();
      if (text.includes(needle)) return true;
    }
    return false;
  }

  async read(input: { taskId: string; agentId: string; src: string }, paseo: PaseoApi) {
    const path = localImagePath(input.src);
    if (!path || !displayableImage(input.src)) throw new Error("Not a local image reference.");
    const board = await this.store.read();
    const task = board.tasks.find((t) => t.id === input.taskId);
    if (!task) throw new Error("Task not found.");
    const agent = (await paseo.agents.ref(input.agentId).refresh())?.agent;
    if (!agent || agent.workspaceId !== task.workspaceId)
      throw new Error("Session is unavailable or belongs to a different workspace.");
    // JSON-escaped form is what appears inside the serialized timeline.
    if (!(await this.mentions(input.agentId, JSON.stringify(path).slice(1, -1), paseo)))
      throw new Error("That image is not part of this session.");
    // Screenshots are often temporary files that are gone by the time the timeline is read.
    const real = await realpath(path).catch((e: NodeJS.ErrnoException) => {
      throw e.code === "ENOENT" || e.code === "ENOTDIR" ? new Error("The image file no longer exists.") : e;
    });
    const type = mime[extname(real).toLowerCase()];
    if (!type) throw new Error("Unsupported image type.");
    const info = await stat(real);
    if (!info.isFile()) throw new Error("Not a file.");
    if (info.size > MAX_BYTES) throw new Error("Image is larger than 8 MB.");
    return { dataUri: `data:${type};base64,${(await readFile(real)).toString("base64")}` };
  }
}
