"""Validate the Zotero settings fragment and its default control density."""
from pathlib import Path
import xml.etree.ElementTree as ET

source = Path(__file__).resolve().parents[1] / 'addon/content/preferences.xhtml'
root = ET.fromstring('<root xmlns:html="http://www.w3.org/1999/xhtml">' + source.read_text(encoding='utf-8') + '</root>')
parents = {child: node for node in root.iter() for child in node}
panels = root.findall('.//*[@data-panel]')
tabs = root.findall('.//*[@data-tab]')
order = ['connection', 'content', 'sync', 'export-notify']
assert [p.get('data-panel') for p in panels] == order, 'Incorrect settings panel order'
assert [tab.get('data-tab') for tab in tabs] == order, 'Incorrect settings tab order'
assert len({parents[p] for p in panels}) == 1, 'Settings panels must be siblings'
for nodes in (tabs, panels):
    assert [node for node in nodes if 'active' in node.get('class', '').split()] == nodes[:1], 'Connections must be the only initially active tab and panel'
ids = [node.get('id') for node in root.iter() if node.get('id')]
assert len(ids) == len(set(ids)), 'Duplicate settings control IDs'
controls = set('input checkbox button menulist select textarea richlistbox tree radiogroup'.split())
prefix = 'zotero-prefpane-__addonRef__-'


def visible_controls(node):
    tag = node.tag.rsplit('}', 1)[-1]
    if 'hidden' in node.attrib or 'zws-hidden' in node.get('class', '').split():
        return
    if tag == 'details' and 'open' not in node.attrib:
        return
    if tag in controls and not {'readonly', 'disabled'}.intersection(node.attrib) and node.get('type') != 'hidden':
        yield node
    for child in node:
        yield from visible_controls(child)


def native(*names):
    return [prefix + name for name in names]


primary = {
    'connection': native('syncTargetWps', 'syncTargetCraft', 'mcpAuth', 'mcpTestBtn', 'craftApiLink', 'craftApiToken', 'craftTestBtn'),
    'content': ['zws-pkoDraftMode', *native(*(f'syncInclude{suffix}' for suffix in ('Abstract', 'Attachments', 'Annotations', 'Tags', 'Notes')))],
    'sync': [*native('updateExisting', 'incrementalSync', 'promptOnConflict'), 'zws-finalizeRequiresConfirm'],
    'export-notify': [*native('markdownDirectory'), 'zws-markdown-nickname', 'zws-markdown-subdirectory', 'zws-markdown-images', 'zws-markdown-test'],
}
folded = {
    'connection': {
        'connection-settings': native('mcpInterfaceType', 'mcpConfigJson'),
        'connection-capabilities': [f'zws-{name}-capability' for name in ('agent', 'bn', 'mineru', 'directory', 'wps', 'craft')] + ['zws-operation-error', 'zws-craft-probe-document'],
    },
    'content': {
        'content-settings': native('titleTemplate', 'bodyTemplate', 'analysisPromptList', 'readingPreset', 'colorSemanticMap'),
    },
    'sync': {
        'sync-target-settings': native('craftFolderId', 'defaultTags', 'craftArchiveByTag', 'syncConcurrency'),
        'sync-layout': ['zws-wpsLayoutEnabled', 'zws-craftLayoutEnabled', 'zws-craftSubpageThreshold', 'zws-craft-palette'],
        'sync-auto': native('autoSyncEnabled', 'autoSyncOnModify', 'autoSyncTag', 'libraryList'),
        'sync-pull': [*native('changePollEnabled', 'changePollInterval'), 'zws-reauthorPollSeconds', 'zws-reauthorAutoAdopt', 'zws-candidateRetentionDays'],
    },
    'export-notify': {
        'export-notify-settings': native('mcpServerWriteEnabled', 'mcpServerToken', 'mcpServerTokenGenerate'),
        'export-notifications': ['zws-reset-notifications'],
    },
}
for panel in panels:
    name = panel.get('data-panel')
    details = panel.findall('.//{*}details')
    assert all('open' not in d.attrib for d in details), f'{name}: disclosure open by default'
    visible = list(visible_controls(panel))
    assert len(visible) <= 7, f'{name}: {len(visible)} visible controls (maximum 7)'
    assert {node.get('id') for node in visible} == set(primary[name]), f'{name}: unexpected default visible controls'
    for disclosure, required in folded[name].items():
        card = panel.find(f'./{{*}}details[@data-zws-disclosure="{disclosure}"]')
        assert card is not None, f'{name}: missing {disclosure} disclosure'
        assert all(card.find(f'.//*[@id="{key}"]') is not None for key in required), f'{disclosure}: misplaced settings or diagnostics'
    print(f'{name}: {len(visible)} default visible controls')

for credential, test in [('mcpAuth', 'mcpTestBtn'), ('craftApiToken', 'craftTestBtn')]:
    card = parents[parents[root.find(f'.//*[@id="{prefix}{credential}"]')]]
    assert card.find(f'.//*[@id="{prefix}{test}"]') is not None, f'{test}: not in its credential card'

notifications = panels[3].find('./{*}details[@data-zws-disclosure="export-notifications"]')
assert notifications.find('.//*[@data-zws-pref="quietMode"]') is not None, 'Export must own notification preferences'
markers = root.findall('.//*[@data-zws-dirty]')
assert [marker.get('data-zws-dirty') for marker in markers] == order[1:], 'Incorrect staged settings markers'
apply = root.find('.//*[@id="zws-pref-apply"]')
scope = parents[apply].get('aria-describedby')
assert scope and parents[apply].find(f'./*[@id="{scope}"]') is not None, 'Apply needs an accessible save-scope explanation'
