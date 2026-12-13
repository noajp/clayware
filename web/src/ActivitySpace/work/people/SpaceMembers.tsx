'use client';

import { useState } from 'react';
import { Plus } from '@/ui/icons';
import { Button } from '@/ui/button';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { useSpaceRole } from '@/Function/space/data';
import { InviteUserDialog } from '@/Function/settings/InviteUserDialog';
import { FONT } from '@/shared/designTokens';
import type { TeamRosterEntry } from '@/Function/team/teamRoster';
import { MemberTable, RoleChip } from './UnitPanel';

/** Owners first, then members, guests, and the Workers here through an
 *  Object or an assignment. */
const rank = (e: TeamRosterEntry) => e.spaceRole === 'owner' ? 0 : e.spaceRole ? 1 : e.isMember ? 2 : 3;

/**
 * Everyone: the people and AI agents of the Space as a table — name, email,
 * and their place in the Space (owner, member, guest, or here through an
 * Object or an assignment).
 */
export function SpaceMembers({ entries, onOpenWorker }: {
  entries: TeamRosterEntry[];
  onOpenWorker: (workerId: string) => void;
}) {
  const { t } = useI18n();
  if (entries.length === 0) return <p className={`${FONT.sm} py-3 pl-[30px] pr-6 text-muted-foreground`}>{t('No members yet.')}</p>;
  const rows = [...entries].sort((a, b) => rank(a) - rank(b) || a.worker.name.localeCompare(b.worker.name));
  return (
    <div className="py-3 pl-[30px] pr-6">
      <MemberTable className="-mx-2" onOpenWorker={onOpenWorker} rows={rows.map((e) => ({
        worker: e.worker,
        role: <RoleChip strong={e.spaceRole === 'owner'}>
          {t(e.spaceRole === 'owner' ? 'Space owner' : e.spaceRole ? 'Member' : e.membership)}
        </RoleChip>,
      }))} />
    </div>
  );
}

/** "+ Add a member" for Everyone's header: invites someone to the Space.
 *  Only the Space's owners invite. */
export function AddSpaceMember({ entries }: { entries: TeamRosterEntry[] }) {
  const { t } = useI18n();
  const spaceId = useActiveSpaceId();
  const isOwner = useSpaceRole(spaceId) === 'owner';
  const [open, setOpen] = useState(false);
  if (!isOwner || !spaceId) return null;
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}><Plus size={14} />{t('Add a member')}</Button>
      {open && (
        <InviteUserDialog to={{ scope: 'space', id: spaceId }}
          existingMemberIds={new Set(entries.flatMap((e) => e.spaceRole && e.worker.user_id ? [e.worker.user_id] : []))}
          onClose={() => setOpen(false)} onInvited={() => setOpen(false)} />
      )}
    </>
  );
}
