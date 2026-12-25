pref-subtitle = 将 Zotero 文献、批注和笔记同步到 Craft 或 WPS。
pref-mcpInterfaceType = 接口类型
pref-mcpInterfaceType-cloud =
    .label = 云端 MCP
pref-mcpInterfaceType-local =
    .label = 本地 MCP（Streamable HTTP）
pref-mcpConfigJson = WPS 连接配置（JSON）
pref-mcpConfigJson-help = 将 WPS 提供的完整 MCP 配置粘贴到这里，再点「测试 WPS 连接」。已有旧版连接时可留空。
pref-mcpTest = 测试 WPS 连接
pref-previewRender = 渲染预览
pref-previewSource = 源码
pref-defaultTags = 默认标签
pref-syncConcurrency = 同步并发数
pref-syncConcurrency-help = 批量同步时同时处理的文献数量，建议 1-5；数值过大可能触发 WPS 限流
pref-updateExisting = 更新已关联文档
pref-incrementalSync = 跳过内容未变更的条目
pref-promptOnConflict = 文献和远端内容都变化时提示
pref-syncInclude-title = 同步哪些内容
pref-syncIncludeAbstract = 摘要
pref-syncIncludeAttachments = 附件链接
pref-syncIncludeAnnotations = PDF 批注
pref-syncIncludeTags = 标签
pref-syncIncludeNotes = 已有子笔记
pref-autoSyncEnabled = 开启后台同步
pref-autoSyncOnModify = 编辑文献、子笔记或 PDF 批注后自动同步
pref-autoSyncTag = 自动同步标签
pref-autoSyncTag-help = 文献带有这个标签时，添加或修改文献会触发同步。只想按编辑触发时可以留空。
pref-autoSyncLibraries = 同步的文献库
pref-autoSyncLibraries-help = 只有勾选的文献库会参与自动同步；订阅默认不同步，勾选后才会同步。取消勾选任意库即写入你的选择
pref-titleTemplate = 笔记标题模板
pref-titlePreview = 标题预览
pref-bodyTemplate = 笔记正文模板（留空使用默认）
pref-bodyPreview = 正文预览（实时）
pref-bodyTemplate-help = 语法：双大括号变量会转义输出，三重大括号原样输出 XML；可用 if/else、each 控制结构。常用变量：title、authors、yearOrDate、publicationTitle、itemType、DOI、url、citeKey、itemKey、abstractParagraph、doiLink、urlLink、hasAnnotations、annotationGroupsByColor、hasNotes、contentParagraph、hasTags。
pref-changePollEnabled = 提醒我 Craft 或 WPS 端的改动
pref-changePollInterval = 轮询间隔（分钟）
pref-changePoll-help = 定期检查已同步笔记在 WPS/Craft 端是否被修改，发现改动时弹窗提醒，由你决定是否拉取回 Zotero；不会自动覆盖任何一边
pref-help = Build { $version }

# MCP Server（对外接口）
pref-mcpServerWriteEnabled = 允许外部 MCP 客户端写操作（同步 / 回流）
pref-mcpServerToken = 访问令牌（写操作必填）
pref-mcpServerToken-placeholder =
    .placeholder = 只读可留空；启用写操作前请先生成
pref-mcpServerToken-generate = 生成随机令牌
pref-mcpServer-help = 插件在本机 127.0.0.1:23119 提供 MCP 端点 /wpsnote/mcp，供 Claude、llm-for-zotero 等外部 AI 客户端读取同步状态或触发同步。写操作默认关闭；开启写操作必须同时设置访问令牌，否则写工具不会出现也无法调用。客户端需在请求头携带 Authorization: Bearer <令牌> 或 X-API-Key。

# 同步目标与 Craft 连接
pref-syncTarget = 同步目标
pref-syncTarget-wps = 同步到 WPS 笔记
pref-syncTarget-craft = 同步到 Craft
pref-syncTarget-help = 同步将使用已启用的目标。
pref-craftApiLink = Craft API 链接
pref-craftApiLink-help = Craft 桌面端「设置 → API links」生成的链接地址，形如 https://connect.craft.do/links/{linkId}/api/v1
pref-craftApiToken = 访问令牌
pref-craftApiToken-help = 同一 API link 页面展示的访问令牌，仅保存在本机（混淆存储）
pref-craftFolderId = 文件夹 ID
pref-craftFolderId-help = 这个文件夹用于存放新建的独立文档。启用文献索引时，正文写入索引行详情页。
pref-craftTest = 测试 Craft 连接

