'use client';

import { useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type Modifier } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { RAIL_SECTIONS, orderRailKeys, placeKey, sustainmentKey, type RailSection } from '@/Frame/railSections';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { RAIL_ICON, RailAccount } from '@/Frame/RailAccount';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { useSustainments } from '@/hooks/useSustainments';
import { useNotifications } from '@/hooks/useSupabase';
import { useAuthContext } from '@/providers/AuthProvider';
import { useClayWork } from '@/AIP/ai/CopilotProvider';
import { ClayMark, RailPlus } from '@/ui/icons';
import { RailTip } from '@/Frame/RailTip';
import { RailAis } from '@/Frame/RailAis';
import type { Sustainment } from '@/types/database';

// The thin column at the far left. At the top, the places — Inbox, Action,
// Work, Notebook — and the Space's Sustainments, one button each, in the
// order the person drags them into (kept in this browser), with "+" under
// them to open the Sustainment console.
// It is sunk into the window's ground, with no frame of its own, beside the
// one island that holds the sidebar and the screen; picking a place swaps
// what the sidebar lists. Icons only; each is named for the screen reader
// and by the label that shows beside it on hover or focus (RailTip). A line
// parts the places from the Sustainments; each half keeps the order the
// person drags it into. At its foot, Team, Settings and, last, you.

const ICON = RAIL_ICON;
const CELL = 'flex size-10 shrink-0 items-center justify-center rounded-md transition-colors';
const cellTone = (on: boolean) => (on
  ? 'bg-sidebar-accent text-foreground'
  : 'text-muted-foreground hover:bg-sidebar-accent/50 hover:text-foreground');

// The order is kept in this browser. Read through a store so the server's
// markup (the default order) and the first client render agree, and so
// another window's change shows here too.
const ORDER_KEY = 'clayware.rail-order';
const orderListeners = new Set<() => void>();
const subscribeOrder = (fn: () => void) => {
  orderListeners.add(fn);
  window.addEventListener('storage', fn);
  return () => { orderListeners.delete(fn); window.removeEventListener('storage', fn); };
};
const readOrderRaw = (): string | null => {
  try { return window.localStorage.getItem(ORDER_KEY); } catch { return null; }
};
const parseOrder = (raw: string | null): string[] | null => {
  try {
    const v = JSON.parse(raw ?? 'null') as unknown;
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : null;
  } catch { return null; }
};
const writeOrder = (order: string[]) => {
  try { window.localStorage.setItem(ORDER_KEY, JSON.stringify(order)); } catch { return; }
  orderListeners.forEach((l) => l());
};
// The rail drags up and down only.
const alongRail: Modifier = ({ transform }) => ({ ...transform, x: 0 });

