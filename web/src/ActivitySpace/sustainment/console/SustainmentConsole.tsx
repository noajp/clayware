'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/ui/button';
import { Box, Plus } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { MainIsland } from '@/Function/shared/MainIsland';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { publishGaps, readDefinition, type FunctionDefinition } from '@/Function/sustainment/definition';
import { useSustainmentFunctions } from '@/hooks/useSustainmentFunctions';
import { useSustainments } from '@/hooks/useSustainments';
import type { Sustainment, SustainmentFunction } from '@/types/database';
import { FunctionStatusMark } from '../FunctionPage';
import { screensOf } from '@/Function/sustainment/screens';
import { whoLine } from '../FunctionRecords';
import { NewFunctionFlow, NewSustainmentFlow } from './ConsoleFlows';
import { IntakeEditor } from './IntakeEditor';

// The Sustainment console (PRODUCT.md §9.8): the one place a Sustainment is
// made and grown, opened from the rail's "+". On top, the Sustainment being
// built and its functions; on the left, the vessel's parts, each with the
// definitions it now holds across those functions. Parts the vessel does
// not have yet are listed as coming, so the shape of the whole is in view.
// Every write here is one the tools make too (useSustainments,
// useSustainmentFunctions): the same RPC, the same draft-only update over
// the row as it was read, the same checks before publishing.

type Part = 'functions' | 'types' | 'screens' | 'norms' | 'intakes' | 'approvals';
const COMING = ['Matches', 'Operations', 'Projections', 'Closing', 'History and provenance', 'Permissions'] as const;

/** An intake open in its editor: `key` null while it is being added;
 *  `session` stays while it is open, so saving a new one (which gives it
 *  its key) keeps the editor and what it says. */
type Mode = { kind: 'view' } | { kind: 'new-sustainment' } | { kind: 'new-function' }
  | { kind: 'intake'; functionId: string; key: string | null; session: number };

interface FnDef { fn: SustainmentFunction; def: FunctionDefinition }

