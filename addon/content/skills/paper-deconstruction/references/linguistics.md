# 语料库语言学与文体量化拆解（可选增强模块）

本说明为 `拆语言`（[language.md](language.md)）提供**客观、可复现的语料库语言学量化观察工具**。它不替代对论证功能、证据强度和原文例句的人工语义拆解，也不把单篇或某一组范文的指标变成适用于一切刊会与学科的硬红线；它的核心用法是 **「统计发现 → 回看原句 → 判断是否值得改」**。

## 1. 四个理论来源与核心维度

| 维度 | 理论 / 方法来源 | 量化内容 | 在拆解与改稿中的用途 |
|---|---|---|---|
| **语法与语域多维特征（67 维）** | Douglas Biber 多维分析（MD Analysis；Reinhart et al., *PNAS* 2025，`pybiber`） | 每千词的 67 项词法—语法—修辞特征：时态体貌、人称代词、被动语态、名词化（`f_14_nominalizations`）、定语形容词、18 类从句与**现在分词伴随状语**（`f_25_present_participle` 等）；严格按上游 `pybiber` 规则区分 `MATTR(100)` 与短文本 `TTR(<=200alpha)`，跨长度不混比 | 识别目标刊会的语域特征（如信息压缩度、被动/主动倾向）；排查常见合成腔（如名词化、前置形容词堆叠或句尾 `, V-ing` 分词从句过载） |
| **句法模板压缩比与重复率** | Syntactic Templates（Shaib et al., *EMNLP* 2024） | ① **`pos_zlib_cr`**（受 `CR-POS` 启发，用 zlib 压缩词性序列，原论文使用 gzip）；② **`pos4_ngram_rep` / `pos5_ngram_rep`**（词性 4-gram / 5-gram 重复率）；③ 相邻段落首部的句法/词汇骨架同构检测 | 即使换掉高频词汇，也能识别重复句型和相邻段落开头的相似结构 |
| **学术元话语与立场配比** | Ken Hyland Metadiscourse（Stance & Engagement） | 谦抑词（Hedges）、断言词（Boosters）、谦抑/断言比、自我指称（Self-mentions）、逻辑过渡词（Transitions）与释义词（Code glosses）的密度 | 观察范文如何在引言、方法、结果、局限间切换主张强弱，避免全篇过度武断或连接词均匀堆砌 |
| **句法负荷与局部连贯** | Dependency Distance（依存距离）与相邻句实词重叠（参考 TAACO / TextDescriptives） | 句长均值与变异系数（CV）、短句占比、平均依存距离（MDD）、相邻句实词重叠率 | 衡量句子阅读负荷与长短句节奏起伏，观察句间信息推进是否过于跳跃或过于机械粘连 |

## 2. 本地命令行用法与输入优先级

脚本位置：`SKILL_DIR/scripts/linguistics.py`

* **推荐输入优先级**：优先传入本技能拆解流程已核对边界的 **`record.json`**（默认仅取 `in_main_body: true` 且 `count_in_body: true` 的正文段落，避免把免责声明、页眉或图注算进正文）；也支持多文件 `.tex`（先去行首与行尾注释，再递归展开**仅限稿件根目录内**的 `\input`/`\include`）、`.md`（过滤虚构/免责声明块与尾部章节）、`.txt` 与 `.pdf`（默认剥离 `References`/`Appendix` 尾部，可用 `--full-text` 保留全文）。
* **直接读取 PDF 的边界**。默认根据独立的参考文献、附录和补充材料标题切分正文。标题被扫描、错序或遗漏时，使用已核对的 `record.json`。
* **防覆盖保护**：`profile --output` 与 `compare --json` 均复用 `library.py` 的 `protected_paths` + `samefile()` 守卫，覆盖保护输入稿件、展开子文件、`source/` 目录、`materials[].source.asset` 登记的外部资产以及 `--baseline` 文件。
* **同口径比较守卫**：`compare` 前自动核对分析引擎（`spacy_*` vs 纯 Python）、spaCy 模型与 `body_only` 范围；口径不一致时跳过受影响指标的 Z-score 并明确提示。
* **旧画像兼容性**。旧画像缺少 TTR/MATTR 方法标记时，`compare` 跳过词汇多样性，继续比较其他可比指标，并提示用原范文重新运行 `profile` 生成画像。
* **自动降级**：若环境装有 `spacy` + `en_core_web_sm` + `pybiber`（需 `polars<2`），自动运行完整 67 维模式；若缺少 `spacy` 或语言模型，自动降级至**纯 Python 基础模式**（输出句长节奏、Hyland 元话语、相邻句重叠率与段落首词撞车，并在 stderr 明确提示缺失项与安装命令）。

在运行脚本的 Python 环境中安装完整分析所需的依赖。直接读取 PDF 时还需要 PyMuPDF。

```bash
python -m pip install spacy pybiber "polars<2"
python -m spacy download en_core_web_sm
python -m pip install pymupdf
```

```powershell
# 1. 拆解已核对的范文 record.json 或原稿，生成客观语言学画像并保存为基线 JSON
<PYTHON_NLP> SKILL_DIR/scripts/linguistics.py profile LIBRARY/papers/PAPER_1/record.json PAPER_2.tex --output work/venue_baseline.json

# 2. 将当前草稿与用户自选的范文组基线做对比，输出偏离最大的 Top-N 语法特征与具体例句定位
<PYTHON_NLP> SKILL_DIR/scripts/linguistics.py compare draft.tex --baseline work/venue_baseline.json --top 12
```

## 3. 解释边界与使用原则

1. **按样本范围解读**。指标分布随刊会、文章类型和章节变化。报告时写明样本范围、样本量与各指标的计算方法，如 `MATTR(100)` 或 `TTR(<=200alpha)`。
2. **「统计发现 → 回看原句 → 判断是否值得改」**：高 Z-score（如 `|z| ≥ 1.5`）只代表“值得回到对应原句核对是否妨碍论证”，绝不要求机械把所有指标强行拉向均值，更不得为了拉低前置形容词或词频而把学科内地道短复合名词（如 `safety rules`、`time windows`）硬拆成拗口的 `A of B / A in B` 表达。
3. **隐私与项目隔离**：本工具不内置任何特定项目的基线文件或私有论文；不同项目应把各自范文生成的基线 JSON 存放在各自项目工作区（如 `work/` 或 `outputs/`）。
