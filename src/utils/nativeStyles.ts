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
  max-width: 720px;
  margin: 0 auto;
  padding: 4px 16px 32px;
  container-type: inline-size;
}
.zws-prefs-root [aria-describedby="zws-pref-save-scope"] {
  padding: 0 0 12px;
  border-bottom: 1px solid var(--zws-border);
}
#zws-pref-save-scope {
  display: block;
  margin-top: 8px;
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
  display: flex;
  align-items: baseline;
  gap: 12px;
  margin-bottom: 14px;
}
.zws-subtitle {
  flex: 1;
  min-width: 0;
  margin: 0;
  color: var(--zws-muted);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.zws-version {
  flex: none;
  color: var(--zws-muted);
  font-size: 12px;
  white-space: nowrap;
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
.zws-history-btn-danger {
  color: var(--zws-err);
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
.zws-history-banner {
  padding: 8px 16px;
  font-size: 12px;
  color: var(--zws-muted);
  border-bottom: 1px solid var(--zws-border);
}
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
.zws-history-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.zws-history-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: Canvas;
  color: var(--zws-muted);
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  padding: 8px 12px;
  border-bottom: 1px solid var(--zws-border-strong);
}
.zws-history-table th:nth-child(6) {
  width: 76px;
  white-space: nowrap;
}
.zws-history-table tbody tr:hover {
  background: color-mix(in srgb, Highlight 8%, Canvas);
}
.zws-history-cell {
  padding: 8px 12px;
  border-bottom: 1px solid var(--zws-border);
  vertical-align: middle;
}
.zws-history-title {
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.zws-history-mono {
  font-family: var(--zws-mono);
  color: var(--zws-muted);
  white-space: nowrap;
}
.zws-history-ids {
  max-width: 190px;
  white-space: normal;
  word-break: break-all;
  line-height: 18px;
}
.zws-history-ids .zws-history-link,
.zws-history-ids .zws-history-secondary {
  white-space: nowrap;
}
.zws-history-error {
  color: var(--zws-err);
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.zws-history-status {
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  color: var(--zws-muted);
}
.zws-history-status.zws-status-success { color: var(--zws-ok); }
.zws-history-status.zws-status-error { color: var(--zws-err); }
.zws-history-status.zws-status-pending { color: var(--zws-warn); }
.zws-history-actions {
  white-space: nowrap;
  display: flex;
  gap: 6px;
}
.zws-history-link {
  background: none;
  border: 0;
  padding: 0;
  margin: 0;
  font: inherit;
  font-size: 12px;
  color: LinkText;
  cursor: pointer;
  text-align: left;
}
.zws-history-link:hover {
  text-decoration: underline;
}
.zws-history-secondary {
  font-size: 12px;
  color: var(--zws-muted);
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
