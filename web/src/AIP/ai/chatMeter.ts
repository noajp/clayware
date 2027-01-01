// CUX-11: Pure context & cost meter computation for the Agent's chat panel header.
// Hidden when contextTokens === 0; warns when usage reaches >= 80% of the
// compaction threshold (or context window).

const CHAT_CONTEXT_WINDOW = 1_000_000;
const CHAT_COMPACT_AT = 150_000;
const CHAT_METER_WARN_RATIO = 0.8;

export interface ChatTurnUsage {
  contextTokens: number;
  compactAt?: number;
  costUsd?: number;
  compacted?: boolean;
}

export interface ChatMeterState {
  visible: boolean;
  contextTokens: number;
  compactAt: number;
  contextWindow: number;
  /** Fraction of compactAt (0..1+). */
  compactRatio: number;
  /** Fraction of total 1M context window (0..1). */
  windowRatio: number;
  warning: boolean;
  compacted: boolean;
  tokensLabel: string;
  costLabel: string | null;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

function formatUsd(cost: number): string {
  if (cost < 0.01) return `$${cost.toFixed(4)}`;
  return `$${cost.toFixed(2)}`;
}

/** Pure (CUX-11). Computes the compact context/cost meter state from the latest
 *  assistant message's usage snapshot and optional total run cost. */
export function computeChatMeter(
  usage: ChatTurnUsage | null | undefined,
  runCostUsd?: number | null,
): ChatMeterState {
  const contextTokens = typeof usage?.contextTokens === 'number' && Number.isFinite(usage.contextTokens) && usage.contextTokens > 0
    ? Math.floor(usage.contextTokens)
    : 0;
  const compactAt = typeof usage?.compactAt === 'number' && usage.compactAt > 0
    ? Math.floor(usage.compactAt)
    : CHAT_COMPACT_AT;
  const compactRatio = compactAt > 0 ? contextTokens / compactAt : 0;
  const windowRatio = Math.min(1, contextTokens / CHAT_CONTEXT_WINDOW);
  const effectiveCost = typeof runCostUsd === 'number' && Number.isFinite(runCostUsd) && runCostUsd > 0
    ? runCostUsd
    : typeof usage?.costUsd === 'number' && Number.isFinite(usage.costUsd) && usage.costUsd > 0
    ? usage.costUsd
    : null;
  return {
    visible: contextTokens > 0,
    contextTokens,
    compactAt,
    contextWindow: CHAT_CONTEXT_WINDOW,
    compactRatio,
    windowRatio,
    warning: compactRatio >= CHAT_METER_WARN_RATIO,
    compacted: usage?.compacted === true,
    tokensLabel: `${formatTokens(contextTokens)} / ${formatTokens(compactAt)}`,
    costLabel: effectiveCost !== null ? formatUsd(effectiveCost) : null,
  };
}
