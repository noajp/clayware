'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { QUICK_CREATE } from '@/shared/designTokens';
import { QuickCreateField, QuickCreateFrame } from '@/Function/shared/QuickCreateFrame';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { isCommitEnter, isSubmitChord, useEscapeLayer } from '@/Function/shared/keyboard';

export interface QuickCreateInput {
  name: string;
  description: string | null;
}

interface QuickCreatePopupProps {
  open: boolean;
  /** Small icon before the context label — the concept being created. */
  icon: ReactNode;
  /** "New Notebook", "New Portfolio", … */
  contextLabel: string;
  ariaLabel: string;
  namePlaceholder: string;
  nameAriaLabel?: string;
  /** The description field is on by default; a concept without one turns it off. */
  description?: boolean;
  descriptionPlaceholder?: string;
  /** Small note at the footer's left. */
  hint?: string;
  submitLabel?: string;
  onClose: () => void;
  /** Resolves when the thing exists; the popup closes on success and shows
   *  the error otherwise. */
  onSubmit: (input: QuickCreateInput) => void | Promise<void>;
  /** The property pills, rendered in the row under the description. */
  children?: ReactNode;
}

/**
 * The create card of a thing with a name and a description (a Portfolio, a
 * Vision, a Notebook, a Table, …), on the frame every create card shares.
 */
export function QuickCreatePopup({
  open,
  icon,
  contextLabel,
  ariaLabel,
  namePlaceholder,
  nameAriaLabel,
  description = true,
  descriptionPlaceholder = 'Add description…',
  hint,
  submitLabel = 'Create',
  onClose,
  onSubmit,
  children,
}: QuickCreatePopupProps) {
  // Callers pass English labels; translate them here (a no-op when already translated).
  const { t: tr } = useI18n();
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLTextAreaElement | null>(null);
  // Every opening starts blank. Reset during render on the open edge (the
  // "adjust state from a prop" pattern) rather than in an effect, so the
  // blank fields never paint once with the previous text.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) { setName(''); setDesc(''); setError(null); }
  }

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => nameRef.current?.focus(), 10);
    return () => clearTimeout(t);
  }, [open]);

  // Close on Esc — as a layer, so a picker opened from inside the popup takes
  // the key first and the popup gets the next one.
  useEscapeLayer(open, onClose);

  const trimmedName = name.trim();
  const canSubmit = trimmedName.length > 0 && !busy;

  if (!open) return null;

  const handleSubmit = async () => {
    if (!canSubmit || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ name: trimmedName, description: desc.trim() || null });
      onClose();
    } catch (e) {
      console.error('Quick create failed:', e);
      setError(e instanceof Error ? e.message : tr('Could not create it. Please try again.'));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <QuickCreateFrame ariaLabel={tr(ariaLabel)} icon={icon} title={tr(contextLabel)} error={error} footer={hint && tr(hint)}
      submitLabel={busy ? tr('Creating…') : tr(submitLabel)} submitDisabled={!canSubmit} onSubmit={() => void handleSubmit()} onClose={onClose}>
      <QuickCreateField kind="title" inputRef={nameRef} value={name} onChange={setName}
        label={tr(nameAriaLabel ?? namePlaceholder)} placeholder={tr(namePlaceholder)}
        onKeyDown={(e) => {
          // Enter creates (IME-safe via the shared helper), Shift+Enter wraps a long name.
          if (isCommitEnter(e) || isSubmitChord(e)) { e.preventDefault(); void handleSubmit(); }
        }} />
      {description && (
        <QuickCreateField kind="description" value={desc} onChange={setDesc}
          label={tr('Description')} placeholder={tr(descriptionPlaceholder)}
          onKeyDown={(e) => {
            // Multi-line: Enter is a newline, ⌘/Ctrl+Enter creates.
            if (isSubmitChord(e)) { e.preventDefault(); void handleSubmit(); }
          }} />
      )}
      {children && <div className={QUICK_CREATE.properties}>{children}</div>}
    </QuickCreateFrame>
  );
}

/**
 * The card opened from a menu or a list (a new unit, a new folder): `open`
 * shows it with what it is for (the parent unit, …), `card` is the card to
 * render.
 */
export function useQuickCreateCard<A = void>({ onSubmit, ...card }: Omit<QuickCreatePopupProps, 'open' | 'onClose' | 'onSubmit'> & {
  onSubmit: (input: QuickCreateInput, arg: A) => void | Promise<void>;
}) {
  const [pending, setPending] = useState<{ arg: A } | null>(null);
  const node = pending
    ? <QuickCreatePopup {...card} open onClose={() => setPending(null)} onSubmit={(input) => onSubmit(input, pending.arg)} />
    : null;
  return { open: (arg: A) => setPending({ arg }), card: node };
}

/** The property-chip look every quick-create surface shares (a capsule,
 *  calm border, crisp active highlight). */
export function quickCreatePillClass(active: boolean): string {
  return [
    'inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-[12px] font-medium transition-colors border',
    active
      ? 'bg-[var(--surface-strong)] border-[var(--border-default)] text-foreground hover:bg-[var(--surface-strong)]'
      : 'bg-[var(--surface-muted)]/70 border-[var(--border-subtle)] text-muted-foreground hover:border-[var(--border-default)] hover:bg-[var(--surface-strong)]/60 hover:text-foreground',
  ].join(' ');
}
