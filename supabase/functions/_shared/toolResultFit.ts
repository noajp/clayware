// Result-size discipline for tool outputs (tools-03).
//
// Tools shape their own pages up front (readFile / readNote use readCharsFor,
// listElements returns { items, nextOffset, total }). fitToolResult is the
// final safety net so no tool_result ever arrives at the model as broken,
// mid-JSON sliced text.

export const DEFAULT_TOOL_RESULT_CAP = 40_000;
export const MAX_READ_CHARS = 60_000;
const READ_ENVELOPE_RESERVE = 2_000;
const MIN_READ_CHARS = 4_000;

/** Entry-specific character cap on a single serialized tool result. */
export const ENTRY_RESULT_CAPS: Record<string, number> = {
  panel: 40_000,
  conversation: 40_000,
  element: 40_000,
  external: 60_000,
};

/** Pure. Serialized tool-result character cap for an entry point. */
export function resultCapFor(entry: string): number {
  return ENTRY_RESULT_CAPS[entry] ?? DEFAULT_TOOL_RESULT_CAP;
}

/** Pure. Page size (characters of text) for readFile / readNote under an entry. */
export function readCharsFor(entry: string): number {
  return Math.min(MAX_READ_CHARS, Math.max(MIN_READ_CHARS, resultCapFor(entry) - READ_ENVELOPE_RESERVE));
}

/** Pure. Drops a dangling UTF-16 high surrogate at the slice boundary. */
function safeSlice(text: string, end: number): string {
  if (end <= 0) return "";
  if (end >= text.length) return text;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) return text.slice(0, end - 1);
  return text.slice(0, end);
}

/**
 * Pure. Ensures a serialized JSON string fits within `cap` characters while
 * remaining valid JSON. When `json` exceeds `cap`, returns a valid JSON object
 * `{ truncated: true, totalChars, head }` whose serialized length is <= `cap`
 * (or the minimal `{ truncated: true, totalChars }` when `cap` is tiny).
 */
export function fitToolResultJson(json: string, cap: number = DEFAULT_TOOL_RESULT_CAP): string {
  const limit = Math.max(32, Math.floor(cap));
  if (json.length <= limit) return json;
  const totalChars = json.length;
  const emptyEnvelope = JSON.stringify({ truncated: true, totalChars, head: "" });
  if (emptyEnvelope.length >= limit) {
    return JSON.stringify({ truncated: true, totalChars });
  }
  // Binary search the largest prefix of `json` whose JSON-encoded envelope
  // fits within `limit` (escaping can expand quotes / newlines / control chars).
  let lo = 0;
  let hi = Math.min(json.length, limit - emptyEnvelope.length);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = JSON.stringify({ truncated: true, totalChars, head: safeSlice(json, mid) });
    if (candidate.length <= limit) lo = mid;
    else hi = mid - 1;
  }
  return JSON.stringify({ truncated: true, totalChars, head: safeSlice(json, lo) });
}

/** Pure. Serializes `data` to JSON and bounds it to `cap` as valid JSON. */
export function fitToolResult(data: unknown, cap: number = DEFAULT_TOOL_RESULT_CAP): string {
  const json = JSON.stringify(data) ?? "null";
  return fitToolResultJson(json, cap);
}
