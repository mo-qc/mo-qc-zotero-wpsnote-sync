pref-subtitle = Send Zotero items, annotations, and notes to Craft or WPS.
pref-mcpInterfaceType = Interface
pref-mcpInterfaceType-cloud =
    .label = Cloud MCP
pref-mcpInterfaceType-local =
    .label = Local MCP (Streamable HTTP)
pref-mcpConfigJson = WPS connection configuration (JSON)
pref-mcpConfigJson-help = Paste the complete MCP configuration supplied by WPS, then select Test WPS connection. Leave this blank to keep using a saved legacy connection.
pref-mcpTest = Test WPS Connection
pref-previewRender = Rendered
pref-previewSource = Source
pref-defaultTags = Default Tags
pref-syncConcurrency = Sync Concurrency
pref-syncConcurrency-help = Number of items processed simultaneously during batch sync; 1-5 recommended, higher values may trigger WPS rate limits
pref-updateExisting = Update linked documents
pref-incrementalSync = Skip items with unchanged content
pref-promptOnConflict = Prompt when both the Zotero item and remote document changed
pref-syncInclude-title = What to Sync
pref-syncIncludeAbstract = Abstract
pref-syncIncludeAttachments = Attachment links
pref-syncIncludeAnnotations = PDF Annotations
pref-syncIncludeTags = Tags
pref-syncIncludeNotes = Existing child notes
pref-autoSyncEnabled = Enable background sync
pref-autoSyncOnModify = Sync after edits to an item, child note, or PDF annotation
pref-autoSyncTag = Auto-sync tag
pref-autoSyncTag-help = Adding or editing an item with this tag triggers sync. Leave it blank to use the edit trigger alone.
pref-autoSyncLibraries = Libraries to sync
pref-autoSyncLibraries-help = Only checked libraries participate in auto-sync; feeds (subscriptions) are excluded by default and sync only when checked
pref-titleTemplate = Note Title Template
pref-titlePreview = Title Preview
pref-bodyTemplate = Note Body Template (leave blank for default)
pref-bodyPreview = Body Preview (live)
pref-bodyTemplate-help = Syntax: double-braces variables are escaped, triple-braces output raw XML; supports if/else and each blocks. Common variables: title, authors, yearOrDate, publicationTitle, itemType, DOI, url, citeKey, itemKey, abstractParagraph, doiLink, urlLink, hasAnnotations, annotationGroupsByColor, hasNotes, contentParagraph, hasTags.
pref-changePollEnabled = Notify me about changes in Craft or WPS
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
pref-syncTarget-wps = Sync to WPS Notes
pref-syncTarget-craft = Sync to Craft
pref-syncTarget-help = Sync uses the destinations you enable.
pref-craftApiLink = Craft API link
pref-craftApiLink-help = Link generated under Craft desktop "Settings → API links", e.g. https://connect.craft.do/links/{linkId}/api/v1
pref-craftApiToken = Access token
pref-craftApiToken-help = Access token shown on the same API link page; stored locally only (obfuscated)
pref-craftFolderId = Folder ID
pref-craftFolderId-help = This folder holds new standalone documents. When the literature index is enabled, content goes into the Collection row page.
pref-craftTest = Test Craft Connection

# Reading experience
pref-readingPreset = Body Style
pref-readingPreset-quick =
    .label = Quick (notes and annotations)
pref-readingPreset-full =
    .label = Full (notes before annotations)
pref-readingPreset-archive =
    .label = Archive (annotations before notes)
