'use client';

import { useEffect, useMemo, useRef, type ComponentType, type ReactNode } from 'react';
import { DndContext, PointerSensor, useSensor, useSensors, closestCenter } from '@dnd-kit/core';
import { SortableContext, useSortable, horizontalListSortingStrategy, arrayMove } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { AppTab } from '@/Frame/appTab';
import type { ScreenSnapshot } from '@/Frame/historyState';
import { constrainTabDrag } from '@/Frame/tabDrag';
import { threadName } from '@/ActivitySpace/action/chat/chatModel';
import { MessageIcon } from '@/Function/shared/conceptIcons';
import { useChatThreads } from '@/hooks/chatData';
import { useCurrentUserId } from '@/providers/authContext';
import { VIEW_REGISTRY, type ViewId } from '@/Frame/viewRegistry';
import { NavVisionIcon } from '@/Frame/sidebar/NavIcons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { useExplorerData } from '@/Function/shared/ExplorerDataContext';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { useOrgUnits } from '@/hooks/orgUnitData';
import { usePortfolios } from '@/hooks/portfolioData';
import { useDataTables } from '@/hooks/tableData';
import { useNoteHeader } from '@/hooks/useNotesDb';
import { useObjectById } from '@/hooks/useObjectArchive';
import { useSustainments } from '@/hooks/useSustainments';
import { useVisions } from '@/hooks/visionData';
import { ChevronLeft, ChevronRight, PanelLeft, Plus, X } from '@/ui/icons';
import { ClayChat } from '@/ui/icons/railMarks';

// The strip over the island: the sidebar's toggle, back and forward, the
// open tabs and "+"; at its right end what the page hands in (the Shelf). A control with nowhere to go dims rather than
// leaving, so nothing beside it shifts. On a phone the browser's own arrows
// do for history, and the tabs keep the room.

/** A button of the strip, and of what stands at its right end. */
export const STRIP_BUTTON = 'relative flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground disabled:pointer-events-none disabled:opacity-40';

export function TabStrip({ sidebar, history, tabs, activeTabId, onSelect, onClose, onNew, onReorder, children }: {
  /** `onToggle` is absent where the screen has no sidebar. */
  sidebar: { visible: boolean; onToggle?: () => void };
  history: { canGoBack: boolean; canGoForward: boolean; onBack: () => void; onForward: () => void };
  tabs: AppTab[];
  activeTabId: string;
  onSelect: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onNew: () => void;
  onReorder: (tabIds: string[]) => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));
  const sidebarLabel = t(sidebar.visible ? 'Hide sidebar' : 'Show sidebar');
  return (
    <div className="tab-strip flex h-9 shrink-0 select-none items-center gap-0.5 pb-1">
      <button type="button" className={STRIP_BUTTON} onClick={sidebar.onToggle} disabled={!sidebar.onToggle}
        aria-pressed={sidebar.visible} title={`${sidebarLabel} (⌘\\)`} aria-label={sidebarLabel}>
        <PanelLeft size={16} />
      </button>
      <div className="flex items-center gap-0.5 max-md:hidden">
        <button type="button" className={STRIP_BUTTON} onClick={history.onBack} disabled={!history.canGoBack} title={`${t('Go back')} (⌘[)`} aria-label={t('Go back')}>
          <ChevronLeft size={16} />
        </button>
        <button type="button" className={STRIP_BUTTON} onClick={history.onForward} disabled={!history.canGoForward} title={`${t('Go forward')} (⌘])`} aria-label={t('Go forward')}>
          <ChevronRight size={16} />
        </button>
      </div>
      {/* One row that shrinks to a least width and then scrolls. */}
      <nav aria-label={t('Tabs')} className="no-scrollbar mx-1 min-w-0 overflow-x-auto">
        <DndContext sensors={sensors} modifiers={[constrainTabDrag]} collisionDetection={closestCenter}
          onDragEnd={({ active: moved, over }) => {
            const ids = tabs.map((tab) => tab.id);
            const from = ids.indexOf(String(moved.id));
            const to = over ? ids.indexOf(String(over.id)) : -1;
            if (from >= 0 && to >= 0 && from !== to) onReorder(arrayMove(ids, from, to));
          }}>
          <SortableContext items={tabs.map((tab) => tab.id)} strategy={horizontalListSortingStrategy}>
            <div className="flex items-center gap-1">
              {tabs.map((tab) => (
                <StripTab key={tab.id} tab={tab} active={tab.id === activeTabId}
                  onSelect={() => onSelect(tab.id)} onClose={tabs.length > 1 ? () => onClose(tab.id) : undefined} />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      </nav>
      <button type="button" className={STRIP_BUTTON} onClick={onNew} title={t('New tab')} aria-label={t('New tab')}>
        <Plus size={16} />
      </button>
      <div className="min-w-0 flex-1" />
      {children}
    </div>
  );
}

function StripTab({ tab, active, onSelect, onClose }: { tab: AppTab; active: boolean; onSelect: () => void; /** Absent for the only tab. */ onClose?: () => void }) {
  const { t } = useI18n();
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: tab.id });
  const node = useRef<HTMLDivElement | null>(null);
  // The tab being looked at stays in view when the row scrolls.
  useEffect(() => { if (active) node.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [active]);
  return (
    <div ref={(el) => { node.current = el; setNodeRef(el); }} {...listeners}
      // The middle button closes, as in a browser.
      onAuxClick={(e) => { if (e.button === 1 && onClose) { e.preventDefault(); onClose(); } }}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`group/tab relative flex h-7 w-[200px] min-w-[96px] shrink items-center rounded-md transition-colors ${
        active ? 'bg-sidebar-accent text-foreground ring-1 ring-inset ring-[var(--border-default)]' : 'text-muted-foreground hover:bg-[var(--surface-strong)]/60 hover:text-foreground'
      } ${isDragging ? 'z-10 opacity-70' : ''}`}>
      <button type="button" onClick={onSelect} aria-current={active ? 'page' : undefined}
        className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pl-2.5 pr-2 text-left text-[13px]">
        <ScreenFace screen={{ view: tab.activeView, navigation: tab.navigation }} />
      </button>
      {onClose && (
        <button type="button" aria-label={t('Close tab')} title={t('Close tab')} onPointerDown={(e) => e.stopPropagation()} onClick={onClose}
          className={`mr-1 flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-[var(--surface-strong)] hover:text-foreground focus-visible:opacity-100 ${active ? '' : 'opacity-0 group-hover/tab:opacity-100'}`}>
          <X size={12} />
        </button>
      )}
    </div>
  );
}

