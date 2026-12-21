"""Validate task ownership, grouping and default visibility in Zotero settings."""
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


def tag(node):
    return node.tag.rsplit('}', 1)[-1]


def native(*names):
    return [prefix + name for name in names]


def visible(node, panel, expand=False):
    while node is not panel:
        if 'hidden' in node.attrib or node.get('type') == 'hidden' or 'zws-hidden' in node.get('class', '').split():
            return False
        if not expand and tag(node) == 'details' and 'open' not in node.attrib:
            return False
        node = parents[node]
    return True


def group_key(card):
    if card.get('data-zws-disclosure'):
        return card.get('data-zws-disclosure')
    if card.get('data-zws-content-defaults') == 'true':
        return 'inclusion'
    heading = card.find('./{*}h3')
    return heading.get('data-l10n-id') if heading is not None else None


# Each entry owns required IDs and staged preferences, not a fixed number of
# template presets, variables or dynamically rendered editor controls.
groups = {
    'connection': {
        'pref-card-mcpConnection': (native('mcpConfigJson', 'mcpConfigStatus', 'mcpTestBtn'), []),
        'pref-card-craftConnection': (native('craftApiLink', 'craftApiToken', 'craftTestBtn'), []),
        'zws-craft-library': (['zws-library-enabled', 'zws-library-collections', 'zws-library-collection', 'zws-library-discover', 'zws-library-schema', 'zws-library-mapping', 'zws-library-status', 'zws-library-page', 'zws-library-name', 'zws-library-review-create', 'zws-library-create-summary', 'zws-library-confirm-create'], ['craftLibraryEnabled', 'craftLibraryCollectionId']),
        'connection-capabilities': ([f'zws-{name}-capability' for name in ('agent', 'bn', 'mineru', 'directory', 'wps', 'craft')] + ['zws-operation-error', 'zws-craft-probe-document'], []),
        'zws-craft-library': (['zws-library-enabled', 'zws-library-collections', 'zws-library-collection', 'zws-library-discover', 'zws-library-schema', 'zws-library-mapping', 'zws-library-status', 'zws-library-page', 'zws-library-name', 'zws-library-review-create', 'zws-library-create-summary', 'zws-library-confirm-create'], ['craftLibraryEnabled', 'craftLibraryCollectionId', 'craftLibraryFields']),
    },
    'content': {
        'inclusion': (native(*(f'syncInclude{suffix}' for suffix in ('Abstract', 'Attachments', 'Annotations', 'Tags', 'Notes'))), []),
        'pref-card-reading': (native('readingPreset'), []),
        'content-template': (native('titleTemplate', 'bodyTemplate', 'titlePreview', 'bodyPreview', 'bodyPreviewRender', 'previewRefreshBtn', 'presetBar', 'varChips', 'viewSwitch'), []),
        'content-craft': (['zws-craft-template-editor'], []),
        'content-colors': (['zws-color-groups', 'zws-color-groups-status'], []),
        'content-research': (['zws-pkoDraftMode', 'zws-pkoSectionDefault', 'zws-reset-content-group', 'zws-reset-sync-layout', 'zws-wpsLayoutEnabled', 'zws-pref-preview-body', 'zws-help-mode', 'zws-help-section', 'zws-help-summary', 'zws-help-wps-layout'], ['pkoDraftMode', 'pkoSectionDefault', 'showChangeSummary', 'wpsLayoutEnabled']),
        'content-palette': (['zws-craft-palette', 'zws-craft-palette-help'], []),
        'content-analysis': (native('analysisPromptList', 'analysisPromptAdd'), []),
    },
    'sync': {
        'pref-syncTarget': (native('syncTargetWps', 'syncTargetCraft'), []),
        'pref-card-increment': ([*native('updateExisting', 'incrementalSync', 'promptOnConflict'), 'zws-finalizeRequiresConfirm'], []),
        'pref-card-syncOptions': (native('craftFolderId', 'defaultTags', 'craftArchiveByTag'), []),
        'pref-card-autoSync': (native('autoSyncEnabled', 'autoSyncOnModify', 'autoSyncTag', 'libraryList'), []),
        'sync-pull': ([*native('syncConcurrency', 'changePollEnabled', 'changePollInterval'), 'zws-reset-sync-review', 'zws-reauthorPollSeconds', 'zws-reauthorAutoAdopt', 'zws-candidateRetentionDays'], []),
    },
    'export-notify': {
        'pref-card-markdown': ([*native('markdownDirectory'), 'zws-markdown-nickname', 'zws-markdown-subdirectory', 'zws-markdown-images', 'zws-markdown-test'], []),
        'pref-card-mcpServer': (native('mcpServerWriteEnabled', 'mcpServerToken', 'mcpServerTokenGenerate'), []),
        'pref-ui-notifications': (['zws-reset-notifications'], ['quietMode']),
    },
}
folded = {
    'connection': ['zws-craft-library', 'connection-capabilities'],
    'content': ['content-template', 'content-craft', 'content-colors', 'content-research', 'content-palette', 'content-analysis'],
    'sync': ['sync-pull'],
    'export-notify': [],
}
template_buttons = {
    'data-preset': prefix + 'presetBar',
    'data-var': prefix + 'varChips',
    'data-view': prefix + 'viewSwitch',
}
for disclosure in root.findall('.//{*}details'):
    ancestor = parents[disclosure]
    while ancestor is not root:
        assert tag(ancestor) != 'details', 'Settings disclosures must not be nested'
        ancestor = parents[ancestor]

