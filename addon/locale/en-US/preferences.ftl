pref-subtitle = One paper, one living note: draft → process → align → archive
pref-mcpInterfaceType = Interface
pref-mcpInterfaceType-cloud =
    .label = Cloud MCP
pref-mcpInterfaceType-local =
    .label = Local MCP (Streamable HTTP)
pref-mcpAuth = API Key / Authorization
pref-mcpAuth-help = Use the X-API-Key value for cloud, or the Authorization Bearer / API_KEY value for local. Saving here takes over the JSON config below.
pref-mcpConfigJson = Advanced: Full MCP JSON (optional)
pref-mcpConfigJson-help = Optional: paste a full MCP JSON config; it takes priority over the simple settings above. Supports cloud (X-API-Key) and local (Authorization Bearer / API_KEY) formats. Leave empty to use the settings above.
pref-mcpTest = Test Config
pref-previewRender = Rendered
pref-previewSource = Source
pref-defaultTags = Default Tags
pref-syncConcurrency = Sync Concurrency
pref-syncConcurrency-help = Number of items processed simultaneously during batch sync; 1-5 recommended, higher values may trigger WPS rate limits
pref-updateExisting = Update existing notes
pref-incrementalSync = Enable incremental sync (skip unchanged items)
pref-promptOnConflict = Prompt on conflict when item changed
pref-syncInclude-title = Note Content
pref-syncIncludeAbstract = Abstract
pref-syncIncludeAttachments = Attachments
pref-syncIncludeAnnotations = PDF Annotations
pref-syncIncludeTags = Tags
pref-syncIncludeNotes = Notes
pref-autoSyncEnabled = Enable auto-sync by tag
pref-autoSyncOnModify = Auto-sync on modify (metadata/annotation changes trigger sync after 2s)
pref-autoSyncTag = Auto-sync tag
pref-autoSyncTag-help = Sync item to the selected targets when this tag is added; when "Auto-sync on modify" is enabled, metadata or PDF annotation changes also trigger sync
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
pref-syncTarget-help = Check any combination: one sync pushes to every checked target in turn (WPS and Craft keep independent mappings and baselines); with nothing checked it falls back to WPS
pref-craftApiLink = API Link
pref-craftApiLink-help = Link generated under Craft desktop "Settings → API links", e.g. https://connect.craft.do/links/{linkId}/api/v1
pref-craftApiToken = Bearer Token
pref-craftApiToken-help = Access token shown on the same API link page; stored locally only (obfuscated)
pref-craftFolderId = Target Folder ID (optional)
pref-craftFolderId-help = New documents are created inside this folder; leave blank to create in Unsorted. Get the id from the folders list returned by the API
pref-craftTest = Test Connection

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
pref-card-syncOptions = Write Options
pref-card-increment = Incremental & Conflicts
pref-card-autoSync = Auto Sync
pref-card-changePoll = Remote Change Alerts
pref-card-mcpConnection = WPS Connection (MCP)
pref-card-craftConnection = Craft Connection
pref-card-mcpServer = MCP Server (External Access)
pref-card-reading = Annotations & Reading Rules
pref-card-template = Template & Preview
pref-tab-draft = Draft
pref-tab-process = Process
pref-tab-align = Align
pref-tab-export = Archive
pref-card-analysis = AI Analysis
pref-analysis-help = Maintain "analysis prompts" here — prompt or skill text that tells the AI how to handle a paper. At run time the MinerU Markdown (PDF text as a fallback) is sent to the model configured in llm-for-zotero together with the prompt; the Markdown result is written as a child note and flows into WPS / Craft through the existing sync chain.
pref-analysisPromptAdd = Add analysis prompt
pref-analysisOpenWorkbench = Open analysis workbench
pref-analysis-shortcut = Right-click an item → "AI Analyze This Paper" runs it with the ★ default prompt. Use the workbench for batches or a one-off prompt.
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
