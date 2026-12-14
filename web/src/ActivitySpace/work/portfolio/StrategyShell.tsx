'use client';

import { IslandHeader } from '@/Function/shared/MainIsland';
import { ViewTabs } from '@/Function/shared/ViewTabs';
import { BoardOrientationToggle, useBoardOrientation } from '@/Function/shared/boardOrientation';
import { useVisions } from '@/hooks/visionData';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from '@/ui/icons';
import { LinkedNoteEmbed } from '@/ActivitySpace/work/artifacts/notebook/LinkedNoteEmbed';
import { EmbedHostContext } from '@/Function/notebook/editor/embedBlocks';
import { ObjectsGantt, useStrategyEmbeds } from './StrategyEmbeds';
import { UnplacedFrameLines } from './StrategyFrameLine';
import { PageActionRow } from '@/Function/shared/PageActionRow';
import { NavStrategyIcon } from '@/Frame/sidebar/NavIcons';
import { DetailPage, PageHead, PageSection } from '@/Function/shared/PageHead';
import { ItemIconButton, useItemLook } from '@/Function/shared/itemIcon/IconPicker';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { InitiativeActionsButton } from './InitiativeMenu';
import { usePortfolioAccess } from './usePortfolioAccess';
import { Button } from '@/ui/button';
import { AddMenu } from '@/Function/shared/AddMenu';
import { QuickCreatePopup } from '@/Function/shared/QuickCreatePopup';
import { useEscapeLayer } from '@/Function/shared/keyboard';
import { ConfirmDialog } from '@/Function/shared/ConfirmDialog';
import {
  addStrategyChild,
  createObject,
  createStrategy,
  fetchAllWorkers,
  removeStrategyChild,
  linkObjectToStrategy,
  unlinkObjectFromStrategy,
  updateStrategy,
  toggleReaction,
  useStrategyReactions,
  deleteStrategy,
  useObjects,
  useStrategies,
  type ClaywareObjectWithChildren,
  type StrategyWithObjects,
  type Worker,
} from '@/hooks/useSupabase';
import type { StrategyDelegation } from '@/types/database';
import { setStrategyDefinition } from '@/hooks/definitionData';
import { ObjectIcon } from '@/Frame/icons';
import { InitiativeIntentProvider } from '@/ActivitySpace/work/portfolio/InitiativeIntent';
import { StrategyCommentsPanel } from '@/ActivitySpace/work/portfolio/StrategyCommentsPanel';
import { StrategyConversation } from './StrategyConversation';
import { requestPlan } from './mission/plannerRequest';
import { useQueryClient } from '@tanstack/react-query';
import { InitiativeCodeChanges } from '@/ActivitySpace/work/element/codeChanges/InitiativeCodeChanges';
import { InitiativeMission } from './mission/InitiativeMission';
import { useAuthContext } from '@/providers/AuthProvider';
import { useMySpaceIds } from '@/Function/space/mySpaces';
import { objectInSpace } from '@/Function/space/objectInSpace';
import {
  useBoard,
  WidgetSurface,
  WidgetZone,
  WidgetActionSlotProvider,
  INITIATIVE_BOARD,
  type BoardLayout,
  type WidgetHost,
  type Zone,
} from '@/Function/widget';
import { AddRelatedMenuItems, ArtifactsSection } from '@/ActivitySpace/work/shared/ArtifactsSection';
import { ObjectTable } from '@/ActivitySpace/work/vision/lists/ActivityListViews';
import { EmptyState } from '@/Function/shared/EmptyState';
import { PropertiesToggle, usePropertiesRail } from '@/Function/shared/PropertiesToggle';
import { useSpaceTypes } from '@/hooks/useSpaceTypes';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { descendantObjects } from './initiativeTree';
import { AddPanel } from '@/ActivitySpace/work/shared/AddPanel';
import { ArtifactsPill, PortfoliosPill } from '@/ActivitySpace/work/shared/createPills';
import { QuickCreatePick } from '@/Function/shared/QuickCreatePick';
import { addToNew, placeNewObject } from '@/hooks/newWork';
import { placeArtifacts } from '@/hooks/artifactLinkData';
import { useOptimisticMembers } from './optimisticMembers';
import { QuickAddObjectPopup, type NewObjectInput } from '@/ActivitySpace/work/object/QuickAddObjectPopup';
import { useModelKeyCheck } from '@/Function/team/useModelKeyCheck';

/** The Overview's board: a band under the name, the document column, and
 *  the island beside it. */
const BOARD_ZONES: Zone[] = ['band', 'main', 'rail'];

/** A Portfolio's views: what it is, and how its work — its own and its
 *  descendants' — is going. */
type StrategyTab = 'list' | 'overview' | 'chain' | 'timeline';
/** List — the Objects and Portfolios inside it — opens first. */
const STRATEGY_TABS: readonly { id: StrategyTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'list', label: 'List' },
  { id: 'chain', label: 'Board' },
  { id: 'timeline', label: 'Timeline' },
];

