'use client';


import { useExplorerData } from '@/Function/shared/ExplorerDataContext';

import { useWorkspaceActions } from '@/Frame/WorkspaceActionsContext';

import React, { useEffect, useState } from 'react';
import type { ClaywareObjectWithChildren, ElementWithDetails, ExplorerData, Worker } from '@/hooks/useSupabase';
import { updateObject, fetchAllWorkers } from '@/hooks/useSupabase';
import { useSpaceTypes } from '@/hooks/useSpaceTypes';
import { useVisibleDomains } from '@/hooks/useVisibleDomains';
import { applyObjectFilter, orderObjects, DEFAULT_STATE, type ListControlsState } from '@/Function/shared/listControls';
import { hydrateLabelColors } from '@/Function/shared/labelColor';
import { EmptyState } from '@/Function/shared/EmptyState';
import { ListTable } from '@/Function/shared/listTable/ListTable';
import type { ListSection } from '@/Function/shared/listTable/shared';
import { ArchivedObjectsSection } from '@/ActivitySpace/execution/object/ArchivedObjects';

// Objects are a flat list of the Space's.

function findObjectById(objects: ClaywareObjectWithChildren[], objectId: string): ClaywareObjectWithChildren | null {
  return objects.find(o => o.id === objectId) ?? null;
}

/** Flattens every Object's Elements into one list for Domain-wide aggregate
 *  views (Board / Calendar / …). A multi-homed Element surfaces in each
 *  Object it belongs to, so a plain flatMap counts it once per home — dedupe
 *  by id or the same row collides with itself (e.g. a duplicate React key
 *  in a status column that only groups by status, not by home). */
export function collectAllElements(objects: ClaywareObjectWithChildren[]): ElementWithDetails[] {
  const seen = new Set<string>();
  const out: ElementWithDetails[] = [];
  for (const el of objects.flatMap(o => o.elements ?? [])) {
    if (seen.has(el.id)) continue;
    seen.add(el.id);
    out.push(el);
  }
  return out;
}

export function findObjectInExplorerData(explorerData: ExplorerData, objectId: string): ClaywareObjectWithChildren | null {
  return findObjectById(explorerData.objects, objectId);
}

export function ObjListView({
  onSelect,
  onRefresh,
  controls,
}: {
  onSelect: (objectId: string) => void;
  onRefresh?: () => void;
  /** Filter / Display state, owned by DomainView so the controls UI can
   *  live inline in the TabBar. When omitted, falls back to defaults. */
  controls?: ListControlsState;
}) {
  const explorerData = useExplorerData();
  const objects = explorerData.objects;
  const { domains } = useVisibleDomains();
  const domainIds = React.useMemo(() => domains.map((d) => d.id), [domains]);
  // The Object's own Type catalogue, never the Element's.
  const { objectTypes, addObjectType } = useSpaceTypes();
  // Workers the Lead column offers (resolves lead_id → name, and its options).
  const [leadWorkers, setLeadWorkers] = useState<Worker[]>([]);
  useEffect(() => {
    fetchAllWorkers(null).then(setLeadWorkers).catch((e) => console.error('Failed to load workers', e));
  }, []);
  useEffect(() => {
    for (const d of domains) hydrateLabelColors(d.id, d.label_colors);
  }, [domains]);
  const effectiveControls = controls ?? DEFAULT_STATE;
  if (objects.length === 0) {
    // h-full (not flex-1) so the pane fills the full height even though the
    // parent (DomainTabContent) isn't a flex column — centers the empty state
    // in the whole page.
    return (
      <div className="h-full flex flex-col overflow-hidden">
        <div className="flex-1 min-h-0">
          <ObjectsEmptyState />
        </div>
        <ArchivedObjectsSection domainIds={domainIds} onOpen={onSelect} />
      </div>
    );
  }

  // Filter + order via the controls passed in from DomainView. The buttons
  // themselves are rendered inline in the TabBar (DomainView).
  const filteredObjects = orderObjects(applyObjectFilter(objects, effectiveControls.filter), effectiveControls.display);

  // No synthetic section header at the Domain root — sections are gone.
  // Top-level Objects render flat under the column header, with the Add
  // Object footer at the bottom.
  const sections: ListSection[] = [
    { id: '_objects_root', name: '', objects: filteredObjects },
  ];

  return (
    <div className="h-full flex flex-col overflow-hidden bg-card">
      <div className="flex-1 overflow-auto">
        <ListTable
          density={effectiveControls.display.density}
          sections={sections}
          entity="object"
          onSelectObject={onSelect}
          hideSectionHeaders
          colStorageKey="domain"
          elementTypes={objectTypes}
          onAddType={async (name) => {
            try { await addObjectType(name); await onRefresh?.(); }
            catch (e) { console.error('Failed to add type:', e); }
          }}
          onObjectUpdate={async (objectId, updates) => {
            try {
              await updateObject(objectId, updates);
              await onRefresh?.();
            } catch (e) {
              console.error('Failed to update object:', e);
            }
          }}
          objectWorkers={leadWorkers}
        />
        <ArchivedObjectsSection domainIds={domainIds} onOpen={onSelect} />
      </div>

    </div>
  );
}

function ObjectsEmptyState() {
  const { openCreate } = useWorkspaceActions();
  return (
    <EmptyState
      art="objects"
      title="Create your first Object"
      description="An Object holds the Elements of one piece of work, close to a project."
      cta="Create Object"
      onCta={() => openCreate('object')}
    />
  );
}
