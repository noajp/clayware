'use client';

import { valueText, type ValueWords } from '@/Function/sustainment/screens';
import type { FieldDef } from '@/Function/sustainment/definition';

// How a field's value is drawn, the same on a list, a card and a record's
// page: a choice as a chip, a reference as the name of its record (opened by
// a press where the page can open it), an address as a link, the rest as
// text. An empty value is an en dash only where a label stands beside it.

export function FieldValue({ field, value, words, onOpenRef, dash = false }: {
  field: FieldDef;
  value: unknown;
  words: ValueWords;
  onOpenRef?: (id: string) => void;
  dash?: boolean;
}) {
  const text = valueText(field, value, words);
  if (!text) return dash ? <span className="text-muted-foreground">–</span> : null;
  if (field.type === 'choice') {
    return (
      <span className="inline-flex h-[22px] max-w-full items-center rounded-full border border-[var(--border-default)] bg-[var(--surface-muted)] px-2 text-[12px] text-foreground">
        <span className="truncate">{text}</span>
      </span>
    );
  }
  if (field.type === 'ref' && onOpenRef && typeof value === 'string') {
    return (
      <button type="button" onClick={(e) => { e.stopPropagation(); onOpenRef(value); }}
        className="max-w-full truncate rounded-sm text-left text-[var(--accent-text)] underline decoration-[var(--accent-text)]/40 underline-offset-2 outline-none hover:decoration-[var(--accent-text)]">
        {text}
      </button>
    );
  }
  const href = field.format === 'email' ? `mailto:${text}` : field.format === 'phone' ? `tel:${text.replace(/[^\d+]/g, '')}`
    : field.format === 'url' && /^https?:\/\//.test(text) ? text : null;
  if (href) {
    return (
      <a href={href} target={field.format === 'url' ? '_blank' : undefined} rel="noreferrer" onClick={(e) => e.stopPropagation()}
        className="truncate text-[var(--accent-text)] underline decoration-[var(--accent-text)]/40 underline-offset-2 outline-none hover:decoration-[var(--accent-text)]">
        {text}
      </a>
    );
  }
  return <span className={field.format === 'multiline' ? 'whitespace-pre-wrap' : undefined}>{text}</span>;
}
