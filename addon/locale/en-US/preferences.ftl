pref-subtitle = Set up WPS and Craft connections, note content, sync rules, and local exports.
pref-mcpInterfaceType = Interface
pref-mcpInterfaceType-cloud =
    .label = Cloud MCP
pref-mcpInterfaceType-local =
    .label = Local MCP (Streamable HTTP)
pref-mcpAuth = API Key / Authorization
pref-mcpAuth-help = Use the X-API-Key value for cloud, or the Authorization Bearer / API_KEY value for local. Saving here takes over the JSON config below.
pref-mcpConfigJson = Advanced: Full MCP JSON (optional)
pref-mcpConfigJson-help = Optional: paste a full MCP JSON config; it takes priority over the simple settings above. Supports cloud (X-API-Key) and local (Authorization Bearer / API_KEY) formats. Leave empty to use the settings above.
pref-mcpTest = Test WPS Connection
pref-previewRender = Rendered
pref-previewSource = Source
pref-defaultTags = Default Tags
pref-syncConcurrency = Sync Concurrency
pref-syncConcurrency-help = Number of items processed simultaneously during batch sync; 1-5 recommended, higher values may trigger WPS rate limits
pref-updateExisting = Update mapped WPS/Craft documents
pref-incrementalSync = Enable incremental sync (skip unchanged items)
pref-promptOnConflict = Prompt when both the Zotero item and remote document changed
pref-syncInclude-title = Note Content
pref-syncIncludeAbstract = Abstract
pref-syncIncludeAttachments = Attachments
pref-syncIncludeAnnotations = PDF Annotations
pref-syncIncludeTags = Tags
pref-syncIncludeNotes = Notes
pref-autoSyncEnabled = Enable auto-sync by tag
pref-autoSyncOnModify = Auto-sync when the item changes (metadata, child notes, or PDF annotations; about 2 seconds later; skips and notifies if the remote document also changed)
pref-autoSyncTag = Auto-sync tag
pref-autoSyncTag-help = Adding this tag to a literature item triggers sync to selected targets. When "Auto-sync when the item changes" is enabled, metadata, child note, or PDF annotation changes also trigger sync. Auto-sync is limited to the selected libraries above.
pref-autoSyncLibraries = Libraries to sync
pref-autoSyncLibraries-help = Only checked libraries participate in auto-sync; feeds (subscriptions) are excluded by default and sync only when checked
pref-titleTemplate = Note Title Template
pref-titlePreview = Title Preview
pref-bodyTemplate = Note Body Template (leave blank for default)
pref-bodyPreview = Body Preview (live)
pref-bodyTemplate-help = Syntax: double-braces variables are escaped, triple-braces output raw XML; supports if/else and each blocks. Common variables: title, authors, yearOrDate, publicationTitle, itemType, DOI, url, citeKey, itemKey, abstractParagraph, doiLink, urlLink, hasAnnotations, annotationGroupsByColor, hasNotes, contentParagraph, hasTags.
pref-changePollEnabled = Enable remote change polling reminders
pref-changePollInterval = Polling interval (minutes)
pref-changePoll-help = Periodically check whether synced notes were modified on the WPS/Craft side; when changes are found, a dialog asks whether to pull them back to Zotero. Nothing is overwritten automatically.
pref-help = Build { $version }

# MCP Server (external endpoint)
pref-mcpServerWriteEnabled = Allow external MCP clients to write (sync / pull)
pref-mcpServerToken = Access token (required for writes)
pref-mcpServerToken-placeholder =
    .placeholder = Optional for read-only; generate before enabling writes
pref-mcpServerToken-generate = Generate random token
pref-mcpServer-help = The plugin serves an MCP endpoint at 127.0.0.1:23119/wpsnote/mcp for external AI clients (Claude, llm-for-zotero, ...) to read sync status or trigger sync. Write operations are off by default; enabling them now also requires an access token, otherwise write tools are neither advertised nor callable. Clients must send Authorization: Bearer <token> or X-API-Key.

# Sync target & Craft connection
pref-syncTarget = Sync Target
pref-syncTarget-wps = WPS Notes
pref-syncTarget-craft = Craft Documents
pref-syncTarget-help = Select either or both targets. If neither is selected, sync defaults to WPS.
pref-craftApiLink = API Link
pref-craftApiLink-help = Link generated under Craft desktop "Settings → API links", e.g. https://connect.craft.do/links/{linkId}/api/v1
pref-craftApiToken = Bearer Token
pref-craftApiToken-help = Access token shown on the same API link page; stored locally only (obfuscated)
pref-craftFolderId = Target Folder ID (optional)
pref-craftFolderId-help = New documents are created inside this folder; leave blank to create in Unsorted. Get the id from the folders list returned by the API
pref-craftTest = Test Craft Connection

# Reading experience
pref-readingPreset = Reading Preset
pref-readingPreset-quick =
    .label = Quick (notes + annotations)
pref-readingPreset-full =
    .label = Full (default structure)
