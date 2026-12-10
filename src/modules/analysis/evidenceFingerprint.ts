export async function readAttachmentFingerprint(
  attachment: Zotero.Item,
): Promise<string | undefined> {
  try {
    const path = await attachment.getFilePathAsync();
    if (!path) return undefined;
    const stat = await IOUtils.stat(path);
    return `${stat.size}:${stat.lastModified}`;
  } catch {
    return undefined;
  }
}
