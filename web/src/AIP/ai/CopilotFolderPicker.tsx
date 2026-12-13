'use client';

import { useState } from 'react';
import { ChevronDown, Folder as FolderIcon, FolderPlus, FolderX, Search } from '@/ui/icons';
import { FOLDER_SCALE } from '@/Frame/sidebar/NavIcons';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/popover';
import { MenuCheck } from '@/ui/dropdown-menu';
import { appDialog } from '@/Function/shared/appDialogStore';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { useCopilotConversation } from './CopilotProvider';

/** The folder the conversation is kept in, chosen above the composer: a new
 *  conversation is saved there once it starts, an open one moves there.
 *  The same folders the Clay sidebar lists. */
export function CopilotFolderPicker() {
  const { t } = useI18n();
  const { library, sessionId, draftFolderId, setDraftFolderId } = useCopilotConversation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const session = sessionId ? library.sessions.find((s) => s.id === sessionId) ?? null : null;
  const currentId = session ? session.folder_id : draftFolderId;
  const current = currentId ? library.folders.find((f) => f.id === currentId) ?? null : null;

  const choose = (folderId: string | null) => {
    setOpen(false);
    setQuery('');
    if (session) { if (session.folder_id !== folderId) void library.moveSession(session.id, folderId); }
    else setDraftFolderId(folderId);
  };
  const create = async () => {
    setOpen(false);
    const name = (await appDialog.prompt(t('Folder name'), ''))?.trim();
    if (!name) return;
    const id = await library.createFolder(name);
    if (id) choose(id);
  };

  const q = query.trim().toLowerCase();
  const shown = q ? library.folders.filter((f) => f.name.toLowerCase().includes(q)) : library.folders;
  const row = 'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] text-foreground transition-colors hover:bg-[var(--surface-strong)]';

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQuery(''); }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t('Folder: {name}', { name: current?.name ?? t('No folder') })}
          className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-full px-2.5 text-[13px] text-foreground/85 transition-colors hover:bg-[var(--surface-strong)] data-[state=open]:bg-[var(--surface-strong)]"
        >
          {current
            ? <FolderIcon size={16} className={`shrink-0 text-[var(--accent-text)] ${FOLDER_SCALE}`} />
            : <FolderX size={16} className={`shrink-0 text-muted-foreground ${FOLDER_SCALE}`} />}
          <span className="min-w-0 truncate">{current?.name ?? t('No folder')}</span>
          <ChevronDown size={12} className="shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="w-64 p-1">
        {library.folders.length > 0 && (
          <>
            <div className="relative mb-1">
              <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground/70" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('Search folders')}
                aria-label={t('Search folders')}
                className="h-8 w-full rounded-md bg-transparent pl-7 pr-2 text-[13px] text-foreground placeholder:text-muted-foreground/70"
              />
            </div>
            <div className="mb-1 border-t border-border/60" />
            <div className="max-h-56 overflow-y-auto">
              {shown.map((f) => (
                <button key={f.id} type="button" onClick={() => choose(f.id)} className={row}>
                  <FolderIcon size={16} className={`shrink-0 text-muted-foreground ${FOLDER_SCALE}`} />
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  {f.id === currentId && <MenuCheck />}
                </button>
              ))}
              {shown.length === 0 && <p className="px-2 py-2 text-[12px] text-muted-foreground">{t('No results.')}</p>}
            </div>
            <div className="my-1 border-t border-border/60" />
          </>
        )}
        <button type="button" onClick={() => void create()} className={row}>
          <FolderPlus size={16} className={`shrink-0 text-muted-foreground ${FOLDER_SCALE}`} />
          <span className="flex-1">{t('New folder')}</span>
        </button>
        <div className="my-1 border-t border-border/60" />
        <button type="button" onClick={() => choose(null)} className={row}>
          <FolderX size={16} className={`shrink-0 text-muted-foreground ${FOLDER_SCALE}`} />
          <span className="flex-1">{t('No folder')}</span>
          {currentId === null && <MenuCheck />}
        </button>
      </PopoverContent>
    </Popover>
  );
}
