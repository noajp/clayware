'use client';

import { Button } from '@/ui/button';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { MainIsland, type IslandCrumb } from '@/Function/shared/MainIsland';
import { unitPath } from '@/Function/team/orgUnits';
import { useOrgUnits } from '@/hooks/orgUnitData';
import { useTeamRoster } from '@/hooks/useTeamRoster';
import { ElementDrilldown } from '@/ActivitySpace/work/execution/element/ElementDrilldown';
import { ResourceView } from '@/ActivitySpace/work/people/workload/ResourceView';
import type { NavigationState } from '@/types/navigation';
import { PersonProfile } from './TeamView';
import { AddTeamMember, UnitPanel, WorkerUnits } from './UnitPanel';
import { AddSpaceMember, SpaceMembers } from './SpaceMembers';

/**
 * Team: Everyone first — the Space's people and AI agents as a table; a team
 * chosen in the sidebar opens its page — the teams inside it and its
 * members; a Worker, their load with their profile — their units, capacity,
 * skills, what they are on. The header's path runs Everyone (or the teams down to the open one)
 * › the Worker.
 */
export function PeopleView({ workerId, unitId, onNavigate, onViewChange }: {
  workerId?: string | null;
  unitId?: string | null;
  onNavigate: (nav: Partial<NavigationState>) => void;
  onViewChange?: (view: string) => void;
}) {
  const { t } = useI18n();
  const roster = useTeamRoster();
  const { units, members } = useOrgUnits();
  const unit = unitId ? units.find((u) => u.id === unitId) ?? null : null;
  const openUnit = (id: string) => onNavigate({ unitId: id, workerId: null });
  const openWorker = (id: string) => onNavigate({ workerId: id, unitId: unit?.id ?? null });

  const path: IslandCrumb[] = [
    // The path starts where the sidebar's row does: Everyone, or the team's own path.
    ...(unit ? [] : [{ id: 'people', label: t('Everyone'), onClick: workerId ? () => onNavigate({ workerId: null, unitId: null }) : undefined }]),
    ...(unit ? unitPath(units, unit.id).map((u) => ({ id: u.id, label: u.name, onClick: u.id !== unit.id || workerId ? () => openUnit(u.id) : undefined })) : []),
    ...(workerId ? [{ id: 'worker', label: roster.workers.find((w) => w.id === workerId)?.name ?? '' }] : []),
  ];

  return (
    <ElementDrilldown label={t('Team')} onNavigate={onNavigate} onViewChange={onViewChange}>
      {openElement => roster.error ? (
        <MainIsland crumbs={path}>
          <div role="alert" className="flex items-center gap-2 px-6 py-4 text-[13px] text-[var(--status-danger)]">
            {t('Could not load the team.')} <Button size="xs" variant="secondary" onClick={() => void roster.refresh()}>{t('Retry')}</Button>
          </div>
        </MainIsland>
      ) : roster.loading ? (
        <MainIsland crumbs={path}>
          <p role="status" className="px-6 py-4 text-[13px] text-muted-foreground">{t('Loading team…')}</p>
        </MainIsland>
      ) : unit && !workerId ? (
        // A team opens on its members, not on their load.
        <MainIsland crumbs={path} count={members.filter((m) => m.unit_id === unit.id).length || undefined}
          actions={<AddTeamMember unitId={unit.id} />}>
          <div className="min-h-0 flex-1 overflow-auto">
            <UnitPanel unitId={unit.id} onOpenUnit={openUnit} onOpenWorker={openWorker} />
          </div>
        </MainIsland>
      ) : !workerId ? (
        // Everyone: the Space's people and AI agents as a table.
        <MainIsland crumbs={path} count={roster.entries.length || undefined}
          actions={<AddSpaceMember entries={roster.entries} />}>
          <div className="min-h-0 flex-1 overflow-auto">
            <SpaceMembers entries={roster.entries} onOpenWorker={openWorker} />
          </div>
        </MainIsland>
      ) : (
        <ResourceView
          title="Team"
          path={path}
          roster={roster.workers}
          workerId={workerId}
          onClearWorker={() => onNavigate({ workerId: null })}
          onElementClick={element => openElement(element.id)}
          below={<>
            <WorkerUnits workerId={workerId} onOpenUnit={openUnit} />
            <PersonProfile workerId={workerId} onOpenElement={openElement} />
          </>}
        />
      )}
    </ElementDrilldown>
  );
}
