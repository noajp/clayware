// An AI definition as the turn assembly reads it
// (docs/research/2026-12-action-ai-creator.md).
//
// The definition is portable: no secrets, no connection credentials, no
// place data. Memory and connections are the person's resources; the
// definition only asks for a scope. The hard parts — evidence, approval,
// secret isolation, the mechanical log, reading the register off the
// conversation — are the platform's and no field here can switch them off.

import { parseCapabilityChoices, type CapabilityChoices } from "./aiCapabilities.ts";
import { REGISTRY_MODEL_IDS } from "./modelProviders.ts";
import type { AiMemoryBound } from "./memoryStore.ts";

/** The models a definition may name: the registry's
 *  (modelProviders.ts — Anthropic, DeepSeek, Sakana Fugu). Naming one
 *  is not being able to run it: an unconfigured provider's model is
 *  refused at call time with what is missing, and no picker offers it
 *  (availableModels). A retired model is never silently swapped: the
 *  row keeps its value and the loader refuses it, so the person is
 *  asked to choose again. */
export const AI_DEFINITION_MODELS = REGISTRY_MODEL_IDS;
export type AiDefinitionModel = (typeof AI_DEFINITION_MODELS)[number];

export type AiMemoryScope = "conversation" | "ai" | "person" | "place";
export type AiCaution = "standard" | "ask_before_write";

export interface AiDefinitionRevision {
  definitionId: string;
  revisionId: string;
  revision: number;
  name: string;
  role: string;
  behavior: string;
  model: AiDefinitionModel;
  effort: "low" | "medium" | "high";
  capabilities: CapabilityChoices;
  memoryScope: AiMemoryScope;
  caution: AiCaution;
  avatarUrl: string | null;
  avatarColor: string | null;
  /** The definition row's own facts, when the loader read it: a preset
   *  is read-only, so editing one writes the person's own definition
   *  for that slot. Absent on a bare revision row. */
  presetKey?: string | null;
  basedOnPresetKey?: string | null;
  /** Whose memory this AI keeps: the definition itself, except a
   *  preset slot, which keeps the preset's id however its person
   *  edits the face (the loader fills it in). */
  memoryDefinitionId?: string;
}

/** Pure. The memory bound this AI runs under (memoryStore.ts). */
export function aiMemoryBound(ai: AiDefinitionRevision, sharedOnly = false): AiMemoryBound {
  return {
    scope: ai.memoryScope, aiDefinitionId: ai.memoryDefinitionId ?? ai.definitionId,
    ...(sharedOnly ? { sharedOnly: true } : {}),
  };
}

const MEMORY_SCOPES = new Set(["conversation", "ai", "person", "place"]);

/** Pure. One ai_definition_revisions row as a revision, or null when the
 *  row cannot be trusted (unknown model included — see above). */
export function revisionOfRow(row: Record<string, unknown> | null | undefined): AiDefinitionRevision | null {
  if (!row) return null;
  const s = (k: string) => (typeof row[k] === "string" ? (row[k] as string) : "");
  const model = s("model");
  if (!s("id") || !s("definition_id") || !s("name")) return null;
  if (!(AI_DEFINITION_MODELS as readonly string[]).includes(model)) return null;
  const effort = s("effort");
  return {
    definitionId: s("definition_id"),
    revisionId: s("id"),
    revision: typeof row.revision === "number" ? row.revision : 1,
    name: s("name"),
    role: s("role"),
    behavior: s("behavior"),
    model: model as AiDefinitionModel,
    effort: effort === "low" || effort === "high" ? effort : "medium",
    capabilities: parseCapabilityChoices(row.capabilities),
    memoryScope: (MEMORY_SCOPES.has(s("memory_scope")) ? s("memory_scope") : "person") as AiMemoryScope,
    caution: s("caution") === "ask_before_write" ? "ask_before_write" : "standard",
    avatarUrl: s("avatar_url") || null,
    avatarColor: s("avatar_color") || null,
  };
}

/**
 * Pure. The definition's own words for the context block: who this AI is
 * and what it cares about. It carries no capability claims (the tools
 * actually offered say that), no tone setting (the register is read off
 * the conversation), and it states its own rank — the person's current
 * request is stronger, the platform's policy stronger still.
 */
export function aiDefinitionSection(ai: AiDefinitionRevision): string {
  return [
    "# いまのAI",
    `あなたは「${ai.name}」です。${ai.role ? `役割: ${ai.role}` : ""}`.trim(),
    ai.behavior.trim(),
    "これは利用者が作ったAI定義です。いまの依頼はこの定義の好みより強く、権限とプラットフォームの方針はこの定義では変えられません。言葉のレジスタ（敬語かくだけた言葉か）は相手の言葉に従ってください。",
  ].filter(Boolean).join("\n");
}
