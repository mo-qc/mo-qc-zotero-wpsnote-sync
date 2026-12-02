/**
 * WinUI 3 / Fluent 2 风格样式表（插件 UI 唯一真源）。
 *
 * 为什么是 TS 常量而不是 .css 文件：
 * - 设置页是 chrome:// XUL 文档，可以加载外部样式表；
 * - ztoolkit.Dialog 打开的是 about:blank 独立窗口，历史记录窗口与
 *   冲突/删除对话框都跑在里面，chrome:// 外链不可靠；
 * - 因此统一把同一份 CSS 字符串注入设置页、内联进动态窗口，
 *   既避免样式分叉，也不引入运行时文件 IO。
 *
 * 规范依据（Microsoft Learn, Windows 11 / WinUI 3）：
 * - 圆角：ControlCornerRadius 4px、OverlayCornerRadius 8px
 * - 字体：Segoe UI Variable，12/16、14/20、18/24、20/28，字重 400/600
 * - 控件高度 32px；强调色浅色 #005FB8 / 深色 #60CDFF
 * - 焦点态为 TextBox 底部 2px 强调色描边，而非外发光
 * - 用 1px 描边分层，静态卡片不使用阴影
 */

export const WINUI3_CSS = `
:root {
  --zws-primary: #005fb8;
  --zws-primary-hover: #0067c0;
  --zws-primary-pressed: #003e92;
  --zws-primary-subtle: #eff6fc;
  --zws-primary-ring: rgba(0, 95, 184, 0.18);
  --zws-on-accent: #ffffff;

  --zws-bg: #ffffff;
  --zws-page-bg: #f9f9f9;
  --zws-surface: #f3f3f3;
  --zws-surface-hover: #ebebeb;
  --zws-border: #e5e5e5;
  --zws-border-strong: #d0d0d0;

  --zws-text: #1b1b1b;
  --zws-text-secondary: #616161;
  --zws-text-muted: #8a8a8a;
  --zws-text-disabled: #a0a0a0;
  --zws-text-placeholder: #a0a0a0;

  --zws-success: #0f7b0f;
  --zws-success-subtle: #dff6dd;
  --zws-success-text: #0f7b0f;
  --zws-warning: #9d5d00;
  --zws-warning-subtle: #fff4ce;
  --zws-warning-text: #9d5d00;
  --zws-error: #c42b1c;
  --zws-error-subtle: #fde7e9;
  --zws-error-text: #c42b1c;

  --zws-radius-sm: 4px;
  --zws-radius-md: 4px;
  --zws-radius-lg: 8px;
  --zws-shadow-sm: none;
  --zws-shadow-overlay: 0 8px 24px rgba(0, 0, 0, 0.14);
  --zws-control-h: 32px;
  --zws-gap-xs: 4px;
  --zws-gap-sm: 8px;
  --zws-gap-md: 16px;
  --zws-gap-lg: 24px;

  --zws-font: "Segoe UI Variable Text", "Segoe UI Variable", "Segoe UI",
    -apple-system, BlinkMacSystemFont, "Microsoft YaHei UI", "PingFang SC",
    sans-serif;
  --zws-font-mono: "Cascadia Code", "SF Mono", Monaco, Consolas,
    "PingFang SC", monospace;
}

@media (prefers-color-scheme: dark) {
  :root {
    --zws-primary: #60cdff;
    --zws-primary-hover: #99ebff;
    --zws-primary-pressed: #3b9fd8;
    --zws-primary-subtle: rgba(96, 205, 255, 0.12);
    --zws-primary-ring: rgba(96, 205, 255, 0.2);
    --zws-on-accent: #003145;

    --zws-bg: #2b2b2b;
    --zws-page-bg: #202020;
    --zws-surface: #2d2d2d;
    --zws-surface-hover: #353535;
    --zws-border: #3d3d3d;
    --zws-border-strong: #4a4a4a;

    --zws-text: #ffffff;
    --zws-text-secondary: #c5c5c5;
    --zws-text-muted: #9a9a9a;
    --zws-text-disabled: #7a7a7a;
    --zws-text-placeholder: #7a7a7a;

    --zws-success: #6ccb5f;
    --zws-success-subtle: #1e2a1c;
    --zws-success-text: #6ccb5f;
    --zws-warning: #fce100;
    --zws-warning-subtle: #2b271a;
    --zws-warning-text: #fce100;
    --zws-error: #ff99a4;
    --zws-error-subtle: #2b1d1f;
    --zws-error-text: #ff99a4;
  }
}

.zws-prefs-root,
.zws-history-window,
.zws-fluent-dialog {
  font-family: var(--zws-font);
  font-size: 14px;
  line-height: 20px;
  color: var(--zws-text);
}

.zws-prefs-root *,
.zws-history-window *,
.zws-fluent-dialog * {
  box-sizing: border-box;
}

/* 设置页容器：外层已由 Zotero 渲染 pane 大标题，这里只留一行副标题 */
.zws-prefs-root {
  box-sizing: border-box;
  width: 100%;
  max-width: 720px;
  margin: 0 auto;
  padding: 4px 24px 32px;
}
.zws-prefs-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 16px;
}
.zws-prefs-header svg {
  flex: none;
}
.zws-subtitle {
  flex: 1;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  line-height: 16px;
  color: var(--zws-text-secondary);
}
.zws-version {
  flex: none;
  margin-left: auto;
  font-size: 12px;
  line-height: 16px;
  color: var(--zws-text-muted);
  text-align: right;
  white-space: nowrap;
}

/* NavigationView（Top）：选中项 3px 强调色指示条 */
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
  border-bottom: 3px solid transparent;
  border-radius: 0;
  min-height: 36px;
  padding: 8px 14px;
  font-family: var(--zws-font);
  font-size: 14px;
  line-height: 20px;
  font-weight: 400;
  color: var(--zws-text-secondary);
  cursor: pointer;
}
.zws-tab:hover {
  color: var(--zws-text);
  background: var(--zws-surface);
}
.zws-tab.active {
  color: var(--zws-text);
  font-weight: 600;
  border-bottom-color: var(--zws-primary);
}
.zws-tab:focus-visible {
  outline: 2px solid var(--zws-primary);
  outline-offset: -2px;
}
.zws-tab-panel {
  display: none;
  flex-direction: column;
  gap: 8px;
}
.zws-tab-panel.active {
  display: flex;
}

/* SettingsCard：4px 圆角、1px 描边、无阴影、卡片间距 4px */
.zws-card {
  background: var(--zws-bg);
  border: 1px solid var(--zws-border);
  border-radius: var(--zws-radius-md);
  box-shadow: var(--zws-shadow-sm);
  padding: var(--zws-gap-md);
  margin-bottom: 0;
}
.zws-card:last-child {
  margin-bottom: 0;
}
.zws-card-title {
  margin: 0 0 12px 0;
  padding: 0;
  border: none;
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
  color: var(--zws-text);
}
.zws-card > * + * {
  margin-top: 12px;
}
.zws-card > .zws-card-title + * {
  margin-top: 0;
}

/* 表单行 */
.zws-form-row {
  display: flex;
  align-items: center;
  gap: var(--zws-gap-md);
}
.zws-form-row.zws-top {
  align-items: flex-start;
}
.zws-form-row.zws-top .zws-label {
  padding-top: 7px;
}
.zws-label {
  min-width: 120px;
  max-width: 120px;
  flex: none;
  font-size: 14px;
  line-height: 20px;
  font-weight: 400;
  color: var(--zws-text-secondary);
}
.zws-field {
  flex: 1;
  min-width: 0;
}
.zws-help-text {
  margin-top: var(--zws-gap-xs);
  font-size: 12px;
  line-height: 16px;
  color: var(--zws-text-muted);
}
.zws-form-row + .zws-help-text {
  margin-top: var(--zws-gap-sm);
  margin-left: calc(120px + var(--zws-gap-md));
}
.zws-check-group + .zws-help-text {
  margin-top: var(--zws-gap-sm);
  margin-left: 0;
}

/* TextBox / TextArea / ComboBox：焦点仅下边框 2px 强调色 */
.zws-input,
.zws-textinput,
.zws-textarea,
.zws-select,
.zws-menulist {
  flex: 1;
  min-width: 0;
  font-family: var(--zws-font);
  font-size: 14px;
  line-height: 20px;
  color: var(--zws-text);
  background: var(--zws-bg);
  border: 1px solid var(--zws-border-strong);
  border-radius: var(--zws-radius-sm);
  padding: 5px 10px;
  min-height: var(--zws-control-h);
  outline: none;
  transition: border-color 0.12s, background 0.12s;
}
.zws-input:hover,
.zws-textinput:hover,
.zws-textarea:hover,
.zws-select:hover,
.zws-menulist:hover {
  border-color: var(--zws-text-muted);
}
.zws-input:focus,
.zws-textinput:focus,
.zws-textarea:focus,
.zws-select:focus {
  border-color: var(--zws-border-strong);
  border-bottom: 2px solid var(--zws-primary);
  padding-bottom: 4px;
}
.zws-textarea {
  width: 100%;
  resize: vertical;
}
.zws-input[type="number"] {
  max-width: 140px;
}
.zws-input::placeholder,
.zws-textarea::placeholder {
  color: var(--zws-text-placeholder);
}
.zws-mono {
  font-family: var(--zws-font-mono);
}

/* ToggleSwitch：纯 CSS 重绘 checkbox，保留 DOM 与 preference 绑定 */
.zws-checkbox-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--zws-gap-sm) var(--zws-gap-lg);
}
.zws-check-group,
.zws-checkbox-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.zws-checkbox-row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
  line-height: 20px;
  color: var(--zws-text);
  cursor: pointer;
  user-select: none;
}
.zws-checkbox-row input[type="checkbox"] {
  appearance: none;
  -moz-appearance: none;
  position: relative;
  width: 40px;
  height: 20px;
  margin: 0;
  flex: none;
  border-radius: 10px;
  background: var(--zws-surface);
  border: 1px solid var(--zws-border-strong);
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}
.zws-checkbox-row input[type="checkbox"]::after {
  content: "";
  position: absolute;
  top: 3px;
  left: 3px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--zws-text-secondary);
  transition: transform 0.15s, background 0.15s;
}
.zws-checkbox-row input[type="checkbox"]:checked {
  background: var(--zws-primary);
  border-color: var(--zws-primary);
}
.zws-checkbox-row input[type="checkbox"]:checked::after {
  transform: translateX(20px);
  background: var(--zws-on-accent);
}
.zws-checkbox-row input[type="checkbox"]:hover {
  border-color: var(--zws-text-muted);
}
.zws-checkbox-row input[type="checkbox"]:checked:hover {
  background: var(--zws-primary-hover);
  border-color: var(--zws-primary-hover);
}
.zws-checkbox-row input[type="checkbox"]:focus-visible {
  outline: 2px solid var(--zws-primary);
  outline-offset: 2px;
}
.zws-checkbox-row input[type="checkbox"]:disabled {
  opacity: 0.5;
  cursor: default;
}

/* Button / AccentButton：32px 高、4px 圆角 */
.zws-btn,
.zws-history-btn {
  font-family: var(--zws-font);
  font-size: 14px;
  line-height: 20px;
  font-weight: 400;
  min-height: var(--zws-control-h);
  padding: 5px 14px;
  color: var(--zws-text);
  background: var(--zws-bg);
  border: 1px solid var(--zws-border-strong);
  border-radius: var(--zws-radius-sm);
  cursor: pointer;
  transition: background 0.12s, border-color 0.12s;
}
.zws-btn:hover:not(:disabled),
.zws-history-btn:hover:not(:disabled) {
  background: var(--zws-surface-hover);
  border-color: var(--zws-text-muted);
}
.zws-btn:active:not(:disabled),
.zws-history-btn:active:not(:disabled) {
  background: var(--zws-surface);
}
.zws-btn:disabled,
.zws-history-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.zws-mcp-test-row > .zws-btn:first-child,
.zws-history-toolbar > .zws-history-btn-primary {
  color: var(--zws-on-accent);
  background: var(--zws-primary);
  border-color: var(--zws-primary);
  font-weight: 600;
}
.zws-mcp-test-row > .zws-btn:first-child:hover:not(:disabled),
.zws-history-toolbar > .zws-history-btn-primary:hover:not(:disabled) {
  background: var(--zws-primary-hover);
  border-color: var(--zws-primary-hover);
}
.zws-mcp-test-row > .zws-btn:first-child:active,
.zws-history-toolbar > .zws-history-btn-primary:active {
  background: var(--zws-primary-pressed);
}
.zws-mcp-test-row {
  display: flex;
  align-items: center;
  gap: var(--zws-gap-sm);
  margin-top: var(--zws-gap-sm);
  flex-wrap: wrap;
}

/* InfoBar：左侧色条 + 语义背景 */
.zws-mcp-status,
.zws-mcp-test-result {
  margin-top: var(--zws-gap-sm);
  padding: 9px 12px;
  border-left: 3px solid var(--zws-border-strong);
  border-radius: var(--zws-radius-sm);
  font-size: 12px;
  line-height: 16px;
  background: var(--zws-surface);
  color: var(--zws-text-secondary);
}
.zws-mcp-status.ok,
.zws-mcp-test-result.ok {
  background: var(--zws-success-subtle);
  color: var(--zws-success-text);
  border-left-color: var(--zws-success);
}
.zws-mcp-status.error,
.zws-mcp-test-result.error {
  background: var(--zws-error-subtle);
  color: var(--zws-error-text);
  border-left-color: var(--zws-error);
}
.zws-mcp-status.fallback {
  background: var(--zws-warning-subtle);
  color: var(--zws-warning-text);
  border-left-color: var(--zws-warning);
}
.zws-mcp-test-result.pending {
  background: var(--zws-surface);
  color: var(--zws-text-muted);
  border-left-color: var(--zws-border-strong);
}

/* CompactButton（模板变量 / 预设） */
.zws-var-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.zws-chip {
  font-family: var(--zws-font-mono);
  font-size: 12px;
  line-height: 16px;
  padding: 3px 10px;
  color: var(--zws-text-secondary);
  background: var(--zws-bg);
  border: 1px solid var(--zws-border);
  border-radius: var(--zws-radius-sm);
  cursor: pointer;
  transition: background 0.12s, color 0.12s, border-color 0.12s;
}
.zws-chip:hover {
  color: var(--zws-primary);
  border-color: var(--zws-primary);
  background: var(--zws-primary-subtle);
}
.zws-chip:active {
  background: var(--zws-surface);
}
.zws-preset-hint {
  font-family: var(--zws-font);
  font-size: 12px;
  line-height: 16px;
  color: var(--zws-text-secondary);
  align-self: center;
  margin-right: 2px;
}

/* 预览 / 语义渲染 */
.zws-preview,
.zws-render-view {
  background: var(--zws-bg);
  border: 1px solid var(--zws-border);
  border-radius: var(--zws-radius-sm);
  padding: 12px 14px;
  overflow: auto;
  font-size: 12px;
  line-height: 16px;
  color: var(--zws-text-secondary);
}
.zws-preview {
  font-family: var(--zws-font-mono);
  white-space: pre-wrap;
  max-height: 240px;
}
.zws-render-view {
  font-family: var(--zws-font);
  font-size: 14px;
  line-height: 22px;
  color: var(--zws-text);
  max-height: 360px;
  min-height: 120px;
}
.zws-preview-label {
  display: block;
  margin: 0;
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
  color: var(--zws-text);
}
.zws-preview-source {
  font-size: 12px;
  line-height: 16px;
  color: var(--zws-text-secondary);
  max-width: 260px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.zws-view-bar {
  display: flex;
  align-items: center;
  gap: var(--zws-gap-sm);
  margin: 0;
}
.zws-view-bar .zws-preview-label {
  margin: 0;
  flex: 1;
  white-space: nowrap;
}
.zws-preview-label + .zws-textarea,
.zws-preview-label + .zws-render-view,
.zws-view-bar + .zws-render-view,
.zws-view-bar + .zws-textarea {
  margin-top: 6px;
}

/* Segmented（源码 / 渲染预览切换） */
.zws-view-switch {
  display: flex;
  gap: 0;
  border: 1px solid var(--zws-border-strong);
  border-radius: var(--zws-radius-sm);
  overflow: hidden;
  flex: none;
}
.zws-view-btn {
  font-family: var(--zws-font);
  font-size: 12px;
  line-height: 16px;
  min-height: var(--zws-control-h);
  padding: 5px 12px;
  color: var(--zws-text-secondary);
  background: var(--zws-bg);
  border: none;
  cursor: pointer;
  flex: none;
}
.zws-view-btn + .zws-view-btn {
  border-left: 1px solid var(--zws-border);
}
.zws-view-btn:hover {
  background: var(--zws-surface-hover);
}
.zws-view-btn.active {
  color: var(--zws-primary);
  background: var(--zws-primary-subtle);
  font-weight: 600;
  box-shadow: inset 0 -2px 0 var(--zws-primary);
}

/* 语义渲染预览内部 */
.zws-render-view .rv-h {
  margin: 10px 0 6px 0;
  font-weight: 600;
  color: var(--zws-text);
}
.zws-render-view h1.rv-h {
  font-size: 18px;
  line-height: 24px;
}
.zws-render-view h2.rv-h {
  font-size: 16px;
  line-height: 22px;
}
.zws-render-view h3.rv-h,
.zws-render-view h4.rv-h,
.zws-render-view h5.rv-h,
.zws-render-view h6.rv-h {
  font-size: 14px;
  line-height: 20px;
}
.zws-render-view .rv-p {
  margin: 4px 0;
}
.zws-render-view .rv-li {
  position: relative;
}
.zws-render-view .rv-marker {
  position: absolute;
  left: 0;
  color: var(--zws-text-muted);
}
.zws-render-view .rv-quote {
  margin: 6px 0;
  padding: 4px 12px;
  border-left: 3px solid var(--zws-primary);
  color: var(--zws-text-secondary);
  background: var(--zws-surface);
}
.zws-render-view .rv-code {
  font-family: var(--zws-font-mono);
  font-size: 12px;
  background: var(--zws-surface);
  padding: 1px 5px;
  border-radius: var(--zws-radius-sm);
}
.zws-render-view .rv-a {
  color: var(--zws-primary);
}
.zws-render-view .rv-hl {
  display: flex;
  gap: var(--zws-gap-sm);
  border: 1px solid;
  border-radius: var(--zws-radius-sm);
  padding: 8px 10px;
  margin: 6px 0;
}
.zws-render-view .rv-hl-body {
  flex: 1;
  min-width: 0;
}
.zws-render-view .rv-hr {
  border: none;
  border-top: 1px solid var(--zws-border);
  margin: var(--zws-gap-sm) 0;
}
.zws-render-view .rv-table {
  border-collapse: collapse;
  margin: 6px 0;
}
.zws-render-view .rv-td {
  border: 1px solid var(--zws-border-strong);
  padding: 4px 8px;
}
.zws-render-view .rv-cols {
  display: flex;
  gap: var(--zws-gap-sm);
  margin: 6px 0;
}
.zws-render-view .rv-col {
  flex: 1;
  min-width: 0;
  padding: 6px;
  border: 1px solid var(--zws-border);
  border-radius: var(--zws-radius-sm);
}
.zws-render-view .rv-pre {
  font-family: var(--zws-font-mono);
  font-size: 12px;
  background: var(--zws-surface);
  padding: 8px 10px;
  border-radius: var(--zws-radius-sm);
  overflow: auto;
  white-space: pre-wrap;
}
.zws-render-view .rv-img,
.zws-render-view .rv-ainote,
.zws-render-empty {
  color: var(--zws-text-muted);
  font-size: 12px;
}
.zws-hidden {
  display: none !important;
}

/* 同步记录窗口（about:blank 独立窗口） */
.zws-history-window {
  min-height: 100%;
  background: var(--zws-page-bg);
}
.zws-history-banner {
  padding: 10px 16px;
  font-family: var(--zws-font);
  font-size: 12px;
  line-height: 16px;
  color: var(--zws-text-secondary);
  background: var(--zws-surface);
  border-bottom: 1px solid var(--zws-border);
  border-radius: var(--zws-radius-lg) var(--zws-radius-lg) 0 0;
}
.zws-history-toolbar {
  display: flex;
  align-items: center;
  gap: var(--zws-gap-sm);
  padding: 12px 16px;
  background: var(--zws-surface);
  border-bottom: 1px solid var(--zws-border);
  flex-wrap: wrap;
}
.zws-history-search {
  flex: 1;
  min-width: 140px;
  max-width: 260px;
  font-family: var(--zws-font);
  font-size: 14px;
  line-height: 20px;
  padding: 5px 10px;
  min-height: var(--zws-control-h);
  color: var(--zws-text);
  background: var(--zws-bg);
  border: 1px solid var(--zws-border-strong);
  border-radius: var(--zws-radius-sm);
  outline: none;
}
.zws-history-search:focus {
  border-bottom: 2px solid var(--zws-primary);
  padding-bottom: 4px;
}
.zws-history-search::placeholder {
  color: var(--zws-text-placeholder);
}
.zws-history-filter-group {
  display: flex;
  gap: 0;
  border: 1px solid var(--zws-border-strong);
  border-radius: var(--zws-radius-sm);
  overflow: hidden;
}
.zws-history-filter {
  font-family: var(--zws-font);
  font-size: 12px;
  line-height: 16px;
  min-height: var(--zws-control-h);
  padding: 5px 10px;
  border: none;
  border-left: 1px solid var(--zws-border);
  border-radius: 0;
  background: var(--zws-bg);
  color: var(--zws-text-secondary);
  cursor: pointer;
}
.zws-history-filter:first-child {
  border-left: none;
}
.zws-history-filter:hover {
  background: var(--zws-surface-hover);
}
.zws-history-filter.active {
  background: var(--zws-primary-subtle);
  border-radius: 0;
  color: var(--zws-primary);
  font-weight: 600;
  box-shadow: inset 0 -2px 0 var(--zws-primary);
}
.zws-history-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: 14px;
  line-height: 20px;
}
.zws-history-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--zws-surface);
  color: var(--zws-text-secondary);
  font-size: 12px;
  line-height: 16px;
  font-weight: 600;
  text-align: left;
  padding: 10px 12px;
  border-bottom: 1px solid var(--zws-border);
}
.zws-history-table th:nth-child(6) {
  width: 76px;
  white-space: nowrap;
}
.zws-history-table tbody tr:hover {
  background: var(--zws-surface-hover);
}
.zws-history-cell {
  padding: 10px 12px;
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
  font-family: var(--zws-font-mono);
  color: var(--zws-text-muted);
  white-space: nowrap;
}
/* 双目标 ID 列：允许换行并限制宽度，长 UUID 不能撑破表格 */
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
  color: var(--zws-error-text);
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.zws-history-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  font-size: 12px;
  line-height: 16px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: var(--zws-radius-sm);
  background: var(--zws-surface);
  color: var(--zws-text-secondary);
}
.zws-history-status.zws-status-success {
  background: var(--zws-success-subtle);
  color: var(--zws-success-text);
}
.zws-history-status.zws-status-error {
  background: var(--zws-error-subtle);
  color: var(--zws-error-text);
}
.zws-history-status.zws-status-pending {
  background: var(--zws-warning-subtle);
  color: var(--zws-warning-text);
}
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
  font-size: 11px;
  color: var(--zws-primary);
  cursor: pointer;
  text-align: left;
}
.zws-history-link:hover {
  text-decoration: underline;
}
.zws-history-secondary {
  font-size: 11px;
  color: var(--zws-text-secondary);
}
.zws-history-btn {
  font-size: 12px;
  line-height: 16px;
  padding: 4px 10px;
}
.zws-history-btn-danger {
  color: var(--zws-error-text);
}
.zws-history-btn-danger:hover:not(:disabled) {
  background: var(--zws-error-subtle);
  border-color: var(--zws-error);
}
.zws-history-empty {
  padding: 32px;
  text-align: center;
  color: var(--zws-text-muted);
  font-size: 14px;
}

/* ContentDialog 内容区（按钮沿用 Zotero 原生样式） */
.zws-fluent-dialog {
  padding: 4px 2px;
}
.zws-fluent-dialog .zws-dialog-title {
  margin: 0 0 8px 0;
  font-size: 20px;
  line-height: 28px;
  font-weight: 600;
  color: var(--zws-text);
}
.zws-fluent-dialog .zws-dialog-body {
  margin: 0;
  font-size: 14px;
  line-height: 20px;
  color: var(--zws-text-secondary);
}
.zws-fluent-dialog .zws-dialog-hint {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  line-height: 16px;
  color: var(--zws-text-muted);
}
.zws-fluent-dialog .zws-dialog-list {
  margin: 8px 0 0 0;
  padding: 0 0 0 18px;
  max-height: 180px;
  overflow-y: auto;
  font-size: 14px;
  line-height: 20px;
  color: var(--zws-text-secondary);
}
.zws-fluent-dialog .zws-dialog-list li {
  margin: 4px 0;
}
.zws-fluent-dialog .zws-dialog-list .zws-dialog-more {
  color: var(--zws-text-muted);
}
.zws-fluent-dialog .zws-checkbox-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 16px;
  font-size: 14px;
  line-height: 20px;
  color: var(--zws-text-secondary);
  cursor: pointer;
  user-select: none;
}
`;

/**
 * ztoolkit.Dialog 打开的是 about:blank 独立文档，设置页注入的样式到不了这里。
 * loadCallback 是 ztoolkit 在窗口 DOM 装配完成后调用的扩展点，届时再注入。
 */
export function applyFluentDialogStyles(dialog: any, dialogData: any): void {
  dialogData.loadCallback = () => {
    const doc = dialog?.window?.document;
    if (doc) injectFluentStyles(doc);
  };
}

/** 把 Fluent 样式注入设置页（XUL 文档没有 head，挂到 documentElement）。 */
export function injectFluentStyles(doc: Document): void {
  if (doc.getElementById("zws-fluent-styles")) return;
  const style = doc.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "style",
  ) as HTMLStyleElement;
  style.id = "zws-fluent-styles";
  style.textContent = WINUI3_CSS;
  (doc.documentElement || doc).appendChild(style);
}
