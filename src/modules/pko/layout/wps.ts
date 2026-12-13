import { CRAFT_ANNOTATION_COLORS } from "../../../utils/craftLayout";
import type { PresentationProfile } from "../../../types/layout";
import type { LayoutBlock } from "../../../types/layout";
import { markdownToWpsXml } from "../../../utils/markdown";
import { escapeXml } from "../../../utils/xmlHelpers";

function decodeLayoutText(value: string): string {
  const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">" };
  return value
    .replace(/\\([\\`*_[\]#~])/g, "$1")
    .replace(/&(amp|lt|gt);/g, (_, key: string) => entities[key]);
}

/** Adapt the normalized layout to the existing WPS XML converter. No I/O. */
export function renderWpsLayout(
  blocks: readonly LayoutBlock[],
  theme: "light" | "dark" = "light",
  profile?: PresentationProfile,
) {
  const diagnostics: string[] = [];
  const xml = blocks
    .map(({ role, markdown, paletteRole }) => {
      const dark = theme === "dark";
      const override =
        paletteRole && profile?.palette[paletteRole][dark ? 1 : 0];
      const shade = (fallback: string) =>
        override && /^#[0-9a-f]{6}$/i.test(override) ? override : fallback;
      if (["title", "section", "heading", "difference"].includes(role)) {
        const match =
          /^(#{1,4}) <highlight color="(#[0-9a-f]{6})" colorDark="(#[0-9a-f]{6})">([^<>]*)<\/highlight>$/i.exec(
            markdown,
          );
        if (match) {
          const tag = `h${match[1].length}`;
          return `<${tag}><span fontColor="${shade(match[dark ? 3 : 2])}">${escapeXml(decodeLayoutText(match[4]))}</span></${tag}>`;
        }
        const plain = /^(#{1,4}) ([^\r\n]+)$/.exec(markdown);
        if (plain) {
          const tag = `h${plain[1].length}`;
          return `<${tag}>${escapeXml(decodeLayoutText(plain[2]))}</${tag}>`;
        }
      }
      if (role === "annotation_group" && markdown.startsWith("### "))
        return `<h3>${escapeXml(decodeLayoutText(markdown.slice(4)))}</h3>`;
      if (role === "annotation_head" && markdown.startsWith("#### "))
        return `<h4>${escapeXml(decodeLayoutText(markdown.slice(5)))}</h4>`;
      if (role === "annotation_text") {
        const lines = markdown.split("\n").map((line) => {
          const match =
            /^> <highlight color="(#[0-9a-f]{6})" colorDark="(#[0-9a-f]{6})">([^<>]*)<\/highlight>$/i.exec(
              line,
            );
          const named =
            /^> <highlight color="(yellow|red|green|blue|purple|pink|gray)">([^<>]*)<\/highlight>$/.exec(
              line,
            );
          if (named) {
            const hex = Object.entries(CRAFT_ANNOTATION_COLORS).find(
              ([, [, shade]]) => shade === named[1],
            )?.[0];
            if (hex)
              return `<span fontHighlightColor="${hex}">${escapeXml(decodeLayoutText(named[2]))}</span>`;
          }
          return match
            ? `<span fontHighlightColor="${shade(match[dark ? 2 : 1])}">${escapeXml(decodeLayoutText(match[3]))}</span>`
            : escapeXml(decodeLayoutText(line.replace(/^> ?/, "")));
        });
        return `<blockquote>${lines.join("<br/>")}</blockquote>`;
      }
      if (
        [
          "annotation_comment",
          "annotation_caption",
          "figure_caption",
          "caption",
        ].includes(role)
      ) {
        const caption = /^<caption>([^<>]*)<\/caption>$/.exec(markdown);
        if (caption) {
          const text =
            role === "annotation_caption"
              ? caption[1].replace(
                  /^(📄 )\[((?:\\.|[^\]\\])*)\]\(zotero:\/\/open-pdf\/(?:library|groups\/\d+)\/items\/[A-Z0-9]{8}\?page=\d+(?:(?:&|&amp;)annotation=[A-Z0-9]{8})?\)/i,
                  (_, prefix: string, label: string) => {
                    diagnostics.push("wps-zotero-link-text-only");
                    return prefix + label;
                  },
                )
              : caption[1];
          return `<p>${escapeXml(decodeLayoutText(text))}</p>`;
        }
      }
      if (role === "callout") {
        const value = /^<callout>([^<>]*)<\/callout>$/.exec(markdown);
        if (value)
          return `<blockquote>${escapeXml(decodeLayoutText(value[1]))}</blockquote>`;
      }
      if (role === "evidence_item") {
        const match =
          /^- <highlight color="(#[0-9a-f]{6})" colorDark="(#[0-9a-f]{6})">([^<>]*)<\/highlight> · ([^<>]*)$/i.exec(
            markdown,
          );
        if (match)
          return `<p listType="bullet" listLevel="0"><span fontColor="${shade(match[dark ? 2 : 1])}">${escapeXml(decodeLayoutText(match[3]))}</span> · ${escapeXml(decodeLayoutText(match[4]))}</p>`;
      }
      if (role === "web_source")
        return `<p>${escapeXml(decodeLayoutText(markdown.replace(/<br\/>/g, "\n")))}</p>`;
      if (role === "separator") return "<hr/>";
      if (["paragraph", "finding"].includes(role))
        return `<p>${escapeXml(decodeLayoutText(markdown))}</p>`;
      const normalized = markdown.replace(
        /\[([^\]\r\n]+)\]\(zotero:\/\/[^)]+\)/gi,
        (_, label: string) => {
          diagnostics.push("wps-zotero-link-text-only");
          return label;
        },
      );
      return markdownToWpsXml(normalized);
    })
    .join("");
  return { xml, diagnostics };
}
