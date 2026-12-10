export interface HostSkill {
  id: string;
  name: string;
  description: string;
  version: string;
  revision: string;
  path: string;
}

function fnv1a32(value: string): string {
  let hash = 2166136261;
  for (const char of value)
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function parseFrontmatter(text: string): Record<string, string> {
  const match = /^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) return {};
  const result: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const field = /^([\w-]+):\s*(.*?)\s*$/.exec(line);
    if (field) result[field[1]] = field[2].replace(/^['"]|['"]$/g, "");
  }
  return result;
}

async function inspectSkill(
  path: string,
  fallbackId: string,
): Promise<HostSkill | null> {
  try {
    const text = await IOUtils.readUTF8(path);
    const meta = parseFrontmatter(text);
    const rawId = String(meta.id || fallbackId).trim();
    const id = rawId === "import-cited-reference" ? "import-to-library" : rawId;
    if (!id) return null;
    const cryptoImpl = globalThis.crypto || Zotero.getMainWindow()?.crypto;
    const hash = await cryptoImpl.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(text),
    );
    const revision = Array.from(new Uint8Array(hash), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    return {
      id,
      name: String(meta.name || id).trim(),
      description: String(meta.description || "").trim(),
      version: String(meta.version || "").trim() || `content-${fnv1a32(text)}`,
      revision,
      path,
    };
  } catch {
    return null;
  }
}

async function directorySkills(dir: string): Promise<HostSkill[]> {
  let entries: string[];
  try {
    entries = await IOUtils.getChildren(dir);
  } catch {
    return [];
  }
  const skills: HostSkill[] = [];
  for (const path of entries) {
    const leaf = path.slice(path.lastIndexOf("/") + 1);
    if (leaf.endsWith(".md")) {
      const skill = await inspectSkill(path, leaf.slice(0, -3));
      if (skill) skills.push(skill);
      continue;
    }
    const skill = await inspectSkill(`${path}/SKILL.md`, leaf);
    if (skill) skills.push(skill);
  }
  return skills;
}

export async function listHostSkills(): Promise<HostSkill[]> {
  const profile = String((Zotero as any).Profile?.dir || "");
  const dataDir = String((Zotero as any).DataDirectory?.dir || "");
  if (!profile || !dataDir) return [];
  const canonical = `${dataDir}/agent-runtime/profile-${fnv1a32(profile)}/.agents/skills`;
  const legacy = `${dataDir}/llm-for-zotero/skills`;
  const found = [
    ...(await directorySkills(canonical)),
    ...(await directorySkills(legacy)),
  ];
  const byId = new Map<string, HostSkill>();
  for (const skill of found) {
    if (!byId.has(skill.id)) byId.set(skill.id, skill);
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function skillVersionBinding(skill: HostSkill): string {
  return `${skill.version}:${skill.revision}`;
}

export async function requireHostSkill(
  id: string,
  expected?: string,
): Promise<HostSkill> {
  const skill = (await listHostSkills()).find((entry) => entry.id === id);
  if (
    !skill ||
    (expected !== undefined && skillVersionBinding(skill) !== expected)
  ) {
    throw new Error("技能已变更或不可用，请重新选择并生成预览");
  }
  return skill;
}
