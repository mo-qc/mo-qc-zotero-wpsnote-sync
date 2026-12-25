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
- **去重更新**：通过本地 item-key → note-id 映射表更新已有 WPS 笔记，映射失效时会保留原关联供核对。
- **同步历史**：查看最近同步状态、WPS 笔记 ID 和错误信息。
- **可取消进度**：关闭同步进度窗口即可取消当前同步。
- **文件夹同步**：支持一次性同步整个分类/文件夹。
- **模板自定义**：使用类 Mustache 模板引擎自定义笔记标题与正文，内置预设模板，并可用当前选中文献做实时渲染预览。
- **受控双向同步**：后台轮询比对 WPS 端 `update_time`，发现改动先提醒再拉取；手动「从 WPS 拉取」把笔记写回 Zotero 子笔记，重复拉取复用同一篇（不堆重复）。
- **映射自愈**：WPS 笔记 ID 冗余写入条目 extra 字段，映射存储丢失后可自动恢复。
- **持久化映射存储**：映射主键为 `libraryID:itemKey`（群组库与个人库不再互相覆盖），保存在 Zotero 数据目录的 `zotero-wpsnote-sync-state.json`（原子写 + 备份）；常规同步不再重写大体积 pref，prefs 仅保留降级快照。
- **WPS 连接设置**：云端可直接填写访问凭证并测试笔记列表。已有本地连接可以继续选择「自定义 MCP（JSON）」。
- **语义富文本输出**：内容按 WPS 原生块渲染（高亮块、分栏、表格、引用、代码块），而非拍平纯文本。
- **自动同步触发**：按标签自动同步；元数据/批注/子笔记修改后数秒内自动重新同步（AI 工具写入的子笔记改动也能触发）。
- **并发控制**：批量同步支持可配置并发数，避免触发 WPS 限流。
- **MCP Server 对外端点**：插件在本机 `http://127.0.0.1:23119/wpsnote/mcp`（Streamable HTTP）提供 MCP 端点，供 Claude、llm-for-zotero 等外部 AI 客户端读取同步状态、检出 WPS 改动，并在设置中显式开启后触发同步/回流。写工具默认关闭，且必须配置非空访问令牌（设置页提供一键生成）；仅接受回环 Host 头，并保留 Zotero 10 内置的浏览器请求拦截。
- **AI 对话式同步**：向 llm-for-zotero 注册 `wps_sync_status`、`wps_poll_changes`、`wps_sync_item`、`wps_pull_note` 四个 agent 工具，可在对话中让 AI 代为同步或回流（需要确认的写操作在插件界面执行）。注册以对方 `listTools()` 为准并自动对账补注册。条目 key 支持 `libraryID:itemKey` 形式以覆盖群组库；`wps_poll_changes` 为严格只读（不清映射、不弹窗）。
- **Better Notes 笔记链接转换**：子笔记中的 Better Notes `zotero://note/u/<KEY>/` 链接自动改写为目标笔记的 WPS 可点击链接；未同步或死链降级为纯文本。

## 环境要求

- Zotero 10+（strict_min_version 为 10.0；已在 Zotero 10 上验证）
- Node.js LTS（仅开发 / 构建需要）
- WPS 笔记 MCP API Key（云端或本地 streamable_http 端点）和/或 Craft API Token
- 可选：llm-for-zotero 插件 **3.9.22+** 用于分析及辅助同步指令

## 快速开始

### 安装与配置

1. 安装依赖并启动开发环境：

   ```sh
   npm install
   cp .env.example .env
   npm start
   ```

   该命令会自动构建插件、启动 Zotero 并开启热重载。

2. 打开 **工具 → 笔记同步设置**。在「同步目标」启用 Craft 或 WPS，填写对应连接并测试。Craft 的归档位置可以从当前连接允许访问的文件夹中选择。
3. 在 Zotero 中选中文献或笔记，右键选择 **笔记同步 → 同步到…**。要同步整个文件夹，在 Zotero 左侧对文件夹右键，核对条目数与目标后确认。

### 日常同步

