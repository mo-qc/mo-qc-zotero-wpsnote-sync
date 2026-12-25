# 项目架构与代码审查

Zotero 提供源笔记、文献元数据和批注。同步器负责渲染传输、关联、回流与冲突保护。LLM for Zotero 负责原文加工和提示词。

## 仓库边界

| 目录或文件                                     | 维护职责                                                      |
| ---------------------------------------------- | ------------------------------------------------------------- |
| `addon/`                                       | Zotero 扩展清单、bootstrap、默认偏好、设置页和双语资源        |
| `src/`                                         | TypeScript 运行时代码。向导、菜单和偏好设置的宿主绑定也在这里 |
| `typings/`                                     | 全局声明、偏好键及本地化类型                                  |
| `test/`                                        | 客户端模拟、同步状态和数据契约回归。UI 测试集中在 `test/ui/`  |
| `scripts/`、`.github/workflows/`               | 版本、设置页密度、契约、构建和发布                            |
| `README.md`、`doc/`、`docs/`                   | 使用、交接、历史记录和功能设计                                |
| `.scaffold/`、`node_modules/`、`*.tsbuildinfo` | 本地生成物或依赖，由 Git 忽略                                 |

从 `src/index.ts` 做相对导入和再导出的静态扫描，覆盖了 `src/` 下全部 112 个 TypeScript 文件。扫描包含类型依赖，能用于排除显然无入口的整文件，无法证明每个导出或条件分支仍有人使用。

## 运行路径与开发导航

| 层级        | 入口                                                                                                                                                                                                                    | 关键职责                                                           |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 加载与关闭  | [bootstrap.js](../addon/bootstrap.js)、[index.ts](../src/index.ts)、[hooks.ts](../src/hooks.ts)                                                                                                                         | 注册 Zotero 实例和窗口、初始化映射、挂载通知和定时器、关停与持久化 |
| 用户操作    | [ui/menu.ts](../src/modules/ui/menu.ts)、[ui/dispatcher.ts](../src/modules/ui/dispatcher.ts)、[ui/sync.ts](../src/modules/ui/sync.ts)                                                                                   | 选择条目或集合、启动任务、显示预览、进度、取消及结果               |
| 设置        | [preferences.xhtml](../addon/content/preferences.xhtml)、[preferenceScript.ts](../src/modules/preferenceScript.ts)、[connectionSettings.ts](../src/modules/ui/connectionSettings.ts)、[prefs.ts](../src/utils/prefs.ts) | 设置页装配、连接测试、偏好读写与迁移                               |
| 同步编排    | [syncEngine.ts](../src/modules/syncEngine.ts)、[syncTypes.ts](../src/modules/syncTypes.ts)、[results.ts](../src/modules/sync/results.ts)                                                                                | 批次并发、条目互斥、逐目标调度、结果归一                           |
| Zotero 内容 | [zoteroItem.ts](../src/modules/zoteroItem.ts)、[extractOptions.ts](../src/utils/extractOptions.ts)                                                                                                                      | 元数据、批注、子笔记、附件路径和个人库／群组库回链                 |
| 普通渲染    | [template.ts](../src/utils/template.ts)、[xmlBuilder.ts](../src/utils/xmlBuilder.ts)、[craftLayout.ts](../src/utils/craftLayout.ts)                                                                                     | 将 Zotero 数据转成模板 XML 或 Craft Markdown                       |
| Craft       | [craftSync.ts](../src/modules/craftSync.ts)、[craftClient.ts](../src/modules/craftClient.ts)、[sync/](../src/modules/sync/)                                                                                             | 条目推送、HTTP、分区写入、恢复记录和回读                           |
| WPS         | [wpsWriter.ts](../src/modules/sync/wpsWriter.ts)、[wpsDestination.ts](../src/modules/sync/wpsDestination.ts)、[wpsMcpClient.ts](../src/modules/wpsMcpClient.ts)                                                         | 条目推送、旧关联与可见性、MCP 协议                                 |
| 持久状态    | [syncMapping.ts](../src/modules/syncMapping.ts)、[mappingStore.ts](../src/utils/mappingStore.ts)、[changePoller.ts](../src/modules/changePoller.ts)                                                                     | 关联、已经验证过的同步基准、落盘恢复和轮询                         |
| 辅助入口    | [pull.ts](../src/modules/ui/pull.ts)、[exportSuite.ts](../src/modules/exportSuite.ts)、[agentTools.ts](../src/modules/agentTools.ts)、[mcpServer.ts](../src/modules/mcpServer.ts)                                       | 回流、导出、宿主 Agent 和本地 MCP                                  |

