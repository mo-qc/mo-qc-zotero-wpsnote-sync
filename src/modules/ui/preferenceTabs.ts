export function nextPreferenceTab(key: string, index: number, count: number) {
  if (index < 0 || count < 1) return undefined;
  switch (key) {
    case "ArrowLeft":
      return (index + count - 1) % count;
    case "ArrowRight":
      return (index + 1) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return undefined;
  }
}

export function bindPreferenceTabs(doc: Document): void {
  const bar = doc.querySelector(".zws-tab-bar");
  if (!bar) return;
  const tabs = Array.from(
    bar.querySelectorAll(".zws-tab"),
  ) as HTMLButtonElement[];
  const panels = Array.from(
    doc.querySelectorAll(".zws-tab-panel"),
  ) as HTMLElement[];
  function activate(tab: HTMLButtonElement) {
    for (const button of tabs) {
      button.classList.toggle("active", button === tab);
      button.setAttribute("aria-selected", String(button === tab));
      button.tabIndex = button === tab ? 0 : -1;
    }
    for (const panel of panels) {
      const active = panel.dataset.panel === tab.dataset.tab;
      panel.classList.toggle("active", active);
      panel.hidden = !active;
      if (active && doc.defaultView)
        panel.dispatchEvent(
          new doc.defaultView.Event("zws-settings-activated"),
        );
    }
  }
  for (const [index, tab] of tabs.entries()) {
    const panel = panels.find((p) => p.dataset.panel === tab.dataset.tab);
    if (!panel) continue;
    tab.id = `zws-settings-tab-${tab.dataset.tab}`;
    panel.id = `zws-settings-panel-${tab.dataset.tab}`;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", panel.id);
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tab.id);
    tab.addEventListener("click", () => activate(tab));
    tab.addEventListener("keydown", (rawEvent) => {
      const event = rawEvent as KeyboardEvent;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
        return;
      const next = nextPreferenceTab(event.key, index, tabs.length);
      if (next === undefined) return;
      event.preventDefault();
      activate(tabs[next]);
      tabs[next].focus();
    });
  }
  const initial =
    tabs.find((tab) => tab.classList.contains("active")) ?? tabs[0];
  if (initial) activate(initial);
}

export function readPreferenceDisclosure(raw: string): Map<string, boolean> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return new Map();
    return new Map(
      Object.entries(parsed).filter(
        (entry): entry is [string, boolean] => typeof entry[1] === "boolean",
      ),
    );
  } catch {
    return new Map();
  }
}

const boundDisclosures = new WeakSet<HTMLDetailsElement>();

export function bindPreferenceDisclosure(
  doc: Document,
  read: () => string,
  write: (value: string) => void,
) {
  for (const section of doc.querySelectorAll<HTMLDetailsElement>(
    "details[data-zws-disclosure]",
  )) {
    if (boundDisclosures.has(section)) continue;
    const key = section.dataset.zwsDisclosure;
    if (!key) continue;
    boundDisclosures.add(section);
    section.open = readPreferenceDisclosure(read()).get(key) === true;
    section.addEventListener("toggle", () => {
      const current = readPreferenceDisclosure(read());
      if ((current.get(key) === true) === section.open) return;
      current.set(key, section.open);
      write(JSON.stringify(Object.fromEntries(current)));
    });
  }
}
