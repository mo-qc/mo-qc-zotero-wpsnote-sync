/**
 * paper-deconstruction skill 原生注册：
 * 把插件包内的 skill 目录（SKILL.md + references/ + scripts/）写入
 * llm-for-zotero 的 canonical 用户 skill 目录，使其 agent 可用
 * load_skill('paper-deconstruction') 原生加载完整方法论。
 *
 * 目录约定（来自对方 nativeSkillPaths.ts）：
 *   {Zotero数据目录}/agent-runtime/{profile-*}/.agents/skills/{skillId}/SKILL.md
 */
import { config } from "../../package.json";

export const PAPER_SKILL_ID = "paper-deconstruction";

/** 插件包内 skill 源文件清单（相对 addon/skills/paper-deconstruction/） */
const SOURCE_FILES = [
  "SKILL.md",
  "agents/openai.yaml",
  "references/details.md",
  "references/language.md",
  "references/library.md",
  "references/linguistics.md",
  "references/logic.md",
  "references/selection.md",
  "references/structure.md",
  "references/writing-guide.md",
  "references/writing-skill.md",
  "references/zotero.md",
  "scripts/library.py",
  "scripts/linguistics.py",
  "scripts/test_library.py",
  "scripts/test_linguistics.py",
  "scripts/test_zotero_local.py",
  "scripts/zotero_local.py",
];

// Zotero 对 WebExtension 插件只注册 content/ 子树为可 fetch 的 chrome 路径，
// 因此 skill 源必须放在 addon/content/skills/ 下
const SOURCE_ROOT = `chrome://${config.addonRef}/content/skills/${PAPER_SKILL_ID}`;

export interface PaperSkillStatus {
  /** llm-for-zotero 插件是否在运行 */
  llmfzInstalled: boolean;
  /** canonical skills 目录是否已定位 */
  skillsDirFound: boolean;
  /** skill 是否已注册到 canonical 目录 */
  skillInstalled: boolean;
  /** canonical skill 目录绝对路径（定位失败为空串） */
  skillPath: string;
  /** 插件包内源文件是否可读 */
  sourceAvailable: boolean;
}

