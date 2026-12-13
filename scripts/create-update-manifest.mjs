import { readFile, writeFile } from "node:fs/promises";

const pkg = JSON.parse(await readFile("package.json", "utf8"));
const manifest = JSON.parse(
  await readFile(".scaffold/build/addon/manifest.json", "utf8"),
);
const { id, strict_min_version, strict_max_version } =
  manifest.applications.zotero;
if (manifest.version !== pkg.version || id !== pkg.config.addonID) {
  throw new Error("Built manifest does not match package version or addon ID");
}
const channel = pkg.version.includes("-") ? "update-beta.json" : "update.json";
const update = {
  addons: {
    [id]: {
      updates: [
        {
          version: pkg.version,
          update_link: `https://github.com/mo-qc/mo-qc-zotero-wpsnote-sync/releases/download/v${pkg.version}/zotero-wps-craft-notes-sync.xpi`,
          applications: {
            zotero: { strict_min_version, strict_max_version },
          },
        },
      ],
    },
  },
};
const outputName = `update-${channel.slice("update-".length)}`;
await writeFile(
  `.scaffold/build/${outputName}`,
  JSON.stringify(update, null, 2) + "\n",
);
