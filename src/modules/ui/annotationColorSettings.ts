import { getString } from "../../utils/locale";
import { getPref, setPref } from "../../utils/prefs";

const bound = new WeakSet<Element>();
const colors = [
  ["#ffd400", "pref-color-yellow"],
  ["#ff6666", "pref-color-red"],
  ["#5fb236", "pref-color-green"],
  ["#2ea8e5", "pref-color-blue"],
  ["#a28ae5", "pref-color-purple"],
  ["#e56eee", "pref-color-pink"],
  ["#f19837", "pref-color-orange"],
  ["#aaaaaa", "pref-color-gray"],
] as const;

export function bindAnnotationColorSettings(
  doc: Document,
  refresh: () => void,
) {
  const mount = doc.getElementById("zws-color-groups");
  const status = doc.getElementById("zws-color-groups-status");
  if (!mount || !status || bound.has(mount)) return;
  bound.add(mount);
  let mapping: Record<string, unknown> | null;
  try {
    const raw = String(getPref("colorSemanticMap") || "");
    const parsed: unknown = raw.trim() ? JSON.parse(raw) : {};
    mapping =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
  } catch {
    mapping = null;
  }
  const html = <K extends keyof HTMLElementTagNameMap>(tag: K) =>
    doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      tag,
    ) as HTMLElementTagNameMap[K];
  const render = () => {
    mount.replaceChildren();
    const reset = html("button");
    reset.type = "button";
    reset.textContent = getString("pref-color-map-reset");
    reset.addEventListener("click", () => {
      mapping = {};
      setPref("colorSemanticMap", "");
      render();
      status.textContent = getString("pref-color-map-saved");
      refresh();
    });
    mount.append(reset);
    if (!mapping) {
      status.textContent = getString("pref-color-map-invalid");
      return;
    }
    const labels = new Map<string, string>(
      colors.map(([color, key]) => [color, getString(key)]),
    );
    for (const [key, value] of Object.entries(mapping)) {
      const color = key.trim().toLowerCase();
      if (/^#[0-9a-f]{3,8}$/.test(color) && typeof value === "string")
        if (!labels.has(color)) labels.set(color, color);
    }
    let index = 0;
    for (const [color, label] of labels) {
      const row = html("div");
      row.className = "zws-field";
      const caption = html("label");
      const input = html("input");
      input.type = "text";
      input.id = `zws-color-name-${index++}`;
      input.dataset.color = color;
      caption.htmlFor = input.id;
      caption.textContent = `${label} · ${color}`;
      input.placeholder = label;
      input.setAttribute("aria-describedby", "zws-color-groups-status");
      input.setAttribute(
        "aria-label",
        getString("pref-color-group-name", {
          args: { color: `${label} ${color}` },
        }),
      );
      for (const [key, value] of Object.entries(mapping))
        if (key.trim().toLowerCase() === color && typeof value === "string")
          input.value = value;
      input.addEventListener("input", () => {
        for (const key of Object.keys(mapping!))
          if (key.trim().toLowerCase() === color) delete mapping![key];
        const name = input.value.trim();
        if (name) mapping![color] = name;
        setPref(
          "colorSemanticMap",
          Object.keys(mapping!).length ? JSON.stringify(mapping) : "",
        );
        status.textContent = getString("pref-color-map-saved");
        refresh();
      });
      row.append(caption, input);
      mount.append(row);
    }
  };
  render();
}
