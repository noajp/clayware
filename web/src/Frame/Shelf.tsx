'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import { InboxList } from '@/ActivitySpace/action/inbox/InboxList';
import { RAIL_SECTIONS, type ShelfItem } from '@/Frame/railSections';
import { useRailPins } from '@/Frame/railPins';
import { ShelfPinMenu } from '@/Frame/ShelfPinMenu';
import { STRIP_BUTTON } from '@/Frame/TabStrip';
import { useWorkspaceActions } from '@/Frame/WorkspaceActionsContext';
import { NavNoteIcon } from '@/Frame/sidebar/NavIcons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { recentNotebooks } from '@/Function/notebook/recentNotebooks';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { Panel, PanelBody, PanelHeader, PanelNote } from '@/Function/shared/PanelLayout';
import { unitPath, unitsInTreeOrder } from '@/Function/team/orgUnits';
import { useOrgUnits } from '@/hooks/orgUnitData';
import { useNotes } from '@/hooks/useNotesDb';
import { useNotifications } from '@/hooks/useSupabase';
import { useAuthContext } from '@/providers/AuthProvider';
import type { NavigationState } from '@/types/navigation';
import { Button, ButtonAppearanceProvider } from '@/ui/button';
import { Maximize2, Network, Pin, PinOff, Plus, Users } from '@/ui/icons';
import { Popover, PopoverAnchor, PopoverContent } from '@/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/tooltip';

// The Shelf: Inbox, Notebook and Team, a small button each at the right
// end of the tab strip. Each opens its panel over whatever
// screen is showing. A panel is a look and a
// pick: a notification, a notebook or a team opens on its own screen. The
// panel's pin (or a right-click on the button) also keeps it on the rail,
// above Action.

const ITEMS = RAIL_SECTIONS.filter((s) => s.shelf);

export function Shelf({ onNavigate, onViewChange, onSelect }: {
  onNavigate: (nav: Partial<NavigationState>) => void;
  onViewChange: (view: string) => void;
  /** Open a place's whole screen, as its button on the rail does. */
  onSelect: (section: ShelfItem) => void;
}) {
  const { t } = useI18n();
  const { user } = useAuthContext();
  const { unreadCount } = useNotifications(user?.id ?? null);
  const { pinned, toggle } = useRailPins();
  const [open, setOpen] = useState<ShelfItem | null>(null);
  const dock = useRef<HTMLDivElement>(null);
  const close = () => setOpen(null);
  const openScreen = (view: string) => { onViewChange(view); close(); };

  const headerActions = (item: ShelfItem): ReactNode => {
    const on = pinned.includes(item);
    const pinLabel = t(on ? 'Remove from sidebar' : 'Keep in sidebar');
    return <>
      <Button variant={on ? 'secondary' : 'ghost'} size="icon-xs" aria-pressed={on} onClick={() => toggle(item)} title={pinLabel} aria-label={pinLabel}>
        {on ? <PinOff size={14} /> : <Pin size={14} />}
      </Button>
      <Button variant="ghost" size="icon-xs" onClick={() => { onSelect(item); close(); }} title={t('Open full screen')} aria-label={t('Open full screen')}>
        <Maximize2 size={14} />
      </Button>
    </>;
  };

  return (
    <Popover open={open !== null} onOpenChange={(o) => { if (!o) close(); }}>
      <PopoverAnchor asChild>
        <div ref={dock} role="group" aria-label={t('Shelf')}
          className="shelf-dock flex shrink-0 items-center gap-0.5">
          {ITEMS.map(({ id, label, icon: Icon }) => {
            const item = id as ShelfItem;
            const unread = item === 'inbox' ? unreadCount : 0;
            const name = unread > 0 ? `${t(label)} (${unread})` : t(label);
            return (
              <ShelfPinMenu key={id} item={item}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button type="button" aria-label={name} aria-haspopup="dialog" aria-expanded={open === item}
                      onClick={() => setOpen((cur) => (cur === item ? null : item))}
                      className={`${STRIP_BUTTON} ${open === item ? 'bg-sidebar-accent text-foreground' : ''}`}>
                      <Icon size={16} />
                      {unread > 0 && (
                        <span aria-hidden className="absolute right-0 top-0 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-0.5 text-[10px] font-medium tabular-nums text-primary-foreground">
                          {unread > 99 ? '99+' : unread}
                        </span>
                      )}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={6}>{t(label)}</TooltipContent>
                </Tooltip>
              </ShelfPinMenu>
            );
          })}
        </div>
      </PopoverAnchor>
      <PopoverContent side="bottom" align="end" sideOffset={6} collisionPadding={12}
        aria-label={open ? t(ITEMS.find((s) => s.id === open)!.label) : undefined}
        // The Shelf's own buttons switch or close the panel themselves.
        onInteractOutside={(e) => { if (dock.current?.contains(e.target as Node)) e.preventDefault(); }}
        className="glass-panel flex max-h-[min(520px,calc(100dvh-8rem))] min-h-40 w-[min(360px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-[20px] p-0 [&_.gloss-bar]:bg-transparent">
          <ButtonAppearanceProvider appearance="navigation">
            {open === 'inbox' && (
              <InboxList onNavigate={onNavigate} onViewChange={openScreen} onOpen={() => openScreen('inbox')} actions={headerActions('inbox')} />
            )}
            {open === 'team' && (
              <TeamPanel actions={headerActions('team')}
                onOpen={(unitId) => { onNavigate({ unitId, workerId: null }); openScreen('team'); }} />
            )}
            {open === 'note' && (
              <NotebookPanel actions={headerActions('note')} onClose={close}
                onOpen={(id) => { onNavigate({ noteFolderId: id, noteSectionId: null, noteId: null }); openScreen('note'); }} />
            )}
          </ButtonAppearanceProvider>
      </PopoverContent>
    </Popover>
  );
}

