export const PREFERENCES_PANE_ID = "zws-literature-note-settings";

export function openSyncSettings() {
  return Zotero.Utilities.Internal.openPreferences(PREFERENCES_PANE_ID);
}