# 阅读体验
pref-readingPreset = 正文样式
pref-readingPreset-quick =
    .label = 速览（笔记与批注）
pref-readingPreset-full =
    .label = 完整（笔记在批注前）
pref-readingPreset-archive =
    .label = 归档（批注在笔记前）
pref-readingPreset-help = 三个阅读版式仅调整章节顺序。自动选择会优先使用已保存的自定义模板。
pref-colorSemanticMap = 批注颜色分组名
pref-colorSemanticMap-help = 为颜色输入分组名，例如「核心结论」「待核实」；留空恢复默认颜色名。修改会自动保存，只改变按颜色分组时的标题，不改变 Zotero 批注颜色。正文模板需使用按颜色分组，才能看到这些名称。
pref-color-group-name = { $color }的分组名
pref-color-map-invalid = 已有配置无法解析，未覆盖原配置。请点击「恢复默认颜色名」后重新设置。
pref-color-map-reset = 恢复默认颜色名
pref-color-yellow = 黄色
pref-color-red = 红色
pref-color-green = 绿色
pref-color-blue = 蓝色
pref-color-purple = 紫色
pref-color-pink = 粉色
pref-color-orange = 橙色
pref-color-gray = 灰色
pref-color-map-saved = 已自动保存
pref-craftArchiveByTag = 按首标签自动归档到子文件夹
pref-craftArchiveByTag-help = 开启后，新建的 Craft 文档会按条目的第一个标签找/建同名子文件夹并放入（在「目标文件夹」下创建）；已有文档位置不变，归档失败自动回落默认文件夹，不影响同步

# 设置页卡片与标签页标题（按笔记生命周期组织）
pref-card-syncOptions = Craft 目标文件夹与标签
pref-card-sections = AI 研读生成（可选）
pref-card-markdown = Markdown 导出
pref-card-syncAdvanced = 高级：并发、远端变更与再加工
pref-card-increment = 写入与冲突
pref-card-autoSync = 自动同步
pref-card-changePoll = 取回与远端改动提醒
pref-card-mcpConnection = WPS 笔记
pref-card-craftConnection = Craft
pref-card-mcpServer = 外部工具访问（本地 MCP）
pref-card-reading = 默认正文样式
pref-card-contentAdvanced = 给批注颜色起分组名（可选）
pref-card-template = 自定义标题与正文（可选）
pref-card-craftTemplate = Craft 专用模板（可选）
pref-card-palette = 高级：研读排版配色
pref-tab-draft = 笔记排版
pref-tab-process = 同步目标
pref-tab-align = 自动同步与提醒
pref-tab-export = 导出与高级
pref-card-analysis = 管理 AI 分析指令（可选）
pref-research-help = 本组设置只影响右键菜单「文献笔记 → 生成 / 更新笔记」，不影响普通同步。修改后请使用顶部「应用研读设置」或「放弃未应用的改动」。
pref-analysis-help = 这里维护「分析指令」——告诉 AI 该怎么处理论文的 prompt 或 skill。执行时把 MinerU Markdown（取不到再退回 PDF 文本）和指令一起交给 llm-for-zotero 里配置好的模型，产出的 Markdown 会写成一条子笔记并随同步链进入 WPS / Craft。
pref-analysisPromptAdd = 新增分析指令
pref-analysis-shortcut = 选中文献后，从右键菜单「文献笔记 → 生成 / 更新笔记」打开生成流程。
pref-prompt-edit = 编辑
pref-prompt-delete = 删除
pref-prompt-set-default = 设为默认
pref-prompt-save = 保存
pref-prompt-cancel = 取消
pref-prompt-empty = 还没有分析指令，点「新增分析指令」添加一条。
pref-prompt-name-placeholder = 指令名称，如「论文写作方法拆解」
pref-prompt-content-placeholder = 告诉 AI 怎么处理这篇论文…可用 { $placeholders } 占位
pref-prompt-mode-single = 单轮（直接调用模型）
pref-prompt-mode-agent = Agent（llm-for-zotero 逐步处理）

