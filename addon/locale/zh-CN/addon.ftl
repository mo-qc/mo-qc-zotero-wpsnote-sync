target-wps = WPS 笔记
target-craft = Craft 文档
target-both = WPS 笔记 + Craft 文档
sync-begin = 正在同步到 { $target }…
prefs-title = Zotero → WPS/Craft 笔记同步
menu-submenu-title = 文献笔记
menu-sync-to = 同步现有笔记/批注（{ $target }）
menu-force-sync-to-wpsnote = 忽略增量并重新同步（{ $target }）
menu-pull-remote = 将远端修改取回为 Zotero 子笔记（{ $target }）
pull-remote-unconfigured = 未配置 WPS 或 Craft 连接，请先到设置页完成连接
menu-sync-collection-to-wpsnote = 生成 / 更新文件夹笔记（{ $target }）
menu-force-sync-collection-to-wpsnote = 忽略增量并重新同步文件夹（{ $target }）
menu-sync-history = 笔记档案
autosync-remote-conflict = 检测到 { $target } 端有手改，自动同步已跳过（请手动同步或回流）：{ $title }
autosync-both-conflict = 检测到 Zotero 与远端同时修改，自动同步已跳过以避免覆盖，请手动同步或回流：{ $title }
autosync-deferred-given-up = 自动同步等待其他操作完成超时，条目 { $key } 的本次变更未推送，请手动同步
sync-history-title = 文献笔记档案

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
err-craft-partition-edited = Craft 同步区在上次同步后被修改，已保留原内容。请先核对两端差异。
err-craft-partition-unverified = 此 Craft 文档没有已验证的同步区记录，已停止写入。请勿通过强制同步覆盖旧文档。

history-btn-retry = 重试
history-btn-clear-mapping = 清除映射

menu-analysis-item = 用默认指令分析所选文献并同步
menu-analysis-workbench = AI 分析工作台…
menu-analysis-group = AI 分析
analysis-workbench-title = AI 论文分析
analysis-local-note = 预览本地研读笔记
analysis-local-note-select-one = 请选择一篇论文预览本地研读笔记。
analysis-local-note-created = 已保存 Zotero 研读笔记。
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

error-label-craft-protection = [Craft 写入保护]
advice-craft-protection = 建议：先在 Craft 中核对原文档。检查网络或强制同步不会解除写入保护。

analysis-preview-title = 预览 Zotero 分析子笔记
analysis-approval-binding = 本次批准绑定（仅作用于下列预览内容）
analysis-preview-save = 保存到本地
analysis-preview-sync = 保存并同步
analysis-preview-cancel = 取消

menu-export-copy = 导出副本
menu-export-markdown = 导出 Markdown 副本

analysis-evidence-expired = 证据过期：{ $count } 个来源附件已变更，请重新研读以核对引文。
analysis-file-option = 同时写入 Markdown 文件笔记（{ $directory }）
analysis-file-unavailable = 在 Archive 设置有效的 Markdown 目录后可同时写入文件笔记。
analysis-file-saved = 已写入 Markdown 文件 { $name }
analysis-file-failed = 子笔记已保存，Markdown 文件写入失败：{ $error }

menu-generate-note = 生成 / 更新笔记
menu-preview-note = 写入前预览…
menu-preview-annotations = 批注主角预览…
menu-review-candidates = 审阅候选（{ $n }）
menu-open-in = 打开于…
menu-more = 更多
menu-capability-pending = 候选审阅将在再加工阶段启用
menu-link-unavailable = 当前条目没有可用链接

