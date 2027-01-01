'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { LanguageSelect } from '@/Function/i18n/LanguageSelect';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ClayConversationSample } from '@/Function/shared/ClayConversationSample';
import { ElementProgressMark } from '@/Function/shared/ElementProgressMark';
import { InlineField, InlineInput } from '@/Function/shared/InlineField';
import { ObjectIcon } from '@/Function/shared/conceptIcons';
import { Button } from '@/ui/button';
import { FolderLine, GuidingStar } from '@/ui/icons';

const PANEL = 'rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-raised)] shadow-[var(--shadow-overlay)]';

/** What each page says, and the sample of the product beside it. The last page
 *  of the onboarding, after these, creates the Space. */
const INTRO = [
  {
    title: 'Ask the Agent to do the work',
    body: 'Tell the Agent what you need. The Agent plans the work and does it: it searches the web, records what it finds and writes documents.',
    Sample: ClayConversationSample,
  },
  {
    title: 'From the goal to each piece of work',
    body: 'Write what you want to achieve, then the way there and the work it takes. Everyone sees what each piece of work is for.',
    Sample: TreeSample,
  },
  {
    title: 'People judge and approve',
    body: 'The Agent does the research, drafts and totals. What a person has to decide or approve waits in the Inbox.',
    Sample: WaitingSample,
  },
  {
    title: 'Build the apps your company runs on',
    body: 'Tell the Agent about work such as accounting or a CRM, and it builds an app for it. Your team uses it on the same shared data.',
    Sample: AppSample,
  },
] as const;

const PAGES = INTRO.length + 1;

/** First run, for a signed-in person with no Space: what Clayware does, one
 *  point a page, then the Space's name. Arrow keys turn the pages. */
