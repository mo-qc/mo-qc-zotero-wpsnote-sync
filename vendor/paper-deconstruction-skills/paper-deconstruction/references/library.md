# 讲解、素材入库与写作复用

## 目录与定位

沿用用户指定的库；新库没有指定位置时可使用当前项目的 `outputs/paper-materials/` 并告知用户。skill 的说明和脚本留在技能目录，论文资料留在素材库，两者分开。中间处理和试验放 `work/`；不把测试数据当用户已选范文。

```text
paper-materials/
  index.json
  selection.md
  papers/
    PAPER_ID/
      record.json
      analysis.md
      measurements.json
      source/
        paper.pdf
        body.md
        publication-page.html
        assets/
          table-1.png
          figure-1.png
```

仅创建实际需要且有内容的文件。没有 PDF 时不创建空 PDF；只有 PDF 时不假称取得官方 HTML。PDF、正文、原图表和分析记录保留来源对应关系。裁剪应包含完整内容及题注/表注；续页表可保存多张并关联同一表号。

论文优先用 DOI 或正式论文集编号作为身份，目录名用其可读、安全的文件名形式；没有标识时用作者、年份、短标题。已有记录先比对自然标识和版本，避免重复建库。不同版本说明相互关系，不悄悄覆盖用户原件。章节、段落和素材使用局部可读编号，例如 `sec-1`、`sec-1-p01`、`lang-01`，不增加内容 hash。

`page` 始终是源 PDF 的 1 起始物理页号；`printed_page` 另记论文印刷页码（数字或字符串）。无可靠物理页码时用 `null`，保存章节/段号/短文本定位。不能将 HTML 分块序号当 PDF 页号。

## 记录格式

每篇一个 UTF-8 `record.json`。下面定义公共字段；未知内容用 `null`、空数组或明确缺失说明，不编造。字符串字段提供实际内容，段落 `text` 来自核对的原文。`source.coverage` 表示全文取得范围，不表示四层分析已经完成。

| 对象 | 字段与意义 |
|---|---|
| `paper` | `id`、`title`、`authors` 数组、`year` 整数、`venue`、`venue_type`（`journal`/`conference`/`preprint`）、`article_type`、`directions` 数组、`doi`、`url`、`version`、`selection_reason` |
| `source` | `text_path`、`pdf_path` 为相对 record 所在目录的路径；`coverage` 为 `complete` 或 `partial`；`notes` 数组说明取得范围、段落校对、计量排除项和异常 |
| `sections` | 平铺章节数组，含 `id`、`title`、`parent_id`（顶层为 `null`）、`in_main_body` 布尔值、`paragraphs` 数组。每个段落只放在它直接所属的节中，不能重复放入父节 |
| `paragraphs` | `id`、`text`、`page`、`printed_page`、`location`、`count_in_body`、`main_function`、`supporting_functions` 数组、`omission_loss`、`relations` 数组、`evidence`、`interpretation`、`reuse`、`conditions` 数组 |
| `relations` | 每项含 `to`（被关联的段落 id）、`type`（递进/对照/回答/论证/转折/强调/收束等）和 `explanation`，说明段落之间具体怎样衔接 |
| `materials` | 可独立检索的素材数组，字段见下一表 |
| `venue_requirements` | `checked_on`、官方 `url`、`notes` 数组。未核查时保留空值并说明，不用出版样式冒充现行规定 |

逻辑分析范围内段落设置 `count_in_body: true`；题注、表注、参考文献、摘要等作为独立非正文节保存或不混入正文段落。某些正文内的公式、列表和算法是否计量，应在 `source.notes` 说明并统一处理。`in_main_body` 控制每节直属段落是否进入正文分母；父节排除不会自动改变子节，请逐节设置。摘要、附录和其他非正文节按需单独统计。

每条素材结构：

| 字段 | 说明 |
|---|---|
| `id` | 当前论文内唯一的可读编号 |
| `kind` | `structure`、`logic`、`language`、`figure`、`table`、`citation`、`layout` |
| `function` | 写作功能标签，例如“引入/指出缺口”“结果/比较基线”“表格/主结果” |
| `section_id`、`paragraph_ids` | 原文关联章节及段落列表；没有关联章节时 `section_id` 可空 |
| `observed` | 范文中实际观察到的安排或表达 |
| `reusable` | 可迁移的结构、任务、抽象句式或呈现方法；不是照抄的原文内容 |
| `conditions` | 使用所需的研究类型、证据、数据、文章类型或其他条件 |
| `basis` | `observed` 或 `inferred`。原文观察与分析推断分开；复用建议存 `reusable` |
| `source` | `page`、`location`、`asset`、`url`、`excerpt`，可增加 `figure_number`、`printed_page` 或可靠 bbox。`asset` 为相对 record 目录的原图表路径；`excerpt` 只保留定位或说明所需的短片段 |

以下仅示意逻辑素材的字段形状，非真实论文拆解；写入库时替换为本次核对的具体记录：