### 从改动或报错定位源码

| 场景                                       | 实现入口                                                                                                                                                                                               | 回归检查                                                                                                                 |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| 手动同步、单选与多选、双目标汇总           | [ui/sync.ts](../src/modules/ui/sync.ts) → [syncEngine.ts](../src/modules/syncEngine.ts) → [sync/results.ts](../src/modules/sync/results.ts)                                                            | [syncEngine.test.ts](../test/syncEngine.test.ts)                                                                         |
| WPS 笔记无法访问、重新关联、正文与附件写入 | [wpsDestination.ts](../src/modules/sync/wpsDestination.ts)、[wpsWriter.ts](../src/modules/sync/wpsWriter.ts)                                                                                           | [syncWpsFlow.test.ts](../test/syncWpsFlow.test.ts)                                                                       |
| Craft 锚点不符、写入中断、表头或公式不匹配 | [craftJournal.ts](../src/modules/sync/craftJournal.ts)、[craftPartition.ts](../src/modules/sync/craftPartition.ts)、[craftReadback.ts](../src/modules/sync/craftReadback.ts)                           | [craftPartition.test.ts](../test/craftPartition.test.ts)、[craftEnvelopeSync.test.ts](../test/craftEnvelopeSync.test.ts) |
| Craft Collection 行、字段映射和目标审核    | [craftLibrary.ts](../src/modules/craftLibrary.ts)、[craftRowDestination.ts](../src/modules/sync/craftRowDestination.ts)、[targetReview.ts](../src/modules/sync/targetReview.ts)                        | [craftLibrary.test.ts](../test/craftLibrary.test.ts)、[craftEnvelopeSync.test.ts](../test/craftEnvelopeSync.test.ts)     |
| 同步通知、冲突弹窗与历史页                 | [syncResults.ts](../src/modules/ui/syncResults.ts)、[operationNotice.ts](../src/modules/ui/operationNotice.ts)、[dialogs.ts](../src/modules/ui/dialogs.ts)、[history.ts](../src/modules/ui/history.ts) | [UI 契约](../test/ui/contract.test.ts)                                                                                   |
| 连接配置、模板和偏好页控件                 | [preferences.xhtml](../addon/content/preferences.xhtml)、[connectionSettings.ts](../src/modules/ui/connectionSettings.ts)、[preferenceScript.ts](../src/modules/preferenceScript.ts)                   | [UI 契约](../test/ui/contract.test.ts)、[UI 回归](../test/uiRegression.test.ts)                                          |

同步编排通过同步选项传递冲突确认和取消信号，目标写入模块返回目标结果。修改通知或历史展示时，从目标结果读取状态。修改远端写入时，从现有分区、恢复记录和回读校验入手。修改设置时，将新控件放到对应设置模块绑定，并更新双语文案。

本地检查使用 `npm run test:unit`、`npm run test:contract` 和 `npm run test:ui-contract`。修改写入链路后，通过 zotero-dev 触发同步并读取远端，对照目标关联、用户分区和逐端结果。打包与实机验证遵循 [AGENTS.md](../AGENTS.md)。

### 同步、恢复与回流

- 普通同步由菜单传入当前选择和启用的目标。文献聚合未单独选中的子笔记，独立选择的笔记使用自己的映射。
- Craft 先核对映射文档，再写入受管区。每次写入依赖锚点和已有所有权指纹。更新日志保存原指纹及待写正文，重试时以远端读回判断能否恢复。
- Craft 文献索引按 Zotero 库与条目键定位记录。开启索引后，先核实索引行，再把正文写入该行详情页。旧关联在写后读回通过时更新。索引和正文分别呈现状态。历史页支持按目标取回，并可在核实单个分区标记后确认重新关联 Craft 文档。
- WPS 受管区更新先插入和核对，再删除旧块。分页回流使用完整快照。WPS 写入恢复尚需专用测试笔记实机验收。
- 旧 PKO 草稿通过只读界面访问。PKO 持久数据与审批相关接口用于兼容原有资料及调用路径。对外 MCP 和 Agent 暴露同步及回流工具。

## 实施前的复现记录

### 1. Craft 已有关联文档的更新失败后卡在待恢复

**影响**：一次明确拒绝也能让普通更新后续一直要求人工核对。

**证据**：用现有映射、合法锚点和手写块构造本地 Craft 模拟。第一次更新返回 HTTP 400，远端模拟内容未变化。第二次返回 `CRAFT_PENDING_WRITE`，写请求计数仍为 1，待处理阶段是 `updating`。

