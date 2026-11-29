import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { errorMessage, type ToolDef, type ToolResult } from "./boardTools.ts";

// Setting up how a Space's work is organised: a Vision (what the Space aims
// at; Portfolios hang from it, strategyTools.ts createInitiative) and a
// Domain (a place of activity; Objects and Elements live in it). The same
// rows the app's sidebar makes, under the same RLS: a member of the Space
// may make either, and the Domain's maker is enrolled as its owner by the
// domains_enrol_creator trigger. Both are made visible to the whole Space
// (privacy workspace) unless asked private.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const VISION_TOOLS: ToolDef[] = [
  {
    name: "createVision",
    description: "Space に Vision（その Space の目指す姿。Portfolio はどれか一つの Vision に属する）を作る。入れ子にはしない。",
    input_schema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "Space の UUID" },
        name: { type: "string" },
        description: { type: "string", description: "目指す姿" },
      },
      required: ["spaceId", "name"],
      additionalProperties: false,
    },
  },
];

export const DOMAIN_TOOLS: ToolDef[] = [
  {
    name: "createDomain",
    description: "Space に Domain（活動の場。Object と Element はこの中に置く）を作る。作った人がその Domain の owner になる。",
    input_schema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "Space の UUID" },
        name: { type: "string" },
        description: { type: "string" },
        private: { type: "boolean", description: "true ならメンバーだけが見る（既定は Space の全員）" },
      },
      required: ["spaceId", "name"],
      additionalProperties: false,
    },
  },
];

export const ORG_TOOL_NAMES = new Set([...VISION_TOOLS, ...DOMAIN_TOOLS].map((t) => t.name));

export async function runOrgTool(
  db: SupabaseClient, name: string, input: Record<string, unknown>, userId: string | null,
): Promise<ToolResult> {
  try {
    if (!userId) return { ok: false, error: "Sign in to change the Space" };
    const spaceId = typeof input.spaceId === "string" ? input.spaceId.trim() : "";
    if (!UUID.test(spaceId)) return { ok: false, error: "spaceId must be a Space UUID" };
    const label = typeof input.name === "string" ? input.name.trim().slice(0, 200) : "";
    if (!label) return { ok: false, error: "name is required" };
    const description = typeof input.description === "string" ? input.description.trim().slice(0, 4000) || null : null;
    const privacy = input.private === true ? "private" : "workspace";

    if (name === "createVision") {
      // Insert without RETURNING, then read back in a statement of its own:
      // RETURNING is checked against visions_select, whose
      // user_can_see_vision(id) looks the Vision up by id in the statement's
      // snapshot, where the row being inserted is not yet there — so it
      // would refuse the new row (42501) though the insert is allowed.
      const id = crypto.randomUUID();
      const { error } = await db.from("visions")
        .insert({ id, activity_space_id: spaceId, name: label, description, created_by: userId, privacy: "workspace", order_index: Date.now() });
      if (error?.code === "42501") return { ok: false, error: "Vision は自分が入っている Space にだけ作れます" };
      if (error) throw error;
      const { data, error: rErr } = await db.from("visions").select("id, name, activity_space_id").eq("id", id).single();
      if (rErr) throw rErr;
      return { ok: true, data };
    }

    if (name === "createDomain") {
      // Insert without RETURNING, then read back: the creator becomes a
      // member (and so sees the row) only in the AFTER INSERT trigger.
      const id = crypto.randomUUID();
      const { error } = await db.from("domains")
        .insert({ id, activity_space_id: spaceId, name: label, description, user_id: userId, privacy });
      if (error?.code === "42501") return { ok: false, error: "Domain は自分が入っている Space にだけ作れます" };
      if (error) throw error;
      const { data, error: rErr } = await db.from("domains").select("id, name, activity_space_id, privacy").eq("id", id).single();
      if (rErr) throw rErr;
      return { ok: true, data };
    }

    return { ok: false, error: `Unknown tool: ${name}` };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
