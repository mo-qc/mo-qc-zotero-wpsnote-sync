---
name: paper-deconstruction
description: 从本地 Zotero 按论文名称、分类集合或全库拆解论文正文，也可按刊会、专业、年份和文章类型寻找范文。分析结构、句间与段间逻辑、语言风格和版面细节，支持讲解、素材入库、多篇比较和生成独立写作 Skill。普通内容摘要、全文翻译或审稿任务不单独触发。
---

# 论文拆解与写作素材库

以用户的研究材料和投稿目标为依据，学习范文如何组织与表达研究。主流程为：**选范文 → 取得全文与原始版面 → 结构 → 逻辑 → 语言 → 细节 → 讲解与素材入库 → 按写作需求检索**。

## 任务入口

- 用户给出题目、方向或投稿目标：先选范文，再拆解。用户给出特定论文：确认其与目标的匹配度，直接检查原文。
- 用户要求读取 Zotero 并拆解时，按 [zotero.md](references/zotero.md) 处理指定论文或分类集合及其子集合。未限定范围时处理全库。每篇先确认正文 PDF，排除独立补充材料，再进入四层拆解。
- 默认完整四层拆解、中文讲解与本地素材入库；用户指定分析范围、语言、交付形式或只讲解不入库时遵从其选择。
- 从当前请求和已有材料提取用户关心的刊会及赛道、专业及子方向、年份、文章类型、正文语言和目标章节。区分指定的筛选条件与可调整的偏好。缺失信息只有会改变选文或指南时才询问，同时继续检查已有材料。
- 已有素材库时先检索相关记录，避免重复解析。区分同一论文的预印本、录用稿和正式出版版本，说明使用的是哪一版。
- 用户要形成自己的写作方法、按目标刊会指导起草，或比较一组范文的写法时，按 [writing-guide.md](references/writing-guide.md) 汇总为可直接用于当前写作的指南。指南交付后可询问一次是否创建独立写作 Skill；用户已选择时直接遵从。
- 单独索取句式、表格范例、章节安排或库内检索时，只读取相应参考文件，保留来源，不补做无关分析。

## 按阶段读取

| 阶段 | 需要的参考 | 实际成果 |
|---|---|---|
| 选择与取得范文 | [selection.md](references/selection.md) | 候选表、选择理由、全文与出版信息 |
| 拆结构 | [structure.md](references/structure.md) | 标题树、段落数、篇幅比例、图文分布 |
| 拆逻辑 | [logic.md](references/logic.md) | 逐段功能、删除后的损失、段间关系、关键句间衔接与全文论证线 |
| 拆语言 | [language.md](references/language.md)、[linguistics.md](references/linguistics.md)（可选量化） | 四类功能句式、语言风格、语料库语言学定量画像、原文依据和使用条件 |
| 拆细节 | [details.md](references/details.md) | 原表原图、图表安排、引用嵌入、排版观察 |
| 讲解、入库与辅助撰写 | [library.md](references/library.md) | 可对照的讲解、record.json、可检索素材与复用说明 |
| 定制写作指南与可选 Skill | [writing-guide.md](references/writing-guide.md) | 适用范围、分节写法、来源与条件，以及经用户选择创建的独立写作 Skill |

完整拆解按上述顺序执行。第一遍结构分析只识别标题、段落边界和版面块，不提前将正文意思或段落功能当作结构发现；功能标签在逻辑层完成后可以回填骨架图。

## 工具与原文处理

1. 检索和下载优先使用当前可用的文献工具及官方刊会来源。需要访问互联网时遵循已安装的互联网访问技能路由。适合的已有能力包括文献检索、合法全文下载、arXiv、MinerU、PDF 工具；按实际返回内容验收，不假定工具已安装或能取到所有全文。
2. 正式出版社 HTML/结构化 XML 可用于获取段落和引用。PDF 优先复用能返回完整正文、页号、结构及图片的解析器；现有解析结果足够时不同时安装多套解析器。Docling 可补充结构和图表导出；GROBID 可在确有需要时补引文与段落结构。
3. 同时保存可读正文和原始版面。Markdown/HTML 用于阅读，原 PDF、原页和完整图表裁剪用于排版观察。只有纯文本时不猜测字体、栏数、小数位或图表位置。
4. 读完任务范围内正文；检查分页、截断提示、末尾与参考文献位置，继续取回遗漏内容。摘要、检索片段和问答证据块不足以代表全文。附录与补充材料按用途另行阅读与统计。
5. 将抽取的行和块核对为逻辑段落，尤其检查双栏阅读顺序、跨页续段、列表、公式和题注。为章节、段落及素材分配可读局部编号，保存原文定位；没有可靠页码或坐标时填空并使用章节及文本定位，不编造页号。
6. 图表直接从原始文档保存完整原件、题注和表注。不得用生成图像重绘原表作为原件，也不以 CSV 或模型描述替代原表视觉样例。