/** 定位 llm-for-zotero 的 canonical skills 目录（枚举 agent-runtime/profile-*）。 */
export async function locateCanonicalSkillsDir(): Promise<string | null> {
  const dataDir = (Zotero as any).DataDirectory?.dir as string | undefined;
  if (!dataDir) return null;
  const runtimeRoot = PathUtils.join(dataDir, "agent-runtime");
  let profiles: string[] = [];
  try {
    profiles = await IOUtils.getChildren(runtimeRoot);
  } catch {
    return null;
  }
  for (const profile of profiles) {
    const skillsDir = PathUtils.join(profile, ".agents", "skills");
    try {
      if (await IOUtils.exists(skillsDir)) return skillsDir;
    } catch {
      /* 继续尝试下一个 profile */
    }
  }
  // 有 runtime 但 skills 目录尚未创建：在第一个 profile 下创建
  if (profiles.length > 0) {
    const skillsDir = PathUtils.join(profiles[0], ".agents", "skills");
    try {
      await IOUtils.makeDirectory(skillsDir, { createAncestors: true });
      return skillsDir;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * 适配 SKILL.md：补齐 llm-for-zotero 的 frontmatter 字段（id/contexts/activation），
 * 并在正文头部注入 skill 根目录说明（references/scripts 相对路径 → 绝对路径可达）。
 * 纯函数，便于单测。
 */
export function adaptSkillMarkdown(raw: string, skillDir: string): string {
  const lines = raw.split("\n");
  if (lines[0]?.trim() !== "---") {
    // 无 frontmatter：整体包一层
    return [
      "---",
      `id: ${PAPER_SKILL_ID}`,
      `name: ${PAPER_SKILL_ID}`,
      "version: 1",
      "contexts: single-paper, paper-set, library-corpus",
      "activation: both",
      "---",
      "",
      injectRootNote(skillDir),
      "",
      raw,
    ].join("\n");
  }
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end < 0) return raw;
  const fm = lines.slice(1, end);
  const has = (key: string) => fm.some((l) => l.startsWith(`${key}:`));
  if (!has("id")) fm.unshift(`id: ${PAPER_SKILL_ID}`);
  if (!has("version")) fm.splice(1, 0, "version: 1");
  if (!has("contexts"))
    fm.push("contexts: single-paper, paper-set, library-corpus");
  if (!has("activation")) fm.push("activation: both");
  const body = lines.slice(end + 1).join("\n").replace(/^\n+/, "");
  return [
    "---",
    ...fm,
    "---",
    "",
    injectRootNote(skillDir),
    "",
    body,
  ].join("\n");
}

function injectRootNote(skillDir: string): string {
  return [
    `> SKILL_DIR = \`${skillDir}\`。本 skill 安装于此目录；下文所有`,
    `> \`references/xxx.md\` 与 \`scripts/xxx.py\` 相对路径均以该目录为根，`,
    `> 读取/执行时请使用绝对路径（例：\`${skillDir}/references/logic.md\`）。`,
    `> 可用 file_io 读取、run_command 执行。`,
  ].join("\n");
}

/** 读取插件包内源文件文本。 */
async function readSourceFile(relPath: string): Promise<string> {
  const uri = `${SOURCE_ROOT}/${relPath}`;
  const response = await fetch(uri);
  if (!response.ok) {
    throw new Error(`Cannot read skill source ${uri}: ${response.status}`);
  }
  return response.text();
}

/** 查询 skill 注册状态。 */
export async function getPaperSkillStatus(): Promise<PaperSkillStatus> {
  const llmfzInstalled = !!(Zotero as any).LLMForZotero;
  const skillsDir = await locateCanonicalSkillsDir();
  const skillPath = skillsDir
    ? PathUtils.join(skillsDir, PAPER_SKILL_ID)
    : "";
  let skillInstalled = false;
  if (skillPath) {
    try {
      skillInstalled = await IOUtils.exists(
        PathUtils.join(skillPath, "SKILL.md"),
      );
    } catch {
      skillInstalled = false;
    }
  }
  let sourceAvailable = true;
  try {
    const res = await fetch(`${SOURCE_ROOT}/SKILL.md`);
    sourceAvailable = res.ok;
  } catch {
    sourceAvailable = false;
  }
  return {
    llmfzInstalled,
    skillsDirFound: !!skillsDir,
    skillInstalled,
    skillPath,
    sourceAvailable,
  };
}

export interface InstallResult {
  ok: boolean;
  path?: string;
  filesWritten?: number;
  error?: string;
}

/** 注册（或更新）skill 到 llm-for-zotero：写 SKILL.md（适配）+ 全部附属文件。 */
export async function installPaperSkill(): Promise<InstallResult> {
  const skillsDir = await locateCanonicalSkillsDir();
  if (!skillsDir) {
    return {
      ok: false,
      error: "Cannot locate llm-for-zotero skills directory (agent-runtime)",
    };
  }
  const skillDir = PathUtils.join(skillsDir, PAPER_SKILL_ID);
  let written = 0;
  try {
    for (const rel of SOURCE_FILES) {
      const target = PathUtils.join(skillDir, ...rel.split("/"));
      const parent = target.slice(0, target.lastIndexOf("/"));
      await IOUtils.makeDirectory(parent, { createAncestors: true });
      if (rel === "SKILL.md") {
        const raw = await readSourceFile(rel);
        const adapted = adaptSkillMarkdown(raw, skillDir);
        await IOUtils.write(target, new TextEncoder().encode(adapted));
      } else {
        const raw = await readSourceFile(rel);
        await IOUtils.write(target, new TextEncoder().encode(raw));
      }
      written++;
    }
    return { ok: true, path: skillDir, filesWritten: written };
  } catch (e) {
    return {
      ok: false,
      path: skillDir,
      filesWritten: written,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/**
 * 幂等保障：skill 未注册时自动注册一次（菜单触发路径用）。
 * 返回 null 表示无需动作，否则返回注册结果。
 */
export async function ensurePaperSkill(): Promise<InstallResult | null> {
  const status = await getPaperSkillStatus();
  if (!status.skillsDirFound || !status.sourceAvailable) return null;
  if (status.skillInstalled) return null;
  return installPaperSkill();
}
