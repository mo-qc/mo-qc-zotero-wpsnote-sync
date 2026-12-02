target-wps = WPS Notes
target-craft = Craft Documents
target-both = WPS Notes + Craft Documents
sync-begin = Syncing to { $target }…
prefs-title = Zotero → WPS/Craft Notes Sync
prefs-source = Source Code
menu-submenu-title = Literature Note
menu-sync-to = Generate / update note ({ $target })
menu-force-sync-to-wpsnote = Rebuild note ({ $target })
menu-pull-remote = Pull back changes ({ $target })
pull-remote-unconfigured = WPS or Craft is not configured yet — set up a connection in Preferences first
menu-sync-collection-to-wpsnote = Generate / update collection notes ({ $target })
menu-force-sync-collection-to-wpsnote = Rebuild collection notes ({ $target })
menu-sync-history = Note Archive
autosync-remote-conflict = Manual { $target } changes detected; auto-sync skipped (sync or pull manually): { $title }
autosync-both-conflict = Both Zotero and the remote note changed; auto-sync skipped to avoid overwriting. Sync or pull manually: { $title }
autosync-deferred-given-up = Auto-sync timed out waiting for another operation; changes to { $key } were not pushed. Please sync manually.
sync-history-title = Literature Note Archive
ai-status-detecting = Detecting integration status…
ai-status-no-llmfz = ❌ llm-for-zotero not detected — the LLM deconstruct menu is unavailable (install and enable llm-for-zotero first)
ai-status-no-dir = ⚠️ llm-for-zotero skills directory not found — open an LLM-for-Zotero conversation once, then click "Refresh status"
ai-status-installed = ✅ llm-for-zotero installed; paper-deconstruction skill registered (version { $version }) — restart Zotero so its agent can load_skill
ai-status-not-registered = ✅ llm-for-zotero installed; paper-deconstruction NOT registered — click the button above to register
ai-status-outdated = ⚠️ Skill update needed: installed { $installed } / expected { $expected }, files { $present }/{ $total } — click the button above to re-register
ai-status-no-source = ❌ Bundled skill source unreadable (broken install, please reinstall the plugin)
ai-install-ok = ✅ Registered ({ $n } files) — restart Zotero to take effect
ai-install-fail = ❌ Registration failed: { $error }
ai-install-no-dir = ❌ Cannot locate skills directory — open an LLM-for-Zotero conversation once and retry
pref-aiSkillPath-label = Skill directory

# —— Error labels and action advice (result panel) ——
error-label-network = [Network]
error-label-mcp = [MCP]
error-label-image = [Image]
advice-network = Suggestion: check your network connection, or retry later.
advice-mcp-auth = Suggestion: the WPS Notes API key / token is invalid or expired — regenerate it and fill it in plugin settings.
advice-mcp-request = Suggestion: the request was rejected by WPS MCP — make sure the API key matches the cloud/local interface, or regenerate the token.
advice-mcp-rate = Suggestion: too many requests — please retry later.
advice-mcp-content = Suggestion: invalid content format — check the template or contact the developer.
advice-mcp-generic = Suggestion: check the MCP service status, interface type, and API key / token settings.
advice-image = Suggestion: image upload failed — check whether the image links are reachable.
advice-archive = Suggestion: open the Note Archive for details.

# —— Conflict dialog ——
conflict-heading-both = Both sides changed
conflict-heading-craft = Craft document changed
conflict-heading-wps = WPS note changed
conflict-heading-item = Item changed
conflict-body-both = Both "{ $title }" in Zotero and the remote note were modified after the last sync; overwriting will lose the remote changes.<br/>Consider skipping first, use the right-click menu "Pull back changes" to save remote edits, then sync manually.
conflict-body-craft = The Craft document of "{ $title }" was hand-edited after the last sync and may contain your notes or annotations.<br/>Overwriting will lose them; skip first and use "Pull back changes" later.
conflict-body-wps = The WPS note of "{ $title }" was hand-edited after the last sync and may contain your notes or annotations.<br/>Overwriting will lose them; skip first and use "Pull back changes" later.
conflict-body-item = "{ $title }" has changed in Zotero and may already have been synced to the remote note.
conflict-overwrite-both = Overwrite remote changes
conflict-overwrite-craft = Overwrite Craft document
conflict-overwrite-wps = Overwrite WPS note
conflict-choose = Choose how to proceed:
conflict-remember = Remember my choice for the remaining conflicts in this sync
conflict-btn-skip = Skip this one
conflict-btn-copy = Create a copy
conflict-title-both = Zotero → WPS/Craft two-sided conflict
conflict-title-craft = Zotero → Craft document sync conflict
conflict-title-wps = Zotero → WPS note sync conflict