// ── What a screen is called ────────────────────────────────────────────
// The name and icon of the thing it shows, read from what the app already
// holds; the view's own until the name is known.

type ViewIcon = ComponentType<{ size?: number }>;

function Face({ view, name, icon, color, mark: Mark }: { view: string; name?: string | null; icon?: string | null; color?: string | null; mark?: ViewIcon }) {
  const { t } = useI18n();
  const meta = VIEW_REGISTRY[view as ViewId] as { label: string; icon?: ViewIcon } | undefined;
  const Icon = Mark ?? meta?.icon;
  const label = name || t(meta?.label ?? view);
  return (
    <>
      <span className="flex size-4 shrink-0 items-center justify-center">
        <ItemIcon icon={icon} color={color} size={14} fallback={Icon ? <Icon size={14} /> : null} />
      </span>
      <span className="min-w-0 flex-1 truncate" title={label}>{label}</span>
    </>
  );
}

function ScreenFace({ screen }: { screen: ScreenSnapshot }) {
  const { view, navigation: n } = screen;
  if (view === 'element' && n.elementId) return <ElementFace id={n.elementId} objectId={n.objectId} />;
  if (view === 'objects' && n.objectId) return <ObjectFace id={n.objectId} />;
  if (view === 'portfolio' && n.portfolioId) return <PortfolioFace id={n.portfolioId} />;
  if (view === 'ai' && n.chatThreadId) return <ChatFace id={n.chatThreadId} />;
  if (view === 'ai') return <Face view="ai" name="Agent" mark={ClayChat} />;
  if (view === 'vision') return <VisionFace id={n.visionId ?? null} />;
  if (view === 'note' && n.noteId) return <NoteFace id={n.noteId} />;
  if (view === 'tables' && n.tableId) return <TableFace id={n.tableId} />;
  if (view === 'team' && n.unitId) return <UnitFace id={n.unitId} />;
  if (view === 'sustainment' && n.sustainmentId) return <SustainmentFace id={n.sustainmentId} />;
  return <Face view={view} />;
}

function ChatFace({ id }: { id: string }) {
  const me = useCurrentUserId();
  const thread = useChatThreads().threads.find((x) => x.id === id);
  return <Face view="ai" name={thread && threadName(thread, me)} mark={MessageIcon} />;
}

function ObjectFace({ id }: { id: string }) {
  const { objects } = useExplorerData();
  const listed = objects.find((o) => o.id === id) ?? null;
  const read = useObjectById(listed ? null : id);
  const object = listed ?? read.object;
  return <Face view="objects" name={object?.name} icon={object?.icon} color={object?.color} />;
}

function ElementFace({ id, objectId }: { id: string; objectId: string | null }) {
  const { objects, rootElements } = useExplorerData();
  const listed = useMemo(() => [...objects.flatMap((o) => o.elements ?? []), ...rootElements].find((e) => e.id === id) ?? null, [objects, rootElements, id]);
  const read = useObjectById(listed ? null : objectId);
  const element = listed ?? read.object?.elements?.find((e) => e.id === id);
  return <Face view="element" name={element?.title} />;
}

function PortfolioFace({ id }: { id: string }) {
  const portfolio = usePortfolios().data.find((p) => p.id === id);
  return <Face view="portfolio" name={portfolio?.name} icon={portfolio?.icon} color={portfolio?.color} />;
}

function VisionFace({ id }: { id: string | null }) {
  const { data } = useVisions();
  return <Face view="vision" name={(data.find((v) => v.id === id) ?? data[0])?.name} mark={NavVisionIcon} />;
}

function NoteFace({ id }: { id: string }) {
  return <Face view="note" name={useNoteHeader(id).data?.name} />;
}

function TableFace({ id }: { id: string }) {
  return <Face view="tables" name={useDataTables().data.find((x) => x.id === id)?.name} />;
}

function UnitFace({ id }: { id: string }) {
  return <Face view="team" name={useOrgUnits().units.find((u) => u.id === id)?.name} />;
}

function SustainmentFace({ id }: { id: string }) {
  const sustainment = useSustainments().data.find((s) => s.id === id);
  return <Face view="sustainment" name={sustainment?.name} icon={sustainment?.icon} />;
}
