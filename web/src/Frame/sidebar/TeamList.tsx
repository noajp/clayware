'use client';

import { useMemo, type ReactNode } from 'react';
import { MoreHorizontal, Network, Plus, Users } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { SidebarRow, SidebarRowAction, SidebarTitle } from '@/Function/shared/SidebarRow';
import { MORE_BUTTON } from '@/Function/shared/ActionMenus';
import { appDialog } from '@/Function/shared/appDialogStore';
import { useQuickCreateCard } from '@/Function/shared/QuickCreatePopup';
import { DropdownMenu, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { MenuShell, MENU_SEPARATOR } from '@/Function/shared/menu';
import { moveTargets, unitPath, unitsInTreeOrder } from '@/Function/team/orgUnits';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { useSpaceRole } from '@/Function/space/data';
import { useOrgUnitActions, useOrgUnits, type OrgUnit } from '@/hooks/orgUnitData';
import type { NavigationState } from '@/types/navigation';
import { MenuIcon } from '@/ui/icons/MenuIcon';

/**
 * The Team sidebar: its title with search and "+" beside it, Everyone, then
 * every team side by side. Teams nest, but here they are listed flat, each
 * just after the team it is in (its path is the row's tooltip). A team opens
 * its page, where its members are. Whoever is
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
  const { units } = useOrgUnits();
  const canArrange = useSpaceRole(useActiveSpaceId()) === 'owner';
  const create = useOrgUnitActions().create;
  const workerFocus = navigation ? navigation.workerId ?? null : undefined;
  const unitFocus = navigation ? navigation.unitId ?? null : undefined;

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
          onClick={() => onOpen({ workerId: null, unitId: null })} />
        {flat.map((u) => (
          <TeamRow key={u.id} unit={u} units={units} active={unitFocus === u.id} canArrange={canArrange}
            onOpen={(id) => onOpen({ unitId: id, workerId: null })} onNew={(id) => void newTeam(id)} />
        ))}
      </div>
    </div>
  );
}

/** "…" shows when the row is hovered or focused, or its menu is open; always on touch. */
const ON_ROW_HOVER = 'opacity-0 focus-visible:opacity-100 group-hover/srow:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100';

/** One team: its row (opens its page; "…" makes a team inside, renames,
 *  moves and deletes it). */
function TeamRow({ unit, units, active, canArrange, onOpen, onNew }: {
  unit: OrgUnit; units: OrgUnit[]; active: boolean; canArrange: boolean;
  onOpen: (unitId: string) => void; onNew: (parentId: string) => void;
}) {
  const { t } = useI18n();
  const { update, remove } = useOrgUnitActions();
  const path = unitPath(units, unit.id).map((u) => u.name).join(' › ');
  const targets = canArrange ? moveTargets(units, unit.id) : { top: false, units: [] };
  const moveTo = (parentId: string | null) => update.mutate({ id: unit.id, patch: { parent_id: parentId } });
  return (
    <div>
      <SidebarRow active={active} icon={<Network size={16} />} label={unit.name} title={path}
        onClick={() => onOpen(unit.id)}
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
        </>} />
    </div>
  );
}
