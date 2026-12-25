import { resolveExportDirectory } from "../exportDirectory";
import { getString } from "../../utils/locale";
import { findAnalysisNote } from "../analysis/notes";
import {
  exportMarkdown,
  exportHostCopy,
  type HostExportFormat,
} from "../exportSuite";
import { getSelectedItems } from "../zoteroItem";

export async function exportMarkdownSelection(
  items = getSelectedItems(),
): Promise<void> {
  const [item, extra] = items;
  await exportMarkdownItem(extra ? undefined : item);
}

export async function exportMarkdownItem(item?: Zotero.Item): Promise<void> {
  await exportItems(item ? [item] : [], "md");
}

export async function exportItems(
  items: Zotero.Item[],
  format: "md" | HostExportFormat,
): Promise<void> {
  const popup = new ztoolkit.ProgressWindow(getString("menu-export-copy"), {
    closeOnClick: true,
    closeTime: 8000,
  });
  try {
    if (!items.length || (format !== "tex" && items.length !== 1)) {
      throw new Error("Select an eligible Zotero item for export");
    }
    const notes: Zotero.Item[] = [];
    for (const item of items) {
      const note = item.deleted
        ? null
        : item.isNote()
          ? item
          : item.isRegularItem()
            ? await findAnalysisNote(item)
            : null;
      if (!note) throw new Error("No analysis note is available for export");
      notes.push(note);
    }
    const dir = await resolveExportDirectory();
    let name = `${notes[0].key}.md`;
    if (format === "md")
      await exportMarkdown(notes[0], PathUtils.join(dir, name));
    else name = PathUtils.filename(await exportHostCopy(notes, dir, format));
    popup.createLine({ text: name, type: "success" }).show();
  } catch (error) {
    popup.createLine({ text: String(error), type: "fail" }).show();
  }
}
