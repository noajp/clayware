'use client';

import { formatDateTime } from '@/Function/shared/dateUtils';
import { useMemo, useState } from 'react';
import { ClipboardList, FileText, List } from '@/ui/icons';
import { AddMenu } from '@/Function/shared/AddMenu';
import { ElementProgressMark } from '@/Function/shared/ElementProgressMark';
import { useAuthContext } from '@/providers/AuthProvider';
import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import { NavCalendarIcon } from '@/Frame/sidebar/NavIcons';
import { MyElementsView } from '@/ActivitySpace/home/MyElementsView';
import { ProfileOverview } from '@/ActivitySpace/home/ProfileOverview';
import { IslandHeader } from '@/Function/shared/MainIsland';
import { ViewTabs } from '@/Function/shared/ViewTabs';
import { DetailPage } from '@/Function/shared/PageHead';
import { useActivitySpaces, useSpaceRole } from '@/Function/space/data';
import { useNowMinute } from '@/Function/shared/useNow';
import { MyCalendarView } from '@/ActivitySpace/home/MyCalendarView';
import { useSelfWorker } from '@/hooks/teamData';
import { useNotes } from '@/hooks/useNotesDb';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { useI18n } from '@/Function/i18n/I18nProvider';
import type { NavigationState, ProfileTab } from '@/types/navigation';

interface Props {
  /** The tab shown; null opens the Overview. */
  tab?: ProfileTab | null;
  onNavigate: (nav: Partial<NavigationState>) => void;
  onViewChange?: (view: string) => void;
}