pref-readingPreset-archive =
    .label = Archive (abstract first + everything)
pref-readingPreset-help = Controls the synced note structure: Quick keeps meta/notes/annotations only; Full is the default; Archive moves the abstract to the top and keeps all sections. Applies only when the body template is blank; affects both WPS and Craft
pref-colorSemanticMap = Color Semantic Map (JSON, optional)
pref-colorSemanticMap-help = E.g. {"{"}“#7fba00”:“Key finding”,“#ff6666”:“To verify”{"}"}: maps Zotero annotation colors to semantic group titles; leave blank to use default color names. Invalid JSON is silently ignored and never blocks sync
pref-craftArchiveByTag = Auto-archive by first tag into subfolders
pref-craftArchiveByTag-help = When enabled, newly created Craft documents are placed into a subfolder named after the item's first tag (created under Target Folder if missing); existing documents are not moved, and any archiving failure falls back to the default folder without blocking sync

# Preference cards & tabs
# Card & tab titles (organized by note lifecycle)
pref-card-syncOptions = Target Write Options
pref-card-increment = Writing and Conflicts
pref-card-autoSync = Auto Sync
pref-card-changePoll = Pull and Remote Change Alerts
pref-card-mcpConnection = WPS Connection (MCP)
pref-card-craftConnection = Craft Connection
pref-card-mcpServer = MCP Server (External Access)
pref-card-reading = Annotations & Reading Rules
pref-card-template = Template & Preview
pref-tab-draft = Content
pref-tab-process = Connections
pref-tab-align = Sync
pref-tab-export = Export & Notifications
pref-card-analysis = AI Analysis
pref-analysis-help = Maintain "analysis prompts" here — prompt or skill text that tells the AI how to handle a paper. At run time the MinerU Markdown (PDF text as a fallback) is sent to the model configured in llm-for-zotero together with the prompt; the Markdown result is written as a child note and flows into WPS / Craft through the existing sync chain.
pref-analysisPromptAdd = Add analysis prompt
pref-analysis-shortcut = Select a paper and choose Literature Note → Generate / Update Note from the context menu.
pref-prompt-edit = Edit
pref-prompt-delete = Delete
pref-prompt-set-default = Make default
pref-prompt-save = Save
pref-prompt-cancel = Cancel
pref-prompt-empty = No analysis prompts yet. Click "Add analysis prompt" to create one.
pref-prompt-name-placeholder = Prompt name, e.g. "Writing craft breakdown"
pref-prompt-content-placeholder = Tell the AI how to handle this paper… available placeholders: { $placeholders }
pref-prompt-mode-single = Single call (call the model directly)
pref-prompt-mode-agent = Agent (llm-for-zotero processes step by step)

pref-craft-markdown-preview = Craft body preview (Markdown, excluding sync footer)

pref-markdown-directory = Markdown export directory (absolute path)

pref-markdown-nickname = Directory nickname
pref-markdown-subdirectory = Default subdirectory (relative path)
pref-markdown-test = Test Write Access
pref-markdown-test-ok = The export directory is writable.

pref-markdown-images = Images folder (relative to the Markdown file)

pref-pko-draft-mode = Draft mode
pref-pko-draft-mode-enhanced = Host analysis
pref-pko-draft-mode-skeleton = Skeleton
pref-pko-draft-mode-direct = Direct single turn
pref-pko-section-default = Default section scope
pref-pko-section-default-all = All sections
pref-pko-section-default-evidence-only = Evidence sections only
pref-pko-craft-layout-enabled = Enable Craft layout
    .tooltiptext = Control reading layout for Craft.
pref-pko-craft-subpage-threshold = Craft subpage threshold
pref-pko-wps-layout-enabled = Enable WPS layout
    .tooltiptext = Control reading layout for WPS.
pref-pko-reauthor-poll-seconds = Read-back interval in seconds (0 disables polling)
pref-pko-reauthor-auto-adopt = Automatic adoption (always off)
    .tooltiptext = Review imported changes before accepting them.
pref-pko-finalize-requires-confirm = Confirm before finalizing
    .tooltiptext = Require an additional confirmation when finalizing.
pref-pko-candidate-retention-days = Candidate retention in days (0 keeps indefinitely)

pref-cap-host-heading = Connection and host diagnostics
pref-cap-agent-ready = 🟢 llm-for-zotero: Agent interface detected
pref-cap-agent-degraded = 🟡 llm-for-zotero: Agent interface unavailable. The scaffold is unprocessed and adds no findings; existing notes can still be formatted.
pref-cap-bn-ready = 🟢 Better Notes: editor interface available
pref-cap-bn-degraded = 🟡 Better Notes: editor interface unavailable; native Zotero notes remain available.

pref-cap-directory-label = Export directory:
pref-cap-wps-label = WPS Notes:
pref-cap-craft-label = Craft:
pref-cap-untested = 🟡 Not verified
pref-cap-checking = 🟡 Checking
pref-cap-verified = 🟢 Test passed
pref-cap-failed = 🔴 Test failed
pref-cap-directory-failed = Directory write test failed; Zotero notes and synchronization are unaffected.

