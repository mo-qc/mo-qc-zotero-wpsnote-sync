import { expect } from "chai";
import {
  listHostSkills,
  requireHostSkill,
  skillVersionBinding,
} from "../src/modules/analysis/hostSkills";

describe("host skill binding", function () {
  it("prefers canonical skills and rejects a changed or missing approved revision", async function () {
    const globals = globalThis as typeof globalThis & {
      Zotero?: unknown;
      IOUtils?: unknown;
    };
    const zotero = Object.getOwnPropertyDescriptor(globals, "Zotero");
    const io = Object.getOwnPropertyDescriptor(globals, "IOUtils");
    const files = new Map([
      ["/canonical/qa/SKILL.md", "---\nid: qa\nversion: 1\n---\nOriginal"],
      ["/legacy/qa.md", "---\nid: qa\nversion: 1\n---\nLegacy"],
      ["/legacy/custom/SKILL.md", "Legacy nested"],
    ]);
    Object.defineProperty(globals, "Zotero", {
      configurable: true,
      value: { Profile: { dir: "/profile" }, DataDirectory: { dir: "/data" } },
    });
    Object.defineProperty(globals, "IOUtils", {
      configurable: true,
      value: {
        getChildren: async (path: string) =>
          path.includes("/agent-runtime/")
            ? ["/canonical/qa"]
            : ["/legacy/qa.md", "/legacy/custom"],
        readUTF8: async (path: string) => {
          const text = files.get(path);
          if (text === undefined) throw new Error("Missing file");
          return text;
        },
      },
    });
    try {
      expect((await listHostSkills()).map(({ id }) => id)).to.deep.equal([
        "custom",
        "qa",
      ]);
      const original = await requireHostSkill("qa");
      expect(original.path).to.equal("/canonical/qa/SKILL.md");
      const binding = skillVersionBinding(original);
      files.set(original.path, "---\nid: qa\nversion: 1\n---\nChanged");
      const assertRejected = async () => {
        const result = await requireHostSkill("qa", binding).catch(
          (error: Error) => error,
        );
        expect(result).to.be.instanceOf(Error);
      };
      await assertRejected();
      files.delete(original.path);
      expect((await requireHostSkill("qa")).path).to.equal("/legacy/qa.md");
      await assertRejected();
      files.clear();
      await assertRejected();
      expect(await listHostSkills()).to.deep.equal([]);
    } finally {
      if (zotero) Object.defineProperty(globals, "Zotero", zotero);
      else Reflect.deleteProperty(globals, "Zotero");
      if (io) Object.defineProperty(globals, "IOUtils", io);
      else Reflect.deleteProperty(globals, "IOUtils");
    }
  });
});
