target-wps = WPS 笔记
target-craft = Craft 文档
target-both = WPS 笔记 + Craft 文档
sync-begin = 正在同步到 { $target }…
prefs-title = Zotero → WPS/Craft 笔记同步
prefs-source = 项目源码
menu-submenu-title = 文献笔记
menu-sync-to = 生成 / 更新笔记（{ $target }）
menu-force-sync-to-wpsnote = 强制重建笔记（{ $target }）
menu-pull-remote = 取回修改（{ $target }）
pull-remote-unconfigured = 未配置 WPS 或 Craft 连接，请先到设置页完成连接
menu-sync-collection-to-wpsnote = 生成 / 更新文件夹笔记（{ $target }）
menu-force-sync-collection-to-wpsnote = 强制重建文件夹笔记（{ $target }）
menu-sync-history = 笔记档案
autosync-remote-conflict = 检测到 { $target } 端有手改，自动同步已跳过（请手动同步或回流）：{ $title }
autosync-both-conflict = 检测到 Zotero 与远端同时修改，自动同步已跳过以避免覆盖，请手动同步或回流：{ $title }
autosync-deferred-given-up = 自动同步等待其他操作完成超时，条目 { $key } 的本次变更未推送，请手动同步
sync-history-title = 文献笔记档案
ai-status-detecting = 正在检测集成状态…
ai-status-no-llmfz = ❌ 未检测到 llm-for-zotero 插件——LLM 拆解菜单不可用（请先安装并启用 llm-for-zotero）
ai-status-no-dir = ⚠️ 未找到 llm-for-zotero 的 skill 目录——请先打开一次 LLM-for-Zotero 对话，然后点「刷新状态」
ai-status-installed = ✅ llm-for-zotero 已安装；paper-deconstruction skill 已注册（版本 { $version }）——重启 Zotero 后其 Agent 即可 load_skill
ai-status-not-registered = ✅ llm-for-zotero 已安装；paper-deconstruction 未注册——点上方按钮一键注册
ai-status-outdated = ⚠️ skill 需更新：已装 { $installed } / 需要 { $expected }，文件 { $present }/{ $total }——点上方按钮重新注册
ai-status-no-source = ❌ 插件包内 skill 源文件不可读（安装异常，请重装插件）
ai-install-ok = ✅ 注册成功（{ $n } 个文件）——重启 Zotero 后生效
ai-install-fail = ❌ 注册失败：{ $error }
ai-install-no-dir = ❌ 无法定位 skill 目录——请先打开一次 LLM-for-Zotero 对话再重试
pref-aiSkillPath-label = skill 目录

# —— 错误提示与处理建议（结果面板）——
error-label-network = [网络]
error-label-mcp = [MCP]
error-label-image = [图片]
advice-network = 建议：检查网络连接，或稍后重试。
advice-mcp-auth = 建议：WPS 笔记 API Key / Token 无效或已过期，请重新生成并填入插件设置。
advice-mcp-request = 建议：请求被 WPS MCP 拒绝，请检查 API Key 是否对应正确的云端/本地接口，或重新生成 Token。
advice-mcp-rate = 建议：请求过于频繁，请稍后再试。
advice-mcp-content = 建议：内容格式错误，请检查模板或联系开发者。
advice-mcp-generic = 建议：请检查 MCP 服务状态、接口类型与 API Key / Token 设置。
advice-image = 建议：图片上传失败，请检查图片链接是否可访问。
advice-archive = 建议：请打开笔记档案查看详情。

# —— 冲突对话框 ——
conflict-heading-both = 双端同时修改
conflict-heading-craft = Craft 文档已修改
conflict-heading-wps = WPS 笔记已修改
conflict-heading-item = 文献已变更
conflict-body-both = 文献「{ $title }」在 Zotero 与远端笔记中于上次同步后都被修改过，覆盖会丢失远端的新内容。<br/>建议先跳过，用右键菜单「取回修改」保存远端改动，再手动同步。
conflict-body-craft = 文献「{ $title }」的 Craft 文档在上次同步后被手工修改过，可能包含你的心得或批注。<br/>覆盖会丢失这些修改；可先跳过，稍后用右键菜单「取回修改」取回。
conflict-body-wps = 文献「{ $title }」的 WPS 笔记在上次同步后被手工修改过，可能包含你的心得或批注。<br/>覆盖会丢失这些修改；可先跳过，稍后用右键菜单「取回修改」取回。
conflict-body-item = 文献「{ $title }」在 Zotero 中已变更，可能已同步过到远端笔记。
conflict-overwrite-both = 覆盖远端修改
conflict-overwrite-craft = 覆盖 Craft 文档
conflict-overwrite-wps = 覆盖 WPS 笔记
conflict-choose = 请选择处理方式：
conflict-remember = 记住选择，应用到本次同步的其余冲突
conflict-btn-skip = 跳过本次
conflict-btn-copy = 新建副本
conflict-title-both = Zotero → WPS/Craft 双端修改冲突
conflict-title-craft = Zotero → Craft 文档同步冲突
conflict-title-wps = Zotero → WPS 笔记同步冲突

