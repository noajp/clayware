'use client';

import { Network, Plus } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { FONT } from '@/shared/designTokens';
import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import { childUnits, membersBelow, unitsOf } from '@/Function/team/orgUnits';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { useSpaceRole } from '@/Function/space/data';
import { useOrgUnitActions, useOrgUnits } from '@/hooks/orgUnitData';
import { useTeamRoster } from '@/hooks/useTeamRoster';
import { Button } from '@/ui/button';
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger, MenuCheck } from '@/ui/dropdown-menu';
import { MenuShell, MENU_SEPARATOR } from '@/Function/shared/menu';
import { MenuIcon } from '@/ui/icons/MenuIcon';
import type { ReactNode } from 'react';
import type { Worker } from '@/types/database';


/**
 * A team's page: the teams inside it, then its members as a table — name (and what they do), email, and their role in the
 * team (lead or member). Its owners add members from the Space's Workers;
 * the role's menu makes one the lead or takes them out of the team. Everyone
 * else reads it.
 */
export function UnitPanel({ unitId, onOpenUnit, onOpenWorker }: {
  unitId: string;
  onOpenUnit: (unitId: string) => void;
  onOpenWorker: (workerId: string) => void;
}) {
  const { t } = useI18n();
  const { units, members } = useOrgUnits();
  const { workers } = useTeamRoster();
  const canArrange = useSpaceRole(useActiveSpaceId()) === 'owner';
  const { update, removeMember } = useOrgUnitActions();
  const unit = units.find((u) => u.id === unitId);
  if (!unit) return null;
  const direct = new Set(members.filter((m) => m.unit_id === unit.id).map((m) => m.worker_id));
  const children = childUnits(units, unit.id);
  const byName = (a: Worker, b: Worker) => a.name.localeCompare(b.name);
  // The lead first, then by name.
  const rows = workers.filter((w) => direct.has(w.id))
    .sort((a, b) => Number(b.id === unit.lead_worker_id) - Number(a.id === unit.lead_worker_id) || byName(a, b));
  const setLead = (workerId: string | null) => update.mutate({ id: unit.id, patch: { lead_worker_id: workerId } });

  return (
    <div className="space-y-6 py-3 pl-[30px] pr-6">
      {children.length > 0 && (
        <section className="space-y-1">
          <h3 className={`${FONT.sm} font-medium text-foreground`}>{t('Teams inside')}</h3>
          <div className="-mx-2">
            {children.map((c) => (
              <button key={c.id} type="button" onClick={() => onOpenUnit(c.id)}
                className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-muted/40">
                <Network size={14} className="text-muted-foreground" />
                <span className={`${FONT.sm} min-w-0 flex-1 truncate text-foreground`}>{c.name}</span>
                <span className="text-[12px] tabular-nums text-muted-foreground">{membersBelow(units, members, c.id).length}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section>
        {children.length > 0 && (
          <div className="flex h-8 items-center gap-2">
            <h3 className={`${FONT.sm} font-medium text-foreground`}>{t('Members')}</h3>
            <span className="text-[12px] tabular-nums text-muted-foreground">{rows.length}</span>
          </div>
        )}
        {rows.length === 0 ? (
          <p className={`${FONT.sm} mt-1 text-muted-foreground`}>{canArrange ? t('No members yet. Add the people and AI agents who belong here.') : t('No members yet.')}</p>
        ) : (
          <MemberTable className="-mx-2 mt-1" onOpenWorker={onOpenWorker} rows={rows.map((w) => {
            const isLead = w.id === unit.lead_worker_id;
            const role = isLead ? t('Team lead') : t('Member');
            return {
              worker: w,
              role: canArrange ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" aria-label={t('Role of {name}: {role}', { name: w.name, role })}
                      className={`${ROLE_CHIP} ${isLead ? ROLE_STRONG : ROLE_PLAIN} hover:brightness-95`}>{role}</button>
                  </DropdownMenuTrigger>
                  <MenuShell as="dropdown" align="start">
                    <DropdownMenuItem onSelect={() => setLead(w.id)}>{t('Team lead')}{isLead && <MenuCheck />}</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => { if (isLead) setLead(null); }}>{t('Member')}{!isLead && <MenuCheck />}</DropdownMenuItem>
                    <div className={MENU_SEPARATOR} />
                    <DropdownMenuItem onSelect={() => {
                      if (isLead) setLead(null);
                      removeMember.mutate({ unitId: unit.id, workerId: w.id });
                    }}><MenuIcon name="delete" />{t('Remove from the team')}</DropdownMenuItem>
                  </MenuShell>
                </DropdownMenu>
              ) : <RoleChip strong={isLead}>{role}</RoleChip>,
            };
          })} />
        )}
      </section>
    </div>
  );
}

/** "+ Add a member" for the team page's header: the Space's Workers not in
 *  the team yet. Only the Space's owners arrange teams. */
export function AddTeamMember({ unitId }: { unitId: string }) {
  const { t } = useI18n();
  const { members } = useOrgUnits();
  const { workers } = useTeamRoster();
  const canArrange = useSpaceRole(useActiveSpaceId()) === 'owner';
  const { addMember } = useOrgUnitActions();
  const direct = new Set(members.filter((m) => m.unit_id === unitId).map((m) => m.worker_id));
  const outside = workers.filter((w) => !direct.has(w.id)).sort((a, b) => a.name.localeCompare(b.name));
  if (!canArrange || outside.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm"><Plus size={14} />{t('Add a member')}</Button>
      </DropdownMenuTrigger>
      <MenuShell as="dropdown" align="end" className="max-h-[320px] overflow-auto">
        {outside.map((w) => (
          <DropdownMenuItem key={w.id} onSelect={() => addMember.mutate({ unitId, workerId: w.id })}>
            <WorkerAvatar worker={w} size={18} /><span className="truncate">{w.name}</span>
          </DropdownMenuItem>
        ))}
      </MenuShell>
    </DropdownMenu>
  );
}

/** Name takes what is left; email and role keep a readable width. */
const MEMBER_GRID = 'grid grid-cols-[minmax(0,1fr)_minmax(104px,240px)_minmax(104px,160px)] items-center gap-3 px-2';
const ROLE_CHIP = 'inline-flex h-6 max-w-full items-center truncate rounded-[6px] px-2 text-[12px] font-medium';
/** The role that leads (a team's lead, the Space's owner) in the key colour. */
const ROLE_STRONG = 'bg-[var(--accent-subtle)] text-[var(--accent-default)]';
const ROLE_PLAIN = 'bg-[var(--surface-strong)] text-muted-foreground';

export function RoleChip({ strong, children }: { strong?: boolean; children: ReactNode }) {
  return <span className={`${ROLE_CHIP} ${strong ? ROLE_STRONG : ROLE_PLAIN}`}>{children}</span>;
}

/** People as a table: name (with what they do, or "AI agent"), email, role.
 *  The name opens the Worker. */
export function MemberTable({ rows, onOpenWorker, className }: {
  rows: { worker: Worker; role: ReactNode }[];
  onOpenWorker: (workerId: string) => void;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <div role="table" aria-label={t('Members')} className={className}>
      <div role="row" className={`${MEMBER_GRID} h-8 text-[12px] text-muted-foreground`}>
        <span role="columnheader">{t('Name')}</span>
        <span role="columnheader">{t('Email')}</span>
        <span role="columnheader">{t('Role')}</span>
      </div>
      {rows.map(({ worker: w, role }) => {
        const sub = w.type === 'ai_agent' ? t('AI agent') : w.role;
        return (
          <div key={w.id} role="row" className={`${MEMBER_GRID} min-h-12 rounded-md py-1.5 hover:bg-muted/40`}>
            <button role="cell" type="button" onClick={() => onOpenWorker(w.id)} className="flex min-w-0 items-center gap-3 text-left">
              <WorkerAvatar worker={w} size={28} />
              <span className="min-w-0">
                <span className={`${FONT.sm} block truncate font-medium text-foreground`}>{w.name}</span>
                {sub && <span className="block truncate text-[12px] text-muted-foreground">{sub}</span>}
              </span>
            </button>
            <span role="cell" className={`${FONT.sm} truncate text-muted-foreground`}>{w.email ?? '—'}</span>
            <span role="cell" className="min-w-0">{role}</span>
          </div>
        );
      })}
    </div>
  );
}

/** The units a Worker belongs to, for their profile; each opens its unit. */
export function WorkerUnits({ workerId, onOpenUnit }: { workerId: string; onOpenUnit: (unitId: string) => void }) {
  const { t } = useI18n();
  const { units, members } = useOrgUnits();
  const mine = unitsOf(units, members, workerId);
  if (!units.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 pl-[30px] pr-6 pt-5">
      <span className={`${FONT.sm} mr-1 text-muted-foreground`}>{t('Teams')}</span>
      {mine.length === 0 ? <span className={`${FONT.sm} text-muted-foreground`}>{t('Not in a team')}</span>
        : mine.map((u) => (
          <button key={u.id} type="button" onClick={() => onOpenUnit(u.id)}
            className="flex h-6 items-center gap-1 rounded-full bg-[var(--surface-strong)] px-2 text-[12px] text-foreground hover:bg-muted">
            <Network size={12} className="text-muted-foreground" />{u.name}
          </button>
        ))}
    </div>
  );
}
