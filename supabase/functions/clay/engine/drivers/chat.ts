// The Agent's chat driver: a Copilot conversation on its session's run — moved verbatim from clay/index.ts (ATHP-022 Stage 1).
// Shared run plumbing (ExecArgs, addStep, execute, …) stays in index.ts; this file imports it from there.

import { replyTextOf } from "../../../_shared/replyText.ts";
import { type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import Anthropic, { toFile } from "npm:@anthropic-ai/sdk@0.110.0";
import { FILES_API_BETA } from "../../../_shared/anthropicFiles.ts";
import { errorMessage } from "../../../_shared/boardTools.ts";
import { runStrategyTool } from "../../../_shared/strategyTools.ts";
import { UNPRICED_MODEL } from "../../../_shared/aiPricing.ts";
import {
  availableModels, classifyProviderFailure, modelEntry, priceAt, resolveModelClientConfig, streamModelRequest,
} from "../../../_shared/modelProviders.ts";
import {
  appendToolChanges, appendTurnSystemMessage, buildTurnContextDelta, CHAT_TOOLSET_VERSION,
  CONTEXT_SHAPE_VERSION, deserializeMessagesWire, mergeFrozenTools, MID_CONVERSATION_TOOL_CHANGES_BETA,
  serializeMessagesWire, shouldRetireFrozenRun, stripNulText, type ChatAnnounced,
} from "../../../_shared/chatContext.ts";
import {
  buildChatRequest, buildEffortChangeMessage, buildTurnReminderMessage, canAppendAfter,
  CHAT_COMPACT_BETA, CHAT_COMPACT_TRIGGER, chatRefusalNote, classifyChatError,
  extractStreamDiagnostics, messageShapeFlags, recoverThinkingBinding, type ChatCallState,
} from "../../../_shared/chatRequest.ts";
import { resolveEngineFeatures, resolveSpaceChannel } from "../../../_shared/engineFeatures.ts";
import { evalIsolationPolicy } from "../../../_shared/clayEval.ts";
import { hashPersistedMessages, type TurnMetaEntry } from "../../../_shared/replay.ts";
import {
  buildReconciledUserMessage, hasMutatingCalls, isDanglingToolTurn,
  loadLandedToolOutcomes, reconcileDanglingTurn,
} from "../../../_shared/turnJournal.ts";
import { makeUsageRecorder, responseUsageMeta } from "../usage.ts";
import { answerSources, conversationFileIds, streamContainerId, webSourcesOf, webStepsWithResults, type WebSourceEntry } from "../../../_shared/webTools.ts";
import { approvalSummary, webSteps } from "../../agentTools.ts";
import { approvalDisplayForCall, type ApprovalDisplay } from "../../../_shared/integrationTools.ts";
import { compensationSetOf, loadWriteCompensations } from "../../../_shared/compensation.ts";
import { catalogTool, runCatalogTool } from "../../../_shared/catalog.ts";
import { runRunEvidenceTool } from "../../../_shared/runEvidence.ts";
import { makeRunEventSink, recordRunEvent, renderArgsSummary, type ToolCallGate } from "../../../_shared/runEvents.ts";
import { type ConversationContext } from "../../conversation.ts";
import { missingConnectorNames } from "../../../_shared/connectorNeeds.ts";
import {
  CREDENTIAL_REQUEST_STEP, credentialRequestTitle, credentialStepDetail,
} from "../../../_shared/credentialRequests.ts";
import { resolveDefinition, type DefinitionCandidate } from "../../../_shared/definitionResolution.ts";
import { liftOf } from "../../../_shared/approvalPolicy.ts";
import { revokeAutonomyForIncident } from "../../../_shared/autonomy.ts";
import { displaysUnderMode, recordPolicyApproval, settlePolicyApproval } from "../../../_shared/policyApproval.ts";
import { parseDefinition } from "../../../_shared/definition.ts";
import {
  appendDecisionResults, runLoop, stripInterruptedMarker, transcriptWellFormed,
  type Block, type LoopState, type ToolCall, type ToolResult,
} from "../../../_shared/agentLoop.ts";
import { applyDecision, makeRememberApproval, restorePendingApproval, type SavedPending } from "../../decision.ts";
import {
  externalizePendingImages, externalizeTranscriptImages, hydratePendingImages, hydrateTranscriptImages,
  supabaseImageStore, toolResultText,
} from "../../../_shared/toolResultImages.ts";
import {
  buildCopilotTurn, foldCopilotContext, type CopilotTurn, type GeneratedFileSource,
} from "../../../_shared/copilotTurn.ts";
import {
  handOut, openTeam, teamAfterTurn, teamSection, teamTurnWords, type ChatTeam,
} from "../../../_shared/chatTeam.ts";
import { chatWorkSection, loadChatWork } from "../../../_shared/chatWork.ts";
import { changeSessionAiModel, loadAiRevision, loadSessionAi, loadSessionTeam } from "../../../_shared/aiDefinitionDb.ts";
import { aiMemoryBound } from "../../../_shared/aiDefinition.ts";
import {
  chatModelForRun, explicitModelChangeRequest, shouldRetireForModelChange,
} from "../../../_shared/aiModelChange.ts";
import {
  COPILOT_AGENT_NAME, persistCopilotApproval, updateCopilotSessionMessages,
} from "../../../_shared/copilotAnchor.ts";
import {
  conversationTone, REVISION_MARK, replyRevisionMessage, replyShapeGaps, revisedSinceLastMessage, spokenText,
  turnWriteLedger,
} from "../../../_shared/clayVoice.ts";
import {
  copilotApprovalExpiresAt, cutTranscriptAtPersonMessage, resumedAssistantMessage, seedMessagesFromPanel, shouldNotifyChatTurn,
  stoppedAssistantMessage, toolStepDetail, withApprovalDecision, type PanelMessage, type PanelToolEvent,
} from "../../../_shared/copilotSession.ts";
import { serializePlanStepDetail, type PlanStep } from "../../../_shared/planSteps.ts";
import {
  loadQuestionTickets, markQuestionAnswered, questionShortForm, restingSummaryFor, ticketContextOf,
} from "../../../_shared/questionTickets.ts";
import { DRAFT_OPEN_STATUSES, openDraftsForNames } from "../../../_shared/connectorDraft.ts";
import { draftDue } from "../../draft.ts";
import { definitionConstraintBlock, strategyConstraintSection } from "../../../_shared/constraintDrafts.ts";
import { budgetMonthStart, loadRunBudget } from "../../budget.ts";
import { chatBudgetNote, chatBudgetStop, chatStartCost } from "../../chatBudget.ts";
import { captureMemories, captureScopeOf, DISTILL_MODEL, landingWorthDistilling, loadTurnSteps, turnStepsSinceLastMessage, turnToolCount } from "../../memoryCapture.ts";
import { loadMemoryContext } from "../../../_shared/memoryDb.ts";
import { memoryTurnBlock } from "../../../_shared/memoryRetrieve.ts";
import { buildInstructionsBlock, instructionsFingerprint } from "../../../_shared/clayInstructions.ts";
import {
  allChildrenSettledOrExpired, AWAIT_MAX_WAVES_PER_MESSAGE, formatDelegationNotice,
  MAX_CONCURRENT_CHILDREN, OPEN_RUN_STATUSES, pickNextBacklogBatch, settledUnreportedRuns,
  startElementRuns, supportsMidConversationSystem, type DelegatedRunNotice, type DelegationDeps,
} from "../../../_shared/delegationTools.ts";
import {
  EXPLORE_MODEL, EXPLORE_SLICE_RESERVE_MS, EXPLORE_TOOL, exploreSystemPrompt, hasPageReading, runExploreSubLoop,
} from "../../../_shared/subLoop.ts";
import { MAX_PDF_BASE64, requestContent } from "../../../_shared/attachments.ts";
import {
  CHAT_CALL_RESERVE_MS, MAX_CONTINUATIONS, MAX_RUN_COST_USD, MAX_TURNS_PER_SLICE, SLICE_MS, addStep, deleteStep, execute, json, loadActiveConstraints,
  loadSpaceApprovalMode, noteMemoryUse, sha256, startPromotionRunFromTool, stepBase, stepNext, updateStep, usedIdsOf,
} from "../../index.ts";
import type { ExecArgs, Run, SavedQuestion, Transcript } from "../../index.ts";

// ── the Agent's chat driver: a Copilot conversation on its session's run ────
// serve() claimed the run (status running) for one of three entries:
//
//   message    the person's next words — new with the unification. Their
//              view context and any files ride along; the words (files as
//              document blocks, _shared/attachments.ts) join the
//              transcript, the turn runs, and what it says is written
//              back into the kept conversation.
//   decision   the person decided on the approval the paused turn holds
//              (serve()'s pre-check verified the decision against the
//              action and the saved pending): the shared decision path
//              (decision.ts) answers the turn, and it goes on.
//   continue   a slice's self-POST continuation, token-bound.
//
// The roles are the ones fixed for the Copilot's runs: the display's
// truth is ai_sessions.messages and this driver is its only writer; the
// model's context is the run's transcript (seeded from the kept
// conversation when a session's run carries none yet); the audit trail
// is the run's steps, written as a conversation's are — the person's
// message, each tool's step, the reply, the stops. The run rests
// awaiting the next message ('awaiting_input', a conversation's word);
// a budget stop rests it 'paused', as a conversation's does. The panel's
// per-message allowance of turns is kept (24).
const CHAT_TURNS_PER_MESSAGE = 24;

/** The largest sandbox file the Agent keeps (the bucket takes 50 MB). */
const MAX_GENERATED_BYTES = 25 * 1024 * 1024;

/** Files the code execution sandbox left in $OUTPUT_DIR, fetched from the
 *  Files API. Named by the file name they were written under (newest first)
 *  or by id — but only among this conversation's own outputs. */
function generatedFileSource(client: Anthropic, madeHere: () => string[]): GeneratedFileSource {
  const names = new Map<string, { filename: string; mime_type: string; size_bytes: number }>();
  const meta = async (id: string) => {
    if (!names.has(id)) names.set(id, await client.beta.files.retrieveMetadata(id));
    return names.get(id)!;
  };
  return {
    async download(file) {
      const ids = madeHere();
      const wanted = file.split(/[\\/]/).pop() ?? file;
      let id = ids.includes(file) ? file : null;
      if (!id) {
        for (const candidate of [...ids].reverse()) {
          if ((await meta(candidate)).filename.split(/[\\/]/).pop() === wanted) { id = candidate; break; }
        }
      }
      if (!id) {
        const made = await Promise.all(ids.slice(-10).map(async (i) => (await meta(i)).filename));
        throw new Error(`${wanted} はこの会話の code_execution が $OUTPUT_DIR に書いたファイルの中にありません${made.length ? `（あるもの: ${made.join(", ")}）` : "（$OUTPUT_DIR にはまだ何も書かれていません）"}`);
      }
      const info = await meta(id);
      if (info.size_bytes > MAX_GENERATED_BYTES) {
        throw new Error(`${info.filename} は大きすぎます（${Math.round(MAX_GENERATED_BYTES / 1024 / 1024)} MB まで）`);
      }
      const res = await client.beta.files.download(id);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength > MAX_GENERATED_BYTES) throw new Error(`${info.filename} は大きすぎます`);
      return { bytes, filename: info.filename.split(/[\\/]/).pop() ?? "", mimeType: info.mime_type || "application/octet-stream" };
    },
  };
}

