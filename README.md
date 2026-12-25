# Zotero → WPS/Craft Notes Sync

[![zotero target version](https://img.shields.io/badge/Zotero-10%2B-green?style=flat-square&logo=zotero&logoColor=CC2936)](https://www.zotero.org) [![Zotero Plugins grade](https://zoteroplugins.org/badge/mo-qc-zotero-wpsnote-sync.svg)](https://zoteroplugins.org/p/mo-qc-zotero-wpsnote-sync)

A Zotero 10+ plugin that syncs literature items, notes, PDF links, and annotations to **WPS Notes** via the WPS MCP (Model Context Protocol) endpoint, with controlled two-way sync back into Zotero.

[English](README.md) | [简体中文](doc/README-zhCN.md) | [Architecture](doc/HANDOFF.md)

## Features

- **Manual & auto sync**: Sync selected items from the right-click menu, or auto-sync when a configurable tag is added.
- **Rich content**: Syncs metadata, abstract, attachments, PDF annotations, child notes, and tags.
- **Markdown support**: Annotations and notes are converted to WPS-compatible XML, including bold, italic, links, tables, nested lists (with `listLevel`), checklists, fenced code blocks (with language), blockquotes, inline/block LaTeX, and inline code.
- **Local images**: Local attachment images are embedded as base64 data URIs when syncing notes; pulling a note back from WPS fetches image blocks via `read_image` and writes them as data URIs.
- **Incremental sync**: Skips unchanged rendered content using a baseline for each destination.
- **Conflict resolution**: Prompts to overwrite, skip, or create a copy when a synced item has changed.
- **Deduplication**: Updates existing WPS notes via a local item-key → note-id mapping, with verification before updating a mapped destination.
- **Sync history**: View the last sync status, WPS Note ID, and any errors.
- **Cancellable progress**: The sync progress window can be closed to cancel the operation.
- **Collection sync**: Sync an entire collection/folder at once.
- **Customizable templates**: Uses a Mustache-like template engine for note title and body, with preset templates and a live preview rendered from the currently selected item.
- **Controlled two-way sync**: A background poller detects WPS-side edits (by `update_time` baseline) and asks before pulling them back; manual "Pull from WPS" writes the note into Zotero as a child note, reusing the same child on repeated pulls (no duplicates).
- **Mapping self-healing**: The WPS note id is mirrored into the item's `extra` field, so the mapping survives storage wipes.
- **WPS connection setup**: Enter a WPS cloud access key directly, or use custom MCP JSON for a local connector. Test the connection against the live note list.
- **Rich semantic output**: Content is rendered with WPS-native blocks (highlight blocks, columns, tables, quotes, code blocks) rather than flattened text.
- **Auto-sync triggers**: Sync by tag, or automatically re-sync an item a few seconds after its metadata/annotations/child notes change (child-note edits from AI tools are picked up too).
- **Concurrency control**: Batch sync runs with a configurable worker count to stay within WPS rate limits.
- **MCP Server endpoint**: The plugin serves a local MCP endpoint at `http://127.0.0.1:23119/wpsnote/mcp` (Streamable HTTP) so external AI clients (Claude, llm-for-zotero, ...) can read sync status, poll WPS changes, and — when explicitly enabled in preferences — trigger sync/pull. Write tools are off by default and also require a non-empty access token (a generate button is provided in preferences); only loopback `Host` headers are accepted, and Zotero 10's built-in browser-request blocking is left enabled.
- **AI chat-driven sync**: Registers `wps_sync_status`, `wps_poll_changes`, `wps_sync_item`, and `wps_pull_note` as agent tools in llm-for-zotero, so you can ask your AI to sync or pull items conversationally (use the plugin for confirmed writes). Item keys may be passed as `libraryID:itemKey` for group libraries; `wps_poll_changes` is strictly read-only (no mapping cleanup, no dialogs).
- **Durable mapping storage**: The item-key → note-id mapping is keyed by `libraryID:itemKey` and persisted to `zotero-wpsnote-sync-state.json` in the Zotero data directory (atomic writes + backup), so routine syncs no longer rewrite a large preference string; prefs keep only a fallback snapshot.
- **Better Notes link conversion**: Child notes containing Better Notes `zotero://note/u/<KEY>/` links are rewritten to the target note's WPS URL; unmapped or dead links degrade to plain text.

## Requirements

- Zotero 10+ (older 7.x code paths were removed; `strict_min_version` is `10.0`)
- Node.js LTS (development / build only)
- A WPS Notes MCP API key (cloud or local streamable_http endpoint) and/or a Craft API token
- Optional: the llm-for-zotero plugin **3.9.22+** for companion analysis and supported transport commands

## Quick Start

### Install and configure

1. Install dependencies and start the dev environment:

   ```sh
   npm install
   cp .env.example .env
   npm start
   ```

   This will build the plugin, launch Zotero, and watch files for hot reload.

2. Open **Tools → Note Sync Settings**. Enable Craft or WPS under **Destinations**, enter its connection details, and test the connection. The Craft folder picker lists folders available through your connection.
3. Right-click a Zotero item or note and choose **Note Sync → Sync to…**. To sync a collection, right-click it in the library sidebar and confirm the item count and destination.

### Daily sync

1. Select Zotero items, child notes, or standalone notes and sync to your enabled destinations. Individually selected notes have their own mappings. If both a parent and a child note are selected, the parent document omits that note.
2. Read and edit in Craft or WPS. The sync writer updates the verified managed region, leaving the area after its marker available for your edits.
3. Pull edits into a separate Zotero snapshot. If you edited the prior snapshot locally, the plugin creates another copy. Select a snapshot explicitly to push it.
4. Check each destination and the optional Craft index in Sync History. An index failure can be retried separately.

## Build

```sh
npm run build
```

The built XPI will be in `.scaffold/build/`.

## Test

```sh
npm run test:unit       # unit tests
npm run test:contract   # analysis i18n key coverage, stale-key bans, prompt placeholders
```

## Configuration

Open **Edit → Preferences → Zotero → WPS/Craft Notes Sync** in Zotero.
The settings tabs are **Destinations**, **Craft index**, **Note content**, **Automation**, and **Export & advanced**.

### Note content

| Preference             | Description                                               |
| ---------------------- | --------------------------------------------------------- |
| Sync content switches  | Abstract, attachments, PDF annotations, tags, child notes |
| Title / body templates | Customize output using the template syntax below          |
| Reading preset         | Template preset (full, …)                                 |
| Color semantic map     | Annotation colors → semantic tags                         |

### Destinations

| Preference             | Description                                                                    |
| ---------------------- | ------------------------------------------------------------------------------ |
| Sync targets           | WPS Notes / Craft documents / both                                             |
| MCP interface          | Cloud MCP or local streamable_http                                             |
| Endpoint / key         | WPS MCP endpoint and API key / local token                                     |
| Craft API link / token | Craft access (token stored obfuscated)                                         |
| Craft literature index | Optional Collection row per Zotero item; configured in the Craft index section |
| Default tags           | Tags added to every synced note                                                |
| Sync concurrency       | Parallel workers for batch sync (recommended 1–5)                              |
| Update existing notes  | Update instead of creating duplicates                                          |
| Archive Craft by tag   | File Craft docs by the item's first tag                                        |

### Craft literature index (optional)

Open **Craft index** in settings. Add, remove, rename or reorder columns and preview the result. Import or export the template as JSON to reuse the same design.

Load the Craft document list, select a document by name, then choose **Create and activate**. Once the Collection and its columns are verified, future Craft syncs put the content into its row pages.

To connect an existing Collection, expand **Connect an existing Collection**, read its fields, and set the Zotero identity column.

### Automation

| Preference           | Description                                                  |
| -------------------- | ------------------------------------------------------------ |
| Incremental sync     | Skip unchanged content via rendered-body hash                |
| Prompt on conflict   | Ask on three-way conflicts (Zotero / remote / both)          |
| Auto sync            | By tag / on modify / limited to selected libraries           |
| Remote change poller | Detect WPS / Craft hand edits and prompt "Pull back changes" |

### Export & advanced

| Preference       | Description                                                   |
| ---------------- | ------------------------------------------------------------- |
| MCP Server write | Allow external MCP clients to call sync/pull (off by default) |
| MCP Server token | Optional access token required from MCP clients               |

### Template Syntax

Variables are wrapped in double braces, raw XML in triple braces:

```text
{{title}}
{{{abstractParagraph}}}
```

Conditionals:

```text
{{#if hasAbstract}}
<h2>Abstract</h2>
{{{abstractParagraph}}}
{{/if}}
```

Loops:

```text
{{#each attachments}}
<p>{{title}}</p>
{{/each}}
```

Common variables include `title`, `authors`, `yearOrDate`, `publicationTitle`, `itemType`, `DOI`, `url`, `citeKey`, `itemKey`, `abstractParagraph`, `doiLink`, `urlLink`, `hasAnnotations`, `annotationGroupsByColor`, `hasNotes`, `contentParagraph`, and `hasTags`.

## Project Structure

```text
.
├── addon/              # Static plugin assets (manifest, bootstrap, UI, locales)
├── src/                # TypeScript source
│   ├── modules/        # Business modules (sync engine, MCP client, UI, etc.)
│   │   ├── sync/       # Destination writers, recovery, readback, and results
│   │   └── ui/         # Menus, preferences, dialogs, and sync notifications
│   └── utils/          # Shared utilities (template engine, XML helpers, prefs)
├── test/               # Unit tests
├── typings/            # TypeScript declarations
└── zotero-plugin.config.ts
```

See the [architecture and development guide](doc/HANDOFF.md) for entry points, troubleshooting paths, and matching tests.

## LLM for Zotero and legacy drafts

Configure prompts, process source material, and save Zotero notes in LLM for Zotero. Use this plugin to sync the saved notes. The item menu can open stored legacy PKO drafts for reading and copying as Markdown.

## Acknowledgments

This plugin is built on top of the [Zotero Plugin Template](https://github.com/windingwind/zotero-plugin-template) by [windingwind](https://github.com/windingwind) and uses the following open-source projects:

- [zotero-plugin-toolkit](https://github.com/windingwind/zotero-plugin-toolkit)
- [zotero-plugin-scaffold](https://github.com/northword/zotero-plugin-scaffold)
- [zotero-types](https://github.com/windingwind/zotero-types)

## License

This project is licensed under the GNU Affero General Public License v3.0 or later (AGPL-3.0+). See [LICENSE](./LICENSE) for the full text.
