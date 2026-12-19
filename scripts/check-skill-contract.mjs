#!/usr/bin/env node
/* global console, process */
/**
 * 轻量契约检查：
 *   1. 源码里用到的 analysis-* / pref-prompt-* / menu-analysis-* 键
 *      在 zh-CN 与 en-US 的 ftl 里都存在
 *   2. 不再出现旧拆解链路的键（deconstruct-* / material-*），防止死文案回流
 *   3. 预置分析指令里的占位符只允许已支持的那几个
 */

import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];

function read(path) {
  return readFileSync(join(root, path), "utf8");
}

function ftlKeys(path) {
  const keys = new Set();
  for (const line of read(path).split("\n")) {
    const m = /^([a-z0-9-]+)\s*=/i.exec(line.trim());
    if (m) keys.add(m[1]);
  }
  return keys;
}

const zh = ftlKeys("addon/locale/zh-CN/addon.ftl");
const zhPrefs = ftlKeys("addon/locale/zh-CN/preferences.ftl");
const en = ftlKeys("addon/locale/en-US/addon.ftl");
const enPrefs = ftlKeys("addon/locale/en-US/preferences.ftl");

// 1) 收集源码里实际用到的键
const used = new Set();
function scan(dir) {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      scan(rel);
      continue;
    }
    if (!/\.(ts|tsx|xhtml)$/.test(entry.name)) continue;
    const text = read(rel);
    for (const m of text.matchAll(/getString\(\s*"([a-z0-9-]+)"/g)) {
      used.add(m[1]);
    }
    for (const m of text.matchAll(/data-l10n-id="([a-z0-9-]+)"/g)) {
      used.add(m[1]);
    }
  }
}
scan("src");
scan("addon/content");

const allowedPrefixes = [
  "analysis-",
  "pref-prompt-",
  "menu-analysis-",
  "pref-analysis",
  "pref-card-analysis",
];
for (const key of used) {
  if (!allowedPrefixes.some((p) => key.startsWith(p))) continue;
  for (const [name, set] of [
    ["zh-CN", new Set([...zh, ...zhPrefs])],
    ["en-US", new Set([...en, ...enPrefs])],
  ]) {
    if (!set.has(key)) errors.push(`missing i18n key in ${name}: ${key}`);
  }
}

// 2) 死文案不得回流
const banned =
  /^(deconstruct-|material-|material-notes-|menu-deconstruct|menu-sync-material|menu-ai-submenu|menu-copy-deconstruct|ai-enhance-stage)/;
for (const key of [...zh, ...en]) {
  if (banned.test(key))
    errors.push(`stale deconstruct/material key still present: ${key}`);
}

// 3) 预置指令的占位符
const prompts = read("src/modules/analysis/prompts.ts");
const allowedSlots = new Set(["title", "authors", "year", "venue", "body"]);
for (const m of prompts.matchAll(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g)) {
  if (!allowedSlots.has(m[1])) {
    errors.push(`unsupported prompt placeholder: {{${m[1]}}}`);
  }
}

