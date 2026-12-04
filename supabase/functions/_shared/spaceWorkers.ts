// Shared Space AI Worker lookup (D5): resolves the Clayware-engine AI Worker
// for a Space (excluding external claude-code runners), reused by automations,
// driveEngine, and delegation fan-out so all three pick the same Worker.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

export interface SpaceWorkerRow {
  id: string;
  name?: string | null;
  ai_config?: { runner?: unknown } | null;
}

/** Pure. Picks the preferred engine-runnable AI Worker ("Claude" first, else first non-claude-code). */
export function pickEngineAiWorker(rows: readonly SpaceWorkerRow[] | null | undefined): string | null {
  if (!rows?.length) return null;
  const inClayware = rows.filter((w) => w.ai_config?.runner !== "claude-code");
  return (inClayware.find((w) => w.name === "Claude") ?? inClayware[0])?.id ?? null;
}

/** Looks up the Space's default Clayware-engine AI Worker id, or null if none exists. */
export async function aiWorkerOf(admin: SupabaseClient, spaceId: string): Promise<string | null> {
  const { data } = await admin
    .from("workers")
    .select("id, name, ai_config")
    .eq("activity_space_id", spaceId)
    .eq("type", "ai_agent")
    .eq("status", "active")
    .order("created_at")
    .limit(20);
  return pickEngineAiWorker((data ?? []) as SpaceWorkerRow[]);
}
