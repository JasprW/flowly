# Live move of a real card (implementer's evidence)

Date: 2026-12-20. Commit: 31c0ebf (the installed `flowly` plugin's checkout was temporarily detached at 31c0ebf and reloaded; afterwards back on `main` 0bfd764 and reloaded, plugin `running`).

Card: 「反问用户能力」 (`7df06568`), from project 「lunar lane迭代」 to 「vpe-agenda」. Its 3 sessions were idle or closed before the move. Plugin data was backed up first (SQLite `.backup`, `guardrails.json` and `flow/`, kept outside the repository).

UI: Chrome for Testing, headless, 1440×900, app.paseo.sh connected to the local daemon. A fresh browser asks the user to trust each client plugin: only Flowly was allowed, the other 7 were denied in that throwaway context. Screens were taken with `docs/promo/shot-lib.mjs` (`hidePrivate`, `shot`, `pageText`). The navigation steps were written in the probe instead of using `open()`, because `open()` cannot get past the trust prompts.

- Drawer → More task actions → 移到项目… (Move to project…). Dialog (`live-dialog.png`): target vpe-agenda, lane 测试 (the card's own) preselected, 「2 个想法随卡片移动」, 「2 条记忆随卡片移动」, the detach notice, no blockers, no link line (the card had no links).
- Move pressed. The lunar lane迭代 board then shows 22 cards (was 23), the 测试 lane is empty, and memory shows 1 (was 2) (`live-after.png`). The success toast was not captured in the page text.

Daemon data, read-only check after the move:
- Task: project vpe-agenda, status test, `workspaceId` `unbound-7df06568…`, `sourcePath` /Users/franklin/Desktop/vpe-agenda. Event `moved`: "Moved from lunar lane迭代 to vpe-agenda; detached from its workspace".
- Ideas 2, artifacts 10 and the workpad are all in vpe-agenda.
- `guardrails.json`: the two notes only this card produced (`76499406` active, `438d4bd6` archived) are in vpe-agenda. The card's items and clues are in vpe-agenda.
- Flow log: 0 lines of the card in the lunar lane迭代 log, 107 in the vpe-agenda log. Backups `removed/task-7df06568…-moved-….json` and `…-flow-moved-….jsonl` were written.
- Paseo: workspace `wks_cee43b960e34e845` and its 4 sessions are unchanged. None is archived or deleted.

Not run: compact layout, phone.
