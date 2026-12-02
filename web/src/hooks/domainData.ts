'use client';

import { DOMAINS_CHANGED_EVENT, notifyDomainsChanged } from '@/Function/space/domainsStore';
import { translate } from '@/Function/i18n/I18nProvider';
import { domainObjectsRefusal } from '@/Function/shared/objectArchive';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { membershipErrorMessage } from '@/Function/membership/membershipErrors';
import { selectIn } from '@/hooks/chunkedIn';
import { getQueryClient } from '@/lib/queryClient';
import { supabase, getCurrentUserId } from '@/lib/supabase';
import { useCurrentUserId } from '@/providers/authContext';
import type { Domain, DomainInsert, DomainRiskThresholds, DomainUpdate, ElementTemplate } from '@/types/database';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';
import { hydrateDomainLabelColors } from '@/Function/shared/labelColor';


// ============================================
// Domain CRUD + useDomains hook
// ============================================

export async function createDomain(domain: DomainInsert & { user_id: string }): Promise<Domain> {
  // Insert without RETURNING, then read the row back by an id chosen here.
  // A Domain is visible through membership (or its Space, when workspace),
  // never through having created it, and RETURNING is checked against the
  // domains SELECT policy before the AFTER INSERT trigger enrols the creator
  // as owner (domains_enrol_creator) — so a private or Space-less Domain
  // would be refused as invisible (42501) even though the insert is allowed.
  const id = domain.id ?? crypto.randomUUID();
  const { error: insertError } = await supabase.from('domains').insert({ ...domain, id });
  // A Domain is created only inside a Space the caller belongs to (RLS);
  // a stale active Space is the usual way to hit that.
  if (insertError?.code === '42501') throw new Error(translate('You can create a Domain only in a Space you belong to.'));
  if (insertError) throw insertError;

  const { data, error } = await supabase.from('domains').select().eq('id', id).single();
  if (error) throw error;
  notifyDomainsChanged();
  return data;
}

export async function updateDomain(id: string, updates: DomainUpdate): Promise<Domain> {
  const { data, error } = await supabase
    .from('domains')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  void invalidateDomains();
  return data;
}

export type DomainRole = 'owner' | 'admin' | 'member' | 'viewer';

/** The viewer's own seat in a Domain. It answers the question RLS answers on
 *  write — owner and admin may change the Domain — so a page can show an
 *  editable field only to someone the database would let save it. */
export function useDomainRole(domainId: string | null) {
  const userId = useCurrentUserId();
  return useQuery({
    queryKey: ['domain-role', userId, domainId],
    enabled: Boolean(userId && domainId),
    staleTime: 60_000,
    queryFn: async (): Promise<DomainRole | null> => {
      const { data, error } = await supabase.from('domain_members').select('role').eq('domain_id', domainId!).eq('user_id', userId!).maybeSingle();
      if (error) throw error;
      return (data?.role as DomainRole | undefined) ?? null;
    },
  });
}

/** Why a Domain with Objects cannot be deleted, with how many remain. */
function domainHasObjectsMessage(count: number): string {
  return translate('This Domain still has {count} Objects, including archived ones. Move them to another Domain or delete them first.', { count });
}

export async function deleteDomain(id: string): Promise<void> {
  // RLS lets only owners delete, and a refused delete is not an error — it
  // just matches no rows. Ask for the deleted ids so a refusal is visible.
  const { data, error } = await supabase.from('domains').delete().eq('id', id).select('id');
  // A Domain that still has Objects (archived ones included) is refused.
  const remaining = domainObjectsRefusal(error);
  if (remaining !== null) throw new Error(domainHasObjectsMessage(remaining));
  if (error) throw error;
  if (!data?.length) throw new Error('Only an owner of this Domain can delete it.');
  notifyDomainsChanged();
}

