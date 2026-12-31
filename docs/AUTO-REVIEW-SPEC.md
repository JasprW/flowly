# 交付自动验收（AUTO-REVIEW-SPEC）

> 2026-10-28：本文部分内容被 [GUARDRAILS-SPEC](GUARDRAILS-SPEC.md) 取代（§12）。被取代：§1.1 用户路径、§4.1 L1、§4.2 的规则种类与 `types`、§6 全部配置、§7 Insights、§8.1 的 rules / guidance / reviewDraft、§8.4、§8.5 的多数 RPC、§9.2 的“Auto review 在 Workpad 之前、Workpad 默认收起”（评审现在是 Workpad 里的 Review 组，Workpad 默认展开）、§9.3、§9.6 的 What's new、§12 P3 的 2、4、5、D7、D8、D10、D11、D13–D16；仍有效：§2、§3、§4.3、§4.4 的 session 跑法、§4.5、§5、§8.2 骨架、§8.3、§9.1、§9.2 的 Rerun、§9.4、D1–D6、D9、D12、D17。
>
> 2026-12-31：回合归属与评审尺度的补充见 §3.7。

状态：已实现（部分内容后来被 GUARDRAILS-SPEC 取代，见上）；§3.5（失败之后的重试与 Attention）已实现。决定见 §11。卡片 `4286f00a`（Auto Review）。

## 1. 目标与用户路径

一句话：**打开 Auto review 后，agent 每次交付都先经过检查：Flowly 跑项目的检查命令，再由独立的评审者确认改动做到了用户在卡片和对话里要求的事；没做到就退回给 agent 返工，做到了才提醒用户。**

用户不需要设计规则。默认配置能直接用；卡片要查得更细时直接对 agent 说；规则随使用由 Insights 根据用户实际纠正过的事推荐。

### 1.1 用户路径

| 阶段 | 用户做的 | 用户看到的 |
| --- | --- | --- |
| 新用户 | 无 | 不推。导览 More features 里一句被动介绍（§9.6） |
| 新用户用了一阵，交付后常返工 | 在 Insights 点 **Set up auto review** | Insights 顶部：“最近 14 天交付的 N 张卡里，有 M 张交付后你又让 agent 改了”，附卡片（§7.1）。点击进入历史分析（§6.2） |
| 老用户升级到 1.8.0 | 在 What's new 点 **Suggest checks from past cards** | 当前项目的门禁总结与预选好的检查（§6.2） |
| 任何人主动打开 | Edit project → 打开 Auto review → 勾选识别到的命令 → Use these | 内置检查 + 识别到的命令（§6.1）；有足够历史时可点 **Suggest checks from past cards** |
| 日常 | 照常和 agent 干活 | 交付后卡面 “Reviewing 1/3”；通过后 Attention 提醒，抽屉先显示评审结果；没过时卡片自己回到工作阶段，agent 收到返工消息 |
| 复杂的卡 | 在会话里说“这个涉及迁移，重点查旧数据能不能读” | 内置检查读到这句话，按它判定（§4.2） |
| 返工到上限仍不过 | 回复 agent 或接手 | 卡片在 Blocked，Attention 显示 Review failed |
| 用了一阵 | 在 Insights 点 **Add check** | Insights 推荐由用户反复纠正长出来的检查，或建议暂停从没失败过的检查（§7.2） |
| 少数人细调 | 项目设置里编辑检查，或 **Adjust with AI** | 规则列表；设置卡片里与 agent 对话后 Apply 草案（§6.3） |

### 1.2 不做

人拖进 In review 时触发；评审 agent 改代码；多个评审者投票；CI/PR 状态接入（PR 自动化不在 v1 范围内）；外部推送；清除 Paseo 原生的回合结束提醒（D4）；临时 worktree 隔离（D6）；卡片自己的规则列表、评审等级、按改动路径触发的规则（D11）。

## 2. 复用与已知限制

| 需要 | 现有机制 | 用法 |
| --- | --- | --- |
| 交付时的 workpad 检查 | `openItems()` + `WORKPAD_OPEN` / `acknowledgeOpen`（WORKPAD-SPEC §5.3，`server/delivery-gate.ts`） | L1 已删除（GUARDRAILS-SPEC D3），只剩清单缺失的 `SETUP_INCOMPLETE` |
| 验证是否在当前代码上跑的 | `validationFreshness()`（`shared/workpad.ts`） | 直接用 |
| 交付前的阶段 | 进入 In review 的 `status_changed` 带 `from` | 退回目标（§3.2） |
| 退回后继续 | A1 回到最近的工作阶段（`resumeStage()`，`server/progress-rules.ts`） | 直接用 |
| 临时模型 session、结构化输出、超时、硬删除 | 摘要器：`agents.create({ outputSchema, labels })` + `runSummaryModels` + `summarizer-remove.ts` | 评审 session |
| 项目级的临时 session | Flowly background workspace（BACKGROUND-WORKSPACE-SPEC） | 历史分析（§6.2） |
| 给已有 session 发消息 | composer 的发送队列 | 返工投递 |
| 读 session 里用户的话 | `timeline.refetch({ projection: "projected" })` 的 `user_message`；项目记忆的线索（PROJECT-MEMORY-SPEC §4.0） | 内置检查、历史分析、返工提示 |
| 定期分析 | Insights 运行（INSIGHTS-REDESIGN-SPEC，WORKFLOW-INSIGHTS-SPEC §4） | 检查建议（§7.2） |

已知限制：

1. **Paseo 原生提醒拦不住。** 交付那一轮结束时 Paseo 会提醒 “agent 完成了”，这时评审还没开始；Flowly 只控制自己的 Attention，在卡片上标注评审状态（D4）。
2. **Paseo 脚本拿不到退出码。** 命令检查由 daemon 用参数数组直接起子进程。
3. **共享工作区会互相干扰。** 多张卡共用项目根目录时，命令测到的是所有卡的改动合在一起的状态。不隔离（D6），结果标注“共享工作区”，记录 sha 和 dirty。agent 把改动放在另一个 worktree 时，交付带上 `worktree`，评审就在那里跑（§3.4）。
4. **workpad 里的命令不自动执行。** 那是被评审的 agent 写的，照着执行等于让它绕过 Paseo 的权限确认。daemon 只执行项目规则里的命令，规则只能由用户写入或确认（§6）。

## 3. 流程与状态

### 3.1 触发

**agent** 调用 `flowly_update_status(in_review)`，并成功提交，项目开启了 Auto review，卡片未归档、不是设置卡片（§6.3），且有对这张卡生效的检查（§4.2）。人拖进 In review 不触发。

评审在**交付的那个 session 这一轮结束后**才开始（`agent.turn_ended`）；交付时该 session 已空闲则立即开始。交付之后同一轮里 agent 还可能改 workpad 或改动内容，这些会改变指纹让评审作废；只提交、推送不会（§3.6）。回合结束的 hook 先把评审入队，再做设置、模型、timeline 等读取（2026-11-13）。检查计算不等待这些读取（只有轮次取决于一个还没记下结束的回合时，才等本轮 `agent.turn_ended` 记下 `byUser`，最多 15 秒，§3.3）；只有返工消息等待本轮 `agent.turn_ended` 记录提交后才发送，防止返工的新回合开始后被旧回合的结束记录覆盖。记录失败则不发送返工，并把评审记为 Unavailable。

**等待评审**（2026-11-13）：交付的同一次写入里记下 `task.reviewWaiting`。从交付到评审开始（等回合结束、项目内排队），卡片在 In review 时显示 “Waiting for review”，上一次评审的结果不显示、不进 Attention、不能 Rerun；这期间卡片的未读同 Reviewing 一样暂不计入。评审开始的那次写入清除它；这次交付没被评审（卡片已离开 In review、项目关了 Auto review 等）时也清除。等待中的交付只记在内存里：等待期间插件重启，启动时清除标记，卡片仍在 In review 时评审记为 Unavailable（“Flowly restarted before the review started.”），人可以按 Rerun。

```mermaid
stateDiagram-v2
    [*] --> Waiting: agent 交付到 In review
    Waiting --> Reviewing: 交付回合结束且排到本卡
    Waiting --> Unavailable: 插件重启
    Reviewing --> Passed: 所有检查通过或不适用
    Reviewing --> Rework: 有检查不通过，且已返工次数 < maxRounds
    Reviewing --> Failed: 有检查不通过，且已返工次数 = maxRounds
    Reviewing --> NeedsUser: 没有决定性的不通过，有决定性的 needs_user
    Reviewing --> Unavailable: 评审本身出错
    Reviewing --> Cancelled: 内容或 workpad 变化 / 人移动卡片（立即停止）
    Reviewing --> Held: A1 让卡片离开 In review
    Held --> Passed: A1r 还原且内容未变（同样可到 Rework、Failed、NeedsUser、Unavailable）
    Held --> Cancelled: A1r 还原但内容变了
    Rework --> Waiting: agent 修改后再次交付
    Passed --> [*]: 留在 In review，放开被压住的未读
    Failed --> [*]: 移到 Blocked，进入 Attention
    Unavailable --> [*]: 留在 In review，进入 Attention
    NeedsUser --> [*]: 留在 In review，进入 Attention（写明要人做什么）
```

同一项目同一时间只跑一个评审（排队），因为它们的卡可能共用目录。

### 3.2 各状态

- **Reviewing**：卡片在 In review。这张卡在 Flowly Attention 里的**未读**信号暂不计入；权限请求、错误、提问照常计入。
- **Rework（R1）**：
  1. 退回目标 = 触发这次评审的交付事件的 `from`。它是 Design、Development 或 Test 且泳道开启时回到那里；否则（`from` 是非工作阶段、泳道已关闭、事件已被裁剪）按 `resumeStage()` 的 Blocked 分支取最近的工作阶段；仍没有时用第一个开启的工作阶段。
  2. 同一次写入里改状态（actor=system，`rule: "R1"`，task revision +1），**然后**发返工消息（§5）。状态先离开 In review，新一轮开始时 A1 就不会把卡改到 Development。
  3. 项目关闭 autoStatus 时 R1 照常运行。
- **Failed（R2）**：返工次数已达 `maxRounds` 仍不通过，不再发消息；卡片移到 Blocked（actor=system，`rule: "R2"`，note “Auto review failed after N rework rounds”），进入 Attention。Blocked 泳道关闭时留在 In review。之后用户在该卡 session 里回复，A1 照常把卡拉回最近的工作阶段；人也可以按 Rerun 重新评审（§3.5）。在人介入之前，agent 的再次交付不启动自动评审（§3.3 返工用完）。
- **Unavailable**：评审机制本身出错：工作目录不可用、命令起不来或超时、评审 session 失败或输出无法解析、返工 session 已不在、评审进行中 Flowly 重启。卡片不动（R1 之后投递失败时保持退回状态），进入 Attention 并显示原因。不计返工次数。
- **Needs you（needs_user，2026-11-26）**：没有决定性的不通过（§3.6），但有决定性的 `needs_user` 项：问题要人或外部条件才能解决（要用户决定、要设备或账号、要别的团队、事情已经发生无法重做）。不发返工，卡片留在 In review，不计返工次数；进入 Attention，原因是 “Review needs you”，后面跟要人做的事（各 `needs_user` 项的 detail，见 §9.4）。人改状态、按 Rerun，或人发消息开始的回合结束后消除（§3.5；后台唤醒的回合不算）。人可以 Rerun。
- Failed、Unavailable 与 Needs you 的 Attention 在人对这张卡有动作后消除（§3.5）。
- **Cancelled**：开始时记录指纹（workpad revision、本次改动的内容摘要 `content`，以及 HEAD sha、dirty，见 §3.6）。写结果前内容摘要或 workpad revision 变了就丢弃结果：不改状态、不发消息、不进 Attention。task revision 不再参与（2026-11-26）。卡片仍在 In review 时显示 “Review cancelled”，可 Rerun。
  - 人把卡移出 In review（拖动、菜单、手机 Actions，任意 `actor: "human"` 的 `status_changed`）或归档：**立即**停掉这次评审：正在跑的命令连同其子进程被结束，评审 session 被删除（0.16 上归档），结果记为 Cancelled，原因 “A person moved the card during the review.”。
  - 卡片因 A1（人在卡片 session 里发消息）离开 In review：评审照常跑完。结束时卡片仍不在 In review 就把结果**挂起**（`held`，状态记 Cancelled，原因 “The card left In review during the review.”），不改状态、不发消息。之后 A1r 把卡还原到 In review 时重新算内容摘要：与开始时相同（workpad revision 也相同）就按挂起的结果走（通过、R1/R2、Needs you、Unavailable，与当场结束完全一样）；不同就丢弃，仍是 Cancelled。挂起期间 agent 再交付则新评审替换它；人改状态或归档时清除挂起。
