"""Find local Zotero paper PDF candidates by item, collection, or entire library."""

from __future__ import annotations

import argparse
from contextlib import closing
import json
from pathlib import Path, PureWindowsPath
import re
import sqlite3
import unicodedata


KEY = re.compile(r"[A-Z0-9]{8}")
ITEM_URL = re.compile(
    r"zotero://(?:select|open-pdf)/(library|groups/([0-9]+))/items/([A-Z0-9]{8})(?:[?#].*)?",
    re.IGNORECASE,
)
COLLECTION_URL = re.compile(
    r"zotero://select/(library|groups/([0-9]+))/collections/([A-Z0-9]{8})(?:[?#].*)?",
    re.IGNORECASE,
)
SUPPLEMENT_LABEL = re.compile(
    r"^(?:supplement(?:al|ary)?(?:\s+(?:materials?|information|data|appendix|figures?|tables?|file))?"
    r"|supporting\s+(?:materials?|information|data|file)|online\s+appendix|appendix"
    r"|补充(?:材料|信息|数据|文件)|附录|補充(?:材料|資訊|資料|檔案)|附錄)"
    r"(?:\s+(?:[a-z]\b|\d+))?(?:\s*[:：.–-]|\s+(?:for|to)\b|\s*$)",
    re.IGNORECASE,
)
SUPPLEMENT_FILENAME = re.compile(
    r"(?:^|[._ -])(?:supplement(?:ary|al)?(?:[._ -]*(?:materials?|information|data|appendix|file))?"
    r"|supp|supporting[._ -]*info(?:rmation)?|online[._ -]*appendix"
    r"|appendix|esm|mmc|sup|补充材料|補充材料|补充信息|補充資訊|附录|附錄)(?:[._ -]?\d+)?$",
    re.IGNORECASE,
)
PAPER_TYPES = ("journalArticle", "conferencePaper", "preprint", "thesis", "report", "manuscript", "bookSection")
PDF_DISCOVERY_TYPES = ("attachment", "document", "webpage")
ITEMS = """
    SELECT i.itemID, i.key, l.type AS library_type, g.groupID, t.typeName,
           a.itemID AS attachment_id, a.parentItemID, a.linkMode, a.contentType, a.path
    FROM items i
    JOIN libraries l USING (libraryID)
    JOIN itemTypes t USING (itemTypeID)
    LEFT JOIN groups g USING (libraryID)
    LEFT JOIN itemAttachments a USING (itemID)
    LEFT JOIN deletedItems d ON d.itemID = i.itemID
    LEFT JOIN deletedItems parent_d ON parent_d.itemID = a.parentItemID
    WHERE d.itemID IS NULL AND parent_d.itemID IS NULL
"""
COLLECTIONS = """
    WITH RECURSIVE tree(collectionID, libraryID, path) AS (
        SELECT collectionID, libraryID, collectionName
        FROM collections
        WHERE parentCollectionID IS NULL AND collectionID NOT IN (SELECT collectionID FROM deletedCollections)
        UNION ALL
        SELECT c.collectionID, c.libraryID, tree.path || '/' || c.collectionName
        FROM collections c JOIN tree ON c.parentCollectionID = tree.collectionID AND c.libraryID = tree.libraryID
        WHERE c.collectionID NOT IN (SELECT collectionID FROM deletedCollections)
    )
    SELECT c.collectionID, c.key, c.collectionName, tree.path, l.type AS library_type, g.groupID
    FROM tree JOIN collections c USING (collectionID)
    JOIN libraries l ON l.libraryID = c.libraryID
    LEFT JOIN groups g ON g.libraryID = c.libraryID
    ORDER BY tree.path, c.collectionID
"""
COLLECTION_ITEMS = """
    WITH RECURSIVE children(collectionID) AS (
        SELECT collectionID FROM collections WHERE collectionID = ?
        UNION
        SELECT c.collectionID FROM collections c JOIN children ON c.parentCollectionID = children.collectionID
        WHERE c.collectionID NOT IN (SELECT collectionID FROM deletedCollections)
    )
    SELECT itemID FROM collectionItems WHERE collectionID IN (SELECT collectionID FROM children)
"""
FIELDS = """
    SELECT id.itemID, f.fieldName, v.value
    FROM itemData id
    JOIN fields f USING (fieldID)
    JOIN itemDataValues v USING (valueID)
    WHERE f.fieldName IN ('title', 'DOI')
"""


