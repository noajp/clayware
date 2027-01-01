// clay — the Agent, Clayware's one agent engine (ADR 0027).
//
// Executes an Element's task on behalf of the person who started it: plans,
// works through the board and the Space's integrations, stops for that
// person's approval before external writes, and ends with a report on the
// Element. The task may be to produce something (save_artifact) or to do
// something (reply to 100 emails); either way the report and the action log
// are the evidence.
//
// Requests (POST JSON, Authorization: Bearer <the person's Supabase JWT>):
//   { runId }                                   start a queued run
//   { runId, resume: true }                     resume a paused run
//   { runId, decision: { actionId, approve, inputHash, note?, remember? } }
//                                               decide on a pending approval;
//                                               `remember` (input field names)
//                                               also lets the same command with
//                                               the same values run without
//                                               asking from now on
//   { runId, message }                          a conversation on a Portfolio
//                                               (conversation.ts): the person's
//                                               next message; the run answers
//                                               and waits for the one after
//   { runId, message, context?, attachments? }  a Copilot chat (its run's
//                                               subject is the session): the
//                                               panel's send — the person's
//                                               words, where they are, and
//                                               any files; the Agent's chat
//                                               driver answers on the run
//   { runId } / { runId, message }              a connection draft (G4; its
//                                               run's subject is the draft):
//                                               The Agent drafts the manifest
//                                               from the official spec; a
//                                               message answers its question
//                                               or asks it to fix a test
//   { runId } / { runId, message }              a promotion draft (its run's
//                                               subject is the draft): The Agent
//                                               drafts a standing harness
//                                               (a definition and its binding)
//                                               from one-off work's record; a
//                                               message answers its question
//                                               or asks it to fix a rehearsal
//   { runId, continue: true }                   internal: the next slice of a
//                                               long run (self-invoked)
//   { advance: elementId }                      a person finished an Element:
//                                               start the AI Elements it unblocks
//                                               (only under a Portfolio set to 'auto')
//   { ping: true }                              runtime check
//
// Every board / artifact / integration-listing call runs with the person's
// JWT, so RLS decides what the agent may touch. The service role is used
// only for the run's own bookkeeping (status, transcript, usage, steps,
// actions) and to read integration secrets from Vault — never to reach data
// the person could not reach. The JWT is never stored: a long run forwards it
// to its own continuation in memory, and a run that outlives the session
// pauses until the person opens it again.