export function SpaceOnboarding({ onCreate, account, onSignOut, children }: {
  onCreate: (name: string) => Promise<void>;
  /** The signed-in address, so someone in the wrong account can tell. */
  account: string;
  onSignOut: () => Promise<void>;
  /** Shown under the name — invitations to join an existing Space. */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const [page, setPage] = useState(0);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const naming = page === INTRO.length;
  const intro = INTRO[page];

  const turnTo = (next: number) => {
    if (busy || next < 0 || next >= PAGES) return;
    setError(null);
    setPage(next);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [role="combobox"], [role="listbox"], [role="menu"]')) return;
      if (e.key === 'ArrowRight') turnTo(page + 1);
      if (e.key === 'ArrowLeft') turnTo(page - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // A new page is read from its heading; the last one starts in its field.
  const firstPage = useRef(true);
  useEffect(() => {
    if (firstPage.current) { firstPage.current = false; return; }
    if (naming) inputRef.current?.focus();
    else headingRef.current?.focus();
  }, [page, naming]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      console.error('Onboarding failed', e);
      setError(e instanceof Error ? e.message : t('Something went wrong'));
      setBusy(false); // leave the form usable on error; success unmounts us
    }
  };

  const submit = () => {
    if (busy) return;
    if (!name.trim()) {
      setError(t('Enter a name for the Space.'));
      inputRef.current?.focus();
      return;
    }
    void run(() => onCreate(name.trim()));
  };

  return (
    // The whole window is the ground, and everything sits on one island over it.
    <div className="flex min-h-dvh bg-[var(--surface-bg)] p-2 text-foreground sm:p-4">
      <div className="flex min-w-0 flex-1 flex-col rounded-[20px] border border-[var(--border-subtle)] bg-[var(--surface-raised)] shadow-[var(--shadow-island)]">
        <header className="grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-4 px-5 py-5 sm:px-8 md:grid-cols-[1fr_minmax(0,480px)_1fr]">
          <span className="flex items-center gap-2 text-[18px] font-semibold tracking-[-0.01em]">
            <img src="/clayware-logo.png" alt="" width={28} height={24} />
            Clayware
          </span>
          <div role="progressbar" aria-label={t('Introduction')} aria-valuemin={1} aria-valuemax={PAGES} aria-valuenow={page + 1}
            aria-valuetext={t('Page {n} of {total}', { n: page + 1, total: PAGES })}
            className="order-last col-span-2 flex gap-1.5 md:order-none md:col-span-1">
            {Array.from({ length: PAGES }, (_, i) => (
              <span key={i} className={`h-1 flex-1 rounded-full transition-colors duration-200 motion-reduce:transition-none ${i <= page ? 'bg-[var(--accent-default)]' : 'bg-[var(--surface-strong)]'}`} />
            ))}
          </div>
          <div className="justify-self-end"><LanguageSelect /></div>
        </header>

        <main className="flex flex-1 items-start justify-center px-5 py-6 sm:px-8 lg:items-center">
          <div key={page} className="grid w-full max-w-[1040px] items-center gap-7 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200 lg:grid-cols-2 lg:gap-14">
            <div>
              <h1 ref={headingRef} tabIndex={-1} className="text-[26px] font-semibold leading-[1.3] tracking-[-0.02em] outline-none [word-break:auto-phrase] sm:text-[32px]">
                {t(naming ? 'Create your Space' : intro.title)}
              </h1>
              <p className="mt-3 text-[15px] leading-[1.75] text-muted-foreground [word-break:auto-phrase]">
                {t(naming ? 'A Space is where your team shares its work. Name it after your company or team; you can change it later.' : intro.body)}
              </p>
            </div>
            <div className="min-w-0 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-rail)] p-4 sm:p-7">
              {naming ? (
                <form id={formId} noValidate onSubmit={(e) => { e.preventDefault(); submit(); }} className={`${PANEL} p-5`}>
                  <InlineField label={t('Name')} error={error}>
                    <InlineInput ref={inputRef} value={name} autoComplete="organization" aria-invalid={error ? true : undefined}
                      onChange={(e) => { setName(e.target.value); setError(null); }}
                      className="h-11 px-3 text-[16px] sm:h-10 sm:text-[13px]" />
                  </InlineField>
                </form>
              ) : <intro.Sample />}
              {naming && children}
            </div>
          </div>
        </main>

        <footer className="mx-auto w-full max-w-[1104px] px-5 pb-6 pt-4 sm:px-8">
          <div className="flex items-center justify-between gap-3">
            {page > 0
              ? <Button variant="secondary" size="lg" className="h-11 min-w-24 justify-center" disabled={busy} onClick={() => turnTo(page - 1)}>{t('Back')}</Button>
              : <span />}
            {/* Two buttons, not one that changes: the click that turns to the last page must not submit it. */}
            {naming
              ? <Button key="create" variant="primary" size="lg" className="h-11 min-w-32 justify-center" type="submit" form={formId} disabled={busy}>{t(busy ? 'Creating…' : 'Create Space')}</Button>
              : <Button key="next" variant="primary" size="lg" className="h-11 min-w-32 justify-center" type="button" onClick={() => turnTo(page + 1)}>{t('Next')}</Button>}
          </div>
          <p className="mt-5 flex items-center justify-center gap-x-2 text-[12px] leading-4 text-muted-foreground">
            <span className="min-w-0 truncate" title={account}>{account}</span>
            <button type="button" disabled={busy} onClick={() => void run(onSignOut)}
              className="min-h-6 shrink-0 rounded-sm font-medium text-foreground underline decoration-[var(--border-strong)] underline-offset-4 transition-colors hover:decoration-current">
              {t('Sign out')}
            </button>
          </p>
          {error && !naming && <p role="alert" className="mt-2 text-center text-[12px] leading-4 text-[var(--status-danger)]">{error}</p>}
        </footer>
      </div>
    </div>
  );
}

// ── Samples: pictures of the product, not controls ──────────────────────

function TreeSample() {
  const { t } = useI18n();
  const rows = [
    { icon: <GuidingStar size={16} />, name: t('A shop people come back to'), kind: 'Vision', indent: 'pl-4' },
    { icon: <FolderLine size={16} />, name: t('Open in April'), kind: 'Portfolio', indent: 'pl-9' },
    { icon: <ObjectIcon size={16} />, name: t('Store opening'), kind: 'Object', indent: 'pl-14' },
    { icon: <ElementProgressMark status="in_progress" progress={50} size={16} />, name: t('Compare kitchen quotes'), kind: 'Element', indent: 'pl-[76px]' },
    { icon: <ElementProgressMark status="todo" size={16} />, name: t('Book the inspection'), kind: 'Element', indent: 'pl-[76px]' },
  ];
  return (
    <div aria-hidden="true" className={`${PANEL} py-2 text-[13px] leading-5`}>
      {rows.map((row) => (
        <div key={row.name} className={`flex items-center gap-2.5 py-2 pr-4 ${row.indent}`}>
          <span className="grid size-4 shrink-0 place-items-center text-muted-foreground">{row.icon}</span>
          <span className="min-w-0 flex-1 truncate">{row.name}</span>
          <span className="shrink-0 text-[12px] text-muted-foreground">{t(row.kind)}</span>
        </div>
      ))}
    </div>
  );
}

function WaitingSample() {
  const { t } = useI18n();
  const groups = [
    { title: t('For you to decide'), rows: [
      { status: 'review' as const, name: t('Approve the kitchen quote') },
      { status: 'todo' as const, name: t('Decide the opening date') },
    ] },
    { title: t('Done by the Agent'), rows: [
      { status: 'done' as const, name: t('Compare kitchen quotes') },
      { status: 'done' as const, name: t('Look up the permits needed') },
    ] },
  ];
  return (
    <div aria-hidden="true" className={`${PANEL} space-y-3 p-4 text-[13px] leading-5`}>
      {groups.map((group) => (
        <div key={group.title}>
          <p className="text-[12px] font-medium text-muted-foreground">{group.title}</p>
          {group.rows.map((row) => (
            <div key={row.name} className="flex items-center gap-2.5 py-2">
              <span className="grid size-4 shrink-0 place-items-center"><ElementProgressMark status={row.status} size={16} /></span>
              <span className="min-w-0 flex-1 truncate">{row.name}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function AppSample() {
  const { t } = useI18n();
  const columns = 'grid grid-cols-[minmax(0,1fr)_auto_84px] items-center gap-4 px-4 py-2.5';
  const rows = [
    { name: t('North Trading'), amount: '1,284,000', status: t('Paid') },
    { name: t('Harbor Foods'), amount: '862,500', status: t('Paid') },
    { name: t('Green Leaf'), amount: '315,000', status: t('Overdue'), late: true },
  ];
  return (
    <div aria-hidden="true" className={`${PANEL} overflow-hidden text-[13px] leading-5`}>
      <p className="px-4 pb-2 pt-3.5 text-[15px] font-semibold">{t('Invoices')}</p>
      <div className={`${columns} text-[12px] text-muted-foreground`}>
        <span>{t('Billed to')}</span><span>{t('Amount')}</span><span>{t('Status')}</span>
      </div>
      {rows.map((row) => (
        <div key={row.name} className={`${columns} border-t border-[var(--border-subtle)]`}>
          <span className="truncate">{row.name}</span>
          <span className="tabular-nums">{row.amount}</span>
          <span className={`truncate ${row.late ? 'text-[var(--status-danger)]' : 'text-muted-foreground'}`}>{row.status}</span>
        </div>
      ))}
    </div>
  );
}
