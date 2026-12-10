type SaveOptions = Parameters<Zotero.Item["saveTx"]>[0];

export async function saveZoteroItem(item: Zotero.Item, options?: SaveOptions) {
  return options === undefined ? item.saveTx() : item.saveTx(options);
}

export async function saveZoteroHtml(
  note: Zotero.Item,
  html: string,
  options?: SaveOptions,
) {
  note.setNote(html);
  return saveZoteroItem(note, options);
}
