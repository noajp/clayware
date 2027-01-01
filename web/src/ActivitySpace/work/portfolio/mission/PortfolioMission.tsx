'use client';

import { useMemo } from 'react';
import { usePortfolioMission } from '@/hooks/portfolioMissionData';
import { useWorkers } from '@/hooks/useSupabase';
import { useNowMinute } from '@/Function/shared/useNow';
import { usePortfolioIntentContext } from '../PortfolioIntent';
import type { MissionContext } from './MissionPanels';
import { MissionExecutionPanel } from './MissionExecution';
import type { BoardOrientation } from '@/Function/shared/boardOrientation';
import type { ElementWithDetails, PortfolioDelegation } from '@/types/database';
import { missionElementRow, type FleetObjectRow, type MissionElementRow, type MissionMeasureRow } from './missionModel';

// The mission part of a Portfolio's Execution tab. Reads the Portfolio's intents from
// the page's PortfolioIntentProvider and the runs, artifacts, approvals and
// dependencies of the Elements under its Objects, once per tab.

export function PortfolioMission({ portfolioId, portfolioName, spaceId, objects, delegation, onDelegationChange, definitionId, onDefinitionChange, onChanged, onOpenObject, orientation, via }: {
  portfolioId: string;
  portfolioName: string;
  delegation: PortfolioDelegation;
  onDelegationChange: (d: PortfolioDelegation) => Promise<void>;
  definitionId: string | null;
  onDefinitionChange: (id: string | null) => Promise<void>;
  spaceId: string | null;
  /** The Portfolio's Objects with their Elements. */
  objects: (FleetObjectRow & { elements?: ElementWithDetails[] })[];
  /** Elements or measures were written: the page re-reads its Objects. */
  onChanged: () => void;
  onOpenObject?: (objectId: string) => void;
  /** The board's orientation, from the page's tabs-row toggle. */
  orientation: BoardOrientation;
  /** Objects that came from a Portfolio under this one, by id: the
   *  Portfolio that holds each, which its cards name. */
  via?: ReadonlyMap<string, { id: string; name: string }>;
}) {
  const intent = usePortfolioIntentContext();
  const { data: workers } = useWorkers();
  // Ticks, so a lease that lapses while the tab is open stops reading as running.
  const now = useNowMinute(true);
  const elements = useMemo<MissionElementRow[]>(() => {
    return objects.flatMap((o) => (o.elements ?? []).map((e) => missionElementRow(e, o.id, now)));
  }, [objects, now]);
  const elementIds = useMemo(() => elements.map((e) => e.id), [elements]);
  // The Elements as the shared card reads them, for the Execution tab.
  const details = useMemo(() => new Map(objects.flatMap((o) => (o.elements ?? []).map((e) => [e.id, e] as const))), [objects]);

  const measures = useMemo<MissionMeasureRow[]>(() => (intent?.data?.subs ?? [])
    .filter((i) => i.kind === 'measure')
    .map((m) => ({ id: m.id, title: m.title, target_value: m.target_value, actual_value: m.actual_value, unit: m.unit, direction: m.direction, measured_at: m.measured_at ?? null })),
  [intent?.data?.subs]);
  const measureIds = useMemo(() => measures.map((m) => m.id), [measures]);
  const mission = usePortfolioMission(portfolioId, elementIds, measureIds);

  const ctx: MissionContext = {
    portfolioId, portfolioName, spaceId,
    canEdit: intent?.canEdit ?? false,
    measures,
    bindings: intent?.data?.bindings ?? [],
    elements,
    mission: mission.data,
    missionLoaded: !mission.loading,
    delegation,
    setDelegation: onDelegationChange,
    definitionId,
    setDefinition: onDefinitionChange,
    refetch: () => { void mission.refetch(); intent?.refetch(); onChanged(); },
    onOpenElement: (elementId) => {
      const object = objects.find((o) => (o.elements ?? []).some((e) => e.id === elementId));
      if (object) onOpenObject?.(object.id);
    },
  };

  return (
      <MissionExecutionPanel ctx={ctx} details={details} orientation={orientation} via={via}
        onOpenObject={onOpenObject}
        objects={objects.map((o) => ({ id: o.id, name: o.name, icon: o.icon ?? null, color: o.color ?? null,
          description: o.description ?? null, type: o.type ?? null, lead_id: o.lead_id ?? null, due_date: o.due_date ?? null }))}
        aiWorkers={workers.filter((w) => w.type === 'ai_agent' && w.status !== 'inactive')}
        people={workers.filter((w) => w.type === 'human' && w.status !== 'inactive')}
        ensureRoot={intent?.ensureRoot ?? (() => Promise.reject(new Error('no intent')))} />
  );
}