- 通过后从不自动移到 Done。

### 3.3 返工计数

- `round` 从 1 开始，每次 Rework 后再交付 +1；已返工次数 = `round - 1`。`maxRounds = 2` 表示最多自动返工 2 次、最多评审 3 次；`maxRounds = 0` 表示第一次不通过就进 Blocked。
- 重置为 1（2026-11-26 起只认人）：上一次评审不是 Rework；上一次评审结束后人改过卡片状态；人按 Rerun；上一次评审结束后，这张卡的 session 里有**人发消息开始的回合**（返工消息开始的那一回合除外）。回合是不是人发起的，看它 `agent.turn_ended` 事件的 `byUser`：Paseo 后台任务唤醒的回合（没有新的用户消息，或以 `<task-notification`、`<system-reminder` 等注入文本开始）和返工消息开始的回合为 false，不算（回合归属见 §3.7）；读不到 timeline 的回合（`byUser` 缺失）来源未知，不算，只有确认 `byUser` 为 true 的回合结束才重置（2026-11-27 改，之前按人算）。轮次取决于一个还没记下结束的回合（返工回合以外、上一次评审之后开始的回合，通常就是交付所在的回合）时，评审在开始前等它的 `agent.turn_ended` 写入，最多 15 秒；等不到时按已记下的事件判断（没结束的回合不算）。交付就在返工回合里时不等。
- **返工用完（2026-12-08，取代每卡总上限）**：上一次评审是 Failed（R2，含 `maxRounds = 0` 时第一次就不通过），且之后**人没有介入**时，agent 的交付不启动自动评审：不跑命令，不建评审会话，卡片留在 In review，保留那次 Failed 的结果（Review failed），交付标记 `reviewWaiting` 在同一次写入里清掉；记一条 `review_skipped` 事件（actor=system，note “Auto review skipped: the N rework rounds were used up and no person has stepped in since”）。人介入指上一次评审结束后：人改过卡片状态；人按 Rerun；或这张卡的 session 里有**人发消息开始的回合**结束（判定同上一条的 `byUser`，只是 Failed 之后没有发返工消息，所以不排除任何回合）。人介入后下一次交付从 round 1 评审，再给一整轮 `maxRounds` 次返工。交付所在回合可能就是人发起的：没结束时同样最多等它 15 秒，等不到按没有介入处理。被跳过的卡留在 In review；项目关闭 Auto status 时人发消息也不会把它移出 In review，所以此后 agent 在 In review 里再次交付（状态不变的 `in_review` 写入）同样算交付并入队评审，按上面的规则决定跳过还是从 round 1 评审；只要卡在 In review 且最近一次评审是 Failed 就如此（交付被跳过、Blocked 泳道关闭时的 R2、旧版每卡上限留下的卡都是这样），其它状态不变的写入照旧不触发评审。这样的再次交付和其它交付一样：可以带 `worktree` 和 `disputes`，没带 `worktree` 时照样按输出里的 PR 找 worktree（§3.4）。一张卡总共评审多少次不再设上限：有人参与的长任务每次介入都拿到新的返工预算；没人看着的循环（后台唤醒交付）在用完 `maxRounds` 后停下，等人处理。旧数据里的 `task.reviewCount` 读入时忽略，不再写入。

### 3.4 交付指定的 worktree（2026-11-13）

卡片工作区是共享目录（例如项目主目录，里面有别的会话未提交的改动）时，agent 常把实现放进同一仓库的另一个 git worktree（如 `.worktrees/<name>`）。评审只看工作区就看不到这些改动，还会把主目录里无关的改动算到这张卡上。

- **交付参数**：`flowly_update_status(in_review)` 可选 `worktree`（≤1000 字符；CLI `--worktree`）：worktree 的绝对路径（或其中任一子目录），或其中检出的分支名（`feat/x` 或 `refs/heads/feat/x`，按 `git worktree list --porcelain` 找）。只在交付到 In review 时有效，否则 `INVALID_INPUT`。
- **校验**（交付时，写入前）：解析成 worktree 顶层目录的真实路径；它的 `git-common-dir` 必须等于卡片仓库的（工作区本身是仓库时就是它；linked root 时是其中任一仓库）。路径不存在、不在 git 里、属于别的仓库、就是卡片工作区本身、没有 worktree 检出该分支、linked root 里不止一个仓库检出了同名分支（这时要给路径）、卡片工作区不是 git 仓库时 `INVALID_INPUT`，卡片不动，错误信息说明原因。精确重放沿用原回执，不再校验。
- **记录**：解析后的真实路径写在交付的 `status_changed` 事件上（`worktree`），Rerun 沿用最近一次交付的；评审记录 `review.worktree` 记下交付指定的目录（解析失败时也记），交付事件被裁剪后 Rerun 仍能用它。
- **评审**：评审开始时重新解析一次；然后命令检查在该 worktree 里跑，形状和 diff 从那里读，指纹（`sha`、`dirty`）用它的 HEAD，`shared = false`（不再加共享工作区那句提示）。linked root 只看这个 worktree，不再逐个仓库读。返工轮（§6.3）只在上一轮评审的是同一个 worktree（或都没有）时按增量读；目录换了就从头读全量 diff，因为上一轮的 sha 不属于这个目录。
- **基准**：卡片有 `baseRef` 时用它；否则在 worktree 所属仓库的 HEAD 和它的 upstream（如 `origin/main`）里，取与 worktree HEAD 的 merge-base 离 HEAD 最近的那个（`rev-list --count` 最小），diff 是 `git diff <merge-base>` 加未跟踪的新文件，所以未提交的改动也在内，主分支之后的提交不算进来。
- **评审 session** 仍建在卡片工作区里，提示词加一句：交付的代码在该 worktree 里，读文件去那里。
- **worktree 不在了**（评审开始时解析失败，例如已删除）：所有检查 `unavailable`，原因 “The delivered worktree is unavailable: …”。不退回去看工作区，免得又把别的改动当成这张卡的。
- worktree 里要能跑项目命令（依赖已装好），否则命令检查按失败计；skill 和工具说明里写明。
- **从 PR 自动找**（2026-11-13）：交付没带 `worktree`、卡片工作区不是 worktree、项目开着 Auto review、卡片这次是进入 In review（不是精确重放）时，取本次 `outputs` 和卡片已有的输出里的 PR/MR 链接（GitHub `…/owner/repo/pull/N`，GitLab `…/group/repo/-/merge_requests/N`）。链接的 host 和仓库路径要对上卡片仓库某个 remote 的 URL（读 `remote.*.url` 原值，scp/ssh/https 都认）；用 `git ls-remote <remote> refs/pull/N/head`（GitLab `refs/merge-requests/N/head`，5 秒超时，不弹凭据）取 head 提交，再找 HEAD 包含它（`merge-base --is-ancestor`）的 worktree，仓库自己的目录不算。所有链接加起来正好一个 worktree 时就按它评审（和显式带 `worktree` 一样记在交付事件上），交付结果的 `notice` 写明用了哪个 worktree、来自哪个链接；没有、不止一个、链接不是本仓库的、git 或网络失败时什么都不做，交付和评审照旧，不报错。显式的 `worktree` 总是优先。
- 不带 `worktree` 也没找到的交付行为不变。Flowly 不创建 worktree（D6 不变），只用 agent 已有的。

### 3.5 失败之后：人工重试与 Attention 消除（2026-11-24）

状态：已实现。卡片 `c42cd541`（auto review优化）。决定见 D18、D19。实现：`rerunnablePlace`、`markReviewHandled`、`reviewSignal`（`shared/auto-review.ts`），`AutoReviewService.rerun`（`server/auto-review.ts`），`BoardStore.event`（`server/store.ts`，所有事件经它写入，回合开始与人改状态在这里记为已处理），`canRerun`（`client/task-review.tsx`）。

**问题**（实现前的行为）：

1. 返工到上限（Failed，R2）后卡片在 Blocked，而 Rerun 只在 In review 出现（`canRerun`，`client/task-review.tsx`；`rerun()` 拒绝 “Only a card in In review can be reviewed again.”，`server/auto-review.ts`）。人修了环境、改了检查或自己改了代码后，只能先把卡拖回 In review 才看得到 Rerun，没人知道这条路。
2. Review failed / Review unavailable 的 Attention 信号（`reviewSignal`，`shared/auto-review.ts`）只看卡片还停在评审留下的位置，没有“人已经处理过”的概念。Mark as read 不清它；Dismiss 是“暂不处理”，卡片一有新信号（比如新的未读）整行带着 Review failed 回来。人回复 agent 时 A1 把卡拉回工作阶段，信号消失；但那一轮没有 Kanban 汇报（闲聊、提问）时 A1r 把卡还原到 Blocked，信号又出现。人把卡从 Blocked 拖到 In review，failed 在 In review 仍可见，信号也还在。
3. R1 之后投递失败的 Unavailable 留在工作阶段，那里没有 Rerun，信号要等下一次交付才消失。

**人工重试（Rerun）**：

- **可以重试**：项目开启 Auto review 且有生效的检查、卡片和项目未归档、没有评审在跑或在等待、有可以返工的交付（最近一次 agent 交付到 In review 的事件，被裁剪时用评审记录的 `trigger`；`latestDelivery`，`server/auto-review.ts`），并且卡片满足其一：
  - 在 In review（不变，任何已结束的评审状态）；
  - 在 Blocked，且评审记录是 `failed`（即卡面显示 Review failed）。
- 工作阶段里的 Unavailable 不提供 Rerun：那张卡在 agent 手里，下一次交付会重新评审；人要介入时给 session 发消息。
- **从 Blocked 重试**：同一次写入里把卡移到 In review（actor=human，`status_changed`，note “Rerun auto review”，task revision +1）并记下 `task.reviewWaiting`；然后入队评审。之后的一切按 In review 的评审走（§3.1、§3.2）：通过留在 In review；不通过按 R1 退回交付前的阶段并发返工消息；评审本身出错为 Unavailable 留在 In review。不在 Blocked 里原地评审，免得多一套“评审期间在 Blocked、通过后再移动”的状态。
- **从 In review 重试**也在入队前记下 `task.reviewWaiting`，卡片显示 Waiting for review，不再在排队期间显示上一次的结果。等待中插件重启照 §3.1 记为 Unavailable。
- **轮次**：Rerun 把 `round` 重置为 1（§3.3 不变）。所以返工到上限后按 Rerun，等于再给 agent 一整轮 `maxRounds` 次自动返工的机会；`maxRounds = 0` 时不通过直接回 Blocked。返工消息发给最近一次交付的 session（§5），它已归档或删除时为 Unavailable。
- **错误**（daemon，英文，客户端 toast）：卡片不在 In review、也不是 Blocked 中的 failed → “Only a card in In review, or in Blocked after its review failed, can be reviewed again.”；从 Blocked 重试而项目关掉了 In review 栏 → “<栏名> is not a lane in this project.”（`laneProblem`，卡片不动）；其余沿用现有错误（Auto review 未开启、评审在跑、在等待、没有交付）。并发的两次 Rerun 由评审队列和 `reviewWaiting` 检查挡住第二次。
- **入口**：抽屉 Workpad 的 Review 组标题右侧的 Rerun（同 §9.2，条件按上面放宽）。不加新的文字或按钮；Attention 行点开卡片即可看到 Rerun。

**Attention 消除（D18）**：

- 评审记录加 `handledAt`（§8.2）：这次评审结束后，人第一次对这张卡有动作的时间。`reviewSignal` 在 `handledAt` 存在时不出信号；卡面、抽屉和 `get_task.review` 照常显示 Review failed / Review unavailable（那是卡片状态，不是提醒）。
- 记为已处理的动作（只对 `failed` / `unavailable` 且已结束、还没有 `handledAt` 的记录，写入不改 task revision）：
  1. 这张卡 workspace 里任一受管 session 开始一个回合（`agent.turn.before`，与 `agent.turn_started` 记录同一次写入，在 A1 之前）。Failed 和 Unavailable 都不发返工消息，所以评审结束之后开始的回合都来自人（含人新建的 session；Paseo 的定时任务也会算，可以接受）。之后 A1r 把卡还原到 Blocked 时信号不再回来。
     Needs you（2026-11-26）不按回合开始算：只有人发消息开始、而且在评审结束之后才开始的回合结束时（`agent.turn_ended` 的 `byUser` 为 true，与它同一次写入；开始时间取该 session 最近一次 `agent.turn_started`）才算处理；后台任务唤醒的回合（`byUser: false`）不算，因为 Needs you 要的是人去做一件事；交付所在回合的结束晚于评审结束才记下时也不算，它不是对结果的回应。
  2. 人改这张卡的状态（拖动、菜单、手机 Actions，任意 `actor: "human"` 的 `status_changed`），与改状态同一次写入。从 Blocked 拖到 In review 后卡面仍是 Review failed，可按 Rerun，但不再提醒。
  3. Rerun：新评审替换整条记录（从 Blocked 重试时，移动那次写入先按第 2 条处理）。
