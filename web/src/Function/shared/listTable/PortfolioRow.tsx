'use client';

import { memo, useState } from 'react';
import type { Json } from '@/types/database';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import { ProgressBelt } from '@/Function/shared/ProgressBelt';
import { CELL_TRIGGER_BASE, CustomColumnCell } from '@/Function/property/CustomColumnCell';
import { NavPortfolioIcon } from '@/Frame/sidebar/NavIcons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ChevronRight } from '@/ui/icons';
import type { DataColumn } from './useListColumns';
import { LEAD_CELL, LEAD_CELL_HOVER, ROW_END_HOVER, ROW_ROUND_BASE, type PortfolioListRow } from './shared';
import { SectionNameInput } from './SectionParts';

// A Portfolio row — the Object row's frame (mark, name renamed in place,
// the same cells and hover), with the Portfolios inside one stepping in on a
// guide line, as the tree holds them.

/** The lead cell's width (w-13), where a top-level row's mark sits. */
const LEAD_W = 52;
/** Where the mark sits in the lead cell (pl-7.5) and its size. */
const MARK_X = 30;
const MARK = 18;
/** How far a Portfolio inside another steps in. */
const NEST_STEP = 22;
/** The rounding where a tree line turns out to a row: a right angle, softened. */
const CORNER = 5;
/** The tree's lines: the strong border, mixed into the card so it is solid. */
const TREE_LINE = 'color-mix(in srgb, var(--text-tertiary) 45%, var(--card))';

export const PortfolioRow = memo(function PortfolioRow({
  row, visibleColumns, hasTrailingCol, onSelect, onRename, onCustomColumnValueChange, ariaRowIndex,
}: {
  row: PortfolioListRow;
  visibleColumns: DataColumn[];
  hasTrailingCol: boolean;
  onSelect: (id: string) => void;
  onRename?: (id: string, name: string) => void | Promise<void>;
  onCustomColumnValueChange?: (columnId: string, portfolioId: string, value: Json) => void | Promise<void>;
  ariaRowIndex?: number;
}) {
  const { t } = useI18n();
  const [renaming, setRenaming] = useState(false);
  const indent = row.depth * NEST_STEP;
  // At the top the mark sits in the lead cell; inside another it steps right
  // with the name, past the lead cell, so it is drawn in the name's cell. The
  // guide line runs down the middle of the parent's mark, in whichever cell
  // that falls.
  const mark = <ItemIcon icon={row.icon} color={row.color} size={MARK} fallback={<NavPortfolioIcon size={MARK} />} />;
  // The tree's lines, as Linear draws sub-initiatives: down the middle of each
  // level's marks, and from that line an arm out to this row's mark, turning
  // with a small rounded corner (the last row of a level ends in it; the
  // others' line runs straight on past it); and from a mark with Portfolios
  // inside it, down to them. One solid colour, so lines that meet do not
  // darken where they cross.
  const levelX = (level: number) => MARK_X + MARK / 2 + (level - 1) * NEST_STEP;
  const guides = row.depth > 0 ? row.guides ?? [] : [];
  type Piece =
    | { x: number; kind: 'line'; top: string; bottom: string }
    | { x: number; kind: 'corner' }
    | { x: number; kind: 'arm'; width: number };
  const pieces: Piece[] = [];
  guides.forEach((runsOn, k) => {
    const level = k + 1;
    const x = levelX(level);
    if (level === row.depth) {
      pieces.push({ x, kind: 'line', top: '0', bottom: runsOn ? '0' : `calc(50% + ${CORNER}px)` });
      pieces.push({ x, kind: 'corner' });
      pieces.push({ x: x + CORNER, kind: 'arm', width: MARK_X + indent - x - CORNER - 3 });
    } else if (runsOn) pieces.push({ x, kind: 'line', top: '0', bottom: '0' });
  });
  if (row.hasChildren) pieces.push({ x: levelX(row.depth + 1), kind: 'line', top: `calc(50% + ${MARK / 2 + 3}px)`, bottom: '0' });
  const drawIn = (cell: 'lead' | 'name') => pieces
    .filter((p) => (cell === 'lead' ? p.x < LEAD_W : p.x >= LEAD_W))
    .map((p, i) => {
      const left = p.x - (cell === 'name' ? LEAD_W : 0);
      if (p.kind === 'corner') {
        return <span key={i} aria-hidden className="pointer-events-none absolute border-b border-l"
          style={{ left, top: `calc(50% - ${CORNER}px)`, width: CORNER + 1, height: CORNER + 1, borderColor: TREE_LINE, borderBottomLeftRadius: CORNER }} />;
      }
      if (p.kind === 'arm') {
        return <span key={i} aria-hidden className="pointer-events-none absolute h-px" style={{ left: left + 1, top: '50%', width: Math.max(0, p.width - 1), background: TREE_LINE }} />;
      }
      return <span key={i} aria-hidden className="pointer-events-none absolute w-px" style={{ left, top: p.top, bottom: p.bottom, background: TREE_LINE }} />;
    });
  return (
    <tr data-row data-row-id={row.id} aria-rowindex={ariaRowIndex} tabIndex={0}
      onClick={() => onSelect(row.id)}
      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); onSelect(row.id); } }}
      className={`group cursor-pointer select-none leading-[1.4] ${ROW_ROUND_BASE} [&:hover>td:not(:first-child):not(:last-child)]:bg-muted/70 ${ROW_END_HOVER}`}>
      <td className={`sticky left-0 z-10 bg-card w-13 pl-7.5 pr-1.5 py-2 ${LEAD_CELL} ${LEAD_CELL_HOVER}`}>
        {drawIn('lead')}
        {row.depth === 0 && <div className="flex items-center text-muted-foreground/70">{mark}</div>}
      </td>
      <td className="relative md:sticky md:left-13 z-10 bg-card pl-3.5 pr-0.5 py-2 min-w-0 max-w-0">
        {drawIn('name')}
        {row.depth > 0 && (
          <span className="absolute top-1/2 flex -translate-y-1/2 items-center text-muted-foreground/70" style={{ left: MARK_X + indent - LEAD_W }}>{mark}</span>
        )}
        <div className="list-row-inner flex min-w-0 min-h-[1.875rem] flex-col justify-center" style={{ marginLeft: indent }}>
          <div className="flex min-w-0 items-center">
          {renaming && onRename ? (
            <SectionNameInput initial={row.name} placeholder={t('Portfolio name')} className="w-full text-[13px]"
              onDone={(name) => { setRenaming(false); if (name && name !== row.name) void onRename(row.id, name); }} />
          ) : (<>
            {row.depth === 0 && row.path && row.path.length > 0 && (
              <span className="mr-1.5 flex min-w-0 max-w-[50%] shrink items-center gap-1 text-[13px] text-muted-foreground" title={row.path.join(' › ')}>
                <span className="truncate">{row.path.join(' › ')}</span>
                <ChevronRight size={12} className="shrink-0 opacity-60" />
              </span>
            )}
            <span className={`list-row-title text-[13px] font-medium text-foreground truncate min-w-0 ${onRename ? 'cursor-text' : ''}`}
              onClick={onRename ? (e) => {
                if (e.shiftKey || e.metaKey || e.ctrlKey) return;
                e.stopPropagation();
                setRenaming(true);
              } : undefined}>{row.name}</span>
          </>)}
          <span className="flex-1" />
          </div>
          {row.description && !renaming && (
            <span className="truncate text-[12px] leading-[1.35] text-muted-foreground">{row.description}</span>
          )}
        </div>
      </td>
      {/* The Element rows' signals cell — a Portfolio carries none. */}
      <td className="p-0" />
      {visibleColumns.map((col) => <PortfolioCell key={col.id} column={col} row={row} onCustomColumnValueChange={onCustomColumnValueChange} />)}
      {hasTrailingCol && <td className="table-cell w-8 px-1 py-2" />}
    </tr>
  );
});

