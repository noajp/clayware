'use client';

import { useState } from 'react';
import { Button } from '@/ui/button';
import { Input } from '@/ui/input';
import { Download } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { DateField } from '@/Function/shared/date';
import { toDateOnlyString } from '@/Function/shared/dateUtils';
import { notifyError } from '@/Function/shared/toastStore';
import { formatAmount, valueText, wordsOf, type Screen } from '@/Function/sustainment/screens';
import { readSustainmentExport, useSustainmentProjection } from '@/hooks/useSustainmentRecords';
import { downloadText } from './downloadText';
import type { FunctionApp } from './useFunctionApp';

// A view's rows for a day: what the ledger works out (what is left, what is
// overdue, a report for one client), never kept. The day and the values the
// view takes are at its top; a row opens the record it was worked out from.

const amount = (v: unknown): v is { amount: string } => !!v && typeof v === 'object' && 'amount' in v;

export function ViewPage({ app, screen, onOpen }: { app: FunctionApp; screen: Screen; onOpen: (id: string) => void }) {
  const { t } = useI18n();
  const view = app.def.views.find((v) => v.key === screen.view)!;
  const params = view.params ?? [];
  const [day, setDay] = useState(() => toDateOnlyString(new Date()));
  const [given, setGiven] = useState<Record<string, string>>({});
  const ready = params.every((p) => given[p.key]?.trim());
  const published = app.fn.status === 'published';
  const { data, loading, error } = useSustainmentProjection(app.fn.id, view.key, { day, params: given, version: app.version, enabled: published && ready });
  const rows = data?.rows ?? [];
  // A column is lined up on the right when it holds amounts or numbers.
  const number = (v: unknown) => amount(v) || typeof v === 'number' || (typeof v === 'string' && /^-?(0|[1-9]\d*)(\.\d+)?$/.test(v));
  const numeric = new Set(screen.columns.filter((c) => {
    const values = rows.map((r) => r.columns[c]).filter((v) => v !== null && v !== undefined && v !== '');
    return values.length > 0 && values.every(number);
  }));
  const isId = (id: unknown) => typeof id === 'string' && !!app.standing(id);
  const text = (v: unknown) => (isId(v) ? app.nameOf(app.standing(v as string)!) : valueText(undefined, v, app.words));
  const save = async () => {
    try { downloadText(`${screen.label}-${day}.csv`, await readSustainmentExport(app.fn.id, view.key, day, given)); } catch (e) { notifyError(e, t('Could not write the file.')); }
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-end gap-3 px-[30px] py-3 max-md:px-4">
        <div>
          <span className="mb-1 block text-[12px] text-muted-foreground">{t('As of')}</span>
          <DateField withYear value={day} onChange={(next) => next && setDay(next)} size="md" variant="secondary" clearable={false} aria-label={t('As of')} />
        </div>
        {params.map((p) => (
          <label key={p.key} className="block w-[200px]">
            <span className="mb-1 block truncate text-[12px] text-muted-foreground">{p.label || wordsOf(p.key)}</span>
            {p.type === 'day'
              ? <DateField withYear value={given[p.key] ?? null} onChange={(next) => setGiven((g) => ({ ...g, [p.key]: next ?? '' }))} size="md" variant="secondary" block aria-label={p.label || p.key} />
              : <Input value={given[p.key] ?? ''} inputMode={p.type === 'number' ? 'decimal' : undefined} onChange={(e) => setGiven((g) => ({ ...g, [p.key]: e.target.value }))} />}
          </label>
        ))}
        {view.export && <Button type="button" variant="secondary" size="md" className="ml-auto" disabled={!ready || rows.length === 0} onClick={() => void save()}><Download size={14} />{t('Download as CSV')}</Button>}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {!published ? <Message>{t('Publish this function to start keeping records.')}</Message>
          : !ready ? <Message>{t('Fill in what this report is for.')}</Message>
            : error ? <Message alert>{error instanceof Error ? t(error.message) : t('Could not load the records. Try again.')}</Message>
              : loading ? <Message>{t('Loading…')}</Message>
                : rows.length === 0 ? <Message>{t('Nothing to show for this day.')}</Message> : (
                  <table className="w-full border-separate border-spacing-0 text-[13px]">
                    <thead className="sticky top-0 z-10">
                      <tr className="h-9 text-left text-[12px] text-muted-foreground">
                        {screen.columns.map((c, i) => (
                          <th key={c} scope="col" className={`whitespace-nowrap border-b border-[var(--border-default)] bg-card pr-5 font-normal ${i === 0 ? 'pl-[30px] max-md:pl-4' : ''} ${numeric.has(c) ? 'text-right' : ''}`}>
                            {screen.labels[c] ?? wordsOf(c)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id} className={`group h-10 ${isId(r.id) ? 'cursor-pointer' : ''}`} onClick={() => { if (isId(r.id)) onOpen(r.id); }}>
                          {screen.columns.map((c, i) => {
                            const why = r.unevaluated?.[c];
                            const value = why ? <span className="text-muted-foreground" title={why}>{t('Not worked out')}</span> : text(r.columns[c]);
                            return (
                              <td key={c} className={`max-w-[320px] truncate border-b border-[var(--border-subtle)] pr-5 text-foreground group-hover:bg-foreground/[0.05] ${i === 0 ? 'pl-[30px] font-medium max-md:pl-4' : ''} ${numeric.has(c) ? 'text-right tabular-nums' : ''}`}>
                                {i === 0 && isId(r.id)
                                  ? <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(r.id); }} className="max-w-full truncate rounded-sm text-left outline-none group-hover:underline focus-visible:underline">{value}</button>
                                  : value}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                    {rows.length > 1 && screen.totals.some((c) => (data?.sums[c] ?? []).length > 0) && (
                      <tfoot className="sticky bottom-0">
                        <tr className="h-9 text-[12px]">
                          {screen.columns.map((c, i) => (
                            <td key={c} className={`border-t border-[var(--border-default)] bg-card pr-5 ${i === 0 ? 'pl-[30px] text-muted-foreground max-md:pl-4' : 'text-right font-medium tabular-nums text-foreground'}`}>
                              {i === 0 ? t('Total') : (screen.totals.includes(c) ? data?.sums[c] ?? [] : []).map((s, n) => <span key={n} className="block">{formatAmount(s, app.words.locale)}</span>)}
                            </td>
                          ))}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                )}
        {(data?.undecided.length ?? 0) > 0 && <Message>{t('{count} records could not be decided and are not listed.', { count: String(data!.undecided.length) })}</Message>}
      </div>
    </div>
  );
}

function Message({ alert = false, children }: { alert?: boolean; children: React.ReactNode }) {
  return <p role={alert ? 'alert' : undefined} className={`whitespace-pre-wrap px-[30px] py-8 text-[13px] max-md:px-4 ${alert ? 'text-[var(--status-danger-text)]' : 'text-muted-foreground'}`}>{children}</p>;
}
