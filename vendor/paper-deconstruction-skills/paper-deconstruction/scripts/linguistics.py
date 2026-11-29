"""
Generic Corpus-Linguistics & Stylometric Analyzer for Academic Paper Deconstruction.

Grounded in four peer-reviewed frameworks:
  1. Biber 67-feature grammatical & register profile (pybiber / spaCy; Reinhart et al., PNAS 2025)
  2. Syntactic template metrics: POS compression ratio (CR-POS via zlib; Shaib et al., EMNLP 2024),
     POS 4/5-gram repetition rate, and adjacent-paragraph opening skeleton check
  3. Hyland academic metadiscourse (hedges, boosters, self-mentions, transitions, code glosses)
  4. Syntactic load & local cohesion (Mean Dependency Distance, sentence-length CV, adjacent overlap)

Supports .json (paper-deconstruction record.json), .tex (with recursive \\input/\\include),
.md, .txt, and .pdf. Gracefully falls back to pure-Python analysis when spaCy is unavailable.

Usage:
  python linguistics.py profile record.json paper2.tex --output work/baseline.json
  python linguistics.py compare draft.tex --baseline work/baseline.json --top 12
"""

from __future__ import annotations

import argparse
import json
import math
import re
import statistics
import sys
import zlib
from collections import Counter
from pathlib import Path
from typing import Any

# Hyland-inspired academic metadiscourse lexicons
HYLAND_HEDGES_WORDS = {
    "may", "might", "could", "would", "suggest", "suggests", "suggested",
    "indicate", "indicates", "indicated", "appear", "appears", "appeared",
    "seem", "seems", "seemed", "likely", "possible", "possibly", "perhaps",
    "typically", "often", "largely", "mostly", "roughly", "approximately",
    "tend", "tends", "tended", "partially", "generally", "usually",
    "estimate", "estimates", "estimated", "assume", "assumes", "assumed",
    "presumably", "potentially", "relatively",
}
HYLAND_BOOSTERS_WORDS = {
    "clearly", "definitely", "certainly", "obviously", "always", "never",
    "prove", "proves", "proved", "proven", "guarantee", "guarantees", "guaranteed",
    "demonstrate", "demonstrates", "demonstrated", "establish", "establishes", "established",
    "significantly", "strongly", "indeed", "undoubtedly", "evident", "evidently",
    "necessarily", "must", "crucially", "fundamentally", "decisively",
    "entirely", "completely",
}
HYLAND_SELF_MENTIONS = {"we", "our", "us", "ourselves", "i", "my", "me"}
HYLAND_TRANSITIONS_WORDS = {
    "however", "therefore", "moreover", "furthermore", "nevertheless", "nonetheless",
    "consequently", "instead", "thus", "hence", "yet", "still", "meanwhile",
    "additionally", "conversely", "alternatively", "similarly", "likewise", "otherwise",
}
HYLAND_CODE_GLOSSES_PHRASES = [
    r"\bsuch as\b", r"\bfor example\b", r"\bfor instance\b",
    r"\be\.g\.", r"\bi\.e\.", r"\bnamely\b", r"\bspecifically\b",
    r"\bin particular\b", r"\bin other words\b", r"\bthat is\b",
]

BASIC_STOPWORDS = {
    "the", "and", "for", "that", "this", "with", "from", "are", "was", "were",
    "have", "has", "had", "not", "but", "can", "all", "one", "two", "its",
    "our", "their", "they", "which", "when", "where", "who", "how", "into",
    "over", "than", "then", "also", "more", "most", "some", "such", "only",
    "other", "each", "both", "between", "through", "during", "before", "after",
    "above", "below", "under", "while", "being", "been", "does", "did", "will",
    "would", "could", "should", "may", "might", "must", "these", "those", "there",
    "here", "about", "using", "used", "use", "within", "without", "because",
}

BIBER_LABELS = {
    "f_01_past_tense": "Past tense verbs (过去时动词)",
    "f_02_perfect_aspect": "Perfect aspect (完成体)",
    "f_03_present_tense": "Present tense verbs (现在时动词)",
    "f_04_place_adverbials": "Place adverbials (地点副词)",
    "f_05_time_adverbials": "Time adverbials (时间副词)",
    "f_06_first_person_pronouns": "1st-person pronouns (第一人称代词)",
    "f_07_second_person_pronouns": "2nd-person pronouns (第二人称代词)",
    "f_08_third_person_pronouns": "3rd-person pronouns (第三人称代词)",
    "f_09_pronoun_it": "Pronoun 'it' (代词 it)",
    "f_10_demonstrative_pronoun": "Demonstrative pronouns (指示代词)",
    "f_11_indefinite_pronouns": "Indefinite pronouns (不定代词)",
    "f_12_proverb_do": "Pro-verb 'do' (代动词 do)",
    "f_14_nominalizations": "Nominalizations (名词化词尾 -tion/-ment/-ity)",
    "f_15_gerunds": "Gerunds (动名词)",
    "f_16_other_nouns": "Other nouns (普通名词密度)",
    "f_17_agentless_passives": "Agentless passives (无施事被动语态)",
    "f_18_by_passives": "By-passives (带 by 被动语态)",
    "f_19_be_main_verb": "'Be' as main verb (系动词 be)",
    "f_20_existential_there": "Existential 'there' (存在句 there be)",
    "f_21_that_verb_comp": "That-verb complements (动词 that 宾语从句)",
    "f_24_infinitives": "Infinitives (不定式 to do)",
    "f_25_present_participle": "Present participial clauses (现在分词伴随状语, PNAS25 AI高发)",
    "f_26_past_participle": "Past participial clauses (过去分词状语)",
    "f_27_past_participle_whiz": "Past participial WHIZ deletions (后置过去分词修饰)",
    "f_28_present_participle_whiz": "Present participial WHIZ deletions (后置现在分词修饰)",
    "f_35_because": "Causative subordination (原因从句 because)",
    "f_36_though": "Concessive subordination (让步从句 although/though)",
    "f_37_if": "Conditional subordination (条件从句 if/unless)",
    "f_38_other_adv_sub": "Other adverbial subordinators (其他状语从句)",
    "f_39_prepositions": "Prepositions (介词密度)",
    "f_40_adj_attr": "Attributive adjectives (前置定语形容词)",
    "f_41_adj_pred": "Predicative adjectives (表语形容词)",
    "f_42_adverbs": "Adverbs (副词)",
    "f_43_type_token": "Type-token ratio / MATTR (词汇多样性)",
    "f_44_mean_word_length": "Mean word length (平均词长)",
    "f_45_conjuncts": "Conjuncts (衔接副词 however/therefore)",
    "f_46_downtoners": "Downtoners (弱化副词)",
    "f_47_hedges": "Biber hedges (模糊限制语)",
    "f_48_amplifiers": "Amplifiers (强化副词)",
    "f_49_emphatics": "Emphatics (强调表达)",
    "f_51_demonstratives": "Demonstratives (指示限定词 this/these/that)",
    "f_52_modal_possibility": "Possibility modals (情态动词 can/may/might/could)",
    "f_53_modal_necessity": "Necessity modals (必要情态动词 must/should)",
    "f_54_modal_predictive": "Predictive modals (预测情态动词 will/would)",
    "f_55_verb_public": "Public verbs (陈述/报告动词 say/report/show)",
    "f_56_verb_private": "Private verbs (认知动词 think/know/find/believe)",
    "f_57_verb_suasive": "Suasive verbs (建议/要求动词 require/propose/ensure)",
    "f_61_stranded_preposition": "Stranded prepositions (句尾悬空介词)",
    "f_63_split_auxiliary": "Split auxiliaries (副词插入助动词)",
    "f_64_phrasal_coordination": "Phrasal coordination (短语并列 and)",
    "f_65_clausal_coordination": "Clausal coordination (分句并列)",
    "f_66_neg_synthetic": "Synthetic negation (no/neither/nor)",
    "f_67_neg_analytic": "Analytic negation (not)",
}

