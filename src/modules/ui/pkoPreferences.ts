const domains = {
  craftSubpageThreshold: { min: 50, max: 1000, fallback: 200, zero: false },
  reauthorPollSeconds: { min: 30, max: 3600, fallback: 120, zero: true },
  candidateRetentionDays: { min: 0, max: 2147483647, fallback: 0, zero: true },
} as const;

export type PkoNumberKey = keyof typeof domains;

export function parsePkoNumber(
  key: PkoNumberKey,
  raw: string,
): number | undefined {
  if (!/^\d+$/.test(raw)) return undefined;
  const value = Number(raw);
  const { min, max, zero } = domains[key];
  return (zero && value === 0) || (value >= min && value <= max)
    ? value
    : undefined;
}

export function bindPkoNumberPreferences(
  win: Window,
  prefs: {
    read(key: PkoNumberKey): number;
    write(key: PkoNumberKey, value: number): void;
    observe(key: PkoNumberKey, refresh: () => void): () => void;
  },
): void {
  for (const key of Object.keys(domains) as PkoNumberKey[]) {
    const input = win.document.getElementById(
      `zws-${key}`,
    ) as HTMLInputElement | null;
    if (!input) continue;
    const refresh = () => {
      input.value = String(
        parsePkoNumber(key, String(prefs.read(key))) ?? domains[key].fallback,
      );
    };
    refresh();
    input.addEventListener("change", () => {
      const value = parsePkoNumber(key, input.value);
      if (value !== undefined && value !== prefs.read(key))
        prefs.write(key, value);
      refresh();
    });
    const unobserve = prefs.observe(key, refresh);
    win.addEventListener("unload", unobserve, { once: true });
  }
}
