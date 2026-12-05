// Pure text editing and in-file search helpers (tools-06-edit-grep-glob).
// Used by editFile and readFile(pattern) in _shared/fileTools.ts so models can
// make surgical edits and targeted reads without rewriting whole files.

export type ApplyEditResult =
  | { ok: true; text: string; replacements: number; preview: string }
  | { ok: false; error: string; count: number };

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let idx = 0;
  while (true) {
    const found = haystack.indexOf(needle, idx);
    if (found < 0) break;
    count++;
    idx = found + needle.length;
  }
  return count;
}

function previewAround(text: string, pos: number, len: number, contextLines = 2): string {
  const lines = text.split("\n");
  let offset = 0;
  let startLine = 0;
  let endLine = lines.length - 1;
  const endPos = pos + Math.max(0, len);
  for (let i = 0; i < lines.length; i++) {
    const lineEnd = offset + lines[i].length;
    if (pos >= offset && pos <= lineEnd) startLine = i;
    if (endPos >= offset && endPos <= lineEnd) {
      endLine = i;
      break;
    }
    offset = lineEnd + 1;
  }
  const from = Math.max(0, startLine - contextLines);
  const to = Math.min(lines.length - 1, endLine + contextLines);
  return lines
    .slice(from, to + 1)
    .map((line, i) => `${from + i + 1}: ${line}`)
    .join("\n");
}

/**
 * Pure. Replaces `oldString` with `newString` in `source`.
 * Fails if `oldString` is empty, missing (count 0), or ambiguous (count > 1
 * without `replaceAll: true`).
 */
export function applyEdit(
  source: string,
  oldString: string,
  newString: string,
  replaceAll = false,
): ApplyEditResult {
  if (!oldString) {
    return { ok: false, error: "old_string は空にできません。", count: 0 };
  }
  if (oldString === newString) {
    return { ok: false, error: "old_string と new_string が同じです。", count: 0 };
  }
  const count = countOccurrences(source, oldString);
  if (count === 0) {
    return { ok: false, error: "old_string がファイル内に見つかりませんでした（一致 0 件）。", count: 0 };
  }
  if (count > 1 && !replaceAll) {
    return {
      ok: false,
      error: `old_string が ${count} 件見つかりました。前後を含めて一意にするか、replace_all: true を指定してください。`,
      count,
    };
  }
  const firstIdx = source.indexOf(oldString);
  const text = replaceAll
    ? source.split(oldString).join(newString)
    : `${source.slice(0, firstIdx)}${newString}${source.slice(firstIdx + oldString.length)}`;
  const preview = previewAround(text, firstIdx, newString.length, 2);
  return { ok: true, text, replacements: replaceAll ? count : 1, preview };
}

export interface GrepMatch {
  /** 1-based line number. */
  line: number;
  /** 0-based character offset of the line start in the full text (usable as readFile.offset). */
  offset: number;
  text: string;
  before?: string[];
  after?: string[];
}

export interface GrepResult {
  matches: GrepMatch[];
  totalMatches: number;
  truncated: boolean;
}

const MAX_GREP_PATTERN_CHARS = 200;
const MAX_GREP_LIMIT = 100;

/**
 * Pure. Searches `text` line-by-line for `pattern` (literal substring by default;
 * if `regex: true` is passed, compiles bounded RegExp). Each match includes its
 * 1-based line number and 0-based character `offset` directly usable with `readFile`.
 */
export function grepText(
  text: string,
  pattern: string,
  opts?: { ignoreCase?: boolean; context?: number; limit?: number; regex?: boolean },
): GrepResult | { error: string } {
  const pat = pattern ?? "";
  if (!pat) return { error: "pattern を指定してください。" };
  if (pat.length > MAX_GREP_PATTERN_CHARS) {
    return { error: `pattern は ${MAX_GREP_PATTERN_CHARS} 文字以内にしてください。` };
  }
  const ignoreCase = opts?.ignoreCase === true;
  const context = typeof opts?.context === "number" && opts.context > 0
    ? Math.min(Math.floor(opts.context), 5)
    : 0;
  const limit = typeof opts?.limit === "number" && opts.limit > 0
    ? Math.min(Math.floor(opts.limit), MAX_GREP_LIMIT)
    : 30;

  let matcher: (line: string) => boolean;
  if (opts?.regex) {
    try {
      const re = new RegExp(pat, ignoreCase ? "i" : "");
      matcher = (line) => re.test(line);
    } catch {
      return { error: "正規表現の構文が正しくありません。" };
    }
  } else {
    const needle = ignoreCase ? pat.toLowerCase() : pat;
    matcher = (line) => (ignoreCase ? line.toLowerCase() : line).includes(needle);
  }

  const lines = text.split("\n");
  const lineOffsets: number[] = [];
  let pos = 0;
  for (let i = 0; i < lines.length; i++) {
    lineOffsets.push(pos);
    pos += lines[i].length + 1;
  }

  const matches: GrepMatch[] = [];
  let totalMatches = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!matcher(lines[i])) continue;
    totalMatches++;
    if (matches.length >= limit) continue;
    const before = context > 0 ? lines.slice(Math.max(0, i - context), i) : undefined;
    const after = context > 0 ? lines.slice(i + 1, Math.min(lines.length, i + 1 + context)) : undefined;
    matches.push({
      line: i + 1,
      offset: lineOffsets[i],
      text: lines[i].slice(0, 500),
      ...(before?.length ? { before: before.map((l) => l.slice(0, 500)) } : {}),
      ...(after?.length ? { after: after.map((l) => l.slice(0, 500)) } : {}),
    });
  }

  return {
    matches,
    totalMatches,
    truncated: totalMatches > matches.length,
  };
}