# —— 同步结果与进度 ——
sync-done-all = 成功同步 { $n } 条文献到 { $target }
sync-done-partial = 同步完成：成功 { $ok } 条 · 失败 { $fail } 条
sync-failed-item = 「{ $title }」{ $error }
sync-more-failures = 还有 { $n } 条失败，请打开笔记档案查看详情
sync-progress = 同步中 { $done }/{ $total }：{ $title }
sync-finish-count = 完成：{ $ok }/{ $total }
busy-another-op = 另一同步/回流操作正在进行，请稍后再试

# —— 删除映射 ——
delete-map-title = 确认删除映射
delete-map-body = 确定要删除「{ $title }」的同步映射记录吗？<span class="zws-dialog-hint">这不会删除 WPS 笔记，只是让插件忘记它们之间的关联。</span>
btn-cancel = 取消
btn-delete = 删除

# —— 重试 ——
retry-begin = 正在重试 { $n } 条失败记录...
retry-progress = 重试中 { $done }/{ $total }：{ $title }
retry-progress-notitle = 重试中 { $done }/{ $total }
retry-done = 重试完成：成功 { $ok }/{ $total }
retry-none = 没有失败记录需要重试
retry-running = 重试同步中...
retry-failed = 重试失败：{ $error }
pull-no-mapping = 未找到对应文献

# —— 笔记档案 ——
history-banner = 一篇文献一行：成稿状态 · 各目标笔记 · 错误与重试
history-status-synced = 已同步
history-status-failed = 失败
history-status-none = 未生成
history-open-note = 打开笔记
history-search-placeholder = 搜索标题、Key、Note ID、错误...
history-empty = 暂无笔记档案——同步过的文献会出现在这里
history-filter-all = 全部
history-retry-failed-btn = 批量重试失败 ({ $n })
history-refresh = 刷新
history-th-title = 文献
history-th-key = Zotero Key
history-th-time = 最近同步
history-th-status = 对齐状态
history-th-target = 目标笔记（WPS / Craft）
history-th-error = 错误信息
history-th-actions = 操作

# —— 取回修改（拉取）——
pull-wps-title = Zotero → WPS 笔记同步
pull-craft-title = Zotero → Craft 文档同步
dialog-generic-title = Zotero → WPS/Craft 笔记同步
pull-wps-begin = 正在从 WPS 拉取 { $n } 篇笔记…
pull-craft-begin = 正在从 Craft 拉取 { $n } 篇文档…
pull-craft-unconfigured = Craft 未配置 API link 或 token
pull-skip-unmapped = 跳过（未同步过）：{ $title }
pull-empty-wps = 笔记内容解析为空
pull-empty-craft = Craft 文档内容为空
pull-empty-craft-parse = Craft 内容解析为空
pull-ok = 已拉取：{ $title }
pull-failed = 失败：{ $title }

# —— 设置页运行时反馈 ——
pref-test-verify = 验证配置
pref-test-json-invalid = JSON 无法解析：请检查是否包含 mcpServers 与 url/headers。
pref-test-json-empty = 当前无可用配置：请粘贴 JSON 或在上方填写密钥。
pref-test-testing = 测试中…
pref-test-connecting = 正在连接 { $endpoint } …
pref-test-local = 本地
pref-test-cloud = 云端
pref-test-failed = 连接失败：{ $error }
pref-test-no-key = 未配置密钥，请在上方填写 API Key / Authorization。
pref-test-craft-missing = 请先填写 API Link 与 Token。
pref-test-craft-connecting = 正在连接 Craft…
pref-test-craft-ok = 已连接
pref-preview-sample = 示例数据（在 Zotero 中选中文献可切换为真实预览）
pref-preview-real-item = 真实文献：{ $title }
pref-preview-title-error = 标题渲染错误：{ $error }
pref-preview-body-error = 正文渲染错误：{ $error }
pref-preview-invalid-xml = 预览渲染失败（输出不是合法 XML），请切换到「源码」查看。
pref-lib-personal = 个人库
pref-lib-group = 群组库
pref-lib-feed = 订阅
pref-skill-no-version = 无版本标记

