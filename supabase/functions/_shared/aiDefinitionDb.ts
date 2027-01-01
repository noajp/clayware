// Reading a conversation's current AI, and changing its model by
// asking in Chat (docs/research/2026-12-action-ai-creator.md).
//
// Everything is read and written with the person's own client, so RLS
// decides: their session, their definitions, and the presets. A
// definition someone else owns simply does not come back, whatever id
// the session row carries, and a revision can only be written for a
// definition they own. Any failure reading — including a schema that
// has not migrated yet — answers null, and the turn runs as it always
// has.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  revisionOfRow,
  type AiDefinitionModel, type AiDefinitionRevision,
} from "./aiDefinition.ts";
import { type AiModelChange } from "./aiModelChange.ts";
import { isRegistryModel, type RegistryModelId } from "./modelProviders.ts";

const COLUMNS = "id, preset_key, based_on_preset_key, current_revision_id, archived_at";

interface DefinitionRow {
  id: string;
  preset_key: string | null;
  based_on_preset_key: string | null;
  current_revision_id: string | null;
  archived_at: string | null;
}

async function definitionBy(userDb: SupabaseClient, column: string, value: string): Promise<DefinitionRow | null> {
  const { data } = await userDb.from("ai_definitions").select(COLUMNS).eq(column, value).maybeSingle();
  return (data as DefinitionRow | null) ?? null;
}

/** The definition standing in a slot: a preset the person has edited
 *  stands as their own version, the same face the screens show
 *  (aiCreatorModel.ts standingAis), however old the conversation's
 *  pick is. RLS lets only their own version come back. */
async function standing(userDb: SupabaseClient, row: DefinitionRow): Promise<DefinitionRow> {
  if (!row.preset_key) return row;
  const { data } = await userDb.from("ai_definitions").select(COLUMNS)
    .eq("based_on_preset_key", row.preset_key).is("archived_at", null).maybeSingle();
  return (data as DefinitionRow | null) ?? row;
}

async function revisionById(
  userDb: SupabaseClient, row: DefinitionRow, revisionId: string,
): Promise<AiDefinitionRevision | null> {
  const { data } = await userDb
    .from("ai_definition_revisions").select("*").eq("id", revisionId).maybeSingle();
  const revision = revisionOfRow(data as Record<string, unknown> | null);
  if (!revision || revision.definitionId !== row.id) return null;
  // A preset slot's memory stays under the preset's id: editing the
  // face writes the person's own definition, and what the AI learned
  // before the edit must not be orphaned by it.
  const preset = row.based_on_preset_key
    ? await definitionBy(userDb, "preset_key", row.based_on_preset_key)
    : null;
  return {
    ...revision,
    presetKey: row.preset_key,
    basedOnPresetKey: row.based_on_preset_key,
    memoryDefinitionId: preset?.id ?? row.id,
  };
}

async function revisionOf(userDb: SupabaseClient, row: DefinitionRow): Promise<AiDefinitionRevision | null> {
  if (!row.current_revision_id || row.archived_at) return null;
  return revisionById(userDb, row, row.current_revision_id);
}

/** One immutable revision by id, under the person's RLS — the AI a
 *  turn in flight started under (the chat driver pins the id on the
 *  transcript). Editing, switching or archiving the AI meanwhile
 *  never changes who finishes the turn, and a revision someone else
 *  owns simply does not come back. Null when it cannot be read: the
 *  turn then carries no attribution rather than a guessed one. */
export async function loadAiRevision(
  userDb: SupabaseClient,
  revisionId: string,
): Promise<AiDefinitionRevision | null> {
  try {
    const { data } = await userDb
      .from("ai_definition_revisions").select("definition_id").eq("id", revisionId).maybeSingle();
    const definitionId = (data as { definition_id?: string } | null)?.definition_id;
    if (!definitionId) return null;
    const row = await definitionBy(userDb, "id", definitionId);
    return row ? await revisionById(userDb, row, revisionId) : null;
  } catch {
    return null;
  }
}

/** The Agents of a chat with several, in order; null for a chat with one,
 *  or when fewer than two can still be read. */
export async function loadSessionTeam(userDb: SupabaseClient, sessionId: string): Promise<AiDefinitionRevision[] | null> {
  try {
    const { data } = await userDb.from("ai_sessions").select("ai_team").eq("id", sessionId).maybeSingle();
    const ids = (data as { ai_team?: string[] | null } | null)?.ai_team;
    if (!Array.isArray(ids) || ids.length < 2) return null;
    const team: AiDefinitionRevision[] = [];
    for (const id of ids) {
      const row = await definitionBy(userDb, "id", id);
      const ai = row ? await revisionOf(userDb, await standing(userDb, row)) : null;
      if (ai && !team.some((t) => t.definitionId === ai.definitionId)) team.push(ai);
    }
    return team.length > 1 ? team : null;
  } catch {
    return null;
  }
}

