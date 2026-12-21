# Move a card to another project

Status: requested by the user on 2026-12-20: move the card “反问用户能力” from the project “lunar lane迭代” to “vpe-agenda”, with its memory and ideas. Flowly could not do this. The user chose to build the feature instead of recreating the card by hand, and made three decisions (2026-12-20):

- **Workspace**: when the card's workspace directory is outside the target project, the card is detached from it. Its sessions stay in Paseo where they are; nothing is archived or deleted.
- **Memory**: only notes whose sources are all this card move. Notes that other cards also sourced stay in the old project.
- **Links**: links to cards of the old project are removed, and both cards record `unlinked`, the same as Delete permanently.

## 1. Entry point

The board card menu and the drawer's task menu show **Move to project…** above *Delete permanently…*. The item is hidden when the board has no other active (not archived) project, and disabled while the card's project is archived or the card is archived.

## 2. Dialog

Title: “Move “<title>” to another project?”. On open the dialog calls `tasks.move-project-check({ id })`, which returns the card's revision, the blockers and, for each active target project, what the move would do.

- **Project**: a choice of the other active projects, in board order. No default; the move button is disabled until one is chosen.
- **Lane**: the target project's enabled lanes. The default is the card's current status when that lane is enabled in the target, otherwise the target's first enabled lane.
- **What moves** (one line each, shown only when not zero): ideas, memory notes; links removed. When some memory notes stay behind because other cards also sourced them, a line says how many stay.
- **Workspace**: when the target does not contain the workspace directory, one line says: “The card leaves its workspace. Its sessions stay in Paseo under the old project and are no longer listed on the card.” When the target contains it, nothing is shown, because the binding is kept.
- **Blockers** (shown, *Move* disabled): a running or initializing session, or one with background tasks still running, in the card's workspace (same rule as the wrap-up preflight, MULTITASK-SPEC); an automatic review running or waiting on the card; a finished-card memory review of the card running or waiting (its notes would otherwise land in the old project).
- Buttons: *Cancel* / *Move*. Errors keep the dialog open with the message and read the check again (a stale revision or new blocker), keeping the chosen project and lane. On success the dialog closes, the drawer (when it showed the card) closes, and a native toast says “Moved to <project>”.

## 3. Server

`tasks.move-project({ id, revision, projectId, status })`. The name `tasks.move` is taken by up/down ordering.

The handler runs the same checks as the preflight, then:

1. **Validation** (nothing written on failure): the card exists and its revision matches (“Revision conflict: reload the card before moving it.”); the target exists, is active and is not the card's project; the card and its project are not archived; `status` is an enabled lane of the target (`laneProblem`); no blocker from §2.
2. **Workspace**: read the workspace through the SDK. The binding is kept only when the workspace exists and its directory matches `repoMatcher(target.repos)`. Otherwise the card gets the placeholder `workspaceId: "unbound-<taskId>"` (PROJECT-FOLDER-SPEC §restore) and loses `ownsWorkspace` and `baseRef`. Paseo resources are never touched. A wrap-up's restore needs the original binding, so a detached card's later move out of Done/Cancelled restores nothing (WORKSPACE-RESTORE-SPEC finds no workspace and reports it). When the card is detached, its file artifacts stored relative to the old workspace (`./…`, CARD-ARTIFACTS-SPEC §2.2) are rewritten as absolute paths in that workspace (else in the old source path), so they keep naming the same file; outside the target's roots they show as unavailable rather than resolving to another file. A detaching move whose rewritten path would exceed the 2000-character artifact target limit is refused before anything is written (“A file artifact's path would be too long once made absolute. Shorten or remove it first.”). A memory review that started after the preflight is caught again inside the board write, after the backup is written (its last await) and before the first change; the backup is then deleted (“A memory review of this card is running. Wait for it to finish first.”).
3. **Backup**: before the board write, the card's records (task, ideas, links, artifacts, workpad) go to `<plugin data>/removed/task-<id>-moved-<time>.json` (exclusive create, 0600), along with the source and target project ids.
4. **One board write**: inside it, the revision and the target are checked again.
   - Task: `projectId`, `status`, `position` = the largest position in the target lane + 1, `sourcePath = target.primaryPath`, `repoPaths = [target.primaryPath]`, `revision + 1`, `updatedAt`. `review` and `reviewWaiting` are dropped, because they describe checks of the old project. `origin`, tags, type, images, priority, title and description are kept.
   - Ideas the card proposed (`idea.taskId === id`) get the target `projectId`. Ideas that other cards proposed and this card accepted stay where they are.
   - Artifacts and the workpad get the target `projectId`.
   - Links touching the card are removed. The other card records `unlinked`, as in TASK-DELETE.
   - Events, agent receipts and plans are keyed by card and are unchanged. One event `moved` (actor human, note “Moved from <source> to <target>”, plus `; <old lane> → <new lane>` when the lane changes and `; detached from its workspace` when it was detached) is added. A lane change through a move is not a `status_changed`: it starts no wrap-up prompt, auto wrap-up or review. The card's Attention dismissals are dropped.
   - `assertBoardInvariants` runs as for every write: the workspace binding stays unique, and `sourcePath`/`repoPaths` stay inside the target repos.
