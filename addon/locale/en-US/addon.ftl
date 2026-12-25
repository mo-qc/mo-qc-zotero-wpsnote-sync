target-wps = WPS Notes
target-craft = Craft Documents
target-both = WPS Notes + Craft Documents
sync-begin = Syncing to { $target }…
operation-sync-review = { $target } sync · Awaiting confirmation
operation-sync-incomplete = { $target } sync · Incomplete
operation-sync-cancelled = { $target } sync · Cancelled
operation-sync-done = { $target } sync · Completed
operation-sync-unconfirmed = { $target } sync · Outcome unconfirmed. Check the destination before retrying.
operation-notice-details = Details
operation-notice-dismiss = Dismiss
prefs-title = Zotero → WPS/Craft Notes Sync
menu-submenu-title = Note Sync
menu-sync-to = Sync to { $target }
menu-force-sync-to-wpsnote = Replace synced content in { $target }
menu-pull-remote = Save remote changes as a Zotero child note ({ $target })
pull-remote-unconfigured = WPS or Craft is not configured yet — set up a connection in Preferences first
menu-sync-collection-to-wpsnote = Generate / update collection notes ({ $target })
menu-force-sync-collection-to-wpsnote = Re-sync collection, ignoring incremental mode ({ $target })
menu-sync-history = Sync History
autosync-remote-conflict = Manual { $target } changes detected; auto-sync skipped (sync or pull manually): { $title }
autosync-both-conflict = Both Zotero and the remote note changed; auto-sync skipped to avoid overwriting. Sync or pull manually: { $title }
autosync-deferred-given-up = Auto-sync timed out waiting for another operation; changes to { $key } were not pushed. Please sync manually.
sync-history-title = Sync History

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
history-banner = Open a synced document, pull a copy, or resume an interrupted destination.
history-status-synced = Synced
history-status-failed = Failed
history-status-none = Not synced
history-open-note = Open note
history-search-placeholder = Search title or item ID
history-empty = Your sync history is empty. Select a Zotero item or note and sync it from the context menu.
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
pref-test-json-empty = No usable config: paste the full MCP JSON configuration above.
pref-test-testing = Testing…
pref-test-connecting = Connecting to { $endpoint } …
pref-test-local = Local
pref-test-cloud = Cloud
pref-test-failed = Connection failed: { $error }
pref-test-no-key = No connection configured — paste the full MCP JSON configuration above.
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
pref-mcp-status-simple = Using the previously saved legacy connection: { $kind } MCP ({ $endpoint }). Paste a new JSON config to change the connection.
pref-mcp-status-json = Valid JSON config: detected { $kind } MCP ({ $endpoint }).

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
err-craft-partition-edited = The Craft sync region changed after the last sync and was preserved. Review the differences before retrying.
err-craft-partition-unverified = This Craft document has no verified sync-region record. Writing was stopped to preserve the existing content.

history-btn-retry = Retry
history-btn-clear-mapping = Clear mapping
history-btn-rebind-craft = Rebind Craft
history-rebind-craft-id = Enter a Craft API document ID for a document with exactly one sync boundary marker.
history-rebind-craft-invalid = Could not verify the destination. Check the connection, document ID, and boundary marker.
history-rebind-craft-owned = This Craft document is linked to another Zotero item.
history-rebind-craft-confirm = Link { $title } ({ $id })? Future sync will update the region before its boundary marker.

menu-analysis-item = Analyze and Save Note
analysis-local-note = Preview local reading note
analysis-batch-start = Analysing { $n } papers (prompt: { $name })
analysis-no-default-prompt = No analysis prompt available — add one in Preferences first
analysis-body-unknown = Unknown source
analysis-done = Analysis of "{ $title }" written to the child note
analysis-failed = Analysis failed: { $error }
analysis-no-selection = Please select at least one item to analyse

error-label-craft-protection = [Craft write protection]
advice-craft-protection = Review the existing Craft document first. Checking the network or forcing a sync will not override write protection.

analysis-preview-title = Preview Zotero analysis child note
analysis-approval-binding = Approval binding (applies only to this preview)
analysis-preview-save = Save locally
analysis-preview-sync = Save and sync
analysis-preview-cancel = Cancel

menu-export-copy = Export copy
menu-export-markdown = Export Markdown copy

analysis-file-option = Also save a Markdown file ({ $directory })
analysis-file-unavailable = Set a valid Markdown directory in Archive to save a file copy.
analysis-file-failed = The child note was saved. The Markdown file could not be written: { $error }