menu-action-generate = 生成笔记
menu-action-generate-disabled = 请选择一条文献
menu-action-rebuild = 重建笔记
menu-action-rebuild-disabled = 当前条件下不可用
menu-action-preview = 预览笔记
menu-action-preview-disabled = 请选择一条文献
menu-action-workbench = 分析工作台
menu-action-workbench-disabled = 当前条件下不可用
menu-action-followup = 继续追问
menu-action-followup-disabled = 当前条件下不可用
menu-action-freshness = 检查更新
menu-action-freshness-disabled = 当前条件下不可用
menu-action-open-craft = 在 Craft 中打开
menu-action-open-craft-disabled = 当前条目没有可用链接
menu-action-open-wps = 在 WPS 中打开
menu-action-open-wps-disabled = 当前条目没有可用链接
menu-action-open-zotero = 在 Zotero 中打开
menu-action-open-zotero-disabled = 当前条目没有可用链接
menu-action-copy-links = 复制链接
menu-action-copy-links-disabled = 当前条件下不可用
menu-action-pull = 取回远端修改
menu-action-pull-disabled = 当前条件下不可用
menu-action-review-candidates = 审阅候选
menu-action-review-candidates-disabled = 当前条件下不可用
menu-action-four-way-diff = 四向对比
menu-action-four-way-diff-disabled = 当前条件下不可用
menu-action-new-version = 创建版本
menu-action-new-version-disabled = 当前条件下不可用
menu-action-finalize = 定稿
menu-action-finalize-disabled = 当前条件下不可用
menu-action-export = 导出副本
menu-action-export-disabled = 当前条件下不可用
menu-action-capability = 查看能力
menu-action-capability-disabled = 当前条件下不可用

onboarding-title = 欢迎使用文献笔记

onboarding-steps = 1. Zotero 子笔记已就绪。
    2. Craft / WPS 可稍后在插件设置中连接。
    3. 打开只读示例。原文 AI 加工需要 llm-for-zotero。

onboarding-example = 打开示例预览

onboarding-skip = 跳过

onboarding-sample = 未加工 · 这是只读示例，不会保存或同步。

menu-action-sync = 同步笔记
menu-action-sync-disabled = 当前条件下不可用

menu-action-force-sync = 强制同步
menu-action-force-sync-disabled = 当前条件下不可用

menu-action-history = 同步档案
menu-action-history-disabled = 当前条件下不可用

onboarding-connect = 打开设置连接 Craft / WPS

analysis-change-summary = 内容槽变更：+{ $added } 新增 · ~{ $modified } 修改 · −{ $removed } 删除 · 共 { $total } 槽
analysis-change-summary-no-baseline = 共 { $total } 个内容槽 · 无可比较基线

analysis-change-summary-evidence = 结论证据：已核实 { $verified } · 段落级 { $passage } · 保守 { $conservative } · 未核实 { $unverified }

analysis-operation-error = 文献笔记操作未完整完成。请检查能力与连接状态后重试。
analysis-operation-done = 文献笔记操作已完成。

sync-status-target = { $target }：{ $ok } 成功，{ $fail } 失败，{ $partial } 部分完成

analysis-phase-number = 当前阶段：{ $stage } / 8 · { $name }
analysis-phase-failed = 阶段 { $stage } 未完成

analysis-stage-read = 读取
analysis-stage-structure = 结构化
analysis-stage-evidence = 取证
analysis-stage-compose = 成稿
analysis-stage-preview = 预览与批准
analysis-stage-distribute = 分发
analysis-stage-readback = 回读
analysis-stage-review = 审阅

analysis-distribution-partial = 部分完成

analysis-preview-unprocessed = 未加工 · 此预览为只读，不生成新结论，不保存或同步。

analysis-artifact-mineru = 来源：MinerU 解析产物
analysis-artifact-synthetic = 来源：合成论文结构

sync-status-no-writes = 远端写请求 0