pref-craft-markdown-preview = Craft 正文预览（Markdown，不含同步尾注）

pref-markdown-directory = Markdown 导出目录（绝对路径）

pref-markdown-nickname = 目录昵称
pref-markdown-subdirectory = 默认子目录（相对路径）
pref-markdown-test = 测试写入权限
pref-markdown-test-ok = 导出目录可写。

pref-markdown-images = 图片目录（相对于 Markdown 文件）

pref-pko-draft-mode = AI 处理方式
pref-pko-draft-mode-enhanced = Agent 分步处理
    .label = Agent 分步处理
pref-pko-draft-mode-skeleton = 只看原文骨架（不生成结论）
    .label = 只看原文骨架（不生成结论）
pref-pko-draft-mode-direct = 单轮模型分析
    .label = 单轮模型分析
pref-pko-section-default = 只读预览显示范围
pref-pko-section-default-all = 全部章节
    .label = 全部章节
pref-pko-section-default-evidence-only = 仅证据章节
    .label = 仅证据章节
pref-pko-craft-layout-enabled = 启用 Craft 排版
    .tooltiptext = 控制 Craft 的研读版式设置。
pref-pko-craft-subpage-threshold = Craft 子页阈值
pref-pko-wps-layout-enabled = 启用 WPS 排版
    .tooltiptext = 控制 WPS 的研读版式设置。
pref-pko-reauthor-poll-seconds = 回吸轮询秒数（0 为关闭）
pref-pko-reauthor-auto-adopt = 自动采纳（恒关）
    .tooltiptext = 回吸内容需要人工审阅后才能采纳。
pref-pko-finalize-requires-confirm = 定稿需二次确认
    .tooltiptext = 控制定稿时是否要求额外确认。
pref-pko-candidate-retention-days = 候选保留天数（0 为永久）

pref-cap-host-heading = 连接与宿主诊断
pref-cap-agent-ready = 🟢 llm-for-zotero：已检测到 Agent 接口
pref-cap-agent-degraded = 🟡 llm-for-zotero：Agent 接口不可用。骨架未加工，不产生新结论；原有笔记仍可排版。
pref-cap-bn-ready = 🟢 Better Notes：编辑器接口就绪
pref-cap-bn-degraded = 🟡 Better Notes：编辑器接口未就绪；仍可使用 Zotero 原生笔记。

pref-cap-directory-label = 目录：
pref-cap-wps-label = WPS 笔记：
pref-cap-craft-label = Craft：
pref-cap-untested = 🟡 尚未验证
pref-cap-checking = 🟡 正在验证
pref-cap-verified = 🟢 测试通过
pref-cap-failed = 🔴 测试失败
pref-cap-directory-failed = 目录写入测试失败；不影响 Zotero 笔记与同步。

pref-cap-mineru-unknown = 🟡 MinerU：当前所选条目没有已验证的 PKO 缓存。
pref-cap-mineru-cached = 🟢 MinerU 缓存：{ $sections } 节，{ $figures } 张图。
pref-cap-mineru-synthetic = 🟡 MinerU：缓存使用合成结构，不提供高保真图表或公式。
pref-cap-zotero-note = 遇到连接或宿主异常时，可在此查看诊断状态。Zotero 子笔记的本地保存支持自保存事件标记。
pref-cap-runtime = 🟡 运行时：宿主权限档和上下文窗口未报告。插件分发仍需要批准凭证。

pref-ui-notifications = 通知设置
pref-ui-quiet-mode = 全屏阅读、编辑笔记或预览时暂停后台提醒
    .tooltiptext = 阅读全屏、编辑笔记或打开预览时，暂缓后台变更提醒。

pref-ui-change-summary =
    .label = 显示批准前的变更摘要
    .tooltiptext = 决定批准前是否折叠详细变更信息。

pref-ui-reset-notifications = 恢复通知组默认

pref-ui-reset-pko-group = 恢复本组研读设置默认值

pref-ui-apply = 应用研读设置
pref-ui-discard = 放弃未应用的改动
pref-ui-draft-invalid = 请修正无效的设置值

