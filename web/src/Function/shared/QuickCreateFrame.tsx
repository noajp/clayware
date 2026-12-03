'use client';

import { useEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { X } from '@/ui/icons';
import { QUICK_CREATE } from '@/shared/designTokens';
import { Button } from '@/ui/button';
import { useI18n } from '@/Function/i18n/I18nProvider';

/**
 * The card every "create" opens — an Element, an Object, a Portfolio, a
 * Vision, a Table, an event: what it makes at the top, its fields, its
 * property pills (`QUICK_CREATE.properties`), then Create. In the middle of
 * the window with nothing dimmed behind it, and drawn at the top of the page
 * so a sidebar's clipping and transform never reach it.
 */
export function QuickCreateFrame({ ariaLabel, icon, title, aside, error, footer, submitLabel, submitDisabled, enterCreates = true, onSubmit, onClose, children }: {
  ariaLabel: string;
  /** The concept being made, or where it lands. */
  icon: ReactNode;
  title: string;
  /** Beside the title ("3 Elements"). */
  aside?: ReactNode;
  error?: string | null;
  /** The footer's left side. */
  footer?: ReactNode;
  submitLabel: string;
  submitDisabled: boolean;
  /** Enter in the title creates it, which the button says. */
  enterCreates?: boolean;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className={QUICK_CREATE.overlay}>
      <div className={QUICK_CREATE.panel} role="dialog" aria-label={ariaLabel}>
        <div className={QUICK_CREATE.header}>
          <span className={QUICK_CREATE.context}>
            {icon}
            <span className="truncate max-w-[200px]">{title}</span>
          </span>
          {aside}
          <div className="flex-1" />
          <button type="button" onClick={onClose} aria-label={t('Close')}
            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground">
            <X size={14} />
          </button>
        </div>
        {children}
        {/* There from the start, so a screen reader hears a failure as it appears. */}
        <p role="alert" className={error ? 'pt-2 text-[12px] leading-4 text-[var(--status-danger)]' : 'sr-only'}>{error}</p>
        <div className={QUICK_CREATE.footer}>
          {footer && <div className="mr-auto min-w-0 text-[12px] text-muted-foreground">{footer}</div>}
          <Button type="button" variant="primary" onClick={onSubmit} disabled={submitDisabled}>
            {submitLabel}
            {enterCreates && <kbd aria-hidden className="ml-1 text-[11px] leading-none opacity-80">↵</kbd>}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** A create card's title or description: grows with what is typed. */
export function QuickCreateField({ kind, value, onChange, onKeyDown, label, placeholder, autoFocus, inputRef }: {
  kind: 'title' | 'description';
  value: string;
  onChange: (value: string) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  label: string;
  placeholder: string;
  autoFocus?: boolean;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
}) {
  const own = useRef<HTMLTextAreaElement | null>(null);
  const ref = inputRef ?? own;
  useEffect(() => {
    const ta = ref.current;
    if (!ta) return;
    ta.style.height = 'auto';
    const [min, max] = kind === 'title' ? [0, 180] : [QUICK_CREATE.descriptionMinHeight, 240];
    const content = ta.scrollHeight;
    ta.style.height = `${Math.min(Math.max(content, min), max)}px`;
    // A bar only once there is more than fits.
    ta.style.overflowY = content > max ? 'auto' : 'hidden';
  }, [ref, kind, value]);
  return (
    <textarea ref={ref} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown}
      aria-label={label} placeholder={placeholder} autoFocus={autoFocus}
      rows={kind === 'title' ? 1 : 2} className={QUICK_CREATE[kind]} />
  );
}