- 只打开卡片、看抽屉、Mark as read 不算处理（D18）。想放着不管仍用 Dismiss（ATTENTION-DISMISS-SPEC，规则不变）。
- 新的评审替换记录，`handledAt` 随之消失，新的 Failed / Unavailable 照常进入 Attention（新的 key）。
- 不影响卡片的其他 Attention 信号（提问、权限、错误、未读）：它们照旧计数。

**不变**：人拖进 In review 不触发评审；通过不进 Done；返工消息的格式、投递与指纹取消规则不变。遥测不加字段（Rerun 不是新开关，也不是值得单独计数的核心动作）。引导：不改导览，不加提示，Rerun 是已有按钮换了出现的位置；没有新的界面文字，i18n 目录不变。

### 3.6 收敛（2026-11-26）

状态：已实现。卡片 `a333fd46`。依据：`docs/verification/auto-review-eval-2026-11-26/REPORT.md` §4.4–4.7、§5 P1（每轮都挑出新问题、不分轻重地退回；agent 改不了的事也发返工；14% 的评审跑完后才被取消）。决定见 D20–D24。

**严重程度**：评审给每条 `fail` 和 `needs_user` 标 `severity`：

| severity | 含义 | 决定结果 |
| --- | --- | --- |
| `blocker` | 交付坏了东西，或没做到用户要的核心 | 是 |
| `major` | 用户或其使用者在正常使用中会遇到的真缺陷，或用户会因此退回的漏掉的要求 | 是 |
| `minor` | 值得一提，但用户不会因此退回（措辞、风格、小的不一致、可选的改进）；以及只有罕见竞态、异常或恶意输入、罕见环境才会触发，且不丢数据、不泄露密钥的问题（2026-12-31） | 否 |

- 缺 `severity` 的 `fail` 按 `major`（与以前一样会退回）。
- **决定性**的项 = 参与判定（`gating`）且 `severity` 不是 `minor`。只有决定性的 `failed` 让评审不通过、发返工；`minor` 的 `failed` 照样记在评审记录里（抽屉显示 “Minor”，`get_task.review` 带 `severity`），不进返工消息，不计 Guardrails 的抓到、误判（§6.6 按 `na` 计）。
- 返工轮（读增量 diff 时：round ≥ 2，或轮次归 1 后沿用上一次结果的评审，§3.7）：评审只复查上一轮没通过的项，并只找本轮改动引入的**回归**；上一轮没通过、这一轮仍以同样原因不通过的项保持原来的 severity；与本轮改动无关的新问题只能记 `minor`。评审可以省略上一轮通过、或只记了 `minor` 且没被本轮改动波及（上一轮任一条意见引用的文件本轮都没改）的项；daemon 在提示里给每个检查标明 `verdict: required` 或 `verdict: may be left out`（上一轮没通过、有争议、或上一轮 `minor` 引用的文件本轮改过的为 required，其余为 may be left out；省略的判定与标注同一规则，2026-11-27），评审不必自己推断。省略时 daemon 沿用上一轮的结果（只记 `minor` 的沿用状态、意见和位置，`reason` “Minor in the previous round; not judged again.”，2026-11-27）；仍有争议的项必须给结论，省略时记 `unavailable`；上一轮引用的文件本轮改过的 `minor` 项也必须给结论，省略同样记 `unavailable`。daemon 确定性地兜底：上一轮通过（`passed` / `na`）或只记了 `minor`（`minor` 的不通过或 `needs_user`，同样不参与判定，2026-11-27 加）的项这一轮判 `fail` 时，引用的 `file` 必须在本轮改动过的路径里，否则降为 `minor`（`reason` “Not caused by this round's changes.”）。上一轮有决定性不通过的项这一轮又判 `fail` 时，如果这是个新问题，也同样降为 `minor`（同一 `reason`，2026-11-27）。新问题要同时满足：引用的 `file` 不在本轮改动过的路径里；上一轮的不通过引用了文件；两条意见不是同一意见。同一意见指：`sameFinding` 成立（同一文件同一行，或用词重合度 ≥ 0.5）；或者两次引用同一个文件，且行号相差不超过 20 行，或任一方没写行号。所以同一个本轮没改的文件里，离上一轮那条较远、说法也不同的旧问题同样降为 `minor`（用户 2026-11-27 决定：为了收敛，接受换一行、换个说法的同一问题偶尔被当成新问题放过）。上一轮没引用文件、或判为同一意见时，保持原来的 severity，避免 agent 没修的问题被换个说法后放过。本轮改动过的路径：先取候选路径，即从上一次评审记下的 HEAD sha 到现在 git 列出的全部路径（`git diff <sha> --name-only -z`），加上未跟踪文件和评审 diff 里出现的路径。linked root 按仓库各算一次，并带仓库前缀；上一次评审之后才链进来的仓库没有上一次的 sha，它的候选取这次评审的完整路径表（与证据核对用的同一份）里这个仓库的全部路径，不从截断后的 diff 里取。候选不受评审 diff 64 KiB 截断的影响。候选中只有内容和上一次评审开始时的快照不同的路径才算本轮改动；快照里没有的路径当时还是上一个提交的内容，所以也算；目录（子模块）读不到提交，总是算。快照是每个路径的内容哈希，与 `fingerprint.content` 同时算。这样，上一轮交付时已有、本轮没动的未提交文件不算本轮改动。本轮改动过的路径在评审开始前算好；有上一次评审的快照时，返工轮提示里列出这些路径（最多 200 条），并说明 diff 里其它文件在上一次交付时就已改过（2026-11-27）；超过 200 条时只列前 200 条，并写明总数、没列出的 diff 文件也可能是本轮改动，不再说其它文件不是本轮的。快照写在插件数据目录的 `review-snapshots/<taskId>.json`（`{ version: 1, startedAt, files: { <路径>: <内容哈希> } }`，原子替换，只给 daemon 用，不进 board，也不发给客户端），每卡只留最近一次评审的；它的 `startedAt` 等于上一次评审的 `startedAt` 时才用，所以插件重启后的返工轮照样按快照判断（2026-11-27）。没有快照（这张卡此前没有评审在工作区算出内容摘要）、文件读不出或格式不对、或 `startedAt` 对不上时，候选全部算本轮改动，不报错；写失败只记日志，评审照常进行：这次运行期间仍用内存里的快照，插件重启后按“没有快照”处理。删卡、移除项目时删掉对应文件；插件启动时删掉已不存在的卡的文件。

**needs_user**：评审新增结论 `needs_user`（GUARDRAILS-SPEC §6.3），表示这一项 agent 做不到：要用户决定、要设备或账号、要别的团队、事情已经发生无法重做。`detail` 写人要做什么；没有 `detail` 的 `needs_user` 记为 `na`（`reason: "no detail"`）。不需要 `file` / `quote` 证据。总判定见 §4.5；不通过时返工消息另列这些项，告诉 agent 不要绕过、在交付说明里提一句（GUARDRAILS-SPEC §6.5）。

**卡片项降级**：卡片专属项（GUARDRAILS-SPEC §3.3）连续 3 次决定性地不通过、而且 3 次的意见两两不同时，从第 3 次起降为不参与判定（`gating: false`，抽屉标 “observing”，`reason` “Failed 3 times in a row with a different finding each time, so it no longer decides the review.”），之后在这张卡上照常判定、显示，但不再退回。两次意见“相同”：引用同一文件同一行，或者词集合（英文按词、中日韩按字，小写）的 Jaccard ≥ 0.5。通过、`na`、`minor` 让连续计数归零；`needs_user`、`disputed`、`skipped`、`unavailable` 不改变计数。

**内容指纹**：`fingerprint.content` 是本次改动内容的摘要：按 GUARDRAILS-SPEC §6.2 取本次改动涉及的路径（worktree 卡为分支以来的改动加未跟踪文件，目录卡为未提交改动、最近 5 个提交和未跟踪文件；linked root 带仓库前缀），卡片自己的 worktree 里再并上与评审开始时 HEAD 不同的路径（`git diff <开始时 sha> --name-only` 加未跟踪文件），所以评审中改了或新加了集合外的文件，路径集合就变了，摘要随之不同；共享目录不并（别的会话的改动会让每次评审都作废，D6），评审中新加的文件不计。对每个路径的工作区内容（不存在记为删除；符号链接只记其指向的路径，不跟随；可执行位也算在内；目录即子模块，记为固定值，不读其提交；文件逐个流式读取）算 SHA-1，再对排序后的“路径 + 内容哈希”算一次，取 16 位。提交本身不改内容，所以 agent 提交、推送不会让结果作废；共享目录里别的会话改了本卡改动之外的文件也不会。共享目录里，开始时就在 diff 里的别人的文件被改，仍会让评审作废（无法区分归属，D6）。读不到时（git 失败）回退到比较 HEAD sha 与 dirty。

### 3.7 回合归属与评审尺度（2026-12-31）

状态：已实现。卡片 `1ebc5a36`。依据：`docs/verification/auto-review-rejections-2026-12-31/REPORT.md`（后台唤醒让返工轮次归 1 并污染护栏学习；一轮只报一条意见；罕见问题和需要授权的事也发返工；人发一句话后整卡重审）。决定见 D25–D27。

**机器消息与回合归属**：

- 不是人说的话：以返工标记 `[Flowly auto review` 开头的消息，以及 `<task-notification`、`<system-reminder`、`<command-`、`<local-command`、`<paseo-system` 开头的注入（`machineMessage`，`shared/machine-message.ts`，`byUser`、记忆线索、评审的对话共用）。
- 回合结束时只读 `turnId` 与本回合相同的 timeline 条目（`turnEntries`，`server/turn-timeline.ts`）：后台唤醒的回合没有自己的 `user_message`，不再沿用上一条返工消息。事件没有 `turnId` 或条目都不带 `turnId`（旧宿主）时按最后一个回合读。
- 谁发起的回合看它的开场消息，所以长回合要读到开头（2026-12-31）：最新一页（200 条）里最早一条带 `turnId` 的条目仍属本回合时，继续往前翻页，直到翻到上一回合或没有更早的条目，最多 50 页；某一页读不到（报错、重置、游标过期、epoch 变了）就用已读到的部分。
- 之前被当成用户原话记下的数据在插件启动时清掉（GUARDRAILS-SPEC §4.1）。

**轮次归 1 后的下一次评审**（人发过消息，或上一次已经通过后又交付）：`round` 照旧重置为 1（§3.3），但上一次的结果仍然作数，按返工轮读（增量 diff、§3.6 的沿用与降级）。条件：不是 Rerun；上一次评审是通过、返工、Failed 或 Needs you 且已结束；判断类检查没有停在 queued、running、skipped 或 unavailable；卡片标题和描述与上次相同（`fingerprint.brief`，两者的摘要）；worktree 相同；两次交付没有跨过方案与实现（要么都从 `design` 交付，要么都不是）。任一不满足就从头全量评审。worktree、阶段和“标题和描述相同”这三条对返工轮（round ≥ 2）同样适用（轮次号不变，全量评审）：方案的通过不能当作实现的通过，改过的要求也要重新判。升级前没记下摘要的结果按相同处理。

- 上一次评审开始之后用户说的话（评审进行中发的也算）在提示里标 `(new since the previous review)`。有这样的话时内置检查必须重新给结论，评审按全量要求判它们；内置检查里引用这些原话的 `fail` 不受“只查回归”降级。
- 这时对话读不出来，或有任一 session 的消息没读到，按可能有新要求处理：内置检查必须给结论，它的 `fail` 不降级。
- 准则或卡片项的文字在两次评审之间改过（`items[].def` 记下判定时的文字摘要）：这一项不沿用上一次结果，按新检查判。

