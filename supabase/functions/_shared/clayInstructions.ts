// clay-instructions: Pure helpers for validating, scrubbing, and rendering
// standing Agent instructions at Space (<= 4000 chars) and personal (<= 2000 chars)
// scope. Never mutates frozen system prompts: chat injects <clay-instructions>
// as a user block / dynamic system delta, and Element runs inject Space-only
// instructions in their opening context.

import { scrubText } from "./memoryScrub.ts";

export const SPACE_INSTRUCTIONS_MAX = 4000;
export const PERSONAL_INSTRUCTIONS_MAX = 2000;

export interface ScrubInstructionsResult {
  ok: boolean;
  text: string;
  error?: string;
}

/** Pure. Validates and scrubs standing instructions before saving. Refuses
 *  strings containing secrets/credentials or exceeding `maxLen`. */
export function scrubInstructions(raw: string, maxLen: number): ScrubInstructionsResult {
  const trimmed = (raw ?? "").trim();
  if (trimmed.length > maxLen) {
    return { ok: false, text: trimmed.slice(0, maxLen), error: `指示は ${maxLen} 文字までにしてください。` };
  }
  if (!trimmed) return { ok: true, text: "" };
  const check = scrubText(trimmed);
  if (!check.clean) {
    return {
      ok: false,
      text: "",
      error: "認証情報や機微な値らしき文字列が含まれるため保存できませんでした。",
    };
  }
  return { ok: true, text: trimmed };
}

/** Pure. Formats Space and/or personal instructions into a `<clay-instructions>`
 *  block. Element runs pass only `spaceInstructions` (never personal). */
export function buildInstructionsBlock(args: {
  spaceInstructions?: string | null;
  personalInstructions?: string | null;
}): string | null {
  const space = (args.spaceInstructions ?? "").trim().slice(0, SPACE_INSTRUCTIONS_MAX);
  const personal = (args.personalInstructions ?? "").trim().slice(0, PERSONAL_INSTRUCTIONS_MAX);
  if (!space && !personal) return null;
  const parts: string[] = [];
  if (space) parts.push(`## Space の常設指示\n${space}`);
  if (personal) parts.push(`## 個人の常設指示\n${personal}`);
  return `<clay-instructions>\n${parts.join("\n\n")}\n</clay-instructions>`;
}

/** Pure. Deterministic fingerprint so chat only re-announces instructions when changed. */
export function instructionsFingerprint(args: {
  spaceInstructions?: string | null;
  personalInstructions?: string | null;
}): string {
  const s = (args.spaceInstructions ?? "").trim();
  const p = (args.personalInstructions ?? "").trim();
  if (!s && !p) return "";
  return `${s.length}:${p.length}:${s.slice(0, 64)}|${p.slice(0, 64)}`;
}