export function SustainmentConsole({ sustainmentId, startAdding = false, onStarted, onSelectSustainment, onOpenFunction, onOpenSustainment }: {
  /** Open a Sustainment's own page (a new app, while it builds). */
  onOpenSustainment: (id: string) => void;
  /** The Sustainment being built; null opens on making a new one. */
  sustainmentId: string | null;
  /** Open on adding a function to it (its page's "Add function"). */
  startAdding?: boolean;
  /** The one-time "start adding" request was taken: clear it, so a reload
   *  or going back does not open the form again. */
  onStarted?: () => void;
  onSelectSustainment: (id: string | null) => void;
  /** Open a function on its own page (its records and its definition). */
  onOpenFunction: (sustainmentId: string, functionId: string) => void;
}) {
  const { t } = useI18n();
  const { data: sustainments, loading, error, createSustainmentApp } = useSustainments();
  const sustainment = sustainmentId ? sustainments.find((s) => s.id === sustainmentId) ?? null : null;
  const functions = useSustainmentFunctions(sustainment?.id ?? null);
  const [part, setPart] = useState<Part>('functions');
  const [mode, setMode] = useState<Mode>(startAdding && sustainmentId ? { kind: 'new-function' } : { kind: 'view' });
  useEffect(() => { if (startAdding) onStarted?.(); }, [startAdding, onStarted]);
  // With no Sustainment picked (the rail's "+"), the console opens on making one.
  // A failed load with nothing in hand shows the failure; a failed refetch
  // over a list already read keeps the console working on that list.
  const failed = !!error && sustainments.length === 0;
  const making = !failed && (mode.kind === 'new-sustainment' || (!sustainment && !loading));
  const defs: FnDef[] = functions.data.map((fn) => ({ fn, def: readDefinition(fn.definition) }));
  const count = (p: Part) => p === 'functions' ? defs.length
    : defs.reduce((n, d) => n + (p === 'types' ? d.def.types.length : p === 'screens' ? screensOf(d.def).length : p === 'norms' ? d.def.norms.length
      : p === 'intakes' ? d.def.intakes.length : d.def.approvals.length), 0);
  const parts: { id: Part; label: string }[] = [
    { id: 'functions', label: t('Functions') },
    { id: 'types', label: t('Types') },
    { id: 'screens', label: t('Screens') },
    { id: 'norms', label: t('Rules') },
    { id: 'intakes', label: t('Intakes') },
    { id: 'approvals', label: t('Approvals') },
  ];

  let body: ReactNode;
  if (failed) {
    body = <p role="alert" className="text-[13px] text-[var(--status-danger)]">{t('Could not load the Sustainments. Try again.')}</p>;
  } else if (making) {
    body = (
      <NewSustainmentFlow onCreate={createSustainmentApp}
        onCreated={(id) => onOpenSustainment(id)}
        onCancel={sustainment || sustainments[0] ? () => { setMode({ kind: 'view' }); if (!sustainment && sustainments[0]) onSelectSustainment(sustainments[0].id); } : undefined} />
    );
  } else if (!sustainment) {
    body = null;
  } else if (mode.kind === 'new-function') {
    body = (
      <NewFunctionFlow sustainment={sustainment} existing={functions.data} onCreate={functions.createFunction}
        // A new function opens on its own page, where its definition is written.
        onCreated={(row) => onOpenFunction(sustainment.id, row.id)}
        onCancel={() => setMode({ kind: 'view' })} />
    );
  } else if (mode.kind === 'intake') {
    const toList = () => { setMode({ kind: 'view' }); setPart('intakes'); };
    body = (
      <IntakeEditor key={mode.session} defs={defs} functionId={mode.functionId} intakeKey={mode.key}
        onSave={async (id, definition) => { await functions.updateFunction({ id, patch: { definition } }); }}
        onStatus={async (id, status) => { await functions.updateFunction({ id, patch: { status } }); }}
        onSaved={(id, key) => (key === null ? toList() : setMode({ ...mode, functionId: id, key }))}
        onBack={toList} onOpenFunction={(fn) => onOpenFunction(sustainment.id, fn.id)} />
    );
  } else {
    const open = (fn: SustainmentFunction) => onOpenFunction(sustainment.id, fn.id);
    const editIntake = (functionId: string, key: string | null) => setMode({ kind: 'intake', functionId, key, session: Date.now() });
    body = functions.error ? (
      <p role="alert" className="text-[13px] text-[var(--status-danger)]">{t('Could not load the functions. Try again.')}</p>
    ) : functions.loading ? null : part === 'functions' ? (
      <FunctionsPart defs={defs} onOpen={open} onAdd={() => setMode({ kind: 'new-function' })} />
    ) : (
      <DefinitionsPart part={part} defs={defs} onOpen={open} onEditIntake={editIntake} />
    );
  }

  return (
    <MainIsland crumbs={[{ id: 'sustainment-console', label: t('Sustainment console') }]}>
      <div className="flex min-h-0 flex-1 flex-col">
        {!making && <SustainmentBar sustainments={sustainments} current={making ? null : sustainment} making={making}
          defs={making ? [] : defs} onPick={(id) => { setMode({ kind: 'view' }); onSelectSustainment(id); }}
          onNew={() => setMode({ kind: 'new-sustainment' })}
          onOpenFunction={(fn) => sustainment && onOpenFunction(sustainment.id, fn.id)} />}
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {!making && <nav aria-label={t('Parts of the vessel')}
            className="flex shrink-0 gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden border-b border-[var(--border-subtle)] px-4 py-2 md:w-[208px] md:flex-col md:gap-0.5 md:overflow-visible md:border-b-0 md:border-r md:px-3 md:py-4">
            {parts.map((p) => {
              const on = !making && (mode.kind === 'view' || mode.kind === 'intake') && part === p.id;
              return (
                <button key={p.id} type="button" disabled={making || !sustainment} aria-current={on ? 'page' : undefined}
                  onClick={() => { setMode({ kind: 'view' }); setPart(p.id); }}
                  className={`flex h-10 shrink-0 items-center justify-between gap-3 rounded-md md:h-8 px-2 text-left text-[13px] outline-none transition-colors focus-visible:bg-[var(--surface-strong)] disabled:cursor-default disabled:opacity-50 ${on
                    ? 'bg-[var(--surface-strong)] font-medium text-foreground' : 'text-muted-foreground enabled:hover:bg-[var(--surface-strong)] enabled:hover:text-foreground'}`}>
                  <span>{p.label}</span>
                  {!making && sustainment && <span className="tabular-nums text-[12px] text-muted-foreground">{count(p.id)}</span>}
                </button>
              );
            })}
            <p className="hidden px-2 pb-1 pt-4 text-[12px] font-medium text-muted-foreground md:block">{t('Coming to the vessel')}</p>
            {COMING.map((label) => (
              <span key={label} className="hidden h-7 items-center px-2 text-[13px] text-muted-foreground md:flex">{t(label)}</span>
            ))}
          </nav>}
          <div className="min-h-0 flex-1 overflow-auto px-4 py-5 md:px-8 md:py-6">{body}</div>
        </div>
      </div>
    </MainIsland>
  );
}

