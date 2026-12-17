'use client';

import { useEffect, useState, type DragEvent } from 'react';
import { Plus, Search } from '@/ui/icons';
import { NavPortfolioIcon } from '@/Frame/sidebar/NavIcons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ActionsButton, ActionsContextMenu, type ActionItem } from '@/Function/shared/ActionMenus';
import { appDialog } from '@/Function/shared/appDialogStore';
import { DisclosureTriangle } from '@/Function/shared/DisclosureTriangle';
import { SidebarRow, SidebarRowAction } from '@/Function/shared/SidebarRow';
import { Panel, PanelBody, PanelGroup, PanelHeader, PanelGroupButton, PanelNote, PanelSearch, usePinned } from '@/Function/shared/PanelLayout';
import { useCopilotConversation } from '@/AIP/ai/CopilotProvider';
import type { AiSessionSummary } from '@/hooks/useAiConversations';
import { RenameInput } from '@/Function/shared/RenameInput';
import { AiFace } from '@/AIP/ai/AiCreator';
import { useAiDefinitions } from '@/AIP/ai/aiCreatorData';
import { chatsByAi } from '@/AIP/ai/aiCreatorModel';
import { AiWorkSidebar } from '@/AIP/ai/AiWorkSidebar';

const PINNED = 'pinned';
const FOLDERS = 'folders';
const RECENT = 'recent';
const DRAG_SESSION_TYPE = 'application/x-clayware-ai-session';

/** Clay's conversations: the Main chat, what is pinned, folders with the
 *  conversations in them, and the rest, newest first. A conversation is
 *  dragged into a folder, or out of one. */
