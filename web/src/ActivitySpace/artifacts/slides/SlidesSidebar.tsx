'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookMarked, Folder as FolderIcon, Palette } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { appDialog } from '@/Function/shared/appDialogStore';
import { SidebarRow, SidebarRowAction } from '@/Function/shared/SidebarRow';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { RenameInput } from '@/Function/shared/RenameInput';
import { ActionsButton, ActionsContextMenu, type ActionItem } from '@/Function/shared/ActionMenus';
import { DisclosureTriangle } from '@/Function/shared/DisclosureTriangle';
import { ButtonAppearanceProvider } from '@/ui/button';
import { SidebarFold } from '@/Function/shared/SidebarFold';
import { useKata } from './kata/store/useKata';
import { SkillsDialog } from './kata/components/shell/SkillsDialog';
import { fromKataJson } from './kata/model/kataFile';
import { tx } from './kata/i18n';
import { slidesReady, useSlidesSync } from './sync';
import { FOLDER_SCALE } from '@/Frame/sidebar/NavIcons';

/** Opens a .kata.json file as a new deck, in the open deck's folder or the first one. */
async function openDeckFile(file: File) {
  const st = useKata.getState();
  let read: ReturnType<typeof fromKataJson> = null;
  try { read = fromKataJson(await file.text()); } catch { read = null; }
  if (!read) { st.notify(tx('資料ファイルとして読めませんでした', "That isn't a deck file Slides can read")); return; }
  const active = st.files.find((x) => x.id === st.activeFileId);
  const folderId = active?.folderId ?? st.folders[0]?.id ?? st.createFolder();
  st.createFile(folderId, read.name, read.deck, read.mix);
}

// The sidebar's "+" makes decks and folders; a new one opens for naming in the list.
const RENAME_EVENT = 'clayware:slides-rename';
const askRename = (id: string) => window.dispatchEvent(new CustomEvent<string>(RENAME_EVENT, { detail: id }));

/** A new deck where the person is: the open deck's folder, else the first, else a new one. */
export function createDeckHere() {
  if (!slidesReady()) return null;
  const st = useKata.getState();
  const active = st.files.find((x) => x.id === st.activeFileId);
  const id = st.createFile(active?.folderId ?? st.folders[0]?.id ?? st.createFolder(tx('マイ資料', 'My decks')));
  askRename(id);
  return id;
}

export function createFolderHere() {
  if (!slidesReady()) return null;
  const id = useKata.getState().createFolder();
  askRename(id);
  return id;
}

/** Asks for a .kata.json file and opens it as a new deck. */
export function pickDeckFile() {
  if (!slidesReady()) return;
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.hidden = true;
  // In the page while the picker is open: some browsers do not report a pick on a detached input.
  document.body.appendChild(input);
  input.onchange = () => { const f = input.files?.[0]; input.remove(); if (f) void openDeckFile(f); };
  input.oncancel = () => input.remove();
  input.click();
}

/**
 * Slides mode's sidebar: the Space's deck folders and decks, the way Notebook
 * lists its books. Picking a deck opens it in the editor; each row carries
 * its actions on a right-click. New decks come from the "+" at the top of
 * the sidebar. Below the list, this person's writing skills and the looks.
 */
