import { expect } from "chai";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(__dirname, "../..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

function keys(source: string, pattern: RegExp) {
  return new Set(Array.from(source.matchAll(pattern), (match) => match[1]));
}

describe("UI contract gate", function () {
  it("persists Craft credentials and WPS JSON directly on input", function () {
    const script = read("src/modules/ui/connectionSettings.ts");
    expect(script).to.include(
      'craftTokenInput.addEventListener("input", saveCraftToken)',
    );
    expect(script).to.match(
      /mcpConfigInput\.addEventListener\("input", \(\) => \{\s*setPref\("mcpConfigJson", mcpConfigInput\.value\)/,
    );
    expect(script).not.to.include("mcpAuthInput");
    expect(script).not.to.include('setPref("mcpConfigJson", "")');
    expect(script).not.to.match(/craftSaveTimer|authSaveTimer/);
  });

  it("keeps one WPS JSON connection editor without duplicate credential controls", function () {
    const markup = read("addon/content/preferences.xhtml");
    const id = "zotero-prefpane-__addonRef__-mcpConfigJson";
    expect(markup.match(new RegExp(`id="${id}"`, "g"))).to.have.length(1);
    expect(markup).not.to.include('id="zotero-prefpane-__addonRef__-mcpAuth"');
    expect(markup).not.to.include(
      'id="zotero-prefpane-__addonRef__-mcpInterfaceType"',
    );
    expect(markup).not.to.include('data-zws-disclosure="connection-settings"');
    expect(markup).to.match(
      /<html:textarea\b[^>]*preference="mcpConfigJson"[^>]*>/,
    );
  });

  it("translates native menu labels before assigning saved values", function () {
    const script = read("src/modules/preferenceScript.ts");
    const initialization = script.slice(
      script.indexOf("export async function registerPrefsScripts"),
      script.indexOf("const XUL_NS"),
    );
    expect(initialization).to.match(
      /await _window\.document\.l10n\?\.translateElements\([\s\S]*?menuitem\[data-l10n-id\][\s\S]*?\);\s*bindPrefEvents\(\)/,
    );
    const markup = read("addon/content/preferences.xhtml");
    expect(markup).to.include('data-zws-pref="readingTemplate"');
    expect(markup).not.to.include('id="zws-pkoDraftMode"');
  });

  it("keeps M2 settings defaults and masks direct credential controls", function () {
    const prefs = read("addon/prefs.js");
    const defaults = {
      onboardingDone: false,
      quietMode: true,
      showChangeSummary: true,
      prefAdvancedOpen: "{}",
      pkoDraftMode: "enhanced",
      pkoSectionDefault: "all",
      craftTemplatesJson: "",
      craftSubpageThreshold: 200,
      wpsLayoutEnabled: true,
      reauthorPollSeconds: 120,
      reauthorAutoAdopt: false,
      finalizeRequiresConfirm: true,
      candidateRetentionDays: 0,
    };
    for (const [key, value] of Object.entries(defaults)) {
      expect(prefs).to.include(`pref("${key}", ${JSON.stringify(value)});`);
    }
    const markup = read("addon/content/preferences.xhtml");
    for (const key of ["craftApiToken", "mcpServerToken"]) {
      const input = markup.match(
        new RegExp(
          `<html:input\\b[^>]*id="zotero-prefpane-__addonRef__-${key}"[^>]*>`,
        ),
      );
      expect(input?.[0], key).to.include('type="password"');
    }
  });

  it("registers the exact UI contract command without changing the unit glob", function () {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.scripts["test:ui-contract"]).to.equal(
      "node scripts/check-skill-contract.mjs --ui",
    );
    expect(pkg.scripts["test:unit"]).to.equal(
      'tsx node_modules/mocha/bin/mocha.js "test/**/*.test.ts"',
    );
  });

  it("keeps preferences, bilingual messages and generated types in sync", function () {
    const prefs = keys(read("addon/prefs.js"), /^pref\("([^"]+)"/gm);
    const typedPrefs = keys(read("typings/prefs.d.ts"), /^\s+"([^"]+)":/gm);
    expect([...prefs].sort()).to.deep.equal([...typedPrefs].sort());

    const messagePattern = /^([a-z0-9-]+)\s*=/gim;
    const zh = new Set([
      ...keys(read("addon/locale/zh-CN/addon.ftl"), messagePattern),
      ...keys(read("addon/locale/zh-CN/preferences.ftl"), messagePattern),
    ]);
    const en = new Set([
      ...keys(read("addon/locale/en-US/addon.ftl"), messagePattern),
      ...keys(read("addon/locale/en-US/preferences.ftl"), messagePattern),
    ]);
    const typed = keys(read("typings/i10n.d.ts"), /\| '([^']+)'/g);
    const expected = [...zh].sort();
    expect([...en].sort()).to.deep.equal(expected);
    expect([...typed].sort()).to.deep.equal(expected);

    const settings = keys(
      read("addon/content/preferences.xhtml"),
      /\bpreference="([^"]+)"/g,
    );
    for (const key of settings) {
      expect(prefs.has(key), key).to.equal(true);
      expect(typedPrefs.has(key), key).to.equal(true);
    }
  });

  it("organizes settings around destinations, content, automation and exports", function () {
    const source = read("addon/content/preferences.xhtml");
    const panels = source.split(/data-panel="[^"]+"/).slice(1);
    expect(panels).to.have.length(5);
    expect(panels[0])
      .to.include("zws-settings-history")
      .and.include('preference="syncTargetCraft"');
    expect(panels[0])
      .to.include('preference="syncTargetWps"')
      .and.include('id="zws-load-craft-folders"');
    expect(panels[2])
      .to.include('data-zws-pref="readingTemplate"')
      .and.include('id="zws-template-sections"');
    expect(panels[2]).not.to.match(
      /preference="(?:readingPreset|titleTemplate|bodyTemplate|syncInclude\w+)"/,
    );
    expect(panels[3])
      .to.include('preference="autoSyncEnabled"')
      .and.include('preference="quietMode"');
    expect(panels[4])
      .to.include('preference="markdownDirectory"')
      .and.include('data-zws-disclosure="integration-mcp"');
    expect(panels[1])
      .to.include('id="zws-index-editor"')
      .and.to.include('id="zws-craft-library"');
    expect(source).not.to.match(
      /data-zws-pref="(?:pkoDraftMode|candidateRetentionDays|finalizeRequiresConfirm)"/,
    );
  });

  it("exposes one save action and one shared preview for the note template", function () {
    const markup = read("addon/content/preferences.xhtml");
    expect(markup.match(/id="zws-template-save"/g)).to.have.length(1);
    expect(markup.match(/id="zws-template-preview-body"/g)).to.have.length(1);
    expect(markup).not.to.include('id="zws-craft-template-editor"');
  });

  it("binds quick Generate review to Compose before granting writer approval", function () {
    const source = read("src/modules/analysis/workbench.ts");
    const helper = source.slice(
      source.indexOf("async function createApprovalPreview"),
      source.indexOf("export async function analyzeItemsQuick"),
    );
    expect(helper).to.match(/prepareDistributionReview[\s\S]*savePreview/);
    const quick = source.slice(
      source.indexOf("export async function analyzeItemsQuick"),
    );
    expect(quick).to.match(
      /createApprovalPreview[\s\S]*approveAnalysis[\s\S]*assertCommit[\s\S]*writeAnalysisNote[\s\S]*consumePreview/,
    );
    const approval = source.slice(
      source.indexOf("async function approveAnalysis("),
      source.indexOf("async function indexApprovedAnalysis("),
    );
    expect(approval).to.match(
      /await validateApproval\(\)[\s\S]*authorizeRemoteReview[\s\S]*approveAnalysisWrite/,
    );
  });

  it("passes the executable UI contract gate", function () {
    const result = spawnSync(
      process.execPath,
      ["scripts/check-skill-contract.mjs", "--ui"],
      { cwd: root, encoding: "utf8" },
    );
    expect(result.status, result.stderr || result.stdout).to.equal(0);
  });

  it("rejects ungrouped controls, nested disclosures and misplaced settings", function () {
    const fixture = mkdtempSync(join(tmpdir(), "density-contract-"));
    const settings = "addon/content/preferences.xhtml";
    try {
      mkdirSync(join(fixture, "addon/content"), { recursive: true });
      mkdirSync(join(fixture, "scripts"), { recursive: true });
      cpSync(
        join(root, "scripts/check-preference-density.py"),
        join(fixture, "scripts/check-preference-density.py"),
      );
      const markup = read(settings);
      for (const [mutated, evidence] of [
        [
          markup.replace(
            /(data-panel="sync"\s*>)/,
            '$1<html:input id="extra" />',
          ),
          "unowned control",
        ],
        [
          markup.replace(
            /(<html:summary data-l10n-id="pref-flow-filing"\s*\/>)/,
            "$1<html:details><html:summary>Extra</html:summary></html:details>",
          ),
          "nested disclosure",
        ],
        [
          markup.replace(
            'preference="syncTargetWps"',
            'preference="syncIncludeAbstract"',
          ),
          "wrong settings panel",
        ],
      ]) {
        expect(mutated).not.to.equal(markup);
        writeFileSync(join(fixture, settings), mutated);
        const result = spawnSync(
          "python3",
          ["scripts/check-preference-density.py"],
          { cwd: fixture, encoding: "utf8" },
        );
        expect(result.status).to.equal(1);
        expect(result.stderr).to.include(evidence);
      }
    } finally {
      rmSync(fixture, { force: true, recursive: true });
    }
  });

  it("rejects hardcoded colors in the native preview shell", function () {
    const fixture = mkdtempSync(join(tmpdir(), "native-ui-contract-"));
    try {
      for (const directory of ["addon", "scripts", "src", "typings"]) {
        cpSync(join(root, directory), join(fixture, directory), {
          recursive: true,
        });
      }
      const path = "src/modules/ui/previewWindow.ts";
      writeFileSync(
        join(fixture, path),
        read(path) + '\nconst style = "color: #123456";\n',
      );
      const settings = "addon/content/preferences.xhtml";
      writeFileSync(
        join(fixture, settings),
        read(settings) + '\n<html:iframe src="https://example.invalid/" />',
      );
      const result = spawnSync(
        process.execPath,
        ["scripts/check-skill-contract.mjs", "--ui"],
        { cwd: fixture, encoding: "utf8" },
      );
      expect(result.status, result.stderr).to.equal(1);
      expect(result.stderr).to.include(`non-native UI styling: ${path}`);
      expect(result.stderr).to.include(
        "settings shell must not embed frames or load stylesheets",
      );
    } finally {
      rmSync(fixture, { recursive: true });
    }
  });

  it("rejects an unresolved Fluent reference in packaged UI", function () {
    const fixture = mkdtempSync(join(tmpdir(), "ui-contract-"));
    try {
      for (const directory of ["addon", "scripts", "src", "typings"]) {
        cpSync(join(root, directory), join(fixture, directory), {
          recursive: true,
        });
      }
      writeFileSync(
        join(fixture, "addon/content/fixture.xhtml"),
        "<label data-l10n-id='missing-ui-fixture' />",
      );
      for (const flags of [[], ["--ui"]]) {
        const result = spawnSync(
          process.execPath,
          ["scripts/check-skill-contract.mjs", ...flags],
          { cwd: fixture, encoding: "utf8" },
        );
        expect(result.status, result.stderr).to.equal(1);
        expect(result.stderr).to.include(
          "unresolved UI localization: missing-ui-fixture",
        );
      }
    } finally {
      rmSync(fixture, { recursive: true });
    }
  });

  it("rejects an unknown menu action and missing disabled copy in both modes", function () {
    const fixture = mkdtempSync(join(tmpdir(), "action-contract-"));
    try {
      for (const dir of ["addon", "scripts", "src", "typings"]) {
        cpSync(join(root, dir), join(fixture, dir), { recursive: true });
      }
      const menu = "src/modules/ui/menu.ts";
      writeFileSync(
        join(fixture, menu),
        read(menu).replace(
          'bindUiAction("preview"',
          'bindUiAction("unregistered"',
        ),
      );
      writeFileSync(
        join(fixture, "addon/content/action-fixture.xhtml"),
        '<button data-zws-action="unknown-markup" />',
      );
      const locale = "addon/locale/en-US/addon.ftl";
      writeFileSync(
        join(fixture, locale),
        read(locale).replace(/^menu-action-preview-disabled = .*$/m, ""),
      );
      for (const flags of [[], ["--ui"]]) {
        const result = spawnSync(
          process.execPath,
          ["scripts/check-skill-contract.mjs", ...flags],
          { cwd: fixture, encoding: "utf8" },
        );
        expect(result.status).to.equal(1);
        expect(result.stderr).to.include(
          "unregistered markup action: unknown-markup",
        );
        expect(result.stderr).to.include(
          "unregistered menu action: unregistered",
        );
        expect(result.stderr).to.include(
          "missing action localization: menu-action-preview-disabled",
        );
      }
    } finally {
      rmSync(fixture, { recursive: true });
    }
  });

  it("rejects a nested PKO bypass in both contract modes", function () {
    const fixture = mkdtempSync(join(tmpdir(), "pko-contract-"));
    try {
      for (const directory of ["addon", "scripts", "src", "typings"]) {
        cpSync(join(root, directory), join(fixture, directory), {
          recursive: true,
        });
      }
      const nested = "src/modules/pko/fixture";
      mkdirSync(join(fixture, nested));
      const bypass = `${nested}/bypass.ts`;
      writeFileSync(
        join(fixture, bypass),
        'export { runAnalysis } from "../../analysis/runner";\n',
      );
      for (const flags of [[], ["--ui"]]) {
        const result = spawnSync(
          process.execPath,
          ["scripts/check-skill-contract.mjs", ...flags],
          {
            cwd: fixture,
            encoding: "utf8",
          },
        );
        expect(result.status, result.stderr).to.equal(1);
        expect(result.stderr).to.include(`forbidden PKO bypass: ${bypass}`);
      }
    } finally {
      rmSync(fixture, { recursive: true });
    }
  });
});
