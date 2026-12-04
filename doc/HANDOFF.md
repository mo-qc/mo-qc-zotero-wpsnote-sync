# 《Zotero → WPS/Craft 笔记同步》项目交接方案与开发思路

> 供移交其他开发工具使用。基于 v0.2.1（v0.2.0 / commit `32c2f99` + 2026-12-02 一致性清理/附件修复 + 2026-12-03 UI 与附件 API 纠偏）编写，可独立阅读。取代 0.1.138 版交接方案（其中 §四 paper-deconstruction skill 集成已随 v0.2.0 整体移除）。

---

## 一、项目定位（先理解"为什么"，再看"怎么做"）

**核心场景**：Zotero 是**采集端**（读文献、划线、写批注），笔记软件（WPS 笔记 / Craft）是**阅读学习端**（排版与检索、日后查阅整理）。

**设计哲学**（多次迭代后确定，任何改动不得违背）：

- **不是搬运，是二次创作**：不追求 Zotero 格式保真，追求**阅读保真**——批注和标签（用户的理解）是主角，原文摘录只是引用素材；
- **信息顺序 = 学术阅读流**：标题 → 作者/期刊/年份 → 标签 → 摘要 → 批注区 → 文献详情；
- **颜色语义可配置**：默认美观优先，颜色映射做成 pref 留给用户自定义；
- **用户在笔记软件里的手写内容神圣不可侵犯**：同步永不覆盖。

**仓库**：`github.com/mo-qc/mo-qc-zotero-wpsnote-sync`（main 分支）
**插件名**：Zotero → WPS/Craft 笔记同步（addonID `zoterowpsnotesync@mo-qc.github.io`）
**协议**：AGPL-3.0
**目标平台**：仅 Zotero 10+（`strict_min_version="10.0"`，无 6/7 版本分支）

---

## 二、技术栈与工程结构

- **基座**：zotero-plugin-template + zotero-plugin-scaffold（构建/装机）+ zotero-plugin-toolkit
- **语言**：TypeScript，esbuild 打包为单文件；测试 mocha + chai（**禁止 `node:assert`**，esbuild 打不进）
- **功能组织**：菜单与设置页都按笔记生命周期分组——成稿（Draft）→ 加工（Process）→ 对齐（Align）→ 沉淀（Archive）；条目右键收进「文献笔记」子菜单

```
src/
├── index.ts / hooks.ts        # 入口、生命周期、自动同步触发（防抖+dirty 队列补推）
├── modules/
│   ├── syncEngine.ts          # WPS 同步主流程（锁、冲突策略、图片通道）
│   ├── craftSync.ts           # Craft 同步（分区替换、marker、hash 跳过）
│   ├── craftClient.ts         # Craft REST API 封装
│   ├── wpsMcpClient.ts        # WPS 笔记 MCP 客户端（本地 18930 / 云端）
│   ├── changePoller.ts        # 远端改动轮询（双端）
│   ├── syncMapping.ts         # 条目↔远端映射、增量基准、双目标 pref
│   ├── zoteroItem.ts          # 条目数据提取 + 附件异步资源（见 §三.8）
│   ├── agentTools.ts          # llm-for-zotero 四个 wps_* 工具注册（退避+对账）
│   ├── mcpServer.ts           # 本地 MCP Server（127.0.0.1:23119/wpsnote/mcp）
│   ├── preferenceScript.ts    # 设置页交互（4 tab）
│   ├── ui.ts / ui/            # UI 门面 + 实现（menu/sync/pull/history/dialogs/shared）
│   └── analysis/              # AI 分析轻链路（见 §四）
├── utils/
│   ├── template.ts            # 自研模板引擎（5 套预设，含 PaperNote 风格）
│   ├── semanticRender.ts      # 语义 XML 渲染（批注卡片、颜色分组）
│   ├── craftMarkdown.ts       # 语义 XML ↔ Craft Markdown（含标签压平）
│   ├── blockDiff.ts           # 块级增量 diff
│   ├── partition.ts           # marker 分区间隔
│   ├── mappingStore.ts        # 映射 JSON 镜像持久化（prefs 损坏可恢复）
│   ├── operationLock.ts       # 全局操作锁（所有同步入口共用）
│   ├── autoSyncQueue.ts       # 自动同步 dirty 队列（撞锁不丢变更）
│   └── prefs.ts / secret.ts   # 类型化 pref / token 混淆存储
addon/
├── content/preferences.xhtml  # 设置页（4 tab：成稿/加工/对齐/沉淀）
├── content/analysis-workbench.xhtml
└── locale/{zh-CN,en-US}/      # ftl（preferences.ftl 静态 / addon.ftl 动态）
doc/HANDOFF.md                 # 本文档
test/                          # 单测 280 个（npm run test:unit）
scripts/                       # bump-version.mjs、check-skill-contract.mjs（契约检查）
Plan/                          # 优化任务 plan（含验证证据归档）
.ai-memory/                    # 项目记忆（project_memory.md 决策与规范）
```

