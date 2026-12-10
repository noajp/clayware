'use client';

import { appDialog } from '@/Function/shared/appDialogStore';
import { useExplorerData } from '@/Function/shared/ExplorerDataContext';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useEscapeLayer } from '@/Function/shared/keyboard';
import type { ClaywareObjectWithChildren, ElementWithDetails, Worker } from '@/hooks/useSupabase';
import {
  createElement,
  addElementToObject,
  removeElementFromObject,
  updateElement,
  updateElements,
  restoreElementsField,
  deleteElement,
  deleteElements,
  noticeElementSaveFailed,
  fetchAllWorkers,
  useObjectTabs,
  reorderObjectTabs,
  useElementTemplates,
  usePhases,
  useObjectMilestones,
  createObjectMilestone,
  createObjectTab,
  deleteObjectTab,
  reorderElements,
} from '@/hooks/useSupabase';
import {
  useObjectSections,
  createObjectSection,
  renameObjectSection,
  deleteObjectSection,
  reorderObjectSections,
  moveElementsToSection,
} from '@/hooks/objectSectionData';
import { partitionBySection, stepSection } from '@/Function/shared/listControls/sectionPartition';
import type { ObjectTabType } from '@/types/database';
import type { NavigationState } from '@/types/navigation';
import { TabBar } from '@/Frame/TabBar';
import { bulkSetAssignee } from '@/hooks/bulkAssign';
import { CalendarView } from '@/ActivitySpace/calendar/CalendarView';
import { ElementsBoard } from '@/ActivitySpace/execution/chain/ElementsBoard';
import { SummaryView } from '@/ActivitySpace/execution/object/summary/SummaryView';
import { OverviewView } from '@/ActivitySpace/execution/object/overview/OverviewView';
import { GanttView } from '@/ActivitySpace/execution/element/gantt';
import { useCustomColumns } from '@/Function/property/useCustomColumns';
import { ElementDetailView } from '@/ActivitySpace/execution/element/ElementDetailView';
import { QuickAddElementPopup, type NewElementInput, type QuickAddTemplate } from '@/ActivitySpace/execution/element/QuickAddElementPopup';
import { BulkActionBar } from '@/ActivitySpace/execution/element/BulkActionBar';
import { pushUndo } from '@/Function/shared/element/bulkUndo';
import { useSpaceTypes } from '@/hooks/useSpaceTypes';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ELEMENT_DETAIL_EVENT, clearElementDetail, pendingElementDetail } from '@/Function/shared/element/elementDetailRequest';
import { ObjectElementsView } from '@/ActivitySpace/execution/object/ObjectElementsView';
import type { ListSection, ListSectionEditor } from '@/Function/shared/listTable/shared';
import { useElementSelection } from '@/ActivitySpace/execution/element/useElementSelection';
import { useFilteredElements } from '@/ActivitySpace/execution/element/useFilteredElements';
import { sectionGroupValues, type ListControlsState, type SectionGroup } from '@/Function/shared/listControls';
import { effectiveGroupBy } from '@/Function/shared/listControls/autoGroup';
import { createQuickAddElements, toQuickAddTemplates } from '@/Function/shared/element/quickAdd';

// Every tab type the union knows. A stored tab whose type sits outside
// this set has no view of its own — a 'board' row the migration has not
// rewritten yet, or a type from another build — and reads as the Elements
// list rather than a blank pane (see showElementsTab below). A known type
// without a branch here ('note') keeps its current rendering.
const KNOWN_OBJECT_TAB_TYPES: ReadonlySet<string> = new Set([
  'summary', 'elements', 'overview', 'gantt', 'calendar', 'note', 'flow',
]);

