# 项目长期记忆（Zotero → WPS/Craft 笔记同步）

## Decision Record: v0.2.0 一致性清理（功能删除的周边同步清零）

**日期**: 2026-12-02
**问题**: v0.2.0 删除 paper-deconstruction 体系时只删了实现，周边残留（死代码 171 行、20 个 FTL 旧键、失效脚本、引用已删方法论的预设、双语 README 失配）持续误导用户与后续开发。

### 选项分析

| 选项                          | 优势                                               | 劣势                            | 复杂度 |
| ----------------------------- | -------------------------------------------------- | ------------------------------- | ------ |
| A. 一次性周边清零（采用）     | 产品表述与代码一致；contract/单测/build 可机械验证 | 约 10 文件改动                  | 低     |
| B. 只改 README                | 改动最小                                           | 死代码与旧文案继续随包分发      | 低     |
| C. 连老用户存量 pref 一起迁移 | 彻底                                               | 违背「pref 升级不覆盖存量」哲学 | 中     |

### 决策

**选择**: A + 不动存量 pref（C 仅用于新播种源码）。
**理由**: 残留均有零引用证据（grep），删除无功能风险；存量 pref 迁移违背项目既有约定。
**Trade-offs**: 老用户的 deep-deconstruct 预设仍含旧方法论表述，需手动编辑（已在交付说明披露）。

### 影响范围

- src/modules/agentTools.ts、src/modules/analysis/prompts.ts、package.json、test/toolRegistry.test.ts、.prettierignore、zh/en addon.ftl、typings/i10n.d.ts（生成）、README.md、doc/README-zhCN.md
- 证据归档：`Plan/1. v0.2.0一致性清理_plan.md` GATE-1～5

### 撤销条件

若后续恢复 paper-deconstruction 体系（skill/素材库），本清理可整体 `git revert`；预设 id deep-read 如需改名可再议（无外部引用）。

## Project Convention: 功能删除的周边同步清理清单

**类型**: 架构约束
**适用范围**: 全仓库（src / addon / test / scripts / typings / 文档）

### 规范内容

删除一个功能时，必须在同一批改动内清理：① 死代码块（含岛内互调函数）② FTL 键（双语对称）③ 生成类型（build 重生成 i10n.d.ts，不手改）④ package.json 失效脚本 ⑤ 引用该功能的预设/模板播种源码（不动存量 pref）⑥ 双语 README 与文档 ⑦ .prettierignore 等配置死条目；并以「存在性锁 grep = 0 + contract + 全量单测」收尾。

### 示例

**正确**: 本次 v0.2.0 清理（见 `Plan/1. v0.2.0一致性清理_plan.md` 问题树 P1-P9 → Wave 1-3）。
**错误**: v0.2.0 重构（6053bf3）只删实现，留下 agentTools 数据桥死岛与 ai-status/approval 旧键。

### 发现来源

2026-12-02 一致性清理会话（Plan/1）。

## Known Issue: 附件路径同步 API 误用（2026-12-03 已纠偏）

**发现日期**: 2026-12-02；2026-12-03 按 Zotero 10.0.9 实码复审
**问题类型**: API 契约误判 / 测试假绿
**严重度**: 高（曾使附件异步修复主链实际 no-op）

### 现象

`Zotero.Items.get(attachmentKey)` 查不到附件；`getFilePathAsync()` 被误当成远端附件下载器，导致路径回填与图片 data URL 生成均未命中真实附件。

### 根因（实码确认）

1. Zotero `Items.get()` 只接收数值 item ID；item key 必须用 `getByLibraryAndKey(libraryID, key)`，且 key 只在 library 内唯一。
2. Zotero 10 `getFilePathAsync()` 只确认本地文件是否存在；`LINKED_URL` 与尚未下载附件返回 `false`，不会下载远端资源。

### 修复

- 附件数据保留数值 ID；图片附件按父条目 library scope 查 key，避免跨库误命中。
- 同步推送前用异步 API 校验本地路径；明确不存在时清掉失效 path，异常时回退同步路径并记录日志。
- LINKED_URL 保留 `attachment.url`，不伪造本地 path；若未来要求自动下载，须另立显式下载/缓存方案。

### 相关文件

