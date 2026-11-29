"""Unit tests for the generic corpus-linguistics analyzer (linguistics.py).

Covers:
  1. Profile/compare round-trip with Biber 67, CR-POS (zlib), POS n-gram rep, Hyland, and diagnostics
  2. Overwrite protection on profile --output and compare --json (direct, hard link, materials[].source.asset)
  3. Multi-file LaTeX \\input expansion, end-of-line comment ignoring, and root-directory jail
  4. Native paper-deconstruction record.json ingestion (strictly in_main_body + count_in_body)
  5. Markdown fictional-disclaimer / blockquote / References / Appendix stripping
  6. Exact pybiber TTR(<=200alpha) vs MATTR(100) classification (180 alpha + 30 punct, and exact 200 alpha)
  7. Cross-engine / model / body-scope mismatch guard skipping invalid Z-scores
  8. Pure-Python fallback when spaCy is unavailable (runs cleanly on default Windows GBK without PYTHONUTF8)
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from linguistics import load_text

SCRIPT = Path(__file__).resolve().parent / "linguistics.py"
HAS_SPACY = False
try:
    import spacy
    spacy.load("en_core_web_sm")
    HAS_SPACY = True
except Exception:
    HAS_SPACY = False


def run_cli(*cli_args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-B", str(SCRIPT), *cli_args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )


class LinguisticsAnalyzerTests(unittest.TestCase):
    def test_pdf_body_boundaries_keep_results_and_exclude_back_matter(self) -> None:
        try:
            import pymupdf
        except ImportError:
            self.skipTest("PyMuPDF is required for PDF boundary tests.")
        main = (
            "Introduction\nWe test a method on two samples.\n"
            "Ethics statement\nWe obtained consent before collecting the samples.\n"
            "Appendix A provides extra examples.\nResults\nThe established main result remains visible."
        )
        tail = "\n".join(["This citation or supplement text must stay outside body statistics."] * 30)
        headings = ("References", "Supplementary Information", "Supporting Information", "Appendix A: Details")
        with tempfile.TemporaryDirectory() as tmp:
            for index, heading in enumerate(headings):
                with self.subTest(heading=heading):
                    path = Path(tmp) / f"paper-{index}.pdf"
                    with pymupdf.open() as doc:
                        doc.new_page().insert_text((50, 50), main, fontsize=10)
                        doc.new_page().insert_text((50, 50), f"{heading}\n{tail}", fontsize=10)
                        doc.save(path)
                    body = load_text(path)
                    self.assertIn("Appendix A provides extra examples.", body)
                    self.assertIn("The established main result remains visible.", body)
                    self.assertNotIn("outside body statistics", body)
                    self.assertIn("outside body statistics", load_text(path, body_only=False))

    def test_markdown_contents_entry_and_numbered_back_matter(self) -> None:
        document = (
            "# Contents\nIntroduction ........ 1\nReferences\n\n"
            "# Introduction\nWe analyze a real experiment with two comparison groups.\n\n"
            "## 5.2 参考文献\nThese citations have a very different language style.\n"
        )
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "paper.md"
            path.write_text(document, encoding="utf-8")
            body = load_text(path)
        self.assertIn("two comparison groups", body)
        self.assertNotIn("different language style", body)

    def test_readme_stage_replay_abstract_has_seven_prose_sentences(self) -> None:
        abstract = SCRIPT.parents[3] / "examples" / "osdi-abstract-demo" / "abstract.md"
        if not abstract.is_file():
            self.skipTest("The public StageReplay example is available in a repository checkout.")
        with tempfile.TemporaryDirectory() as tmp:
            profile_path = Path(tmp) / "profile.json"
            result = run_cli("profile", str(abstract), "--model", "nonexistent_spacy_model_xyz",
                             "--output", str(profile_path))
            self.assertEqual(result.returncode, 0, result.stderr)
            profile = json.loads(profile_path.read_text(encoding="utf-8"))
            self.assertEqual(profile["documents"][0]["n_sents"], 7)

    def test_profile_compare_roundtrip_and_overwrite_protection(self) -> None:
        ref_a = (
            "We study how compilers optimize tensor loops on modern hardware. "
            "Standard schedulers often miss fusion opportunities when tile sizes vary. "
            "To measure this effect, we test three workloads across two clusters. "
            "Our results suggest that simple cost models may suffice for common graphs.\n\n"
            "Earlier work focused on static loop transformations. "
            "Those methods work well when tensor shapes stay fixed at compile time. "
            "Dynamic batch sizes, however, break static assumptions in practice."
        ) * 3
        ref_b = (
            "Distributed training systems face frequent stragglers under shared clusters. "
            "We build a lightweight scheduler that tracks task latency per worker. "
            "When a node slows down, the runtime moves pending work to an idle peer. "
            "This change cuts tail latency by thirty percent without extra memory.\n\n"
            "In contrast, synchronous barriers wait for the slowest worker on every step. "
            "Such stalls waste compute cycles across hundreds of accelerators."
        ) * 3
        short_draft = (
            "We do not aim to replace existing offline profilers in clinical clusters, "
            "enabling faster debugging, ensuring reliable execution, and demonstrating strong safety.\n\n"
            "We do not aim to replace standard logging frameworks either, "
            "highlighting our clean separation of concerns and guaranteeing zero failures."
        )
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            p_a = td / "ref_a.txt"
            p_b = td / "ref_b.txt"
            p_d = td / "draft.tex"
            p_base = td / "baseline.json"
            p_diag = td / "diag.json"
            p_a.write_text(ref_a, encoding="utf-8")
            p_b.write_text(ref_b, encoding="utf-8")
            p_d.write_text(
                r"\documentclass{article}\begin{document}" + short_draft + r"\end{document}",
                encoding="utf-8",
            )

            # 1. Overwrite protection on profile --output (direct & hard link)
            bad_out = run_cli("profile", str(p_a), "--output", str(p_a))
            self.assertNotEqual(bad_out.returncode, 0)
            self.assertEqual(p_a.read_text(encoding="utf-8"), ref_a)

            hlink = td / "ref_a_hardlink.txt"
            os.link(p_a, hlink)
            bad_hl = run_cli("profile", str(p_a), "--output", str(hlink))
            self.assertNotEqual(bad_hl.returncode, 0)
            self.assertEqual(p_a.read_text(encoding="utf-8"), ref_a)

            # 2. Valid profile run
            r1 = run_cli("profile", str(p_a), str(p_b), "--output", str(p_base))
            self.assertEqual(r1.returncode, 0, r1.stderr)
            self.assertIn("Saved corpus linguistic profile (2 docs)", r1.stdout)
            base_obj = json.loads(p_base.read_text(encoding="utf-8"))
            self.assertEqual(base_obj["corpus_summary"]["n_docs"], 2)

            # 3. Overwrite protection on compare --json (target & baseline)
            self.assertNotEqual(run_cli("compare", str(p_d), "--baseline", str(p_base), "--json", str(p_d)).returncode, 0)
            self.assertNotEqual(run_cli("compare", str(p_d), "--baseline", str(p_base), "--json", str(p_base)).returncode, 0)

            # 4. Valid compare run + short TTR vs MATTR scale guard + diagnostics
            r2 = run_cli("compare", str(p_d), "--baseline", str(p_base), "--json", str(p_diag))
            self.assertEqual(r2.returncode, 0, r2.stderr)
            diag_obj = json.loads(p_diag.read_text(encoding="utf-8"))
            self.assertGreaterEqual(len(diag_obj["diagnostics"]["para_open_collisions"]), 1)
            if HAS_SPACY:
                self.assertIn("pos_zlib_cr", diag_obj["extra_metrics"])
                self.assertIn("pos4_ngram_rep", diag_obj["extra_metrics"])
                self.assertGreaterEqual(len(diag_obj["diagnostics"]["comma_vbg_examples"]), 2)
                self.assertIn("Skipped f_43_type_token", r2.stdout)

    def test_latex_comment_and_root_jail_and_markdown_disclaimer(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            # Parent-level secret file outside manuscript directory
            outside = td / "secret.tex"
            outside.write_text("SECRET_OUTSIDE_TOKEN should never enter the analysis output.", encoding="utf-8")

            paper_dir = td / "manuscript"
            sec_dir = paper_dir / "sections"
            sec_dir.mkdir(parents=True)
            (sec_dir / "intro.tex").write_text(
                "We evaluate our runtime scheduler across three distributed workloads. "
                "Careful placement reduces tail latency without increasing memory use. % \\input{../secret}\n"
                "Percent values reach 95\\% in our test runs.",
                encoding="utf-8",
            )
            main_tex = paper_dir / "main.tex"
            main_tex.write_text(
                r"\documentclass{article}\begin{document}"
                r"\input{sections/intro} % \input{../secret}" "\n"
                r"\input{../secret}" "\n"
                r"\appendix\section{Extra} Appendix material should be excluded from body analysis."
                r"\end{document}",
                encoding="utf-8",
            )
            md_path = paper_dir / "paper.md"
            md_path.write_text(
                "# Demo Paper\n\n"
                "> **Disclaimer:** This paper is a fictional example created solely for format testing.\n\n"
                "We evaluate our distributed scheduler across three clusters in practice. "
                "Each worker tracks queue depth and migrates straggler tasks automatically. "
                "The runtime avoids global locks during steady execution.\n\n"
                "## References\n\n"
                "Smith et al. 2020. Some cited reference title that should be ignored.\n",
                encoding="utf-8",
            )
            out_json = td / "prof.json"
            r = run_cli("profile", str(main_tex), str(md_path), "--output", str(out_json))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("escapes manuscript root", r.stderr)
            prof = json.loads(out_json.read_text(encoding="utf-8"))
            tex_doc = next(d for d in prof["documents"] if d["doc_id"] == "main")
            md_doc = next(d for d in prof["documents"] if d["doc_id"] == "paper")
            self.assertGreaterEqual(tex_doc["n_words"], 20)
            self.assertLess(tex_doc["n_words"], 38)  # secret + appendix excluded
            self.assertEqual(md_doc["n_sents"], 3)   # fictional blockquote disclaimer excluded

    def test_record_json_protects_external_material_assets(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            ext_asset = td / "external_fig1.png"
            ext_asset.write_bytes(b"PNG_ORIGINAL_BYTES")

            paper_dir = td / "paper_a"
            paper_dir.mkdir()
            record = {
                "id": "demo_paper",
                "sections": [
                    {
                        "id": "sec1",
                        "title": "Introduction",
                        "in_main_body": True,
                        "paragraphs": [
                            {
                                "id": "p1",
                                "text": "We test our verification system on real server endpoints. Early checks catch bad writes before execution.",
                                "count_in_body": True,
                            },
                            {
                                "id": "fig1_cap",
                                "text": "Figure 1 caption text should not be counted when count_in_body is false.",
                                "count_in_body": False,
                            },
                        ],
                    }
                ],
                "materials": [
                    {
                        "id": "m1",
                        "kind": "figure",
                        "source": {"asset": "../external_fig1.png"},
                    }
                ],
            }
            rec_p = paper_dir / "record.json"
            out_p = td / "out.json"
            rec_p.write_text(json.dumps(record), encoding="utf-8")

            # Must refuse to overwrite external asset referenced in materials[].source.asset
            bad_asset = run_cli("profile", str(rec_p), "--output", str(ext_asset))
            self.assertNotEqual(bad_asset.returncode, 0)
            self.assertEqual(ext_asset.read_bytes(), b"PNG_ORIGINAL_BYTES")

            r = run_cli("profile", str(rec_p), "--output", str(out_p))
            self.assertEqual(r.returncode, 0, r.stderr)
            prof = json.loads(out_p.read_text(encoding="utf-8"))
            self.assertEqual(prof["documents"][0]["n_sents"], 2)

    def test_ttr_exact_200_alpha_boundary_and_cross_engine_guard(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            # 180 alphabetic words + 30 periods (210 total tokens, <= 200 alpha -> TTR)
            p180 = td / "w180.txt"
            p180.write_text(" ".join(["We test simple rules on data."] * 30), encoding="utf-8")
            # Exactly 200 alphabetic words (<= 200 alpha -> TTR)
            p200 = td / "w200.txt"
            p200.write_text(" ".join(["We test simple rules now."] * 40), encoding="utf-8")
            # 220 alphabetic words (> 200 alpha -> MATTR(100))
            p220 = td / "w220.txt"
            p220.write_text(" ".join(["We test simple rules now."] * 44), encoding="utf-8")

            out_base = td / "base.json"
            r = run_cli("profile", str(p180), str(p200), str(p220), "--output", str(out_base))
            self.assertEqual(r.returncode, 0, r.stderr)
            prof = json.loads(out_base.read_text(encoding="utf-8"))
            if prof["engine"]["pybiber_enabled"]:
                by_id = {d["doc_id"]: d["ttr_method"] for d in prof["documents"]}
                self.assertEqual(by_id["w180"], "TTR(<=200alpha)")
                self.assertEqual(by_id["w200"], "TTR(<=200alpha)")
                self.assertEqual(by_id["w220"], "MATTR(100)")
                self.assertTrue(prof["corpus_summary"]["ttr_mixed_warning"])

                legacy_path = td / "legacy.json"
                del prof["corpus_summary"]["ttr_majority_method"]
                legacy_path.write_text(json.dumps(prof), encoding="utf-8")
                out_legacy = td / "legacy-comparison.json"
                legacy_result = run_cli("compare", str(p220), "--baseline", str(legacy_path),
                                        "--top", "67", "--json", str(out_legacy))
                self.assertEqual(legacy_result.returncode, 0, legacy_result.stderr)
                self.assertIn("Rebuild the reference profile", legacy_result.stderr)
                ranked = legacy_result.stdout.splitlines()
                self.assertTrue(any(line.startswith("f_44_mean_word_length ") for line in ranked))
                self.assertFalse(any(line.startswith("f_43_type_token ") for line in ranked))
                legacy_meta = json.loads(out_legacy.read_text(encoding="utf-8"))["comparison_meta"]
                self.assertEqual(legacy_meta["skipped_metrics"]["f_43_type_token"], "baseline_ttr_method_missing")

            # Cross-engine comparison (spaCy baseline vs pure-Python fallback) must SKIP Z-scores
            if HAS_SPACY:
                out_cmp = td / "cmp_fb.json"
                rc = run_cli("compare", str(p220), "--baseline", str(out_base), "--model", "nonexistent_model_xyz", "--json", str(out_cmp))
                self.assertEqual(rc.returncode, 0, rc.stderr)
                self.assertIn("Engine mismatch", rc.stderr)
                self.assertIn("SKIP (engine_mismatch)", rc.stdout)
                cmp_obj = json.loads(out_cmp.read_text(encoding="utf-8"))
                self.assertIn("adj_sent_overlap_mean", cmp_obj["comparison_meta"]["skipped_metrics"])

    def test_pure_python_fallback_on_missing_model(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            p_txt = td / "sample.txt"
            p_txt.write_text(
                "We evaluate our method on benchmark workloads. "
                "The results often suggest lower latency under heavy load. "
                "However, memory overhead remains modest across all tested runs.",
                encoding="utf-8",
            )
            out_p = td / "fb.json"
            r = run_cli("profile", str(p_txt), "--model", "nonexistent_spacy_model_xyz", "--output", str(out_p))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("[FALLBACK]", r.stderr)
            prof = json.loads(out_p.read_text(encoding="utf-8"))
            self.assertEqual(prof["engine"]["mode"], "pure_python_fallback")
            self.assertGreater(prof["documents"][0]["extra_metrics"]["hyland_hedges_per_1k"], 0.0)


if __name__ == "__main__":
    unittest.main()
