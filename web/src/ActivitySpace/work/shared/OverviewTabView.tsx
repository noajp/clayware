'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Plus } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { DetailPage, PageSection, SectionButton } from '@/Function/shared/PageHead';
import { PageActionRow } from '@/Function/shared/PageActionRow';
import { MilestoneList } from '@/Function/widget/widgets/MilestonesWidget';
import { useObjectMilestones } from '@/hooks/milestoneData';
import type { ArtifactSubject } from '@/hooks/artifactLinkData';
import type { ElementWithDetails } from '@/hooks/useSupabase';
import { LinkedNoteEmbed } from '@/ActivitySpace/work/artifacts/notebook/LinkedNoteEmbed';
import { onAddMilestone } from '@/ActivitySpace/work/object/overview/addMilestone';
import { ArtifactsSection } from './ArtifactsSection';

// The Overview tab of a Vision, a Portfolio and an Object: one page read the
// same way on each. The page's own head (its icon, name and description),
// the quiet row of reactions, then the pinned Note, what is related, the
// milestones, whatever the page adds of its own, and last the discussion,
// because it grows. The Properties rail stands beside.

const NO_ELEMENTS: readonly ElementWithDetails[] = [];

export function OverviewTabView({
  head, rail, railHidden, reactions, related, note, milestones, updates, children,
}: {
  /** The page's icon, name and description (a PageHead). */
  head: ReactNode;
  rail?: ReactNode;
  railHidden?: boolean;
  /** The quiet row under the description. */
  reactions: { list: readonly { emoji: string; user_id: string }[]; userId: string | null; onReact: (emoji: string) => void };
  /** Whose related documents and files are listed, and whether this person adds to them. */
  related: { subject: ArtifactSubject; canAdd: boolean };
  /** The Note pinned to the page, shown in place. */
  note?: { id: string; onUnlink?: () => void } | null;
  /** The milestones of these Objects. Given `objectId`, they are its own:
   *  added, renamed and moved here, and the section always shows. Otherwise
   *  they are read across the Objects, and the section shows only with some. */
  milestones?: { ids: string[]; names: Map<string, string>; objectId?: string; elements?: readonly ElementWithDetails[] };
  /** The discussion: last, because it grows. */
  updates?: ReactNode;
  /** What the page adds of its own, after the milestones. */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const ownerId = milestones?.objectId ?? null;
  const { data: readMilestones } = useObjectMilestones(ownerId ? [] : milestones?.ids ?? []);
  const [adding, setAdding] = useState(false);
  // "+ Add" → Milestone in the page's header: open the composer and bring the section into view.
  const milestonesRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ownerId) return;
    return onAddMilestone(ownerId, () => {
      setAdding(true);
      milestonesRef.current?.scrollIntoView({ block: 'nearest' });
    });
  }, [ownerId]);
  const showMilestones = !!milestones && (!!ownerId || readMilestones.length > 0);

  return (
    <DetailPage rail={rail} railHidden={railHidden} head={head}
      actions={<PageActionRow reactions={reactions.list} userId={reactions.userId} onReact={reactions.onReact} filesOf={null} />}>
      {note && <LinkedNoteEmbed noteId={note.id} onUnlink={note.onUnlink} />}
      <ArtifactsSection subject={related.subject} canAdd={related.canAdd} />
      {showMilestones && (
        <div ref={milestonesRef}>
          <PageSection title={t('Milestones')} action={ownerId ? (
            <SectionButton label={t('Add milestone')} onClick={() => setAdding(true)}><Plus size={14} /></SectionButton>
          ) : undefined}>
            <MilestoneList ids={milestones.ids} names={milestones.names} objectId={ownerId} editable={!!ownerId}
              adding={adding} onAddingChange={setAdding} elements={milestones.elements ?? NO_ELEMENTS} />
          </PageSection>
        </div>
      )}
      {children}
      {updates && <PageSection title={t('Updates')}>{updates}</PageSection>}
    </DetailPage>
  );
}
