// CUX-12 (/harness slash commands), CUX-13 (@mention context pinning),
// and CUX-19 (IME-safe keyboard handling) for the Agent's chat composer.

export type ChatRefKind = 'element' | 'object' | 'strategy' | 'file' | 'harness';

export interface ChatRef {
  kind: ChatRefKind;
  id: string;
  title: string;
}

export const MAX_COMPOSER_REFS = 8;

export interface ComposerTrigger {
  kind: 'slash' | 'mention';
  query: string;
  start: number;
  end: number;
}

/**
 * Pure (CUX-12 / CUX-13). Detects an active `/query` or `@query` token at the
 * cursor position. Returns null while IME composition is active (`isComposing`)
 * or when the trigger character is inside a word (e.g. an email address).
 */
export function detectComposerTrigger(
  text: string,
  cursor: number,
  isComposing = false,
): ComposerTrigger | null {
  if (isComposing) return null;
  const pos = Math.max(0, Math.min(cursor, text.length));
  const before = text.slice(0, pos);
  const match = /(?:^|[\s\n])([/@])([^\s\n/@]*)$/.exec(before);
  if (!match) return null;
  const sym = match[1];
  const query = match[2];
  const start = pos - query.length - 1;
  return {
    kind: sym === '/' ? 'slash' : 'mention',
    query,
    start,
    end: pos,
  };
}

/** Pure (CUX-12 / CUX-13). Replaces the detected trigger span with a chosen token. */
export function applyComposerTrigger(
  text: string,
  trigger: ComposerTrigger,
  replacement: string,
): { text: string; cursor: number } {
  const prefix = text.slice(0, trigger.start);
  const suffix = text.slice(trigger.end);
  const inserted = replacement ? `${replacement} ` : '';
  return {
    text: `${prefix}${inserted}${suffix}`,
    cursor: prefix.length + inserted.length,
  };
}

/** Pure (CUX-12 / CUX-13). Adds a ref without duplicates, capped at MAX_COMPOSER_REFS. */
export function addComposerRef(refs: readonly ChatRef[], next: ChatRef): ChatRef[] {
  if (!next.id || !next.title.trim()) return [...refs];
  if (refs.some((r) => r.kind === next.kind && r.id === next.id)) return [...refs];
  if (refs.length >= MAX_COMPOSER_REFS) return [...refs];
  return [...refs, { ...next, title: next.title.trim() }];
}

export type ComposerKeyAction = 'stop' | 'recall_last' | 'noop';

/**
 * Pure (CUX-19). Decides non-submit keyboard actions in the chat composer:
 * - Never fires during IME composition (`isComposing`).
 * - `Escape` while streaming -> `'stop'`.
 * - `ArrowUp` when input is empty and cursor is at 0 -> `'recall_last'`.
 */
export function decideComposerKey(
  e: {
    key: string;
    isComposing?: boolean;
    shiftKey?: boolean;
    metaKey?: boolean;
    ctrlKey?: boolean;
    altKey?: boolean;
  },
  state: {
    streaming: boolean;
    input: string;
    selectionStart: number;
  },
): ComposerKeyAction {
  if (e.isComposing) return 'noop';
  if (e.key === 'Escape' && state.streaming) return 'stop';
  if (
    e.key === 'ArrowUp' &&
    !e.shiftKey &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.altKey &&
    state.input === '' &&
    state.selectionStart === 0
  ) {
    return 'recall_last';
  }
  return 'noop';
}
