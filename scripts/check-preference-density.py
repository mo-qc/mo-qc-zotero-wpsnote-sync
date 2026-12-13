"""Validate the Zotero settings fragment and its default control density."""
from pathlib import Path
import xml.etree.ElementTree as ET

source = Path(__file__).resolve().parents[1] / 'addon/content/preferences.xhtml'
root = ET.fromstring('<root xmlns:html="http://www.w3.org/1999/xhtml">' + source.read_text(encoding='utf-8') + '</root>')
parents = {child: node for node in root.iter() for child in node}
panels = root.findall('.//*[@data-panel]')
assert [p.get('data-panel') for p in panels] == ['draft', 'process', 'align', 'export']
assert len({parents[p] for p in panels}) == 1, 'Settings panels must be siblings'
ids = [node.get('id') for node in root.iter() if node.get('id')]
assert len(ids) == len(set(ids)), 'Duplicate settings control IDs'
controls = set('input checkbox button menulist select textarea richlistbox tree radiogroup'.split())


def visible_controls(node):
    tag = node.tag.rsplit('}', 1)[-1]
    if 'hidden' in node.attrib or 'zws-hidden' in node.get('class', '').split():
        return
    if tag == 'details' and 'open' not in node.attrib:
        return
    if tag in controls:
        yield node.get('id')
    for child in node:
        yield from visible_controls(child)


primary = {
    'draft': ['zws-pkoDraftMode', 'zotero-prefpane-__addonRef__-analysisOpenWorkbench'],
    'process': [f'zotero-prefpane-__addonRef__-{key}' for key in ('syncTargetWps', 'syncTargetCraft', 'craftApiLink', 'craftApiToken', 'mcpAuth', 'craftTestBtn')],
    'align': ['zws-reauthorPollSeconds'],
    'export': ['zotero-prefpane-__addonRef__-mcpServerWriteEnabled'],
}
for panel in panels:
    name = panel.get('data-panel')
    details = panel.findall('.//{*}details')
    assert any(d.get('data-zws-disclosure') == f'{name}-settings' for d in details), name
    assert all('open' not in d.attrib for d in details), f'{name}: disclosure open by default'
    visible = list(visible_controls(panel))
    assert len(visible) <= 7, f'{name}: {len(visible)} visible controls (maximum 7)'
    assert set(primary[name]).issubset(visible), f'{name}: missing visible primary control'
    print(f'{name}: {len(visible)} default visible controls')
