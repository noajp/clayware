'use client';

import { appDialog } from '@/Function/shared/appDialogStore';
import { formatError } from '@/Function/shared/formatError';

import { useExplorerData } from '@/Function/shared/ExplorerDataContext';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ElementWithDetails, ClaywareObjectWithChildren } from '@/hooks/useSupabase';
import { toggleReaction, updateObject, useWorkers } from '@/hooks/useSupabase';
import { useObjectReactions } from '@/hooks/commentData';
import { useAuthContext } from '@/providers/AuthProvider';
import { Plus } from '@/ui/icons';
import { PageActionRow } from '@/Function/shared/PageActionRow';
import { LinkedNoteEmbed } from '@/ActivitySpace/work/artifacts/notebook/LinkedNoteEmbed';
import { MilestoneList } from '@/Function/widget/widgets/MilestonesWidget';
import { ObjectCommentsPanel } from '../ObjectCommentsPanel';
import { ObjectIcon } from '@/Frame/icons';
import { DetailPage, PageHead, PageSection, SectionButton } from '@/Function/shared/PageHead';
import { ArtifactsSection } from '@/ActivitySpace/work/shared/ArtifactsSection';
import { onAddMilestone } from './addMilestone';
import { ItemIconButton, useItemLook } from '@/Function/shared/itemIcon/IconPicker';
import { useI18n } from '@/Function/i18n/I18nProvider';
import {
  useBoard,
  WidgetSurface,
  WidgetZone,
  OBJECT_OVERVIEW_BOARD,
  type WidgetHost,
  type Zone,
} from '@/Function/widget';
import { usePropertiesRail } from '@/Function/shared/PropertiesToggle';

/** The rail beside; the document column is fixed, as on an Element's page.
 *  Nothing sits under the name, so there is no band. */
const SURFACE_ZONES: Zone[] = ['rail'];

// =============================================================
// Object Overview — read like an Element's page.
//
// The document column is fixed: the Object's icon and name, its
// description, one quiet row (reactions, attaching a file) with the
// attached files right under it, its Milestones, then its Updates — the
// thread people and agents leave on it. The rail beside (Properties,
// Portfolio intent, …) stays a widget board.
// =============================================================

interface OverviewViewProps {
  elements: ElementWithDetails[];
  object: ClaywareObjectWithChildren;
  onRefresh?: () => void;
  onNavigate?: (nav: { objectId?: string | null; portfolioId?: string }) => void;
  /** Switch the active top-level activity — the Portfolio rows use this to
   *  jump out to the Portfolio surface. */
  onViewChange?: (view: string) => void;
}

export function OverviewView({
  elements,
  object,
  onRefresh,
  onNavigate,
  onViewChange,
}: OverviewViewProps) {
  const { t } = useI18n();
  const explorerData = useExplorerData();
  const [look, changeLook] = useItemLook({ icon: object.icon ?? null, color: object.color },
    async (next) => { await updateObject(object.id, next); onRefresh?.(); });

  // The name and description are edited in place by the shared PageHead,
  // which reports a failed save under the title.
  const handleTitleSave = async (name: string) => {
    await updateObject(object.id, { name });
    onRefresh?.();
  };

  const handleDescriptionSave = async (description: string) => {
    await updateObject(object.id, { description: description || null });
    onRefresh?.();
  };

  const board = useBoard('object-overview', OBJECT_OVERVIEW_BOARD, object.id);
  const [railOpen] = usePropertiesRail('object');
  const { user } = useAuthContext();
  const userId = user?.id ?? null;
  const { reactions, refresh: refreshReactions } = useObjectReactions(object.id);
  const reactWith = async (emoji: string) => {
    if (!userId) return;
    try {
      await toggleReaction({ userId, emoji, objectId: object.id });
      await refreshReactions();
    } catch (err) {
      console.error('Failed to react:', err);
    }
  };
  const { data: workers } = useWorkers();
  const [addingMilestone, setAddingMilestone] = useState(false);
  // "+ Add" → Milestone in the page's header: open the composer and bring the section into view.
  const milestonesRef = useRef<HTMLDivElement>(null);
  useEffect(() => onAddMilestone(object.id, () => {
    setAddingMilestone(true);
    milestonesRef.current?.scrollIntoView({ block: 'nearest' });
  }), [object.id]);
  const milestoneIds = useMemo(() => [object.id], [object.id]);
  const milestoneNames = useMemo(() => new Map([[object.id, object.name]]), [object.id, object.name]);

  const host = useMemo<WidgetHost>(
    () => ({
      subject: { kind: 'object', id: object.id },
      elements,
      object,
      explorerData,
      onRefresh,
      onNavigate: nav => onNavigate?.(nav),
      onViewChange,
    }),
    [object, elements, explorerData, onRefresh, onNavigate, onViewChange],
  );

  const linkNote = async (noteId: string | null) => {
    try { await updateObject(object.id, { note_id: noteId }); onRefresh?.(); }
    catch (e) { await appDialog.alert(formatError(e)); }
  };

  return (
    <div className="h-full overflow-y-auto bg-card">
      <WidgetSurface board={board} host={host} zones={SURFACE_ZONES}>
        <DetailPage rail={<WidgetZone zone="rail" />} railHidden={!railOpen} head={
              <PageHead key={object.id}
                icon={<ItemIconButton value={look} onChange={changeLook} defaultIcon={<ObjectIcon size={22} />} />}
                title={object.name} description={object.description ?? ''} canEdit
                titleLabel={t('Object name')} titlePlaceholder={t('Object name')}
                descriptionLabel={t('Description')} descriptionPlaceholder={t('Describe this Object…')}
                onSaveTitle={handleTitleSave} onSaveDescription={handleDescriptionSave} />
        } actions={
              <PageActionRow reactions={reactions} userId={userId} onReact={(e) => void reactWith(e)}
                filesOf={null} />
        }>
          {/* Read as a Portfolio's page is: the pinned Note, what is related,
              the milestones, then the discussion. */}
          {object.note_id && <LinkedNoteEmbed noteId={object.note_id} onUnlink={() => void linkNote(null)} />}
          <ArtifactsSection subject={{ kind: 'object', id: object.id }} canAdd />

              <div ref={milestonesRef}>
              <PageSection title={t('Milestones')} action={
                <SectionButton label={t('Add milestone')} onClick={() => setAddingMilestone(true)}><Plus size={14} /></SectionButton>
              }>
                <MilestoneList ids={milestoneIds} names={milestoneNames} objectId={object.id} editable
                  adding={addingMilestone} onAddingChange={setAddingMilestone} elements={elements} />
              </PageSection>
              </div>

              <PageSection title={t('Updates')}>
                <ObjectCommentsPanel objectId={object.id} objectName={object.name} workers={workers} />
              </PageSection>
        </DetailPage>
      </WidgetSurface>
    </div>
  );
}
