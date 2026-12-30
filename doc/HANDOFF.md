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
| `README.md`、`doc/`                            | 使用、交接、历史记录和功能设计                                |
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

## 当前进度与待办

### 0.3.8（2026-12-30）

- Zotero 兼容范围为 10.0 至 11.x。插件启动时通过 Zotero MenuManager 注册条目、文件夹和工具菜单。同步使用右键菜单提供的条目或单个文件夹，固定操作对应的窗口和文献选择。
- Zotero 11 基于 Firefox 153。入口脚本使用宿主支持的带选项加载接口。同步记录将解析后的 HTML 直接装入窗口，刷新时保留搜索和状态筛选。
- Craft Collection 的行目标、文档写入恢复与字段校验，WPS 写入与完整回读，双目标各自的结果和重试，均已有本地回归覆盖。详见上方开发导航。
- Zotero 10.0.11 和 11.0 的安装、启动、设置页及同步记录刷新已在独立配置中验证，Zotero 11 另验证了多文献库标签页与多窗口的菜单。构建、821 项单测、双语与设置页契约通过。历史 Craft 验收已通过 API 核对公式、原生表格表头和图注，重复推送未变正文沿用原文档 ID。

### 待办

1. **Craft 实机**。用同一篇论文验证独立文档迁移到 Collection 行页、远端明确拒绝和响应丢失后的恢复、重复同步与手写区保留。通过 Craft API 检查公式、表格和图注，再到 Craft 网页核对渲染。
2. **WPS 实机**。用专用测试笔记核对长文分页、分区写入中断后重试、混合内联图片与需回读图片的顺序，以及缺失分区标记时的处理。
3. **双目标升级回归**。用旧版映射复验一端成功、一端失败时的历史和重试，并确认仍可沿用两个已有远端 ID。

测试和发布命令见 [AGENTS.md](../AGENTS.md)。宿主兼容细节见 [Zotero 11 开发者指南](https://www.zotero.org/support/dev/zotero_11_for_developers)。