- src/modules/zoteroItem.ts
- src/modules/syncEngine.ts
- src/utils/xmlBuilder.ts
- test/attachmentAssets.test.ts

### 状态

已修复（2026-12-03）：14 个附件用例按真实 Zotero API mock，全量 280 单测通过；Zotero 10.0.9 真机确认 `getByLibraryAndKey` 命中、`getFilePathAsync` 仅验证本地文件。WPS 链仍待 WPS 笔记启动后复验；自动下载远端附件不在当前能力范围。

## Known Issue: syncMapping 大字符串写 pref 性能警告

**发现日期**: 2026-12-04（最终打包装机实测）
**严重度**: 低（功能正常；Zotero 性能警告）

### 现象

每次同步写入 `extensions.zotero.zoterowpsnotesync.syncMapping` 时，Zotero 报写入约 9.5KB 的大字符串警告。

### 状态：已解决（2026-12-06，v0.2.2 候选）

按既定“内存缓存 + 文件权威源 + 原子写”方向完成迁移，公开同步 API 签名不变（实际消费者为 10 个模块，非早先估计的 9 个）：

- meta pref `syncMappingMeta.v=2` 后 JSON 文件为权威，`saveMapping()` 只更新内存缓存并 500ms 防抖原子落盘，不再例行重写大 pref；
- pref 保留迁移时快照（旧版本回装可读），仅在文件写失败时兜底写入并记录 `prefSavedAt`，启动按 savedAt 取较新者；
- 文件丢失/损坏回退 pref，schema 更新则不覆盖文件；`onShutdown` 改 async 并 `await flushMappingMirror()`（3s 超时兜底）。
- 同批改动把映射主键升级为 `libraryID:itemKey`（旧裸 key 启动自动迁移），公开 API 入口 `normalizeMappingKey` 兼容旧式裸 key 调用。
- 验证：test/syncMappingStorage.test.ts（不再写大 pref / 失败兜底）、test/mappingStore.test.ts（reconcile/init/迁移）、test/scopedMapping.test.ts（跨库隔离与群组库轮询）。真机复验待做。

## Decision Record: v0.2.2 正确性优先的语义变更（2026-12-06）

**背景**：静态审计发现多处"看起来保守、实则 fail-open"的同步行为，按知识库《Craft 同步插件接入开发文档》的状态机与网络规范统一纠偏。改动未提交 git，明细见 doc/HANDOFF.md §〇。

| 决策              | 旧行为                         | 新行为                              | 理由                               |
| ----------------- | ------------------------------ | ----------------------------------- | ---------------------------------- |
| 远端检测失败      | 按"远端未变"继续写             | 中止本次同步（REMOTE_CHECK_FAILED） | 自动同步会覆盖他人远端修改         |
| 冲突 skip         | 对齐 noteModified/itemModified | 不动任何基准                        | 防止 both 退化为 item 后被自动覆盖 |
| 图片/标签部分失败 | 记为完整成功并提交 hash        | 不提交完整基准，下次补试            | 缺失内容永不补试                   |
| 新建笔记          | 末尾才登记 noteId              | 创建即登记（SYNC_INCOMPLETE）       | 中途失败不再产生孤儿笔记           |
| 目标失效清理      | removeMappedNote 整条删        | clearTargetMapping 按目标清字段     | 不再误删另一目标的 docId/基准      |
| 自保存过滤        | itemKey 10 秒时间窗            | saveTx notifierData 一次性 token    | 时间窗会吞真实用户编辑             |
| 并发失败          | 立即 reject、worker 继续跑     | 停领新任务、等在途 settle 再抛      | 操作锁不会在 worker 存活时提前释放 |
| 模板上下文        | 标题也算全部批注/子笔记        | 惰性求值 + enrich 缓存 + AST 缓存   | 标题 9.01ms → 0.01ms               |

**撤销条件**：以上均为行为语义修正而非格式变更（映射键与存储迁移除外，二者均带自动迁移与 pref 降级快照）；如需回退，`git diff` 按文件 revert 即可，旧版插件仍读 pref 快照。

**已知残留**：Agent 模式 confirmation 全自动批准、AI 正文 token 预算、WPS_KEEP 属性白名单、双目标 lastSuccess 共享，均未在本轮处理（见 HANDOFF §〇"本轮未做"）。
