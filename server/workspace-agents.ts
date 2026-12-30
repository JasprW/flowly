import type { PaseoAgent, PaseoAgentListOptions, PaseoApi } from "@getpaseo/client";

/** How many workspaces are asked for at once. */
const PARALLEL = 8;

/**
 * Every session, archived included, of these workspaces (PERFORMANCE-SPEC §3.1).
 *
 * An archived-inclusive list of the whole host reads every session record Paseo keeps for each page, and
 * holds the daemon up while it does. `filter.workspaceId` (Paseo 0.23; the pinned SDK does not type it)
 * reads one workspace's records. An older host ignores it: the first answer with another workspace's
 * session says so, and that listing is followed to its end as the one full scan it already is.
 *
 * `seen` gets each session as it arrives, for a caller that keeps what was read when a later page fails.
 */
export async function workspaceAgents(paseo: PaseoApi, workspaceIds: Iterable<string>, seen?: (agent: PaseoAgent) => void): Promise<PaseoAgent[]> {
  const wanted = new Set(workspaceIds);
  const found = new Map<string, PaseoAgent>();
  let wholeHost = false;
  const read = async (workspaceId: string) => {
    const filter = { includeArchived: true, workspaceId } as PaseoAgentListOptions["filter"];
    let cursor: string | undefined;
    do {
      const page = await paseo.agents.list({ filter, page: { limit: 200, cursor } });
      for (const { agent } of page.entries) {
        if (agent.workspaceId !== workspaceId) wholeHost = true;
        if (!agent.workspaceId || !wanted.has(agent.workspaceId)) continue;
        found.set(agent.id, agent);
        seen?.(agent);
      }
      cursor = page.pageInfo.nextCursor ?? undefined;
    } while (cursor);
  };
  const [first, ...rest] = wanted;
  if (first !== undefined) await read(first);
  for (let i = 0; i < rest.length && !wholeHost; i += PARALLEL) await Promise.all(rest.slice(i, i + PARALLEL).map(read));
  return [...found.values()];
}
