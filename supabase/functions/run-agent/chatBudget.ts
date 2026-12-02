// What a chat message may spend. A Copilot conversation lives on one run
// for as long as its session does, so the run's cost is the whole
// conversation's: the per-run cap judges what the person's current message
// has cost instead, and the next message gets its own allowance. The month's
// budget (budget.ts) stands over the conversation's whole cost.
// Pure: no I/O, no clock.

import { entryForBody } from "./dispatch.ts";

/** Which limit a turn stands at: the month's budget, or this message's cap. */
export type ChatBudgetStop = "month" | "message";

/**
 * Pure. The run's cost when the person's current message began, for the
 * request that drives this slice. A message begins now; every other entry (a
 * continuation, an approval's decision, a revival) goes on with the one the
 * transcript kept. A transcript that kept none counts the whole run, so a
 * turn under way never gains allowance.
 */
export function chatStartCost(
  body: Parameters<typeof entryForBody>[0],
  run: { cost_usd: number | string | null; transcript: { messageStartCost?: unknown } | null },
): number {
  const runCost = Number(run.cost_usd || 0);
  if (entryForBody(body) === "message") return runCost;
  const kept = run.transcript?.messageStartCost;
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

/**
 * Pure. What the person is told: which limit it was, and how to go on. A
 * conversation begun before this month brings its whole cost to its own
 * check and to no other run's, so while the others stand under the budget a
 * new conversation goes on now.
 */
export function chatBudgetNote(stop: ChatBudgetStop, args: {
  budget: number; spentBefore: number; messageCap: number; inSpace: boolean; runCreatedAt: string; monthStart: Date;
}): string {
  if (stop === "message") {
    return `1 回の発言に使える AI 費用の上限（$${args.messageCap}）に達したため、続きは止まりました。もう一度話しかけると、続きから進められます。`;
  }
  const whose = args.inSpace ? "この Space の今月の AI 予算" : "今月の AI 予算（個人）";
  if (new Date(args.runCreatedAt) < args.monthStart && args.spentBefore < args.budget) {
    return `前の月に始まったこの会話の費用の累計を合わせると、${whose}の上限（$${args.budget}）に達するため、続きは止まりました。新しい会話で話しかけると、今月のうちに進められます。`;
  }
  return `${whose}の上限（$${args.budget}）に達したため、続きは止まりました。来月、新しい会話で話しかけると進められます。`;
}
