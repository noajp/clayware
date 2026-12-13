'use client';


import type { ElementWithDetails, CustomColumnWithValues } from '@/hooks/useSupabase';
import { updateElement } from '@/hooks/useSupabase';
import type { Json } from '@/types/database';
import type { ListControlsState } from '@/Function/shared/listControls';
import { ElementsList } from '@/ActivitySpace/work/execution/element/ElementsList';
import { ListTable } from '@/Function/shared/listTable/ListTable';
import type { ListSection, ListSectionEditor } from '@/Function/shared/listTable/shared';
import { EmptyState } from '@/Function/shared/EmptyState';

// ObjectElementsView — the body of an Object detail's "Elements" tab.
// Extracted from ObjectDetailView so the Element surfaces read as one
// consistent family (ObjListView / MyElementsView / ElementsListView /
// ObjectElementsView). Purely presentational: the host (ObjectDetailView)
// still owns the data fetch, the custom-column hook, multi-select state,
// the bulk-action bar, and the quick-add popup. This component only turns
// "this Object's elements + controls" into the shared list surface:
//
//   - controls present → shared <ElementsList /> (filter / group / sort,
//     identical to the sidebar Elements view).
//   - controls omitted → legacy single-section <ListTable /> fallback
//     (stand-alone embedding without the page's shell).
//   - no elements      → centered empty-state CTA.

export interface ObjectElementsViewProps {
  elements: ElementWithDetails[];
  objectId: string;
  objectName: string;
  /** Filter + display state from the page's shell. When omitted, the
   *  legacy single-section ListTable fallback is rendered instead. */
  controls?: ListControlsState;
  elementTypes?: string[];
  customColumns?: CustomColumnWithValues[];
  onColumnValueChange?: (columnId: string, elementId: string, value: Json) => void | Promise<void>;
  onEditColumn?: (column: CustomColumnWithValues) => void;
  onAddColumn?: () => void;
  selectedElementIds: Set<string>;
  onElementRowSelect: (elementId: string, mode: 'single' | 'range' | 'replace', orderedIds?: string[]) => void;
  onSelectObject: (objectId: string) => void;
  onSelectElement: (elementId: string) => void;
  onRefresh?: () => void | Promise<void>;
  onAddType?: (name: string) => void | Promise<void>;
  onRemoveType?: (name: string) => void | Promise<void>;
  /** Empty-state CTA → opens the host's quick-add popup. */
  onAddEmpty: () => void;
  /** Section header "+" → opens the host's quick-add popup. The section comes
   *  along so the popup can open on whatever its band classifies by (status,
   *  assignee, label …). When omitted, no "+" appears. */
  onAddElement?: (section?: ListSection) => void;
  /** This Object's Elements split into its sections (Asana's sections).
   *  Shown when the Display groups by Sections. */
  objectSections?: ListSection[];
  /** Add / rename / move / delete sections and move Elements between them. */
  sectionEditor?: ListSectionEditor;
  /** True when the Object has sections: the list shows (so they can be
   *  filled) even before any Element exists. */
  hasSections?: boolean;
  /** Bumped to open the "Add section" name field ("+ Add" → Section). */
  addSectionSignal?: number;
}

export function ObjectElementsView({
  elements,
  objectId,
  objectName,
  controls,
  elementTypes,
  customColumns,
  onColumnValueChange,
  onAddColumn,
  onEditColumn,
  selectedElementIds,
  onElementRowSelect,
  onSelectObject,
  onSelectElement,
  onRefresh,
  onAddType,
  onRemoveType,
  onAddEmpty,
  onAddElement,
  objectSections,
  sectionEditor,
  hasSections = false,
  addSectionSignal,
}: ObjectElementsViewProps) {
  const handleElementUpdate = async (
    elementId: string,
    updates: Parameters<typeof updateElement>[1],
  ) => {
    try {
      await updateElement(elementId, updates);
      await onRefresh?.();
    } catch (e) {
      console.error('Failed to update element:', e);
    }
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-card">
      {elements.length === 0 && !(controls && hasSections) ? (
        <ElementsEmptyState onAdd={onAddEmpty} />
      ) : (
        <div className="flex-1 min-h-0">
          {controls ? (
            // Shell case: route through the shared <ElementsList /> so
            // filter / grouping behaviour matches the sidebar Elements view.
            <ElementsList
              elements={elements}
              controls={controls}
              objectSections={objectSections}
              sectionEditor={sectionEditor}
              addSectionSignal={addSectionSignal}
              onSelectObject={onSelectObject}
              onSelectElement={onSelectElement}
              onRefresh={onRefresh}
              colStorageKey={`object:${objectId}`}
              elementTypes={elementTypes}
              onAddType={onAddType}
              onRemoveType={onRemoveType}
              customColumns={customColumns}
              onCustomColumnValueChange={onColumnValueChange}
              onAddColumn={onAddColumn}
              onEditColumn={onEditColumn}
              selectedElementIds={selectedElementIds}
              onElementRowSelect={onElementRowSelect}
              onElementUpdateOverride={handleElementUpdate}
              // Every section here belongs to the same Object, but grouping still
              // splits it into status / assignee / label bands — so the section
              // decides what the new Element inherits, not where it lands.
              onAddElement={onAddElement}
            />
          ) : (
            // Stand-alone fallback when no controls are wired (stand-alone
            // embedding). Preserves the single-section layout.
            <ListTable
              sections={[
                { id: '_all', name: objectName, objects: [], elements } satisfies ListSection,
              ]}
              onSelectObject={onSelectObject}
              onSelectElement={onSelectElement}
              hideSectionHeaders
              colStorageKey={`object:${objectId}`}
              elementTypes={elementTypes}
              customColumns={customColumns}
              onCustomColumnValueChange={onColumnValueChange}
              onAddColumn={onAddColumn}
              onEditColumn={onEditColumn}
              onElementUpdate={handleElementUpdate}
              selectedElementIds={selectedElementIds}
              onElementRowSelect={onElementRowSelect}
              onAddElement={onAddElement}
            />
          )}
        </div>
      )}
    </div>
  );
}

function ElementsEmptyState({ onAdd }: { onAdd: () => void }) {
  return (
    <EmptyState
      art="elements"
      title="Add Elements to this Object"
      description="An Element is a unit of execution — anything actionable or worth recording."
      cta="Create Element"
      shortcut="C"
      onCta={onAdd}
    />
  );
}