export async function chat(a: ExecArgs, posted: string): Promise<void> {
  stepBase.delete(a.run.id);
  stepNext.delete(a.run.id);
  const { run, admin, userDb, user } = a;
  const sessionId = run.ai_session_id!;
  const bound = (type: string, title: string, detail?: string | null) => addStep(admin, run.id, type, title, detail);
  const deadline = Date.now() + SLICE_MS;
  // A chat with several Agents (chatTeam.ts). Its members are read for every
  // slice; whose turn it is stands on the transcript. A message the person
  // wrote while a turn waits on them belongs to that turn.
  const members = await loadSessionTeam(userDb, sessionId);
  const byPerson = a.body.message !== undefined;
  const resting = !!(run.transcript?.pending || run.transcript?.children || run.transcript?.question);
  let team: ChatTeam | null = !members ? null
    : byPerson && !(resting && run.transcript?.team) ? openTeam(posted, members)
    : run.transcript?.team ?? null;
  // A turn one Agent handed to another begins on a continuation: it takes
  // its words the way a message does, and they are not the person's.
  const hand = !byPerson && (a.body.continue || a.body.resume) && members && team?.next && !resting ? team.next : null;
  if (team && hand) team = { ...team, next: undefined };
  const isMessage = byPerson || !!hand;
  const said = hand ? teamTurnWords(hand, members!, team!.opener) : posted;

  // The conversation's current AI definition, when it has one
  // (aiDefinitionDb.ts, read under the person's RLS), read before the
  // transcript: a model changed in Settings or by asking in Chat is
  // found here, at the next message, not whenever the run happens to end.
  // A fresh message takes the conversation's current AI. Anything
  // else — a slice continuation, an approval decision, a question
  // answer, a delegated report — finishes under the immutable
  // revision pinned when that turn began, so editing or switching
  // the AI meanwhile never re-signs work already in flight. A turn
  // kept before the pin existed has none, and is not guessed at.
  const sessionAi = isMessage && team && !(byPerson && resting)
    ? members!.find((m) => m.definitionId === team!.speaker) ?? members![0]
    : isMessage && !(team && resting)
    ? await loadSessionAi(userDb, sessionId)
    : run.transcript?.turnAiRevisionId
    ? await loadAiRevision(userDb, run.transcript.turnAiRevisionId)
    : null;
  // If an idle run was frozen on an older toolsetVersion and a fresh message
  // arrives with no pending approval, reset its frozen prefix and re-seed from
  // the kept session messages so new core tools take effect cleanly (CUX-00).
  // A definition that now names another model retires the same way, with
  // nothing waiting: the transcript, prefix and sandbox were the old
  // model's, and this message is the first under the new one.
  const retiredForModel = shouldRetireForModelChange({
    isMessage,
    hasTranscript: !!run.transcript,
    waiting: !!(run.transcript?.pending || run.transcript?.children || run.transcript?.question),
    pinnedModel: run.model,
    definitionModel: sessionAi?.model,
  });
  const retiredPrefix = retiredForModel
    || (isMessage && !run.transcript?.pending && shouldRetireFrozenRun(run.transcript?.toolsetVersion));
  const imageStore = supabaseImageStore(admin);
  const imageScope = run.activity_space_id ?? run.triggered_by ?? run.id;
  const loadedMessages = retiredPrefix ? [] : await hydrateTranscriptImages(deserializeMessagesWire(run.transcript), imageStore);
  const state: LoopState = {
    messages: loadedMessages,
    turns: run.transcript?.turns ?? 0,
    nudges: run.transcript?.nudges ?? 0,
    revisions: 0,
    sliceAborts: run.transcript?.sliceAborts ?? 0,
  };
  let containerId: string | undefined = retiredForModel ? undefined : run.transcript?.container;
  const uploadedFiles: string[] = retiredPrefix ? [] : [...(run.transcript?.files ?? [])];
  let pending = run.transcript?.pending
    ? await hydratePendingImages(run.transcript.pending as SavedPending, imageStore)
    : undefined;
  let savedChildren = run.transcript?.children;
  let savedQuestion: SavedQuestion | undefined = run.transcript?.question;
  const isChildren = !!a.body.children;
  const isAnswer = !!a.answer;
  const unattended = isChildren;
  let wavesSinceMessage = isMessage ? 0 : (run.transcript?.wavesSinceMessage ?? 0);
  const hadWork = !!pending || (isChildren && !!savedChildren) || (isAnswer && !!savedQuestion);
  const startCost = chatStartCost(a.body, run);
  // Every assistant turn this driver keeps says who answered, as
  // they stood then — definition, revision, face, name, run.
  const aiAttribution = sessionAi
    ? {
      definitionId: sessionAi.definitionId, revisionId: sessionAi.revisionId,
      revision: sessionAi.revision, name: sessionAi.name,
      avatarUrl: sessionAi.avatarUrl, avatarColor: sessionAi.avatarColor, runId: run.id,
    }
    : undefined;
  const assistantMessage = (args: Parameters<typeof resumedAssistantMessage>[0]) =>
    resumedAssistantMessage({ ...args, ...(aiAttribution ? { ai: aiAttribution } : {}) });
  const stoppedMessage = (args: Parameters<typeof stoppedAssistantMessage>[0]) =>
    stoppedAssistantMessage({ ...args, ...(aiAttribution ? { ai: aiAttribution } : {}) });
  // A fresh or just-retired run takes the definition's model; a run
  // carrying a transcript keeps its pin for every slice and price.
  const runModel = chatModelForRun({
    fresh: retiredPrefix || !run.transcript,
    pinnedModel: run.model,
    definitionModel: sessionAi?.model,
    requestedModel: a.body.model,
  });
  if (run.model !== runModel) {
    await admin.from("agent_runs").update({ model: runModel }).eq("id", run.id);
  }
  // Who serves this model, and whether this server can call them
  // (modelProviders.ts). Resolved before the turn is assembled, so an
  // external run never borrows Anthropic's side channels — its Files
  // API, sandbox files, explore sub-loop or memory distillation: the
  // conversation goes to the provider the definition named, or the
  // turn pauses saying what configuration is missing. Never a swap.
  const modelEnv = (name: string) =>
    name === "ANTHROPIC_API_KEY" ? a.anthropicKey ?? undefined : Deno.env.get(name);
  const modelConfig = resolveModelClientConfig(runModel, modelEnv);
  const configuredModels = availableModels(modelEnv);
  const modelProvider = modelEntry(runModel)?.provider ?? "anthropic";
  const anthropicRun = modelProvider === "anthropic";
  const requestedEffort = sessionAi?.effort
    ?? (a.body.effort === "low" || a.body.effort === "medium" || a.body.effort === "high" ? a.body.effort : undefined);
  let lastContextTokens = 0;
  let compactedThisTurn = false;
  let remindersThisMessage = 0;
  const turnSources: WebSourceEntry[] = [];
  const seenSourceUrls = new Set<string>();
  const messageStartTurns = isMessage ? state.turns : (run.transcript?.messageStartTurns ?? state.turns);
  let messageContinuations = isMessage ? 0 : (run.transcript?.messageContinuations ?? 0);
  let announced: ChatAnnounced = retiredPrefix ? {} : (run.transcript?.announced ?? {});
  // Which child results were already reported is bookkeeping, not the
  // old model's context: a model change keeps it, or settled work
  // would be announced twice.
  let deliveredRuns: string[] = retiredPrefix && !retiredForModel ? [] : [...(run.transcript?.deliveredRuns ?? [])];
  const turnMeta: TurnMetaEntry[] = retiredPrefix ? [] : [...(run.transcript?.turnMeta ?? [])];
  const evalIso = evalIsolationPolicy((run as { triggered_from?: string | null }).triggered_from);
  const callState: ChatCallState = retiredPrefix
    ? { requiredBetas: [], disabled: [], prebuiltSkills: true }
    : {
      ...(run.transcript?.call ?? {}),
      requiredBetas: [...(run.transcript?.call?.requiredBetas ?? [])],
      disabled: [...(run.transcript?.call?.disabled ?? [])],
      // anthropic-prebuilt-skills-in-chat: enable only on fresh slice-0 runs,
      // leaving in-flight conversations untouched so their prefix never shifts.
      ...(!run.transcript ? { prebuiltSkills: true } : {}),
    };

  // The context this turn runs under: the newest the client sent with
  // its message, else the one the transcript kept, else the run's Space.
  const context = foldCopilotContext(run.transcript?.context, a.body.context, run.activity_space_id);

  // The turn's approval mode follows the turn's context Space: the
  // snapshot serve() took is the session's own Space, but a turn held
  // under another Space's view runs under that Space's policy — and the
  // run's snapshot follows the turn, so the record names the policy the
  // latest work ran under.
  let turnMode = a.approvalMode;
  if (context.spaceId && context.spaceId !== run.activity_space_id) {
    turnMode = await loadSpaceApprovalMode(admin, context.spaceId);
    if (turnMode !== a.approvalMode) await admin.from("agent_runs").update({ approval_mode: turnMode }).eq("id", run.id);
  }

  // The turn's tools, rebuilt for this slice by the one assembly
  // (copilotTurn.ts). Each result lands on the run as a step — the
  // turn's audit trace, detail carrying the call's input and outcome
  // for the panel's live display — and collects as a tool event for
  // the kept message the turn ends in. Calls pair with their results
  // by name, earliest first, as the panel has always paired them.
  const toolEvents: PanelToolEvent[] = [];
  // Connection proposals this turn makes (propose_connection): recorded
  // as connection_request steps for the live panel, and kept with the
  // turn's message so the card renders after the panel re-opens.
  const connectProposals: { names: string[]; waitingFor: string }[] = [];
  // Credential capture requests this turn's proposals created: recorded
  // as credential_request steps and kept with the turn's message, the
  // same two-medium discipline as the proposals themselves.
  const credentialAsks: { requestId: string; label: string; waitingFor: string }[] = [];
  const startRequests: { elementIds: string[]; titles: string[] }[] = [];
  let latestPlan: PlanStep[] | undefined;
  const callInputs: { name: string; input: Record<string, unknown> }[] = [];
  let stepChain: Promise<unknown> = Promise.resolve();
  const stepLater = (type: string, title: string, detail?: string | null) => {
    stepChain = stepChain.then(() => bound(type, title, detail));
  };
  // Memory (PR3): loaded ONLY at a fresh user message entry (chat-prefix-freeze),
  // never re-queried on approval decisions or continuations where `said` is empty.
  // The AI definition's memory scope bounds the context
  // (memoryStore.ts): this conversation alone reads none, this AI
  // alone only what this AI and its person kept, my memory never
  // the shared one, and a cut memory capability nothing either. An
  // eval run reads no personal memory at all, so only a this-place
  // AI still reads, and only the place's shared rows.
  const aiReads = !sessionAi
    || ((sessionAi.capabilities.memory ?? "off") !== "off" && sessionAi.memoryScope !== "conversation"
      && (!evalIso.blockPersonalMemory || sessionAi.memoryScope === "place"));
  const mem = !isMessage || !aiReads ? null : await loadMemoryContext(userDb, {
    query: said,
    spaceId: context.spaceId ?? run.activity_space_id, elementId: context.elementId ?? null,
    includePersonal: !evalIso.blockPersonalMemory,
    aiMemory: sessionAi ? aiMemoryBound(sessionAi, evalIso.blockPersonalMemory) : null,
  }, admin).catch(() => null);
  const memTurn = mem
    ? memoryTurnBlock(mem.indexRows, mem.bodies, announced.memoryIndexIds, announced.memoryBodyIds, mem.offerText)
    : null;
  if (memTurn && memTurn.usedIds.length > 0) {
    await noteMemoryUse(admin, run.id, memTurn.usedIds, (type, title) => bound(type, title));
  }
  // How the Agent talks to this person: no setting — the tone is read off
  // the conversation itself, the person's own words (newest signal
  // first), the way Muse matches whoever it is talking to.
  const turnTone = conversationTone(state.messages, posted);
  // Pre-compute frozen tool unavailability before assembling the turn executor,
  // then refine once live toolParams are assembled.
  const unavailableTools = new Set<string>();
  const delegationDeps: DelegationDeps = {
    db: userDb,
    userId: user.id,
    admin,
    parentRunId: run.id,
    actorName: COPILOT_AGENT_NAME,
    startEngine: async (runId) => {
      const res = await fetch(`${a.supabaseUrl}/functions/v1/clay`, {
        method: "POST",
        headers: { "content-type": "application/json", Authorization: `Bearer ${a.jwt}` },
        body: JSON.stringify({ runId }),
      }).catch(() => null);
      return { ok: !!res && res.ok, status: res?.status ?? 0 };
    },
  };
  const turn: CopilotTurn = await buildCopilotTurn({
    userDb, admin, context, supabaseUrl: a.supabaseUrl, approvalMode: turnMode, runId: run.id,
    model: runModel,
    ...(sessionAi ? { ai: sessionAi } : {}),
    // Asking in Chat for another model: the person's own words this
    // message are the gate, the write is a new revision under their
    // RLS, and the change stands on the mechanical log in machine
    // fields only — plus a step, which a personal conversation with
    // no Space can also carry (run_events cannot, until G1).
    ...(sessionAi && !evalIso.isEval ? {
      aiModelChange: {
        explicit: byPerson && explicitModelChangeRequest(posted),
        models: configuredModels,
        change: async (model: string) => {
          const r = await changeSessionAiModel(userDb, {
            userId: user.id, sessionId, current: sessionAi, model,
            configuredModels: configuredModels.map((m) => m.id),
          });
          if (r.changed) {
            const payload = {
              event: "ai_model_changed",
              source: "chat_explicit_request",
              ai_definition_id: r.definitionId,
              previous_revision_id: r.previousRevisionId,
              ai_revision_id: r.revisionId,
              ai_revision: r.revision,
              from_model: r.fromModel,
              to_model: r.toModel,
            };
            await recordRunEvent(admin, {
              runId: run.id, spaceId: run.activity_space_id ?? null,
              kind: "step_transition", payload,
            });
            await bound("write", "AIのモデルを変更しました", JSON.stringify(payload));
          }
          return r;
        },
      },
    } : {}),
    ...(members ? {
      handToAgents: (input: Record<string, unknown>) => {
        if (!team) return { error: "いまはほかのAgentに頼めません。" };
        const r = handOut(team, members, input);
        if ("error" in r) return r;
        team = r.team;
        return { to: r.to };
      },
    } : {}),
    unavailableTools,
    unattended,
    // Files the code execution sandbox made, fetched by id with the
    // engine's key — the Agent keeps them as Clayware files (saveGeneratedFile).
    // Only a file this conversation's own sandbox made: its id is in the
    // turn's code execution results — the key is shared, the files are not.
    ...(anthropicRun && a.anthropicKey ? { generatedFiles: generatedFileSource(new Anthropic({ apiKey: a.anthropicKey }), () => conversationFileIds(state.messages)) } : {}),
    // The Agent hands work to Element runs (startElementRuns) the way the
    // person's own click does: the row is theirs, and the engine is
    // driven with their session.
    delegation: delegationDeps,
    // UND-06: manual firing of a user-owned automation via automations Edge Function.
    fireAutomation: async (automationId) => {
      try {
        const res = await fetch(`${a.supabaseUrl}/functions/v1/automations`, {
          method: "POST",
          headers: { "content-type": "application/json", Authorization: `Bearer ${a.jwt}` },
          body: JSON.stringify({ fire: automationId }),
          signal: AbortSignal.timeout(Math.max(10_000, deadline - Date.now() - 5_000)),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok) {
          const errMsg = (payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string")
            ? payload.error
            : `automations ${res.status}`;
          return { ok: false, error: errMsg };
        }
        return { ok: true, data: payload };
      } catch (e) {
        return { ok: false, error: errorMessage(e) };
      }
    },
    ...(anthropicRun && a.anthropicKey ? {
      explore: {
        run: async (question, scope) => {
          const client = new Anthropic({ apiKey: a.anthropicKey! });
          await bound("action", `調査: ${question.slice(0, 120)}`, scope ?? null);
          // The web tools filter with code in a container: a turn resumed
          // after pause_turn goes back to the same one.
          let exploreContainer: string | null = null;
          return await runExploreSubLoop({
            question,
            scope,
            deadline,
            cancelled: isCancelled,
            callModel: async (msgs, toolParams) => {
              // deno-lint-ignore no-explicit-any
              const res = await client.messages.create({
                model: EXPLORE_MODEL,
                max_tokens: 16000,
                output_config: { effort: "low" },
                system: [{ type: "text", text: exploreSystemPrompt(hasPageReading(toolParams)), cache_control: { type: "ephemeral" } }],
                tools: toolParams,
                messages: msgs,
                ...(exploreContainer ? { container: exploreContainer } : {}),
              // deno-lint-ignore no-explicit-any
              } as any, { signal: AbortSignal.timeout(Math.max(10_000, deadline - Date.now())) });
              // deno-lint-ignore no-explicit-any
              const container = (res as any).container?.id;
              if (typeof container === "string" && container) exploreContainer = container;
              // deno-lint-ignore no-explicit-any
              return { content: res.content as any, stop_reason: res.stop_reason, usage: res.usage, meta: { model: EXPLORE_MODEL, stopReason: res.stop_reason ?? null } };
            },
            executeReadTool: async (call) => {
              const r = await runCatalogTool(userDb, call.name, call.input, { agent: COPILOT_AGENT_NAME, userId: user.id }, { entry: "panel", spaceId: context.spaceId ?? null });
              return r.ok ? { content: JSON.stringify(r.data) } : { content: JSON.stringify({ error: r.error }), is_error: true };
            },
            onUsage: async (u, meta) => {
              await recordUsage(u, { ...(meta ?? {}), model: EXPLORE_MODEL });
            },
          });
        },
      },
    } : {}),
    tone: turnTone,
    actor: { agent: COPILOT_AGENT_NAME, userId: user.id },
    evalIsolation: evalIso.isEval,
    events: {
      onToolResult: (r) => {
        const at = callInputs.findIndex((c) => c.name === r.name);
        const call = at >= 0 ? callInputs.splice(at, 1)[0] : undefined;
        toolEvents.push({
          name: r.name,
          ...(call ? { input: call.input } : {}),
          result: r.ok
            ? { ok: true, ...(r.rows !== undefined ? { rows: r.rows } : {}) }
            : { ok: false, ...(r.error ? { error: r.error } : {}) },
          // What the call created rides the event into the kept message
          // whole (the record), and into the step detail capped (the
          // live display) — the panel draws the turn's cards from both.
          ...(r.created?.length ? { created: r.created } : {}),
          ...(r.deleted?.deletionIds.length ? { deleted: r.deleted } : {}),
        });
        if (r.credentialRequests?.length) {
          // A capture ask is recorded the same way: its own step kind,
          // carrying the request id the card re-reads — never a value,
          // which exists in no step, event or message by construction.
          for (const c of r.credentialRequests) {
            credentialAsks.push(c);
            stepLater(CREDENTIAL_REQUEST_STEP, credentialRequestTitle(c.label),
              credentialStepDetail({ id: c.requestId }, c.label));
          }
        }
        if (r.connectionProposal) {
          // A proposal is recorded in the conversation's own medium — a
          // connection_request step, the shape the Portfolio conversation
          // writes — not as a generic action step.
          connectProposals.push(r.connectionProposal);
          stepLater("connection_request", "接続を提案しました",
            JSON.stringify(r.connectionProposal));
          return;
        }
        if (r.plan?.length) {
          latestPlan = r.plan;
          stepLater("plan", "実行計画", serializePlanStepDetail(r.plan));
          return;
        }
        if (r.startProposal) {
          startRequests.push(r.startProposal);
          stepLater("start_request", "実行の開始を提案しました", JSON.stringify(r.startProposal));
          return;
        }
        if (r.questionTicket) {
          stepLater("question", `質問: ${questionShortForm(r.questionTicket.question)}`,
            JSON.stringify({ ticketId: r.questionTicket.ticketId, question: r.questionTicket.question }));
          return;
        }
        stepLater(
          r.ok ? (call ? turn.stepKindOf({ id: "", ...call }) : (turn.kindOf(r.name) === "write" ? "write" : "action")) : "error",
          r.name,
          toolStepDetail({
            ...(call ? { input: call.input } : {}),
            ...(r.rows !== undefined ? { rows: r.rows } : {}),
            ...(r.error ? { error: r.error } : {}),
            ...(r.created?.length ? { created: r.created } : {}),
            ...(r.deleted?.deletionIds.length ? { deleted: r.deleted } : {}),
          }),
        );
      },
    },
  });
  // The run's snapshot of who it ran as: the definition revision and the
  // effective capabilities, never the behavior text. Best effort — a
  // schema that has not migrated yet simply does not carry it.
  if (sessionAi && turn.effectiveCapabilities) {
    await admin.from("agent_runs").update({
      ai_definition_revision_id: sessionAi.revisionId,
      ai_effective_capabilities: turn.effectiveCapabilities,
    }).eq("id", run.id).then(() => {}, () => {});
    // The mechanical log says it too, in machine fields only: which
    // AI revision this turn ran as, its model, and the capabilities
    // actually in effect. Never the behavior text. A run with no
    // Space still falls out of run_events (recordRunEvent needs
    // one) — the G1 owner-scope work, not this turn's to invent.
    if (isMessage) {
      await recordRunEvent(admin, {
        runId: run.id,
        spaceId: run.activity_space_id ?? null,
        kind: "step_transition",
        payload: {
          ai_definition_id: sessionAi.definitionId,
          ai_revision_id: sessionAi.revisionId,
          ai_revision: sessionAi.revision,
          model: runModel,
          ...(retiredForModel ? { retired_for_model_change: true } : {}),
          effective_capabilities: turn.effectiveCapabilities,
        },
      });
    }
  }
  // Freeze static system + tool definitions on the first call of a conversation
  // (chat-prefix-freeze / CUX-00). Later slices keep the exact same prefix and
  // append newly appeared tools as deferred; removed tools are refused before
  // kindOf/approval via `unavailableTools`.
  const frozenSystem = !retiredPrefix && typeof run.transcript?.system === "string" && run.transcript.system.length > 0
    ? run.transcript.system
    : turn.staticSystem;
  // Whether code is live this turn, as assembled — not whether a
  // frozen prefix still names it. The sandbox and its skills follow
  // this, so cutting the capability takes the container with it.
  const codeLive = turn.toolParams.some((tool) => tool?.name === "code_execution");
  const mergedTools = mergeFrozenTools(retiredPrefix ? null : run.transcript?.tools, turn.toolParams);
  for (const name of mergedTools.unavailableNames) unavailableTools.add(name);
  const frozenTools = mergedTools.toolParams;
  const frozenAt = (!retiredPrefix && run.transcript?.frozenAt)
    ? run.transcript.frozenAt
    : await sha256(`${frozenSystem}\n${JSON.stringify(frozenTools)}`);
  const toolsetVersion = retiredPrefix ? CHAT_TOOLSET_VERSION : (run.transcript?.toolsetVersion ?? CHAT_TOOLSET_VERSION);

  // This turn's tool work — the landing capture's threshold counts it.
  let toolCallsThisTurn = 0;
  const execute = async (call: ToolCall) => {
    toolCallsThisTurn += 1;
    callInputs.push({ name: call.name, input: call.input });
    const raw = await turn.execute(call);
    // Strip NUL bytes at ingestion time so saveTranscript never rewrites
    // wire bytes after sending (chat-wire-stable).
    const r = { ...raw, content: stripNulText(raw.content) };
    // A recall's bodies count as uses of those memories (PR3): the
    // answer's JSON carries the ids its bodies came from.
    if (call.name === "recall_memory" && !r.is_error) {
      try {
        await noteMemoryUse(admin, run.id, usedIdsOf(JSON.parse(r.content)), (type, title) => bound(type, title));
      } catch { /* a recall's bookkeeping never breaks the turn */ }
    }
    // A promotion the person just asked for starts drafting now (PR5).
    if (call.name === "start_promotion" && !r.is_error) {
      try { startPromotionRunFromTool(a, JSON.parse(r.content)); } catch { /* starting is a courtesy; the draft's screen can start it */ }
    }
    return r;
  };
  const displaysFor = (calls: ToolCall[]) => displaysUnderMode(calls.map((c) => approvalDisplayForCall(turn.toolset?.tools ?? new Map(), c)), turnMode);

  const engineChannel = !retiredPrefix && run.transcript?.engine
    ? run.transcript.engine.channel
    : await resolveSpaceChannel(admin, context.spaceId ?? run.activity_space_id);
  const engineSnapshot = resolveEngineFeatures(engineChannel, retiredPrefix ? null : run.transcript?.engine);
  // What every transcript the chat writes keeps beside its messages.
  const carried = () => ({ context, messageStartCost: startCost,
    messageStartTurns,
    messageContinuations,
    system: frozenSystem,
    tools: frozenTools,
    frozenAt,
    toolsetVersion,
    contextShape: CONTEXT_SHAPE_VERSION,
    announced,
    deliveredRuns,
    wavesSinceMessage,
    ...(sessionAi ? { turnAiRevisionId: sessionAi.revisionId } : {}),
    ...(team ? { team } : {}),
    call: callState,
    engine: engineSnapshot,
    ...(turnMeta.length ? { turnMeta } : {}),
    ...(containerId ? { container: containerId } : {}),
    ...(uploadedFiles.length ? { files: uploadedFiles } : {}),
  });
  const saveTranscript = async (
    p: SavedPending | undefined = pending,
    ch: typeof savedChildren = savedChildren,
    q: SavedQuestion | undefined = savedQuestion,
    allowDanglingToolUse = false,
  ) => {
    const wf = transcriptWellFormed(state.messages, { allowTrailingToolUse: !!(p || ch || q || allowDanglingToolUse) });
    if (!wf.ok) console.warn("chat: transcript invariant warning:", wf.reason);
    const persisted = await externalizeTranscriptImages(state.messages, imageStore, imageScope);
    const persistedPending = p ? await externalizePendingImages(p, imageStore, imageScope) : undefined;
    const transcript: Transcript = {
      messages: persisted,
      messagesJson: serializeMessagesWire(persisted),
      turns: state.turns, nudges: state.nudges, revisions: 0,
      ...(state.sliceAborts ? { sliceAborts: state.sliceAborts } : {}),
      ...carried(),
      ...(persistedPending ? { pending: persistedPending } : {}),
      ...(ch ? { children: ch } : {}),
      ...(q ? { question: q } : {}),
    };
    const { error } = await admin.from("agent_runs").update({ transcript }).eq("id", run.id);
    if (error) throw new Error(`経過を保存できませんでした: ${error.message}`);
  };

  const scheduleContinuation = async () => {
    const token = crypto.randomUUID();
    const { data: armed } = await admin.from("agent_runs").update({ continuation_token: token, continuation_count: run.continuation_count + 1 })
      .eq("id", run.id).eq("status", "running").select("id").maybeSingle();
    if (!armed) return;
    await fetch(`${a.supabaseUrl}/functions/v1/clay`, {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: `Bearer ${a.jwt}` },
      body: JSON.stringify({ runId: run.id, continue: true, token }),
    }).catch(() => {});
  };

  /** Rests the run until its person's next word or decision. */
  const rest = async (status: "awaiting_input" | "paused", summary: string, error: string | null = null) => {
    await admin.from("agent_runs").update({ status, summary: summary.slice(0, 300), error, continuation_token: null })
      .eq("id", run.id).eq("status", "running");
  };
  const pause = (summary: string) => rest("paused", summary);
  /** In a chat with several Agents, begins the next one's turn — or the
   *  closing one — instead of resting. False when everyone is done. */
  const passOn = async (): Promise<boolean> => {
    const onward = team ? teamAfterTurn(team) : null;
    if (!onward) return false;
    team = onward;
    await saveTranscript();
    await scheduleContinuation();
    return true;
  };

  // A claim with nothing to answer (a stale decision): the unanswered
  // proposal goes back to waiting, as in execute(). A message waits
  // behind it — the claim's discipline puts the approval first.
  if (pending && !pending.approved && !a.body.decision) {
    await restorePendingApproval({
      admin, runId: run.id, elementId: null, pending,
      displays: displaysFor(pending.calls),
      integrationId: turn.toolset?.tools.get(pending.calls[0].name)?.integration.id ?? null,
      expiresAt: copilotApprovalExpiresAt(new Date()),
      sha256, addStep: bound,
    });
    return;
  }

  // The pending's action row, for settling its card afterwards: a fresh
  // decision names it, a batch continuation finds it by its first call.
  let pendingActionId: string | null = a.body.decision?.actionId ?? null;
  const decidedCalls = pending?.calls ?? [];
  if (pending && !pendingActionId) {
    const { data: act } = await admin.from("agent_actions").select("id")
      .eq("run_id", run.id).eq("tool_use_id", pending.calls[0].id).maybeSingle();
    pendingActionId = (act?.id as string | undefined) ?? null;
  }

  const isCancelled = async () => {
    const { data } = await admin.from("agent_runs").select("status").eq("id", run.id).maybeSingle();
    return data?.status === "cancelled";
  };

  const rememberApproval = makeRememberApproval({ userDb, tools: turn.toolset?.tools ?? new Map(), addStep: bound });
  const decisionOutcome = await applyDecision(state, pending, a.body.decision, {
    admin, runId: run.id, userId: user.id, addStep: bound,
    saveTranscript, executeApproved: execute,
    cancelled: isCancelled,
    events: makeRunEventSink(
      admin,
      run,
      (name) => catalogTool(name)?.input_schema,
      (call): ToolCallGate | null => (turn.isWriteCall(call) ? "asked" : null),
    ),
    // Graduated autonomy (B7): a rejection revokes the rejected
    // commands' earned grants in the same flow that records it, so
    // the next call to the command asks again.
    onRejected: async (_action, calls) => {
      const spaceId = context.spaceId ?? run.activity_space_id;
      if (!spaceId) return;
      const tools = turn.toolset?.tools ?? new Map();
      const seen = new Set<string>();
      for (const c of calls) {
        const it = tools.get(c.name);
        if (!it?.command) continue;
        const key = `${it.integration.id}:${it.command.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        await revokeAutonomyForIncident(admin, {
          spaceId, integrationId: it.integration.id, action: it.command.name,
          kind: "rejection", runId: run.id,
        });
      }
    },
    // Under the ask mode nothing is rememberable, as in an Element's run.
    rememberApproval: turnMode === "ask" ? undefined : rememberApproval, scheduleContinuation, deadline,
  });
  if (decisionOutcome.continued) return;
  pending = decisionOutcome.pending;
  const decided = decisionOutcome.decided;

  // The decided card settles in the kept conversation before the turn goes
  // on: its status, and what each of its calls answered.
  if (decided && pendingActionId) {
    const results = decided.results.map((r) => {
      const call = decidedCalls.find((c) => c.id === r.tool_use_id);
      return { name: call?.name ?? "tool", ok: !r.is_error, content: toolResultText(r.content).slice(0, 300) };
    });
    const status = !decided.approved ? "denied"
      : decided.results.length > 0 && decided.results.every((r) => r.is_error) ? "failed" : "executed";
    await updateCopilotSessionMessages(admin, sessionId, (messages) =>
      withApprovalDecision(messages, pendingActionId!, { status, results }));
  }

  // ── CUX-05: Question ticket answer entry ───────────────────────────────
  if (savedQuestion && a.answer) {
    const q = savedQuestion;
    const ans = a.answer;
    const marked = await markQuestionAnswered(admin, {
      ticketId: ans.ticketId, answer: ans.answer, answeredBy: user.id, now: new Date(),
    });
    const tickets = await loadQuestionTickets(admin, q.tickets.map((t) => t.ticketId));
    const byId = new Map(tickets.map((t) => [t.id, t]));
    const expired = tickets.filter((t) => t.status === "expired");
    if (!marked || expired.length) {
      const expiredResults: ToolResult[] = q.calls.map((c) => {
        const tid = q.tickets.find((x) => x.callId === c.id)?.ticketId ?? "";
        const row = byId.get(tid);
        return row?.status === "answered" && row.answer
          ? { type: "tool_result", tool_use_id: c.id, content: row.answer }
          : { type: "tool_result", tool_use_id: c.id, is_error: true, content: "質問の期限が過ぎたため回答を受け付けられませんでした。" };
      });
      appendDecisionResults(state, q, expiredResults);
      savedQuestion = undefined;
      await saveTranscript(pending, savedChildren, undefined);
      await rest("awaiting_input", "質問の期限が過ぎました");
      return;
    }
    const stillOpen = tickets.filter((t) => t.status === "open");
    if (stillOpen.length) {
      await saveTranscript(pending, savedChildren, q);
      await rest("awaiting_input", restingSummaryFor(stillOpen));
      await bound("question", "回答を受け取りました", `残りの質問（${stillOpen.length} 件）の回答を待っています。`);
      return;
    }
    const answerResults: ToolResult[] = q.calls.map((c) => {
      const tid = q.tickets.find((x) => x.callId === c.id)?.ticketId ?? "";
      return { type: "tool_result", tool_use_id: c.id, content: byId.get(tid)?.answer ?? "" };
    });
    appendDecisionResults(state, q, answerResults);
    savedQuestion = undefined;
    await bound("question", "回答を受け取りました", "質問への回答を受けて、続きを進めます。");
    await saveTranscript(pending, savedChildren, undefined);
  }

  // ── D4: Children wakeup entry (tick woke an `awaiting_runs` chat) ──────
  if (isChildren) {
    if (!savedChildren) {
      await rest("awaiting_input", run.summary ?? "待機が完了しました");
      return;
    }
    const waitedIds = [...new Set(savedChildren.waits.flatMap((w) => w.runIds))];
    const { data: childRows } = waitedIds.length
      ? await admin.from("agent_runs").select("id, status").in("id", waitedIds)
      : { data: [] };
    const statusMap = new Map(((childRows ?? []) as { id: string; status: string }[]).map((r) => [r.id, r.status]));
    const { ready, timedOut } = allChildrenSettledOrExpired(statusMap, waitedIds, savedChildren.deadlineAt, Date.now());
    if (!ready) {
      await admin.from("agent_runs").update({ status: "awaiting_runs" }).eq("id", run.id).eq("status", "running");
      return;
    }
    // D5: drain fan-out backlog if open children < MAX_CONCURRENT_CHILDREN
    let nextBatchNote = "";
    const backlog = savedChildren.backlog ?? [];
    if (backlog.length > 0) {
      const { count: openChildCount } = await admin
        .from("agent_runs")
        .select("id", { count: "exact", head: true })
        .eq("chain_scope->>parentRunId", run.id)
        .in("status", [...OPEN_RUN_STATUSES]);
      const { toStart, remaining } = pickNextBacklogBatch(backlog, openChildCount ?? 0, MAX_CONCURRENT_CHILDREN);
      if (toStart.length > 0) {
        const started = await startElementRuns(delegationDeps, toStart.map((elementId) => ({ elementId, mode: "execute" as const })));
        nextBatchNote = ` 待機列から新たに ${started.started.length} 件を開始しました（残り ${remaining.length} 件: ${JSON.stringify(remaining)}）。`;
      }
    }
    const childResults: ToolResult[] = [];
    for (const w of savedChildren.waits) {
      const reports = await Promise.all(
        w.runIds.map(async (rid) => {
          const r = await runRunEvidenceTool(userDb, "getRunReport", { runId: rid }, { agent: COPILOT_AGENT_NAME, userId: user.id });
          return { runId: rid, status: statusMap.get(rid) ?? "unknown", ...(r.ok ? { report: r.data } : { error: r.error }) };
        }),
      );
      childResults.push({
        type: "tool_result",
        tool_use_id: w.callId,
        content: JSON.stringify({
          settled: !timedOut,
          ...(timedOut ? { timedOut: true, note: "待機上限に達したため、現時点の状態で再開しました。" } : {}),
          ...(nextBatchNote ? { backlogNote: nextBatchNote.trim() } : {}),
          reports,
        }),
      });
    }
    appendDecisionResults(state, savedChildren, childResults);
    deliveredRuns = [...new Set([...deliveredRuns, ...waitedIds])].slice(-200);
    savedChildren = undefined;
    wavesSinceMessage += 1;
    await bound("status", "委任した実行の結果を受け取りました", `${waitedIds.length} 件`);
    await saveTranscript(pending, undefined);
  }

  // ── The message entry: the person's words join the turn ───────────────
  if (isMessage) {
    // A session whose run carries no transcript yet is seeded from the
    // kept conversation, so the model sees the talk as it stands.
    if (!state.messages.length) {
      const { data: sessionRow } = await admin.from("ai_sessions").select("messages").eq("id", sessionId).maybeSingle();
      const kept = (Array.isArray(sessionRow?.messages) ? sessionRow.messages : []) as PanelMessage[];
      state.messages = seedMessagesFromPanel(kept, team ? sessionAi?.definitionId : undefined);
    }
    const files = (a.body.attachments ?? [])
      .map((f) => ({ name: typeof f.name === "string" ? f.name : "", mediaType: typeof f.mediaType === "string" ? f.mediaType : "" }))
      .filter((f) => f.name);
    const rawAttachments = a.body.attachments ?? [];
    const uploadedPdfFileIds: Record<number, string> = {};
    let userContent: string | Block[];
    try {
      // chat-media-file-ids: upload PDF attachments to Anthropic Files API so the
      // transcript keeps a compact file_id reference instead of 10MB+ base64.
      // Falls back seamlessly to base64 if upload fails or key is absent.
      if (anthropicRun && a.anthropicKey && !(callState.disabled ?? []).includes("files-api") && rawAttachments.some((f) => f.mediaType === "application/pdf")) {
        const fileClient = new Anthropic({ apiKey: a.anthropicKey });
        for (let idx = 0; idx < rawAttachments.length; idx++) {
          const f = rawAttachments[idx];
          if (f.mediaType !== "application/pdf" || typeof f.data !== "string" || !f.data || f.data.length > MAX_PDF_BASE64) continue;
          try {
            const bin = atob(f.data);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const title = typeof f.name === "string" && f.name.trim() ? f.name.slice(0, 200) : "document.pdf";
            const uploaded = await fileClient.beta.files.upload({
              file: await toFile(bytes, title, { type: "application/pdf" }),
              betas: [FILES_API_BETA],
            });
            if (typeof uploaded?.id === "string" && /^file_[A-Za-z0-9]+$/.test(uploaded.id)) {
              uploadedPdfFileIds[idx] = uploaded.id;
              uploadedFiles.push(uploaded.id);
              if (!(callState.requiredBetas ?? []).includes(FILES_API_BETA)) {
                callState.requiredBetas = [...(callState.requiredBetas ?? []), FILES_API_BETA];
              }
            }
          } catch {
            // Fall back to base64 document block for this attachment.
          }
        }
      }
      userContent = requestContent({ role: "user", content: said, attachments: rawAttachments }, uploadedPdfFileIds);
    } catch (e) {
      // The files cannot go to the model: the conversation hears why,
      // with the person's words kept, and the run rests for a retry.
      const reason = errorMessage(e);
      await bound("error", "添付ファイルを使えませんでした", reason);
      await updateCopilotSessionMessages(admin, sessionId, (messages) => [...messages,
        { role: "user", content: said, ...(files.length ? { attachments: files } : {}) },
        assistantMessage({ text: `添付ファイルを使えませんでした: ${reason}` })]);
      await rest("awaiting_input", "添付ファイルを使えませんでした");
      return;
    }
    const keptFiles = rawAttachments
      .map((f, idx) => {
        const name = typeof f.name === "string" ? f.name : "";
        const mediaType = typeof f.mediaType === "string" ? f.mediaType : "";
        const fid = uploadedPdfFileIds[idx] ?? (typeof f.fileId === "string" && /^file_[A-Za-z0-9]+$/.test(f.fileId) ? f.fileId : undefined);
        return { name, mediaType, ...(fid ? { fileId: fid } : {}) };
      })
      .filter((f) => f.name);
    // CUX-12 / CUX-13: validate @mention / /harness refs under userDb (RLS!)
    // so only caller-readable entities enter the prompt and saved history.
    const verifiedRefs: { kind: string; id: string; title: string }[] = [];
    if (Array.isArray(a.body.refs) && a.body.refs.length > 0) {
      const seenRef = new Set<string>();
      for (const raw of a.body.refs.slice(0, 8)) {
        const kind = typeof raw?.kind === "string" ? raw.kind : "";
        const id = typeof raw?.id === "string" ? raw.id.trim() : "";
        if (!id || seenRef.has(`${kind}:${id}`)) continue;
        seenRef.add(`${kind}:${id}`);
        try {
          if (kind === "element") {
            const { data } = await userDb.from("elements").select("id, title").eq("id", id).maybeSingle();
            if (data?.id) verifiedRefs.push({ kind, id: data.id, title: String(data.title ?? "") });
          } else if (kind === "object") {
            const { data } = await userDb.from("objects").select("id, name").eq("id", id).maybeSingle();
            if (data?.id) verifiedRefs.push({ kind, id: data.id, title: String(data.name ?? "") });
          } else if (kind === "strategy") {
            const { data } = await userDb.from("portfolios").select("id, name").eq("id", id).maybeSingle();
            if (data?.id) verifiedRefs.push({ kind, id: data.id, title: String(data.name ?? "") });
          } else if (kind === "file") {
            const { data } = await userDb.from("files").select("id, name").eq("id", id).maybeSingle();
            if (data?.id) verifiedRefs.push({ kind, id: data.id, title: String(data.name ?? "") });
          } else if (kind === "harness") {
            let hq = userDb.from("definitions").select("id, name, body, enabled, activity_space_id").eq("id", id);
            if (context.spaceId ?? run.activity_space_id) {
              hq = hq.eq("activity_space_id", (context.spaceId ?? run.activity_space_id)!);
            }
            const { data } = await hq.maybeSingle();
            if (data?.id && data.enabled !== false) {
              verifiedRefs.push({ kind, id: data.id, title: String(data.name ?? "") });
              // harness-slash-invocation: inject enabled Space harness body ONCE per conversation.
              const already = new Set(announced.harnessAnnounced ?? []);
              const body = typeof data.body === "string" ? data.body.trim() : "";
              if (body && !already.has(data.id)) {
                announced = { ...announced, harnessAnnounced: [...already, data.id] };
                const hBlock: Block = {
                  type: "text",
                  text: `<clay-harness name="${String(data.name ?? "").replace(/"/g, "'")}" id="${data.id}">\n${body.slice(0, 20_000)}\n</clay-harness>`,
                };
                userContent = typeof userContent === "string"
                  ? [{ type: "text", text: userContent }, hBlock]
                  : [...userContent, hBlock];
              }
            }
          }
        } catch { /* ignore unreadable ref */ }
      }
      if (verifiedRefs.length > 0) {
        const refLines = verifiedRefs.map((r) => `- ${r.kind}: ${r.title} (id: ${r.id})`).join("\n");
        const refBlock: Block = { type: "text", text: `<clay-refs>\nユーザーが明示的に参照した対象:\n${refLines}\n</clay-refs>` };
        userContent = typeof userContent === "string"
          ? [{ type: "text", text: userContent }, refBlock]
          : [...userContent, refBlock];
      }
    }
    // clay-instructions: load Space + personal standing instructions and inject
    // <clay-instructions> only on first turn or when changed (keeps frozen prefix intact).
    try {
      const targetSpaceId = context.spaceId ?? run.activity_space_id;
      const [spaceRes, prefRes] = await Promise.all([
        targetSpaceId
          ? userDb.from("activity_spaces").select("clay_instructions").eq("id", targetSpaceId).maybeSingle()
          : Promise.resolve({ data: null }),
        userDb.from("user_preferences").select("clay_instructions").eq("user_id", user.id).maybeSingle(),
      ]);
      const spaceInstructions = (spaceRes.data as { clay_instructions?: string | null } | null)?.clay_instructions ?? null;
      const personalInstructions = (prefRes.data as { clay_instructions?: string | null } | null)?.clay_instructions ?? null;
      const fp = instructionsFingerprint({ spaceInstructions, personalInstructions });
      if (fp && fp !== (announced.instructionsFingerprint ?? "")) {
        const blockText = buildInstructionsBlock({ spaceInstructions, personalInstructions });
        if (blockText) {
          const instBlock: Block = { type: "text", text: blockText };
          userContent = typeof userContent === "string"
            ? [{ type: "text", text: userContent }, instBlock]
            : [...userContent, instBlock];
          announced = { ...announced, instructionsFingerprint: fp };
        }
      }
    } catch {
      // Best-effort (handles pre-migration schemas cleanly).
    }
    // Append <clay-memory> as an independent text block inside the user message
    // (never inside role:'system' and never saved to ai_sessions.messages; memory-turn-block-append-only).
    if (memTurn?.blockText) {
      const memBlock: Block = { type: "text", text: memTurn.blockText };
      userContent = typeof userContent === "string"
        ? [{ type: "text", text: userContent }, memBlock]
        : [...userContent, memBlock];
    }
    // D4 / CUX-05: if a user message arrives while resting on `awaiting_runs`
    // or an open `ask_question`, answer the paused tool_use blocks FIRST and
    // place the user's blocks AFTER in the same user message so tool_use ->
    // tool_result 1:1 pairing stays intact.
    if (savedQuestion) {
      const fallbackText = said || "下のメッセージで回答しました";
      for (const t of savedQuestion.tickets) {
        await markQuestionAnswered(admin, {
          ticketId: t.ticketId, answer: fallbackText, answeredBy: user.id, now: new Date(),
        }).catch(() => null);
      }
      const qResults: ToolResult[] = savedQuestion.calls.map((c) => ({
        type: "tool_result",
        tool_use_id: c.id,
        content: "下のメッセージで回答しました",
      }));
      const trailingBlocks: Block[] = typeof userContent === "string"
        ? (userContent ? [{ type: "text", text: userContent }] : [])
        : userContent;
      appendDecisionResults(state, savedQuestion, qResults);
      const lastMsg = state.messages[state.messages.length - 1];
      if (lastMsg && lastMsg.role === "user" && Array.isArray(lastMsg.content) && trailingBlocks.length) {
        lastMsg.content = [...lastMsg.content, ...trailingBlocks];
      }
      savedQuestion = undefined;
    } else if (savedChildren) {
      const waitedIds = [...new Set(savedChildren.waits.flatMap((w) => w.runIds))];
      const { data: childRows } = waitedIds.length
        ? await admin.from("agent_runs").select("id, status").in("id", waitedIds)
        : { data: [] };
      const stMap = new Map(((childRows ?? []) as { id: string; status: string }[]).map((r) => [r.id, r.status]));
      const interruptResults: ToolResult[] = savedChildren.waits.map((w) => ({
        type: "tool_result",
        tool_use_id: w.callId,
        content: JSON.stringify({
          interrupted: true,
          note: "待機中に新しい発言があったため待機を解除しました。進み具合は getRunReport で確認できます。",
          statuses: Object.fromEntries(w.runIds.map((rid) => [rid, stMap.get(rid) ?? "unknown"])),
        }),
      }));
      const trailingBlocks: Block[] = typeof userContent === "string"
        ? (userContent ? [{ type: "text", text: userContent }] : [])
        : userContent;
      appendDecisionResults(state, savedChildren, interruptResults);
      const lastMsg = state.messages[state.messages.length - 1];
      if (lastMsg && lastMsg.role === "user" && Array.isArray(lastMsg.content) && trailingBlocks.length) {
        lastMsg.content = [...lastMsg.content, ...trailingBlocks];
      }
      savedChildren = undefined;
    } else {
      // chat-rewind: when rewindTo is given on a clean idle run, trim the
      // transcript right before that person message to preserve the prefix cache
      // and thinking blocks; also trim ai_sessions.messages to stay in sync.
      if (typeof a.body.rewindTo === "number" && !pending && !savedQuestion && !savedChildren) {
        const cut = cutTranscriptAtPersonMessage(state.messages, a.body.rewindTo);
        if (cut) {
          state.messages = cut;
          announced = {};
          await updateCopilotSessionMessages(admin, sessionId, (msgs) => {
            let personSeen = 0;
            const keep: PanelMessage[] = [];
            for (const m of msgs) {
              if (m.role === "user") {
                if (personSeen === a.body.rewindTo) break;
                personSeen++;
              }
              keep.push(m);
            }
            return keep;
          });
        }
      }
      // chat-effort-toggle: emit empty-content system output_config message
      // right BEFORE the new user message ONLY when effort changed.
      const effortMsg = buildEffortChangeMessage(callState.effort, requestedEffort);
      if (effortMsg && !callState.noSystemMessages && !(callState.disabled ?? []).includes("output_config")) {
        state.messages.push(effortMsg);
        callState.effort = requestedEffort;
      }
      state.messages.push({ role: "user", content: userContent });
    }
    // Append only the dynamic context that changed since the last announcement
    // as a mid-conversation role:'system' message right after the user message
    // (chat-prefix-freeze / CUX-00).
    const workSection = chatWorkSection(await loadChatWork(userDb, sessionId), announced.aiDefinition);
    const delta = buildTurnContextDelta({
      context,
      tone: turnTone,
      connectorsSection: turn.connectorsSection,
      connectorsIndex: turn.connectorsIndex,
      aiModelsSection: turn.aiModelsSection,
      aiDefinitionSection: turn.aiSection + (team && members ? `\n\n${teamSection(members, team.speaker, team.opener)}` : "") + (workSection ? `\n\n${workSection}` : ""),
      announced,
    });
    announced = {
      ...delta.nextAnnounced,
      ...(memTurn ? { memoryIndexIds: memTurn.nextAnnouncedIndexIds, memoryBodyIds: memTurn.nextAnnouncedBodyIds } : {}),
    };
    if (delta.deltaText) {
      state.messages = appendTurnSystemMessage(state.messages, delta.deltaText, !!callState.noSystemMessages);
    }
    // D6 + D11: announce settled unawaited child runs started from this chat
    // (both direct startElementRuns children AND runs fired by automations created
    // from this chat via created_from_run_id), fixed vocabulary only.
    try {
      const [{ data: childRows }, { data: scheduledAutos }] = await Promise.all([
        admin
          .from("agent_runs")
          .select("id, status, verdict, element_id, elements(display_id)")
          .eq("chain_scope->>parentRunId", run.id)
          .order("updated_at", { ascending: false })
          .limit(40),
        admin
          .from("automations")
          .select("id")
          .eq("created_from_run_id", run.id)
          .limit(20)
          .then((r) => r, () => ({ data: [] })),
      ]);
      const autoIds = ((scheduledAutos ?? []) as { id: string }[]).map((x) => x.id);
      let autoRunRows: unknown[] = [];
      if (autoIds.length) {
        const { data: evRows } = await admin
          .from("automation_events")
          .select("run_id")
          .in("automation_id", autoIds)
          .not("run_id", "is", null)
          .order("created_at", { ascending: false })
          .limit(20)
          .then((r) => r, () => ({ data: [] }));
        const autoRunIds = [...new Set(((evRows ?? []) as { run_id: string | null }[]).map((e) => e.run_id).filter((x): x is string => !!x))];
        if (autoRunIds.length) {
          const { data: ar } = await admin
            .from("agent_runs")
            .select("id, status, verdict, element_id, elements(display_id)")
            .in("id", autoRunIds);
          autoRunRows = ar ?? [];
        }
      }
      const seenChild = new Set<string>();
      const allRows = [...(childRows ?? []), ...autoRunRows] as {
        id: string;
        status: string;
        verdict?: { result?: string } | null;
        elements?: { display_id?: string | null } | { display_id?: string | null }[] | null;
      }[];
      const candidates: DelegatedRunNotice[] = [];
      for (const r of allRows) {
        if (seenChild.has(r.id)) continue;
        seenChild.add(r.id);
        const el = Array.isArray(r.elements) ? r.elements[0] : r.elements;
        const vr = r.verdict?.result;
        candidates.push({
          runId: r.id,
          displayId: el?.display_id ?? null,
          status: r.status,
          verdictResult: vr === "pass" || vr === "fail" || vr === "unchecked" ? vr : null,
        });
      }
      const freshSettled = settledUnreportedRuns(candidates, deliveredRuns);
      const notice = formatDelegationNotice(freshSettled);
      if (notice) {
        const useUserFallback = !!callState.noSystemMessages || !supportsMidConversationSystem(runModel);
        state.messages = appendTurnSystemMessage(
          state.messages,
          useUserFallback ? `<system-reminder>\n${notice}\n</system-reminder>` : notice,
          useUserFallback,
        );
        deliveredRuns = [...deliveredRuns, ...freshSettled.map((r) => r.runId)].slice(-200);
      }
    } catch { /* best-effort background completion notice */ }
    // Emit mid-conversation tool_addition / tool_removal when frozen tools
    // changed since the previous slice (tools-05 Part B).
    const prevRemoved = new Set(announced.removedTools ?? []);
    const newlyRemoved = [...mergedTools.unavailableNames].filter((n) => !prevRemoved.has(n));
    if (mergedTools.addedNames.length > 0 || newlyRemoved.length > 0) {
      const changed = appendToolChanges(state.messages, {
        added: mergedTools.addedNames,
        removed: newlyRemoved,
        useBetaToolChanges: !!engineSnapshot.features.mid_conversation_tool_changes,
        noSystemMessages: !!callState.noSystemMessages,
      });
      state.messages = changed.messages;
      if (changed.usedBeta && !(callState.requiredBetas ?? []).includes(MID_CONVERSATION_TOOL_CHANGES_BETA)) {
        callState.requiredBetas = [...(callState.requiredBetas ?? []), MID_CONVERSATION_TOOL_CHANGES_BETA];
      }
      if (newlyRemoved.length > 0) {
        announced = { ...announced, removedTools: [...prevRemoved, ...newlyRemoved] };
      }
    }
    // A handed turn is no message of the person's: the chat shows the answer
    // under its Agent, and the step says whose turn began.
    if (!hand) await updateCopilotSessionMessages(admin, sessionId, (messages) => [...messages,
      {
        role: "user",
        content: said,
        at: Date.now(),
        ...(keptFiles.length ? { attachments: keptFiles } : {}),
        ...(verifiedRefs.length ? { refs: verifiedRefs } : {}),
      }]);
    if (hand) await bound("message", sessionAi?.name ?? "Agent", JSON.stringify({ team: aiAttribution ?? null, closing: hand.closing, instruction: hand.instruction }));
    else await bound("message", (said.split("\n")[0] || files[0]?.name || "（ファイル）").slice(0, 200), said || null);
    await saveTranscript();
  }

  // A claim with no turn in flight hands the run back to rest: no
  // pending to answer, no decision, no message, and no token-bound
  // continuation carrying one. The token is the evidence — a
  // continuation only exists because a slice armed it mid-turn.
  if (!hadWork && !isMessage && !a.body.continue) { await pause(run.summary ?? "承認待ち"); return; }

  const notifyDone = async (summary: string) => {
    if (!run.triggered_by || !decided || !pendingActionId) return;
    await admin.from("notifications").insert({
      recipient_id: run.triggered_by, actor_name: COPILOT_AGENT_NAME, kind: "status_change",
      agent_action_id: pendingActionId, title: "承認の続きが終わりました", body: summary.slice(0, 300),
    }).then(() => {}, () => {});
  };

  if (!modelConfig.ok) {
    // Any decision above stands; only the turn cannot run. The run
    // pauses rather than fails — failing would end the session's run
    // and strand the transcript it carries. An unconfigured external
    // model pauses the same way, naming the missing setting: it is
    // never quietly run on another provider's model.
    const note = decided
      ? `承認の結果は記録しましたが、続きを実行できませんでした。${modelConfig.note}`
      : modelConfig.note;
    await updateCopilotSessionMessages(admin, sessionId, (messages) => [...messages,
      assistantMessage({ text: note, toolEvents })]);
    await pause("続きを実行できませんでした");
    await notifyDone("承認の結果は記録しましたが、続きを実行できませんでした");
    return;
  }
  // One SDK for every provider: Anthropic's own, or the provider's
  // Anthropic-compatible baseURL with its key in both header shapes,
  // as the external Element runs already do (engine/execute.ts).
  const modelClient = new Anthropic({
    apiKey: modelConfig.apiKey,
    ...(modelConfig.baseURL ? { authToken: modelConfig.apiKey, baseURL: modelConfig.baseURL } : {}),
  });

  // ── Budget: the session's spend counts toward its Space's month, or
  // its person's own when the session has no Space (budget.ts). The
  // price is the registry's at this slice's start (DeepSeek's peak
  // window included); a slice is minutes, so a boundary crossed
  // mid-slice is priced from the next slice, not re-priced per call. ──
  const { budget, spentBefore } = await loadRunBudget(admin, run, user.id);
  const { usage, recordUsage } = makeUsageRecorder({
    admin, run, defaultModel: runModel, defaultPrice: priceAt(runModel) ?? UNPRICED_MODEL,
  });

  // The month over the whole conversation, the per-run cap over this message.
  const budgetStop = () => chatBudgetStop({ budget, spentBefore, runCost: usage.cost, startCost, messageCap: MAX_RUN_COST_USD });

  // What this turn has said so far: the newest assistant words since the
  // person's latest message, skipping a reply the shape check sent back
  // (the assistant message right before a correction).
  const lastWords = (): string => {
    for (let i = state.messages.length - 1; i >= 0; i--) {
      const m = state.messages[i];
      if (spokenText(m) !== null) {
        if (!spokenText(m)!.startsWith(REVISION_MARK)) return "";
        i--;
        continue;
      }
      if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
      const text = replyTextOf(m.content as { type: string; text?: string }[]);
      if (text) return text;
    }
    return "";
  };

  // Writes full delegation lifted in this turn, collected as they run
  // and announced once when the turn's batch lands: a write that would
  // have asked, but didn't, leaves a step saying so (the free mode's
  // lifts leave policy approvals instead — a different record for a
  // different lift, in loopExecute below).
  const liftedDisplays: ApprovalDisplay[] = [];
  const flushLifted = async () => {
    if (!liftedDisplays.length) return;
    const batch = liftedDisplays.splice(0, liftedDisplays.length);
    const names = [...new Set(batch.map((d) => d.integration))];
    await bound("approval", `確認なしで実行（全委任）: ${approvalSummary(batch)}`,
      `${names.map((n) => `連携「${n}」`).join("、")}は全委任のため、承認を求めずに実行しました。`);
  };

  // The loop's executor: a call the free mode let through — or one an
  // earned track-record grant let through (B7) — records its policy
  // approval as it runs (policyApproval.ts), settled when it lands;
  // the record's decision_source names which lift it was. The decision
  // path above runs its approved calls through the plain executor, a
  // person's approval already being their record.
  const loopExecute = async (call: ToolCall) => {
    const v = turn.verdictOf(call);
    let policyActionId: string | null = null;
    if (v && v.base === "ask" && (turnMode === "free" || v.lift === "track-record")) {
      const display = approvalDisplayForCall(turn.toolset?.tools ?? new Map(), call);
      const summary = approvalSummary([display]);
      const byTrackRecord = v.lift === "track-record";
      policyActionId = await recordPolicyApproval(admin, {
        runId: run.id, elementId: null, call, display, mode: turnMode,
        integrationId: turn.toolset?.tools.get(call.name)?.integration.id ?? null,
        ...(byTrackRecord ? { source: "track-record" as const } : {}),
      });
      if (byTrackRecord) {
        const clean = turn.grantOf(call)?.clean ?? 0;
        await bound("approval", `実績により自動実行: ${summary}`,
          `この操作は、これまで問題なく完了した実績（${clean} 回）により、承認を求めずに実行しました。記録はポリシー承認（実績）として残ります。`);
      } else {
        await bound("approval", `ポリシー承認で実行: ${summary}`, "Space の承認モード（自由行動）により、承認を求めずに実行しました。");
        if (display.critical && run.triggered_by) {
          await admin.from("notifications").insert({
            recipient_id: run.triggered_by, actor_name: COPILOT_AGENT_NAME, kind: "status_change",
            agent_action_id: policyActionId, title: "重要な操作をポリシー承認で実行しました", body: summary,
          }).then(() => {}, () => {});
        }
      }
    }
    if (!policyActionId && v?.final === "allow" && turn.liftOf(call) === "delegation") {
      const display = approvalDisplayForCall(turn.toolset?.tools ?? new Map(), call);
      liftedDisplays.push(display);
      policyActionId = await recordPolicyApproval(admin, {
        runId: run.id, elementId: null, call, display, mode: turnMode,
        integrationId: turn.toolset?.tools.get(call.name)?.integration.id ?? null,
        source: "delegation",
      });
    }
    const r = await execute(call);
    if (policyActionId) await settlePolicyApproval(admin, policyActionId, !r.is_error, r.verify);
    return r;
  };

  const writeGateOf = (call: ToolCall): ToolCallGate | null => {
    if (!turn.isWriteCall(call)) return null;
    const v = turn.verdictOf(call);
    if (v && v.base === "ask" && v.lift === "track-record") return "track-record";
    if (v && v.base === "ask" && turnMode === "free") return "policy";
    if (v?.final === "allow" && turn.liftOf(call) === "delegation") return "delegation";
    return "none";
  };

  // EVO-07: if a previous slice died mid-turn after writing the assistant's
  // tool_use message (turn_journal enabled), reconcile each dangling call
  // against integration_call_log + run_events so writes are never duplicated.
  if (engineSnapshot.features.turn_journal) {
    const dangling = isDanglingToolTurn(state.messages, !!(pending || savedQuestion || savedChildren));
    if (dangling.dangling) {
      const landed = await loadLandedToolOutcomes(admin, run.id, dangling.calls);
      const plan = reconcileDanglingTurn(dangling.calls, landed, turn.isWriteCall);
      const executedResults: ToolResult[] = [];
      for (const c of plan.toExecute) {
        const res = await loopExecute(c);
        executedResults.push({
          type: "tool_result",
          tool_use_id: c.id,
          content: res.content,
          ...(res.is_error ? { is_error: true } : {}),
        });
      }
      state.messages.push(buildReconciledUserMessage(dangling.calls, executedResults, plan.syntheticResults));
      await saveTranscript();
    }
  }

  // The reply step the latest model call left, so a reply the shape
  // check sends back leaves no trace on the live display.
  let lastReplyIdx: number | null = null;
  const outcome = await runLoop(state, {
    events: makeRunEventSink(admin, run, (name) => catalogTool(name)?.input_schema, writeGateOf),
    argumentsProblem: turn.argumentsProblem,
    // One model call, streamed: the answer grows in a draft step (S2) —
    // throttled writes the panel's live display reads — and folds into
    // the call's reply step when the call lands, so the trace keeps the
    // words, never the draft's fragments. A call that said nothing, or
    // was refused, leaves no step behind.
    callModel: async (messages) => {
      // Build the beta streaming request with frozen prefix, top-level +
      // previous-turn cache breakpoints, adaptive thinking, medium effort,
      // and diagnostics (chat-request-v2 + chat-prefix-freeze + Stage A).
      const foldSystemToUser = (msgs: typeof messages) => {
        const out: typeof messages = [];
        for (const m of msgs) {
          if (m.role !== "system") { out.push(m); continue; }
          const text = typeof m.content === "string"
            ? m.content
            : Array.isArray(m.content)
            ? m.content.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n")
            : "";
          if (!text) continue;
          const prev = out[out.length - 1];
          if (prev && prev.role === "user") {
            const blocks = typeof prev.content === "string"
              ? [{ type: "text", text: prev.content }]
              : Array.isArray(prev.content) ? prev.content.slice() : [];
            out[out.length - 1] = { ...prev, content: [...blocks, { type: "text", text }] };
          } else {
            out.push({ role: "user", content: [{ type: "text", text }] });
          }
        }
        return out;
      };
      const stopController = new AbortController();
      let stopPollInFlight = false;
      let lastStopCheckAt = Date.now();
      const pollCancel = () => {
        if (stopController.signal.aborted || stopPollInFlight) return;
        stopPollInFlight = true;
        lastStopCheckAt = Date.now();
        void isCancelled().then((stopped) => {
          if (stopped) stopController.abort();
        }).catch(() => {}).finally(() => { stopPollInFlight = false; });
      };
      const stopTimer = setInterval(pollCancel, 1000);
      // An external provider's key / billing / rate / outage failure
      // reaches the person as the registry's Japanese note (status and
      // env names only, never the provider's own text). A 400 keeps its
      // original error — that text is the only debugging material a
      // first live call leaves — and an abort stays an abort, so the
      // slice hand-off still recognises it.
      const providerError = (e: unknown): unknown => {
        if (anthropicRun) return e;
        const f = classifyProviderFailure(modelProvider, e);
        return ["auth", "billing", "rate_limit", "server"].includes(f.kind) ? new Error(f.note) : e;
      };
      const open = () => {
        const wireMsgs = callState.noSystemMessages ? foldSystemToUser(messages) : messages;
        const req = buildChatRequest({
          model: runModel,
          maxTokens: 16000,
          systemText: frozenSystem,
          tools: frozenTools,
          messages: wireMsgs,
          containerId: codeLive ? containerId : undefined,
          callState,
          thinkingDisplay: "updates",
          enableCompaction: true,
          prebuiltSkills: codeLive && !!callState.prebuiltSkills,
        });
        const signal = AbortSignal.any([
          AbortSignal.timeout(Math.max(deadline - Date.now(), 1)),
          stopController.signal,
        ]);
        // Anthropic: the beta request as built. Another provider: the
        // plain Messages surface, betas / cache marks / compaction /
        // container / diagnostics / thinking / effort / server tools
        // stripped at the wire (modelProviders.ts).
        return streamModelRequest({
          // deno-lint-ignore no-explicit-any
          client: modelClient as any,
          provider: modelProvider,
          request: req as unknown as Record<string, unknown>,
          signal,
        }) as ReturnType<typeof modelClient.beta.messages.stream>;
      };
      let draftIdx: number | null = null;
      lastReplyIdx = null;
      let shown = "";
      let stream = open();
      try {
      let iter = stream[Symbol.asyncIterator]();
      let first: IteratorResult<unknown>;
      try {
        first = await iter.next();
      } catch (e) {
        if (stopController.signal.aborted) {
          // deno-lint-ignore no-explicit-any
          const partialUsage = (stream.currentMessage as any)?.usage ?? {};
          return {
            content: [], stop_reason: "end_turn", usage: partialUsage,
            meta: { model: runModel, stopReason: "aborted" },
            aborted: true as const, partialText: stripInterruptedMarker(shown),
          };
        }
        const rawErr = errorMessage(e);
        // The feature-downgrade retries below are Anthropic's betas;
        // an external request carried none of them to begin with.
        const classified = anthropicRun ? classifyChatError(rawErr) : { kind: "other" as const };
        let retried = false;
        if (classified.kind === "container" && containerId) {
          containerId = undefined;
          retried = true;
        } else if (classified.kind === "system_role" && !callState.noSystemMessages) {
          callState.noSystemMessages = true;
          void recordRunEvent(admin, {
            runId: run.id, spaceId: run.activity_space_id, kind: "failure",
            errorClass: "provider", payload: { phase: "request_downgrade", feature: "system_role" },
          });
          retried = true;
        } else if (classified.kind === "thinking_binding") {
          const wireMsgs = callState.noSystemMessages ? foldSystemToUser(messages) : messages;
          const shape = messageShapeFlags(wireMsgs);
          const rec = recoverThinkingBinding(wireMsgs, rawErr, {
            ...shape,
            canUseDropBlock: !callState.thinkingDrop && !(callState.disabled ?? []).includes("block_binding"),
          });
          if (rec.mode === "drop_block") {
            callState.thinkingDrop = true;
          } else {
            callState.thinkingStrippedFrom = typeof callState.thinkingStrippedFrom === "number"
              ? Math.min(callState.thinkingStrippedFrom, rec.thinkingStrippedFrom)
              : rec.thinkingStrippedFrom;
          }
          void recordRunEvent(admin, {
            runId: run.id, spaceId: run.activity_space_id, kind: "failure",
            errorClass: "provider",
            payload: {
              phase: "thinking_binding_fallback",
              mode: rec.mode,
              ...(rec.mode === "strip" ? { from_index: rec.thinkingStrippedFrom } : {}),
              has_system_msgs: shape.hasSystemMsgs,
              has_same_role_runs: shape.hasSameRoleRuns,
            },
          });
          retried = true;
        } else if (classified.kind === "feature_rejected" && !(callState.disabled ?? []).includes(classified.feature)) {
          callState.disabled = [...(callState.disabled ?? []), classified.feature];
          void recordRunEvent(admin, {
            runId: run.id, spaceId: run.activity_space_id, kind: "failure",
            errorClass: "provider", payload: { phase: "request_downgrade", feature: classified.feature },
          });
          await bound("status", "拡張した呼び出しが断られたため、該当機能を外して続けます", rawErr.slice(0, 500));
          retried = true;
        }
        if (!retried) throw providerError(e);
        stream = open();
        iter = stream[Symbol.asyncIterator]();
        first = await iter.next();
      }
      const events = async function* () {
        if (first.done) return;
        yield first.value;
        while (true) {
          const n = await iter.next();
          if (n.done) return;
          yield n.value;
        }
      };
      // A server-side step lands once: live when its block closes, and —
      // when the stream had already been read past it (its snapshot gone
      // by the time the loop caught up) — from the final message.
      const recorded = new Set<string>();
      // deno-lint-ignore no-explicit-any
      const recordServerStep = async (block: any) => {
        const id = typeof block?.id === "string" ? block.id : null;
        if (id && recorded.has(id)) return;
        if (id) recorded.add(id);
        for (const line of webSteps([block])) {
          await addStep(admin, run.id, "action", line, JSON.stringify({ input: block.input ?? {} }).slice(0, 2000));
          toolEvents.push({ name: line, result: { ok: true } });
        }
      };
      let flushedAt = 0;
      let flushedLength = 0;
      // The sandbox's id and stream diagnostics arrive on message_start / message_delta.
      let streamedContainer: string | null = null;
      let streamedCacheMiss: string | null = null;
      let streamedTransforms: { count: number; firstPath?: string | null; reason?: string | null } | null = null;
      // chat-progress-notes: accumulate thinking.display:'updates' deltas per block index.
      const thinkingNotes = new Map<number, string>();
      // The kind of the block that last opened: text that follows another
      // kind (a search, a tool call) starts a new paragraph on the draft,
      // as replyTextOf joins the kept message; text right after text — a
      // citation's edge — runs on.
      let lastBlockType: string | null = null;
      try {
      for await (const ev of events()) {
        if (Date.now() - lastStopCheckAt >= 1000) pollCancel();
        if (stopController.signal.aborted) break;
        // deno-lint-ignore no-explicit-any
        const e = ev as any;
        streamedContainer = streamContainerId(e) ?? streamedContainer;
        const diag = extractStreamDiagnostics(e);
        if (diag.cacheMissReason) streamedCacheMiss = diag.cacheMissReason;
        if (diag.inputTransformations) streamedTransforms = diag.inputTransformations;
        // Anthropic's server-side steps (web search, page fetch, their
        // filtering code, tool search) run inside this call: each lands as
        // a step the moment its block closes — under the display line the
        // panel's tool cards read back (copilotToolCards.ts) — and as a
        // tool event of the kept message, so the trace says what was
        // looked up while the answer is still being written.
        if (e.type === "content_block_start") {
          const type = String(e.content_block?.type ?? "");
          if (type === "text" && lastBlockType !== null && lastBlockType !== "text" && shown.trim()) shown += "\n\n";
          lastBlockType = type;
        }
        if (e.type === "content_block_start" && e.content_block?.type === "tool_use" && !shown && draftIdx === null) {
          const toolName = String(e.content_block.name ?? "");
          if (toolName) {
            draftIdx = await addStep(admin, run.id, "draft", `${toolName} を準備しています`, null);
          }
          continue;
        }
        if (e.type === "content_block_delta" && e.delta?.type === "thinking_delta" && typeof e.delta.thinking === "string") {
          const idx = typeof e.index === "number" ? e.index : -1;
          if (idx >= 0) thinkingNotes.set(idx, (thinkingNotes.get(idx) ?? "") + e.delta.thinking);
          continue;
        }
        if (e.type === "content_block_stop") {
          const idx = typeof e.index === "number" ? e.index : -1;
          if (idx >= 0 && thinkingNotes.has(idx)) {
            const note = stripInterruptedMarker(thinkingNotes.get(idx) ?? "").trim();
            thinkingNotes.delete(idx);
            if (note) {
              const firstLine = note.split("\n").find((l) => l.trim())?.trim().slice(0, 200) ?? note.slice(0, 200);
              await addStep(admin, run.id, "thought", firstLine, note.slice(0, 2000));
            }
          }
          // deno-lint-ignore no-explicit-any
          const block = (stream.currentMessage?.content as any[] | undefined)?.[e.index];
          if (block?.type === "server_tool_use") await recordServerStep(block);
          continue;
        }
        if (e.type !== "content_block_delta" || e.delta?.type !== "text_delta" || !e.delta.text) continue;
        shown += e.delta.text as string;
        const now = Date.now();
        if (!draftDue(flushedAt, flushedLength, now, shown.length)) continue;
        const displayShown = stripInterruptedMarker(shown);
        if (draftIdx === null) draftIdx = await addStep(admin, run.id, "draft", "応答を書いています", displayShown);
        else await updateStep(admin, run.id, draftIdx, "応答を書いています", displayShown);
        flushedAt = now;
        flushedLength = shown.length;
      }
      } catch (e) {
        if (stopController.signal.aborted) {
          if (draftIdx !== null) await deleteStep(admin, run.id, draftIdx).catch(() => {});
          // deno-lint-ignore no-explicit-any
          const partialUsage = (stream.currentMessage as any)?.usage ?? {};
          return {
            content: [], stop_reason: "end_turn", usage: partialUsage,
            meta: { model: runModel, stopReason: "aborted" },
            aborted: true as const, partialText: stripInterruptedMarker(shown),
          };
        }
        // A call cut off mid-stream (the slice deadline, a dropped
        // connection) leaves no half-written draft on the live display:
        // record input usage already billed at message_start if available.
        if (draftIdx !== null) await deleteStep(admin, run.id, draftIdx).catch(() => {});
        // deno-lint-ignore no-explicit-any
        const partialUsage = (stream.currentMessage as any)?.usage;
        if (partialUsage) {
          await recordUsage(partialUsage, { model: runModel, stopReason: "aborted" }).catch(() => {});
        }
        throw providerError(e);
      }
      if (stopController.signal.aborted) {
        if (draftIdx !== null) await deleteStep(admin, run.id, draftIdx).catch(() => {});
        // deno-lint-ignore no-explicit-any
        const partialUsage = (stream.currentMessage as any)?.usage ?? {};
        return {
          content: [], stop_reason: "end_turn", usage: partialUsage,
          meta: { model: runModel, stopReason: "aborted" },
          aborted: true as const, partialText: stripInterruptedMarker(shown),
        };
      }
      if (streamedContainer) containerId = streamedContainer;
      const final = await stream.finalMessage();
      // CUX-14: collect web search / fetch sources consulted in this call
      // (deduped; a page cited later keeps its mark). answerSources picks
      // the ones the answer shows when the turn is saved.
      for (const src of webSourcesOf([{ role: "assistant", content: final.content }]).sources) {
        if (seenSourceUrls.has(src.url)) {
          const seen = src.cited ? turnSources.find((s) => s.url === src.url) : undefined;
          if (seen) seen.cited = true;
          continue;
        }
        if (turnSources.length >= 60) continue;
        seenSourceUrls.add(src.url);
        turnSources.push({ ...src });
      }
      // chat-context-meter: capture latest prompt context size (input + cache read + cache write).
      lastContextTokens = (final.usage?.input_tokens ?? 0)
        + (final.usage?.cache_read_input_tokens ?? 0)
        + (final.usage?.cache_creation_input_tokens ?? 0);
      // deno-lint-ignore no-explicit-any
      for (const block of (final.content ?? []) as any[]) if (block?.type === "server_tool_use") await recordServerStep(block);
      // Record failed web_search / web_fetch tool results as error steps instead of silent action steps.
      for (const s of webStepsWithResults(final.content ?? [])) {
        if (s.type === "error") {
          await addStep(admin, run.id, "error", s.title, s.errorCode ?? null);
          toolEvents.push({ name: s.title, result: { ok: false, error: s.errorCode ?? "error" } });
        }
      }
      // deno-lint-ignore no-explicit-any
      const usedContainer = (final as any).container?.id;
      if (typeof usedContainer === "string") containerId = usedContainer;
      if (typeof final.id === "string") callState.lastMessageId = final.id;
      const blocks = (final.content ?? []) as unknown as { type: string; text?: string }[];
      // chat-compaction: record server compaction without re-freezing prefix or inserting
      // a mid-turn system message right after an assistant compaction block.
      if (final.stop_reason === "compaction" || blocks.some((b) => b.type === "compaction")) {
        if (!(callState.requiredBetas ?? []).includes(CHAT_COMPACT_BETA)) {
          callState.requiredBetas = [...(callState.requiredBetas ?? []), CHAT_COMPACT_BETA];
        }
        compactedThisTurn = true;
        await addStep(admin, run.id, "status", "ここまでの会話を要約しました");
        void recordRunEvent(admin, {
          runId: run.id, spaceId: run.activity_space_id, kind: "failure",
          errorClass: "unknown",
          payload: { phase: "chat_compaction", stop_reason: final.stop_reason ?? null, context_tokens: lastContextTokens },
        });
      }
      const words = stripInterruptedMarker(
        replyTextOf(blocks),
      );
      if (draftIdx !== null) {
        if (words && final.stop_reason !== "refusal") {
          await updateStep(admin, run.id, draftIdx, words.split("\n")[0].slice(0, 200), words, "reply");
          lastReplyIdx = draftIdx;
        } else await deleteStep(admin, run.id, draftIdx);
      } else if (words && final.stop_reason !== "refusal") {
        lastReplyIdx = await addStep(admin, run.id, "reply", words.split("\n")[0].slice(0, 200), words);
      }
      const meta = responseUsageMeta(final, {
        model: runModel,
        cacheMissReason: streamedCacheMiss,
        inputTransformations: streamedTransforms,
      });
      // EVO-06: record turnMeta with persisted-messages hash for deterministic replay.
      const messagesHash = await hashPersistedMessages(messages).catch(() => "");
      turnMeta.push({
        turn: state.turns + 1,
        model: meta.model ?? runModel,
        stop_reason: final.stop_reason ?? null,
        messages_hash: messagesHash,
      });
      // deno-lint-ignore no-explicit-any
      return { content: final.content as any, stop_reason: final.stop_reason, usage: final.usage, meta };
      } finally {
        clearInterval(stopTimer);
      }
    },
    kindOf: turn.kindOf,
    parallelSafe: turn.parallelSafe,
    needsApproval: turn.needsApproval,
    // D7: defer explore to a fresh 110s slice if < 70s remain in the current slice.
    deferToNextSlice: (call) => call.name === EXPLORE_TOOL.name && (deadline - Date.now() < EXPLORE_SLICE_RESERVE_MS),
    // EVO-07: write-ahead transcript save ONLY on turns containing mutating calls.
    beforeTools: engineSnapshot.features.turn_journal
      ? async (calls) => {
        if (hasMutatingCalls(calls, turn.isWriteCall)) {
          await saveTranscript(undefined, undefined, undefined, true);
        }
      }
      : undefined,
    execute: loopExecute,
    onUsage: recordUsage,
    onSliceAbort: ({ sliceAborts, gaveUp }) => {
      void recordRunEvent(admin, {
        runId: run.id, spaceId: run.activity_space_id, kind: "failure",
        errorClass: "timeout", payload: { phase: "slice_abort", attempt: sliceAborts, gave_up: gaveUp },
      });
    },
    afterTurn: async () => { await flushLifted(); await saveTranscript(); },
    // chat-turn-reminder: inject a short ephemeral clear_at:'next_turn' system
    // reminder after tool_result when silent tool calls hit 5 or 3 turns remain
    // in the per-message budget (max 3 reminders per user message).
    afterToolResults: ({ messages: loopMsgs, turns, silentToolTurns }) => {
      if (remindersThisMessage >= 3) return null;
      // clear_at is Anthropic's; the sanitizer would drop it anyway.
      if (!anthropicRun || callState.noSystemMessages || (callState.disabled ?? []).includes("clear_at")) return null;
      if (!canAppendAfter(loopMsgs, "system")) return null;
      const remaining = (messageStartTurns + CHAT_TURNS_PER_MESSAGE) - turns;
      if (remaining === 3) {
        remindersThisMessage += 1;
        return buildTurnReminderMessage("1 回の発言のターン上限まで残り 3 回です。ここまでの結果をまとめて返答してください。", true);
      }
      if (silentToolTurns > 0 && silentToolTurns % 5 === 0) {
        remindersThisMessage += 1;
        return buildTurnReminderMessage("しばらく進捗の報告がありません。今していることを一言伝えてから続けてください。", true);
      }
      return null;
    },
    // Pictures only where the registry says the model reads them
    // (DeepSeek V4 Pro does not).
    acceptsImages: modelEntry(runModel)?.vision ?? true,
    // The reply contract's mechanical check (clayVoice.ts): a reply that
    // lays out options with no recommendation goes back once, and its
    // step is withdrawn so the person sees only the answer that stands.
    replyCheck: async (text) => {
      if (revisedSinceLastMessage(state.messages)) return null;
      const gaps = replyShapeGaps(text);
      if (gaps.length === 0) return null;
      if (lastReplyIdx !== null) await deleteStep(admin, run.id, lastReplyIdx);
      lastReplyIdx = null;
      await bound("status", "返答の形を直しています", gaps.join("\n"));
      return replyRevisionMessage(gaps);
    },
    budgetExceeded: () => budgetStop() !== null,
    cancelled: isCancelled,
  }, { maxTurnsThisCall: MAX_TURNS_PER_SLICE, maxTotalTurns: messageStartTurns + CHAT_TURNS_PER_MESSAGE, deadline, minCallMs: CHAT_CALL_RESERVE_MS });

  // The turn's tool steps all land before the run rests.
  await stepChain;
  switch (outcome.kind) {
    case "finished": {
      await flushLifted();
      // G7 Stage 1: record an unbacked-failure event when a write tool failed
      // in this turn with no succeeding call of the same tool (no raw values).
      const ledger = turnWriteLedger(state.messages, (name, input) => turn.isWriteCall({ id: "", name, input }));
      if (ledger.unbackedFailed.length > 0) {
        await recordRunEvent(admin, {
          runId: run.id,
          spaceId: run.activity_space_id ?? null,
          kind: "failure",
          errorClass: "tool_error",
          payload: { unbacked: true, tools: ledger.unbackedFailed },
        });
      }
      await saveTranscript();
      const text = outcome.finish.message || outcome.finish.summary;
      await updateCopilotSessionMessages(admin, sessionId, (messages) => [...messages,
        assistantMessage({
          text, toolEvents, connections: connectProposals, credentials: credentialAsks,
          plan: latestPlan, startRequests,
          ...(lastContextTokens > 0
            ? {
              usage: {
                contextTokens: lastContextTokens,
                compactAt: CHAT_COMPACT_TRIGGER,
                costUsd: Math.max(0, usage.cost - startCost),
                ...(compactedThisTurn ? { compacted: true } : {}),
              },
            }
            : {}),
          ...(requestedEffort ? { effort: requestedEffort } : {}),
          ...(turnSources.length ? { sources: answerSources(turnSources) } : {}),
        })]);
      // Memory (memory-capture-repair): run distillation synchronously BEFORE
      // rest("awaiting_input") using Haiku 5.5 so recordUsage never races the
      // user's next message, and count tools from steps since the last message
      // step (including server tools).
      const turnSteps = await loadTurnSteps(admin, run.id);
      const turnTools = turnToolCount(turnSteps);
      const currentTurnTitles = turnStepsSinceLastMessage(turnSteps).map((s) => s.title);
      // Automatic capture only for an AI that may act on memory, and
      // what it learns by itself is that AI's and its person's —
      // never the shared memory, never another AI's, and not the
      // person's overall either, however wide the AI may read.
      // Sharing is a person's explicit act, body shown first.
      if (!evalIso.blockPersonalMemory
        && (!sessionAi || (sessionAi.capabilities.memory === "act"
          && sessionAi.memoryScope !== "conversation"))) {
        await captureMemories({
          admin, userId: user.id,
          scope: sessionAi ? "personal" : captureScopeOf(run.activity_space_id),
          spaceId: sessionAi ? null : run.activity_space_id,
          aiDefinitionId: sessionAi ? aiMemoryBound(sessionAi).aiDefinitionId : null,
          material: {
            finishSummary: outcome.finish.summary, finishMessage: text,
            stepTitles: currentTurnTitles,
            verdictGaps: [], integrationNames: [],
            subjectTitle: null, subjectDescription: null, personSaid: posted || null,
          },
          // Distillation is a Claude call; an external run's
          // conversation is not sent to Anthropic behind its back, so
          // automatic memory capture simply does not run there yet.
          call: anthropicRun ? { client: modelClient, model: DISTILL_MODEL, recordUsage } : null,
          budgetOk: budgetStop() === null,
          thresholdOk: landingWorthDistilling(turnTools),
          sourceRunId: run.id, sourceSessionId: sessionId,
          links: { elementId: context.elementId ?? null, strategyId: context.strategyId ?? null },
          noteKept: async (titles) => { await bound("memory", `記憶に残しました: ${titles.join("、")}`); },
        });
      }
      if (await passOn()) return;
      await rest("awaiting_input", outcome.finish.summary);
      await notifyDone(outcome.finish.summary);
      // CUX-15: notify starter when a turn spanned >=2 slices or finished unattended
      // (unless notifyDone already sent the approval-resumed notification).
      if (
        run.triggered_by &&
        !(decided && pendingActionId) &&
        shouldNotifyChatTurn({ continuations: messageContinuations + (team?.handed ? 1 : 0), outcomeKind: "finished", unattended })
      ) {
        await admin.from("notifications").insert({
          recipient_id: run.triggered_by,
          actor_name: COPILOT_AGENT_NAME,
          kind: "status_change",
          agent_run_id: run.id,
          title: unattended ? "委任した作業の結果がまとまりました" : "Agent が回答しました",
          body: (outcome.finish.summary || text).slice(0, 300),
        }).then(() => {}, () => {});
      }
      return;
    }
    case "question": {
      // CUX-05: rest the chat turn on its open question ticket(s), append the
      // question cards to ai_sessions.messages, and notify ONLY run.triggered_by.
      await flushLifted();
      const q: SavedQuestion = { calls: outcome.pending.calls, partial: outcome.pending.partial, tickets: outcome.tickets };
      savedQuestion = q;
      await saveTranscript(undefined, undefined, q);
      const tickets = await loadQuestionTickets(admin, q.tickets.map((t) => t.ticketId));
      const summary = restingSummaryFor(tickets);
      const { data: waiting } = await admin.from("agent_runs").update({ status: "awaiting_input", summary, continuation_token: null })
        .eq("id", run.id).eq("status", "running").select("id").maybeSingle();
      if (!waiting) return;
      await updateCopilotSessionMessages(admin, sessionId, (messages) => [...messages,
        assistantMessage({
          text: lastWords(),
          toolEvents,
          connections: connectProposals,
          credentials: credentialAsks,
          questions: tickets.map((t) => ({ ticketId: t.id })),
          plan: latestPlan,
          startRequests,
        })]);
      await bound("question", `回答待ち: ${summary}`,
        JSON.stringify({ ticketIds: tickets.map((t) => t.id), questions: tickets.map((t) => t.question) }));
      if (run.triggered_by) {
        for (const t of tickets) {
          await admin.from("notifications").insert({
            recipient_id: run.triggered_by,
            actor_name: COPILOT_AGENT_NAME,
            kind: "question",
            agent_run_id: run.id,
            question_ticket_id: t.id,
            title: questionShortForm(t.question),
            body: ticketContextOf(t.context).decision ?? t.question,
          }).then(() => {}, () => {});
        }
      }
      return;
    }
    case "children": {
      await flushLifted();
      const waitedIds = [...new Set(outcome.waits.flatMap((w) => w.runIds))];
      if (wavesSinceMessage >= AWAIT_MAX_WAVES_PER_MESSAGE) {
        const note = `1 回の発言での待機の上限（${AWAIT_MAX_WAVES_PER_MESSAGE} 回）に達しました。委任した実行（${waitedIds.length} 件）は裏で進んでいます。話しかければ結果を確認できます。`;
        const abortResults: ToolResult[] = outcome.waits.map((w) => ({
          type: "tool_result",
          tool_use_id: w.callId,
          is_error: true,
          content: note,
        }));
        appendDecisionResults(state, outcome.pending, abortResults);
        await saveTranscript(undefined, undefined);
        await updateCopilotSessionMessages(admin, sessionId, (messages) => [...messages,
          assistantMessage({ text: note, toolEvents, connections: connectProposals, credentials: credentialAsks })]);
        await rest("awaiting_input", note);
        return;
      }
      const maxMin = Math.max(...outcome.waits.map((w) => w.timeoutMinutes));
      const deadlineAt = new Date(Date.now() + maxMin * 60_000).toISOString();
      const backlog = [...new Set(outcome.waits.flatMap((w) => w.backlog ?? []))];
      const ch = {
        ...outcome.pending,
        waits: outcome.waits,
        deadlineAt,
        wave: wavesSinceMessage + 1,
        ...(backlog.length ? { backlog } : {}),
      };
      await saveTranscript(undefined, ch);
      const summary = `委任した実行 ${waitedIds.length} 件を待っています`;
      await admin.from("agent_runs").update({ status: "awaiting_runs", summary, continuation_token: null }).eq("id", run.id).eq("status", "running");
      const { data: runInfo } = waitedIds.length
        ? await admin.from("agent_runs").select("id, status, element_id, elements(title)").in("id", waitedIds)
        : { data: [] };
      const waitingRuns = ((runInfo ?? []) as { id: string; status: string; element_id: string | null; elements?: { title?: string } | { title?: string }[] | null }[]).map((r) => {
        const el = Array.isArray(r.elements) ? r.elements[0] : r.elements;
        return { runId: r.id, elementId: r.element_id, title: el?.title ?? null, status: r.status };
      });
      await updateCopilotSessionMessages(admin, sessionId, (messages) => [...messages, {
        ...assistantMessage({ text: lastWords() || summary, toolEvents, connections: connectProposals, credentials: credentialAsks, plan: latestPlan, startRequests }),
        waitingRuns,
      }]);
      await bound("status", summary, `上限 ${maxMin} 分`);
      return;
    }
    case "deferred": {
      // D7: carry explore cleanly into a fresh 110s slice without creating an approval card.
      await flushLifted();
      const carry: SavedPending = { ...outcome.pending, approved: true, results: [], perCall: [] };
      await saveTranscript(carry, undefined);
      await scheduleContinuation();
      return;
    }
    case "approval": {
      // The turn stops for approval: the same persistence as any run's
      // stop, and a fresh card in the kept conversation.
      await flushLifted();
      const p = outcome.pending;
      const approvalDisplays = displaysFor(p.calls);
      // UND-11: enrich undoRecentWrites approval card with the exact reverse-ordered
      // pending write_compensations so the person sees every write to be rolled back.
      if (p.calls.some((c) => c.name === "undoRecentWrites")) {
        const compRows = await loadWriteCompensations(admin, run.id).catch(() => []);
        const pendingSet = compensationSetOf(compRows);
        for (const d of approvalDisplays) {
          if (d.operation !== "undoRecentWrites") continue;
          d.fields = [
            ...d.fields,
            ...(pendingSet.length
              ? pendingSet.slice(0, 8).map((row, idx) => ({
                  label: `取り消し ${idx + 1}`,
                  value: `${row.command_name} → ${row.undo_command_name}`,
                }))
              : [{ label: "対象", value: "未補償の外部書き込みは 0 件です" }]),
          ];
          if (pendingSet.length > 8) {
            d.fields.push({ label: "ほか", value: `残り ${pendingSet.length - 8} 件` });
          }
        }
      }
      const persisted = await persistCopilotApproval({
        admin, run, pending: p, messages: state.messages, turns: state.turns, nudges: state.nudges,
        displays: approvalDisplays,
        integrationId: turn.toolset?.tools.get(p.calls[0].name)?.integration.id ?? null,
        keep: carried(),
        imageStore,
        imageScope,
      });
      await updateCopilotSessionMessages(admin, sessionId, (messages) => [...messages,
        assistantMessage({
          text: lastWords(), toolEvents, connections: connectProposals, credentials: credentialAsks,
          plan: latestPlan, startRequests,
          approval: { calls: p.calls, inputHash: persisted.inputHash, status: "pending", runId: run.id, actionId: persisted.actionId },
        })]);
      await bound("approval", "承認待ち", persisted.summary);
      return;
    }
    case "yield": {
      if (messageContinuations >= MAX_CONTINUATIONS) {
        await flushLifted();
        await saveTranscript();
        const note = "1 回の発言での継続回数の上限に達したため、ここで止めました。チャットで話しかけると続けられます。";
        await updateCopilotSessionMessages(admin, sessionId, (messages) => [...messages,
          assistantMessage({ text: note, toolEvents, connections: connectProposals, credentials: credentialAsks })]);
        await rest("awaiting_input", note);
        await notifyDone(note);
        return;
      }
      messageContinuations += 1;
      await saveTranscript();
      await scheduleContinuation();
      return;
    }
    case "cancelled": {
      // A person's stop: the turn is kept, marked stopped — its words
      // and steps as they stood when the stop landed — so the record
      // (and the context the next turn seeds from) says the turn
      // happened and was stopped, instead of the person's message
      // standing with no answer at all. Everything the turn already
      // created stands; the kept events are its record.
      await flushLifted();
      await saveTranscript();
      await updateCopilotSessionMessages(admin, sessionId, (messages) => [...messages,
        stoppedMessage({ text: outcome.partialText || lastWords(), toolEvents, connections: connectProposals, credentials: credentialAsks, plan: latestPlan, startRequests })]);
      await bound("status", "停止しました");
      return;
    }
    default: {
      // limit / budget / refusal: the turn stops here; the kept
      // conversation says so, and the run rests for the next message —
      // 'paused' on a budget stop, as a conversation rests.
      await flushLifted();
      await saveTranscript();
      const note = outcome.kind === "budget"
        ? chatBudgetNote(budgetStop() ?? "month", {
          budget, spentBefore, messageCap: MAX_RUN_COST_USD, inSpace: !!run.activity_space_id,
          runCreatedAt: run.created_at, monthStart: budgetMonthStart(),
        })
        : outcome.kind === "refusal" ? chatRefusalNote(outcome.category)
        : "作業の上限に達したため、続きは止まりました。チャットで話しかけると続けられます。";
      await updateCopilotSessionMessages(admin, sessionId, (messages) => [...messages,
        assistantMessage({ text: note, toolEvents, connections: connectProposals, credentials: credentialAsks })]);
      if (outcome.kind === "budget") {
        await bound("error", "予算の上限に達しました", note);
        await pause(note);
      } else {
        if (await passOn()) return;
        await rest("awaiting_input", note);
      }
      await notifyDone(note);
      return;
    }
  }
}