import { type ChatTeam } from "../_shared/chatTeam.ts";
import { quietFor } from "../_shared/runQuiet.ts";
import { replyTextOf } from "../_shared/replyText.ts";
import { applyHeldReadings, applyReadings, constraintOfferForConversation, elementDelegation, loadActiveConstraints, loadBoundMeasures, loadContext, loadDefinition, loadUpstream } from "./engine/contextLoad.ts";
export { applyReadings, elementDelegation, loadActiveConstraints, loadBoundMeasures, loadContext, loadDefinition } from "./engine/contextLoad.ts";
import { addStep, deleteStep, failRun, finishRun, nextStepIdx, noteMemoryUse, pauseOnError, stepBase, stepNext, updateStep, usedIdsOf } from "./engine/runLifecycle.ts";
export { addStep, deleteStep, failRun, finishRun, noteMemoryUse, stepBase, stepNext, updateStep, usedIdsOf } from "./engine/runLifecycle.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { clayAllowed, PLAN_REFUSAL, PLAN_REFUSAL_JA } from "../_shared/plan.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk@0.110.0";
import { isHumanElementAction, resolveElementIdTraced, runBoardTool, scopeElementIdsToSpace, updateElementById, errorMessage, type BoardActor, type ToolDef } from "../_shared/boardTools.ts";
import { OPEN_RUN_STATUSES } from "../_shared/runStatus.ts";
import { runStrategyTool } from "../_shared/strategyTools.ts";
import { AGENT_MODELS, DEFAULT_AGENT_MODEL, costAt, costOf, type ModelUsage, usageDelta } from "../_shared/aiPricing.ts";
import { availableModels } from "../_shared/modelProviders.ts";
import {
  McpSession, HTTP_REQUEST_SCHEMA, isAuthFailure, isCredentialRefusal, isSafeEndpoint, pointsAtClayware, resolveCredential, type IntegrationRow,
} from "../_shared/integrationClient.ts";
import { isGoogleDriveRow } from "../_shared/googleOAuth.ts";
import { fetchPull, githubTokens, pullUrlsIn, upsertCodeChange, withGithubToken, type GithubPull, type PullRef } from "../_shared/github.ts";
import { DRIVE_TOOLS } from "../_shared/googleDrive.ts";
import { readRecords, saveRecords, strategyOfElement, type RecordScope } from "./recordStore.ts";
import { TOOL_SEARCH, needsToolSearch, toolParamsFor, withDeferral, type RunToolDef, toolArgsGate } from "../_shared/toolLoading.ts";
import { conversationFileIds } from "../_shared/webTools.ts";
import { ROUND_TOOL, approvalSummary, baseAgentTools, baseKindOf, integrationPrefix, INTEGRATION_SEPARATOR, uniqueToolName, webSteps, webTools } from "./agentTools.ts";
import {
  adoptPlannedTools, approvalDisplayForCall, bindingOf, connectorMatches, criticalOfTool, executeIntegrationTool, integrationApprovalFacts, integrationCallIsRead, lazyBinding, manifestDenyRefusal, oauthRowOpens, operationOf, planManifestTools, replayActionFor,
  type ApprovalDisplay, type IntegrationBinding, type IntegrationTool, type PlannedIntegrationTool,
} from "../_shared/integrationTools.ts";
import { loadToolPlans, planCacheState, planFingerprint, saveToolPlan } from "../_shared/integrationPlans.ts";
import { catalogDenyRefusal, catalogIndex, catalogOperation, catalogTool, decideCall, effectOfCall, isCatalogTool, mayNeedApproval, runCatalogTool } from "../_shared/catalog.ts";
import {
  caseIdOfRun, errorClassOf, loadRunLogSettings, makeRunEventSink, recordRunEvent, recordRunStarted,
  renderArgsSummary, renderRunSummary, runEventTallies, scrubbedExcerpt, summarizeArgs, type ErrorClass,
} from "../_shared/runEvents.ts";
import { systemPrompt, taskMessage, type TaskContext } from "./context.ts";
import { conversationKindOf, conversationOpening, conversationSystemPrompt, conversationTools, PLANNER_TOOL, START_TOOL, ANSWER_TOOL, CONNECT_TOOL, type ConversationContext } from "./conversation.ts";
import { CONNECTOR_PRESET_NAMES, foldConnectorName, missingConnectorNames } from "../_shared/connectorNeeds.ts";
import { CONNECTION_PROPOSED_REPLY, resolveConnectionProposal } from "../_shared/connectProposal.ts";
import {
  CREDENTIAL_REQUEST_STEP, createCredentialRequestsForNames, createRunnerWallCredentialRequest, createSiteReauthCredentialRequest,
  credentialRequestTitle, credentialStepDetail, normalizeSiteOrigin,
  ensureIntegrationCredentialRequest, notifyCredentialRequestOwners, type CaptureIntegrationRow,
} from "../_shared/credentialRequests.ts";
import {
  SIGN_IN_TOOL, annotateOnceUseRun, hasSignInUse, loginWallOf, onceRequestForOrigin, pairFromTakeRow, parseSitePair,
  recordSignInUse, setSiteCredentialLastTest, signInDisplayFor, signInNeedsAsk, signInOutcomeOf, signInStepTitle,
  signInTarget, siteCredentialRowForOrigin, supersedePendingSiteRequests, type SignInTarget, type SitePair,
} from "../_shared/signIn.ts";
import { matchPendingCapabilities } from "../_shared/pendingCapability.ts";
import { resolveAgentConfig, type WorkerConfigRow } from "./agentConfig.ts";
import { alignVerdictScoring, readVerdict, VERDICT_SCHEMA, VERIFY_SYSTEM, verifyPrompt } from "./verify.ts";
import { delegationOf, readyDownstream, type AdvanceCandidate } from "./advance.ts";
import { resolveDefinition, type DefinitionCandidate } from "../_shared/definitionResolution.ts";
import { artifactFileName, saveArtifactFile } from "./artifactFile.ts";
import { isGithubOAuthRow } from "../_shared/githubOAuth.ts";
import { offeredCommands, parseManifest, requestFor, ruleFromCalls, withRule, type Manifest } from "../_shared/connectorManifest.ts";
import {
  approvalModeOf, approvalVerdict, liftOf, verdictWithAutonomy, type ApprovalFacts, type ApprovalMode, type ApprovalVerdict,
} from "../_shared/approvalPolicy.ts";
import { grantFactFor, loadAutonomyGrantFacts, revokeAutonomyForIncident } from "../_shared/autonomy.ts";
import {
  evaluateBreakers, loadBreakerCounts, recordIntegrationCall, targetKeyOf, type BreakerTrip,
} from "../_shared/breakers.ts";
import { displaysUnderMode, recordPolicyApproval, settlePolicyApproval } from "../_shared/policyApproval.ts";
import {
  capturePlanExpected, checkPlanDrift, expectedNote, matchPlanCall, planApplyNotice, planCallKey, planHashOf,
  PLAN_TASK_NOTICE, readPlanCalls, readRunPlan, recordPlanApproval, settlePlanApproval,
  type PlanCall, type PlanExpectedEffect, type RunPlan,
} from "../_shared/planMode.ts";
import { buildRunVerdict, parseRunVerdict, type RunVerdict, type VerdictInputs } from "../_shared/runVerdict.ts";
import {
  correctionEnvelopeOf, correctionExhaustedSignals, elementInputsCanonical, formatCorrectionEnvelope,
  parseCorrectionHistory, standingSkipReason, type CorrectionEnvelope, type CorrectionSource, type ExhaustedRunFact,
} from "../_shared/correctionEnvelope.ts";
import { checkFinishClaims, finishDetailOf, normalizeClaims, normalizeUnconfirmed, type ClaimCheck } from "../_shared/finishClaims.ts";
import { emptyVerifyTally, tallyVerify, verifyDiffText, type VerifyCheck, type VerifyTally } from "../_shared/verifyReads.ts";
import { parseProposedReadings, readingsDecision, readingsSummaryLine, validateProposals, type BoundMeasure, type ProposedReading } from "../_shared/readingsGate.ts";
import { checkHarness, checkOutput, checksDue, definitionPrompt, freshnessTableOf, loopStop, parseDefinition, type ParsedDefinition } from "../_shared/definition.ts";
import { isMachineTool, isRunnerTool, machineResultText, MACHINE_TOOLS, passwordFieldOf, pickRunner, RUNNER_ONLINE_MS, RUNNER_TOOLS, runnerOperation, runnerResultText, runnerStep, signInResultText, type RunnerRow } from "./runnerTools.ts";
import {
  DEFAULT_WORKSPACE_CAPS, machineCallKind, provisionedRunIdOf, WORKSPACE_READY_WAIT_MS, type MachineBindingFacts,
} from "../_shared/workspaces.ts";
import {
  closeRunWorkspace, ensureManagedWorkspace, loadLatestWorkspace, loadLiveWorkspace,
  markWorkspaceReady, recordStandingBinding,
} from "../_shared/workspaceLifecycle.ts";
import {
  captureCommand, changeSetSummaryText, codingFinishGaps, deliveryStepTitle, parseChangeSet,
  parseDeliveryDetail, patchArtifactTitle, resolveCodingTarget, targetRefusalText, testEvidenceOf,
  type ChangeSet, type CodingTarget, type ShellCallRecord, type TestEvidence,
} from "../_shared/codingLoop.ts";
import { deliverTreeAtShaToWorkspace, deliverTreeToWorkspace, fetchBaseSha, fetchRepoFileAtSha } from "../_shared/codingDelivery.ts";
import {
  amendCommitMessage, branchNameForRun, composeAmend, composePublish, parsePatchFiles, publishCommandKind, publishCriticalReason, publishIsCritical,
  pullRequestBody, pullRequestTitle, type PublishCommand,
} from "../_shared/codingPublish.ts";
import { parseCodingAmend, type CodingAmendBrief } from "../_shared/codingIteration.ts";
import { pullRequestCreatedOf } from "../_shared/createdEntities.ts";
import {
  runLoop, canonicalCalls, appendDecisionResults,
  type Block, type LoopState, type ToolCall, type ToolKind, type ToolResult, type FinishPayload, type Msg,
  type PendingApproval, type Verdict,
} from "../_shared/agentLoop.ts";
import {
  ensureQuestionTicket, loadQuestionTicket, loadQuestionTickets, markQuestionAnswered,
  questionShortForm, restingSummaryFor, settleRunBlockedByQuestions, ticketContextOf,
  standingAnswerMemory, validateAskInput, validateTicketAnswer, type QuestionTicketRow,
} from "../_shared/questionTickets.ts";
import { writeDurableMemory } from "../_shared/memoryTools.ts";
import { explainRunError, runErrorLine, SAME_CAUSE_QUIET_MS, toldOnce } from "../_shared/runErrorExplain.ts";
import {
  COMPENSATION_REASONS, compensationReportHasContent, compensationReportText,
  compensationSummaryOf, loadCompensationReport, mergeCompensationBatchOutcome,
  recordCompensationExecution, recordWriteCompensation,
  runCompensationPass, settleWriteCompensation, type CompensationPassOutcome,
  type CompensationReportData,
} from "../_shared/compensation.ts";
import {
  classifyCallFailure, classifySettledFailure, failureDetailOf, failurePolicySource,
  FAILURE_RETRYABLE_CLASSES, FAILURE_RETRY_BACKOFF_MS, POLICY_LAYER_LABEL, ESCALATE_TARGET_LABEL,
  narrowEntriesByExceptions, parseExceptionEntry,
  resolveFailurePolicy, sealFailureDetail,
  type CallFailureClass, type InstalledExceptionEntry, type ResolvedFailurePolicy,
} from "../_shared/failurePolicy.ts";
import { isFailureClass, type FailureClass } from "../_shared/definition.ts";
import { applyDecision, makeRememberApproval, restorePendingApproval, type SavedPending } from "./decision.ts";
import {
  externalizeTranscriptImages, hydrateTranscriptImages, supabaseImageStore,
  toolResultText, type ToolImage,
} from "../_shared/toolResultImages.ts";
import { fitToolResult, resultCapFor } from "../_shared/toolResultFit.ts";
import { buildCopilotTurn, foldCopilotContext, type CopilotContextLike, type CopilotTurn, type GeneratedFileSource } from "../_shared/copilotTurn.ts";
import type { ChatAnnounced } from "../_shared/chatContext.ts";
import type { ChatCallState } from "../_shared/chatRequest.ts";
import type { EngineFeatureSnapshot } from "../_shared/engineFeatures.ts";
import type { TurnMetaEntry } from "../_shared/replay.ts";
import { createRunRequestSnapshot, type RunRequestSnapshot } from "../_shared/runRequest.ts";
import { callRunModel } from "./engine/modelRequest.ts";
import { makeUsageRecorder } from "./engine/usage.ts";
import { COPILOT_AGENT_NAME, persistCopilotApproval, updateCopilotSessionMessages } from "../_shared/copilotAnchor.ts";
import {
  parseClayTone, REVISION_MARK, replyRevisionMessage, replyShapeGaps, revisedSinceLastMessage, spokenText,
} from "../_shared/clayVoice.ts";
import {
  copilotApprovalExpiresAt, resumedAssistantMessage, seedMessagesFromPanel, stoppedAssistantMessage, toolStepDetail, withApprovalDecision,
  type PanelMessage, type PanelToolEvent,
} from "../_shared/copilotSession.ts";
import { answerAllowed, childrenAllowed, claimFor, driverForRun, entryForBody, heartbeatEntryAllowed, messageAllowed } from "./dispatch.ts";
import { ASK_TOOL, FINISH_TOOL, PROPOSE_TOOL, draftKindOf, draftOpening, draftSystemPrompt, draftTools } from "./drafter.ts";
import {
  AI_DRAFTED_PRESET, DRAFT_OPEN_STATUSES, openDraftsForNames, reconcileDraft, unaccountedDrops, validateDraftCandidate,
  type DraftCandidate, type DraftDrop,
} from "../_shared/connectorDraft.ts";
import { applyCandidate, askDraft, loadDraft, transitionDraft, type DraftRow } from "../_shared/integrationDrafts.ts";
import { FINISH_PROMOTION_TOOL, PROMOTE_ASK_TOOL, PROPOSE_PACKAGE_TOOL, promotionKindOf, promotionOpening, promotionSystemPrompt, promotionTools } from "./promoter.ts";
import { cleanPromotionMaterial, promotionStructureHash, reconcilePromotionPackage, REHEARSAL_COST_CAP_USD, type PromotionPackage } from "../_shared/promotion.ts";
import {
  emptyRehearsalReport, readRehearsalReport, summarizeRehearsalReport, REHEARSAL_TASK_NOTICE,
  type RehearsalReport,
} from "../_shared/rehearsal.ts";
import {
  applyPromotionPackage, appendPromotionEvent, askPromotionDraft, draftPackageOf, loadPromotionDraft, transitionPromotionDraft,
  type PromotionDraftRow, type PromotionMaterialSource,
} from "../_shared/promotionDrafts.ts";
import { connectedConnectorNames, evaluatePromotionPackage, freezePromotionPackage, launchPromotionRehearsal, settlePromotionRehearsal } from "../_shared/promotionTest.ts";
import {
  DEFINITION_TEST_COLUMNS, launchDefinitionTest, parseFixture, parseTranscriptTest,
  previewDefinitionTestCapture, ReplayTransport,
  saveDefinitionTestCapture, settleDefinitionTest,
  type DefinitionTestRow, type TranscriptTestState,
} from "../_shared/definitionTests.ts";
import { draftRounds, materializeDraft, runDraftTestRound, summarizeRound } from "../_shared/draftTest.ts";
import { REGISTRY_URL, entriesOf } from "../_shared/connectorDirectory.ts";
import { draftDue } from "./draft.ts";
import {
  buildHeartbeatSnapshot, carryDigestFingerprints, digestTitleFor, fingerprintOf,
  HEARTBEAT_KIND_LABEL, type HeartbeatSignal,
} from "../_shared/heartbeatSnapshot.ts";
import { credentialAnomalySignals, type CredentialUseFact } from "../_shared/credentialAnomalies.ts";
import { calibrationCandidateSignals, type CalibrationCandidateFact } from "../_shared/verifierCalibration.ts";
import {
  CHAIN_POLICY, chainClaimMatches, chainDepthFor, chainDenyRefusal, chainFactFor, chainScopeMalformed, deriveChildScope, deriveScopeFromDefinition,
  childSpaceOf, loadDerivationIntegrations, parseChainScope, rootChainScope, strategyIdForObject, type ChainScope, type DerivationIntegration, type ObjectHome,
} from "../_shared/chainScope.ts";
import { chainClaimOf, mintChainJwt } from "../_shared/delegatedAuth.ts";
import { constraintDraftSignals, constraintOfferCandidate, constraintOfferText, definitionConstraintBlock, effectiveDefinitionText, strategyConstraintSection, type ActiveConstraintFact } from "../_shared/constraintDrafts.ts";
import { recordIntegrationAuthFailure, recordIntegrationUse } from "../_shared/credentialUseAudit.ts";
import { budgetMonthStart, loadRunBudget, USER_MONTHLY_BUDGET_USD } from "./budget.ts";
import { chatBudgetNote, chatBudgetStop, chatStartCost } from "./chatBudget.ts";
import { captureMemories, captureScopeOf, DISTILL_MODEL, landingWorthDistilling, loadTurnSteps, turnStepsSinceLastMessage, turnToolCount } from "./memoryCapture.ts";
import { loadMemoryContext, recordMemoryUses } from "../_shared/memoryDb.ts";
import { requestContent, type Attachment } from "../_shared/attachments.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export const MAX_TURNS_PER_SLICE = 14;
export const SLICE_MS = 110_000;          // stay well inside the platform's wall clock
export const MAX_CONTINUATIONS = 30;
/** The least time left in a slice for a model call to start (LoopLimits.minCallMs):
 *  a run's call is non-streaming with up to 16k output tokens; a chat's streams. */
export const RUN_CALL_RESERVE_MS = 45_000;
export const CHAT_CALL_RESERVE_MS = 30_000;
export const MAX_TOOLS = 120;
export const WEIGHT_LABEL = { light: "軽い", standard: "標準", heavy: "重い" } as const;
/** No single run may spend more than this, whatever the budget left. */
export const MAX_RUN_COST_USD = 5;
/** No single heartbeat wake may spend more than this: triage is a
 *  small judgement, and the cap plus the turn limit stop a wake from
 *  ever becoming the work it watches. */
export const MAX_HEARTBEAT_WAKE_COST_USD = 0.05;
export const HEARTBEAT_MAX_TURNS = 3;
/** A definition may raise a run's cap to its own budget, never past this. */
export const MAX_DEFINED_RUN_COST_USD = 50;
/** A run that has written no step for this long is stuck; its starter may resume it. */
const STALE_MS = 10 * 60_000;
const SESSION_PAUSE = "セッションの期限が切れたため一時停止しました。Element を開くと続きから再開します。";

export function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { ...corsHeaders, "content-type": "application/json" } });
}

export async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}


/** A paused turn resting on question tickets (B12): the approval
 *  pending's shape — the unanswered calls, the turn's other results —
 *  plus the ticket each call filed. The answers themselves live on
 *  the ticket rows; the transcript carries only the turn's shape. */
export type SavedQuestion = PendingApproval & { tickets: { callId: string; ticketId: string }[] };
/** A delegated-children rest (D4): the awaitRuns calls awaiting child run settlement. */
export type SavedChildren = PendingApproval & {
  waits: { callId: string; runIds: string[]; timeoutMinutes: number; backlog?: string[] }[];
  deadlineAt: string;
  wave: number;
  backlog?: string[];
};