**一轮交齐**：评审要在一轮里报全部 `blocker` 和 `major`。同一个检查有几个独立问题时，每个问题一条、用同一个 id；daemon 按分量排序（`fail` 在 `needs_user` 前，同类里 `blocker` 在 `major` 前，`minor` 在后），最重的一条决定该项的状态和 severity，其余决定性的全部放在该项的 `also`（上限 50 条，只为数据结构有界），`minor` 只在不足时补到一共 6 条。下一轮（按增量读的评审）把上一次该项的全部意见逐条写进提示（`previous result` 与 `previous result also`，带文件和行号，含 `needs_user`），要求逐条复查、仍成立的逐条再报。`review_finished` 事件里给每周整理看的意见摘要仍最多 6 条。返工消息不超过发送队列的 2 万字：所有失败命令的输出合起来最多 8000 字，平分给每条（取末尾）；需要用户处理的行先占位置；放不下的意见不列出，末尾写明还有几条、到 `flowly_get_task` 的 `review` 里看（超过就整条发不出去，返工不会开始）。返工消息、抽屉、`get_task.review` 和 Needs you 的原因逐条列出。返工轮的降级逐条判断，和上一轮该项的全部决定性意见比较：任一条没引用文件、位置相近或是同一意见，就保持原 severity。卡片项降级只看最重的一条。

**需要授权或现场验证**：需要用户同意、而对话里没给的动作（部署、发布、合并、推送、发消息、改线上或共享系统），以及要线上环境或 agent 用不了的真机才能做的验证，判 `needs_user`，不判 `fail`。用户把工作分了阶段（先方案、后实现）时，内置检查只判当前交付的阶段。

## 4. 检查

### 4.1 L1 Workpad（已删除）

原来在交付时按 agent 自报的验证项拒绝交付（错误码 `WORKPAD_FAILING`）。GUARDRAILS-SPEC D3 删掉了验证项和这道拒绝；交付时只剩卡片设置缺失的 `SETUP_INCOMPLETE`（CARD-SETUP-SPEC §3.4）。

### 4.2 检查的种类

| 种类 | 由谁判定 | 内容 |
| --- | --- | --- |
| **内置检查 “Does what you asked”** | 评审 session | 固定，对照卡片标题、描述和用户在这张卡会话里说的话判断改动是否做到了（D12） |
| **命令检查** | daemon 跑命令，退出码 0 为通过 | `argv`、可选超时 |
| **LLM 检查** | 评审 session | `prompt`：一条具体、能从 diff 与卡片判断的要求 |

界面上统一叫“检查”，用图标区分命令与判断。

- **生效的检查**：内置检查（未暂停时）+ 没有 `off`、且 `types` 为空或包含卡片 type 的命令检查和 LLM 检查。卡片没有 type 时所有未暂停的检查都生效。
- 没有生效的检查时交付不启动评审。
- **内置检查的尺子**（按这个顺序给评审 session）：
  1. 卡片标题和描述；
  2. 用户在这张卡各 session 里说的话：每个 session 的 projected timeline 末尾 200 条里的 `user_message`（有上一次评审而末尾 200 条没覆盖到它开始的时刻时，继续往前翻到覆盖为止，最多再读 2000 条；翻不到按这个 session 没读全处理，§3.7），以及问题工具里的问答（2026-11-26 加，GUARDRAILS-SPEC E2）：Claude `AskUserQuestion` 与 Codex `request_user_input` 的已完成调用，解析与记忆的 `answer` 线索相同（`questionAnswers`，`shared/memory.ts`），每个回答一条，问题和完整回答分开保存（`{ ask, answer }`），给评审时写成 `Answered the agent's question: "<问题>" → <回答>`（被关掉或失败的提问没有条目）。Paseo 0.22 起 Claude 的已回答提问在 timeline 里只剩纯文本，后面的问题与回答里的段落分不开，所以逐题的问答取自权限钩子（2026-12-28，`ClaudeQuestions`，`server/claude-questions.ts`）：问题来自权限请求（`agent.permission.before`，`input.questions`），回答来自它的结果（`agent.permission.after`，`updatedInput.answers`，按完整问题取，没有这个键才按标题取；留空的回答算没有回答），按 session 和 `metadata.toolUseId`（即 timeline 里的 call id）配对，只在内存里记下、不写盘，只记 Flowly 管理的 session，数量上限与下面的 Codex 提问相同。钩子没有记录时（例如回答后插件重载过）按纯文本读：第一个问题之后没有空行，就只有这一题的回答，照常使用；有空行则边界不明，整段标 `unsure`，只给评审作上下文，并写明不可引用，不能作为 `quote` 证据的出处。Codex 异步问题（`request_user_input_async`）以 “Answers to your questions:” 开头的回答消息，按它实际回答的那次调用读取：Paseo 的 timeline 只以纯文本保存这类问题和回答，Flowly 从权限钩子取原文——问题标题取自每个问题发出时的权限请求（`agent.permission.before`，`request.input.questions[].question`，请求 id 为 `permission-<callId>`），回答取自用户回答时这个请求的结果（`agent.permission.after`，同一请求 id，`resolution.updatedInput.answers` 里的题目序号（`"0"` 起，Paseo 0.22）或 `"Question <n>"`，去掉首尾空白），按 session 和 call id 只在内存里记下（`AsyncQuestionTitles`，`server/async-questions.ts`；未回答、已回答、已关闭三类各记每个 session 最近 20 个，最多 200 个 session，标题超过 500 字不记；提问时（`agent.permission.before`）随即读这个 session 的 timeline `epoch`（只读末尾 1 条，不阻塞钩子），只在提问还没被回答时记下它和读完的时刻，只记第一次；已回答的同时记下获答时间（钩子触发的时刻）；不写盘；被关闭或没答全的提问只记为已关闭）。Flowly 用这次调用的标题和回答按 Paseo 的格式拼出回答消息（`codexAnswersMessage`），读对话时这个 session 的某条回答消息与它逐字相同（不去首尾空白），才读成这次调用的问答，回答里的空行和换行原样保留（多行问题也按原文配对）；问题只作上下文，给评审时和其它问答一样把空白折成一个空格；只在能确定这条消息归谁时才读成问答（`answeredCalls`），条件全部满足：①消息与这次调用拼出的消息逐字相同（不去首尾空白）；②这次调用自己的 `request_user_input_async` 工具调用（同一 call id，取第一次出现的位置：回答后 Paseo 可能在后面再加一条）在 timeline 里，且在这条消息之前；钩子记下的调用不在 timeline 里，说明它已被回退移除（Paseo 也按 timeline 里的这些调用决定保留哪些提问），不计入；③这条消息之前没有钩子不知道结果的提问（插件重载前问的、标题太长没记、超出数量上限的）：它可能发出了同样的文字；问了又被关闭、没答全的提问钩子记为已关闭，不算未知；④两次调用可能拼出逐字相同的消息（后一次的多行回答恰好写成前一次“下一个问题 + 回答”的样子），同一文本的回答消息与拼出它的调用一样多时，才按顺序一一配对（timeline 里回答消息的先后就是用户回答的先后，调用也按回答顺序记下），每次调用都在所配消息之前；⑤所配消息在 timeline 里的时间与这次调用的获答时间相差不超过 60 秒（`answerMessageWindowMs`）：Paseo 在用户提交回答时当场发出这条消息（会话在运行就插进当前回合，空闲就作为新一轮的第一条），与钩子只差几秒；消息时间缺失或读不出也不配对；⑥获答之后 timeline 没有被回退过：评审读到的 `epoch` 与提问时读到的相同，且那次读取在所配消息之前（时间早于消息的时间）就已读完。Paseo 0.18 起回退不再换 `epoch`，而是在 timeline 页里列出 `retirements`：任何一条的 `seq` 在这次提问的工具调用之后（或该调用没有 `seqStart`），也算回退过，不配对（`rewoundSince`）。更早的 Paseo 每次回退都重建 timeline 并换一个新的随机 `epoch`，旧的不会再出现，所以两者相同就说明从那次读取到评审之间没有回退，消息写入的时刻也在其中；不用获答后才读的 `epoch`，因为回退可能抢在这次读取之前。回退可能移除了真正的回答消息，之后用户手动打出逐字相同的文字（不论多快）与它无法区分，所以回退过就不配对；提问时没读到 `epoch`、或获答前还没读完也不配对（2026-11-26 用户要求处理“回退后手动重打同文”）。不防的情况：提问时那次读取一直没读完，直到用户回答、又回退了会话之后才读完（读一次只要几毫秒，用户读题加答题要几秒），这时回退后手动重打的同文可能被读成问答，后果只是引语出处标错，不影响退回或放行；Paseo 只在提问时和回答后通知插件，没有能证明读取早于答案写入的时刻，真要证明只能不拆分 Codex 回答（2026-11-27 用户决定不防，对评审的这条意见提争议）。要判断这些，需要这个 session 的全部提问调用：评审读到的末尾 200 条没到开头（`hasOlder` 不为 false，缺失也按没到开头算）、且其中有能配对的回答消息时，往前翻页直到开头（末尾 200 条之外最多再往前读 2000 条，合计约 2200 条，`pairingHistoryLimit`）；到不了开头、翻页途中 timeline 变了（`epoch` 变化、`reset`、`staleCursor`）都不配对。任一条件不满足（例如回退移除了回答却留下提问、插件重载前已回答过同文的提问、获答后会话回退过），这一文本的消息都整条保留；同一 session 里标题相同的其它提问不会被错配。找不到对应的已回答调用（别的 session、插件重载或 daemon 重启之后）时不猜，整条按用户自己的消息读取，全文都可作引语出处（2026-11-26；记忆线索的切分规则见 PROJECT-MEMORY-SPEC §4.0）。去掉以 `[Flowly auto review` 开头的返工消息，消息和问答一起按时间排列，保留最新的 30 条，每条不超过 1 500 字（问答的这个上限只管回答，问题另截到 500 字）；合计不超过 12 000 字，按交给评审的整行计（问答连同问题和 `Answered the agent's question: "…" →` 这些格式字一起算，所以问题很长时可能挤掉更早的消息）；读不到时写 “(conversation unavailable)”，照样评审。问答里只有用户的回答可以作为 `quote` 证据的出处，用保存下来的回答字段整条核对，不从拼好的那一行里切分（回答本身可能含 “→”，例如 `Rename "Retry" → "Rerun" in the drawer`，引用其中任一段都算）；agent 的问题只作上下文（例如用户对“要加重跑按钮吗？”答“不要”，引用“加重跑按钮”不算证据；GUARDRAILS-SPEC §6.3）；
  3. workpad（验收、验证、困惑点）与交付 note，标明 “the agent's own report, context only”。
- 内置检查的判定要求：较新的指示覆盖较早的；对话里说过先不做的不算缺；请求太含糊无法判断时判 `na`；不对照 workpad 判定。共享工作区（非 worktree，评审记录 `shared`）时另加一句：diff 里与本卡无关的改动可能属于别的卡，不据此判 fail，只在用户要求的事没做到或做错时判 fail。
- 内置检查不能删除，只能暂停（`goal: false`）。它的结果 id 固定为 `goal`，其他检查不能用这个 id。

### 4.3 命令检查的执行

- 评审开始时把生效的检查快照进评审记录；评审中改规则不影响这一次。
- 命令检查按列表顺序逐条执行，**全部跑完**，每条结束立即写回结果。
- daemon 在卡片 workspace 目录下用 `spawn`（参数数组，不经 shell，单独的进程组，超时整组 SIGTERM，5 秒后 SIGKILL）。环境变量加 `CI=1`、`NO_COLOR=1`、`FORCE_COLOR=0`。默认超时 600 秒（10–3600）。
- 退出码 0 为 `passed`；非 0 为 `failed`；超时或起不来为 `unavailable`（不算不通过）。参与判定的命令 `failed` 后，HEAD 仍是本次评审的 sha 时自动重跑一次，重跑通过记 `passed` 加 `flaky`，不退回；重跑仍失败记 `failed`；重跑超时或起不来说明不了代码，保留第一次的 `failed`、它的输出和退出码，用时加上重跑的；共享目录（`shared`）里命令不参与判定；被争议的命令只在争议时的 sha 上、且命令没被改过（参数与争议时相同）时跳过（2026-11-26，2026-11-27 加参数；GUARDRAILS-SPEC §6.3 步骤 1、E1、E3）。
- 不通过或 unavailable 的那条保留最后 4 KiB 输出（去掉颜色码），只存在评审记录里，不写日志（可能含 token）。结果不写进 agent 的 workpad。
- 确实需要 shell 时由规则写成 `["sh","-c","…"]`；那是用户确认过的规则内容，不是 Flowly 拼接的。