HEADING_PREFIX = r"^[ \t]*(?:#{1,6}[ \t]+)?(?:(?:\d+(?:\.\d+)*|[A-Z])[.)]?[ \t]+)?"
HEADING_END = r"[ \t]*(?:#{1,6}[ \t]*)?\r?$"
TAIL_HEADING_RE = re.compile(
    HEADING_PREFIX
    + r"(?:references(?:[ \t]+and[ \t]+notes)?|bibliography|(?:literature|works)[ \t]+cited"
    r"|参考文献|參考文獻|引用文献|引用文獻"
    r"|appendi(?:x|ces)(?:[ \t]+(?:[A-Z][0-9]*|[0-9]+))?"
    r"|(?:online|supplemental|supplementary)[ \t]+appendix"
    r"|(?:electronic[ \t]+)?supplement(?:al|ary)?"
    r"(?:[ \t]+(?:materials?(?:[ \t]+and[ \t]+methods)?|information|data|methods|figures|tables))?"
    r"|supporting[ \t]+(?:information|materials?|data)"
    r"|(?:附录|附錄)(?:[ \t]*[A-Z0-9]+)?|补充(?:材料|信息|数据)|補充(?:材料|資訊|資料))"
    r"(?:[ \t]*[:：–—][ \t]*[^\r\n]*|\.)?"
    + HEADING_END,
    re.IGNORECASE | re.MULTILINE,
)
DECLARATION_HEADING_RE = re.compile(
    HEADING_PREFIX + r"(?:acknowledg(?:e)?ments?|ethics[ \t]+statement|broader[ \t]+impact"
    r"|reproducibility[ \t]+statement|disclaimer)" + HEADING_END,
    re.IGNORECASE | re.MULTILINE,
)
BODY_HEADING_RE = re.compile(
    HEADING_PREFIX + r"(?:introduction|background|(?:materials[ \t]+and[ \t]+)?methods?|results?"
    r"|findings|discussion|conclusions?|experiments?|evaluation|related[ \t]+work"
    r"|引言|背景|研究方法|实验|实验结果|结果|讨论|结论)" + HEADING_END,
    re.IGNORECASE | re.MULTILINE,
)
CONTENTS_HEADING_RE = re.compile(
    HEADING_PREFIX + r"(?:table[ \t]+of[ \t]+contents|contents|目录|目錄)" + HEADING_END,
    re.IGNORECASE | re.MULTILINE,
)


def _configure_utf8_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def is_protected_output(out_path: Path, protected: set[Path]) -> bool:
    """Prevent overwriting any input manuscript, expanded subfile, baseline, or source asset."""
    resolved = out_path.expanduser().resolve()
    if resolved in protected:
        return True
    if resolved.exists():
        for src in protected:
            try:
                if src.exists() and resolved.samefile(src):
                    return True
            except OSError:
                continue
    return False


def safe_write_json(out_path: Path, payload: dict[str, Any], protected: set[Path]) -> bool:
    if is_protected_output(out_path, protected):
        print(
            f"[ERROR] Refusing to overwrite protected input/baseline file: {out_path.resolve()}",
            file=sys.stderr,
        )
        return False
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return True


def _strip_latex_comments(raw: str) -> str:
    """Remove full-line and end-of-line unescaped LaTeX % comments while preserving \\%."""
    return re.sub(r"(?m)(^|[^\\])((?:\\\\)*)%.*$", r"\1\2", raw)


def _expand_latex_inputs(
    raw: str,
    base_dir: Path,
    root_dir: Path,
    visited: set[Path],
    protected: set[Path],
    warnings: list[str],
) -> str:
    """Recursively expand \\input{...} and \\include{...} strictly within root_dir."""
    no_comments = _strip_latex_comments(raw)

    def repl(m: re.Match[str]) -> str:
        rel = m.group(1).strip()
        if not rel:
            return ""
        cand = Path(rel)
        if not cand.is_absolute():
            cand = base_dir / cand
        if not cand.exists() and not cand.suffix:
            cand = cand.with_suffix(".tex")
        try:
            res = cand.resolve()
        except OSError:
            warnings.append(f"Invalid path for \\input{{{rel}}}; skipped.")
            return ""
        try:
            inside_root = res.is_relative_to(root_dir)
        except AttributeError:
            inside_root = str(res).startswith(str(root_dir))
        if not inside_root:
            warnings.append(
                f"Blocked \\input{{{rel}}}: resolved path {res} escapes manuscript root {root_dir}."
            )
            return ""
        if not res.exists() or not res.is_file():
            warnings.append(f"LaTeX subfile not found for \\input{{{rel}}} (searched in {base_dir})")
            return ""
        if res in visited:
            return ""
        visited.add(res)
        protected.add(res)
        sub_raw = res.read_text(encoding="utf-8-sig", errors="ignore")
        return "\n\n" + _expand_latex_inputs(sub_raw, res.parent, root_dir, visited, protected, warnings) + "\n\n"

    return re.sub(r"\\(?:input|include)\{([^}]+)\}", repl, no_comments)


