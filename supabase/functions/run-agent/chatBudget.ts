// What a chat message may spend. A Copilot conversation lives on one run
// for as long as its session does, so the run's cost is the whole
// conversation's: the per-run cap judges what the person's current message
// has cost instead, and the next message gets its own allowance. The month's
// budget (budget.ts) stands over the conversation's whole cost.
// Pure: no I/O, no clock.

/** Which limit a turn stands at: the month's budget, or this message's cap. */
export type ChatBudgetStop = "month" | "message";

/**
 * Pure. The run's cost when the person's current message began. A message
 * begins now; every other entry (a continuation, an approval's decision, a
 * revival) goes on with the one the transcript kept. A transcript that kept
 * none counts the whole run, so a turn under way never gains allowance.
 */
export function messageStartCost(isMessage: boolean, runCost: number, kept: unknown): number {
  if (isMessage) return runCost;
  return typeof kept === "number" && kept > 0 ? Math.min(kept, runCost) : 0;
}

/**
 * Pure. The limit the turn stands at, or null while it may go on. The month
 * is named first: speaking again does not lift it.
 */
export function chatBudgetStop(args: {
  budget: number; spentBefore: number; runCost: number; startCost: number; messageCap: number;
}): ChatBudgetStop | null {
  if (args.spentBefore + args.runCost >= args.budget) return "month";
  if (args.runCost >= args.startCost + args.messageCap) return "message";
  return null;
}

/** Pure. What the person is told: which limit it was, and how to go on. */
export function chatBudgetNote(stop: ChatBudgetStop, args: { budget: number; messageCap: number; inSpace: boolean }): string {
  if (stop === "message") {
    return `1 回の発言に使える AI 費用の上限（$${args.messageCap}）に達したため、続きは止まりました。もう一度話しかけると、続きから進められます。`;
  }
  const whose = args.inSpace ? "この Space の今月の AI 予算" : "今月の AI 予算（個人）";
  return `${whose}の上限（$${args.budget}）に達したため、続きは止まりました。来月、新しい会話で話しかけると進められます。`;
}
