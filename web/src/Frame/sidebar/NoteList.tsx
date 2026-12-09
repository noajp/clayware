'use client';

import { useMemo, useState, type DragEvent, type ReactNode } from 'react';
import { Folder, FolderPlus, MoreHorizontal } from '@/ui/icons';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { MenuIcon } from '@/ui/icons/MenuIcon';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { appDialog } from '@/Function/shared/appDialogStore';
import { SidebarRow, SidebarRowAction, SidebarTitle } from '@/Function/shared/SidebarRow';
import { ItemIconButton } from '@/Function/shared/itemIcon/IconPicker';
import { RenameInput } from '@/Function/shared/RenameInput';
import { shelveNotebooks, type NoteFolder } from '@/Function/notebook/noteFolders';
import { resolveFolderSelection } from '@/ActivitySpace/artifacts/notebook/noteTree';
import { NavNoteIcon } from '@/Frame/sidebar/NavIcons';
import { useNotes } from '@/hooks/useNotesDb';
import { useNoteFolders } from '@/hooks/noteFoldersData';
import { useCurrentUserId } from '@/providers/authContext';
import type { NoteNode } from '@/types/notes';
import type { NavigationState } from '@/types/navigation';

// The sidebar while Note is open: the person's folders, each holding
// notebooks, then the notebooks in no folder. A folder holds notebooks only,
// never another folder. A notebook moves into a folder by dragging it there
// or from its "…" menu; dragged onto the loose list, it leaves its folder.
// Notebooks others placed in an Artifacts folder are listed loose: the
// folders are one's own.

const DRAG_TYPE = 'application/x-clayware-notebook';
const FOLD_KEY = 'clayware:note-folder-open';
const readFolded = (): Record<string, boolean> => {
  try { return JSON.parse(window.localStorage.getItem(FOLD_KEY) ?? '{}') as Record<string, boolean>; } catch { return {}; }
};

