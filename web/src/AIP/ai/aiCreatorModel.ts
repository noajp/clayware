// The web twin of supabase/functions/_shared/aiCapabilities.ts and
// aiDefinition.ts: the same capability ids, the same levels each one
// really offers, and the same models Chat runs. tests/aiCapabilities
// pins the two together, so the editor can never sell a toggle the
// turn does not honour. Labels here are i18n keys; the server's are
// the words its refusals use.

import type { ChatEffortLevel } from './claySettings';

export type CapabilityLevel = 'off' | 'read' | 'act';
export type AiCapabilityId =
  | 'web' | 'code' | 'files' | 'memory' | 'connections'
  | 'work' | 'apps' | 'schedule' | 'delegate';
export type CapabilityChoices = Partial<Record<AiCapabilityId, CapabilityLevel>>;
export type AiMemoryScope = 'conversation' | 'ai' | 'person' | 'place';
export type AiCaution = 'standard' | 'ask_before_write';

/** The registry ids a definition may name (modelProviders.ts).
 *  Naming one is not an offer: the picker and the badge believe
 *  only the configured list the authenticated server route returns. */
export const AI_MODEL_IDS = [
  'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5',
  'deepseek-flash', 'deepseek-v4-pro', 'fugu-max-v2.0', 'fugu-ultra-v2.0',
] as const;
export type AiModelId = (typeof AI_MODEL_IDS)[number];

/** What Chat can really assemble around a model, as the server
 *  states it (modelProviders.ts). Clayware's own public-information
 *  tools are not in here: they run on every model, which is why an
 *  external model's web is partial rather than absent. */
export interface ModelChatFeatures {
  webSearch: boolean;
  webFetch: boolean;
  explore: boolean;
  codeExecution: boolean;
  effort: boolean;
  automaticMemory: boolean;
}

/** One configured model as a picker may see it. No key, no base URL. */
export interface AvailableAiModel {
  id: AiModelId;
  provider: string;
  providerLabel: string;
  label: string;
  vision: boolean;
  chat: ModelChatFeatures;
}

const FEATURES = ['webSearch', 'webFetch', 'explore', 'codeExecution', 'effort', 'automaticMemory'] as const;

/** Pure. The server's configured list, checked row by row: an
 *  unknown id, a missing feature or a duplicate is dropped rather
 *  than offered on a guess. */
export function parseAvailableAiModels(value: unknown): AvailableAiModel[] {
  if (!Array.isArray(value)) return [];
  const out: AvailableAiModel[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const r = raw as Record<string, unknown>;
    const chat = r.chat && typeof r.chat === 'object' && !Array.isArray(r.chat)
      ? r.chat as Record<string, unknown> : null;
    if (!(AI_MODEL_IDS as readonly string[]).includes(r.id as string)
      || out.some((m) => m.id === r.id)
      || typeof r.provider !== 'string' || typeof r.providerLabel !== 'string'
      || typeof r.label !== 'string' || !r.label || typeof r.vision !== 'boolean'
      || !chat || FEATURES.some((k) => typeof chat[k] !== 'boolean')) continue;
    out.push({
      id: r.id as AiModelId,
      provider: r.provider,
      providerLabel: r.providerLabel,
      label: r.label,
      vision: r.vision,
      chat: Object.fromEntries(FEATURES.map((k) => [k, chat[k]])) as unknown as ModelChatFeatures,
    });
  }
  return out;
}

/** Pure. How far one capability really reaches on this model:
 *  full, partial (some of its tools run, some never do), or
 *  unavailable. The editor words it and the badge dims it, so a
 *  mark never claims Anthropic's search or sandbox for a model
 *  that has neither. */
export function modelCapabilityState(
  model: AvailableAiModel, id: AiCapabilityId,
): 'full' | 'partial' | 'unavailable' {
  if (id === 'code') return model.chat.codeExecution ? 'full' : 'unavailable';
  if (id === 'web') {
    return model.chat.webSearch && model.chat.webFetch && model.chat.explore ? 'full' : 'partial';
  }
  if (id === 'files') return model.vision ? 'full' : 'partial';
  if (id === 'memory') return model.chat.automaticMemory ? 'full' : 'partial';
  return 'full';
}

export interface AiCapability {
  id: AiCapabilityId;
  label: string;
  description: string;
  levels: readonly CapabilityLevel[];
}

