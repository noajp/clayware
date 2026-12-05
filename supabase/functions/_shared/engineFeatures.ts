// Safe feature rollout & 400 fallback guardrails (EVO-04).
//
// Features are snapshotted per run at slice 0 (never flipped mid-conversation),
// canary spaces are identified via dev_control.activity_space_id (service role,
// no extra RLS-writable column), and only features with `leavesArtifact: false`
// may be disabled on a 400 rejection mid-run.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

export type EngineChannel = "stable" | "canary";

export interface EngineFeatureSpec {
  name: string;
  stable: boolean;
  canary: boolean;
  /** True if enabling this feature writes blocks or state into transcript.messages
   *  that would cause 400 or corruption if the feature were later turned off mid-run. */
  leavesArtifact: boolean;
}

export const ENGINE_FEATURES: Record<string, EngineFeatureSpec> = {
  chat_request_v2: { name: "chat_request_v2", stable: true, canary: true, leavesArtifact: false },
  thinking_binding_report: { name: "thinking_binding_report", stable: true, canary: true, leavesArtifact: false },
  cache_diagnostics: { name: "cache_diagnostics", stable: true, canary: true, leavesArtifact: false },
  run_request_freeze: { name: "run_request_freeze", stable: true, canary: true, leavesArtifact: false },
  run_tail_cache: { name: "run_tail_cache", stable: true, canary: true, leavesArtifact: false },
  run_code_execution: { name: "run_code_execution", stable: false, canary: true, leavesArtifact: true },
  chat_compaction: { name: "chat_compaction", stable: false, canary: true, leavesArtifact: true },
  chat_progress_notes: { name: "chat_progress_notes", stable: false, canary: true, leavesArtifact: false },
  mid_conversation_tool_changes: { name: "mid_conversation_tool_changes", stable: false, canary: true, leavesArtifact: true },
  turn_journal: { name: "turn_journal", stable: false, canary: true, leavesArtifact: false },
};

export type EngineFeatureName = keyof typeof ENGINE_FEATURES;

export interface EngineFeatureSnapshot {
  channel: EngineChannel;
  features: Record<string, boolean>;
}

/** Pure. Resolves feature flags for a run. An existing per-run snapshot always
 *  wins so flags never change mid-conversation; unknown channels fall back to stable. */
export function resolveEngineFeatures(
  channel: string | null | undefined,
  snapshot?: EngineFeatureSnapshot | null,
): EngineFeatureSnapshot {
  if (snapshot && snapshot.features && typeof snapshot.features === "object") {
    return {
      channel: snapshot.channel === "canary" ? "canary" : "stable",
      features: { ...snapshot.features },
    };
  }
  const resolved: EngineChannel = channel === "canary" ? "canary" : "stable";
  const features: Record<string, boolean> = {};
  for (const spec of Object.values(ENGINE_FEATURES)) {
    features[spec.name] = resolved === "canary" ? spec.canary : spec.stable;
  }
  return { channel: resolved, features };
}

/** Pure. Whether a feature is safe to disable mid-run upon a 400 rejection.
 *  Features that leave blocks/artifacts in transcript.messages must pause instead. */
export function canFallbackFeature(featureName: string): boolean {
  const spec = ENGINE_FEATURES[featureName];
  if (!spec) return true;
  return !spec.leavesArtifact;
}

/** Pure. Detects Anthropic 400 errors rejecting a beta header value or optional
 *  request parameter — never matches balance, key, rate limit, or thinking signature errors. */
export function isFeatureRejection(errorText: string): boolean {
  const t = errorText || "";
  if (/bound to a different conversation|thinking.*signature|prefix_binding_mismatch/i.test(t)) return false;
  if (/credit balance|insufficient|api[_ ]key|authentication_error|rate[_ ]limit|overloaded/i.test(t)) return false;
  return (
    /Unexpected value\(s\).*for the.*anthropic-beta/i.test(t) ||
    /Extra inputs are not permitted/i.test(t) ||
    /\b400\b.*(?:Unrecognized key|anthropic-beta|not supported for this model)/i.test(t)
  );
}

/** Resolves a Space's rollout channel via dev_control.activity_space_id (service role).
 *  Only the designated dev Space gets "canary"; every other Space (or unreadable row) is "stable". */
export async function resolveSpaceChannel(
  admin: SupabaseClient | null,
  spaceId: string | null | undefined,
): Promise<EngineChannel> {
  if (!admin || !spaceId) return "stable";
  try {
    const { data } = await admin.from("dev_control").select("activity_space_id").eq("id", 1).maybeSingle();
    const devSpace = (data as { activity_space_id?: string | null } | null)?.activity_space_id;
    return devSpace && devSpace === spaceId ? "canary" : "stable";
  } catch {
    return "stable";
  }
}
