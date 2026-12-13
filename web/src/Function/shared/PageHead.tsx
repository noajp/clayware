'use client';

import { DescriptionEditor } from '@/Function/shared/DescriptionEditor';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { isCancelKey, isCommitEnter, isSubmitChord } from '@/Function/shared/keyboard';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { FONT } from '@/shared/designTokens';
import { MORE_BUTTON } from '@/Function/shared/ActionMenus';

// =============================================================
// The shape of a concept's own page — the one Element detail has: a title,
// the description under it, then what you can do with it below.
//
//   <div className={PAGE_BODY}>
//     <PageHead … />            title + description, edited in place
//     …inline actions, then <PageSection>s…
//   </div>
//
// Vision and Portfolio are built this way, so moving between them
// (and into an Element) never changes where the title sits or how wide the
// page is. A section is a small muted heading and flat rows — no box.
// =============================================================

/** The concept's icon, above its title — on every concept page, in the same
 *  place: icon, then title, then description. An icon that opens the picker
 *  fills the frame, so it sits in its middle and all of it can be pressed. */
function PageIcon({ children }: { children: ReactNode }) {
  return (
    <span className="mb-3 inline-flex size-9 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-muted)]/70 text-foreground/80 [&>button]:m-0 [&>button]:size-full [&>button]:rounded-[7px]">
      {children}
    </span>
  );
}

/** The page frame: one width and one set of margins for every concept page,
 *  Element detail's. On a wide pane the spare room is split unevenly, a
 *  little over a third to the left: the document sits left of the middle,
 *  where the eye comes from the sidebar, rather than against the left edge
 *  or dead centre. On a narrow pane there is no spare room and the text
 *  starts 30px in, under the header's path. */
export const PAGE_FRAME = 'w-full max-w-7xl ml-[max(0px,calc((100%-80rem)*0.38))] pl-[30px] pr-8 py-8';
const PAGE_BODY = PAGE_FRAME;

/** A concept page's title type — the one place its size, tracking and colour
 *  are set. Pages that edit their title in a field of their own (Element,
 *  Object, Portfolio, Phase) use it too, so every title sits the same. The
 *  weight is set inline (`PAGE_TITLE_WEIGHT`): the base resets typed content
 *  to 400, which beats a utility. */
const PAGE_TITLE = 'text-2xl leading-tight tracking-[-0.012em] text-foreground';
const PAGE_TITLE_WEIGHT = { fontWeight: 600 } as const;

/**
 * Every concept page's body — Vision, Portfolio, Object, Element —
 * one structure, so no page builds its own:
 *
 *   head      icon, title, description (PageHead; Element passes its own)
 *   actions   the quiet row under it: reactions, "…" (PageActionRow)
 *   children  the page's sections (PageSection), in order
 *   rail      the concept's facts on the right (Properties, …)
 *
 * Below the `lg` breakpoint the rail drops under the document instead of
 * disappearing, so no field is ever out of reach. `reader` is Element's
 * narrow reading width, its rail always under the document.
 */
export function DetailPage({ head, actions, rail: railContent, railHidden = false, reader = false, children }: {
  head: ReactNode;
  actions?: ReactNode;
  rail?: ReactNode;
  /** The person closed the Properties rail (PropertiesToggle): the page takes the width. */
  railHidden?: boolean;
  reader?: boolean;
  children?: ReactNode;
}) {
  const rail = railHidden ? undefined : railContent;
  return (
    <div className={reader ? 'mx-auto w-full max-w-4xl px-5 py-7' : PAGE_BODY}>
      <div className={`grid grid-cols-1 items-start gap-8 ${reader || !rail ? '' : 'lg:grid-cols-[minmax(0,1fr)_320px]'}`}>
        <div className="flex min-w-0 flex-col gap-6">
          {head}
          {actions}
          {children}
        </div>
        {rail && <aside className="min-w-0 select-none space-y-3">{rail}</aside>}
      </div>
    </div>
  );
}

/** A concept page's title, edited in place: as tall as its text (and
 *  staying so when the column is resized — a sidebar toggled, a split pane
 *  dragged), one line of meaning. Enter, ⌘Enter and Escape end the edit —
 *  the title autosaves, so Escape saves too and is consumed here, leaving the
 *  page's own Escape (back one level) for the next press. Shift+Enter is the
 *  only way to a newline. Every concept page's title is this field. */
