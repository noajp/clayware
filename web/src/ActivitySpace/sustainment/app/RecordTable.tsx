'use client';

import { useState } from 'react';
import { Button } from '@/ui/button';
import { Checkbox } from '@/ui/checkbox';
import { ArrowDown, ArrowUp } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import type { FieldDef, TypeDef, ViewOrder } from '@/Function/sustainment/definition';
import { formatAmount, isNumeric, sumField, titleField } from '@/Function/sustainment/screens';
import { CheckChip, needsCheck, StageMark } from '../FunctionRecords';
import { FieldValue } from './FieldValue';
import type { AppView, FunctionApp } from './useFunctionApp';

// The records of one type as a table: the record's name first and kept in
// view while the rest scrolls sideways, amounts lined up on the right with
// their total at the foot, a press on a heading to order by it. A mark
// stands only where there is something to say: a record waiting for someone,
// or a cancelled one; a confirmed one needs none.

/** How wide a column opens, by what it holds. */
const widthOf = (f: FieldDef): number => (f.type === 'money' ? 136 : f.type === 'quantity' || f.type === 'number' ? 112
  : f.type === 'date' ? 130 : f.type === 'datetime' ? 168 : f.type === 'boolean' ? 84 : f.type === 'choice' ? 132 : 164);
const NAME_WIDTH = 220;
const NAME_WIDTH_IN_SECTION = 176;
const SELECT_WIDTH = 34;
/** Rows drawn before asking for more. */
const PAGE = 100;