# —— Sync results and progress ——
sync-done-all = Synced { $n } items to { $target }
sync-done-partial = Sync finished: { $ok } succeeded · { $fail } failed
sync-failed-item = "{ $title }" { $error }
sync-more-failures = { $n } more failed — open the Note Archive for details
sync-progress = Syncing { $done }/{ $total }: { $title }
sync-finish-count = Done: { $ok }/{ $total }
busy-another-op = Another sync/pull operation is in progress — please try again later

# —— Delete mapping ——
delete-map-title = Confirm mapping removal
delete-map-body = Remove the sync mapping record for "{ $title }"?<span class="zws-dialog-hint">This does not delete the WPS note; it only makes the plugin forget the association.</span>
btn-cancel = Cancel
btn-delete = Delete

# —— Retry ——
retry-begin = Retrying { $n } failed records...
retry-progress = Retrying { $done }/{ $total }: { $title }
retry-progress-notitle = Retrying { $done }/{ $total }
retry-done = Retry finished: { $ok }/{ $total } succeeded
retry-none = No failed records to retry
retry-running = Retrying sync...
retry-failed = Retry failed: { $error }
pull-no-mapping = Matching item not found

# —— Note archive ——
history-banner = One row per item: drafting status · notes per target · errors and retries
history-status-synced = Synced
history-status-failed = Failed
history-status-none = Not generated
history-open-note = Open note
history-search-placeholder = Search title, key, note ID, errors...
history-empty = No notes in the archive yet — synced items will appear here
history-filter-all = All
history-retry-failed-btn = Retry failed ({ $n })
history-refresh = Refresh
history-th-title = Item
history-th-key = Zotero Key
history-th-time = Last sync
history-th-status = Alignment
history-th-target = Target notes (WPS / Craft)
history-th-error = Error
history-th-actions = Actions

# —— Pull back changes ——
pull-wps-title = Zotero → WPS note sync
pull-craft-title = Zotero → Craft document sync
dialog-generic-title = Zotero → WPS/Craft note sync
pull-wps-begin = Pulling { $n } notes from WPS…
pull-craft-begin = Pulling { $n } documents from Craft…
pull-craft-unconfigured = Craft API link or token is not configured
pull-skip-unmapped = Skipped (never synced): { $title }
pull-empty-wps = Parsed note content is empty
pull-empty-craft = Craft document content is empty
pull-empty-craft-parse = Parsed Craft content is empty
pull-ok = Pulled: { $title }
pull-failed = Failed: { $title }

# —— Settings page runtime feedback ——
pref-test-verify = Validate config
pref-test-json-invalid = Cannot parse JSON: make sure it contains mcpServers with url/headers.
pref-test-json-empty = No usable config: paste JSON or fill in the key above.
pref-test-testing = Testing…
pref-test-connecting = Connecting to { $endpoint } …
pref-test-local = Local
pref-test-cloud = Cloud
pref-test-failed = Connection failed: { $error }
pref-test-no-key = No key configured — fill in the API key / Authorization above.
pref-test-craft-missing = Fill in the API link and token first.
pref-test-craft-connecting = Connecting to Craft…
pref-test-craft-ok = Connected
pref-preview-sample = Sample data (select an item in Zotero for a real preview)
pref-preview-real-item = Real item: { $title }
pref-preview-title-error = Title render error: { $error }
pref-preview-body-error = Body render error: { $error }
pref-preview-invalid-xml = Preview failed (output is not valid XML) — switch to "Source" view.
pref-lib-personal = Personal library
pref-lib-group = Group library
pref-lib-feed = Feed
pref-skill-no-version = No version stamp