export function ModeRail({ active, onSelect, activeView, sustainmentId, onOpenSustainment, onCreateSustainment, onOpenView, onSettings, className = '' }: {
  /** The place the open screen is in; null for one under none of them. */
  active: RailSection | null;
  onSelect: (section: RailSection) => void;
  /** The open screen, to mark Settings or the Profile when one is open. */
  activeView: string;
  /** The Sustainment the open screen shows, when it is one. */
  sustainmentId: string | null;
  onOpenSustainment: (id: string) => void;
  /** Open the Sustainment console on making a new one. */
  onCreateSustainment: () => void;
  /** Open a screen of the person's own (the Profile, Note, My Elements …). */
  onOpenView: (view: string) => void;
  onSettings: () => void;
  className?: string;
}) {
  const { t } = useI18n();
  const { data: sustainments } = useSustainments();
  // Inbox's unread count, the same hook and count the notifications read.
  const { user } = useAuthContext();
  const { unreadCount } = useNotifications(user?.id ?? null);
  // Clay's face on its button is alive: it glances and blinks, and divides
  // over the work while Clay is at it.
  const clay = useClayWork();
  const openId = activeView === 'sustainment' ? sustainmentId : null;

  const savedRaw = useSyncExternalStore(subscribeOrder, readOrderRaw, () => null);
  const saved = useMemo(() => parseOrder(savedRaw), [savedRaw]);
  const places = RAIL_SECTIONS.filter((s) => !s.foot);
  const keys = [...places.map((s) => placeKey(s.id)), ...sustainments.map((s) => sustainmentKey(s.id))];
  const order = orderRailKeys(keys, saved);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    // Enter opens the button; Space picks it up to move with the arrows.
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] } }));
  const placeOrder = order.filter((k) => k.startsWith('place:'));
  const sustainmentOrder = order.filter((k) => k.startsWith('sustainment:'));
  const move = (from: string, to: string) => {
    // A button moves within its own half of the rail.
    if (from.split(':')[0] !== to.split(':')[0]) return;
    const next = arrayMove(order, order.indexOf(from), order.indexOf(to));
    // Keys of another Space's Sustainments stay saved for when it is open.
    const onRail = new Set(order);
    writeOrder([...next, ...(saved ?? []).filter((k) => !onRail.has(k))]);
  };

  const renderItem = (key: string): ReactNode => {
    const place = places.find((s) => placeKey(s.id) === key);
    if (place) {
      const { id, label, icon: Icon } = place;
      const on = active === id;
      const unread = id === 'inbox' && unreadCount > 0;
      const name = unread ? `${t(label)} (${unreadCount})` : t(label);
      return (
        <RailItem key={key} id={key} name={name} on={on} onClick={() => onSelect(id)}>
          {id === 'action' ? <ClayMark size={ICON} alive working={clay.working} cells={clay.cells} /> : <Icon size={ICON} />}
          {unread && <span aria-hidden className="absolute right-2 top-2 size-2 rounded-full bg-primary" />}
        </RailItem>
      );
    }
    const s = sustainments.find((x) => sustainmentKey(x.id) === key);
    if (!s) return null;
    return <RailItem key={key} id={key} name={s.name} on={openId === s.id} onClick={() => onOpenSustainment(s.id)}>
      <SustainmentMark sustainment={s} />
    </RailItem>;
  };

  return (
    <nav aria-label={t('Places')}
      className={`app-sidebar relative z-20 flex w-[48px] shrink-0 flex-col items-center gap-1 overflow-y-clip bg-none py-3 ${className}`}>
      <div className="flex min-h-0 flex-col items-center gap-1 overflow-y-auto overflow-x-hidden">
        <DndContext sensors={sensors} modifiers={[alongRail]} collisionDetection={closestCenter}
          onDragEnd={({ active: a, over }) => { if (over && a.id !== over.id) move(String(a.id), String(over.id)); }}>
          <SortableContext items={placeOrder} strategy={verticalListSortingStrategy}>
            {placeOrder.map(renderItem)}
          </SortableContext>
          <div aria-hidden className="my-1.5 h-px w-6 shrink-0 bg-[var(--border-default)]" />
          <SortableContext items={sustainmentOrder} strategy={verticalListSortingStrategy}>
            {sustainmentOrder.map(renderItem)}
          </SortableContext>
        </DndContext>
        <RailTip label={t('Create Sustainment')}>
          <button type="button" onClick={onCreateSustainment}
            aria-label={t('Create Sustainment')}
            aria-current={activeView === 'sustainment-console' ? 'page' : undefined}
            className={`${CELL} ${cellTone(activeView === 'sustainment-console')}`}>
            <RailPlus size={ICON} />
          </button>
        </RailTip>
        <RailAis onEnterChat={() => onSelect('action')} cell={CELL} cellTone={cellTone} icon={ICON} />
      </div>
      <RailAccount profileOpen={activeView === 'profile'} settingsOpen={activeView === 'settings'}
        onOpenProfile={() => onOpenView('profile')} onSettings={onSettings}>
        {RAIL_SECTIONS.filter((s) => s.foot).map(({ id, label, icon: Icon }) => {
          const on = active === id;
          const name = t(label);
          return (
            <RailTip key={id} label={name}>
              <button type="button" onClick={() => onSelect(id)}
                aria-label={name} aria-current={on ? 'page' : undefined}
                className={`relative ${CELL} ${cellTone(on)}`}>
                <Icon size={ICON} />
              </button>
            </RailTip>
          );
        })}
      </RailAccount>
    </nav>
  );
}

/** One button at the top of the rail, picked up and moved by dragging. */
function RailItem({ id, name, on, onClick, children }: {
  id: string; name: string; on: boolean; onClick: () => void; children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <RailTip label={name}>
      <button ref={setNodeRef} type="button" onClick={onClick} {...attributes} {...listeners}
        aria-label={name} aria-current={on ? 'page' : undefined}
        style={{ transform: CSS.Translate.toString(transform), transition }}
        className={`relative ${CELL} ${cellTone(on)} ${isDragging ? 'z-10 bg-sidebar-accent shadow-[var(--shadow-overlay)]' : ''}`}>
        {children}
      </button>
    </RailTip>
  );
}

function SustainmentMark({ sustainment }: { sustainment: Sustainment }) {
  const initial = Array.from(sustainment.name.trim())[0] ?? '';
  // No icon (or one this build cannot draw): the name's first letter.
  return <ItemIcon icon={sustainment.icon} size={ICON}
    fallback={<span className="text-[13px] font-semibold leading-none">{initial}</span>} />;
}
