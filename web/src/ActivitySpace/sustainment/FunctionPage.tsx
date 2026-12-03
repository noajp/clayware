'use client';

import { useState } from 'react';
import { Button } from '@/ui/button';
import { Textarea } from '@/ui/textarea';
import { Box } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ConfirmDialog } from '@/Function/shared/ConfirmDialog';
import { ElementProgressMark } from '@/Function/shared/ElementProgressMark';
import { DetailPage, PageHead } from '@/Function/shared/PageHead';
import { formatElementDate } from '@/Function/shared/dateUtils';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { screensOf, titleField } from '@/Function/sustainment/screens';
import { definitionFromTemplate, templateOf } from '@/Function/sustainment/businessTemplates';
import {
  DEFINITION_SECTIONS, SECTION_META, publishGaps, readDefinition, withSection, type DefinitionGap, type DefinitionSection, type FunctionStatus,
} from '@/Function/sustainment/definition';
import type { FunctionPatch } from '@/hooks/useSustainmentFunctions';
import type { SustainmentFunction } from '@/types/database';
import { whoLine } from './FunctionRecords';
import { SectionLines } from './SectionLines';

// A function's definition: what it is for and how it works, section by
// section in the order work flows through it — where records come in, what
// they are, the rules, the dates, who confirms — with what it keeps and the
// screens people get. A draft is edited in place. Publishing checks that the
// definition says enough, and a published function is read-only until it is
// taken back to a draft. Its screens are its own pages (app/).

/** The definition's sections in the order work flows through them. */
const WORK_ORDER: DefinitionSection[] = ['intake', 'things', 'facts', 'commitments', 'matches', 'norms', 'time', 'approvals'];

/** Draft or Published, as the mark every status uses and its word. */
export function FunctionStatusMark({ status, size = 14 }: { status: FunctionStatus; size?: number }) {
  return <ElementProgressMark status={status === 'published' ? 'done' : 'backlog'} progress={status === 'published' ? 100 : 0} size={size} />;
}

