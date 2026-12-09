'use client';

import { useMemo, useState } from 'react';
import { Folder, MoreHorizontal, Plus } from '@/ui/icons';
import { Button } from '@/ui/button';
import { DropdownMenu, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { MenuShell } from '@/Function/shared/menu';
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

/** Name takes what is left; pages and the last change keep a fixed width. */
const SHELF_GRID = 'grid grid-cols-[minmax(0,1fr)_64px_112px_28px] items-center gap-3';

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

  // A notebook's pages, and the latest change to it or to any of them.
  const facts = useMemo(() => {
    const sectionOf = new Map(nodes.filter((n) => n.type === 'section').map((n) => [n.id, n.parentId ?? null]));
    const out = new Map<string, { pages: number; updated: string | undefined }>();
    const bump = (bookId: string | null | undefined, at: string | undefined, page: boolean) => {
      if (!bookId) return;
      const cur = out.get(bookId) ?? { pages: 0, updated: undefined };
      out.set(bookId, { pages: cur.pages + (page ? 1 : 0), updated: at && (!cur.updated || at > cur.updated) ? at : cur.updated });
    };
    for (const n of nodes) {
      if (n.type === 'folder' && !n.parentId) bump(n.id, n.updatedAt, false);
      else if (n.type === 'file' && n.parentId) bump(sectionOf.has(n.parentId) ? sectionOf.get(n.parentId) : n.parentId, n.updatedAt, true);
    }
    return out;
  }, [nodes]);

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

  return (
    <MainIsland
      crumbs={[
        { id: 'note', label: t('Note'), onClick: folder ? () => onNavigate({ noteShelfId: null }) : undefined },
        ...(folder ? [{ id: 'folder', label: folder.folder.name || t('Untitled'), icon: <Folder size={14} /> }] : []),
      ]}
      count={books.length || undefined}
      actions={<Button variant="ghost" size="sm" onClick={() => openCreate('notebook')}><Plus size={14} />{t('New notebook')}</Button>}>
      <div className="min-h-0 flex-1 overflow-auto">
        {books.length === 0 ? (
          <p className="py-3 pl-[30px] pr-6 text-[13px] text-muted-foreground">
            {folder ? t('Drag a notebook here') : t('No notebooks yet.')}
          </p>
        ) : (
          <div role="table" aria-label={t('Notebooks')} className="pb-3">
            <div role="row" className={`${SHELF_GRID} sticky top-0 z-10 bg-card py-2.5 pl-[30px] pr-4 text-[13px] text-muted-foreground`}>
              <span role="columnheader">{t('Name')}</span>
              <span role="columnheader" className="text-right">{t('Pages')}</span>
              <span role="columnheader">{t('Updated')}</span>
              <span aria-hidden />
            </div>
            {books.map((book) => {
              const own = !book.createdBy || book.createdBy === me;
              const name = book.name || t('Untitled');
              const fact = facts.get(book.id);
              return (
                <div key={book.id} role="row" tabIndex={0}
                  draggable={own && available && renaming !== book.id}
                  onDragStart={(e) => { e.dataTransfer.setData(NOTEBOOK_DRAG_TYPE, book.id); e.dataTransfer.effectAllowed = 'move'; }}
                  onClick={() => { if (renaming !== book.id) open(book.id); }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) open(book.id); }}
                  className={`${SHELF_GRID} group mx-5 min-h-[46px] cursor-pointer rounded-lg py-2 pl-2.5 pr-0 hover:bg-foreground/[0.06] focus-visible:bg-foreground/[0.06]`}>
                  <span role="cell" className="flex min-w-0 items-center gap-2.5">
                    <span className="flex shrink-0 items-center text-muted-foreground" onClick={(e) => e.stopPropagation()}>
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
                  <span role="cell" className="text-right text-[13px] tabular-nums text-muted-foreground">{fact?.pages ?? 0}</span>
                  <span role="cell" className="truncate text-[13px] text-muted-foreground">{fact?.updated ? formatRelative(fact.updated) : '—'}</span>
                  <span role="cell" className="flex justify-end" onClick={(e) => e.stopPropagation()}>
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
            })}
          </div>
        )}
      </div>
    </MainIsland>
  );
}
