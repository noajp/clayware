// CUX-10: Per-chat model & effort preferences for Clay's chat composer.
// Choices are restricted to the 3 supported Anthropic models (Sonnet 5.5,
// Opus 5.5, Haiku 5.5) and 3 effort levels (low, medium, high).

export type ChatModelId = 'claude-sonnet-5-5' | 'claude-opus-5-5' | 'claude-haiku-5-5';
export type ChatEffortLevel = 'low' | 'medium' | 'high';

export interface ChatSettings {
  model: ChatModelId;
  effort: ChatEffortLevel;
}

export const DEFAULT_CHAT_MODEL: ChatModelId = 'claude-sonnet-5-5';
export const DEFAULT_CHAT_EFFORT: ChatEffortLevel = 'medium';

export const CHAT_MODEL_OPTIONS: readonly { id: ChatModelId; label: string }[] = [
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
  { id: 'claude-opus-5-5', label: 'Opus 5.5' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
] as const;

export const CHAT_EFFORT_OPTIONS: readonly { id: ChatEffortLevel; label: string }[] = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
] as const;

const STORAGE_KEY = 'clayware.copilot.settings';

const VALID_MODELS = new Set<string>(CHAT_MODEL_OPTIONS.map((o) => o.id));
const VALID_EFFORTS = new Set<string>(CHAT_EFFORT_OPTIONS.map((o) => o.id));

export function readChatSettings(): ChatSettings {
  if (typeof window === 'undefined') {
    return { model: DEFAULT_CHAT_MODEL, effort: DEFAULT_CHAT_EFFORT };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { model: DEFAULT_CHAT_MODEL, effort: DEFAULT_CHAT_EFFORT };
    const parsed = JSON.parse(raw) as { model?: unknown; effort?: unknown };
    return {
      model: typeof parsed.model === 'string' && VALID_MODELS.has(parsed.model)
        ? (parsed.model as ChatModelId)
        : DEFAULT_CHAT_MODEL,
      effort: typeof parsed.effort === 'string' && VALID_EFFORTS.has(parsed.effort)
        ? (parsed.effort as ChatEffortLevel)
        : DEFAULT_CHAT_EFFORT,
    };
  } catch {
    return { model: DEFAULT_CHAT_MODEL, effort: DEFAULT_CHAT_EFFORT };
  }
}

export function writeChatSettings(settings: ChatSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}