pref-cap-mineru-unknown = 🟡 MinerU: no verified PKO cache for the selected item.
pref-cap-mineru-cached = 🟢 MinerU cache: { $sections } sections, { $figures } figures.
pref-cap-mineru-synthetic = 🟡 MinerU: cached structure is synthetic; high-fidelity figures, tables and equations are unavailable.
pref-cap-zotero-note = Use these checks to troubleshoot connection or host issues. Zotero child notes support self-save event markers.
pref-cap-runtime = 🟡 Runtime: host permissions and context window are unreported. Plugin distribution requires approval.

pref-ui-notifications = Notifications
pref-ui-quiet-mode = Pause background reminders during fullscreen reading, note editing, or previews
    .tooltiptext = Defer background change reminders while reading full screen, editing a note, or previewing.

pref-ui-change-summary =
    .label = Show the change summary before approval
    .tooltiptext = Choose whether detailed changes start collapsed in the approval window.

pref-ui-reset-notifications = Restore notification defaults

pref-ui-reset-pko-group = Restore reading defaults for this group

pref-ui-apply = Apply reading settings
pref-ui-discard = Discard unapplied changes
pref-ui-draft-invalid = Correct invalid setting values

pref-ui-draft-preview = Settings preview: { $mode } · { $sections } · Layout enabled: { $layout }

pref-ui-sample-title = Live sample content (read-only)

pref-ui-sample-extract = Extract
    Example: The study compares recall under two reading strategies.

pref-ui-sample-evidence = Evidence ledger
    Example: The spaced-review group performed better on the delayed test.

pref-ui-sample-unprocessed = Unprocessed · The skeleton view produces no new findings

pref-ui-close-title = Unsaved reading settings

pref-ui-close-invalid = The draft contains invalid settings and cannot be saved. Return to edit or discard changes and close.

pref-ui-close-message = Save changes to reading settings before closing?

pref-ui-close-save = Save and close

pref-ui-close-edit = Return to edit

pref-craft-probe-document = Known blank test document ID (optional; this read-only check only)
pref-craft-probe-connected = Craft is connected.
pref-craft-probe-partial = Craft is partially available: id or markdown is missing, so block fields could not be verified.
pref-craft-probe-blocked = Craft gateway denied access. Check the API connection permissions and validate again.
pref-craft-probe-token-invalid = Craft credentials are invalid. Re-enter the token.
pref-craft-probe-rate-limited = Craft rate limit reached. Try again later.
pref-craft-probe-unreachable = Craft is unreachable. Check the API endpoint and network.

pref-setting-help-section-text = Choose all sections or evidence only for the read-only preview.
pref-setting-help-section =
    .title = Choose all sections or evidence only for the read-only preview.

pref-setting-help-mode-text = Choose the host agent, direct analysis, or an unprocessed outline.
pref-setting-help-mode =
    .title = Choose the host agent, direct analysis, or an unprocessed outline.

pref-setting-help-summary-text = Choose whether detailed changes start collapsed in the approval window.

pref-setting-help-wps-layout-text = Control reading layout for WPS. Takes effect when native layout is enabled; currently saved only.

pref-setting-help-craft-layout-text = Control reading layout for Craft. Takes effect when native layout is enabled; currently saved only.

pref-setting-help-subpage-text = Set the Craft subpage threshold from 50 to 1,000 blocks. Takes effect when native layout is enabled; currently saved only.
pref-setting-help-subpage =
    .title = Set the Craft subpage threshold from 50 to 1,000 blocks.

pref-setting-help-quiet-text = Defer background change reminders while reading full screen, editing a note, or previewing.

pref-setting-help-retention-text = Set how many days to retain imported candidates. Takes effect when reauthoring is enabled; currently saved only.
pref-setting-help-retention =
    .title = Set how many days to retain imported candidates.

pref-setting-help-finalize-text = Require an additional confirmation when finalizing. Takes effect when reauthoring is enabled; currently saved only.

pref-setting-help-poll-text = Set the import polling interval in seconds. Use 0 to turn it off. Takes effect when reauthoring is enabled; currently saved only.
pref-setting-help-poll =
    .title = Set the import polling interval in seconds. Use 0 to turn it off.

pref-setting-help-adopt-text = Review imported changes before accepting them.

pref-ui-draft-options = Note Content, Templates & Prompts
pref-ui-sync-options = Advanced WPS MCP Connection
pref-ui-align-options = WPS and Craft Layout
pref-ui-export-options = MCP Server (External Access)
pref-ui-save-scope = Apply and Discard affect pending reading settings. Other settings, such as credentials, sync targets, and export paths, save automatically.

pref-craft-palette = Presentation palette (JSON)
pref-craft-palette-help = Leave blank for defaults. Each entry must provide both color and colorDark as six-digit hex colors. Invalid input is not saved.
