"""Behavior checks use only temporary directories, never a user's paper library."""

from contextlib import redirect_stdout
from copy import deepcopy
import io
import json
import os
from pathlib import Path
import tempfile
import unittest

import library


def paragraph(pid, text, *, counted=True):
    return {"id": pid, "text": text, "page": 1, "printed_page": "1", "location": pid,
            "count_in_body": counted, "main_function": "呈现证据", "supporting_functions": [],
            "omission_loss": "缺少证据", "relations": [], "evidence": "原文明确报告",
            "interpretation": "该段承担证据任务", "reuse": "安排证据段", "conditions": []}


def section(sid, paragraphs, *, parent=None, body=True):
    return {"id": sid, "title": sid, "parent_id": parent,
            "in_main_body": body, "paragraphs": paragraphs}


def sample_record(pid="paper-one", year=2024, venue_type="journal"):
    return {
        "paper": {"id": pid, "title": "Mixed 中文 Sleep Study", "authors": ["A. Writer"],
                  "year": year, "venue": "Example Research Journal", "venue_type": venue_type,
                  "article_type": "research", "directions": ["sleep", "睡眠研究"],
                  "doi": None, "url": "https://example.invalid/paper", "version": "published",
                  "selection_reason": "用于测试，不是真实范文"},
        "source": {"text_path": "source.md", "pdf_path": "source.pdf", "coverage": "complete", "notes": []},
        "sections": [
            section("main", []),
            section("intro", [paragraph("p1", "Hello world 中文")], parent="main"),
            section("methods", [paragraph("p2", "Model-based study 0.05")], parent="main"),
            section("sample", [paragraph("p3", "测试 Data"), paragraph("caption", "Figure caption", counted=False)], parent="methods"),
            section("abstract", [paragraph("abstract-p", "Abstract ignored")], body=False),
            section("appendix", [paragraph("appendix-p", "附录 数据")], body=False),
            section("references", [paragraph("ref-p", "A reference")], body=False),
        ],
        "materials": [
            {"id": "language-one", "kind": "language", "function": "引入背景",
             "section_id": "intro", "paragraph_ids": ["p1"], "observed": "作者将sleep研究引入社会背景",
             "reusable": "引出研究范围", "conditions": ["有可靠背景证据"], "basis": "observed",
             "source": {"page": 1, "location": "intro:p1", "figure_number": None,
                        "asset": None, "url": "https://example.invalid/paper", "excerpt": ""}},
            {"id": "table-one", "kind": "table", "function": "呈现统计",
             "section_id": "methods", "paragraph_ids": ["p2"], "observed": "样本按组报告",
             "reusable": "展示分组数据", "conditions": ["可分组比较"], "basis": "observed",
             "source": {"page": 1, "location": "table1", "figure_number": "Table 1",
                        "asset": "assets/table-1.png", "url": None, "excerpt": ""}},
        ],
        "venue_requirements": {"checked_on": "2026-10-13", "url": None, "notes": []},
    }


class LibraryBehaviorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.addCleanup(self.temp.cleanup)
        self.path = self.write_record(sample_record())

    def write_record(self, record, dirname=None):
        folder = self.root / "papers" / (dirname or record["paper"]["id"])
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "source.md").write_text("Only a fixture.", encoding="utf-8")
        (folder / "source.pdf").write_bytes(b"PDF fixture; no parsing required.")
        (folder / "assets").mkdir(exist_ok=True)
        (folder / "assets" / "table-1.png").write_bytes(b"Asset fixture.")
        path = folder / "record.json"
        path.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
        return path

    def get_record(self):
        return library.read_json(self.path)

    def codes(self, issues):
        return {item["code"] for item in issues}

    def run_cli(self, argv):
        stream = io.StringIO()
        with redirect_stdout(stream):
            code = library.cli(argv)
        return code, json.loads(stream.getvalue()) if stream.getvalue().strip() else None

    def test_mixed_english_chinese_numbers_and_punctuation(self):
        self.assertEqual(library.word_units("Hello world 中文"), 4)
        self.assertEqual(library.word_units("Model-based study 0.05"), 3)
        self.assertEqual(library.word_units("don't café 中文, p < .05"), 6)
        self.assertEqual(library.word_units("，！？ + ="), 0)

    def test_body_denominator_and_nested_parent_aggregation_do_not_double_count(self):
        result = library.measure_record(self.get_record(), self.path)
        rows = {row["id"]: row for row in result["sections"]}
        self.assertEqual(result["status"], "complete")
        self.assertEqual(result["body"], {"paragraph_count": 3, "word_units": 10})
        self.assertEqual(rows["main"]["direct"]["body_word_units"], 0)
        self.assertEqual(rows["main"]["subtree"]["body_word_units"], 10)
        self.assertEqual(rows["methods"]["subtree"]["body_word_units"], 6)
        self.assertEqual(rows["methods"]["subtree"]["body_ratio"], .6)
        self.assertAlmostEqual(sum(row["direct"]["body_ratio"] for row in rows.values()), 1)

    def test_abstract_appendix_references_and_caption_are_separate(self):
        result = library.measure_record(self.get_record(), self.path)
        self.assertEqual({row["id"] for row in result["excluded_sections"]}, {"abstract", "appendix", "references"})
        self.assertEqual(result["excluded_paragraphs"], [{"section_id": "sample", "id": "caption", "word_units": 2, "location": "caption"}])
        rows = {row["id"]: row for row in result["sections"]}
        self.assertEqual(rows["sample"]["direct"]["word_units"], 5)
        self.assertEqual(rows["sample"]["direct"]["body_word_units"], 3)

    def test_partial_source_and_annotation_gaps_are_distinct(self):
        record = self.get_record()
        record["source"]["coverage"] = "partial"
        record["sections"][1]["paragraphs"][0]["main_function"] = "  "
        record["sections"][1]["paragraphs"][0]["omission_loss"] = None
        result = library.measure_record(record, self.path)
        self.assertEqual(result["status"], "partial")
        self.assertEqual(result["source_coverage"], "partial")
        self.assertEqual(result["annotation_gaps"], [{"section_id": "intro", "paragraph_id": "p1", "missing": ["main_function", "omission_loss"]}])
        self.assertIn("partial_source", self.codes(result["warnings"]))
        self.assertIn("annotation_gap", self.codes(result["warnings"]))
        record["source"]["coverage"] = "complete"
        self.assertEqual(library.measure_record(record, self.path)["source_coverage"], "complete")

    def test_empty_body_has_null_ratios(self):
        record = self.get_record()
        for row in record["sections"]:
            row["in_main_body"] = False
        result = library.measure_record(record, self.path)
        self.assertEqual(result["body"]["word_units"], 0)
        self.assertTrue(all(row["direct"]["body_ratio"] is None for row in result["sections"]))
        self.assertIn("empty_body", self.codes(result["warnings"]))

    def test_nonbody_and_caption_need_no_logic_annotation(self):
        record = self.get_record()
        for row in record["sections"]:
            for p in row["paragraphs"]:
                if not row["in_main_body"] or not p["count_in_body"]:
                    p["main_function"] = None
                    p["omission_loss"] = None
        result = library.measure_record(record, self.path)
        self.assertEqual(result["status"], "complete")
        self.assertEqual(result["annotation_gaps"], [])
        self.assertNotIn("annotation_gap", self.codes(result["warnings"]))

    def test_validation_detects_cycles_duplicates_missing_refs_and_bad_year(self):
        record = self.get_record()
        record["sections"][0]["parent_id"] = "sample"
        record["sections"][2]["paragraphs"][0]["id"] = "p1"
        record["materials"][0]["paragraph_ids"] = ["missing"]
        record["paper"]["year"] = True
        errors, _ = library.validate_record(record, self.path)
        self.assertTrue({"parent_cycle", "duplicate_id", "missing_paragraph", "year"}.issubset(self.codes(errors)))
        self.assertEqual(library.measure_record(record, self.path)["status"], "invalid")

    def test_missing_parent_illegal_kind_and_relation_are_reported(self):
        record = self.get_record()
        record["sections"][0]["parent_id"] = "missing"
        record["materials"][0]["kind"] = "unknown"
        record["sections"][1]["paragraphs"][0]["relations"] = [{"to": "missing", "type": "回答", "explanation": ""}]
        errors, _ = library.validate_record(record, self.path)
        self.assertTrue({"missing_parent", "kind", "missing_paragraph"}.issubset(self.codes(errors)))

    def test_invalid_container_and_enum_types_are_reports_not_crashes(self):
        record = self.get_record()
        record["paper"]["venue_type"] = {}
        record["source"]["coverage"] = []
        record["materials"][0]["kind"] = {}
        record["materials"][0]["basis"] = []
        errors, _ = library.validate_record(record, self.path)
        self.assertTrue({"venue_type", "coverage", "kind", "basis"}.issubset(self.codes(errors)))

    def test_invalid_asset_path_does_not_abort_other_paper_indexing(self):
        record = sample_record("invalid-path")
        record["source"]["text_path"] = "bad\0name.md"
        self.write_record(record)
        index, _ = library.build_index(self.root)
        self.assertEqual(index["papers_indexed"], 1)
        self.assertIn("asset_path", self.codes(index["errors"]))

    def test_index_bad_json_and_missing_asset_are_visible_while_valid_papers_remain(self):
        missing = sample_record("paper-missing")
        missing["materials"][1]["source"]["asset"] = "assets/not-there.png"
        self.write_record(missing)
        bad = self.root / "papers" / "bad" / "record.json"
        bad.parent.mkdir()
        bad.write_text("{broken", encoding="utf-8")
        result, _ = library.build_index(self.root)
        self.assertEqual(result["status"], "partial")
        self.assertEqual(result["records_found"], 3)
        self.assertEqual(result["papers_indexed"], 2)
        self.assertIn("read_error", self.codes(result["errors"]))
        self.assertIn("missing_asset", self.codes(result["warnings"]))

    def test_index_only_scans_direct_paper_records_and_never_copies_paragraphs(self):
        nested = self.root / "papers" / "nested" / "more" / "record.json"
        nested.parent.mkdir(parents=True)
        nested.write_text(json.dumps(sample_record("nested")), encoding="utf-8")
        result, _ = library.build_index(self.root)
        self.assertEqual(result["papers_indexed"], 1)
        serialized = json.dumps(result, ensure_ascii=False)
        self.assertNotIn("Hello world 中文", serialized)
        self.assertNotIn('"paragraphs"', serialized)
        self.assertEqual(result["materials"][0]["record_path"], str(self.path.resolve()))
        self.assertTrue(Path(result["materials"][1]["source"]["asset"]).is_absolute())

    def test_duplicate_library_paper_ids_are_reported(self):
        self.write_record(sample_record(), dirname="duplicate")
        result, _ = library.build_index(self.root)
        self.assertEqual(result["papers_indexed"], 1)
        self.assertIn("duplicate_paper_id", self.codes(result["errors"]))

    def test_search_all_terms_and_filters_intersect_with_source_locations(self):
        self.write_record(sample_record("conference-one", year=2022, venue_type="conference"))
        index, _ = library.build_index(self.root)
        result = library.search_index(index, query="SLEEP 背景", function="引入", section="intro",
                                      venue_type="journal", venue="research", year_from=2023,
                                      year_to=2025, direction="睡眠", kind="language")
        self.assertEqual(result["matched_count"], 1)
        self.assertEqual(result["results"][0]["paper_id"], "paper-one")
        self.assertEqual(result["results"][0]["source"]["location"], "intro:p1")
        self.assertEqual(result["papers"][0]["id"], "paper-one")
        self.assertEqual(library.search_index(index, query="sleep nonsense")["matched_count"], 0)
        self.assertEqual(library.search_index(index, query="sleep", direction="unknown")["results"], [])

    def test_search_conditions_and_limits_are_literal(self):
        index, _ = library.build_index(self.root)
        self.assertEqual(library.search_index(index, query="可靠 背景")["matched_count"], 1)
        result = library.search_index(index, limit=1)
        self.assertEqual(result["matched_count"], 2)
        self.assertEqual(result["returned_count"], 1)

    def test_utf8_bom_and_nonascii_paths(self):
        path = self.path.parent / "中文记录.json"
        path.write_text(json.dumps(self.get_record(), ensure_ascii=False), encoding="utf-8-sig")
        self.assertEqual(library.read_json(path)["paper"]["title"], "Mixed 中文 Sleep Study")
        code, result = self.run_cli(["measure", str(path)])
        self.assertEqual(code, 0)
        self.assertEqual(result["body"]["word_units"], 10)

    def test_measure_and_index_outputs_never_overwrite_records_or_sources(self):
        original = self.path.read_bytes()
        code, result = self.run_cli(["measure", str(self.path), "--output", str(self.path)])
        self.assertEqual(code, 2)
        self.assertIn("protected_output", self.codes(result["errors"]))
        self.assertEqual(self.path.read_bytes(), original)
        text_path = self.path.parent / "source.md"
        original_text = text_path.read_bytes()
        code, result = self.run_cli(["index", str(self.root), "--output", str(text_path)])
        self.assertEqual(code, 2)
        self.assertEqual(text_path.read_bytes(), original_text)
        self.assertIn("protected_output", self.codes(result["errors"]))

    def test_hard_link_output_cannot_truncate_a_source(self):
        link = self.root / "linked-result.json"
        try:
            os.link(self.path, link)
        except OSError as exc:
            self.skipTest(f"Filesystem cannot create a hard link: {exc}")
        before = self.path.read_bytes()
        code, result = self.run_cli(["measure", str(self.path), "--output", str(link)])
        self.assertEqual(code, 2)
        self.assertIn("protected_output", self.codes(result["errors"]))
        self.assertEqual(self.path.read_bytes(), before)

    def test_index_cannot_overwrite_unregistered_publication_page_original(self):
        page = self.path.parent / "source" / "publication-page.html"
        page.parent.mkdir()
        page.write_text("<html>出版页面原件</html>", encoding="utf-8")
        before = page.read_bytes()
        code, result = self.run_cli(["index", str(self.root), "--output", str(page)])
        self.assertEqual(code, 2)
        self.assertIn("protected_output", self.codes(result["errors"]))
        self.assertEqual(page.read_bytes(), before)

    def test_index_cannot_overwrite_source_original_beside_invalid_json_record(self):
        bad_record = self.root / "papers" / "broken" / "record.json"
        original = bad_record.parent / "source" / "original.pdf"
        original.parent.mkdir(parents=True)
        bad_record.write_text("{broken", encoding="utf-8")
        original.write_bytes(b"Original PDF bytes; do not overwrite.")
        before = original.read_bytes()
        code, result = self.run_cli(["index", str(self.root), "--output", str(original)])
        self.assertEqual(code, 2)
        self.assertIn("protected_output", self.codes(result["errors"]))
        self.assertEqual(original.read_bytes(), before)
        self.assertEqual(bad_record.read_text(encoding="utf-8"), "{broken")

    def test_cli_writes_only_selected_results_and_searches_them(self):
        before = self.path.read_bytes()
        output = self.root / "results" / "index.json"
        code, printed = self.run_cli(["index", str(self.root), "--output", str(output)])
        self.assertEqual(code, 0)
        self.assertIsNone(printed)
        code, result = self.run_cli(["search", str(output), "--query", "背景", "--venue", "research", "--kind", "language"])
        self.assertEqual(code, 0)
        self.assertEqual(result["matched_count"], 1)
        self.assertEqual(self.path.read_bytes(), before)
        measurement = self.root / "results" / "measure.json"
        code, _ = self.run_cli(["measure", str(self.path), "--output", str(measurement)])
        self.assertEqual(code, 0)
        self.assertEqual(library.read_json(measurement)["body"]["word_units"], 10)

    def test_cli_errors_are_json_and_bad_records_are_not_written_back(self):
        self.path.write_text("bad json", encoding="utf-8")
        code, result = self.run_cli(["index", str(self.root)])
        self.assertEqual(code, 2)
        self.assertEqual(result["status"], "partial")
        self.assertEqual(result["papers_indexed"], 0)
        self.assertEqual(self.path.read_text(encoding="utf-8"), "bad json")
        code, result = self.run_cli(["measure", str(self.path)])
        self.assertEqual(code, 2)
        self.assertEqual(result["status"], "invalid")

    def test_cli_rejects_reversed_year_filter(self):
        output = self.root / "index.json"
        self.run_cli(["index", str(self.root), "--output", str(output)])
        code, result = self.run_cli(["search", str(output), "--year-from", "2026", "--year-to", "2020"])
        self.assertEqual(code, 2)
        self.assertEqual(result["status"], "invalid")


if __name__ == "__main__":
    unittest.main(verbosity=2)
