export function parseRetryAfter(value: string | null, now = Date.now()) {
  if (value && /^\d+$/.test(value)) return Number(value) * 1000;
  const date = value ? Date.parse(value) : NaN;
  return Number.isFinite(date)
    ? Math.max(0, date - now)
    : 1000 + Math.floor(Math.random() * 500);
}

export function field(value: unknown, name: string): unknown {
  return value && typeof value === "object"
    ? Reflect.get(value, name)
    : undefined;
}
