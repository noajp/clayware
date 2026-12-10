// The words of one assistant message, as one Markdown text.
//
// A response that cites web pages arrives as many `text` blocks cut at
// each citation's edges — mid-sentence, or a lone "。". Those blocks
// are one stretch of prose and are joined as they are, with nothing
// added. A block of another kind between two stretches (a search, a
// tool call, thinking) ends a stretch; stretches are separate
// paragraphs.

type Block = { type?: unknown; text?: unknown; [key: string]: unknown };

/** Pure. The message's text: consecutive text blocks joined with no
 *  separator, stretches split by other blocks joined as paragraphs. */
export function replyTextOf(content: readonly Block[] | null | undefined): string {
  const stretches: string[] = [];
  let current: string | null = null;
  for (const block of content ?? []) {
    if (block?.type === "text" && typeof block.text === "string") {
      current = (current ?? "") + block.text;
    } else if (current !== null) {
      stretches.push(current);
      current = null;
    }
  }
  if (current !== null) stretches.push(current);
  return stretches.map((s) => s.trim()).filter(Boolean).join("\n\n");
}