pref-readingPreset-help = The three reading layouts change section order. Automatic uses your saved custom templates when available.
pref-colorSemanticMap = Annotation Color Group Names
pref-colorSemanticMap-help = Enter group names such as “Key findings” or “To verify”; leave blank to restore the default color names. Changes save automatically and only rename color-group headings, not Zotero annotation colors. The body template must group annotations by color to show these names.
pref-color-group-name = Group name for { $color }
pref-color-map-invalid = The existing configuration could not be parsed and has not been overwritten. Click “Restore Default Color Names” before setting new names.
pref-color-map-reset = Restore Default Color Names
pref-color-yellow = Yellow
pref-color-red = Red
pref-color-green = Green
pref-color-blue = Blue
pref-color-purple = Purple
pref-color-pink = Pink
pref-color-orange = Orange
pref-color-gray = Gray
pref-color-map-saved = Saved automatically
pref-craftArchiveByTag = Auto-archive by first tag into subfolders
pref-craftArchiveByTag-help = When enabled, newly created Craft documents are placed into a subfolder named after the item's first tag (created under Target Folder if missing); existing documents are not moved, and any archiving failure falls back to the default folder without blocking sync

# Preference cards & tabs
# Card & tab titles (organized by note lifecycle)
pref-card-syncOptions = Craft Target Folder and Tags
pref-card-sections = AI Reading Generation (Optional)
pref-card-markdown = Markdown Export
pref-card-syncAdvanced = Advanced: Concurrency, Remote Changes, and Reprocessing
pref-card-increment = Writing and Conflicts
pref-card-autoSync = Auto Sync
pref-card-changePoll = Pull and Remote Change Alerts
pref-card-mcpConnection = WPS Notes
pref-card-craftConnection = Craft
pref-card-mcpServer = External tool access (local MCP)
pref-card-reading = Default Body Style
pref-card-contentAdvanced = Name Annotation Color Groups (Optional)
pref-card-template = Custom Title and Body (Optional)
pref-card-craftTemplate = Dedicated Craft Template (Optional)
pref-card-palette = Advanced: Reading Layout Colors
pref-tab-draft = Note layout
pref-tab-process = Destinations
pref-tab-align = Automation
pref-tab-export = Export & advanced
pref-card-analysis = Manage AI Analysis Prompts (Optional)
pref-research-help = These settings only affect Literature Note → Generate / Update Note in the context menu, not ordinary sync. Use Apply Reading Settings or Discard Unapplied Changes at the top after editing.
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

pref-pko-draft-mode = AI Processing Method
pref-pko-draft-mode-enhanced = Step-by-step Agent Processing
    .label = Step-by-step Agent Processing
pref-pko-draft-mode-skeleton = Original-text Outline Only (No Findings Generated)
    .label = Original-text Outline Only (No Findings Generated)
pref-pko-draft-mode-direct = Single-call Model Analysis
    .label = Single-call Model Analysis
pref-pko-section-default = Read-only Preview Scope
pref-pko-section-default-all = All sections
    .label = All sections
pref-pko-section-default-evidence-only = Evidence sections only
    .label = Evidence sections only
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

pref-ui-close-title = Unsaved index settings

pref-ui-close-invalid = The draft contains invalid settings and cannot be saved. Return to edit or discard changes and close.

pref-ui-close-message = Save the literature index settings before closing?

pref-ui-close-save = Save and close

pref-ui-close-edit = Return to edit

pref-craft-probe-document = Known blank test document ID (optional; this read-only check only)
pref-craft-probe-connected = Craft is connected.
pref-craft-probe-partial = Craft is partially available: id or markdown is missing, so block fields could not be verified.
pref-craft-probe-blocked = Craft gateway denied access. Check the API connection permissions and validate again.
pref-craft-probe-token-invalid = Craft credentials are invalid. Re-enter the token.
pref-craft-probe-rate-limited = Craft rate limit reached. Try again later.
pref-craft-probe-unreachable = Craft is unreachable. Check the API endpoint and network.

pref-setting-help-section-text = Only controls whether a non-saveable read-only preview shows all sections or evidence sections only. It does not trim synced content or saveable bodies. Original-text outlines and annotation-first previews are unaffected.
pref-setting-help-section =
    .title = Only controls whether a non-saveable read-only preview shows all sections or evidence sections only. It does not trim synced content or saveable bodies. Original-text outlines and annotation-first previews are unaffected.

