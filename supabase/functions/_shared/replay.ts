// Deterministic model-response replay & binding verification (EVO-06):
//
// Replays recorded transcripts (for runs that did not pause for approvals or
// questions) through `runLoop`, verifying:
//   (a) Each `callModel` request matches the recorded persisted-messages hash
//       (computed on the persisted form after `stripToolResultImages`, matching
//       what chat transcripts actually store).
//   (b) Every consecutive pair of model requests has zero `bindingBreaks`.

import {
  runLoop, type Block, type LoopDeps, type LoopState, type ModelTurn, type Msg, type ToolCall, type ToolResult,
} from "./agentLoop.ts";
import { serializeMessagesWire } from "./chatContext.ts";
import { bindingBreaks, type BindingBreak } from "./requestPrefix.ts";
import { stripToolResultImages } from "./toolResultImages.ts";

export interface TurnMetaEntry {
  turn: number;
  model: string | null;
  stop_reason: string | null;
  /** SHA-256 hex of `serializeMessagesWire(stripToolResultImages(messages))`
   *  at the moment `callModel` was invoked for this turn. */
  messages_hash: string;
}

export interface RecordedTranscript {
  messages: Msg[];
  turnMeta?: TurnMetaEntry[];
}

export interface RecordedTurn {
  content: Block[];
  stop_reason: string | null;
  model: string | null;
  messages_hash: string | null;
}

export interface ReplayCassette {
  /** Initial messages before the first recorded assistant turn (e.g. first user message). */
  seedMessages: Msg[];
  turns: RecordedTurn[];
  toolResults: Map<string, ToolResult>;
  turnMeta: TurnMetaEntry[];
}

/**
 * Pure. Canonical SHA-256 hash of messages in their persisted form
 * (`stripToolResultImages` -> `serializeMessagesWire`), so chat transcripts
 * whose images were externalised/stripped hash identically on record & replay.
 */
export async function hashPersistedMessages(messages: readonly Msg[]): Promise<string> {
  const persisted = stripToolResultImages(messages as Msg[]);
  const wire = serializeMessagesWire(persisted);
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(wire));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Pure. Extracts a deterministic replay cassette from a saved transcript.
 */
export function cassetteOf(transcript: RecordedTranscript): ReplayCassette {
  const messages = Array.isArray(transcript.messages) ? transcript.messages : [];
  const turnMeta = Array.isArray(transcript.turnMeta) ? transcript.turnMeta : [];
  const seedMessages: Msg[] = [];
  const turns: RecordedTurn[] = [];
  const toolResults = new Map<string, ToolResult>();

  let seenAssistant = false;
  let assistantIdx = 0;

  for (const m of messages) {
    if (m.role === "assistant") {
      seenAssistant = true;
      const content = Array.isArray(m.content)
        ? (m.content as Block[])
        : [{ type: "text", text: String(m.content ?? "") }];
      const meta = turnMeta[assistantIdx] ?? null;
      const hasToolUse = content.some((b) => b.type === "tool_use");
      turns.push({
        content,
        stop_reason: meta?.stop_reason ?? (hasToolUse ? "tool_use" : "end_turn"),
        model: meta?.model ?? null,
        messages_hash: meta?.messages_hash ?? null,
      });
      assistantIdx += 1;
      continue;
    }
    if (!seenAssistant) {
      seedMessages.push(m);
      continue;
    }
    if (m.role === "user" && Array.isArray(m.content)) {
      for (const b of m.content as Record<string, unknown>[]) {
        if (b?.type === "tool_result" && typeof b.tool_use_id === "string") {
          toolResults.set(b.tool_use_id, {
            type: "tool_result",
            tool_use_id: b.tool_use_id,
            content: typeof b.content === "string" ? b.content : JSON.stringify(b.content ?? ""),
            ...(b.is_error === true ? { is_error: true } : {}),
          });
        }
      }
    }
  }

  return { seedMessages, turns, toolResults, turnMeta };
}

export interface ReplayRunResult {
  ok: boolean;
  divergence: string | null;
  bindingBreaks: BindingBreak[];
  turnsReplayed: number;
  outcomeKind: string;
  messages: Msg[];
}

