"""Check discoverability, ownership and accessible grouping in settings."""
from pathlib import Path
import xml.etree.ElementTree as ET

source = Path(__file__).resolve().parents[1] / "addon/content/preferences.xhtml"
root = ET.fromstring(
    '<root xmlns:html="http://www.w3.org/1999/xhtml">'
    + source.read_text(encoding="utf-8") + "</root>"
)
parents = {child: node for node in root.iter() for child in node}
panels = root.findall(".//*[@data-panel]")
tabs = root.findall(".//*[@data-tab]")
order = ["connection", "index", "content", "sync", "export-notify"]
assert [p.get("data-panel") for p in panels] == order, "incorrect settings panel order"
assert [t.get("data-tab") for t in tabs] == order, "incorrect settings tab order"
for nodes in (tabs, panels):
    active = [n for n in nodes if "active" in n.get("class", "").split()]
    assert active == nodes[:1], "the destinations tab must open first"
ids = [node.get("id") for node in root.iter() if node.get("id")]
assert len(ids) == len(set(ids)), "duplicate control ID"

ownership = {
    "connection": """
        syncTargetCraft craftApiLink craftFolderId craftArchiveByTag
        syncTargetWps mcpConfigJson
    """,
    "index": "craftLibraryEnabled craftLibraryCollectionId craftLibraryFields",
    "content": "readingTemplate",
    "sync": """
        autoSyncEnabled autoSyncOnModify autoSyncTag changePollEnabled
        changePollInterval quietMode updateExisting incrementalSync promptOnConflict
        syncConcurrency defaultTags
    """,
    "export-notify": """
        markdownDirectory markdownNickname markdownSubdirectory
        markdownImagesDirectory mcpServerWriteEnabled mcpServerToken
    """,
}
controls = {"input", "textarea", "select", "checkbox", "button", "menulist"}


def tag(node):
    return node.tag.rsplit("}", 1)[-1]


for panel in panels:
    name = panel.get("data-panel")
    expected = set(ownership[name].split())
    found = set()
    for node in panel.iter():
        key = node.get("preference") or node.get("data-zws-pref")
        if key:
            assert key in expected, f"wrong settings panel for {key}"
            assert key not in found, f"duplicate settings control for {key}"
            found.add(key)
        if node is panel:
            continue
        grouped = False
        ancestor = parents[node]
        while ancestor is not panel:
            if tag(node) == tag(ancestor) == "details":
                raise AssertionError("nested disclosure")
            grouped |= bool({"zws-card", "zws-setup"}.intersection(ancestor.get("class", "").split()))
            ancestor = parents[ancestor]
        if tag(node) in controls:
            assert grouped, f"unowned control {node.get('id')}"
        if tag(node) == "details":
            assert len(node) and tag(node[0]) == "summary" and "open" not in node.attrib, "disclosures must begin with a summary and start closed"
    assert found == expected, f"missing settings in {name}: {expected - found}"

index = root.find(".//*[@id='zws-craft-library']")
assert index is not None and index.find(".//*[@id='zws-pref-apply']") is not None
wps = root.find(".//*[@data-zws-disclosure='wps-connection']")
assert wps is not None and wps.find(".//*[@preference='syncTargetWps']") is not None
