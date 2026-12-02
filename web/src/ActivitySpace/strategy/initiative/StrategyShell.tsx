'use client';

import { formatError } from '@/Function/shared/formatError';

import { IslandHeader } from '@/Function/shared/MainIsland';
import { ViewTabs } from '@/Function/shared/ViewTabs';
import { BoardOrientationToggle, useBoardOrientation } from '@/Function/shared/boardOrientation';
import { appDialog } from '@/Function/shared/appDialogStore';
import { useVisions } from '@/hooks/visionData';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, FileText, MessageCircle, Plus, Search, X } from '@/ui/icons';
import { NotePicker } from '@/ActivitySpace/artifacts/notebook/NotePicker';
import { LinkedNoteEmbed } from '@/ActivitySpace/artifacts/notebook/LinkedNoteEmbed';
import { EmbedHostContext } from '@/Function/notebook/editor/embedBlocks';
import { useStrategyEmbeds } from './StrategyEmbeds';
import { UnplacedFrameLines } from './StrategyFrameLine';
import { PageActionRow, PAGE_MORE_ITEM } from '@/Function/shared/PageActionRow';
import { requestNewDeck } from '@/ActivitySpace/artifacts/slides/newDeckRequest';
import { openInApp } from '@/Function/shared/appNavigation';
import { NavSlidesIcon, NavStrategyIcon } from '@/Frame/sidebar/NavIcons';
import { DetailPage, PageHead, PageSection, PAGE_FRAME } from '@/Function/shared/PageHead';
import { ItemIconButton, useItemLook } from '@/Function/shared/itemIcon/IconPicker';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { InitiativeActionsButton } from './InitiativeMenu';
import { ContentRowAction } from '@/Function/shared/ContentRow';
import { Button } from '@/ui/button';
import { QuickCreatePopup, quickCreatePillClass } from '@/Function/shared/QuickCreatePopup';
import { Popover, PopoverTrigger } from '@/ui/popover';
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from '@/ui/command';
import { MenuShell } from '@/Function/shared/menu';
import { isCancelKey, isCommitEnter, useEscapeLayer } from '@/Function/shared/keyboard';
import { ConfirmDialog } from '@/Function/shared/ConfirmDialog';
import {
  addDomainObjectType,
  addStrategyChild,
  createObject,
  createStrategy,
  fetchAllWorkers,
  removeStrategyChild,
  setStrategyObjects,
  updateObject,
  updateStrategy,
  toggleReaction,
  useStrategyReactions,
  deleteStrategy,
  useObjects,
  useStrategies,
  type ClaywareObject,
  type ClaywareObjectWithChildren,
  type StrategyWithObjects,
  type Worker,
} from '@/hooks/useSupabase';
import type { StrategyDelegation } from '@/types/database';
import { setStrategyDefinition } from '@/hooks/definitionData';
import { ObjectIcon } from '@/Frame/icons';
import { InitiativeIntentProvider } from '@/ActivitySpace/strategy/initiative/InitiativeIntent';
import { StrategyCommentsPanel } from '@/ActivitySpace/strategy/initiative/StrategyCommentsPanel';
import { StrategyConversation } from './StrategyConversation';
import { requestPlan } from './mission/plannerRequest';
import { useQueryClient } from '@tanstack/react-query';
import { InitiativeCodeChanges } from '@/ActivitySpace/execution/codeChanges/InitiativeCodeChanges';
import { StrategyEvaluationPanel } from './StrategyEvaluationPanel';
import { StrategyGapPanel } from './StrategyGapPanel';
import { InitiativeMission } from './mission/InitiativeMission';
import { ProgressBelt } from '@/Function/shared/ProgressBelt';
import { useAuthContext } from '@/providers/AuthProvider';
import { canEditInitiative } from '@/Function/strategy/initiativeAccess';
import { useSpaceRole } from '@/Function/space/data';
import { canEditObject, canManageDomainTypes } from '@/ActivitySpace/execution/object/objectAccess';
import { useMyDomainRoles, useMyObjectMemberships } from '@/hooks/useMyMemberships';
import { useVisibleDomains } from '@/hooks/useVisibleDomains';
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
import { DueDateCell, LeadCell, TypeCell } from '@/Function/shared/listTable/cells';
import {
  DropdownMenuItem,
  MenuCheck,
} from '@/ui/dropdown-menu';
import { ConceptSection } from '@/Function/shared/ConceptSection';
import { useSectionItems } from '@/Function/shared/sectionVisibility';
import { ArtifactsSection } from '../ArtifactsSection';
import { PortfolioRow, useWorkersByUser } from '../PortfolioRow';
import { completionOf } from '@/Function/shared/completion';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { descendantObjects, siblingOrder } from './initiativeTree';

