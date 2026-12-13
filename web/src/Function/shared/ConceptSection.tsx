'use client';

import { useState, type ReactNode } from 'react';
import { MoreHorizontal, Plus, SlidersHorizontal } from '@/ui/icons';
import { useHiddenSections } from '@/Function/shared/sectionVisibility';
import { MORE_BUTTON } from '@/Function/shared/ActionMenus';
import { DisclosureTriangle } from '@/Function/shared/DisclosureTriangle';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { FONT } from '@/shared/designTokens';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger,
} from '@/ui/dropdown-menu';
import { MenuIcon } from '@/ui/icons/MenuIcon';

// =============================================================
// A section of a concept's page that holds things added to it — a Vision's
// Artifacts and Portfolios, a Portfolio's Artifacts, Portfolios and
// Objects. One shape for all of them:
//
//   Title ▶ 3                              [display] + …
//   Name                    Due date   Lead   Progress
//   rows…            (empty: the heading alone)
//
// The title folds the section. "Display" picks which columns the rows show
// (kept in this browser per section); "+" adds — directly, or from a menu
// when there is more than one way; "…" hides the section, which the page's
// own "…" (beside its name) lists to show again (sectionVisibility).
// =============================================================

export interface SectionColumn {
  key: string;
  label: string;
  /** The column's width (a SECTION_CELL entry). Given, the column's name
   *  heads it above the rows, which use the same width. */
  cell?: string;
  /** The rows draw this column's value 8px in (a cell's own padding): its
   *  name starts there too. */
  inset?: boolean;
}

/** The widths the rows of these sections share, so a Portfolio's owner sits
 *  under an Object's lead and every progress bar lines up. As a row narrows
 *  (each row and the header measure themselves with @container), the columns
 *  step aside right to left, and the name always keeps room to be read. */
export const SECTION_CELL = {
  type: 'w-20 shrink-0 @max-[620px]:hidden',
  due: 'w-24 shrink-0 @max-[530px]:hidden',
  person: 'w-28 shrink-0 @max-[420px]:hidden',
  progress: 'w-24 shrink-0 @max-[260px]:hidden',
} as const;

/** The name cell every row of these sections starts with, after its icon. */
export const SECTION_NAME = 'min-w-[7.5rem] flex-1 truncate text-left text-[13px] font-medium text-foreground';

const storageKey = (id: string) => `clayware.section.${id}`;

function readHidden(id: string, fallback: readonly string[]): Set<string> {
  try {
    const raw = window.localStorage.getItem(storageKey(id));
    if (raw) return new Set(JSON.parse(raw) as string[]);
  } catch { /* private window */ }
  return new Set(fallback);
}

export function ConceptSection({
  page, id, title, count, columns = [], defaultHidden = [], addLabel, onAdd, addMenu, addAnchor, empty, hideable = true, children,
}: {
  /** The kind of page it is on ("vision", "portfolio"): hiding a section
   *  hides it on every page of that kind. */
  page: string;
  /** Names the section in this browser's display settings. */
  id: string;
  title: string;
  count?: number;
  /** The columns "Display" can show or hide. */
  columns?: SectionColumn[];
  defaultHidden?: string[];
  /** What adding does, in words ("Add Artifact"): the "+" button's name. */
  addLabel: string;
  /** "+" adds at once. */
  onAdd?: () => void;
  /** "+" opens these `DropdownMenuItem`s instead. */
  addMenu?: ReactNode;
  /** Anchored under the header (a picker opened from "+"). */
  addAnchor?: ReactNode;
  /** Nothing is in it yet: no rows, and no "Display". */
  empty: boolean;
  /** False where the section is the whole of a tab: it cannot be hidden
   *  (the tab would be left blank), so it has no "…". */
  hideable?: boolean;
  /** The rows, told which columns to show. */
  children: (shows: (column: string) => boolean) => ReactNode;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(true);
  const [hidden, setHidden] = useState<Set<string>>(() => readHidden(id, defaultHidden));
  const toggle = (key: string) => setHidden((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    try { window.localStorage.setItem(storageKey(id), JSON.stringify([...next])); } catch { /* private window */ }
    return next;
  });
  const canAdd = !!onAdd || !!addMenu;
  const visibility = useHiddenSections(page);
  if (hideable && visibility.isHidden(id)) return null;

  const addTrigger = (button: ReactNode) => addMenu ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      <DropdownMenuContent align="end">{addMenu}</DropdownMenuContent>
    </DropdownMenu>
  ) : button;

  return (
    <section className="relative w-full" aria-label={title}>
      <div className="mb-1 flex h-8 items-center gap-1">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
          className="flex min-w-0 items-center gap-2 rounded-md text-foreground">
          <h2 className={`${FONT.lg} truncate text-foreground`}>{title}</h2>
          <DisclosureTriangle open={open} className="text-muted-foreground" />
        </button>
        {!!count && <span className="ml-1 text-[12px] tabular-nums text-muted-foreground">{count}</span>}
        <div className="ml-auto flex items-center gap-0.5">
          {columns.length > 0 && !empty && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label={t('Display')} title={t('Display')} className={MORE_BUTTON}>
                  <SlidersHorizontal size={14} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>{t('Show')}</DropdownMenuLabel>
                {columns.map((c) => (
                  <DropdownMenuCheckboxItem key={c.key} checked={!hidden.has(c.key)}
                    onCheckedChange={() => toggle(c.key)} onSelect={(e) => e.preventDefault()}>
                    {c.label}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {canAdd && addTrigger(
            <button type="button" aria-label={addLabel} title={addLabel} onClick={onAdd} className={MORE_BUTTON}>
              <Plus size={14} />
            </button>,
          )}
          {hideable && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label={t('{name} actions', { name: title })} title={t('More')} className={MORE_BUTTON}>
                  <MoreHorizontal size={14} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => visibility.toggle(id)}>
                  <MenuIcon name="hide" />
                  {t('Hide section')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
      {addAnchor}
      {/* Empty, the section is its heading alone: "+" is the way in. */}
      {open && !empty && (
        <div className="-mx-2">
          {columns.some((c) => c.cell) && (
            <div className="@container flex h-7 items-center gap-2 px-2 text-[12px] text-muted-foreground">
              <span className="w-4 shrink-0" />
              <span className="min-w-[7.5rem] flex-1">{t('Name')}</span>
              {columns.filter((c) => c.cell && !hidden.has(c.key)).map((c) => (
                <span key={c.key} className={`${c.cell} truncate ${c.inset ? 'pl-2' : ''}`}>{c.label}</span>
              ))}
            </div>
          )}
          {children((key) => !hidden.has(key))}
        </div>
      )}
    </section>
  );
}
