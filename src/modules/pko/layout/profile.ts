import type { PresentationProfile } from "../../../types/layout";

export const defaultPresentationProfile = {
  id: "native-v1",
  palette: {
    title: ["#1e3a5f", "#bfdbfe"],
    abstract: ["#d6f5f0", "#134e4a"],
    notes: ["#fef3c7", "#78350f"],
    annotations: ["#ede9fe", "#4c1d95"],
    analysis: ["#e0f2fe", "#075985"],
    details: ["#e2e8f0", "#334155"],
    caption: ["#f0f0f0", "#e2e8f0"],
    meta: ["#2563eb", "#93c5fd"],
    count: ["#64748b", "#94a3b8"],
    difference: ["#fee2e2", "#991b1b"],
  },
} as const satisfies PresentationProfile;

/** Empty preference selects defaults; invalid overrides must not be persisted. */
export function parsePresentationProfile(
  raw: string,
): PresentationProfile | null {
  if (!raw.trim()) return defaultPresentationProfile;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return null;
    const palette: Record<
      keyof PresentationProfile["palette"],
      readonly [string, string]
    > = { ...defaultPresentationProfile.palette };
    for (const [role, pair] of Object.entries(parsed)) {
      if (!Object.hasOwn(palette, role) || !pair || typeof pair !== "object")
        return null;
      const { color, colorDark } = pair;
      const shade = /^#[0-9a-f]{6}$/i;
      if (
        typeof color !== "string" ||
        typeof colorDark !== "string" ||
        !shade.test(color) ||
        !shade.test(colorDark)
      )
        return null;
      palette[role as keyof typeof palette] = [color, colorDark];
    }
    return { id: "native-v1-custom", palette };
  } catch {
    return null;
  }
}
