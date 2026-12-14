'use client';

import { useQuery } from '@tanstack/react-query';
import { translate } from '@/Function/i18n/I18nProvider';
import { membershipErrorMessage } from '@/Function/membership/membershipErrors';
import { isNotThereYet } from '@/Function/settings/spaceCatalog';
import { SPACE_IDS_QUERY_KEY } from '@/Function/space/mySpaces';
import { getQueryClient } from '@/lib/queryClient';
import { supabase } from '@/lib/supabase';
import { useCurrentUserId } from '@/providers/authContext';

// Who is on a Portfolio (portfolio_members), and changing that. Its members are
// on every Object in it and in the Portfolios nested in it, so the members of
// the Portfolios it is nested in are on it too: they are listed, and are
// changed where they were added. A membership grants nothing until its
// invitation is accepted (Function/membership/invitations); the database says
// who may change a role or take someone off, and keeps one owner.

export type PortfolioRole = 'owner' | 'admin' | 'member' | 'viewer';

interface PortfolioScope {
  id: string;
  activity_space_id?: string | null;
  /** The Portfolios it is nested in, nearest first, with their names. */
  ancestors: readonly { id: string; name: string }[];
}

export interface PortfolioPerson {
  userId: string;
  name: string | null;
  avatarUrl: string | null;
  role: PortfolioRole;
  /** Someone outside the Space. */
  guest: boolean;
  /** Set when they are on it as a member of a Portfolio it is nested in. */
  via?: { id: string; name: string };
}

export interface PortfolioPeople {
  /** Its own members. */
  people: PortfolioPerson[];
  /** Members of the Portfolios it is nested in who are not its own. */
  inherited: PortfolioPerson[];
  /** Members of the Space who are not on it. */
  others: { id: string; display_name: string | null; avatar_url: string | null }[];
}

const asRole = (role: string): PortfolioRole =>
  role === 'owner' || role === 'admin' || role === 'viewer' ? role : 'member';

async function fetchPortfolioPeople(portfolio: PortfolioScope): Promise<PortfolioPeople> {
  const spaceId = portfolio.activity_space_id ?? null;
  const ids = [portfolio.id, ...portfolio.ancestors.map((a) => a.id)];
  const [membersRead, spaceRead] = await Promise.all([
    supabase.from('portfolio_members').select('portfolio_id, user_id, role').in('portfolio_id', ids).order('created_at'),
    spaceId
      ? supabase.from('activity_space_members').select('user_id').eq('activity_space_id', spaceId)
      : Promise.resolve({ data: [] as { user_id: string }[], error: null }),
  ]);
  if (membersRead.error) throw membersRead.error;
  if (spaceRead.error) throw spaceRead.error;
  const spaceMembers = new Set((spaceRead.data ?? []).map((r) => r.user_id));
  const own = membersRead.data.filter((r) => r.portfolio_id === portfolio.id);
  const onIt = new Set(own.map((r) => r.user_id));
  // The nearest Portfolio it is nested in names where an inherited member comes from.
  const inheritedRows = new Map<string, { user_id: string; role: string; portfolio_id: string }>();
  for (const ancestor of portfolio.ancestors) {
    for (const r of membersRead.data) {
      if (r.portfolio_id === ancestor.id && !onIt.has(r.user_id) && !inheritedRows.has(r.user_id)) inheritedRows.set(r.user_id, r);
    }
  }
  const profileIds = [...new Set([...onIt, ...inheritedRows.keys(), ...spaceMembers])];
  const { data: profiles, error } = profileIds.length
    ? await supabase.from('profiles').select('id, display_name, avatar_url').in('id', profileIds)
    : { data: [], error: null };
  if (error) throw error;
  const byId = new Map((profiles ?? []).map((p) => [p.id, p]));
  const names = new Map(portfolio.ancestors.map((a) => [a.id, a]));
  const person = (row: { user_id: string; role: string; portfolio_id: string }): PortfolioPerson => ({
    userId: row.user_id,
    role: asRole(row.role),
    name: byId.get(row.user_id)?.display_name ?? null,
    avatarUrl: byId.get(row.user_id)?.avatar_url ?? null,
    // A guest does not read who the Space's members are.
    guest: spaceMembers.size > 0 ? !spaceMembers.has(row.user_id) : row.role === 'viewer',
    via: row.portfolio_id === portfolio.id ? undefined : names.get(row.portfolio_id),
  });
  return {
    people: own.map(person),
    inherited: [...inheritedRows.values()].map(person),
    others: [...spaceMembers].filter((id) => !onIt.has(id))
      .map((id) => ({ id, display_name: byId.get(id)?.display_name ?? null, avatar_url: byId.get(id)?.avatar_url ?? null }))
      .sort((a, b) => (a.display_name ?? '').localeCompare(b.display_name ?? '')),
  };
}

const peopleKey = (portfolioId: string) => ['portfolio-people', portfolioId] as const;

export function usePortfolioPeople(portfolio: PortfolioScope) {
  const userId = useCurrentUserId();
  return useQuery({
    queryKey: [...peopleKey(portfolio.id), portfolio.ancestors.map((a) => a.id).join(','), userId],
    enabled: !!userId,
    staleTime: 0,
    queryFn: () => fetchPortfolioPeople(portfolio),
  });
}

/** What a change of who is on a Portfolio changes: what its members reach. */
async function changed(): Promise<void> {
  const qc = getQueryClient();
  for (const queryKey of [['my-strategy-roles'], ['my-object-roles'], ['portfolios'], ['workers'], ['team-roster'], ['explorer'], SPACE_IDS_QUERY_KEY]) {
    void qc.invalidateQueries({ queryKey });
  }
  await qc.invalidateQueries({ queryKey: ['portfolio-people'] });
}

export async function setPortfolioPersonRole(portfolioId: string, userId: string, role: PortfolioRole): Promise<void> {
  const { error } = await supabase.rpc('set_portfolio_member_role', { p_portfolio: portfolioId, p_user: userId, p_role: role });
  if (error) {
    if (error.code === '42501') {
      throw new Error(translate(/ownership/i.test(error.message)
        ? 'Only an owner of this Portfolio can grant or change ownership.'
        : 'Only people who manage this Portfolio can change that.'));
    }
    if (error.hint === 'alcon:viewer_reaches_through_space') {
      throw new Error(translate('This person works here as a member of the Space. Invite them to edit.'));
    }
    throw new Error(isNotThereYet(error) || error.code === '22023'
      ? translate('The role could not be changed. Try again.')
      : membershipErrorMessage(error, translate('The role could not be changed. Try again.')));
  }
  await changed();
}

/** Takes someone off the Portfolio, or oneself. A refused delete matches no
 *  rows; the last owner stays unless someone who manages it removes them. */
export async function removePortfolioPerson(portfolioId: string, userId: string): Promise<void> {
  const { data, error } = await supabase.from('portfolio_members').delete()
    .eq('portfolio_id', portfolioId).eq('user_id', userId).select('user_id');
  const refused = translate('The member could not be removed. Try again.');
  if (error) throw new Error(membershipErrorMessage(error, refused));
  if (!data.length) throw new Error(refused);
  await changed();
}