# —— Remote-change poll dialog ——
poll-more = …and { $n } more
poll-headline-both = New changes on sync targets
poll-headline-craft = New changes in Craft documents
poll-headline-wps = New changes in WPS notes
poll-desc-both = The following items were modified on WPS/Craft since the last sync. Pulling updates the pull-back child note (repeat pulls never duplicate notes); you can also handle it later via the right-click menu "Pull back changes".
poll-desc-craft = The following documents were modified on Craft since the last sync. Pulling updates the pull-back child note (repeat pulls never duplicate notes); you can also handle it later via the right-click menu "Pull back changes".
poll-desc-wps = The following notes were modified on WPS since the last sync. Pulling updates the pull-back child note (repeat pulls never duplicate notes); you can also handle it later via the right-click menu "Pull back changes".
poll-btn-pull = Pull all
poll-btn-later = Later
pref-test-ok = Connected: { $kind } MCP ({ $endpoint })
pref-test-craft-connected = Connected: { $space }
pref-mcp-status-simple = Using simple config: { $kind } MCP ({ $endpoint }), key is set.
pref-mcp-status-json = Valid JSON config (takes precedence over simple config): detected { $kind } MCP ({ $endpoint }).

# —— Engine error messages (results and archive) ——
err-auth-local = Local MCP token
err-auth-cloud = Cloud API key
err-not-configured-wps = WPS notes { $label } is not configured — set it in plugin preferences.
err-item-busy = This item is already syncing; the concurrent request was skipped
err-target-failed = { $target }: { $error }
err-unknown = Unknown error
err-no-block-id = Could not get the note's initial block_id
err-busy-lock = Another sync/pull operation is in progress — please try again later.
err-no-selection = Select at least one item or a collection in Zotero first.
err-craft-unconfigured = Craft not configured: fill in the API link and token in settings
err-craft-no-doc-id = Craft create document returned no id
err-craft-body-pending = Document created; body write failed and will be retried
err-craft-restored-pending = Trashed document rebuilt; body write failed and will be retried

# —— Material library sync details ——

# —— AI deconstruction tool approval denials ——
approval-unknown-tool = Confirmation event did not specify a tool name
approval-denied-library = { $name } is a library-wide change / arbitrary script — denied
approval-denied-write = { $name } is a write operation not needed for this deconstruction — denied
approval-denied-scope = { $name } goes beyond this single paper / material library scope — denied
approval-denied-cmd = { $name } may only run library.py measure/index — denied
approval-denied-path = { $name } read/write scope cannot be confirmed inside the material library — denied
approval-denied-unknown = { $name } is not in this deconstruction's tool whitelist
history-btn-retry = Retry
history-btn-clear-mapping = Clear mapping
ai-status-stale = { $n } stale file(s) from an older install — click "Register / Update" to clean up

menu-analysis-item = AI Analyze This Paper
menu-analysis-workbench = AI Analysis Workbench…
menu-analysis-group = AI Analysis
analysis-workbench-title = AI Paper Analysis
analysis-workbench-help = Tick the papers to process, pick an analysis prompt, then hit "Run". Body text comes from llm-for-zotero's MinerU Markdown first and falls back to PDF text; the result is written as a child note and pushed to WPS / Craft.
analysis-workbench-empty = Nothing is selected in the main window. Select items in the item list, then hit "Refresh selection".
analysis-refresh-selection = Refresh selection
analysis-prompt-label = Analysis prompt
analysis-run = Run
analysis-stop = Stop
analysis-stop-requested = Stop requested — the current paper will finish first
analysis-no-prompt = Please pick an analysis prompt first
analysis-nothing-selected = No papers are ticked (or all are already done)
analysis-batch-start = Analysing { $n } papers (prompt: { $name })
analysis-batch-finished = Batch finished
analysis-item-start = ▶ { $title }
analysis-item-done = ✓ { $title } ({ $kind }, { $seconds }s, note { $note })
analysis-item-failed = ✗ { $title }: { $error }
analysis-item-synced = → Synced: { $title }
analysis-item-sync-failed = → Sync failed: { $title } ({ $error })
analysis-state-queued = Queued
analysis-state-running = Analysing…
analysis-state-done = Done
analysis-state-failed = Failed
analysis-state-skipped = Skipped
analysis-no-default-prompt = No analysis prompt available — add one in Preferences first
analysis-body-unknown = Unknown source
analysis-done = Analysis of "{ $title }" written to the child note
analysis-failed = Analysis failed: { $error }
analysis-no-selection = Please select at least one item to analyse