menu-capability-report = 能力报告
menu-action-craft-target = 设置此篇 Craft 目标…
menu-action-craft-target-disabled = 选择一篇文献后设置其 Craft 目标
menu-action-craft-target-verify = 验证并继续…
menu-action-craft-target-confirm = 确认改绑此文献
menu-action-craft-target-clear = 解除此篇关联
menu-action-craft-target-cancel = 取消
menu-action-craft-target-current = 当前目标：{ $target }
menu-action-craft-target-input-help = 粘贴 Craft 文档分享链接或 API document ID；将先只读核验，再由你确认是否改绑。
menu-action-craft-target-legacy = 无法唯一验证该文档；请使用 API document ID
menu-action-craft-target-title = 设置单篇 Craft 目标
menu-action-craft-target-none = 未指定
menu-action-craft-target-invalid = 请输入 Craft API document ID 或有效的 Craft 分享链接
menu-action-craft-target-unconfigured = 请先配置 Craft API
menu-action-craft-target-no-title = 无标题
menu-action-craft-target-confirm-title = 确认 Craft 目标
menu-action-craft-target-confirm-body = 将仅把此条目改绑到：{ $title } · { $id }。旧文档保留；尚未同步。
menu-action-craft-target-changed = 文档身份或状态已变化，请重新验证
menu-action-craft-target-bound = 已绑定 { $target }；尚未同步，Craft 正文未修改。
menu-action-craft-target-cleared = 已解除此篇 Craft 目标；远端文档未修改。


candidate-review-title = 审阅同步变更
candidate-review-prompt = 应用前，请为每条候选选择一个处理方式。
candidate-review-incomplete = 请先为每条候选选择一个处理方式。
candidate-review-empty = 没有待处理的回读候选。
candidate-review-capabilities = 再加工能力
candidate-review-unknown = 未知
candidate-review-metadata = 来源：{ $origin } · 修改者：{ $author } · 时间：{ $time }
candidate-review-source = 来源归属
candidate-review-source-placeholder = 选择来源…
candidate-review-origin-craft = Craft AI
candidate-review-origin-wps = WPS AI
candidate-review-origin-manual = 手动修改
candidate-review-origin-zotero = Zotero
candidate-review-origin-agent = Agent
candidate-review-slot = 目标章节
candidate-review-slot-placeholder = 选择目标章节…
candidate-review-decision-adopt = 采纳
candidate-review-decision-keep = 保留当前文本
candidate-review-decision-new-version = 保存为新版本
candidate-review-decision-skip = 跳过
candidate-review-apply = 应用选择

candidate-history-title = 已定稿的历史版本
candidate-history-restore = 将版本 { $version } 恢复为本地草稿
candidate-history-unavailable = 无法恢复：版本与当前草稿不兼容，或草稿已更新。请重新打开审阅窗口。
candidate-history-restored = 已恢复为本地草稿，尚未批准或同步。

candidate-final-preview = 预览当前草稿
candidate-final-local = 仅在 Zotero 本地定稿（不分发）
candidate-final-failed = 无法定稿，请重新打开审阅窗口。

sync-status-unconfirmed = 结果未知：{ $unknown }；未尝试：{ $skipped }。请先只读核对目标，不要直接重试。

sync-status-target-reachable = 只读核查发现 { $n } 个目标可访问，但无法确认写入是否完成。

candidate-method-present = 检测到方法，调用未验证
candidate-method-absent = 未检测到方法

candidate-review-conflict = 未应用决策。请检查所选来源及目标槽位；如果草稿已变化，请重新打开审阅窗口。

candidate-final-distribute = 预览定稿分发
candidate-final-history-retained = 旧版本将保留；当前版本将在 Zotero 本地锁定
candidate-final-new-target = 新建笔记
candidate-final-confirm-distribute = 确认定稿并分发到所列目标
candidate-final-local-locked = Zotero：已锁定定稿版本
candidate-final-result-success = 写入成功
candidate-final-result-failed = 失败
candidate-final-result-unknown = 写入状态未知，请勿盲目重试
candidate-final-result-not-attempted = 未尝试
candidate-final-result-partial = 部分成功

reading-figure-cards = 图表卡
reading-figure-cards-empty = 当前没有图表素材
reading-figure-cards-not-uploaded = 图像仍在本地，尚未上传到目标端