1. 在 Zotero 选中文献、子笔记或独立笔记，用右键菜单同步到已启用的目标。单独选中的笔记使用自己的映射。文献与其子笔记同时选中时，文献正文略过这些单独同步的子笔记。
2. 在 Craft 或 WPS 阅读和编辑。同步器只更新可核实的受管区，标记之后的内容可继续编辑。
3. 将修改取回 Zotero 时，插件创建或更新独立的回流快照。快照已有本地修改时另建副本。文献聚合默认略过回流快照，可单独选中快照推送。
4. 在同步历史查看每个目标的结果和 Craft 索引状态。索引失败可单独重试。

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
设置页提供「同步目标」「Craft 索引」「笔记内容」「自动同步与提醒」和「导出与高级」。

### 笔记内容

| 首选项          | 说明                               |
| --------------- | ---------------------------------- |
| 同步内容开关    | 摘要、附件、PDF 批注、标签、子笔记 |
| 标题 / 正文模板 | 使用模板语法自定义输出格式         |
| 阅读批注预设    | 模板预设（full 等）                |
| 颜色语义映射    | 批注颜色 → 语义标签                |

### 同步目标

| 首选项                 | 说明                                             |
| ---------------------- | ------------------------------------------------ |
| 同步目标               | WPS 笔记 / Craft 文档 / 双目标                   |
| WPS 连接方式           | 官方云端访问凭证或自定义 MCP JSON                |
| WPS 连接测试           | 通过真实笔记列表验证连接                         |
| Craft API Link / Token | Craft 接入（Token 加密存储）                     |
| Craft 文献索引         | 可选：为每篇 Zotero 文献维护一行 Collection 索引 |
| 默认标签               | 每次同步时附加的标签                             |
| 同步并发数             | 批量同步并行数（建议 1–5）                       |
| 更新已存在的笔记       | 更新已有笔记，而非创建新笔记                     |
| Craft 按标签归档       | 按条目首标签归档到 Craft 文件夹                  |

### Craft 文献索引（可选）

在设置中打开「Craft 索引」。在工作区添加、移除、重命名或调整 Zotero 字段的顺序，下面会预览生成的列。模板草稿可以导出为 JSON，下次继续编辑或用于其他 Craft 文档。

读取 Craft 文档列表并按名称选择目标，然后点击「创建并启用索引」。插件会创建 Collection，读回核对字段，再把它设为 Craft 同步目标。以后同步的正文放在该 Collection 对应行的详情页。

如果已经有可用的 Collection，可以展开「关联已有 Collection」，读取并映射字段。Zotero 标识必填，用来匹配条目。

### 自动同步与提醒

| 首选项       | 说明                                        |
| ------------ | ------------------------------------------- |
| 增量同步     | 以渲染正文 hash 跳过未变化内容              |
| 冲突时提示   | Zotero / 远端 / 双端三方冲突时询问处理方式  |
| 自动同步     | 标签触发 / 修改触发 / 限定文献库            |
| 远端改动轮询 | 定期检测 WPS / Craft 手改并提醒「取回修改」 |

### 导出与高级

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
│   │   ├── sync/       # 目标写入、恢复、回读与结果
│   │   └── ui/         # 菜单、设置、对话框与同步通知
│   └── utils/          # 工具函数（模板引擎、XML 辅助、偏好设置）
├── test/               # 单元测试
├── typings/            # TypeScript 类型声明
└── zotero-plugin.config.ts
```

各功能的入口、排错路径和对应测试见[项目架构与开发导航](HANDOFF.md)。

## LLM for Zotero 与旧草稿

在 LLM for Zotero 中设置提示词、加工原文并保存 Zotero 笔记。回到本插件同步成品笔记。旧 PKO 草稿可从条目菜单只读查看并复制为 Markdown。

## 致谢

本插件基于 [windingwind](https://github.com/windingwind) 的 [Zotero Plugin Template](https://github.com/windingwind/zotero-plugin-template) 构建，并使用了以下开源项目：

- [zotero-plugin-toolkit](https://github.com/windingwind/zotero-plugin-toolkit)
- [zotero-plugin-scaffold](https://github.com/northword/zotero-plugin-scaffold)
- [zotero-types](https://github.com/windingwind/zotero-types)

## 许可证

本项目采用 GNU Affero General Public License v3.0 或更新版本（AGPL-3.0+）授权。完整文本见 [LICENSE](../LICENSE)。
