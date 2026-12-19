pref-subtitle = 配置 WPS 与 Craft 连接、笔记内容、同步规则和本地导出。
pref-mcpInterfaceType = 接口类型
pref-mcpInterfaceType-cloud =
    .label = 云端 MCP
pref-mcpInterfaceType-local =
    .label = 本地 MCP（Streamable HTTP）
pref-mcpConfigJson = MCP JSON 配置
pref-mcpConfigJson-help = 粘贴完整的 MCP JSON 配置，输入后自动保存；自动识别云端（X-API-Key）或本地（Authorization Bearer / API_KEY），无需单独选择接口类型。尚未填写 JSON 时，已保存的旧版本连接仍可使用。
pref-mcpTest = 测试 WPS 连接
pref-previewRender = 渲染预览
pref-previewSource = 源码
pref-defaultTags = 默认标签
pref-syncConcurrency = 同步并发数
pref-syncConcurrency-help = 批量同步时同时处理的文献数量，建议 1-5；数值过大可能触发 WPS 限流
pref-updateExisting = 更新已映射的 WPS/Craft 文档
pref-incrementalSync = 启用增量同步（跳过未变更文献）
pref-promptOnConflict = 文献和远端内容都变化时提示
pref-syncInclude-title = 同步哪些内容
pref-syncIncludeAbstract = 摘要
pref-syncIncludeAttachments = 附件
pref-syncIncludeAnnotations = PDF 批注
pref-syncIncludeTags = 标签
pref-syncIncludeNotes = 文献笔记
pref-autoSyncEnabled = 启用自动同步（按标签）
pref-autoSyncOnModify = 条目变更时自动同步（文献信息、子笔记或 PDF 批注变更后约 2 秒触发；远端内容有独立改动时会跳过并提示）
pref-autoSyncTag = 自动同步标签
pref-autoSyncTag-help = 给文献条目添加此标签后自动同步到所选目标；开启“条目变更时自动同步”后，文献信息、子笔记或 PDF 批注变更也会触发同步。自动同步受上方文献库范围限制
pref-autoSyncLibraries = 同步的文献库
pref-autoSyncLibraries-help = 只有勾选的文献库会参与自动同步；订阅默认不同步，勾选后才会同步。取消勾选任意库即写入你的选择
pref-titleTemplate = 笔记标题模板
pref-titlePreview = 标题预览
pref-bodyTemplate = 笔记正文模板（留空使用默认）
pref-bodyPreview = 正文预览（实时）
pref-bodyTemplate-help = 语法：双大括号变量会转义输出，三重大括号原样输出 XML；可用 if/else、each 控制结构。常用变量：title、authors、yearOrDate、publicationTitle、itemType、DOI、url、citeKey、itemKey、abstractParagraph、doiLink、urlLink、hasAnnotations、annotationGroupsByColor、hasNotes、contentParagraph、hasTags。
pref-changePollEnabled = 启用远端改动轮询提醒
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
pref-syncTarget-wps = WPS 笔记
pref-syncTarget-craft = Craft 文档
pref-syncTarget-help = 可同时勾选 WPS 和 Craft；都不勾选时仅同步到 WPS。
pref-craftApiLink = API Link
pref-craftApiLink-help = Craft 桌面端「设置 → API links」生成的链接地址，形如 https://connect.craft.do/links/{linkId}/api/v1
pref-craftApiToken = Bearer Token
pref-craftApiToken-help = 同一 API link 页面展示的访问令牌，仅保存在本机（混淆存储）
pref-craftFolderId = 目标文件夹 ID（可选）
pref-craftFolderId-help = 新文档创建到该文件夹；留空则创建到「未整理」。可在 Craft 中打开文件夹后从 API 返回的 folders 列表获取
pref-craftTest = 测试 Craft 连接

# 阅读体验
pref-readingPreset = 正文样式
pref-readingPreset-quick =
    .label = 速览（笔记与批注）
pref-readingPreset-full =
    .label = 完整（笔记在批注前）
pref-readingPreset-archive =
    .label = 归档（批注在笔记前）
pref-readingPreset-help = WPS 的「笔记正文模板」留空时使用此样式。Craft 启用专用模板时优先使用专用模板；选择内置正文模板时按所选模板生成；正文模板留空时使用此样式。已有已批准的研读正文时，优先使用研读正文。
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
pref-card-mcpConnection = WPS 连接（MCP）
pref-card-craftConnection = Craft 连接
pref-card-mcpServer = MCP Server（对外出口）
pref-card-reading = 默认正文样式
pref-card-contentAdvanced = 给批注颜色起分组名（可选）
pref-card-template = 自定义标题与正文（可选）
pref-card-craftTemplate = Craft 专用模板（可选）
pref-card-palette = 高级：研读排版配色
pref-tab-draft = 笔记内容
pref-tab-process = 连接
pref-tab-align = 同步策略
pref-tab-export = 导出与访问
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

pref-ui-close-title = 未保存的研读设置

pref-ui-close-invalid = 草稿有无效设置，不能保存。可以返回修正，或放弃改动并关闭。

pref-ui-close-message = 关闭前保存研读设置的修改？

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