def strip_latex(
    raw: str,
    base_dir: Path | None = None,
    body_only: bool = True,
    protected: set[Path] | None = None,
    warnings: list[str] | None = None,
) -> str:
    prot = protected if protected is not None else set()
    warns = warnings if warnings is not None else []
    if base_dir is not None:
        root_dir = base_dir.expanduser().resolve()
        expanded = _expand_latex_inputs(raw, root_dir, root_dir, set(prot), prot, warns)
    else:
        expanded = _strip_latex_comments(raw)

    m = re.search(r"\\begin\{document\}(.*)\\end\{document\}", expanded, re.S)
    body = m.group(1) if m else expanded
    if body_only:
        body = re.split(r"\\appendix\b|\\bibliographystyle\b|\\begin\{thebibliography\}", body, maxsplit=1)[0]
    else:
        body = re.split(r"\\bibliographystyle\b|\\begin\{thebibliography\}", body, maxsplit=1)[0]

    for env in ("table*", "table", "figure*", "figure", "equation", "equation*", "align", "align*", "algorithm", "algorithm*"):
        body = re.sub(rf"\\begin\{{{re.escape(env)}\}}.*?\\end\{{{re.escape(env)}\}}", "\n\n", body, flags=re.S)
    body = re.sub(r"\\\[.*?\\\]", " ", body, flags=re.S)
    body = _strip_latex_comments(body)
    body = re.sub(r"\\(?:section|subsection|subsubsection|paragraph)\*?\{([^}]*)\}", "\n\n", body)
    body = re.sub(r"\\item\b", "\n\n", body)
    for _ in range(4):
        body = re.sub(r"\\(?:textbf|textit|emph|texttt|textsc|mathrm|text)\{([^{}]*)\}", r"\1", body)
    body = re.sub(r"\\cite[a-z]*\*?(?:\[[^\]]*\])*\{[^}]*\}", "", body)
    body = re.sub(r"\\(?:ref|eqref|autoref|label)\{[^}]*\}", "", body)
    body = re.sub(r"\$[^$]+\$", "X", body)
    body = re.sub(r"\\[a-zA-Z]+\*?(?:\[[^\]]*\])?(?:\{[^}]*\})?", " ", body)
    body = re.sub(r"[{}~\\]", " ", body)
    paras = [re.sub(r"\s+", " ", p).strip() for p in re.split(r"\n\s*\n", body)]
    paras = [p for p in paras if len(p.split()) >= 5]
    return "\n\n".join(paras)


def _trim_tail_sections(text: str) -> str:
    """Cut at a standalone back-matter heading, ignoring entries in an opening contents list."""
    contents = CONTENTS_HEADING_RE.search(text)
    headings = sorted(
        [(m.start(), m.end(), True) for m in TAIL_HEADING_RE.finditer(text)]
        + [(m.start(), m.end(), False) for m in DECLARATION_HEADING_RE.finditer(text)]
    )
    for start, end, end_of_body in headings:
        if contents and contents.start() < start:
            preceding = text[contents.end():start]
            if not re.search(r"(?m)^[^.!?。！？\r\n]{12,}[.!?。！？](?=[ \t\r\n]|$)", preceding):
                continue
        if not end_of_body:
            next_tail = TAIL_HEADING_RE.search(text, end)
            if BODY_HEADING_RE.search(text, end, next_tail.start() if next_tail else len(text)):
                continue
        return text[:start]
    return text


DISCLAIMER_PARA_RE = re.compile(
    r"(?is)^(?:\*{1,2}|_{1,2})?"
    r"(?:(?:disclaimer|notice|warning|editorial\s+note|fictional\s+note)\s*[:：]|"
    r"(?:this\s+(?:document|paper|manuscript|draft|article|example|text|abstract|study|note)\s+"
    r"(?:is\s+)?(?:a\s+)?(?:fictional|synthetic|fabricated|mock|illustrative|demo|sample)\b)|"
    r"(?:all\s+(?:results|numbers|data|experiments|authors|institutions)\s+(?:in\s+this\s+\w+\s+)?are\s+(?:fictional|synthetic|fabricated)\b)|"
    r"(?:fictional|synthetic)\s+(?:paper|manuscript|study|fixture|(?:teaching\s+)?example|demonstration)\b)"
)


def strip_markdown(raw: str, body_only: bool = True) -> str:
    # Strip optional YAML frontmatter
    body = re.sub(r"\A---\s*\n.*?\n---\s*\n", "", raw, flags=re.S)
    body = re.sub(r"```.*?```", "\n\n", body, flags=re.S)
    if body_only:
        # Remove explicit Disclaimer sections at any position before tail trimming
        body = re.sub(r"(?ims)^#{1,4}\s*(?:[\d.]+\s+)?disclaimer\b.*?(?=^#{1,4}\s|\Z)", "\n\n", body)
        body = _trim_tail_sections(body)
    body = re.sub(r"!\[[^\]]*\]\([^)]+\)", " ", body)
    body = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", body)
    body = re.sub(r"(?m)^\s*\|.*\|\s*$", "", body)
    body = re.sub(r"(?m)^#+\s+.*$", "\n\n", body)

    raw_paras = re.split(r"\n\s*\n", body)
    clean_paras: list[str] = []
    for rp in raw_paras:
        is_quote = all(not ln.strip() or ln.lstrip().startswith(">") for ln in rp.splitlines())
        plain = re.sub(r"(?m)^\s*>\s?", "", rp)
        plain = re.sub(r"[*_`]", " ", plain)
        plain = re.sub(r"\s+", " ", plain).strip()
        if len(plain.split()) < 5:
            continue
        if body_only:
            if DISCLAIMER_PARA_RE.search(plain):
                continue
            if is_quote and re.search(r"\b(?:fictional|synthetic|disclaimer|not\s+a\s+real\s+paper|demo\s+fixture)\b", plain, re.I):
                continue
        clean_paras.append(plain)
    return "\n\n".join(clean_paras)


def load_record_json(path: Path, body_only: bool, protected: set[Path], warnings: list[str]) -> str:
    """Load verified body paragraphs directly from a paper-deconstruction record.json."""
    rec = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(rec, dict) or not isinstance(rec.get("sections"), list):
        raise ValueError(f"{path} is not a valid paper-deconstruction record.json (missing 'sections' list).")

    # Reuse library.py's exact protected_paths logic (record, source/, text_path, pdf_path, materials[].source.asset)
    try:
        script_dir = str(Path(__file__).resolve().parent)
        if script_dir not in sys.path:
            sys.path.insert(0, script_dir)
        import library as lib_mod  # type: ignore

        protected.update(lib_mod.protected_paths(rec, path))
    except Exception:
        src_dir = path.parent / "source"
        if src_dir.is_dir():
            protected.update(p.resolve() for p in src_dir.rglob("*") if p.is_file())
        if isinstance(rec.get("source"), dict):
            for field in ("text_path", "pdf_path"):
                val = rec["source"].get(field)
                if isinstance(val, str) and val.strip():
                    sp = Path(val).expanduser()
                    protected.add((sp if sp.is_absolute() else path.parent / sp).resolve())
        if isinstance(rec.get("materials"), list):
            for mat in rec["materials"]:
                if isinstance(mat, dict) and isinstance(mat.get("source"), dict):
                    asset = mat["source"].get("asset")
                    if isinstance(asset, str) and asset.strip():
                        ap = Path(asset).expanduser()
                        protected.add((ap if ap.is_absolute() else path.parent / ap).resolve())

    paras: list[str] = []
    skipped_nonbody = 0
    for sec in rec["sections"]:
        if not isinstance(sec, dict):
            continue
        in_body = sec.get("in_main_body") is True
        for para in sec.get("paragraphs", []):
            if not isinstance(para, dict):
                continue
            txt = para.get("text")
            if not isinstance(txt, str) or not txt.strip():
                continue
            if body_only and not (in_body and para.get("count_in_body") is True):
                skipped_nonbody += 1
                continue
            paras.append(re.sub(r"\s+", " ", txt).strip())
    if not paras and skipped_nonbody > 0:
        warnings.append(f"{path.name}: no paragraphs marked in_main_body+count_in_body; try --full-text.")
    return "\n\n".join(paras)