/** On top: the Sustainments to pick from, and the open one's functions. */
function SustainmentBar({ sustainments, current, making, defs, onPick, onNew, onOpenFunction }: {
  sustainments: Sustainment[];
  current: Sustainment | null;
  making: boolean;
  defs: FnDef[];
  onPick: (id: string) => void;
  onNew: () => void;
  onOpenFunction: (fn: SustainmentFunction) => void;
}) {
  const { t } = useI18n();
  const pill = (on: boolean) => `inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full md:h-7 border px-3 text-[13px] outline-none transition-colors focus-visible:bg-[var(--surface-strong)] ${on
    ? 'border-[var(--border-strong)] bg-[var(--surface-strong)] font-medium text-foreground'
    : 'border-[var(--border-subtle)] text-muted-foreground hover:bg-[var(--surface-strong)] hover:text-foreground'}`;
  return (
    <div className="shrink-0 border-b border-[var(--border-subtle)] px-4 py-3 md:px-8">
      <div role="group" aria-label={t('Sustainments')} className="flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {sustainments.map((s) => (
          <button key={s.id} type="button" className={pill(current?.id === s.id)} aria-pressed={current?.id === s.id} onClick={() => onPick(s.id)}>
            <ItemIcon icon={s.icon} size={14} fallback={<Box size={14} />} />{s.name}
          </button>
        ))}
        <button type="button" className={pill(making)} aria-pressed={making} onClick={onNew}>
          <Plus size={14} />{t('New Sustainment')}
        </button>
      </div>
      {current && (
        <div className="mt-2.5 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted-foreground">
          <span className="min-w-0 truncate">{current.description || t('Nothing written')}</span>
          {defs.length > 0 && (
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {defs.map(({ fn }) => (
                <button key={fn.id} type="button" onClick={() => onOpenFunction(fn)}
                  className="inline-flex h-9 items-center gap-1 rounded-sm text-foreground outline-none hover:underline md:h-7 focus-visible:bg-[var(--surface-strong)]">
                  <FunctionStatusMark status={fn.status} />{fn.name}
                </button>
              ))}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function PartHead({ title, hint, action }: { title: string; hint: string; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-start justify-between gap-4">
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold text-foreground">{title}</h2>
        <p className="text-[12px] text-muted-foreground">{hint}</p>
      </div>
      {action}
    </div>
  );
}

function FunctionsPart({ defs, onOpen, onAdd }: { defs: FnDef[]; onOpen: (fn: SustainmentFunction) => void; onAdd: () => void }) {
  const { t } = useI18n();
  return (
    <section aria-label={t('Functions')} className="max-w-4xl">
      <PartHead title={t('Functions')} hint={t('Each function is one job: invoicing, expenses. It is made as a draft and published once it is checked.')}
        action={<Button type="button" variant="secondary" size="sm" onClick={onAdd}><Plus size={14} />{t('Add a function')}</Button>} />
      {defs.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t('No functions yet. Start one from a business template or blank.')}</p>
      ) : (
        <ul className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]">
          {defs.map(({ fn, def }) => {
            const gaps = fn.status === 'draft' ? publishGaps(def).length : 0;
            return (
              <li key={fn.id}>
                <button type="button" onClick={() => onOpen(fn)}
                  className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-2 py-2.5 text-left outline-none transition-colors hover:bg-[var(--surface-strong)] focus-visible:bg-[var(--surface-strong)]">
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                      <ItemIcon icon={fn.icon} size={14} fallback={<Box size={14} />} className="text-muted-foreground" />{fn.name}
                    </span>
                    <span className="block truncate text-[12px] text-muted-foreground">{def.intent || t('Nothing written')}</span>
                  </span>
                  <span className="flex items-center gap-3 text-[12px] text-muted-foreground">
                    {gaps > 0 && <span>{t('{count} to settle before publishing', { count: String(gaps) })}</span>}
                    <span className="inline-flex items-center gap-1.5"><FunctionStatusMark status={fn.status} />{fn.status === 'published' ? t('Published') : t('Draft')}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const PART_TEXT: Record<Exclude<Part, 'functions'>, { title: string; hint: string; empty: string }> = {
  types: { title: 'Types', hint: 'The kinds of records the functions keep, and their fields', empty: 'No types defined yet.' },
  screens: { title: 'Screens', hint: 'The lists, boards, calendars and reports people use', empty: 'No screens yet: they come with the types.' },
  norms: { title: 'Rules', hint: 'Calculations, checks and conditions the records must keep', empty: 'No rules defined yet.' },
  intakes: { title: 'Intakes', hint: 'Where records come in from, and what starts each one', empty: 'No intakes defined yet.' },
  approvals: { title: 'Approvals', hint: 'Who confirms each kind of record, step by step', empty: 'No approvals defined yet.' },
};

/** What starts an intake, in the words its editor uses. */
const TRIGGER_LABEL: Record<string, string> = { mail: 'A mail arrives', webhook: 'An outside system sends them', schedule: 'At set times' };

/** One part's definitions across the Sustainment's functions, one row each. */
function DefinitionsPart({ part, defs, onOpen, onEditIntake }: {
  part: Exclude<Part, 'functions'>;
  defs: FnDef[];
  onOpen: (fn: SustainmentFunction) => void;
  /** Open an intake in its editor; key null adds one. */
  onEditIntake: (functionId: string, key: string | null) => void;
}) {
  const { t } = useI18n();
  const text = PART_TEXT[part];
  const rows = defs.flatMap(({ fn, def }) => {
    const typeLabel = (key: string) => def.types.find((x) => x.key === key)?.label || key;
    if (part === 'types') return def.types.map((x) => ({ fn, key: x.key, name: x.label || x.key, detail: `${x.kind} · ${x.fields.map((f) => f.label || f.key).join(', ')}` }));
    if (part === 'screens') return screensOf(def).map((x) => ({ fn, key: x.key, name: x.label, detail: [
      x.view ? t('Report') : x.layout === 'board' ? t('Board view') : x.layout === 'calendar' ? t('Calendar view') : t('Table view'),
      x.columns.map((c) => x.type?.fields.find((f) => f.key === c)?.label || x.labels[c] || c).join(', ')].filter(Boolean).join(' · ') }));
    if (part === 'norms') return def.norms.map((x) => ({ fn, key: x.key, name: x.label || x.key, detail: [x.on ? typeLabel(x.on) : null, x.expr ?? null].filter(Boolean).join(' · ') }));
    if (part === 'intakes') return def.intakes.map((x) => ({ fn, key: x.key, name: x.label || x.key,
      detail: [typeLabel(x.type), x.reads === 'file' ? t('Reads a file') : t('Reads rows'), x.trigger ? (TRIGGER_LABEL[x.trigger.on] ? t(TRIGGER_LABEL[x.trigger.on]) : t('Starts on {on}', { on: x.trigger.on })) : null].filter(Boolean).join(' · ') }));
    return def.approvals.map((x) => ({ fn, key: x.key, name: x.label || typeLabel(x.type),
      detail: x.steps.map((st, i) => `${i + 1}. ${whoLine({ role: st.role ?? null, workers: st.workers?.length ?? 0, ai: !!st.ai }, t)}`).join(' → ') }));
  });
  return (
    <section aria-label={t(text.title)} className="max-w-5xl">
      <PartHead title={t(text.title)} hint={t(text.hint)}
        action={part === 'intakes' && defs.length > 0 ? (
          // A new intake goes into a draft when there is one.
          <Button type="button" variant="secondary" size="sm"
            onClick={() => onEditIntake((defs.find((d) => d.fn.status === 'draft') ?? defs[0]).fn.id, null)}>
            <Plus size={14} />{t('Add an intake')}
          </Button>
        ) : undefined} />
      {rows.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t(text.empty)}</p>
      ) : (
        <table className="w-full table-fixed border-y border-[var(--border-subtle)] text-[13px]">
          <thead>
            <tr className="text-left text-[12px] text-muted-foreground">
              <th scope="col" className="w-[30%] py-2 pl-2 pr-3 font-medium">{t('Name')}</th>
              <th scope="col" className="py-2 pr-3 font-medium">{t('Details')}</th>
              <th scope="col" className="w-[22%] py-2 pr-2 font-medium">{t('Function')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
            {rows.map((r) => (
              <tr key={`${r.fn.id}:${r.key}`}>
                <td className="py-2 pl-2 pr-3 align-top">
                  {part === 'intakes' ? (
                    <button type="button" onClick={() => onEditIntake(r.fn.id, r.key)} title={r.name}
                      className="block max-w-full truncate rounded-sm text-left font-medium text-foreground outline-none hover:underline focus-visible:bg-[var(--surface-strong)]">
                      {r.name}
                    </button>
                  ) : <span className="block truncate font-medium text-foreground" title={r.name}>{r.name}</span>}
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">{r.key}</span>
                </td>
                <td className="py-2 pr-3 align-top text-muted-foreground"><span className="line-clamp-2 break-words">{r.detail}</span></td>
                <td className="py-2 pr-2 align-top">
                  <button type="button" onClick={() => onOpen(r.fn)}
                    className="inline-flex max-w-full items-center gap-1 truncate rounded-sm text-left text-foreground outline-none hover:underline focus-visible:bg-[var(--surface-strong)]">
                    <FunctionStatusMark status={r.fn.status} /><span className="truncate">{r.fn.name}</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
