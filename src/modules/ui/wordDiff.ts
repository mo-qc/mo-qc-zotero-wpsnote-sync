export type DiffToken = { kind: "same" | "insert" | "delete"; text: string };

/** Bounded Myers-style LCS for review presentation, with explicit size guard. */
export function wordDiff(before: string, after: string): DiffToken[] {
  const a = before.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [];
  const b = after.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [];
  if ((a.length + 1) * (b.length + 1) > 250000)
    return [
      { kind: "delete", text: before },
      { kind: "insert", text: after },
    ];
  const dp: Uint32Array[] = Array.from(
    { length: a.length + 1 },
    () => new Uint32Array(b.length + 1),
  );
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      dp[i][j] =
        a[i] === b[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: DiffToken[] = [];
  const push = (kind: DiffToken["kind"], text: string) => {
    const last = out[out.length - 1];
    if (last?.kind === kind) last.text += text;
    else out.push({ kind, text });
  };
  let i = 0,
    j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push("same", a[i++]);
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) push("delete", a[i++]);
    else push("insert", b[j++]);
  }
  while (i < a.length) push("delete", a[i++]);
  while (j < b.length) push("insert", b[j++]);
  return out;
}