export type Transcript = {
  messages: Msg[]; turns: number; nudges: number;
  /** Byte-stable JSON serialization of `messages` so PostgreSQL jsonb key
   *  reordering never alters wire bytes across slices (chat-wire-stable). */
  messagesJson?: string;
  /** Times the verifier sent a finish back. */
  revisions?: number;
  /** Model calls in a row the slice deadline cut off (LoopState.sliceAborts). */
  sliceAborts?: number;
  /** Turns the run may take in all; grows when its starter resumes it. */
  turnBudget?: number;
  /** The static system prompt frozen at the first slice (chat-prefix-freeze). */
  system?: string;
  /** SHA-256 fingerprint of the frozen system + tools prefix. */
  frozenAt?: string;
  /** Toolset schema version frozen at conversation start (CUX-00). */
  toolsetVersion?: number;
  /** Context-injection shape marker (2 = append-only <clay-memory> user block + role:'system' deltas). */
  contextShape?: number;
  /** Self-selected harness id read via readHarness during an unbound Element run (harness-index-in-context). */
  readHarnessId?: string | null;
  /** What per-turn dynamic context has already been announced via role:'system'. */
  announced?: ChatAnnounced;
  /** Per-conversation call state: required betas, 400-disabled features, lastMessageId. */
  call?: ChatCallState;
  /** Frozen request snapshot for non-chat drivers (run-request-freeze). */
  request?: RunRequestSnapshot;
  /** Per-run feature rollout snapshot (EVO-04: never flipped mid-run). */
  engine?: EngineFeatureSnapshot;
  /** Per-turn stop_reason, model, and persisted-messages hash for deterministic replay (EVO-06). */
  turnMeta?: TurnMetaEntry[];
  /** Previous response id for cache diagnostics across slices (run-tail-cache / EVO-09). */
  lastMessageId?: string | null;
  /** The tool definitions frozen at the first slice, so later slices send the same prefix. */
  // deno-lint-ignore no-explicit-any
  tools?: (RunToolDef | any)[];
  pending?: SavedPending;
  /** A question rest (B12): the ask_question calls awaiting a person's
   *  answer, rested in awaiting_input until the last of them lands. */
  question?: SavedQuestion;
  /** Delegated child runs being awaited (D4): rested in `awaiting_runs`. */
  children?: SavedChildren;
  /** Count of unattended child-wakeup waves since the last user message (D4; max 3). */
  wavesSinceMessage?: number;
  /** A chat run's kept view context: where its person was, last told. */
  context?: CopilotContextLike;
  /** A chat run's code execution container (Anthropic's sandbox): reused
   *  turn to turn so the files and state the Agent made stay where it left them. */
  container?: string;
  /** Anthropic Files API uploads attached to this run (attachmentId -> file_id),
   *  deleted only on terminal settle (completed/failed/cancelled), never on pause. */
  sandboxFiles?: Record<string, string>;
  /** Anthropic Files API file_ids uploaded for chat PDF attachments (chat-media-file-ids),
   *  cleaned up by the automations tick once the run is retired/ended. */
  files?: string[];
  /** A chat run's cost when its person's current message began, carried
   *  until the next message: the cap judges the message (chatBudget.ts). */
  messageStartCost?: number;
  /** A chat run's turn count when its person's current message began (chat-slice-deadline). */
  messageStartTurns?: number;
  /** Continuations consumed by the current chat message (reset on each new user message). */
  messageContinuations?: number;
  /** The immutable AI revision the chat turn in flight started under
   *  (ai_definitions). Pinned when the person's message lands, so a
   *  continuation, decision, question answer or delegated report is
   *  finished — and signed — by that AI, however the definition was
   *  edited or the conversation switched meanwhile. Absent on turns
   *  kept before AIs existed: those are never attributed by guess. */
  turnAiRevisionId?: string;
  /** A chat with several Agents: whose turn it is, and what waits (chatTeam.ts). */
  team?: ChatTeam;
  /** Child run ids whose settled status has already been announced to this chat (D6). */
  deliveredRuns?: string[];
  /** A heartbeat run's digest memory: what its wake told, so the next
   *  wake does not tell it again (dedup reads the last completed
   *  wake's, in _shared/heartbeatSnapshot.ts). */
  digest?: { at: string; fingerprints: string[] };
  /** A rehearsal run's report as it accumulates (reads executed,
   *  writes planned), sealed onto the draft when the run settles. */
  rehearsal?: RehearsalReport;
  /** The corrections this run's finishes were sent back with (B3),
   *  as they were issued — carried across slices so the terminal
   *  verdict record seals the run's whole correction history, not
   *  just the last slice's. */
  corrections?: CorrectionEnvelope[];
  /** The definition a rehearsal run is trying, carried here rather
   *  than in a definitions row: nothing is born before activation. */
  rehearsalDefinition?: { name: string; body: string };
  /** A plan run's accumulating plan (B8): every intended write with its
   *  exact arguments, recorded while the run walks the work. */
  planDraft?: PlanCall[];
  /** The plan this run sealed (a plan run) — the whole ordered sequence
   *  the person is asked to approve as ONE unit, bound by its hash. */
  plan?: RunPlan;
  /** The plan this run is applying (an apply run): the approved plan,
   *  copied over on approval; consumption is marked on it as covered
   *  calls execute. */
  approvedPlan?: RunPlan;
  /** The iteration brief this run was born with (coding PR4): the
   *  PR a dev_event routed to it, written by the tick router before
   *  the drive and carried across slices like an approved plan — it
   *  decides where the tree comes from (the PR's head) and where the
   *  patch goes (an added commit on the same branch). */
  codingAmend?: CodingAmendBrief;
  /** The run's total of engine retries (B13), accumulated across
   *  slices: the settle's failure record reports the run's own count,
   *  not one slice's. */
  failureRetries?: number;
  /** A definition-test run's fixture reference (B14): the test row
   *  whose fixture this run replays. The fixture body itself is NOT
   *  carried — the server loads the row when the run executes, so a
   *  fixture deleted mid-run ends the test honestly. */
  testFixture?: { testId: string; definitionId: string };
  /** A definition-test run's replay state as it accumulates (B14):
   *  the transport's consumed seqs and divergences, restored on a
   *  continuation so consumption survives slices; `escalation` is
   *  where the run's failure would have escalated, resolved but
   *  never delivered (§6.2). */
  test?: TranscriptTestState & { escalation?: string | null };
};
export type Run = {
  id: string; element_id: string; portfolio_id: string | null; ai_session_id: string | null; integration_draft_id: string | null; promotion_draft_id: string | null; worker_id: string | null; status: string;
  mode: string; prompt: string | null; reply_to: string | null; triggered_by: string | null;
  /** The one-line word the run last rested or ended on. */
  summary: string | null;
  /** A run trying a definition with its writes blocked (the rehearsal substrate). */
  rehearsal: boolean;
  /** A plan run (B8): writes recorded as a plan instead of executed. */
  plan_mode: boolean;
  transcript: Transcript | null; step_count: number; model: string | null;
  input_tokens: number; output_tokens: number; cost_usd: number; activity_space_id: string | null; created_at: string;
  /** The row's last change, kept by the agent_runs_touch trigger. */
  updated_at?: string | null;
  continuation_count: number; continuation_token: string | null;
  /** The approval mode this run started under, snapshotted by serve(); null until first driven. */
  approval_mode: string | null;
  /** The chain scope minted at this run's birth (B10): the row is the
   *  truth the gate enforces from; null/absent is an unscoped root.
   *  Read as unknown jsonb and parsed by chainScope.parseChainScope —
   *  a deploy ahead of the migration simply finds the key absent. */
  chain_scope?: unknown;
};

// IntegrationTool and ApprovalDisplay live in _shared/integrationTools.ts,
// with the manifest→tool planning, the approval facts and the executor every
// caller shares (clay and clayware-copilot alike).

/** An integration this run cannot use, told to the agent with the reason. */
export function downIntegration(name: string, reason: string): TaskContext["integrations"][number] {
  return { name, kind: "使えない", delegation: "", tools: 0, down: reason };
}

/** Preset display names (web/src/AIP/connectors/catalog.ts): a harness may name a connector by any of them. */
// Connector-name matching itself lives in _shared/integrationTools.ts
// (connectorMatches) — the assembly below and B10's scope derivation
// share the one rule, so what is offered and what a chain may touch
// are computed from the same names.

/** A Space's approval mode, read with the service role: policy comes from
 *  the Space's row, never from the request or the model. An unreadable or
 *  unknown value is "auto" — the mode that changes nothing. */
export async function loadSpaceApprovalMode(admin: SupabaseClient, spaceId: string): Promise<ApprovalMode> {
  const { data } = await admin.from("activity_spaces").select("approval_mode").eq("id", spaceId).maybeSingle();
  return approvalModeOf((data as { approval_mode?: unknown } | null)?.approval_mode);
}

/**
 * The JWT a chained run is driven with (B10): a fresh chain token
 * minted from the run's ROW scope for this one drive — slices
 * outlive the carriage's 300 seconds, so every hand-off (a child's
 * first drive, a slice's continuation) mints its own. A failed mint
 * (no signing key) does NOT fall back to driving unscoped: the
 * person's own JWT drives, the failure is said out loud, and the
 * row keeps enforcing the scope at the gate — carriage is
 * best-effort, enforcement is the row.
 */
