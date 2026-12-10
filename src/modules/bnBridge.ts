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
  const convert = (Zotero as any).BetterNotes?.api?.convert;
  if (typeof convert?.link2params !== "function") return undefined;
  const result = convert.link2params(link);
  return { libraryID: result?.libraryID ?? -1, noteKey: result?.noteKey };
}

export function getBetterNotesEditorApi() {
  const host = (Zotero as any).BetterNotes;
  return host?.data?.alive && host?.data?.initialized ? host.api?.editor : null;
}