def load_text(
    path: Path,
    body_only: bool = True,
    protected: set[Path] | None = None,
    warnings: list[str] | None = None,
) -> str:
    prot = protected if protected is not None else set()
    warns = warnings if warnings is not None else []
    prot.add(path.expanduser().resolve())
    ext = path.suffix.lower()

    if ext == ".json":
        return load_record_json(path, body_only=body_only, protected=prot, warnings=warns)

    if ext == ".pdf":
        try:
            import fitz
        except ImportError as exc:
            raise RuntimeError("Reading PDF requires pymupdf (fitz). Install pymupdf or pass .json/.txt/.tex/.md.") from exc
        doc = fitz.open(path)
        pages = [page.get_text("text") for page in doc]
        doc.close()
        raw = "\n\n".join(pages)
    else:
        raw = path.read_text(encoding="utf-8-sig", errors="ignore")

    if ext == ".tex":
        text = strip_latex(raw, base_dir=path.parent, body_only=body_only, protected=prot, warnings=warns)
    elif ext == ".md":
        text = strip_markdown(raw, body_only=body_only)
    else:
        text = re.sub(r"-\n([a-z])", r"\1", raw)
        if body_only:
            text = _trim_tail_sections(text)
        paras = [re.sub(r"\s+", " ", p).strip() for p in re.split(r"\n\s*\n", text)]
        paras = [p for p in paras if len(p.split()) >= 5]
        text = "\n\n".join(paras)
    return text


def _quantile(vals: list[float], q: float) -> float:
    if not vals:
        return 0.0
    s = sorted(vals)
    pos = (len(s) - 1) * q
    lo = int(math.floor(pos))
    hi = int(math.ceil(pos))
    if lo == hi:
        return s[lo]
    return s[lo] + (s[hi] - s[lo]) * (pos - lo)


def _split_sentences_basic(text: str) -> list[str]:
    protected = re.sub(r"\b(e\.g|i\.e|et al|Fig|Tab|Eq|Sec|vs|Dr|Prof|No|al)\.", r"\1<DOT>", text)
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9])", protected)
    out = []
    for p in parts:
        s = p.replace("<DOT>", ".").strip()
        if len(re.findall(r"[A-Za-z]+", s)) >= 4:
            out.append(s)
    return out


def analyze_document_fallback(text: str, doc_id: str) -> dict[str, Any]:
    """Pure-Python fallback when spaCy / en_core_web_sm is unavailable."""
    capped = text[:180_000]
    paragraphs = [p.strip() for p in capped.split("\n\n") if len(p.split()) >= 5]
    sents = _split_sentences_basic(capped)
    words = re.findall(r"[A-Za-z][A-Za-z'-]*", capped)
    n_words = max(len(words), 1)
    low = [w.lower() for w in words]

    sent_lens = [len(re.findall(r"[A-Za-z][A-Za-z'-]*", s)) for s in sents] or [0]
    mean_len = statistics.mean(sent_lens)
    cv_len = statistics.pstdev(sent_lens) / max(mean_len, 1e-6)
    short_pct = sum(1 for l in sent_lens if l <= 12) / max(len(sent_lens), 1) * 100.0
    long40_pct = sum(1 for l in sent_lens if l >= 40) / max(len(sent_lens), 1) * 100.0
    over50_cnt = sum(1 for l in sent_lens if l >= 50)

    # Lexical adjacent-paragraph opening collisions (first 3 words)
    para_open_collisions: list[dict[str, str]] = []
    prev_head: tuple[str, ...] | None = None
    prev_snip = ""
    for p in paragraphs:
        if len(p.split()) < 15:
            prev_head = None
            continue
        p_words = [w.lower() for w in re.findall(r"[A-Za-z]+", p[:200])][:3]
        if len(p_words) < 3:
            continue
        head = tuple(p_words)
        snip = p[:130]
        if prev_head is not None and head == prev_head:
            para_open_collisions.append({
                "match_type": "lexical_3gram",
                "pattern": " ".join(head),
                "prev_para": prev_snip,
                "curr_para": snip,
            })
        prev_head = head
        prev_snip = snip

    text_low = capped.lower()
    hedges_1k = sum(1 for w in low if w in HYLAND_HEDGES_WORDS) / n_words * 1000.0
    boosters_1k = sum(1 for w in low if w in HYLAND_BOOSTERS_WORDS) / n_words * 1000.0
    self_1k = sum(1 for w in low if w in HYLAND_SELF_MENTIONS) / n_words * 1000.0
    trans_1k = sum(1 for w in low if w in HYLAND_TRANSITIONS_WORDS) / n_words * 1000.0
    gloss_1k = sum(len(re.findall(p, text_low)) for p in HYLAND_CODE_GLOSSES_PHRASES) / n_words * 1000.0
    hedge_booster_ratio = hedges_1k / max(boosters_1k, 0.25)

    sent_sets = [
        {w.lower() for w in re.findall(r"[A-Za-z]{3,}", s) if w.lower() not in BASIC_STOPWORDS}
        for s in sents
    ]
    adj_overlaps = [len(a & b) / len(a | b) for a, b in zip(sent_sets, sent_sets[1:]) if a and b]
    adj_overlap_mean = statistics.mean(adj_overlaps) if adj_overlaps else 0.0
    adj_overlap_std = statistics.pstdev(adj_overlaps) if len(adj_overlaps) > 1 else 0.0

    extra_metrics = {
        "sent_len_mean": round(mean_len, 2),
        "sent_len_cv": round(cv_len, 4),
        "short_sent_pct": round(short_pct, 2),
        "long40_sent_pct": round(long40_pct, 2),
        "over50_sent_count": over50_cnt,
        "para_open_collisions": len(para_open_collisions),
        "hyland_hedges_per_1k": round(hedges_1k, 2),
        "hyland_boosters_per_1k": round(boosters_1k, 2),
        "hyland_hedge_booster_ratio": round(hedge_booster_ratio, 2),
        "hyland_self_mentions_per_1k": round(self_1k, 2),
        "hyland_transitions_per_1k": round(trans_1k, 2),
        "hyland_code_glosses_per_1k": round(gloss_1k, 2),
        "adj_sent_overlap_mean": round(adj_overlap_mean, 4),
        "adj_sent_overlap_std": round(adj_overlap_std, 4),
    }

    return {
        "doc_id": doc_id,
        "mode": "pure_python_fallback",
        "n_words": n_words,
        "n_sents": len(sents),
        "n_paragraphs": len(paragraphs),
        "ttr_method": None,
        "extra_metrics": extra_metrics,
        "biber_67": {},
        "diagnostics": {
            "comma_vbg_examples": [],
            "top_pos4_templates": [],
            "para_open_collisions": para_open_collisions[:10],
        },
    }