export async function chainDriveJwt(userId: string, scope: ChainScope, runId: string, fallback: string): Promise<string> {
  try {
    return await mintChainJwt({ userId, scope, runId });
  } catch (e) {
    console.error("clay: chain JWT mint failed; driving with the person's session — the run's row still enforces its scope", errorMessage(e));
    return fallback;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const anthropicKey = Deno.env.get("ANTHROPIC_API_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) return json({ error: "server env not configured" }, 500);

  let body: {
    runId?: string; advance?: string; ping?: boolean; availableModels?: boolean; resume?: boolean; continue?: boolean; children?: boolean; token?: string; message?: string;
    /** Optional per-run model choice on first turn (chat-model-choice / CUX-10). */
    model?: string;
    /** Optional per-message effort toggle (chat-effort-toggle). */
    effort?: "low" | "medium" | "high";
    /** Optional 0-based person-message index to rewind to before appending message (chat-rewind). */
    rewindTo?: number;
    /** Optional explicit @mention / /harness references attached to the message (CUX-12 / CUX-13). */
    refs?: { kind?: string; id?: string; title?: string }[];
    decision?: { actionId?: string; approve?: boolean; inputHash?: string; note?: string; remember?: string[] };
    answer?: { ticketId?: string; option?: string; text?: string; keep?: boolean };
    context?: CopilotContextLike; attachments?: Attachment[];
    definitionTest?: {
      action?: string; runId?: string; testId?: string; name?: string;
      marks?: { seq: number; keys: string[] }[]; body?: string;
    };
  };
  try { body = await req.json(); } catch { return json({ error: "invalid JSON body" }, 400); }

  if (body.ping) {
    // Unauthenticated, so it says nothing about which external
    // providers this server has configured. allowed_models stays
    // the Claude per-run request list; the AI creator's registry
    // is the authenticated availableModels action below.
    return json({
      ok: !!anthropicKey, key_configured: !!anthropicKey, model_default: DEFAULT_AGENT_MODEL,
      allowed_models: Object.keys(AGENT_MODELS),
    });
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  const jwt = authHeader.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!jwt || jwt === anonKey) return json({ error: "sign-in required" }, 401);
  const runId = body.runId;
  if (!runId && !body.advance && !body.definitionTest && !body.availableModels) return json({ error: "runId is required" }, 400);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const userDb = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user } } = await userDb.auth.getUser(jwt);

  // The AI creator's picker: the registry gated on this server's
  // actual configuration (modelProviders.ts) — ids, labels, real
  // Chat features and list prices only, never a key or a base URL.
  // Behind a verified person, not on ping: which providers are
  // configured is this deployment's business.
  if (body.availableModels) {
    if (!user) return json({ error: "session expired or invalid" }, 401);
    return json({ available_models: availableModels((name) => Deno.env.get(name)) });
  }

  // A person closed an Element: under 'auto', what it unblocks starts, as
  // that person — the same step an AI's finished run takes.
  if (body.advance) {
    if (!user) return json({ error: "session expired or invalid" }, 401);
    const { data: el } = await userDb.from("elements").select("id, status").eq("id", body.advance).maybeSingle();
    if (!el) return json({ error: "element not found" }, 404);
    // Closing done accepts the work — and with it, the readings its latest
    // run held for this acceptance. That happens whatever the delegation;
    // a cancelled Element's numbers never land. It must not fail the close.
    if (el.status === "done") {
      await applyHeldReadings({ admin, userDb, user: { id: user.id } }, el.id)
        .catch((e) => console.error("clay: held readings failed", errorMessage(e)));
    }
    // Cancelled settles a prerequisite as much as done does.
    if (!["done", "cancelled"].includes(el.status ?? "") || (await elementDelegation(userDb, el.id)) !== "auto") return json({ started: [] });
    const { started } = await advanceFrom({ admin, userDb, user: { id: user.id, email: user.email ?? null }, jwt, supabaseUrl }, el.id);
    return json({ started });
  }
  // Definition tests (B14): a person's capture / launch / settle
  // actions. None of them drives the run they name — capture reads a
  // FINISHED run's record, launch creates a new run, settle closes a
  // finished test run out — so they stand beside advance, outside
  // the run-drive path and its starter-only rule: membership is the
  // shells' own check, through the caller's session (RLS).
  if (body.definitionTest) {
    if (!user) return json({ error: "session expired or invalid" }, 401);
    const dt = body.definitionTest;
    const startRun = async (id: string) => {
      await fetch(`${supabaseUrl}/functions/v1/clay`, {
        method: "POST",
        headers: { "content-type": "application/json", Authorization: `Bearer ${jwt}` },
        body: JSON.stringify({ runId: id }),
      }).catch(() => {});
    };
    if (dt.action === "capturePreview" && dt.runId) {
      return json(await previewDefinitionTestCapture(admin, userDb, dt.runId));
    }
    if (dt.action === "captureSave" && dt.runId) {
      const marks = new Map<number, string[]>();
      for (const m of dt.marks ?? []) {
        if (typeof m?.seq === "number" && Array.isArray(m.keys)) {
          marks.set(m.seq, m.keys.filter((k): k is string => typeof k === "string"));
        }
      }
      return json(await saveDefinitionTestCapture(admin, userDb, {
        runId: dt.runId, name: typeof dt.name === "string" ? dt.name : "", marks, userId: user.id,
      }));
    }
    if ((dt.action === "launch" || dt.action === "settle") && dt.testId) {
      const { data: t } = await userDb.from("definition_tests")
        .select(DEFINITION_TEST_COLUMNS).eq("id", dt.testId).maybeSingle();
      if (!t) return json({ ok: false, reason: "test_not_found" });
      // The catch-up settle (promotion's pattern): whoever drives a
      // test action first closes out its finished run, so the result
      // a person sees is never stale behind a tick.
      await settleDefinitionTest(admin, t as unknown as DefinitionTestRow).catch(() => {});
      if (dt.action === "settle") return json({ ok: true, settled: true });
      return json(await launchDefinitionTest({
        admin, userDb, userId: user.id, testId: dt.testId,
        bodyOverride: typeof dt.body === "string" ? dt.body : undefined, startRun,
      }));
    }
    return json({ error: "unknown definitionTest action" }, 400);
  }
  if (!runId) return json({ error: "runId is required" }, 400);
  if (!user) {
    // A slice whose session expired pauses the run — only with that slice's
    // own continuation token, so nobody else can pause someone's run.
    if (body.continue && body.token) {
      await admin.from("agent_runs").update({ status: "paused", error: SESSION_PAUSE, continuation_token: null })
        .eq("id", runId).eq("status", "running").eq("continuation_token", body.token);
    }
    return json({ error: "session expired or invalid" }, 401);
  }

  // The run is visible only through its Element (RLS answers that).
  const { data: visibleRun } = await userDb.from("agent_runs").select("id").eq("id", runId).maybeSingle();
  if (!visibleRun) return json({ error: "run not found" }, 404);
  const { data: runRow } = await admin.from("agent_runs").select("*").eq("id", runId).single();
  const run = runRow as Run;
  // Display ids are numbered per Space: lookups through this run's client
  // look in the run's Space first (a child run's Element is ELE_OBJ-005 in
  // its Space and possibly in others the person sees).
  scopeElementIdsToSpace(userDb, run.activity_space_id);
  // The agent acts as the person who started it; only they may drive it.
  if (run.triggered_by !== user.id) return json({ error: "この実行を動かせるのは、実行を始めた人だけです。" }, 403);

  // A drive that presents a chain claim (B10) must be carrying THIS
  // run's scope: the claim names the one run it may drive and must
  // equal the row's scope in canonical form. The claim is read
  // unverified and grants nothing — a forgery can only narrow or
  // refuse its bearer — the row below is the truth the gate
  // enforces from; a drive with no claim (the person's session, the
  // tick's revival) is judged by the row alone.
  const chainClaim = chainClaimOf(jwt);
  if (chainClaim && !chainClaimMatches(chainClaim, parseChainScope(run.chain_scope), runId)) {
    return json({ error: "提示された連鎖の範囲が、この実行の範囲と一致しません。" }, 403);
  }

  // A decision is checked before the run is touched: a stale or mismatched
  // decision is refused and the run keeps waiting for the right one. The
  // calls the decision is about live in the transcript: a parked batch
  // (pending) normally — or, for a plan run (B8), the sealed plan itself,
  // whose calls' hash must equal the approval unit's input_hash.
  if (body.decision) {
    const d = body.decision;
    const { data: action } = await admin.from("agent_actions").select("id, status, input_hash").eq("id", d.actionId ?? "").eq("run_id", runId).maybeSingle();
    const plan = readRunPlan(run.transcript?.plan);
    const decidedCalls = run.transcript?.pending?.calls ?? (plan ? plan.calls.map((p) => p.call) : undefined);
    if (!action || action.status !== "pending" || !decidedCalls) return json({ error: "この承認依頼はもう処理されています。" }, 409);
    // Bound to what is about to run, not only to what the row says.
    const runningHash = await sha256(canonicalCalls(decidedCalls));
    if (d.inputHash !== action.input_hash || runningHash !== action.input_hash) return json({ error: "承認の内容が提示したものと一致しません。画面を更新してやり直してください。" }, 409);
  }

  // The run's driver is its subject (dispatch.ts): an Element's work, a
  // Portfolio conversation, or a Copilot chat. A message may be posted to
  // either conversation; a work run takes its words from its Element.
  const driver = driverForRun(run);
  // A chat run whose conversation was deleted keeps its record but has
  // no turn left to continue; its approval lapses on the automations tick.
  if (driver === "chat" && !run.ai_session_id) return json({ error: "この会話は削除されています。承認は期限で自動的に取り消されます。" }, 409);
  const said = typeof body.message === "string" ? body.message.trim() : "";
  const entry = entryForBody(body);
  // A heartbeat takes no words and no decisions: it is driven by its
  // schedule's start, and by the tick's revival of a cut-off wake.
  if (driver === "heartbeat" && !heartbeatEntryAllowed(entry)) return json({ error: "ハートビートはスケジュールからのみ駆動されます。" }, 400);
  // An answer is checked before the run is touched, like a decision
  // (B12): it must name a ticket of THIS run that the run is actually
  // resting on, still standing open inside its window, and the answer
  // must be one the ticket can take — a choice it offered, or the
  // person's own words. What the driver delivers is the validated
  // answer, never the raw request.
  let validatedAnswer: { ticketId: string; answer: string; keep: boolean } | null = null;
  if (entry === "answer") {
    if (!answerAllowed(driver)) return json({ error: "この実行は質問への回答を受け付けません。" }, 400);
    const ticketId = typeof body.answer?.ticketId === "string" ? body.answer.ticketId : "";
    const ticket = ticketId ? await loadQuestionTicket(admin, ticketId) : null;
    if (!ticket || ticket.run_id !== runId) return json({ error: "その質問は見つかりませんでした。" }, 404);
    if (ticket.status === "answered") return json({ error: "その質問にはすでに回答があります。" }, 409);
    if (ticket.status !== "open" || new Date(ticket.expires_at).getTime() <= Date.now()) {
      return json({ error: "その質問は期限を過ぎたため、回答は受け付けられません。" }, 409);
    }
    const resting = (run.transcript?.question?.tickets ?? []).some((t) => t.ticketId === ticket.id);
    if (!resting) return json({ error: "その質問は、この実行の現在の待ちには含まれていません。" }, 409);
    const v = validateTicketAnswer(ticket, { option: body.answer?.option, text: body.answer?.text });
    if ("error" in v) return json({ error: v.error }, 400);
    // keep: the person may hold a standing answer to this one run
    // (the Inbox's "use this answer from now on", on by default).
    validatedAnswer = { ticketId: ticket.id, answer: v.answer, keep: body.answer?.keep !== false };
  }
  if (entry === "children" && !childrenAllowed(driver)) {
    return json({ error: "この実行は子タスク完了による再開を受け付けません。" }, 400);
  }
  if (entry === "message") {
    if (!messageAllowed(driver)) return json({ error: "この実行は会話ではありません。" }, 400);
    // A message of files alone is still a message: its words are the
    // fallback the attachment blocks carry.
    if (!said && !(Array.isArray(body.attachments) && body.attachments.length > 0)) return json({ error: "message が空です。" }, 400);
    if (said.length > 20_000) return json({ error: "message は 20000 文字までです。" }, 400);
  } else if (driver === "converse" && entry !== "continue") return json({ error: "会話には message を送ってください。" }, 400);

  // Claim the run atomically for the transition this request makes; the
  // statuses each entry may claim from are the dispatch table's.
  let claim = admin.from("agent_runs").update({ status: "running", error: null, continuation_token: null }).eq("id", runId);
  if (entry === "message") {
    if (run.status === "running") return json({ error: "応答中です。返事を待ってから送ってください。" }, 409);
    claim = admin.from("agent_runs").update({ status: "running", error: null, continuation_token: null, started_at: run.status === "queued" ? new Date().toISOString() : undefined })
      .eq("id", runId).in("status", [...claimFor("message").from]);
  } else if (entry === "decision") claim = claim.eq("status", claimFor("decision").from[0]);
  else if (entry === "answer") claim = claim.eq("status", claimFor("answer").from[0]);
  else if (entry === "children") claim = claim.eq("status", claimFor("children").from[0]);
  else if (entry === "continue") claim = claim.eq("status", claimFor("continue").from[0]).eq("continuation_token", body.token ?? "\u0000");
  else if (entry === "resume") {
    if (run.status === "running") {
      // A stuck run (the platform cut a slice off) may be resumed by its starter.
      // Silent by its steps AND its row (lastSignOfLife): a message's
      // claim makes a conversation running before its turn writes a step.
      const { data: last } = await admin.from("agent_run_steps").select("created_at").eq("run_id", runId).order("idx", { ascending: false }).limit(1).maybeSingle();
      if (!quietFor(Date.now(), last?.created_at, run.updated_at, STALE_MS)) return json({ error: "実行中です。" }, 409);
      claim = claim.eq("status", "running").eq("step_count", run.step_count);
      // Nothing may have touched the row since it was read as silent.
      if (run.updated_at) claim = claim.eq("updated_at", run.updated_at);
    } else claim = claim.eq("status", claimFor("resume").from[0]);
  } else claim = admin.from("agent_runs").update({ status: "running", error: null, started_at: new Date().toISOString() }).eq("id", runId).eq("status", claimFor("start").from[0]);
  const { data: claimed } = await claim.select("id").maybeSingle();
  if (!claimed) return json({ error: `この実行は今その操作を受け付けません（${run.status}）。` }, 409);

  // The mechanical log opens here (P-22): once per run, however many
  // slices go on to drive it — the helper checks the record itself.
  await recordRunStarted(admin, run, entry);

  // The Agent works only in a Space whose plan has it — every kind of run
  // stops here, before any model is called. A run outside any Space goes by
  // the Spaces its starter belongs to.
  if (!(await clayAllowed(run.activity_space_id ? admin : userDb, run.activity_space_id))) {
    await failRun(admin, run, PLAN_REFUSAL_JA);
    return json(PLAN_REFUSAL, 403);
  }

  // The run's approval mode: the snapshot it started under wins — a mode
  // changed mid-run reaches the next run, not into this one, and never
  // retroactively approves what already waits. A run first driven now
  // takes its Space's current mode and keeps it; a personal run (no
  // Space) is fixed to "auto". Stamped before the driver runs, so the
  // record says under which policy the work happened.
  let approvalMode = approvalModeOf(run.approval_mode);
  if (run.approval_mode == null) {
    if (run.activity_space_id) approvalMode = await loadSpaceApprovalMode(admin, run.activity_space_id);
    run.approval_mode = approvalMode;
    await admin.from("agent_runs").update({ approval_mode: approvalMode }).eq("id", run.id);
  }

  const args: ExecArgs = { req, run, user: { id: user.id, email: user.email ?? null }, jwt, admin, userDb, anthropicKey: anthropicKey ?? null, body, supabaseUrl, approvalMode, answer: validatedAnswer };
  const work = (driver === "converse" ? converse(args, said) : driver === "chat" ? chat(args, said) : driver === "draft" ? draft(args, said) : driver === "promote" ? promote(args, said) : driver === "heartbeat" ? heartbeat(args) : execute(args))
    .catch(async (e) => {
      console.error("clay error", e);
      await pauseOnError(admin, run, e instanceof Error && e.stack ? `${errorMessage(e)}\n${e.stack.slice(0, 1500)}` : errorMessage(e));
    });
  // Answer now; the run continues in the background.
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(work); else await work;
  return json({ status: "running" }, 202);
});


