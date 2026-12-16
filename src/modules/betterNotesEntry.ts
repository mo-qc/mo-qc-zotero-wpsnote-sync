import { dispatchUiAction } from "./ui/dispatcher";
import { config } from "../../package.json";
import { getString } from "../utils/locale";
import { getBetterNotesEditorApi } from "./bnBridge";
import { analyzeSelection } from "./ui/menu";

const paneID = "wpsnote-sync-links";
const commandID = "wpsnote-sync-quick";
const analysisLabel = "menu-analysis-item";
const icon = `chrome://${config.addonRef}/content/icons/favicon.png`;
type EditorContext = { _item?: Zotero.Item };
let retry: ReturnType<typeof setTimeout> | undefined;
let registration: { editor: any; pane: boolean; command: boolean } | undefined;

function paperFor(note?: Zotero.Item): Zotero.Item | undefined {
  const item = note?.parentItem;
  return item?.isRegularItem() && !item.deleted ? item : undefined;
}

function analyzePaper(paper: Zotero.Item) {
  return dispatchUiAction("generate", () => analyzeSelection([paper]));
}

function renderEntry({ body, item }: { body: Element; item?: Zotero.Item }) {
  const button = body.querySelector<HTMLButtonElement>("button");
  if (!button) return;
  const paper = paperFor(item);
  button.textContent = getString(analysisLabel);
  button.disabled = !paper;
  button.onclick = paper ? () => analyzePaper(paper) : null;
}

export function registerBnEntry(attempt = 0): void {
  if (attempt === 0 && retry !== undefined) return;
  const editor = getBetterNotesEditorApi();
  if (!editor) {
    if (attempt < 30) {
      retry = setTimeout(() => {
        retry = undefined;
        registerBnEntry(attempt + 1);
      }, 1000);
    }
    return;
  }
  if (registration?.editor === editor) return;
  unregisterBnEntry();
  registration = { editor, pane: false, command: false };
  if (
    typeof editor.registerSection === "function" &&
    typeof editor.unregisterSection === "function"
  ) {
    registration.pane =
      editor.registerSection({
        paneID,
        pluginID: config.addonID,
        header: { icon, darkIcon: icon, l10nID: analysisLabel },
        bodyXHTML:
          '<button xmlns="http://www.w3.org/1999/xhtml" type="button"></button>',
        shouldMount: (context: EditorContext, host: Element) =>
          !host.classList.contains("bn-note-preview") &&
          Boolean(paperFor(context._item)),
        onRender: renderEntry,
      }) === paneID;
  }
  if (
    typeof editor.registerMagicKeyCommand === "function" &&
    typeof editor.unregisterMagicKeyCommand === "function"
  ) {
    registration.command =
      editor.registerMagicKeyCommand({
        id: commandID,
        title: getString(analysisLabel),
        icon,
        enabled: (context: EditorContext) => Boolean(paperFor(context._item)),
        handler: async (context: EditorContext) => {
          const paper = paperFor(context._item);
          if (paper) await analyzePaper(paper);
        },
      }) === commandID;
  }
}

export function unregisterBnEntry(): void {
  if (retry !== undefined) clearTimeout(retry);
  retry = undefined;
  const previous = registration;
  registration = undefined;
  if (!previous) return;
  try {
    if (previous.pane) previous.editor.unregisterSection(paneID);
  } finally {
    if (previous.command) previous.editor.unregisterMagicKeyCommand(commandID);
  }
}
