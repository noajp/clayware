// What an answer's body shows when the sources it drew on already stand
// under it as links.

const SOURCE_HEADING = /^\s*(?:#{1,6}\s*)?(?:\*\*|__)?\s*(?:出典|参考(?:資料|文献|サイト|URL)?|ソース|sources?|references?)\s*(?:\*\*|__)?\s*[:：]?\s*(?:\*\*|__)?\s*$/i;
const LIST_ITEM = /^\s*(?:[-*・•]|\d+[.)])\s+\S/;

/** Pure. The answer without a closing source list — a heading such as
 *  "出典:" followed only by list items, as its last paragraph — which
 *  would repeat the source links shown under the answer. Anything else
 *  is left as written. */
export function withoutSourceList(content: string): string {
  const paragraphs = content.trimEnd().split(/\n[ \t]*\n/);
  const linesOf = (p: string | undefined) => (p ?? '').split('\n').filter((l) => l.trim());
  const last = linesOf(paragraphs[paragraphs.length - 1]);
  const isList = (lines: string[]) => lines.length > 0 && lines.every((l) => LIST_ITEM.test(l));
  // The heading and its list in one paragraph, or the heading alone
  // with the list as the paragraph after it.
  let cut = 0;
  if (last.length >= 2 && SOURCE_HEADING.test(last[0]) && isList(last.slice(1))) cut = 1;
  else if (isList(last)) {
    const before = linesOf(paragraphs[paragraphs.length - 2]);
    if (before.length === 1 && SOURCE_HEADING.test(before[0])) cut = 2;
  }
  if (cut === 0 || paragraphs.length <= cut) return content;
  return paragraphs.slice(0, -cut).join('\n\n').trimEnd();
}
