/** 取回修改：从 WPS / Craft 拉取远端内容回流为子笔记 */
import { saveZoteroHtml } from "../pko/render/zoteroHtml";
import { getString } from "../../utils/locale";
import { getCraftConfig, hasSyncConnection } from "../../utils/prefs";
import {
  getMappedNote,
  getMappedEntry,
  getCraftMappedEntry,
  recordPullNoteId,
  updateNoteModified,
  PULL_NOTE_MARK,
  mappingKeyFor,
} from "../syncMapping";
import { beginOperation, endOperation } from "../syncEngine";
import { getClient } from "../sync/wpsDestination";
import { semanticXmlToZoteroHtml } from "../../utils/semanticRender";
import { craftMarkdownToZoteroHtml } from "../../utils/craftMarkdown";
import { computeContentHash } from "../../utils/contentHash";
import {
  getCraftClient,
  extractLastModified,
  type CraftBlock,
} from "../craftClient";
import { getSelectedItems } from "../zoteroItem";
/**
 * 从 WPS 拉取笔记内容，写入为该文献的新子笔记（回流）。
 * 不覆盖已有子笔记，避免丢失 Zotero 侧内容。
 * @param itemsArg 指定要拉取的条目；缺省时使用当前选中条目。
 */
/**
 * 把 WPS 笔记里的图片块转成可写入 Zotero 的 data URI。
 *
 * read_note 返回的 `<img>` 是只读标签，只带 fileID、没有可直接使用的 src，
 * 直接转换会被 semanticRender 当作无图降级为占位符。
 *
 * 对齐方式：优先用 XML 自带的 `<img id>`（即块 id，与 read_image 一一对应，
 * 不受容器嵌套影响）；老服务端不带 id 时退回 outline 顶层 image 块按序对齐
 * （嵌套图片会错位，属降级路径）。任何失败均保留原标签（降级为占位）。
 */
