/**
 * Zotero 原生风格样式表（插件 UI 唯一真源）。
 *
 * 原则：
 * - 设置页控件一律 XUL（checkbox / button / menulist），外观由 Zotero 主题
 *   绘制，本表只管布局与间距，不再自绘任何控件皮肤；
 * - 独立窗口（about:blank / chrome）没有 Zotero 主题，用系统色关键字
 *   （Canvas / CanvasText / ButtonFace / GrayText / Highlight）+ color-mix
 *   派生边框，浅色深色自动跟随系统，不维护自定义色板；
 * - 语义色只保留成功 / 警告 / 错误三个文本色，用于状态与校验提示。
 *
 * 仍是 TS 常量而非 .css：ztoolkit.Dialog 的 about:blank 窗口无法可靠加载
 * chrome:// 外链样式，同一份字符串注入设置页并内联进动态窗口。
 */

export const ZOTERO_NATIVE_CSS = `
:root {
  --zws-ok: #0f7b0f;
  --zws-warn: #9d5d00;
  --zws-err: #c42b1c;
  --zws-border: color-mix(in srgb, CanvasText 22%, Canvas);
  --zws-border-strong: color-mix(in srgb, CanvasText 35%, Canvas);
  --zws-muted: color-mix(in srgb, CanvasText 62%, Canvas);
  --zws-page-bg: Canvas;
  --zws-mono: "SF Mono", Monaco, Consolas, "PingFang SC", monospace;
}
@media (prefers-color-scheme: dark) {
  :root {
    --zws-ok: #6ccb5f;
    --zws-warn: #fce100;
    --zws-err: #ff99a4;
  }
}

.zws-prefs-root,
.zws-history-window,
.zws-fluent-dialog {
  font-family: inherit;
  font-size: 13px;
  line-height: 1.5;
  color: CanvasText;
}
.zws-prefs-root,
.zws-history-window,
.zws-fluent-dialog,
.zws-prefs-root *,
.zws-history-window *,
.zws-fluent-dialog * {
  box-sizing: border-box;
}
.zws-history-window {
  background: Canvas;
  min-height: 100%;
}

/* ── 设置页骨架：外层已由 Zotero 渲染 pane 大标题 ── */
.zws-prefs-root {
  width: 100%;
  margin: 0 auto;
  padding: 4px 16px 32px;
  container-type: inline-size;
}
#zws-pref-draft-preview {
  margin: 4px 0 0;
  font-size: 12px;
}
.zws-prefs-root details.zws-card > summary {
  cursor: pointer;
  font-weight: 600;
  padding-block: 4px;
}
.zws-prefs-root details.zws-card > summary:focus-visible {
  outline: 1px solid Highlight;
  outline-offset: 2px;
}
.zws-tab-panel > .zws-card + .zws-card {
  border-top: 1px solid var(--zws-border);
  padding-top: 16px;
}
@container (max-width: 420px) {
  .zws-prefs-root .zws-form-row {
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
  }
  .zws-prefs-root .zws-label {
    min-width: 0;
    max-width: none;
  }
  .zws-prefs-root .zws-form-row + .zws-help-text {
    margin-left: 0;
  }
  .zws-prefs-root .zws-checkbox-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .zws-prefs-root .zws-tab {
    padding-inline: 6px;
  }
}
.zws-prefs-header {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding-block: 2px;
  margin-bottom: 12px;
}
.zws-brand-icon {
  display: block;
  inline-size: 32px;
  block-size: 32px;
}
.zws-subtitle {
  min-width: 0;
  margin: 0;
  color: var(--zws-muted);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.zws-version {
  color: var(--zws-muted);
  font-size: 11px;
  white-space: nowrap;
}
@container (max-width: 380px) {
  .zws-prefs-header { grid-template-columns: auto minmax(0, 1fr); row-gap: 2px; }
  .zws-brand-icon { grid-row: 1 / 3; align-self: start; }
  .zws-version { grid-column: 2; }
}

/* tab 栏：仅文字与选中指示条（对齐 Zotero 原生简约导航） */
.zws-tabs {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.zws-tab-bar {
  display: flex;
  gap: 2px;
  border-bottom: 1px solid var(--zws-border);
}
.zws-tab {
  appearance: none;
  -moz-appearance: none;
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  min-height: 32px;
  padding: 4px 12px;
  font: inherit;
  color: var(--zws-muted);
  cursor: pointer;
}
.zws-tab:hover {
  color: CanvasText;
}
.zws-tab.active {
  color: CanvasText;
  font-weight: 600;
  border-bottom-color: Highlight;
}
.zws-tab:focus-visible {
  outline: 1px solid Highlight;
  outline-offset: -1px;
}
.zws-tab-panel {
  display: none;
  flex-direction: column;
}
.zws-tab-panel.active {
  display: flex;
}

/* section 平铺（原生无卡片）：标题加粗 + 内容 + 区间距 */
.zws-card {
  background: transparent;
  border: none;
  padding: 0;
  margin: 0 0 22px;
}
.zws-card-title {
  margin: 0 0 6px;
  padding: 0;
  font-size: 14px;
  font-weight: 600;
  color: CanvasText;
}
.zws-card > * + * {
  margin-top: 8px;
}
.zws-card > .zws-card-title + * {
  margin-top: 0;
}

/* 表单行：label 左 / 控件右（对齐原生行内表单） */
.zws-form-row {
  display: flex;
  align-items: center;
  gap: 12px;
}
.zws-form-row.zws-top {
  align-items: flex-start;
}
.zws-form-row.zws-top .zws-label {
  padding-top: 4px;
}
.zws-label {
  min-width: 120px;
  max-width: 120px;
  flex: none;
  color: var(--zws-muted);
}
.zws-field {
  flex: 1;
  min-width: 0;
}
.zws-help-text {
  margin-top: 4px;
  font-size: 12px;
  color: var(--zws-muted);
}
.zws-library-intro {
  max-width: 620px;
  margin-bottom: 12px;
}
.zws-library-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
}
.zws-library-step {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px;
  margin-top: 12px;
  border: 1px solid var(--zws-border);
  border-radius: 6px;
}
.zws-library-step h4 {
  margin: 0;
  font-size: 13px;
}
.zws-library-step p {
  margin: 0;
}
.zws-library-action-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}
.zws-library-action-row .zws-help-text {
  margin: 0;
}
.zws-library-step select {
  width: 100%;
  min-width: 0;
}
.zws-library-id-row {
  align-items: flex-start;
  flex-direction: column;
  gap: 4px;
}
.zws-library-id-row .zws-input {
  width: 100%;
}
.zws-library-mapping {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 16px;
}
.zws-library-mapping-row {
  display: grid;
  grid-template-columns: minmax(90px, 0.7fr) minmax(0, 1.3fr);
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.zws-library-mapping-name {
  color: var(--zws-muted);
  overflow-wrap: anywhere;
}
.zws-library-mapping-row select {
  width: 100%;
  min-width: 0;
}
.zws-library-status {
  margin: 10px 0;
}
.zws-library-template {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--zws-border);
}
.zws-library-template > * + * {
  margin-top: 8px;
}
@media (max-width: 640px) {
  .zws-library-mapping {
    grid-template-columns: 1fr;
  }
}
.zws-form-row + .zws-help-text {
  margin-left: 132px;
}
.zws-check-group + .zws-help-text,
.zws-checkbox-stack + .zws-help-text {
  margin-left: 0;
}

/* XUL 控件：外观交给 Zotero 主题，这里只排布 */
.zws-checkbox-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 24px;
}
.zws-check-group,
.zws-checkbox-stack {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.zws-checkbox-row {
  display: flex;
  align-items: center;
  gap: 8px;
  color: CanvasText;
}
.zws-prompt-row {
  flex-wrap: wrap;
}
.zws-prompt-name {
  flex: 1 1 160px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.zws-prompt-mode {
  flex: 0 0 auto;
}
.zws-prefs-root menulist {
  max-width: 320px;
}

/* 文本输入：系统色细边框（XUL 主题没有 HTML 输入皮肤，保持简洁即可） */
.zws-input,
.zws-textinput,
.zws-textarea {
  flex: 1;
  min-width: 0;
  font: inherit;
  color: CanvasText;
  background: Canvas;
  border: 1px solid var(--zws-border-strong);
  border-radius: 4px;
  padding: 3px 8px;
  min-height: 26px;
  outline: none;
}
.zws-input:focus,
.zws-textinput:focus,
.zws-textarea:focus {
  border-color: Highlight;
}
.zws-input:disabled,
.zws-textarea:disabled {
  opacity: 0.6;
}
.zws-textarea {
  width: 100%;
  resize: vertical;
}
.zws-input[type="number"] {
  max-width: 120px;
}
.zws-input::placeholder,
.zws-textarea::placeholder {
  color: var(--zws-muted);
}
.zws-mono {
  font-family: var(--zws-mono);
}

/* 行内按钮组（XUL button 由主题绘制，仅布局） */
.zws-mcp-test-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
  flex-wrap: wrap;
}
.zws-var-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.zws-preset-hint {
  font-size: 12px;
  color: var(--zws-muted);
}
/* 预设 / 变量小按钮（HTML 辅助按钮，系统色仿真原生小按钮） */
.zws-chip {
  font-family: var(--zws-mono);
  font-size: 12px;
  color: ButtonText;
  background: ButtonFace;
  border: 1px solid var(--zws-border-strong);
  border-radius: 4px;
  padding: 2px 8px;
  cursor: pointer;
}
.zws-chip:hover {
  border-color: Highlight;
}

/* 校验 / 状态提示：文本语义色，不再用色块 */
.zws-mcp-status,
.zws-mcp-test-result {
  font-size: 12px;
  color: var(--zws-muted);
}
.zws-mcp-status.ok,
.zws-mcp-test-result.ok,
[data-probe-state="ready"] {
  color: var(--zws-ok);
}
.zws-mcp-status.error,
.zws-mcp-test-result.error,
[data-probe-state="failed"] {
  color: var(--zws-err);
}
.zws-mcp-status.fallback,
[data-probe-state="partial"] {
  color: var(--zws-warn);
}

/* 独立窗口按钮（无 XUL 主题，用系统色仿真原生按钮） */
.zws-btn,
.zws-history-btn {
  font: inherit;
  color: ButtonText;
  background: ButtonFace;
  border: 1px solid var(--zws-border-strong);
  border-radius: 4px;
  padding: 3px 12px;
  min-height: 26px;
  cursor: pointer;
}
.zws-btn:hover:not(:disabled),
.zws-history-btn:hover:not(:disabled) {
  border-color: Highlight;
}
.zws-btn:disabled,
.zws-history-btn:disabled {
  opacity: 0.55;
  cursor: default;
}
.zws-history-toolbar > .zws-history-btn-primary {
  background: Highlight;
  color: HighlightText;
  border-color: Highlight;
}
/* 预览区 */
.zws-preview,
.zws-render-view {
  background: Canvas;
  border: 1px solid var(--zws-border);
  border-radius: 4px;
  padding: 10px 12px;
  overflow: auto;
  font-size: 12px;
  color: CanvasText;
}
.zws-preview {
  font-family: var(--zws-mono);
  white-space: pre-wrap;
  max-height: 240px;
}
.zws-render-view {
  font-size: 13px;
  max-height: 360px;
  min-height: 120px;
}
.zws-preview-label {
  display: block;
  margin: 0;
  font-weight: 600;
  color: CanvasText;
}
.zws-preview-source {
  font-size: 12px;
  color: var(--zws-muted);
  max-width: 240px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.zws-view-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
}
.zws-view-bar .zws-preview-label {
  flex: 1;
  white-space: nowrap;
}
.zws-preview-label + .zws-textarea,
.zws-preview-label + .zws-render-view,
.zws-view-bar + .zws-render-view,
.zws-view-bar + .zws-textarea {
  margin-top: 6px;
}
.zws-view-switch {
  display: flex;
  gap: 0;
  border: 1px solid var(--zws-border-strong);
  border-radius: 4px;
  overflow: hidden;
  flex: none;
}
.zws-view-btn {
  font: inherit;
  font-size: 12px;
  padding: 3px 10px;
  color: var(--zws-muted);
  background: Canvas;
  border: none;
  cursor: pointer;
}
.zws-view-btn + .zws-view-btn {
  border-left: 1px solid var(--zws-border);
}
.zws-view-btn:hover {
  color: CanvasText;
}
.zws-view-btn.active {
  color: CanvasText;
  font-weight: 600;
  box-shadow: inset 0 -2px 0 Highlight;
}

/* 语义渲染预览内部 */
.zws-preview-batch {
  content-visibility: auto;
  contain-intrinsic-block-size: auto 600px;
}
.zws-preview-wide { display: none; }
.zws-preview-locked { background: color-mix(in srgb, CanvasText 8%, Canvas); padding: 6px 10px; }
@media (min-width: 760px) {
  .zws-preview-wide { display: flex; gap: 6px; }
  .zws-preview-narrow { display: none; }
  .zws-preview-wide button[aria-pressed="true"] { font-weight: bold; }
}
.zws-render-view .rv-h {
  margin: 10px 0 6px;
  font-weight: 600;
}
.zws-render-view h1.rv-h { font-size: 17px; }
.zws-render-view h2.rv-h { font-size: 15px; }
.zws-render-view h3.rv-h,
.zws-render-view h4.rv-h,
.zws-render-view h5.rv-h,
.zws-render-view h6.rv-h { font-size: 13px; }
.zws-render-view .rv-p { margin: 4px 0; }
.zws-render-view .rv-li { position: relative; }
.zws-render-view .rv-marker {
  position: absolute;
  left: 0;
  color: var(--zws-muted);
}
.zws-render-view .rv-quote {
  margin: 6px 0;
  padding: 4px 12px;
  border-left: 3px solid Highlight;
  color: var(--zws-muted);
}
.zws-render-view .rv-code {
  font-family: var(--zws-mono);
  font-size: 12px;
  border: 1px solid var(--zws-border);
  border-radius: 3px;
  padding: 0 4px;
}
.zws-render-view .rv-a { color: LinkText; }
.zws-render-view .rv-hl {
  display: flex;
  gap: 8px;
  border: 1px solid;
  border-radius: 4px;
  padding: 8px 10px;
  margin: 6px 0;
}
.zws-render-view .rv-hl-body { flex: 1; min-width: 0; }
.zws-render-view .rv-hr {
  border: none;
  border-top: 1px solid var(--zws-border);
  margin: 8px 0;
}
.zws-render-view .rv-table { border-collapse: collapse; margin: 6px 0; }
.zws-render-view table[data-craft-header] tr:nth-child(odd) { background: color-mix(in srgb, CanvasText 6%, Canvas); }
.zws-render-view table[data-craft-header] th { background: var(--zws-border); text-align: start; }
.zws-render-view .rv-td {
  border: 1px solid var(--zws-border-strong);
  padding: 4px 8px;
}
.zws-render-view .rv-cols { display: flex; gap: 8px; margin: 6px 0; }
.zws-render-view .rv-col {
  flex: 1;
  min-width: 0;
  padding: 6px;
  border: 1px solid var(--zws-border);
  border-radius: 4px;
}
.zws-render-view .rv-pre {
  font-family: var(--zws-mono);
  font-size: 12px;
  border: 1px solid var(--zws-border);
  border-radius: 4px;
  padding: 8px 10px;
  overflow: auto;
  white-space: pre-wrap;
}
.zws-render-view .rv-img,
.zws-render-view .rv-ainote,
.zws-render-empty {
  color: var(--zws-muted);
  font-size: 12px;
}
.zws-hidden {
  display: none !important;
}

/* 笔记档案窗口（about:blank） */
.zws-history-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--zws-border);
  flex-wrap: wrap;
}
.zws-history-search {
  flex: 1;
  min-width: 140px;
  max-width: 260px;
  font: inherit;
  color: CanvasText;
  background: Canvas;
  border: 1px solid var(--zws-border-strong);
  border-radius: 4px;
  padding: 3px 8px;
  min-height: 26px;
  outline: none;
}
.zws-history-search:focus {
  border-color: Highlight;
}
.zws-history-search::placeholder {
  color: var(--zws-muted);
}
.zws-history-filter-group {
  display: flex;
  border: 1px solid var(--zws-border-strong);
  border-radius: 4px;
  overflow: hidden;
}
.zws-history-filter {
  font: inherit;
  font-size: 12px;
  padding: 3px 10px;
  min-height: 26px;
  border: none;
  border-left: 1px solid var(--zws-border);
  background: Canvas;
  color: var(--zws-muted);
  cursor: pointer;
}
.zws-history-filter:first-child {
  border-left: none;
}
.zws-history-filter:hover {
  color: CanvasText;
}
.zws-history-filter.active {
  color: CanvasText;
  font-weight: 600;
  box-shadow: inset 0 -2px 0 Highlight;
}
.zws-history-actions {
  white-space: nowrap;
  display: flex;
  gap: 6px;
}
.zws-history-btn {
  font-size: 12px;
  padding: 2px 10px;
}
.zws-history-empty {
  padding: 32px;
  text-align: center;
  color: var(--zws-muted);
}

/* 对话框内容区（按钮沿用 ztoolkit 原生样式） */
.zws-fluent-dialog {
  padding: 4px 2px;
}
.zws-fluent-dialog .zws-dialog-title {
  margin: 0 0 8px;
  font-size: 15px;
  font-weight: 600;
}
.zws-fluent-dialog .zws-dialog-body {
  margin: 0;
  color: CanvasText;
}
.zws-fluent-dialog .zws-dialog-hint {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  color: var(--zws-muted);
}
.zws-fluent-dialog .zws-dialog-list {
  margin: 8px 0 0;
  padding: 0 0 0 18px;
  max-height: 180px;
  overflow-y: auto;
  color: CanvasText;
}
.zws-fluent-dialog .zws-dialog-list li {
  margin: 4px 0;
}
.zws-fluent-dialog .zws-dialog-list .zws-dialog-more {
  color: var(--zws-muted);
}
.zws-fluent-dialog .zws-checkbox-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  color: CanvasText;
  cursor: pointer;
  user-select: none;
}
.zws-prefs-root [hidden], .zws-history-window [hidden] { display: none !important; }
.zws-tab-bar { flex-wrap: wrap; }
.zws-setup {
  margin-bottom: 20px;
  padding: 16px 18px;
  background: color-mix(in srgb, AccentColor 8%, Canvas);
  border: 1px solid var(--zws-border);
  border-radius: 9px;
}
.zws-section-heading, .zws-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}
.zws-section-heading { justify-content: space-between; }
.zws-section-heading .zws-card-title { margin: 0; }
.zws-action {
  font: inherit;
  padding: 5px 11px;
  border-radius: 5px;
  cursor: pointer;
}
.zws-action:disabled { cursor: default; }
.zws-connection-status { color: var(--zws-muted); }
.zws-connection-status[data-setup-state="missing"] { color: var(--zws-warn); }
#zws-craft-folder-choices { max-width: 100%; min-width: 12em; }
#zws-auto-scope, #zws-reminder-options { margin-block-start: 12px; }
.zws-history-window { padding: 20px; }
.zws-history-intro { position: relative; padding: 0 0 14px; border-bottom: 1px solid var(--zws-border); }
.zws-history-intro h1 { font-size: 22px; margin: 0; }
.zws-history-intro p { color: var(--zws-muted); margin: 5px 0 12px; }
.zws-history-window .zws-history-toolbar { padding-inline: 0; }
.zws-record-list { display: grid; gap: 10px; }
.zws-sync-record {
  border: 1px solid var(--zws-border);
  border-radius: 8px;
  padding: 12px 14px;
  min-width: 0;
}
.zws-sync-record header { margin-bottom: 8px; }
.zws-sync-record h2 { font-size: 14px; font-weight: 650; margin: 0; overflow-wrap: anywhere; }
.zws-sync-record small { color: var(--zws-muted); }
.zws-target-row {
  border-top: 1px solid var(--zws-border);
  padding: 8px 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: 4px 10px;
}
.zws-target-heading { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; }
.zws-tag {
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid var(--zws-border);
  color: var(--zws-muted);
  font-size: 11px;
}
.zws-tag[data-outcome="success"] { color: var(--zws-ok); }
.zws-tag[data-outcome="failed"] { color: var(--zws-err); }
.zws-tag[data-outcome="unknown"] { color: var(--zws-warn); }
.zws-target-detail { grid-column: 1 / -1; margin: 0; overflow-wrap: anywhere; color: var(--zws-muted); }
.zws-record-details { color: var(--zws-muted); font-size: 12px; overflow-wrap: anywhere; }
.zws-record-details summary { cursor: pointer; }
.zws-record-details p { margin: 4px 0; }
@media (max-width: 460px) {
  .zws-history-window { padding: 10px; }
  .zws-target-row { grid-template-columns: minmax(0, 1fr); }
}
/* Settings cards and index workbench use the same surfaces in each tab. */
.zws-prefs-root {
  --zws-brand: light-dark(#493787, #d0baff);
  --zws-brand-on: light-dark(#ffffff, #241837);
  --zws-surface: light-dark(#fcfbfe, #272530);
  --zws-inset: light-dark(#f2eff8, #34303e);
  --zws-accent: light-dark(#ece5fc, #3b3051);
  --zws-soft-border: color-mix(in srgb, var(--zws-brand) 20%, var(--zws-surface));
  max-width: 1160px;
}
.zws-tab-bar {
  flex-wrap: wrap;
  gap: 4px;
  padding: 0 0 8px;
  width: 100%;
  border-bottom: 1px solid var(--zws-soft-border);
}
.zws-tab {
  min-height: 34px;
  padding: 6px 11px;
  border: 0;
  border-radius: 7px;
  background: transparent;
}
.zws-tab:hover { background: var(--zws-inset); }
.zws-tab.active {
  color: var(--zws-brand);
  background: var(--zws-accent);
  font-weight: 650;
}
.zws-tab-panel { gap: 14px; }
.zws-prefs-root .zws-card,
.zws-prefs-root .zws-tab-panel > .zws-card + .zws-card {
  margin: 0;
  padding: 16px 18px;
  background: var(--zws-surface);
  border: 1px solid var(--zws-soft-border);
  border-radius: 12px;
}
.zws-prefs-root .zws-connection-intro {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px 18px;
  margin: 0;
  padding: 0 0 4px;
  border: 0;
  background: transparent;
}
.zws-connection-intro > div:first-child { flex: 1 1 270px; min-width: 0; }
.zws-connection-intro .zws-card-title { margin: 0; font-size: 17px; }
.zws-connection-intro .zws-help-text { margin: 4px 0 0; }
.zws-settings-columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  gap: 14px;
}
.zws-settings-columns > * { min-width: 0; }
.zws-connection-card .zws-section-heading { gap: 4px 10px; }
.zws-connection-card .zws-card-title { font-size: 17px; line-height: 1.3; }
.zws-connection-card .zws-connection-status {
  padding: 2px 8px;
  border-radius: 16px;
  background: var(--zws-inset);
  font-size: 11px;
}
.zws-connection-card[data-service="wps"] .zws-card-title { color: light-dark(#a8442f, #ffab94); }
.zws-connection-card[data-service="craft"] .zws-card-title { color: var(--zws-brand); }
.zws-connection-card checkbox { max-width: 100%; }
.zws-connection-card .zws-form-row,
.zws-automation-columns .zws-form-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
}
.zws-connection-card .zws-label,
.zws-automation-columns .zws-label { min-width: 0; max-width: none; }
.zws-connection-card .zws-form-row + .zws-help-text,
.zws-automation-columns .zws-form-row + .zws-help-text { margin-inline-start: 0; }
.zws-connection-card .zws-input,
.zws-connection-card .zws-textarea,
.zws-export-field .zws-input { width: 100%; min-width: 0; }
.zws-connection-card .zws-help-text { margin-block: 4px 10px; overflow-wrap: anywhere; }
.zws-connection-card .zws-mcp-test-row { margin-block: 10px 0; }
.zws-connection-links {
  border-top: 1px solid var(--zws-soft-border);
  padding-top: 10px;
}
.zws-connection-extra > summary {
  cursor: pointer;
  font-weight: 600;
  padding-block: 4px;
}
.zws-connection-extra > :not(summary) { margin-block-start: 6px; }
.zws-export-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px 14px;
}
.zws-export-field { display: grid; gap: 4px; min-width: 0; }
.zws-export-field > label { color: var(--zws-muted); }
#zws-markdown-test-result:empty { display: none; }
@container (min-width: 740px) {
  .zws-settings-columns, .zws-export-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .zws-library-columns { grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); }
}
.zws-prefs-root :is(.zws-tab, .zws-action, .zws-view-btn):focus-visible {
  outline: 2px solid var(--zws-brand);
  outline-offset: -2px;
}
.zws-action, .zws-index-field-actions button {
  font: inherit;
  color: CanvasText;
  background: Canvas;
  border: 1px solid var(--zws-soft-border);
  border-radius: 6px;
  min-height: 27px;
}
.zws-action:hover:not(:disabled), .zws-index-field-actions button:hover:not(:disabled) {
  border-color: Highlight;
}
.zws-action:disabled, .zws-index-field-actions button:disabled { opacity: .5; }
.zws-prefs-root .zws-primary {
  background: var(--zws-brand);
  border-color: var(--zws-brand);
  color: var(--zws-brand-on);
  font-weight: 650;
}
.zws-action-group { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
.zws-prefs-root .zws-index-hero {
  display: flex;
  align-items: start;
  justify-content: space-between;
  gap: 14px;
  padding: 4px 0 7px;
  border: 0;
  background: transparent;
}
.zws-index-hero h2 { margin: 0 0 5px; font-size: 20px; line-height: 1.25; }
.zws-index-hero p { color: var(--zws-muted); max-width: 52ch; margin: 0; }
.zws-index-badge {
  flex: none;
  margin: 0;
  font-size: 11px;
  border: 1px solid var(--zws-soft-border);
  border-radius: 20px;
  background: Canvas;
  padding: 3px 8px;
  color: var(--zws-muted);
}
.zws-library-columns > .zws-library-step {
  padding: 12px;
  margin: 0;
  border: 1px solid var(--zws-soft-border);
  border-radius: 8px;
  background: var(--zws-surface);
}
.zws-library-columns .zws-library-mapping { grid-template-columns: minmax(0, 1fr); }
.zws-library-columns :is(select, input) { min-width: 0; max-width: 100%; }
.zws-index-badge[data-state="success"], #zws-index-status[data-state="success"] { color: var(--zws-ok); }
.zws-index-workspace-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; }
.zws-index-workspace-head h3 { margin: 0; }
.zws-index-names { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 10px; }
.zws-index-names label, .zws-index-destination { display: grid; gap: 4px; font-weight: 550; }
.zws-index-fields { border: 1px solid var(--zws-soft-border); border-radius: 8px; overflow: hidden; background: Canvas; }
.zws-index-field {
  display: grid;
  grid-template-columns: minmax(95px, 1fr) minmax(75px, 1.4fr) 86px;
  align-items: center;
  gap: 7px;
  padding: 4px 8px;
}
.zws-index-field-head { font-size: 11px; color: var(--zws-muted); background: var(--zws-inset); padding-block: 7px; }
.zws-index-field + .zws-index-field { border-top: 1px solid var(--zws-soft-border); }
.zws-index-field .zws-input { min-width: 0; }
.zws-index-source { overflow-wrap: anywhere; line-height: 1.25; }
.zws-index-field-actions { display: flex; justify-content: end; gap: 3px; }
.zws-index-field-actions button { width: 25px; padding: 2px; }
.zws-index-select {
  font: inherit;
  max-width: 100%;
  color: CanvasText;
  background: Canvas;
  border: 1px solid var(--zws-soft-border);
  padding: 4px 6px;
  border-radius: 6px;
}
#zws-index-add { margin: 6px 8px 8px; }
/* A native select sizes to its longest option unless its grid track is bounded. */
.zws-index-destination { min-inline-size: 0; grid-template-columns: minmax(0, 1fr); }
.zws-index-destination .zws-action-group { flex-wrap: nowrap; min-inline-size: 0; }
#zws-index-target { flex: 1 1 0; inline-size: 0; min-inline-size: 0; font-weight: 400; }
#zws-index-load { flex: none; }
.zws-index-preview-block h4 { margin: 0 0 6px; font-size: 12px; }
.zws-index-preview {
  overflow-x: auto;
  border: 1px solid var(--zws-soft-border);
  border-radius: 7px;
  background: Canvas;
}
.zws-index-preview table { min-width: 100%; border-collapse: collapse; font-size: 11px; }
.zws-index-preview td, .zws-index-preview th {
  text-align: start;
  white-space: nowrap;
  border-inline-end: 1px solid var(--zws-soft-border);
  padding: 6px 8px;
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.zws-index-preview th { background: var(--zws-inset); font-weight: 600; }
.zws-index-publish {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: end;
  gap: 6px 10px;
  padding-top: 10px;
  border-top: 1px solid var(--zws-soft-border);
}
#zws-index-status, #zws-index-hint { margin: 0; grid-column: 1 / -1; font-size: 12px; }
#zws-index-status:empty, #zws-index-hint:empty { display: none; }
#zws-index-status[data-state="error"] { color: var(--zws-err); }
@container (max-width: 470px) {
  .zws-prefs-root .zws-card,
  .zws-prefs-root .zws-tab-panel > .zws-card + .zws-card { padding: 12px; }
  .zws-prefs-root .zws-index-hero { flex-wrap: wrap; padding: 4px 0; }
  .zws-prefs-root .zws-template-panel { padding: 0; }
  .zws-index-publish, .zws-index-names { grid-template-columns: minmax(0, 1fr); }
  .zws-index-field { grid-template-columns: minmax(68px, 1fr) minmax(0, 1.4fr) auto; }
}

/* Keep the host's pane limit for Zotero and the other plugins. */
#prefs-content > .pane-container:has(> groupbox > .zws-prefs-root) { max-width: 1200px; }
.zws-prefs-root .zws-template-panel {
  container-type: inline-size;
  --template-line: var(--zws-soft-border);
  --template-paper: light-dark(#fffdf8, #202825);
  --template-ink: light-dark(#20312a, #e2ebe5);
  --template-accent: var(--zws-brand);
  --template-control: var(--zws-inset);
  padding: 0;
  border: 0;
  background: transparent;
}
.zws-template-panel h3, .zws-template-panel p { margin: 0; }
.zws-template-panel h3 { font-size: 13px; font-weight: 650; }
.zws-template-header, .zws-template-context, .zws-template-commands,
.zws-template-footer {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.zws-template-header {
  justify-content: space-between;
  min-height: 48px;
  padding-block: 0 14px;
}
.zws-template-context { min-width: 0; }
.zws-template-commands { gap: 6px; }
#zws-template-source-label {
  color: var(--zws-muted);
  font-size: 12px;
  overflow-wrap: anywhere;
}
#zws-template-status { font-weight: 600; color: var(--template-accent); }
#zws-template-target {
  padding: 3px;
  gap: 2px;
  border: 1px solid var(--template-line);
  border-radius: 9px;
  background: var(--template-control);
}
#zws-template-target button {
  appearance: none;
  min-width: 54px;
  padding: 5px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  box-shadow: none;
}
#zws-template-target button.active {
  background: var(--template-paper);
  color: var(--template-accent);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--template-ink) 16%, transparent);
}
.zws-template-panel .zws-template-edit-toggle {
  padding: 5px 11px;
  min-height: 30px;
  background: var(--template-control);
  border-color: var(--template-line);
  color: var(--template-accent);
  font-weight: 600;
}
.zws-template-panel .zws-template-edit-toggle[aria-expanded="true"] {
  background: var(--template-paper);
  border-color: var(--template-accent);
}
.zws-template-board {
  display: grid;
  grid-template-areas: "rail" "preview";
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}
.zws-template-rail { grid-area: rail; min-width: 0; }
.zws-template-preview { grid-area: preview; min-width: 0; }
.zws-template-edit-columns { display: grid; gap: 14px; }
.zws-template-controls {
  padding: 14px;
  background: var(--template-paper);
  border: 1px solid var(--template-line);
  border-radius: 10px;
}
.zws-template-edit-group { min-width: 0; }
.zws-template-edit-group + .zws-template-edit-group {
  border-top: 1px solid var(--template-line);
  padding-top: 13px;
}
.zws-template-controls select {
  font: inherit;
  color: CanvasText;
  background: Canvas;
  border: 1px solid var(--template-line);
  border-radius: 5px;
  padding: 4px 6px;
}
.zws-template-sections { list-style: none; padding: 0; margin: 9px 0 0; display: grid; gap: 5px; }
.zws-template-sections li {
  min-height: 34px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  gap: 3px;
  align-items: center;
  border-bottom: 1px solid var(--template-line);
  padding: 3px 0 6px;
}
.zws-template-panel label { display: flex; align-items: center; gap: 6px; min-width: 0; }
.zws-template-panel input[type="checkbox"] { margin: 0; flex: none; }
.zws-template-move, .zws-template-link {
  color: inherit; font: inherit; background: transparent; border: 1px solid transparent; border-radius: 4px;
}
.zws-template-move { inline-size: 25px; block-size: 26px; font-size: 14px; }
.zws-template-move:enabled:hover, .zws-template-link:hover { background: color-mix(in srgb, CanvasText 8%, transparent); }
.zws-template-move:disabled { opacity: .30; }
.zws-template-link { padding: 3px 5px; text-decoration: underline; text-underline-offset: 2px; }
.zws-template-metadata { display: flex; flex-wrap: wrap; gap: 12px; padding: 12px 0 4px; }
.zws-template-presets { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 14px; }
.zws-template-panel .zws-template-presets .zws-action { padding: 3px 6px; font-size: 12px; }
.zws-template-section-style { grid-column: 1 / -1; padding: 0 4px 5px 16px; }
.zws-template-section-style select { max-width: 100%; }
.zws-template-inspector {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
  color: var(--zws-muted);
  font-size: 12px;
}
.zws-template-inspector p:empty { display: none; }
.zws-template-preview-actions { display: flex; flex-wrap: wrap; gap: 3px; }
.zws-template-route button { padding-inline: 0; }
.zws-template-route-hint { display: inline-block; padding-inline-start: 5px; }
.zws-template-outline {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
  margin-bottom: 6px;
  font-size: 12px;
}
.zws-template-outline > span { color: var(--template-accent); font-weight: 700; }
.zws-template-outline ol { display: flex; flex-wrap: wrap; gap: 3px 6px; list-style: none; margin: 0; padding: 0; }
.zws-template-outline button { text-align: start; text-decoration: none; padding: 3px 5px; overflow-wrap: anywhere; }
.zws-template-outline button:hover { color: var(--template-accent); }
.zws-template-preview .zws-render-view {
  width: 100%;
  min-height: 230px;
  max-height: none;
  overflow: visible;
  overflow-wrap: anywhere;
  padding: clamp(17px, 4.4cqi, 50px);
  border: 1px solid var(--template-line);
  border-radius: 12px;
  color: var(--template-ink);
  background: var(--template-paper);
  box-shadow: 0 10px 32px color-mix(in srgb, var(--template-ink) 6%, transparent);
  font-size: 15px;
  line-height: 1.76;
  scroll-margin-block-start: 18px;
}
#zws-template-preview-content, #zws-template-properties {
  max-inline-size: 73ch;
  margin-inline: auto;
}
#zws-template-preview-content .rv-hl { color: #23352b; }
#zws-template-preview-content :is(h1, h2) { letter-spacing: -.018em; }
#zws-template-preview-content hr.rv-hr { border: 0; border-top: 1px solid var(--template-line); margin-block: 1.7em; }
#zws-template-preview-content h2 { scroll-margin-block-start: 14px; }
#zws-template-preview-content h2:focus-visible { outline: 2px solid AccentColor; }
#zws-template-preview-content h1.rv-h { font-size: clamp(22px, 3.2cqi, 36px); line-height: 1.25; margin: 0 0 .55em; }
#zws-template-preview-content h2.rv-h { font-size: 1.22em; margin-block: 1.2em .45em; }
#zws-template-preview-content h3.rv-h { font-size: 1.07em; margin-block: .9em .3em; }
#zws-template-preview-content .rv-p { margin-block: .45em; }
#zws-template-preview-content img { max-inline-size: 100%; block-size: auto; }
#zws-template-preview-content :is(pre, table) { max-inline-size: 100%; }
#zws-template-preview-content > .zws-craft-reading-section {
  display: grid;
  gap: 9px;
  min-width: 0;
}
#zws-template-preview-content > .zws-craft-reading-section + .zws-craft-reading-section {
  margin-top: 1.5em;
}
#zws-template-preview-content > hr { margin-block: 1em !important; }
#zws-template-preview-content .zws-craft-reading-section > :is(h3, h4, h5, h6):not(:first-child) {
  padding-top: 0.35em;
}
.zws-template-footer { justify-content: flex-end; margin-top: 12px; }
.zws-template-panel .zws-template-save:enabled {
  background: var(--template-accent); color: var(--template-paper); border-color: transparent; padding: 5px 11px;
}
#zws-template-styles { margin-top: 12px; display: grid; gap: 7px; }
#zws-template-styles label { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); }
#zws-template-styles select { min-width: 0; width: 100%; }
#zws-template-properties { border-bottom: 1px solid var(--template-line); padding-bottom: 8px; margin-bottom: 12px; }
#zws-template-properties h3 {
  margin-bottom: 4px;
  font-size: 1.55em;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
#zws-template-properties small { color: var(--zws-muted); }
#zws-template-properties dl { display: grid; grid-template-columns: minmax(65px, 1fr) minmax(0, 2fr); gap: 4px 8px; margin: 8px 0; }
#zws-template-properties dt { color: var(--zws-muted); }
#zws-template-properties dd { margin: 0; overflow-wrap: anywhere; }
#zws-template-target [data-dirty]::after {
  content: " •";
  color: AccentColor;
}
#zws-template-markup {
  margin: 0;
  font: 12px/1.5 ui-monospace, monospace;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.zws-paper-preview { margin-top: 12px; overflow-wrap: anywhere; }
.zws-paper-preview img { display: block; max-inline-size: 100%; block-size: auto; }
.zws-template-panel [hidden], .zws-library-mapping[hidden] { display: none !important; }
@container (min-width: 820px) {
  .zws-template-board {
    grid-template-areas: "preview rail";
    grid-template-columns: minmax(0, 1fr) minmax(216px, 28%);
    column-gap: clamp(16px, 3cqi, 34px);
  }
  .zws-template-rail:not(:has(.zws-template-controls:not([hidden]))) { position: sticky; top: 14px; }
  .zws-template-outline {
    display: block;
    margin: 4px 0 14px;
    padding-inline-start: 13px;
    border-inline-start: 1px solid var(--template-line);
  }
  .zws-template-outline ol { display: grid; margin-top: 5px; }
  .zws-template-outline button { width: 100%; padding: 5px 0; }
  .zws-template-inspector { align-items: start; flex-direction: column; padding-inline-start: 13px; }
}
@container (min-width: 570px) and (max-width: 819px) {
  .zws-template-edit-columns { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .zws-template-edit-group + .zws-template-edit-group {
    border-top: 0;
    border-inline-start: 1px solid var(--template-line);
    padding: 0;
    padding-inline-start: 13px;
  }
}
.zws-template-rail:has(.zws-template-controls:not([hidden])) .zws-template-outline { display: none; }
.zws-template-controls:not([hidden]) { margin-top: 10px; }
.zws-template-preview-actions:empty { display: none; }
`;

/**
 * ztoolkit.Dialog 打开的是 about:blank 独立文档，设置页注入的样式到不了这里。
 * loadCallback 是 ztoolkit 在窗口 DOM 装配完成后调用的扩展点，届时再注入。
 */
export function applyNativeDialogStyles(dialog: any, dialogData: any): void {
  dialogData.loadCallback = () => {
    const doc = dialog?.window?.document;
    if (doc) injectNativeStyles(doc);
  };
}

/** 把原生样式注入设置页（XUL 文档没有 head，挂到 documentElement）。 */
export function injectNativeStyles(doc: Document): void {
  if (doc.getElementById("zws-native-styles")) return;
  const style = doc.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "style",
  ) as HTMLStyleElement;
  style.id = "zws-native-styles";
  style.textContent = ZOTERO_NATIVE_CSS;
  (doc.documentElement || doc).appendChild(style);
}