### 4.4 评审 session（内置检查与 LLM 检查）

- 参与判定的命令里没有 `failed`、也没有 `unavailable` 时才跑（D9）。有 `failed` 时，内置检查和 LLM 检查全部 `skipped`，原因 “A command failed.”；有 `unavailable` 时原因 “A command could not run.”。在争议时的 sha 上被跳过的命令（`disputed`）不挡评审 session；共享目录里的命令和观察中的命令不参与判定，它们失败或跑不了也不挡（GUARDRAILS-SPEC §6.3）。
- 一个临时 session 一次判定全部：建在卡片 workspace 里，父 session 为交付的 session，标签同摘要器（`flowly=summarizer`、`flowly-task`、`flowly-review=1`），结束后硬删除，删除失败时归档并记日志。超时 15 分钟。Paseo 0.16 宿主上用后台 agent（`background: true`），结束后通过 SDK 归档，默认列表、标签页、通知和用户归档均不可见（`docs/PASEO-0.16-SPEC.md` §3.1）。
- 模型：Settings → Models 的 **Review model**（`task-summary` 设置的 `reviewModel`）；未设置时用摘要模型列表；不继承项目或最近 session 的模型、reasoning 或权限。
- Reasoning：Settings → Models → Review model 在显式模型支持 `thinkingOptions` 时显示 Reasoning，含 Model default 及 provider 原样返回的选项。`task-summary.reviewThinking`（可选 string，最多 100 字符）保存选项 id；缺失或空为模型默认。更换模型或返回默认模型时清空。无显式 reviewModel 时不覆盖摘要 fallback 的 reasoning；创建评审前核对当前模型仍支持该 id，仅支持时传 `config.thinkingOptionId`，过期 id 不发送；reasoning 元数据查询失败时记录错误并使用模型默认 reasoning，仍创建评审，不让可选设置令整轮不可用。设置读取不迁移旧数据。
- 输入：卡片标题、描述、type；内置检查的尺子（§4.2）；workpad；交付 note 与 outputs；命令检查结果摘要；交付 session 仍在跑的后台任务（见下）；项目 `guidance`；diff（`git diff HEAD` 加最近 5 个提交的 patch，截断到 64 KiB 并注明）；要判定的检查（id、name、prompt）。
- 指令：只读，不改文件，不运行会改变状态的命令；每条单独判定。
- 权限评估（2026-11-14）：评审应固定只读，不提供放开写入的设置。现有 Codex 模式只有 workspace-write 的 auto / auto-review 与 full-access，不能用模式选择严格保证只读；提示词与拒绝权限请求也不能拦截已获准的写入。但 SDK 已有 config.options（映射 providerOptions），官方示例可传 sandbox_mode 与 approval_policy；应验证该通道在当前 provider 的 read-only/never 执行效果，再决定实现。没有只读模式不等于缺少宿主 API；本卡不修改权限实现，不宣称现有行为严格禁止写入。
- 交付时的后台任务（Paseo 0.16，2026-11-11）：开始评审前对交付的 session 调一次 `backgroundWork.list()`（5 秒超时）。有仍在跑的后台任务（例如测试进程、dev server）时，不等待，把它们（种类、描述或命令、开始时间，最多 20 条）写进评审输入的单独一节，并告诉评审：这些任务的结果不属于这次交付，交付里依赖它们的说法（例如 note 说测试通过，而那次测试还在跑）按未经证实处理。不等待是因为后台任务可能永不结束（dev server、watcher），等待会让评审无限期挂起。宿主不支持、方法不存在或查询失败时当作没有后台任务，照常评审，不因此 `unavailable`。
- 模式（2026-10-30）：`config.modeId = readOnlyMode(provider)`（`shared/summary.ts`）：`claude/*` 和 `claude-*` 自定义 provider（如 `claude-compass-smith-sqp`）用 `plan`，其他 provider 不设（绝不用 full-access）。否则 Claude 评审 session 在 Always Ask 下第一次调用工具就停在权限确认，`runSummaryModels` 把它当失败，整轮评审 `unavailable`（“The summary model asked for a permission.”）。
- 权限请求（2026-10-30）：没有 Plan Mode 的 provider（Codex 等）仍可能停在权限确认，而临时 session 里没有人能批准。`finishRefusingPermissions`（`server/summary-models.ts`，`runSummaryModels` 和 workflow insights 共用）收到 `permission` 状态时，对 pending 的请求逐个回 deny（附说明让模型不用该工具继续作答），再等这一轮，最多 20 次；请求无法拒绝或超过次数才算失败。这样评审不会因为权限请求而 `unavailable`，卡片也不会因此留在 Attention（§3.2 Unavailable 仍按设计进入 Attention，用于真正跑不起来的情况）。
- 输出（`outputSchema`，解析宽松：取第一个 JSON 对象，未知 id 和坏条目丢弃）：

  ```
  { items: [{ id, verdict: "pass" | "fail" | "na" | "needs_user", severity?: "blocker" | "major" | "minor",
              detail: string ≤ 600, file?: string, line?: int, quote?: string }] }
  ```

  `na` 按通过处理，显示 “Not applicable”。`severity` 与 `needs_user` 见 §3.6。缺某条的 id → 那条 `unavailable`；session 超时、失败或输出无法解析 → 全部 `unavailable`。

### 4.5 总判定

只看参与判定的项（2026-11-26）：有决定性的 `failed`（§3.6，不是 `minor`）→ 不通过（R1 或 R2，§3.3）；否则有 `unavailable` → Unavailable；否则有决定性的 `needs_user` → Needs you；否则 Passed。`minor` 的 `failed` 与 `needs_user` 只显示，不影响结果。

## 5. 返工投递与 get_task

- 返工消息发给**交付的那个 session**；它已被归档或删除时不投递，按 Unavailable 处理（卡片保持 R1 退回后的状态）。session 正在运行时排队，等这一轮结束再发。
- 消息格式（固定标识开头，与普通 follow-up 区分）：

  ```
  [Flowly auto review · rework 1/2]
  Commands: 1/2 passed
  ✗ Unit tests (npm test) exited 1:
      expected 410, got 404 (links.test.ts:88)
  Review: skipped (a command failed)
  Fix these, rerun the checks, update the acceptance list and deliver to In review again. If a finding is wrong, deliver with disputes=[{id, reason}].
  ```

  命令都通过、判断类检查有不通过时，按 `✗ <name>: <detail> (<file>:<line>)` 逐条列出。
- `flowly_get_task.review`：state、round、maxRounds、reason、startedAt、finishedAt，以及每条检查的 id、kind、name、state、command、exitCode、timedOut、tail（≤ 2000 字）、detail、file、line、reason。`task` 里不重复这份记录。
- 对本卡生效的命令与准则在 `flowly_get_task.guardrails`（GUARDRAILS-SPEC §5.2），取代原来的 `reviewRules`。
- skill 和 `flowly_update_status` 的说明写明返工消息：先处理这些意见；评审会对照用户在会话里的要求。

## 6. 配置

### 6.1 打开开关与命令识别（D13）

- 在 Edit project 打开 Auto review 时，项目还没有任何命令检查，就调用 `reviews.detect-commands` 从项目根目录识别检查命令，不调用 LLM、不执行命令：

  | 依据 | 识别 | 默认勾选 |
  | --- | --- | --- |
  | `package.json` 的 scripts，包管理器按锁文件（`pnpm-lock.yaml` → pnpm，`yarn.lock` → yarn，`bun.lockb`/`bun.lock` → bun，否则 npm） | 名为 `typecheck`/`type-check`/`tsc`、`lint`、`test` 的脚本：`[pm, "run", name]` | 是 |
  | 同上 | `build`、名字含 `e2e` 的脚本 | 否 |
  | `Cargo.toml` | `cargo test` | 是 |
  | `go.mod` | `go vet ./...`、`go test ./...` | 是 |
  | `pyproject.toml` / `pytest.ini` / `setup.cfg` 提到 pytest | `python -m pytest` | 是 |
  | `Makefile` 有 `test`、`lint`、`check` 目标 | `make <target>` | 是 |

  最多 6 条，名字带 `watch` 的脚本跳过。
- 界面在开关下方列出：内置检查（固定在第一行）和识别到的命令（复选框），按钮 **Use these**。勾选的命令写入规则后随 Save 保存（项目 revision +1）。用户勾选就是同意 daemon 执行这些命令。
- 一条都没识别到时只显示内置检查。
- 项目在近 90 天有 ≥ 5 次 agent 交付时，同一位置还有按钮 **Suggest checks from past cards**（§6.2）。

### 6.2 历史分析与门禁总结（D15、D16）

**入口**：What's new 1.8.0 的按钮（当前项目）；项目设置的 Suggest checks from past cards；Insights 返工提示的 Set up auto review（§7.1）。三处都打开该项目的 Edit project 并开始分析；从 What's new 和 Insights 打开时 Auto review 区块排在表单最前面（宿主的弹窗不提供滚动定位）。

**条件**：近 90 天 ≥ 5 次 agent 交付。不满足时不调用模型，显示 “Not enough past deliveries in this project yet.” 和 §6.1 的识别结果。同一项目同时只跑一个分析；已有分析在跑时显示进度。

**统计（daemon，确定性）**：

- 交付：agent 把卡移到 In review 的 `status_changed`。
- **交付后返工**：卡在 In review 时，用户的消息开始了一轮（A1，`from: in_review`），而且那一轮结束时没有被 A1r 还原（那一轮确实做了事）。“提交并推送”这种不干活的回合会被 A1r 还原，不计入。
- 门禁总结的数字（交付卡数、交付后返工卡数）由 daemon 算，不信模型。

**分析 session**：在项目的 Flowly background workspace 建临时 session（同 Insights：用前恢复或复用，用完归档 workspace；session 结束后硬删除），模型同 Insights 设置的模型，超时 15 分钟。

- 素材（总长 ≤ 100 000 字）：
  1. 近 90 天交付过的卡：短 ID、标题、type、标签、最新卡片总结的 recap（≤ 400 字）、是否交付后返工；
  2. 返工那一轮用户的原话：项目记忆在那一轮采集的线索（`feedback`、`message`，每卡 ≤ 3 条、每条 ≤ 400 字）；项目记忆关闭时写 “(memory off)”；
  3. workpad 里出现过的检查命令及出现的卡数；
  4. §6.1 识别到的命令；`AGENTS.md`/`CLAUDE.md` 的 Commands 一节（≤ 4000 字）；
  5. 当前规则（名称、命令或 prompt）。
- 指令：把交付后返工的原因归类；只为能防止**至少 2 张卡**返工的原因提检查；能由退出码判断的写成命令检查（优先用仓库已有脚本），其余写成一句可判断的 LLM 检查；不重复内置检查和已有规则；最多 6 条。
- 输出：

  ```
  { reasons: [{ title, cards: string[], quote?: string }],              // 返工原因，≤ 6
    checks:  [{ rule: Rule, cards: string[], why: string ≤ 300 }] }    // Rule 同 §8.1，≤ 6
  ```

- 校验：`cards` 必须是素材里的卡，`reasons` 的卡必须是交付后返工的卡；少于 2 张卡的条目丢弃；`rule` 按 §8.1 校验，id 与现有规则冲突时加序号；不合法的丢弃，不截断。全部丢弃时显示总结、没有新检查。
- 结果写成项目草案（§6.4），`by: { analysis: true }`：`rules` = 当前规则 + 新检查；`added` 列出新检查的 id，每条带 `cards` 与 `why`；`summary` = `{ delivered, reworked, reasons, dropped? }`。写草案前按“当前规则 + 新检查”逐条判断每类 10 条的上限，放不下的新检查丢掉，`dropped` 记丢掉的条数，界面显示 “N suggested checks did not fit: a project holds at most 10 of each kind.”；分析本身不因此失败。
- 返工回合里用户的原话（素材 2、§7.1 的引用、§7.2 的素材）：项目记忆线索中 `feedback`、`message` 两类，时间从这一轮的 A1 起，到该卡下一次 `agent.turn_started` 为止（没有下一轮就到现在）。线索在回合结束之后才写入，所以不能以 `turn_ended` 为界。

**界面**（Auto review 区块内）：