# —— 远端改动轮询弹窗 ——
poll-more = …共 { $n } 篇
poll-headline-both = 同步目标有新改动
poll-headline-craft = Craft 文档有新改动
poll-headline-wps = WPS 笔记有新改动
poll-desc-both = 检测到以下条目在 WPS/Craft 端被修改过。拉取会把最新内容更新到回流子笔记（重复拉取不会产生重复笔记）；也可稍后在条目右键菜单「取回修改」处理。
poll-desc-craft = 检测到以下文档在 Craft 端被修改过。拉取会把 Craft 最新内容更新到回流子笔记（重复拉取不会产生重复笔记）；也可稍后在条目右键菜单「取回修改」处理。
poll-desc-wps = 检测到以下笔记在 WPS 端被修改过。拉取会把 WPS 最新内容更新到回流子笔记（重复拉取不会产生重复笔记）；也可稍后在条目右键菜单「取回修改」处理。
poll-btn-pull = 全部拉取
poll-btn-later = 稍后处理
pref-test-ok = 连接成功：{ $kind } MCP（{ $endpoint }）
pref-test-craft-connected = 连接成功：{ $space }
pref-mcp-status-simple = 使用简单配置：{ $kind } MCP（{ $endpoint }），密钥已设置。
pref-mcp-status-json = JSON 配置有效（优先于简单配置）：已识别为{ $kind } MCP（{ $endpoint }）。

# —— 引擎错误消息（结果与档案上屏）——
err-auth-local = 本地 MCP Token
err-auth-cloud = 云端 API Key
err-not-configured-wps = 未配置 WPS 笔记 { $label }，请在插件首选项中设置。
err-item-busy = 该文献正在同步中，已跳过本次并发请求
err-target-failed = { $target }：{ $error }
err-unknown = 未知错误
err-no-block-id = 无法获取笔记初始 block_id
err-busy-lock = 另一同步/回流操作正在进行，请稍后再试。
err-no-selection = 请先在 Zotero 中选择至少一条文献条目或一个文件夹。
err-craft-unconfigured = Craft 未配置：请在设置中填写 API Link 与 Token
err-craft-no-doc-id = Craft 创建文档未返回 id
err-craft-body-pending = 文档已创建，正文写入失败待重试
err-craft-restored-pending = 回收站文档已重建，正文写入失败待重试

# —— 素材库同步明细 ——

# —— AI 拆解工具审批拒绝原因 ——
approval-unknown-tool = 确认事件未指明工具名
approval-denied-library = { $name } 属于库级变更/任意脚本，已拒绝
approval-denied-write = { $name } 是写操作且本次拆解不需要，已拒绝
approval-denied-scope = { $name } 的操作超出本次单篇/素材库范围，已拒绝
approval-denied-cmd = { $name } 仅允许执行 library.py measure/index，已拒绝
approval-denied-path = { $name } 的读写范围无法确认在素材库目录内，已拒绝
approval-denied-unknown = { $name } 不在本次拆解工具白名单
history-btn-retry = 重试
history-btn-clear-mapping = 清除映射
ai-status-stale = 检测到 { $n } 个历史残留文件，点击「注册 / 更新」自动清理

menu-analysis-item = AI 分析此论文
menu-analysis-workbench = AI 分析工作台…
menu-analysis-group = AI 分析
analysis-workbench-title = AI 论文分析
analysis-workbench-help = 勾选要分析的论文，挑一条分析指令，点「开始分析」。正文优先取 llm-for-zotero 的 MinerU Markdown，取不到再退回 PDF 文本；结果写成子笔记并推送 WPS / Craft。
analysis-workbench-empty = 主窗口里没有选中的论文。先在条目列表里选中若干条，再点「刷新选择」。
analysis-refresh-selection = 刷新选择
analysis-prompt-label = 分析指令
analysis-run = 开始分析
analysis-stop = 停止
analysis-stop-requested = 已请求停止，当前一篇跑完即停
analysis-no-prompt = 请先选择一条分析指令
analysis-nothing-selected = 没有勾选中的论文（或都已完成）
analysis-batch-start = 开始分析 { $n } 篇（指令：{ $name }）
analysis-batch-finished = 批量分析结束
analysis-item-start = ▶ { $title }
analysis-item-done = ✓ { $title }（{ $kind }，{ $seconds }s，笔记 { $note }）
analysis-item-failed = ✗ { $title }：{ $error }
analysis-item-synced = → 已推送同步：{ $title }
analysis-item-sync-failed = → 同步失败：{ $title }（{ $error }）
analysis-state-queued = 排队
analysis-state-running = 分析中…
analysis-state-done = 完成
analysis-state-failed = 失败
analysis-state-skipped = 已跳过
analysis-no-default-prompt = 设置里没有可用的分析指令，请先添加
analysis-body-unknown = 未知来源
analysis-done = 《{ $title }》分析完成，已写入子笔记
analysis-failed = 分析失败：{ $error }
analysis-no-selection = 请先选中要分析的文献条目