pref-setting-help-mode-text = Step-by-step Agent processing requires llm-for-zotero; if its interface is unavailable, it falls back to a read-only original-text outline. Single-call analysis calls the model once. Outline-only mode generates no new findings and does not save a body.
pref-setting-help-mode =
    .title = Step-by-step Agent processing requires llm-for-zotero; if its interface is unavailable, it falls back to a read-only original-text outline. Single-call analysis calls the model once. Outline-only mode generates no new findings and does not save a body.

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
pref-ui-align-options = WPS and Craft Layout
pref-ui-export-options = MCP Server (External Access)
pref-ui-save-scope = Connections, paths, and ordinary preferences save automatically. Use Apply or Discard above for pending reading and sync settings indicated by dirty markers. Craft templates and their switch save separately inside the editor.

pref-craft-palette = Reading layout palette (JSON)
pref-craft-palette-help = Only for reading layout colors, not annotation color group names. Leave blank for defaults. Each entry must provide both color and colorDark as six-digit hex colors. Invalid input is not saved.

pref-flow-tabs =
    .aria-label = Note sync settings
pref-flow-start = Get started
pref-flow-start-help = Enable a destination, enter its connection details and run the test. Then right-click a Zotero item or note and choose Note Sync → Sync to…. Daily settings save as you edit.
pref-flow-history = Open sync history
pref-flow-filing = Craft document location
pref-flow-load-folders = Load Craft folders
pref-flow-default-folder = Unsorted (default)
pref-flow-saved-folder = Current saved folder
pref-flow-folder-error = Could not load folders. Test the Craft connection and try again.
pref-flow-index = Craft literature index (optional)
pref-flow-index-help = Design a Collection from Zotero fields. Once enabled, synced content goes into each row page.
pref-flow-index-toggle-help = Choose a Collection, match its Zotero identity field, and select Save index settings. Open the row in Craft to read the synced content.
pref-flow-index-save = Save index settings
pref-flow-index-unsaved = Index settings have unsaved changes.
pref-flow-index-current = Index settings are saved.
pref-flow-content-help = Choose what to include when syncing a literature item. A selected Zotero note carries its own text.
pref-flow-auto-help = Manual sync is available from the context menu. If you enable background sync, choose which libraries may send items automatically.
pref-flow-write-help = Sync normally reuses linked documents and skips unchanged content. Turn off Update linked documents to request new copies.
pref-flow-tags-help = These tags are added to synced WPS notes. Separate multiple tags with commas.
pref-flow-off = Off
pref-flow-configured = Details entered
pref-flow-missing = Setup needed

pref-flow-preview = Preview synced content
pref-flow-preview-help = This preview uses the shared template. Preview Craft-specific templates in their own section below.
pref-flow-preview-refresh = Preview selected item

pref-flow-index-incomplete = Choose a Collection and a text field that will identify the Zotero item.

craft-row-pending-document = An earlier standalone document write needs verification before switching to a Collection row.
craft-row-review-changed = The Craft destination or index fields changed. Check the settings and sync again.
craft-row-unavailable = Could not verify the Craft index row. The document content has not been synced.

pref-index-tab = Craft index
pref-index-open = Craft index settings
pref-index-heading = Craft literature index
pref-index-design = Columns and order
pref-index-existing = Use an existing index
pref-index-name = Index name
pref-index-title-label = Title column label
pref-index-title-column = Paper title
pref-index-default-name = Zotero literature
pref-index-source = Zotero field
pref-index-column = Craft column label
pref-index-add-label =
    .aria-label = Add a field to sync
pref-index-add-field = + Add field
pref-index-preview = Column preview
pref-index-preview-label =
    .aria-label = Index column preview
