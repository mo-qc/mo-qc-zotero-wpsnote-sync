# Zotero → WPS/Craft 笔记同步

[![zotero target version](https://img.shields.io/badge/Zotero-10%2B-green?style=flat-square&logo=zotero&logoColor=CC2936)](https://www.zotero.org)

一个 Zotero 10+ 插件，通过 WPS MCP（Model Context Protocol）接口将文献条目、子笔记、PDF 链接和批注同步到 **WPS 笔记**，并支持受控双向回流。

[English](../README.md) | [简体中文](./README-zhCN.md)

> 维护者与开发 Agent 请先阅读[当前开发交接入口](./development/START-HERE.md)，再据此交接指南确认源码状态、阶段证据及真机验证边界。

## 功能

- **手动与自动同步**：右键选中文献条目后一键同步；或给条目添加指定标签后自动触发同步。
- **丰富内容**：同步元数据、摘要、附件、PDF 批注、子笔记和标签。
- **Markdown 支持**：将批注与笔记转换为 WPS 兼容的 XML，支持粗体、斜体、链接、表格、嵌套列表（`listLevel` 层级）、清单、围栏代码块（含语言标记）、引用块、行内/块级 LaTeX 公式和行内代码。
- **本地图片**：同步笔记时，本地附件图片会以 base64 data URI 形式嵌入；从 WPS 回流时通过 `read_image` 取回图片块并转为 data URI。
- **增量同步**：通过记录 Zotero 修改时间，跳过未发生变化的条目。
- **冲突处理**：当已同步条目发生变化时，提示选择覆盖、跳过或新建副本。
- **去重更新**：通过本地 item-key → note-id 映射表更新已有 WPS 笔记，并支持映射失效检测与重建。
- **同步历史**：查看最近同步状态、WPS 笔记 ID 和错误信息。
- **可取消进度**：关闭同步进度窗口即可取消当前同步。
- **文件夹同步**：支持一次性同步整个分类/文件夹。
- **模板自定义**：使用类 Mustache 模板引擎自定义笔记标题与正文，内置预设模板，并可用当前选中文献做实时渲染预览。
- **受控双向同步**：后台轮询比对 WPS 端 `update_time`，发现改动先提醒再拉取；手动「从 WPS 拉取」把笔记写回 Zotero 子笔记，重复拉取复用同一篇（不堆重复）。
- **回收站感知**：同步的笔记在 WPS 端被删除（进回收站）后，自动清理映射与条目 extra 中的 `ZWS-Note-Id` 冗余，下次同步重建新笔记。
- **映射自愈**：WPS 笔记 ID 冗余写入条目 extra 字段，映射存储丢失后可自动恢复。
- **持久化映射存储**：映射主键为 `libraryID:itemKey`（群组库与个人库不再互相覆盖），保存在 Zotero 数据目录的 `zotero-wpsnote-sync-state.json`（原子写 + 备份）；常规同步不再重写大体积 pref，prefs 仅保留降级快照。
- **MCP 配置验证**：粘贴 MCP JSON 后可一键「验证配置」（格式结构 + 真实连接测试），防复制粘贴错误。
- **语义富文本输出**：内容按 WPS 原生块渲染（高亮块、分栏、表格、引用、代码块），而非拍平纯文本。
- **自动同步触发**：按标签自动同步；元数据/批注/子笔记修改后数秒内自动重新同步（AI 工具写入的子笔记改动也能触发）。
- **并发控制**：批量同步支持可配置并发数，避免触发 WPS 限流。
- **MCP Server 对外端点**：插件在本机 `http://127.0.0.1:23119/wpsnote/mcp`（Streamable HTTP）提供 MCP 端点，供 Claude、llm-for-zotero 等外部 AI 客户端读取同步状态、检出 WPS 改动，并在设置中显式开启后触发同步/回流。写工具默认关闭，且必须配置非空访问令牌（设置页提供一键生成）；仅接受回环 Host 头，并保留 Zotero 10 内置的浏览器请求拦截。
- **AI 对话式同步**：向 llm-for-zotero 注册 `wps_sync_status`、`wps_poll_changes`、`wps_sync_item`、`wps_pull_note` 四个 agent 工具，可在对话中让 AI 代为同步或回流（写操作需聊天内确认卡）。注册以对方 `listTools()` 为准并自动对账补注册。条目 key 支持 `libraryID:itemKey` 形式以覆盖群组库；`wps_poll_changes` 为严格只读（不清映射、不弹窗）。
- **Better Notes 笔记链接转换**：子笔记中的 Better Notes `zotero://note/u/<KEY>/` 链接自动改写为目标笔记的 WPS 可点击链接；未同步或死链降级为纯文本。

## 环境要求

- Zotero 10+（strict_min_version 为 10.0；已在 Zotero 10 上验证）
- Node.js LTS（仅开发 / 构建需要）
- WPS 笔记 MCP API Key（云端或本地 streamable_http 端点）和/或 Craft API Token
- 可选：llm-for-zotero 插件 **3.9.22+**（AI 分析，以及它转出的 MinerU Markdown 作为高质量正文；已在 Zotero 10 + 3.9.22 上验证）

## 快速开始

### 安装与配置

1. 安装依赖并启动开发环境：

   ```sh
   npm install
   cp .env.example .env
   npm start
   ```

   该命令会自动构建插件、启动 Zotero 并开启热重载。

2. 在 **编辑 → 首选项 → Zotero → WPS/Craft 笔记同步 → 加工** 标签页填入
   WPS API Key / 端点、Craft API Link / Token，并勾选同步目标（WPS / Craft / 双目标）。
3. 选中条目，右键 **文献笔记** 子菜单即可开始。

### 日常使用：四阶段生命周期

插件围绕「把一篇文献变成一份可持续维护的结构化笔记」组织菜单与设置：

| 阶段   | 入口                                           | 说明                                                                        |
| ------ | ---------------------------------------------- | --------------------------------------------------------------------------- |
| ① 成稿 | 生成 / 更新笔记、强制重建笔记、更多 → 快捷分析 | 模板渲染 + 批注聚合生成结构化笔记并推送；AI 分析产出「AI 分析」子笔记并推送 |
| ② 加工 | 在 WPS / Craft 中继续编辑                      | 笔记外派到 WPS 笔记 / Craft 文档续写                                        |
| ③ 对齐 | 取回修改、笔记档案                             | Zotero / WPS / Craft 三方冲突检测与增量合并；档案窗口一览成稿与对齐状态     |
| ④ 沉淀 | MCP Server                                     | 外部 Agent 经 MCP 读取同步状态，并在显式开启后触发同步 / 回流               |

文件夹右键可批量生成 / 更新该文件夹下全部条目的笔记。

## 构建

```sh
npm run build
```

构建产物位于 `.scaffold/build/`。

## 测试

```sh
npm run test:unit       # 单元测试
npm run test:contract   # 分析 i18n 键覆盖、旧键禁用与 prompt 占位符
```

## 配置说明

在 Zotero 中打开 **编辑 → 首选项 → Zotero → WPS/Craft 笔记同步**，
设置页按笔记生命周期分为四个标签页：

### 成稿（笔记内容与 AI）

| 首选项          | 说明                                    |
| --------------- | --------------------------------------- |
| 同步内容开关    | 摘要、附件、PDF 批注、标签、子笔记      |
| 标题 / 正文模板 | 使用模板语法自定义输出格式              |
| 阅读批注预设    | 模板预设（full 等）                     |
| 颜色语义映射    | 批注颜色 → 语义标签                     |
| 分析指令        | 新增 / 编辑指令，指定右键快捷用的默认项 |

### 加工（同步目标与连接）

| 首选项                 | 说明                                             |
| ---------------------- | ------------------------------------------------ |
| 同步目标               | WPS 笔记 / Craft 文档 / 双目标                   |
| MCP 接口类型           | 云端 MCP 或本地 streamable_http                  |
| 端点 / 密钥            | WPS MCP 端点与 API Key / 本地 Token              |
| Craft API Link / Token | Craft 接入（Token 加密存储）                     |
| Craft 文献索引         | 可选：为每篇 Zotero 文献维护一行 Collection 索引 |
| 默认标签               | 每次同步时附加的标签                             |
| 同步并发数             | 批量同步并行数（建议 1–5）                       |
| 更新已存在的笔记       | 更新已有笔记，而非创建新笔记                     |
| Craft 按标签归档       | 按条目首标签归档到 Craft 文件夹                  |

### Craft 文献索引（可选）

在设置页打开 Craft 文献索引区域。除非已经核对过安全的目标 Collection，否则请保持关闭。推荐按以下顺序操作：

1. 读取可用 Collection，选择目标，或手动填写 Collection ID。
2. 读取目标的文本字段，映射必填的身份字段和详情链接字段，再按需映射可选元数据字段。未映射的 Collection 属性会保留。
3. 点击本页“应用更改”保存配置。之后，确认单条 Craft 同步时会更新一行索引；原有详情文档同步独立运行，本功能不会上传附件。
4. 没有合适的 Collection 时，先检查标准模板预览，再单独确认创建。创建会向 Craft 写入新的 Collection，但不会自动启用或保存索引配置。

Collection 发现和字段读取都是只读操作。索引写入失败或结果未知时，不会回滚已经成功的详情文档写入；请先查看状态再决定是否重试。本预发布版本尚未在真实目标上证明 Craft Collection 写入兼容性。

### 对齐（增量、冲突与自动同步）

| 首选项       | 说明                                        |
| ------------ | ------------------------------------------- |
| 增量同步     | 以渲染正文 hash 跳过未变化内容              |
| 冲突时提示   | Zotero / 远端 / 双端三方冲突时询问处理方式  |
| 自动同步     | 标签触发 / 修改触发 / 限定文献库            |
| 远端改动轮询 | 定期检测 WPS / Craft 手改并提醒「取回修改」 |

### 沉淀（MCP 出口）

| 首选项 | 说明 |
| ------ | ---- |

| MCP Server 写操作 | 允许外部 MCP 客户端调用同步 / 回流工具（默认关闭） |
| MCP Server 令牌 | 开启写操作时必填：要求 MCP 客户端携带的访问令牌，可一键生成 |

### 模板语法

变量使用双大括号，原样输出 XML 使用三大括号：

```text
{{title}}
{{{abstractParagraph}}}
```

条件判断：

```text
{{#if hasAbstract}}
<h2>摘要</h2>
{{{abstractParagraph}}}
{{/if}}
```

循环：

```text
{{#each attachments}}
<p>{{title}}</p>
{{/each}}
```

常用变量包括 `title`、`authors`、`yearOrDate`、`publicationTitle`、`itemType`、`DOI`、`url`、`citeKey`、`itemKey`、`abstractParagraph`、`doiLink`、`urlLink`、`hasAnnotations`、`annotationGroupsByColor`、`hasNotes`、`contentParagraph`、`hasTags` 等。

## 项目结构

```text
.
├── addon/              # 插件静态资源（manifest、bootstrap、UI、本地化）
├── src/                # TypeScript 源码
│   ├── modules/        # 业务模块（同步引擎、MCP 客户端、UI 等）
│   └── utils/          # 工具函数（模板引擎、XML 辅助、偏好设置）
├── test/               # 单元测试
├── typings/            # TypeScript 类型声明
└── zotero-plugin.config.ts
```

## AI 分析

把论文交给 llm-for-zotero 分析，产出 Markdown 笔记并同步到 WPS / Craft。

工作机制：

- **分析指令由你维护**：设置 → 草案 → 笔记内容、模板与分析指令中维护一份指令（prompt 或 skill 文本）。每条指令就是一句「告诉 AI 该怎么处理这篇论文」——**单轮**模式把正文和指令一次性发给你在 llm-for-zotero 里配好的模型；**Agent** 模式交给它的 `runTurn`，适合要读原图、跑脚本的任务。首次启动预置四条（写作方法拆解 / 中文摘要 + 要点 / 审稿意见式挑问题 / 深度精读），可随意改内容、换默认项，或全部删掉自己写。

- **正文优先取 MinerU Markdown**：按 llm-for-zotero 自己的读取顺序取正文——`{数据目录}/llm-for-zotero-mineru/{附件 ID}/full.md` → 条目里的 `[LLM for Zotero] MinerU cache ….zip` 子附件 → Zotero PDF 解析器抽文本 → 条目摘要。取不到 Markdown 时会顺手把这篇 PDF 排进对方的自动解析队列，**不阻塞等待**——下一次分析就有 Markdown 了，谁也不用对着进度条发呆。

- **快捷分析**支持对一篇或多篇文献使用★默认指令。选中文献后，右键选择**文献笔记 → 更多 → 快捷分析**。如需换用其他指令，请先在设置中将其设为默认指令。

- **产出一条子笔记**：结果写成每篇一条「AI 分析」子笔记，重复分析时原地更新而不是堆积；写完交给现有同步链，和批注一起落到 WPS 笔记 / Craft。

- **模型配置只在 llm-for-zotero**：单轮模式直接读你在那边配好的模型（provider groups / last used），换模型只改一处。

## 致谢

本插件基于 [windingwind](https://github.com/windingwind) 的 [Zotero Plugin Template](https://github.com/windingwind/zotero-plugin-template) 构建，并使用了以下开源项目：

- [zotero-plugin-toolkit](https://github.com/windingwind/zotero-plugin-toolkit)
- [zotero-plugin-scaffold](https://github.com/northword/zotero-plugin-scaffold)
- [zotero-types](https://github.com/windingwind/zotero-types)

## 许可证

本项目采用 GNU Affero General Public License v3.0 或更新版本（AGPL-3.0+）授权。完整文本见 [LICENSE](../LICENSE)。
