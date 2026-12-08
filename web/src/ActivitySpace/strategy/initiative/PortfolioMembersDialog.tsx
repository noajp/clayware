'use client';

import { useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@/ui/dialog';
import { UserMinus, UserPlus } from '@/ui/icons';
import { appDialog } from '@/Function/shared/appDialogStore';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { FONT } from '@/shared/designTokens';
import { useScopeInvitations, useWhenInvitationsSettle } from '@/Function/membership/invitations';
import { PendingInviteRows } from '@/Function/membership/PendingInviteRows';
import { InviteUserDialog } from '@/Function/settings/InviteUserDialog';
import { SelectControl } from '@/Function/settings/SettingsControls';
import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import {
  removePortfolioPerson, setPortfolioPersonRole, usePortfolioPeople,
  type PortfolioPerson, type PortfolioRole,
} from '@/hooks/portfolioMembersData';
import { useCurrentUserId } from '@/providers/authContext';
import { Button } from '@/ui/button';
import { usePortfolioAccess, usePortfolioAncestors } from './usePortfolioAccess';

// "Who is on this Portfolio" — opened from the Portfolio's ⋯ menu. Its members
// are on every Object in it and in the Portfolios nested in it, with the same
// role; the members of the Portfolios it is nested in are on it too, listed
// below its own and changed where they were added. The people who manage it
// invite (a member of the Space or anyone else; they join when they accept,
// ADR 0029), set roles and take people off. Anyone takes themselves off.
// An Object's own members stay on its ⋯ menu.

/** The roles a member of the Space can hold: they already read all of it. */
const SPACE_ROLES: Record<string, PortfolioRole> = { Owner: 'owner', Admin: 'admin', 'Can edit': 'member' };
/** A guest's: someone from outside the Space works in it or only looks on. */
const GUEST_ROLES: Record<string, PortfolioRole> = { 'Can edit': 'member', 'View only': 'viewer' };
const ROLE_LABEL: Record<PortfolioRole, string> = { owner: 'Owner', admin: 'Admin', member: 'Can edit', viewer: 'View only' };

interface PortfolioRef {
  id: string;
  name: string;
  parentIds: string[];
  created_by: string | null;
  activity_space_id?: string | null;
  vision_id?: string | null;
}

function PortfolioMembersPanel({ portfolio }: { portfolio: PortfolioRef }) {
  const userId = useCurrentUserId();
  const { t } = useI18n();
  const ancestors = usePortfolioAncestors(portfolio.parentIds);
  const query = usePortfolioPeople({ id: portfolio.id, activity_space_id: portfolio.activity_space_id, ancestors });
  const manages = usePortfolioAccess(portfolio.activity_space_id).manages(portfolio);
  const { invitees, refetch: refetchInvitees } = useScopeInvitations('strategy', portfolio.id);
  useWhenInvitationsSettle(invitees, () => void query.refetch());
  const [showAdd, setShowAdd] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const people = query.data?.people ?? [];
  const inherited = query.data?.inherited ?? [];

  const run = async (person: PortfolioPerson, write: () => Promise<void>) => {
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
  const remove = async (person: PortfolioPerson) => {
    if (!await appDialog.confirm(person.userId === userId ? t('Leave this Portfolio?') : t('Remove this member from the Portfolio?'))) return;
    await run(person, () => removePortfolioPerson(portfolio.id, person.userId));
  };

  const row = (person: PortfolioPerson, own: boolean) => {
    const self = person.userId === userId;
    const choices = person.guest ? GUEST_ROLES : SPACE_ROLES;
    const label = Object.keys(choices).find((key) => choices[key] === person.role);
    return (
      <div key={`${own ? 'own' : 'via'}-${person.userId}`} className="flex items-center gap-3 rounded-md px-2 py-2 transition-colors hover:bg-muted/40">
        <WorkerAvatar worker={{ name: person.name ?? t('Member'), avatar_url: person.avatarUrl }} size={32} className="ring-border/70" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium text-foreground">
            {person.name ?? t('Member')}
            {self && <span className="ml-1.5 text-[11px] text-muted-foreground">{t('(you)')}</span>}
          </div>
          <div className="truncate text-[11px] text-muted-foreground">
            {person.via ? t('Through {name}', { name: person.via.name }) : person.guest ? t('Guest access') : t('Member of the Space')}
          </div>
        </div>
        {own && manages && !self && label ? (
          <SelectControl value={label} options={Object.keys(choices)} disabled={busyId !== null}
            onChange={(next) => {
              const role = choices[next];
              if (role && role !== person.role) void run(person, () => setPortfolioPersonRole(portfolio.id, person.userId, role));
            }} />
        ) : (
          <span className="text-[12px] text-muted-foreground">{t(ROLE_LABEL[person.role])}</span>
        )}
        {own && (self ? (
          <Button type="button" variant="ghost" size="xs" disabled={busyId !== null} onClick={() => void remove(person)}>
            {t('Leave Portfolio')}
          </Button>
        ) : manages && (
          <Button type="button" variant="ghost" size="icon-xs" disabled={busyId !== null} onClick={() => void remove(person)}
            title={t('Remove member')} aria-label={t('Remove member')}>
            <UserMinus size={14} />
          </Button>
        ))}
      </div>
    );
  };

  return (
    <div>
      <div className="mb-4 flex items-end justify-between gap-3 pr-7">
        <div>
          <DialogTitle className={`${FONT.lg} text-foreground`}>
            {t('Members ({n})', { n: people.length })}
          </DialogTitle>
          <p className="text-[12px] text-muted-foreground">
            {t('They are on every Object in this Portfolio and in the Portfolios inside it.')}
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
            <p className="px-2 py-2 text-[13px] text-muted-foreground">{t('No members yet.')}</p>
          )}
          {people.map((person) => row(person, true))}
          <PendingInviteRows
            invitees={invitees}
            canCancel={(i) => manages || i.invitedBy === userId}
            onChanged={() => void refetchInvitees()}
          />
          {inherited.length > 0 && (
            <div className="mt-3 border-t border-border pt-3">
              <p className="mb-1 px-2 text-[11px] font-medium text-muted-foreground">{t('From the Portfolios it is in')}</p>
              {inherited.map((person) => row(person, false))}
            </div>
          )}
        </div>
      )}

      {showAdd && (
        <InviteUserDialog
          to={{ scope: 'strategy', id: portfolio.id }}
          suggestions={query.data?.others}
          existingMemberIds={new Set(people.map((person) => person.userId))}
          pendingInviteeIds={new Set(invitees.map((i) => i.userId))}
          onClose={() => setShowAdd(false)}
          onInvited={() => { setShowAdd(false); void refetchInvitees(); }}
        />
      )}
    </div>
  );
}

/** A Portfolio's people in a dialog, opened from its ⋯ menu. */
export function PortfolioMembersDialog({ portfolio, onClose }: { portfolio: PortfolioRef; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent aria-describedby={undefined}>
        <PortfolioMembersPanel portfolio={portfolio} />
      </DialogContent>
    </Dialog>
  );
}