pref-index-destination = Craft document for this index
pref-index-pick-destination = Choose a document
pref-index-load-documents = Load documents
pref-index-publish = Create and activate
pref-index-recover = Verify previous creation
pref-index-import = Import template
pref-index-export = Export template
pref-index-active = An index is active
pref-index-inactive = Index is off
pref-index-loading = Loading Craft documents…
pref-index-no-documents = No documents are available through this connection. Choose a Craft document that the connection can access.
pref-index-publishing = Creating the index and verifying its columns…
pref-index-verifying = Checking the previous creation…
pref-index-published = The index is active. Future Craft syncs will write into its row pages.
pref-index-pending = A previous creation is awaiting verification. Use Verify previous creation after the index is visible in Craft.
pref-index-rejected = Craft rejected the request. Check the target document and connection permissions.
pref-index-read-failed = Could not read or verify the destination. Check the Craft connection and target document.
pref-index-invalid = Enter an index name and give each column a distinct label.
pref-index-needs-connection = Enter a Craft connection under Destinations first.
pref-index-needs-destination = Choose a Craft document to create and activate the index.
pref-index-imported = Template imported into the draft.
pref-index-exported = Template file saved.
pref-index-file-failed = Could not read or write the template file. Check its format or permissions.
pref-index-field-identity = Zotero ID
pref-index-field-authors = Authors
pref-index-field-year = Year
pref-index-field-publication = Publication
pref-index-field-doi = DOI
pref-index-field-source = Source link
pref-index-field-tags = Tags
pref-index-field-detail = Row page link
pref-index-field-status = Reading status
pref-index-column-label = Craft column label for { $name }
pref-index-move-up = Move up
pref-index-move-down = Move down
pref-index-remove-field = Remove { $name }
pref-index-column-compatibility = Labels without Latin letters or digits receive a short English suffix so Craft can generate a writable field key.
pref-index-reset-pending = Clear pending check
pref-index-reset-confirm = Check the target document in Craft first. This clears the local verification record. Any created index remains in Craft.

pref-wps-connection-source = Connection type
pref-wps-connection-official = WPS Notes cloud
pref-wps-connection-custom = Custom MCP (JSON)
pref-wps-access-key = Access key
pref-wps-access-help = Enter the access key from the WPS Notes connection page, then test the connection.
pref-wps-key-required = Enter your WPS Notes access key.
pref-wps-read-verified = Connected. The note list is readable.
pref-wps-access-denied = WPS denied access. Check the access key and permissions.

pref-reading-workspace = Reading layout
pref-reading-auto =
    .label = Automatic
pref-reading-reader = Notes first
pref-reading-overview = Abstract first
pref-reading-evidence = Annotations first
pref-reading-format-craft = Craft preview · Native headings, quotes, tables, and captions
pref-reading-format-wps = WPS preview · Native headings, quotes, and tables with italic captions
pref-template-workspace = Reading layout
pref-template-active-visual = Sync uses the saved layout
pref-template-active-legacy = Sync currently uses the previous layout
pref-template-sections = Sections in display order
pref-template-notes = Zotero child notes
pref-template-abstract = Abstract
pref-template-annotations = Annotations and excerpts
pref-template-attachments = Attachment links
pref-template-tags = Tags
pref-template-up = Move { $section } up
pref-template-down = Move { $section } down
pref-template-legacy-help = Your previous layout is available in the preview. Switch to the visual template to edit one layout for both destinations.
pref-template-legacy-targets = Destinations using the legacy layout · { $targets }
pref-template-use-visual = Edit visual template
pref-template-use-legacy = Switch to legacy template
pref-template-target =
    .aria-label = Select a destination to edit
pref-template-example = Show example
pref-template-selected = Preview selected item
pref-template-no-selection = Select a publication or note in the Zotero library first.
pref-template-save = Save template
pref-template-draft = Previewing a draft. Save to apply it on the next sync.
pref-template-applies = Applies to the next Craft and WPS sync
pref-template-panel =
    .title = Select what to sync and use the arrows to reorder sections.
