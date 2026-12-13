/** Split at sentence boundaries without discarding whitespace or cutting a sentence. */
export function splitLayoutSentences(text: string, limit = 1500): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const sentence of text.match(
    /[^。！？；.!?;]*[。！？；.!?;]+|[^。！？；.!?;]+$/gu,
  ) ?? []) {
    if (current && current.length + sentence.length > limit) {
      chunks.push(current);
      current = "";
    }
    current += sentence;
  }
  if (current) chunks.push(current);
  return chunks;
}
