'use client';

import { inboxActor, inboxRowText, readableBody } from './inboxRow';
import { Panel, PanelBody, PanelGroup, PanelHeader } from '@/Function/shared/PanelLayout';
import { cn } from '@/lib/utils';

import { useMemo, useState, type ReactNode } from 'react';
import { Bot, CheckCheck, Inbox, ListFilter, MoreHorizontal } from '@/ui/icons';
import { useWorkers, type Notification } from '@/hooks/useSupabase';
import { WorkerAvatar, type WorkerAvatarSubject } from '@/Function/shared/WorkerAvatar';
import { notificationKindMeta } from '@/Function/shared/notificationKinds';
import { questionTicketIdsOf, splitInbox } from '@/Function/shared/inboxModel';
import { useOpenQuestionTickets } from '@/AIP/ai/agentData';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { Button, ButtonAppearanceProvider } from '@/ui/button';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/ui/dropdown-menu';
import { ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem } from '@/ui/context-menu';
import type { NavigationState } from '@/types/navigation';
import { selectInboxRequest, useInbox } from './useInbox';
import { useAuthContext } from '@/providers/AuthProvider';
import { useClayRequests } from '@/hooks/clayRequestData';
import type { ClayRequest } from '@/AIP/ai/clayRequestModel';
import { MenuIcon } from '@/ui/icons/MenuIcon';

interface InboxListProps {
  onNavigate?: (nav: Partial<NavigationState>) => void;
  onViewChange?: (view: string) => void;
  /** A notification was opened in the Inbox reader (not routed elsewhere).
   *  The shell uses this to close the sidebar drawer on narrow windows, as
   *  picking any other sidebar entry does. */
  onOpen?: () => void;
  /** More buttons at the title's right (the Shelf panel's pin). */
  actions?: ReactNode;
}

// Bound mounted rows, while counts and filtering still use the whole Inbox.
const RENDER_PAGE_SIZE = 100;
/** Requests to the Agent shown before "Show more": the list stays mostly notifications. */
const REQUESTS_SHOWN = 5;
// The list's groups, headed and folded as every sidebar's sections are.
const REQUESTS = 'requests';
const WAITING = 'waiting';
const NOTIFICATIONS = 'notifications';

const REQUEST_STATE: Record<ClayRequest['state'], string> = {
  working: 'Working on it…', waiting: 'Waiting on you', done: 'Done', failed: 'Didn’t finish',
};