有缺失时给出已完成部分和缺失范围，仍可保存 partial 记录。不能从模型记忆补原文、段落数、统计数据或图表；不能将 partial 记录称为完整拆解。

## 分析与复用规则

- 按用户指定条件选文。未指定时间时优先近三年，不足可扩展至五年。Most Read/Most Cited 只是发现入口，候选仍须核对全文。
- 篇幅比例注明正文分母、排除项和字/词口径；原文观察与目标投稿规定分别记录。用户提供的示例比例、段数、统计符号和句子均非通用要求。
- 每个分析范围内的正文段落应有主功能与删除后的损失，允许辅助功能。段间关系必须解释它如何推动论证，不能只列标签。
- 语言素材分为引入、陈述发现、转折让步、收尾四类，并可按用途细分。带出处的短原文用于说明；写作模板重新抽象功能结构。不能靠只换变量、系数或对象名称照搬原文独特表达。
- 为可复用元素记录适用条件。有关显著性、预测、因果、机制和局限的措辞只能用于用户证据支持的场景。
- 区分原文观察、分析推断和复用建议。多篇范文的共同做法和差异分别总结，不把单篇经验宣布为刊会规则。
- 辅助撰写先明确用户自己的研究问题、结果和论点，再检索结构、段落任务、句式或图表样例。输出新组织的文本并说明采用了哪些素材，事实与引文依据回到相应研究材料。

## 本地执行

素材库目录、记录字段和输出见 [library.md](references/library.md)。英文语言画像的依赖、输入和指标见 [linguistics.md](references/linguistics.md)。将下方 `SKILL_DIR` 替换为本技能目录，`LIBRARY` 替换为本次用户指定或项目内的素材库。

```text
python SKILL_DIR/scripts/library.py measure LIBRARY/papers/PAPER_ID/record.json --output LIBRARY/papers/PAPER_ID/measurements.json
python SKILL_DIR/scripts/library.py index LIBRARY --output LIBRARY/index.json
python SKILL_DIR/scripts/library.py search LIBRARY/index.json --query "研究缺口" --kind logic --venue-type conference
python SKILL_DIR/scripts/linguistics.py profile PAPER_1.pdf PAPER_2.tex --output work/corpus_profile.json
python SKILL_DIR/scripts/linguistics.py compare DRAFT.tex --baseline work/corpus_profile.json --top 12
```

素材库脚本根据已核对的段落记录统计。索引使用普通文件，按关键词和元数据检索。语言画像提供量化观察，解释结果时回到原文核对。

## 交付

完整任务交付：候选与选择理由、四层拆解及骨架/逻辑图、关键原图表、面向写作的讲解、素材库位置及检索示例。用户可以在原文与讲解间对照，并回查每条入库素材的出处和使用条件。

中间文件放任务工作区的 work/。用户成果放其指定目录或项目的 outputs/；长期库沿用用户指定位置。新库没有指定位置时可建在当前项目的 outputs/paper-materials/ 并说明位置，不写到未经指定的个人主目录。默认只存本地，不新增公开分享或发布动作。

## 参考工程的定位

本技能的方法以用户四层流程为主。[Docling](https://github.com/docling-project/docling) 与 [MinerU](https://github.com/opendatalab/MinerU) 用于解析思路，[GROBID](https://github.com/grobidOrg/grobid) 用于引文结构，[PaperQA2](https://github.com/Future-House/paper-qa) 用于来源关联，[venue-templates](https://github.com/K-Dense-AI/scientific-agent-skills/tree/main/skills/venue-templates) 用于投稿目标适配，[PaperForge](https://github.com/FeijiangHan/PaperForge) 用于论证解释。它们不是必须安装的依赖；本技能不复制其完整流程，也不自动引入 hash、冻结 contract、baseline、gate 或逐条人工审批。
