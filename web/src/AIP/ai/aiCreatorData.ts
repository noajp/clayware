'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getCurrentUserId, supabase } from '@/lib/supabase';
import {
  AI_MODEL_IDS, parseAvailableAiModels, parseCapabilityChoices, standingAis,
  type AiCaution, type AiDefinition, type AiMemoryScope, type AvailableAiModel,
  type CapabilityChoices,
} from './aiCreatorModel';

// The AIs a person may pick: the platform's presets and their own,
// each at the revision now in use (20270404090000_ai_definitions).
// RLS is the boundary — presets read-only, a definition someone else
// owns simply does not come back, revisions immutable. The tables
// are newer than the generated types, so the client is read untyped
// here and every row is checked before it is believed; before the
// migration lands the list is empty and Chat runs as it always has.

const db = supabase as unknown as SupabaseClient;
const KEY = ['ai-definitions'] as const;
const MODELS = new Set<string>(AI_MODEL_IDS);
const SCOPES = new Set(['conversation', 'ai', 'person', 'place']);

interface DefinitionRow { id: string; preset_key: string | null; based_on_preset_key: string | null; current_revision_id: string | null; created_at: string }

function definitionOf(row: DefinitionRow, rev: Record<string, unknown>): AiDefinition | null {
  const s = (k: string) => (typeof rev[k] === 'string' ? rev[k] as string : '');
  // A retired model is never silently swapped: the AI stays out of
  // the list until its person chooses again in Settings.
  if (!s('id') || !s('name') || !MODELS.has(s('model'))) return null;
  return {
    id: row.id,
    presetKey: row.preset_key,
    basedOnPresetKey: row.based_on_preset_key,
    revisionId: s('id'),
    revision: typeof rev.revision === 'number' ? rev.revision : 1,
    name: s('name'),
    role: s('role'),
    behavior: s('behavior'),
    model: s('model') as AiDefinition['model'],
    effort: s('effort') === 'low' || s('effort') === 'high' ? s('effort') as AiDefinition['effort'] : 'medium',
    capabilities: parseCapabilityChoices(rev.capabilities),
    memoryScope: (SCOPES.has(s('memory_scope')) ? s('memory_scope') : 'person') as AiMemoryScope,
    caution: s('caution') === 'ask_before_write' ? 'ask_before_write' : 'standard',
    avatarUrl: s('avatar_url') || null,
    avatarColor: s('avatar_color') || null,
    avatarIcon: s('avatar_icon') || null,
  };
}

async function fetchAis(): Promise<AiDefinition[]> {
  const { data, error } = await db.from('ai_definitions')
    .select('id, preset_key, based_on_preset_key, current_revision_id, created_at')
    .is('archived_at', null).order('created_at');
  if (error || !data?.length) return [];
  const rows = data as DefinitionRow[];
  const ids = rows.map((r) => r.current_revision_id).filter((x): x is string => !!x);
  if (!ids.length) return [];
  const { data: revisions } = await db.from('ai_definition_revisions').select('*').in('id', ids);
  const byId = new Map((revisions ?? []).map((r) => [(r as Record<string, unknown>).id as string, r as Record<string, unknown>]));
  const ais = rows.flatMap((row) => {
    const rev = row.current_revision_id ? byId.get(row.current_revision_id) : undefined;
    const ai = rev ? definitionOf(row, rev) : null;
    return ai ? [ai] : [];
  });
  // The presets first, in the order they were seeded, then the
  // person's own — six faces stand on the Chat screen from the start.
  const order = ['clay', 'researcher', 'organizer', 'listener', 'writer', 'analyst'];
  return standingAis(ais, order);
}

/** The models this server has actually configured, from the clay
 *  function's authenticated action — never a list baked into the
 *  screen. A failed read is an error, not a Claude-only fallback:
 *  offering a model nobody configured is offering a refusal. */
export function useAvailableAiModels() {
  const query = useQuery({
    queryKey: ['ai-available-models'],
    staleTime: 30_000,
    queryFn: async (): Promise<AvailableAiModel[]> => {
      const { data, error } = await supabase.functions.invoke('clay', { body: { availableModels: true } });
      if (error) throw error;
      return parseAvailableAiModels(
        (data as { available_models?: unknown } | null)?.available_models);
    },
  });
  return { models: query.data ?? [], loading: query.isPending, error: query.error };
}

export function useAiDefinitions() {
  const query = useQuery({ queryKey: KEY, queryFn: fetchAis, staleTime: 30_000 });
  return { ais: query.data ?? [], loading: query.isPending };
}

/** The AI a kept conversation has chosen; null before the column
 *  lands, or when none was ever picked (the server then runs the
 *  The Agent preset, and the screen shows that same face lit). */