/** Each Portfolio remembers its own open tab, like an Object does — a
 *  detour away and back lands where the person left this Portfolio, and
 *  Overview is only a first visit's default. */
const STRATEGY_TAB_PREFIX = 'strategy:activeTab:';
function loadStrategyTab(strategyId: string): StrategyTab {
  if (typeof window === 'undefined') return 'list';
  try {
    const saved = window.localStorage.getItem(`${STRATEGY_TAB_PREFIX}${strategyId}`);
    return STRATEGY_TABS.some((x) => x.id === saved) ? (saved as StrategyTab) : 'list';
  } catch {
    return 'list';
  }
}

/** The Portfolio's widget board. The surface key is the persisted
 *  boards.surface, not a display string: it stays 'campaign'. */
function InitiativeBoard({ surface, defaults, subjectId, host, zones, children }: {
  surface: string;
  defaults: BoardLayout;
  subjectId: string;
  host: WidgetHost;
  zones: Zone[];
  children: React.ReactNode;
}) {
  const board = useBoard(surface, defaults, subjectId);
  // No "Add widget": what a Portfolio shows is written into its description
  // with "/". Widgets already placed keep drawing.
  return <WidgetSurface board={board} host={host} zones={zones} addable={false} className="space-y-5">{children}</WidgetSurface>;
}

// =============================================================
// StrategyShell — a Portfolio's page (code keeps the `strategy` naming —
// table, hooks, view id), in tabs: Overview (title, description, files, what
// the work produced, the discussion, and the Properties island), Portfolios
// and Objects (the ones inside it — each a tab only while there are some),
// Board (the work of this Portfolio and every Portfolio
// under it, in columns by where it stands, each card naming the Portfolio it
// came by, and the Planner's draft in the first), and Timeline (its Objects as
// bars over time). The sidebar lists the Portfolios; there is no list screen.
// =============================================================

export function StrategyShell({
  onOpenVision,
  activeStrategyId,
  onSelectStrategy,
  onOpenObject,
}: {
  /** The path's Vision crumb opens the Vision's page. */
  onOpenVision: (visionId: string) => void;
  /** Which Portfolio the page shows (navigation.strategyId). */
  activeStrategyId: string;
  /** null leaves it, for its Vision's page. */
  onSelectStrategy: (id: string | null) => void;
  /** Jump to an Object's page. */
  onOpenObject?: (objectId: string) => void;
}) {
  const { t } = useI18n();
  const { data: strategies, loading, refetch: refetchStrategies } = useStrategies();
  const openStrategy = useMemo(
    () => strategies.find((s) => s.id === activeStrategyId) ?? null,
    [strategies, activeStrategyId],
  );
  if (!openStrategy) {
    return loading ? null : (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-card text-[13px] text-muted-foreground" role="status">
        <p>{t('This Portfolio is no longer available.')}</p>
        <Button variant="ghost" onClick={() => onSelectStrategy(null)}>{t('Back')}</Button>
      </div>
    );
  }
  return (
    <StrategyDetailView
      strategy={openStrategy}
      allStrategies={strategies}
      onBack={() => onSelectStrategy(null)}
      onOpenStrategy={onSelectStrategy}
      onOpenVision={onOpenVision}
      onSaved={() => refetchStrategies()}
      onOpenObject={onOpenObject}
    />
  );
}

function useAllObjects(): { objects: ClaywareObjectWithChildren[]; refetch: () => Promise<void> } {
  const { data: explorer, refetch } = useObjects();

  const objects = explorer.objects;

  return { objects, refetch };
}

// The Objects to choose from — shared between the create dialog and the
// detail view's Object-scope picker.
function useObjectPicker(query: string) {
  const spaceId = useActiveSpaceId();
  const mySpaceIds = useMySpaceIds();
  const { objects: allObjects } = useAllObjects();

  // Only this Space's Objects: a Portfolio bundles work from its own Space.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allObjects.filter((o) => objectInSpace(o, spaceId, mySpaceIds)
      && (!q || o.name.toLowerCase().includes(q)));
  }, [allObjects, mySpaceIds, spaceId, query]);

  return filtered;
}

