'use client';

import { Suspense, useMemo, useState } from 'react';
import { useDroppable } from '@dnd-kit/core';
import {
  SortableContext,
  rectSortingStrategy,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useBoardContext, zoneDroppableId } from './BoardContext';
import { ConfirmDialog } from '@/Function/shared/ConfirmDialog';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { WidgetFrame } from './WidgetFrame';
import { WIDGET_COMPONENTS, WIDGET_REGISTRY, reloadWidgetComponent } from './registry';
import { ZONE_VARIANT, type WidgetComponent, type WidgetInstance, type WidgetParams, type Zone } from './types';

/** Shared so a widget without configuration gets one stable object. */
const EMPTY_PARAMS: WidgetParams = {};

// =============================================================
// WidgetZone — one insertion area on a surface.
//
// A surface places its zones itself, inside its own fixed skeleton (title,
// description, the two-column shell). Widgets are additive: they never own
// the layout. This is the line that keeps every screen from degenerating
// into the same tile dashboard — which is exactly why Object Overview threw
// the previous widget grid out.
//
// The DndContext is NOT here; it wraps the whole surface (see BoardContext)
// so a widget can be dragged from the main column into the rail. A zone is
// one sortable list inside that, plus a droppable of its own so an empty
// zone is still a place a drag can land.
// =============================================================

export function WidgetZone({
  zone,
  columns = 1,
  className = '',
  only,
}: {
  zone: Zone;
  /** Show just these widget types (an Object's page shows canvases only;
   *  what an older board placed here stays stored, unshown). */
  only?: string[];
  /** `main` is two columns on the surfaces that want a dashboard; 1 elsewhere. */
  columns?: 1 | 2;
  className?: string;
}) {
  const { board, arranging } = useBoardContext();
  const { t } = useI18n();
  // A retired widget is no longer a feature: one already placed is not shown.
  const placed = board.layout[zone].filter((w) => !WIDGET_REGISTRY[w.type]?.retired);
  const items = only ? placed.filter((w) => only.includes(w.type)) : placed;

  const { setNodeRef, isOver } = useDroppable({ id: zoneDroppableId(zone), data: { zone } });

  const gapClass = zone === 'rail' ? 'flex flex-col gap-4' : zone === 'band' ? 'flex flex-col gap-2' : 'flex flex-col gap-8';

  // Empty and idle, a zone takes no space at all — the + that fills it lives
  // on the surface. While arranging it becomes a visible drop target, so a
  // widget can be carried into a zone that has nothing in it yet.
  if (items.length === 0 && !arranging) return null;

  return (
    // Every widget in it hiding itself, the zone takes no place on the page
    // either (a page's own spacing would still count it).
    <div ref={setNodeRef} className={`${className} ${arranging ? '' : '[&:not(:has([data-widget]:not(.hidden)))]:hidden'}`}>
      <SortableContext
        items={items.map((w) => w.id)}
        strategy={columns === 2 ? rectSortingStrategy : verticalListSortingStrategy}
      >
        <div className={columns === 2 ? 'grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-8' : gapClass}>
          {items.map((instance) => (
            <SortableWidget
              key={instance.id}
              instance={instance}
              zone={zone}
              columns={columns}
            />
          ))}
        </div>
      </SortableContext>

      {items.length === 0 && (
        <div
          className={`rounded-lg border border-dashed px-3 py-4 text-center text-[11px] transition-colors ${
            isOver
              ? 'border-[var(--accent-default)] text-[var(--accent-default)]'
              : 'border-[var(--border-strong)] text-muted-foreground'
          }`}
        >
          {t('Drop a widget here')}
        </div>
      )}
    </div>
  );
}