def analyze_document_spacy(text: str, doc_id: str, nlp: Any, use_pybiber: bool = True) -> dict[str, Any]:
    """Run spaCy + pybiber + POS CR-POS/n-gram rep + Hyland metadiscourse + MDD/cohesion."""
    capped = text[:180_000]
    paragraphs = [p.strip() for p in capped.split("\n\n") if len(p.split()) >= 5]

    doc = nlp(capped)
    sents = [s for s in doc.sents if sum(1 for t in s if t.is_alpha) >= 4]
    alpha_tokens = [t for t in doc if t.is_alpha]
    n_words = max(len(alpha_tokens), 1)

    # 1. Sentence length rhythm
    sent_lens = [sum(1 for t in s if t.is_alpha) for s in sents] or [0]
    mean_len = statistics.mean(sent_lens)
    cv_len = statistics.pstdev(sent_lens) / max(mean_len, 1e-6)
    short_pct = sum(1 for l in sent_lens if l <= 12) / max(len(sent_lens), 1) * 100.0
    long40_pct = sum(1 for l in sent_lens if l >= 40) / max(len(sent_lens), 1) * 100.0
    over50_cnt = sum(1 for l in sent_lens if l >= 50)

    # 2. Mean Dependency Distance (MDD)
    dep_dists: list[int] = []
    sent_mdds: list[float] = []
    for s in sents:
        sd = [abs(t.i - t.head.i) for t in s if not t.is_punct and t.head != t]
        if sd:
            dep_dists.extend(sd)
            sent_mdds.append(statistics.mean(sd))
    mdd_mean = statistics.mean(dep_dists) if dep_dists else 0.0
    mdd_sent_cv = (statistics.pstdev(sent_mdds) / max(statistics.mean(sent_mdds), 1e-6)) if len(sent_mdds) > 1 else 0.0

    # 3. Syntactic template metrics:
    #    (a) POS compression ratio inspired by CR-POS (Shaib et al., EMNLP 2024), using zlib
    #    (b) POS 4-gram and 5-gram repetition rates (1 - unique/total)
    all_pos_seq: list[str] = []
    pos4_counter: Counter[tuple[str, ...]] = Counter()
    pos5_counter: Counter[tuple[str, ...]] = Counter()
    pos4_examples: dict[tuple[str, ...], list[str]] = {}
    total_pos4 = 0
    total_pos5 = 0
    for s in sents:
        tags = [t.pos_ for t in s if not t.is_space]
        all_pos_seq.extend(tags)
        s_txt = re.sub(r"\s+", " ", s.text).strip()
        for i in range(len(tags) - 3):
            ng4 = tuple(tags[i:i + 4])
            pos4_counter[ng4] += 1
            total_pos4 += 1
            if ng4 not in pos4_examples:
                pos4_examples[ng4] = []
            if len(pos4_examples[ng4]) < 2:
                pos4_examples[ng4].append(s_txt[:180])
        for i in range(len(tags) - 4):
            ng5 = tuple(tags[i:i + 5])
            pos5_counter[ng5] += 1
            total_pos5 += 1

    pos_bytes = " ".join(all_pos_seq).encode("utf-8")
    pos_zlib_cr = (len(pos_bytes) / max(len(zlib.compress(pos_bytes)), 1)) if pos_bytes else 0.0
    pos4_ngram_rep = (1.0 - len(pos4_counter) / max(total_pos4, 1)) if total_pos4 else 0.0
    pos5_ngram_rep = (1.0 - len(pos5_counter) / max(total_pos5, 1)) if total_pos5 else 0.0
    top_pos4 = [
        {"template": " ".join(k), "count": c, "examples": pos4_examples.get(k, [])}
        for k, c in pos4_counter.most_common(8) if c >= 3
    ]

    # Adjacent-paragraph opening skeleton collisions
    para_open_collisions: list[dict[str, str]] = []
    prev_pos_head: tuple[str, ...] | None = None
    prev_lex_head: tuple[str, ...] | None = None
    prev_p_snip = ""
    for p in paragraphs:
        if len(p.split()) < 15:
            prev_pos_head = None
            prev_lex_head = None
            continue
        p_doc = nlp(p[:260])
        toks = [t for t in p_doc if not t.is_space and not t.is_punct][:4]
        if len(toks) < 4:
            continue
        pos_head = tuple(t.pos_ for t in toks)
        lex_head = tuple(t.lower_ for t in toks[:3])
        snip = p[:130]
        if prev_pos_head is not None and (pos_head == prev_pos_head or lex_head == prev_lex_head):
            para_open_collisions.append({
                "match_type": "lexical_3gram" if lex_head == prev_lex_head else "pos_4gram",
                "pattern": " ".join(lex_head if lex_head == prev_lex_head else pos_head),
                "prev_para": prev_p_snip,
                "curr_para": snip,
            })
        prev_pos_head = pos_head
        prev_lex_head = lex_head
        prev_p_snip = snip

    # 4. Present participial trailing clauses (", V-ing ...") spotlight (PNAS 2025)
    comma_vbg_hits: list[str] = []
    for s in sents:
        toks = list(s)
        for i in range(1, len(toks)):
            if toks[i - 1].text == "," and toks[i].tag_ == "VBG" and toks[i].dep_ in ("advcl", "acl", "xcomp", "conj"):
                comma_vbg_hits.append(re.sub(r"\s+", " ", s.text).strip()[:200])
                break
    comma_vbg_per_1k = len(comma_vbg_hits) / n_words * 1000.0

    # 5. Hyland Metadiscourse (per 1k words)
    lemmas_low = [t.lemma_.lower() for t in alpha_tokens]
    raw_low = [t.lower_ for t in alpha_tokens]
    text_low = capped.lower()
    hedges_1k = sum(1 for l in lemmas_low if l in HYLAND_HEDGES_WORDS) / n_words * 1000.0
    boosters_1k = sum(1 for l in lemmas_low if l in HYLAND_BOOSTERS_WORDS) / n_words * 1000.0
    self_1k = sum(1 for w in raw_low if w in HYLAND_SELF_MENTIONS) / n_words * 1000.0
    trans_1k = sum(1 for w in raw_low if w in HYLAND_TRANSITIONS_WORDS) / n_words * 1000.0
    gloss_1k = sum(len(re.findall(p, text_low)) for p in HYLAND_CODE_GLOSSES_PHRASES) / n_words * 1000.0
    hedge_booster_ratio = hedges_1k / max(boosters_1k, 0.25)

    # 6. Local Cohesion: Adjacent-sentence content-word Jaccard overlap (TAACO-inspired)
    adj_overlaps: list[float] = []
    sent_sets = [
        {t.lemma_.lower() for t in s if t.pos_ in ("NOUN", "VERB", "ADJ", "ADV") and not t.is_stop and len(t.text) > 2}
        for s in sents
    ]
    for a, b in zip(sent_sets, sent_sets[1:]):
        if a and b:
            adj_overlaps.append(len(a & b) / len(a | b))
    adj_overlap_mean = statistics.mean(adj_overlaps) if adj_overlaps else 0.0
    adj_overlap_std = statistics.pstdev(adj_overlaps) if len(adj_overlaps) > 1 else 0.0

    # 7. Biber 67-feature extraction via pybiber (match upstream pybiber rule exactly:
    #    use_ttr = (alphabetic_tokens <= 200), where alphabetic means ^[a-z]+$ lowercased)
    biber_feats: dict[str, float] = {}
    ttr_method: str | None = None
    if use_pybiber:
        import polars as pl
        import pybiber as pb

        df = pl.DataFrame({"doc_id": [doc_id], "text": [capped]})
        tokens_df = pb.CorpusProcessor().process_corpus(df, nlp)
        n_alpha_biber = tokens_df.filter(pl.col("token").str.to_lowercase().str.contains("^[a-z]+$")).height
        ttr_method = "TTR(<=200alpha)" if n_alpha_biber <= 200 else "MATTR(100)"
        b_df = pb.biber(tokens_df)
        row = b_df.to_dicts()[0]
        biber_feats = {k: round(float(v), 4) for k, v in row.items() if k != "doc_id" and v is not None}

    extra_metrics = {
        "sent_len_mean": round(mean_len, 2),
        "sent_len_cv": round(cv_len, 4),
        "short_sent_pct": round(short_pct, 2),
        "long40_sent_pct": round(long40_pct, 2),
        "over50_sent_count": over50_cnt,
        "mdd_mean": round(mdd_mean, 4),
        "mdd_sent_cv": round(mdd_sent_cv, 4),
        "pos_zlib_cr": round(pos_zlib_cr, 4),
        "pos4_ngram_rep": round(pos4_ngram_rep, 4),
        "pos5_ngram_rep": round(pos5_ngram_rep, 4),
        "para_open_collisions": len(para_open_collisions),
        "comma_vbg_per_1k": round(comma_vbg_per_1k, 2),
        "hyland_hedges_per_1k": round(hedges_1k, 2),
        "hyland_boosters_per_1k": round(boosters_1k, 2),
        "hyland_hedge_booster_ratio": round(hedge_booster_ratio, 2),
        "hyland_self_mentions_per_1k": round(self_1k, 2),
        "hyland_transitions_per_1k": round(trans_1k, 2),
        "hyland_code_glosses_per_1k": round(gloss_1k, 2),
        "adj_sent_overlap_mean": round(adj_overlap_mean, 4),
        "adj_sent_overlap_std": round(adj_overlap_std, 4),
    }

    return {
        "doc_id": doc_id,
        "mode": "spacy_pybiber" if use_pybiber else "spacy_only",
        "n_words": n_words,
        "n_sents": len(sents),
        "n_paragraphs": len(paragraphs),
        "ttr_method": ttr_method,
        "extra_metrics": extra_metrics,
        "biber_67": biber_feats,
        "diagnostics": {
            "comma_vbg_examples": comma_vbg_hits[:10],
            "top_pos4_templates": top_pos4,
            "para_open_collisions": para_open_collisions[:10],
        },
    }