/** A GitHub integration: the preset, or a custom connection to GitHub's MCP server or API. */
export function isGithubRow(row: IntegrationRow): boolean {
  return row.preset === "github" || /^https:\/\/(api\.)?github(copilot)?\.com\//.test(row.endpoint);
}


/** Starts a promotion drafting run a conversation just created. The
 *  start_promotion tool makes the records (it runs on the catalog's
 *  context, which holds no JWT); starting is the driver's act, with the
 *  starter's own JWT, like every run start. Fire-and-forget: a run
 *  left queued can be started from the draft's screen. */
export function startPromotionRunFromTool(a: ExecArgs, data: unknown): void {
  const runId = (data as { promotionRunId?: unknown } | null)?.promotionRunId;
  if (typeof runId !== "string" || !runId) return;
  void fetch(`${a.supabaseUrl}/functions/v1/clay`, {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: `Bearer ${a.jwt}` },
    body: JSON.stringify({ runId }),
  }).catch(() => {});
}


export interface ExecArgs {
  req: Request; run: Run; user: { id: string; email: string | null }; jwt: string;
  admin: SupabaseClient; userDb: SupabaseClient; anthropicKey: string | null; supabaseUrl: string;
  /** The run's approval mode (its snapshot; serve() resolved it). The
   *  drivers compose it over every verdict — policy read server-side,
   *  never a model's choice, and no tool exists that could change it. */
  approvalMode: ApprovalMode;
  body: {
    continue?: boolean; resume?: boolean; children?: boolean; token?: string; message?: string;
    decision?: { actionId?: string; approve?: boolean; inputHash?: string; note?: string; remember?: string[] };
    /** A chat message's view context and files (the panel's send). */
    context?: CopilotContextLike; attachments?: Attachment[];
    /** Chat options (Wave 4.3/4.4: chat-model-choice, chat-effort-toggle, chat-rewind, CUX-12/13 refs). */
    model?: string; effort?: "low" | "medium" | "high"; rewindTo?: number;
    refs?: { kind?: string; id?: string; title?: string }[];
  };
  /** A question ticket's answer, validated by serve() before the run
   *  was claimed (the ticket is this run's, still open, and the answer
   *  is one the ticket can take): the exact words the driver delivers
   *  as the ask_question call's tool result. Null for every other entry. */
  answer: { ticketId: string; answer: string; keep: boolean } | null;
}

/**
 * A conversation on a Portfolio (conversation.ts): the person's message is
 * added to the run's transcript and the same loop answers it, with the
 * Portfolio's tools. A plain answer is the agent's reply: the run waits for
 * the person's next message ('awaiting_input'). Budget, slices and
 * cancellation work as for an Element's run; nothing here needs approval,
 * since the conversation writes only the Portfolio's own record.
 */