export function PageTitleField({ value, onChange, onCommit, label, placeholder, readOnly = false }: {
  value: string;
  onChange: (value: string) => void;
  /** The edit ended (blur, Enter, Escape): save it. */
  onCommit: () => void;
  label: string;
  placeholder: string;
  readOnly?: boolean;
}) {
  const ref: Ref<HTMLTextAreaElement> & { current: HTMLTextAreaElement | null } = useRef<HTMLTextAreaElement | null>(null);
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };
  // Measured before paint, so a long title never flashes at one line.
  useLayoutEffect(fit, [value]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    // The global base resets typed content to weight 400, which beats a
    // `font-semibold` utility — so the title's weight is set inline.
    <textarea ref={ref} value={value} rows={1} aria-label={label} placeholder={placeholder}
      readOnly={readOnly} aria-readonly={readOnly || undefined} tabIndex={readOnly ? -1 : undefined}
      onChange={(e) => onChange(e.target.value)} onBlur={onCommit}
      onKeyDown={(e) => {
        if (isCommitEnter(e) || isSubmitChord(e) || isCancelKey(e)) { e.preventDefault(); e.currentTarget.blur(); }
      }}
      className={`w-full resize-none overflow-hidden border-none bg-transparent focus:outline-none ${PAGE_TITLE}`}
      style={PAGE_TITLE_WEIGHT} />
  );
}

/** A saved value and its draft. A refetch replaces the draft unless it holds
 *  an unsaved edit. */
function useDraft(saved: string) {
  const [text, setText] = useState(saved);
  const [seen, setSeen] = useState(saved);
  if (saved !== seen) {
    setSeen(saved);
    if (text === seen) setText(saved);
  }
  return [text, setText, seen] as const;
}

const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

export function PageHead({
  icon, title, description, canEdit, titleLabel, titlePlaceholder, descriptionLabel, descriptionPlaceholder, emptyDescription,
  onSaveTitle, onSaveDescription, onDescriptionChange, under,
}: {
  /** A line between the title and the description — where it sits
   *  ("Inside …"). */
  under?: ReactNode;
  /** The concept's icon, shown above the title (18px). */
  icon?: ReactNode;
  title: string;
  description: string;
  /** Read-only, the title and description are plain text. */
  canEdit: boolean;
  titleLabel: string;
  titlePlaceholder: string;
  descriptionLabel: string;
  descriptionPlaceholder: string;
  /** What a read-only page says when there is no description. */
  emptyDescription?: string;
  /** Called with the trimmed value when it changed. Throw to report a failure. */
  onSaveTitle: (value: string) => void | Promise<void>;
  /** Omit when the description is not the subject's own (a tool's fixed
   *  explanation): it is then shown as text even while the title edits. */
  onSaveDescription?: (value: string) => void | Promise<void>;
  /** The description as it is typed, before it is saved. */
  onDescriptionChange?: (markdown: string) => void;
}) {
  const { t } = useI18n();
  const [titleDraft, setTitleDraft, savedTitle] = useDraft(title);
  const [error, setError] = useState<string | null>(null);

  const commitTitle = async () => {
    const next = titleDraft.replace(/\s*\n\s*/g, ' ').trim();
    // A title is required: emptying it puts the saved one back.
    if (!next) { setTitleDraft(savedTitle); return; }
    setTitleDraft(next);
    if (next === savedTitle.trim()) return;
    try { await onSaveTitle(next); setError(null); } catch (e) { setError(message(e, t("Couldn't save"))); }
  };
  const commitDescription = async (markdown: string) => {
    const next = markdown.trim();
    if (!onSaveDescription || next === description.trim()) return;
    try { await onSaveDescription(next); setError(null); } catch (e) { setError(message(e, t("Couldn't save"))); }
  };

  if (!canEdit) {
    return (
      <div>
        {icon && <PageIcon>{icon}</PageIcon>}
        <h1 className={PAGE_TITLE} style={PAGE_TITLE_WEIGHT}>{title}</h1>
        {under && <div className="mt-2">{under}</div>}
        <div className="mt-4">
          <DescriptionEditor readOnly value={description} emptyText={emptyDescription} placeholder="" onSave={() => {}} />
        </div>
      </div>
    );
  }
  return (
    <div>
      {icon && <PageIcon>{icon}</PageIcon>}
      <PageTitleField label={titleLabel} placeholder={titlePlaceholder} value={titleDraft} onChange={setTitleDraft}
        onCommit={() => void commitTitle()} />
      {under && <div className="mt-2">{under}</div>}
      <div className="mt-3" role="group" aria-label={descriptionLabel}>
        <DescriptionEditor value={description} readOnly={!onSaveDescription}
          placeholder={descriptionPlaceholder} onSave={commitDescription} onChange={onDescriptionChange} />
      </div>
      {error && <div role="alert" className="text-[11px] text-destructive">{error}</div>}
    </div>
  );
}

/** A section of a concept's page: a heading and what is under it, held
 *  together by spacing rather than a box (the same heading as a widget's).
 *  `action` is the heading's own verb ("+ Add") and sits at its right. */
/** A button at a section heading's right end: "+" to add to it. */
export function SectionButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return <button type="button" aria-label={label} title={label} onClick={onClick} className={MORE_BUTTON}>{children}</button>;
}

export function PageSection({ title, action, children, className = '' }: {
  title: string; action?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={className} aria-label={title}>
      <div className="mb-1 flex h-8 select-none items-center gap-2">
        <h2 className={`${FONT.lg} text-foreground`}>{title}</h2>
        {action && <div className="ml-auto flex items-center gap-1">{action}</div>}
      </div>
      {children}
    </section>
  );
}