```json
{
  "id": "logic-03",
  "kind": "logic",
  "function": "引言/指出缺口",
  "section_id": "sec-1",
  "paragraph_ids": ["sec-1-p03"],
  "observed": "这一段承接前文比较，指出此前方法尚未回答的问题，再提出本文任务。",
  "reusable": "先限定前作未解决的具体问题，再说明本文如何回应；不要只用泛泛的研究不足。",
  "conditions": ["用户材料能支持该问题尚未解决的判断"],
  "basis": "inferred",
  "source": {"page": null, "location": "Introduction，第3段", "asset": null, "url": null, "excerpt": null}
}
```

写完记录后核对段落、关系及图表编号是否能回到源文；缺失和不确定处说明范围。统计结果不能代替图表或引用位置的视觉检查。使用普通主键、类型和引用检查，不增加冻结 contract 或额外审批流程。

## 篇幅统计脚本

`scripts/library.py` 使用 Python 标准库，不需要额外包。它读取已经核对的逻辑段落，不会自动解析 PDF 或推断段落功能。

```text
python SKILL_DIR/scripts/library.py measure LIBRARY/papers/PAPER_ID/record.json --output LIBRARY/papers/PAPER_ID/measurements.json
```

默认不写文件，JSON 输出到 stdout；`--output` 指定结果文件，不修改原始记录。统计包含直属段落与子树汇总，父子不能重复加总：正文分母只取 `in_main_body: true` 的节中 `count_in_body: true` 的段落，每段一次。

计量单位为英文/Latin 词、单个汉字和数字 token 的混合单位；英文文章可近似词数，中文主要是字数。脚本会说明口径，不能宣称它就是刊会官方字数算法。数学符号、标题和图表视觉面积不在该指标中。原始版面面积另行观察。空正文不生成虚假比例。

输出报告正文计量、各节直属与子树段数/单位/比例、排除项、未填写功能或删除损失的段落，以及错误和警告。`source.coverage: partial` 应作为限制显式保留；不能因为可以计算比例就声称读完全文。必要时另注明不确定的跨页边界及比例可能变化的原因。

## 建索引和检索

```text
python SKILL_DIR/scripts/library.py index LIBRARY --output LIBRARY/index.json
python SKILL_DIR/scripts/library.py search LIBRARY/index.json --query "研究缺口" --kind logic
python SKILL_DIR/scripts/library.py search LIBRARY/index.json --function "陈述发现" --venue-type journal --year-from 2024
python SKILL_DIR/scripts/library.py search LIBRARY/index.json --kind table --direction "NLP" --venue "ACL"
```

年份示例只是命令参数，不是默认时间窗口。路径应由实际目录解析并正确引用。脚本只扫描 `papers/*/record.json`，索引分 `papers` 与 `materials`；保留书目信息、功能、条件、来源及 record 路径，不将整篇正文复制进索引。新增或修改记录后重建索引。

坏记录、重复身份或缺失资产必须通过输出的 `errors`/`warnings` 让用户和代理看到，不静默掩盖。一个可读取的索引可能仍是部分结果，先看状态和限制，再解释命中。

`search` 在素材及关联论文信息中作大小写不敏感的关键词检索；多条件取交集，支持 `--query`、`--function`、`--section`、`--venue-type`、`--venue`、`--year-from`、`--year-to`、`--direction`、`--kind`、`--limit`。返回素材和关联论文摘要，沿 record 路径查看原文。没有命中时说明无匹配，可建议放宽条件或补充范文，不编造库内素材。关键词检索不是向量语义检索。

## 面向写作的讲解

按结构→逻辑→语言→细节讲解，围绕可迁移写法：

1. 先展示骨架图与计量口径，说明作者把主要篇幅放在哪里、图表怎样配合文字。
2. 沿逐段功能线解释“这一段负责什么、删除后缺什么、如何接住前后段”，再展示问题→方法→证据→解释的全文论证线。
3. 展示四类句式，每条说明表达任务、抽象结构和使用条件；需要原文时给短片段及定位，不把范文发现当用户发现。
4. 对照原表/原图讲解精度、注释、题注及正文关联；引用和排版注明观察依据及当前官方要求。
5. 给用户指出本研究最可借鉴的安排，以及因研究设计、数据或投稿类型不同需要调整的部分。多篇时先各自拆清，再比较共同做法与差异。

讲解引用素材编号和原文位置，读者可一边看原文一边看解释。完整报告保留逐段明细；对话可以先展示重点，但不得把重点摘要声称为全部段落已分析。

## 后续辅助撰写

先从用户材料确定研究问题、结果和本段要承担的任务，再按投稿目标、方向、章节和功能检索素材。选择条件相符的元素，重新安排论证并写新文本。句式中的研究对象、方法、数值和引文必须来自用户证据或已核实来源；因果、预测、显著性和机制解释与研究设计相符。

记录使用了哪些素材及如何调整，便于用户回查。结构和表达借鉴与事实证据来源分别说明。一次检索不足时可补充范文，但不让旧素材覆盖用户更准确的新结果或新投稿要求。

可选接入 Zotero 保存论文、笔记和批注，或增加语义检索；初版文件库照常可用。连接外部服务时遵循该服务的实际授权与工具行为，不默认同步、公开或发布本地素材。
