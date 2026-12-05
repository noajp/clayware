// The draft step's throttle (S2): a chat turn's model calls stream, and
// the growing answer is written to a draft step the panel's live
// display reads — but a step write per token would flood the table, so
// the draft flushes on a rhythm: about every 750 ms, or every 200 new
// characters, whichever comes first. Pure, so the rhythm is pinned.

export const DRAFT_FLUSH_MS = 750;
export const DRAFT_FLUSH_CHARS = 200;

/**
 * Pure. Whether the draft's accumulated text should be written now.
 * Nothing new is never due; the first text is due at once (the
 * caller's last flush sits at the epoch), so a live display starts
 * with the answer's first words rather than after a silent second.
 */
export function draftDue(lastFlushAt: number, lastFlushLength: number, now: number, length: number): boolean {
  if (length <= lastFlushLength) return false;
  return now - lastFlushAt >= DRAFT_FLUSH_MS || length - lastFlushLength >= DRAFT_FLUSH_CHARS;
}

/**
 * Pure (run-stream-draft). Incrementally extracts the decoded string value of a
 * named top-level JSON string field (`content`, `message`, `title`, …) from a
 * partial `input_json_delta` buffer, handling JSON escapes and incomplete
 * trailing quotes/escapes safely without throwing.
 */
export function partialStringField(partialJson: string, fieldName: string): string | null {
  if (!partialJson || !fieldName) return null;
  const keyRe = new RegExp(`"${fieldName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"\\s*:\\s*"`);
  const m = keyRe.exec(partialJson);
  if (!m) return null;
  let i = m.index + m[0].length;
  let out = "";
  while (i < partialJson.length) {
    const ch = partialJson[i];
    if (ch === '"') return out;
    if (ch === "\\") {
      if (i + 1 >= partialJson.length) return out;
      const next = partialJson[i + 1];
      if (next === "n") { out += "\n"; i += 2; continue; }
      if (next === "r") { out += "\r"; i += 2; continue; }
      if (next === "t") { out += "\t"; i += 2; continue; }
      if (next === '"' || next === "\\" || next === "/") { out += next; i += 2; continue; }
      if (next === "u") {
        if (i + 6 > partialJson.length) return out;
        const hex = partialJson.slice(i + 2, i + 6);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 6;
          continue;
        }
      }
      out += next;
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}
