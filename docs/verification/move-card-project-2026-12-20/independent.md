# Independent verification: move card to another project (1f5bc6e)

- Commit: `1f5bc6e` (feat(cards): move a card to another project), verified in temporary detached worktree `/tmp/flowly-verify-1f5bc6e` (removed afterwards)
- Node: v23.11.0; `npm ci` completed (audit warnings only)
- Spec: `docs/TASK-MOVE-PROJECT-SPEC.md` §3, §5

## Commands

| # | Command | Exit | Result |
|---|---|---|---|
| 1 | `npm run typecheck` | 0 | clean |
| 2 | `NODE_ENV=test FLOWLY_TELEMETRY=0 npx vitest run server/task-move.test.ts shared/i18n.test.ts server/links.test.ts server/guardrails.test.ts server/sqlite-parity.test.ts` | 0 | 5 files passed; 83 tests passed, 0 failed, 0 skipped |
| 3 | `NODE_ENV=test FLOWLY_TELEMETRY=0 npm test` | 1 | 175 files passed, 1 failed, 1 skipped (177); 1682 tests passed, 1 failed, 6 skipped (1689) |

Failure in run 3 (the known Node 23 failure, not related to this change):

```
 FAIL  server/sqlite-store.test.ts > writes > a write that fails inside the transaction changes neither the database nor the cache
Error: cannot start a transaction within a transaction
 ❯ transaction server/sqlite-storage.ts:185:6
```

No other failures.

## Verdicts against spec §3

**(a) Nothing written on validation failure: PASS.**
- `server/store.ts:502-520`: revision, target, same project, archived, lane, and automatic-review checks all throw before the backup (`writeFileDurable`, line 534) and before the board commit (`transaction`, `server/store.ts:105-125`). A thrown operation skips persistence.
- `server/task-move.ts:62-72` (`TaskMover.move`): blockers (`blockers()`, lines 36-45) and `keepsWorkspace()` (lines 47-53) are read-only and run before the store call.
- `server/task-move.test.ts:80-113` asserts the stale revision, same project, unknown project, unknown task, disabled lane, running review and archived card cases. Revision moves only by the three setup mutations (`revision + 3`).
- Gap, not a failure: the test does not assert that no backup file is created on failure. Blockers (running session) are checked in `TaskMover`, outside the store's queue, not re-checked inside the commit. Spec §3.4 asks only for revision and target to be rechecked, so this is a note, not a violation.

**(b) Only notes sourced solely by the moved card move: PASS.**
- `server/guardrails.ts:213-217` (`movingNotes`): a note moves only if every card in its provenance and `sources[]` is the moved card. Shared notes count as `kept`.
- `server/guardrails.ts:228-258` (`moveTaskGuardrails`): moves the notes, the card's items, clues and errors (filtered by `projectId === from`). Pinned notes beyond the target's pin limit are unpinned. Then `displaceNotes` runs for the target.
- Guidelines and commands are never touched (`kind === "note"` filter at line 215).
- Run order matches §3.5: `index.server.ts:681-684` wires it after the board commit, and `server/task-move.ts:73-75` logs failures without undoing the move.

**(c) Workspace kept only when its directory matches target repos, else `unbound-<id>`; no Paseo resource archived or deleted: PASS.**
- `server/task-move.ts:47-53` (`keepsWorkspace`): `repoMatcher(repos)` on the workspace directory.
- `server/store.ts:540-547`: without `keepWorkspace`, `workspaceId = unbound-<id>`, and `ownsWorkspace` and `baseRef` are deleted. `detached` is set only when the card was previously bound.
- The SDK `refresh()` returns `PaseoWorkspace | null` (`node_modules/@getpaseo/client/dist/index.d.ts:122`). A missing workspace gives `null`, which detaches the card as spec §3.2 requires. A transport error instead throws before any write.
- No `archive` or `delete` call exists in `server/task-move.ts` or in `moveTaskToProject`. The only Paseo call is `workspaces.ref(...).refresh()`.
- Note: `keepWorkspace` is decided before the store commit, so a directory change in the gap is not seen. Low risk.

**(d) Links removed with `unlinked` events on both cards: PASS.**
- `server/store.ts:549-559`: for each link touching the card, an `unlinked` event goes to the other card (if it still exists) and to the moved card. Note text uses the relation label.
- `server/store.ts:560`: `board.links` filtered to drop links touching the card.
- `server/flow-log.ts:117-138` (`moveTask`): lines copied to `removed/task-<id>-flow-moved-<time>.jsonl` (exclusive create) first, then appended to the target (`write`, deduped by id), then the source is rewritten without them.

## Raw output
Only the one failure above, from run 3. Full logs are in `/tmp/targeted.log` and `/tmp/full.log` in the verifier's sandbox.