// ─── One placed widget ───────────────────────────────────────
function SortableWidget({
  instance,
  zone,
  columns,
}: {
  instance: WidgetInstance;
  zone: Zone;
  columns: 1 | 2;
}) {
  const { board, host, arranging, setArranging } = useBoardContext();
  const { t } = useI18n();
  const def = WIDGET_REGISTRY[instance.type];
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  // Set by Retry after a failure: this instance's own fresh lazy component.
  const [retriedBody, setRetriedBody] = useState<WidgetComponent | null>(null);

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: instance.id,
    data: { zone },
    disabled: !arranging,
  });

  // Normalised on read rather than on write: a board saved by another build
  // can name a dimension this one has dropped, and the definition is the only
  // thing that knows what to fall back to.
  //
  // Memoised because it builds a fresh object — a figure keys its own
  // `useMemo` on the params it was handed, so a new identity every render
  // means recomputing the whole layout on every parent render. Above the
  // guard below, because a hook cannot sit after a return.
  const params = useMemo(
    () => def?.normalizeParams?.(instance.params) ?? EMPTY_PARAMS,
    [def, instance.params],
  );

  // Placed here from an origin this person cannot see. The board is theirs to
  // arrange, so the place is shown and can be moved. The widget is not theirs:
  // nothing about it is shown, and taking it off the board is left to someone
  // who can see it — its author could not find it again otherwise.
  if (instance.hidden) {
    return (
      <div
        ref={setNodeRef}
        style={{ transform: CSS.Transform.toString(transform), transition }}
        {...(arranging ? { ...attributes, ...listeners } : {})}
      >
        <WidgetFrame
          variant={ZONE_VARIANT[zone]}
          title={t('Private widget')}
          arranging={arranging}
          isDragging={isDragging}
          onLongPress={() => setArranging(true)}
        >
          <p className="text-[12px] leading-4 text-muted-foreground">{t('You don’t have access to this widget.')}</p>
        </WidgetFrame>
      </div>
    );
  }

  // A layout can outlive the widget it names (a build that removed one, a
  // board written by another client). `layoutFromRows` drops those on read; this is
  // the belt to that braces.
  if (!def) return null;

  const Body = retriedBody ?? WIDGET_COMPONENTS[instance.type];
  const bodyKey = `${host.subject.kind}:${host.subject.id ?? 'me'}:${String(params.tableId ?? '')}`;
  const size = instance.size ?? def.defaultSize ?? 'half';
  const spanClass = columns === 2 && size === 'full' ? 'lg:col-span-2' : '';

  const remove = () => (def.holdsContents ? setConfirmingRemove(true) : board.removeWidget(instance.id));

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      // A widget with nothing to show hides itself (WidgetFrame); its place
      // goes with it, so the zone's spacing does not leave a gap for it.
      className={`${spanClass} has-[>[data-widget].hidden]:hidden`}
      {...(arranging ? { ...attributes, ...listeners } : {})}
    >
      <WidgetFrame
        variant={ZONE_VARIANT[zone]}
        // A title someone typed is theirs and shown as written; the default
        // is the widget's name, in the viewer's language.
        title={typeof params.title === 'string' && params.title.trim() ? params.title : t(def.label)}
        padded={def.padded ?? true}
        arranging={arranging}
        isDragging={isDragging}
        onLongPress={() => setArranging(true)}
        onRemove={remove}
        onRename={def.renamable && !host.readOnly ? (next) => board.setParams(instance.id, { ...params, title: next }) : undefined}
        // New params or a new subject are a new attempt: a caught error clears on its own.
        resetKey={`${bodyKey}|${JSON.stringify(params)}`}
        onRetry={() => setRetriedBody(() => reloadWidgetComponent(instance.type))}
      >
        <Suspense fallback={<div className="h-16 rounded-md bg-muted/30 animate-pulse" />}>
          <Body
            key={bodyKey}
            host={host}
            instanceId={instance.widgetId ?? instance.id}
            params={params}
            setParams={(next) => board.setParams(instance.id, next)}
          />
        </Suspense>
      </WidgetFrame>
      <ConfirmDialog
        open={confirmingRemove}
        title={t('Remove {name}?', { name: t(def.label) })}
        description={t('This deletes the widget and what it holds for everyone who can see it.')}
        confirmLabel={t('Remove')}
        onConfirm={() => { setConfirmingRemove(false); board.removeWidget(instance.id); }}
        onCancel={() => setConfirmingRemove(false)}
      />
    </div>
  );
}
