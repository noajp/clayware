'use client';

import { useMemo, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { completionOf } from '@/Function/shared/completion';
import { ProgressBelt } from '@/Function/shared/ProgressBelt';
import { ElementProgressMark, getElementProgress } from '@/Function/shared/ElementProgressMark';
import { ElementIcon } from '@/Function/shared/conceptIcons';
import { requestElementDetail } from '@/Function/shared/element/elementDetailRequest';
import { Flag, GanttChart, Lightbulb, Target } from '@/ui/icons';
import { updateObject, type ClaywareObjectWithChildren, type ElementWithDetails } from '@/hooks/useSupabase';
import type { EmbedHost } from '@/Function/notebook/editor/embedBlocks';
import { objectToGanttBar } from '@/ActivitySpace/work/execution/object/objectGanttBar';
import { addObjectDependency, removeObjectDependency, setObjectDependencyKind, useObjectDependencies } from '@/hooks/objectDependencyData';
import { createObjectMilestone, useObjectMilestones } from '@/hooks/milestoneData';
import { appDialog } from '@/Function/shared/appDialogStore';
import { asDependencyKind, dependencyConflicts, linkWouldLoop } from '@/Function/shared/objectDependencyModel';
import { noticeElementSaveFailed } from '@/hooks/useSupabase';
import { FrameLine } from './StrategyFrameLine';
import { milestoneProgress } from '@/Function/shared/milestoneProgress';
import { FRAME_VIEW, draftFrameSpec } from './frameLineModel';

// The blocks a Portfolio's description can hold: the lines of its frame (a
// hypothesis, a success condition, something decided), how far its work has
// come, its Elements, and its Objects on a Gantt. Each reads the Portfolio's
// own rows, so a block written once stays current.

import type { ZoomLevel } from '@/ActivitySpace/work/execution/object/timeline';

const GanttView = dynamic(() => import('@/ActivitySpace/work/execution/object/timeline').then((m) => m.GanttView), { ssr: false });

function Progress({ elements }: { elements: ElementWithDetails[] }) {
  const { t } = useI18n();
  const c = completionOf(elements);
  return (
    <div className="flex items-center gap-3 rounded-md border border-border/60 px-3 py-2.5">
      <ElementProgressMark size={16} status={c.total > 0 && c.done === c.total ? 'done' : c.done > 0 ? 'in_progress' : 'todo'} progress={c.pct} />
      <ProgressBelt value={c.pct} className="flex-1" />
      <span className="shrink-0 text-[13px] tabular-nums text-foreground">{c.done}/{c.total}</span>
      <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">{t('{pct}% done', { pct: c.pct })}</span>
    </div>
  );
}

function ElementList({ elements, onOpen }: { elements: ElementWithDetails[]; onOpen: (el: ElementWithDetails) => void }) {
  const { t } = useI18n();
  if (!elements.length) return <p className="rounded-md border border-border/60 px-3 py-2.5 text-[13px] text-muted-foreground">{t('No Elements yet.')}</p>;
  return (
    <ul className="divide-y divide-border/50 rounded-md border border-border/60">
      {elements.map((el) => (
        <li key={el.id}>
          <button type="button" onClick={() => onOpen(el)} className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left hover:bg-muted/40">
            <ElementProgressMark size={14} status={el.status} progress={getElementProgress(el)} />
            {el.display_id && <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">{el.display_id}</span>}
            <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{el.title}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A Portfolio's Objects as bars on a timeline, their dependencies drawn
 *  between them and their milestones on their bars — a block in its
 *  description, and its Timeline tab, where
 *  `fill` lets it take the tab's height. A click on a bar opens the Object. */
export function ObjectsGantt({ objects, onChanged, zoom, onOpenObject, fill = false }: {
  objects: ClaywareObjectWithChildren[];
  onChanged: () => void;
  zoom: ZoomLevel;
  onOpenObject?: (objectId: string) => void;
  fill?: boolean;
}) {
  const { t } = useI18n();
  const bars = useMemo(() => objects.map(objectToGanttBar), [objects]);
  const ids = useMemo(() => objects.map((o) => o.id), [objects]);
  const { data: dependencies } = useObjectDependencies(ids);
  const { data: milestones } = useObjectMilestones(ids);
  const milestoneTargets = useMemo(() => objects.map((o) => ({ id: o.id, name: o.name })), [objects]);
  // The Objects' Elements fill their milestones' diamonds, as in the widget.
  const work = useMemo(() => objects.flatMap((o) => o.elements ?? []), [objects]);
  const links = useMemo(() => {
    const byId = new Map(objects.map((o) => [o.id, o]));
    return dependencies.filter((l) => byId.has(l.blocker_object_id) && byId.has(l.blocked_object_id)).map((l) => {
      const kind = asDependencyKind(l.kind);
      const blocker = byId.get(l.blocker_object_id);
      const blocked = byId.get(l.blocked_object_id);
      return {
        id: l.id, from: l.blocker_object_id, to: l.blocked_object_id, kind,
        conflict: dependencyConflicts(kind, { start: blocker?.start_date, due: blocker?.due_date }, { start: blocked?.start_date, due: blocked?.due_date }),
      };
    });
  }, [objects, dependencies]);
  if (!objects.length) return <p className={fill ? 'px-8 py-6 text-[13px] text-muted-foreground' : 'rounded-md border border-border/60 px-3 py-2.5 text-[13px] text-muted-foreground'}>{t('No Objects yet.')}</p>;
  return (
    <div className={fill ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'h-[320px] overflow-hidden rounded-md border border-border/60'}>
      <GanttView defaultZoom={zoom} elements={bars} onRefresh={onChanged}
        onElementOpen={onOpenObject ? (bar) => onOpenObject(bar.id) : undefined}
        onItemUpdate={(id, u) => updateObject(id, { start_date: u.start_date, due_date: u.due_date })}
        links={links}
        milestones={milestones}
        milestoneProgressOf={(m) => milestoneProgress(m, work)}
        // A milestone is an Object's: the form asks which of the Portfolio's.
        milestoneTargets={milestoneTargets}
        onAddMilestone={async ({ label, date, objectId }) => {
          if (!objectId) return;
          try {
            await createObjectMilestone({ object_id: objectId, label, date });
          } catch (e) {
            void appDialog.alert(e instanceof Error ? e.message : t('The change could not be saved. Try again.'));
            throw e;
          }
        }}
        // Dragged from one bar's end onto another: the second waits for the
        // first — unless that would close a loop.
        onLinkCreate={(from, to, kind) => {
          const pairs = dependencies.map((l) => ({ blocker: l.blocker_object_id, blocked: l.blocked_object_id }));
          if (pairs.some((p) => p.blocker === from && p.blocked === to) || linkWouldLoop(pairs, from, to)) return;
          void addObjectDependency(from, to, kind).catch(noticeElementSaveFailed);
        }}
        onLinkKindChange={(link, kind) => { if (link.id) void setObjectDependencyKind(link.id, kind).catch(noticeElementSaveFailed); }}
        onLinkRemove={(link) => { if (link.id) void removeObjectDependency(link.id).catch(noticeElementSaveFailed); }} />
    </div>
  );
}

/** What "/" offers in a Portfolio's description, and how each block draws. */
export function useStrategyEmbeds({ elements, objects, onOpenObject, onChanged, timelineZoom = 'quarter' }: {
  elements: ElementWithDetails[];
  objects: ClaywareObjectWithChildren[];
  onOpenObject?: (objectId: string) => void;
  onChanged: () => void;
  /** The scale its Timeline block opens at: a top Portfolio's by quarter, one under another by month. */
  timelineZoom?: ZoomLevel;
}): EmbedHost {
  const { t } = useI18n();
  return useMemo<EmbedHost>(() => {
    const openElement = (el: ElementWithDetails) => {
      const object = objects.find((o) => o.id === el.object_id);
      requestElementDetail(el.id);
      if (object) onOpenObject?.(object.id);
    };
    const render: EmbedHost['render'] = (spec, block): ReactNode => {
      switch (spec.view) {
        case FRAME_VIEW: return <FrameLine spec={spec} block={block} />;
        case 'progress': return <Progress elements={elements} />;
        case 'elements': return <ElementList elements={elements} onOpen={openElement} />;
        case 'gantt': return <ObjectsGantt objects={objects} onChanged={onChanged} zoom={timelineZoom} onOpenObject={onOpenObject} />;
        default: return <p className="px-3 py-2 text-[12px] text-muted-foreground">{t('This block is not offered here.')}</p>;
      }
    };
    return {
      views: [
        { id: 'frame-assumption', group: 'Frame', label: t('Hypothesis'), hint: t('Something to find out'), keywords: 'hypothesis assumption premise kasetsu', icon: <Lightbulb size={16} />, insert: draftFrameSpec('assumption') },
        { id: 'frame-measure', group: 'Frame', label: t('Success condition'), hint: t('What must be reached'), keywords: 'success condition measure goal kpi', icon: <Target size={16} />, insert: draftFrameSpec('measure') },
        { id: 'frame-decision', group: 'Frame', label: t('Decided'), hint: t('A choice made'), keywords: 'decision decided choice', icon: <Flag size={16} />, insert: draftFrameSpec('decision') },
        { id: 'progress', label: t('Progress'), hint: t('How far its Elements have come'), icon: <ElementProgressMark size={14} status="in_progress" progress={50} muted /> },
        { id: 'elements', label: t('Elements'), hint: t('Every Element under its Objects'), icon: <ElementIcon size={14} /> },
        { id: 'gantt', label: t('Timeline'), hint: t('Its Objects on a timeline'), icon: <GanttChart size={14} /> },
      ],
      render,
      // A frame line stands in the text as a sentence does.
      line: (spec) => spec.view === FRAME_VIEW,
    };
  }, [elements, objects, onOpenObject, onChanged, timelineZoom, t]);
}
