# 侧栏切换模型 — 2026-12-02

卡片「sidebar修改模型」，契约见 `docs/PASEO-0.16-SPEC.md` §3.4a。工作区未提交（基于 `bc1a764`）。宿主 Paseo 0.18.2，SDK 0.16.0。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 退出码 0 |
| `npm test` | 退出码 0；174 个文件通过、1 个跳过；1652 项通过、6 项跳过（返工 1 后重跑，结果相同；`client/options.test.ts` 4 项通过） |
| 桌面 web（Playwright，`docs/promo/shot-lib.mjs`，1700×1000），Tinylink 卡片「Add rate limiting to POST /shorten」的 Haiku session | 通过：菜单列出 18 个 Claude 模型，Haiku 5.5 打勾，可滚动（`menu.png`）；点 Sonnet 5.5 后 `paseo agent inspect` Model = `claude-sonnet-5-5`，chip 与标题显示 Sonnet（`switched.png`）；切回 Haiku 5.5 后 Model = `claude-haiku-5-5`，Thinking `auto`、Mode `bypassPermissions` 不变。页面无错误 |
| 拒绝路径（provider 拒绝模型时的错误 toast） | 未运行（没有会拒绝的 provider 可用） |
| 0.15 宿主回退为只读 | 未运行（本机无 0.15 宿主；代码按 `typeof useComposers` 判断） |
| 手机端浮层菜单（与桌面同为 `inline={false}`） | 未运行 |
| 返工 1：当前模型改为 composer `agent.model` → `runtimeInfo.model` → 保存的 `model` → provider 默认模型 | `client/options.test.ts` 单测覆盖取值顺序、alias、默认模型回退；用默认模型的真实 session 上的打勾未实测（Tinylink session 都存了显式模型） |

Tinylink 是长期 fixture：本测试只临时改了该 session 的模型，结束时已切回原值；status 从 closed 变为 idle（setModel 会加载 agent），未发送消息。
