#!/usr/bin/env node
/* global console, process */
/**
 * 轻量契约检查：
 *   1. 源码里用到的 analysis-* / pref-prompt-* / menu-analysis-* 键
 *      在 zh-CN 与 en-US 的 ftl 里都存在
 *   2. 不再出现旧拆解链路的键（deconstruct-* / material-*），防止死文案回流
 *   3. 预置分析指令里的占位符只允许已支持的那几个
 */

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

if (errors.length) {
  console.error("✗ analysis contract failed:");
  for (const e of errors) console.error("  " + e);
  process.exit(1);
}
console.log(`✓ analysis contract ok（${used.size} 个键已核对，占位符合法）`);
