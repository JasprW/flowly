# 侧栏切换模型 — 2026-12-02

卡片「sidebar修改模型」，契约见 `docs/PASEO-0.16-SPEC.md` §3.4a。工作区未提交（基于 `bc1a764`）。宿主 Paseo 0.18.2，SDK 0.16.0。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 退出码 0 |
| `npm test` | 退出码 0；174 个文件通过、1 个跳过；1654 项通过、6 项跳过（浮层高度返工后重跑；含 `client/geometry.test.ts` 的 `upwardMenuHeight` 用例） |
| 桌面 web（Playwright，`docs/promo/shot-lib.mjs`，1700×1000），Tinylink 卡片「Add rate limiting to POST /shorten」的 Haiku session | 通过：菜单列出 18 个 Claude 模型，Haiku 5.5 打勾，可滚动（`menu.png`）；点 Sonnet 5.5 后 `paseo agent inspect` Model = `claude-sonnet-5-5`，chip 与标题显示 Sonnet（`switched.png`）；切回 Haiku 5.5 后 Model = `claude-haiku-5-5`，Thinking `auto`、Mode `bypassPermissions` 不变。页面无错误 |
| 拒绝路径（provider 拒绝模型时的错误 toast） | 未运行（没有会拒绝的 provider 可用） |
| 0.15 宿主回退为只读 | 未运行（本机无 0.15 宿主；代码按 `typeof useComposers` 判断） |
| 浮层高度返工：web 1400×560（桌面矮窗口） | 通过：菜单顶部在 session 面板内；18 个模型逐个 `scrollIntoViewIfNeeded` 后都完整落在视口内且 `elementFromPoint` 命中自身（未点击，不切模型）；页面无错误（`fit-short-1400x560.png`） |
| 浮层高度返工：web 420×700、420×460（紧凑布局，先在 1400×900 进入后缩小视口） | 通过：420×700 浮层取上限 420；420×460 浮层收缩到 chip 与面板上沿之间（约 343），顶部不超出面板；18 个模型都可滚到并命中；页面无错误（`fit-phone-420x700.png`、`fit-phone-420x460.png`） |
| 第三轮返工（键盘稳定后重测、放不下一行时收起键盘）：typecheck、`npm test` | 退出码 0；174 个文件通过、1 个跳过；1654 项通过、6 项跳过（`upwardMenuHeight` 用例改为放不下一行返回 null）；插件已重载 |
| 第三轮返工：web 1400×560、420×460 复测 | 通过：18 个模型都可滚到并命中，页面无错误 |
| 第四轮返工（最低高度含内边距/边框，页脚进滚动区，测量前不显示，放不下时收键盘并隐藏到重测）：typecheck、`npm test` | 退出码 0；174 个文件通过、1 个跳过；1654 项通过、6 项跳过；插件已重载 |
| 第四轮返工：web 1400×560、420×460 复测 | 通过：18 个模型都可滚到并命中，页面无错误 |
| 第五轮返工（最低高度按最高选项算：名称一行 + 说明两行，乘字号缩放，缩放为 1 时 69）：typecheck、`npm test` | 退出码 0；174 个文件通过、1 个跳过；1654 项通过、6 项跳过；geometry 19 项含 183/182 临界用例；插件已重载 |
| 第五轮返工：web 420×460、1400×560 复测 | 通过：18 个模型都可滚到并命中，页面无错误；单行说明的选项实测 43 px |
| 第六轮（每行按像素向上取整；1.15 倍字号 × 3 倍密度门槛 78 dp = 234 px ≥ 232 px，77 dp 不展开）：typecheck、`npm test` | 退出码 0；174 个文件通过、1 个跳过；1654 项通过、6 项跳过 |
| 第七轮（浮层改画在 session 面板根容器，按 chip 位置定位）：typecheck、`npm test` | 退出码 0；174 个文件通过、1 个跳过；1655 项通过、6 项跳过（新增 `upwardMenuAnchor` 用例）；插件已重载 |
| 第七轮：web 1400×560、420×460、1400×900 Model 浮层；420×460 Permissions 浮层 | 通过：浮层贴在 chip 上方、顶部在面板内；18 个模型 / 4 个权限模式都可滚到并命中；Permissions 浮层左移后右边留在面板内（`fit-mode-420x460.png`）；再点 chip 浮层关闭；页面无错误 |
| 真机键盘保持打开时首尾模型可滚到并点选 | 未运行：2026-12-02 手机未连接（`adb devices` 为空，AndroMeld 未启动）。键盘相关的重测与收起键盘只在原生端执行，web 无法模拟 |
| 返工 1：当前模型改为 composer `agent.model` → `runtimeInfo.model` → 保存的 `model` → provider 默认模型 | `client/options.test.ts` 单测覆盖取值顺序、alias、默认模型回退；用默认模型的真实 session 上的打勾未实测（Tinylink session 都存了显式模型） |

Tinylink 是长期 fixture：本测试只临时改了该 session 的模型，结束时已切回原值；status 从 closed 变为 idle（setModel 会加载 agent），未发送消息。