// Give up one's own seat in a Domain. RLS lets a member delete their own
// domain_members row; a refused delete matches no rows, so ask for the ids.
export async function leaveDomain(domainId: string): Promise<void> {
  const userId = await getCurrentUserId();
  if (!userId) throw new Error('Not signed in.');
  const { data, error } = await supabase
    .from('domain_members')
    .delete()
    .eq('domain_id', domainId)
    .eq('user_id', userId)
    .select('id');
  // The last owner cannot leave (guard_last_scope_owner); say so in the
  // viewer's language rather than the database's.
  if (error) throw new Error(membershipErrorMessage(error, 'Failed to leave Domain'));
  if (!data?.length) throw new Error('You are not a member of this Domain.');
  notifyDomainsChanged();
}

// Append a new Element type to a Domain's shared `element_types` list.
// Reads fresh to avoid clobbering a concurrent edit; de-dups case-insensitively.
export async function addDomainElementType(domainId: string, name: string): Promise<string[]> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Element type name is empty');
  // Element types are stored with an uppercase first letter.
  const normalized = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);

  const { data: domain, error: readErr } = await supabase
    .from('domains')
    .select('element_types')
    .eq('id', domainId)
    .single();
  if (readErr) throw readErr;

  const current: string[] = Array.isArray(domain?.element_types) ? domain.element_types : [];
  if (current.some((t) => t.toLowerCase() === normalized.toLowerCase())) return current;

  const next = [...current, normalized];
  const { error: updateErr } = await supabase
    .from('domains')
    .update({ element_types: next, updated_at: new Date().toISOString() })
    .eq('id', domainId)
    .select('id')
    .single();
  if (updateErr) throw updateErr;

  void invalidateDomains();
  return next;
}

// Set (or, with null, clear) the icon a Domain shows for one Element or
// Object type. Reads fresh so a concurrent edit to another type's icon is kept.
export async function setDomainTypeIcon(domainId: string, kind: 'element' | 'object', name: string, icon: string | null): Promise<void> {
  const column = kind === 'object' ? 'object_type_icons' : 'element_type_icons';
  const { data: domain, error: readErr } = await supabase.from('domains').select(column).eq('id', domainId).single();
  if (readErr) throw readErr;
  const stored = (domain as Record<string, unknown> | null)?.[column];
  const next = { ...(stored && typeof stored === 'object' && !Array.isArray(stored) ? stored as Record<string, string> : {}) };
  if (icon) next[name] = icon; else delete next[name];
  const { data, error } = await supabase
    .from('domains')
    .update(kind === 'object'
      ? { object_type_icons: next, updated_at: new Date().toISOString() }
      : { element_type_icons: next, updated_at: new Date().toISOString() })
    .eq('id', domainId)
    .select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('You are not a member of this Domain.');
  void invalidateDomains();
}

// Remove an Object type from a Domain's `object_types` list. Catalog-only:
// Objects that already carry the type keep their value.
export async function removeDomainObjectType(domainId: string, name: string): Promise<string[]> {
  const { data: domain, error: readErr } = await supabase.from('domains').select('object_types').eq('id', domainId).single();
  if (readErr) throw readErr;
  const current: string[] = Array.isArray(domain?.object_types) ? domain.object_types : [];
  const next = current.filter((t) => t.toLowerCase() !== name.toLowerCase());
  if (next.length === current.length) return current;
  const { data, error } = await supabase
    .from('domains')
    .update({ object_types: next, updated_at: new Date().toISOString() })
    .eq('id', domainId)
    .select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('You are not a member of this Domain.');
  void invalidateDomains();
  return next;
}

// Remove an Element type from a Domain's shared `element_types` list.
// Catalog-only: rows that already carry the type keep their value.
export async function removeDomainElementType(domainId: string, name: string): Promise<string[]> {
  const { data: domain, error: readErr } = await supabase
    .from('domains')
    .select('element_types')
    .eq('id', domainId)
    .single();
  if (readErr) throw readErr;

  const current: string[] = Array.isArray(domain?.element_types) ? domain.element_types : [];
  const next = current.filter((t) => t.toLowerCase() !== name.toLowerCase());
  if (next.length === current.length) return current;

  const { error: updateErr } = await supabase
    .from('domains')
    .update({ element_types: next, updated_at: new Date().toISOString() })
    .eq('id', domainId)
    .select('id')
    .single();
  if (updateErr) throw updateErr;

  void invalidateDomains();
  return next;
}