---

## 三、核心架构决策（含原因，改动前必读）

### 1. 分区同步（marker 机制）——数据安全的基石

文档被 marker 块划分为两个区域：**Zotero 区**（marker 前，可再生，每次同步整段重写）与**用户区**（marker 后，手写，零触碰）。双端均已实现。已知坑：

- marker 文本**不能以 `---` 开头**——Craft 会拆成「分隔线+文本」两块导致 id 映射全错（已修，有单测）；
- WPS 的 `outline` 块 id（10 位）与 `readNote` 块 id（16 位）**不是同一套体系**，服务端有最终一致性延迟——写 marker 后立即回读可能读到旧状态。

### 2. 块级增量同步（blockDiff）

回读渲染结果 → 按空行拆块 → 与远端 diff → 命中率达标走增量，否则全量回退。真机验证：455 块 id 全程零变化，请求量 ~10 → 1。

### 3. hash 幂等跳过

渲染正文指纹（contentHash）未变 → 零写入。`itemModified` 基准与 hash 是两层，强制同步穿透两层。**注意**：附件路径校验（hydrate）在渲染之前；本地文件存在性变化会改变 hash 并触发一次推送。

### 4. 双目标同步

设置页勾选 WPS / Craft 多选，各自独立映射与增量基准；全不勾保底 WPS。菜单文案通过 `popupshowing` 实时重算（`ui/menu.ts`），改 pref 无需重启。

### 5. 并发锁与自动同步可靠性

- 所有同步入口（含 `api.syncItem`）走同一把 `operationLock`；
- 自动同步撞锁不再丢弃：登记 dirty 队列，锁释放后补推，兜底定时器 + 超时明示提醒（`hooks.ts` + `autoSyncQueue.ts`）；
- 自动同步冲突策略：条目自身变更 = 推送意图（覆盖），远端手改一律跳过并提醒（无人在场，宁可跳过不可覆盖）。

### 6. Craft API 真机实测约束（别再踩）

| 约束       | 说明                                                          |
| ---------- | ------------------------------------------------------------- |
| 表格单元格 | 不支持 highlight 嵌套、不支持 `**粗体**`（400 拒绝）          |
| callout    | 复杂内容整块保留不拆；`>` 引用、`<caption>` 灰字会拆块        |
| 标签       | 官方仅 `#父/子` 两级渲染 chip；3+ 级已做压平 `#父/子-子-子`   |
| 分隔线     | 4 档样式跟随文档 Style 设置，代码不要硬编码覆盖               |
| 回收站文档 | GET 可读、POST 被拦（craftSync.ts 有注释）                    |
| position   | `before/after + siblingId`、`start/end + pageId` 真机验证正确 |

### 7. 模板引擎

自研 handlebars 子集（`{{#if}}/{{else}}/{{#each}}`），else 分支嵌套条件曾被静默吞掉（已修）。**pref 里的模板升级不覆盖老用户存量**——改默认模板/预设只动播种源码。

### 8. 附件资源：按 library scope 查询，异步确认本地文件（2026-12-03 纠偏）

- Zotero `Items.get()` 只接收数值 ID；附件 key 必须用 `getByLibraryAndKey(parent.libraryID, key)`，否则原实现实际查不到附件；
- `getFilePathAsync()` 只确认本地文件是否存在，不负责下载远端资源；LINKED_URL / 尚未下载附件返回 false，保留 `attachment.url` 而不伪造 path；
- `extractItemData` 保持同步（设置页预览即时渲染）并保留附件数值 ID；同步推送主链（syncEngine / craftSync）在提取后、渲染前 `await hydrateAttachmentPaths(data)`，明确失效的 path 会清空，单附件失败不阻塞；
- 笔记图片经 `getAttachmentDataUrlAsync(key, libraryID)`（library scoped、异步检查本地文件、单张失败不抛）在 WPS 图片通道 `resolveImageSrc` 解析；Craft 链目前不同步笔记图片（见 §七）。