// 7) UI 与偏好注册契约
if (process.argv.includes("--ui")) {
  const density = spawnSync(
    "python3",
    [join(root, "scripts/check-preference-density.py")],
    {
      encoding: "utf8",
    },
  );
  if (density.status !== 0) {
    errors.push(
      `settings density: ${density.error?.message || density.stderr || "check failed"}`,
    );
  }

  const prefs = new Set(
    [...read("addon/prefs.js").matchAll(/^pref\("([^"]+)"/gm)].map(
      (match) => match[1],
    ),
  );
  const typedPrefs = new Set(
    [...read("typings/prefs.d.ts").matchAll(/^\s+"([^"]+)":/gm)].map(
      (match) => match[1],
    ),
  );
  for (const key of new Set([...prefs, ...typedPrefs])) {
    if (!prefs.has(key) || !typedPrefs.has(key))
      errors.push(`preference key mismatch: ${key}`);
  }
  const zhMessages = new Set([...zh, ...zhPrefs]);
  const enMessages = new Set([...en, ...enPrefs]);
  const typedMessages = new Set(
    [...read("typings/i10n.d.ts").matchAll(/\| '([^']+)'/g)].map(
      (match) => match[1],
    ),
  );
  for (const key of new Set([...zhMessages, ...enMessages, ...typedMessages])) {
    if (
      !zhMessages.has(key) ||
      !enMessages.has(key) ||
      !typedMessages.has(key)
    ) {
      errors.push(`UI message contract mismatch: ${key}`);
    }
  }
  for (const match of read("addon/content/preferences.xhtml").matchAll(
    /\b(?:preference|data-zws-pref)="([^"]+)"/g,
  )) {
    if (!prefs.has(match[1]) || !typedPrefs.has(match[1])) {
      errors.push(`settings preference is not registered: ${match[1]}`);
    }
  }
  const preferences = read("addon/content/preferences.xhtml");
  for (const [tag] of preferences.matchAll(
    /<[^<>]+\bdata-zws-pref="[^"]+"[^<>]*>/g,
  )) {
    const key = tag.match(/data-zws-pref="([^"]+)"/)[1];
    const helpId = tag.match(/aria-describedby="([a-z0-9-]+)"/)?.[1];
    if (/^<menulist\s/.test(tag) && tag.includes('native="true"')) {
      const help =
        helpId &&
        preferences.match(
          new RegExp(`<html:small\\b[^>]*\\bid="${helpId}"[^>]*>`),
        )?.[0];
      if (!help || !/\bdata-l10n-id="[^"]+"/.test(help)) {
        errors.push(`missing accessible settings help: ${key}`);
      }
      if (/\bdata-l10n-(?:id|attrs)=/.test(tag)) {
        errors.push(`localization may overwrite the native menu label: ${key}`);
      }
      continue;
    }
    const tooltip = tag.startsWith("<checkbox") ? "tooltiptext" : "title";
    if (
      !helpId ||
      !preferences.includes(`id="${helpId}"`) ||
      !tag.includes(`data-l10n-attrs="${tooltip}"`)
    ) {
      errors.push(`missing accessible settings help: ${key}`);
    }
  }
  // 10) Keep the settings and reading-preview shells on native styling.
  for (const path of [
    "addon/content/preferences.xhtml",
    "src/modules/ui/previewWindow.ts",
  ]) {
    const source = read(path);
    if (
      /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})(?![\w-])|@font-face\b/i.test(
        source,
      )
    ) {
      errors.push(`non-native UI styling: ${path}`);
    }
  }
  const settingsShell = read("addon/content/preferences.xhtml");
  if (
    /<(?:[\w-]+:)?(?:iframe|style)\b/i.test(settingsShell) ||
    /<(?:[\w-]+:)?link\b[^>]*\brel\s*=\s*["']stylesheet["']/i.test(
      settingsShell,
    )
  ) {
    errors.push("settings shell must not embed frames or load stylesheets");
  }
  // 11) Persisted disclosure must start closed and have a unique key.
  const disclosureKeys = new Set();
  for (const [tag, key] of settingsShell.matchAll(
    /(<(?:[\w-]+:)?details\b[^>]*\bdata-zws-disclosure\s*=\s*["']([^"']+)["'][^>]*>)/gi,
  )) {
    if (disclosureKeys.has(key) || /\sopen(?:\s|=|>)/i.test(tag)) {
      errors.push(`invalid default disclosure: ${key}`);
    }
    disclosureKeys.add(key);
  }
  if (
    !disclosureKeys.size ||
    !/pref\("prefAdvancedOpen",\s*"\{\}"\)/.test(read("addon/prefs.js"))
  ) {
    errors.push("missing persisted disclosure default");
  }
  const onboarding = read("src/modules/ui/onboarding.ts");
  if (
    !prefs.has("onboardingDone") ||
    !onboarding.includes('"onboarding-skip"') ||
    !onboarding.includes("openReadingPreview(item, false, true)")
  ) {
    errors.push(
      "first-run onboarding must support skip and a read-only example",
    );
  }
  const onboardingWrites = [
    ...onboarding.matchAll(/\bsetPref\s*\(\s*(["'][^"']+["'])/g),
  ].map((match) => match[1]);
  if (
    onboardingWrites.length !== 1 ||
    onboardingWrites[0] !== '"onboardingDone"' ||
    /\b(?:Zotero\.Prefs\.set|writeAnalysisNote|syncItemCraft)\s*\(/.test(
      onboarding,
    )
  ) {
    errors.push(
      "onboarding must not write notes or preferences other than onboardingDone",
    );
  }
  if (
    !prefs.has("quietMode") ||
    !settingsShell.includes('data-zws-pref="quietMode"')
  ) {
    errors.push("quiet mode must be configurable from settings");
  }
  const poller = read("src/modules/changePoller.ts");
  if (
    !poller.includes("!isQuietNow()") ||
    /\b(?:removeMappedNote|clearTargetMapping|clearCraftDocIdFromExtra)\b/.test(
      poller,
    )
  ) {
    errors.push("background polling must stay read-only and honor quiet mode");
  }
  const preview = read("src/modules/ui/readingPreviewController.ts");
  const previewAdapter = read("src/modules/ui/previewWindow.ts");
  if (
    !preview.includes("dependencies.assertCommit(preview.id, {") ||
    !preview.includes("dependencies.write(item, approved.markdown") ||
    !preview.includes("dependencies.consume(previewId)") ||
    !previewAdapter.includes("assertCommit,") ||
    !previewAdapter.includes("write: writeAnalysisNote,") ||
    !previewAdapter.includes("consume: consumePreview,")
  ) {
    errors.push(
      "reading preview must approve, write and consume the preview credential",
    );
  }
  for (const file of readdirSync(join(root, "src/modules/pko"))) {
    if (!file.endsWith(".ts")) continue;
    if (
      /new Zotero\.Item|\.confirm\(|saveZoteroHtml|writeAnalysisNote/.test(
        read(`src/modules/pko/${file}`),
      )
    ) {
      errors.push(`forbidden PKO write path: ${file}`);
    }
  }
  const hooks = read("src/hooks.ts");
  for (const cleanup of [
    "closeOnboarding",
    "closeReadingPreview",
    "closeSyncHistoryWindow",
    "unregisterMenus",
  ]) {
    if (!hooks.includes(`${cleanup}();`))
      errors.push(`missing shutdown cleanup: ${cleanup}`);
  }
  const menu = read("src/modules/ui/menu.ts");
  for (const entry of [
    "zws-generate-note",
    "zws-preview-note",
    "zws-preview-annotations",
    "zws-review-candidates",
    "zotero-wpsnote-sync-menuitem",
    "zotero-wpsnote-sync-analysis-menuitem",
    "zotero-wpsnote-sync-pull-menuitem",
    "zws-export-copy",
  ]) {
    if (!menu.includes(`"${entry}"`))
      errors.push(`missing workflow menu entry: ${entry}`);
  }
  for (const entry of [
    "zws-open-in",
    "zws-craft-target-menuitem",
    "zws-capability-report",
    "zws-more",
  ]) {
    if (menu.includes(`"${entry}"`))
      errors.push(`removed menu entry is still registered: ${entry}`);
  }
  if (!menu.includes('"zotero-wpsnote-sync-analysis-menuitem"')) {
    errors.push("missing quick analysis menu entry");
  }
  if (menu.includes('"zotero-wpsnote-sync-analysis-workbench-menuitem"')) {
    errors.push("batch analysis workbench menu entry must not be registered");
  }
}

// 8) Static Fluent references in packaged UI must resolve in both locales.
for (const entry of readdirSync(join(root, "addon/content"), {
  recursive: true,
})) {
  if (!/\.(?:xhtml|html|xul|xml)$/.test(entry)) continue;
  const path = `addon/content/${entry}`;
  for (const [, id] of read(path).matchAll(
    /\bdata-l10n-id\s*=\s*["']([^"']+)["']/g,
  )) {
    if (
      (!zh.has(id) && !zhPrefs.has(id)) ||
      (!en.has(id) && !enPrefs.has(id))
    ) {
      errors.push(`unresolved UI localization: ${id} (${path})`);
    }
  }
}

// 9) Registered actions require bilingual labels and disabled reasons.
{
  const dispatcher = read("src/modules/ui/dispatcher.ts");
  const actionList =
    /\bUI_ACTION_IDS\s*=\s*\[([^\]]*)\]\s*as const/.exec(dispatcher)?.[1] ?? "";
  const actionIds = [...actionList.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]);
  for (const id of [
    "generate",
    "preview",
    "review-candidates",
    "open-craft",
    "open-wps",
    "open-zotero",
    "export",
  ]) {
    if (!actionIds.includes(id)) errors.push(`missing UI action ID: ${id}`);
  }
  for (const id of actionIds) {
    for (const key of [`menu-action-${id}`, `menu-action-${id}-disabled`]) {
      if (!zh.has(key) || !en.has(key))
        errors.push(`missing action localization: ${key}`);
    }
  }
  for (const entry of readdirSync(join(root, "addon/content"), {
    recursive: true,
  })) {
    if (!/\.(?:xhtml|html|xul|xml)$/.test(entry)) continue;
    for (const [, id] of read(`addon/content/${entry}`).matchAll(
      /\bdata-zws-action\s*=\s*["']([^"']+)["']/g,
    )) {
      if (!actionIds.includes(id))
        errors.push(`unregistered markup action: ${id}`);
    }
  }
  const menuSource = read("src/modules/ui/menu.ts");
  const quickAnalysisSource = read("src/modules/analysis/workbench.ts");
  const bnSource = read("src/modules/betterNotesEntry.ts");
  for (const source of [
    menuSource,
    quickAnalysisSource,
    bnSource,
    read("src/modules/changePoller.ts"),
    read("src/modules/ui/onboarding.ts"),
    read("src/modules/preferenceScript.ts"),
  ]) {
    for (const [, id] of source.matchAll(
      /\b(?:bindUiAction|dispatchUiAction)\(\s*"([a-z-]+)"/g,
    )) {
      if (!actionIds.includes(id))
        errors.push(`unregistered menu action: ${id}`);
    }
  }
  for (const id of ["generate", "preview", "pull", "export"]) {
    if (!new RegExp(`\\bbindUiAction\\(\\s*"${id}"`).test(menuSource)) {
      errors.push(`missing menu action binding: ${id}`);
    }
  }
  if (!dispatcher.includes("E024 未登记 UI action")) {
    errors.push("UI action dispatcher must reject unregistered actions");
  }
}

// 13) L-A 主链路不可绕过，两种合约命令均执行。
function checkPkoBoundary(directory) {
  for (const entry of readdirSync(join(root, directory), {
    withFileTypes: true,
  })) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      checkPkoBoundary(path);
    } else if (/\.tsx?$/.test(entry.name)) {
      const source = read(path);
      if (
        /\b(?:runTurn|callChatModel|runAnalysis|skipNotifier)\b|new\s+Zotero\.Item|window\.confirm/.test(
          source,
        )
      ) {
        errors.push(`forbidden PKO bypass: ${path}`);
      }
    }
  }
}
checkPkoBoundary("src/modules/pko");

