"""Regression tests for Zotero attachment resolution."""

from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile
import unittest

from zotero_local import lookup


class ZoteroLookupTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.base = self.root / "linked files"
        self.base.mkdir()
        self.database = self.root / "zotero.sqlite"
        with closing(sqlite3.connect(self.database)) as db, db:
            db.executescript("""
                CREATE TABLE libraries(libraryID INTEGER, type TEXT);
                CREATE TABLE groups(groupID INTEGER, libraryID INTEGER);
                CREATE TABLE items(itemID INTEGER PRIMARY KEY, libraryID INTEGER, key TEXT, itemTypeID INTEGER);
                CREATE TABLE itemTypes(itemTypeID INTEGER, typeName TEXT);
                CREATE TABLE deletedItems(itemID INTEGER);
                CREATE TABLE itemAttachments(itemID INTEGER, parentItemID INTEGER, linkMode INTEGER,
                                             contentType TEXT, path TEXT);
                CREATE TABLE fields(fieldID INTEGER, fieldName TEXT);
                CREATE TABLE itemDataValues(valueID INTEGER, value TEXT);
                CREATE TABLE itemData(itemID INTEGER, fieldID INTEGER, valueID INTEGER);
                CREATE TABLE collections(collectionID INTEGER, libraryID INTEGER,
                                         collectionName TEXT, parentCollectionID INTEGER, key TEXT);
                CREATE TABLE deletedCollections(collectionID INTEGER);
                CREATE TABLE collectionItems(collectionID INTEGER, itemID INTEGER);
                INSERT INTO libraries VALUES (1, 'user'), (2, 'group');
                INSERT INTO groups VALUES (42, 2);
                INSERT INTO itemTypes VALUES (1, 'journalArticle'), (2, 'attachment'), (3, 'note'), (4, 'webpage');
                INSERT INTO items VALUES (1, 1, 'PARENT01', 1), (2, 1, 'STORED01', 2), (3, 1, 'MISSING1', 2),
                    (4, 1, 'DELETED1', 2), (5, 2, 'PARENT01', 1), (6, 2, 'LINKED01', 2), (7, 1, 'ESCAPE01', 2),
                    (8, 1, 'NOPDF001', 1), (9, 1, 'PARENT02', 1), (10, 1, 'SUPP0001', 2), (11, 1, 'SUPP0002', 2),
                    (12, 1, 'NOTE0001', 3), (13, 1, 'PAGE0001', 4), (14, 1, 'SUPP0003', 2),
                    (15, 1, 'MAIN0003', 2), (16, 1, 'PARENT03', 1), (17, 1, 'MAIN0002', 2);
                INSERT INTO itemAttachments VALUES
                    (2, 1, 1, 'application/pdf', 'storage:论文 #1.pdf'),
                    (3, 1, 0, 'application/pdf', 'storage:unavailable.pdf'),
                    (4, 1, 0, 'application/pdf', 'storage:deleted.pdf'),
                    (6, 5, 2, 'application/pdf', 'attachments:sub/linked.pdf'),
                    (7, 1, 0, 'application/pdf', 'storage:../STORED01/论文 #1.pdf'),
                    (10, 9, 0, 'application/pdf', 'storage:renamed.pdf'),
                    (11, 9, 0, 'application/pdf', 'storage:paper_supplementary_material.PDF'),
                    (14, 16, 0, 'application/pdf', 'storage:论文_补充材料.pdf'),
                    (15, 16, 0, 'application/pdf', 'storage:正文.pdf'),
                    (17, 9, 0, 'application/pdf', 'storage:main-text.pdf');
                INSERT INTO deletedItems VALUES (4);
                INSERT INTO fields VALUES (1, 'title'), (2, 'DOI');
                INSERT INTO itemDataValues VALUES (1, '例文 A Study'), (2, '10.1234/EXAMPLE'),
                    (3, 'A title without a PDF'), (4, 'Missing main text'), (5, 'Supplementary Information'),
                    (6, 'Paper with main and supplement'), (7, '补充材料');
                INSERT INTO itemData VALUES (1, 1, 1), (1, 2, 2), (5, 1, 1), (8, 1, 3), (9, 1, 4),
                    (10, 1, 5), (11, 1, 5), (14, 1, 7), (16, 1, 6);
                INSERT INTO collections VALUES (1, 1, '智能体', NULL, 'COLL0001'),
                    (2, 1, '待读', 1, 'COLL0002'), (3, 2, '待读', NULL, 'COLL0003'),
                    (4, 1, '已删除', 1, 'COLL0004');
                INSERT INTO deletedCollections VALUES (4);
                INSERT INTO collectionItems VALUES (1, 1), (2, 1), (2, 9), (2, 12), (2, 13), (3, 5), (4, 8);
            """)
        self.stored = self.root / "storage" / "STORED01" / "论文 #1.pdf"
        self.linked = self.base / "sub" / "linked.pdf"
        storage = self.root / "storage"
        for file in (self.stored, self.linked, storage / "SUPP0001" / "renamed.pdf",
                     storage / "SUPP0002" / "paper_supplementary_material.PDF",
                     storage / "SUPP0003" / "论文_补充材料.pdf", storage / "MAIN0003" / "正文.pdf"):
            file.parent.mkdir(parents=True, exist_ok=True)
            file.touch()

    def test_doi_and_specific_pdf_with_missing_and_deleted_siblings(self):
        before = self.database.read_bytes()
        match = lookup(self.root, "https://doi.org/10.1234/example", None, 10)
        self.assertEqual(match["status"], "multiple_pdfs")
        self.assertEqual({pdf["key"]: pdf["status"] for pdf in match["items"][0]["pdfs"]},
                         {"STORED01": "available", "MISSING1": "missing_file", "ESCAPE01": "invalid_path"})
        match = lookup(self.root, "zotero://open-pdf/library/items/STORED01?page=3", None, 10)
        self.assertEqual(match["status"], "available")
        self.assertEqual(match["items"][0]["title"], "例文 A Study")
        self.assertEqual(Path(match["items"][0]["pdfs"][0]["pdf_path"]), self.stored)
        self.assertEqual(self.database.read_bytes(), before)

    def test_duplicate_titles_and_group_linked_attachment(self):
        match = lookup(self.root, "  例文 a STUDY  ", None, 1)
        self.assertEqual((match["status"], match["match_count"]), ("multiple_items", 2))
        url = "zotero://select/groups/42/items/PARENT01"
        self.assertEqual(lookup(self.root, url, None, 10)["status"], "attachment_base_dir_required")
        match = lookup(self.root, url, self.base, 10)
        self.assertEqual(match["status"], "available")
        self.assertEqual(Path(match["items"][0]["pdfs"][0]["pdf_path"]), self.linked)

    def test_missing_entry_and_entry_without_a_pdf(self):
        self.assertEqual(lookup(self.root, "nothing matches", None, 10)["status"], "not_found")
        self.assertEqual(lookup(self.root, "without a PDF", None, 10)["status"], "no_pdf")

    def test_never_selects_labeled_supplement_in_place_of_missing_main(self):
        match = lookup(self.root, "Missing main text", None, 10)
        self.assertEqual(match["status"], "missing_file")
        self.assertEqual({pdf["key"]: pdf["role"] for pdf in match["items"][0]["pdfs"]},
                         {"MAIN0002": "main_candidate", "SUPP0001": "supplement", "SUPP0002": "supplement"})
        self.assertEqual(lookup(self.root, "SUPP0001", None, 10)["status"], "supplement_only")
        match = lookup(self.root, "Paper with main and supplement", None, 10)
        self.assertEqual(match["status"], "available")
        self.assertEqual([pdf["key"] for pdf in match["items"][0]["pdfs"] if pdf["role"] == "main_candidate"],
                         ["MAIN0003"])

    def test_all_and_collection_recursive_selection(self):
        all_items = lookup(self.root, None, self.base, None)
        self.assertEqual(all_items["status"], "batch")
        self.assertEqual(all_items["match_count"], 5)
        self.assertEqual(len(all_items["items"]), all_items["match_count"])
        for selector in ("智能体", "智能体 / 待读", "zotero://select/library/collections/COLL0001"):
            result = lookup(self.root, None, self.base, None, collection=selector)
            self.assertEqual([item["key"] for item in result["items"]], ["PARENT01", "PARENT02"])
        self.assertEqual(lookup(self.root, None, None, None, collection="待读")["status"], "multiple_collections")
        self.assertEqual(lookup(self.root, None, None, None, collection="已删除")["status"], "collection_not_found")
        group = lookup(self.root, None, self.base, None, collection="zotero://select/groups/42/collections/COLL0003")
        self.assertEqual([item["zotero_url"] for item in group["items"]], ["zotero://select/groups/42/items/PARENT01"])

    def test_filename_alone_does_not_exclude_a_main_pdf(self):
        title = "Designing an Online Appendix"
        filename = title + ".pdf"
        (self.root / "storage" / "MAIN0003" / filename).touch()
        with closing(sqlite3.connect(self.database)) as db, db:
            db.execute("UPDATE itemAttachments SET path = ? WHERE itemID = 15", ("storage:" + filename,))
            db.execute("UPDATE itemDataValues SET value = ? WHERE valueID = 6", (title,))
            db.execute("DELETE FROM itemData WHERE itemID = 11")
        result = lookup(self.root, title, None, 10)
        self.assertEqual(result["status"], "available")
        pdf = next(pdf for pdf in result["items"][0]["pdfs"] if pdf["key"] == "MAIN0003")
        self.assertEqual(pdf["role"], "main_candidate")
        self.assertTrue(pdf["supplement_filename_hint"])
        [unlabeled] = lookup(self.root, "SUPP0002", None, 10)["items"][0]["pdfs"]
        self.assertEqual(unlabeled["role"], "main_candidate")
        self.assertTrue(unlabeled["supplement_filename_hint"])

    def test_literal_collection_name_and_hierarchical_path_require_a_choice(self):
        with closing(sqlite3.connect(self.database)) as db, db:
            db.execute("INSERT INTO collections VALUES (7, 1, '智能体/待读', NULL, 'COLL0007')")
            db.execute("INSERT INTO collectionItems VALUES (7, 8)")
        result = lookup(self.root, None, None, None, collection="智能体/待读")
        self.assertEqual(result["status"], "multiple_collections")
        self.assertEqual(result["items"], [])
        choices = {c["name"]: c["zotero_url"] for c in result["collections"]}
        self.assertEqual(set(choices), {"智能体/待读", "待读"})
        nested = lookup(self.root, None, None, None, collection=choices["待读"])
        literal = lookup(self.root, None, None, None, collection=choices["智能体/待读"])
        self.assertEqual({item["key"] for item in nested["items"]}, {"PARENT01", "PARENT02"})
        self.assertEqual({item["key"] for item in literal["items"]}, {"NOPDF001"})


if __name__ == "__main__":
    unittest.main()