export function useSessionAiId(sessionId: string | null) {
  const query = useQuery({
    queryKey: ['ai-session-current', sessionId],
    enabled: !!sessionId,
    queryFn: async (): Promise<string | null> => {
      const { data, error } = await db.from('ai_sessions')
        .select('current_ai_definition_id').eq('id', sessionId!).maybeSingle();
      if (error) return null;
      return (data as { current_ai_definition_id?: string | null } | null)?.current_ai_definition_id ?? null;
    },
  });
  return query.data ?? null;
}

export async function setSessionAi(sessionId: string, definitionId: string): Promise<void> {
  const { error } = await db.from('ai_sessions')
    .update({ current_ai_definition_id: definitionId }).eq('id', sessionId);
  if (error) throw error;
}

/** Writes who a new chat is with: one Agent, or several (the first leads). */
export async function setSessionAis(sessionId: string, ids: readonly string[]): Promise<void> {
  const { error } = await db.from('ai_sessions')
    .update({ current_ai_definition_id: ids[0], ...(ids.length > 1 ? { ai_team: [...ids] } : {}) }).eq('id', sessionId);
  if (error) throw error;
}

export interface AiDraft {
  name: string;
  role: string;
  behavior: string;
  model: AiDefinition['model'];
  effort: AiDefinition['effort'];
  capabilities: CapabilityChoices;
  memoryScope: AiMemoryScope;
  caution: AiCaution;
  avatarUrl: string | null;
  avatarColor: string | null;
  avatarIcon: string | null;
}

/** Pure. An Agent as its editor starts from it. */
export const draftOf = (ai: AiDefinition): AiDraft => ({
  name: ai.name, role: ai.role, behavior: ai.behavior, model: ai.model, effort: ai.effort,
  capabilities: { ...ai.capabilities }, memoryScope: ai.memoryScope, caution: ai.caution,
  // The Agent's seeded colour is never drawn, so it is not one a person picked.
  avatarUrl: ai.avatarUrl, avatarColor: ai.presetKey === 'clay' ? null : ai.avatarColor, avatarIcon: ai.avatarIcon ?? null,
});

const revisionRow = (definitionId: string, revision: number, d: AiDraft) => ({
  definition_id: definitionId,
  revision,
  name: d.name.trim().slice(0, 80),
  role: d.role.trim().slice(0, 200),
  behavior: d.behavior.trim().slice(0, 8000),
  model: d.model,
  effort: d.effort,
  capabilities: parseCapabilityChoices(d.capabilities),
  memory_scope: d.memoryScope,
  caution: d.caution,
  avatar_url: d.avatarUrl,
  avatar_color: d.avatarColor,
  // Left out when unset, so saving works before the column lands.
  ...(d.avatarIcon ? { avatar_icon: d.avatarIcon } : {}),
});

/** Saves a draft: a new AI of the person's own, or a new immutable
 *  revision of one they own. Editing a preset writes the person's
 *  own definition for that same slot, so the face changes in place
 *  and nobody is asked to copy first. Returns the definition's id. */
export function useSaveAi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ editing, draft }: { editing: AiDefinition | null; draft: AiDraft }): Promise<string> => {
      const userId = await getCurrentUserId();
      if (!userId) throw new Error('Sign in to make an AI.');
      let definitionId = editing && !editing.presetKey ? editing.id : null;
      let revision = definitionId ? editing!.revision + 1 : 1;
      if (!definitionId) {
        const { data, error } = await db.from('ai_definitions')
          .insert({ owner_user_id: userId, based_on_preset_key: editing?.presetKey ?? null }).select('id').single();
        if (error || !data) throw error ?? new Error('Could not make the AI.');
        definitionId = (data as { id: string }).id;
        revision = 1;
      }
      const { data: rev, error: revError } = await db.from('ai_definition_revisions')
        .insert(revisionRow(definitionId, revision, draft)).select('id').single();
      if (revError || !rev) {
        // A fresh definition with no revision is nobody: archive it
        // rather than leave it standing in the list's way.
        if (revision === 1) {
          await db.from('ai_definitions').update({ archived_at: new Date().toISOString() }).eq('id', definitionId);
        }
        throw revError ?? new Error('Could not save the AI.');
      }
      const { error } = await db.from('ai_definitions')
        .update({ current_revision_id: (rev as { id: string }).id }).eq('id', definitionId);
      if (error) throw error;
      return definitionId;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

/** A face the person uploads, in the same public bucket a profile
 *  photo uses. No image is generated. */
export async function uploadAiAvatar(file: File): Promise<string> {
  const userId = await getCurrentUserId();
  if (!userId) throw new Error('Sign in to make an AI.');
  const ext = file.name.split('.').pop()?.toLowerCase() || 'png';
  const path = `${userId}/ai-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from('avatars').upload(path, file, { upsert: true, contentType: file.type });
  if (error) throw error;
  return supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl;
}