pref-template-sample = Example publication
pref-index-field-date-added = Date added
pref-index-field-publication-type = Publication type
pref-index-suggest = Suggest missing mappings
pref-index-native-help = Mapped values appear as native properties at the top of each row page. Sync adds missing options when Zotero tags are mapped to a multi-select field.
pref-index-schema-loaded = Loaded { $count } properties. Suggest mappings by column name, then apply the settings.
pref-index-suggest-result = Suggested { $count } mappings. Review and apply the settings.
pref-template-styling = Formatting
pref-template-meta = Bibliographic header
pref-template-meta-native = Automatic · Prefer Craft properties
pref-template-inline = Compact header
pref-template-card = Card
pref-template-callout = Callout
pref-template-quote = Quote
pref-template-plain = Paragraph
pref-template-abstract-style = Abstract style
pref-template-annotation-style = Annotation style
pref-template-separators = Section breaks
pref-template-headings = Headings
pref-template-dividers = Headings and dividers
pref-template-native-properties = Craft row properties
pref-template-index-help = Shown according to the index field mapping.
pref-template-sample-item-type = Journal article
pref-index-create-heading = Create an index
pref-index-location = Index destination
pref-index-discover = Find Craft indexes
pref-index-pick-existing = Select an index
pref-index-properties-heading = Row properties
pref-index-match-properties = Load and match fields
pref-index-match-result = Matched { $count } fields. Review the mappings, then save the index settings.
pref-index-list-ready = Found { $count } indexes. Select one, then load and match its fields.
pref-index-list-empty = The current Craft connection has no available indexes.
pref-template-starting-styles =
    .aria-label = Starting layouts
pref-template-saved-preview = Preview saved version
pref-template-edit-preview = Back to draft preview
pref-template-comparing = Showing the saved sync version.
pref-template-upgrade-draft = The new layout is shown below. Enable it to use it for sync.
pref-template-enable = Use this layout
pref-template-restore = Remove this destination layout
pref-template-restore-confirm = This destination will return to its previous layout.
pref-template-craft-disabled = Craft sync is off · Preview only
pref-template-wps-disabled = WPS sync is off · Preview only
pref-template-craft-row = Body goes into the index row page
pref-template-index-incomplete = Choose an index and map the Zotero ID to sync to a row page
pref-template-craft-page = Body goes into a standalone Craft document
pref-template-wps-note = Body goes into a WPS note
pref-template-open-index = Configure Craft row properties
pref-template-unmapped-properties = Authors, year and other bibliographic fields have yet to be mapped.
pref-template-active-default = Sync uses the default layout
pref-template-target-active = Sync uses the dedicated { $target } layout
pref-template-target-shared = { $target } currently uses the previous shared layout
pref-template-target-legacy = { $target } currently uses its legacy layout
pref-template-target-default = { $target } currently uses its default layout
pref-template-target-proposal = Previewing a separate { $target } layout. Enable it to use it on the next sync.
pref-template-target-dirty = The { $target } layout has unsaved changes.
pref-template-target-applies = This layout applies to the next sync to { $target }.
pref-template-target-save = Save { $target } layout
pref-template-target-enable = Enable { $target } layout
pref-template-annotation-pages = Page groups · Quotes
pref-template-annotation-color = Cards in Zotero colors
pref-template-note-headings = Child note heading levels
pref-template-note-original = Keep source heading levels
pref-template-note-nested = Nest headings under each note
pref-template-links = Source access
pref-template-links-footer = Sources at the end
pref-template-links-top = Shortcuts at the top
pref-template-show-markdown = View Markdown
pref-template-show-xml = View semantic XML
pref-template-show-render = Back to layout preview
pref-paper-include = Sync publication full text
pref-paper-none = No readable Markdown source was found.
pref-paper-preview-select = Select a publication in the Zotero library.
pref-paper-preview-count = Full text has { $images } available images and { $missing } missing images
pref-paper-preview-heading = Preview full text and images
pref-paper-manual = Choose publication full text and sync
pref-paper-remove = Remove the synced full-text section
pref-paper-picker-help = Choose a full-text source or remove the section. The choice applies to future syncs to this destination.
pref-paper-sync-result = { $target } full text synced for { $papers } publication(s), with { $images } image(s)
pref-template-mode-read = View preview
pref-template-mode-edit = Edit layout
pref-template-edit-details = Header, separators and sources
pref-template-outline = Jump to section
pref-template-contents = Contents
pref-template-close-editor = Close editor