def aggregate_profiles(docs: list[dict[str, Any]]) -> dict[str, Any]:
    ttr_counts = Counter(d.get("ttr_method") for d in docs if d.get("ttr_method"))
    majority_ttr = ttr_counts.most_common(1)[0][0] if ttr_counts else None
    ttr_mixed = len(ttr_counts) > 1

    def summarize_group(key_name: str) -> dict[str, dict[str, float]]:
        keys = sorted({k for d in docs for k in d[key_name].keys()})
        out: dict[str, dict[str, float]] = {}
        for k in keys:
            # Never pool TTR(<200tok) and MATTR(100) into the same f_43_type_token summary
            if key_name == "biber_67" and k == "f_43_type_token" and ttr_mixed and majority_ttr:
                vals = [float(d[key_name][k]) for d in docs if k in d[key_name] and d.get("ttr_method") == majority_ttr]
            else:
                vals = [float(d[key_name][k]) for d in docs if k in d[key_name]]
            if not vals:
                continue
            out[k] = {
                "mean": round(statistics.mean(vals), 4),
                "std": round(statistics.pstdev(vals), 4) if len(vals) > 1 else 0.0,
                "median": round(statistics.median(vals), 4),
                "p10": round(_quantile(vals, 0.10), 4),
                "p25": round(_quantile(vals, 0.25), 4),
                "p75": round(_quantile(vals, 0.75), 4),
                "p90": round(_quantile(vals, 0.90), 4),
            }
        return out

    return {
        "n_docs": len(docs),
        "doc_ids": [d["doc_id"] for d in docs],
        "ttr_method_counts": dict(ttr_counts),
        "ttr_majority_method": majority_ttr,
        "ttr_mixed_warning": ttr_mixed,
        "extra_metrics": summarize_group("extra_metrics"),
        "biber_67": summarize_group("biber_67"),
    }


def load_nlp(model_name: str = "en_core_web_sm") -> tuple[Any | None, bool, str | None]:
    """Load spaCy + check pybiber; return graceful fallback reason if unavailable."""
    try:
        import spacy
    except ImportError:
        return (
            None,
            False,
            "spaCy is not installed. Running pure-Python fallback (rhythm, Hyland metadiscourse, "
            "adjacent-sentence overlap, lexical paragraph-opening collisions). "
            "For full Biber 67 + MDD + POS templates, install: pip install spacy pybiber 'polars<2' && python -m spacy download en_core_web_sm",
        )
    try:
        nlp = spacy.load(model_name)
    except OSError:
        return (
            None,
            False,
            f"spaCy model '{model_name}' is not installed. Running pure-Python fallback. "
            f"Install with: python -m spacy download {model_name}",
        )
    nlp.max_length = 2_000_000
    has_pybiber = False
    note = None
    try:
        import pybiber  # noqa: F401
        has_pybiber = True
    except ImportError:
        note = "pybiber is not installed; skipping Biber 67 features (install: pip install pybiber 'polars<2')."
    return nlp, has_pybiber, note