/** Pure. What a conversation's tool call was about, for its step:
 *  the mechanical argument summary (P-22 / HG-7) — the same shape the
 *  log records, never the raw values, so a secret pasted into a call
 *  cannot stand on a step here either. */
export function conversationStepDetail(input: Record<string, unknown>): string | null {
  return renderArgsSummary(input);
}

/** What a conversation starts from: the Portfolio as recorded, and the Space's connections. */
export async function loadConversationContext(userDb: SupabaseClient, run: Run, strategyId: string, userId: string): Promise<ConversationContext> {
  const r = await runStrategyTool(userDb, "getInitiative", { id: strategyId });
  if (!r.ok) throw new Error(`Portfolio を読めませんでした: ${r.error}`);
  const d = r.data as { id: string; name: string; description: string | null; intents: { id: string; kind: string | null; title: string; status: string | null }[]; objects: { id: string; name: string }[]; childInitiativeIds: string[] };
  const [{ data: row }, { data: children }, { data: elements }, { data: integrations }, { data: allIntegrations }] = await Promise.all([
    userDb.from("portfolios").select("created_by, definition_id").eq("id", strategyId).maybeSingle(),
    d.childInitiativeIds.length ? userDb.from("portfolios").select("name").in("id", d.childInitiativeIds) : Promise.resolve({ data: [] }),
    d.objects.length ? userDb.from("elements").select("title, status").in("object_id", d.objects.map((o) => o.id)).is("parent_id", null).limit(300) : Promise.resolve({ data: [] }),
    run.activity_space_id
      ? userDb.from("integrations").select("name, kind, delegation").eq("activity_space_id", run.activity_space_id).eq("enabled", true).in("kind", ["mcp", "http"])
      : Promise.resolve({ data: [] }),
    // Every row, enabled or not: what the definition names but the Space
    // has not connected is computed against these (a switched-off row is
    // not a connection; neither is one whose latest test failed — its
    // sign-in is gone, so the conversation names it as a need too).
    run.activity_space_id
      ? userDb.from("integrations").select("name, preset, enabled, auth_type, secret_id, last_test").eq("activity_space_id", run.activity_space_id).in("kind", ["mcp", "http"])
      : Promise.resolve({ data: [] }),
  ]);
  // The harness the Portfolio is worked by: its own, else the Space's
  // default. A disabled one is inert — the chain falls through to the next
  // slot, and to no harness (Clayware's built-in conversation) at the end.
  const strategyDefId = (row as { definition_id?: string | null } | null)?.definition_id ?? null;
  let defaultDefId: string | null = null;
  if (run.activity_space_id) {
    const { data: space } = await userDb.from("activity_spaces").select("default_definition_id").eq("id", run.activity_space_id).maybeSingle();
    defaultDefId = (space as { default_definition_id?: string | null } | null)?.default_definition_id ?? null;
  }
  const chainIds = [...new Set([strategyDefId, defaultDefId].filter((x): x is string => !!x))];
  let definitionId: string | null = null;
  if (chainIds.length) {
    const { data: rows } = await userDb.from("definitions").select("id, name, enabled").in("id", chainIds);
    const byId = new Map(((rows ?? []) as DefinitionCandidate[]).map((r) => [r.id, r]));
    definitionId = resolveDefinition(chainIds.map((cid) => byId.get(cid) ?? null)).id;
  }
  const { data: def } = definitionId ? await userDb.from("definitions").select("name, body").eq("id", definitionId).maybeSingle() : { data: null };
  const defRow = (def as { name: string; body: string } | null) ?? null;
  const missingConnectors = defRow
    ? missingConnectorNames(parseDefinition(defRow.body).connectors, (allIntegrations ?? []) as { name: string; preset: string | null; enabled: boolean }[])
    : [];
  // The drafts already in flight for those names (G4): the conversation
  // says where a connection stands instead of proposing it cold. Members
  // read every draft of their Space, so the caller's client sees them.
  let connectorDrafts: { name: string; status: string }[] = [];
  if (missingConnectors.length && run.activity_space_id) {
    const { data: draftRows } = await userDb.from("integration_drafts")
      .select("id, name_key, status")
      .eq("activity_space_id", run.activity_space_id)
      .in("status", [...DRAFT_OPEN_STATUSES]);
    connectorDrafts = openDraftsForNames(missingConnectors, (draftRows ?? []) as { id: string; name_key: string; status: string }[]);
  }
  // B6: the activated constraints land here too — the Portfolio's own
  // as a section, and the conversation definition's as a block under
  // its body — through the same driver-context channel Memory uses,
  // never the cached system prompt.
  const strategyConstraints = await loadActiveConstraints(userDb, "strategy", strategyId);
  const defConstraints = definitionId ? await loadActiveConstraints(userDb, "definition", definitionId) : [];
  return {
    strategy: {
      id: d.id, name: d.name, description: d.description, intents: d.intents, objects: d.objects,
      children: (children ?? []) as { name: string }[],
      elements: (elements ?? []) as { title: string; status: string | null }[],
    },
    canEdit: (row as { created_by?: string } | null)?.created_by === userId,
    definition: defRow,
    integrations: (integrations ?? []) as { name: string; kind: string; delegation: string }[],
    missingConnectors,
    connectorDrafts,
    constraints: strategyConstraints.length ? strategyConstraintSection(strategyConstraints) : undefined,
    definitionConstraints: defConstraints.length ? definitionConstraintBlock(defConstraints) : undefined,
    today: new Date().toISOString().slice(0, 10),
  };
}