export function RecordTable({ app, type, columns, records, order, onOrder, onOpen, selected, onSelect, totals, empty, inset = true }: {
  app: FunctionApp;
  type: TypeDef;
  columns: readonly string[];
  records: readonly AppView[];
  order?: readonly ViewOrder[];
  onOrder?: (order: ViewOrder[]) => void;
  onOpen: (id: string) => void;
  selected?: ReadonlySet<string>;
  onSelect?: (next: Set<string>) => void;
  /** The columns added up at the foot. */
  totals: readonly string[];
  empty: React.ReactNode;
  /** The page's side margins inside the table; off where the table stands in a section. */
  inset?: boolean;
}) {
  const { t } = useI18n();
  const [limit, setLimit] = useState(PAGE);
  const title = titleField(type);
  const fields = columns.map((c) => type.fields.find((f) => f.key === c)).filter((f): f is FieldDef => !!f && f.key !== title?.key);
  const picking = !!selected && !!onSelect;
  const all = picking && records.length > 0 && records.every((r) => selected.has(r.id));
  const sort = order?.[0];
  const toggle = (key: string) => {
    if (!onOrder) return;
    onOrder(sort?.column !== key ? [{ column: key }] : sort.desc ? [] : [{ column: key, desc: true }]);
  };
  const sums = records.length > 1 ? fields.map((f) => (totals.includes(f.key) ? sumField(f, records) : [])) : [];
  const hasSums = sums.some((s) => s.length > 0);
  const nameWidth = inset ? NAME_WIDTH : NAME_WIDTH_IN_SECTION;
  const edge = inset ? 'pl-[30px] max-md:pl-4' : 'pl-2';

  const heading = (f: FieldDef, right: boolean) => {
    const on = sort?.column === f.key;
    const label = f.label || f.key;
    const Arrow = sort?.desc ? ArrowDown : ArrowUp;
    if (!onOrder) return <span className="truncate" title={label}>{label}</span>;
    return (
      <button type="button" onClick={() => toggle(f.key)} title={label}
        className={`inline-flex h-8 max-w-full items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:text-foreground ${right ? 'flex-row-reverse' : ''} ${on ? 'text-foreground' : ''}`}>
        <span className="truncate">{label}</span>
        {on && <Arrow size={12} className="shrink-0" />}
      </button>
    );
  };
  const ariaSort = (key: string): 'ascending' | 'descending' | undefined => (onOrder && sort?.column === key ? (sort.desc ? 'descending' : 'ascending') : undefined);

  if (records.length === 0) return <div className={`${edge} py-10 pr-[30px] text-[13px] text-muted-foreground`}>{empty}</div>;
  return (
    <>
      <table className="w-full table-fixed border-separate border-spacing-0 text-[13px]"
        style={{ minWidth: nameWidth + fields.reduce((w, f) => w + widthOf(f), 0) + (picking ? SELECT_WIDTH : 0) + (inset ? 60 : 12) }}>
        <colgroup>
          {picking && <col style={{ width: SELECT_WIDTH + (inset ? 22 : 0) }} />}
          <col style={{ minWidth: nameWidth }} />
          {fields.map((f) => <col key={f.key} style={{ width: widthOf(f) }} />)}
          {inset && <col style={{ width: 30 }} />}
        </colgroup>
        <thead className="sticky top-0 z-20">
          <tr className="h-9 text-left text-[12px] text-muted-foreground">
            {picking && (
              <th scope="col" className={`border-b border-[var(--border-default)] bg-card font-normal ${edge}`}>
                <label className="flex h-9 cursor-pointer items-center"><Checkbox aria-label={t('Select all')} checked={all} onChange={() => onSelect(all ? new Set() : new Set(records.map((r) => r.id)))} /></label>
              </th>
            )}
            <th scope="col" aria-sort={title ? ariaSort(title.key) : undefined}
              className={`sticky left-0 z-10 border-b border-[var(--border-default)] bg-card pr-3 font-normal ${picking ? '' : edge}`}>
              {title ? heading(title, false) : type.label || type.key}
            </th>
            {fields.map((f) => (
              <th key={f.key} scope="col" aria-sort={ariaSort(f.key)}
                className={`truncate border-b border-[var(--border-default)] bg-card pr-4 font-normal ${isNumeric(f) ? 'text-right' : ''}`}>
                {heading(f, isNumeric(f))}
              </th>
            ))}
            {inset && <th aria-hidden className="border-b border-[var(--border-default)] bg-card" />}
          </tr>
        </thead>
        <tbody>
          {records.slice(0, limit).map((r) => {
            const on = !!selected?.has(r.id);
            const ground = on ? 'bg-[color-mix(in_srgb,var(--accent-default)_14%,var(--card))]' : 'bg-card group-hover:bg-[color-mix(in_srgb,var(--foreground)_5%,var(--card))]';
            const line = 'border-b border-[var(--border-subtle)]';
            return (
              <tr key={r.id} className="group h-10 cursor-pointer" aria-selected={picking ? on : undefined} onClick={() => onOpen(r.id)}>
                {picking && (
                  <td className={`${ground} ${line} ${edge}`} onClick={(e) => e.stopPropagation()}>
                    {/* The whole cell is the box's: a near miss does not open the record. */}
                    <label className="flex h-10 cursor-pointer items-center">
                    <Checkbox aria-label={t('Select {name}', { name: app.nameOf(r) })} checked={on}
                      className={`transition-opacity focus-visible:opacity-100 group-hover:opacity-100 max-md:opacity-100 ${selected.size ? '' : 'opacity-40'}`}
                      onChange={() => { const next = new Set(selected); if (on) next.delete(r.id); else next.add(r.id); onSelect(next); }} />
                    </label>
                  </td>
                )}
                <td className={`sticky left-0 z-10 pr-3 ${ground} ${line} ${picking ? '' : edge}`}>
                  <span className="flex min-w-0 items-center gap-2">
                    {r.stage !== 'confirmed' && <StageMark stage={r.stage} />}
                    <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(r.id); }}
                      className="min-h-6 min-w-0 truncate rounded-sm text-left font-medium text-foreground outline-none group-hover:underline focus-visible:underline">
                      {app.nameOf(r)}
                    </button>
                    {r.stage === 'claim' && needsCheck(r) && <CheckChip />}
                  </span>
                </td>
                {fields.map((f) => (
                  <td key={f.key} className={`truncate pr-4 text-foreground ${ground} ${line} ${isNumeric(f) ? 'text-right tabular-nums' : ''}`}>
                    <FieldValue field={f} value={r.fields[f.key]} words={app.words} />
                  </td>
                ))}
                {inset && <td aria-hidden className={`${ground} ${line}`} />}
              </tr>
            );
          })}
        </tbody>
        {hasSums && (
          <tfoot className="sticky bottom-0 z-20">
            <tr className="h-9 text-[12px] text-muted-foreground">
              {picking && <td className="border-t border-[var(--border-default)] bg-card" />}
              <td className={`sticky left-0 border-t border-[var(--border-default)] bg-card pr-3 ${picking ? '' : edge}`}>{t('Total')}</td>
              {sums.map((s, i) => (
                <td key={fields[i].key} className="border-t border-[var(--border-default)] bg-card pr-4 text-right font-medium tabular-nums text-foreground">
                  {s.map((v, n) => <span key={n} className="block truncate">{formatAmount(v, app.words.locale)}</span>)}
                </td>
              ))}
              {inset && <td className="border-t border-[var(--border-default)] bg-card" />}
            </tr>
          </tfoot>
        )}
      </table>
      {records.length > limit && (
        <div className={`${edge} py-3`}>
          <Button type="button" variant="ghost" size="sm" onClick={() => setLimit((n) => n + PAGE)}>
            {t('Show {count} more', { count: String(Math.min(PAGE, records.length - limit)) })}
          </Button>
        </div>
      )}
    </>
  );
}