def cmd_profile(args: argparse.Namespace) -> int:
    nlp, has_pybiber, note = load_nlp(args.model)
    if note:
        print(f"[FALLBACK] {note}", file=sys.stderr)

    paths: list[Path] = []
    for raw_p in args.inputs:
        p = Path(raw_p)
        if p.is_dir():
            paths.extend(sorted(x for x in p.iterdir() if x.suffix.lower() in (".json", ".txt", ".md", ".tex", ".pdf")))
        else:
            paths.append(p)
    if not paths:
        print("[ERROR] No input files found.", file=sys.stderr)
        return 2

    protected: set[Path] = set()
    warnings: list[str] = []
    docs = []
    for p in paths:
        txt = load_text(p, body_only=not args.full_text, protected=protected, warnings=warnings)
        if len(re.findall(r"[A-Za-z]+", txt)) < 5:
            print(f"[ERROR] Extracted prose from {p} has fewer than 5 English words (check \\input paths, record.json flags, or --full-text).", file=sys.stderr)
            return 2
        if nlp is not None:
            res = analyze_document_spacy(txt, p.stem, nlp, use_pybiber=has_pybiber)
        else:
            res = analyze_document_fallback(txt, p.stem)
        docs.append(res)
        em = res["extra_metrics"]
        if nlp is not None:
            print(
                f"[OK] {p.name:28s} | {res['n_words']:5d}w {res['n_sents']:3d}s | "
                f"CV={em['sent_len_cv']:.2f} MDD={em['mdd_mean']:.2f} "
                f"CR-POS={em['pos_zlib_cr']:.2f} POS4rep={em['pos4_ngram_rep']:.3f} "
                f",VBG={em['comma_vbg_per_1k']:.1f}/1k H/B={em['hyland_hedge_booster_ratio']:.2f}"
            )
        else:
            print(
                f"[OK-FALLBACK] {p.name:20s} | {res['n_words']:5d}w {res['n_sents']:3d}s | "
                f"CV={em['sent_len_cv']:.2f} H/B={em['hyland_hedge_booster_ratio']:.2f}"
            )

    for w in warnings:
        print(f"[WARN] {w}", file=sys.stderr)

    summary = aggregate_profiles(docs)
    if summary.get("ttr_mixed_warning"):
        print(
            f"[WARN] Mixed f_43_type_token scales detected ({summary['ttr_method_counts']}); "
            f"corpus summary uses only {summary['ttr_majority_method']} documents for f_43_type_token.",
            file=sys.stderr,
        )

    payload = {
        "engine": {
            "mode": "spacy_pybiber" if (nlp is not None and has_pybiber) else ("spacy_only" if nlp is not None else "pure_python_fallback"),
            "spacy_model": args.model if nlp is not None else None,
            "pybiber_enabled": has_pybiber,
            "body_only": not args.full_text,
        },
        "warnings": warnings,
        "corpus_summary": summary,
        "documents": docs if args.keep_docs else [
            {
                "doc_id": d["doc_id"],
                "n_words": d["n_words"],
                "n_sents": d["n_sents"],
                "ttr_method": d.get("ttr_method"),
                "extra_metrics": d["extra_metrics"],
            }
            for d in docs
        ],
    }

    if args.output:
        out_p = Path(args.output)
        if not safe_write_json(out_p, payload, protected):
            return 2
        print(f"\nSaved corpus linguistic profile ({len(docs)} docs) -> {out_p}")

    print("\n=== Corpus Summary (Mean +/- Std, [P25..P75]) ===")
    for k, st in summary["extra_metrics"].items():
        print(f"  {k:28s}: {st['mean']:7.3f} +/- {st['std']:6.3f}  [{st['p25']:.3f} .. {st['p75']:.3f}]")
    if has_pybiber and summary["biber_67"]:
        print("\n=== Selected Biber Spotlight Features (per 1k words) ===")
        for k in (
            "f_03_present_tense", "f_01_past_tense", "f_06_first_person_pronouns",
            "f_14_nominalizations", "f_17_agentless_passives", "f_25_present_participle",
            "f_28_present_participle_whiz", "f_40_adj_attr", "f_45_conjuncts", "f_52_modal_possibility",
        ):
            if k in summary["biber_67"]:
                st = summary["biber_67"][k]
                print(f"  {k:30s}: {st['mean']:6.2f} +/- {st['std']:5.2f}  [{st['p25']:.2f} .. {st['p75']:.2f}]  {BIBER_LABELS.get(k, '')}")
    return 0


