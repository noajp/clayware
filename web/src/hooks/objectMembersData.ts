'use client';

import { useQuery } from '@tanstack/react-query';
import { translate } from '@/Function/i18n/I18nProvider';
import { membershipErrorMessage } from '@/Function/membership/membershipErrors';
import { isNotThereYet } from '@/Function/settings/spaceCatalog';
import { SPACE_IDS_QUERY_KEY, fetchMySpaceIds } from '@/Function/space/mySpaces';
import { getQueryClient } from '@/lib/queryClient';
import { supabase } from '@/lib/supabase';
import { useCurrentUserId } from '@/providers/authContext';
import type { ObjectMemberRole } from '@/types/database';

// Who is on an Object, and changing that. A membership grants nothing until
// its invitation is accepted (Function/membership/invitations); the database
// says who may change a role or take someone off, and keeps one owner.

interface ObjectScope {
  id: string;
  activity_space_id?: string | null;
  domain_id?: string | null;
}

export interface ObjectPerson {
  userId: string;
  name: string | null;
  avatarUrl: string | null;
  role: string;
  /** Someone outside the Space. */
  guest: boolean;
  /** How they reach it: a member of it, or of the Domain it is still in. */
  via: 'object' | 'domain';
}

export interface ObjectPeople {
  people: ObjectPerson[];
  /** Members of the Space who are not on the Object. */
  others: { id: string; display_name: string | null; avatar_url: string | null }[];
}

async function fetchObjectPeople(object: ObjectScope, userId: string): Promise<ObjectPeople> {
  const spaceId = object.activity_space_id ?? null;
  const [membersRead, spaceRead, mySpaceIds] = await Promise.all([
    supabase.from('object_members').select('user_id, role').eq('object_id', object.id).order('created_at'),
    spaceId
      ? supabase.from('activity_space_members').select('user_id').eq('activity_space_id', spaceId)
      : Promise.resolve({ data: [] as { user_id: string }[], error: null }),
    fetchMySpaceIds(userId),
  ]);
  if (membersRead.error) throw membersRead.error;
  if (spaceRead.error) throw spaceRead.error;
  const spaceMembers = new Set((spaceRead.data ?? []).map((r) => r.user_id));
  const onIt = new Set(membersRead.data.map((r) => r.user_id));
  const viaDomain = (await fetchDomainGuests(object, userId, spaceId, !!spaceId && mySpaceIds.includes(spaceId)))
    .filter((g) => !onIt.has(g.user_id));
  const ids = [...new Set([...onIt, ...spaceMembers, ...viaDomain.map((g) => g.user_id)])];
  const { data: profiles, error } = ids.length
    ? await supabase.from('profiles').select('id, display_name, avatar_url').in('id', ids)
    : { data: [], error: null };
  if (error) throw error;
  const byId = new Map((profiles ?? []).map((p) => [p.id, p]));
  const person = (row: { user_id: string; role: string }, via: ObjectPerson['via']): ObjectPerson => ({
    userId: row.user_id, role: row.role, via,
    name: byId.get(row.user_id)?.display_name ?? null,
    avatarUrl: byId.get(row.user_id)?.avatar_url ?? null,
    // A guest does not read who the Space's members are.
    guest: spaceMembers.size > 0 ? !spaceMembers.has(row.user_id) : row.role === 'viewer' || row.user_id === userId,
  });
  return {
    people: [...membersRead.data.map((r) => person(r, 'object')), ...viaDomain.map((r) => person(r, 'domain'))],
    others: [...spaceMembers].filter((id) => !onIt.has(id))
      .map((id) => ({ id, display_name: byId.get(id)?.display_name ?? null, avatar_url: byId.get(id)?.avatar_url ?? null }))
      .sort((a, b) => (a.display_name ?? '').localeCompare(b.display_name ?? '')),
  };
}

/** Guests of the Domain an Object is still in: everyone's to the Space's
 *  members, their own to a guest. */
async function fetchDomainGuests(object: ObjectScope, userId: string, spaceId: string | null, member: boolean): Promise<{ user_id: string; role: string }[]> {
  if (!object.domain_id) return [];
  if (!member) {
    const { data, error } = await supabase.from('domain_members').select('user_id, role').eq('domain_id', object.domain_id).eq('user_id', userId);
    if (error) throw error;
    return data;
  }
  const { data, error } = await supabase.rpc('get_space_guest_domain_members', { p_space_id: spaceId! });
  if (error) throw error;
  return data.filter((r) => r.domain_id === object.domain_id).map((r) => ({ user_id: r.user_id, role: r.domain_role }));
}

const peopleKey = (objectId: string) => ['object-people', objectId] as const;

export function useObjectPeople(object: ObjectScope) {
  const userId = useCurrentUserId();
  return useQuery({
    queryKey: [...peopleKey(object.id), userId],
    enabled: !!userId,
    staleTime: 0,
    queryFn: () => fetchObjectPeople(object, userId!),
  });
}

async function changed(objectId: string): Promise<void> {
  const qc = getQueryClient();
  for (const queryKey of [['my-object-roles'], ['my-domain-roles'], ['workers'], ['team-roster'], ['explorer'], ['archived-objects'], SPACE_IDS_QUERY_KEY]) {
    void qc.invalidateQueries({ queryKey });
  }
  await qc.invalidateQueries({ queryKey: peopleKey(objectId) });
}

/** Whether someone works in it ('member') or only looks on ('viewer'). */
export async function setObjectPersonRole(object: ObjectScope, person: Pick<ObjectPerson, 'userId' | 'via'>, role: Extract<ObjectMemberRole, 'member' | 'viewer'>): Promise<void> {
  const { error } = person.via === 'domain'
    ? await supabase.rpc('set_domain_member_role', { p_domain: object.domain_id!, p_user: person.userId, p_role: role })
    : await supabase.rpc('set_object_member_role', { p_object: object.id, p_user: person.userId, p_role: role });
  if (error) {
    if (error.code === '42501') throw new Error(translate('Only people who manage this Object can change that.'));
    throw new Error(isNotThereYet(error) || error.code === '22023'
      ? translate('The role could not be changed. Try again.')
      : membershipErrorMessage(error, translate('The role could not be changed. Try again.')));
  }
  await changed(object.id);
}

/** Takes someone off the Object, or oneself. A refused delete matches no
 *  rows; the last owner stays unless someone who manages it removes them. */
export async function removeObjectPerson(object: ObjectScope, person: Pick<ObjectPerson, 'userId' | 'via'>): Promise<void> {
  const { data, error } = person.via === 'domain'
    ? await supabase.from('domain_members').delete().eq('domain_id', object.domain_id!).eq('user_id', person.userId).select('id')
    : await supabase.from('object_members').delete().eq('object_id', object.id).eq('user_id', person.userId).select('id');
  const refused = translate('The member could not be removed. Try again.');
  if (error) throw new Error(membershipErrorMessage(error, refused));
  if (!data.length) throw new Error(refused);
  await changed(object.id);
}
