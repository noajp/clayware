'use client';

import { useState } from 'react';
import { MoreHorizontal } from '@/ui/icons';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { useI18n } from '@/Function/i18n/I18nProvider';
import type { FieldDef, TypeDef } from '@/Function/sustainment/definition';
import { boardColumns, formatAmount, sumField, titleField } from '@/Function/sustainment/screens';
import { StageMark } from '../FunctionRecords';
import { FieldValue } from './FieldValue';
import type { AppView, FunctionApp } from './useFunctionApp';

// The records of one type as cards in columns, one column for each value of
// a field. Where a person may change that field at once (its type has no
// approval), a card is dragged to another column, or moved from
// its menu by anyone not dragging; what moved is said aloud.

export function RecordBoard({ app, type, field, columns, records, onOpen, onMove }: {
  app: FunctionApp;
  type: TypeDef;
  field: FieldDef;
  columns: readonly string[];
  records: readonly AppView[];
  onOpen: (id: string) => void;
  /** Absent where a card cannot be moved. */
  onMove?: (record: AppView, value: string) => void;
}) {
  const { t } = useI18n();
  const [over, setOver] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const [dragged, setDragged] = useState<string | null>(null);
  const title = titleField(type);
  const shown = columns.map((c) => type.fields.find((f) => f.key === c))
    .filter((f): f is FieldDef => !!f && f.key !== title?.key && f.key !== field.key).slice(0, 4);
  const money = type.fields.find((f) => f.type === 'money');
  const cols = boardColumns(field, records, app.words);
  const move = (record: AppView, value: string) => {
    onMove?.(record, value);
    setSaid(t('“{name}” moved to {column}', { name: app.nameOf(record), column: cols.find((c) => c.value === value)?.label ?? value }));
  };
  return (
    <>
    <p className="sr-only" aria-live="polite">{said}</p>
    <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto px-[30px] pb-4 pt-1 max-md:px-4">
      {cols.map((col) => {
        const key = col.value ?? '';
        const sums = money ? sumField(money, col.records) : [];
        const takes = !!onMove && col.value !== null;
        return (
          <section key={key} aria-label={col.label || t('No value')}
            onDragOver={takes ? (e) => { e.preventDefault(); setOver(key); } : undefined}
            onDragLeave={takes ? () => setOver((o) => (o === key ? null : o)) : undefined}
            onDrop={takes ? (e) => {
              e.preventDefault();
              setOver(null);
              const record = records.find((r) => r.id === dragged);
              setDragged(null);
              if (record && String(record.fields[field.key] ?? '') !== key) move(record, key);
            } : undefined}
            className={`flex min-w-[208px] max-w-[340px] flex-1 flex-col rounded-[10px] border transition-colors ${over === key ? 'border-[var(--accent-default)]' : 'border-transparent'} bg-[var(--surface-muted)]/60`}>
            <header className="flex h-10 shrink-0 items-center gap-2 px-3 text-[13px]">
              <h3 className="min-w-0 truncate font-medium text-foreground">{col.label || t('No value')}</h3>
              <span className="tabular-nums text-muted-foreground">{col.records.length}</span>
              {sums.length > 0 && <span className="ml-auto truncate text-[12px] tabular-nums text-muted-foreground">{sums.map((s) => formatAmount(s, app.words.locale)).join(' + ')}</span>}
            </header>
            <ul className="flex min-h-12 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
              {col.records.map((r) => (
                <li key={r.id} draggable={!!onMove} onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.id); setDragged(r.id); }} onDragEnd={() => { setDragged(null); setOver(null); }}
                  onClick={() => onOpen(r.id)}
                  className={`relative cursor-pointer select-none rounded-[8px] [content-visibility:auto] [contain-intrinsic-size:auto_96px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3 transition-colors hover:border-[var(--border-strong)] ${dragged === r.id ? 'opacity-50' : ''}`}>
                  <span className={`flex items-center gap-2 ${onMove ? 'pr-6' : ''}`}>
                    {r.stage !== 'confirmed' && <StageMark stage={r.stage} />}
                    <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(r.id); }}
                      className="min-h-6 min-w-0 truncate rounded-sm text-left text-[13px] font-medium text-foreground outline-none hover:underline focus-visible:underline">{app.nameOf(r)}</button>
                  </span>
                  {/* A card is read among its neighbours: the values say what
                      they are, and their names are there for a reader and on hover. */}
                  {onMove && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" aria-label={t('Move “{name}”', { name: app.nameOf(r) })} onClick={(e) => e.stopPropagation()}
                          className="absolute right-1.5 top-1.5 flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground max-md:size-11">
                          <MoreHorizontal size={14} />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                        <DropdownMenuLabel>{t('Move to')}</DropdownMenuLabel>
                        {cols.filter((c) => c.value !== null && c.value !== col.value).map((c) => (
                          <DropdownMenuItem key={c.value} className="text-[13px]" onSelect={() => move(r, c.value!)}>{c.label}</DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                  <dl className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
                    {shown.filter((f) => r.fields[f.key] !== undefined && r.fields[f.key] !== null && r.fields[f.key] !== '').map((f) => (
                      <div key={f.key} title={f.label || f.key} className={`min-w-0 max-w-full truncate ${f.type === 'ref' ? 'w-full' : ''}`}>
                        <dt className="sr-only">{f.label || f.key}</dt>
                        <dd className={`truncate tabular-nums ${f.type === 'money' ? 'font-medium text-foreground' : 'text-muted-foreground'}`}><FieldValue field={f} value={r.fields[f.key]} words={app.words} /></dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
    </>
  );
}
