'use client';

import { ActionsButton } from '@/Function/shared/ActionMenus';
import { useVisionActions } from './visionActions';
import { DropdownMenuItem } from '@/ui/dropdown-menu';
import { PageActionRow } from '@/Function/shared/PageActionRow';
import { requestNewDeck } from '@/ActivitySpace/artifacts/slides/newDeckRequest';
import { openInApp } from '@/Function/shared/appNavigation';
import { toggleReaction, useVisionReactions } from '@/hooks/commentData';
import { useAuthContext } from '@/providers/AuthProvider';
import { NavStrategyModeIcon } from '@/Frame/sidebar/NavIcons';
import { useWorkspaceActions } from '@/Frame/WorkspaceActionsContext';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { ItemIconButton, useItemLook } from '@/Function/shared/itemIcon/IconPicker';
import { IslandHeader } from '@/Function/shared/MainIsland';
import { DetailPage, PageHead } from '@/Function/shared/PageHead';
import { useSectionItems } from '@/Function/shared/sectionVisibility';
import { ArtifactsSection } from '../ArtifactsSection';
import { appDialog } from '@/Function/shared/appDialogStore';
import { formatError } from '@/Function/shared/formatError';
import { EmptyState } from '@/Function/shared/EmptyState';
import { updateVision, useMyVisionRoles, useVisions } from '@/hooks/visionData';
import { MenuIcon } from '@/ui/icons/MenuIcon';

/** A Vision's own page: its name and what it aims for, and its Artifacts.
 *  Its Portfolios are listed under its name in the sidebar. */
export function VisionView({ visionId }: {
  /** null = the Space's first Vision. */
  visionId: string | null;
}) {
  const { t } = useI18n();
  const { openCreate } = useWorkspaceActions();
  const { data: visions, loading } = useVisions();
  const vision = visions.find((v) => v.id === visionId) ?? visions[0] ?? null;
  const roles = useMyVisionRoles();
  const role = vision ? roles.get(vision.id) : undefined;
  const canEdit = role === 'owner' || role === 'admin';
  const canWork = canEdit || role === 'member';
  const sectionItems = useSectionItems('vision', [
    { id: 'vision-artifacts', label: t('Artifacts') },
  ]);
  const actions = [...useVisionActions(vision, role), ...sectionItems];
  const userId = useAuthContext().user?.id ?? null;
  const { reactions, refresh: refreshReactions } = useVisionReactions(vision?.id ?? null);
  const reactWith = async (emoji: string) => {
    if (!userId || !vision) return;
    try { await toggleReaction({ userId, emoji, visionId: vision.id }); }
    catch (e) { void appDialog.alert(formatError(e)); }
    finally { void refreshReactions(); }
  };
  const [look, changeLook] = useItemLook(
    { icon: vision?.icon ?? null, color: vision?.color ?? null },
    (next) => (vision ? updateVision(vision.id, next) : Promise.resolve()),
  );

  if (!vision) {
    return loading ? null : (
      <div className="flex h-full flex-col bg-card">
        <IslandHeader crumbs={[{ id: 'vision', label: t('Vision') }]} />
        <EmptyState art="initiative" title="Create your first Vision"
          description="A Vision is what the Space aims to become. Its Portfolios are the ways to get there."
          cta="Create Vision" onCta={() => openCreate('vision')} />
      </div>
    );
  }
  const save = (patch: Parameters<typeof updateVision>[1]) =>
    updateVision(vision.id, patch).catch((e) => void appDialog.alert(formatError(e)));

  return (
    <div className="flex h-full flex-col bg-card">
      <IslandHeader crumbs={[{ id: vision.id, label: vision.name, icon: <ItemIcon icon={vision.icon} fallback={<NavStrategyModeIcon size={14} />} /> }]}
        menu={<ActionsButton items={actions} label={t('Vision actions')} />}
        follow={{ kind: 'vision', id: vision.id }} />
      <div className="flex-1 overflow-auto">
        <DetailPage head={
          <PageHead key={vision.id} icon={<ItemIconButton value={look} onChange={changeLook} canEdit={canEdit} defaultIcon={<NavStrategyModeIcon size={22} />} />} title={vision.name} description={vision.description ?? ''} canEdit={canEdit}
            titleLabel={t('Vision name')} titlePlaceholder={t('Vision name')}
            descriptionLabel={t('Description')} descriptionPlaceholder={t('Describe this Vision…')}
            onSaveTitle={(name) => { if (name.trim() && name !== vision.name) void save({ name: name.trim() }); }}
            onSaveDescription={(description) => void save({ description: description || null })} />
        } actions={
          <PageActionRow reactions={reactions} userId={userId} onReact={(e) => void reactWith(e)} filesOf={null}
            moreItems={
              <DropdownMenuItem onSelect={() => { requestNewDeck(vision.name); openInApp('slides'); }}>
                <MenuIcon name="slide" />
                {t('Slide')}
              </DropdownMenuItem>
            } />
        }>
          <ArtifactsSection subject={{ kind: 'vision', id: vision.id }} canAdd={canWork} />
        </DetailPage>
      </div>
    </div>
  );
}
