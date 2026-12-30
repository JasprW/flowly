# Paseo 0.23: connections and SDK calls

2026-12-29. Status: implemented (`server/host-paseo.ts`).

## Host behavior

- An RPC handler's `context.paseo` acts as the calling account and is closed when the handler returns. Any later use throws `DaemonConnectionError` ("Caller-scoped context.paseo cannot be used after its handler returned…").
- `server.paseo` (new in 0.23) acts as the plugin and stays open for the plugin's life. Hooks (`agent.turn.after` and the others) already receive this connection.
- Before 0.23 there is no `server.paseo`, and a handler's connection stays open.

## Contract

- Work awaited by the handler uses the handler's `context.paseo`, so the caller's permissions apply.
- A connection kept in a field, or handed to work the handler does not await, goes through `lastingPaseo(paseo)`: `server.paseo` when the host has it, else the given connection (0.15 to 0.22 behave as before).
- Access is checked with the caller's connection before such work starts (queueing a message verifies the card and session first).
- Background work never ends the plugin process: a failed queue drain is logged and the message stays queued.

Users of `lastingPaseo`: composer queue, digests, workflow insights, finished-card memory review, manual summary refresh, Rerun of the auto review, session metadata sync, agent tools, and what follows a status change (memory review, auto wrap-up).

## SDK calls that replace the local connection

2026-12-30 (card "Paseo 0.23 上用 SDK 取代部分内部连接调用"). The 0.23.0 SDK adds calls Flowly made over its own short-lived local connection (0.22.0 has none of them):

| Work | SDK call | Code |
|---|---|---|
| Restore a wrapped-up workspace, revive the old background workspace | `workspaces.ref(id).inspectRecovery()`, `.restore()` | `server/workspace-restore.ts`, `server/background-workspace.ts` |
| Bring back its sessions | `agents.ref(id).unarchive()` | `server/workspace-restore.ts` |
| Clear native attention | `agents.ref(id).clearAttention()` | `server/session-reads.ts` |
| Hard-delete a temporary session | `delete()` on the created session | `server/summarizer-remove.ts` |

- Each call is feature-detected before use, never by version. A host without them keeps the local connection with unchanged behavior. A failing SDK call is an ordinary failure of that work and does not open the local connection.
- Background temporary sessions are still archived, not deleted (PASEO-0.16-SPEC §3.1); `delete()` is for a visible one or a failed archive. When `delete()` fails the session is archived. A plugin reload closes the SDK connection under a run still going (`Daemon client is disposed`, seen live 2026-12-30), so the archive fails too: the id is then written to `left-sessions.txt` in the plugin data directory (one per line), and the next plugin start deletes those sessions over `server.paseo`. An id is taken off the list only after its session is deleted or found gone, one at a time, so a failure or another exit midway leaves it for the next start. Only ids of sessions Flowly's own runs created get there.
- Still on the local connection on every host: removing a native project while keeping its folders (PROJECT-REMOVE-SPEC) and the Paseo version in error reports (TELEMETRY-SPEC §11.3).

## Acceptance

- Each of these works when the handler's connection closes right after the RPC returns.
- With no long-lived connection and a closed handler connection, a drain causes no unhandled rejection and keeps the message.
- On a 0.23 host, restore, unwrap, attention clearing and temporary-session delete open no local connection, also when a call fails; a temporary session left by a plugin reload is deleted at the next start; without any one of the needed SDK calls the local connection is used (`server/sdk-sessions.test.ts`).
- On a 0.23 host the plugin stays `running` after the board, the queue and the chips are read.