```
过去 90 天交付 34 张卡，其中 9 张交付后你又让 agent 改了
  测试没跑或没过      4 张  #a1b2 #c3d4 …
  新文案没进所有语言  3 张  #e5f6 …「新文案也要进所有语言」

检查
 ✦ Does what you asked
 ☑ Typecheck           npm run typecheck
 ☑ Unit tests          npm test             4 张卡
 ☑ 新文案进所有语言目录                      3 张卡
[Use these and turn on]                [Adjust with AI]
```

卡片引用可点击，打开卡片。新检查默认勾选，取消勾选的在 Apply 时不加入。开关关闭时，§6.1 识别出的命令也并入这个列表（内置检查、识别出的命令、分析给出的检查依次排列，命令同样可取消勾选），只有一个按钮 **Use these and turn on**；勾选的命令随 Apply 一起写入（`apply-draft` 的 `add`）。还没有分析结果时（交付不足、分析失败、分析中）仍按 §6.1 单独显示识别块。分析中显示 “Analyzing past cards… uses tokens”，失败时显示原因，可重试。

### 6.3 Adjust with AI（设置卡片，D7）

- 项目设置的 **Adjust with AI** 按钮（开关关闭时也显示）。项目已有未归档的设置卡片时打开它，否则新建：标题 “Auto review setup”，type `chore`，建在 Design（泳道关闭时用第一条开启的泳道），`task.reviewSetup: true`。daemon 同时建 session：模型取项目默认模型，其次 Settings → Models 的默认模型，都没有时 `claude/claude-haiku-5-5`；第一条消息是设置说明。点击后打开这张卡的抽屉。session 没能启动时卡片照样建好，提示从卡片里启动。
- 设置卡片交付时不启动评审（它不改代码，要验收的是草案）；L1 照常。
- **设置说明**（英文，agent 读）要求 agent：先读仓库（脚本、CI、`AGENTS.md`/`CLAUDE.md`/`CONTRIBUTING.md`、README）和 `get_task.reviewRules`；用提问工具问用户想在交付时把住什么；能由退出码判断的写成命令检查、优先复用仓库脚本，需要判断的才写成 LLM 检查，每条只管一件事；每条命令在 workspace 里试跑一次，在说明里写出结果和耗时，跑不通的不放进草案；建议 `types`；内置检查已覆盖“做到了用户要求的事”，不要重复；用 `flowly_propose_review_rules` 提交完整列表，用户要改就再提交一次；不改仓库文件，缺检查脚本时先问用户，同意后作为这张卡的普通改动来做。
- **工具** `flowly_propose_review_rules`（MCP 与 CLI `review-rules`，任何卡片的 session 都可调用）：参数 `request`、`expectedRevision`、`rules`（完整列表，§8.1）、`guidance?`、`maxRounds?`、`goal?`（内置检查开关）、`note`（≤ 1000）。校验失败返回 `REVIEW_RULES_INVALID`，列出全部问题，不写入。成功时写入项目草案（§6.4），`by: { taskId, agentId }`，返回与当前规则的差异（新增、修改、删除的 id）。

### 6.4 草案与 Apply（D8）

- 每个项目一份草案，新的覆盖旧的。写入不改项目 revision，不会让其他 agent 的上下文过期。
- 有草案时，项目设置 Auto review 区块顶部显示草案；来自设置卡片的草案也显示在该卡抽屉里。内容：逐条新增、修改（前后对比）、删除，agent 的说明或历史分析的总结；按钮 **Apply**（开关关闭时为 “Apply and turn on”）、**Discard**。
- 草案以 `at` 标识（每次写入都不同，至少比上一份晚 1 ms）。Apply 和 Discard 都带上界面显示的那份草案的 `at`；与当前草案不一致或草案已不存在时返回 `status: "stale"`、不写入，界面刷新草案并提示 “The agent proposed a new draft. Review it before applying.”。
- Apply 可带 `exclude`：不加入的新检查 id（只能是草案 `added` 里的）。用草案替换项目的 `rules`、`guidance`、`maxRounds`、`goal`（草案里有的字段），开启 Auto review，项目 revision +1，清除草案，关闭项目设置。
- 草案的 `baseHash`（提出时规则、guidance、maxRounds、goal 的哈希）与当前不同，说明规则在草案之后改过：Apply 先返回 `status: "confirm"`，界面提示“应用会覆盖这些改动”，确认后才写入。
- Discard 只清除草案。应用或丢弃都不通知 agent。

### 6.5 手动编辑

项目设置的检查列表（§9.3）可以直接加、改、删、暂停，随 Save 保存，不经草案。

## 7. Insights

### 7.1 返工提示（D14）

- 条件全部满足时，Insights 页顶部显示返工提示：项目没开 Auto review；近 14 天至少 3 张卡交付后返工（§6.2 的定义）；30 天内没点过 Not now。数字和卡片由 daemon 在读 Insights 时算出，不依赖 Insights 的模型运行或开关。
- 内容：

  ```
  最近 14 天交付的 12 张卡里，有 5 张交付后你又让 agent 改了
    #a1b2 Add link expiry「新文案没进所有语言」  #c3d4 …
  Auto review 可以在交付前先把这类问题查出来，没过就自动退回。
    [Set up auto review]   [Not now]
  ```

  每张卡附返工那一轮项目记忆采集的用户原话（有时，≤ 60 字），最多 3 张。
- Set up auto review → §6.2。Not now → 记下时间，30 天内不再显示。
- 一次性提示 `review-suggest`：项目有返工提示且没打开 Insights 时，指向 Insights（§9.6）。

### 7.2 检查建议

在 Insights 的定期运行里（与 Skills 同一次模型调用，开关、周期、模型、替换规则都沿用 INSIGHTS-REDESIGN-SPEC），项目开启了 Auto review 时加一类建议 `review_rule`：

- 素材加一节 “Auto review”：当前规则（名称、命令或 prompt 首行）；窗口内各条检查的评审次数与失败次数；交付后返工的卡与那一轮用户的原话；返工消息里反复出现的失败。
- 指令：只为已有规则没覆盖、且在至少 2 张卡上让用户返工或让评审失败的原因提检查；说过（AGENTS.md、记忆、skill）仍然反复出错的优先；最多 3 条。
- 每条建议带一条规则（按 §8.1 校验）和依据的卡片；与现有规则（名称或 prompt 相似）、30 天内 dismissed 的建议重复的丢弃。
- 界面在 Insights 的 “Auto review” 区块：

  ```
  4 张卡交付后，你都要求补全多语言词条
    #a1b2 #c3d4 #e5f6 #0a9b ·「新文案也要进所有语言」
    检查：每个新加的界面文案都出现在所有语言目录里
    [Add check]  [Dismiss]
  ```

  命令类建议显示完整命令。**Add check** 把这条规则加进项目（id 冲突时加序号，项目 revision +1），建议标为 accepted。同类检查已满 10 条时不写入，返回 “This project already has 10 LLM checks. Remove one first.”（命令类同理），建议保持 open。
- **暂停建议**（确定性，不经模型）：一条未暂停的 LLM 检查（不含内置检查）近 30 天被判定 ≥ 20 次且从没失败 → “<name> passed all 20 reviews. Pause it to save tokens?” [Pause] [Dismiss]。在项目每次 Insights 运行成功后计算；同一条检查已有 open、accepted 或 30 天内 dismissed 的暂停建议时不再提。

## 8. 数据

### 8.1 项目

```
project.autoReview?: {
  enabled: boolean,                        // 默认 false
  maxRounds: int 0–5,                      // 默认 2
  goal?: boolean,                          // 内置检查，缺省为开
  rules: Rule[],                           // 命令检查 ≤ 10，LLM 检查 ≤ 10
  guidance?: string,                       // ≤ 4000，只给评审 session 看的项目背景
}
Rule = {
  id: string,                              // 1–40 位 [a-z0-9-]，项目内唯一，不能是 "goal"
  name: string,                            // ≤ 80
  types?: TaskType[],                      // 只对这些类型的卡生效；不填为全部（D10）
  off?: true,                              // 暂停
} & ( { kind: "command", argv: string[], timeoutSec?: 10–3600 }   // argv ≤ 30 项，每项 ≤ 500
    | { kind: "llm", prompt: string } )                            // ≤ 2000

project.reviewDraft?: {
  rules: Rule[], guidance?, maxRounds?, goal?,
  note: string,                            // ≤ 1000；agent 的说明
  by: { taskId, agentId } | { analysis: true },
  added?: [{ id, cards: string[], why }],  // 历史分析新加的检查
  summary?: { delivered, reworked, reasons: [{ title, cards, quote? }], dropped? },
  at, baseRevision, baseHash,
}
```

- 草案写入不改项目 revision；`autoReview` 的修改（Save、Apply、Add check）改项目 revision。
- **迁移**：只有 P1 `checks` 的项目读成命令检查（`id` 由名称生成，重名加序号），下一次保存时改写成 `rules`；无效的旧数据保留，不重置。

### 8.2 卡片

- `task.reviewSetup?: true`：设置卡片。
- `task.review`：最近一次评审，新的覆盖旧的；写入不改 task revision。
- `task.reviewCount?: int`：已废弃（2026-12-08 前的每卡总上限）；读入时忽略，不再写入。
- `task.reviewWaiting?: { eventId, agentId, from, since, worktree? }`：已交付、评审还没开始（§3.1）；写入不改 task revision。只清除 `eventId` 与自己相同的标记；交付指定的 worktree 一并保存，重启恢复时复制到 review，避免交付事件被裁剪后 Rerun 回退到共享工作区。Rerun 也写它（§3.5）：`eventId` 为 `rerun:<uuid>`（不是交付事件），`agentId`、`from`、`worktree` 取自 Rerun 用的那次交付；等待中重启时恢复出的评审 `trigger.eventId` 为空。

```
Review {
  trigger: { eventId, agentId, from },     // 人按 Rerun 时 eventId 为空
  round: int ≥ 1, maxRounds: int 0–5,
  state: "running" | "passed" | "rework" | "failed" | "needs_user" | "unavailable" | "cancelled",
  reason?: string,                         // ≤ 500；needs_user 时为要人做的事
  fingerprint: { taskRevision, workpadRevision, sha?, dirty, content? },  // content：§3.6；taskRevision 只记录，不再用于取消
  held?: true,                             // 卡片因 A1 离开 In review 时挂起的结果（§3.2 Cancelled）
  shared: boolean,                         // 非 worktree
  worktree?: string,                       // 交付指定的 worktree，评审实际用的目录（§3.4）
  rules: [{ id, kind: "command" | "llm", name,
            state: "queued" | "running" | "passed" | "failed" | "na" | "skipped" | "unavailable",
            ms?, argv?, exitCode?, timedOut?, tail?,   // tail ≤ 4 KiB，只在 failed/unavailable 时
            detail?, file?, line?,                     // 判定理由，passed 时也保留
            reason? }],                                // skipped/unavailable 的原因
  model?: string,
  handledAt?: string,                      // 结束后人第一次对这张卡有动作的时间，只用于 failed/unavailable/needs_user（§3.5）
  startedAt, finishedAt?
}
```

- 条目（GUARDRAILS-SPEC §6.4 的 `items`）的 `state` 增加 `needs_user`，并可带 `severity`（§3.6）。
- 开始时所有检查为 `queued`，命令逐条变 `running` 再变结果；判断类检查在评审 session 运行期间一起为 `running`，结果一起写回。内置检查的条目 `id: "goal"`、`kind: "llm"`、`name: "Does what you asked"`。
- 插件启动时仍为 `running` 的评审改为 `unavailable`（“Flowly restarted during the review.”）。

### 8.3 事件

`review_started`；`review_finished`（note 写结果摘要，另带 `results: [{ id, state }]` 供 Insights 统计）；`status_changed` + `rule: "R1"` / `"R2"`；`review_rules_proposed`（agent 提交草案）。活动时间线显示 “Auto review” 标签。

### 8.4 Insights

`workflow-insights.json`：`findings[].target` 加 `review_rule`，带 `rule` 字段；暂停建议同样作为 finding 存（`target: "review_pause"`，`ruleId`，`title` 为规则名，`reviews` 为判定次数）；新增 `reviewNudges: { [projectId]: { dismissedAt } }`。`review_rule` 与 `review_pause` 自成一类，Insights 新一次运行只替换这一类里仍为 open 的建议，不影响技能草案和其他建议。

### 8.5 RPC