export function SlidesSidebar({ onOpen }: { onOpen: () => void }) {
  const { t } = useI18n();
  const { ready } = useSlidesSync(useActiveSpaceId());
  const folders = useKata((s) => s.folders);
  const files = useKata((s) => s.files);
  const activeFileId = useKata((s) => s.activeFileId);
  const skillCount = useKata((s) => s.skills.filter((k) => k.enabled).length);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [skillsOpen, setSkillsOpen] = useState(false);
  // Radix hands focus back to the trigger as the menu closes; renaming after
  // that lets the field keep it.
  const startRename = (id: string) => { window.setTimeout(() => setRenaming(id), 0); };
  const st = () => useKata.getState();
  useEffect(() => {
    const onRename = (e: Event) => startRename((e as CustomEvent<string>).detail);
    window.addEventListener(RENAME_EVENT, onRename);
    return () => window.removeEventListener(RENAME_EVENT, onRename);
  }, []);

  const openDeck = (id: string) => { st().selectFile(id); onOpen(); };
  const deleteFolder = async (id: string, name: string, count: number) => {
    const message = count === 0 ? t('Delete the folder "{name}"? This cannot be undone.', { name })
      : count === 1 ? t('Delete the folder "{name}" and its 1 deck? This cannot be undone.', { name })
      : t('Delete the folder "{name}" and its {count} decks? This cannot be undone.', { name, count });
    if (await appDialog.confirm(message)) st().deleteFolder(id);
  };
  const deleteDeck = async (id: string, name: string) => {
    if (await appDialog.confirm(t('Delete the deck "{name}"? This cannot be undone.', { name }))) st().deleteFile(id);
  };
  const nameOrInput = (id: string, name: string, commit: (v: string) => void, onClick: () => void) => renaming === id ? (
    <RenameInput
      initial={name}
      onCommit={(v) => { if (v && v !== name) commit(v); setRenaming(null); }}
      onCancel={() => setRenaming(null)}
      className="min-w-0 flex-1 bg-transparent text-foreground"
    />
  ) : (
    <button type="button" onClick={onClick} onDoubleClick={() => startRename(id)} title={name} className="h-full min-w-0 flex-1 truncate text-left outline-none">
      {name}
    </button>
  );

  const deckRow = (file: (typeof files)[number]) => {
    const places: ActionItem[] = folders.filter((f) => f.id !== file.folderId)
      .map((f) => ({ key: f.id, label: f.name, icon: 'folder', onSelect: () => st().moveFile(file.id, f.id) }));
    const actions: ActionItem[] = [
      { key: 'rename', label: t('Rename'), icon: 'rename', onSelect: () => startRename(file.id) },
      { key: 'duplicate', label: t('Duplicate'), icon: 'duplicate', onSelect: () => st().duplicateFile(file.id) },
      ...(places.length > 0 ? [{ key: 'move', label: t('Move to'), icon: 'move' as const, items: places }] : []),
      { key: 'delete', label: t('Delete deck'), icon: 'delete', separatorBefore: true, onSelect: () => void deleteDeck(file.id, file.name) },
    ];
    return (
      <ActionsContextMenu key={file.id} items={actions}>
        <SidebarRow size="sm" active={file.id === activeFileId}
          actions={<ActionsButton onRow align="end" items={actions} label={t('More options')} />}>
          {nameOrInput(file.id, file.name, (v) => st().renameFile(file.id, v), () => openDeck(file.id))}
        </SidebarRow>
      </ActionsContextMenu>
    );
  };

  return (
    <div className="mt-1">
      {/* The tools first; the folders come last, nothing below them. */}
      <SidebarFold id="slides-tools" label={t('Slides')}>
        <SidebarRow size="sm" icon={<BookMarked size={16} />} label={t('My skills')} meta={skillCount || null} onClick={() => setSkillsOpen(true)} />
        <SidebarRow size="sm" icon={<Palette size={16} />} label={t('Look library')} onClick={() => { st().setPanel('design'); onOpen(); }} />
      </SidebarFold>
      {ready && folders.length > 0 && (
        <SidebarFold id="slides-folders" label={t('Folders')} reveal={renaming !== null}>
          {folders.map((folder) => {
            const inside = files.filter((f) => f.folderId === folder.id);
            const actions: ActionItem[] = [
              { key: 'new', label: t('New deck'), icon: 'slide', onSelect: () => { const id = st().createFile(folder.id); onOpen(); startRename(id); } },
              { key: 'rename', label: t('Rename'), icon: 'rename', onSelect: () => startRename(folder.id) },
              { key: 'delete', label: t('Delete folder'), icon: 'delete', separatorBefore: true, onSelect: () => void deleteFolder(folder.id, folder.name, inside.length) },
            ];
            return (
              <div key={folder.id}>
                <ActionsContextMenu items={actions}>
                  <SidebarRow size="sm" icon={<FolderIcon size={16} className={FOLDER_SCALE} />}
                    actions={<>
                      <ActionsButton onRow align="end" items={actions} label={t('More options')} />
                      <SidebarRowAction label={t(folder.open ? 'Collapse {name}' : 'Expand {name}', { name: folder.name })} aria-expanded={folder.open} onClick={() => st().toggleFolder(folder.id)}>
                        <DisclosureTriangle open={folder.open} />
                      </SidebarRowAction>
                    </>}>
                    {nameOrInput(folder.id, folder.name, (v) => st().renameFolder(folder.id, v), () => st().toggleFolder(folder.id))}
                  </SidebarRow>
                </ActionsContextMenu>
                {folder.open && inside.length > 0 && (
                  <div className="ml-[15px] mt-0.5 space-y-0.5 border-l border-[var(--border-subtle)] pl-1.5">
                    {inside.map(deckRow)}
                  </div>
                )}
              </div>
            );
          })}
        </SidebarFold>
      )}

      {/* The dialog is the editor's own, drawn with its tokens. */}
      {skillsOpen && createPortal(
        <ButtonAppearanceProvider appearance="control"><div className="kata-root"><SkillsDialog onClose={() => setSkillsOpen(false)} /></div></ButtonAppearanceProvider>, document.body)}
    </div>
  );
}
