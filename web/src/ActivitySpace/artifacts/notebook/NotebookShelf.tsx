'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { DisclosureTriangle } from '@/Function/shared/DisclosureTriangle';
import { Folder, MoreHorizontal, Plus, SlidersHorizontal } from '@/ui/icons';
import { Popover, PopoverTrigger } from '@/ui/popover';
import { DirectionToggle, LabeledSelect, PropertyPill } from '@/Function/shared/listControls';
import { Switch } from '@/Function/settings/SettingsControls';
import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import { useNoteEdits } from '@/hooks/noteEditsData';
import type { Worker } from '@/types/database';
import { Button } from '@/ui/button';
import { DropdownMenu, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { MenuShell, MENU_SEPARATOR } from '@/Function/shared/menu';
import { MenuIcon } from '@/ui/icons/MenuIcon';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { appDialog } from '@/Function/shared/appDialogStore';
import { MainIsland } from '@/Function/shared/MainIsland';
import { ItemIconButton } from '@/Function/shared/itemIcon/IconPicker';
import { RenameInput } from '@/Function/shared/RenameInput';
import { formatRelative } from '@/Function/shared/dateUtils';
import { shelveNotebooks } from '@/Function/notebook/noteFolders';
import { NOTEBOOK_DRAG_TYPE } from '@/Function/notebook/notebookDrag';
import { useWorkspaceActions } from '@/Frame/WorkspaceActionsContext';
import { NavNoteIcon } from '@/Frame/sidebar/NavIcons';
import { useNotes } from '@/hooks/useNotesDb';
import { useNoteFolders } from '@/hooks/noteFoldersData';
import { useCurrentUserId } from '@/providers/authContext';
import type { NoteNode } from '@/types/notes';
import type { NavigationState } from '@/types/navigation';

const SHELF_GRID = 'grid items-center';
/** As the Elements list lays its columns: the name takes what is left, and
 *  the columns stand at its right end, each 104px (PITCH) — the last change,
 *  then the page count (a count, so right-aligned) — then the row's "…". */
const gridColumns = (props: ShelfDisplay['props']) =>
  ['minmax(0,1fr)', props.updated ? '128px' : null, props.pages ? '104px' : null, '32px'].filter(Boolean).join(' ');
const CELL = 'px-2 text-[13px] text-muted-foreground';

type ShelfGroup = 'folder' | 'none';
type ShelfOrder = 'name' | 'updated' | 'pages';
interface ShelfDisplay {
  group: ShelfGroup;
  order: ShelfOrder;
  dir: 'asc' | 'desc';
  density: 'comfortable' | 'compact';
  /** Which columns show beside the name. */
  props: { pages: boolean; updated: boolean };
}
const DISPLAY_KEY = 'clayware:note-shelf-display';
const DEFAULT_DISPLAY: ShelfDisplay = { group: 'folder', order: 'name', dir: 'asc', density: 'comfortable', props: { pages: true, updated: true } };
const readDisplay = (): ShelfDisplay => {
  try {
    const saved = JSON.parse(window.localStorage.getItem(DISPLAY_KEY) ?? '{}') as Partial<ShelfDisplay>;
    return { ...DEFAULT_DISPLAY, ...saved, props: { ...DEFAULT_DISPLAY.props, ...saved.props } };
  } catch { return DEFAULT_DISPLAY; }
};

/**
 * Note with no notebook open: the notebooks of the folder chosen in the
 * sidebar (every notebook when none is) as a list — name, pages, the last
 * change. A row opens its notebook; one's own rows can be renamed, moved to
 * a folder (or dragged onto one in the sidebar) and deleted from "…".
 */
export function NotebookShelf({ shelfId, onNavigate }: {
  /** The Note folder listed; null lists every notebook. */
  shelfId: string | null;
  onNavigate: (nav: Partial<NavigationState>) => void;
}) {
  const { t } = useI18n();
  const me = useCurrentUserId();
  const { openCreate } = useWorkspaceActions();
  const { nodes, setNotebookFolder, renameNode, deleteNode, setNodeIcon } = useNotes();
  const { folders, available } = useNoteFolders();
  const shelf = useMemo(() => shelveNotebooks(nodes, folders), [nodes, folders]);
  const folder = shelfId ? shelf.folders.find((f) => f.folder.id === shelfId) ?? null : null;
  const books = folder ? folder.books
    : [...shelf.folders.flatMap((f) => f.books), ...shelf.loose].sort((a, b) => a.name.localeCompare(b.name));
  const [renaming, setRenaming] = useState<string | null>(null);
  const [display, setDisplayState] = useState<ShelfDisplay>(() => (typeof window === 'undefined' ? DEFAULT_DISPLAY : readDisplay()));
  const setDisplay = (patch: Partial<ShelfDisplay>) => setDisplayState((cur) => {
    const next = { ...cur, ...patch };
    try { window.localStorage.setItem(DISPLAY_KEY, JSON.stringify(next)); } catch { /* private window */ }
    return next;
  });
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const columns = gridColumns(display.props);
  const compact = display.density === 'compact';

  // Each notebook's pages.
  const pagesOf = useMemo(() => {
    const sectionOf = new Map(nodes.filter((n) => n.type === 'section').map((n) => [n.id, n.parentId ?? null]));
    const out = new Map<string, NoteNode[]>();
    for (const n of nodes) {
      if (n.type !== 'file' || !n.parentId) continue;
      const bookId = sectionOf.has(n.parentId) ? sectionOf.get(n.parentId) : n.parentId;
      if (bookId) out.set(bookId, [...(out.get(bookId) ?? []), n]);
    }
    return out;
  }, [nodes]);
  const pageIds = useMemo(() => [...pagesOf.values()].flat().map((n) => n.id), [pagesOf]);
  const { edits, workerOf } = useNoteEdits(pageIds);
  // A notebook's page count, and its last change: the latest page saved
  // (and who saved it), else the latest change to its pages' or its own row.
  const facts = useMemo(() => {
    const out = new Map<string, { pages: number; updated: string | undefined; by: Worker | null }>();
    for (const book of nodes) {
      if (book.type !== 'folder' || book.parentId) continue;
      const pages = pagesOf.get(book.id) ?? [];
      let updated = book.updatedAt;
      let by: Worker | null = null;
      for (const page of pages) {
        const edit = edits.get(page.id);
        const at = edit?.at ?? page.updatedAt;
        if (at && (!updated || at > updated)) { updated = at; by = edit?.by ? workerOf.get(edit.by) ?? null : null; }
      }
      out.set(book.id, { pages: pages.length, updated, by });
    }
    return out;
  }, [nodes, pagesOf, edits, workerOf]);
  const ordered = (list: NoteNode[]) => {
    const sign = display.dir === 'asc' ? 1 : -1;
    const key = (b: NoteNode) => display.order === 'pages' ? facts.get(b.id)?.pages ?? 0
      : display.order === 'updated' ? facts.get(b.id)?.updated ?? '' : (b.name || '').toLocaleLowerCase();
    return [...list].sort((a, b) => {
      const x = key(a), y = key(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sign || a.name.localeCompare(b.name);
    });
  };
  // Every notebook can be grouped by its folder; one folder's list is flat.
  const groups: { id: string; label: string; books: NoteNode[] }[] | null = !folder && display.group === 'folder'
    ? [...shelf.folders.map(({ folder: f, books: bs }) => ({ id: f.id, label: f.name || t('Untitled'), books: ordered(bs) })),
      { id: 'none', label: t('Not in a folder'), books: ordered(shelf.loose) }].filter((g) => g.books.length > 0)
    : null;

  const move = (bookId: string, folderId: string | null) => {
    void setNotebookFolder(bookId, folderId).catch((e) => {
      console.error('Failed to move notebook', e);
      void appDialog.alert(t('The notebook could not be moved. Please try again.'));
    });
  };
  const removeBook = async (book: NoteNode) => {
    const sectionIds = nodes.filter((n) => n.parentId === book.id && n.type === 'section').map((n) => n.id);
    const pages = facts.get(book.id)?.pages ?? 0;
    const message = sectionIds.length > 0 || pages > 0
      ? t('Delete the notebook “{name}” and its {sections} sections and {pages} pages? This cannot be undone.', { name: book.name, sections: sectionIds.length, pages })
      : t('Delete the notebook “{name}”? This cannot be undone.', { name: book.name });
    if (!await appDialog.confirm(message)) return;
    try { await deleteNode(book.id); } catch (e) { console.error('Failed to delete notebook', e); }
  };
  const open = (id: string) => onNavigate({ noteFolderId: id, noteSectionId: null, noteId: null });

  const row = (book: NoteNode): ReactNode => {
    const own = !book.createdBy || book.createdBy === me;
  const name = book.name || t('Untitled');
  const fact = facts.get(book.id);
  return (
    <div key={book.id} role="row" tabIndex={0}
      draggable={own && available && renaming !== book.id}
      onDragStart={(e) => { e.dataTransfer.setData(NOTEBOOK_DRAG_TYPE, book.id); e.dataTransfer.effectAllowed = 'move'; }}
      onClick={() => { if (renaming !== book.id) open(book.id); }}
      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) open(book.id); }}
      style={{ gridTemplateColumns: columns }}
      className={`${SHELF_GRID} group mx-5 cursor-pointer rounded-lg pl-2.5 pr-0 hover:bg-foreground/[0.06] focus-visible:bg-foreground/[0.06] ${compact ? 'min-h-[26px] py-0' : 'min-h-[46px] py-2'}`}>
      <span role="cell" className="flex min-w-0 items-center pr-3">
        {/* The mark 30px in, the name 66px in: where the Elements list puts its status and title. */}
        <span className="flex w-9 shrink-0 items-center text-muted-foreground" onClick={(e) => e.stopPropagation()}>
          <ItemIconButton size={16} canEdit={own} value={{ icon: book.icon ?? null, color: null }} defaultIcon={<NavNoteIcon size={16} />}
            onChange={(next) => void setNodeIcon(book.id, next.icon).catch((err) => console.error('Failed to set notebook icon', err))} />
        </span>
        {renaming === book.id ? (
          <RenameInput initial={book.name}
            onCommit={(v) => { if (v && v !== book.name) void renameNode(book.id, v).catch((err) => console.error('Failed to rename notebook', err)); setRenaming(null); }}
            onCancel={() => setRenaming(null)}
            className="min-w-0 flex-1 bg-transparent text-[13px] font-medium text-foreground outline-none" />
        ) : (
          <span className="min-w-0 truncate text-[13px] font-medium text-foreground" title={name}>{name}</span>
        )}
      </span>
      {display.props.updated && (
        <span role="cell" className={`${CELL} flex min-w-0 items-center gap-2`}
          title={fact?.by ? t('Last saved by {name}', { name: fact.by.name }) : undefined}>
          {/* The face's place is kept on every row, so the dates line up. */}
          <span className="flex size-[18px] shrink-0 items-center justify-center">
            {fact?.by && <WorkerAvatar worker={fact.by} size={compact ? 16 : 18} />}
          </span>
          <span className="truncate">{fact?.updated ? formatRelative(fact.updated) : '—'}</span>
        </span>
      )}
      {display.props.pages && <span role="cell" className={`${CELL} text-right tabular-nums`}>{fact?.pages ?? 0}</span>}
      <span role="cell" className="flex justify-center" onClick={(e) => e.stopPropagation()}>
        {own && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label={t('Notebook actions')}
                className="text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100">
                <MoreHorizontal size={14} />
              </Button>
            </DropdownMenuTrigger>
            <MenuShell as="dropdown" align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
              <DropdownMenuItem onSelect={() => window.setTimeout(() => setRenaming(book.id), 0)}><MenuIcon name="rename" />{t('Rename')}</DropdownMenuItem>
              {available && folders.length > 0 && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger><Folder size={15} className="text-foreground/75" />{t('Move to folder')}</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {shelf.folders.map(({ folder: f }) => (
                      <DropdownMenuItem key={f.id} disabled={book.noteFolderId === f.id} onSelect={() => move(book.id, f.id)}>
                        <Folder size={15} className="text-foreground/75" />{f.name || t('Untitled')}
                      </DropdownMenuItem>
                    ))}
                    {book.noteFolderId && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => move(book.id, null)}>{t('Out of the folder')}</DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void removeBook(book)}><MenuIcon name="delete" />{t('Delete notebook')}</DropdownMenuItem>
            </MenuShell>
          </DropdownMenu>
        )}
      </span>
    </div>
  );

  };

  return (
    <MainIsland
      crumbs={[
        { id: 'note', label: t('Note'), onClick: folder ? () => onNavigate({ noteShelfId: null }) : undefined },
        ...(folder ? [{ id: 'folder', label: folder.folder.name || t('Untitled'), icon: <Folder size={14} /> }] : []),
      ]}
      count={books.length || undefined}
      actions={<>
        <ShelfDisplayButton display={display} setDisplay={setDisplay} canGroup={!folder} />
        <Button variant="ghost" size="sm" onClick={() => openCreate('notebook')}><Plus size={14} />{t('New notebook')}</Button>
      </>}>
      <div className="min-h-0 flex-1 overflow-auto">
        {books.length === 0 ? (
          <p className="py-3 pl-[30px] pr-6 text-[13px] text-muted-foreground">
            {folder ? t('Drag a notebook here') : t('No notebooks yet.')}
          </p>
        ) : (
          <div role="table" aria-label={t('Notebooks')} className="pb-3">
            <div role="row" style={{ gridTemplateColumns: columns }} className={`${SHELF_GRID} sticky top-0 z-10 bg-card py-2.5 pl-[30px] pr-5 text-[13px] text-muted-foreground`}>
              <span role="columnheader">{t('Name')}</span>
              {display.props.updated && <span role="columnheader" className="px-2">{t('Updated')}</span>}
              {display.props.pages && <span role="columnheader" className="px-2 text-right">{t('Pages')}</span>}
              <span aria-hidden />
            </div>
            {groups ? groups.map((g, gi) => (
              <div key={g.id} role="rowgroup">
                {/* The band of the Elements list's groups: the fold near the
                    edge, the folder 30px in under the rows' marks, the name
                    where the rows' names start. */}
                <button type="button" aria-expanded={!folded.has(g.id)}
                  aria-label={`${g.label}: ${folded.has(g.id) ? t('Expand') : t('Collapse')}`}
                  onClick={() => setFolded((cur) => { const next = new Set(cur); if (next.has(g.id)) next.delete(g.id); else next.add(g.id); return next; })}
                  className={`relative mx-1 flex min-h-[2.625rem] w-[calc(100%-0.5rem)] items-center rounded-lg bg-muted/70 pl-[62px] pr-2 text-left transition-colors hover:bg-muted ${gi === 0 ? '' : 'mt-1.5'}`}>
                  <span className="absolute left-2 flex items-center text-muted-foreground"><DisclosureTriangle open={!folded.has(g.id)} /></span>
                  <span className="absolute left-6.5 flex items-center text-foreground/70">{g.id === 'none' ? <NavNoteIcon size={16} /> : <Folder size={16} />}</span>
                  <span className="min-w-0 truncate text-[15px] font-medium text-foreground">{g.label}</span>
                  <span className="ml-2 text-[15px] font-normal tabular-nums text-muted-foreground/70">{g.books.length}</span>
                </button>
                {!folded.has(g.id) && g.books.map(row)}
              </div>
            )) : ordered(books).map(row)}
          </div>
        )}
      </div>
    </MainIsland>
  );
}

