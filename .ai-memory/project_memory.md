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

### 约束与后续

映射表目前以 Prefs 为同步权威源，文件 JSON 仅作恢复镜像；改为异步文件权威源会影响 9 个同步调用点。先保留现状并观察，后续单独规划“内存缓存 + 文件权威源 + 原子写”的迁移，不与 UI/附件修复混做。