pref-ui-draft-preview = 设置预览：{ $mode } · { $sections } · 启用排版：{ $layout }

pref-ui-sample-title = 实时正文示例（只读）

pref-ui-sample-extract = 摘录
    示例：研究对比了两种阅读策略的记忆效果。

pref-ui-sample-evidence = 证据台账
    示例：间隔复习组在延后测验中的表现更好。

pref-ui-sample-unprocessed = 未加工 · 骨架视图不产生新结论

pref-ui-close-title = 索引设置尚未保存

pref-ui-close-invalid = 草稿有无效设置，不能保存。可以返回修正，或放弃改动并关闭。

pref-ui-close-message = 关闭前保存文献索引设置？

pref-ui-close-save = 保存并关闭

pref-ui-close-edit = 返回修正

pref-craft-probe-document = 已知空白测试文档 ID（可选，仅用于本次只读验证）
pref-craft-probe-connected = Craft 已连接。
pref-craft-probe-partial = Craft 部分可用：块接口缺少 id 或 markdown，不能用这次探测确认块字段。
pref-craft-probe-blocked = Craft 网关未放行；请检查 API 连接的访问授权后重新验证。
pref-craft-probe-token-invalid = Craft 凭据无效；请重新填写 token。
pref-craft-probe-rate-limited = Craft 请求受限；请稍后重试。
pref-craft-probe-unreachable = 无法连接 Craft；请检查 API 端点和网络。

pref-setting-help-section-text = 仅控制不可保存的只读预览显示全部章节还是仅证据章节，不裁剪同步内容或可保存正文。原文骨架和批注优先预览不受此设置影响。
pref-setting-help-section =
    .title = 仅控制不可保存的只读预览显示全部章节还是仅证据章节，不裁剪同步内容或可保存正文。原文骨架和批注优先预览不受此设置影响。

pref-setting-help-mode-text = Agent 分步处理依赖 llm-for-zotero；接口不可用时退回只读原文骨架。单轮模型分析只调用模型一次。只看原文骨架不生成新结论，也不保存正文。
pref-setting-help-mode =
    .title = Agent 分步处理依赖 llm-for-zotero；接口不可用时退回只读原文骨架。单轮模型分析只调用模型一次。只看原文骨架不生成新结论，也不保存正文。

pref-setting-help-summary-text = 决定批准前是否折叠详细变更信息。

pref-setting-help-wps-layout-text = 控制 WPS 的研读版式设置。 随三端原生排版启用；当前仅保存设置。

pref-setting-help-craft-layout-text = 控制 Craft 的研读版式设置。 随三端原生排版启用；当前仅保存设置。

pref-setting-help-subpage-text = 设置 Craft 研读内容拆分子页的块数阈值，范围为 50–1000。 随三端原生排版启用；当前仅保存设置。
pref-setting-help-subpage =
    .title = 设置 Craft 研读内容拆分子页的块数阈值，范围为 50–1000。

pref-setting-help-quiet-text = 阅读全屏、编辑笔记或打开预览时，暂缓后台变更提醒。

pref-setting-help-retention-text = 设置回吸候选保留天数。 随再加工功能启用；当前仅保存设置。
pref-setting-help-retention =
    .title = 设置回吸候选保留天数。

pref-setting-help-finalize-text = 控制定稿时是否要求额外确认。 随再加工功能启用；当前仅保存设置。

pref-setting-help-poll-text = 设置回吸轮询频率，单位为秒；0 表示关闭。 随再加工功能启用；当前仅保存设置。
pref-setting-help-poll =
    .title = 设置回吸轮询频率，单位为秒；0 表示关闭。

pref-setting-help-adopt-text = 回吸内容需要人工审阅后才能采纳。

pref-ui-draft-options = 笔记内容、模板与分析指令
pref-ui-align-options = WPS 与 Craft 排版
pref-ui-export-options = MCP Server（外部接口）
pref-ui-save-scope = 连接、路径和普通偏好自动保存。带脏标记的研读与同步暂存项通过顶部「应用」或「放弃」统一应用或撤销。Craft 模板及其开关在编辑器内单独保存。

pref-craft-palette = 研读排版色板（JSON）
pref-craft-palette-help = 仅用于研读排版配色，不用于批注颜色分组名称。留空使用默认色板。每组必须同时提供 color 和 colorDark，均为六位十六进制颜色；无效输入不会保存。