def cmd_compare(args: argparse.Namespace) -> int:
    nlp, has_pybiber, note = load_nlp(args.model)
    if note:
        print(f"[FALLBACK] {note}", file=sys.stderr)

    base_path = Path(args.baseline)
    base_data = json.loads(base_path.read_text(encoding="utf-8-sig"))
    base_sum = base_data["corpus_summary"]

    protected: set[Path] = {base_path.expanduser().resolve()}
    warnings: list[str] = []
    target_p = Path(args.target)
    txt = load_text(target_p, body_only=not args.full_text, protected=protected, warnings=warnings)
    if len(re.findall(r"[A-Za-z]+", txt)) < 5:
        print(f"[ERROR] Extracted prose from {target_p} has fewer than 5 English words.", file=sys.stderr)
        return 2

    if nlp is not None:
        res = analyze_document_spacy(txt, target_p.stem, nlp, use_pybiber=has_pybiber)
    else:
        res = analyze_document_fallback(txt, target_p.stem)

    for w in warnings:
        print(f"[WARN] {w}", file=sys.stderr)

    base_engine = base_data.get("engine", {}) if isinstance(base_data.get("engine"), dict) else {}
    base_mode = base_engine.get("mode")
    if base_mode is None:
        base_mode = "spacy_pybiber" if base_engine.get("pybiber_enabled") else ("spacy_only" if base_engine.get("spacy_model") else "pure_python_fallback")
    base_is_spacy = base_mode.startswith("spacy")
    target_is_spacy = res["mode"].startswith("spacy")
    base_model = base_engine.get("spacy_model")
    target_model = args.model if nlp is not None else None
    base_body_only = base_engine.get("body_only")
    target_body_only = not args.full_text

    compat_warnings: list[str] = []
    skipped_metrics: dict[str, str] = {}
    if base_is_spacy != target_is_spacy:
        compat_warnings.append(
            f"Engine mismatch: target uses '{res['mode']}' while baseline uses '{base_mode}'. "
            "Skipping Z-scores for all engine-dependent metrics (sentence splitting, lemmatized Hyland counts, POS/overlap)."
        )
        for m_key in res["extra_metrics"].keys():
            skipped_metrics[m_key] = "engine_mismatch"
    elif base_is_spacy and base_model and target_model and base_model != target_model:
        compat_warnings.append(
            f"spaCy model mismatch: target uses '{target_model}' while baseline uses '{base_model}'. "
            "Skipping Z-scores for parser/tagger-dependent metrics (MDD, POS templates, ,VBG, Biber 67)."
        )
        for m_key in ("mdd_mean", "mdd_sent_cv", "pos_zlib_cr", "pos4_ngram_rep", "pos5_ngram_rep", "para_open_collisions", "comma_vbg_per_1k"):
            skipped_metrics[m_key] = "spacy_model_mismatch"
    if base_body_only is not None and bool(base_body_only) != bool(target_body_only):
        compat_warnings.append(
            f"Body-scope mismatch: target body_only={target_body_only} while baseline body_only={base_body_only}. "
            "Skipping Z-score comparisons across mismatched text scopes."
        )
        for m_key in res["extra_metrics"].keys():
            skipped_metrics[m_key] = "body_scope_mismatch"

    for cw in compat_warnings:
        print(f"[WARN] {cw}", file=sys.stderr)

    print(f"=== Corpus-Linguistics Comparison: {target_p.name} ({res['n_words']}w, {res['n_sents']} sents, mode={res['mode']}) ===")
    print(f"Baseline: {base_path.name} (N = {base_sum['n_docs']} reference papers, mode={base_mode}, model={base_model})\n")

    # Map backward-compatible key aliases if reading an older baseline JSON
    alias_map = {"pos4_ngram_rep": "pos4_template_rep", "pos5_ngram_rep": "pos5_template_rep"}

    print("--- 1. Rhythm, Syntax Load, Templates & Hyland Metadiscourse ---")
    print(f"{'Metric':28s} | {'Target':>8s} | {'Base Mean':>9s} | {'IQR [P25..P75]':>17s} | {'Z':>6s}")
    print("-" * 80)
    for k, val in res["extra_metrics"].items():
        bk = k if k in base_sum["extra_metrics"] else alias_map.get(k)
        if not bk or bk not in base_sum["extra_metrics"]:
            continue
        b = base_sum["extra_metrics"][bk]
        if k in skipped_metrics:
            print(f"{k:28s} | {val:8.3f} | {b['mean']:9.3f} | [{b['p25']:6.3f}..{b['p75']:6.3f}] |  SKIP ({skipped_metrics[k]})")
            continue
        z = (val - b["mean"]) / max(b["std"], 0.01 if abs(b["mean"]) < 1 else 0.25)
        flag = " (!)" if abs(z) >= 1.5 else ""
        print(f"{k:28s} | {val:8.3f} | {b['mean']:9.3f} | [{b['p25']:6.3f}..{b['p75']:6.3f}] | {z:+5.2f}{flag}")

    biber_blocked = (
        (base_is_spacy != target_is_spacy)
        or (base_is_spacy and base_model and target_model and base_model != target_model)
        or (base_body_only is not None and bool(base_body_only) != bool(target_body_only))
    )
    if biber_blocked and res["biber_67"]:
        print("\n[NOTE] Skipped Biber 67 Z-score comparison due to engine/model/body-scope mismatch.")
    elif has_pybiber and res["biber_67"] and base_sum.get("biber_67"):
        base_ttr_method = base_sum.get("ttr_majority_method")
        target_ttr_method = res.get("ttr_method")
        if "f_43_type_token" in base_sum["biber_67"] and "f_43_type_token" in res["biber_67"]:
            if not isinstance(base_ttr_method, str) or not base_ttr_method.strip():
                skipped_metrics["f_43_type_token"] = "baseline_ttr_method_missing"
                warning = (
                    "Skipped f_43_type_token: the reference profile lacks a TTR/MATTR method marker. "
                    "Rebuild the reference profile with the current 'profile' command."
                )
                compat_warnings.append(warning)
                print(f"[WARN] {warning}", file=sys.stderr)
            elif target_ttr_method != base_ttr_method:
                skipped_metrics["f_43_type_token"] = "ttr_method_mismatch"
                print(
                    f"\n[NOTE] Skipped f_43_type_token in ranking: target uses {target_ttr_method} "
                    f"while baseline uses {base_ttr_method} (short vs. full-length vocabulary scales are not directly comparable)."
                )

        diffs = []
        for k, val in res["biber_67"].items():
            if k not in base_sum["biber_67"]:
                continue
            if k in skipped_metrics:
                continue
            b = base_sum["biber_67"][k]
            denom = max(b["std"], 0.5)
            z = (val - b["mean"]) / denom
            diffs.append((abs(z), z, k, val, b))
        diffs.sort(reverse=True)
        print(f"\n--- 2. Top-{args.top} Most Deviant Biber 67 Features (sorted by |Z|) ---")
        print(f"{'Feature':30s} | {'Target':>7s} | {'Base Mean':>9s} | {'Base Std':>8s} | {'Z':>6s} | Label")
        print("-" * 105)
        for _, z, k, val, b in diffs[:args.top]:
            lbl = BIBER_LABELS.get(k, "")
            print(f"{k:30s} | {val:7.2f} | {b['mean']:9.2f} | {b['std']:8.2f} | {z:+6.2f} | {lbl}")

        print("\n--- 3. PNAS-2025 AI-Style Watchlist (Biber Core Indicators) ---")
        for k in ("f_25_present_participle", "f_14_nominalizations", "f_40_adj_attr", "f_17_agentless_passives", "f_06_first_person_pronouns", "f_45_conjuncts"):
            if k in res["biber_67"] and k in base_sum["biber_67"]:
                val = res["biber_67"][k]
                b = base_sum["biber_67"][k]
                z = (val - b["mean"]) / max(b["std"], 0.5)
                print(f"  {k:28s}: {val:6.2f} vs base {b['mean']:6.2f} +/- {b['std']:5.2f} (z={z:+.2f})  {BIBER_LABELS.get(k, '')}")

    diag = res["diagnostics"]
    print("\n--- 4. Concrete Sentence Diagnostics ---")
    if nlp is not None:
        print(f"  Trailing ', V-ing' participial clauses: {len(diag['comma_vbg_examples'])} hit(s) ({res['extra_metrics']['comma_vbg_per_1k']:.2f}/1k)")
        for ex in diag["comma_vbg_examples"][:6]:
            print(f"    * {ex}")
    print(f"  Adjacent-paragraph opening skeleton collisions: {len(diag['para_open_collisions'])} hit(s)")
    for c in diag["para_open_collisions"][:5]:
        print(f"    * [{c['match_type']}: {c['pattern']}]")
        print(f"      Prev: {c['prev_para']}...")
        print(f"      Curr: {c['curr_para']}...")

    if args.json:
        res["comparison_meta"] = {
            "baseline": str(base_path.name),
            "baseline_engine": base_engine,
            "target_body_only": target_body_only,
            "compatibility_warnings": compat_warnings,
            "skipped_metrics": skipped_metrics,
        }
        out_p = Path(args.json)
        if not safe_write_json(out_p, res, protected):
            return 2
        print(f"\nSaved full JSON diagnostics -> {out_p}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Corpus-linguistics & stylometric analyzer (Biber 67 + CR-POS / POS n-gram rep + Hyland + MDD).")
    sub = p.add_subparsers(dest="cmd", required=True)

    p_prof = sub.add_parser("profile", help="Profile one or more reference papers and optionally save baseline JSON.")
    p_prof.add_argument("inputs", nargs="+", help="Files or directories (.json record / .tex / .md / .txt / .pdf)")
    p_prof.add_argument("--output", "-o", help="Output baseline JSON path (protected against overwriting inputs)")
    p_prof.add_argument("--model", default="en_core_web_sm", help="spaCy model name")
    p_prof.add_argument("--full-text", action="store_true", help="Include non-body sections (References/Appendix); default is main body only")
    p_prof.add_argument("--keep-docs", action="store_true", help="Include full per-doc 67-dim vectors in JSON")
    p_prof.set_defaults(func=cmd_profile)

    p_cmp = sub.add_parser("compare", help="Compare a draft manuscript against a reference baseline JSON.")
    p_cmp.add_argument("target", help="Target draft file (.json record / .tex / .md / .txt / .pdf)")
    p_cmp.add_argument("--baseline", "-b", required=True, help="Baseline JSON generated by `profile`")
    p_cmp.add_argument("--top", type=int, default=12, help="Number of top deviant Biber features to show")
    p_cmp.add_argument("--model", default="en_core_web_sm", help="spaCy model name")
    p_cmp.add_argument("--full-text", action="store_true", help="Include non-body sections; default is main body only")
    p_cmp.add_argument("--json", help="Optional path to save full JSON diagnostics (protected against overwriting target/baseline)")
    p_cmp.set_defaults(func=cmd_compare)
    return p


def main() -> int:
    _configure_utf8_stdio()
    args = build_parser().parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