menu-generate-note = Generate / Update Note
menu-preview-note = Preview Before Write…
menu-preview-annotations = Preview Annotations…
menu-review-candidates = Review Candidates ({ $n })
menu-open-in = Open in…
menu-more = More
menu-capability-pending = Candidate review will be available in the reauthoring stage
menu-link-unavailable = No link is available for this item

menu-action-generate = Generate note
menu-action-generate-disabled = Select one library item
menu-action-rebuild = Rebuild note
menu-action-rebuild-disabled = Unavailable in the current context
menu-action-preview = Preview note
menu-action-preview-disabled = Select one library item
menu-action-followup = Ask a follow-up
menu-action-followup-disabled = Unavailable in the current context
menu-action-freshness = Check freshness
menu-action-freshness-disabled = Unavailable in the current context
menu-action-open-craft = Open in Craft
menu-action-open-craft-disabled = No link is available for this item
menu-action-open-wps = Open in WPS
menu-action-open-wps-disabled = No link is available for this item
menu-action-open-zotero = Open in Zotero
menu-action-open-zotero-disabled = No link is available for this item
menu-action-copy-links = Copy links
menu-action-copy-links-disabled = Unavailable in the current context
menu-action-pull = Pull remote changes
menu-action-pull-disabled = Unavailable in the current context
menu-action-review-candidates = Review candidates
menu-action-review-candidates-disabled = Unavailable in the current context
menu-action-four-way-diff = Compare four versions
menu-action-four-way-diff-disabled = Unavailable in the current context
menu-action-new-version = Create version
menu-action-new-version-disabled = Unavailable in the current context
menu-action-finalize = Finalize
menu-action-finalize-disabled = Unavailable in the current context
menu-action-export = Export copy
menu-action-export-disabled = Unavailable in the current context
menu-action-capability = View capabilities
menu-action-capability-disabled = Unavailable in the current context

onboarding-title = Welcome to Literature Note

onboarding-steps = 1. Zotero child notes are ready.
    2. Connect Craft / WPS later in plugin settings.
    3. Open a read-only example. AI analysis requires llm-for-zotero.

onboarding-example = Open example preview

onboarding-skip = Skip

onboarding-sample = Unprocessed · This read-only example will not be saved or synced.

menu-action-sync = Sync notes
menu-action-sync-disabled = Unavailable in the current context

menu-action-force-sync = Force sync
menu-action-force-sync-disabled = Unavailable in the current context

menu-action-history = Sync history
menu-action-history-disabled = Unavailable in the current context

onboarding-connect = Open settings to connect Craft / WPS

analysis-change-summary = Content slots: +{ $added } added · ~{ $modified } changed · −{ $removed } removed · { $total } total
analysis-change-summary-no-baseline = { $total } content slots · No comparable baseline

analysis-change-summary-evidence = Finding evidence: verified { $verified } · passage { $passage } · conservative { $conservative } · unverified { $unverified }

analysis-operation-error = The literature note operation did not complete successfully. Check capability and connection status before retrying.
analysis-operation-done = The literature note operation completed.

sync-status-target = { $target }: { $ok } succeeded, { $fail } failed, { $partial } partial

analysis-preview-unprocessed = Unprocessed · This preview is read-only. It adds no findings and does not save or sync.

sync-status-no-writes = Remote write requests: 0

menu-capability-report = Capability report
menu-action-craft-target = Set Craft target for this item…
menu-action-craft-target-disabled = Select one item to set its Craft target
menu-action-craft-target-verify = Verify and continue…
menu-action-craft-target-confirm = Bind this item
menu-action-craft-target-clear = Unbind this item
menu-action-craft-target-cancel = Cancel
menu-action-craft-target-current = Current target: { $target }
menu-action-craft-target-input-help = Paste a Craft share link or API document ID. A read-only check runs before you confirm the binding.
menu-action-craft-target-legacy = Could not uniquely verify the document; use its API document ID
menu-action-craft-target-title = Set Craft target for this item
menu-action-craft-target-none = Not set
menu-action-craft-target-invalid = Enter a Craft API document ID or valid Craft share link
menu-action-craft-target-unconfigured = Configure the Craft API first
menu-action-craft-target-no-title = Untitled
menu-action-craft-target-confirm-title = Confirm Craft target
menu-action-craft-target-confirm-body = Only this item will be rebound to: { $title } · { $id }. The old document remains; nothing has been synced.
menu-action-craft-target-changed = The document identity or state changed. Verify it again.
menu-action-craft-target-bound = Bound to { $target }; nothing has been synced and Craft content was not modified.
menu-action-craft-target-cleared = This item's Craft target was cleared; the remote document was not modified.


