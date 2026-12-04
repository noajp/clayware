// Shared open-run status list across all edge functions (D3a).
// Kept in exact order with web/src/AIP/ai/agentData.ts AGENT_RUN_OPEN_STATUSES
// and pinned by web/tests/executionChain.test.ts.

export const OPEN_RUN_STATUSES = [
  "queued",
  "running",
  "awaiting_approval",
  "paused",
  "awaiting_input",
] as const;

export type OpenRunStatus = (typeof OPEN_RUN_STATUSES)[number];

/** Pure. True when a run status represents an open Element run. */
export function isOpenRunStatus(status: string | null | undefined): status is OpenRunStatus {
  return typeof status === "string" && (OPEN_RUN_STATUSES as readonly string[]).includes(status);
}