/** The Overview's board: a band under the name, the document column, and
 *  the island beside it. */
const BOARD_ZONES: Zone[] = ['band', 'main', 'rail'];

/** A Portfolio's views: what it is, and how its work — its own and its
 *  descendants' — is going. */
type StrategyTab = 'overview' | 'chain' | 'evaluation';
const STRATEGY_TABS: readonly { id: StrategyTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'chain', label: 'Board' },
  { id: 'evaluation', label: 'Evaluation' },
];

/** Each Portfolio remembers its own open tab, like a Domain does — a
 *  detour away and back lands where the person left this Portfolio, and
 *  Overview is only a first visit's default. */
const STRATEGY_TAB_PREFIX = 'strategy:activeTab:';
function loadStrategyTab(strategyId: string): StrategyTab {
  if (typeof window === 'undefined') return 'overview';
  try {
    const saved = window.localStorage.getItem(`${STRATEGY_TAB_PREFIX}${strategyId}`);
    return STRATEGY_TABS.some((x) => x.id === saved) ? (saved as StrategyTab) : 'overview';
  } catch {
    return 'overview';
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
// table, hooks, view id), in three tabs: Overview (title, description, files,
// Objects, sub Portfolios, what the work produced, the discussion, and the
// Properties island), Board (the work of this Portfolio and every Portfolio
// under it, in columns by where it stands, each card naming the Portfolio it
// came by, and the Planner's draft in the first), and Evaluation (what the
// finished runs' records say about the work's quality). The sidebar lists the
// Portfolios; there is no list screen.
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
  /** Jump to an Object's page. Objects can span Domains, so the caller also
   *  gets the Object's domain_id to switch the active Domain context before
   *  navigating. */
  onOpenObject?: (objectId: string, domainId: string | null) => void;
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
  const { data: explorer, refetch } = useObjects(null);

  const objects = explorer.objects;

  return { objects, refetch };
}

// Group the flat Object list by Domain — shared between the create dialog
// and the detail view's Object-scope picker.
function useObjectPicker(query: string) {
  const spaceId = useActiveSpaceId();
  const { domains } = useVisibleDomains();
  const { objects: allObjects } = useAllObjects();

  // Only this Space's Objects: a Portfolio bundles work from its own Space.
  const filtered = useMemo(() => {
    const ids = new Set(domains.map((d) => d.id));
    const q = query.trim().toLowerCase();
    return allObjects.filter((o) => objectInSpace(o, spaceId, ids)
      && (!q || o.name.toLowerCase().includes(q)));
  }, [allObjects, domains, spaceId, query]);

  return filtered;
}

function ObjectPickerList({
  objects,
  selectedIds,
  onToggle,
}: {
  objects: ClaywareObject[];
  selectedIds: Set<string>;
  onToggle: (id: string) => void;
}) {
  const { t } = useI18n();
  if (objects.length === 0) {
    return <div className="px-3 py-3 text-[12px] text-muted-foreground">{t('No Objects match.')}</div>;
  }
  return objects.map((o) => {
    const checked = selectedIds.has(o.id);
    return (
      <button
        type="button"
        key={o.id}
        role="checkbox"
        aria-checked={checked}
        onClick={() => onToggle(o.id)}
        className="w-full flex items-center gap-2 px-3 py-1.5 text-[12px] hover:bg-[var(--surface-strong)] text-left"
      >
        <span
          aria-hidden
          className={`w-3.5 h-3.5 rounded-sm border flex items-center justify-center ${
            checked ? 'bg-primary border-primary' : 'border-border'
          }`}
        >
          {checked && <span className="text-[9px] text-primary-foreground leading-none">✓</span>}
        </span>
        <ItemIcon icon={o.icon} color={o.color} size={12} fallback={<ObjectIcon size={12} />} />
        <span className="flex-1 truncate text-foreground">{o.name}</span>
      </button>
    );
  });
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
  onOpenObject?: (objectId: string, domainId: string | null) => void;
}) {
  const { t } = useI18n();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set(strategy.objectIds));
  const [query, setQuery] = useState('');
  // Objects section starts collapsed to the selected chips — "+" reveals
  // either the cross-Domain search picker or a quick inline create form.
  const [pickerMode, setPickerMode] = useState<'closed' | 'search' | 'create'>('closed');
  const [newObjectName, setNewObjectName] = useState('');
  const [creatingObject, setCreatingObject] = useState(false);
  // Nested Portfolios — "+" offers picking an
  // existing top-level-or-unrelated Portfolio or creating a fresh one, both
  // immediately nested via strategy_children.
  const [childPickerOpen, setChildPickerOpen] = useState(false);
  const [childQuery, setChildQuery] = useState('');
  const [linkingChildId, setLinkingChildId] = useState<string | null>(null);

  // Esc leaves the page for the root list — one level back. Anything
  // opened on top of the page (a picker's field, the create dialog) takes the
  // key first and the page gets the next one.
  const rootRef = useRef<HTMLDivElement | null>(null);
  useEscapeLayer(true, onBack, rootRef);

  // Re-sync local edit state when switching to a different Portfolio.
  // The database answers "may this user write?" with owner-only RLS; the UI
  // has to give the same answer before the write, or a non-owner sees an
  // edit take and vanish on reload (ELE_STR-021).
  const { user } = useAuthContext();
  const userId = user?.id ?? null;
  const ownsItsSpace = useSpaceRole(strategy.activity_space_id) === 'owner';
  const canEdit = canEditInitiative(userId, strategy.created_by, ownsItsSpace);
  const [look, changeLook] = useItemLook({ icon: strategy.icon, color: strategy.color },
    async (next) => { await updateStrategy(strategy.id, next); onSaved(); });
  // The Object rows write to objects / domains, which answer to Object
  // membership and Domain role — not to who owns the Portfolio.
  const { data: myObjects } = useMyObjectMemberships(userId);
  const { data: myDomainRoles } = useMyDomainRoles(userId);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setSaveError(null);
    setSelectedIds(new Set(strategy.objectIds));
  }, [strategy.id, strategy.name, strategy.description, strategy.objectIds]);

  // Only collapse the Objects picker on an actual Portfolio switch — not on
  // every objectIds refetch triggered by toggling a selection.
  useEffect(() => {
    setPickerMode('closed');
  }, [strategy.id]);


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

  const { domains, refetch: refetchDomains } = useVisibleDomains();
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
  const [notePickerOpen, setNotePickerOpen] = useState(false);
  const linkNote = async (noteId: string | null) => { await updateStrategy(strategy.id, { note_id: noteId }); onSaved(); };
  const [tab, setTab] = useState<StrategyTab>(() => loadStrategyTab(strategy.id));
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
        if (nav.objectId) onOpenObject?.(nav.objectId, nav.domainId ?? null);
      },
    }),
    [strategy.id, initiativeElements, onSaved, onOpenObject],
  );
  const pickable = useObjectPicker(query);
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

  const childStrategies = useMemo(
    // In the order the Portfolio list shows them.
    () => allStrategies.filter((s) => s.parentIds.includes(strategy.id)).sort(siblingOrder),
    [allStrategies, strategy.id],
  );
  // This Portfolio + everything above it in the DAG — excluded from the
  // "existing Portfolio" picker so a pick can't wire an obvious cycle back up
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
  const byUser = useWorkersByUser();
  // The page "…" lists the sections, to show one hidden from its own "…".
  const sectionItems = useSectionItems('portfolio', [
    { id: 'portfolio-artifacts', label: t('Artifacts') },
    { id: 'portfolio-portfolios', label: t('Portfolios') },
    { id: 'portfolio-domains-objects', label: t('Objects') },
  ]);
  const newChildPortfolio = async () => {
    const name = (await appDialog.prompt(t('Portfolio name'), ''))?.trim();
    if (name) await createChild(name);
  };
  const childCandidates = useMemo(() => {
    const existingChildIds = new Set(childStrategies.map((c) => c.id));
    const q = childQuery.trim().toLowerCase();
    // strategy_children's INSERT policy needs the caller to be able to edit
    // the child as well as the parent, so a colleague's Portfolio — readable
    // Space-wide — is offered only to an owner of its Space.
    return allStrategies.filter((s) =>
      !ancestorIds.has(s.id) &&
      !existingChildIds.has(s.id) &&
      canEditInitiative(userId, s.created_by, ownsItsSpace && s.activity_space_id === strategy.activity_space_id) &&
      (q === '' || s.name.toLowerCase().includes(q)));
  }, [allStrategies, ancestorIds, childStrategies, childQuery, userId, ownsItsSpace, strategy.activity_space_id]);

  const linkChild = async (childId: string) => {
    if (!canEdit) return;
    setLinkingChildId(childId);
    try {
      await addStrategyChild(strategy.id, childId);
      setSaveError(null);
      onSaved();
      setChildPickerOpen(false);
      setChildQuery('');
    } catch (e) {
      console.error('Failed to nest Portfolio:', e);
      setSaveError(t('Could not nest that Portfolio'));
    } finally {
      setLinkingChildId(null);
    }
  };

  const unlinkChild = async (childId: string) => {
    if (!canEdit) return;
    try {
      await removeStrategyChild(strategy.id, childId);
      setSaveError(null);
      onSaved();
    } catch (e) {
      console.error('Failed to un-nest Portfolio:', e);
      setSaveError(t('Could not remove that Portfolio'));
    }
  };

  // A Sub Portfolio typed into the section's last line: made in this Space
  // and put under this one.
  const createChild = async (name: string) => {
    if (!canEdit) return;
    try {
      const created = await createStrategy({ name, activity_space_id: strategy.activity_space_id });
      await addStrategyChild(strategy.id, created.id);
      setSaveError(null);
    } catch (e) {
      console.error('Failed to add Sub Portfolio:', e);
      setSaveError(t('Could not add the Sub Portfolio'));
    } finally {
      onSaved();
    }
  };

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

  // Lead picker options — every Worker in the Space, not scoped to one
  // Domain, since a Portfolio's Objects can span several.
  const [workers, setWorkers] = useState<Worker[]>([]);
  useEffect(() => {
    fetchAllWorkers().then(setWorkers).catch((e) => console.error('Failed to load workers', e));
  }, []);

  const handleObjectUpdate = async (
    objectId: string,
    updates: { type?: string | null; due_date?: string | null; lead_id?: string | null },
  ) => {
    try {
      await updateObject(objectId, updates);
      setSaveError(null);
      await refetchObjects();
    } catch (e) {
      console.error('Failed to update Object:', e);
      // Nothing was written; put the row back to what the server holds and
      // say so where the eye lands, instead of a console nobody watches.
      await refetchObjects();
      setSaveError(t('Could not change the Object — only its members can'));
    }
  };

  const handleAddType = async (domainId: string, typeName: string) => {
    try {
      await addDomainObjectType(domainId, typeName);
      setSaveError(null);
      await refetchDomains();
    } catch (e) {
      console.error('Failed to add Object type:', e);
      await refetchDomains();
      setSaveError(t("Could not add the Type — only an owner or admin can"));
    }
  };

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const handleDelete = async () => {
    if (!canEdit || deleting) return;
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
    const previous = selectedIds;
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
    try {
      await setStrategyObjects(strategy.id, Array.from(next));
      setSaveError(null);
      onSaved();
    } catch (e) {
      console.error('Failed to update Portfolio Objects:', e);
      setSelectedIds(previous);
      setSaveError(t('Could not change the Objects'));
    }
  };

  const closePicker = () => {
    setPickerMode('closed');
    setQuery('');
    setNewObjectName('');
  };

  // Both pickers are row-lists: clicking a candidate keeps the picker open
  // (multi-select) and moves focus onto that row's button, off the search
  // input the review-day handler was — the input's own onKeyDown never sees
  // the next Escape. A layer keyed to the open state catches it either way.
  useEscapeLayer(pickerMode !== 'closed', closePicker);
  useEscapeLayer(childPickerOpen, () => { setChildPickerOpen(false); setChildQuery(''); });

  const handleCreateObject = async () => {
    const trimmed = newObjectName.trim();
    if (!trimmed || creatingObject) return;
    setCreatingObject(true);
    try {
      const created = await createObject({ name: trimmed });
      await toggleObject(created.id);
      closePicker();
    } catch (e) {
      console.error('create Object failed:', e);
      void appDialog.alert(formatError(e));
    } finally {
      setCreatingObject(false);
    }
  };

  // The Objects "+" menu — from the section heading once the section has
  // content, and from its inline "+ verb" while it has none.
  return (
    <>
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
        menu={<InitiativeActionsButton initiative={strategy} extraItems={sectionItems} onDelete={() => { if (!deleting) setConfirmingDelete(true); }} />}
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
              <span role="alert" className="truncate text-[11.5px] font-medium text-[var(--status-danger)]">
                {deleteError ?? t('{error} — change reverted', { error: saveError ?? '' })}
              </span>
            )}
            <Button
              size="xs"
              variant={talking ? 'primary' : 'secondary'}
              onClick={() => setTalking((v) => !v)}
            >
              {t('Talk it through')}
            </Button>
          </>
        } />


      <ViewTabs tabs={STRATEGY_TABS} active={tab} onSelect={setTab} label={t('Portfolio views')}
        actions={tab === 'chain' ? (
          <BoardOrientationToggle orientation={boardOrientation} onChange={setBoardOrientation} />
        ) : undefined} />

      <div ref={contentRef} className="flex-1 overflow-auto">
        {/* The Intent read is mounted here, above both tabs, because the
            sections that use it must share one — see InitiativeIntent. */}
        <InitiativeIntentProvider key={strategy.id} initiativeId={strategy.id} initiativeName={strategy.name} createdBy={strategy.created_by}>
        {tab === 'chain' ? (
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
                    <X size={13} />
                  </Button>
                }>
                  <StrategyConversation strategyId={strategy.id} spaceId={strategy.activity_space_id ?? null} strategyDefinitionId={strategy.definition_id ?? null}
                    objects={missionProps.objects} onPlan={planFromConversation} onAnswered={rereadAfterConversation} />
                </PageSection>
              </div>
            )}
            <InitiativeMission {...missionProps} objects={boardObjects} via={descendantHolders} />
          </div>
        ) : tab === 'evaluation' ? (
          // A scrolling report page like the Overview, not a bounded
          // board: the records of finished runs, aggregated by the
          // Portfolio's element set (StrategyEvaluationPanel).
          <div className={PAGE_FRAME}>
            {/* Gap first: whether the work still matches the Portfolio, read
                from its links and, when asked, by Clay (StrategyGapPanel).
                The run records' numbers follow. */}
            <div className="space-y-8">
              <StrategyGapPanel strategyId={strategy.id} strategyName={strategy.name} strategyUpdatedAt={strategy.updated_at ?? null}
                objects={boardObjects} ownObjectIds={strategy.objectIds} via={descendantHolders} onOpenObject={onOpenObject} />
              <StrategyEvaluationPanel objects={missionProps.objects} />
            </div>
          </div>
        ) : (
        <InitiativeBoard surface="campaign" defaults={INITIATIVE_BOARD} subjectId={strategy.id} host={host} zones={BOARD_ZONES}>
        {/* The island: the Portfolio's properties, and whatever else was placed beside it. */}
        <DetailPage rail={<WidgetZone zone="rail" />} head={<>
          <EmbedHostContext.Provider value={embeds}>
            <PageHead key={strategy.id}
              icon={<ItemIconButton value={look} onChange={changeLook} canEdit={canEdit} defaultIcon={<NavStrategyIcon size={18} />} />}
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
            filesOf={{ kind: 'strategy', id: strategy.id }}
            moreItems={<>
              <DropdownMenuItem onSelect={() => setTalking(true)} className={PAGE_MORE_ITEM}>
                <MessageCircle size={15} />{t('Talk it through')}
              </DropdownMenuItem>
              {canEdit && (
                <DropdownMenuItem onSelect={() => setTimeout(() => setChildPickerOpen(true), 0)} className={PAGE_MORE_ITEM}>
                  <NavStrategyIcon size={15} />{t('Add existing Portfolio')}
                </DropdownMenuItem>
              )}
              {canEdit && !strategy.note_id && (
                <DropdownMenuItem onSelect={() => setTimeout(() => setNotePickerOpen(true), 0)} className={PAGE_MORE_ITEM}>
                  <FileText size={15} className="text-muted-foreground" />{t('Document')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => { requestNewDeck(strategy.name); openInApp('slides'); }} className={PAGE_MORE_ITEM}>
                <NavSlidesIcon size={15} />{t('Slide')}
              </DropdownMenuItem>
            </>}
            moreAnchor={<NotePicker open={notePickerOpen} onClose={() => setNotePickerOpen(false)}
              onPick={(noteId) => { setNotePickerOpen(false); void linkNote(noteId); }}
              anchorClassName="absolute top-full left-0 mt-1" />} />
        }>
          {strategy.note_id && <LinkedNoteEmbed noteId={strategy.note_id} onUnlink={canEdit ? () => void linkNote(null) : undefined} />}


          {/* Talking it through is called up, not a tab: it opens here when
              asked for, and hands its breakdown to the work below. */}
          {talking && (
            <div ref={talkRef}>
            <PageSection title={t('Talk it through')} action={
              <Button variant="ghost" size="icon-xs" aria-label={t('Close')} className="text-muted-foreground" onClick={() => setTalking(false)}>
                <X size={13} />
              </Button>
            }>
              <StrategyConversation strategyId={strategy.id} spaceId={strategy.activity_space_id ?? null} strategyDefinitionId={strategy.definition_id ?? null}
                objects={missionProps.objects} onPlan={planFromConversation} onAnswered={rereadAfterConversation} />
            </PageSection>
            </div>
          )}

          {/* The document, read top to bottom: its Sub Portfolios, the Objects
              that carry it, what the work produced, then the discussion.
              The work as it runs is on the Execution Chain. */}

              {/* What the work under these Objects has shipped as code, read
                  against this Portfolio's intent. */}
              <InitiativeCodeChanges objects={allObjects.filter((o) => selectedIds.has(o.id))} />
              <ArtifactsSection subject={{ kind: 'strategy', id: strategy.id }} canAdd={canEdit} />
              {/* The Portfolios inside this one: each row opens its own page. */}
              <ConceptSection page="portfolio" id="portfolio-portfolios" title={t('Portfolios')} count={childStrategies.length}
                columns={[{ key: 'progress', label: t('Progress') }, { key: 'owner', label: t('Owner') }]}
                addLabel={t('Add Portfolio')}
                addMenu={canEdit ? <>
                  <DropdownMenuItem onSelect={() => setTimeout(() => void newChildPortfolio(), 0)} className={PAGE_MORE_ITEM}>
                    <Plus size={15} />{t('New Portfolio')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setTimeout(() => setChildPickerOpen(true), 0)} className={PAGE_MORE_ITEM}>
                    <Search size={15} />{t('Add existing Portfolio')}
                  </DropdownMenuItem>
                </> : undefined}
                addAnchor={childPickerOpen ? <>
                {childPickerOpen && (
                  <div className="mt-1 px-2">
                    <div className="mb-1 flex items-center gap-2 rounded-md bg-muted/30 px-2 py-1.5">
                      <Search size={12} className="text-muted-foreground" />
                      <input value={childQuery} onChange={(e) => setChildQuery(e.target.value)}
                        aria-label={t('Search Portfolios…')} placeholder={t('Search Portfolios…')} className="flex-1 bg-transparent text-[13px] outline-none" autoFocus />
                      <button type="button" onClick={() => { setChildPickerOpen(false); setChildQuery(''); }}
                        aria-label={t('Close')} className="text-muted-foreground hover:text-foreground">
                        <X size={12} />
                      </button>
                    </div>
                    <div className="max-h-72 overflow-auto">
                      {childCandidates.length === 0 && (
                        <div className="px-3 py-3 text-[12px] text-muted-foreground">{t('No Portfolios match.')}</div>
                      )}
                      {childCandidates.map((c) => (
                        <button type="button" key={c.id} disabled={linkingChildId === c.id} onClick={() => linkChild(c.id)}
                          className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-[12px] hover:bg-muted/40 disabled:opacity-50">
                          <NavStrategyIcon size={11} />
                          <span className="flex-1 truncate text-foreground">{c.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                </> : undefined}
                empty={childStrategies.length === 0}>
                {(shows) => childStrategies.map((child) => (
                  <PortfolioRow key={child.id} portfolio={child} objects={allObjects} shows={shows}
                    owner={child.created_by ? byUser.get(child.created_by) : undefined}
                    onOpen={() => onOpenStrategy(child.id)}
                    actions={canEdit ? (
                      <ContentRowAction label={t('Remove {name} from this Portfolio', { name: child.name })} onClick={() => void unlinkChild(child.id)}>
                        <X size={12} />
                      </ContentRowAction>
                    ) : undefined} />
                ))}
              </ConceptSection>
              {/* The Objects that carry it; each opens its own page, "+" adds one. */}
              <ConceptSection page="portfolio" id="portfolio-domains-objects" title={t('Objects')} count={selectedIds.size}
                columns={[{ key: 'type', label: t('Type') }, { key: 'due', label: t('Due date') }, { key: 'lead', label: t('Lead') }, { key: 'progress', label: t('Progress') }]}
                addLabel={t('Add Object')}
                addMenu={canEdit ? <>
                  <DropdownMenuItem onSelect={() => setPickerMode('search')} className={PAGE_MORE_ITEM}>
                    <ObjectIcon size={15} />{t('Add Object')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setPickerMode('create')} className={PAGE_MORE_ITEM}>
                    <Plus size={15} />{t('Create Object')}
                  </DropdownMenuItem>
                </> : undefined}
                addAnchor={pickerMode !== 'closed' ? <div className="mb-2">
              {pickerMode === 'search' && (
                <>
                  <div className="flex items-center gap-2 bg-muted/30 rounded-md px-2 py-1.5 mb-1">
                    <Search size={12} className="text-muted-foreground" />
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      aria-label={t('Search Objects…')} placeholder={t('Search Objects…')}
                      className="flex-1 bg-transparent text-[13px] outline-none"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={closePicker}
                      aria-label={t('Close')}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <X size={12} />
                    </button>
                  </div>
                  <div className="max-h-[420px] overflow-auto">
                    <ObjectPickerList objects={pickable} selectedIds={selectedIds} onToggle={toggleObject} />
                  </div>
                </>
              )}

              {pickerMode === 'create' && (
                <div className="space-y-2 py-1">
                  <input
                    value={newObjectName}
                    onChange={(e) => setNewObjectName(e.target.value)}
                    aria-label={t('Object name')} placeholder={t('Object name')}
                    autoFocus
                    onKeyDown={(e) => {
                      if (isCommitEnter(e)) {
                        e.preventDefault();
                        handleCreateObject();
                      } else if (isCancelKey(e)) {
                        e.preventDefault();
                        closePicker();
                      }
                    }}
                    className="w-full rounded-md bg-transparent px-2 py-1.5 text-[13px] outline-none transition-colors focus:bg-muted/30"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <Button variant="ghost" size="sm" onClick={closePicker}>
                      {t('Cancel')}
                    </Button>
                    <Button variant="primary" size="sm" disabled={!newObjectName.trim() || creatingObject} onClick={handleCreateObject}>
                      {t('Create')}
                    </Button>
                  </div>
                </div>
              )}
                </div> : undefined}
                empty={selectedIds.size === 0}>
                {(shows) => <>
                  {Array.from(selectedIds).map((id) => {
                    const obj = allObjects.find((o) => o.id === id);
                    if (!obj) return null;
                    const domain = obj.domain_id ? domains.find((d) => d.id === obj.domain_id) : undefined;
                    const progress = completionOf(obj.elements ?? []).pct;
                    const editable = canEditObject(myObjects, obj.id);
                    const canTypes = editable && canManageDomainTypes(myDomainRoles, obj.domain_id);
                    const why = editable ? undefined : t('Only members of this Object can change it');
                    return (
                      <div
                        key={id}
                        onClick={() => onOpenObject?.(obj.id, obj.domain_id ?? null)}
                        // min-h locks the row against the Lead avatar's async
                        // image swap (Fallback initial -> loaded photo mounts a
                        // fraction of a px taller and visibly nudged the row).
                        className={`flex items-center gap-2 px-2 py-1 min-h-[2.375rem] rounded-md hover:bg-muted/40 transition-colors ${onOpenObject ? 'cursor-pointer' : ''}`}
                      >
                        <ItemIcon icon={obj.icon} color={obj.color} size={16} className="text-muted-foreground" fallback={<ObjectIcon size={16} />} />
                        {onOpenObject
                          ? <button type="button" onClick={(e) => { e.stopPropagation(); onOpenObject(obj.id, obj.domain_id ?? null); }} className="text-[13px] font-medium text-foreground truncate flex-1 min-w-0 text-left">{obj.name}</button>
                          : <span className="text-[13px] font-medium text-foreground truncate flex-1 min-w-0">{obj.name}</span>}
                        {/* The cells already draw read-only when handed no handler;
                            membership decides whether they get one. */}
                        {/* On a phone the row keeps the name and its progress. */}
                        {shows('type') && <div className="w-20 shrink-0 max-md:hidden" title={why} onClick={(e) => e.stopPropagation()}>
                          <TypeCell
                            value={obj.type ?? null}
                            types={domain?.object_types ?? []}
                            onChange={editable ? (type) => handleObjectUpdate(obj.id, { type }) : undefined}
                            onAddType={canTypes && obj.domain_id ? (name) => handleAddType(obj.domain_id as string, name) : undefined}
                          />
                        </div>}
                        {shows('due') && <div className="w-24 shrink-0 max-md:hidden" title={why} onClick={(e) => e.stopPropagation()}>
                          <DueDateCell obj={obj} onObjectUpdate={editable ? handleObjectUpdate : undefined} />
                        </div>}
                        {shows('lead') && <div className="w-28 shrink-0 max-md:hidden" title={why} onClick={(e) => e.stopPropagation()}>
                          <LeadCell obj={obj} workers={workers} onObjectUpdate={editable ? handleObjectUpdate : undefined} />
                        </div>}
                        {shows('progress') && <div className="w-24 shrink-0 flex items-center gap-1.5">
                          <ProgressBelt value={progress} className="flex-1" />
                          <span className="text-[10px] text-muted-foreground w-7 text-right tabular-nums shrink-0">{progress}%</span>
                        </div>}
                      </div>
                    );
                  })}
                </>}
              </ConceptSection>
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
  onClose,
  onCreated,
}: {
  /** The Vision it is made in; left out, the Space's first. */
  visionId?: string;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const { t } = useI18n();
  const { data: visions } = useVisions();
  const vision = visions.find((v) => v.id === visionId) ?? visions[0];
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const pickable = useObjectPicker(query);
  const selectedCount = selectedIds.size;
  const toggleObject = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // The same quick-create card Objects and Elements use: name, description
  // and one pill for the Objects the Portfolio bundles. Objects can be
  // chosen or left for later — the detail page has the same picker.
  return (
    <QuickCreatePopup
      open
      icon={<NavStrategyIcon size={12} />}
      contextLabel={t('New Portfolio')}
      ariaLabel={t('Quick add Portfolio')}
      namePlaceholder={t('Portfolio name…')}
      onClose={onClose}
      onSubmit={async ({ name, description }) => {
        const created = await createStrategy({ name, description, ...(vision ? { vision_id: vision.id } : {}) }, Array.from(selectedIds));
        onCreated(created.id);
      }}
    >
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className={quickCreatePillClass(selectedCount > 0)} aria-label={t('Objects')}>
            <ObjectIcon size={12} />
            <span>{selectedCount === 0 ? t('Objects') : selectedCount === 1 ? t('1 Object') : t('{n} Objects', { n: selectedCount })}</span>
            <ChevronDown size={10} className="opacity-60" />
          </button>
        </PopoverTrigger>
        <MenuShell width="wide" align="start">
          <Command shouldFilter={false}>
            <CommandInput value={query} onValueChange={setQuery} placeholder={t('Search Objects…')} />
            <CommandList>
              <CommandEmpty>{t('No Objects match.')}</CommandEmpty>
              <CommandGroup>
                {pickable.map((o) => (
                  <CommandItem key={o.id} value={`${o.name} ${o.id}`} onSelect={() => toggleObject(o.id)}>
                    <ObjectIcon size={12} /><span className="flex-1 truncate">{o.name}</span>{selectedIds.has(o.id) && <MenuCheck />}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </MenuShell>
      </Popover>
    </QuickCreatePopup>
  );
}
