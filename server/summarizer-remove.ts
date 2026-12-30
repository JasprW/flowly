import { appendFileSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PaseoApi } from "@getpaseo/client";
import { openLocalDaemon } from "./local-daemon";
import { dataDirectory, paseoHome } from "./service";
import { logFailure } from "./error-report";
import { isBackgroundAgent } from "./background-agent";

/** The child session a summarizer or insight run created, and is now done with. */
export type RemovableAgent = { id: string; archive(): Promise<unknown>; /** In the SDK since Paseo 0.23. */ delete?(): Promise<void> };
export type RemoveAgent = (agent: RemovableAgent) => Promise<void>;

/** What the cleanup needs from a daemon connection; `DaemonClient` satisfies it. */
export interface AgentDeleter {
  deleteAgent(agentId: string): Promise<void>;
  close(): Promise<void>;
}

/**
 * A background session (Paseo 0.16, PASEO-0.16-SPEC §3.1) is archived through the SDK: Paseo leaves
 * archived background sessions out of its archive list, so nothing piles up where the user looks, and
 * no local connection is needed. When that archive fails, the hard delete below is tried.
 *
 * The hard delete goes through the SDK where the session has `delete` (Paseo 0.23+).
 * COMPAT(sdk-local-daemon): on an older host the plugin SDK can only archive a session, which leaves
 * every summarizer child in Paseo's archive, so it is deleted over a short-lived local connection
 * (NATIVE-SESSION-SPEC §12.2); remove that when the minimum host is 0.23. Only ever called with the id
 * of a session this run created. When the delete fails for any reason, fall back to archive() so nothing
 * stays visible, and log it. On 0.23+ a plugin reload closes the SDK connection under a run still going,
 * so every call fails: the id is kept and `removeLeftSessions` deletes it when the plugin starts again.
 */
export function daemonRemoveAgent(
  connect: () => Promise<AgentDeleter> = async () =>
    (await openLocalDaemon(paseoHome(), "flowly-summarizer-cleanup", ["deleteAgent"], "This Paseo version cannot delete sessions.")) as AgentDeleter,
  directory = dataDirectory,
): RemoveAgent {
  return async (agent) => {
    if (isBackgroundAgent(agent)) {
      try {
        await agent.archive();
        return;
      } catch (error) {
        logFailure("Flowly could not archive a background session; deleting it:", error);
      }
    }
    if (typeof agent.delete === "function") {
      try {
        await agent.delete();
        return;
      } catch (error) {
        logFailure("Flowly could not delete a temporary session; archiving it:", error);
      }
      try {
        await agent.archive();
      } catch {
        keepLeft(directory(), agent.id);
      }
      return;
    }
    let client: AgentDeleter | null = null;
    try {
      client = await connect();
      await client.deleteAgent(agent.id);
    } catch (error) {
      logFailure("Flowly could not delete a summarizer session; archiving it:", error);
      await agent.archive().catch(() => undefined);
    } finally {
      await client?.close().catch(() => undefined);
    }
  };
}

const leftPath = (directory: string) => join(directory, "left-sessions.txt");
/** One id per line. Synchronous: the process may be about to end. */
function keepLeft(directory: string, id: string) {
  try {
    appendFileSync(leftPath(directory), `${id}\n`, { mode: 0o600 });
  } catch (error) {
    logFailure("Flowly could not note a temporary session to delete later:", error);
  }
}

function readLeft(directory: string): string[] {
  try {
    return [...new Set(readFileSync(leftPath(directory), "utf8").split("\n").filter(Boolean))];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** Takes one id off the list as it is now, in one synchronous step: a run may have added others meanwhile. */
function dropLeft(directory: string, id: string) {
  const path = leftPath(directory);
  const rest = readLeft(directory).filter((other) => other !== id);
  if (!rest.length) return rmSync(path, { force: true });
  writeFileSync(`${path}.tmp`, rest.map((other) => `${other}\n`).join(""), { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}

/**
 * At plugin start: deletes the temporary sessions an earlier process could not remove. An id leaves the
 * list only once its session is gone, so a failure or another exit midway leaves it for the next start.
 */
export async function removeLeftSessions(paseo: PaseoApi | null, directory = dataDirectory()) {
  if (!paseo) return;
  for (const id of readLeft(directory)) {
    try {
      const agent = paseo.agents.ref(id) as unknown as Required<Pick<RemovableAgent, "delete">> & { refresh(): Promise<unknown> };
      if (await agent.refresh()) await agent.delete();
    } catch (error) {
      logFailure("Flowly could not delete a temporary session left by an earlier run:", error, id);
      continue;
    }
    dropLeft(directory, id);
  }
}