export function ObjectDetailView({ object, onNavigate, onRefresh, tabTypeOverride, hideTabBar, hideActionBar, onElementDetailChange, onViewTypeChange, elementsControls, onViewChange }: {
  object: ClaywareObjectWithChildren;
  onNavigate: (nav: Partial<NavigationState>) => void;
  // refetch may be async; allowing Promise here lets inline-add awaits the
  // refresh so the typed text stays visible until the new row appears.
  onRefresh?: () => void | Promise<void>;
  /** When set, the Object's content is driven by this tab type (the page's
   *  tab control) instead of the Object's own tab state. */
  tabTypeOverride?: ObjectTabType;
  /** When true, the internal TabBar is not rendered (the page above this
   *  component has the tabs). */
  hideTabBar?: boolean;
  /** When true, the action bar (レポート / + / LayoutGrid) is not rendered.
   *  Used by the page to hand the pane fully over to an empty state. */
  hideActionBar?: boolean;
  /** Notifies the page when the Element-detail panel opens/closes so its
   *  path + TabBar can be hidden. */
  onElementDetailChange?: (open: boolean) => void;
  /** When the page owns the visible tab bar, this asks that shell to
   *  add/select another view type instead of mutating hidden Object tabs. */
  onViewTypeChange?: (type: ObjectTabType) => void;
  /** Filter / Display state for the Elements tab — owned by the page
   *  so its TabBar rightSlot can render the matching ListControls UI.
   *  Filters this Object's direct Elements (not the descendant rollup). */
  elementsControls?: ListControlsState;
  /** Switch the active top-level activity — passed through to the Overview
   *  tab's "Portfolio" property row, which jumps out to the Portfolio surface. */
  onViewChange?: (view: string) => void;
}) {
  const { t } = useI18n();
  const explorerData = useExplorerData();
  const failed = (e: unknown, fallback: string) => {
    console.error(fallback, e);
    void appDialog.alert(e instanceof Error && e.message ? e.message : fallback);
  };

  // The Space's Element types — option list for the Elements tab's `type` column.
  const { elementTypes, addElementType, removeElementType } = useSpaceTypes(object.activity_space_id);

  // Saved Element shapes for QuickAdd's Template pill (Settings > Elements >
  // Templates). Empty when the Space has none — the popup hides the pill.
  const { templates: elementTemplates } = useElementTemplates(object.activity_space_id);
  const { data: phases } = usePhases(object.activity_space_id ?? null);
  const { data: objectMilestones } = useObjectMilestones([object.id]);
  // Workers for the QuickAdd popup's Assignee pill — those this Object's work
  // can go to.
  const [popupWorkers, setPopupWorkers] = useState<Worker[]>([]);
  useEffect(() => {
    fetchAllWorkers({ id: object.id, activity_space_id: object.activity_space_id })
      .then(setPopupWorkers)
      .catch((e) => console.error('Failed to load workers for QuickAdd', e));
  }, [object.id, object.activity_space_id]);

  // A template keeps only the assignees that are on that list.
  const quickAddTemplates = useMemo<QuickAddTemplate[]>(
    () => toQuickAddTemplates(elementTemplates, popupWorkers),
    [elementTemplates, popupWorkers],
  );


  // Labels already used on this Object's Elements — surface them as
  // selectable suggestions in the QuickAdd popup's Labels pill.
  const popupLabels = useMemo<string[]>(() => {
    const s = new Set<string>();
    for (const el of object.elements ?? []) for (const l of el.labels ?? []) s.add(l);
    return Array.from(s).sort();
  }, [object.elements]);

  // Element detail view state. Notifies the page's shell so it can hide
  // its breadcrumb + TabBar while the detail panel is open.
  // An Element asked for from elsewhere (a file found in Files or ⌘K) opens
  // with the page when it is one of this Object's.
  const [requestedOnOpen] = useState(() => {
    const id = pendingElementDetail();
    return id && (object.elements ?? []).some((e) => e.id === id) ? id : null;
  });
  const [detailElementId, setDetailElementIdRaw] = useState<string | null>(requestedOnOpen);
  const setDetailElementId = (id: string | null) => {
    setDetailElementIdRaw(id);
    onElementDetailChange?.(id !== null);
  };
  // The page's shell remounts this component (via key) on Object change, so
  // a mount-only effect is enough to set the parent flag for the new Object.
  useEffect(() => {
    onElementDetailChange?.(requestedOnOpen !== null);
    if (requestedOnOpen) clearElementDetail(requestedOnOpen);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // …or at once, when this Object's page is already open.
  const latestElements = useRef(object.elements ?? []);
  useEffect(() => { latestElements.current = object.elements ?? []; });
  useEffect(() => {
    const onRequest = (e: Event) => {
      const id = (e as CustomEvent<string | null>).detail;
      if (id === null) { setDetailElementIdRaw(null); onElementDetailChange?.(false); return; }
      if (!latestElements.current.some((el) => el.id === id)) return;
      clearElementDetail(id);
      setDetailElementIdRaw(id);
      onElementDetailChange?.(true);
    };
    window.addEventListener(ELEMENT_DETAIL_EVENT, onRequest);
    return () => window.removeEventListener(ELEMENT_DETAIL_EVENT, onRequest);
  }, [onElementDetailChange]);

  // Breadcrumb right-click delete

  // Tabs state
  const { tabs, loading: tabsLoading, refetch: refetchTabs } = useObjectTabs(object.id);
  const [reorderingTabs, setReorderingTabs] = useState(false);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);

  // Track which objects we've already initialized default tabs for (ref to survive re-renders)
  const initializedTabsRef = React.useRef<Set<string>>(new Set());
  const creatingTabsRef = React.useRef(false);

  // Auto-create default tabs if none exist (wait for loading to complete first)
  useEffect(() => {
    const initializeDefaultTabs = async () => {
      if (tabsLoading) return;
      if (tabs.length > 0) return;
      if (initializedTabsRef.current.has(object.id)) return;
      if (creatingTabsRef.current) return;
      initializedTabsRef.current.add(object.id);
      creatingTabsRef.current = true;
      try {
        const defaults: { type: ObjectTabType; title: string }[] = [
          { type: 'overview', title: 'Overview' },
          { type: 'elements', title: 'All' },
        ];
        for (let i = 0; i < defaults.length; i++) {
          await createObjectTab({
            object_id: object.id,
            tab_type: defaults[i].type,
            title: defaults[i].title,
            order_index: i,
          });
        }
        await refetchTabs();
      } catch (e) {
        console.error('Failed to create default tabs:', e);
        initializedTabsRef.current.delete(object.id);
      } finally {
        creatingTabsRef.current = false;
      }
    };
    initializeDefaultTabs();
  }, [tabsLoading, tabs.length, object.id, refetchTabs]);

  // Default to Overview tab on Object change or first tab load.
  // Don't reset on every `tabs` change — that would clobber view switches
  // triggered when a new tab is created.
  useEffect(() => {
    if (tabs.length === 0) {
      setActiveTabId(null);
      return;
    }
    setActiveTabId((prev) => {
      if (prev && tabs.some((t) => t.id === prev)) return prev;
      const overviewTab = tabs.find((t) => t.tab_type === 'overview');
      return (overviewTab ?? tabs[0]).id;
    });
  }, [object.id, tabs]);

  const internalActiveTab = tabs.find(t => t.id === activeTabId);
  // When the page's shell drives the active tab, synthesize a stand-in tab so
  // the per-tab content rendering below keeps working unchanged.
  const activeTab = tabTypeOverride
    ? (tabs.find(t => t.tab_type === tabTypeOverride)
        ?? { id: `__override_${tabTypeOverride}`, object_id: object.id, tab_type: tabTypeOverride, title: tabTypeOverride, order_index: 0, created_at: null, updated_at: null })
    : internalActiveTab;

  // The Elements list also stands in for a tab whose stored type is not a
  // known one — the Board tab is gone (the Execution Chain is the board),
  // and an un-rewritten 'board' row shows the list it was an arrangement
  // of instead of nothing.
  const activeTabType = activeTab?.tab_type as string | undefined;
  const showElementsTab = activeTabType === 'elements'
    || (activeTabType !== undefined && !KNOWN_OBJECT_TAB_TYPES.has(activeTabType));

  // 1 Object = 1 sheet. Existing rows keep their sheet_id values (we just stop
  // exposing the sheet picker), and new rows are written with sheet_id = null.

  const handleTabCreate = async (type: ObjectTabType, title: string) => {
    try {
      const newTab = await createObjectTab({
        object_id: object.id,
        tab_type: type,
        title,
      });
      await refetchTabs();
      setActiveTabId(newTab.id);
    } catch (e) {
      console.error('[MainContent] Failed to create tab:', e);
    }
  };

  const handleTabClose = async (tabId: string) => {
    try {
      await deleteObjectTab(tabId);
      await refetchTabs();
      // If we closed the active tab, switch to Elements tab
      if (tabId === activeTabId) {
        const elementsTab = tabs.find(t => t.tab_type === 'elements' && t.id !== tabId);
        setActiveTabId(elementsTab?.id || null);
      }
    } catch (e) {
      console.error('Failed to close tab:', e);
    }
  };

  // Quick-add Element popup (bottom-center). Opens directly from the
  // action bar's "+" — no menu, since adding an Element is the obvious
  // intent inside an Object.
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  // The band the popup was opened from, when the list is grouped by a field.
  // It seeds the popup's pills so a "+" pressed inside "In progress" opens on
  // "In progress" — the cursor already answered which one.
  const [quickAddGroup, setQuickAddGroup] = useState<SectionGroup | undefined>(undefined);
  // The Object section the popup was opened from ("+" on a section's band):
  // what it creates is filed there. null = no section.
  const [quickAddSectionId, setQuickAddSectionId] = useState<string | null>(null);
  const switchToElementsTab = React.useCallback(() => {
    if (activeTab?.tab_type === 'elements') return;
    if (tabTypeOverride && onViewTypeChange) {
      onViewTypeChange('elements');
    } else {
      const elementsTab = tabs.find((t) => t.tab_type === 'elements');
      if (elementsTab) setActiveTabId(elementsTab.id);
    }
  }, [activeTab?.tab_type, onViewTypeChange, tabTypeOverride, tabs]);
  const openQuickAddElement = React.useCallback(() => {
    switchToElementsTab();
    setQuickAddGroup(undefined);
    setQuickAddSectionId(null);
    setQuickAddOpen(true);
  }, [switchToElementsTab]);

  // "+ Add" → Section: the name field under the last section opens (a new
  // `addSectionSignal` remounts it open). When the list is grouped by
  // something else, the sections are not on screen, so the name is asked for.
  const [addSectionSignal, setAddSectionSignal] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const sectionsShown = !elementsControls
    || effectiveGroupBy(elementsControls.filter, elementsControls.display.groupBy) === 'object';
  const openAddSection = React.useCallback(async () => {
    switchToElementsTab();
    if (sectionsShown) { setAddSectionSignal((n) => n + 1); return; }
    const name = (await appDialog.prompt(t('Section name'), ''))?.trim();
    if (name) await createObjectSection(object.id, name).catch((e) => failed(e, t('Could not add the section.')));
  }, [switchToElementsTab, sectionsShown, object.id, t]);

  useEffect(() => {
    if (hideActionBar) return;
    const onQuickAdd = () => openQuickAddElement();
    // A screen kept alive behind the visible one hears the request too; only
    // the one on screen answers it.
    const onAddSection = () => { if (rootRef.current?.getClientRects().length) void openAddSection(); };
    window.addEventListener('clayware:quick-add-element', onQuickAdd);
    window.addEventListener('clayware:quick-add-section', onAddSection);
    return () => {
      window.removeEventListener('clayware:quick-add-element', onQuickAdd);
      window.removeEventListener('clayware:quick-add-section', onAddSection);
    };
  }, [hideActionBar, openQuickAddElement, openAddSection]);

  // Bulk-select rows (checkbox / Shift-range / Cmd-click) — shared hook so
  // the behaviour matches My Elements.
  const { selectedRowIds, handleRowSelect, clearSelection, selectOnly } = useElementSelection();

  // Section "+" — every section belongs to this Object, so `object_id` is
  // fixed; what varies is the band, and the popup opens on that band's value
  // (status / assignee / label / …) rather than asking again.
  const openQuickAddForSection = (section?: ListSection) => {
    setQuickAddGroup(section?.group);
    setQuickAddSectionId(section?.objectSectionId ?? null);
    setQuickAddOpen(true);
  };

  // The band's value, spread across the popup's pills. The "no value" bands
  // ("No status", "Unassigned", …) come back empty, so the popup opens unset —
  // it has no way to say "explicitly none", and an unset pill has always meant
  // the column default here.
  const quickAddDefaults = sectionGroupValues(quickAddGroup);

  // Bulk DB ops — sequential to keep error reporting simple. Refresh once
  // at the end so the list updates in a single render.
  const bulkDelete = async () => {
    try { await deleteElements([...selectedRowIds]); } catch (e) { noticeElementSaveFailed(e); }
    clearSelection();
    await onRefresh?.();
  };
  const bulkDuplicate = async () => {
    const elements = object.elements ?? [];
    const created: string[] = [];
    for (const id of selectedRowIds) {
      const src = elements.find((e) => e.id === id);
      if (!src) continue;
      try {
        const dup = await createElement({
          title: `${src.title} (copy)`,
          object_id: object.id,
          description: src.description ?? null,
          status: src.status ?? undefined,
          priority: src.priority ?? undefined,
          start_date: src.start_date ?? null,
          due_date: src.due_date ?? null,
          estimated_hours: src.estimated_hours ?? null,
        });
        if (dup?.id) created.push(dup.id);
      } catch (e) { console.error('Duplicate failed', id, e); }
    }
    clearSelection();
    await onRefresh?.();
    if (created.length > 0) {
      pushUndo({
        label: `Duplicate ${created.length} Elements`,
        undo: async () => {
          for (const id of created) { try { await deleteElement(id); } catch (e) { console.error(e); } }
          await onRefresh?.();
        },
      });
    }
  };
  const bulkMove = async (targetObjectId: string) => {
    const elements = object.elements ?? [];
    const prev = new Map<string, string | null>();
    for (const id of selectedRowIds) prev.set(id, elements.find((e) => e.id === id)?.object_id ?? null);
    for (const id of selectedRowIds) {
      try { await updateElement(id, { object_id: targetObjectId }); } catch (e) { console.error('Move failed', id, e); }
    }
    clearSelection();
    await onRefresh?.();
    pushUndo({
      label: `Move ${prev.size} Elements`,
      undo: async () => {
        for (const [id, original] of prev) { try { await updateElement(id, { object_id: original }); } catch (e) { console.error(e); } }
        await onRefresh?.();
      },
    });
  };
  const bulkAddToObject = async (targetObjectId: string) => {
    const linked: string[] = [];
    for (const id of selectedRowIds) {
      try { await addElementToObject(id, targetObjectId); linked.push(id); } catch (e) { console.error('Multi-home failed', id, e); }
    }
    clearSelection();
    await onRefresh?.();
    if (linked.length > 0) {
      pushUndo({
        label: `Add ${linked.length} Elements`,
        undo: async () => {
          for (const id of linked) { try { await removeElementFromObject(id, targetObjectId); } catch (e) { console.error(e); } }
          await onRefresh?.();
        },
      });
    }
  };
  // Hand the selection to one person (undoable); Elements they cannot take keep their people.
  const assigneeOptions = useMemo(() => popupWorkers.map((w) => ({ id: w.id, name: w.name, hint: w.type === 'ai_agent' ? 'AI' : null })), [popupWorkers]);
  const bulkAssign = async (workerId: string) => {
    // What could not be handed over stays selected, with the bar saying why.
    const failed = await bulkSetAssignee([...selectedRowIds], workerId, () => onRefresh?.());
    selectOnly(failed);
    return failed.length;
  };
  const bulkSetField = async (
    field: 'status' | 'priority' | 'due_date',
    value: ElementWithDetails['status'] | ElementWithDetails['priority'] | string | null,
    label: string,
  ) => {
    const els = object.elements ?? [];
    const prev = new Map<string, unknown>();
    for (const id of selectedRowIds) prev.set(id, (els.find((e) => e.id === id) as Record<string, unknown> | undefined)?.[field] ?? null);
    // One batched write for the whole selection, not a round trip each.
    try { await updateElements([...selectedRowIds], { [field]: value }); } catch (e) { console.error('Bulk edit failed', e); }
    clearSelection();
    await onRefresh?.();
    pushUndo({
      label,
      undo: async () => {
        try { await restoreElementsField(field, prev); } catch (e) { console.error(e); }
        await onRefresh?.();
      },
    });
  };

  // Esc clears selection — one level: a picker or the bulk bar's own
  // popovers take the key first while they are open.
  useEscapeLayer(selectedRowIds.size > 0, clearSelection);
  // Esc closes the breadcrumb's context menu, and only that.

  // Single-sheet model: every element on the Object shows up in the list.
  const allElements = object.elements || [];
  // Calendar / Gantt narrow by the same Filter / Display as the
  // Elements tab, so switching tabs keeps what the user filtered to.
  // The Object's sections (Asana's sections): the bands the list and the
  // Gantt show when the Display groups by Sections.
  const { data: sectionData } = useObjectSections(object.id);
  const sectionBands = useMemo(
    () => partitionBySection(object.elements ?? [], sectionData.sections, sectionData.sectionOf, {
      untitled: t('Untitled section'),
    }),
    [object.elements, sectionData, t],
  );
  const { sections: filteredSections, elements: filteredElements } = useFilteredElements(allElements, sectionBands, elementsControls);
  const sectionEditor: ListSectionEditor = {
    onAdd: (name) => createObjectSection(object.id, name).then(() => undefined, (e) => failed(e, t('Could not add the section.'))),
    onRename: (id, name) => renameObjectSection({ id, object_id: object.id }, name).catch((e) => failed(e, t('Could not rename the section.'))),
    onDelete: async (id, name, count) => {
      // Its Elements move to the first of the other sections (the database
      // does the move); with none left they stay in the Object, unsectioned.
      const next = sectionData.sections.find((s) => s.id !== id);
      const message = count === 0
        ? t('Delete the section “{name}”?', { name })
        : next
          ? t('Delete the section “{name}”? Its {count} Elements move to “{target}”.', { name, count, target: next.name })
          : t('Delete the section “{name}”? Its {count} Elements stay in this Object.', { name, count });
      if (!await appDialog.confirm(message)) return;
      await deleteObjectSection({ id, object_id: object.id }).catch((e) => failed(e, t('Could not delete the section.')));
    },
    onStep: async (id, dir) => {
      const next = stepSection(sectionData.sections.map((s) => s.id), id, dir);
      if (next) await reorderObjectSections(object.id, next).catch((e) => failed(e, t('Could not move the section.')));
    },
    onMoveElement: async (elementId, sectionId, orderedIds) => {
      try {
        await moveElementsToSection(object.id, [elementId], sectionId);
        await reorderElements(orderedIds.map((id, i) => ({ id, order_index: i + 1 })));
      } catch (e) {
        failed(e, t('Could not move the Element to the section.'));
      }
    },
  };


  // (Inline add helpers removed alongside section grouping. Element / Object
  // creation is wired through ListTable's onAdd callbacks below.)

  // Custom (Property) columns — fetch + CRUD + the "+" picker all live in the
  // shared controller. Scoped to this Object so its columns tag this Object's
  // Elements. The same hook powers My Elements with a
  // different scope, keeping the picker and column behaviour identical.
  const columns = useCustomColumns(
    { kind: 'object', objectId: object.id },
    {
      colStorageKey: `object:${object.id}`,
    },
  );
  const customColumns = columns.customColumns;

  // Detail view check (computed AFTER all hooks to avoid hook-order violation)
  const detailElement = detailElementId ? allElements.find(e => e.id === detailElementId) : null;

  const objectPath = useMemo(() => [{ id: object.id, name: object.name }], [object.id, object.name]);

  // Early return AFTER all hooks have been called
  if (detailElement) {
    return (
      <ElementDetailView
        element={detailElement}
        objectPath={objectPath}
        onBack={() => setDetailElementId(null)}
        onRefresh={onRefresh}
        onNavigateRoot={() => setDetailElementId(null)}
        onOpenStrategy={(strategyId) => {
          onNavigate({ strategyId });
          onViewChange?.('strategy');
        }}
        onNavigateObject={(id) => {
          setDetailElementId(null);
          onNavigate({ objectId: id });
        }}
      />
    );
  }

  return (
    <div ref={rootRef} className="flex-1 flex flex-col overflow-hidden">
      {/* Tab Bar + Content */}
      <div className="flex-1 flex flex-col overflow-hidden">
          {/* Tab Bar — hidden when the page's shell drives the tabs. */}
          {!hideTabBar && (
            <TabBar
              tabs={tabs}
              activeTabId={activeTabId}
              onTabReorder={reorderingTabs ? undefined : ids => {
                setReorderingTabs(true);
                void reorderObjectTabs(object.id, ids).catch(error => {
                  void appDialog.alert(error instanceof Error ? error.message : t('Could not reorder tabs'));
                }).finally(async () => {
                  try { await refetchTabs(); }
                  finally { setReorderingTabs(false); }
                });
              }}
              onTabSelect={setActiveTabId}
              onTabClose={handleTabClose}
              onTabCreate={handleTabCreate}
            />
          )}

      {/* Tab Content */}
      <div className="flex-1 flex overflow-hidden">
        {/* Elements tab — flat 2-level model: Object > Elements.
            Body lives in the shared ObjectElementsView so the markup +
            filter/grouping match the sidebar Elements view exactly. */}
        {showElementsTab && (
          <ObjectElementsView
            elements={object.elements ?? []}
            objectId={object.id}
            objectName={object.name}
            controls={elementsControls}
            elementTypes={elementTypes}
            customColumns={customColumns}
            onColumnValueChange={columns.onColumnValueChange}
            onAddColumn={columns.openAddColumn}
            onEditColumn={columns.openEditColumn}
            selectedElementIds={selectedRowIds}
            onElementRowSelect={handleRowSelect}
            onSelectObject={(id) => onNavigate({ objectId: id })}
            onSelectElement={(id) => setDetailElementId(id)}
            onRefresh={onRefresh}
            onAddType={async (name) => {
              try { await addElementType(name); await onRefresh?.(); }
              catch (e) { noticeElementSaveFailed(e); }
            }}
            onRemoveType={async (name) => {
              try { await removeElementType(name); await onRefresh?.(); }
              catch (e) { noticeElementSaveFailed(e); }
            }}
            onAddEmpty={() => openQuickAddForSection()}
            onAddElement={openQuickAddForSection}
            objectSections={sectionBands}
            sectionEditor={sectionEditor}
            hasSections={sectionData.sections.length > 0}
            addSectionSignal={addSectionSignal}
          />
        )}

        {/* Overview Tab Content — Project Overview (Asana-style) */}
        {activeTab?.tab_type === 'overview' && (
          <div className="flex-1 overflow-auto bg-card">
            <OverviewView
              elements={allElements}
              object={object}
              onRefresh={onRefresh}
              onNavigate={onNavigate}
              onViewChange={onViewChange}
            />
          </div>
        )}

        {/* Summary/Dashboard Tab Content — uses all descendants */}
        {activeTab?.tab_type === 'summary' && (
          <div className="flex-1 overflow-auto bg-card">
            <SummaryView elements={allElements} object={object} />
          </div>
        )}

        {/* Gantt Tab Content — this Object's Elements, banded the way the
            Elements tab's Display groups them (status / assignee / …). We
            deliberately do NOT pass `object`: every Element already belongs
            to this Object, so its name as a band header would only be noise;
            the ungrouped default is one unnamed band, which renders flat. */}
        {activeTab?.tab_type === 'gantt' && (
          <div className="flex-1 overflow-hidden bg-card">
            <GanttView
              elements={filteredElements}
              sections={filteredSections}
              onRefresh={onRefresh}
              phases={phases}
              milestones={objectMilestones}
              onAddMilestone={async ({ label, date }) => {
                await createObjectMilestone({ object_id: object.id, label, date });
              }}
              onElementOpen={(el) => setDetailElementId(el.id)}
            />
          </div>
        )}

        {/* Board: this Object's Elements in their Status columns. */}
        {activeTab?.tab_type === 'flow' && (
          <div className="flex-1 overflow-hidden bg-card">
            <ElementsBoard elements={filteredElements} objects={[object]} canEdit nameObjects={false}
              onRefresh={onRefresh} onOpenElement={(id) => setDetailElementId(id)} />
          </div>
        )}

        {/* Calendar Tab Content */}
        {activeTab?.tab_type === 'calendar' && (
          <div className="flex-1 overflow-hidden bg-card">
            <CalendarView
              defaultMode="month"
              elements={filteredElements}
              onRefresh={onRefresh}
              onElementClick={(el) => setDetailElementId(el.id)}
            />
          </div>
        )}




      </div>

      {/* Add Column Modal — owned by the shared custom-columns controller. */}
      {columns.addColumnModal}

      <QuickAddElementPopup
        open={quickAddOpen}
        contextLabel={object.name}
        contextKind="object"
        onClose={() => setQuickAddOpen(false)}
        types={elementTypes}
        workers={popupWorkers.map((w) => ({ id: w.id, name: w.name, avatar_url: w.avatar_url }))}
        availableLabels={popupLabels}
        templates={quickAddTemplates}
        defaultObjectId={object.id}
        defaultType={quickAddDefaults.type}
        defaultStatus={quickAddDefaults.status}
        defaultPriority={quickAddDefaults.priority}
        defaultAssigneeWorkerIds={quickAddDefaults.assigneeWorkerIds}
        defaultLabels={quickAddDefaults.labels}
        onSubmit={async (inputs: NewElementInput[]) => {
          try {
            const result = await createQuickAddElements(inputs, { fallbackObjectId: object.id, userId: null });
            // Opened from a section's "+": file what landed in this Object there.
            const intoSection = result.created.filter((c) => c.objectId === object.id).map((c) => c.id);
            if (quickAddSectionId && intoSection.length > 0) {
              await moveElementsToSection(object.id, intoSection, quickAddSectionId)
                .catch((e) => failed(e, t('Could not move the Element to the section.')));
            }
            return result;
          } finally {
            await onRefresh?.();
          }
        }}
      />

      <BulkActionBar
        count={selectedRowIds.size}
        pickerObjects={explorerData.objects}
        excludeObjectId={object.id}
        onDelete={bulkDelete}
        onDuplicate={bulkDuplicate}
        onMove={bulkMove}
        onAddToObject={bulkAddToObject}
        onSetStatus={(s) => bulkSetField('status', s, `Set status of ${selectedRowIds.size} Elements`)}
        onSetPriority={(p) => bulkSetField('priority', p, `Set priority of ${selectedRowIds.size} Elements`)}
        onSetDueDate={(d) => bulkSetField('due_date', d, `Set due date of ${selectedRowIds.size} Elements`)}
        onSetAssignee={(workerId) => bulkAssign(workerId)}
        assigneeOptions={assigneeOptions}
        onClear={clearSelection}
      />
      </div>
    </div>
  );
}