pref-flow-tabs =
    .aria-label = 笔记同步设置
pref-flow-start = 开始同步
pref-flow-start-help = 启用一个目标，填写连接并测试。然后在 Zotero 选中文献或笔记，右键选择「笔记同步 → 同步到…」。常规设置即时保存。
pref-flow-history = 打开同步记录
pref-flow-filing = Craft 归档位置
pref-flow-load-folders = 读取 Craft 文件夹
pref-flow-default-folder = 未整理（默认）
pref-flow-saved-folder = 当前保存的文件夹
pref-flow-folder-error = 读取文件夹失败，请测试 Craft 连接后重试。
pref-flow-index = Craft 文献索引（可选）
pref-flow-index-help = 用 Zotero 字段设计 Collection。启用后，同步正文写入每一行的详情页。
pref-flow-index-toggle-help = 选择 Collection，匹配 Zotero 标识字段，然后点「保存索引设置」。在 Craft 表格里打开对应行即可阅读正文。
pref-flow-index-save = 保存索引设置
pref-flow-index-unsaved = 有未保存的索引设置。
pref-flow-index-current = 当前索引设置已保存。
pref-flow-content-help = 这些选项控制文献同步时随条目带走的内容。单独选中的 Zotero 笔记会同步自己的正文。
pref-flow-auto-help = 平时可用右键手动同步。开启后台同步后，请选择允许自动发送的文献库。
pref-flow-write-help = 默认沿用已关联的文档，并跳过未改动的正文。关闭「更新已关联文档」可请求新建副本。
pref-flow-tags-help = 这些标签会添加到同步后的 WPS 笔记，多个标签用逗号隔开。
pref-flow-off = 未启用
pref-flow-configured = 已填写连接
pref-flow-missing = 需要配置连接

pref-flow-preview = 同步正文预览
pref-flow-preview-help = 这里展示通用模板生成的内容。Craft 专用模板在下方单独预览。
pref-flow-preview-refresh = 用所选条目预览

pref-flow-index-incomplete = 请选择 Collection，并指定一个用来匹配 Zotero 条目的文本字段。

craft-row-pending-document = 此前的独立文档同步还待核对。请先处理这次写入，再切换到索引行。
craft-row-review-changed = Craft 目标或索引字段已变更，请检查设置后重新同步。
craft-row-unavailable = 无法核实 Craft 索引行，正文尚未同步。

pref-index-tab = Craft 索引
pref-index-open = Craft 索引设置
pref-index-heading = Craft 文献索引
pref-index-design = 列与顺序
pref-index-existing = 使用现有索引
pref-index-name = 索引名称
pref-index-title-label = 首列名称
pref-index-title-column = 文献标题
pref-index-default-name = Zotero 文献库
pref-index-source = Zotero 字段
pref-index-column = Craft 列名
pref-index-add-label =
    .aria-label = 添加要同步的字段
pref-index-add-field = ＋ 添加字段
pref-index-preview = 列预览
pref-index-preview-label =
    .aria-label = 索引列预览
