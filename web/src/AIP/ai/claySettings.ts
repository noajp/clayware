// The models and efforts an AI definition may choose: only the 3
// Anthropic models Chat really runs, and 3 effort levels. The
// composer picks neither — who you are talking to is the whole of it.

export type ChatModelId = 'claude-sonnet-5-5' | 'claude-opus-5-5' | 'claude-haiku-5-5';
export type ChatEffortLevel = 'low' | 'medium' | 'high';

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