async function converse(a: ExecArgs, said: string): Promise<void> {
  stepBase.delete(a.run.id);
  stepNext.delete(a.run.id);
  const { run, admin, userDb, user } = a;
  const strategyId = run.portfolio_id!;

  const config = resolveAgentConfig(null, null, run.transcript?.messages?.length ? run.model : null);
  const { agentName, model } = config;
  if (!a.anthropicKey) { await failRun(admin, run, "ANTHROPIC_API_KEY が設定されていません。"); return; }
  const modelClient = new Anthropic({ apiKey: a.anthropicKey });
  await admin.from("agent_runs").update({ model }).eq("id", run.id);
  const actor: BoardActor = { agent: `${agentName}（AI）`, userId: user.id };

  // ── Budget (as for an Element's run; budget.ts holds the one formula) ──
  const { budget, spentBefore } = await loadRunBudget(admin, run, user.id);
  const { usage, recordUsage } = makeUsageRecorder({ admin, run, defaultModel: model, defaultPrice: config.price });

  const imageStore = supabaseImageStore(admin);
  const imageScope = run.activity_space_id ?? run.triggered_by ?? run.id;
  // ── State: the conversation so far, and the person's new message ────────
  const tools: RunToolDef[] = run.transcript?.tools?.length ? run.transcript.tools : conversationTools();
  let state: LoopState;
  if (run.transcript?.messages?.length) {
    const hydrated = await hydrateTranscriptImages(run.transcript.messages, imageStore);
    state = { messages: hydrated, turns: run.transcript.turns ?? 0, nudges: 0, revisions: 0 };
    if (said) state.messages.push({ role: "user", content: said });
  } else {
    const ctx = await loadConversationContext(userDb, run, strategyId, user.id);
    // Memory (PR3): what past work taught, relevant to this Portfolio
    // and what was just said — the opening carries it, and the bodies
    // count as uses. Funnelled through loadMemoryContext, as at every
    // entry, so retrieval switches off in one place.
    const mem = await loadMemoryContext(userDb, {
      query: [ctx.strategy.name, said].join(" "),
      spaceId: run.activity_space_id, elementId: null, includePersonal: false,
    }, admin).catch(() => null);
    if (mem) {
      ctx.memories = mem.text;
      await noteMemoryUse(admin, run.id, mem.usedIds);
    }
    // B6: the constraint offer, once per draft (the promotion
    // pattern): an awaiting-review draft in this Space that has
    // never been offered rides the opening as a possibility the
    // agent may raise once — the stamp is claimed first, so two
    // conversations cannot both offer it.
    if (run.activity_space_id) {
      const offer = await constraintOfferForConversation(userDb, admin, run.activity_space_id).catch(() => null);
      if (offer) ctx.offer = offer;
    }
    state = { messages: [{ role: "user", content: conversationOpening(ctx, said) }], turns: 0, nudges: 0 };
    await addStep(admin, run.id, "status", "会話を開始", `${agentName} / ${config.modelLabel}`);
  }
  // Each message gets its own allowance of turns.
  const turnBudget = state.turns + config.maxTotalTurns;
  if (said) await addStep(admin, run.id, "message", said.split("\n")[0].slice(0, 200), said);

  let requestSnapshot: RunRequestSnapshot | undefined = run.transcript?.request;
  let lastMessageId: string | null = run.transcript?.lastMessageId ?? null;
  const saveTranscript = async () => {
    const persisted = await externalizeTranscriptImages(state.messages, imageStore, imageScope);
    const transcript: Transcript = {
      messages: persisted, turns: state.turns, nudges: 0, revisions: 0, turnBudget, tools,
      ...(requestSnapshot ? { request: requestSnapshot } : {}),
      ...(lastMessageId ? { lastMessageId } : {}),
    };
    const clean = JSON.parse(JSON.stringify(transcript).replace(/\\u0000/g, ""));
    const { error } = await admin.from("agent_runs").update({ transcript: clean }).eq("id", run.id);
    if (error) throw new Error(`経過を保存できませんでした: ${error.message}`);
  };
  await saveTranscript();

  // This turn's substantive tool work — the landing capture's
  // threshold (memoryCapture.landingWorthDistilling) counts it.
  let toolCallsThisTurn = 0;
  const executeCall = async (call: ToolCall): Promise<{ content: string; is_error?: boolean; images?: ToolImage[] }> => {
    if (call.name === PLANNER_TOOL.name) {
      const guidance = String(call.input.guidance ?? "").trim().slice(0, 4000);
      await addStep(admin, run.id, "plan_request", "計画を Planner に渡す準備をしました", guidance || null);
      return { content: "会話に「計画を作る」カードを出しました。人が押すと Execution タブで Planner が下書きを作ります。下書きは人が確かめて採用します。ここで計画の中身を作らないでください。" };
    }
    // The two proposals follow the hand-over's pattern: the step carries
    // the proposal (titles snapshotted, so the card reads even if the work
    // changes), a card is shown, the person presses, the web acts. The
    // conversation itself starts nothing and answers nothing.
    if (call.name === START_TOOL.name) {
      const ids = Array.isArray(call.input.elementIds)
        ? call.input.elementIds.filter((v): v is string => typeof v === "string")
        : [];
      const { data: els } = ids.length
        ? await userDb.from("elements").select("id, title").in("id", ids)
        : { data: [] as { id: string; title: string }[] };
      const titles = new Map(((els ?? []) as { id: string; title: string }[]).map((e) => [e.id, e.title]));
      const kept = ids.filter((id) => titles.has(id));
      if (!kept.length) return { content: "開始を提案できる Element が見つかりませんでした。getInitiativeExecution で id を確かめてください。", is_error: true };
      const detail = JSON.stringify({ elementIds: kept, titles: kept.map((id) => titles.get(id)) });
      await addStep(admin, run.id, "start_request", "実行の開始を提案しました", detail);
      return { content: "会話に「実行を開始する」カードを出しました。人が押すと Web が開始します。開始したとは言わないでください。" };
    }
    // The connection proposal follows the same pattern: the step carries
    // the ask (which connectors, and what work waits on them), a card is
    // shown, and connecting itself is the person's act in the dialog the
    // card opens. The judgement itself is shared with the Copilot panel
    // driver (_shared/connectProposal.ts): names that are already
    // connected — or whose latest test failed, a reauth — are resolved
    // there; the card re-reads the live state anyway, so a stale ask
    // cannot survive.
    if (call.name === CONNECT_TOOL.name) {
      const r = await resolveConnectionProposal(userDb, run.activity_space_id, call.input);
      if (r.kind === "invalid") return { content: r.error, is_error: true };
      // Credential capture (secure-login PR2) rides the same event:
      // the creators judge the Space's rows from server-side facts —
      // a named token connection with an empty or refused slot gets a
      // capture request and its card, in this conversation too. The
      // model named connectors; it cannot name a destination or a
      // credential. Creation never fails the proposal.
      const credWaitingFor = r.kind === "proposed"
        ? r.waitingFor
        : (typeof call.input?.waitingFor === "string" ? call.input.waitingFor.trim().slice(0, 300) : "");
      let credMade: Awaited<ReturnType<typeof createCredentialRequestsForNames>> = [];
      if (run.activity_space_id && credWaitingFor) {
        credMade = await createCredentialRequestsForNames(admin, {
          spaceId: run.activity_space_id, userId: user.id,
          names: r.kind === "proposed" ? r.names : r.asked, waitingFor: credWaitingFor,
        }).catch(() => []);
        for (const m of credMade) {
          await addStep(admin, run.id, CREDENTIAL_REQUEST_STEP, credentialRequestTitle(m.row.name), credentialStepDetail(m.request, m.row.name));
          if (m.created) {
            await notifyCredentialRequestOwners(admin, {
              spaceId: run.activity_space_id, requesterId: user.id, label: m.row.name, waitingFor: credWaitingFor,
            }).catch(() => 0);
          }
        }
      }
      if (r.kind === "already") {
        return {
          content: credMade.length
            ? `${r.asked.join("、")} は接続されていますが、認証情報が入っていない（または拒否された）ため、会話に入力のカードを出しました。入力されたとは言わないでください。`
            : `${r.asked.join("、")} はすでに接続されています。接続の提案は要りません。`,
        };
      }
      const detail = JSON.stringify({ names: r.names, waitingFor: r.waitingFor });
      await addStep(admin, run.id, "connection_request", "接続を提案しました", detail);
      return { content: CONNECTION_PROPOSED_REPLY };
    }
    if (call.name === ANSWER_TOOL.name) {
      const runId = String(call.input.runId ?? "");
      const elementId = String(call.input.elementId ?? "");
      const text = String(call.input.text ?? "").trim();
      if (!runId || !elementId || !text) return { content: "runId / elementId / text が要ります。", is_error: true };
      const [{ data: target }, { data: el }] = await Promise.all([
        userDb.from("agent_runs").select("id, summary").eq("id", runId).maybeSingle(),
        userDb.from("elements").select("id, title").eq("id", elementId).maybeSingle(),
      ]);
      if (!target || !el) return { content: "答えを待つ実行が見つかりませんでした。getInitiativeExecution で確かめてください。", is_error: true };
      const detail = JSON.stringify({ runId, elementId, elementTitle: el.title, text, question: target.summary ?? null });
      await addStep(admin, run.id, "answer_request", "実行への答えを提案しました", detail);
      return { content: "会話に「答えを送る」カードを出しました。人が押すと Web がその言葉を実行へ送ります。送ったとは言わないでください。" };
    }
    toolCallsThisTurn += 1;
    const r = await runCatalogTool(userDb, call.name, call.input, actor, { entry: "conversation", spaceId: run.activity_space_id ?? null });
    const writes = (catalogTool(call.name)?.effect ?? "read") !== "read";
    // The page draws the conversation from these steps: what was done, about what, and whether it failed.
    await addStep(admin, run.id, !r.ok ? "error" : writes ? "write" : "action", `Clayware: ${call.name}`, r.ok ? conversationStepDetail(call.input) : r.error);
    // A recall's bodies count as uses of those memories (PR3).
    if (call.name === "recall_memory" && r.ok) await noteMemoryUse(admin, run.id, usedIdsOf(r.data));
    // A promotion the person just asked for starts drafting now (PR5).
    if (call.name === "start_promotion" && r.ok) startPromotionRunFromTool(a, r.data);
    return r.ok ? { content: fitToolResult(r.data, resultCapFor("conversation")), ...(r.images?.length ? { images: r.images } : {}) } : { content: r.error, is_error: true };
  };

  const cache = { cache_control: { type: "ephemeral" as const } };
  const index = catalogIndex(tools);
  const toolParams = toolParamsFor(tools, cache, false);
  const serverTools = [...webTools(model), ...(needsToolSearch(tools) ? [TOOL_SEARCH] : [])];
  requestSnapshot = requestSnapshot ?? createRunRequestSnapshot({
    model,
    systemText: [conversationSystemPrompt(agentName), index].filter(Boolean).join("\n\n"),
    serverTools,
    effort: "low",
    enableContextEditing: false,
    envFeatures: Deno.env.get("CLAY_RUN_FEATURES"),
  });
  const deadline = Date.now() + SLICE_MS;
  // The same slice bound as execute(): a hung call aborts at the deadline
  // and the run pauses, resumable, instead of dying with the invocation.
  const sliceSignal = () => AbortSignal.timeout(Math.max(deadline - Date.now(), 1));

  const outcome = await runLoop(state, {
    events: makeRunEventSink(admin, run, (name) => catalogTool(name)?.input_schema),
    argumentsProblem: toolArgsGate(tools, (name) => (isCatalogTool(name) ? "full" : "missing")),
    callModel: async (messages) => {
      const { turn, raw: res, snapshot: nextSnap } = await callRunModel({
        client: modelClient,
        model,
        snapshot: requestSnapshot!,
        toolParams,
        messages,
        signal: sliceSignal(),
        lastMessageId,
        includeDiagnostics: true,
        onBaselineFallback: async (fallback, reason) => {
          requestSnapshot = fallback;
          await addStep(admin, run.id, "status", "拡張した呼び出しが断られたため、基本の呼び出しで続けます", reason);
        },
        onToolJsonRetry: async () => {
          await addStep(admin, run.id, "status", "道具呼び出しの形式が崩れたため、引数を短くして自動でやり直します");
        },
        onResponseIds: ({ messageId }) => { if (messageId) lastMessageId = messageId; },
      });
      requestSnapshot = nextSnap;
      // Words said on the way, before the tools they lead into, are part of the conversation.
      const blocks = (res.content ?? []) as { type: string; text?: string }[];
      const words = replyTextOf(blocks);
      if (words && blocks.some((b) => b.type === "tool_use")) await addStep(admin, run.id, "reply", words.split("\n")[0].slice(0, 200), words);
      for (const line of webSteps(res.content ?? [])) await addStep(admin, run.id, "action", line);
      return turn;
    },
    kindOf: conversationKindOf,
    needsApproval: () => false,
    execute: (call) => executeCall(call),
    onUsage: recordUsage,
    onSliceAbort: ({ sliceAborts, gaveUp }) => {
      void recordRunEvent(admin, {
        runId: run.id, spaceId: run.activity_space_id, kind: "failure",
        errorClass: "timeout", payload: { phase: "slice_abort", attempt: sliceAborts, gave_up: gaveUp },
      });
    },
    afterTurn: () => saveTranscript(),
    // The conversation calls Anthropic, which takes pictures.
    acceptsImages: true,
    budgetExceeded: () => spentBefore + usage.cost >= budget || usage.cost >= MAX_RUN_COST_USD,
    cancelled: async () => {
      const { data } = await admin.from("agent_runs").select("status").eq("id", run.id).maybeSingle();
      return data?.status === "cancelled";
    },
  }, { maxTurnsThisCall: MAX_TURNS_PER_SLICE, maxTotalTurns: turnBudget, deadline, minCallMs: CHAT_CALL_RESERVE_MS });

  await saveTranscript();
  const wait = async (summary: string, error: string | null = null, status = "awaiting_input") => {
    await admin.from("agent_runs").update({ status, summary: summary.slice(0, 300), error, continuation_token: null })
      .eq("id", run.id).eq("status", "running");
  };
  switch (outcome.kind) {
    case "children":
    case "deferred":
      await failRun(admin, run, "このドライバでは子タスク待機・繰越を使えません。");
      return;
    case "finished": {
      await addStep(admin, run.id, "reply", outcome.finish.summary, outcome.finish.message);
      // Memory (memory-capture-repair): distill synchronously before wait() using Haiku 5.5.
      const turnSteps = await loadTurnSteps(admin, run.id);
      const turnTools = turnToolCount(turnSteps);
      const { data: strategy } = await userDb.from("portfolios").select("name").eq("id", strategyId).maybeSingle();
      await captureMemories({
        admin, userId: user.id,
        scope: captureScopeOf(run.activity_space_id), spaceId: run.activity_space_id,
        material: {
          finishSummary: outcome.finish.summary, finishMessage: outcome.finish.message,
          stepTitles: turnStepsSinceLastMessage(turnSteps).map((s) => s.title),
          verdictGaps: [], integrationNames: [],
          subjectTitle: strategy?.name ?? null, subjectDescription: null, personSaid: said || null,
        },
        call: { client: modelClient, model: DISTILL_MODEL, recordUsage },
        budgetOk: spentBefore + usage.cost < budget && usage.cost < MAX_RUN_COST_USD,
        thresholdOk: landingWorthDistilling(turnTools),
        sourceRunId: run.id, sourceSessionId: null,
        links: { strategyId },
        noteKept: async (titles) => { await addStep(admin, run.id, "memory", `記憶に残しました: ${titles.join("、")}`); },
      });
      await wait(outcome.finish.summary);
      return;
    }
    case "yield": {
      // The answer is still being worked out: the next slice carries on.
      const token = crypto.randomUUID();
      const { data: armed } = await admin.from("agent_runs").update({ continuation_token: token, continuation_count: run.continuation_count + 1 })
        .eq("id", run.id).eq("status", "running").select("id").maybeSingle();
      if (!armed) return;
      await fetch(`${a.supabaseUrl}/functions/v1/clay`, {
        method: "POST",
        headers: { "content-type": "application/json", Authorization: `Bearer ${a.jwt}` },
        body: JSON.stringify({ runId: run.id, continue: true, token }),
      }).catch(async (e) => wait("続きを開始できませんでした", errorMessage(e), "paused"));
      return;
    }
    case "approval":
      // Nothing in a conversation asks for approval; answer it as refused.
      await wait("承認が要る操作は会話ではできません", "承認が要る操作は会話ではできません", "paused");
      return;
    case "limit":
      await wait("この発言への作業が上限に達しました。続けるには、もう一度話しかけてください。");
      return;
    case "budget": {
      const why = usage.cost >= MAX_RUN_COST_USD
        ? `この会話の上限（$${MAX_RUN_COST_USD}）に達しました。新しい会話を始めてください。`
        : run.activity_space_id ? "この Space の今月の AI 予算の上限に達しました。" : "今月の AI 予算（個人）の上限に達しました。";
      await wait("予算の上限に達しました", why, "paused");
      await addStep(admin, run.id, "error", "予算の上限に達しました", why);
      return;
    }
    case "cancelled":
      await addStep(admin, run.id, "status", "停止しました");
      return;
    case "refusal":
      await wait("モデルがこの依頼を断りました", outcome.detail.slice(0, 300));
      return;
  }
}

