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

const BLOCK_START = /^\s*(?:[-*+・•]\s|\d+[.)]\s|#{1,6}\s|>|\||```|~~~)/;

/** Pure. A cited answer saved before its text pieces were joined: each
 *  citation's edge became a line break, leaving "。" on a line of its own
 *  and list items cut after "は、". Within a paragraph a line that does
 *  not start a block of its own (a list item, heading, quote, table row
 *  or code fence) runs on from the line before, with nothing added —
 *  Markdown's own reading of a soft line break, without the space CJK
 *  text does not use. Code and tables are left as they are. */
export function joinCitedLines(content: string): string {
  const out: string[] = [];
  let fenced = false;
  for (const line of content.split('\n')) {
    const fence = /^\s*(?:```|~~~)/.test(line);
    const prev = out[out.length - 1];
    const runsOn = !fenced && !fence && prev !== undefined && prev.trim() !== '' && line.trim() !== ''
      && !BLOCK_START.test(line) && !/^\s*\|/.test(prev) && !/^\s*(?:#{1,6}\s|```|~~~)/.test(prev);
    if (runsOn) out[out.length - 1] = prev + line.trimStart();
    else out.push(line);
    if (fence) fenced = !fenced;
  }
  return out.join('\n');
}

const MAX_LEAD = 80;

/** Pure. An answer's opening line, when it stands as one: a short plain
 *  paragraph, not a heading, list, table or code. It is set above the rest. */
export function leadOf(text: string): { lead: string; rest: string } | null {
  const body = text.trimStart();
  const cut = body.search(/\n[ \t]*\n/);
  const lead = (cut < 0 ? body : body.slice(0, cut)).trim();
  if (!lead || lead.length > MAX_LEAD || lead.includes('\n') || BLOCK_START.test(lead)) return null;
  return { lead, rest: cut < 0 ? '' : body.slice(cut).trimStart() };
}