// Change a Domain's label colour map without reading it first
// (domains.label_colors = (label_colors || set) - remove, atomically, via
// the merge_domain_label_colors RPC). Two independent writers touch this
// column — Settings > Elements > Labels's bulk rename/delete/recolor, and a
// single inline pick from an Element's detail panel — and a read-then-write
// on the client let whichever one wrote second silently discard the
// other's pick with no error (ELE_QLT-032). Doing the merge in the
// database removes the read, and with it the window to race.
export async function mergeDomainLabelColors(
  domainId: string,
  patch: { set: Record<string, string>; remove: string[] },
): Promise<Record<string, string>> {
  const { data, error } = await supabase.rpc('merge_domain_label_colors', {
    p_domain_id: domainId,
    p_set: patch.set,
    p_remove: patch.remove,
  });
  if (error) throw error;
  void invalidateDomains();
  return (data ?? {}) as Record<string, string>;
}

// Set a single Label's colour for a Domain — the Element detail panel's
// inline pick. See mergeDomainLabelColors for why this isn't read-then-write.
export async function setDomainLabelColor(domainId: string, name: string, colorKey: string): Promise<Record<string, string>> {
  return mergeDomainLabelColors(domainId, { set: { [name]: colorKey }, remove: [] });
}

const toLabelList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

// Which Elements carry labels, per Domain — the usage half of the label
// catalogue (domains.label_colors is the colour half). Scope is the union
// fetchStrategyElements resolves: Objects reached through object_domains or the
// legacy objects.domain_id, then Elements through element_objects or the legacy
// elements.object_id. A multi-homed Element counts under every Domain it
// reaches. Only Elements with at least one label come back, so the result is
// sized by labelling, not by the board.
export async function fetchLabelUsageByDomain(
  domainIds: string[],
): Promise<Map<string, { id: string; labels: string[] }[]>> {
  const result = new Map<string, { id: string; labels: string[] }[]>(domainIds.map((id) => [id, []]));
  if (domainIds.length === 0) return result;

  const objectDomains = new Map<string, Set<string>>();
  const linkObject = (objectId: string, domainId: string) => {
    const set = objectDomains.get(objectId) ?? new Set<string>();
    set.add(domainId);
    objectDomains.set(objectId, set);
  };
  const [linkedObjects, legacyObjects] = await Promise.all([
    selectIn(domainIds, chunk =>
      supabase.from('object_domains').select('object_id, domain_id').in('domain_id', chunk),
    ),
    selectIn(domainIds, chunk =>
      supabase.from('objects').select('id, domain_id').in('domain_id', chunk),
    ),
  ]);
  for (const r of linkedObjects) linkObject(r.object_id as string, r.domain_id as string);
  for (const r of legacyObjects) linkObject(r.id as string, r.domain_id as string);

  const objectIds = Array.from(objectDomains.keys());
  if (objectIds.length === 0) return result;

  const elementDomains = new Map<string, Set<string>>();
  const linkElement = (elementId: string, objectId: string) => {
    const set = elementDomains.get(elementId) ?? new Set<string>();
    for (const domainId of objectDomains.get(objectId) ?? []) set.add(domainId);
    elementDomains.set(elementId, set);
  };
  const labelsOf = new Map<string, string[]>();
  const [junctionRows, directRows] = await Promise.all([
    selectIn(objectIds, chunk =>
      supabase.from('element_objects').select('element_id, object_id').in('object_id', chunk),
    ),
    selectIn(objectIds, chunk =>
      supabase.from('elements').select('id, object_id, labels').in('object_id', chunk),
    ),
  ]);
  for (const r of directRows) {
    linkElement(r.id as string, r.object_id as string);
    labelsOf.set(r.id as string, toLabelList(r.labels));
  }
  for (const r of junctionRows) linkElement(r.element_id as string, r.object_id as string);

  // Elements reached only through the junction still need their labels.
  const unread = Array.from(elementDomains.keys()).filter((id) => !labelsOf.has(id));
  const extraRows = await selectIn(unread, chunk =>
    supabase.from('elements').select('id, labels').in('id', chunk),
  );
  for (const r of extraRows) labelsOf.set(r.id as string, toLabelList(r.labels));

  for (const [elementId, domains] of elementDomains) {
    const labels = labelsOf.get(elementId) ?? [];
    if (labels.length === 0) continue;
    for (const domainId of domains) result.get(domainId)?.push({ id: elementId, labels });
  }
  return result;
}

