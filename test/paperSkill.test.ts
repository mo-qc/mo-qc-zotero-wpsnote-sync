import { assert } from "chai";
import { adaptSkillMarkdown, PAPER_SKILL_ID } from "../src/modules/paperSkill";

const RAW = `---
name: paper-deconstruction
description: 从本地 Zotero 按论文名称拆解论文正文，分析结构、句间与段间逻辑、语言风格和版面细节。
---

# 论文拆解与写作素材库

按 [zotero.md](references/zotero.md) 处理指定论文。
`;

describe("paperSkill.adaptSkillMarkdown", function () {
  const skillDir =
    "/data/agent-runtime/profile-x/.agents/skills/paper-deconstruction";

  it("injects id/contexts/activation and keeps original fields", function () {
    const out = adaptSkillMarkdown(RAW, skillDir);
    const fm = out.split("---")[1];
    assert.match(fm, /id: paper-deconstruction/);
    assert.match(fm, /name: paper-deconstruction/);
    assert.match(fm, /version: 1/);
    assert.match(fm, /contexts: single-paper, paper-set, library-corpus/);
    assert.match(fm, /activation: both/);
    assert.match(fm, /description: 从本地 Zotero/);
  });

  it("injects absolute SKILL_DIR note before body", function () {
    const out = adaptSkillMarkdown(RAW, skillDir);
    const body = out.split("---").slice(2).join("---");
    assert.ok(body.includes(`SKILL_DIR = \`${skillDir}\``));
    assert.ok(body.includes(`${skillDir}/references/logic.md`));
    assert.ok(
      body.indexOf("SKILL_DIR") < body.indexOf("# 论文拆解与写作素材库"),
    );
  });

  it("does not duplicate existing frontmatter keys", function () {
    const raw = [
      "---",
      `id: ${PAPER_SKILL_ID}`,
      "name: paper-deconstruction",
      "description: x",
      "version: 3",
      "contexts: note",
      "activation: manual",
      "---",
      "",
      "body",
    ].join("\n");
    const out = adaptSkillMarkdown(raw, skillDir);
    const fm = out.split("---")[1];
    assert.strictEqual(fm.split("id:").length - 1, 1);
    assert.strictEqual(fm.split("version:").length - 1, 1);
    assert.strictEqual(fm.split("contexts:").length - 1, 1);
    assert.strictEqual(fm.split("activation:").length - 1, 1);
    assert.match(fm, /version: 3/);
    assert.match(fm, /contexts: note/);
    assert.match(fm, /activation: manual/);
  });

  it("wraps content without frontmatter", function () {
    const out = adaptSkillMarkdown("# Only body\n", skillDir);
    assert.ok(out.startsWith("---"));
    assert.match(out, /id: paper-deconstruction/);
    assert.ok(out.includes("# Only body"));
  });
});
