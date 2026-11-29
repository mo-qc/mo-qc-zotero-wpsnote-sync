# 从 Zotero 本地 PDF 拆解

## 确定拆解范围

用户可以说「用 `$paper-deconstruction` 读取我的 Zotero 论文库，拆解『多智能体/医疗』集合中的论文」，也可以指定论文名称。要求拆解论文而未限定集合或论文时，默认处理所有本地 Zotero 库中的论文，集合范围包含子集合。一个条目同时出现在多个集合时只处理一次。同名集合可用层级路径或 Zotero 集合链接区分。若集合名和另一个集合的层级路径都匹配，脚本返回 `multiple_collections`。列出候选名称、路径和链接，请用户选定后用链接继续。

用 Python 3.10 或更新版本运行。论文选择器支持完整或部分题名、DOI、条目或附件的八位 key，以及 `zotero://select/…`、`zotero://open-pdf/…` 链接。题名优先匹配完整名称。若单篇请求匹配多个条目，用 DOI 或条目链接确认。

```bash
python SKILL_DIR/scripts/zotero_local.py "论文题名或 DOI"
python SKILL_DIR/scripts/zotero_local.py --collection "多智能体/医疗"
python SKILL_DIR/scripts/zotero_local.py --all
```

默认检查用户主目录下的 `Zotero`。自定义位置在 Zotero **设置 → 高级 → 文件和文件夹**中查看，把包含 `zotero.sqlite` 的目录传给 `--data-dir`。已存储附件从 Zotero 的 `storage` 子目录定位，链接附件如果使用相对路径，则把 Zotero 中设置的链接附件基目录传给 `--attachment-base-dir`。脚本使用 Python 标准库，以只读方式查询数据库，无需开启 Zotero 本地 API。 [Zotero 数据目录](https://www.zotero.org/support/zotero_data) · [SQLite 只读访问](https://www.zotero.org/support/dev/client_coding/direct_sqlite_database_access)

## 确认正文 PDF

1. 清单的 `pdfs` 包含附件名称、磁盘状态和角色。先排除 Zotero 附件标签已明确标为补充材料的 `role: supplement`。文件名看起来像补充材料时，只设置 `supplement_filename_hint`，附件仍需核对前几页。指定附件链接时仅核对指定附件。
2. 即使只剩一个候选，也要看 PDF 前几页与章节起始位置。用题名、作者或 DOI 对照 Zotero 条目，并确认文件有独立论文的正文结构或连续论证。只匹配题名不足以确定，因为补充材料也常沿用论文题名。遇到补充材料、Supporting Information 或独立附录的标题，或内容只由补充方法、图表和附录组成时，跳过。文本抽取看不清时，用本地渲染或 OCR 核对。仍无法确认时，标为待核对。
3. 如果多份候选都是同一论文的正文，按用户指定版本处理。用户未指定时，优先正式出版版，其次录用作者稿，再次预印本。版次或正文身份仍有歧义时，列出候选与原因。批量任务继续处理其他可以确认的论文。
4. `missing_file` 表示正文候选在磁盘上缺失，`supplement_only` 表示只有已识别的补充附件，`no_pdf` 表示无 PDF。记录缺失或待核对的原因。链接附件需要基目录时用 `--attachment-base-dir`。数据库被锁定时，可以在 Zotero 中打开 PDF 并提供文件路径，或关闭 Zotero 后重试。

## 接入四层拆解

1. 核对正文 PDF 后使用本地 PDF 解析工具，保留实际页码、原始版面和正文图表位置。按实际标题及版面标出参考文献、附录和补充材料边界。篇幅和语言统计优先使用已核对正文标记的 `record.json`。如用原 PDF 直接生成语言画像，先核对提取文本中的边界。需要 OCR 时用本地 OCR。用户另行指定在线解析服务时，才把 PDF 交给该服务。
2. 按 Skill 的结构、逻辑、语言、细节流程拆解。在素材库的 `source.notes` 中记录 Zotero 条目与附件链接、PDF 版次及已核对范围。入库时复用相同论文和版本的既有记录。需保存原件时，按素材库惯例复制到 `source/`，保留 Zotero 原件。
3. 取得或解析的正文不完整时，在 `source.coverage` 标为 `partial`。记录正式发表信息与本地文件版本的差异，方便按页复核。全库或集合任务用清单逐篇处理，清单过大时把 JSON 保存到工作目录分批读取，保留完整任务范围。交付时汇总已拆解、缺失正文和待核对的论文。