/** The person's notebooks, the one changed last first; "+" makes one. */
function NotebookPanel({ actions, onOpen, onClose }: { actions: ReactNode; onOpen: (id: string) => void; onClose: () => void }) {
  const { t, locale } = useI18n();
  const { nodes, loading } = useNotes();
  const { openCreate } = useWorkspaceActions();
  const books = useMemo(() => recentNotebooks(nodes), [nodes]);
  return (
    <Panel label={t('Notebook')}>
      <PanelHeader title={t('Notebook')} actions={<>
        <Button variant="ghost" size="icon-xs" onClick={() => { onClose(); openCreate('notebook'); }} title={t('New notebook')} aria-label={t('New notebook')}><Plus size={14} /></Button>
        {actions}
      </>} />
      <PanelBody>
        {loading ? <PanelNote>{t('Loading…')}</PanelNote>
          : books.length === 0 ? <PanelNote>{t('No notebooks yet.')}</PanelNote>
          : <ul className="space-y-0.5">
            {books.map(({ book, updatedAt }) => (
              <li key={book.id}>
                <PanelRow icon={<ItemIcon icon={book.icon} size={16} fallback={<NavNoteIcon size={16} />} />}
                  label={book.name || t('Untitled')} onClick={() => onOpen(book.id)}>
                  {updatedAt && <time dateTime={updatedAt} className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{new Date(updatedAt).toLocaleDateString(locale, { month: 'short', day: 'numeric' })}</time>}
                </PanelRow>
              </li>
            ))}
          </ul>}
      </PanelBody>
    </Panel>
  );
}

/** Everyone in the Space, then its teams; each opens on the Team screen. */
function TeamPanel({ actions, onOpen }: { actions: ReactNode; onOpen: (unitId: string | null) => void }) {
  const { t } = useI18n();
  const { units } = useOrgUnits();
  const teams = useMemo(() => unitsInTreeOrder(units), [units]);
  return (
    <Panel label={t('Team')}>
      <PanelHeader title={t('Team')} actions={actions} />
      <PanelBody>
        <ul className="space-y-0.5">
          <li><PanelRow icon={<Users size={16} />} label={t('Everyone')} onClick={() => onOpen(null)} /></li>
          {teams.map((u) => (
            <li key={u.id}>
              <PanelRow icon={<Network size={16} />} label={u.name} title={unitPath(units, u.id).map((x) => x.name).join(' › ')} onClick={() => onOpen(u.id)} />
            </li>
          ))}
        </ul>
      </PanelBody>
    </Panel>
  );
}

/** One thing to open from a panel; `children` stand at its right end. */
function PanelRow({ icon, label, title, onClick, children }: { icon: ReactNode; label: string; title?: string; onClick: () => void; children?: ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={title}
      className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-[13px] text-foreground transition-colors hover:bg-[var(--glass-hover)]">
      <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {children}
    </button>
  );
}
