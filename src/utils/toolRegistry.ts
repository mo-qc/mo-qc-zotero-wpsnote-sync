/**
 * llm-for-zotero 工具注册表的对账工具（纯函数，无 Zotero 依赖）。
 *
 * 对方 `api.agent.listTools()` 的返回形状在不同版本间变过：
 * - 3.9.21 起为数组，元素含 name / toolName；
 * - 也出现过 `{ tools: [...] }` 的包装。
 * 注册是否成功必须以"对方列表里真的有这个名字"为准，不能只看
 * registerTool 没抛错——agent 子系统未初始化时对象存在但注册会失败。
 */

/** 从 listTools() 的任意返回形状里提取工具名（去重、去空）。 */
export function extractToolNames(listed: unknown): string[] {
  const rows = Array.isArray(listed)
    ? listed
    : Array.isArray((listed as { tools?: unknown })?.tools)
      ? ((listed as { tools: unknown[] }).tools as unknown[])
      : [];
  const names: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const name =
      typeof row === "string"
        ? row.trim()
        : String(
            (row as { name?: unknown; toolName?: unknown })?.name ??
              (row as { toolName?: unknown })?.toolName ??
              "",
          ).trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

/** 期望注册但对方列表里缺失的工具名（保持 expected 顺序）。 */
export function missingToolNames(
  listed: unknown,
  expected: readonly string[],
): string[] {
  const present = new Set(extractToolNames(listed));
  return expected.filter((name) => !present.has(name));
}
