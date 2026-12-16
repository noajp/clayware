// Reading a conversation's current AI (docs/research/2026-12-action-ai-creator.md).
//
// Everything is read with the person's own client, so RLS decides: their
// session, their definitions, and the presets. A definition someone else
// owns simply does not come back, whatever id the session row carries.
// Any failure — including a schema that has not migrated yet — answers
// null, and the turn runs as it always has.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { revisionOfRow, type AiDefinitionRevision } from "./aiDefinition.ts";

export async function loadSessionAi(
  userDb: SupabaseClient,
  sessionId: string,
): Promise<AiDefinitionRevision | null> {
  try {
    const { data: session } = await userDb
      .from("ai_sessions").select("current_ai_definition_id").eq("id", sessionId).maybeSingle();
    const definitionId = (session as { current_ai_definition_id?: string | null } | null)?.current_ai_definition_id;
    if (!definitionId) return null;
    const { data: definition } = await userDb
      .from("ai_definitions").select("id, current_revision_id, archived_at")
      .eq("id", definitionId).maybeSingle();
    const def = definition as { current_revision_id?: string | null; archived_at?: string | null } | null;
    if (!def?.current_revision_id || def.archived_at) return null;
    const { data: revision } = await userDb
      .from("ai_definition_revisions").select("*").eq("id", def.current_revision_id).maybeSingle();
    return revisionOfRow(revision as Record<string, unknown> | null);
  } catch {
    return null;
  }
}
