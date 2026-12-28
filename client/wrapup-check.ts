/**
 * The preflight a wrap-up or delete dialog may act on. A query keeps its last answer when a refresh fails or waits for
 * the connection to come back; that answer may be out of date, so it must not be confirmed (MULTITASK-SPEC D).
 */
export function currentCheck<T>(query: { data: T | undefined; error: unknown; isPaused: boolean }): T | undefined {
  return query.error || query.isPaused ? undefined : query.data;
}
