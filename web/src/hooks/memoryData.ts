'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { fingerprintOf, memoryOf, topicKeyOf, type Memory } from '@/Function/settings/action/memoryModel';

// Memory, as the settings screens hold it: a Space's memories (read by
// its members — RLS decides; corrected by its owner and by each
// memory's own creator) and a person's own (theirs alone). The engine
// writes through the service role; everything here goes through the
// person's client, so what the screen may do is exactly what the
// policies allow, no more.

const ROW_COLS = 'id, layer, kind, status, scope, activity_space_id, user_id, title, gist, body, topic_key, fingerprint, element_id, portfolio_id, integration_name, origin, created_by, edited_by, source_run_id, source_session_id, supersedes_id, pinned, use_count, last_used_at, expires_at, created_at, updated_at';

const spaceKey = (spaceId: string | null) => ['space-memories', spaceId] as const;
const personalKey = (userId: string | null) => ['personal-memories', userId] as const;

export interface MemoryListState {
  memories: Memory[];
  autoCapture: boolean | null;
  loading: boolean;
  error: Error | null;
  refetch: () => Promise<void>;
}

// ai_definition_id (20270404090000) is newer than the generated
// types, and the lists must load before it lands: the personal list
// asks for it and falls back without it, a write reads it on its
// own, and a schema without it answers null. A shared memory can
// never name an AI (the migration's constraint), so the Space list
// does not ask.
const untyped = supabase as unknown as SupabaseClient;
async function aiDefinitionIdOf(id: string): Promise<string | null> {
  const { data, error } = await untyped.from('memories').select('ai_definition_id').eq('id', id).maybeSingle();
  if (error) return null;
  return (data as { ai_definition_id?: string | null } | null)?.ai_definition_id ?? null;
}

const toMemories = (rows: unknown[] | null): Memory[] =>
  (rows ?? []).map((r) => memoryOf(r as Record<string, unknown>)).filter((m): m is Memory => !!m);

export function useSpaceMemories(spaceId: string | null): MemoryListState {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: spaceKey(spaceId),
    queryFn: async () => {
      const [mem, space] = await Promise.all([
        supabase.from('memories').select(ROW_COLS).eq('activity_space_id', spaceId!)
          .order('pinned', { ascending: false }).order('created_at', { ascending: false }).limit(300),
        supabase.from('activity_spaces').select('memory_auto_capture').eq('id', spaceId!).maybeSingle(),
      ]);
      if (mem.error) throw mem.error;
      return {
        memories: toMemories(mem.data as unknown[] | null),
        autoCapture: (space.data as { memory_auto_capture?: boolean } | null)?.memory_auto_capture ?? null,
      };
    },
    enabled: !!spaceId,
    staleTime: 10_000,
  });
  return {
    memories: query.data?.memories ?? [],
    autoCapture: query.data?.autoCapture ?? null,
    loading: !!spaceId && query.isPending,
    error: (query.error as Error | null) ?? null,
    refetch: async () => { await qc.invalidateQueries({ queryKey: spaceKey(spaceId) }); },
  };
}

export function usePersonalMemories(userId: string | null): MemoryListState {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: personalKey(userId),
    queryFn: async () => {
      const personal = (cols: string) => untyped.from('memories').select(cols).eq('scope', 'personal').eq('user_id', userId!)
        .order('pinned', { ascending: false }).order('created_at', { ascending: false }).limit(300);
      const [mem, profile] = await Promise.all([
        personal(`${ROW_COLS}, ai_definition_id`).then((r) => (r.error ? personal(ROW_COLS) : r)),
        supabase.from('profiles').select('memory_auto_capture').eq('id', userId!).maybeSingle(),
      ]);
      if (mem.error) throw mem.error;
      return {
        memories: toMemories(mem.data as unknown[] | null),
        autoCapture: (profile.data as { memory_auto_capture?: boolean } | null)?.memory_auto_capture ?? null,
      };
    },
    enabled: !!userId,
    staleTime: 10_000,
  });
  return {
    memories: query.data?.memories ?? [],
    autoCapture: query.data?.autoCapture ?? null,
    loading: !!userId && query.isPending,
    error: (query.error as Error | null) ?? null,
    refetch: async () => { await qc.invalidateQueries({ queryKey: personalKey(userId) }); },
  };
}

export async function setSpaceAutoCapture(spaceId: string, on: boolean): Promise<void> {
  const { error } = await supabase.from('activity_spaces').update({ memory_auto_capture: on }).eq('id', spaceId);
  if (error) throw error;
}

export async function setPersonalAutoCapture(userId: string, on: boolean): Promise<void> {
  const { error } = await supabase.from('profiles').update({ memory_auto_capture: on }).eq('id', userId);
  if (error) throw error;
}

/** A person's correction (memory-verbs-auto-memory): supersedes the existing
 *  active row rather than mutating it in place — marks the old row `superseded`
 *  and inserts a fresh `active` row linking `supersedes_id` back to it. */