export const AI_CAPABILITIES: readonly AiCapability[] = [
  { id: 'web', label: 'Look things up on the web', description: 'Search, read pages, and check public information', levels: ['off', 'read'] },
  { id: 'code', label: 'Calculate and code', description: 'Compute and make files in a sandbox', levels: ['off', 'act'] },
  { id: 'files', label: 'Files', description: 'Attachments and files kept in Clayware', levels: ['off', 'read', 'act'] },
  { id: 'memory', label: 'Memory', description: 'Only inside the memory scope chosen below', levels: ['off', 'read', 'act'] },
  { id: 'connections', label: 'Connected services', description: 'The connections you can use in this place', levels: ['off', 'read', 'act'] },
  { id: 'work', label: 'Work in Clayware', description: 'Portfolios, Objects, Elements, tables and boards', levels: ['off', 'read', 'act'] },
  { id: 'apps', label: 'Apps', description: 'The apps built in Sustainment', levels: ['off', 'read', 'act'] },
  { id: 'schedule', label: 'Schedules', description: 'Work that runs again, or once later', levels: ['off', 'read', 'act'] },
  { id: 'delegate', label: 'Hand work on', description: 'Background runs and child runs', levels: ['off', 'act'] },
] as const;

const RANK: Record<CapabilityLevel, number> = { off: 0, read: 1, act: 2 };
const BY_ID = new Map(AI_CAPABILITIES.map((c) => [c.id, c]));

function clamp(id: AiCapabilityId, level: CapabilityLevel): CapabilityLevel {
  let best: CapabilityLevel = 'off';
  for (const l of BY_ID.get(id)!.levels) if (RANK[l] <= RANK[level] && RANK[l] > RANK[best]) best = l;
  return best;
}

/** Pure. A stored jsonb value read back as choices, sanitised the
 *  same way the server sanitises it. */
export function parseCapabilityChoices(value: unknown): CapabilityChoices {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: CapabilityChoices = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (BY_ID.has(k as AiCapabilityId) && (v === 'off' || v === 'read' || v === 'act')) {
      out[k as AiCapabilityId] = clamp(k as AiCapabilityId, v);
    }
  }
  return out;
}

/** The Agent everyone starts with, by name: shown until its definition is read. */
export const DEFAULT_AI_NAME = 'ヘキサゴン';

/** One AI as the screens hold it: the definition, and the revision
 *  now in use. No secrets, no connection credentials — a definition
 *  only ever narrows what its person could already do. */
export interface AiDefinition {
  id: string;
  /** Set for a platform preset. Editing one writes the person's own
   *  definition for that same slot; the screen never says "copy". */
  presetKey: string | null;
  /** The preset slot this owned definition stands in, if any. */
  basedOnPresetKey: string | null;
  revisionId: string;
  revision: number;
  name: string;
  role: string;
  behavior: string;
  model: AiModelId;
  effort: ChatEffortLevel;
  capabilities: CapabilityChoices;
  memoryScope: AiMemoryScope;
  caution: AiCaution;
  avatarUrl: string | null;
  avatarColor: string | null;
  /** Its own icon (itemIconValue.ts); none is the mark it came with. */
  avatarIcon?: string | null;
  /** The preset id this owned version replaced, so older conversations still stand under it. */
  alsoIds?: string[];
}

/** Pure. What a badge may claim here: the definition asked for it,
 *  and this place and this configured model actually carry it. A
 *  model the server has not configured (or has not answered for
 *  yet) carries nothing — the AI cannot run, so its badge claims
 *  no capability at all. Code is the Anthropic sandbox alone;
 *  web stays read on an external model because Clayware's own
 *  public-information tools run there, and modelCapabilityState
 *  is what keeps that mark partial. Connections need a place and
 *  at least one service really connected in it; a memory scope of
 *  this conversation alone carries no memory at all. */
export function effectiveCapabilities(
  ai: Pick<AiDefinition, 'model' | 'capabilities' | 'memoryScope'>,
  here: { spaceId: string | null; connectedServices: number },
  model: AvailableAiModel | null,
): Record<AiCapabilityId, CapabilityLevel> {
  if (!model || model.id !== ai.model) {
    return Object.fromEntries(AI_CAPABILITIES.map((c) => [c.id, 'off'])) as Record<AiCapabilityId, CapabilityLevel>;
  }
  const available: CapabilityChoices = {
    code: model.chat.codeExecution ? 'act' : 'off',
    connections: here.spaceId && here.connectedServices > 0 ? 'act' : 'off',
    memory: ai.memoryScope === 'conversation' ? 'off' : 'act',
    ...(here.spaceId ? {} : { work: 'off' as const, apps: 'off' as const, schedule: 'off' as const, delegate: 'off' as const }),
  };
  const out = {} as Record<AiCapabilityId, CapabilityLevel>;
  for (const c of AI_CAPABILITIES) {
    const ask = clamp(c.id, ai.capabilities[c.id] ?? 'off');
    const cap = available[c.id] === undefined ? 'act' : clamp(c.id, available[c.id]!);
    out[c.id] = RANK[ask] <= RANK[cap] ? ask : cap;
  }
  return out;
}