| 名称 | 输入 | 输出 |
| --- | --- | --- |
| `reviews.rerun` | `{ taskId }` | `{ ok }`；卡片须在 In review，或在 Blocked 且评审为 failed（先移到 In review）；项目开启且有生效的检查、没有评审在跑或在等待（§3.5） |
| `reviews.detect-commands` | `{ projectId }` | `{ commands: [{ name, argv, checked }] }` |
| `reviews.analyze-history` | `{ projectId }` | `{ status: "started" \| "running" \| "insufficient" }` |
| `reviews.analysis-status` | `{ projectId }` | `{ state: "idle" \| "running" \| "failed", error?, startedAt?, eligible }`（只在内存里，daemon 重启后为 idle；`eligible`：近 90 天 ≥ 5 次 agent 交付，决定是否显示 Suggest checks from past cards） |
| `reviews.apply-draft` | `{ projectId, at, confirm?, exclude?, add? }`（`add`：勾选的识别命令 `[{ name, argv }]`，作为命令检查加入；已有同样命令或超出上限的跳过） | `{ status: "applied", revision } \| { status: "confirm" } \| { status: "stale" }` |
| `reviews.discard-draft` | `{ projectId, at }` | `{ status: "discarded" \| "stale" }` |
| `reviews.setup-card` | `{ projectId }` | `{ taskId, created, sessionError? }` |
| `insights.add-review-check` | `{ findingId }` | `{ revision }`；建议须为 open |
| `insights.pause-review-check` | `{ findingId }` | `{ revision }` |
| `insights.dismiss-review-nudge` | `{ projectId }` | `{ ok }` |

## 9. 界面与提醒

### 9.1 卡面

卡片有评审记录且仍在这一轮里时：

- `Waiting for review`（In review，已交付、评审未开始，§3.1）：同一位置的指示条，时钟图标、无扫光；评审开始后原地变成 `Reviewing`。
- `Reviewing n/N`（In review，进行中）：卡片底部展开指示条（图标 + 文字 + 运行中卡片同款点阵扫光，跟随 Reduce Motion 和扫光开关），开始时展开、结束时收起；n 为已结束的检查数。
- `Review passed`（In review）、`Reworking 1/2`（退回后的工作阶段）、`Review failed`（Blocked，或 Blocked 泳道关闭时的 In review）、`Review unavailable`（In review，或 R1 之后投递失败时的工作阶段）、`Review needs you`（In review）、`Review cancelled`（In review）。
- 卡片的无障碍标签带上评审状态。

### 9.2 抽屉（D17）

- （2026-10-28 删除：原“项目开启 Auto review 时 Auto review 区块放在 Workpad 之前、Workpad 默认收起”。评审现在是 Workpad 里的 **Review** 组，Workpad 按用户的抽屉默认展开，见 GUARDRAILS-SPEC §7.1。）
- Auto review 区块：分 **Commands** 和 **LLM review** 两组（内置检查在 LLM review 组第一行），每组标题右侧 “通过数/条数”；每行状态图标、名称、耗时。`failed` 行展开显示命令输出末尾或判定理由与文件位置；`passed` 的判断类检查点开可看理由；`skipped`、`unavailable` 行显示原因；`needs_user` 行默认展开，结果列 “Needs you”，显示要人做的事；`minor` 的不通过结果列 “Minor”、默认收起；不参与判定的项（观察中的命令、降级的卡片项）标 “observing”；共享工作区时注明。评审中逐条更新（沿用卡片详情的 etag 读取，不新增轮询）。
- 等待评审时 Review 组只显示 “Waiting for review”，不显示上一次的结果。
- 卡片在 In review（或在 Blocked 且评审为 failed，§3.5）、项目开启且有生效的检查、没有评审在跑或在等待时有 **Rerun**（round 重置为 1，返工发给最近一次交付的 session；从 Blocked 按时先把卡移到 In review）。
- 设置卡片的抽屉显示项目草案（§6.4）。

### 9.3 项目设置（Edit project → Auto review）

```
Auto review                                   [开]
  Every delivery runs an LLM review and uses tokens.
  <草案块，有草案时>
  检查
   ✦ Does what you asked                       [暂停]
   ▶ Typecheck        npm run typecheck
   ▶ Unit tests       npm test
   ◆ 新文案进所有语言目录 · feature, bugfix
  [Add check]  [Suggest checks from past cards]  [Adjust with AI]
  Review guidance                                （有判断类检查时）
  Max rework rounds  2
```

- 开关关闭时只显示开关、草案块（有时）和 Adjust with AI；打开时首次进入 §6.1 的识别流程。
- 成本那一行只在内置检查或 LLM 检查开着时显示（成本信息）。
- 每行：名称；副行在有内容时显示命令原文或 prompt 首行与类型过滤；暂停的淡显。点行编辑：名称、种类、命令（一行，按空格切分，引号内空格保留，不是 shell）或 prompt（多行）、类型（多选）、暂停、删除。内置检查只能暂停。
- Suggest checks from past cards 只在开关打开、且项目近 90 天 ≥ 5 次 agent 交付时显示（开关关闭时从 What's new 或 Insights 进入）。分析失败后同一按钮显示为 Retry。

### 9.4 Attention

- 新原因：review failed、review unavailable、review needs you（只在卡片还停在该评审留下的位置、且人还没对这张卡有动作时，§3.5）。信号 key `review:<state>:<startedAt>`，供 Dismiss 判断“有新信号”（ATTENTION-DISMISS-SPEC §2.2）。Review failed、Review needs you 与提问、权限一样排在前面。
- Review needs you 的行说明写成 “Review needs you: <要人做的事>”（评审的 `reason`，即各 `needs_user` 项的 “名称: detail”，以 “; ” 连接，≤ 500 字），点开卡片在 Review 组看到逐项内容。圆点为警告色。
- 通过不是单独的原因：评审期间压住的未读在通过后放开，Mark as read 照常清掉。

### 9.5 Insights 页

返工提示（§7.1）在页面顶部；检查建议与暂停建议（§7.2）在 “Auto review” 区块，位置在 Skills 之后、其它建议之前；没有建议时整块不显示。

### 9.6 引导、What's new、遥测、i18n

- **新用户**（D14）：导览 More features 一行被动介绍，不带按钮：“Auto review: deliveries are checked before they reach you, and go back to the agent when they fall short.” 一次性提示：`auto-review`（项目里有卡片显示评审状态且没打开卡片时，排在 next-move 之后、first-workpad 之前）；`review-suggest`（§7.1，排在 `first-skill-draft` 之前）。`tipIds`、`tipText`、`nextTip`、onboarding-logic 测试与 ONBOARDING-SPEC 提示表一起改。
- **老用户**（D15）：What's new 1.8.0 一条：“Auto review: deliveries are checked before they reach you, and go back to the agent when they fall short. Flowly can suggest the checks from your past cards.” 按钮 **Suggest checks from past cards**（新按钮动作：打开当前项目的 Edit project 并开始 §6.2）。
- **Needs you 提示**（2026-11-26）：一次性提示 `review-needs-you`：当前项目有卡片显示 Review needs you、且没打开卡片时出现一次，“When a review finds something only you can do, the card stays in In review and Attention says what to do.”，排在 `auto-review` 之前。导览 More features 的 Auto review 一行不变。
- **遥测**：`f_auto_review`（有未归档项目开启了 Auto review）；`f_auto_review_llm`（其中有开着的内置检查或未暂停的 LLM 检查）。TELEMETRY-SPEC §4.2 与 key-set 测试同步改定义；不加新字段。
- **i18n**：新文案进所有目录；规则名、prompt、guidance、草案说明、分析总结是用户或模型写的内容，不翻译；内置检查名在渲染时翻译，存储为英文。

## 10. 与产品约束的对照

| 约束 / 已有决定 | 处理 |
| --- | --- |
| “Automatic assignment, multi-agent handoffs, role orchestration… are outside v1” | 用户 2026-10-27 批准例外（D1、D2），已写进 AGENTS.md Product invariants |
| “ordinary follow-up sends exactly the user's text” | 返工消息是带固定标识的自动验收投递，不是普通 follow-up（D2） |
| project memory `8424d1ab`：否决服务端自动给会话发补登消息 | 那条针对补救 agent 漏做的流程步骤；返工消息是质量验收的结果，用户确认允许（D2） |
| “A turn ending never automatically completes the card.” | 只由交付事件触发；通过不进 Done；R1/R2 只移到工作阶段或 Blocked |
| 临时 session 硬删除、Flowly background workspace 的例外 | 评审 session 已在 Auto review 例外里；**历史分析 session（§6.2）需加入 AGENTS.md 里 background workspace 与硬删除两条例外的名单**（实现 P3 时一起改） |
| “Use subprocess argument arrays, never shell interpolation” | 命令检查只接受 argv |
| “Do not expose tokens … in logs” | 命令输出只存在评审记录里（截断），不进日志 |
| UI 文案规则 | 只保留成本、状态和不明显的后果；规则名等由用户内容填充 |
| Onboarding upkeep | 导览一行、两个提示、What's new 一条（§9.6） |

## 11. 决定

| # | 问题 | 决定 |
| --- | --- | --- |
| D1 | 是否允许 Flowly 自动创建评审 session | 允许（2026-10-27） |
| D2 | 不通过时是否自动给原 session 发返工消息 | 自动发；上限在项目设置里改；达到上限仍不通过移到 Blocked 并进入 Attention（2026-10-27） |
| D3 | L1 的 fail/stale 当场拒绝还是交付后打回 | 当场拒绝（2026-10-27） |
| D4 | 评审期间是否清除 Paseo 原生提醒 | 不处理；在卡片上标注评审状态（2026-10-27） |
| D5 | 退回到哪个阶段 | 交付前所在的工作阶段（2026-10-27） |
| D6 | 共享工作区是否在临时 worktree 里跑命令 | 不隔离（2026-10-27） |
| D7 | 与 LLM 对话配置规则的会话放在哪 | 专用设置卡片，作为次要入口 Adjust with AI（2026-10-28）。否决：项目设置里的独立聊天面板 |
| D8 | agent 或分析提出的规则怎么生效 | 草案 + 用户 Apply（2026-10-28）。否决：agent 确认后直接写入（之后每次交付都会自动执行这些命令） |
| D9 | 命令检查有失败时是否还跑评审 session | 跳过（2026-10-28） |
| D10 | 规则能否按卡片类型限定 | 可选的类型过滤，不填为全部（2026-10-28） |
| D11 | 卡片级的要求怎么表达 | 不设卡片规则；评审读用户在卡片会话里说的话（2026-10-28）。否决：卡片追加规则 + 草案 + Apply（概念多，用户不知道怎么用）；评审等级 Thorough、按路径触发（先不做） |
| D12 | 评审的尺子 | 内置检查 “Does what you asked”：卡片标题、描述和用户原话；workpad 是 agent 自报，只作参考（2026-10-28）。否决：默认规则 “Workpad acceptance met”（考生自己出题） |
| D13 | 打开开关时怎么给出命令 | 从仓库确定性识别，用户勾选确认，不用 LLM（2026-10-28） |
| D14 | 新用户怎么接触 | 不主动推；导览一句被动介绍；交付后返工多时 Insights 提示（2026-10-28） |
| D15 | 老用户怎么接触 | What's new 1.8.0 带按钮，用过往卡片生成门禁总结和预选检查（2026-10-28） |
| D16 | AI 怎么推荐规则 | 一个历史分析：升级按钮、设置按钮、返工提示进入同一分析；Insights 定期运行推荐增量检查（2026-10-28） |
| D17 | 开启后用户读什么 | 抽屉以评审结果为主，Workpad 默认收起（2026-10-28） |
| D18 | Review failed / unavailable 的 Attention 何时消除 | 人对这张卡有动作后消除：重试、给这张卡的 session 发消息、手动改状态；只打开看过不算，想放着不管用 Dismiss（用户 2026-11-24）。否决：打开卡片看到结果即消除（误点也会清掉，且每次打开多一次写入） |
| D19 | 从 Blocked 重试时卡片在哪 | 先移到 In review 再评审，之后完全按 In review 的评审走（2026-11-24，设计选择）。否决：在 Blocked 原地评审、通过后再移动（多一套状态） |
| D20 | 评审要不要分轻重（2026-11-26） | `severity`（blocker、major、minor），只有 blocker/major 退回，minor 只写进结果（用户卡片 a333fd46）。返工轮只复查没过的项和本轮引入的回归，daemon 用“文件在本轮 diff 里”兜底 |
| D21 | agent 改不了的问题怎么办（2026-11-26） | 新结论 `needs_user`：不返工，卡片留在 In review，Attention 写清要人做什么（用户卡片 a333fd46） |
| D22 | 轮次重置与总量（2026-11-26） | 只认人的消息（`byUser`）和人的操作；~~每卡评审 10 次后不再自动返工~~（2026-12-08 用户推翻：有人参与的长任务撞上限后整段新工作都不再评审，卡片 b97151d8；改为返工用完后只停到人介入为止，§3.3）；卡片项连续 3 次不通过且意见两两不同时降级（用户卡片 a333fd46） |
| D23 | 指纹（2026-11-26） | 按内容：本次改动路径的内容摘要 + workpad revision，不再用 task revision。用户原话是“sha、diff 哈希、workpad revision”；实现者改用“改动路径的工作区内容哈希”，因为 sha 会让“提交推送”这类没有改内容的回合也作废结果，而 diff 哈希在目录卡上随提交变化 |
| D24 | 人挪卡后评审怎么办（2026-11-26） | 立即停掉评审会话和命令，记 Cancelled；A1（人发消息）不停，结果挂起，A1r 还原且内容未变时生效（用户卡片 a333fd46） |
| D25 | 后台唤醒和返工消息算不算人发的（2026-12-31） | 不算。按回合的 `turnId` 读内容，机器消息单独识别；已记下的污染数据启动时清掉 |
| D26 | 评审尺度（2026-12-31，用户批准） | 一轮交齐；罕见问题记 `minor`；需要授权或现场验证的记 `needs_user`；分阶段只判当前阶段。接受的代价：少数真的罕见问题会漏掉 |
| D27 | 人发消息后轮次归 1，要不要整卡重审（2026-12-31，用户批准） | 不要。沿用上一次结果，只查回归和用户的新要求；改了标题或描述、Rerun、换了 worktree 时整卡重审 |