export function AiSidebar({ onOpen }: { onOpen: () => void }) {
  const { t } = useI18n();
  const { library, sessionId, draftFolderId, draftAiId, openSession, newConversation, mainId, openMain, openAiChat } = useCopilotConversation();
  const { ais } = useAiDefinitions();
  const { folders } = library;
  // The Main chat has its own fixed row: never in a folder, pinned or the
  // list of conversations.
  const sessions = library.sessions.filter((s) => !s.is_main);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const pins = usePinned('ai');
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [bodyMatchIds, setBodyMatchIds] = useState<ReadonlySet<string>>(new Set());
  const [draggedSessionId, setDraggedSessionId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  // CUX-18: full-text search across conversation message bodies via search_ai_sessions RPC.
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      void library.searchSessions(trimmed).then((hits) => {
        if (alive) setBodyMatchIds(new Set(hits.map((h) => h.id)));
      }).catch(() => {});
    }, 200);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [query, library]);

  const startChat = (folderId: string | null = null) => {
    if (folderId) {
      setClosed((prev) => {
        if (!prev.has(folderId)) return prev;
        const next = new Set(prev);
        next.delete(folderId);
        return next;
      });
    }
    newConversation(folderId);
    onOpen();
  };
  const open = (id: string) => { void openSession(id); onOpen(); };
  const openMainChat = () => { void openMain(); onOpen(); };
  const addFolder = async () => {
    setClosed((prev) => {
      if (!prev.has(FOLDERS)) return prev;
      const next = new Set(prev);
      next.delete(FOLDERS);
      return next;
    });
    const id = await library.createFolder(t('New folder'));
    if (id) setRenaming(id);
  };
  const toggle = (id: string) => setClosed((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const deleteFolder = async (id: string, name: string, count: number) => {
    const message = count === 0
      ? t('Delete the folder "{name}"? This cannot be undone.', { name })
      : t('Delete the folder "{name}" and its {count} conversations? This cannot be undone.', { name, count });
    if (!(await appDialog.confirm(message))) return;
    if (sessions.some((s) => s.folder_id === id && s.id === sessionId) || draftFolderId === id) newConversation();
    void library.deleteFolder(id);
  };
  const deleteSession = async (session: AiSessionSummary) => {
    const name = session.title || t('Untitled');
    if (!(await appDialog.confirm(t('Delete the conversation "{name}"? This cannot be undone.', { name })))) return;
    if (session.id === sessionId) newConversation();
    void library.deleteSession(session.id);
  };

  const handleDragStart = (e: DragEvent, id: string) => {
    e.dataTransfer.setData(DRAG_SESSION_TYPE, id);
    e.dataTransfer.effectAllowed = 'move';
    setDraggedSessionId(id);
  };
  const handleDragEnd = () => {
    setDraggedSessionId(null);
    setDropTarget(null);
  };
  const handleDragOverTarget = (e: DragEvent, targetKey: string) => {
    if (!draggedSessionId && !e.dataTransfer.types.includes(DRAG_SESSION_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dropTarget !== targetKey) setDropTarget(targetKey);
  };
  const handleDropOnTarget = (e: DragEvent, folderId: string | null) => {
    e.preventDefault();
    const id = e.dataTransfer.getData(DRAG_SESSION_TYPE) || draggedSessionId;
    setDraggedSessionId(null);
    setDropTarget(null);
    if (!id) return;
    const current = sessions.find((s) => s.id === id);
    if (!current || current.folder_id === folderId) return;
    if (folderId) {
      setClosed((prev) => {
        if (!prev.has(folderId)) return prev;
        const next = new Set(prev);
        next.delete(folderId);
        return next;
      });
    }
    void library.moveSession(id, folderId);
  };

  const renameInput = (name: string, commit: (v: string) => void) => (
    <RenameInput
      initial={name}
      onCommit={(v) => { if (v && v !== name) commit(v); setRenaming(null); }}
      onCancel={() => setRenaming(null)}
      className="min-w-0 flex-1 bg-transparent text-foreground"
    />
  );

  const sessionActions = (session: AiSessionSummary): ActionItem[] => {
    const places: ActionItem[] = [
      ...folders.filter((f) => f.id !== session.folder_id)
        .map((f) => ({ key: f.id, label: f.name, icon: 'folder' as const, onSelect: () => void library.moveSession(session.id, f.id) })),
      ...(session.folder_id ? [{ key: 'none', label: t('No folder'), icon: 'moveOut' as const, onSelect: () => void library.moveSession(session.id, null) }] : []),
    ];
    return [
      { key: 'pin', label: t(pins.isPinned(session.id) ? 'Unpin' : 'Pin'), icon: pins.isPinned(session.id) ? 'unpin' : 'pin', onSelect: () => pins.toggle(session.id) },
      { key: 'rename', label: t('Rename'), icon: 'rename', onSelect: () => setRenaming(session.id) },
      ...(places.length > 0 ? [{ key: 'move', label: t('Move to'), icon: 'move' as const, items: places }] : []),
      { key: 'delete', label: t('Delete'), icon: 'delete', separatorBefore: true, onSelect: () => void deleteSession(session) },
    ];
  };

  const sessionDot = (id: string | null) => {
    if (!id) return null;
    const status = library.sessionStatus[id];
    if (!status) return null;
    return (
      <span
        aria-label={status === 'working' ? t('Working') : t('Waiting for you')}
        title={status === 'working' ? t('Working') : t('Waiting for you')}
        className={`mr-1.5 inline-block size-2 shrink-0 rounded-full ${
          status === 'working' ? 'bg-[var(--accent-default)] animate-pulse' : 'bg-[var(--status-warning)]'
        }`}
      />
    );
  };

  const sessionRow = (session: AiSessionSummary) => {
    const isActive = session.id === sessionId;
    const isRenaming = renaming === session.id;
    const title = session.title || t('Untitled');
    const actions = sessionActions(session);
    return (
      <ActionsContextMenu key={session.id} items={actions}>
        <SidebarRow
          active={isActive}
          size="sm"
          draggable={!isRenaming}
          onDragStart={(e) => handleDragStart(e, session.id)}
          onDragEnd={handleDragEnd}
          className={draggedSessionId === session.id ? 'opacity-45' : undefined}
          actions={<ActionsButton onRow align="end" items={actions} label={t('More options')} />}
        >
          {isRenaming ? (
            renameInput(title, (v) => void library.renameSession(session.id, v))
          ) : (
            <button
              type="button"
              onClick={() => open(session.id)}
              onDoubleClick={() => setRenaming(session.id)}
              title={title}
              aria-current={isActive ? 'page' : undefined}
              className="flex h-full min-w-0 flex-1 items-center text-left outline-none"
            >
              {sessionDot(session.id)}
              <span className="min-w-0 flex-1 truncate">{title}</span>
            </button>
          )}
        </SidebarRow>
      </ActionsContextMenu>
    );
  };

  // Search narrows every list below to conversations matching title OR message body (CUX-18).
  const q = query.trim().toLowerCase();
  const shown = q
    ? sessions.filter((s) => (s.title || '').toLowerCase().includes(q) || bodyMatchIds.has(s.id))
    : sessions;
  const pinnedSessions = pins.pinned.map((id) => shown.find((s) => s.id === id)).filter((s): s is AiSessionSummary => !!s);
  // The rest by time, newest first: the conversations in no folder.
  const recent = shown.filter((s) => !s.folder_id && !pins.isPinned(s.id))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const foldersSectionOpen = q ? true : !closed.has(FOLDERS);

  return (
    <Panel label={t('Clay')}>
      <PanelHeader title={t('Clay')} />
      <PanelBody>
        {/* The list starts with the Main chat, the one conversation that
            always stays. */}
        <SidebarRow
          active={mainId !== null && sessionId === mainId}
          size="sm"
          onClick={openMainChat}
        >
          <span className="flex min-w-0 flex-1 items-center">
            {sessionDot(mainId)}
            <span className="min-w-0 flex-1 truncate">{t('Main chat')}</span>
          </span>
        </SidebarRow>

        {/* Each AI with its own chats under it: a role is a place to
            talk, not only a face on one conversation. + starts a
            fresh chat as that AI. */}
        {ais.length > 0 && (
          <PanelGroup title={t('AIs')} open={!closed.has('ais')} onToggle={() => toggle('ais')}>
            {ais.map((ai) => {
              const chats = chatsByAi(shown, ais).get(ai.id) ?? [];
              const key = `ai:${ai.id}`;
              const isOpen = q ? true : !closed.has(key);
              const hasDraft = sessionId === null && draftAiId === ai.id;
              return (
                <div key={ai.id}>
                  <SidebarRow size="sm"
                    icon={<AiFace name={ai.name} avatarUrl={ai.avatarUrl} avatarColor={ai.avatarColor} size={18} />}
                    title={ai.role ? `${ai.name} — ${ai.role}` : ai.name}
                    actions={<>
                      <SidebarRowAction label={t('New chat')} onClick={() => { openAiChat(ai.id, null); onOpen(); }}>
                        <Plus size={13} />
                      </SidebarRowAction>
                      <SidebarRowAction label={t(isOpen ? 'Collapse {name}' : 'Expand {name}', { name: ai.name })} aria-expanded={isOpen} onClick={() => toggle(key)}>
                        <DisclosureTriangle open={isOpen} />
                      </SidebarRowAction>
                    </>}>
                    <button type="button" onClick={() => toggle(key)} aria-expanded={isOpen}
                      className="flex h-full min-w-0 flex-1 items-center gap-1.5 text-left outline-none">
                      <span className="min-w-0 truncate font-medium">{ai.name}</span>
                      <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">{ai.role}</span>
                    </button>
                  </SidebarRow>
                  {isOpen && (
                    <div className="ml-[15px] mt-0.5 space-y-0.5 border-l border-[var(--border-subtle)] pl-1.5">
                      {hasDraft && <SidebarRow active size="sm" label={t('New conversation')} />}
                      {chats.map(sessionRow)}
                      {chats.length === 0 && !hasDraft && !q && (
                        <SidebarRow size="sm" icon={<Plus size={14} />} label={t('Start a chat…')}
                          onClick={() => { openAiChat(ai.id, null); onOpen(); }} />
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </PanelGroup>
        )}

        <AiWorkSidebar />

        {/* Pinned exists once something is pinned: an empty group is a heading about nothing. */}
        {pinnedSessions.length > 0 && (
          <PanelGroup
            title={t('Pinned')}
            open={!closed.has(PINNED)}
            onToggle={() => toggle(PINNED)}
          >
            {pinnedSessions.map(sessionRow)}
          </PanelGroup>
        )}

        {/* Folders with the conversations in them. The heading stays even with
            no folder: it holds the way to make one. */}
        <PanelGroup
          title={t('Folders')}
          open={foldersSectionOpen}
          onToggle={() => toggle(FOLDERS)}
          actions={<PanelGroupButton label={t('New folder')} onClick={() => void addFolder()}><Plus size={14} /></PanelGroupButton>}
        >
          {folders.map((folder) => {
            const inside = shown.filter((s) => s.folder_id === folder.id && !pins.isPinned(s.id));
            const hasDraft = sessionId === null && draftFolderId === folder.id;
            const containsActive = hasDraft || inside.some((s) => s.id === sessionId);
            const isOpen = q ? true : !closed.has(folder.id);
            const isRenaming = renaming === folder.id;
            const actions: ActionItem[] = [
              { key: 'new', label: t('New chat'), icon: 'newChat', onSelect: () => startChat(folder.id) },
              { key: 'rename', label: t('Rename'), icon: 'rename', onSelect: () => setRenaming(folder.id) },
              { key: 'delete', label: t('Delete'), icon: 'delete', separatorBefore: true, onSelect: () => void deleteFolder(folder.id, folder.name, inside.length) },
            ];
            return (
              <div
                key={folder.id}
                onDragOver={(e) => handleDragOverTarget(e, folder.id)}
                onDragLeave={() => { if (dropTarget === folder.id) setDropTarget(null); }}
                onDrop={(e) => handleDropOnTarget(e, folder.id)}
                className={`rounded-md transition-colors ${dropTarget === folder.id ? 'bg-[var(--accent-subtle)]' : ''}`}
              >
                <ActionsContextMenu items={actions}>
                  <SidebarRow
                    size="sm"
                    icon={<NavPortfolioIcon size={16} />}
                    className={containsActive && !isOpen ? 'text-foreground' : undefined}
                    actions={<>
                      <ActionsButton onRow align="end" items={actions} label={t('More options')} />
                      <SidebarRowAction label={t(isOpen ? 'Collapse {name}' : 'Expand {name}', { name: folder.name })} aria-expanded={isOpen} onClick={() => toggle(folder.id)}>
                        <DisclosureTriangle open={isOpen} />
                      </SidebarRowAction>
                    </>}
                  >
                    {isRenaming ? (
                      renameInput(folder.name, (v) => void library.renameFolder(folder.id, v))
                    ) : (
                      <button
                        type="button"
                        onClick={() => toggle(folder.id)}
                        onDoubleClick={() => setRenaming(folder.id)}
                        aria-expanded={isOpen}
                        title={folder.name}
                        className="flex h-full min-w-0 flex-1 items-center text-left outline-none"
                      >
                        <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                      </button>
                    )}
                  </SidebarRow>
                </ActionsContextMenu>

                {isOpen && (
                  <div className="ml-[15px] mt-0.5 space-y-0.5 border-l border-[var(--border-subtle)] pl-1.5">
                    {hasDraft && <SidebarRow active size="sm" label={t('New conversation')} />}
                    {inside.map(sessionRow)}
                    {inside.length === 0 && !hasDraft && !q && (
                      <SidebarRow size="sm" icon={<Plus size={14} />} label={t('Start a chat…')} onClick={() => startChat(folder.id)} />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </PanelGroup>

        {/* The conversations in no folder, newest first — also a drop target
            to take one out of a folder. Its heading holds search and a new
            conversation. */}
        <div
          onDragOver={(e) => handleDragOverTarget(e, RECENT)}
          onDragLeave={() => { if (dropTarget === RECENT) setDropTarget(null); }}
          onDrop={(e) => handleDropOnTarget(e, null)}
          className={`rounded-[7px] transition-colors ${dropTarget === RECENT ? 'bg-[var(--accent-subtle)]' : ''}`}
        >
          <PanelGroup
            title={t('Conversations')}
            open={searching ? true : !closed.has(RECENT)}
            onToggle={() => toggle(RECENT)}
            actions={<>
              <PanelGroupButton label={t('Search conversations')} pressed={searching} onClick={() => { setSearching((v) => !v); setQuery(''); }}><Search size={14} /></PanelGroupButton>
              <PanelGroupButton label={t('New conversation')} onClick={() => startChat()}><Plus size={14} /></PanelGroupButton>
            </>}
          >
            {searching && <PanelSearch value={query} onChange={setQuery} placeholder={t('Search conversations')} />}
            {recent.map(sessionRow)}
            {recent.length === 0 && draggedSessionId !== null && <PanelNote>{t('Move to Recent')}</PanelNote>}
          </PanelGroup>
        </div>

        {q && shown.length === 0 && <PanelNote>{t('No results.')}</PanelNote>}
        {library.error && <p role="alert" className="px-2 pt-2 text-[12px] text-[var(--status-danger)]">{library.error}</p>}
      </PanelBody>
    </Panel>
  );
}
