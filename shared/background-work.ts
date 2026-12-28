/**
 * How many background tasks of a session are running, from its snapshot. Newer Paseo (seen on 0.22) also
 * counts idle heartbeats in `count` and sends `runningCount` when the two differ; older hosts send `count` or nothing (0).
 */
export function runningBackgroundWork(work: { count: number; runningCount?: number } | null | undefined): number {
  return work?.runningCount ?? work?.count ?? 0;
}
