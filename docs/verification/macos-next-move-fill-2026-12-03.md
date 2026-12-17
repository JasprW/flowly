# macOS Paseo 原生会话 Next move 验证

原验证会话为 `e27dc109-6b86-4eae-b64d-d7040073ae2c`。该会话在独立 Flowly 副本中，以 `578b369` 为基线验证了 `client/composer-fill.ts` 修复。下表记录该次验证。使用本机打包的 macOS Paseo 0.18.2 和独立的配置目录、daemon、项目、测试卡片和会话。通过 Flowly CLI 记录建议，再调用测试专用 RPC，使用 Flowly 的 `NextMoveRows` 将建议放进原生时间线。测试会话未发送消息。

| 检查 | 结果 |
| --- | --- |
| 基线，模拟原生会话 composer 拒绝聚焦 | Paseo 聚焦超时后，Flowly 撤回已填入的提示词，并请求复制一次。 |
| 修复，使用与基线一样的聚焦测试 | 多行提示词保留在原草稿之后，剪贴板写入请求为零。 |
| 修复，正常点击原生会话的 Next move | 多行提示词空一行追加，光标在末尾，随后可继续输入。 |
| 修复，点击原生会话里的 Move to Done | 测试卡片状态由 In review 变为 Done，原草稿保留。 |
| Chromium 加载 Paseo 0.18.2 桌面渲染资源 | 窄屏正常填入。模拟聚焦失败时保留已写入的文字。 |
| `npm run typecheck` | 退出码 0。 |
| `npm test` | 退出码 0。174 个文件通过，1 个跳过。1,656 项通过，6 项跳过。 |
| `git diff --check` | 退出码 0。 |

桌面聚焦测试仅在隔离窗口中替换测试输入节点的 `focus` 方法，令宿主的真实聚焦逻辑超时。测试窗口拦截了 `navigator.clipboard.writeText`，因此基线请求复制时没有更改系统剪贴板。通过 daemon 读取原生时间线，确认测试点击没有生成用户消息。

未运行用户原窗口的复测，也未切换当前常用 Flowly 安装的源码目录。手机应用未测试。
