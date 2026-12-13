'use client';

import { Dialog, DialogContent, DialogTitle } from '@/ui/dialog';
import { useState } from 'react';
import { UserMinus, UserPlus } from '@/ui/icons';
import { appDialog } from '@/Function/shared/appDialogStore';
import { removeObjectPerson, setObjectPersonRole, useObjectPeople, type ObjectPerson } from '@/hooks/objectMembersData';
import { useCurrentUserId } from '@/providers/authContext';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { FONT } from '@/shared/designTokens';
import { useScopeInvitations, useWhenInvitationsSettle } from '@/Function/membership/invitations';
import { PendingInviteRows } from '@/Function/membership/PendingInviteRows';
import { InviteUserDialog } from '@/Function/settings/InviteUserDialog';
import { SelectControl } from '@/Function/settings/SettingsControls';
import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import type { ManagedObject } from '@/Function/shared/objectArchive';
import { Button } from '@/ui/button';
import { useManagesObject } from './ArchivedObjects';

// "Who has access to this Object" — opened from the Object's ⋯ menu
// (ObjectMembersDialog). Lists who is on it. The people who
// manage it invite (a member of the Space or anyone else; they join when they
// accept, ADR 0029), say whether a guest works in it or only looks on, and
// take people off. Anyone takes themselves off.

const ROLE_LABEL: Record<string, string> = { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'View only' };
const GUEST_ROLES = { 'Can edit': 'member', 'View only': 'viewer' } as const;
const guestRole = (role: string): keyof typeof GUEST_ROLES => (role === 'viewer' ? 'View only' : 'Can edit');

function ObjectMembersPanel({ object }: { object: ManagedObject }) {
  const userId = useCurrentUserId();
  const { t } = useI18n();
  const query = useObjectPeople(object);
  const [showAdd, setShowAdd] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const { invitees, refetch: refetchInvitees } = useScopeInvitations('object', object.id);
  const manages = useManagesObject()(object);
  useWhenInvitationsSettle(invitees, () => void query.refetch());
  const people = query.data?.people ?? [];

  const run = async (person: ObjectPerson, write: () => Promise<void>) => {
    setBusyId(person.userId);
    setError(null);
    try {
      await write();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Something went wrong while saving.'));
    } finally {
      setBusyId(null);
    }
  };
  const remove = async (person: ObjectPerson) => {
    if (!await appDialog.confirm(person.userId === userId ? t('Leave this Object?') : t('Remove this member from the Object?'))) return;
    await run(person, () => removeObjectPerson(object.id, person.userId));
  };

  return (
    <div>
      <div>
        <div className="mb-4 flex items-end justify-between gap-3 pr-7">
          <div>
            <DialogTitle className={`${FONT.lg} text-foreground`}>
              {t('Members ({n})', { n: people.length })}
            </DialogTitle>
            <p className="text-[12px] text-muted-foreground">
              {t('People with access to this Object.')}
            </p>
          </div>
          {manages && (
            <Button type="button" variant="secondary" onClick={() => { setError(null); setShowAdd(true); }}>
              <UserPlus size={14} />{t('Invite')}
            </Button>
          )}
        </div>
        {error && <p role="alert" className="mb-3 text-[12px] text-[var(--status-danger)]">{error}</p>}
        {query.error && <p role="alert" className="mb-3 text-[12px] text-[var(--status-danger)]">{t('Could not load. Reload the page to try again.')}</p>}

        {query.isPending ? (
          <div className="py-8 text-center text-[12px] leading-4 text-muted-foreground">{t('Loading…')}</div>
        ) : (
          <div>
            {people.length === 0 && (
              <p className="px-2 py-2 text-[13px] text-muted-foreground">
                {t('No members yet.')}
              </p>
            )}
            {people.map((person) => {
              const self = person.userId === userId;
              // Someone who only looks on stays changeable after joining the Space.
              const roleChoice = person.guest || person.role === 'viewer';
              return (
                <div key={person.userId} className="flex items-center gap-3 rounded-md px-2 py-2 transition-colors hover:bg-muted/40">
                  <WorkerAvatar worker={{ name: person.name ?? t('Member'), avatar_url: person.avatarUrl }} size={32} className="ring-border/70" />
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-medium text-foreground truncate">
                      {person.name ?? t('Member')}
                      {self && <span className="ml-1.5 text-[11px] text-muted-foreground">{t('(you)')}</span>}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {person.guest ? t('Guest access') : t(ROLE_LABEL[person.role] ?? person.role)}
                    </div>
                  </div>
                  {roleChoice && (manages && !self && (person.role === 'member' || person.role === 'viewer') ? (
                    <SelectControl value={guestRole(person.role)} options={Object.keys(GUEST_ROLES)} disabled={busyId !== null}
                      onChange={(label) => {
                        const role = GUEST_ROLES[label as keyof typeof GUEST_ROLES];
                        if (role !== person.role) void run(person, () => setObjectPersonRole(object.id, person.userId, role));
                      }} />
                  ) : (
                    <span className="text-[12px] text-muted-foreground">{t(guestRole(person.role))}</span>
                  ))}
                  {self ? (
                    <Button type="button" variant="ghost" size="xs" disabled={busyId !== null} onClick={() => void remove(person)}>
                      {t('Leave Object')}
                    </Button>
                  ) : manages && (
                    <Button type="button" variant="ghost" size="icon-xs" disabled={busyId !== null} onClick={() => void remove(person)}
                      title={t('Remove member')} aria-label={t('Remove member')}>
                      <UserMinus size={14} />
                    </Button>
                  )}
                </div>
              );
            })}
            <PendingInviteRows
              invitees={invitees}
              canCancel={(i) => manages || i.invitedBy === userId}
              onChanged={() => void refetchInvitees()}
            />
          </div>
        )}

        {showAdd && (
          <InviteUserDialog
            to={{ scope: 'object', id: object.id }}
            suggestions={query.data?.others}
            existingMemberIds={new Set(people.map((person) => person.userId))}
            pendingInviteeIds={new Set(invitees.map((i) => i.userId))}
            onClose={() => setShowAdd(false)}
            onInvited={() => { setShowAdd(false); void refetchInvitees(); }}
          />
        )}
      </div>
    </div>
  );
}

/** The Object's people in a dialog, opened from its ⋯ menu. */
export function ObjectMembersDialog({ object, onClose }: { object: ManagedObject; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent aria-describedby={undefined}>
        <ObjectMembersPanel object={object} />
      </DialogContent>
    </Dialog>
  );
}
