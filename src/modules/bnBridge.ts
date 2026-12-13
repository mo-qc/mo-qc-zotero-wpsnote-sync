/** Read-only Better Notes boundary. Resolve the host on every call. */
export function inspectNoteShell(noteId: number) {
  const api = (Zotero as any).BetterNotes?.api;
  return {
    occupied: Boolean(api?.editor?.getEditorInstance?.(noteId)),
    shell: api?.sync?.getNoteStatus?.(noteId) as
      | { meta?: string; tail?: string }
      | undefined,
  };
}

export function parseBetterNotesLink(
  link: string,
): { libraryID: number; noteKey?: string } | undefined {
  try {
    const result = getBetterNotesMethod("convert.link2params")?.(link);
    if (
      !result ||
      !Number.isSafeInteger(result.libraryID) ||
      result.libraryID <= 0 ||
      typeof result.noteKey !== "string" ||
      !result.noteKey.trim()
    )
      return undefined;
    return { libraryID: result.libraryID, noteKey: result.noteKey };
  } catch {
    return undefined;
  }
}

export function getBetterNotesEditorApi() {
  const host = (Zotero as any).BetterNotes;
  return host?.data?.alive && host?.data?.initialized ? host.api?.editor : null;
}

export function getBetterNotesMethod(
  path: string,
): ((...args: any[]) => any) | undefined {
  const parts = path.split(".");
  try {
    let owner = (Zotero as any).BetterNotes?.api;
    for (const part of parts.slice(0, -1)) owner = owner?.[part];
    const method = owner?.[parts[parts.length - 1]];
    return typeof method === "function" ? method.bind(owner) : undefined;
  } catch {
    // A throwing getter must not hide independent capabilities.
    return undefined;
  }
}

export function inspectBetterNotesCapabilities() {
  const paths = [
    "convert.content2diff",
    "note.getNoteTreeFlattened",
    "relation.getRelations",
    "relation.addRelation",
    "relation.removeRelation",
    "$export.saveDocx",
    "$export.saveFreeMind",
    "convert.note2md",
    "convert.note2latex",
  ];
  return Object.fromEntries(
    paths.map((path) => [path, Boolean(getBetterNotesMethod(path))]),
  );
}

export function callBetterNotes(path: string, ...args: any[]) {
  const method = getBetterNotesMethod(path);
  if (!method) throw new Error(`Better Notes method unavailable: ${path}`);
  return method(...args);
}

export function supportsSafeLatexExport() {
  if (!getBetterNotesMethod("convert.note2latex")) return false;
  const api = (Zotero as any).BetterNotes?.api;
  try {
    const key = "[ExportLatexFileContent]";
    const configured = getBetterNotesMethod("template.getTemplateText")?.(key);
    const effective =
      configured ||
      api?.template?.DEFAULT_TEMPLATES?.find(
        (entry: { name: string }) => entry.name === key,
      )?.text;
    return effective === "${{\n  return latexContent;\n}}$";
  } catch {
    return false;
  }
}
