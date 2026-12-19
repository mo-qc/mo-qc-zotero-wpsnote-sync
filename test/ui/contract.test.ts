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
    const script = read("src/modules/preferenceScript.ts");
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
      script.indexOf("function bindAnalysisTab"),
    );
    expect(initialization).to.match(
      /await _window\.document\.l10n\?\.translateElements\([\s\S]*?menuitem\[data-l10n-id\][\s\S]*?\);\s*bindPrefEvents\(\)/,
    );
    const markup = read("addon/content/preferences.xhtml");
    for (const id of ["zws-pkoDraftMode", "zws-pkoSectionDefault"]) {
      const menu = markup.match(
        new RegExp(`<menulist\\b[^>]*id="${id}"[^>]*>`),
      )?.[0];
      expect(menu).to.be.a("string");
      expect(menu).not.to.include("data-l10n-id");
      expect(menu).to.include("aria-describedby");
    }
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

  it("organizes settings by workflow without nested disclosures", function () {
    const source = read("addon/content/preferences.xhtml");
    const names = ["connection", "content", "sync", "export-notify"];
    const starts = names.map((name) => {
      const match = new RegExp(`<html:div[^>]*data-panel="${name}"[^>]*>`).exec(
        source,
      );
      expect(match, `missing ${name} panel`).not.to.equal(null);
      return match!.index;
    });
    const panels = names.map((_, index) =>
      source.slice(starts[index], starts[index + 1]),
    );
    expect(panels[0].match(/data-l10n-id="([^"]+)"/)?.[1]).to.equal(
      "pref-card-mcpConnection",
    );
    expect(panels[2].match(/data-l10n-id="([^"]+)"/)?.[1]).to.equal(
      "pref-syncTarget",
    );
    for (const [key, message] of [
      ["syncTargetWps", "pref-syncTarget-wps"],
      ["syncTargetCraft", "pref-syncTarget-craft"],
    ]) {
      const id = `zotero-prefpane-__addonRef__-${key}`;
      expect(source.match(new RegExp(`id="${id}"`, "g"))).to.have.length(1);
      const control = panels[2].match(
        new RegExp(`<checkbox\\b[^>]*id="${id}"[^>]*>`),
      )?.[0];
      expect(control).to.include('native="true"');
      expect(control).to.include(`preference="${key}"`);
      expect(control).to.include(`data-l10n-id="${message}"`);
      for (const index of [0, 1, 3]) {
        expect(panels[index]).not.to.include(`id="${id}"`);
      }
    }
    expect(panels[1]).to.include('id="zws-reset-sync-layout"');
    let depth = 0;
    for (const match of source.matchAll(/<(\/?)html:details\b[^>]*>/g)) {
      depth += match[1] ? -1 : 1;
      expect(depth, "disclosures must not be nested").to.be.at.most(1);
    }
    expect(depth).to.equal(0);
    const contentDisclosures = [
      [
        "content-template",
        "pref-card-template",
        [
          "zotero-prefpane-__addonRef__-titleTemplate",
          "zotero-prefpane-__addonRef__-bodyTemplate",
          "zotero-prefpane-__addonRef__-titlePreview",
          "zotero-prefpane-__addonRef__-bodyPreview",
        ],
      ],
      [
        "content-craft",
        "pref-card-craftTemplate",
        ["zws-craft-template-editor"],
      ],
      [
        "content-colors",
        "pref-card-contentAdvanced",
        ["zws-color-groups", "zws-color-groups-status"],
      ],
      [
        "content-research",
        "pref-card-sections",
        [
          "zws-pkoDraftMode",
          "zws-pkoSectionDefault",
          "zws-reset-content-group",
          "zws-reset-sync-layout",
          "zws-wpsLayoutEnabled",
          "zws-pref-preview-body",
        ],
      ],
      ["content-palette", "pref-card-palette", ["zws-craft-palette"]],
      [
        "content-analysis",
        "pref-card-analysis",
        [
          "zotero-prefpane-__addonRef__-analysisPromptList",
          "zotero-prefpane-__addonRef__-analysisPromptAdd",
        ],
      ],
    ] as const;
    expect(
      [...panels[1].matchAll(/data-zws-disclosure="([^"]+)"/g)].map(
        (match) => match[1],
      ),
    ).to.deep.equal(contentDisclosures.map(([key]) => key));
    let contentCommon = panels[1];
    for (const [key, summary, ids] of contentDisclosures) {
      const disclosure = panels[1].match(
        new RegExp(
          `<html:details\\b[^>]*data-zws-disclosure="${key}"[^>]*>[\\s\\S]*?<\\/html:details>`,
        ),
      )?.[0];
      expect(disclosure, key).to.be.a("string");
      expect(disclosure).not.to.match(/<html:details\b[^>]*\sopen(?:\s|=|>)/);
      expect(disclosure).to.include(`<html:summary data-l10n-id="${summary}"`);
      contentCommon = contentCommon.replace(disclosure!, "");
      for (const id of ids) {
        expect(disclosure).to.include(`id="${id}"`);
        expect(source.match(new RegExp(`id="${id}"`, "g")), id).to.have.length(
          1,
        );
        expect(panels[1].replace(disclosure!, "")).not.to.include(`id="${id}"`);
        for (const index of [0, 2, 3])
          expect(panels[index]).not.to.include(`id="${id}"`);
      }
    }
    expect(contentCommon).to.include('preference="readingPreset"');
    expect(contentCommon.match(/<checkbox\b/g)).to.have.length(5);
    expect(contentCommon.match(/<menulist\b/g)).to.have.length(1);
    expect(contentCommon).not.to.match(
      /<(?:html:)?(?:button|textarea|input|select)\b/,
    );
    expect(panels[1]).not.to.match(
      /craftSubpageThreshold|preference="colorSemanticMap"|data-zws-pref="colorSemanticMap"|<html:select\b/,
    );
    expect(panels[3]).not.to.include("<html:details");
    let previous = -1;
    for (const token of [
      'preference="syncIncludeAbstract"',
      'preference="readingPreset"',
      ...contentDisclosures.map(([key]) => `data-zws-disclosure="${key}"`),
    ]) {
      const position = panels[1].indexOf(token);
      expect(position, `${token} is out of workflow order`).to.be.above(
        previous,
      );
      previous = position;
    }
    const advanced = panels[2].indexOf('data-zws-disclosure="sync-pull"');
    expect(advanced).to.be.above(0);
    expect(panels[2].slice(advanced)).to.include(
      'preference="syncConcurrency"',
    );
    expect(panels[2].slice(advanced)).to.include(
      'preference="changePollEnabled"',
    );
    expect(panels[2].slice(advanced)).to.include(
      'id="zws-reauthorPollSeconds"',
    );
    expect([...panels[2].matchAll(/<html:details\b/g)]).to.have.length(1);
    for (const key of [
      "pref-card-markdown",
      "pref-card-mcpServer",
      "pref-ui-notifications",
    ]) {
      expect(panels[3]).to.include(`data-l10n-id="${key}"`);
    }
    const zh = read("addon/locale/zh-CN/preferences.ftl");
    for (const line of [
      "pref-tab-process = 连接",
      "pref-tab-draft = 笔记内容",
      "pref-tab-align = 同步策略",
      "pref-tab-export = 导出与访问",
    ]) {
      expect(zh).to.include(line);
    }
  });

  it("keeps the Craft source toggle accessible without nesting disclosures", function () {
    const source = read("src/modules/ui/craftTemplateEditor.ts");
    expect(source).not.to.match(/html\("(?:details|summary)"/);
    expect(source).to.include('source.id = "zws-craft-template-markdown"');
    expect(source).to.include('const sourceToggle = html("button",');
    expect(source).to.include('sourceToggle.type = "button"');
    expect(source).to.include(
      'sourceToggle.setAttribute("aria-expanded", "false")',
    );
    expect(source).to.include(
      'sourceToggle.setAttribute("aria-controls", sourceContainer.id)',
    );
    expect(source).to.include("sourceContainer.hidden = true");
    expect(source).to.match(
      /sourceToggle\.addEventListener\("click",[\s\S]*sourceContainer\.hidden = !sourceContainer\.hidden;[\s\S]*sourceToggle\.setAttribute\("aria-expanded", String\(!sourceContainer\.hidden\)\)/,
    );
    expect(source).to.include("sourceContainer.append(source)");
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
    this.timeout(15000);
    const fixture = mkdtempSync(join(tmpdir(), "density-contract-"));
    try {
      for (const directory of ["addon", "scripts", "src", "typings"]) {
        cpSync(join(root, directory), join(fixture, directory), {
          recursive: true,
        });
      }
      const settings = "addon/content/preferences.xhtml";
      writeFileSync(
        join(fixture, settings),
        read(settings).replace(
          'data-panel="connection">',
          'data-panel="connection"><html:button type="button" />',
        ),
      );
      const result = spawnSync(
        process.execPath,
        ["scripts/check-skill-contract.mjs", "--ui"],
        {
          cwd: fixture,
          encoding: "utf8",
        },
      );
      expect(result.status, result.stderr).to.equal(1);
      expect(result.stderr).to.include(
        "connection: ungrouped settings content",
      );

      const markup = read(settings);
      const diagnostics = markup.match(
        /<html:details\b[^>]+data-zws-disclosure="connection-capabilities"\s*>[\s\S]*?<\/html:details>/,
      )?.[0];
      expect(diagnostics).to.be.a("string");
      writeFileSync(
        join(fixture, settings),
        markup
          .replace(diagnostics!, "")
          .replace(
            'data-panel="export-notify">',
            `data-panel="export-notify">\n${diagnostics}`,
          ),
      );
      const misplaced = spawnSync(
        "python3",
        ["scripts/check-preference-density.py"],
        { cwd: fixture, encoding: "utf8" },
      );
      expect(misplaced.status, misplaced.stderr).to.equal(1);
      expect(misplaced.stderr).to.include(
        "connection: missing connection-capabilities disclosure",
      );

      writeFileSync(
        join(fixture, settings),
        markup.replace(
          /(<html:details\b[^>]*data-zws-disclosure="connection-capabilities"[^>]*>)/,
          "$1<html:details><html:summary>Nested</html:summary></html:details>",
        ),
      );
      const nested = spawnSync(
        "python3",
        ["scripts/check-preference-density.py"],
        {
          cwd: fixture,
          encoding: "utf8",
        },
      );
      expect(nested.status, nested.stderr).to.equal(1);
      expect(nested.stderr).to.include(
        "Settings disclosures must not be nested",
      );

      const palette = markup.match(
        /<html:textarea\b[^>]*id="zws-craft-palette"[^>]*\/>/,
      )?.[0];
      expect(palette).to.be.a("string");
      writeFileSync(
        join(fixture, settings),
        markup.replace(
          palette!,
          palette!.replace("<html:textarea", '<html:textarea hidden="hidden"'),
        ),
      );
      const hidden = spawnSync(
        "python3",
        ["scripts/check-preference-density.py"],
        {
          cwd: fixture,
          encoding: "utf8",
        },
      );
      expect(hidden.status, hidden.stderr).to.equal(1);
      expect(hidden.stderr).to.include(
        "content-palette: required task settings must remain visible within their group",
      );
      writeFileSync(
        join(fixture, settings),
        markup
          .replace(palette!, "")
          .replace('data-panel="sync">', `data-panel="sync">${palette}`),
      );
      const advancedMoved = spawnSync(
        "python3",
        ["scripts/check-preference-density.py"],
        {
          cwd: fixture,
          encoding: "utf8",
        },
      );
      expect(advancedMoved.status, advancedMoved.stderr).to.equal(1);
      expect(advancedMoved.stderr).to.include(
        "content-palette: misplaced settings or diagnostics",
      );

      const rejectDensity = (mutated: string, evidence: string) => {
        expect(mutated).not.to.equal(markup);
        writeFileSync(join(fixture, settings), mutated);
        const rejected = spawnSync(
          "python3",
          ["scripts/check-preference-density.py"],
          {
            cwd: fixture,
            encoding: "utf8",
          },
        );
        expect(rejected.status, rejected.stderr).to.equal(1);
        expect(rejected.stderr).to.include(evidence);
      };
      for (const key of [
        "content-template",
        "content-craft",
        "content-colors",
        "content-research",
        "content-palette",
        "content-analysis",
      ]) {
        const disclosure = markup.match(
          new RegExp(
            `<html:details\\b[^>]*data-zws-disclosure="${key}"[^>]*>[\\s\\S]*?<\\/html:details>`,
          ),
        )![0];
        rejectDensity(
          markup
            .replace(disclosure, "")
            .replace('data-panel="sync">', `data-panel="sync">${disclosure}`),
          `content: missing ${key} disclosure`,
        );
        rejectDensity(
          markup.replace(
            `data-zws-disclosure="${key}"`,
            `open="open" data-zws-disclosure="${key}"`,
          ),
          "content: disclosure open by default",
        );
        rejectDensity(
          markup.replace(
            disclosure,
            disclosure.replace(
              "</html:details>",
              "<html:details><html:summary>Nested</html:summary></html:details></html:details>",
            ),
          ),
          "Settings disclosures must not be nested",
        );
        rejectDensity(
          markup
            .replace(disclosure, "")
            .replace(
              'data-panel="content">',
              `data-panel="content">${disclosure}`,
            ),
          key === "content-template"
            ? "content: incorrect task card order or unknown group"
            : "content: unexpected task disclosure",
        );
      }
      for (const attributes of [
        "",
        'readonly="readonly"',
        'hidden="hidden"',
        'disabled="disabled"',
      ]) {
        rejectDensity(
          markup.replace(
            '<html:div id="zws-color-groups" />',
            `<html:div id="zws-color-groups" /><html:textarea id="unknown-static-control" ${attributes} />`,
          ),
          "content-colors: unknown or misplaced control",
        );
      }
      rejectDensity(
        markup.replace(
          '<html:div id="zws-color-groups" />',
          '<html:div id="zws-color-groups"><html:span>Unexpected</html:span></html:div>',
        ),
        "content-colors: editor mount must be an empty direct div",
      );
      rejectDensity(
        markup.replace(
          '<html:div id="zws-craft-template-editor" />',
          '<html:div id="zws-craft-template-editor"><html:span>Unexpected</html:span></html:div>',
        ),
        "content-craft: editor mount must be an empty direct div",
      );
      rejectDensity(
        markup.replace(
          'id="zws-color-groups-status" role="status"',
          'id="zws-color-groups-status" role="note"',
        ),
        "content-colors: missing accessible help or status",
      );
      rejectDensity(
        markup.replace(
          'data-l10n-id="pref-research-help"',
          'data-l10n-id="pref-analysis-help"',
        ),
        "content-research: missing leading help",
      );
      rejectDensity(
        markup.replace(
          'data-l10n-id="pref-card-craftTemplate"',
          'data-l10n-id="pref-card-template"',
        ),
        "content-craft: incorrect disclosure summary",
      );
      const sample = '<html:pre id="zws-pref-preview-body" />';
      rejectDensity(
        markup
          .replace(sample, "")
          .replace(
            '<html:summary data-l10n-id="pref-card-template" />',
            `<html:summary data-l10n-id="pref-card-template" />${sample}`,
          ),
        "content-research: misplaced settings or diagnostics",
      );
      for (const id of ["zws-pkoDraftMode", "zws-pkoSectionDefault"]) {
        const menu = markup.match(
          new RegExp(`<menulist\\b[^>]*id="${id}"[\\s\\S]*?<\\/menulist>`),
        )![0];
        rejectDensity(
          markup.replace(menu, menu.replace('native="true"', 'native="false"')),
          `${id}: must use a native menulist`,
        );
        rejectDensity(
          markup.replace(
            menu,
            menu
              .replace(/menulist/g, "html:select")
              .replace(/menupopup/g, "html:optgroup")
              .replace(/menuitem/g, "html:option"),
          ),
          `${id}: must use a native menulist`,
        );
        rejectDensity(
          markup.replace(
            menu,
            menu.replace(/value="[^"]+"/, 'value="unknown"'),
          ),
          `${id}: incorrect native menu items`,
        );
        rejectDensity(
          markup.replace(`control="${id}"`, `for="${id}"`),
          `${id}: missing XUL control label`,
        );
      }
    } finally {
      rmSync(fixture, { recursive: true });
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