### 9. 功能删除的周边同步清理（2026-12-02 约定）

删除功能必须同批清理：死代码、FTL 键（双语对称）、生成类型（build 重生成 i10n.d.ts，不手改）、失效脚本、预设播种源码（不动存量 pref）、双语文档、配置死条目；以「存在性锁 grep = 0 + contract + 全量单测」收尾。完整案例见 `Plan/1`。

---

## 四、AI 分析轻链路（v0.2.0 起，取代 paper-deconstruction）

**定位**：不自建 LLM 能力，调用已安装的 llm-for-zotero（**3.9.22+**）；四层拆解管线、素材库、skill 注册已整体移除（"far more machinery than value"）。

### 模块职责（src/modules/analysis/）

| 文件             | 职责                                                                                                                                                                       |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prompts.ts`     | 分析指令 CRUD，存 pref JSON；首启播种 4 条预设（写作方法拆解 / 中文摘要 / 审稿意见 / 深度精读 deep-read）；支持 `{{title}}/{{authors}}/{{year}}/{{venue}}/{{body}}` 占位符 |
| `paperBody.ts`   | 正文：`full.md` → MinerU cache ZIP → PDF 文本 → 摘要；无 Markdown 时 fire-and-forget 进对方自动解析队列（**不等待**）                                                      |
| `modelConfig.ts` | 读对方 `modelProviderGroups` / `lastUsedModelEntryId`，模型配置只在 llm-for-zotero 一处维护                                                                                |
| `provider.ts`    | 单轮直调（OpenAI/Anthropic/Gemini/Ollama 兼容）                                                                                                                            |
| `runner.ts`      | 取正文 → 套指令 → single（300s 上限）/ agent（runTurn，15min 上限）；不写笔记                                                                                              |
| `notes.ts`       | Markdown→HTML 写「AI 分析」子笔记（隐藏标记，重跑原地更新），再走现有同步链                                                                                                |
| `workbench.ts`   | 独立批量工作台窗口（勾选 + 换指令 + 逐篇进度 + 停止）；右键快捷跑默认指令                                                                                                  |

### 关键约定

- **预置指令必须在 `onStartup` 调 `loadAnalysisPrompts()` 落库**，否则快捷菜单找不到默认项；
- 存量 pref 不迁移：老用户若留有 v0.2.0 之前的「深度拆解（Agent）」预设（引用已删 paper-deconstruction 方法论），需手动编辑或删除重加；
- agent 模式的 runTurn request 必填：`conversationKey`（数字 item.id）、`mode:"agent"`、`userText`（非 prompt 字段）、完整 modelCfg（不带 modelCfg 会 fallback："Agent tools unavailable for this model"，按 apiBase 是否非空判定）；
- 单测 mock 互相覆盖问题：只在 `!globalThis.Zotero?.Prefs` 时创建 mock，清理只清自己的键。

---

## 五、已知坑清单（给下一位开发者的警告）

1. **XUL 菜单**：menuitem 的 `command` 事件可能被 menupopup 层拦截，`click()` 也不触发——AI 分析菜单已做 click + command 双保险 + 同锁防双触发，新增菜单沿用。
2. **设置页是 XUL 命名空间**：HTML `<select>` 原生弹层不工作（用 menuitem + `label` 属性）；Zotero 全局 button 样式会压 height（用显式高度）。
3. **插件沙箱没有 `AbortController` / `Event` / `KeyboardEvent` 全局**（裸用 ReferenceError 静默失败），从 `Zotero.getMainWindow()` 取构造函数；`Services` 是全局。
4. **决策弹窗不要用 `Services.prompt.confirmEx`**：macOS 只渲染第一个按钮且嵌套事件循环卡死 Zotero——用主窗口自绘浮层。
5. **测试**：本机跑 `npm run test:unit`（280 个）与 `npm run test:contract`；`npm test`（zotero-plugin test）需独立 Zotero 实例与 .env；**不要用 `npx vitest run --globals`**——会把 `.scaffold/` 构建产物测试扫进来产生噪音失败。
6. **CI/发版**：lint 是全仓 `prettier --check .`（含 `.ai-memory`、`Plan/`）；Release 只由 `v*` tag 触发；xpi 文件名/update_link 必须 ASCII；`npm run build` 无条件 bump patch——**构建核对用 `npx zotero-plugin build`（不 bump）**，发版主动定版本号写进 package.json 两处再 build。
7. **Release 通道（2026-12-02 实测）**：`zotero-plugin release` 对 tag 存在性有自相矛盾的要求，更稳做法是直接调 GitHub API：POST `/releases`（`make_latest` 必须是字符串 `"true"`）→ 上传 xpi → PATCH 补 body；`updateURL` 指向固定 tag `release` 下的 update.json，每次发版要**替换该 release 的 update.json / update-beta.json**（先 DELETE 旧资产再 POST），否则自动更新指向旧版。
8. **WPS 端**：本地 MCP 端口 18930（WPS 笔记启动才监听），API key 在 WPS 的 `mcp-config.json`（名为 zotero 的专用 key）；`replaceNoteContent` 是全量替换；块 id 双体系与最终一致性见 §三.1。
9. **Zotero 10 API**：库类型字段是 `libraryType`（user/group/feed）不是 `type`；附件 key 查询要带 library scope，`getFilePathAsync()` 不下载远端附件，详见 §三.8。
10. **MCP 调试**：zotero-dev MCP（RDP 6100）的 `read_logs` 有 bug，查日志用 `execute_js`；长任务 fire-and-forget + 轮询；`openDialog` 打开的独立窗口不在 `Zotero.getMainWindows()` 里。
11. **同版本覆盖安装**：必须从 xpi 安装再 reload，否则加载旧 bundle；i18n typings 由 zh-CN ftl 程序化生成，`npx zotero-plugin build` 自动跑。
12. **syncMapping 写 pref 警告**：映射表约 9.5KB，Zotero 会提示大字符串写 pref 的性能警告；当前 Prefs 仍是同步权威源，文件 JSON 仅作恢复镜像。功能不受影响，后续需单独迁移为“内存缓存 + 文件权威源 + 原子写”，不要与 UI/同步修复混做。

---

## 六、当前状态快照

| 项       | 状态                                                                                                                  |
| -------- | --------------------------------------------------------------------------------------------------------------------- |
| 版本     | 0.2.1（基于 `83b1513` 的 UI 原生化、附件 API 纠偏与一致性清理）                                                       |
| 测试     | `test:unit` **280 全绿**（含 attachmentAssets 14 个用例 + UI 原生化回归 4 个）；`test:contract` 通过（195 键）        |
| 验证基线 | `npx tsc --noEmit` / `npm run lint:check` / `npm run test:unit` / `npm run test:contract` / `npx zotero-plugin build` |
| 真机环境 | Zotero 10.0.9 + llm-for-zotero 3.9.22 + Craft 真实空间；设置页/工作台/档案窗已回归，WPS 链待客户端启动复验            |
| 上架     | 上游 PR `syt2/zotero-addons-scraper#316` 已提交待合并                                                                 |
| 优化记录 | `Plan/1`（一致性清理）、`Plan/2`（附件修复+纠偏）、`Plan/3`（UI 原生化，进行中），含 GATE 证据归档                    |