// My profile is the person's own page, read like a contact card: the
// avatar and name, who they are in this Space, a line of facts (their local
// time, handle, email) and their bio; under it, tabs — an Overview of what
// matters about their work now, their Notes, their Elements and their
// Calendar. The tab rides on the screen's navigation, so a reload, ⌘K and
// the avatar menu land on the one asked for.
export function ProfileView({ tab: openTab, onNavigate, onViewChange }: Props) {
  const { t } = useI18n();
  const { user, profile } = useAuthContext();
  const spaceId = useActiveSpaceId();
  const tab: ProfileTab = openTab ?? 'overview';
  const setTab = (id: ProfileTab) => onNavigate({ profileTab: id === 'overview' ? null : id });
  // My Elements' filter and display stand in the tab row.
  const [controlsSlot, setControlsSlot] = useState<HTMLDivElement | null>(null);
  // Each "+ Add › Element" asks the Elements tab for its quick add.
  const [addRequest, setAddRequest] = useState(0);
  const spaces = useActivitySpaces().data;
  const spaceName = spaces.find((sp) => sp.id === spaceId)?.name ?? null;
  const role = useSpaceRole(spaceId);
  // Their local time, as the card reads it.
  const now = useNowMinute(true);
  const localTime = formatDateTime(now, { hour: '2-digit', minute: '2-digit' });
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const name = profile?.display_name || user?.email?.split('@')[0] || t('You');
  // The person's Worker id (wrk_015) is the handle other surfaces show.
  const selfWorker = useSelfWorker(user?.id);
  const handle = selfWorker?.display_id ?? user?.email?.split('@')[0] ?? null;
  const { nodes: notes, loading: notesLoading } = useNotes();
  const myNotes = useMemo(() => notes.filter(node => node.type === 'file' && node.createdBy === user?.id), [notes, user?.id]);
  const openNote = (id: string) => {
    // The notebook opens on a root Folder; walk up from the page to find it.
    const byId = new Map(notes.map(node => [node.id, node]));
    let node = byId.get(id);
    while (node?.parentId && byId.has(node.parentId)) node = byId.get(node.parentId);
    onViewChange?.('note');
    onNavigate({ noteFolderId: node?.id ?? null, noteSectionId: null, noteId: id });
  };

  // The same tabs as an Object's (TabBar): its icons for Overview, the
  // Elements list and a Note.
  const tabs: { id: ProfileTab; label: string; icon: React.ComponentType<{ size?: number }> }[] = [
    { id: 'overview', label: 'Overview', icon: ClipboardList },
    { id: 'notes', label: 'Note', icon: FileText },
    { id: 'elements', label: 'Elements', icon: List },
    { id: 'calendar', label: 'Calendar', icon: NavCalendarIcon },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col bg-card">
      <IslandHeader
        crumbs={[{ id: 'profile', label: t('My profile') }]}
        actions={
          // "+ Add" as on an Object's page: a new Element of one's own,
          // shown on the Elements tab.
          <AddMenu items={[
            { id: 'element', label: t('Element'), icon: <ElementProgressMark status="todo" size={14} />,
              onSelect: () => { setTab('elements'); setAddRequest((n) => n + 1); } },
          ]} />
        }
      />
      {/* The views sit right under the title row, as on an Object; the
          person themselves opens the Overview, as an Object's title does. */}
      <ViewTabs tabs={tabs} active={tab} onSelect={setTab} label={t('Profile sections')}
        actions={<div ref={setControlsSlot} className={tab === 'elements' ? 'flex items-center' : 'hidden'} />} />
      <div className={tab === 'overview' ? 'min-h-0 flex-1 overflow-y-auto' : 'hidden'}>
        <DetailPage head={
          <div className="space-y-4">
            <div className="flex items-center gap-4">
              <WorkerAvatar worker={{ name, avatar_url: profile?.avatar_url }} size={56} className="ring-0" />
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-[20px] font-semibold leading-7 text-foreground">{name}</h1>
                {spaceName && (
                  <p className="truncate text-[13px] text-muted-foreground">
                    {t(role === 'owner' ? 'Owner at {space}' : 'Member at {space}', { space: spaceName })}
                  </p>
                )}
                {/* The facts, in one line: local time, handle, email. */}
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted-foreground">
                  <span>{t('{time} there', { time: localTime })} · {zone}</span>
                  {handle && <span className="rounded border border-[var(--border-default)] px-1.5 py-px text-[11px] text-foreground/80">@{handle}</span>}
                  {user?.email && <span className="rounded border border-[var(--border-default)] px-1.5 py-px text-[11px] text-foreground/80">{user.email}</span>}
                </p>
              </div>
            </div>
            {profile?.bio && <p className="max-w-2xl whitespace-pre-wrap text-[13px] leading-6 text-muted-foreground">{profile.bio}</p>}
          </div>
        }>
          <ProfileOverview userId={user?.id ?? null} onNavigate={onNavigate} onViewChange={onViewChange} />
        </DetailPage>
      </div>
      {/* MyElementsView lays itself out as a flex child (header + scrolling
          list), so its wrapper has to be a bounded flex column or the list
          is clipped instead of scrolling. */}
      <div className={tab === 'elements' ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'}>
        <MyElementsView embedded controlsSlot={controlsSlot} addRequest={addRequest} onNavigate={onNavigate} onViewChange={onViewChange} />
      </div>
      <div className={tab === 'notes' ? 'min-h-0 flex-1 overflow-y-auto py-4 pl-[30px] pr-8' : 'hidden'}>
        {notesLoading ? <p role="status" className="text-[13px] text-muted-foreground">{t('Loading…')}</p>
          : myNotes.length === 0 ? <p className="text-[13px] text-muted-foreground">{t('No notes yet.')}</p>
          : <ul className="space-y-0.5">
            {myNotes.map(note => (
              <li key={note.id}>
                <button type="button" onClick={() => openNote(note.id)}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-foreground transition-colors hover:bg-muted/40">
                  <FileText size={16} className="shrink-0 text-muted-foreground" /><span className="truncate">{note.name || t('Untitled')}</span>
                </button>
              </li>
            ))}
          </ul>}
      </div>
      <div className={tab === 'calendar' ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'}>
        {tab === 'calendar' && <MyCalendarView onNavigate={onNavigate} onViewChange={onViewChange} />}
      </div>
    </div>
  );
}