/** The list's Display: grouping by folder (every notebook only), and the
 *  order with its direction. Kept per browser. */
function ShelfDisplayButton({ display, setDisplay, canGroup }: {
  display: ShelfDisplay;
  setDisplay: (patch: Partial<ShelfDisplay>) => void;
  canGroup: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" title={t('Display options')} aria-label={t('Display options')}
          className={open ? 'bg-[var(--surface-strong)] text-foreground' : 'text-muted-foreground hover:text-foreground'}>
          <SlidersHorizontal size={14} /><span className="hidden sm:inline">{t('Display')}</span>
        </Button>
      </PopoverTrigger>
      <MenuShell align="end" width="wide">
        <div className="space-y-0.5 px-1 py-1.5">
          {canGroup && (
            <LabeledSelect<ShelfGroup> label="Grouping" value={display.group}
              options={[{ id: 'folder', label: t('Folder') }, { id: 'none', label: t('No grouping') }]}
              onSelect={(group) => setDisplay({ group })} />
          )}
          <LabeledSelect<ShelfOrder> label="Ordering" value={display.order}
            leading={<DirectionToggle direction={display.dir} onChange={(dir) => setDisplay({ dir })} />}
            options={[{ id: 'name', label: t('Name') }, { id: 'updated', label: t('Updated') }, { id: 'pages', label: t('Pages') }]}
            onSelect={(order) => setDisplay({ order })} />
          <div className="flex min-h-7 items-center justify-between gap-3 px-1">
            <span className="truncate text-[12px] text-muted-foreground">{t('Compact rows')}</span>
            <Switch label={t('Compact rows')} value={display.density === 'compact'} onChange={(on) => setDisplay({ density: on ? 'compact' : 'comfortable' })} />
          </div>
        </div>
        <div className={MENU_SEPARATOR} />
        <div className="px-2 pb-1.5 pt-1.5">
          <div className="pb-1.5 text-[12px] text-muted-foreground">{t('Display properties')}</div>
          <div className="flex flex-wrap gap-1">
            {(['pages', 'updated'] as const).map((id) => (
              <PropertyPill key={id} active={display.props[id]} onClick={() => setDisplay({ props: { ...display.props, [id]: !display.props[id] } })}>
                {t(id === 'pages' ? 'Pages' : 'Updated')}
              </PropertyPill>
            ))}
          </div>
        </div>
      </MenuShell>
    </Popover>
  );
}