// ── Drivers (extracted 2026-12-03, ATHP-022 Stage 1) ──
// The draft / promote / heartbeat / chat drivers live in
// ./engine/drivers/ and import the shared plumbing from this file.
import { draft } from "./engine/drivers/draft.ts";
import { promote } from "./engine/drivers/promote.ts";
import { heartbeat } from "./engine/drivers/heartbeat.ts";
import { chat, conversationStepDetail, loadConversationContext } from "./engine/drivers/chat.ts";
import { execute } from "./engine/execute.ts";
// ドライバ群（engine/drivers/）は index.ts 経由で execute を引くため再輸出する。
export { execute };


/** One measure of a Portfolio an Element serves, as the readings gate and
 *  the task context need it. */
export interface BoundMeasureInfo extends BoundMeasure {
  strategyName: string;
  unit: string | null;
  direction: string | null;
  targetValue: number | null;
  actualValue: number | null;
}


const OPEN_RUN = [...OPEN_RUN_STATUSES];

/**
 * B8: a person's decision on a sealed plan. serve() has already verified
 * the decision against the plan's hash; the run was claimed from
 * awaiting_approval into running for this drive.
 *
 * Rejection ends the matter: the action is marked rejected, the run
 * failed with the reason, and the plan itself stays on the record (the
 * action row and the transcript) — nothing in it runs, ever.
 *
 * Approval starts the apply run: a fresh run on the same Element, as the
 * approver, carrying the approved plan in its transcript. The plan
 * action names the apply run in its result, so the audit reads
 * plan -> decision -> apply run in one hop. If the apply run cannot be
 * created, the approval is NOT settled — the plan goes back to waiting
 * and the failure is on the trace, rather than an approval whose apply
 * silently never happened. If the hand-off fetch fails after creation,
 * the apply run stays queued for its starter to drive (an approved plan
 * is never cancelled by a transport failure).
 */
export async function decidePlan(a: ExecArgs): Promise<void> {
  const { run, admin, userDb, user } = a;
  const decision = a.body.decision!;
  const plan = readRunPlan(run.transcript?.plan);
  const { data: action } = await admin.from("agent_actions").select("id, status, summary").eq("id", decision.actionId ?? "").eq("run_id", run.id).maybeSingle();
  if (!plan || !action || action.status !== "pending") return; // settled meanwhile; serve() refused mismatches
  const summary = typeof action.summary === "string" ? action.summary : "計画";
  const note = decision.note?.trim() ? decision.note.trim() : null;

  if (!decision.approve) {
    await admin.from("agent_actions").update({
      status: "rejected", decided_by: user.id, decided_at: new Date().toISOString(), decision_note: note,
    }).eq("id", action.id);
    await addStep(admin, run.id, "approval", "計画が却下されました", note);
    await admin.from("element_comments").insert({
      element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: "Agent",
      content: `**計画が却下されました** — ${summary}${note ? `\n\n${note}` : ""}`,
    });
    // The plan run ends failed: the work was not done and the Element does
    // not move. finishRun is deliberately not used — it moves Elements.
    await admin.from("agent_runs").update({
      status: "failed", error: `計画が却下されました${note ? `: ${note}` : ""}`, summary: "計画が却下されました",
      finished_at: new Date().toISOString(), continuation_token: null,
    }).eq("id", run.id).eq("status", "running");
    if (run.triggered_by) {
      await admin.from("notifications").insert({
        recipient_id: run.triggered_by, actor_name: "Agent", kind: "status_change", element_id: run.element_id,
        title: "計画が却下されました", body: summary,
      }).then(() => {}, () => {});
    }
    return;
  }

  // B10: an apply run inherits its plan run's scope verbatim — plan
  // and apply are ONE chain link, the pair consuming no depth; the
  // copy differs from the original only in whose child it is. An
  // unscoped plan run's apply run is unscoped and starts as today.
  const planScope = parseChainScope(run.chain_scope);
  let applyScope: ChainScope | null = planScope ? { ...planScope, parentRunId: run.id } : null;
  let inserted = await (applyScope ? admin : userDb).from("agent_runs").insert({
    element_id: run.element_id, worker_id: run.worker_id,
    triggered_from: "plan", triggered_by: user.id, status: "queued", mode: run.mode,
    prompt: run.prompt,
    ...(applyScope ? { id: crypto.randomUUID(), chain_scope: applyScope } : {}),
  }).select("id").single();
  if ((inserted.error || !inserted.data) && applyScope) {
    // A database whose chain_scope column has not landed yet (the
    // production catch-up is still behind): the apply run starts
    // unscoped — pre-B10 behaviour — rather than not starting at all.
    console.error("clay: apply run scope insert failed; starting unscoped", inserted.error?.message);
    applyScope = null;
    inserted = await userDb.from("agent_runs").insert({
      element_id: run.element_id, worker_id: run.worker_id,
      triggered_from: "plan", triggered_by: user.id, status: "queued", mode: run.mode,
      prompt: run.prompt,
    }).select("id").single();
  }
  const { data: next, error } = inserted;
  if (error || !next) {
    await addStep(admin, run.id, "error", "適用 run を開始できませんでした", error?.message ?? null);
    await admin.from("agent_runs").update({ status: "awaiting_approval" }).eq("id", run.id).eq("status", "running");
    return;
  }
  const applyRunId = (next as { id: string }).id;
  // The approved plan rides the apply run's transcript from its first
  // drive — written before the run is handed over, so the run can never
  // start without its coverage record in place.
  await admin.from("agent_runs").update({
    transcript: { messages: [], turns: 0, nudges: 0, approvedPlan: { ...plan, actionId: action.id as string } },
  }).eq("id", applyRunId);
  await admin.from("agent_actions").update({
    status: "approved", decided_by: user.id, decided_at: new Date().toISOString(), decision_note: note,
    result: { apply_run_id: applyRunId },
  }).eq("id", action.id);
  await addStep(admin, run.id, "approval", "計画が承認されました — 適用を開始します", summary);
  await admin.from("agent_runs").update({
    status: "completed", summary: "計画が承認され、適用を開始しました",
    result: `${summary}（承認済み — 適用 run が計画の書き込みを実行します）`,
    finished_at: new Date().toISOString(), continuation_token: null,
  }).eq("id", run.id).eq("status", "running");
  await admin.from("element_comments").insert({
    element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: "Agent",
    content: `**計画が承認されました** — ${summary}。適用 run が計画どおりに実行します。`,
  });
  // Drive the apply run as the approver (advanceFrom's pattern) —
  // under a fresh chain token when the plan run was scoped (B10).
  const driveJwt = applyScope ? await chainDriveJwt(user.id, applyScope, applyRunId, a.jwt) : a.jwt;
  await fetch(`${a.supabaseUrl}/functions/v1/clay`, {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: `Bearer ${driveJwt}` },
    body: JSON.stringify({ runId: applyRunId }),
  }).then(async (res) => {
    if (!res.ok) {
      await res.body?.cancel();
      await addStep(admin, run.id, "error", "適用 run の開始に失敗しました（実行パネルから再開できます）", `HTTP ${res.status}`);
    }
  }).catch(async (e) => {
    await addStep(admin, run.id, "error", "適用 run の開始に失敗しました（実行パネルから再開できます）", errorMessage(e));
  });
}

/**
 * Starts the AI Elements that `doneId` unblocks, as the same person, each as
 * its own run. Everything is read with that person's JWT, so the chain only
 * reaches what they could start by hand. A JWT that has expired meanwhile
 * fails the start; the Elements stay ready on the Execution tab.
 *
 * The unit-return rule (B3) stands in the dispatch: an Element whose
 * standing verdict is a pass — or whose readings a person accepted —
 * over inputs provably unchanged since is not re-run, and the skip is
 * reported beside the starts. A person's own explicit start (the web's
 * startElementRun) is not the dispatcher and is never gated by this.
 *
 * Every child born here is born scoped (B10): its chain scope is
 * minted at the insert below from settled records alone — the
 * parent run's row scope, the child's own resolved definition, the
 * Space's connection rows and their tested manifests — and written
 * by the service role, the only writer the row allows. A child past
 * the depth cap is not created at all: its Element stays ready, and
 * the cap is said on the parent's trace, on the Element's thread,
 * and to the parent run's starter.
 */