// =============================================================
// Portfolio detail page — full-width title/description/Object-scope
// editor. Mirrors ElementDetailView's header + seamless title/description
// pattern, but with no Properties rail.
// =============================================================
function StrategyDetailView({
  strategy,
  allStrategies,
  onBack,
  onOpenStrategy,
  onOpenVision,
  onSaved,
  onOpenObject,
}: {
  strategy: StrategyWithObjects;
  /** The path's Vision crumb opens the Vision's page. */
  onOpenVision?: (visionId: string) => void;
  /** Every Portfolio, so this page can list/pick its nested children. */
  allStrategies: StrategyWithObjects[];
  onBack: () => void;
  /** Drill into a nested child Portfolio (stays inside StrategyShell). */
  onOpenStrategy: (id: string) => void;
  onSaved: () => void;
  onOpenObject?: (objectId: string) => void;
}) {
  const { t } = useI18n();
  const objectMembers = useOptimisticMembers(strategy.id, strategy.objectIds);
  const selectedIds = useMemo(() => new Set(objectMembers.ids), [objectMembers.ids]);
  // The card a section's "+" opens, and the create card it leads to.
  const [panel, setPanel] = useState<'objects' | 'portfolios' | null>(null);
  const [creating, setCreating] = useState<'object' | 'portfolio' | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);

  // Esc leaves the page for the root list — one level back. Anything
  // opened on top of the page (a picker's field, the create dialog) takes the
  // key first and the page gets the next one.
  const rootRef = useRef<HTMLDivElement | null>(null);
  useEscapeLayer(true, onBack, rootRef);

  // Re-sync local edit state when switching to a different Portfolio.
  // The database answers "may this user write?" through RLS (its creator, its
  // members and up, who manages it); the UI has to give the same answer
  // before the write, or an edit takes and vanishes on reload (ELE_STR-021).
  const { user } = useAuthContext();
  const userId = user?.id ?? null;
  const portfolioAccess = usePortfolioAccess(strategy.activity_space_id);
  const canEdit = portfolioAccess.canEdit(strategy);
  const canDelete = portfolioAccess.canDelete(strategy);
  const [look, changeLook] = useItemLook({ icon: strategy.icon, color: strategy.color },
    async (next) => { await updateStrategy(strategy.id, next); onSaved(); });
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setSaveError(null);
  }, [strategy.id, strategy.name, strategy.description, strategy.objectIds]);

  // Another Portfolio opens without the cards of the last one.
  const [cardsFor, setCardsFor] = useState(strategy.id);
  if (cardsFor !== strategy.id) { setCardsFor(strategy.id); setPanel(null); setCreating(null); setPanelError(null); }

  // The description as it reads right now, typing included: which lines of
  // the frame it places is asked of this, so a line just placed is not also
  // listed as unplaced until the save lands.
  const [savedDescription, setSavedDescription] = useState(strategy.description ?? '');
  const [liveDescription, setLiveDescription] = useState(savedDescription);
  // The text a save is carrying, until the Portfolio reads back as it.
  // Kept with the Portfolio it belongs to: another Portfolio opened meanwhile
  // is never shown this one's text.
  const [saving, setSaving] = useState<{ id: string; text: string } | null>(null);
  if (saving && (saving.id !== strategy.id || (strategy.description ?? '') === saving.text)) setSaving(null);
  const savingDescription = saving && saving.id === strategy.id ? saving.text : null;
  if ((strategy.description ?? '') !== savedDescription) {
    setSavedDescription(strategy.description ?? '');
    setLiveDescription(strategy.description ?? '');
  }

  const { objectTypes } = useSpaceTypes();
  const { objects: allObjects, refetch: refetchObjects } = useAllObjects();

  // A Portfolio's Elements are the union of its Objects' Elements. That one
  // line is all it takes for every Element-counting widget already in the
  // registry — Milestones, Overdue, Upcoming, Team, the charts — to answer
  // for a Portfolio as well as for an Object.
  const initiativeElements = useMemo(() => {
    const scope = new Set(strategy.objectIds);
    return allObjects.filter((o) => scope.has(o.id)).flatMap((o) => o.elements ?? []);
  }, [allObjects, strategy.objectIds]);

  // What "/" can place in the description: live blocks over this
  // Portfolio's own Objects and Elements.
  const strategyObjects = useMemo(() => {
    const scope = new Set(strategy.objectIds);
    return allObjects.filter((o) => scope.has(o.id));
  }, [allObjects, strategy.objectIds]);
  const embedChanged = useCallback(() => { void refetchObjects(); onSaved(); }, [refetchObjects, onSaved]);
  const embeds = useStrategyEmbeds({ elements: initiativeElements, objects: strategyObjects, onOpenObject, onChanged: embedChanged,
    timelineZoom: strategy.parentIds.length === 0 ? 'quarter' : 'month' });

  // The conversation opens on request; another Portfolio opens without it,
  // on its Overview.
  const [talking, setTalking] = useState(false);
  // The Note pinned to this Portfolio (its Document), as on an Element.
  const linkNote = async (noteId: string | null) => { await updateStrategy(strategy.id, { note_id: noteId }); onSaved(); };
  const [tab, setTab] = useState<StrategyTab>(() => loadStrategyTab(strategy.id));
  // The Properties rail beside the Overview, opened and closed from the tabs' row.
  const [railOpen] = usePropertiesRail('portfolio');
  // The boards' orientation — the one preference every board shares,
  // owned here so the tabs-row toggle turns the mounted board live.
  const [boardOrientation, setBoardOrientation] = useBoardOrientation();
  const [talkingFor, setTalkingFor] = useState(strategy.id);
  // A different Portfolio closes the conversation, but opens on its own
  // remembered tab rather than always Overview.
  if (talkingFor !== strategy.id) { setTalkingFor(strategy.id); setTalking(false); setTab(loadStrategyTab(strategy.id)); }
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try { window.localStorage.setItem(`${STRATEGY_TAB_PREFIX}${strategy.id}`, tab); } catch { /* a full storage keeps the tab for this mount only */ }
  }, [tab, strategy.id]);
  // Opened on the Overview, the conversation is below the description:
  // bring it into view.
  // Only the content scrolls; the header and its tabs stay.
  const talkRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const target = talkRef.current;
    const box = contentRef.current;
    if (!talking || tab !== 'overview' || !target || !box) return;
    const top = target.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 16;
    box.scrollTo({ top, behavior: 'smooth' });
  }, [talking, tab]);
  const host = useMemo<WidgetHost>(
    () => ({
      subject: { kind: 'initiative', id: strategy.id },
      elements: initiativeElements,
      onRefresh: onSaved,
      onNavigate: (nav) => {
        if (nav.objectId) onOpenObject?.(nav.objectId);
      },
    }),
    [strategy.id, initiativeElements, onSaved, onOpenObject],
  );
  const pickable = useObjectPicker('');
  const missionProps = {
    initiativeId: strategy.id,
    initiativeName: strategy.name,
    spaceId: strategy.activity_space_id ?? null,
    objects: allObjects.filter((o) => selectedIds.has(o.id)),
    delegation: strategy.delegation ?? 'manual',
    onDelegationChange: async (delegation: StrategyDelegation) => { await updateStrategy(strategy.id, { delegation }); onSaved(); },
    definitionId: strategy.definition_id ?? null,
    onDefinitionChange: async (id: string | null) => { await setStrategyDefinition(strategy.id, id); onSaved(); },
    onChanged: () => { void refetchObjects(); onSaved(); },
    onOpenObject,
    orientation: boardOrientation,
  };
  // The Execution board spans the subtree: the Objects of every Portfolio
  // under this one join its own, each remembered with the Portfolio that
  // holds it, so one board answers for the whole tree.
  const descendantHolders = useMemo(() => descendantObjects(allStrategies, strategy.id), [allStrategies, strategy.id]);
  const boardObjects = useMemo(
    () => [
      ...allObjects.filter((o) => selectedIds.has(o.id)),
      ...allObjects.filter((o) => descendantHolders.has(o.id) && !selectedIds.has(o.id)),
    ],
    [allObjects, selectedIds, descendantHolders],
  );
  const queryClient = useQueryClient();
  // The conversation hands the breakdown to the Planner, in the work below.
  const planFromConversation = (guidance: string) => {
    setTalking(false);
    // The Planner is on the Execution Chain; the request waits for it there.
    setTab('chain');
    requestPlan(strategy.id, guidance);
  };
  // An answer may have written the Portfolio's purpose, intents or definition.
  const rereadAfterConversation = () => {
    void queryClient.invalidateQueries();
    void refetchObjects();
    onSaved();
  };

  const savedChildIds = useMemo(
    () => allStrategies.filter((s) => s.parentIds.includes(strategy.id)).map((s) => s.id),
    [allStrategies, strategy.id],
  );
  const childMembers = useOptimisticMembers(strategy.id, savedChildIds);
  // This Portfolio + everything above it in the DAG — excluded from the
  // "Add Portfolios" card so a pick can't wire an obvious cycle back up
  // the chain. (The DB only rejects a literal self-reference.)
  const ancestorIds = useMemo(() => {
    const byId = new Map(allStrategies.map((s) => [s.id, s] as const));
    const seen = new Set<string>([strategy.id]);
    const queue = [...strategy.parentIds];
    while (queue.length > 0) {
      const id = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const parent = byId.get(id);
      if (parent) queue.push(...parent.parentIds);
    }
    return seen;
  }, [allStrategies, strategy.id, strategy.parentIds]);
  // The header's path: the Vision, then the Portfolios this one sits inside,
  // from the top down (through the first parent where there are several).
  const { data: visions } = useVisions();
  const vision = visions.find((v) => v.id === strategy.vision_id) ?? null;
  const parentPath = useMemo(() => {
    const byId = new Map(allStrategies.map((s) => [s.id, s] as const));
    const path: StrategyWithObjects[] = [];
    const seen = new Set<string>([strategy.id]);
    let next = strategy.parentIds.find((id) => byId.has(id));
    while (next && !seen.has(next)) {
      seen.add(next);
      const parent = byId.get(next)!;
      path.unshift(parent);
      next = parent.parentIds.find((id) => byId.has(id));
    }
    return path;
  }, [allStrategies, strategy.id, strategy.parentIds]);
  // What the "Add Portfolios" card lists. strategy_children's INSERT policy
  // needs the caller to be able to edit the child as well as the parent, so a
  // colleague's Portfolio — readable Space-wide — is offered only to those
  // who edit it; one already in here is listed whoever owns it.
  const childCandidates = allStrategies.filter((s) => !ancestorIds.has(s.id) && (savedChildIds.includes(s.id)
    || (s.activity_space_id === strategy.activity_space_id && portfolioAccess.canEdit(s))));

  const toggleChild = async (childId: string) => {
    if (!canEdit) return;
    const want = !childMembers.ids.includes(childId);
    setPanelError(null);
    try {
      await childMembers.change(childId, want, () => (want ? addStrategyChild : removeStrategyChild)(strategy.id, childId));
      setSaveError(null);
    } catch (e) {
      console.error('Failed to change Sub Portfolios:', e);
      reportMemberError(t(want ? 'Could not nest that Portfolio' : 'Could not remove that Portfolio'));
    } finally {
      onSaved();
    }
  };
  // Said on the open card, which covers the page's own line; else on the page.
  const reportMemberError = (message: string) => (panel ? setPanelError(message) : setSaveError(message));

  // Reactions on this Portfolio, as an Element has them.
  const { reactions, refresh: refreshReactions } = useStrategyReactions(strategy.id);
  const reactWith = async (emoji: string) => {
    if (!userId) return;
    try {
      await toggleReaction({ userId, emoji, strategyId: strategy.id });
    } catch (e) {
      console.error('Failed to react to Portfolio:', e);
    } finally {
      void refreshReactions();
    }
  };

  // Lead picker options — every Worker in the Space, since a Portfolio's
  // Objects can be several.
  const [workers, setWorkers] = useState<Worker[]>([]);
  const keyMissing = useModelKeyCheck();
  useEffect(() => {
    fetchAllWorkers().then(setWorkers).catch((e) => console.error('Failed to load workers', e));
  }, []);

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const handleDelete = async () => {
    if (!canDelete || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteStrategy(strategy.id);
      onSaved();
      onBack();
    } catch (e) {
      console.error('Failed to delete Portfolio:', e);
      setDeleteError(e instanceof Error ? e.message : t('Could not delete the Portfolio'));
      setDeleting(false);
      setConfirmingDelete(false);
    }
  };

  // PageHead hands over the trimmed, changed name; a failure is shown under
  // the title and the field keeps what was typed.
  const saveName = async (next: string) => {
    if (!canEdit) return;
    await updateStrategy(strategy.id, { name: next });
    setSaveError(null);
    onSaved();
  };

  const saveDescription = async (description: string) => {
    const trimmed = description.trim() || null;
    if (trimmed === (strategy.description ?? null) || !canEdit) return;
    // What is being saved is what the editor is given back at once: handed
    // the old text until the save returned, it would start over from it and
    // take down whatever was open inside it.
    setSaving({ id: strategy.id, text: trimmed ?? '' });
    try {
      await updateStrategy(strategy.id, { description: trimmed });
      setSaveError(null);
      onSaved();
    } catch (e) {
      setSaving(null);
      console.error('Failed to save Portfolio description:', e);
      setSaveError(t('Could not save the description'));
    }
  };

  const toggleObject = async (id: string) => {
    if (!canEdit) return;
    const want = !selectedIds.has(id);
    setPanelError(null);
    try {
      await objectMembers.change(id, want, () => (want ? linkObjectToStrategy : unlinkObjectFromStrategy)(strategy.id, id));
      setSaveError(null);
      onSaved();
    } catch (e) {
      console.error('Failed to update Portfolio Objects:', e);
      reportMemberError(t('Could not change the Objects'));
    }
  };

  const openPanel = (which: 'objects' | 'portfolios') => { setPanelError(null); setPanel(which); };
  // The other Portfolios that hold each Object, named on its row.
  const otherHolders = (objectId: string) => {
    const names = allStrategies.filter((s) => s.id !== strategy.id && s.objectIds.includes(objectId)).map((s) => s.name);
    return names.length === 0 ? undefined : names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`;
  };

  const createObjectHere = async (input: NewObjectInput) => {
    const created = await createObject({
      name: input.name, description: input.description ?? null, type: input.type ?? null,
      lead_id: input.leadWorkerId ?? null, due_date: input.dueDate ?? null,
      activity_space_id: strategy.activity_space_id,
    });
    await placeNewObject(created.id, input);
    void refetchObjects();
    onSaved();
  };

  // The Portfolios inside this one, and the Objects that carry it: each
  // a tab of its own, shown while there is something in it.
  // The Portfolios inside this one — every level under it, drawn as their
  // tree — and the Objects that carry it, in the tables a Vision's lists use.
  const insidePortfolios = (() => {
    const out: StrategyWithObjects[] = [];
    const seen = new Set<string>([strategy.id]);
    let level = [strategy.id];
    while (level.length) {
      const next = allStrategies.filter((s) => !seen.has(s.id) && s.parentIds.some((p) => level.includes(p)));
      for (const s of next) seen.add(s.id);
      out.push(...next);
      level = next.map((s) => s.id);
    }
    return out;
  })();
  const insideObjects = allObjects.filter((o) => selectedIds.has(o.id));
  // One list, as an Object's Elements are: the Objects that carry this
  // Portfolio, then a band for each Portfolio inside it with its Objects.
  const listGroups = [
    ...(insideObjects.length ? [{ id: strategy.id, name: strategy.name, icon: <ItemIcon icon={strategy.icon} color={strategy.color} size={16} fallback={<NavStrategyIcon size={16} />} />, objects: insideObjects }] : []),
    ...insidePortfolios.map((p) => ({
      id: p.id, name: p.name,
      icon: <ItemIcon icon={p.icon} color={p.color} size={16} fallback={<NavStrategyIcon size={16} />} />,
      objects: allObjects.filter((o) => p.objectIds.includes(o.id)),
    })),
  ];
  const tabs = STRATEGY_TABS;
  const shownTab: StrategyTab = tab;

  return (
    <>
    {panel === 'objects' && (
      <AddPanel title={t('Add Objects')} searchLabel={t('Search Objects…')} emptyLabel={t('No Objects match.')} create={{ label: t('New Object'), onCreate: () => { setPanel(null); setCreating('object'); } }}
        items={pickable.map((o) => ({ id: o.id, name: o.name, meta: otherHolders(o.id),
          icon: <ItemIcon icon={o.icon} color={o.color} size={16} fallback={<ObjectIcon size={16} />} /> }))}
        selectedIds={selectedIds} error={panelError} onToggle={(id) => void toggleObject(id)}
        onClose={() => setPanel(null)} />
    )}
    {panel === 'portfolios' && (
      <AddPanel title={t('Add Portfolios')} searchLabel={t('Search Portfolios…')} emptyLabel={t('No Portfolios match.')} create={{ label: t('New Portfolio'), onCreate: () => { setPanel(null); setCreating('portfolio'); } }}
        items={childCandidates.map((p) => ({ id: p.id, name: p.name,
          meta: p.objectIds.length === 0 ? undefined : p.objectIds.length === 1 ? t('1 Object') : t('{n} Objects', { n: p.objectIds.length }),
          icon: <ItemIcon icon={p.icon} size={16} fallback={<NavStrategyIcon size={16} />} /> }))}
        selectedIds={new Set(childMembers.ids)} error={panelError} onToggle={(id) => void toggleChild(id)}
        onClose={() => setPanel(null)} />
    )}
    {creating === 'portfolio' && (
      <StrategyCreateDialog parent={strategy} onClose={() => setCreating(null)} onCreated={() => { setCreating(null); onSaved(); }} />
    )}
    <QuickAddObjectPopup open={creating === 'object'} onClose={() => setCreating(null)} contextLabel={strategy.name}
      defaultPortfolioId={strategy.id} workers={workers} keyMissing={keyMissing} types={objectTypes} onSubmit={createObjectHere} />
    <ConfirmDialog
      open={confirmingDelete}
      title={t('Delete "{name}"?', { name: strategy.name })}
      description={t("Its Intents, comments, and nesting links are deleted. Linked Objects stay. This can't be undone.")}
      busy={deleting}
      onConfirm={() => { void handleDelete(); }}
      onCancel={() => setConfirmingDelete(false)}
    />
    <WidgetActionSlotProvider>
    <div ref={rootRef} className="flex-1 flex flex-col overflow-hidden bg-card h-full">
      {/* The path from the top: the Vision it belongs to, the Portfolios it
          sits inside, then this one — with its "⋯" and follow star. */}
      <IslandHeader crumbs={[
        ...(vision ? [{ id: vision.id, label: vision.name, onClick: onOpenVision ? () => onOpenVision(vision.id) : onBack }] : [{ id: 'portfolio', label: t('Portfolio'), onClick: onBack }]),
        ...parentPath.map((p) => ({ id: p.id, label: p.name, onClick: () => onOpenStrategy(p.id) })),
        { id: strategy.id, label: strategy.name },
      ]}
        menu={<InitiativeActionsButton initiative={strategy} onDelete={() => { if (!deleting) setConfirmingDelete(true); }} />}
        follow={{ kind: 'strategy', id: strategy.id }}
        after={!canEdit && (
          // Said once, where the eye lands first. The Portfolio's own
          // structure — name, description, Objects, nested Portfolios —
          // is locked to match. The board's intent sections keep their own
          // policy and report their own failures (ELE_STR-025).
          <span className="ml-1 px-1.5 py-0.5 text-[11px] text-muted-foreground" title={t("Only the Portfolio's owner can edit it")}>
            {t('Read-only')}
          </span>
        )}
        actions={
          <>
            {(deleteError || saveError) && (
              <span role="alert" className="truncate text-[12px] font-medium text-[var(--status-danger)]">
                {deleteError ?? t('{error} — change reverted', { error: saveError ?? '' })}
              </span>
            )}
            {canEdit && (
              <AddMenu items={[
                { id: 'portfolio', label: t('Portfolio'), icon: <NavStrategyIcon size={14} />, onSelect: () => openPanel('portfolios') },
                { id: 'object', label: t('Object'), icon: <ObjectIcon size={14} />, onSelect: () => openPanel('objects') },
              ]} />
            )}
          </>
        } />


      <ViewTabs tabs={tabs} active={shownTab} onSelect={setTab} label={t('Portfolio views')} renameKey="portfolio"
        actions={shownTab === 'chain' ? (
          <BoardOrientationToggle orientation={boardOrientation} onChange={setBoardOrientation} />
        ) : shownTab === 'overview' ? (
          <PropertiesToggle page="portfolio" />
        ) : undefined} />

      <div ref={contentRef} className="flex-1 overflow-auto">
        {/* The Intent read is mounted here, above both tabs, because the
            sections that use it must share one — see InitiativeIntent. */}
        <InitiativeIntentProvider key={strategy.id} initiativeId={strategy.id} initiativeName={strategy.name} createdBy={strategy.created_by}>
        {shownTab === 'list' ? (
          // The Objects that carry it and those of the Portfolios inside it,
          // in one list with a band for each Portfolio.
          <div className="h-full overflow-auto">
            {listGroups.length === 0 ? (
              <EmptyState art="initiative" title="Nothing in this Portfolio yet"
                description="Add a Portfolio or an Object from Add." />
            ) : (
              <ObjectTable objects={insideObjects} groups={listGroups} colStorageKey="portfolio-list"
                onOpenObject={(id) => onOpenObject?.(id)} onChanged={async () => { await refetchObjects(); onSaved(); }} />
            )}
          </div>
        ) : shownTab === 'chain' ? (
          // The chain tab is a bounded column, not a scrolling page: the
          // conversation (when open) and the mission's controls take their
          // height, and the board fills the rest, scrolling inside its
          // columns as the Board app does.
          <div className="flex h-full flex-col px-8 py-6">
            {/* The same conversation as the Overview's, opened in place:
                one mount, one transcript, one composer. */}
            {talking && (
              <div className="mb-6">
                <PageSection title={t('Talk it through')} action={
                  <Button variant="ghost" size="icon-xs" aria-label={t('Close')} className="text-muted-foreground" onClick={() => setTalking(false)}>
                    <X size={14} />
                  </Button>
                }>
                  <StrategyConversation strategyId={strategy.id} spaceId={strategy.activity_space_id ?? null} strategyDefinitionId={strategy.definition_id ?? null}
                    objects={missionProps.objects} onPlan={planFromConversation} onAnswered={rereadAfterConversation} />
                </PageSection>
              </div>
            )}
            <InitiativeMission {...missionProps} objects={boardObjects} via={descendantHolders} />
          </div>
        ) : shownTab === 'timeline' ? (
          // Its Objects — its own and those of the Portfolios under it, as
          // on the Board — as bars over time, their dependencies drawn
          // between them; the timeline fills the tab, opens by week so each
          // bar is long enough to read, and scrolls inside.
          <div className="flex h-full flex-col">
            <ObjectsGantt objects={boardObjects} onChanged={embedChanged} onOpenObject={onOpenObject} fill zoom="week" />
          </div>
        ) : (
        <InitiativeBoard surface="campaign" defaults={INITIATIVE_BOARD} subjectId={strategy.id} host={host} zones={BOARD_ZONES}>
        {/* The island: the Portfolio's properties, and whatever else was placed beside it. */}
        <DetailPage rail={<WidgetZone zone="rail" />} railHidden={!railOpen} head={<>
          <EmbedHostContext.Provider value={embeds}>
            <PageHead key={strategy.id}
              icon={<ItemIconButton value={look} onChange={changeLook} canEdit={canEdit} defaultIcon={<NavStrategyIcon size={22} />} />}
              title={strategy.name} description={savingDescription ?? strategy.description ?? ''} canEdit={canEdit}
              titleLabel={t('Portfolio name')} titlePlaceholder={t('Portfolio name')}
              descriptionLabel={t('Description')} descriptionPlaceholder={t('Describe this Portfolio…')}
              emptyDescription={t('No description yet.')}
              // Band — how it is going, right under the name.
              under={<WidgetZone zone="band" className="mt-1" />}
              onSaveTitle={saveName} onSaveDescription={saveDescription} onDescriptionChange={setLiveDescription} />
          </EmbedHostContext.Provider>
          {/* The frame's lines the description does not place stand after it. */}
          <UnplacedFrameLines description={liveDescription} />
        </>} actions={
          <PageActionRow reactions={reactions} userId={userId} onReact={(e) => void reactWith(e)}
            filesOf={null}
            moreItems={canEdit ? <AddRelatedMenuItems subject={{ kind: 'strategy', id: strategy.id }} /> : undefined} />
        }>
          {strategy.note_id && <LinkedNoteEmbed noteId={strategy.note_id} onUnlink={canEdit ? () => void linkNote(null) : undefined} />}


          {/* Talking it through is called up, not a tab: it opens here when
              asked for, and hands its breakdown to the work below. */}
          {talking && (
            <div ref={talkRef}>
            <PageSection title={t('Talk it through')} action={
              <Button variant="ghost" size="icon-xs" aria-label={t('Close')} className="text-muted-foreground" onClick={() => setTalking(false)}>
                <X size={14} />
              </Button>
            }>
              <StrategyConversation strategyId={strategy.id} spaceId={strategy.activity_space_id ?? null} strategyDefinitionId={strategy.definition_id ?? null}
                objects={missionProps.objects} onPlan={planFromConversation} onAnswered={rereadAfterConversation} />
            </PageSection>
            </div>
          )}

          {/* The document, read top to bottom: what the work produced, then
              the discussion. Its Portfolios and Objects have tabs of their own;
              the work as it runs is on the Board. */}

              {/* What the work under these Objects has shipped as code, read
                  against this Portfolio's intent. */}
              <InitiativeCodeChanges objects={allObjects.filter((o) => selectedIds.has(o.id))} />
              <ArtifactsSection subject={{ kind: 'strategy', id: strategy.id }} canAdd={canEdit} />
              <WidgetZone zone="main" columns={1} />
              {/* The discussion — last, because it grows. */}
              <PageSection title={t('Updates')}>
                <StrategyCommentsPanel
                  strategyId={strategy.id}
                  strategyName={strategy.name}
                  strategyOwnerId={strategy.created_by}
                  workers={workers}
                />
              </PageSection>
        </DetailPage>
        </InitiativeBoard>
        )}
        </InitiativeIntentProvider>
      </div>
    </div>
    </WidgetActionSlotProvider>
    </>
  );
}

// =============================================================
// Create dialog — the only remaining modal (there's no Portfolio yet to
// push into a detail page for).
// =============================================================
export function StrategyCreateDialog({
  visionId,
  parent,
  onClose,
  onCreated,
}: {
  /** The Vision it is made in; left out, the parent's, else the Space's first. */
  visionId?: string;
  /** The Portfolio it is made inside. */
  parent?: StrategyWithObjects;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const { t } = useI18n();
  const { data: visions } = useVisions();
  const { data: portfolios } = useStrategies();
  const vision = visions.find((v) => v.id === (visionId ?? parent?.vision_id)) ?? (parent ? undefined : visions[0]);
  const [objectIds, setObjectIds] = useState<Set<string>>(new Set());
  const [portfolioIds, setPortfolioIds] = useState<Set<string>>(new Set());
  const [artifactKeys, setArtifactKeys] = useState<Set<string>>(new Set());
  const pickable = useObjectPicker('');
  // The Portfolio it goes in, and those that one is in, cannot also go in it.
  const above = useMemo(() => {
    const byId = new Map(portfolios.map((p) => [p.id, p]));
    const seen = new Set<string>();
    const walk = (id: string) => { if (!seen.has(id)) { seen.add(id); byId.get(id)?.parentIds.forEach(walk); } };
    if (parent) walk(parent.id);
    return seen;
  }, [portfolios, parent]);

  // The same card Objects and Elements use: name, description, and a pill for
  // each thing a Portfolio holds. All of it can be left for later — the page
  // adds the same things.
  return (
    <QuickCreatePopup
      open
      icon={<NavStrategyIcon size={12} />}
      contextLabel={parent ? parent.name : t('New Portfolio')}
      ariaLabel={t('Quick add Portfolio')}
      namePlaceholder={t('Portfolio name…')}
      onClose={onClose}
      onSubmit={async ({ name, description }) => {
        const created = await createStrategy({
          name, description,
          ...(vision ? { vision_id: vision.id } : {}),
          ...(parent ? { activity_space_id: parent.activity_space_id } : {}),
        }, [...objectIds]);
        await addToNew(
          ...(parent ? [addStrategyChild(parent.id, created.id)] : []),
          ...[...portfolioIds].map((id) => addStrategyChild(created.id, id)),
          placeArtifacts({ kind: 'strategy', id: created.id }, [...artifactKeys]),
        );
        onCreated(created.id);
      }}
    >
      <QuickCreatePick icon={<ObjectIcon size={12} />} label={t('Objects')} countLabel={(n) => t('{n} Objects', { n })}
        searchLabel={t('Search Objects…')} emptyLabel={t('No Objects match.')}
        choices={pickable.map((o) => ({ id: o.id, name: o.name, icon: <ItemIcon icon={o.icon} color={o.color} size={14} fallback={<ObjectIcon size={14} />} /> }))}
        selected={objectIds} onChange={setObjectIds} />
      <PortfoliosPill selected={portfolioIds} except={above} onChange={setPortfolioIds} />
      <ArtifactsPill selected={artifactKeys} onChange={setArtifactKeys} />
    </QuickCreatePopup>
  );
}