// Append a new Object type to a Domain's `object_types` list. Objects
// (Project-level) keep their own catalog — separate from element_types — so
// Element types like "Task" never leak into the Object Type picker.
export async function addDomainObjectType(domainId: string, name: string): Promise<string[]> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Object type name is empty');
  const normalized = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);

  const { data: domain, error: readErr } = await supabase
    .from('domains')
    .select('object_types')
    .eq('id', domainId)
    .single();
  if (readErr) throw readErr;

  const current: string[] = Array.isArray(domain?.object_types) ? domain.object_types : [];
  if (current.some((t) => t.toLowerCase() === normalized.toLowerCase())) return current;

  const next = [...current, normalized];
  // `.select().single()` so a write RLS refuses (0 rows, no error) throws
  // instead of resolving — the caller's failure path depends on it.
  const { error: updateErr } = await supabase
    .from('domains')
    .update({ object_types: next, updated_at: new Date().toISOString() })
    .eq('id', domainId)
    .select('id')
    .single();
  if (updateErr) throw updateErr;

  return next;
}

// Stable display order: by order_index. The old "Individual Domain pinned
// first" rule went away when the dedicated personal scope moved to the
// sidebar's "My Elements" entry (see 20260524_remove_individual_domain_…
// migration).
function sortDomains(rows: Domain[]): Domain[] {
  return [...rows].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));
}

// Membership-scoped Domain list, shared through the query cache. useDomains()
// is mounted independently by many surfaces (page, sidebar, every list view,
// several widgets) — with one query key they all read the same row and the
// whole app fires ONE membership lookup per session instead of one per mount.
// The IndexedDB persister restores the last list before first paint, so the
// header's Domain name renders correctly on a cold load too.
const DOMAINS_QUERY_KEY = ['domains'] as const;
export const SPACE_IDS_QUERY_KEY = ['my-space-ids'] as const;

/** The ActivitySpace ids the user belongs to — used to tell their own Space's
 *  Domains apart from "guest" Domains (invited to a single Domain in a Space
 *  they're NOT a member of; a Domain invite must not grant Space access).
 *  Shared between useDomains and useActivitySpaces via fetchQuery so both
 *  hooks resolve it from one request. */
export function fetchMySpaceIds(userId: string): Promise<string[]> {
  return getQueryClient().fetchQuery({
    queryKey: [...SPACE_IDS_QUERY_KEY, userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('activity_space_members')
        .select('activity_space_id')
        .eq('user_id', userId);
      if (error) throw error;
      return (data ?? []).map((r) => r.activity_space_id as string);
    },
    staleTime: 30_000,
  });
}

interface DomainsQueryData {
  domains: Domain[];
  mySpaceIds: string[];
}

async function fetchMemberDomains(userId: string): Promise<DomainsQueryData> {
  // Membership-scoped — sidebar shows only Domains the user is a member of
  // (the creator is enrolled as owner by domains_enrol_creator; others join
  // via the 🔍 Discover modal). The two membership lookups are independent, so they run
  // in parallel rather than as a waterfall.
  const [mySpaceIds, { data: memberRows, error: memberErr }] = await Promise.all([
    fetchMySpaceIds(userId),
    supabase.from('domain_members').select('domain_id').eq('user_id', userId),
  ]);
  if (memberErr) throw memberErr;
  const memberIds = (memberRows ?? []).map((r) => r.domain_id);
  if (memberIds.length === 0) return { domains: [], mySpaceIds };

  const { data: rows, error } = await supabase
    .from('domains')
    .select('*')
    .in('id', memberIds)
    .order('order_index');
  if (error) throw error;
  return { domains: sortDomains((rows || []) as Domain[]), mySpaceIds };
}

