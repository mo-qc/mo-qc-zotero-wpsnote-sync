# Craft 文献库与关联详情页接入方案

## 当前行为

启用「Craft 文献索引」并保存配置后，从 Craft 同步打开 Collection 对应行即可看到正文。插件先按 Zotero 标识核实或建立行，再向同一个行详情页写入内容。只有 Zotero 标识字段必填，详情链接可选，配置后指向行自身。

已有独立 Craft 文档的条目在下次同步时切换到该行。切换在正文验读通过后反映到同步记录。已有的独立文档和行内手写内容可以继续使用。

以下保留早期方案记录。

## 原始接入设计（历史与后续规划）

## 1. 目标

在现有 Zotero → Craft 单篇文献笔记同步之外，新增可选的 Craft 文献库同步：

- Craft 集合（Collection）中每篇 Zotero 文献对应一条索引记录。
- 索引记录保存标题、作者、年份、期刊/出版物、URL、文献类型、标签、阅读状态等轻量字段。
- 每条索引记录关联一篇由现有 Craft 同步流程创建或更新的详情文档。
- Zotero 条目更新后，更新索引字段并继续按现有冲突、分区和内容基准逻辑更新详情页。
- 现有只同步单篇文档的用户不受影响；文献库同步作为可选目标启用。

## 2. 当前项目能力与边界

项目已有 Craft API client、文档创建/读取/写入、文件夹管理、文档搜索、单篇文献内容渲染、同步映射、变更检测、冲突处理、限流退避和取消机制。主要入口：

- `src/modules/craftClient.ts`：Craft HTTP client，`createDocuments`、`fetchCompleteBlocks`、`insertBlocks`、`updateBlocks` 等。
- `src/modules/craftSync.ts`：单篇 Craft 文档创建/更新、分区保护和同步检查。
- `src/modules/syncMapping.ts`：每篇 Zotero 条目与远端目标的映射及结果记录。
- `src/utils/craftLayout.ts`：详情文档 Markdown/模块模板渲染。
- `src/modules/ui/craftTarget.ts`、`src/modules/preferenceScript.ts`：Craft 目标设置与连接检查相关 UI。

新能力应复用上述详情文档同步，不复制另一份正文写入引擎。另建 collection adapter 负责索引记录读写和 schema 映射。不要将 Markdown 表格写入某个普通文档误称为 Craft Collection：原生集合是有 schema 和 items 的结构化数据。

## 3. 目标数据模型

### 3.1 Zotero 侧稳定身份

使用现有映射 key（包含 library scope 和 item key），不要用标题或 DOI 作为唯一键。标题、DOI 可能重复或修改。

### 3.2 Craft 侧记录

建议映射值增补独立的 Craft library 状态，不要覆盖现有单篇文档映射：

```ts
interface CraftLibraryEntry {
  collectionId: string;
  collectionItemId: string;
  detailDocumentId?: string;
  detailDocumentUrl?: string;
  lastIndexHash?: string;
  lastIndexSync?: number;
  lastIndexError?: string;
}
```

最终字段类型须按 Craft API schema 适配。若集合 item API 使用字段名映射，不要在业务层散落远端字段名；集中在 collection adapter 中。

### 3.3 建议索引字段

| 插件语义字段    | 示例 Craft 字段             | 同步规则                                                      |
| --------------- | --------------------------- | ------------------------------------------------------------- |
| Zotero identity | `Zotero Key` 或专用唯一字段 | 必须可检索/稳定匹配；写入 library scope + item key            |
| 标题            | `Title`                     | Zotero 更新时覆盖插件管理值                                   |
| 作者            | `Authors`                   | 格式化作者列表；明确分隔符                                    |
| 年份            | `Year`                      | 可空                                                          |
| 期刊/出版物     | `Publication`               | 从 Zotero publicationTitle 等可用字段映射                     |
| DOI/URL         | `DOI`、`URL`                | 可空；保留原始 URL                                            |
| 文献类型        | `Item Type`                 | 映射为可读值                                                  |
| 标签            | `Tags`                      | 依 API 字段类型写入；不要假设字符串与多选字段等价             |
| 阅读状态        | `Reading Status`            | 默认只在首次创建时初始化，避免覆盖用户在 Craft 手工修改的状态 |
| 详情页          | `Details` / relation / URL  | 优先原生关联字段；不支持时写可点击详情 URL                    |
| 插件更新时间    | `Synced At`                 | 可选，用于诊断，不参与唯一匹配                                |