def normalized(value: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def doi_value(value: str) -> str:
    return re.sub(r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)", "", normalized(value))


def find_items(db: sqlite3.Connection, query: str) -> list[sqlite3.Row]:
    url = ITEM_URL.fullmatch(query)
    if url:
        group, key = url.group(2, 3)
        scope = "g.groupID = ?" if group else "l.type = 'user'"
        params = (key.upper(), int(group)) if group else (key.upper(),)
        return db.execute(ITEMS + f" AND i.key = ? AND {scope}", params).fetchall()
    if query.lower().startswith("zotero://"):
        raise ValueError("Use a Zotero select/open-pdf link to an item in a personal or group library.")
    if KEY.fullmatch(query):
        matches = db.execute(ITEMS + " AND i.key = ?", (query,)).fetchall()
        if matches:
            return matches

    value = normalized(query)
    doi = doi_value(query)
    exact, partial = set(), set()
    for item_id, field, text in db.execute(FIELDS):
        if (field == "title" and normalized(text) == value) or (
            field == "DOI" and doi_value(text) == doi
        ):
            exact.add(item_id)
        elif field == "title" and value in normalized(text):
            partial.add(item_id)

    matches = []
    for row in db.execute(ITEMS + " AND a.parentItemID IS NULL ORDER BY i.itemID"):
        if row["itemID"] in exact:
            matches.append((True, row))
        elif row["itemID"] in partial:
            matches.append((False, row))
    return [row for is_exact, row in matches if is_exact] or [row for _, row in matches]


def zotero_link(item: sqlite3.Row, kind: str = "items") -> str | None:
    if item["groupID"] is not None:
        scope = f"groups/{item['groupID']}"
    elif item["library_type"] == "user":
        scope = "library"
    else:
        return None
    return f"zotero://select/{scope}/{kind}/{item['key']}"


def collection_matches(db: sqlite3.Connection, selector: str) -> list[sqlite3.Row]:
    collections = db.execute(COLLECTIONS).fetchall()
    url = COLLECTION_URL.fullmatch(selector)
    if url:
        group, key = url.group(2, 3)
        return [c for c in collections if c["key"] == key.upper() and (
            c["groupID"] == int(group) if group else c["library_type"] == "user"
        )]
    if selector.lower().startswith("zotero://"):
        raise ValueError("Use a Zotero select link to a collection.")
    name = normalized(selector)
    path = "/".join(normalized(part) for part in selector.split("/"))
    return [c for c in collections if normalized(c["collectionName"]) == name or normalized(c["path"]) == path]


def batch_items(db: sqlite3.Connection, collection_id: int | None) -> list[sqlite3.Row]:
    types = PAPER_TYPES + PDF_DISCOVERY_TYPES
    placeholders = ", ".join("?" for _ in types)
    query = ITEMS + f" AND a.parentItemID IS NULL AND t.typeName IN ({placeholders})"
    if collection_id is not None:
        query += " AND i.itemID IN (" + COLLECTION_ITEMS + ")"
        types += (collection_id,)
    return db.execute(query + " ORDER BY i.itemID", types).fetchall()


def file_under(root: Path, relative: str) -> Path | None:
    path = PureWindowsPath(relative)
    if path.drive or path.root or ".." in path.parts:
        return None
    try:
        candidate = root.joinpath(*path.parts).resolve()
    except (OSError, RuntimeError):
        return None
    return candidate if candidate.is_relative_to(root) else None


def pdf_attachment(row: sqlite3.Row, data_dir: Path, base_dir: Path | None) -> dict | None:
    path = row["path"] or ""
    mime = (row["contentType"] or "").split(";")[0].strip().lower()
    if row["linkMode"] not in (0, 1, 2) or (
        mime != "application/pdf" and (mime or not path.lower().endswith(".pdf"))
    ):
        return None

    filename = path.split(":", 1)[1] if path.startswith(("storage:", "attachments:")) else path
    result = {"key": row["key"], "zotero_url": zotero_link(row),
              "filename": PureWindowsPath(filename).name or None,
              "status": "missing_file", "pdf_path": None}
    candidate = None
    if path.startswith("storage:") and row["linkMode"] in (0, 1) and KEY.fullmatch(row["key"]):
        storage = data_dir / "storage"
        attachment_dir = file_under(storage, row["key"])
        if attachment_dir is None:
            result["status"] = "invalid_path"
        else:
            candidate = file_under(attachment_dir, path.removeprefix("storage:"))
            if candidate is None:
                result["status"] = "invalid_path"
    elif path.startswith("attachments:") and row["linkMode"] == 2:
        if base_dir is None:
            result["status"] = "attachment_base_dir_required"
        else:
            candidate = file_under(base_dir, path.removeprefix("attachments:"))
            if candidate is None:
                result["status"] = "invalid_path"
    elif path and row["linkMode"] == 2:
        if PureWindowsPath(path).drive.startswith("\\\\") or path.startswith("//"):
            result["status"] = "nonlocal_path"
        elif Path(path).is_absolute():
            candidate = Path(path)
        else:
            result["status"] = "invalid_path"
    elif path:
        result["status"] = "invalid_path"

    if candidate is not None and candidate.is_file():
        result.update(status="available", pdf_path=str(candidate))
    return result


def item_fields(db: sqlite3.Connection, item_id: int) -> dict:
    return dict(db.execute(
        "SELECT fieldName, value FROM (" + FIELDS + " AND id.itemID = ?)", (item_id,)
    ).fetchall())


def describe_item(db: sqlite3.Connection, item: sqlite3.Row, data_dir: Path, base_dir: Path | None) -> dict:
    metadata = item_fields(db, item["parentItemID"] or item["itemID"])
    attachments = (item,) if item["attachment_id"] is not None else db.execute(
        ITEMS + " AND a.parentItemID = ? ORDER BY i.key", (item["itemID"],)
    )
    pdfs = []
    for row in attachments:
        pdf = pdf_attachment(row, data_dir, base_dir)
        if pdf is None:
            continue
        label = item_fields(db, row["itemID"]).get("title")
        stem = PureWindowsPath(pdf["filename"] or "").stem
        label_is_supplement = bool(SUPPLEMENT_LABEL.match(normalized(label or "")))
        title_is_label = normalized(label or "") == normalized(metadata.get("title") or "")
        is_supplement = label_is_supplement and not title_is_label
        pdf.update(label=label, role="supplement" if is_supplement else "main_candidate",
                   supplement_filename_hint=bool(SUPPLEMENT_FILENAME.search(stem)))
        pdfs.append(pdf)

    candidates = [pdf for pdf in pdfs if pdf["role"] == "main_candidate"]
    if len(candidates) == 1:
        status = candidates[0]["status"]
    elif candidates:
        status = "multiple_pdfs"
    else:
        status = "supplement_only" if pdfs else "no_pdf"
    return {"key": item["key"], "zotero_url": zotero_link(item), "title": metadata.get("title"),
            "doi": metadata.get("DOI"), "item_type": item["typeName"], "status": status, "pdfs": pdfs}


def lookup(data_dir: Path, query: str | None, base_dir: Path | None, limit: int | None,
           *, collection: str | None = None) -> dict:
    database = data_dir / "zotero.sqlite"
    if not database.is_file():
        raise ValueError("zotero.sqlite is missing. Pass the Zotero data directory with --data-dir.")
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, timeout=2)) as db:
        db.row_factory = sqlite3.Row
        with db:
            db.execute("BEGIN")
            scope = "item" if query else "collection" if collection else "all"
            matched = []
            if collection:
                matches = collection_matches(db, collection)
                matched = [{"name": c["collectionName"], "path": c["path"], "zotero_url": zotero_link(c, "collections")}
                           for c in matches]
                if len(matches) != 1:
                    status = "multiple_collections" if matches else "collection_not_found"
                    return {"status": status, "scope": scope, "collections": matched,
                            "match_count": 0, "items": []}
                rows = batch_items(db, matches[0]["collectionID"])
            else:
                rows = find_items(db, query) if query else batch_items(db, None)
            items = [describe_item(db, item, data_dir, base_dir) for item in (rows[:limit] if query else rows)]

    if scope == "item":
        count = len(rows)
        status = "multiple_items" if count > 1 else items[0]["status"] if items else "not_found"
    else:
        items = [item for item in items if item["item_type"] in PAPER_TYPES or item["pdfs"]]
        count = len(items)
        status = "batch" if items else "no_papers"
    return {"status": status, "scope": scope, "collections": matched,
            "match_count": count, "items": items[:limit]}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    scope = parser.add_mutually_exclusive_group()
    scope.add_argument("query", nargs="?", help="Paper title, DOI, item/attachment key, or Zotero item link")
    scope.add_argument("--collection", help="Collection name, hierarchical path, or Zotero collection link")
    scope.add_argument("--all", action="store_true", help="Scan the entire local library (the default)")
    parser.add_argument("--data-dir", type=Path, default=Path.home() / "Zotero",
                        help="Folder containing zotero.sqlite and storage")
    parser.add_argument("--attachment-base-dir", type=Path, help="Base directory for relative linked attachments")
    parser.add_argument("--limit", type=int, help="Maximum results to show (default: 10 for item queries)")
    args = parser.parse_args()
    query = args.query.strip() if args.query is not None else None
    collection = args.collection.strip() if args.collection is not None else None
    if query == "" or collection == "" or (args.limit is not None and args.limit < 1):
        parser.error("Specify a nonempty selector and a positive --limit.")
    try:
        result = lookup(args.data_dir.expanduser().resolve(), query,
                        args.attachment_base_dir.expanduser().resolve() if args.attachment_base_dir else None,
                        args.limit if args.limit is not None or not query else 10, collection=collection)
    except (OSError, ValueError, sqlite3.Error) as exc:
        print(json.dumps({"status": "error", "message": str(exc)}, ensure_ascii=True))
        return 2
    print(json.dumps(result, ensure_ascii=True, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