5. **After the commit** (each step logged with `logFailure` on error; a failure does not undo the move, and a failed memory or flow-log step is named in the output's `incomplete`):
   - A finished-card memory review that ends after the move stores its notes in the card's current project.
   - Guardrails (`guardrails.json`, GUARDRAILS-SPEC): every note whose `source.taskId` and `sources[].taskId` name only this card gets the target `projectId`. If such a note is pinned and the target is at its pin limit, it moves unpinned. The card's own items, clues and errors also get the target `projectId`. Guidelines and commands stay with the old project, because they are that project's review rules. Then `displaceNotes` runs for the target, so the target keeps within its note limit.
   - Flow log: the card's lines move from `flow/<source>.jsonl` to `flow/<target>.jsonl`. They are first copied to `removed/task-<id>-flow-moved-<time>.jsonl`, then appended to the target, and the source is rewritten without them. Every other line of the source, unreadable ones included, is kept as it was. A failed move of the lines is retried once; rerunning is safe because the target skips ids it has.
   - Workflow insights are unchanged: the command log and findings stay with the old project as its history.
   - Tool contexts are pruned (`tools.pruneContexts`): a session binding whose workspace is no longer its card's is deleted, so a detached card's old sessions stop being Kanban-managed (no lifecycle events, status rules or memory clues from their turns, and their tool calls fail). A turn that was already being recorded when the binding went still adds no memory clue: the clue write re-reads the board and checks that the card is still bound to that session's workspace. Hooks also treat a session as managed only while its card is still bound to that workspace, so a binding whose prune failed is ignored. Accepted boundary: a clue written in the moment between that re-read and the move's commit is moved with the card's other clues.
   - Project-folder snapshots of both projects are rewritten by the commit hook.
6. **Unchanged**: summaries, card images, session reads and form drafts are keyed by card.

Output: `{ id, projectId, status, detached: boolean, moved: { ideas, notes, items }, notesKept, linksRemoved, backup, incomplete: ("memory" | "flow")[] }`. When `incomplete` is not empty the client shows an error toast instead of the success toast: “Moved to {project}, but part of its memory or history stayed behind. See the plugin log.”

Lane: the `moved` event counts as a status change for the A1r rule (PROGRESS-RULES): a turn that resumed the card before the move and ends after it without a report does not restore its earlier lane over the one chosen in the move.

Agent tools: an agent session of the moved card that still holds the old request gets a revision conflict and re-reads. When the card was detached, its old sessions' reads and writes fail with SESSION_MISMATCH (“Card is missing or no longer bound to this workspace.”), and their bindings are pruned (§3.5).

## 4. Errors (English, daemon)

- “Task not found.” / “Project not found.”
- “Revision conflict: reload the card before moving it.”
- “The card is already in this project.”
- “Archived cards and projects cannot be moved.”
- The lane problem text from `laneProblem`.
- A blocker's text (the wrap-up preflight's wording).
- “An automatic review of this card is running. Wait for it to finish first.” / “A memory review of this card is running. Wait for it to finish first.”
- “A file artifact's path would be too long once made absolute. Shorten or remove it first.”

## 5. Acceptance

- Store: the move rewrites only the moved card's task, ideas (its own), artifacts and workpad; links removed with `unlinked` on the other card; one `moved` event; position at the end of the target lane; revision + 1; backup written. A stale revision, an unknown target, the same project, an archived card or project, or a disabled lane writes nothing.
- Workspace: the binding is kept when the directory is inside the target repos; otherwise the card is detached (`unbound-<id>`, no `ownsWorkspace`/`baseRef`); no Paseo call archives or deletes anything.
- Guardrails: notes sourced only by the card move; a note also sourced by another card stays; the card's items, clues and errors move; guidelines and commands stay.
- Flow log: the card's lines are in the target's log and not in the source's.
- Preflight: a running session or a running/waiting auto review blocks; counts match the move.
- Client: menu item in the board and drawer menus; the dialog's project and lane pickers; strings in all catalogs.
- Live: the card “反问用户能力” moves from “lunar lane迭代” to “vpe-agenda” through the installed plugin, with its 2 ideas and the notes it alone sourced.

## 6. Onboarding and telemetry

The entry sits in the card menus next to Delete permanently. It does not change how projects, cards and sessions map to Paseo, and it is not a headline capability, so the tour and tips are unchanged. No heartbeat field is added: the move is a rare housekeeping action.
