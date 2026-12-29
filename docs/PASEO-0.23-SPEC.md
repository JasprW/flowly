# Paseo 0.23: connections that outlive an RPC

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

## Acceptance

- Each of these works when the handler's connection closes right after the RPC returns.
- With no long-lived connection and a closed handler connection, a drain causes no unhandled rejection and keeps the message.
- On a 0.23 host the plugin stays `running` after the board, the queue and the chips are read.