**发版流程**（用户说"发新版"时执行）：确认改动 → 主动定版本号（破坏性升 minor）→ 提交 → push main → 打 `vX.Y.Z` tag → push tag → CI 构建；release 与 update.json 按 §五.7 处理。

---

## 七、建议的后续方向（未完成/可优化）

1. **WPS 链真机回归**：启动 WPS 笔记使 18930 监听后复验同步链；LINKED_URL 只能同步 URL，不会自动下载为本地附件；
2. **Craft 侧笔记图片**：目前仅 WPS 有 `syncNoteImages` 图片通道，Craft 链不携带笔记图片，可评估 Craft blocks 图片上传能力后补齐；
3. **拆解/分析队列可视化**：批量分析的队列与历史可进一步增强；
4. **上游 PR #316 跟进**：合并后主市场可见；
5. **README 截图**：设置页与分析工作台效果图。

---

## 附：常用命令速查

```bash
# 构建核对（不 bump 版本；npm run build 会无条件 bump patch）
npx zotero-plugin build

# 测试（本机正确跑法）
npm run test:unit
npm run test:contract

# 格式与 lint（全仓 prettier + eslint）
npm run lint:check

# 类型检查
npx tsc --noEmit

# 装机（构建产物）
curl -X POST "http://localhost:6100/plugin/install" -F "xpi=@.scaffold/build/zotero-wps-craft-notes-sync.xpi"

# 发版（版本号先写进 package.json 两处）
git push origin main
git tag vX.Y.Z && git push origin vX.Y.Z   # 触发 Release CI；update.json 替换见 §五.7
```