export async function loadSessionAi(
  userDb: SupabaseClient,
  sessionId: string,
): Promise<AiDefinitionRevision | null> {
  try {
    const { data: session } = await userDb
      .from("ai_sessions").select("current_ai_definition_id").eq("id", sessionId).maybeSingle();
    const definitionId = (session as { current_ai_definition_id?: string | null } | null)?.current_ai_definition_id;
    // No pick yet is the Agent preset, in exactly the same shape as
    // anyone's AI — the face the Chat screen shows lit, not a second
    // built-in character hiding behind it.
    const row = definitionId
      ? await definitionBy(userDb, "id", definitionId)
      : await definitionBy(userDb, "preset_key", "clay");
    return row ? await revisionOf(userDb, await standing(userDb, row)) : null;
  } catch {
    return null;
  }
}

/**
 * The model change a person asked for in Chat, written the way the
 * editor writes one (aiCreatorData.ts): a new immutable revision of
 * the same definition, every other field carried over, the current
 * pointer moved. A preset is read-only, so the person's own definition
 * for that slot is written instead and the face changes in place —
 * nobody is asked to copy first. The definition is read again here, so
 * an edit made in Settings while the turn ran is built on, not
 * overwritten. The same model is no change and writes no revision.
 *
 * Nothing here touches the run: the turn that asked ends under the
 * model it started with, and the next message finds the definition and
 * the run's pin disagreeing and retires the run (aiModelChange.ts).
 */
export async function changeSessionAiModel(
  userDb: SupabaseClient,
  args: { userId: string; sessionId: string; current: AiDefinitionRevision; model: string; configuredModels: readonly RegistryModelId[] },
): Promise<AiModelChange> {
  // The hard gate behind the tool: asking in Chat moves an AI only
  // to a registry model this server has actually configured
  // (aiModelChange.ts). An unconfigured or unknown model is refused
  // here however it was named, never swapped for a near one.
  if (!isRegistryModel(args.model)) {
    throw new Error(`モデル「${args.model}」は登録されていません。`);
  }
  if (!args.configuredModels.includes(args.model)) {
    throw new Error(`モデル「${args.model}」はこのサーバーにまだ設定されていないため、選べません。`);
  }
  const model = args.model as AiDefinitionModel;
  const row = await definitionBy(userDb, "id", args.current.definitionId);
  const base = row ? await revisionOf(userDb, await standing(userDb, row)) : null;
  if (!base) throw new Error("いまのAI定義を読めませんでした。");
  const unchanged: AiModelChange = {
    changed: false,
    definitionId: base.definitionId,
    previousRevisionId: base.revisionId,
    revisionId: base.revisionId,
    revision: base.revision,
    fromModel: base.model,
    toModel: model,
  };
  if (base.model === model) return unchanged;

  let definitionId = base.definitionId;
  let revision = base.revision + 1;
  if (base.presetKey) {
    const { data, error } = await userDb.from("ai_definitions")
      .insert({ owner_user_id: args.userId, based_on_preset_key: base.presetKey })
      .select("id").single();
    if (error || !data) throw new Error(`モデルを変えられませんでした: ${error?.message ?? "AI定義を作れませんでした"}`);
    definitionId = (data as { id: string }).id;
    revision = 1;
  }
  const { data: rev, error: revError } = await userDb.from("ai_definition_revisions").insert({
    definition_id: definitionId,
    revision,
    name: base.name,
    role: base.role,
    behavior: base.behavior,
    model,
    effort: base.effort,
    capabilities: base.capabilities,
    memory_scope: base.memoryScope,
    caution: base.caution,
    avatar_url: base.avatarUrl,
    avatar_color: base.avatarColor,
    ...(base.avatarIcon ? { avatar_icon: base.avatarIcon } : {}),
  }).select("id").single();
  if (revError || !rev) {
    // A fresh definition with no revision is nobody: archive it rather
    // than leave it standing in the slot's way.
    if (revision === 1) {
      await userDb.from("ai_definitions")
        .update({ archived_at: new Date().toISOString() }).eq("id", definitionId);
    }
    throw new Error(`モデルを変えられませんでした: ${revError?.message ?? "リビジョンを書けませんでした"}`);
  }
  const revisionId = (rev as { id: string }).id;
  const { error } = await userDb.from("ai_definitions")
    .update({ current_revision_id: revisionId }).eq("id", definitionId);
  if (error) throw new Error(`モデルを変えられませんでした: ${error.message}`);
  // The conversation names the definition now standing. Best effort:
  // the change has landed either way, and a pick still naming the
  // preset resolves to this same version when it is read.
  await userDb.from("ai_sessions")
    .update({ current_ai_definition_id: definitionId }).eq("id", args.sessionId)
    .then(() => {}, () => {});
  return { ...unchanged, changed: true, definitionId, revisionId, revision };
}
