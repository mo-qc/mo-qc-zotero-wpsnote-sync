const domains = {
  craftSubpageThreshold: { min: 50, max: 1000, zero: false },
  reauthorPollSeconds: { min: 30, max: 3600, zero: true },
  candidateRetentionDays: { min: 0, max: 2147483647, zero: true },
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
