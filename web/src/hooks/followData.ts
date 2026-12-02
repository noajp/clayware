'use client';

import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useCurrentUserId } from '@/providers/authContext';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';

// Follow: the Visions, Portfolios, Objects and Elements a person keeps at
// hand —
// listed under "Following" in Execution's sidebar, toggled by the check
// beside a page's "…". Kept per person in home_pins (each sees only their
// own, RLS); one that was deleted or that they can no longer see drops out.
// Each lives in one Space (an Object in its Domain's, an Element in its
// Object's), and the list shows the open Space's only: following in one
// company's Space never surfaces in another's, and comes back on return.

export type FollowKind = 'vision' | 'strategy' | 'domain' | 'object' | 'element';
export interface Followed {
  kind: FollowKind;
  id: string;
  label: string;
  /** The Object it opens in (itself for an Object, its home for an Element;
   *  null for a Vision, a Portfolio or a Domain). */
  objectId: string | null;
  domainId: string | null;
  status: string | null;
  /** The Space it lives in. */
  spaceId: string | null;
}

/** Pure. What is followed in the open Space. Before a Space is known,
 *  nothing: never another Space's records for a moment. A followed Domain
 *  stays in the data and is not listed: no screen opens one. */
export function followsInSpace(follows: readonly Followed[], spaceId: string | null): Followed[] {
  return spaceId ? follows.filter((f) => f.spaceId === spaceId && f.kind !== 'domain') : [];
}

const KEY = (userId: string | null) => ['follows', userId] as const;

/** What this person follows in the open Space, oldest first. */
export function useFollows() {
  const spaceId = useActiveSpaceId();
  const { all, loading } = useAllFollows();
  const follows = useMemo(() => followsInSpace(all, spaceId), [all, spaceId]);
  return { follows, loading };
}

