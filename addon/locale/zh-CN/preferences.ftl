pref-subtitle = 一篇文献，一份活的笔记：成稿 → 加工 → 对齐 → 沉淀
pref-mcpInterfaceType = 接口类型
pref-mcpInterfaceType-cloud =
    .label = 云端 MCP
pref-mcpInterfaceType-local =
    .label = 本地 MCP（Streamable HTTP）
pref-mcpAuth = API Key / Authorization
pref-mcpAuth-help = 云端填 X-API-Key 的值；本地填 Authorization Bearer 或 API_KEY 的值。在此保存后将接管下方的 JSON 配置。
pref-mcpConfigJson = 高级：完整 MCP JSON（可选）
pref-mcpConfigJson-help = 可选：粘贴完整的 MCP JSON 配置，优先于上方简单配置；支持云端（X-API-Key）与本地（Authorization Bearer / API_KEY）两种格式，留空则使用上方配置。
pref-mcpTest = 验证配置
pref-previewRender = 渲染预览
pref-previewSource = 源码
pref-defaultTags = 默认标签
pref-syncConcurrency = 同步并发数
pref-syncConcurrency-help = 批量同步时同时处理的文献数量，建议 1-5；数值过大可能触发 WPS 限流
pref-updateExisting = 更新已存在的笔记
pref-incrementalSync = 启用增量同步（跳过未变更文献）
pref-promptOnConflict = 冲突时提示（文献变更后询问处理方式）
pref-syncInclude-title = 笔记内容
pref-syncIncludeAbstract = 摘要
pref-syncIncludeAttachments = 附件
pref-syncIncludeAnnotations = PDF 批注
pref-syncIncludeTags = 标签
pref-syncIncludeNotes = 文献笔记
pref-autoSyncEnabled = 启用自动同步（按标签）
pref-autoSyncOnModify = 修改时自动同步（元数据/批注变更后 2 秒自动同步）
pref-autoSyncTag = 自动同步标签
pref-autoSyncTag-help = 给条目添加此标签后自动同步到所选目标；开启“修改时自动同步”后，文献元数据或 PDF 批注变更也会触发同步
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
pref-syncTarget-help = 可同时勾选：一次同步会依次推送到所有勾选的目标（WPS 与 Craft 的映射记录互相独立，各自维护增量基准）；全部取消勾选时保底同步到 WPS
pref-craftApiLink = API Link
pref-craftApiLink-help = Craft 桌面端「设置 → API links」生成的链接地址，形如 https://connect.craft.do/links/{linkId}/api/v1
pref-craftApiToken = Bearer Token
pref-craftApiToken-help = 同一 API link 页面展示的访问令牌，仅保存在本机（混淆存储）
pref-craftFolderId = 目标文件夹 ID（可选）
pref-craftFolderId-help = 新文档创建到该文件夹；留空则创建到「未整理」。可在 Craft 中打开文件夹后从 API 返回的 folders 列表获取
pref-craftTest = 测试连接

# 阅读体验
pref-readingPreset = 阅读预设
pref-readingPreset-quick =
    .label = 速览（笔记 + 批注）
pref-readingPreset-full =
    .label = 研读（默认全结构）
pref-readingPreset-archive =
    .label = 归档（摘要前置 + 全量）
pref-readingPreset-help = 控制同步笔记的结构：速览只保留元信息、笔记与批注；研读为默认结构；归档把摘要前置并保留全部区块。仅在「笔记正文模板」留空时生效，WPS 与 Craft 同时生效
pref-colorSemanticMap = 颜色语义映射（JSON，可选）
pref-colorSemanticMap-help = 例如 {"{"}“#7fba00”:“核心结论”,“#ff6666”:“存疑待验证”{"}"}：把 Zotero 标注颜色映射为批注分组标题的语义名；留空则用默认颜色名（绿色/红色…）。解析失败时自动忽略，不影响同步
pref-craftArchiveByTag = 按首标签自动归档到子文件夹
pref-craftArchiveByTag-help = 开启后，新建的 Craft 文档会按条目的第一个标签找/建同名子文件夹并放入（在「目标文件夹」下创建）；已有文档位置不变，归档失败自动回落默认文件夹，不影响同步

# 设置页卡片与标签页标题（按笔记生命周期组织）
pref-card-syncOptions = 写入选项
pref-card-increment = 增量与冲突
pref-card-autoSync = 自动同步
pref-card-changePoll = 远端改动提醒
pref-card-mcpConnection = WPS 连接（MCP）
pref-card-craftConnection = Craft 连接
pref-card-mcpServer = MCP Server（对外出口）
pref-card-reading = 批注与阅读规则
pref-card-template = 模板与预览
pref-tab-draft = 成稿
pref-tab-process = 加工
pref-tab-align = 对齐
pref-tab-export = 沉淀
pref-card-analysis = AI 分析
pref-analysis-help = 这里维护「分析指令」——告诉 AI 该怎么处理论文的 prompt 或 skill。执行时把 MinerU Markdown（取不到再退回 PDF 文本）和指令一起交给 llm-for-zotero 里配置好的模型，产出的 Markdown 会写成一条子笔记并随同步链进入 WPS / Craft。
pref-analysisPromptAdd = 新增分析指令
pref-analysisOpenWorkbench = 打开分析工作台
pref-analysis-shortcut = 右键条目 →「AI 分析此论文」用★默认指令跑单篇；需要批量或临时换指令时用分析工作台。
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
