import type { PaseoAgentListOptions, PaseoAgentListResult, PaseoApi } from "@getpaseo/client";

/**
 * The connection for work that outlives an RPC (PASEO-0.23-SPEC). Since Paseo 0.23 an RPC handler's
 * `context.paseo` is closed when the handler returns; `server.paseo` stays open for the plugin's life.
 * Older hosts have no `server.paseo`, and their handler connection stays open, so it is used there.
 */
let host: PaseoApi | null = null;

/** Set once at plugin load from `server.paseo` (undefined before 0.23); null in tests' cleanup. */
export function setHostPaseo(paseo: PaseoApi | null | undefined) {
  host = paseo ?? null;
}

/** The plugin's own connection, for work no RPC started; null before 0.23. */
export function hostPaseo(): PaseoApi | null {
  return host;
}

/**
 * The connection to keep, or to hand to work the handler does not await. It acts as the plugin, not as
 * the caller: check the caller's access with the handler's own connection first.
 */
export function lastingPaseo<T = PaseoApi>(paseo: T): T {
  return host ? (host as unknown as T) : paseo;
}

/** Every session `list` finds, over all pages; for the SDK's `agents.list` and the local connection's `fetchAgents`. */
export async function allAgents(
  list: (options: PaseoAgentListOptions) => Promise<Pick<PaseoAgentListResult, "entries" | "pageInfo">>,
  filter?: PaseoAgentListOptions["filter"],
) {
  const found: PaseoAgentListResult["entries"][number]["agent"][] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ ...(filter ? { filter } : {}), page: { limit: 200, cursor } });
    for (const { agent } of page.entries) found.push(agent);
    cursor = page.pageInfo.nextCursor ?? undefined;
  } while (cursor);
  return found;
}
