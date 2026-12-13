'use client';

import { useMemo, useState, type DragEvent, type ReactNode } from 'react';
import { FolderLine, FolderPlus, MoreHorizontal } from '@/ui/icons';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { MenuIcon } from '@/ui/icons/MenuIcon';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { appDialog } from '@/Function/shared/appDialogStore';
import { SidebarRow, SidebarRowAction, SidebarTitle } from '@/Function/shared/SidebarRow';
import { shelveNotebooks, type NoteFolder } from '@/Function/notebook/noteFolders';
import { NOTEBOOK_DRAG_TYPE } from '@/Function/notebook/notebookDrag';
import { NavNoteIcon } from '@/Frame/sidebar/NavIcons';
import { useNotes } from '@/hooks/useNotesDb';
import { useNoteFolders } from '@/hooks/noteFoldersData';
import type { NavigationState } from '@/types/navigation';
import { FOLDER_SCALE } from '@/Frame/sidebar/NavIcons';

// The sidebar while Note is open: every notebook, then the person's folders,
// one row each. A row lists its notebooks in the main island; the notebooks
// themselves are never in the sidebar. A notebook moves into a folder by
// being dragged from that list onto the folder's row (onto "All notebooks",
// out of its folder), or from its "…" in the list. The folders are one's
// own; a folder holds notebooks only, never another folder.

export function NoteList({ navigation, actions, onOpenShelf }: {
  navigation: NavigationState;
  /** The title's own buttons (the "+" that makes a notebook). */
  actions?: ReactNode;
  /** List a folder's notebooks; null lists every notebook. */
  onOpenShelf: (id: string | null) => void;
}) {
  const { t } = useI18n();
  const { nodes, setNotebookFolder } = useNotes();
  const { folders, available, createFolder, renameFolder, deleteFolder } = useNoteFolders();
  const shelf = useMemo(() => shelveNotebooks(nodes, folders), [nodes, folders]);
  const [dropOn, setDropOn] = useState<string | null>(null);

  // The row that lights: the folder listed, or the open notebook's folder
  // ("All notebooks" for one in no folder).
  const listing = !navigation.noteFolderId && !navigation.noteId;
  const openBook = navigation.noteFolderId ? nodes.find((n) => n.id === navigation.noteFolderId) : undefined;
  const openFolderId = shelf.folders.some((f) => f.folder.id === openBook?.noteFolderId) ? openBook!.noteFolderId! : null;
  const lit = listing ? (navigation.noteShelfId && shelf.folders.some((f) => f.folder.id === navigation.noteShelfId) ? navigation.noteShelfId : null) : openFolderId;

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
    try {
      await deleteFolder(folder.id);
      if (lit === folder.id && listing) onOpenShelf(null);
    } catch (e) { console.error('Failed to delete note folder', e); }
  };

  // A drop target: a folder, or (null) out of any folder.
  const dropProps = (target: string | null) => ({
    onDragOver: (e: DragEvent) => {
      if (!available || !e.dataTransfer.types.includes(NOTEBOOK_DRAG_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setDropOn(target ?? 'all');
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOn((cur) => (cur === (target ?? 'all') ? null : cur));
    },
    onDrop: (e: DragEvent) => {
      const id = e.dataTransfer.getData(NOTEBOOK_DRAG_TYPE);
      setDropOn(null);
      if (!id) return;
      e.preventDefault();
      const book = nodes.find((n) => n.id === id);
      if (!book || (book.noteFolderId ?? null) === target) return;
      void setNotebookFolder(id, target).catch((err) => {
        console.error('Failed to move notebook', err);
        void appDialog.alert(t('The notebook could not be moved. Please try again.'));
      });
    },
  });
  const dropTone = (target: string) => (dropOn === target ? 'bg-[var(--accent-subtle)]' : '');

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
        <SidebarRow {...dropProps(null)} className={dropTone('all')}
          active={lit === null} icon={<NavNoteIcon size={16} />} label={t('All notebooks')}
          onClick={() => onOpenShelf(null)} />
        {shelf.folders.map(({ folder, books }) => (
          <SidebarRow key={folder.id} {...dropProps(folder.id)} className={dropTone(folder.id)}
            active={lit === folder.id} icon={<FolderLine size={16} className={FOLDER_SCALE} />} label={folder.name || t('Untitled')}
            title={folder.name || t('Untitled')} onClick={() => onOpenShelf(folder.id)}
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
        ))}
      </div>
    </>
  );
}
