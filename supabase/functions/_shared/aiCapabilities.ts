// The AI creator's capability registry and effective-permission rule
// (docs/research/2026-12-action-ai-creator.md).
//
// A capability is a bundle a person understands, never a tool name. An AI
// definition only ever narrows: the effective permission is the
// intersection of what the definition asked for and what is actually
// available to this person in this place. Nothing here grants anything —
// RLS, entry policy, connection permissions and approval still decide
// every call after this gate lets it through.
//
// Pure and dependency-free, so the same registry can be read by the turn
// assembly, tests, and (mirrored) the editor screen.

export type CapabilityLevel = "off" | "read" | "act";

export type AiCapabilityId =
  | "web"
  | "code"
  | "files"
  | "memory"
  | "connections"
  | "work"
  | "apps"
  | "schedule"
  | "delegate";

export interface AiCapability {
  id: AiCapabilityId;
  label: string;
  description: string;
  /** The levels a definition may pick. A read-only capability never
   *  offers "act", so the editor cannot draw a toggle that does nothing. */
  levels: readonly CapabilityLevel[];
}

// Only capabilities the Chat turn actually assembles today. Browser/PC
// operation is not offered in Chat (capabilities.ts: pc_browser is
// Element-run only), so it is deliberately absent rather than shown
// disabled.
export const AI_CAPABILITIES: readonly AiCapability[] = [
  { id: "web", label: "Webで調べる", description: "検索、ページ読み取り、外の公開情報", levels: ["off", "read"] },
  { id: "code", label: "計算・コード", description: "サンドボックスでの計算とファイル作成", levels: ["off", "act"] },
  { id: "files", label: "ファイル", description: "添付と保存されたファイル", levels: ["off", "read", "act"] },
  { id: "memory", label: "記憶", description: "選んだ記憶の範囲の中だけ", levels: ["off", "read", "act"] },
  { id: "connections", label: "つながっているサービス", description: "その場所で本人が使える接続", levels: ["off", "read", "act"] },
  { id: "work", label: "Claywareの仕事", description: "Portfolio、Object、Element、表、ボード", levels: ["off", "read", "act"] },
  { id: "apps", label: "アプリ", description: "Sustainmentのアプリ", levels: ["off", "read", "act"] },
  { id: "schedule", label: "予定", description: "繰り返しと一回きりの実行", levels: ["off", "read", "act"] },
  { id: "delegate", label: "ほかに任せる", description: "背景実行と子実行", levels: ["off", "act"] },
] as const;

export type CapabilityChoices = Partial<Record<AiCapabilityId, CapabilityLevel>>;
export type EffectiveCapabilities = Record<AiCapabilityId, CapabilityLevel>;

const RANK: Record<CapabilityLevel, number> = { off: 0, read: 1, act: 2 };
const BY_ID = new Map(AI_CAPABILITIES.map((c) => [c.id, c]));

function clamp(id: AiCapabilityId, level: CapabilityLevel): CapabilityLevel {
  const levels = BY_ID.get(id)!.levels;
  // The strongest offered level that does not exceed the ask. "read" on
  // an off/act capability (code) is not a real state, so it falls to off
  // rather than silently becoming act.
  let best: CapabilityLevel = "off";
  for (const l of levels) if (RANK[l] <= RANK[level] && RANK[l] > RANK[best]) best = l;
  return best;
}

/** Pure. A stored jsonb value read back as choices: unknown ids and
 *  levels are dropped, never trusted. */
export function parseCapabilityChoices(value: unknown): CapabilityChoices {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: CapabilityChoices = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (BY_ID.has(k as AiCapabilityId) && (v === "off" || v === "read" || v === "act")) {
      out[k as AiCapabilityId] = clamp(k as AiCapabilityId, v);
    }
  }
  return out;
}

/**
 * Pure. The one rule: effective = definition ∩ available. `available`
 * names what this person in this place can actually reach (absent means
 * available at full strength — RLS and entry policy still bound it);
 * a capability the definition did not ask for is off.
 */
export function resolveEffectiveCapabilities(
  requested: CapabilityChoices,
  available: CapabilityChoices = {},
): EffectiveCapabilities {
  const out = {} as EffectiveCapabilities;
  for (const c of AI_CAPABILITIES) {
    const ask = clamp(c.id, requested[c.id] ?? "off");
    const cap = available[c.id] === undefined ? "act" : clamp(c.id, available[c.id]!);
    out[c.id] = RANK[ask] <= RANK[cap] ? ask : cap;
  }
  return out;
}

// ── Which capability a tool belongs to ─────────────────────────────────────

/** Runtime parts, not capabilities: conversation, plan, question cards
 *  and tool search are always there (design: 常にある実行環境の部品).
 *  Changing the AI's own model is the person's act on their definition,
 *  gated on their explicit words (aiModelChange.ts) — an AI with every
 *  capability cut can still be moved to another model. */
const ALWAYS_ON = new Set(["record_plan", "ask_question", "tool_search_tool_bm25", "change_ai_model", "hand_to_agents"]);

const BY_TOOL: Record<string, AiCapabilityId> = {
  web_search: "web",
  web_fetch: "web",
  explore: "web",
  socialSearch: "web",
  imageSearch: "web",
  placeSearch: "web",
  realtimeInfo: "web",
  code_execution: "code",
  saveGeneratedFile: "code",
  propose_connection: "connections",
  undoRecentWrites: "connections",
  startElementRuns: "delegate",
  stopRuns: "delegate",
  awaitRuns: "delegate",
  propose_run_start: "delegate",
  delegateToRunner: "delegate",
  listDelegatedElements: "delegate",
};

const BY_AREA: Record<string, AiCapabilityId> = {
  files: "files",
  memory: "memory",
  connection: "connections",
  sustainment: "apps",
  automation: "schedule",
  strategy: "work",
  execution: "work",
  table: "work",
  board: "work",
  harness: "work",
};

export interface ToolDescriptor {
  name: string;
  /** Catalog area, when the tool is a catalog tool. */
  area?: string;
  /** A connected service's declared operation. */
  integration?: boolean;
}

/** Pure. The capability a tool spends, or null for always-on runtime
 *  parts. An unrecognised tool answers "work" — the narrowest safe
 *  reading is that it must be asked for, never that it is free. */
export function capabilityOfTool(tool: ToolDescriptor): AiCapabilityId | null {
  if (ALWAYS_ON.has(tool.name)) return null;
  if (tool.integration) return "connections";
  return BY_TOOL[tool.name] ?? (tool.area ? BY_AREA[tool.area] : undefined) ?? "work";
}

/**
 * Pure. Whether one call may run under the effective capabilities.
 * `effect` is the call's own effect (a multi-action tool is judged call
 * by call): read needs read, write and delete need act. This is checked
 * when tools are offered AND again at the execution entrance, so a
 * frozen or guessed tool name stops here too.
 */
export function capabilityAllows(
  effective: EffectiveCapabilities,
  tool: ToolDescriptor,
  effect: "read" | "write" | "delete",
): boolean {
  const id = capabilityOfTool(tool);
  if (!id) return true;
  const level = effective[id];
  return effect === "read" ? RANK[level] >= RANK.read : level === "act";
}

/** Pure. The refusal a capability-denied call is answered with. */
export function capabilityRefusal(tool: ToolDescriptor): string {
  const id = capabilityOfTool(tool);
  const label = id ? BY_ID.get(id)!.label : tool.name;
  return `このAIの定義では「${label}」は使えません。定義を編集すれば使えるようになります。`;
}