pref-index-destination = 存放索引的 Craft 文档
pref-index-pick-destination = 选择一个文档
pref-index-load-documents = 读取文档
pref-index-publish = 创建并启用索引
pref-index-recover = 核对上次创建
pref-index-import = 导入模板
pref-index-export = 导出模板
pref-index-active = 已有索引正在使用
pref-index-inactive = 索引未启用
pref-index-loading = 正在读取 Craft 文档…
pref-index-no-documents = 当前连接没有可用文档。请先在 Craft 准备一个存放索引的文档。
pref-index-publishing = 正在创建索引并核对列…
pref-index-verifying = 正在核对上次的创建结果…
pref-index-published = 索引已创建并启用。接下来的 Craft 同步会写入对应行的详情页。
pref-index-pending = 上次创建待核对。确认 Craft 中的索引后，可用「核对上次创建」恢复。
pref-index-rejected = Craft 拒绝创建。请核对目标文档和连接权限。
pref-index-read-failed = 无法读取或核对目标。请检查 Craft 连接和目标文档。
pref-index-invalid = 请补齐索引名称和列名，并为每列使用不同的名称。
pref-index-needs-connection = 先到「同步目标」填写 Craft 连接。
pref-index-needs-destination = 选择 Craft 文档后即可创建并启用索引。
pref-index-imported = 模板已导入草稿。
pref-index-exported = 模板文件已保存。
pref-index-file-failed = 无法处理此模板文件。请检查文件格式或写入权限。
pref-index-field-identity = Zotero 标识
pref-index-field-authors = 作者
pref-index-field-year = 年份
pref-index-field-publication = 出版物
pref-index-field-doi = DOI
pref-index-field-source = 来源链接
pref-index-field-tags = 标签
pref-index-field-detail = 详情页链接
pref-index-field-status = 阅读状态
pref-index-column-label = { $name }的 Craft 列名
pref-index-move-up = 向上移动
pref-index-move-down = 向下移动
pref-index-remove-field = 移除{ $name }
pref-index-column-compatibility = 纯中文列名会附英文短名，以便 Craft 为该列生成可同步的键。
pref-index-reset-pending = 解除待核对
pref-index-reset-confirm = 先在 Craft 检查目标文档。这将解除本机关联核对记录，已创建的索引仍留在 Craft。

pref-wps-connection-source = 连接方式
pref-wps-connection-official = WPS 笔记云端
pref-wps-connection-custom = 自定义 MCP（JSON）
pref-wps-access-key = 访问凭证
pref-wps-access-help = 填入 WPS 笔记连接页生成的访问凭证，再测试连接。
pref-wps-key-required = 请填写 WPS 笔记访问凭证。
pref-wps-read-verified = 已连接，能读取笔记列表。
pref-wps-access-denied = WPS 拒绝访问，请核对凭证与权限。

pref-reading-workspace = 阅读版式
pref-reading-auto =
    .label = 自动选择
pref-reading-reader = 笔记优先
pref-reading-overview = 摘要优先
pref-reading-evidence = 批注优先
pref-reading-format-craft = Craft 版式预览 · 原生标题、引用、表格和图注
pref-reading-format-wps = WPS 版式预览 · 原生标题、引用和表格，图注以斜体段落显示
pref-template-workspace = 阅读排版
pref-template-active-visual = 当前同步使用已保存的排版
pref-template-active-legacy = 当前同步使用旧版排版
pref-template-sections = 正文章节 · 按显示顺序
pref-template-notes = Zotero 子笔记
pref-template-abstract = 摘要
pref-template-annotations = 批注与摘录
pref-template-attachments = 附件链接
pref-template-tags = 标签
pref-template-up = 上移{ $section }
pref-template-down = 下移{ $section }
pref-template-legacy-help = 正在沿用之前保存的排版。可以在右侧预览旧模板，或切换到可视化模板统一编辑。
pref-template-legacy-targets = 使用旧版排版的目标 · { $targets }
pref-template-use-visual = 编辑可视化模板
pref-template-use-legacy = 切回旧版模板
pref-template-target =
    .aria-label = 编辑哪一端的排版
pref-template-example = 查看示例
pref-template-selected = 用所选条目预览
pref-template-no-selection = 请先在 Zotero 主窗口选择一篇文献或笔记。
pref-template-save = 保存模板
pref-template-draft = 正在预览草稿。保存后应用于下次同步。
pref-template-applies = 适用于 Craft 和 WPS 的下次同步
pref-template-panel =
    .title = 勾选要同步的内容，用上下箭头调整正文章节顺序。
