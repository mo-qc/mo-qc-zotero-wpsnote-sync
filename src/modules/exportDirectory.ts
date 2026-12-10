import { getPref } from "../utils/prefs";

export async function resolveExportDirectory(
  root = getPref("markdownDirectory"),
  subdirectory = getPref("markdownSubdirectory"),
): Promise<string> {
  const path = root.trim();
  if (!path || !PathUtils.isAbsolute(path)) {
    throw new Error("Set an absolute export directory in Preferences");
  }
  const subdir = subdirectory.trim();
  const parts = subdir ? subdir.split(/[\\/]/) : [];
  if (
    parts.some(
      (part) => !part || part === "." || part === ".." || /[:\0]/.test(part),
    )
  ) {
    throw new Error(
      "Enter a relative export subdirectory without parent traversal",
    );
  }
  const directory = parts.length ? PathUtils.join(path, ...parts) : path;
  if ((await IOUtils.stat(directory)).type !== "directory") {
    throw new Error("The export directory must exist");
  }
  return directory;
}

export function resolveExportImagesFolder(
  value = getPref("markdownImagesDirectory"),
): string {
  const folder = value.trim();
  if (folder === "." || folder === ".." || /[\\/:\0]/.test(folder)) {
    throw new Error("Enter a single relative Markdown images directory name");
  }
  return folder;
}

export async function testExportDirectory(
  root: string,
  subdirectory: string,
  images?: string,
): Promise<void> {
  const directory = await resolveExportDirectory(root, subdirectory);
  await probeMarkdownExport(directory, resolveExportImagesFolder(images));
}

export async function probeMarkdownExport(
  directory: string,
  folder: string,
): Promise<void> {
  await probeWrite(directory);
  if (folder) {
    const target = PathUtils.join(directory, folder);
    if (await IOUtils.exists(target)) await probeWrite(target);
  }
}

async function probeWrite(directory: string): Promise<void> {
  const probe = await IOUtils.createUniqueDirectory(
    directory,
    "zotero-export-test",
  );
  try {
    await IOUtils.writeUTF8(PathUtils.join(probe, "probe"), "Zotero export");
  } finally {
    await IOUtils.remove(probe, { recursive: true });
  }
}