for panel in panels:
    name = panel.get('data-panel')
    cards = list(panel)
    for card in cards:
        assert 'zws-card' in card.get('class', '').split() and tag(card) in ('div', 'details'), f'{name}: ungrouped settings content (controls must belong to a task card)'
    details = panel.findall('.//{*}details')
    assert all(parents[d] is panel for d in details), f'{name}: disclosures must be independent panel children'
    assert all('open' not in d.attrib for d in details), f'{name}: disclosure open by default'
    for disclosure in folded[name]:
        assert panel.find(f'./{{*}}details[@data-zws-disclosure="{disclosure}"]') is not None, f'{name}: missing {disclosure} disclosure'
    assert [d.get('data-zws-disclosure') for d in details] == folded[name], f'{name}: unexpected task disclosure'
    assert [group_key(card) for card in cards] == list(groups[name]), f'{name}: incorrect task card order or unknown group'
    for card in cards:
        key = group_key(card)
        required_ids, required_prefs = groups[name][key]
        assert visible(card, panel, expand=True), f'{key}: task group must not be hidden'
        assert visible(card, panel) == (key not in folded[name]), f'{key}: incorrect task group visibility'
        required = [card.find(f'.//*[@id="{control_id}"]') for control_id in required_ids]
        required += [card.find(f'.//*[@data-zws-pref="{pref}"]') for pref in required_prefs]
        assert all(node is not None for node in required), f'{key}: misplaced settings or diagnostics'
        visible_required = [node for node in required if node.get('id') != prefix + 'bodyPreview']
        if key != 'zws-craft-library':
            assert all(visible(node, panel, expand=True) for node in visible_required), f'{key}: required task settings must remain visible within their group'
        if key != 'zws-craft-library':
            assert all(visible(node, panel) == (key not in folded[name]) for node in visible_required), f'{key}: incorrect default visibility'
        editable = []
        for node in card.iter():
            if tag(node) not in controls:
                continue
            template_button = False
            if name == 'content' and key == 'content-template' and tag(node) == 'button':
                template_button = any(node.get(attr) and parents[node].get('id') == container for attr, container in template_buttons.items())
            allowed_ids = required_ids
            if name == 'connection' and key == 'zws-craft-library':
                allowed_ids = required_ids
            elif name == 'content':
                allowed_ids = {
                    'inclusion': native(*(f'syncInclude{suffix}' for suffix in ('Abstract', 'Attachments', 'Annotations', 'Tags', 'Notes'))),
                    'pref-card-reading': native('readingPreset'),
                    'content-template': native('titleTemplate', 'bodyTemplate', 'titlePreview', 'bodyPreview', 'previewRefreshBtn'),
                    'content-craft': [],
                    'content-colors': [],
                    'content-research': ['zws-pkoDraftMode', 'zws-pkoSectionDefault', 'zws-reset-content-group', 'zws-reset-sync-layout', 'zws-wpsLayoutEnabled'],
                    'content-palette': ['zws-craft-palette'],
                    'content-analysis': native('analysisPromptAdd'),
                }[key]
            assert node.get('id') in allowed_ids or node.get('data-zws-pref') in required_prefs or template_button, f'{key}: unknown or misplaced control {node.get("id") or node.get("data-zws-pref") or tag(node)}'
            if not template_button and 'readonly' not in node.attrib and 'disabled' not in node.attrib and node.get('type') != 'hidden' and visible(node, panel, expand=True):
                editable.append(node)
        assert len(editable) <= 7, f'{key}: {len(editable)} controls in one task card (maximum 7, excluding template tools)'
        if name == 'content':
            counts = dict(zip(groups[name], [5, 1, 3, 0, 0, 6, 1, 1]))
            assert len(editable) == counts[key], f'{key}: incorrect editable control count'
            summaries = {
                'content-template': 'pref-card-template',
                'content-craft': 'pref-card-craftTemplate',
                'content-colors': 'pref-card-contentAdvanced',
                'content-research': 'pref-card-sections',
                'content-palette': 'pref-card-palette',
                'content-analysis': 'pref-card-analysis',
            }
            if key in summaries:
                assert tag(card[0]) == 'summary' and card[0].get('data-l10n-id') == summaries[key], f'{key}: incorrect disclosure summary'
            if key in ('content-craft', 'content-colors'):
                mounts = ['zws-craft-template-editor'] if key == 'content-craft' else ['zws-color-groups']
                for mount_id in mounts:
                    mount = card.find(f'./{{*}}div[@id="{mount_id}"]')
                    assert mount is not None and not list(mount) and not (mount.text or '').strip(), f'{key}: editor mount must be an empty direct div'
            if key == 'content-colors':
                assert [tag(node) for node in card] == ['summary', 'p', 'div', 'p'], 'content-colors: incorrect editor structure'
                assert card[1].get('data-l10n-id') == 'pref-colorSemanticMap-help' and card[3].get('role') == 'status', 'content-colors: missing accessible help or status'
            if key == 'content-research':
                assert tag(card[1]) == 'p' and card[1].get('data-l10n-id') == 'pref-research-help', 'content-research: missing leading help'
                for control_id, values in [('zws-pkoDraftMode', ['enhanced', 'skeleton', 'direct']), ('zws-pkoSectionDefault', ['all', 'evidence-only'])]:
                    menu = card.find(f'.//*[@id="{control_id}"]')
                    assert tag(menu) == 'menulist' and menu.get('native') == 'true', f'{control_id}: must use a native menulist'
                    help_id = 'zws-help-mode' if control_id == 'zws-pkoDraftMode' else 'zws-help-section'
                    assert menu.get('data-zws-pref') == control_id.removeprefix('zws-') and menu.get('aria-describedby') == help_id, f'{control_id}: missing preference or accessible help binding'
                    items = menu.findall('./menupopup/menuitem')
                    assert len(menu) == 1 and [item.get('value') for item in items] == values and all(item.get('data-l10n-id') for item in items), f'{control_id}: incorrect native menu items'
                    assert card.find(f'.//label[@control="{control_id}"]') is not None, f'{control_id}: missing XUL control label'
            if key == 'content-template':
                for preview_id in native('titlePreview', 'bodyPreview'):
                    assert 'readonly' in card.find(f'.//*[@id="{preview_id}"]').attrib, 'content-template: previews must remain read-only'
    print(f'{name}: {len(cards)} task groups, {len(details)} closed disclosures')

for credential, test in [('mcpConfigJson', 'mcpTestBtn'), ('craftApiToken', 'craftTestBtn')]:
    card = root.find(f'.//*[@id="{prefix}{credential}"]')
    while 'zws-card' not in card.get('class', '').split():
        card = parents[card]
    assert card.find(f'.//*[@id="{prefix}{test}"]') is not None, f'{test}: not in its credential card'

markers = root.findall('.//*[@data-zws-dirty]')
assert [marker.get('data-zws-dirty') for marker in markers] == order[1:], 'Incorrect staged settings markers'
apply = root.find('.//*[@id="zws-pref-apply"]')
scope = parents[apply].get('aria-describedby')
assert scope and parents[apply].find(f'./*[@id="{scope}"]') is not None, 'Apply needs an accessible save-scope explanation'