## 12. 分期

1. **P1（已实现）**：L1（后来删除，§4.1）、命令检查、评审记录、卡面状态与 Attention、R1/R2、返工投递、项目设置。
2. **P2（已实现）**：规则列表（命令 + LLM、类型过滤、暂停）、设置卡片与草案（`at` 核对、`baseHash` 确认）、评审 session、Review 模型、逐条结果、`get_task.reviewRules`。
3. **P3（已实现，配置部分后来被 GUARDRAILS-SPEC 取代）**：
   1. 内置检查与用户原话输入（§4.2、§4.4），设置说明去掉 “Workpad acceptance met”；
   2. 命令识别与 Use these（§6.1），设置界面按 §9.3 调整，Set up with AI 改名 Adjust with AI；
   3. 抽屉以评审结果为主（§9.2）；
   4. 历史分析与门禁总结（§6.2），草案扩展（§8.1），What's new 按钮（§9.6）；
   5. Insights 返工提示、检查建议、暂停建议（§7），`review_finished.results`；
   6. 引导与提示（§9.6），AGENTS.md 例外名单（§10）。

## 13. 验收

### 13.1 P1、P2（回归）

- 交付调用不返回 `WORKPAD_OPEN` / `WORKPAD_FAILING`（2026-10-28 起，GUARDRAILS-SPEC §14）。
- agent 交付 → 该 session 这一轮结束后开始评审，期间该卡不因未读进入 Attention；通过后显示 Review passed，未读照常进入 Attention。
- 从 Test 交付、一条命令退出码非 0 → 回到 Test，Reworking 1/N，原 session 收到带标识的返工消息，`get_task.review` 有意见；A1 没有把卡改到 Development。
- 已返工 `maxRounds` 次后再次不通过 → Blocked、Review failed、Attention，不再发消息；`maxRounds = 0` 时第一次就进 Blocked；Blocked 泳道关闭时留在 In review。
- 评审进行中人拖动卡片或归档、workpad 改了或本次改动的内容变了 → 结果丢弃；仍在 In review 时显示 Review cancelled，可 Rerun。只有新提交、内容不变 → 结果保留；人发消息（A1）→ 按 §3.2 挂起（2026-11-26 起，见 §13.4）。
- 命令不存在、超时、评审 session 失败、原 session 已归档 → Review unavailable，不计返工次数。
- 三条命令中第二条失败：三条都跑完（passed、failed、passed），判断类检查全部 skipped，按 R1 退回。
- 评审 session 输出缺一条 → 那条 unavailable；其余都通过 → Review unavailable。
- 评审 session 结束后被硬删除。人拖进 In review 不触发；设置卡片交付不触发。
- 草案：不合法 → `REVIEW_RULES_INVALID`；Apply 替换规则、项目 revision +1、开启 Auto review；看着草案 A 时又来了 B → Apply/Discard 返回 stale；规则在草案之后改过 → 先 confirm。
- `types: ["bugfix"]` 的检查在 feature 卡上不跑；`off` 的不跑。
- P1 的 `checks` 读成命令检查，保存后写成 `rules`。

### 13.2 P3

- 项目开启 Auto review、没有其他检查：交付后只跑内置检查；评审 session 的输入里有卡片标题、描述和用户在会话里的消息（不含返工消息），workpad 标为 agent 自报。
- 用户在会话里先要求 A、后说“A 先不做”：改动没做 A 时内置检查不因 A 判 fail。
- 内置检查暂停（`goal: false`）且没有其他检查：交付不启动评审。
- 打开开关：TS 项目（有 `pnpm-lock.yaml` 和 typecheck、lint、test、build、test:watch 脚本）识别出 `pnpm run typecheck`、`pnpm run lint`、`pnpm run test`（勾选）和 `pnpm run build`（不勾选），不含 test:watch；Use these 后随 Save 写入；识别不执行任何命令。
- 近 90 天交付不足 5 次：Suggest checks from past cards 不显示；从 What's new 进入时显示 “Not enough past deliveries…” 和识别结果，不调用模型。
- 历史分析：交付后返工的统计排除被 A1r 还原的回合；结果写成 `by: { analysis: true }` 的草案，`summary` 的数字等于 daemon 统计；少于 2 张卡依据的检查被丢弃；取消勾选一条后 Apply，它不在规则里；分析 session 被硬删除，background workspace 在用完后归档。
- Insights：项目关闭 Auto review、近 14 天 3 张卡交付后返工 → 顶部显示返工提示；Not now 后 30 天不显示；Set up auto review 进入历史分析。项目开启时，定期运行产出 `review_rule` 建议，Add check 后规则加入、项目 revision +1、建议 accepted；与现有规则重复的建议被丢弃。
- 一条 LLM 检查近 30 天 20 次全通过 → 出现暂停建议；内置检查不出现暂停建议。
- 抽屉：项目开启时 Auto review 区块在 Workpad 之前、Workpad 收起；项目关闭时 Workpad 展开。
- What's new 1.8.0 的按钮打开当前项目的 Edit project 并开始分析；新用户不看到 What's new，导览只有被动介绍；`review-suggest` 提示只在有返工提示时出现一次。
- `f_auto_review_llm` 在只开内置检查时为 true。

### 13.3 失败之后的重试与 Attention（§3.5）

- 返工到上限后卡片在 Blocked、Review failed：抽屉 Review 组有 Rerun；按下后卡片在同一次写入里移到 In review（actor=human）并显示 Waiting for review，Attention 里这张卡的 Review failed 立即消失；评审开始后 round 为 1。
- 接上条，评审仍不通过且 `maxRounds ≥ 1`：按 R1 退回交付前的阶段，返工消息发给最近一次交付的 session（Reworking 1/N）；`maxRounds = 0`：直接回 Blocked、Review failed，重新进入 Attention（新 key）。
- 接上条，评审通过：留在 In review，Review passed，不进 Done。
- In review 里按 Rerun：卡片显示 Waiting for review 直到评审开始，不再在排队期间显示上一次的结果。
- `reviews.rerun` 拒绝：工作阶段里的卡（含 R1 之后投递失败的 Unavailable）、Blocked 但评审不是 failed、Done/Cancelled、Auto review 关闭、评审在跑或在等待、没有交付、从 Blocked 重试而 In review 栏已关闭；错误信息如 §3.5，卡片不动。
- 卡片在 Blocked、Review failed：人在这张卡的 session 发一条消息 → 信号消失；那一轮没有 Kanban 汇报、A1r 把卡还原到 Blocked 后，信号**不再**出现，卡面仍是 Review failed。
- 人把 Review failed 的卡从 Blocked 拖到 In review → 信号消失，卡面 Review failed，Rerun 可用。
- R1 之后投递失败的 Unavailable（卡在工作阶段）：人给这张卡任一 session 发消息后信号消失；只打开卡片、Mark as read 不消失。
- 只打开卡片抽屉、Mark as read：Review failed 信号不变。Dismiss 规则不变；之后的新未读来自人发起的回合，所以这张卡回到 Attention 时已不带 Review failed。
- 同一张卡的其他信号（提问、权限、错误、未读）不受 `handledAt` 影响。
- 新评审替换记录后 `handledAt` 不再存在；旧数据没有该字段时按未处理读，不迁移。

### 13.4 收敛（§3.6，2026-11-26）

- 评审输出一条 `fail` + `minor`、其余通过：评审 Passed，不发返工；抽屉里该项结果为 “Minor”，`get_task.review` 的该项带 `severity: "minor"`。
- 一条 `fail` + `major`：照常 R1，返工消息里该行带 `[major]`；同一评审里的 `minor` 不进返工消息。
- 返工轮：上一轮通过的项判 `fail` 但引用的文件不在本轮增量 diff 里 → 降为 `minor`，评审可以通过；引用的文件在本轮 diff 里 → 照常决定。
- 返工轮修好唯一的阻塞问题，评审省略上一轮只记 `minor` 的项：该项沿用上一轮的 `minor` 结果（状态、意见、位置，`reason` “Minor in the previous round; not judged again.”），评审 Passed；该项仍有争议时必须给结论，省略则记 `unavailable`。
- 评审输出一条 `needs_user`（有 detail）、没有决定性的不通过：卡片留在 In review，Review needs you，不发返工，round 与返工次数不变；Attention 出现该卡，说明是 “Review needs you: <名称>: <detail>”；人在卡片 session 里发消息、那一回合结束后，或人改状态、Rerun 后信号消失；后台任务唤醒的回合不消除。
- 同时有决定性的 `fail` 和 `needs_user`：按 R1 返工，返工消息另列需要用户的项。
- 返工之后，交付 session 被后台任务唤醒一回合（`byUser: false`）再交付：round 继续 +1；人在卡片 session 里发过一条消息后再交付：round 回到 1。
- 返工用完（R2）后，后台任务唤醒 agent（`byUser: false`）再交付：不跑命令、不建评审会话，卡片留在 In review 并保留 Review failed，记 `review_skipped`；人在 session 里发过消息（或改过状态）后再交付：从 round 1 评审，可再次返工。旧数据里 `reviewCount = 10` 的卡照常评审（2026-12-08）。被跳过后、或 Blocked 泳道关闭时 R2 后卡片一直在 In review（Auto status 关闭），人发消息后 agent 在 In review 里再次交付：从 round 1 评审；没人介入时跳过。
- 卡片项连续 3 次决定性地不通过、3 次意见两两不同：第 3 次那条不再决定结果（observing），若没有其他决定性的不通过则评审通过；连续 3 次意见相同：照常返工。
- 评审中 agent 只提交、不改内容：结果保留。评审中 workpad 改了，或本次改动的文件内容变了：Cancelled。
- 评审中人把卡拖出 In review：命令进程和评审 session 立即结束（不等跑完），评审为 Cancelled，原因 “A person moved the card during the review.”。
- 评审中人在卡片 session 发消息（A1 把卡移到 Development），评审跑完时卡仍在 Development：结果挂起；那一轮没有汇报、A1r 把卡还原后，内容未变则结果生效（例如通过则显示 Review passed，不通过则按 R1 退回并发返工）；内容变了则为 Review cancelled。

### 13.5 回合归属与评审尺度（§3.7，2026-12-31）

- 返工后交付 session 被后台任务唤醒（没有新的用户消息）再交付：round 为 2/N，不是 1/N；`guardrails.json` 不新增返工消息的线索。
- 启动时返工消息和注入文本的线索被删、引用它们的 `open` 卡片项被关闭，`removed/` 下有备份；没有这类数据时不写文件。
- 一个检查两个决定性问题：返工消息两行都在；下一轮修好一个、没修的那个仍按原 severity 退回。
- 人发一条不含新要求的消息后交付：上一次通过的项沿用，旧问题换个说法只记 `minor`；消息里提了新要求：内置检查必须给结论，引用该原话的 `fail` 照常退回。
- 改了卡片描述后交付：整卡重审。