candidate-review-title = Review synchronized changes
candidate-review-prompt = Choose one decision for every candidate before applying.
candidate-review-incomplete = Choose one decision for every candidate before applying.
candidate-review-empty = No pending readback candidates.
candidate-review-capabilities = Reauthoring capabilities
candidate-review-unknown = Unknown
candidate-review-metadata = Source: { $origin } · Modified by: { $author } · Time: { $time }
candidate-review-source = Source attribution
candidate-review-source-placeholder = Select source…
candidate-review-origin-craft = Craft AI
candidate-review-origin-wps = WPS AI
candidate-review-origin-manual = Manual
candidate-review-origin-zotero = Zotero
candidate-review-origin-agent = Agent
candidate-review-slot = Target slot
candidate-review-slot-placeholder = Select target slot…
candidate-review-decision-adopt = Adopt
candidate-review-decision-keep = Keep current text
candidate-review-decision-new-version = Save as new version
candidate-review-decision-skip = Skip
candidate-review-apply = Apply decisions

candidate-history-title = Finalized versions
candidate-history-restore = Restore version { $version } as a local draft
candidate-history-unavailable = Cannot restore: the version is incompatible or the draft has changed. Reopen the review window.
candidate-history-restored = Restored as a local draft. Not approved or synchronized.

candidate-final-preview = Preview current draft
candidate-final-local = Finalize locally in Zotero (no distribution)
candidate-final-failed = Could not finalize. Reopen the review window.

sync-status-unconfirmed = Outcome unknown: { $unknown }; not attempted: { $skipped }. Inspect the destination without making changes before retrying.

sync-status-target-reachable = Read-only checks reached { $n } destination(s), but could not confirm whether the writes completed.

candidate-method-present = Method detected; invocation not verified
candidate-method-absent = Method not detected

candidate-review-conflict = Decisions were not applied. Check the selected sources and slots. If the draft has changed, reopen the review window.

candidate-final-distribute = Review final distribution
candidate-final-history-retained = Earlier versions are retained; this version is locked locally in Zotero
candidate-final-new-target = Create a new note
candidate-final-confirm-distribute = Confirm finalization and distribute to the listed targets
candidate-final-local-locked = Zotero: final version locked
candidate-final-result-success = Written
candidate-final-result-failed = Failed
candidate-final-result-unknown = Write status unknown; do not retry blindly
candidate-final-result-not-attempted = Not attempted
candidate-final-result-partial = Partially written

reading-figure-cards = Figure cards
reading-figure-cards-empty = No figure assets are available
reading-figure-cards-not-uploaded = Image remains local and has not been uploaded

menu-sync-settings = Note Sync Settings
menu-sync-tools = More sync actions
menu-pull-snapshot = Pull a copy from linked notes
menu-sync-empty-collection = This collection contains no literature items to sync.
menu-sync-setup-needed-title = A destination needs setup
menu-sync-setup-needed = Enable a destination and enter its connection details. Open settings now?
menu-sync-some-unconfigured = The other destination is missing valid connection details. Sync only to { $target } this time?
menu-sync-collection-confirm = Sync { $n } literature items from this collection to { $target }?
history-needs-review = Needs verification
history-needs-attention = Needs attention
history-pull-snapshot = Pull a copy
history-check-write = Check and resume
history-sync-now = Sync to this destination
history-craft-index = Craft index
history-more-details = Link details
history-no-matches = No matching records.
history-sync-unavailable = The destination is disabled or missing connection details.

craft-overwrite-synced-title = Replace synced Craft content
craft-overwrite-synced-message = The synced content of “{ $title }” has changed in Craft. Replace the content above the sync marker with Zotero content? Notes below the marker will be preserved.
craft-recover-synced-message = Craft could not verify the previous update of “{ $title }”. Replace the current content above the sync marker with Zotero content? Notes below the marker will be preserved.
wps-replace-destination-title = Create a replacement WPS note
wps-replace-destination-message = The current WPS connection cannot access the note linked to “{ $title }”. Create a new note and link it after synchronization succeeds? The original note will be left in place.
err-wps-destination-unavailable = The linked WPS note could not be verified. Check access to the note, then retry from the manual sync menu.
