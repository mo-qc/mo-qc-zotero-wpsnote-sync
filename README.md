# Zotero → WPS/Craft Notes Sync

[![zotero target version](https://img.shields.io/badge/Zotero-10%2B-green?style=flat-square&logo=zotero&logoColor=CC2936)](https://www.zotero.org)

A Zotero 10+ plugin that syncs literature items, notes, PDF links, and annotations to **WPS Notes** via the WPS MCP (Model Context Protocol) endpoint, with controlled two-way sync back into Zotero.

[English](README.md) | [简体中文](doc/README-zhCN.md)

## Features

- **Manual & auto sync**: Sync selected items from the right-click menu, or auto-sync when a configurable tag is added.
- **Rich content**: Syncs metadata, abstract, attachments, PDF annotations, child notes, and tags.
- **Markdown support**: Annotations and notes are converted to WPS-compatible XML, including bold, italic, links, tables, nested lists (with `listLevel`), checklists, fenced code blocks (with language), blockquotes, inline/block LaTeX, and inline code.
- **Local images**: Local attachment images are embedded as base64 data URIs when syncing notes; pulling a note back from WPS fetches image blocks via `read_image` and writes them as data URIs.
- **Incremental sync**: Skips unchanged items by tracking Zotero modification times.
- **Conflict resolution**: Prompts to overwrite, skip, or create a copy when a synced item has changed.
- **Deduplication**: Updates existing WPS notes via a local item-key → note-id mapping, with mapping-failure detection and rebuild.
- **Sync history**: View the last sync status, WPS Note ID, and any errors.
- **Cancellable progress**: The sync progress window can be closed to cancel the operation.
- **Collection sync**: Sync an entire collection/folder at once.
- **Customizable templates**: Uses a Mustache-like template engine for note title and body, with preset templates and a live preview rendered from the currently selected item.
- **Controlled two-way sync**: A background poller detects WPS-side edits (by `update_time` baseline) and asks before pulling them back; manual "Pull from WPS" writes the note into Zotero as a child note, reusing the same child on repeated pulls (no duplicates).
- **Trash-aware mapping**: If a synced note is deleted in WPS (moved to trash), the mapping and the redundant `ZWS-Note-Id` in the item's `extra` field are cleared and a fresh note is created on the next sync.
- **Mapping self-healing**: The WPS note id is mirrored into the item's `extra` field, so the mapping survives storage wipes.
- **MCP config validation**: A "Validate" button checks pasted MCP JSON (format + structure) and performs a real connection test before you save.
- **Rich semantic output**: Content is rendered with WPS-native blocks (highlight blocks, columns, tables, quotes, code blocks) rather than flattened text.
- **Auto-sync triggers**: Sync by tag, or automatically re-sync an item a few seconds after its metadata/annotations/child notes change (child-note edits from AI tools are picked up too).
- **Concurrency control**: Batch sync runs with a configurable worker count to stay within WPS rate limits.
- **MCP Server endpoint**: The plugin serves a local MCP endpoint at `http://127.0.0.1:23119/wpsnote/mcp` (Streamable HTTP) so external AI clients (Claude, llm-for-zotero, ...) can read sync status, poll WPS changes, and — when explicitly enabled in preferences — trigger sync/pull. Write tools are off by default and also require a non-empty access token (a generate button is provided in preferences); only loopback `Host` headers are accepted, and Zotero 10's built-in browser-request blocking is left enabled.
- **AI chat-driven sync**: Registers `wps_sync_status`, `wps_poll_changes`, `wps_sync_item`, and `wps_pull_note` as agent tools in llm-for-zotero, so you can ask your AI to sync or pull items conversationally (write actions require an in-chat confirmation card). Item keys may be passed as `libraryID:itemKey` for group libraries; `wps_poll_changes` is strictly read-only (no mapping cleanup, no dialogs).
- **Durable mapping storage**: The item-key → note-id mapping is keyed by `libraryID:itemKey` and persisted to `zotero-wpsnote-sync-state.json` in the Zotero data directory (atomic writes + backup), so routine syncs no longer rewrite a large preference string; prefs keep only a fallback snapshot.
- **Better Notes link conversion**: Child notes containing Better Notes `zotero://note/u/<KEY>/` links are rewritten to the target note's WPS URL; unmapped or dead links degrade to plain text.

## Requirements

- Zotero 10+ (older 7.x code paths were removed; `strict_min_version` is `10.0`)
- Node.js LTS (development / build only)
- A WPS Notes MCP API key (cloud or local streamable_http endpoint) and/or a Craft API token
- Optional: the llm-for-zotero plugin **3.9.22+** (AI analysis, and its MinerU Markdown for high-quality body text; verified against 3.9.22 on Zotero 10)

## Quick Start

### Install and configure

1. Install dependencies and start the dev environment:

   ```sh
   npm install
   cp .env.example .env
   npm start
   ```

   This will build the plugin, launch Zotero, and watch files for hot reload.

2. Open **Edit → Preferences → Zotero → WPS/Craft Notes Sync → Process** and fill in
   the WPS API key / endpoint and the Craft API link / token, then pick the sync
   targets (WPS / Craft / both).
3. Select items and use the **Literature Note** submenu in the right-click menu.

### Daily use: the four-stage lifecycle

The plugin is organized around one goal — turning a paper into a maintainable
structured note:

| Stage     | Entry points                                                | What happens                                                                                        |
| --------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| ① Draft   | Generate / update note, Rebuild note, More → Quick Analysis | Template rendering + annotation aggregation, pushed to the targets; optional AI analysis child note |
| ② Refine  | Keep editing in WPS / Craft                                 | Notes are outsourced to WPS Notes / Craft documents                                                 |
| ③ Align   | Pull back changes, Note Archive                             | Three-way conflict detection (Zotero / WPS / Craft) with incremental merge                          |
| ④ Archive | MCP Server, external AI clients                             | External agents read sync status and (when explicitly enabled) trigger sync/pull via MCP            |

Right-click a collection to generate / update notes for all of its items at once.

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
The settings page follows the note lifecycle in four tabs:

### Draft (note content and AI)

| Preference             | Description                                                        |
| ---------------------- | ------------------------------------------------------------------ |
| Sync content switches  | Abstract, attachments, PDF annotations, tags, child notes          |
| Title / body templates | Customize output using the template syntax below                   |
| Reading preset         | Template preset (full, …)                                          |
| Color semantic map     | Annotation colors → semantic tags                                  |
| Analysis prompts       | Add / edit prompts, pick the default used by right-click quick run |

### Process (targets and connections)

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

Open the Craft literature index section in the preferences and keep it disabled unless you have reviewed a safe target Collection. The workflow is read-first:

1. Discover Collections, then choose a target or enter its ID manually.
2. Read the target's text fields and map the required identity and detail-link fields plus any optional metadata fields. Unmapped Collection properties are preserved.
3. Apply the settings. A confirmed single-item Craft sync then upserts one index row; the existing detail-document sync remains separate and attachments are not uploaded by this index feature.
4. If no suitable Collection exists, review the proposed standard template and explicitly confirm its creation. Template creation writes a new Collection to Craft, but does not enable or save the index configuration automatically.

Collection discovery and schema reads are read-only. If an index write fails or its result is unknown, the detail-document result is not rolled back; review the displayed status before retrying. This prerelease has not established real Craft Collection write compatibility on a live target.

### Align (incremental, conflicts, automation)

| Preference           | Description                                                  |
| -------------------- | ------------------------------------------------------------ |
| Incremental sync     | Skip unchanged content via rendered-body hash                |
| Prompt on conflict   | Ask on three-way conflicts (Zotero / remote / both)          |
| Auto sync            | By tag / on modify / limited to selected libraries           |
| Remote change poller | Detect WPS / Craft hand edits and prompt "Pull back changes" |

### Archive (MCP exit)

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
│   └── utils/          # Shared utilities (template engine, XML helpers, prefs)
├── test/               # Unit tests
├── typings/            # TypeScript declarations
└── zotero-plugin.config.ts
```

## AI Analysis

Turn a paper into a Markdown note through llm-for-zotero, and push the note to WPS / Craft.

How it works:

- **Analysis prompts you control**: Preferences → Draft → Note Content, Templates & Prompts keeps a list of prompts (or skill text). Each entry is "tell the AI how to handle this paper" — pick **single-call** mode to send the body and the prompt to your llm-for-zotero model in one shot, or **agent** mode to hand the task to its `runTurn` when the job needs to read figures or run scripts. The first run seeds four presets (writing-craft breakdown, Chinese abstract, review comments, deep read); edit them, pick a different default, or replace them entirely.

- **Body text first from MinerU Markdown**: the plugin reads llm-for-zotero's own artifact — `{data dir}/llm-for-zotero-mineru/{attachment id}/full.md` → the `[LLM for Zotero] MinerU cache ….zip` child attachment → PDF text via Zotero's PDF worker → the abstract. When no Markdown exists it quietly queues the PDF in llm-for-zotero's auto-parse queue, so the next run picks up Markdown without anyone waiting on a progress bar.

- **Quick analysis** runs the ★ default prompt on one or more papers. Select the papers, then right-click and choose **Literature Note → More → Quick Analysis**. To use a different prompt, set it as the default in Preferences before running.

- **Output as a child note**: the result is written as one `AI Analysis` child note per paper, updated in place on re-runs, then handed to the existing sync chain so it lands in WPS Notes / Craft alongside your annotations.

- **Model config stays in llm-for-zotero**: single-call mode reads the model you already configured there (provider groups / last used), so switching models happens in one place.

## Acknowledgments

This plugin is built on top of the [Zotero Plugin Template](https://github.com/windingwind/zotero-plugin-template) by [windingwind](https://github.com/windingwind) and uses the following open-source projects:

- [zotero-plugin-toolkit](https://github.com/windingwind/zotero-plugin-toolkit)
- [zotero-plugin-scaffold](https://github.com/northword/zotero-plugin-scaffold)
- [zotero-types](https://github.com/windingwind/zotero-types)

## License

This project is licensed under the GNU Affero General Public License v3.0 or later (AGPL-3.0+). See [LICENSE](./LICENSE) for the full text.