function PortfolioCell({ column, row, onCustomColumnValueChange }: {
  column: DataColumn;
  row: PortfolioListRow;
  onCustomColumnValueChange?: (columnId: string, portfolioId: string, value: Json) => void | Promise<void>;
}) {
  if (column.kind === 'custom') {
    const col = column.custom;
    if (!col || !onCustomColumnValueChange || (col.activity_space_id && row.activity_space_id && row.activity_space_id !== col.activity_space_id)) {
      return <td className="table-cell px-1.5 py-2 max-w-0 text-muted-foreground/30 overflow-hidden" />;
    }
    return (
      <td className={`table-cell px-1.5 py-1 max-w-0 overflow-hidden ${column.align === 'end' ? 'text-right' : ''}`} onClick={(e) => e.stopPropagation()}>
        <CustomColumnCell column={col} value={col.values?.[row.id]?.value ?? null} onChange={(v) => onCustomColumnValueChange(col.id, row.id, v)} />
      </td>
    );
  }
  if (column.id === 'progress') {
    return (
      <td className="table-cell pl-3 pr-1.5 py-2 max-w-0 overflow-hidden">
        <div className="flex items-center gap-2">
          <ProgressBelt value={row.progress} className="flex-1" />
          <span className="text-[12px] text-muted-foreground w-9 text-right tabular-nums shrink-0">{row.progress}%</span>
        </div>
      </td>
    );
  }
  if (column.id === 'lead') {
    return (
      <td className="table-cell px-1.5 py-1 max-w-0 overflow-hidden">
        <span className={`${CELL_TRIGGER_BASE} gap-1.5`}>
          {row.lead && <><WorkerAvatar worker={row.lead} size={18} /><span className="truncate">{row.lead.name}</span></>}
        </span>
      </td>
    );
  }
  return <td className="table-cell px-1.5 py-2 max-w-0 text-muted-foreground/30 overflow-hidden" />;
}