字段管理分为两类：

1. **插件拥有字段**：标题、作者、年份、出版物、URL、类型、标签、详情链接。每次同步按策略更新。
2. **用户拥有字段**：阅读状态、优先级、个人评分等。默认创建时填初始值，后续不覆盖；如用户显式开启覆盖再改变。

必须在设置页呈现字段映射或至少提供模板预设映射与缺字段诊断。不要静默把未知字段写入错误类型。

## 4. 关联模型与降级策略

优先级如下：

1. **原生 relation 字段**：若 `GET /collections/{collectionId}` schema 显示支持指向 document 的 relation 字段，写入详情文档 ID/引用，并验证 Craft UI 点击可打开。
2. **URL 字段**：若 collection item 允许 URL 字段，写入 Craft 可访问的详情文档链接。
3. **文本链接字段**：若只有纯文本字段，则存稳定 URL，不能保证 Craft 渲染为可点击链接；设置页应明确显示此降级。

不建议把详情正文完整复制进集合 item；集合记录应保持轻量，避免内容双写与冲突。详情正文仍由现有 `craftSync` 维护。

## 5. Craft API 能力验证（阶段 0，阻塞条件）

官方入口：

- Craft API 帮助：[Craft API](https://support.craft.do/en/integrate/api)
- Multi-Document API：[Selected Documents API Reference](https://connect.craft.do/api-docs/documents)

实施前用专用测试 collection/API connection 做以下验证。不要对用户正式集合执行破坏性 schema 操作。

### 5.1 权限和可见范围

- API connection 必须包含目标 collection 所在文档/空间范围。
- 需要读权限：读取集合及 schema、查找 item、读取写入结果。
- 需要写权限：创建/更新 collection item；如 schema 由插件创建，还需 schema 管理权限。
- 检查连接权限不足时的 HTTP 状态和 Craft 错误 body，并转成可理解的诊断。

### 5.2 API endpoint 验证

依当前官方 OpenAPI/页面里的实际 endpoint 为准，不要照搬未经核实的 URL。至少查明：

- 列出 collections 并按 ID 读取 collection schema 的请求。
- 列出 items、筛选 Zotero identity 的请求。
- 创建 item 和更新 item 的请求体。
- relation 字段对 document 的数据格式。
- 字段值对 title/url/date/number/single-select/multi-select/relation 的格式。
- 分页、最大批量、冲突和限流行为。

### 5.3 最小端到端实验

1. 新建空测试 collection，并建立标题、作者、年份、状态、详情页关联字段。
2. 通过 API 读取 schema，保存真实响应样本（脱敏后放在测试 fixture，不提交 token）。
3. 创建一条 item，写入 Zotero identity 与基础元数据。
4. 通过现有文档 API 创建详情文档并写入简单内容。
5. 更新 item 的 relation/URL 字段，确认 Craft UI 可打开详情页。
6. 重读 collection item 与详情文档，确认值一致且无重复。
7. 修改用户拥有的阅读状态，再次更新插件拥有字段，确认阅读状态保留。

若原生 relation 不支持，采用 URL 字段降级；若 collection item 本身不可写，则停止，不用普通 Markdown 表格冒充原生集合实现。

## 6. 推荐架构

新增独立模块，命名可按项目约定调整：

```text
src/modules/craftCollectionClient.ts   # collection/list/schema/items API 封装
src/modules/craftLibrarySync.ts        # 编排索引记录 upsert + 详情文档关联
src/modules/craftLibraryMapping.ts     # 与现有 mapping store 协作的类型/读写
src/modules/ui/craftLibrarySettings.ts # collection 选择、字段映射、测试状态
```

如果 CraftClient 已适合承载 collection endpoint，可继续扩展 `craftClient.ts`，但 API DTO 和错误解析应留在 client 层。业务模块不可直接构造 fetch URL。

调用链建议：

```text
用户选择同步目标
  → dispatcher / sync engine
    → 现有 craftSync：确保单篇详情文档成功并得到 docId / URL
    → craftLibrarySync：查询或创建索引 item
      → 合并插件拥有字段，保留用户拥有字段
      → 关联详情页
      → 回读验证
    → 记录两个目标各自结果
```

索引写入应在详情文档成功并取得稳定 ID 后执行。详情页失败时，不写一个指向不存在详情页的关联；索引字段可按明确产品策略选择不写或只更新元数据并标记详情缺失，首版推荐整条 library sync 标为失败并允许重试。

## 7. 同步算法

### 7.1 单条同步

1. 解析 Zotero 条目，构造 scoped identity。
2. 运行现有 Craft 文档同步，得到 `detailDocumentId`、`detailDocumentUrl` 和详情同步结果。
3. 读取本地 `CraftLibraryEntry`；若无记录，用 identity 查询 collection，避免本地映射丢失后重复建行。
4. 将 Zotero 记录转换为 schema-aware field values。
5. 创建或更新 collection item。更新时仅发送插件拥有字段，用户拥有字段应保留；若 API 只接受整条 item，先读旧值再合并。
6. 设置详情 relation/URL。
7. 读回 item 验证 identity、插件字段与详情关联。
8. 成功后保存 collection/item/doc IDs、hash、时间戳；失败时记录可分类错误，不抹掉上一次成功映射。

### 7.2 幂等性

- 唯一业务键为 scoped Zotero identity。
- 每次写前先按 item ID 更新；本地无 item ID 时按 identity 查询。
- 若查询返回多个匹配记录，停止自动写入并提示用户选择/清理重复行，不任意选一条。
- `lastIndexHash` 只由插件管理字段计算；hash 未变且 relation 未变时跳过集合写入，但仍可依详情页既有逻辑判断正文是否要更新。
- 对 create 请求超时不能盲目重发：先按 identity 回查，再决定是否创建，避免网络成功但响应丢失造成重复行。

### 7.3 部分成功与重试

需区分独立结果：

```ts
type LibraryOutcome = "success" | "failed" | "unknown" | "not-attempted";
interface CraftLibraryResult {
  outcome: LibraryOutcome;
  collectionId?: string;
  collectionItemId?: string;
  detailDocumentId?: string;
  error?: string;
  errorCode?: string | number;
}
```

- 详情成功、索引失败：保留详情映射；历史页显示索引失败；重试只需幂等 upsert，不应重复建详情文档。
- 详情失败：不创建有断链的索引记录；记录失败并可重试详情同步。
- 远端写结果不明（超时/断线）：标记 unknown，先读回查 identity 与 relation，再做下一次写入。
- 429：复用现有 CraftClient 退避与预算控制，不在新模块另做一套 pacing。
- 用户取消：传递同一个 AbortSignal；等待、重试和下一条处理均须响应取消。

## 8. 配置与用户体验

在现有 Craft 设置中新增“文献库索引”选项，不影响既有 Craft 单篇同步：

- 启用/停用索引表同步。
- 选择 collection（从 API 读取，不默认猜测）。
- 显示 collection schema 与必需字段映射。
- 详情关联方式自动显示为“原生关联 / URL / 文本降级”。
- “测试集合访问”按钮只执行读检查；“测试写入”使用明确的测试记录或要求选择专用测试集合，避免在正式集合产生垃圾数据。
- 显示同步范围、字段归属策略和状态字段是否由插件覆盖。
- 连接诊断至少区分：权限不足、collection 不在连接范围、schema 不兼容、字段类型不匹配、限流、网络错误。

同步结果采用轻量状态提示，并在历史页增加索引目标状态列或次级详情。不要把 Craft 原始响应、token 或敏感请求头展示给用户。

## 9. 映射持久化与迁移

复用现有 mapping store 的 schema 迁移流程。若扩展 `SyncMappingEntry`：

- 新增可选字段，读取旧条目时保持兼容。
- 更新 schema version 与 parse/sanitize 逻辑。
- 确保 JSON 文件和 preference fallback 两种路径都保留新字段。
- 保留现有 `craftDocId` 语义；collection item ID 独立保存，不能复用 `craftDocId`。
- 提供映射重建：可按 Zotero identity 查询 collection item，并验证关联详情文档。
- 删除本地映射默认不删除 Craft 行或详情文档；必须由用户显式执行远端删除，并明确级联语义。

重点文件：[src/utils/mappingStore.ts](../src/utils/mappingStore.ts)、[src/modules/syncMapping.ts](../src/modules/syncMapping.ts)。

## 10. 测试设计

新增 mock API contract tests，不依赖真实 Craft 凭据。覆盖：

- schema 字段类型和值格式转换。
- 创建索引 item、已有 item 更新、identity 回查和重复 identity 阻断。
- relation 成功与 URL 降级。
- 用户拥有字段被保留。
- 详情成功/索引失败后重试不重复创建详情文档或索引 item。
- create 超时后回查避免重复记录。
- relation 缺失、目标文档不存在、schema 改名或字段类型改变。
- 429、网络错误、权限错误、取消和 unknown 写入结果。
- 新旧映射 schema 读写迁移。
- 关闭索引同步时现有单篇同步行为保持不变。

真实 API 冒烟测试仅使用专用 Craft 测试空间/collection，记录脱敏后的请求响应样例。没有真实 API 验证时，测试结论只能证明 mock contract，不可声称 Craft 端已兼容。

## 11. 分阶段实施

### 阶段 0：API 可行性验证

确认 collection schema/item CRUD/relation 的正式 endpoint 和请求 DTO；完成最小端到端实验。若不能写 item，停止此方案或重新评估 Craft 支持能力。

### 阶段 1：只读发现与配置

封装 list/get collections、schema 解析与连接诊断；设置页选择目标 collection；不写数据。

### 阶段 2：索引 upsert（先用 URL 关联）

新增 item 查询/创建/更新、identity 幂等、字段归属规则和结果模型。使用 URL 关联详情文档，避免 relation 证据不足时卡住功能。

### 阶段 3：原生 relation

若阶段 0 确认可用，将 relation 加入 schema adapter；为 URL 已存在记录补写 relation，并提供失败回退策略。

### 阶段 4：批量同步、历史和修复工具

将索引目标接入多目标进度、失败重试和历史展示；增加检查/修复孤儿映射与重复项的操作。首版不自动删除远端记录。

## 12. 验收标准

- 未启用文献库同步时，现有 Craft 单篇同步结果和交互不变。
- 启用后同一 Zotero 条目重复同步只对应一个索引 item 和一个详情文档。
- 文献索引字段更新，阅读状态等用户字段按设置保留。
- 索引中的关联可在 Craft 中打开正确详情页；若走降级，UI 明示其类型。
- 部分失败可识别、可重试；重试不造成重复记录或破坏既有详情文档。
- 429、取消和网络未知结果遵循现有 CraftClient 及同步框架行为。
- 映射升级可恢复；降级/文件缺失时不静默丢弃 collection item ID。
- 对真实 Craft API 的兼容性由专用测试空间的冒烟证据确认。

## 13. 主要风险与决策

| 风险                                              | 应对                                                        |
| ------------------------------------------------- | ----------------------------------------------------------- |
| Craft API connection 未包含 collection 或详情文档 | 设置页探测可见范围并提供具体权限建议                        |
| 模板 schema 与预设字段名称不一致                  | schema-aware 映射；不按显示名称硬编码 ID                    |
| relation 字段不可写/不可读                        | URL 关联降级；保留可迁移的 `detailDocumentId`               |
| 用户编辑的状态被同步覆盖                          | 明确字段所有权；默认不覆盖用户字段                          |
| 超时后远端已创建但本地没记录                      | 以 scoped Zotero identity 回查再 create                     |
| 两目标部分成功                                    | 独立结果状态和重试，不能只存一个 success 布尔值             |
| 模板表格被用户改 schema                           | 每次连接/同步检查 schema 指纹；不兼容时停写并给出字段级诊断 |

## 14. 官方参考

- [Craft API 帮助：连接权限、集合管理与 API 能力](https://support.craft.do/en/integrate/api)
- [Craft Multi-Document API Reference](https://connect.craft.do/api-docs/documents)
- [ZotCraft 示例模板](https://donkeys-melt-ig1.craft.me/Zotcraft-template)