export async function advanceFrom(
  a: Pick<ExecArgs, "admin" | "userDb" | "user" | "jwt" | "supabaseUrl">,
  doneId: string,
  parentRun?: { id: string; chain_scope?: unknown; activity_space_id: string | null; triggered_by: string | null } | null,
): Promise<{ started: string[]; skipped: string[]; startedLines: string[]; capped: { elementId: string; title: string }[] }> {
  const { admin, userDb, user } = a;
  const { data: out } = await userDb.from("element_edges").select("from_element, to_element").eq("from_element", doneId).eq("edge_type", "depends_on");
  const downIds = [...new Set(((out ?? []) as { to_element: string }[]).map((e) => e.to_element))];
  if (downIds.length === 0) return { started: [], skipped: [], startedLines: [], capped: [] };
  const [{ data: inEdges }, { data: els }, { data: assignees }, { data: open }] = await Promise.all([
    userDb.from("element_edges").select("from_element, to_element").in("to_element", downIds).eq("edge_type", "depends_on"),
    userDb.from("elements").select("id, status, title, description, object_id, action, home:objects!elements_object_id_fkey(activity_space_id)").in("id", downIds),
    userDb.from("element_assignees").select("element_id, role, workers(type, ai_config)").in("element_id", downIds),
    admin.from("agent_runs").select("element_id").in("element_id", downIds).in("status", OPEN_RUN),
  ]);
  const edges = (inEdges ?? []) as { from_element: string; to_element: string }[];
  const prereqIds = [...new Set(edges.map((e) => e.from_element))];
  const { data: prereqs } = prereqIds.length ? await userDb.from("elements").select("id, status").in("id", prereqIds) : { data: [] };
  const statusOf = new Map(((prereqs ?? []) as { id: string; status: string | null }[]).map((p) => [p.id, p.status]));
  type AssigneeRow = { element_id: string; role: string | null; workers: { type: string; ai_config: unknown } | null };
  const isAi = (id: string) => ((assignees ?? []) as unknown as AssigneeRow[]).some((r) => r.element_id === id && r.role !== "reviewer"
    && r.workers?.type === "ai_agent"
    && !(r.workers.ai_config && typeof r.workers.ai_config === "object" && (r.workers.ai_config as Record<string, unknown>).runner === "claude-code"));
  const busy = new Set(((open ?? []) as { element_id: string }[]).map((r) => r.element_id));
  type ElementRow = { id: string; status: string | null; title: string; description: string | null; object_id: string | null; action?: string | null; home: ObjectHome | null };
  const rows = (els ?? []) as unknown as ElementRow[];

  // The standing record behind the unit-return rule: the Element's
  // latest verdict-bearing terminal run — a rehearsal's verdict
  // judges a draft definition, never the work, so it cannot stand
  // for it — judged against the inputs as they stand now, hashed
  // here at dispatch (loadDefinition resolves the definition the
  // driver's way, so the two hashes speak of the same inputs).
  const standingPassOf = async (e: ElementRow): Promise<boolean> => {
    const { data: last } = await admin.from("agent_runs")
      .select("verdict, proposed_readings")
      .eq("element_id", e.id).eq("rehearsal", false)
      .in("status", ["completed", "awaiting_review"])
      .not("verdict", "is", null)
      .order("finished_at", { ascending: false }).limit(1);
    const row = (last ?? [])[0] as { verdict: unknown; proposed_readings: unknown } | undefined;
    if (!row) return false;
    const verdict = parseRunVerdict(row.verdict);
    if (!verdict?.inputsHash) return false;
    const readingsLanded = parseProposedReadings(row.proposed_readings)?.some((p) => p.applied) ?? false;
    if (verdict.result !== "pass" && !readingsLanded) return false;
    const { definition: defNow } = await loadDefinition(userDb, e.id);
    const currentInputsHash = await sha256(elementInputsCanonical({
      title: e.title, description: e.description, definitionBody: defNow?.body ?? null,
    }));
    return standingSkipReason({ verdict, readingsLanded, currentInputsHash }) !== null;
  };
  const standing = new Map<string, boolean>();
  for (const e of rows) standing.set(e.id, await standingPassOf(e));

  const candidates: AdvanceCandidate[] = rows.map((e) => ({
    id: e.id, status: e.status, ai: isAi(e.id), openRun: busy.has(e.id), standingPass: standing.get(e.id) ?? false, humanVerb: isHumanElementAction(e.action),
  }));
  const allEdges = [...((out ?? []) as { from_element: string; to_element: string }[]), ...edges];
  const ready = readyDownstream({ doneId, edges: allEdges, candidates, statusOf });
  // What the rule held back, exactly: ready by every other measure,
  // and not started. (The decision runs twice over the same pure
  // inputs; the sets are a chain's next layer, a handful at most.)
  const wouldStart = readyDownstream({ doneId, edges: allEdges, candidates: candidates.map((c) => ({ ...c, standingPass: false })), statusOf });
  const skipped = wouldStart.filter((id) => !ready.includes(id));

  // The parent run every child born here descends from (B10):
  // finishRun hands over the run whose finish this is; a person
  // closing the Element by hand has no run in flight, so the parent
  // is that Element's latest verdict-bearing run — the completed one
  // itself; and when no run exists at all, the children are their
  // own roots. The parent's Space comes from its row; a spaceless
  // chain (a personal graph) has no connections to fence and its
  // children are born unscoped, exactly as before B10.
  type ParentInfo = { id: string; scope: ChainScope | null; spaceId: string | null; triggeredBy: string | null };
  let parent: ParentInfo | null = null;
  if (parentRun) {
    parent = { id: parentRun.id, scope: parseChainScope(parentRun.chain_scope), spaceId: parentRun.activity_space_id, triggeredBy: parentRun.triggered_by };
  } else {
    const { data: last } = await admin.from("agent_runs")
      .select("id, chain_scope, activity_space_id, triggered_by")
      .eq("element_id", doneId).eq("rehearsal", false)
      .in("status", ["completed", "awaiting_review"])
      .order("finished_at", { ascending: false, nullsFirst: false }).limit(1);
    const row0 = (last ?? [])[0] as { id: string; chain_scope?: unknown; activity_space_id: string | null; triggered_by: string | null } | undefined;
    if (row0) parent = { id: row0.id, scope: parseChainScope(row0.chain_scope), spaceId: row0.activity_space_id, triggeredBy: row0.triggered_by };
  }
  const derivationBySpace = new Map<string, DerivationIntegration[]>();
  const derivationFor = async (spaceId: string): Promise<DerivationIntegration[]> => {
    if (!derivationBySpace.has(spaceId)) {
      derivationBySpace.set(spaceId, await loadDerivationIntegrations(admin, spaceId).catch(() => []));
    }
    return derivationBySpace.get(spaceId)!;
  };

  const started: string[] = [];
  const startedLines: string[] = [];
  const capped: { elementId: string; title: string }[] = [];
  for (const id of ready) {
    const el = rows.find((e) => e.id === id);
    // The child's scope, minted here from settled records: capped
    // children are not created (their Element stays ready — the
    // same resting place an expired drive leaves today — and the
    // cap surfaces below say why).
    let scope: ChainScope | null = null;
    let scopedInsertId: string | null = null;
    const spaceId = childSpaceOf(el?.home ?? null, parent?.spaceId ?? null);
    if (spaceId) {
      if (parent && chainDepthFor({ parent: parent.scope, hasParentRun: true }).capped) {
        capped.push({ elementId: id, title: el?.title ?? id });
        continue;
      }
      // The child's run id is fixed before its scope is minted: a
      // root's scope names its own run as root and parent.
      const childRunId = crypto.randomUUID();
      const { definition: childDef } = await loadDefinition(userDb, id);
      const derived = deriveScopeFromDefinition({
        connectors: childDef ? parseDefinition(childDef.body).connectors : [],
        integrations: await derivationFor(spaceId),
        strategyId: null,
      });
      const strategyId = await strategyIdForObject(admin, el?.object_id ?? null);
      scope = parent
        ? deriveChildScope({ parent: parent.scope, parentRunId: parent.id, derived, strategyId })
        : rootChainScope({ runId: childRunId, derived, strategyId });
      scopedInsertId = childRunId;
    }
    const insertRow = {
      element_id: id, triggered_from: "board", triggered_by: user.id, status: "queued", mode: "execute",
      ...(scope ? { id: scopedInsertId!, chain_scope: scope } : {}),
    };
    let inserted = await (scope ? admin : userDb).from("agent_runs").insert(insertRow).select("id").single();
    if ((inserted.error || !inserted.data) && scope) {
      // A database whose chain_scope column has not landed yet (the
      // production catch-up is still behind): the child starts
      // unscoped — pre-B10 behaviour — rather than not starting.
      console.error("clay: chain scope insert failed; starting unscoped", inserted.error?.message);
      scope = null;
      inserted = await userDb.from("agent_runs").insert({
        element_id: id, triggered_from: "board", triggered_by: user.id, status: "queued", mode: "execute",
      }).select("id").single();
    }
    const { data: next, error } = inserted;
    if (error || !next) continue; // another start won the race
    const driveJwt = scope ? await chainDriveJwt(user.id, scope, next.id, a.jwt) : a.jwt;
    const res = await fetch(`${a.supabaseUrl}/functions/v1/clay`, {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: `Bearer ${driveJwt}` },
      body: JSON.stringify({ runId: next.id }),
    }).catch(() => null);
    if (res && res.ok) {
      started.push(id);
      if (scope) startedLines.push(`「${el?.title ?? id}」: 連携 ${scope.integrations.length} 件・操作 ${scope.actions.length} 件まで、深さ ${scope.depth}/${scope.maxDepth}`);
    }
    else await admin.from("agent_runs").update({ status: "cancelled", finished_at: new Date().toISOString() }).eq("id", next.id).eq("status", "queued");
  }
  // The cap, said in the three places a person looks (design §4.2):
  // the parent run's trace, each held Element's thread, and one
  // notice to the parent run's starter. The Elements stay ready; a
  // person's own start begins them as a new root and resets the
  // depth — by a person's act, as every widening in this design is.
  if (capped.length && parent) {
    const maxDepth = parent.scope?.maxDepth ?? CHAIN_POLICY.maxDepth;
    const titles = capped.map((c) => c.title);
    await addStep(admin, parent.id, "status",
      `連鎖の深さ上限（${maxDepth}）に達したため、「${titles.join("」「")}」は開始しませんでした`,
      `開始しなかった作業: ${titles.join("、")}`);
    for (const c of capped) {
      await admin.from("element_comments").insert({
        element_id: c.elementId, author_id: user.id, author_kind: "ai_agent", author_name: "Agent",
        content: `**連鎖の上限** — 連鎖の深さ上限（${maxDepth}）に達したため、この作業は自動では開始しませんでした。起点の実行: ${parent.scope?.rootRunId ?? parent.id}。開始ボタンで新しく始められます（新しい連鎖として始まります）。`,
      }).then(() => {}, () => {});
    }
    await admin.from("notifications").insert({
      recipient_id: parent.triggeredBy ?? user.id, actor_name: "Agent", kind: "status_change", element_id: doneId,
      title: "連鎖の上限に達しました", body: titles.join("、"),
    }).then(() => {}, () => {});
  }
  return { started, skipped, startedLines, capped };
}