/** Confirmed Domain writes refresh membership, visible scopes and the roster. */
async function invalidateDomains(): Promise<void> {
  const qc = getQueryClient();
  await Promise.all([
    qc.invalidateQueries({ queryKey: SPACE_IDS_QUERY_KEY }),
    qc.invalidateQueries({ queryKey: DOMAINS_QUERY_KEY }),
    qc.invalidateQueries({ queryKey: ['sustainment-domains'] }),
    qc.invalidateQueries({ queryKey: ['team-roster'] }),
  ]);
}

// Domain-list changes broadcast through DOMAINS_CHANGED_EVENT (domainsStore).
// One module-level listener, not one per hook instance: N listeners would
// call invalidateQueries N times, and each call restarts the in-flight
// refetch (cancelRefetch defaults to true).
if (typeof window !== 'undefined') {
  window.addEventListener(DOMAINS_CHANGED_EVENT, () => { void invalidateDomains(); });
}

const EMPTY_DOMAINS: Domain[] = [];
const EMPTY_IDS: string[] = [];

export function useDomains() {
  const userId = useCurrentUserId();
  const query = useQuery({
    queryKey: [...DOMAINS_QUERY_KEY, userId],
    queryFn: () => fetchMemberDomains(userId!),
    enabled: !!userId,
    placeholderData: keepPreviousData,
    // Every Domain writer in this module invalidates the list (and create /
    // delete / join also broadcast DOMAINS_CHANGED_EVENT), so the cache is
    // kept correct by the writers — no need to revalidate on every mount.
    staleTime: 5 * 60_000,
  });
  const allData = query.data?.domains ?? EMPTY_DOMAINS;
  const mySpaceIdList = query.data?.mySpaceIds ?? EMPTY_IDS;

  // Every label chip reads its Domain's picked colours from one shared
  // catalogue. Seed it from the Domain list itself (Domains not seeded yet),
  // so a chip draws the picked colour on any screen — not only after a view
  // that seeds its own Domain (the Objects list, an Element's page, Settings)
  // has been opened.
  useEffect(() => { hydrateDomainLabelColors(allData); }, [allData]);

  // Scope to the active ActivitySpace — Domains carry an activity_space_id, so
  // the sidebar/list show only the current space's Domains. Re-filters live on
  // a space switch (no refetch — the cache holds all the user's member Domains).
  const spaceId = useActiveSpaceId();

  // Domains in the active Space.
  const data = useMemo(
    () => (spaceId ? allData.filter((d) => d.activity_space_id === spaceId) : allData),
    [allData, spaceId],
  );

  // "Guest" Domains: ones the user is a member of but that live in a Space the
  // user does NOT belong to (invited to a single Domain). Shown in the sidebar's
  // "Shared with me" section regardless of the active Space — without exposing
  // the rest of that Space.
  const guestDomains = useMemo(() => {
    const mine = new Set(mySpaceIdList);
    return allData.filter((d) => !d.activity_space_id || !mine.has(d.activity_space_id));
  }, [allData, mySpaceIdList]);

  const refetch = useCallback(() => invalidateDomains(), []);

  return {
    data,
    guestDomains,
    // Signed-out is not "loading" — the query is disabled and the list is
    // legitimately empty. While the session resolves the caller sees an
    // empty list briefly; page.tsx gates on auth before this matters.
    loading: !!userId && query.isPending,
    error: (query.error as Error | null) ?? null,
    refetch,
  };
}

