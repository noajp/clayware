'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { MoreHorizontal, Network, Plus, Users } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { SidebarRow, SidebarRowAction, SidebarTitle } from '@/Function/shared/SidebarRow';
import { DisclosureTriangle } from '@/Function/shared/DisclosureTriangle';
import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import { MORE_BUTTON } from '@/Function/shared/ActionMenus';
import { appDialog } from '@/Function/shared/appDialogStore';
import { useQuickCreateCard } from '@/Function/shared/QuickCreatePopup';
import { DropdownMenu, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { MenuShell, MENU_SEPARATOR } from '@/Function/shared/menu';
import { moveTargets, unitPath, unitsInTreeOrder } from '@/Function/team/orgUnits';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { useSpaceRole } from '@/Function/space/data';
import { useOrgUnitActions, useOrgUnits, type OrgUnit } from '@/hooks/orgUnitData';
import { useTeamRoster } from '@/hooks/useTeamRoster';
import type { Worker } from '@/types/database';
import type { NavigationState } from '@/types/navigation';
import { MenuIcon } from '@/ui/icons/MenuIcon';

/**
 * The Team sidebar: its title with search and "+" beside it, Everyone, then
 * every team side by side. Teams nest, but here they are listed flat, each
 * just after the team it is in (its path is the row's tooltip). A team opens
 * its page and unfolds onto its members; pressed again, it folds. Whoever is
 * in no team is under Everyone. A team is who someone answers to; where they
 * work is an Object, under Activity. The Space's owners make, nest and move
 * the teams. (Stored as org units.)
 */
export function TeamList({ navigation, onOpen, actions }: {
  /** The Team screen's focus, or undefined when Team is not the open screen. */
  navigation: Pick<NavigationState, 'workerId' | 'unitId'> | undefined;
  onOpen: (nav: Pick<NavigationState, 'workerId' | 'unitId'>) => void;
  /** The sidebar's own buttons beside the title (search); "+" follows them. */
  actions?: ReactNode;
}) {
  const { t } = useI18n();
  const roster = useTeamRoster();
  const { units, members } = useOrgUnits();
  const canArrange = useSpaceRole(useActiveSpaceId()) === 'owner';
  const create = useOrgUnitActions().create;
  const workerFocus = navigation ? navigation.workerId ?? null : undefined;
  const unitFocus = navigation ? navigation.unitId ?? null : undefined;

  const workers = useMemo(() => new Map<string, Worker>(roster.workers.map((w) => [w.id, w])), [roster.workers]);
  const byName = (ids: Iterable<string>) => [...new Set(ids)].filter((id) => workers.has(id))
    .sort((a, b) => workers.get(a)!.name.localeCompare(workers.get(b)!.name));
  const flat = useMemo(() => unitsInTreeOrder(units), [units]);

  // A new team, top-level or inside one: the quick-create card.
  const teamCard = useQuickCreateCard<string | null>({
    icon: <Network size={12} />, contextLabel: t('New team'), ariaLabel: t('Quick add team'),
    namePlaceholder: t('Team name…'), description: false,
    onSubmit: async ({ name }, parentId) => {
      const u = await create.mutateAsync({ name, parentId });
      onOpen({ unitId: u.id, workerId: null });
    },
  });
  const newTeam = (parentId: string | null) => teamCard.open(parentId);
  const person = (id: string, unitId: string) => (
    <SidebarRow key={`${unitId}:${id}`} size="sm" active={workerFocus === id && unitFocus === unitId}
      icon={<WorkerAvatar worker={workers.get(id)!} size={16} />} label={workers.get(id)!.name}
      onClick={() => onOpen({ workerId: id, unitId })} />
  );

  return (
    <div className="pb-4">
      {teamCard.card}
      <SidebarTitle title={t('Team')} actions={<>
        {actions}
        {canArrange && (
          <SidebarRowAction label={t('New team')} onClick={() => void newTeam(null)}><Plus size={14} /></SidebarRowAction>
        )}
      </>} />
      <div className="space-y-0.5">
        <SidebarRow active={workerFocus === null && unitFocus === null} icon={<Users size={16} />} label={t('Everyone')}
          meta={workers.size || null} onClick={() => onOpen({ workerId: null, unitId: null })} />
        {flat.map((u) => (
          <TeamRow key={u.id} unit={u} units={units} unitFocus={unitFocus} workerFocus={workerFocus} canArrange={canArrange}
            memberIds={byName(members.filter((m) => m.unit_id === u.id).map((m) => m.worker_id))}
            person={person} onOpen={(id) => onOpen({ unitId: id, workerId: null })} onNew={(id) => void newTeam(id)} />
        ))}
      </div>
    </div>
  );
}

/** "…" shows when the row is hovered or focused, or its menu is open; always on touch. */
const ON_ROW_HOVER = 'opacity-0 focus-visible:opacity-100 group-hover/srow:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100';

/** One team: its row (opens its page and unfolds its members; pressed again,
 *  folds them; "…" makes a team inside, renames, moves and deletes it), then
 *  its own members when unfolded. */
function TeamRow({ unit, units, unitFocus, workerFocus, canArrange, memberIds, person, onOpen, onNew }: {
  unit: OrgUnit; units: OrgUnit[]; unitFocus: string | null | undefined; workerFocus: string | null | undefined;
  canArrange: boolean; memberIds: string[];
  person: (workerId: string, unitId: string) => ReactNode;
  onOpen: (unitId: string) => void; onNew: (parentId: string) => void;
}) {
  const { t } = useI18n();
  const holdsFocus = unitFocus === unit.id;
  const [open, setOpen] = useState(holdsFocus);
  // Focus moving onto this team (from the main pane) unfolds it.
  const [heldFocus, setHeldFocus] = useState(holdsFocus);
  if (holdsFocus !== heldFocus) {
    setHeldFocus(holdsFocus);
    if (holdsFocus) setOpen(true);
  }
  const { update, remove } = useOrgUnitActions();
  const focused = holdsFocus && workerFocus === null;
  const hasMembers = memberIds.length > 0;
  const path = unitPath(units, unit.id).map((u) => u.name).join(' › ');
  const targets = canArrange ? moveTargets(units, unit.id) : { top: false, units: [] };
  const moveTo = (parentId: string | null) => update.mutate({ id: unit.id, patch: { parent_id: parentId } });
  return (
    <div>
      <SidebarRow active={focused} icon={<Network size={16} />} label={unit.name} title={path}
        meta={memberIds.length || null}
        buttonProps={hasMembers ? { 'aria-expanded': open } : undefined}
        onClick={() => {
          if (focused && open) { setOpen(false); return; }
          setOpen(true);
          onOpen(unit.id);
        }}
        actions={<>
          {canArrange && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label={t('Team actions')} title={t('Team actions')}
                  className={`${MORE_BUTTON} ${ON_ROW_HOVER}`}><MoreHorizontal size={14} /></button>
              </DropdownMenuTrigger>
              <MenuShell as="dropdown" align="start">
                <DropdownMenuItem onSelect={() => onNew(unit.id)}><MenuIcon name="add" />{t('New team inside')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={async () => {
                  const name = (await appDialog.prompt(t('Team name'), unit.name))?.trim();
                  if (name && name !== unit.name) update.mutate({ id: unit.id, patch: { name } });
                }}><MenuIcon name="rename" />{t('Rename')}</DropdownMenuItem>
                {(targets.top || targets.units.length > 0) && (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger><MenuIcon name="move" />{t('Move into')}</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="max-h-[320px] overflow-auto">
                      {targets.top && <DropdownMenuItem onSelect={() => moveTo(null)}>{t('Top level')}</DropdownMenuItem>}
                      {targets.units.map((u) => (
                        <DropdownMenuItem key={u.id} onSelect={() => moveTo(u.id)}>
                          <Network size={14} className="text-muted-foreground" /><span className="truncate">{u.name}</span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                )}
                <div className={MENU_SEPARATOR} />
                <DropdownMenuItem onSelect={async () => {
                  if (!await appDialog.confirm(t('Delete the team “{name}”? Its members stay in the Space.', { name: unit.name }))) return;
                  remove.mutate(unit.id);
                }}><MenuIcon name="delete" />{t('Delete')}</DropdownMenuItem>
              </MenuShell>
            </DropdownMenu>
          )}
          {hasMembers && (
            <SidebarRowAction label={t(open ? 'Collapse {name}' : 'Expand {name}', { name: unit.name })} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              <DisclosureTriangle open={open} />
            </SidebarRowAction>
          )}
        </>} />
      {open && hasMembers && (
        <div className="mt-0.5 space-y-0.5 pl-4">
          {memberIds.map((id) => person(id, unit.id))}
        </div>
      )}
    </div>
  );
}
