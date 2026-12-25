export const craftInlineToken =
  /\$[^$\r\n]+\$|(?<![^\s(（<;；,:])(?:[a-z0-9+_.-]|\\_)+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?![\w@-]|\.[\w.-])|(?<![\w/.])(?:https?:[ \t]*\/\/|www\.)[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[a-z0-9._~/%-]*[a-z0-9~/%-])?(?![\w/~%?#=&-]|\.[\w.-])/gi;

/** Split at sentence boundaries without cutting an inline formula or address. */
export function splitLayoutSentences(text: string, limit = 1500): string[] {
  const chunks: string[] = [];
  let current = "";
  const boundaries = text.replace(craftInlineToken, (token) =>
    token.replace(/[。！？；.!?;]/g, " "),
  );
  for (const match of boundaries.matchAll(
    /[^。！？；.!?;]*[。！？；.!?;]+|[^。！？；.!?;]+$/gu,
  )) {
    const sentence = text.slice(match.index, match.index + match[0].length);
    if (current && current.length + sentence.length > limit) {
      chunks.push(current);
      current = "";
    }
    current += sentence;
  }
  if (current) chunks.push(current);
  return chunks;
}