/** The memory scopes the editor offers, each with its store
 *  (docs/research/2026-12-action-ai-creator.md): what an AI learns
 *  by itself is that AI's and its person's, however wide it may
 *  read, and never the shared memory. */
export const AI_MEMORY_SCOPES: readonly { id: AiMemoryScope; label: string; description: string }[] = [
  { id: 'conversation', label: 'This conversation only', description: 'Reads no long-term memory and keeps none' },
  { id: 'ai', label: 'This AI only', description: 'Only what this AI and you kept' },
  { id: 'person', label: 'My memory', description: 'Your own memory, never the shared one' },
  { id: 'place', label: 'This place too', description: 'Your memory and this place’s shared memory' },
] as const;

/** Pure. The faces that stand, in order: each preset slot shows the
 *  person's own edited version when they have one, the preset
 *  otherwise — never both — then their other AIs. */
export function standingAis(ais: AiDefinition[], order: readonly string[]): AiDefinition[] {
  const slots = order.flatMap((key) => {
    const mine = ais.find((a) => a.basedOnPresetKey === key);
    const preset = ais.find((a) => a.presetKey === key);
    const standing = mine ?? preset;
    return standing ? [mine && preset ? { ...mine, alsoIds: [preset.id] } : standing] : [];
  });
  const shown = new Set(slots.map((a) => a.id));
  return [...slots, ...ais.filter((a) => !a.presetKey && !shown.has(a.id))];
}

/** Pure. The standing AI a stored definition id names, or null when
 *  none does — an archived or unknown AI is never shown as another.
 *  A memory kept before a preset was edited still carries the
 *  preset's id, so the edited version answers for it (alsoIds). */
export function standingAiById(id: string | null | undefined, ais: readonly AiDefinition[]): AiDefinition | null {
  if (!id) return null;
  return ais.find((a) => a.id === id || a.alsoIds?.includes(id)) ?? null;
}

/** Pure. Which standing AI a conversation belongs to. No pick yet is
 *  the Agent slot — the same face the server runs — and a pick of a
 *  preset the person has since edited stands under their version. */
export function aiIdForSession(picked: string | null | undefined, ais: readonly AiDefinition[]): string | null {
  if (!ais.length) return null;
  const hit = picked ? ais.find((a) => a.id === picked || a.alsoIds?.includes(picked)) : null;
  if (hit) return hit.id;
  return (ais.find((a) => a.presetKey === 'clay' || a.basedOnPresetKey === 'clay') ?? ais[0]).id;
}

/** Pure. The Agent everyone starts with: its chat is the Main chat. */
export function mainAi(ais: readonly AiDefinition[]): AiDefinition | null {
  const id = aiIdForSession(null, ais);
  return ais.find((a) => a.id === id) ?? null;
}

/** The most Agents one chat may hold (ai_sessions.ai_team). */
export const MAX_CHAT_AGENTS = 6;

/** Pure. The Agents a conversation is with, the one who leads first: its
 *  team when it has several, otherwise its one pick. */
export function agentsOfChat(
  chat: { current_ai_definition_id?: string | null; ai_team?: string[] | null }, ais: readonly AiDefinition[],
): AiDefinition[] {
  const team = (chat.ai_team ?? []).flatMap((id) => standingAiById(id, ais) ?? []);
  if (team.length > 1) return team;
  const id = aiIdForSession(chat.current_ai_definition_id, ais);
  return ais.filter((a) => a.id === id);
}

/** Pure. Who a chat on screen is with: a draft's pick before its row
 *  exists, then the row's own pick. The listed row answers first —
 *  it is noted the moment a pick is written, while a fresh read of
 *  the stored column is still in flight — and the stored column
 *  covers a conversation the list does not hold. No pick at all is
 *  the Agent slot, as the server runs it. */
export function chatAiId(
  args: {
    sessionId: string | null;
    listedAiId?: string | null;
    storedAiId?: string | null;
    draftAiId?: string | null;
  },
  ais: readonly AiDefinition[],
): string | null {
  return aiIdForSession(
    args.sessionId ? args.listedAiId ?? args.storedAiId : args.draftAiId,
    ais,
  );
}