export function NoteList({ navigation, actions, onOpenNotebook }: {
  navigation: NavigationState;
  /** The title's own buttons (the "+" that makes a notebook). */
  actions?: ReactNode;
  /** Open a notebook; null to let Note open its first. */
  onOpenNotebook: (id: string | null) => void;
}) {
  const { t } = useI18n();
  const me = useCurrentUserId();
  const { nodes, setNotebookFolder, renameNode, deleteNode, setNodeIcon } = useNotes();
  const { folders, available, createFolder, renameFolder, deleteFolder } = useNoteFolders();
  const shelf = useMemo(() => shelveNotebooks(nodes, folders), [nodes, folders]);
  // The notebook the open screen shows: the chosen one, else the open
  // page's, else the first (Note opens on a notebook, never on a list).
  const openBook = resolveFolderSelection(nodes, navigation.noteFolderId ?? null, navigation.noteId ?? null);
  // Folders open until folded; each remembers.
  const [folded, setFolded] = useState<Record<string, boolean>>(() => (typeof window === 'undefined' ? {} : readFolded()));
  const toggle = (id: string) => setFolded((prev) => {
    const next = { ...prev, [id]: !prev[id] };
    try { window.localStorage.setItem(FOLD_KEY, JSON.stringify(next)); } catch { /* lasts this visit */ }
    return next;
  });
  const [dropOn, setDropOn] = useState<string | null>(null);

  const move = (bookId: string, folderId: string | null) => {
    void setNotebookFolder(bookId, folderId).catch((e) => {
      console.error('Failed to move notebook', e);
      void appDialog.alert(t('The notebook could not be moved. Please try again.'));
    });
  };
  const addFolder = async () => {
    const name = (await appDialog.prompt(t('Folder name'), t('New folder')))?.trim();
    if (!name) return;
    try { await createFolder(name); } catch (e) {
      console.error('Failed to create note folder', e);
      void appDialog.alert(t('The folder could not be created. Please try again.'));
    }
  };
  const rename = async (folder: NoteFolder) => {
    const name = (await appDialog.prompt(t('Folder name'), folder.name))?.trim();
    if (!name || name === folder.name) return;
    try { await renameFolder(folder.id, name); } catch (e) { console.error('Failed to rename note folder', e); }
  };
  const remove = async (folder: NoteFolder, count: number) => {
    const message = count > 0
      ? t('Delete the folder “{name}”? The notebooks in it stay in Note, outside any folder.', { name: folder.name })
      : t('Delete the folder “{name}”?', { name: folder.name });
    if (!await appDialog.confirm(message)) return;
    try { await deleteFolder(folder.id); } catch (e) { console.error('Failed to delete note folder', e); }
  };

  // A drop target: a folder, or (null) the loose list.
  const dropProps = (target: string | null) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setDropOn(target ?? 'loose');
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOn((cur) => (cur === (target ?? 'loose') ? null : cur));
    },
    onDrop: (e: DragEvent) => {
      const id = e.dataTransfer.getData(DRAG_TYPE);
      setDropOn(null);
      if (!id) return;
      e.preventDefault();
      const book = nodes.find((n) => n.id === id);
      if (book && (book.noteFolderId ?? null) !== target) move(id, target);
    },
  });
  const dropTone = (target: string) => (dropOn === target ? 'rounded-[6px] bg-[var(--accent-subtle)]' : '');

  const [renaming, setRenaming] = useState<string | null>(null);
  const removeBook = async (book: NoteNode) => {
    const sectionIds = nodes.filter((n) => n.parentId === book.id && n.type === 'section').map((n) => n.id);
    const pages = nodes.filter((n) => n.type === 'file' && (n.parentId === book.id || sectionIds.includes(n.parentId ?? ''))).length;
    const message = sectionIds.length > 0 || pages > 0
      ? t('Delete the notebook “{name}” and its {sections} sections and {pages} pages? This cannot be undone.', { name: book.name, sections: sectionIds.length, pages })
      : t('Delete the notebook “{name}”? This cannot be undone.', { name: book.name });
    if (!await appDialog.confirm(message)) return;
    try {
      await deleteNode(book.id);
      if (openBook === book.id) onOpenNotebook(null);
    } catch (e) { console.error('Failed to delete notebook', e); }
  };

  // A notebook's row: its icon (a click changes it), its name (a click opens
  // it) and, for one's own, "…" with renaming, the folder and deleting.
  const bookRow = (book: NoteNode, nested: boolean) => {
    const own = !book.createdBy || book.createdBy === me;
    const name = book.name || t('Untitled');
    return (
      <SidebarRow key={book.id} size={nested ? 'sm' : 'md'} active={openBook === book.id}
        className={nested ? 'pl-5' : ''}
        draggable={own && available && renaming !== book.id}
        onDragStart={(e) => { e.dataTransfer.setData(DRAG_TYPE, book.id); e.dataTransfer.effectAllowed = 'move'; }}
        onDragEnd={() => setDropOn(null)}
        actions={own ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <SidebarRowAction label={t('Notebook actions')} onClick={() => {}}
                className="opacity-0 group-hover/srow:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100">
                <MoreHorizontal size={14} />
              </SidebarRowAction>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="right" onCloseAutoFocus={(e) => e.preventDefault()}>
              <DropdownMenuItem onSelect={() => window.setTimeout(() => setRenaming(book.id), 0)}><MenuIcon name="rename" />{t('Rename')}</DropdownMenuItem>
              {available && folders.length > 0 && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger><Folder size={15} className="text-foreground/75" />{t('Move to folder')}</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {folders.map((f) => (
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
            </DropdownMenuContent>
          </DropdownMenu>
        ) : undefined}>
        <span className="flex w-4 shrink-0 scale-125 items-center justify-center text-muted-foreground">
          <ItemIconButton size={16} canEdit={own} value={{ icon: book.icon ?? null, color: null }} defaultIcon={<NavNoteIcon size={16} />}
            onChange={(next) => void setNodeIcon(book.id, next.icon).catch((e) => console.error('Failed to set notebook icon', e))} />
        </span>
        {renaming === book.id ? (
          <RenameInput initial={book.name}
            onCommit={(v) => { if (v && v !== book.name) void renameNode(book.id, v).catch((e) => console.error('Failed to rename notebook', e)); setRenaming(null); }}
            onCancel={() => setRenaming(null)}
            className="min-w-0 flex-1 bg-transparent text-foreground outline-none" />
        ) : (
          <button type="button" onClick={() => onOpenNotebook(book.id)} title={name}
            aria-current={openBook === book.id ? 'page' : undefined}
            className="h-full min-w-0 flex-1 truncate text-left outline-none">
            {name}
          </button>
        )}
      </SidebarRow>
    );
  };

  return (
    <>
      <SidebarTitle title={t('Note')} actions={<>
        {available && (
          <SidebarRowAction label={t('New folder')} onClick={() => void addFolder()} className="size-6 justify-center text-muted-foreground hover:text-foreground">
            <FolderPlus size={14} />
          </SidebarRowAction>
        )}
        {actions}
      </>} />
      <div className="space-y-0.5">
        {shelf.folders.map(({ folder, books }) => {
          const open = !folded[folder.id];
          return (
            <div key={folder.id} {...dropProps(folder.id)} className={dropTone(folder.id)}>
              <SidebarRow icon={<Folder size={16} />}
                label={folder.name || t('Untitled')} title={folder.name}
                onClick={() => toggle(folder.id)}
                buttonProps={{ 'aria-expanded': open, 'aria-current': undefined }}
                actions={(
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <SidebarRowAction label={t('Folder actions')} onClick={() => {}}
                        className="opacity-0 group-hover/srow:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100">
                        <MoreHorizontal size={14} />
                      </SidebarRowAction>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" side="right" onCloseAutoFocus={(e) => e.preventDefault()}>
                      <DropdownMenuItem onSelect={() => void rename(folder)}><MenuIcon name="rename" />{t('Rename')}</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => void remove(folder, books.length)}><MenuIcon name="delete" />{t('Delete folder')}</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )} />
              {open && (books.length > 0
                ? books.map((b) => bookRow(b, true))
                : <p className="py-1 pl-9 pr-2 text-[12px] leading-[18px] text-muted-foreground/80">{t('Drag a notebook here')}</p>)}
            </div>
          );
        })}
        <div {...dropProps(null)} className={`min-h-8 ${dropTone('loose')}`}>
          {shelf.loose.map((b) => bookRow(b, false))}
          {shelf.folders.length === 0 && shelf.loose.length === 0 && (
            <p className="px-2.5 py-1 text-[12px] leading-[18px] text-muted-foreground/80">{t('No notebooks yet.')}</p>
          )}
        </div>
      </div>
    </>
  );
}