/** Everything this person follows, in every Space. */
function useAllFollows() {
  const userId = useCurrentUserId();
  const query = useQuery({
    queryKey: KEY(userId),
    enabled: !!userId,
    queryFn: async (): Promise<Followed[]> => {
      const { data: pins, error } = await supabase.from('home_pins').select('entity_type, entity_id, created_at')
        .in('entity_type', ['vision', 'strategy', 'domain', 'object', 'element']).order('created_at');
      if (error) throw error;
      // One round trip after the pins, not three in a row: an Element brings
      // its Object's Domain with it, so the Objects read is only the
      // followed Objects, and all three run at once.
      const idsOf = (kind: FollowKind) => (pins ?? []).filter((p) => p.entity_type === kind).map((p) => p.entity_id as string);
      const elementIds = idsOf('element');
      const objectIds = idsOf('object');
      const strategyIds = idsOf('strategy');
      const domainIds = idsOf('domain');
      const visionIds = idsOf('vision');
      const [
        { data: elementRows, error: elementsError },
        { data: objects, error: objectsError },
        { data: strategies, error: strategiesError },
        { data: domains, error: domainsError },
        { data: visions, error: visionsError },
      ] = await Promise.all([
        elementIds.length
          ? supabase.from('elements').select('id, title, status, object_id, object:objects!elements_object_id_fkey(domain_id, domain:domains!objects_domain_id_fkey(activity_space_id))').in('id', elementIds)
          : Promise.resolve({ data: [], error: null }),
        objectIds.length
          ? supabase.from('objects').select('id, name, domain_id, domain:domains!objects_domain_id_fkey(activity_space_id)').in('id', objectIds)
          : Promise.resolve({ data: [], error: null }),
        strategyIds.length
          ? supabase.from('strategies').select('id, name, activity_space_id').in('id', strategyIds)
          : Promise.resolve({ data: [], error: null }),
        domainIds.length
          ? supabase.from('domains').select('id, name, activity_space_id').in('id', domainIds)
          : Promise.resolve({ data: [], error: null }),
        visionIds.length
          ? supabase.from('visions').select('id, name, activity_space_id').in('id', visionIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (elementsError) throw elementsError;
      if (objectsError) throw objectsError;
      if (strategiesError) throw strategiesError;
      if (domainsError) throw domainsError;
      if (visionsError) throw visionsError;
      const domainById = new Map((domains ?? []).map((d) => [d.id as string, d]));
      const visionById = new Map((visions ?? []).map((v) => [v.id as string, v]));
      type DomainSpace = { activity_space_id: string | null };
      type ObjectHome = { domain_id: string | null; domain: DomainSpace | DomainSpace[] | null };
      const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);
      const elements = (elementRows ?? []) as unknown as Array<{ id: string; title: string; status: string | null; object_id: string | null; object: ObjectHome | ObjectHome[] | null }>;
      const domainOfElement = (e: (typeof elements)[number]) => one(e.object)?.domain_id ?? null;
      const spaceOfElement = (e: (typeof elements)[number]) => one(one(e.object)?.domain)?.activity_space_id ?? null;
      const strategyById = new Map((strategies ?? []).map((st) => [st.id as string, st]));
      const objectById = new Map(((objects ?? []) as unknown as Array<{ id: string; name: string; domain_id: string | null; domain: DomainSpace | DomainSpace[] | null }>).map((o) => [o.id, o]));
      const elementById = new Map(elements.map((e) => [e.id, e]));
      const out: Followed[] = [];
      for (const p of pins ?? []) {
        if (p.entity_type === 'vision') {
          const v = visionById.get(p.entity_id as string);
          if (v) out.push({ kind: 'vision', id: v.id as string, label: v.name as string, objectId: null, domainId: null, status: null, spaceId: (v.activity_space_id as string | null) ?? null });
        } else if (p.entity_type === 'domain') {
          const d = domainById.get(p.entity_id as string);
          if (d) out.push({ kind: 'domain', id: d.id as string, label: d.name as string, objectId: null, domainId: d.id as string, status: null, spaceId: (d.activity_space_id as string | null) ?? null });
        } else if (p.entity_type === 'strategy') {
          const st = strategyById.get(p.entity_id as string);
          if (st) out.push({ kind: 'strategy', id: st.id as string, label: st.name as string, objectId: null, domainId: null, status: null, spaceId: (st.activity_space_id as string | null) ?? null });
        } else if (p.entity_type === 'object') {
          const o = objectById.get(p.entity_id as string);
          if (o) out.push({ kind: 'object', id: o.id, label: o.name, objectId: o.id, domainId: o.domain_id ?? null, status: null, spaceId: one(o.domain)?.activity_space_id ?? null });
        } else {
          const e = elementById.get(p.entity_id as string);
          if (e) out.push({ kind: 'element', id: e.id, label: e.title, objectId: e.object_id ?? null, domainId: domainOfElement(e), status: e.status ?? null, spaceId: spaceOfElement(e) });
        }
      }
      return out;
    },
  });
  return { all: query.data ?? EMPTY, loading: !!userId && query.isPending };
}
const EMPTY: Followed[] = [];

/** Whether this person follows an Object or Element, and the switch. */
export function useFollow(kind: FollowKind, id: string | null) {
  const userId = useCurrentUserId();
  const qc = useQueryClient();
  // Against every Space: a page opened from another Space still shows
  // that it is followed, and the switch never inserts it twice.
  const { all } = useAllFollows();
  const following = !!id && all.some((f) => f.kind === kind && f.id === id);
  const toggle = useMutation({
    mutationFn: async () => {
      if (!userId || !id) return;
      const { error } = following
        ? await supabase.from('home_pins').delete().eq('user_id', userId).eq('entity_type', kind).eq('entity_id', id)
        : await supabase.from('home_pins').insert({ user_id: userId, entity_type: kind, entity_id: id, position: 0 });
      if (error) throw error;
    },
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['follows'] }); },
  });
  return { following, toggle };
}
