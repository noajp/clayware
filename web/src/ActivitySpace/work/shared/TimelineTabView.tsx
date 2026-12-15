'use client';

import { useMemo } from 'react';
import dynamic from 'next/dynamic';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { appDialog } from '@/Function/shared/appDialogStore';
import { milestoneProgress } from '@/Function/shared/milestoneProgress';
import { createObjectMilestone, useObjectMilestones } from '@/hooks/milestoneData';
import { updateElement } from '@/hooks/elementData';
import { noticeElementSaveFailed, type ClaywareObjectWithChildren, type ElementWithDetails } from '@/hooks/useSupabase';
import { ObjectsGantt } from '@/ActivitySpace/work/portfolio/PortfolioEmbeds';

const GanttView = dynamic(() => import('@/ActivitySpace/work/object/timeline').then((m) => m.GanttView), { ssr: false });

// The Timeline tab of a Portfolio and an Object: what is under it as bars
// over time, filling the tab and scrolling inside. A Portfolio's are its
// Objects (with the dependencies between them); an Object's are its
// Elements. Both show the milestones and open by week, so each bar is long
// enough to read. A bar is moved or stretched to re-date it.

export function TimelineTabView(props:
  | { of: 'objects'; objects: ClaywareObjectWithChildren[]; onChanged: () => void; onOpenObject?: (objectId: string) => void }
  | { of: 'elements'; object: ClaywareObjectWithChildren; elements: ElementWithDetails[]; onChanged: () => void; onOpenElement?: (element: ElementWithDetails) => void },
) {
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {props.of === 'objects'
        ? <ObjectsGantt objects={props.objects} onChanged={props.onChanged} onOpenObject={props.onOpenObject} fill zoom="week" />
        : <ElementsGantt object={props.object} elements={props.elements} onChanged={props.onChanged} onOpenElement={props.onOpenElement} />}
    </div>
  );
}

/** An Object's Elements as bars, with its milestones; a milestone added here is the Object's. */
function ElementsGantt({ object, elements, onChanged, onOpenElement }: {
  object: ClaywareObjectWithChildren;
  elements: ElementWithDetails[];
  onChanged: () => void;
  onOpenElement?: (element: ElementWithDetails) => void;
}) {
  const { t } = useI18n();
  const ids = useMemo(() => [object.id], [object.id]);
  const { data: milestones } = useObjectMilestones(ids);
  if (!elements.length) return <p className="px-8 py-6 text-[13px] text-muted-foreground">{t('No Elements yet.')}</p>;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <GanttView defaultZoom="week" elements={elements} onRefresh={onChanged}
        onElementOpen={onOpenElement}
        onItemUpdate={async (id, u) => {
          try { await updateElement(id, { start_date: u.start_date, due_date: u.due_date }); }
          catch (e) { noticeElementSaveFailed(e); throw e; }
        }}
        milestones={milestones}
        milestoneProgressOf={(m) => milestoneProgress(m, elements)}
        onAddMilestone={async ({ label, date }) => {
          try {
            await createObjectMilestone({ object_id: object.id, label, date });
          } catch (e) {
            void appDialog.alert(e instanceof Error ? e.message : t('The change could not be saved. Try again.'));
            throw e;
          }
        }} />
    </div>
  );
}