export async function updateMemory(id: string, patch: { title: string; gist: string; body: string }, userId: string): Promise<void> {
  const { data: old, error: readErr } = await supabase
    .from('memories')
    .select(ROW_COLS)
    .eq('id', id)
    .maybeSingle();
  if (readErr) throw readErr;
  const prev = old ? memoryOf(old as Record<string, unknown>) : null;
  if (!prev) throw new Error('Memory not found');
  // The home never moves: correcting an AI's memory keeps it that
  // AI's, never the person's overall.
  const aiDefinitionId = await aiDefinitionIdOf(id);
  const nowIso = new Date().toISOString();
  const { error: asideErr } = await supabase
    .from('memories')
    .update({ status: 'superseded', updated_at: nowIso })
    .eq('id', id)
    .eq('status', 'active');
  if (asideErr) throw asideErr;
  const { error: insErr } = await untyped.from('memories').insert({
    layer: prev.layer,
    kind: prev.kind,
    status: 'active',
    scope: prev.scope,
    activity_space_id: prev.activity_space_id,
    user_id: prev.user_id ?? userId,
    ...(aiDefinitionId ? { ai_definition_id: aiDefinitionId } : {}),
    title: patch.title,
    gist: patch.gist,
    body: patch.body,
    topic_key: prev.topic_key,
    fingerprint: prev.topic_key ? null : fingerprintOf(
      {
        topic_key: prev.topic_key,
        title: patch.title,
        element_id: prev.element_id,
        portfolio_id: prev.portfolio_id,
        integration_name: prev.integration_name,
      },
      prev.scope,
      prev.activity_space_id,
      prev.user_id ?? userId,
      aiDefinitionId,
    ),
    element_id: prev.element_id,
    portfolio_id: prev.portfolio_id,
    integration_name: prev.integration_name,
    origin: prev.origin,
    created_by: prev.created_by ?? userId,
    edited_by: userId,
    pinned: prev.pinned,
    supersedes_id: id,
    expires_at: prev.layer === 'episode' ? prev.expires_at : null,
  });
  if (insErr) {
    await supabase.from('memories').update({ status: 'active', updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'superseded');
    throw insErr;
  }
}

/** Forgets a memory (memory-verbs-auto-memory): tombstones as `status='forgotten'`
 *  and scrubs title/gist/body rather than hard-deleting the audit trail. */
export async function deleteMemory(id: string): Promise<void> {
  const { error } = await supabase
    .from('memories')
    .update({
      status: 'forgotten',
      title: '（忘却済み）',
      gist: '',
      body: '',
      topic_key: null,
      fingerprint: null,
      pinned: false,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id);
  if (error) throw error;
}

export async function setMemoryPinned(id: string, pinned: boolean): Promise<void> {
  const { error } = await supabase.from('memories').update({ pinned, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
}

/** Keeps a memory past its layer's fate: an episode the person
 *  promotes by hand — the same movement the third use makes on its
 *  own (the store's promotion, through the person's client). The
 *  topic's standing durable is superseded, never overwritten. */
export async function promoteMemory(m: Memory): Promise<void> {
  const key = m.topic_key ?? topicKeyOf(m.title);
  if (key) {
    // One fact per home: an AI's episode claims its own AI's slot,
    // never the person's overall or another AI's.
    const aiDefinitionId = await aiDefinitionIdOf(m.id);
    let q = untyped.from('memories').select('id')
      .eq('layer', 'durable').eq('status', 'active').eq('topic_key', key).eq('scope', m.scope);
    q = m.scope === 'space' ? q.eq('activity_space_id', m.activity_space_id ?? '') : q.eq('user_id', m.user_id ?? '');
    q = aiDefinitionId ? q.eq('ai_definition_id', aiDefinitionId) : q.is('ai_definition_id', null);
    const { data } = await q.limit(1);
    const target = (data?.[0] as { id: string } | undefined)?.id ?? null;
    if (target && target !== m.id) {
      const { error } = await supabase.from('memories')
        .update({ status: 'superseded', updated_at: new Date().toISOString() })
        .eq('id', target).eq('status', 'active');
      if (error) throw error;
      const { error: linkError } = await supabase.from('memories').update({ supersedes_id: target }).eq('id', m.id);
      if (linkError) throw linkError;
    }
  }
  const { error } = await supabase.from('memories').update({
    layer: 'durable', topic_key: key, expires_at: null, updated_at: new Date().toISOString(),
  }).eq('id', m.id).eq('layer', 'episode');
  if (error) throw error;
}

/** The explicit share: a personal memory is copied into a Space, at
 *  the person's word, after they have seen its body (the screen only
 *  offers this from the opened memory). The copy is the person's own
 *  (origin 'person'); the original stays personal. */
export async function shareMemoryToSpace(m: Memory, spaceId: string, userId: string): Promise<void> {
  const { error } = await supabase.from('memories').insert({
    layer: m.layer, kind: m.kind, status: 'active', scope: 'space',
    activity_space_id: spaceId, user_id: userId,
    title: m.title, gist: m.gist, body: m.body, topic_key: m.topic_key,
    fingerprint: fingerprintOf(m, 'space', spaceId, userId),
    element_id: m.element_id, portfolio_id: m.portfolio_id, integration_name: m.integration_name,
    origin: 'person', created_by: userId,
    expires_at: m.layer === 'episode' ? m.expires_at : null,
  });
  if (error) throw error;
}

/** The Spaces a personal memory can be shared into: the ones the
 *  person belongs to (RLS names them). */
export async function listMySpaces(userId: string): Promise<{ id: string; name: string }[]> {
  const { data, error } = await supabase.from('activity_space_members')
    .select('activity_space_id, space:activity_spaces(id, name)').eq('user_id', userId);
  if (error) throw error;
  return ((data ?? []) as unknown as { space: { id: string; name: string } | { id: string; name: string }[] | null }[])
    .flatMap((r) => (Array.isArray(r.space) ? r.space : r.space ? [r.space] : []));
}
