import type { PaseoApi } from "@getpaseo/client";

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

/**
 * The connection to keep, or to hand to work the handler does not await. It acts as the plugin, not as
 * the caller: check the caller's access with the handler's own connection first.
 */
export function lastingPaseo<T = PaseoApi>(paseo: T): T {
  return host ? (host as unknown as T) : paseo;
}
