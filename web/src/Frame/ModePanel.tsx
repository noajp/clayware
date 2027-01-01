'use client';

import { railModeOf } from '@/Frame/railApps';
import { PanelBody } from '@/Function/shared/PanelLayout';
import { ChatList } from '@/ActivitySpace/action/chat/ChatList';
import { SlidesSidebar } from '@/ActivitySpace/work/artifacts/slides/SlidesSidebar';
import { InboxList } from '@/ActivitySpace/action/inbox/InboxList';
import { useInbox } from '@/ActivitySpace/action/inbox/useInbox';
import type { NavigationState } from '@/types/navigation';
import { ButtonAppearanceProvider } from '@/ui/button';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { DRAWER_AREA, startSidebarDrag } from '@/Frame/sidebarWidth';

// A tool's own list — the inbox, the calendar, the notebooks — as a column inside the main pane, left of what it opens. The
// app's sidebar stays the Workspace on every screen; this column is the tool's.

/** The open tool's list, or nothing for the Workspace and personal pages. */
export function ModePanel({ activeView, navigation, onNavigate, onViewChange, phone = false, drawerOpen = false, onCloseDrawer }: {
  activeView: string;
  navigation: NavigationState;
  onNavigate: (nav: Partial<NavigationState>) => void;
  onViewChange: (view: string) => void;
  /** A phone's width: there is room for one pane. The Agent's list opens over the
   *  chat as the drawer, beside the rail; the Inbox shows its list or the
   *  notification being read, one at a time. */
  phone?: boolean;
  drawerOpen?: boolean;
  onCloseDrawer?: () => void;
}) {
  const { t } = useI18n();
  const mode = railModeOf(activeView);

  let body: React.ReactNode = null;
  switch (mode) {
    // Note needs no list beside it: it opens on its notebooks, and an open
    // notebook carries its Sections inside its own page.
    case 'inbox':
      body = <InboxList onNavigate={onNavigate} onViewChange={onViewChange} onOpen={() => onViewChange('inbox')} />;
      break;
    // Calendar needs no list beside it either: whose Elements it shows and
    // the day it is on are chosen in its own bars (CalendarPickers).
    // Artifacts, People and Table need no list beside them: the page itself is the list.
    case 'ai':
      body = <ChatList threadId={navigation.chatThreadId ?? null}
        onOpen={(chatThreadId) => { onCloseDrawer?.(); onNavigate({ chatThreadId }); if (activeView !== 'ai') onViewChange('ai'); }} />;
      break;
    case 'slides':
      body = <PanelBody><SlidesSidebar onOpen={() => { if (activeView !== 'slides') onViewChange('slides'); }} /></PanelBody>;
      break;
    default:
      body = null;
  }
  if (!body) return null;
  if (phone && mode === 'inbox') return <PhoneInboxList>{body}</PhoneInboxList>;
  if (phone && mode === 'ai') {
    // Like the Workspace sidebar's drawer: it slides in beside the rail,
    // over the chat, and goes inert while it is out of sight.
    return (
      <ButtonAppearanceProvider appearance="navigation">
        <div className={DRAWER_AREA}>
          <aside inert={!drawerOpen}
            style={{ transform: drawerOpen ? 'translateX(0)' : 'translateX(-100%)' }}
            className={`island-sidebar pointer-events-auto absolute inset-y-0 left-0 flex w-[min(300px,calc(100vw-96px))] flex-col overflow-hidden border-l border-sidebar-border bg-card transition-transform duration-200 ease-out ${drawerOpen ? 'shadow-xl' : ''}`}>
            {body}
          </aside>
        </div>
      </ButtonAppearanceProvider>
    );
  }
  return (
    <ButtonAppearanceProvider appearance="navigation">
      {/* Every panel, the Inbox's included, is as wide as the sidebar, and
          its edge drags that one width, as the sidebar's own edge does. */}
      <aside className="island-sidebar relative flex w-[var(--sidebar-width)] shrink-0 flex-col overflow-hidden border-r border-[var(--gloss-rim)] bg-card">
        {body}
        <div
          onPointerDown={(e) => startSidebarDrag(e, e.currentTarget.parentElement?.getBoundingClientRect().width ?? 0)}
          className="absolute top-0 right-0 z-10 h-full w-1 cursor-col-resize hover:bg-border/40 active:bg-border/60"
          title={t('Drag to resize')}
        />
      </aside>
    </ButtonAppearanceProvider>
  );
}

/** The Inbox on a phone: the list at full width until a notification opens,
 *  then nothing here, so the reader takes the width (its header leads back). */
function PhoneInboxList({ children }: { children: React.ReactNode }) {
  const { selected } = useInbox();
  if (selected) return null;
  return (
    <ButtonAppearanceProvider appearance="navigation">
      <aside className="island-sidebar flex w-full shrink-0 flex-col overflow-hidden bg-card">{children}</aside>
    </ButtonAppearanceProvider>
  );
}