**原因**：写前日志只记录目标和期望正文的指纹，未记原分区指纹、计划或已执行阶段。重入时进入通用分支，尝试比较 `pending.blockIds` / `ownership` 或 `writeHash`，而 `updating` 的日志没有这些字段。日志先于实际更新写入，普通失败和可能部分提交因此无法明确区分。[写前日志](../src/modules/craftSync.ts#L1264) · [重入检查](../src/modules/craftSync.ts#L1200)

**验收条件**：远端未变化且确认可以继续时，重新执行一次更新。远端完整写入时，读回并提交基准，避免重复写入。只写入一部分时，只能在核验目标、块归属和阶段后续做剩余操作，无法确认则保留待人工核对的结果。每个场景验证用户区块的 ID、内容和顺序。

### 2. Collection 初次创建被明确拒绝后仍被当作可能已创建

**影响**：修正字段配置或权限后，正常重试仍可能无法创建索引。

**证据**：模拟创建返回 HTTP 400、后续查询为空。第一次返回 `failed` 且 `pendingCreate=true`，第二次返回 `unknown`，累计 POST 仍为 1。现有测试还把 400 后保留待创建标志写成了期望。

**原因**：创建前持久化待确认状态是合理的，但明确拒绝分支只设置结果，未解除这次创建的待确认标志。已接受但响应丢失与明确未执行需要不同的处理。[创建前标记与写入](../src/modules/craftLibrary.ts#L442) · [拒绝与读取](../src/modules/craftLibrary.ts#L468) · [现有测试](../test/craftLibrary.test.ts#L845)

**验收条件**：明确未创建且查询不到记录时，允许改正后重试一次；超时或结果未知时仍先按稳定身份读回，禁止盲目重发；已有行、重复身份及其他用户字段均保留。

### 3. 双目标历史会把一端失败显示成条目成功

**影响**：一次同步的结果窗口可以显示两端详情，但关掉窗口后，历史可能只剩最后一次目标结果。后续增量、轮询和重试同样依赖共享状态。

**证据**：通过公开映射函数依次记录 WPS 失败、Craft 成功，生成的历史 profile 同时具有两个远端 ID，却返回 `status=success`，WPS 错误消失。

**原因**：目标 ID、指纹和远端时间分开存储，`lastSuccess`、`lastError`、`lastSync` 和旧数据回退用的 `itemModified` 仍为条目级。轮询先按共享成功状态过滤条目，再检查目标；两端 writer 也会读该状态。历史重试按当前启用目标执行，未绑定失败的目标。[映射写入](../src/modules/syncMapping.ts#L361) · [历史投影](../src/utils/noteProfile.ts#L51) · [轮询筛选](../src/modules/changePoller.ts#L186) · [历史重试](../src/modules/ui/history.ts#L61)

**验收条件**：按目标记录本次结果、最近一次成功基准和错误，历史能保留一成一败，点击重试仅执行所选目标。旧的双目标共享状态无法可靠归因，迁移时应保留关联和已知基准，未能归因的状态等待下次执行确认。

### 4. WPS 回流可能把后面的图片填到前面的图片位置

**影响**：回流正文内容可以保存成功，但图文对应错误。

**证据**：本地传入两张图，第一张已有数据 URI，第二张只有块 ID。模拟 MCP 返回第二张的图片后，实际输出把图片填到了第一张，第二张仍缺少来源。

**原因**：读图阶段使用过滤掉已具备 `src` 的数组下标，回填阶段却使用 XML 中所有图片的下标。旧服务端无 ID 的大纲回退在遇到嵌套图片时还存在顺序歧义。[图片读取与替换](../src/modules/ui/pull.ts#L44)

**验收条件**：按 XML 的原始位置替换，每个读取结果只回填其对应标签。混合已有、缺失、读取失败及嵌套图片时，能保留已有图片；无法确定对应关系的图片留占位。

## 重构前的源码核对记录

以下是可从代码确定的分支差异或风险。本轮只对上面的四个场景运行了独立复现。

| 优先级 | 问题                                              | 影响与边界                                                                                                                                                                                                                                                                                                                      |
| ------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 高     | Craft-only 菜单与 Collection 批准脱节             | `ui/sync.ts` 的纯 Craft 入口默认跳过批准。即使开启 Collection，通常仍写普通文档并提示索引未尝试。审批入口走行页面。现有普通文档切换到行页面时，需明确是继续原关联、迁移还是建立新关联。[菜单入口](../src/modules/ui/sync.ts#L85) · [目标选择](../src/modules/syncEngine.ts#L730)                                                |
| 高     | 可选 Collection 配置解析仍可能挡住普通 Craft 正文 | `prepareCraftLibraryIntent` 在 writer 之前执行，解析非法字段映射会抛错，直连分支将异常重新抛给批次。上轮修复覆盖了缺批准的有效配置，配置损坏时仍可能整批中止。[配置解析](../src/modules/craftLibrary.ts#L72) · [预处理与异常](../src/modules/syncEngine.ts#L730)                                                                |
| 高     | WPS 分区替换会分步提交                            | 删除与插入是独立请求，标记缺失还有更广范围的替换路径。应以沙箱笔记验证删除后断线、长文分批中断和旧 marker 丢失。当前工具契约验证无法证明可恢复或手写区安全。[WPS 替换](../src/modules/wpsMcpClient.ts#L658)                                                                                                                     |
| 中     | WPS 读回完整性规则分散                            | UI 回流已检测非前进偏移与页数上限，仍需核对 `truncated=true` 与 `hasMore=false` 的真实协议语义。`readNoteFull` 另有循环，非前进偏移直接结束。回流完成后另取最新修改时间，读内容与读时间之间若远端修改，记录的基准可能比本地副本新。[完整读取](../src/modules/wpsMcpClient.ts#L696) · [回流基准](../src/modules/ui/pull.ts#L218) |
| 中     | Collection 状态的持久化语义不一致                 | `setCraftLibraryState` 注释要求创建前持久，但没有检查两次 `setPref` 返回值。应对文件和偏好写入失败做故障注入，再确定何种条件下确实禁止远端 POST。[状态落盘](../src/modules/syncMapping.ts#L324)                                                                                                                                 |
| 中     | Craft 文献库说明与现行实现不符                    | 现行实现用显式映射和 text 字段，可在批准后把正文写入行页，设置页可显式创建 Collection，映射阅读状态时首次创建会填默认值。旧说明写的是先建独立详情文档和支持 url/number，不能直接用作当前验收条件。[旧方案](../docs/craft-library-integration-plan.md) · [实现](../src/modules/craftLibrary.ts#L366)                             |
| 中     | 本地版本脚本只改 package.json                     | `npm run bump` 及 `npm run release` 的前置脚本未同步 lockfile 版本。Release 工作流关于 build 自动 bump 的注释也与当前命令不符。[版本脚本](../scripts/bump-version.mjs) · [发布流程](../.github/workflows/release.yml)                                                                                                           |

## 后续重整顺序

1. **固定 Craft 更新与 Collection 创建的恢复语义。** 从已有普通文档更新、索引行创建两个断点开始，各自明确定义确认拒绝、确认成功和结果未知。把远端结果和本地持久化结果分别验证。
2. **统一每个目标的状态。** 同时迁移 writer、映射、轮询、历史和重试。先建立旧映射读取兼容，再切换使用者。在合并结果和历史状态上覆盖两种目标先后顺序。
3. **细化目标写入流程。** WPS 写入、Craft 分区写入与恢复日志已有独立模块。下一步可分别梳理正文、附件和原文写入的阶段边界，用已有回归测试和同一条真实文献验证。
4. **缩短基础路径。** 普通正文同步应独立于 PKO 和 Collection。Collection 启用且被明确选为目的地时，预览应说清是更新原文档还是同步到行页。字段能力按真实 schema 验证，读取失败时不按空集合创建。
5. **收拢文档及工程资产。** 保持 README 为安装和使用入口，以本页作为架构和状态入口。先把 Collection 旧方案更新为当前操作说明，再归档历史设计。已删除的三份 `Plan/` 文档可从 Git 历史找回。`release/` 中的旧 XPI 与当前流水线无引用关系，属于可归档候选；UI 设计工程与 `.ai-memory/` 属于素材和历史资料，应按是否仍用于维护判断。构建、CI、测试正在引用的密度检查和发布 manifest 脚本应随对应功能维护。

## Craft 实机记录

Zotero 10.0.11 上使用同一验收条目更新既有关联文档。Craft API 读回核实了行内公式、带表头的原生表格和原生图注。临时模板测试结束后已恢复正常正文。增量复跑返回正文未变更，沿用同一文档 ID。真实 Collection 写入、WPS 写入和 Craft 网页视觉验收仍待验证。

## 验证范围

本页的四个复现都使用本地模拟和合成数据，无远端写入。Craft 真实端验证需要通过 zotero-dev 分别触发首次创建、内容更新及未变重复同步，用 Craft API 检查文档 ID、受管区、用户区和表头；公式、表格、图注的实际渲染另在 Craft 网页核验。Collection 需要独立执行创建、重试和行页验证。版本与工具约定见 [AGENTS.md](../AGENTS.md)。