// 14) The boundary has no write transport and the real sync entry uses its result.
{
  const probe =
    read("src/modules/pko/craftProbe.ts") +
    read("src/modules/pko/craftProbeHelpers.ts");
  const client = read("src/modules/craftClient.ts");
  const transport = client.slice(
    client.indexOf("async probeGet("),
    client.indexOf("async connection("),
  );
  const methods = [
    ...transport.matchAll(/\(\s*"(GET|POST|PUT|PATCH|DELETE)"/g),
  ].map((m) => m[1]);
  if (
    methods.join() !== "GET" ||
    /\b(?:POST|PUT|DELETE|PATCH|fetch)\b/.test(probe) ||
    !read("src/modules/craftSync.ts").includes("!canWriteCraft(capability)") ||
    !/await probeCraftBoundary\(\s*(?:probeClient|client),\s*documentId \|\| undefined,?\s*\)/.test(
      read("src/modules/preferenceScript.ts"),
    )
  ) {
    errors.push(
      "Craft boundary must be GET-only and connected to settings and sync",
    );
  }
}

if (errors.length) {
  console.error("✗ analysis contract failed:");
  for (const e of errors) console.error("  " + e);
  process.exit(1);
}
console.log(`✓ analysis contract ok（${used.size} 个键已核对，占位符合法）`);