// ============================================
// One set of settings per Space
// Types, labels, templates and risk thresholds are stored on Domain rows and
// set for the whole Space: Settings reads every Domain the viewer can see and
// writes every one they may change. A write RLS refuses matches no rows, so
// each write below asks for the row back and throws when there is none.
// ============================================

function notAllowed(): Error {
  return Object.assign(new Error('Not allowed'), { code: '42501' });
}

const EMPTY_ID_SET: ReadonlySet<string> = new Set();

/** Which of these Domains the viewer may change (owner or admin — what the
 *  domains UPDATE policy asks for). The ids are part of the key, so a Domain
 *  made a moment ago is asked about at once. */
export function useManagedDomainIds(domainIds: readonly string[]) {
  const userId = useCurrentUserId();
  const ids = useMemo(() => [...domainIds].sort(), [domainIds]);
  const query = useQuery({
    queryKey: ['my-domain-roles', userId, 'managed', ids],
    enabled: !!userId && ids.length > 0,
    staleTime: 60_000,
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await supabase
        .from('domain_members').select('domain_id').eq('user_id', userId!).in('role', ['owner', 'admin']);
      if (error) throw error;
      return (data ?? []).map((r) => r.domain_id as string);
    },
  });
  const managed = useMemo(() => (query.data ? new Set(query.data) : EMPTY_ID_SET), [query.data]);
  return { managed, loading: !!userId && ids.length > 0 && query.isPending, error: (query.error as Error | null) ?? null };
}

/** Change a Domain's Element type list. Reads fresh so a concurrent edit is kept. */
export async function changeDomainElementTypes(domainId: string, change: (current: string[]) => string[]): Promise<void> {
  const { data: domain, error: readErr } = await supabase.from('domains').select('element_types').eq('id', domainId).single();
  if (readErr) throw readErr;
  const { data, error } = await supabase
    .from('domains')
    .update({ element_types: change(toLabelList(domain?.element_types)), updated_at: new Date().toISOString() })
    .eq('id', domainId)
    .select('id');
  if (error) throw error;
  if (!data?.length) throw notAllowed();
  void invalidateDomains();
}

/** Set (or, with undefined, clear) one risk threshold. Reads fresh so the others are kept. */
export async function setDomainRiskThreshold(domainId: string, key: keyof DomainRiskThresholds, value: number | undefined): Promise<void> {
  const { data: domain, error: readErr } = await supabase.from('domains').select('risk_thresholds').eq('id', domainId).single();
  if (readErr) throw readErr;
  const next: DomainRiskThresholds = { ...((domain?.risk_thresholds ?? {}) as DomainRiskThresholds) };
  if (value === undefined) delete next[key]; else next[key] = value;
  const { data, error } = await supabase
    .from('domains')
    .update({ risk_thresholds: next, updated_at: new Date().toISOString() })
    .eq('id', domainId)
    .select('id');
  if (error) throw error;
  if (!data?.length) throw notAllowed();
  void invalidateDomains();
}

const EMPTY_TEMPLATE_ROWS: ElementTemplate[] = [];

/** The Element templates of several Domains. Keyed under 'element-templates',
 *  so every template write (templateData) re-reads it. */
export function useSpaceElementTemplates(domainIds: readonly string[]) {
  const ids = useMemo(() => [...domainIds].sort(), [domainIds]);
  const query = useQuery({
    queryKey: ['element-templates', 'space', ids],
    enabled: ids.length > 0,
    queryFn: async (): Promise<ElementTemplate[]> => {
      const rows = await selectIn(ids, (chunk) => supabase.from('element_templates').select('*').in('domain_id', chunk));
      return rows.map((r) => ({
        ...(r as unknown as ElementTemplate),
        labels: toLabelList(r.labels),
        assignee_worker_ids: toLabelList(r.assignee_worker_ids),
      }));
    },
  });
  return {
    templates: query.data ?? EMPTY_TEMPLATE_ROWS,
    loading: ids.length > 0 && query.isPending,
    error: (query.error as Error | null) ?? null,
  };
}