function relativeTime(iso: string, locale: string, t: (message: string, values?: Record<string, string | number>) => string) {
  const elapsed = Math.max(0, Date.now() - new Date(iso).getTime());
  const minutes = Math.floor(elapsed / 60000);
  if (minutes < 60) return t('{n}m', { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('{n}h', { n: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t('{n}d', { n: days });
  if (days < 365) return t('{n}w', { n: Math.floor(days / 7) });
  return new Date(iso).toLocaleDateString(locale);
}

/** The Inbox's sidebar: every notification as a preview row. Picking one
 *  opens it in the main pane, which stays free for the whole message. */
export function InboxList({ onNavigate, onViewChange, onOpen, actions }: InboxListProps) {
  const { t, locale } = useI18n();
  const inbox = useInbox({ onNavigate, onViewChange });
  const [renderLimit, setRenderLimit] = useState(RENDER_PAGE_SIZE);
  // What waits on the person leads the list: questions whose ticket still
  // stands open (inboxModel.ts). The tickets are re-read when a notification
  // arrives, when one is picked, and when the question card sends an answer.
  const ticketIds = useMemo(() => questionTicketIdsOf(inbox.notifications), [inbox.notifications]);
  const openTickets = useOpenQuestionTickets(ticketIds, [inbox.revision, inbox.refreshed, inbox.notifications.length]);
  const { waiting, rest } = useMemo(() => splitInbox(inbox.notifications, openTickets), [inbox.notifications, openTickets]);
  // Keep the notification being read in the unread view until the user leaves it.
  // A waiting question stays whether or not it was read: reading is not answering.
  const visible = inbox.unreadOnly
    ? rest.filter(n => !n.is_read || n.id === inbox.selectedId)
    : rest;
  const rows = visible.slice(0, renderLimit);
  // What the person asked the Agent, beside what reached them (clayRequestModel.ts).
  const { user } = useAuthContext();
  const { data: workers } = useWorkers();
  const { requests } = useClayRequests(user?.id ?? null);
  const [requestsShown, setRequestsShown] = useState(REQUESTS_SHOWN);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => setClosed(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const rowActions = {
    onSelect: (n: Notification) => { if (inbox.select(n)) onOpen?.(); },
    onToggleRead: inbox.toggleRead, onArchive: inbox.archive,
  };

  return (
    <Panel label={t('Notifications')}>
      {/* The title row stays; the list scrolls under it. */}
      <PanelHeader title={t('Inbox')} count={inbox.unreadCount} actions={<>
        <Button variant="ghost" size="icon-xs" disabled={inbox.unreadCount === 0} onClick={() => void inbox.markAllRead()} title={t('Mark all read')} aria-label={t('Mark all read')}><CheckCheck size={14} /></Button>
        <Button variant={inbox.unreadOnly ? 'secondary' : 'ghost'} size="icon-xs" aria-pressed={inbox.unreadOnly} onClick={() => { inbox.setUnreadOnly(!inbox.unreadOnly); setRenderLimit(RENDER_PAGE_SIZE); }} title={t('Unread only')} aria-label={t('Unread only')}><ListFilter size={14} /></Button>
        {actions}
      </>} />
      <PanelBody>
      {inbox.loading ? <p role="status" className="py-8 text-center text-[12px] text-muted-foreground">{t('Loading…')}</p>
        : waiting.length === 0 && rows.length === 0 && requests.length === 0 ? <p className="px-2 py-8 text-center text-[12px] text-muted-foreground">{t(inbox.unreadOnly ? "You're all caught up!" : 'No notifications yet.')}</p>
        : <>
          {requests.length > 0 && (
            <PanelGroup title={t('Requests to the Agent')} count={requests.length} open={!closed.has(REQUESTS)} onToggle={() => toggle(REQUESTS)}>
              <ul className="space-y-0.5">
                {requests.slice(0, requestsShown).map(r => (
                  <RequestRow key={r.key} request={r} selected={inbox.requestKey === r.key} locale={locale}
                    onSelect={() => { selectInboxRequest(r.key); onOpen?.(); }} />
                ))}
              </ul>
              {requests.length > requestsShown && <div className="flex justify-center py-1"><Button variant="ghost" size="xs" onClick={() => setRequestsShown(n => n + REQUESTS_SHOWN)}>{t('Show more')}</Button></div>}
            </PanelGroup>
          )}
          {waiting.length > 0 && (
            <PanelGroup title={t('Waiting on you')} count={waiting.length} open={!closed.has(WAITING)} onToggle={() => toggle(WAITING)}>
              <ul className="space-y-0.5">
                {waiting.map(n => <InboxRow key={n.id} notification={n} actor={inboxActor(n, workers)} selected={inbox.selectedId === n.id} locale={locale} actionRequired {...rowActions} />)}
              </ul>
            </PanelGroup>
          )}
          {rows.length > 0 && (
            <PanelGroup title={t('Notifications')} open={!closed.has(NOTIFICATIONS)} onToggle={() => toggle(NOTIFICATIONS)}>
              <ul className="space-y-0.5">
                {rows.map(n => <InboxRow key={n.id} notification={n} actor={inboxActor(n, workers)} selected={inbox.selectedId === n.id} locale={locale} {...rowActions} />)}
              </ul>
              {visible.length > renderLimit && <div className="flex justify-center py-2"><Button variant="ghost" size="xs" onClick={() => setRenderLimit(limit => limit + RENDER_PAGE_SIZE)}>{t('Show more')}</Button></div>}
            </PanelGroup>
          )}
        </>}
      </PanelBody>
    </Panel>
  );
}

function InboxRow({ notification: n, actor, selected, locale, actionRequired, onSelect, onToggleRead, onArchive }: {
  notification: Notification;
  actor: WorkerAvatarSubject | null;
  selected: boolean;
  locale: string;
  actionRequired?: boolean;
  onSelect: (n: Notification) => void;
  onToggleRead: (n: Notification) => void;
  onArchive: (n: Notification) => void;
}) {
  const { t } = useI18n();
  const meta = notificationKindMeta(n.kind);
  const Icon = meta.icon;
  // The list's read carries the Element each one is about (notificationData).
  const text = inboxRowText(n as Notification & { element?: { title: string } | null });
  // The same two actions sit behind the row's "⋯" and a right-click, so the
  // menu is reachable with either hand.
  return (
    <ContextMenu>
    <ContextMenuTrigger asChild>
    <li className={cn(
      'group/row flex items-start gap-0.5 rounded-md pr-1 transition-colors',
      selected ? 'bg-sidebar-accent shadow-[inset_0_0_0_1px_var(--border-subtle)]' : 'hover:bg-sidebar-accent/55 focus-within:bg-sidebar-accent/55',
      actionRequired && !selected && 'bg-[var(--accent-subtle)]/35',
    )}>
      <button type="button" onClick={() => onSelect(n)} aria-current={selected ? 'true' : undefined}
        className="flex min-w-0 flex-1 items-start gap-2.5 rounded-md py-2 pl-2 text-left focus-visible:bg-sidebar-accent">
        <span className="relative mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground" aria-hidden="true">
          {actor ? <WorkerAvatar worker={actor} size={26} /> : <Inbox size={16} />}
          <span className={cn('absolute -bottom-1 -right-1 rounded-full bg-card p-0.5', meta.color)}><Icon size={10} /></span>
        </span>
        {/* What the notification is about leads; who sent it and what kind
            it is follow, small — a list of seven "Status" rows says nothing. */}
        <span className="min-w-0 flex-1">
          {/* What it is about, then what happened and who, then the detail. */}
          <span className="flex items-start gap-2">
            <span className={`min-w-0 flex-1 line-clamp-2 break-words text-[13px] leading-[18px] ${n.is_read ? 'text-muted-foreground' : 'font-medium text-foreground'}`}>{text.subject}</span>
            <time dateTime={n.created_at} title={new Date(n.created_at).toLocaleString(locale)} className="mt-px shrink-0 text-[11px] tabular-nums text-muted-foreground">{relativeTime(n.created_at, locale, t)}</time>
            {!n.is_read && <span aria-label={t('Unread')} className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-default)]" />}
          </span>
          <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
            <span>{t(text.event ?? meta.label)}</span>
            {n.actor_name && !text.event?.includes(n.actor_name) && <> · <span>{n.actor_name}</span></>}
          </span>
          {text.detail && <span className="mt-0.5 line-clamp-2 break-words text-[11px] leading-4 text-muted-foreground">{readableBody(text.detail, t)}</span>}
        </span>
      </button>
      <DropdownMenu>
        <ButtonAppearanceProvider appearance="navigation">
        <DropdownMenuTrigger asChild><Button size="icon-xs" variant="ghost" className="mt-2 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100" aria-label={t('Notification actions')}><MoreHorizontal size={14} /></Button></DropdownMenuTrigger>
        </ButtonAppearanceProvider>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => void onToggleRead(n)}><MenuIcon name={n.is_read ? 'markUnread' : 'markRead'} />{t(n.is_read ? 'Mark as unread' : 'Mark as read')}</DropdownMenuItem>
          <DropdownMenuItem onClick={() => void onArchive(n)}><MenuIcon name="archive" />{t('Archive')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
    </ContextMenuTrigger>
    <ContextMenuContent>
      <ContextMenuItem onSelect={() => void onToggleRead(n)}><MenuIcon name={n.is_read ? 'markUnread' : 'markRead'} />{t(n.is_read ? 'Mark as unread' : 'Mark as read')}</ContextMenuItem>
      <ContextMenuItem onSelect={() => void onArchive(n)}><MenuIcon name="archive" />{t('Archive')}</ContextMenuItem>
    </ContextMenuContent>
    </ContextMenu>
  );
}

/** A request to the Agent in the list: what was asked, and how far it got. */
function RequestRow({ request: r, selected, locale, onSelect }: {
  request: ClayRequest; selected: boolean; locale: string; onSelect: () => void;
}) {
  const { t } = useI18n();
  const waiting = r.state === 'waiting';
  return (
    <li className={cn(
      'rounded-md transition-colors',
      selected ? 'bg-sidebar-accent shadow-[inset_0_0_0_1px_var(--border-subtle)]' : 'hover:bg-sidebar-accent/55 focus-within:bg-sidebar-accent/55',
      waiting && !selected && 'bg-[var(--accent-subtle)]/35',
    )}>
      <button type="button" onClick={onSelect} aria-current={selected ? 'true' : undefined}
        className="flex w-full min-w-0 items-start gap-2.5 rounded-md py-2 pl-2 pr-2 text-left focus-visible:bg-sidebar-accent">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center text-foreground" aria-hidden="true"><Bot size={26} /></span>
        <span className="min-w-0 flex-1">
          <span className="flex items-start gap-2">
            <span className="min-w-0 flex-1 line-clamp-2 break-words text-[13px] leading-[18px] text-foreground">{r.asked}</span>
            <time dateTime={r.updatedAt} title={new Date(r.updatedAt).toLocaleString(locale)} className="mt-px shrink-0 text-[11px] tabular-nums text-muted-foreground">{relativeTime(r.updatedAt, locale, t)}</time>
          </span>
          <span className={cn('mt-0.5 block truncate text-[11px]',
            waiting ? 'font-medium text-[var(--element-status-review-text)]' : r.state === 'failed' ? 'text-[var(--status-danger)]' : 'text-muted-foreground')}>
            {t(REQUEST_STATE[r.state])}
          </span>
        </span>
      </button>
    </li>
  );
}