pref-template-sample = 示例文献
pref-index-field-date-added = 入库日期
pref-index-field-publication-type = 文献类型
pref-index-suggest = 按列名补全映射
pref-index-native-help = 将文献信息填入行详情页顶部的原生属性。映射到多选标签时，同步会添加缺少的标签选项。
pref-index-schema-loaded = 已读取 { $count } 个属性。可以按列名补全映射，然后应用设置。
pref-index-suggest-result = 已补全 { $count } 项映射。核对后点「应用设置」。
pref-template-styling = 排版细节
pref-template-meta = 正文文献头
pref-template-meta-native = 自动 · 优先 Craft 基础信息
pref-template-inline = 正文简明文献头
pref-template-card = 信息卡
pref-template-callout = 提示块
pref-template-quote = 引用块
pref-template-plain = 普通段落
pref-template-abstract-style = 摘要样式
pref-template-annotation-style = 批注样式
pref-template-separators = 章节分隔
pref-template-headings = 仅章节标题
pref-template-dividers = 标题与分隔线
pref-template-native-properties = Craft 行详情 · 基础信息
pref-template-index-help = 按文献索引字段映射显示。
pref-template-sample-item-type = 期刊文章
pref-index-create-heading = 新建索引
pref-index-location = 同步到哪个索引
pref-index-discover = 查找 Craft 索引
pref-index-pick-existing = 选择一个索引
pref-index-properties-heading = 行详情的基础信息
pref-index-match-properties = 读取并匹配字段
pref-index-match-result = 已匹配 { $count } 项。可手动调整，核对后点「保存索引设置」。
pref-index-list-ready = 找到 { $count } 个索引。选择目标后读取并匹配字段。
pref-index-list-empty = 当前 Craft 连接没有可用索引。
pref-template-starting-styles =
    .aria-label = 常用阅读版式
pref-template-saved-preview = 查看同步版
pref-template-edit-preview = 回到编辑预览
pref-template-comparing = 正在查看当前同步版。
pref-template-upgrade-draft = 下方是新排版预览，启用后才用于同步。
pref-template-enable = 启用此排版
pref-template-restore = 撤下此端专用排版
pref-template-restore-confirm = 此端将恢复沿用之前的排版。另一端的设置不受影响。
pref-template-craft-disabled = Craft 同步未启用 · 仅预览
pref-template-wps-disabled = WPS 同步未启用 · 仅预览
pref-template-craft-row = 正文写入索引行的详情页
pref-template-index-incomplete = 文献索引还需要选择目标并匹配 Zotero 标识
pref-template-craft-page = 正文写入 Craft 独立文档
pref-template-wps-note = 正文写入 WPS 笔记
pref-template-open-index = 设置 Craft 基础信息
pref-template-unmapped-properties = 作者、年份等字段尚未匹配。
pref-template-active-default = 当前同步使用默认排版
pref-template-target-active = 当前同步使用 { $target } 专用排版
pref-template-target-shared = { $target } 当前沿用上个版本保存的共用排版
pref-template-target-legacy = { $target } 当前使用旧版排版
pref-template-target-default = { $target } 当前使用默认排版
pref-template-target-proposal = 这里预览 { $target } 的独立排版。启用后用于下次同步。
pref-template-target-dirty = { $target } 有未保存的排版修改。
pref-template-target-applies = 此排版用于下次同步到 { $target }。
pref-template-target-save = 保存 { $target } 排版
pref-template-target-enable = 启用 { $target } 排版
pref-template-annotation-pages = 按页归组 · 引用
pref-template-annotation-color = 随 Zotero 颜色 · 卡片
pref-template-note-headings = 子笔记标题层级
pref-template-note-original = 保留原标题级别
pref-template-note-nested = 按子笔记分层
pref-template-links = 原文入口
pref-template-links-footer = 文末来源区
pref-template-links-top = 页首快捷入口
pref-template-show-markdown = 查看 Markdown
pref-template-show-xml = 查看语义 XML
pref-template-show-render = 返回排版预览
pref-paper-include = 同步文献原文
pref-paper-none = 未找到可读取的 Markdown 原文。
pref-paper-preview-select = 请在 Zotero 主窗口选中一篇文献。
pref-paper-preview-count = 原文配图 { $images } 张，缺失 { $missing } 张
pref-paper-preview-heading = 预览文献原文与配图
pref-paper-manual = 选择文献原文并同步
pref-paper-remove = 移除同步的原文章节
pref-paper-picker-help = 选择原文来源，或在这次同步中移除原文章节。选择将用于该目标之后的同步。
pref-paper-sync-result = { $target } 原文已同步 { $papers } 篇，配图 { $images } 张
pref-template-mode-read = 查看预览
pref-template-mode-edit = 编辑排版
pref-template-edit-details = 文献头、分隔与来源
pref-template-outline = 跳到章节
pref-template-contents = 本篇目录
pref-template-close-editor = 收起编辑