export async function resolveWpsImageSources(
  client: ReturnType<typeof getClient>,
  noteId: string,
  xml: string,
): Promise<string> {
  if (!/<img\b/i.test(xml)) return xml;
  try {
    const tags = xml.match(/<img\b[^>]*>/gi) || [];
    const targets = tags
      .map((tag, index) => ({
        tag,
        index,
        id: tag.match(/\bid\s*=\s*["']([^"']*)["']/i)?.[1] || "",
      }))
      .filter(({ tag }) => !/\bsrc\s*=\s*["'](?:https?:|data:)/i.test(tag));
    if (!targets.length) return xml;

    // 带 id 的逐块读取；缺 id 的位置退回 outline 顶层 image 块按序补位
    let fallbackIds: string[] = [];
    if (targets.some((t) => !t.id)) {
      const outline = await client.getNoteOutline(noteId);
      fallbackIds = (outline?.blocks || [])
        .filter((b) => String(b.type || "").toLowerCase() === "image" && b.id)
        .map((b) => b.id);
    }
    const fallbackAligned =
      fallbackIds.length === tags.length &&
      targets.every(({ id, index }) => !id || id === fallbackIds[index]);

    // 单篇最多拉 30 张，避免超大笔记回流把界面卡死；同一块 id 只读一次
    const urlByIndex = new Map<number, string>();
    const urlByBlockId = new Map<string, string>();
    let readCount = 0;
    for (let i = 0; i < targets.length && readCount < 30; i++) {
      const { id, index } = targets[i];
      const blockId = id || (fallbackAligned ? fallbackIds[index] : "");
      if (!blockId) continue;
      try {
        let url = urlByBlockId.get(blockId);
        if (!url) {
          const img = await client.readImage(noteId, blockId);
          url = img.dataUrl;
          if (url) urlByBlockId.set(blockId, url);
        }
        if (url) {
          urlByIndex.set(index, url);
          readCount++;
        }
      } catch (e: any) {
        ztoolkit.log(
          "read_image failed (non-fatal)",
          noteId,
          blockId,
          e?.message || String(e),
        );
      }
    }
    if (!urlByIndex.size) return xml;

    let index = 0;
    return xml.replace(/<img\b[^>]*>/gi, (tag) => {
      const url = urlByIndex.get(index++);
      if (!url) return tag;
      const alt = tag.match(/\balt\s*=\s*["']([^"']*)["']/i)?.[1] || "图片";
      return `<img src="${url}" alt="${alt}"/>`;
    });
  } catch (e: any) {
    ztoolkit.log(
      "resolveWpsImageSources failed (non-fatal)",
      e?.message || String(e),
    );
    return xml;
  }
}

export async function pullFromWps(itemsArg?: Zotero.Item[]) {
  const items = itemsArg?.length ? itemsArg : getSelectedItems();
  if (!items.length) {
    ztoolkit.log("pullFromWps: no items selected");
    return { ok: 0, skipped: 0, failed: 0, started: false };
  }

  const popup = new ztoolkit.ProgressWindow(getString("dialog-generic-title"));
  if (!beginOperation("pull")) {
    popup.createLine({
      text: getString("busy-another-op"),
      type: "fail",
    });
    popup.show();
    popup.startCloseTimer(3000);
    return { ok: 0, skipped: 0, failed: items.length, started: false };
  }
  popup.createLine({
    text: getString("pull-wps-begin", { args: { n: items.length } }),
    progress: 0,
  });
  popup.show();

  let ok = 0;
  let skipped = 0;
  let failed = 0;

  try {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const title = String(item.getField("title") || item.key);
      const percent = Math.round(((i + 1) / items.length) * 100);
      const mapped = getMappedNote(mappingKeyFor(item));
      if (!mapped) {
        skipped++;
        popup.changeLine({
          progress: percent,
          text: getString("pull-skip-unmapped", {
            args: { title: title.slice(0, 30) },
          }),
          type: "warning",
        });
        continue;
      }
      try {
        const client = getClient();
        const { content: xml, title: noteTitle } =
          await client.readNoteSnapshot(mapped.noteId);
        const html = semanticXmlToZoteroHtml(
          await resolveWpsImageSources(client, mapped.noteId, xml),
        );
        if (!html.trim()) throw new Error(getString("pull-empty-wps"));

        // 复用上次回流写入的子笔记（存在且仍是本条目的子笔记时更新，
        // 否则新建），防止重复拉取导致子笔记无限堆积
        let child: Zotero.Item | undefined;
        const key = mappingKeyFor(item);
        const previous = getMappedEntry(key);
        const prevPullId = previous?.pullNoteId;
        if (prevPullId) {
          try {
            const prev = await Zotero.Items.getAsync(Number(prevPullId));
            if (
              prev &&
              !prev.deleted &&
              prev.isNote() &&
              (item.isNote?.() ? !prev.parentID : prev.parentID === item.id) &&
              (previous?.wpsPullSource ?? mapped.noteId) === mapped.noteId &&
              previous?.wpsPullHash === computeContentHash(prev.getNote())
            ) {
              child = prev;
            }
          } catch (e) {
            ztoolkit.log("Load previous pull note failed, will recreate", e);
          }
        }
        if (getMappedNote(key)?.noteId !== mapped.noteId) {
          throw new Error("回拉期间 WPS 关联已变化。");
        }
        if (!child) {
          child = new Zotero.Item("note");
          child.libraryID = item.libraryID;
          if (!item.isNote?.()) child.parentID = item.id;
        }
        await saveZoteroHtml(child, PULL_NOTE_MARK + html);
        recordPullNoteId(
          key,
          String(child.id),
          undefined,
          computeContentHash(child.getNote()),
        );

        // 本地已拿到最新内容，更新改动检测基准，避免下次同步误报
        try {
          const info = await client.getNoteInfo(mapped.noteId);
          if (info.updateTime) {
            updateNoteModified(mappingKeyFor(item), String(info.updateTime));
          }
        } catch (e) {
          ztoolkit.log("updateNoteModified failed (non-fatal)", e);
        }

        ok++;
        popup.changeLine({
          progress: percent,
          text: getString("pull-ok", {
            args: { title: (noteTitle || title).slice(0, 30) },
          }),
          type: "success",
        });
      } catch (e: any) {
        failed++;
        ztoolkit.log("pullFromWps failed", item.key, e?.message || String(e));
        popup.changeLine({
          progress: percent,
          text: getString("pull-failed", {
            args: { title: title.slice(0, 25) },
          }),
          type: "fail",
        });
      }
    }
  } finally {
    endOperation();
  }

  popup.startCloseTimer(4000);
  ztoolkit.log(
    `pullFromWps done: ok=${ok} skipped=${skipped} failed=${failed}`,
  );
  return { ok, skipped, failed, started: true };
}

/** 递归收集 Craft 块树的 markdown 内容（顶层在前、深度优先） */
export function collectCraftBlockMarkdown(root: CraftBlock): string {
  const parts: string[] = [];
  const walk = (blocks: CraftBlock[] | undefined) => {
    for (const b of blocks || []) {
      if (b.markdown) parts.push(String(b.markdown));
      if (b.content?.length) walk(b.content);
    }
  };
  walk(root.content);
  return parts.join("\n\n");
}

/**
 * 从 Craft 拉取文档内容，写入为该文献的回流子笔记（与 pullFromWps 对称）。
 * 子笔记复用逻辑同 pullFromWps：重复拉取不会产生重复笔记。
 * @param itemsArg 指定要拉取的条目；缺省时使用当前选中条目。
 */
export async function pullFromCraft(itemsArg?: Zotero.Item[]) {
  const items = itemsArg?.length ? itemsArg : getSelectedItems();
  if (!items.length) {
    ztoolkit.log("pullFromCraft: no items selected");
    return;
  }

  const popup = new ztoolkit.ProgressWindow(getString("pull-craft-title"));
  const cfg = getCraftConfig();
  if (!cfg.link || !cfg.token) {
    popup.createLine({
      text: getString("pull-craft-unconfigured"),
      type: "fail",
    });
    popup.show();
    popup.startCloseTimer(3000);
    return;
  }
  if (!beginOperation("pull")) {
    popup.createLine({
      text: getString("busy-another-op"),
      type: "fail",
    });
    popup.show();
    popup.startCloseTimer(3000);
    return;
  }
  const client = getCraftClient(cfg.link, cfg.token);
  popup.createLine({
    text: getString("pull-craft-begin", { args: { n: items.length } }),
    progress: 0,
  });
  popup.show();

  let ok = 0;
  let skipped = 0;
  let failed = 0;

  try {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const title = String(item.getField("title") || item.key);
      const percent = Math.round(((i + 1) / items.length) * 100);
      const mapped = getCraftMappedEntry(mappingKeyFor(item));
      if (!mapped?.craftDocId) {
        skipped++;
        popup.changeLine({
          progress: percent,
          text: getString("pull-skip-unmapped", {
            args: { title: title.slice(0, 30) },
          }),
          type: "warning",
        });
        continue;
      }
      try {
        // fetchMetadata 一并带回根块元数据，省掉一次单独的 metadata 请求
        const root = await client.fetchCompleteBlocks(mapped.craftDocId, true);
        const markdown = collectCraftBlockMarkdown(root);
        if (!markdown.trim()) throw new Error(getString("pull-empty-craft"));
        const html = craftMarkdownToZoteroHtml(markdown);
        if (!html.trim()) throw new Error(getString("pull-empty-craft-parse"));
        const hasLayoutLoss = (blocks: CraftBlock[]): boolean =>
          blocks.some(
            (block) =>
              ["page", "card", "table", "whiteboard"].includes(
                block.type || "",
              ) ||
              /<callout\b|<highlight\b/i.test(block.markdown || "") ||
              hasLayoutLoss(block.content || []),
          );
        const warning = hasLayoutLoss(root.content || [])
          ? "部分 Craft 卡片、表格样式或富文本布局已转换为 Zotero 支持的格式。"
          : "";

        const key = mappingKeyFor(item);
        const previous = mapped.craftPullNoteId
          ? await Zotero.Items.getAsync(Number(mapped.craftPullNoteId))
          : undefined;
        if (getCraftMappedEntry(key)?.craftDocId !== mapped.craftDocId) {
          throw new Error("回拉期间 Craft 关联已变化。");
        }
        const canReplace =
          previous &&
          !previous.deleted &&
          previous.isNote() &&
          (item.isNote?.()
            ? !previous.parentID
            : previous.parentID === item.id) &&
          (mapped.craftPullSource ?? mapped.craftDocId) === mapped.craftDocId &&
          mapped.craftPullHash === computeContentHash(previous.getNote());
        const child = canReplace ? previous : new Zotero.Item("note");
        if (!canReplace) {
          child.libraryID = item.libraryID;
          if (!item.isNote?.()) child.parentID = item.id;
        }
        await saveZoteroHtml(
          child,
          PULL_NOTE_MARK + (warning ? `<p>${warning}</p>` : "") + html,
        );
        recordPullNoteId(
          key,
          String(child.id),
          computeContentHash(child.getNote()),
        );

        // 刷新改动检测基准（Craft ISO 时间），避免下次轮询误报；
        // 元数据已随首次 fetchBlocks 返回，直接从 root 提取，不再二次请求
        try {
          const lm = String(extractLastModified(root) || "");
          // 必须写 craft 基准：漏传 target 会把 Craft ISO 写进 WPS 基准，
          // 导致轮询误报 Craft 冲突、且 WPS 变更检测被污染
          if (lm) updateNoteModified(mappingKeyFor(item), lm, "craft");
        } catch (e) {
          ztoolkit.log("updateNoteModified failed (non-fatal)", e);
        }

        ok++;
        popup.changeLine({
          progress: percent,
          text: getString("pull-ok", { args: { title: title.slice(0, 30) } }),
          type: "success",
        });
      } catch (e: any) {
        failed++;
        ztoolkit.log("pullFromCraft failed", item.key, e?.message || String(e));
        popup.changeLine({
          progress: percent,
          text: getString("pull-failed", {
            args: { title: title.slice(0, 25) },
          }),
          type: "fail",
        });
      }
    }
  } finally {
    endOperation();
  }

  popup.startCloseTimer(4000);
  ztoolkit.log(
    `pullFromCraft done: ok=${ok} skipped=${skipped} failed=${failed}`,
  );
}

/** Pull each mapped destination into its own Zotero snapshot. */
export async function pullFromAllTargets(
  itemsArg?: Zotero.Item[],
): Promise<void> {
  const items = itemsArg ?? getSelectedItems();
  const wps = items.filter(
    (item) => getMappedEntry(mappingKeyFor(item))?.noteId,
  );
  const craft = items.filter(
    (item) => getCraftMappedEntry(mappingKeyFor(item))?.craftDocId,
  );
  const readyWps = wps.length && hasSyncConnection("wps");
  const readyCraft = craft.length && hasSyncConnection("craft");
  if (
    !items.length ||
    (!readyWps && !readyCraft) ||
    (wps.length && !readyWps) ||
    (craft.length && !readyCraft)
  ) {
    new ztoolkit.ProgressWindow(addon.data.config.addonName, {
      closeOnClick: true,
      closeTime: 5000,
    })
      .createLine({
        text: getString(
          !items.length
            ? "err-no-selection"
            : wps.length || craft.length
              ? "pull-remote-unconfigured"
              : "pull-no-mapping",
        ),
        type: "warning",
      })
      .show();
  }
  if (readyCraft) await pullFromCraft(craft);
  if (readyWps) await pullFromWps(wps);
}