export function FunctionPage({ fn, onUpdate, onRemove, onOpenScreen }: {
  fn: SustainmentFunction;
  onUpdate: (patch: FunctionPatch) => Promise<void>;
  /** Removes it; the page then goes back to the Sustainment. */
  onRemove: () => Promise<void>;
  /** Open one of its screens. */
  onOpenScreen: (key: string) => void;
}) {
  const { t, locale } = useI18n();
  const def = readDefinition(fn.definition);
  const draft = fn.status === 'draft';
  const [gaps, setGaps] = useState<DefinitionGap[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [differences, setDifferences] = useState(fn.differences ?? '');
  const screens = screensOf(def);
  const template = draft && def.types.length === 0 ? templateOf(fn.template_key) : null;
  const [seenDifferences, setSeenDifferences] = useState(fn.differences ?? '');
  if ((fn.differences ?? '') !== seenDifferences) {
    setSeenDifferences(fn.differences ?? '');
    setDifferences(fn.differences ?? '');
  }

  // What went wrong, in the person's language (the hooks report in English).
  const reason = (e: unknown) => t(e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? "Couldn't save");
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setFailure(null);
    try { await work(); } catch (e) { setFailure(reason(e)); } finally { setBusy(false); }
  };
  /** A save the page head reports itself: it shows what is thrown. */
  const saved = (work: Promise<void>) => work.catch((e) => { throw new Error(reason(e)); });
  const publish = () => {
    const missing = publishGaps(def);
    setGaps(missing);
    if (missing.length === 0) void run(() => onUpdate({ status: 'published' }));
  };

  return (
    <DetailPage
      head={
        <PageHead
          icon={<ItemIcon icon={fn.icon} size={20} fallback={<Box size={20} />} />}
          title={fn.name} description={def.intent} canEdit={draft}
          titleLabel={t('Function name')} titlePlaceholder={t('Function name')}
          descriptionLabel={t('What it is for')}
          descriptionPlaceholder={t('Who uses it, and what must always be right')}
          emptyDescription={t('Nothing written')}
          onSaveTitle={(name) => saved(onUpdate({ name }))}
          onSaveDescription={(intent) => saved(onUpdate({ definition: { ...def, intent } }))}
          under={
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
                <FunctionStatusMark status={fn.status} />
                {draft ? t('Draft') : fn.published_at
                  ? t('Published {date}', { date: formatElementDate(fn.published_at) ?? '' })
                  : t('Published')}
              </span>
              {draft
                ? <Button type="button" variant="primary" size="sm" disabled={busy} onClick={publish}>{t('Publish')}</Button>
                : <Button type="button" variant="secondary" size="sm" disabled={busy}
                    onClick={() => void run(() => onUpdate({ status: 'draft' }))}>{t('Edit as draft')}</Button>}
              <Button type="button" variant="ghost" size="sm" disabled={busy} className="text-muted-foreground"
                onClick={() => setConfirmDelete(true)}>{t('Delete')}</Button>
            </div>
          }
        />
      }>
      {(gaps.length > 0 || failure) && (
        <div role="alert" className="rounded-[var(--radius-sm)] border border-[var(--border-default)] px-3 py-2 text-[13px] text-[var(--status-danger)]">
          {failure ?? (
            <>
              <p className="font-medium">{t('Not published yet. It still needs:')}</p>
              <ul className="mt-1 list-disc pl-5">{gaps.map((g, i) => <li key={i}>{t(g.message, g.values)}</li>)}</ul>
            </>
          )}
        </div>
      )}

      {template && (
        <section aria-label={t('Records and screens')} className="rounded-[var(--radius-md)] border border-[var(--border-default)] px-4 py-3">
          <p className="text-[13px] font-medium text-foreground">{t('This function has no records or screens yet.')}</p>
          <p className="mt-0.5 text-[13px] leading-[20px] text-muted-foreground">{t('Its template has them: the fields of each record, the lists and boards people use. Lines you wrote here stay.')}</p>
          <Button type="button" variant="primary" size="sm" className="mt-3" disabled={busy}
            onClick={() => void run(async () => {
              const from = definitionFromTemplate(template, locale);
              await onUpdate({ definition: { ...from, intent: def.intent || from.intent, sections: def.sections } });
            })}>
            {t('Add records and screens from the template')}
          </Button>
        </section>
      )}

      {def.types.length > 0 && (
        <section aria-label={t('Records and screens')}>
          <SectionHeading label={t('Records and screens')} hint={t('What it keeps, and how people open it')} />
          <ul className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]">
            {screens.map((s) => (
              <li key={s.key}>
                <button type="button" onClick={() => onOpenScreen(s.key)}
                  className="grid w-full grid-cols-[minmax(0,180px)_88px_minmax(0,1fr)] items-baseline gap-x-4 px-2 py-2 text-left text-[13px] outline-none transition-colors hover:bg-[var(--surface-strong)] focus-visible:bg-[var(--surface-strong)]">
                  <span className="truncate font-medium text-foreground">{s.label}</span>
                  <span className="truncate text-muted-foreground">{s.view ? t('Report') : s.layout === 'board' ? t('Board view') : s.layout === 'calendar' ? t('Calendar view') : t('Table view')}</span>
                  <span className="truncate text-muted-foreground">
                    {s.type ? [titleField(s.type), ...s.type.fields.filter((f) => f.key !== titleField(s.type!)?.key)].map((f) => f?.label || f?.key).join(', ') : s.columns.map((c) => s.labels[c] ?? c).join(', ')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Only a function that started from a template has something to differ from. */}
      {((draft && fn.template_key) || differences.trim()) && (
        <section aria-label={t('What differs for your company')}>
          <SectionHeading label={t('What differs for your company')}
            hint={t('In your own words. Then change the lines below to match.')} />
          {draft ? (
            <Textarea value={differences} rows={2} aria-label={t('What differs for your company')}
              onChange={(e) => setDifferences(e.target.value)}
              onBlur={() => {
                const next = differences.trim();
                if (next !== (fn.differences ?? '').trim()) void run(() => onUpdate({ differences: next || null }));
              }}
              placeholder={t('e.g. A different closing day, an extra approval step, other names for things')} />
          ) : <p className="whitespace-pre-wrap text-[13px] leading-[20px] text-foreground">{differences}</p>}
        </section>
      )}

      {/* One column, top to bottom in the order work flows: the heading on
          the left, its lines on the right (stacked on a narrow screen). */}
      <div className="flex flex-col divide-y divide-[var(--border-subtle)]">
        {WORK_ORDER.filter((section) => DEFINITION_SECTIONS.includes(section)).map((section) => {
          const meta = SECTION_META[section];
          // A published function shows only what it defines.
          if (!draft && def.sections[section].length === 0) return null;
          return (
            <section key={section} aria-label={t(meta.label)}
              className="grid min-w-0 gap-x-8 gap-y-1 py-3 first:pt-0 md:grid-cols-[200px_minmax(0,1fr)]">
              <SectionHeading label={t(meta.label)} hint={t(meta.hint)} />
              <SectionLines label={t(meta.label)} lines={def.sections[section]} readOnly={!draft}
                onChange={(next) => void run(() => onUpdate({ definition: withSection(def, section, next) }))} />
            </section>
          );
        })}
        {(def.approvals ?? []).length > 0 && (
          <section aria-label={t('Approval')} className="grid min-w-0 gap-x-8 gap-y-1 py-3 md:grid-cols-[200px_minmax(0,1fr)]">
            <SectionHeading label={t('Approval')} hint={t('Who confirms each kind of record, step by step')} />
            <ul className="flex flex-col gap-2 text-[13px]">
              {def.approvals.map((a) => {
                const type = def.types.find((x) => x.key === a.type);
                return (
                  <li key={a.key}>
                    <span className="font-medium text-foreground">{a.label || type?.label || a.type}</span>
                    <ol className="mt-0.5 list-decimal pl-5 text-muted-foreground">
                      {a.steps.map((st, i) => (
                        <li key={i}>
                          {st.label || t('Step {n}', { n: String(i + 1) })}
                          {' · '}
                          {whoLine({ role: st.role ?? null, workers: st.workers?.length ?? 0, ai: !!st.ai }, t)}
                        </li>
                      ))}
                    </ol>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>

      <ConfirmDialog open={confirmDelete} title={t('Delete “{name}”?', { name: fn.name })}
        description={t('Its definition is removed for everyone in this Space. This cannot be undone.')}
        busy={busy} onCancel={() => setConfirmDelete(false)}
        // Refused or not, the question is answered: a refusal shows on the page.
        onConfirm={() => void run(async () => { try { await onRemove(); } finally { setConfirmDelete(false); } })} />
    </DetailPage>
  );
}

function SectionHeading({ label, hint }: { label: string; hint: string }) {
  return (
    <div className="mb-1.5">
      <h2 className="text-[13px] font-semibold leading-[20px] text-foreground">{label}</h2>
      <p className="text-[12px] leading-[16px] text-muted-foreground">{hint}</p>
    </div>
  );
}
