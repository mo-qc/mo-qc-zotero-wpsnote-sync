import { markdownToHtml } from "../analysis/notes";
import { preparePaperKnowledge } from "./index";
import { saveZoteroHtml } from "./render/zoteroHtml";

export async function createPaperKnowledgeNote(item: Zotero.Item) {
  const { preview } = await preparePaperKnowledge(item);
  const markdown = preview.slots
    .map((slot) => `## ${slot.heading}\n\n${slot.rendered}`)
    .join("\n\n");
  const window = Zotero.getMainWindow();
  if (
    !window?.confirm(
      `为「${item.getField("title")}」创建一条新的 Zotero 研读笔记？\n\n${markdown}`,
    )
  )
    return undefined;
  const current = await preparePaperKnowledge(item);
  if (item.deleted || current.preview.payloadDigest !== preview.payloadDigest) {
    throw new Error("研读内容已变化，请重新预览后确认。");
  }
  const note = new Zotero.Item("note");
  note.libraryID = item.libraryID;
  note.parentID = item.id;
  await saveZoteroHtml(
    note,
    `<div data-schema-version="9">${markdownToHtml(markdown)}</div>`,
    { skipNotifier: true },
  );
  return note.id;
}