/**
 * Pure. Builds `LoopDeps` backed by a `ReplayCassette`. Records every request
 * snapshot passed to `callModel` and throws a structured divergence error if
 * the engine builds messages whose persisted hash differs from `turnMeta`.
 */
export function replayDeps(
  cassette: ReplayCassette,
  capture: {
    sentRequests: Msg[][];
    setDivergence: (msg: string) => void;
  },
): LoopDeps {
  let turnCursor = 0;
  return {
    callModel: async (messages: Msg[]): Promise<ModelTurn> => {
      const snap = structuredClone(messages);
      capture.sentRequests.push(snap);
      const rec = cassette.turns[turnCursor];
      if (!rec) {
        const msg = `Replay exhausted at turn ${turnCursor + 1}: engine requested more turns than recorded (${cassette.turns.length}).`;
        capture.setDivergence(msg);
        throw new Error(msg);
      }
      if (rec.messages_hash) {
        const actualHash = await hashPersistedMessages(snap);
        if (actualHash !== rec.messages_hash) {
          const msg = `Request hash divergence at turn ${turnCursor + 1}: expected ${rec.messages_hash.slice(0, 12)}, got ${actualHash.slice(0, 12)}.`;
          capture.setDivergence(msg);
          throw new Error(msg);
        }
      }
      turnCursor += 1;
      return {
        content: structuredClone(rec.content),
        stop_reason: rec.stop_reason,
        usage: { input_tokens: 0, output_tokens: 0 },
      };
    },
    kindOf: () => "board",
    needsApproval: () => false,
    execute: async (call: ToolCall) => {
      const tr = cassette.toolResults.get(call.id);
      if (!tr) {
        const msg = `Missing recorded tool_result for tool_use_id=${call.id} (${call.name}).`;
        capture.setDivergence(msg);
        return { content: msg, is_error: true };
      }
      return {
        content: typeof tr.content === "string" ? tr.content : JSON.stringify(tr.content),
        ...(tr.is_error ? { is_error: true } : {}),
      };
    },
    onUsage: async () => {},
    budgetExceeded: () => false,
    cancelled: async () => false,
  };
}

/**
 * Pure. Replays a recorded non-pausing transcript through `runLoop`, checking
 * request-hash fidelity, final transcript equivalence, and `bindingBreaks`
 * across every consecutive pair of model calls.
 */
export async function replayRun(transcript: RecordedTranscript): Promise<ReplayRunResult> {
  const cassette = cassetteOf(transcript);
  const sentRequests: Msg[][] = [];
  let divergence: string | null = null;
  const state: LoopState = {
    messages: structuredClone(cassette.seedMessages),
    turns: 0,
    nudges: 0,
  };
  const deps = replayDeps(cassette, {
    sentRequests,
    setDivergence: (msg) => { if (!divergence) divergence = msg; },
  });

  let outcomeKind = "error";
  try {
    const outcome = await runLoop(state, deps, {
      maxTurnsThisCall: Math.max(10, cassette.turns.length + 2),
      maxTotalTurns: Math.max(10, cassette.turns.length + 2),
      deadline: Date.now() + 60_000,
    });
    outcomeKind = outcome.kind;
  } catch (e) {
    if (!divergence) divergence = e instanceof Error ? e.message : String(e);
  }

  const allBreaks: BindingBreak[] = [];
  for (let i = 0; i + 1 < sentRequests.length; i++) {
    allBreaks.push(...bindingBreaks({ messages: sentRequests[i] }, { messages: sentRequests[i + 1] }));
  }

  // Compare final replayed messages against recorded messages in persisted wire form.
  if (!divergence) {
    const expectedWire = serializeMessagesWire(stripToolResultImages(transcript.messages));
    const actualWire = serializeMessagesWire(stripToolResultImages(state.messages));
    if (expectedWire !== actualWire) {
      divergence = `Final replayed transcript diverged from recorded transcript (${state.messages.length} vs ${transcript.messages.length} messages).`;
    }
  }

  return {
    ok: !divergence && allBreaks.length === 0,
    divergence,
    bindingBreaks: allBreaks,
    turnsReplayed: state.turns,
    outcomeKind,
    messages: state.messages,
  };
}
