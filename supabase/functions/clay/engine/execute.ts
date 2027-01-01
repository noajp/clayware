// The Agent layer (ATHP-022 Stage 2): the execute driver — the shared
// turn-loop body for Element runs (execute / reply modes), moved
// verbatim out of clay/index.ts. Shared declarations stay in
// index.ts and are imported back (the codebase's established
// declaration-only circular import: this module's top level is
// declarations only, and every import is used inside function bodies).

import { type FinishPayload, type LoopState, type ToolCall, type ToolKind, type ToolResult, type Verdict, appendDecisionResults, canonicalCalls, isSliceAbort, runLoop } from "../../_shared/agentLoop.ts";
import { resolveEngineFeatures, resolveSpaceChannel } from "../../_shared/engineFeatures.ts";
import { createRunRequestSnapshot, minCallMsForSnapshot, type RunRequestSnapshot } from "../../_shared/runRequest.ts";
import { deleteAnthropicFiles, shouldDeleteSandboxFiles } from "../../_shared/anthropicFiles.ts";
import { saveFile } from "../../_shared/fileTools.ts";
import { RUN_SAVE_GENERATED_FILE_TOOL, makeGeneratedFileSource } from "../../_shared/generatedFiles.ts";
import { fallbackStepOf, usedWebFromMessages, webSourcesOf, webStepsWithResults } from "../../_shared/webTools.ts";
import { callRunModel } from "./modelRequest.ts";
import { makeUsageRecorder, responseUsageMeta } from "./usage.ts";
import { type ApprovalFacts, type ApprovalVerdict, approvalVerdict, liftOf, verdictWithAutonomy } from "../../_shared/approvalPolicy.ts";
import { grantFactFor, loadAutonomyGrantFacts, revokeAutonomyForIncident } from "../../_shared/autonomy.ts";
import { type BoardActor, type ToolDef, errorMessage, isHumanElementAction, resolveElementIdTraced, runBoardTool } from "../../_shared/boardTools.ts";
import { type BreakerTrip, evaluateBreakers, loadBreakerCounts, recordIntegrationCall, targetKeyOf } from "../../_shared/breakers.ts";
import { catalogDenyRefusal, catalogIndex, catalogOperation, catalogTool, decideCall, effectOfCall, isCatalogTool, mayNeedApproval, runCatalogTool } from "../../_shared/catalog.ts";
import { chainDenyRefusal, chainFactFor, chainScopeMalformed, parseChainScope } from "../../_shared/chainScope.ts";
import { deliverTreeAtShaToWorkspace, deliverTreeToWorkspace, fetchBaseSha, fetchRepoFileAtSha } from "../../_shared/codingDelivery.ts";
import { type CodingAmendBrief, parseCodingAmend } from "../../_shared/codingIteration.ts";
import { type ChangeSet, type CodingTarget, type ShellCallRecord, type TestEvidence, captureCommand, changeSetSummaryText, codingFinishGaps, deliveryStepTitle, parseChangeSet, parseDeliveryDetail, patchArtifactTitle, resolveCodingTarget, targetRefusalText, testEvidenceOf } from "../../_shared/codingLoop.ts";
import { type PublishCommand, amendCommitMessage, branchNameForRun, composeAmend, composePublish, parsePatchFiles, publishCommandKind, publishCriticalReason, publishIsCritical, pullRequestBody, pullRequestTitle } from "../../_shared/codingPublish.ts";
import { COMPENSATION_REASONS, type CompensationPassOutcome, type CompensationReportData, compensationReportHasContent, compensationReportText, compensationSummaryOf, loadCompensationReport, mergeCompensationBatchOutcome, recordCompensationExecution, recordWriteCompensation, runCompensationPass, settleWriteCompensation } from "../../_shared/compensation.ts";
import { type Manifest, offeredCommands, parseManifest, requestFor } from "../../_shared/connectorManifest.ts";
import { failedTestPatch } from "../../_shared/connectorNeeds.ts";
import { effectiveDefinitionText } from "../../_shared/constraintDrafts.ts";
import { type CorrectionEnvelope, type CorrectionSource, correctionEnvelopeOf, elementInputsCanonical, formatCorrectionEnvelope, parseCorrectionHistory } from "../../_shared/correctionEnvelope.ts";
import { pullRequestCreatedOf } from "../../_shared/createdEntities.ts";
import { CREDENTIAL_REQUEST_STEP, type CaptureIntegrationRow, createRunnerWallCredentialRequest, createSiteReauthCredentialRequest, credentialRequestTitle, credentialStepDetail, ensureIntegrationCredentialRequest, normalizeSiteOrigin, notifyCredentialRequestOwners } from "../../_shared/credentialRequests.ts";
import { recordIntegrationAuthFailure, recordIntegrationUse } from "../../_shared/credentialUseAudit.ts";
import { type FailureClass, type ParsedDefinition, checkHarness, checkOutput, checksDue, definitionPrompt, freshnessTableOf, isFailureClass, loopStop, parseDefinition } from "../../_shared/definition.ts";
import { DEFINITION_TEST_COLUMNS, type DefinitionTestRow, ReplayTransport, parseFixture, parseTranscriptTest } from "../../_shared/definitionTests.ts";
import { type CallFailureClass, ESCALATE_TARGET_LABEL, FAILURE_RETRYABLE_CLASSES, FAILURE_RETRY_BACKOFF_MS, type InstalledExceptionEntry, POLICY_LAYER_LABEL, type ResolvedFailurePolicy, classifyCallFailure, classifySettledFailure, failureDetailOf, failurePolicySource, maxRevisionsOf, narrowEntriesByExceptions, parseExceptionEntry, resolveFailurePolicy, sealFailureDetail } from "../../_shared/failurePolicy.ts";
import { type ClaimCheck, checkFinishClaims, normalizeClaims, normalizeUnconfirmed } from "../../_shared/finishClaims.ts";
import { type GithubPull, type PullRef, fetchPull, githubTokens, pullUrlsIn, upsertCodeChange, withGithubToken } from "../../_shared/github.ts";
import { isGithubOAuthRow } from "../../_shared/githubOAuth.ts";
import { DRIVE_TOOLS } from "../../_shared/googleDrive.ts";
import { isGoogleDriveRow } from "../../_shared/googleOAuth.ts";
import { HTTP_REQUEST_SCHEMA, type IntegrationRow, McpSession, isAuthFailure, isCredentialRefusal, isSafeEndpoint, pointsAtClayware, resolveCredential } from "../../_shared/integrationClient.ts";
import { loadToolPlans, planCacheState, planFingerprint, saveToolPlan } from "../../_shared/integrationPlans.ts";
import { type ApprovalDisplay, type IntegrationBinding, type IntegrationTool, type PlannedIntegrationTool, adoptPlannedTools, approvalDisplayForCall, bindingOf, connectorMatches, criticalOfTool, executeIntegrationTool, integrationApprovalFacts, integrationCallIsRead, lazyBinding, manifestDenyRefusal, oauthRowOpens, operationOf, planManifestTools, replayActionFor } from "../../_shared/integrationTools.ts";
import { writeDurableMemory } from "../../_shared/memoryTools.ts";
import { PLAN_TASK_NOTICE, type PlanCall, type PlanExpectedEffect, type RunPlan, capturePlanExpected, checkPlanDrift, expectedNote, matchPlanCall, planApplyNotice, planCallKey, planHashOf, readPlanCalls, readRunPlan, recordPlanApproval, settlePlanApproval } from "../../_shared/planMode.ts";
import { normalizePlanSteps, serializePlanStepDetail } from "../../_shared/planSteps.ts";
import { displaysUnderMode, recordPolicyApproval, settlePolicyApproval } from "../../_shared/policyApproval.ts";
import { REHEARSAL_COST_CAP_USD } from "../../_shared/promotion.ts";
import { ensureQuestionTicket, loadQuestionTickets, markQuestionAnswered, questionShortForm, restingSummaryFor, settleRunBlockedByQuestions, standingAnswerMemory, ticketContextOf, validateAskInput } from "../../_shared/questionTickets.ts";
import { REHEARSAL_TASK_NOTICE, type RehearsalReport, emptyRehearsalReport, readRehearsalReport } from "../../_shared/rehearsal.ts";
import { type ErrorClass, makeRunEventSink, recordRunEvent, summarizeArgs } from "../../_shared/runEvents.ts";
import { type RunVerdict, type VerdictInputs, buildRunVerdict } from "../../_shared/runVerdict.ts";
import { SIGN_IN_TOOL, type SignInTarget, type SitePair, annotateOnceUseRun, hasSignInUse, loginWallOf, onceRequestForOrigin, pairFromTakeRow, parseSitePair, recordSignInUse, setSiteCredentialLastTest, signInDisplayFor, signInNeedsAsk, signInOutcomeOf, signInStepTitle, signInTarget, siteCredentialRowForOrigin, supersedePendingSiteRequests } from "../../_shared/signIn.ts";
import { runStrategyTool } from "../../_shared/strategyTools.ts";
import { type RunToolDef, TOOL_SEARCH, needsToolSearch, toolArgsGate, toolParamsFor, withDeferral } from "../../_shared/toolLoading.ts";
import {
  type ToolImage, externalizePendingImages, externalizeTranscriptImages,
  hydratePendingImages, hydrateTranscriptImages, supabaseImageStore, toolResultText,
} from "../../_shared/toolResultImages.ts";
import { fitToolResult, resultCapFor } from "../../_shared/toolResultFit.ts";
import { type VerifyCheck, type VerifyTally, emptyVerifyTally, tallyVerify, verifyDiffText } from "../../_shared/verifyReads.ts";
import { closeRunWorkspace, ensureManagedWorkspace, loadLatestWorkspace, loadLiveWorkspace, markWorkspaceReady, recordStandingBinding } from "../../_shared/workspaceLifecycle.ts";
import { DEFAULT_WORKSPACE_CAPS, type MachineBindingFacts, WORKSPACE_READY_WAIT_MS, machineCallKind, provisionedRunIdOf } from "../../_shared/workspaces.ts";
import { type WorkerConfigRow, resolveAgentConfig } from "../agentConfig.ts";
import { INTEGRATION_SEPARATOR, ROUND_TOOL, approvalSummary, baseAgentTools, baseKindOf, integrationPrefix, uniqueToolName, webTools } from "../agentTools.ts";
import { artifactFileName, saveArtifactFile } from "../artifactFile.ts";
import { USER_MONTHLY_BUDGET_USD } from "../budget.ts";
import { buildInstructionsBlock } from "../../_shared/clayInstructions.ts";
import { type TaskContext, systemPrompt, taskMessage } from "../context.ts";
import { type SavedPending, applyDecision, makeRememberApproval, restorePendingApproval } from "../decision.ts";
import { captureMemories, captureScopeOf, DISTILL_MODEL, loadStepTitles } from "../memoryCapture.ts";
import { loadSpaceHarnessIndex } from "./contextLoad.ts";
import { type RecordScope, readRecords, saveRecords, strategyOfElement } from "../recordStore.ts";
import { COMMITMENT_EVIDENCE_TOOL, MACHINE_TOOLS, RUNNER_ONLINE_MS, RUNNER_TOOLS, type BrowserCallRecord, type RunnerRow, commitmentComment, commitmentEvidenceOf, isMachineTool, isRunnerTool, machineResultText, passwordFieldOf, pickRunner, runnerCanWrite, runnerOperation, runnerResultText, runnerStep, signInResultText } from "../runnerTools.ts";
import { VERDICT_SCHEMA, VERIFY_SYSTEM, alignVerdictScoring, readVerdict, verifyPrompt } from "../verify.ts";
import Anthropic from "npm:@anthropic-ai/sdk@0.110.0";
import { type ExecArgs, MAX_CONTINUATIONS, RUN_CALL_RESERVE_MS, MAX_DEFINED_RUN_COST_USD, MAX_RUN_COST_USD, MAX_TOOLS, MAX_TURNS_PER_SLICE, SLICE_MS, type SavedQuestion, type Transcript, WEIGHT_LABEL, addStep, chainDriveJwt, decidePlan, deleteStep, downIntegration, failRun, finishRun, isGithubRow, loadActiveConstraints, loadBoundMeasures, loadContext, loadDefinition, noteMemoryUse, sha256, stepBase, stepNext, updateStep, usedIdsOf } from "../index.ts";
export async function execute(a: ExecArgs): Promise<void> {
  // Another invocation may have written steps since this isolate last ran.
  stepBase.delete(a.run.id);
  stepNext.delete(a.run.id);
  const { run, admin, userDb, user } = a;

  // A decision on a sealed plan (B8) is not a loop turn: approval starts the
  // apply run, rejection ends the matter with the plan preserved. serve()
  // has already verified the decision against the plan's hash.
  if (run.plan_mode && a.body.decision && readRunPlan(run.transcript?.plan)) {
    await decidePlan(a);
    return;
  }

  // The chain this run stands in (B10), from its row — the truth,
  // whoever's JWT carried this drive here (serve() refused a chain
  // claim that disagrees with it). Null is an unscoped root: a
  // person's own start, or every run born before B10. A malformed
  // record parses to the empty scope at full depth — the run can
  // still work with its own tools, but every integration call will
  // be refused at the gate, and its first slice says so on the
  // record rather than letting the refusals speak for themselves.
  const runScope = parseChainScope(run.chain_scope);
  if (!run.transcript) {
    if (chainScopeMalformed(run.chain_scope)) {
      await addStep(admin, run.id, "error", "連鎖の範囲の記録が読めなかったため、連携の操作はすべて拒否します", "範囲は実行の行に固定されていて書き換えられないため、直せるのは人が新しく開始し直すことだけです。");
    } else if (runScope) {
      await addStep(admin, run.id, "status", `連鎖実行として開始（深さ ${runScope.depth}/${runScope.maxDepth}、起点の実行 ${runScope.rootRunId}）`, `許可された操作は連携 ${runScope.integrations.length} 件・操作 ${runScope.actions.length} 件です。`);
    }
  }

  // ── Agent profile ───────────────────────────────────────────────────────
  // An AI Worker's profile (its instructions above all) loads only when that
  // Worker is assignable to this Element for the person running it — the
  // Space boundary. Anything else runs as the default agent.
  const assignable = async (id: string) => {
    const { data } = await userDb.rpc("worker_assignable", { p_worker: id, p_element: run.element_id });
    return data === true;
  };
  let workerId = run.worker_id && (await assignable(run.worker_id)) ? run.worker_id : null;
  if (!workerId) {
    // The AI Worker assigned to the Element, if any, is the one who works it.
    const { data: assigned } = await userDb.from("element_assignees").select("worker:workers(id, type)").eq("element_id", run.element_id);
    const workers = ((assigned ?? []) as unknown as { worker: { id: string; type: string } | { id: string; type: string }[] | null }[])
      .flatMap((r) => (Array.isArray(r.worker) ? r.worker : r.worker ? [r.worker] : []));
    for (const w of workers) {
      if (w.type === "ai_agent" && await assignable(w.id)) { workerId = w.id; break; }
    }
  }
  let worker: WorkerConfigRow | null = null;
  if (workerId) {
    const { data: w } = await userDb.from("workers").select("name, ai_config, ai_model").eq("id", workerId).maybeSingle();
    worker = (w as WorkerConfigRow | null) ?? null;
  }
  const { data: weighed } = await admin.from("elements").select("ai_weight, action").eq("id", run.element_id).maybeSingle();
  const config = resolveAgentConfig(worker, weighed?.ai_weight ?? null, run.transcript?.messages?.length ? run.model : null);
  const { agentName, model, instructions } = config;
  // The definition the work follows: the Element's own, else its Portfolio's.
  // A disabled harness in the way is skipped, and the run says so.
  const loadedDefinition = await loadDefinition(userDb, run.element_id);
  // A rehearsal run tries the definition its transcript carries — not a
  // row, so nothing is born before activation — in place of whatever
  // the Element itself names.
  const definition = run.rehearsal && run.transcript?.rehearsalDefinition
    ? { id: null as string | null, name: run.transcript.rehearsalDefinition.name, body: run.transcript.rehearsalDefinition.body, scope: "element" as const }
    : loadedDefinition.definition;
  if (loadedDefinition.skippedDisabled.length) {
    await addStep(admin, run.id, "status", `無効化されているハーネス「${loadedDefinition.skippedDisabled.join("」「")}」は使わずに進めます`);
  }
  // A Portfolio's definition is direction for all its Elements; the output
  // shape and the loop are enforced only for an Element's own definition.
  const parsedAll: ParsedDefinition | null = definition ? parseDefinition(definition.body) : null;
  const parsed: ParsedDefinition | null = parsedAll && definition?.scope === "element" ? parsedAll : null;
  // A loop runs for many rounds: it may take more turns, and spend up to the
  // budget its definition names (never past a hard ceiling). A rehearsal
  // run's cap is the rehearsal's own ($1): the definition's ceiling is
  // what the real runs will live under, not what a trial may spend.
  const maxTotalTurns = parsed?.metric ? Math.max(config.maxTotalTurns, 400) : config.maxTotalTurns;
  const runCap = run.rehearsal
    ? REHEARSAL_COST_CAP_USD
    : parsed?.stop.budgetUsd ? Math.min(Math.max(parsed.stop.budgetUsd, MAX_RUN_COST_USD), MAX_DEFINED_RUN_COST_USD) : MAX_RUN_COST_USD;
  const refuse = async (reason: string) => {
    await admin.from("element_comments").insert({
      element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
      content: `**実行できません** — ${reason}`,
    });
    await failRun(admin, run, reason);
  };
  if (config.disabledReason) { await refuse(config.disabledReason); return; }
  // D3b: refuse executing human-verb Elements (judge / decide / approve / answer)
  // in plain execute mode (reply mode and approved-plan application are allowed).
  if (
    run.mode === "execute"
    && !run.plan_mode
    && !readRunPlan(run.transcript?.approvedPlan)
    && isHumanElementAction((weighed as { action?: unknown } | null)?.action)
  ) {
    await refuse("この Element は人の判断・承認が必要な仕事のため、AI は実行できません。");
    return;
  }
  // The harness is checked before it runs: an error means the engine cannot
  // run it as written (no goal; a loop with no stop the engine can judge).
  // Only the context-free errors gate here — the "connector not connected"
  // check (H005) is a warning, and which connectors are live is settled
  // further down, where the connections load.
  if (parsedAll) {
    const errors = checkHarness(parsedAll).filter((d) => d.severity === "error");
    if (errors.length) {
      await refuse(`定義「${definition?.name ?? ""}」をこのまま実行できません。${errors.map((d) => d.message).join(" ")}`);
      return;
    }
  }

  // ── Definition test replay (B14) ──────────────────────────────────
  // A test run carries only the fixture's reference; the fixture
  // itself is loaded here, at execution, from its row — a fixture
  // deleted or gone unreadable since launch ends the test before it
  // starts, rather than letting the run improvise live calls. The
  // transport is rebuilt per slice and restored from the
  // transcript's test block, so consumption survives continuations.
  const testFixtureRef = run.rehearsal ? run.transcript?.testFixture : undefined;
  let testTransport: ReplayTransport | null = null;
  let testEscalation: string | null = run.transcript?.test?.escalation ?? null;
  if (testFixtureRef) {
    const { data: testRow } = await admin.from("definition_tests")
      .select(DEFINITION_TEST_COLUMNS).eq("id", testFixtureRef.testId).maybeSingle();
    const fixture = testRow ? parseFixture((testRow as unknown as DefinitionTestRow).fixture) : null;
    if (!fixture) {
      await refuse("定義テストの記録（fixture）が読めなかったため、テストを実行できません。テストを記録し直してください。");
      return;
    }
    testTransport = new ReplayTransport(fixture, parseTranscriptTest(run.transcript?.test));
  }
  const isTestRun = testTransport !== null;

  // ── Model provider ──────────────────────────────────────────────────────
  // Anthropic with the server's key, or the Worker's model integration in
  // this run's Space with that integration's own key from Vault. The row is
  // read with the starter's JWT, so it must be one they can see.
  let modelClient: Anthropic;
  const external = !!config.providerId;
  if (config.providerId) {
    const { data: p } = run.activity_space_id
      ? await userDb.from("integrations").select("id, name, endpoint, enabled")
        .eq("id", config.providerId).eq("activity_space_id", run.activity_space_id).eq("kind", "model").maybeSingle()
      : { data: null };
    const provider = p as { id: string; name: string; endpoint: string; enabled: boolean } | null;
    if (!provider) { await refuse(`${agentName} の接続先が、この Space の AI モデルの接続に見つかりません。チーム設定で接続先を選び直してください。`); return; }
    if (!provider.enabled) { await refuse(`接続先「${provider.name}」は無効になっています。設定 › カスタマイズで有効にすると実行できます。`); return; }
    if (!isSafeEndpoint(provider.endpoint)) { await refuse(`接続先「${provider.name}」のアドレスは使えません（https の公開ホストだけが使えます）。`); return; }
    const { data: key } = await admin.rpc("get_integration_secret", { p_integration_id: provider.id });
    if (!key) { await refuse(`接続先「${provider.name}」の API キーが設定されていません。設定 › カスタマイズで入力すると実行できます。`); return; }
    // Providers differ in which header carries the key; both carry it.
    modelClient = new Anthropic({ apiKey: key as string, authToken: key as string, baseURL: provider.endpoint.replace(/\/+$/, "") });
  } else {
    if (!a.anthropicKey) { await refuse("ANTHROPIC_API_KEY が設定されていません。"); return; }
    modelClient = new Anthropic({ apiKey: a.anthropicKey });
  }
  await admin.from("agent_runs").update({ model, worker_id: workerId }).eq("id", run.id);
  const actor: BoardActor = { agent: `${agentName}（AI）`, userId: user.id };
  // The Portfolio the Element serves: its Tables are where the run keeps what it found.
  const served = await strategyOfElement(userDb, run.element_id);
  const recordScope: RecordScope | null = served
    ? { strategyId: served.strategyId, elementId: run.element_id, runId: run.id, userId: user.id, agentName }
    : null;

  // ── Budget ──────────────────────────────────────────────────────────────
  // The Space's monthly budget; for an Element outside any Space, its
  // starter's own monthly budget. Every run is also capped on its own.
  const monthStart = new Date(); monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
  let budget = USER_MONTHLY_BUDGET_USD;
  let spentQuery = admin.from("agent_runs").select("cost_usd").gte("created_at", monthStart.toISOString()).neq("id", run.id);
  // What the Sustainment's AI spent reading files: always a Space's.
  let readings: PromiseLike<{ data: { cost_usd: number | string }[] | null }> = Promise.resolve({ data: [] });
  if (run.activity_space_id) {
    const { data: space } = await admin.from("activity_spaces").select("ai_monthly_budget_usd").eq("id", run.activity_space_id).maybeSingle();
    budget = Number(space?.ai_monthly_budget_usd ?? 20);
    spentQuery = spentQuery.eq("activity_space_id", run.activity_space_id);
    readings = admin.from("sustainment_ai_usage").select("cost_usd").eq("activity_space_id", run.activity_space_id).gte("created_at", monthStart.toISOString());
  } else {
    spentQuery = spentQuery.is("activity_space_id", null).eq("triggered_by", user.id);
  }
  const [{ data: spentRuns }, { data: read }] = await Promise.all([spentQuery, readings]);
  const spent = [...(spentRuns ?? []), ...(read ?? [])];
  const spentBefore = spent.reduce((s: number, r: { cost_usd: number | string }) => s + Number(r.cost_usd || 0), 0);
  const { usage, recordUsage } = makeUsageRecorder({ admin, run, defaultModel: model, defaultPrice: config.price });

  // ── Integrations (the person must be a member of the Space to list them) ─
  const integrationTools = new Map<string, IntegrationTool>();
  const integrationDefs: ToolDef[] = [];
  const integrationSummary: TaskContext["integrations"] = [];
  // Credential capture (secure-login PR2): when this run learns a
  // token connection's credential is missing or was refused — a
  // server-side fact the driver itself just observed — the need
  // becomes a capture request: a step on this run (its card), and a
  // notice to the Space's owners, who are the only people who can
  // answer it (D1). The run goes on without the tool, as it does
  // today; the ask stands where a person can act on it, and the
  // starter's Resume is the continuation (§3.6's person-pressed
  // discipline). Dedup lives in the creator: one live ask per need.
  const noteCredentialNeed = async (row: CaptureIntegrationRow, failedTest?: { ok: false; code: string }) => {
    if (!run.activity_space_id) return;
    const fact = failedTest ? { ...row, last_test: failedTest } : row;
    const got = await ensureIntegrationCredentialRequest(admin, {
      spaceId: run.activity_space_id, userId: user.id, row: fact,
      waitingFor: "実行中の作業", runId: run.id,
    }).catch(() => null);
    if (!got?.created) return;
    await addStep(admin, run.id, CREDENTIAL_REQUEST_STEP, credentialRequestTitle(row.name), credentialStepDetail(got.request, row.name));
    await notifyCredentialRequestOwners(admin, {
      spaceId: run.activity_space_id, requesterId: user.id, label: row.name, waitingFor: "実行中の作業", always: true,
    }).catch(() => 0);
  };
  if (run.activity_space_id) {
    // The credential audit's name for this run's spends (secure-login
    // PR4, §3.8): every binding this assembly creates resolves under
    // it, so the trail can say which run spent which credential.
    const auditUse = { spaceId: run.activity_space_id, runId: run.id };
    const { data: rows } = await userDb.from("integrations")
      .select("id, preset, kind, name, description, endpoint, auth_type, auth_header, delegation, enabled, manifest, guide, updated_at, secret_id, external_account, last_test, oauth_config")
      .eq("activity_space_id", run.activity_space_id).eq("enabled", true).in("kind", ["mcp", "http"]).order("created_at");
    // The integrations' cached tool plans, read once for the whole Space:
    // this slice plans fresh only what the cache cannot vouch for, and a
    // connection's secret and session bind when a call runs, not here.
    const cachedPlans = await loadToolPlans(admin, (rows ?? []).map((r) => (r as { id: string }).id));
    // The connectors the definition names (「# 使うコネクタ」): when it names
    // any, only those are offered — a connection is matched the way the
    // editor matches it, by the name the Space gave it, its preset's id, or
    // its preset's name. A named one with no enabled connection is reported
    // after the loop; the rows above are already enabled-only.
    const wantedConnectors = parsedAll?.connectors ?? [];
    const matchedConnectors = new Set<string>();
    for (const row of (rows ?? []) as (IntegrationRow & { enabled: boolean; manifest: unknown; guide: string | null; updated_at?: string | null })[]) {
      if (wantedConnectors.length) {
        // The one matching rule (integrationTools' connectorMatches):
        // B10's scope derivation reads definitions by the same names,
        // so what is offered and what a chain may touch cannot drift.
        const hits = wantedConnectors.filter((c) => connectorMatches(row, [c]));
        if (!hits.length) continue;
        for (const h of hits) matchedConnectors.add(h);
      }
      // B10 (§5.5, politeness): a scoped run is not OFFERED what its
      // fence excludes. The gate remains the boundary — a leaked
      // offer (a cached plan, a tool named from memory) is refused
      // there — but the offer stays honest, and a fenced-off row
      // costs no binding spend (a Drive secret, an MCP session).
      if (runScope && !runScope.integrations.includes(row.id)) continue;
      if (!isSafeEndpoint(row.endpoint)) continue;
      // A manifest declares what the integration may be asked to do. One that
      // declares nothing usable closes the integration rather than opening it.
      let manifest: Manifest | null = null;
      if (row.manifest != null && !isGoogleDriveRow(row)) {
        const parsed = parseManifest(row.manifest);
        if (parsed.errors.length) await addStep(admin, run.id, "error", `連携「${row.name}」の manifest に読めない所があります`, parsed.errors.join("\n"));
        if (offeredCommands(parsed.manifest).length === 0) continue;
        manifest = parsed.manifest;
      }
      // An MCP connection that was never tested has no manifest: nothing
      // declares what it may be asked to do, so it stays closed — like a
      // manifest that declares nothing — until a person runs the test.
      if (row.kind === "mcp" && row.manifest == null && !isGoogleDriveRow(row)) {
        await addStep(admin, run.id, "error", `連携「${row.name}」は接続テストが済んでいないため使いません`, "Settings › Customize で接続テストを実行すると、使える操作が宣言されます。");
        integrationSummary.push(downIntegration(row.name, "接続テストが済んでいない（Settings › Customize で接続テストが必要）"));
        continue;
      }
      // Never Clayware itself: the board tools already act as the starter, and a
      // stored token would act outside this run.
      if (pointsAtClayware(row.endpoint, Deno.env.get("SUPABASE_URL"))) {
        await addStep(admin, run.id, "error", `連携「${row.name}」は Clayware 自身を指しているため使いません`, "Clayware のデータの操作はエージェントの標準の道具で行います。");
        continue;
      }
      // OAuth is a sign-in this engine can complete (oauthRowOpens, shared
      // with the chat assembly): a row a provider's profile claims in the
      // registry — Google's (Drive's typed rows, Gmail's manifest rows),
      // GitHub's, Microsoft's. Any other OAuth row has no way to
      // authenticate and stays closed.
      if (!oauthRowOpens(row)) continue;
      const prefix = integrationPrefix(row.name, row.id);
      const fingerprint = await planFingerprint(row);
      const cached = cachedPlans.get(row.id);
      try {
        if (isGoogleDriveRow(row)) {
          if (isTestRun) {
            // A definition test (B14) never resolves a real binding:
            // Drive's tools are offered unbound — the assembly attach
            // below replaces every tool with the replay transport and
            // a refusing bind — so no Vault read, no credential-use
            // record and no sign-in ask can come out of a test run.
            for (const t of DRIVE_TOOLS) {
              if (integrationDefs.length >= MAX_TOOLS) break;
              const name = uniqueToolName(`${prefix}${INTEGRATION_SEPARATOR}${t.name}`, integrationTools);
              integrationTools.set(name, {
                integration: row, secret: null, session: null, drive: true,
                remote: { name: t.name, description: t.description, inputSchema: t.input_schema, readOnly: t.readOnly },
              });
              integrationDefs.push({ name, description: `[${row.name}] ${t.description}`.slice(0, 1024), input_schema: t.input_schema });
            }
            integrationSummary.push({ name: row.name, kind: "Google Drive", delegation: row.delegation, tools: DRIVE_TOOLS.length });
            continue;
          }
          // Drive's typed tools stay the run's own path, bound eagerly as
          // before: they are not manifest commands, and a Drive row whose
          // token cannot be resolved is reported here, not at call time.
          const { data: raw } = await admin.rpc("get_integration_secret", { p_integration_id: row.id });
          // An OAuth token set becomes a current access token here
          // (refreshed when due); other credentials pass through as stored.
          const secret = await resolveCredential(admin, row, (raw as string | null) ?? null);
          if (!secret) {
            await addStep(admin, run.id, "error", `連携「${row.name}」は Google への接続が必要です`, "Settings › Customize で Google にサインインし直すと使えます。");
            integrationSummary.push(downIntegration(row.name, "Google にサインインしていない（Settings › Customize でサインインが必要）"));
            continue;
          }
          // Drive binds eagerly: the resolution itself is this slice's
          // spend of the credential, recorded like a binding's (PR4).
          await recordIntegrationUse(admin, { ...auditUse, integrationId: row.id });
          for (const t of DRIVE_TOOLS) {
            if (integrationDefs.length >= MAX_TOOLS) break;
            const name = uniqueToolName(`${prefix}${INTEGRATION_SEPARATOR}${t.name}`, integrationTools);
            integrationTools.set(name, {
              integration: row, secret, session: null, drive: true,
              remote: { name: t.name, description: t.description, inputSchema: t.input_schema, readOnly: t.readOnly },
            });
            integrationDefs.push({ name, description: `[${row.name}] ${t.description}`.slice(0, 1024), input_schema: t.input_schema });
          }
          integrationSummary.push({ name: row.name, kind: "Google Drive", delegation: row.delegation, tools: DRIVE_TOOLS.length });
        } else if (row.kind === "mcp") {
          // With a manifest, only the MCP tools it declares, under its
          // commands' names and permissions — planned by the shared code
          // the AI panel uses too (_shared/integrationTools.ts). A manifest
          // is always present here: an untested MCP connection stayed
          // closed above. The plan comes from the cache while the cache
          // can vouch for it; a slice that must refresh pays for the
          // listing once, stores the plan for every later slice, and
          // keeps the session it opened as those tools' binding. All
          // other tools bind lazily when a call runs, so a slice no
          // longer re-reads every secret and re-opens every session
          // just to offer the tools.
          const offerPlanned = (planned: PlannedIntegrationTool[], bind: IntegrationTool["bind"]) => {
            let offered = 0;
            for (const p of planned) {
              if (integrationDefs.length >= MAX_TOOLS) break;
              integrationTools.set(p.name, { integration: row, remote: p.remote, command: p.command, manifest: manifest!, bind });
              integrationDefs.push({ name: p.name, description: p.description, input_schema: p.input_schema });
              offered++;
            }
            integrationSummary.push({ name: row.name, kind: "MCP", delegation: row.delegation, tools: offered, declared: !!manifest, guide: row.guide });
          };
          if (cached && planCacheState(cached, fingerprint, row.kind, Date.now()) === "use") {
            offerPlanned(adoptPlannedTools(cached.plan, integrationTools), lazyBinding(admin, row, { consumeStash: true, auditUse }));
          } else {
            let refreshed: { planned: PlannedIntegrationTool[]; bound: Promise<IntegrationBinding> } | null = null;
            try {
              const { data: raw } = await admin.rpc("get_integration_secret", { p_integration_id: row.id });
              const secret = await resolveCredential(admin, row, (raw as string | null) ?? null);
              if (isGithubOAuthRow(row) && !secret) {
                await addStep(admin, run.id, "error", `連携「${row.name}」は GitHub への接続が必要です`, "Settings › Customize で GitHub にサインインし直すと使えます。");
                integrationSummary.push(downIntegration(row.name, "GitHub にサインインしていない（Settings › Customize でサインインが必要）"));
                continue;
              }
              const session = new McpSession(row, secret);
              await session.initialize();
              const tools = await session.listTools();
              // The refresh opened an authenticated session with the
              // credential: a spend, recorded like a binding's (PR4).
              if (secret) await recordIntegrationUse(admin, { ...auditUse, integrationId: row.id });
              refreshed = {
                planned: planManifestTools(row, manifest, tools, integrationTools),
                bound: Promise.resolve<IntegrationBinding>({ secret, session }),
              };
            } catch (refreshError) {
              if (!cached) throw refreshError;
              // The stored plan still names what this connection
              // declared; the run offers it, bound lazily, and the
              // failure stays on the record — a refused credential is
              // the connection's state, not this run's.
              const message = errorMessage(refreshError);
              await addStep(admin, run.id, "error", `連携「${row.name}」の道具一覧を更新できませんでした`, `前回取得した一覧で続けます: ${message}`);
              if (isAuthFailure(message)) {
                await admin.from("integrations")
                  .update({ last_test: failedTestPatch((row as { last_test?: unknown }).last_test, message) })
                  .eq("id", row.id)
                  .or("last_test.is.null,last_test->>code.not.in.(oauth_expired,oauth_required,oauth_scope_missing)");
                await noteCredentialNeed(row as unknown as CaptureIntegrationRow, { ok: false, code: "auth_failed" });
                await recordIntegrationAuthFailure(admin, { spaceId: auditUse.spaceId, integrationId: row.id });
              }
            }
            if (refreshed) {
              await saveToolPlan(admin, row.id, fingerprint, refreshed.planned);
              const bound = refreshed.bound;
              offerPlanned(refreshed.planned, () => bound);
            } else if (cached) {
              offerPlanned(adoptPlannedTools(cached.plan, integrationTools), lazyBinding(admin, row, { consumeStash: true, auditUse }));
            }
          }
        } else if (manifest) {
          // An API with a manifest: its declared commands, never a raw
          // request. The plan is pure, so the cache only saves the
          // planning; the secret binds when a call runs.
          const bind = lazyBinding(admin, row, { consumeStash: true, auditUse });
          let planned: PlannedIntegrationTool[];
          if (cached && planCacheState(cached, fingerprint, row.kind, Date.now()) === "use") {
            planned = adoptPlannedTools(cached.plan, integrationTools);
          } else {
            planned = planManifestTools(row, manifest, null, integrationTools);
            await saveToolPlan(admin, row.id, fingerprint, planned);
          }
          for (const p of planned) {
            if (integrationDefs.length >= MAX_TOOLS) break;
            integrationTools.set(p.name, { integration: row, remote: null, command: p.command, manifest, bind });
            integrationDefs.push({ name: p.name, description: p.description, input_schema: p.input_schema });
          }
          integrationSummary.push({ name: row.name, kind: "API", delegation: row.delegation, tools: planned.length, declared: true, guide: row.guide });
        } else {
          const name = `${prefix}${INTEGRATION_SEPARATOR}http_request`;
          integrationTools.set(name, { integration: row, remote: null, bind: lazyBinding(admin, row, { consumeStash: true, auditUse }) });
          integrationDefs.push({
            name,
            description: `[${row.name}] ${row.description ?? ""} の API（base: ${row.endpoint}）に HTTP リクエストを送る。GET / HEAD は読み取り、それ以外は書き込み。`.slice(0, 1024),
            input_schema: HTTP_REQUEST_SCHEMA as unknown as Record<string, unknown>,
          });
          integrationSummary.push({ name: row.name, kind: "API", delegation: row.delegation, tools: 1 });
        }
      } catch (e) {
        const message = errorMessage(e);
        await addStep(admin, run.id, "error", `連携「${row.name}」に接続できませんでした`, message);
        // A refused credential is the connection's state, not this run's:
        // the connector shows it, so a person knows to sign in again.
        if (isAuthFailure(message)) {
          await admin.from("integrations")
            .update({ last_test: failedTestPatch((row as { last_test?: unknown }).last_test, message) })
            .eq("id", row.id)
            .or("last_test.is.null,last_test->>code.not.in.(oauth_expired,oauth_required,oauth_scope_missing)");
          await noteCredentialNeed(row as unknown as CaptureIntegrationRow, { ok: false, code: "auth_failed" });
          await recordIntegrationAuthFailure(admin, { spaceId: auditUse.spaceId, integrationId: row.id });
        }
        integrationSummary.push(downIntegration(row.name, isAuthFailure(message)
          ? (row.auth_type === "oauth" ? "認証が切れている（Settings › Customize でサインインし直す必要がある）" : "認証に失敗した（Settings › Customize で認証情報を直す必要がある）")
          : `接続できない: ${message.slice(0, 200)}`));
      }
    }
    // A connector the definition names but this Space has not enabled: the
    // run goes on without it, and both the person and the agent are told.
    const missingNamed: string[] = [];
    for (const name of wantedConnectors) {
      if (matchedConnectors.has(name)) continue;
      missingNamed.push(name);
      await addStep(admin, run.id, "error", `定義が使うコネクタ「${name}」につながっていません`, "「# 使うコネクタ」に書かれたコネクタが、この Space で有効になっていません。Settings › Customize で有効にするか、定義から外してください。");
      integrationSummary.push(downIntegration(name, "定義に書かれているが、この Space で有効な接続がない"));
    }
    // The step above lives inside this run's panel; the ask itself belongs
    // on the Element, where a person can act on it — once per run (its
    // first slice), however the run was started, a person pressing Start
    // or the engine advancing work on its own alike. The run still goes
    // on without the tools; this says plainly that it is doing so, and
    // what would give them back.
    if (missingNamed.length && !run.transcript) {
      await admin.from("element_comments").insert({
        element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
        content: `**接続待ち** — 定義が使うコネクタ「${missingNamed.join("」「")}」がこの Space で未接続のため、その道具なしで実行しています。接続すると次回から使えます（Settings › Customize、または Portfolio の会話から接続できます）。`,
      }).then(() => {}, () => {});
    }
  }

  // A definition test run's tools (B14 §4.1, the assembly-side second
  // defence): every integration tool is re-pointed at the replay
  // transport, and its binding is replaced with a named refusal — so
  // even a path that resolved a binding outside the executor would
  // fail loudly instead of spending a credential. The executor's own
  // replay branch (integrationTools.ts) is the seam every dispatch
  // actually crosses; this attach makes the run's whole toolset
  // replay-shaped, eagerly held secrets included.
  if (testTransport) {
    const transport = testTransport;
    const replayOnlyBinding = (): Promise<never> =>
      Promise.reject(new Error("replay-only binding: a definition test run never resolves a real binding"));
    for (const [name, it] of integrationTools) {
      integrationTools.set(name, {
        ...it, replay: transport, bind: replayOnlyBinding,
        secret: undefined, session: undefined, binding: undefined,
      });
    }
  }

  // The tool list is frozen at the first slice: later slices send the same
  // definitions (thinking blocks are bound to that prefix). A tool whose
  // integration went away since answers with an error instead.
  // The browser on the person's own computer, when they run one and it is on.
  // A Space run uses that Space's accepted runner. A personal Element has
  // no Space by design, so it may use a runner the same person accepted;
  // Space credentials remain unavailable to it below.
  let runnerQuery = run.triggered_by
    ? admin.from("assets").select("id, name, manifest, last_seen_at")
      .eq("status", "active").eq("claimed_by", run.triggered_by)
    : null;
  if (runnerQuery && run.activity_space_id) runnerQuery = runnerQuery.eq("activity_space_id", run.activity_space_id);
  const { data: runnerRows } = runnerQuery
    ? await runnerQuery.order("last_seen_at", { ascending: false }).limit(10)
    : { data: [] };
  const runner = pickRunner((runnerRows ?? []) as RunnerRow[], Date.now());
  if (runner) integrationSummary.push({ name: `この人の PC のブラウザ（${runner.name}、${runnerCanWrite(runner) ? "フォーム送信・発注・予約可" : "読み取りのみ"}）`, kind: "PC", delegation: runnerCanWrite(runner) ? "full_delegation" : "read_only", tools: RUNNER_TOOLS.length + 1 });
  // ── The machine (coding PR1): a workspace exists only where the
  // run's definition declares one — never merely because a shell
  // runner happens to be online. The declaration (parsedAll.machine)
  // is fulfilled by exactly one binding, recorded in run_workspaces:
  // a managed sandbox the server provisioned for THIS run (per-run,
  // destroyed at run end, egress the declared list, caps enforced),
  // or — only when the definition allows a standing machine — an
  // isolated runner on the person's own infrastructure. A runner the
  // server provisioned for another run never fulfils this one.
  // The binding's facts price the machine calls in kindOf below:
  // the old blanket "a disposable machine changes nothing outside
  // itself, therefore read" holds only while the invariants do.
  const machineReq = parsedAll?.machine ?? null;
  let machine: RunnerRow | null = null;
  let machineFacts: MachineBindingFacts | null = null;
  let machineOffered = false;
  let machineWorkspace: { deadlineMs: number | null } | null = null;
  if (machineReq && run.activity_space_id && run.triggered_by) {
    const getEnv = (k: string) => Deno.env.get(k);
    const rows = (runnerRows ?? []) as RunnerRow[];
    const assetOnline = (r: RunnerRow | null | undefined): r is RunnerRow =>
      !!r && !!r.last_seen_at && Date.now() - new Date(r.last_seen_at).getTime() <= RUNNER_ONLINE_MS;
    const fetchAsset = async (id: string): Promise<RunnerRow | null> => {
      const inRows = rows.find((r) => r.id === id);
      if (inRows) return inRows;
      const { data } = await admin.from("assets").select("id, name, manifest, last_seen_at").eq("id", id).maybeSingle();
      return (data as RunnerRow | null) ?? null;
    };
    const bindMachine = (asset: RunnerRow, facts: MachineBindingFacts, deadlineMs: number | null) => {
      machine = asset;
      machineFacts = facts;
      machineOffered = true;
      machineWorkspace = { deadlineMs };
      integrationSummary.push({ name: `使い捨ての仮想マシン（${asset.name}）`, kind: "VM", delegation: "full_delegation", tools: MACHINE_TOOLS.length });
    };
    let machineHandled = false;
    try {
      const live = await loadLiveWorkspace(admin, run.id).catch(() => null);
      if (live?.cls === "managed") {
        machineHandled = true;
        machineOffered = true;
        machineWorkspace = { deadlineMs: live.deadline ? new Date(live.deadline).getTime() : null };
        const asset = live.assetId ? await fetchAsset(live.assetId).catch(() => null) : null;
        if (assetOnline(asset)) {
          const ready = live.status === "ready"
            ? live
            : await markWorkspaceReady(admin, getEnv, a.supabaseUrl, live).catch(() => live);
          bindMachine(asset, {
            cls: "managed", credentialFree: "server",
            egressDeclared: ready.egressDeclared, egressEnforced: ready.egressEnforced,
          }, machineWorkspace.deadlineMs);
        } else if (!run.transcript) {
          await addStep(admin, run.id, "status", "ワークスペースを用意しています", "定義が宣言した実行環境（使い捨ての仮想マシン）をこの実行専用に用意しています。準備ができ次第、この実行の中で使えるようになります。");
        }
      } else if (live?.cls === "standing" && live.assetId) {
        machineHandled = true;
        const asset = await fetchAsset(live.assetId).catch(() => null);
        if (assetOnline(asset) && pickRunner([asset], Date.now(), "shell")) {
          bindMachine(asset, {
            cls: "standing", credentialFree: "self-reported",
            egressDeclared: live.egressDeclared, egressEnforced: false,
          }, null);
        }
      } else if (!live) {
        // A standing machine may fulfil the requirement when the
        // definition allows one. Provisioned assets are bound to
        // their own run and are never candidates here.
        const standing = machineReq.disposal === "any"
          ? pickRunner(rows.filter((r) => !provisionedRunIdOf(r.manifest)), Date.now(), "shell")
          : null;
        if (standing) {
          machineHandled = true;
          await recordStandingBinding(admin, {
            runId: run.id, spaceId: run.activity_space_id, assetId: standing.id, requirement: machineReq,
          }).catch(() => null);
          bindMachine(standing, {
            cls: "standing", credentialFree: "self-reported",
            egressDeclared: machineReq.egress, egressEnforced: false,
          }, null);
        } else if (!run.rehearsal) {
          machineHandled = true;
          // Managed provisioning. A rehearsal never mints a real
          // sandbox: its machine calls are recorded, not run, and a
          // trial must not spend the Space's sandbox budget.
          const ensured = await ensureManagedWorkspace(admin, getEnv, {
            runId: run.id, spaceId: run.activity_space_id, starterId: run.triggered_by,
            requirement: machineReq, supabaseUrl: a.supabaseUrl, now: new Date(),
          }).catch(() => null);
          if (!ensured) {
            integrationSummary.push(downIntegration("ワークスペース", "用意に失敗したため、この実行では仮想マシンを使えません"));
          } else if (ensured.state === "not_configured") {
            integrationSummary.push(downIntegration("ワークスペース", "サーバーにワークスペースの接続設定がないため使えません"));
            if (!run.transcript) await addStep(admin, run.id, "error", "定義が宣言したワークスペースを用意できません", "ワークスペースのサービスがサーバーに設定されていないため、この実行では仮想マシンを使えません（サーバー側の設定: SPRITES_API_TOKEN）。");
          } else if (ensured.state === "runner_bundle_missing") {
            integrationSummary.push(downIntegration("ワークスペース", "ランナーの配布先がサーバーに設定されていないため使えません"));
            if (!run.transcript) await addStep(admin, run.id, "error", "定義が宣言したワークスペースを用意できません", "ランナーの配布先がサーバーに設定されていないため、この実行では仮想マシンを使えません（サーバー側の設定: WORKSPACE_RUNNER_URL）。");
          } else if (ensured.state === "refused") {
            const why = ensured.reason === "concurrency"
              ? `この Space で同時に動いているワークスペースが上限（${DEFAULT_WORKSPACE_CAPS.maxConcurrentPerSpace}）に達しているため、新しいワークスペースは用意できませんでした。`
              : `この Space の今月のワークスペース費用が上限（$${DEFAULT_WORKSPACE_CAPS.monthlySpendCapUsd}）に達しているため、新しいワークスペースは用意できませんでした。`;
            integrationSummary.push(downIntegration("ワークスペース", why));
            if (!run.transcript) await addStep(admin, run.id, "error", "定義が宣言したワークスペースを用意できません", why);
          } else if (ensured.state === "failed") {
            integrationSummary.push(downIntegration("ワークスペース", "用意に失敗したため、この実行では仮想マシンを使えません"));
            if (!run.transcript) await addStep(admin, run.id, "error", "定義が宣言したワークスペースを用意できません", `ワークスペースの用意に失敗しました（理由コード: ${ensured.code}）。`);
          } else {
            // Provisioning is under way (or was, from an earlier
            // slice): the tools join the list now — the tool list
            // freezes at this slice — and a bounded wait gives the
            // runner a chance to answer before the run goes on.
            machineOffered = true;
            machineWorkspace = { deadlineMs: ensured.record.deadline ? new Date(ensured.record.deadline).getTime() : null };
            if (!run.transcript) await addStep(admin, run.id, "status", "ワークスペースを用意しています", "定義が宣言した実行環境（使い捨ての仮想マシン）をこの実行専用に用意しています。準備ができ次第、この実行の中で使えるようになります。");
            if (ensured.record.assetId) {
              const waitUntil = Date.now() + WORKSPACE_READY_WAIT_MS;
              let asset = await fetchAsset(ensured.record.assetId).catch(() => null);
              while (!assetOnline(asset) && Date.now() < waitUntil) {
                await new Promise((r) => setTimeout(r, 3_000));
                asset = await fetchAsset(ensured.record.assetId).catch(() => null);
              }
              if (assetOnline(asset)) {
                const ready = await markWorkspaceReady(admin, getEnv, a.supabaseUrl, ensured.record).catch(() => ensured.record);
                bindMachine(asset, {
                  cls: "managed", credentialFree: "server",
                  egressDeclared: ready.egressDeclared, egressEnforced: ready.egressEnforced,
                }, machineWorkspace.deadlineMs);
              }
            }
          }
        }
      }
    } catch (e) {
      // A workspace problem never breaks the run: it goes on
      // without the machine, and the record (or its absence) says why.
      console.error("clay: workspace resolution failed", errorMessage(e));
      machine = null;
      machineFacts = null;
    }
    // A record left by a provisioning that failed on an earlier
    // slice: the down-note stands, no second attempt this run.
    if (!machineHandled) {
      const latest = await loadLatestWorkspace(admin, run.id).catch(() => null);
      if (latest?.status === "failed") {
        integrationSummary.push(downIntegration("ワークスペース", "用意に失敗したため、この実行では仮想マシンを使えません"));
      }
    }
  }

  // A connection's tools load when the model searches for them, once there are many.
  const eagerTools = new Set(["save_artifact", "finish"]);
  const rawBaseTools: RunToolDef[] = baseAgentTools()
    // A definition that restricts the web restricts every outside read:
    // socialSearch and imageSearch fetch public APIs directly, so they leave with the
    // web tools rather than walking around the policy.
    .filter((t) => !(parsedAll?.webPolicy && (t.name === "socialSearch" || t.name === "imageSearch" || t.name === "placeSearch" || t.name === "realtimeInfo")))
    .map((t) => !external && eagerTools.has(t.name) ? { ...t, eagerInputStreaming: true } : t);
  const liveTools: RunToolDef[] = withDeferral(
    [
      ...rawBaseTools,
      ...(!external ? [RUN_SAVE_GENERATED_FILE_TOOL] : []),
      ...(parsed?.metric ? [ROUND_TOOL] : []),
      ...(runner ? [...RUNNER_TOOLS, COMMITMENT_EVIDENCE_TOOL] : []),
      ...(machineOffered ? MACHINE_TOOLS : []),
    ],
    integrationDefs,
  );
  const tools: RunToolDef[] = run.transcript?.tools?.length ? run.transcript.tools : liveTools;
  const kindOf = (name: string): ToolKind => {
    // A sign-in submits a form with a stored credential: an effect in
    // the world, not a read. It is the one runner call the approval
    // gate may hold (D6 — the ask mode's first-ever card; the gate
    // below decides, this only lets it be asked).
    if (name === SIGN_IN_TOOL) return "write";
    // A question files a ticket and rests the run (B12): its own
    // kind, so the loop can hold the turn for the person's answer
    // rather than for an approval.
    if (name === "ask_question") return "question";
    if (name === "saveGeneratedFile" || name === "record_commitment") return "internal";
    const base = baseKindOf(name);
    // A catalog tool whose calls may wait for approval (a Portfolio write) goes
    // through the approval path; needsApproval decides each call.
    if (base === "board" && mayNeedApproval("element", name)) return "write";
    if (base) return base;
    // The browser runner only reads unless its owner started it to
    // write. A machine's calls are priced from the binding's
    // invariants (workspaces.ts machineCallKind): "read" only while
    // the workspace holds no credential, its egress is the
    // definition's declared list, and it is per-run disposable (or
    // the definition waived disposal). A binding that fails one
    // makes the calls ask like writes, judged one by one by the
    // approval machinery — the classification is re-earned per
    // binding, not inherited from the tool's shape.
    if (isMachineTool(name)) return machineFacts && machineReq ? machineCallKind(machineFacts, machineReq) : "read";
    if (isRunnerTool(name)) return "read";
    return "write"; // decided per call below
  };
  // Sign-in resolutions the D6 gate made for this slice's calls,
  // keyed by call id: the card is built from the same server facts
  // the gate judged, and the executor reuses the resolution instead
  // of probing twice in one turn. A decided call arrives in a later
  // invocation with an empty map — it resolves fresh and binds to
  // the card it rode on (callSignIn).
  const signInGate = new Map<string, SignInTarget>();

  /** What the approval card is told about one call — the shared builder in
   *  _shared/integrationTools.ts, so the run's card and the panel's agree. */
  const approvalDisplayFor = (c: ToolCall): ApprovalDisplay => {
    if (c.name === SIGN_IN_TOOL) {
      const t = signInGate.get(c.id);
      if (t?.stored) {
        return signInDisplayFor(c, { origin: t.origin, username: t.stored.username, runnerName: runner?.name ?? "PC のブラウザ" });
      }
    }
    return approvalDisplayForCall(integrationTools, c);
  };

  // ── The approval mode, composed over the policy's verdicts ───────────
  // The verdict and the mode composition live in _shared/approvalPolicy.ts;
  // what is gathered here, once per call and shared by the loop's gate and
  // its executor, is the facts this run has for the call. A deny the gate
  // answered is refused by the executor wrapper below; an ask the free
  // mode lifted is recorded there as a policy approval as it runs.
  const mode = a.approvalMode;
  // Graduated autonomy (B7): the Space's standing auto grants, loaded
  // once for the run and composed into each manifest call's facts —
  // a grant can only lift the one ask approvalPolicy's grantLiftable
  // names, and an unread grant table answers empty (no grant: the
  // safe side).
  const autonomyGrants = run.activity_space_id
    ? await loadAutonomyGrantFacts(admin, run.activity_space_id)
    : new Map<string, { lane: 1 | 2; clean: number }>();
  const verdicts = new Map<string, { base: ApprovalVerdict; final: ApprovalVerdict; lift: "track-record" | null }>();
  // B10: the calls this slice's fence refused — their ids, so the
  // deny delivery answers with the fence's own wording (the chain
  // reason is the recorded one when a call is refused twice over),
  // and their count, which the verdict record seals.
  const chainDeniedCalls = new Set<string>();
  let chainDeniedCount = 0;
  const factsForCall = (call: ToolCall, opts?: { noChain?: boolean }): ApprovalFacts => {
    // Clayware's own operations: the Element entry's policy decides each call.
    if (isCatalogTool(call.name)) {
      const tool = catalogTool(call.name);
      return { catalogDecision: tool ? decideCall("element", tool, call.input) : "allow", isWrite: true, isRead: false };
    }
    // The facts are gathered by the shared adapter (_shared/integrationTools.ts).
    const it = integrationTools.get(call.name);
    const facts = integrationApprovalFacts(it, call, kindOf(call.name) === "write");
    facts.autonomyGrant = grantFactFor(autonomyGrants, it?.integration.id, it?.command?.name);
    // B10: the chain fact, composed from the run's ROW scope for
    // every integration call — this composition point is the whole
    // enforcement: approvalVerdict judges it first, and nothing
    // downstream (mode, delegation, rule, grant, plan) can lift the
    // deny it returns. The compensation pass asks for noChain
    // verdicts (see compensationDeps): an undo is the clean-up of
    // an act already inside the fence, not a new act — its command
    // may legitimately sit outside the scope its write stood in.
    if (runScope && !opts?.noChain) {
      const chainFact = chainFactFor(runScope, it, call);
      if (chainFact) {
        facts.chain = chainFact;
        if (!chainFact.inScope) chainDeniedCalls.add(call.id);
      }
    }
    return facts;
  };
  const verdictForCall = (call: ToolCall, opts?: { noChain?: boolean }): { base: ApprovalVerdict; final: ApprovalVerdict; lift: "track-record" | null } => {
    const key = opts?.noChain ? `${call.id} (compensation)` : call.id;
    let v = verdicts.get(key);
    if (!v) {
      const facts = factsForCall(call, opts);
      // D1: chain_scope fence applies even when PERMISSION_ZERO is enabled —
      // an out-of-scope delegated run call is always denied before approvalPolicy.
      if (facts.chain && !facts.chain.inScope) {
        v = { base: "deny", final: "deny", lift: null };
      } else {
        v = verdictWithAutonomy(facts, mode);
      }
      verdicts.set(key, v);
    }
    return v;
  };

  // ── Disclosure: a lifted write announces itself ──────────────────────
  // A call full delegation let run unasked (liftOf) leaves no approval
  // row — by design, every write on such a connection is lifted, and
  // per-call rows would flood the audit with the connection's normal
  // operation. What it leaves instead is one trace step per turn-batch,
  // written when the batch lands, so the run's surface and the audit
  // answer "what ran without asking, and why was that allowed". The
  // free mode's lifts are a different record (its policy approvals,
  // below); a call whose own verdict never asked is never one of those.
  const liftedDisplays: ApprovalDisplay[] = [];
  const flushLifted = async () => {
    if (!liftedDisplays.length) return;
    const batch = liftedDisplays.splice(0, liftedDisplays.length);
    const names = [...new Set(batch.map((d) => d.integration))];
    await addStep(admin, run.id, "approval", `確認なしで実行（全委任）: ${approvalSummary(batch)}`,
      `${names.map((n) => `連携「${n}」`).join("、")}は全委任のため、承認を求めずに実行しました。`);
  };

  // ── Executors ───────────────────────────────────────────────────────────
  // The Sub-elements of this Element (Elements whose parent it is): the only
  // ones complete_subelement may close.
  const subelementIds = new Set<string>();
  {
    const { data: subs } = await userDb.from("elements").select("id").eq("parent_id", run.element_id);
    for (const s of subs ?? []) subelementIds.add(s.id as string);
  }

  // The run's verify accounting (B2): every read-back a declared write
  // carries is counted here as it lands — the tally the verdict record
  // seals at the finish, beside the claim accounting.
  let verifyTally: VerifyTally = emptyVerifyTally();

  // The compensation context (B9): call id → the write_compensations
  // row this call compensates. Set for the calls a compensation pass
  // or a person's batch decision drives (the pass's executeUndo wraps
  // its call; a standing compensation pending seeds it at entry), so
  // the record stage below writes those executions as the rollback's
  // own rows — a compensation never earns a compensation.
  const compensationOfCall = new Map<string, string>();

  // ── Failure policy (B13) ─────────────────────────────────────────
  // The Space's installed exception entries, read at assembly beside
  // the integrations (§5.5): the enabled installs joined to their
  // catalog items, in the catalog's order (sort, then install time),
  // each payload read through parseExceptionEntry — an unreadable
  // payload is no entry at all (fail closed; the breakage is Clayware's
  // own content, so it is logged, never stepped onto the run). The
  // definition's exceptions section narrows the consulted set here,
  // once, so everything after — the call seam's retries, the
  // compensation seam, the settle — resolves over the same set, and
  // resolution from here to the settle is pure over it.
  const failureEntries: readonly InstalledExceptionEntry[] = await (async (): Promise<InstalledExceptionEntry[]> => {
    if (!run.activity_space_id) return [];
    try {
      const { data } = await admin.from("space_exception_installs")
        .select("catalog_item_id, version, created_at, catalog_items!inner(id, name, payload, sort)")
        .eq("activity_space_id", run.activity_space_id).eq("enabled", true);
      type InstallRow = {
        catalog_item_id: string; version: number; created_at: string;
        catalog_items: { id: string; name: string; payload: unknown; sort: number };
      };
      const rows = ((data ?? []) as unknown as InstallRow[])
        .sort((x, y) => (x.catalog_items.sort - y.catalog_items.sort) || x.created_at.localeCompare(y.created_at));
      const entries: InstalledExceptionEntry[] = [];
      for (const row of rows) {
        const parsed = parseExceptionEntry(row.catalog_items.payload);
        if (!parsed) {
          console.warn(`failure policy: exception entry ${row.catalog_items.id} has an unreadable payload; treated as not installed`);
          continue;
        }
        entries.push({
          id: row.catalog_items.id, name: row.catalog_items.name, version: row.version,
          match: parsed.match, rows: parsed.rows,
        });
      }
      return narrowEntriesByExceptions(parsedAll, entries);
    } catch {
      return [];
    }
  })();
  const failureSource = failurePolicySource({ definition: parsedAll, entries: failureEntries });

  // The run's failure counts by class — the give-up judgement's
  // material (§6.2). Seeded once from the call log's settled attempts
  // (the log's rows are per attempt, so the counts are per attempt
  // too) and grown in memory as each attempt settles, so a cap the
  // definition declares is a cap on the RUN's failures, across turns
  // and slices alike.
  const failureCounts = new Map<FailureClass, number>();
  {
    try {
      const { data } = await admin.from("integration_call_log")
        .select("failure_class").eq("run_id", run.id).eq("ok", false).limit(1000);
      for (const r of (data ?? []) as { failure_class: string | null }[]) {
        if (isFailureClass(r.failure_class)) {
          failureCounts.set(r.failure_class, (failureCounts.get(r.failure_class) ?? 0) + 1);
        }
      }
    } catch { /* the counts are a judgement's material, never the run's life */ }
  }
  let giveUpFired = null as { failureClass: FailureClass; count: number } | null;
  const currentGiveUp = (): { failureClass: string; detail: string } | null => {
    if (giveUpFired) {
      return {
        failureClass: giveUpFired.failureClass,
        detail: `失敗時の扱いにより諦めました: ${giveUpFired.failureClass} の失敗が ${giveUpFired.count} 回に達しました。`,
      };
    }
    for (const [cls, count] of failureCounts) {
      if (!count) continue;
      const policy = resolveFailurePolicy({ class: cls, definition: parsedAll, entries: failureEntries });
      if (policy.giveUpAfter != null && count >= policy.giveUpAfter) {
        giveUpFired = { failureClass: cls, count };
        return {
          failureClass: cls,
          detail: `失敗時の扱いにより諦めました: ${cls} の失敗が ${count} 回に達しました（上限 ${policy.giveUpAfter} 回 — ${POLICY_LAYER_LABEL[policy.source.giveUpAfter]}）。`,
        };
      }
    }
    return null;
  };

  const callIntegration = async (call: ToolCall): Promise<{ content: string; is_error?: boolean; verify?: VerifyCheck }> => {
    const it = integrationTools.get(call.name);
    if (!it) return { content: "Unknown tool.", is_error: true };
    // The call itself is the shared executor (deny rules re-checked at the
    // moment it runs, declared commands mapped to their requests); linking
    // the GitHub pulls it opened to this run's Element stays the run's own
    // post-step.
    //
    // ── B13: the failure record, and the engine's own retry ────────
    // Each attempt is dispatched, judged and recorded on its own: the
    // call log's rows are per attempt, so a retried call costs its
    // attempts against the breaker and the give-up count too. The
    // side effects below this loop — the compensation record, the
    // verify tally, the auth handling — belong to the call's OUTCOME:
    // they run once, on the final attempt, exactly as they did when
    // one dispatch was the whole story. The retry itself is floored
    // by the engine under any declared number: reads only (a write is
    // never re-run on a guess), never the connection's refusal, never
    // a write that verifiably landed — duplicate submission is the
    // failure a retry must never cause.
    const callEffect: "read" | "write" = integrationCallIsRead(it, call) ? "read" : "write";
    const failureMatch = {
      destination: [
        it.integration.name,
        (() => { try { return new URL(it.integration.endpoint).host; } catch { return null; } })(),
        it.command ? targetKeyOf(it.command, call.input) : null,
      ],
      tool: it.command?.name ?? it.remote?.name ?? null,
    };
    let r: { text: string; isError?: boolean; verify?: VerifyCheck; thrown?: boolean; replayed?: boolean } = { text: "", isError: true, thrown: true };
    let lastClass: CallFailureClass | null = null;
    let attempts = 0;
    while (true) {
      attempts++;
      try {
        r = await executeIntegrationTool(it, call);
      } catch (e) {
        // executeIntegrationTool answers failures as results; a throw
        // is a transport-level break (a refused binding, a rejected
        // egress) — the call's own failure result, judged like any
        // other. The result the model sees loses only the "Error: "
        // prefix the throw used to add; the fact is the same.
        r = { text: errorMessage(e), isError: true, thrown: true };
      }
      lastClass = classifyCallFailure({
        effect: callEffect, isError: !!r.isError, verify: r.verify ?? null,
        text: r.text, thrown: r.thrown === true,
      });
      // The record stage (B11): every dispatched manifest-command call
      // settles one row in the circuit breaker's evidence log — reads
      // and writes, landed or failed — before any later gate reads it
      // back. Verify read-backs never pass through here (they recurse
      // inside the executor), so a declared write counts once, as
      // itself. Best effort by construction (recordIntegrationCall
      // swallows its failures): the record is evidence, not the act.
      // A replayed answer (B14) records NOTHING here: the fixture's
      // exchanges are another run's past, and counting them would
      // feed the breakers, the autonomy track records and B13's
      // classification tallies a call that never reached a service.
      if (it.command && run.activity_space_id && !r.replayed) {
        await recordIntegrationCall(admin, {
          runId: run.id, spaceId: run.activity_space_id, integrationId: it.integration.id,
          commandName: it.command.name, isWrite: it.command.effect === "write", ok: !r.isError,
          targetKey: it.command.effect === "write" ? targetKeyOf(it.command, call.input) : null,
          failureClass: lastClass,
        });
      }
      if (lastClass) failureCounts.set(lastClass, (failureCounts.get(lastClass) ?? 0) + 1);
      if (!r.isError || !lastClass) break;
      const policy = resolveFailurePolicy({
        class: lastClass, definition: parsedAll, entries: failureEntries, match: failureMatch,
      });
      const mayRetry = callEffect === "read"
        && (FAILURE_RETRYABLE_CLASSES as readonly string[]).includes(lastClass)
        && attempts - 1 < policy.retry;
      if (!mayRetry) break;
      failureRetriesTotal++;
      if (attempts === 1) {
        // One step per call that retried, not per attempt: the run
        // reads as "this call was retried", the attempts live in the
        // call log.
        await addStep(admin, run.id, "action",
          `失敗した読み取りを再試行します: ${operationOf(it, call.input)}`,
          `失敗の種類: ${lastClass} — ${POLICY_LAYER_LABEL[policy.source.retry]}の再試行（最大 ${policy.retry} 回）に従い、もう一度試します。`);
      }
      const backoff = FAILURE_RETRY_BACKOFF_MS[Math.min(attempts - 1, FAILURE_RETRY_BACKOFF_MS.length - 1)];
      await new Promise((res) => setTimeout(res, backoff));
    }
    // The compensation record (B9): a write that landed and whose
    // command declares an undo leaves its payload here, resolved
    // from this call's actual arguments and result — bound at the
    // moment of the act, so a later failure rolls back from the
    // record, never from a re-derivation. A call driven BY a
    // compensation (its id is in compensationOfCall) leaves the
    // rollback's own record instead. A payload that could not be
    // recorded is said on the run, not silenced: a write its run
    // believes rollback-able must not quietly be otherwise. A
    // replayed result (B14) records nothing either: a test run lands
    // no writes, so its compensation set is empty by construction.
    if (it.command && it.command.effect === "write" && !r.replayed) {
      const compOf = compensationOfCall.get(call.id);
      if (compOf) {
        await recordCompensationExecution(admin, {
          runId: run.id, spaceId: run.activity_space_id, elementId: run.element_id,
          integrationId: it.integration.id, commandName: it.command.name, toolUseId: call.id,
          input: call.input, targetKey: targetKeyOf(it.command, call.input), compensatesId: compOf,
          ok: !r.isError, verify: r.verify,
          reason: r.isError ? `実行エラー: ${r.text.slice(0, 200)}` : null,
        });
      } else if (!r.isError && it.command.undo) {
        const recorded = await recordWriteCompensation(admin, {
          runId: run.id, spaceId: run.activity_space_id, elementId: run.element_id,
          integrationId: it.integration.id, command: it.command, manifest: it.manifest ?? null,
          toolUseId: call.id, writeInput: call.input, resultText: r.text, verify: r.verify,
        });
        if (!recorded) {
          await addStep(admin, run.id, "error", "補償の記録を残せませんでした",
            `${it.integration.name}: ${operationOf(it, call.input)} — この書き込みは、実行が失敗しても巻き戻しできません。`);
        }
      }
    }
    if (!r.replayed && r.isError && isCredentialRefusal(r.text)) {
      // A credential refused at call time (isCredentialRefusal: never a
      // bare 403 — scope, share, quota or rate limit — that a new
      // sign-in or credential cannot fix) is the connection's state,
      // not just this call's: record it on the row (assembly does the
      // same for its own refusals) and raise the capture need from
      // that fact — later calls to this connection fail the same way
      // until a person answers the card. The creator dedups, so a
      // run full of failing calls raises one ask. A REPLAYED auth
      // failure (B14) is none of this: it is a recorded past fact
      // about the source run, not the connection's current state —
      // acting on it would raise a live password ask out of a test.
      await admin.from("integrations")
        .update({ last_test: failedTestPatch((it.integration as { last_test?: unknown }).last_test, r.text) })
        .eq("id", it.integration.id)
        .or("last_test.is.null,last_test->>code.not.in.(oauth_expired,oauth_required,oauth_scope_missing)");
      await noteCredentialNeed(it.integration as unknown as CaptureIntegrationRow, { ok: false, code: "auth_failed" });
      if (run.activity_space_id) {
        await recordIntegrationAuthFailure(admin, { spaceId: run.activity_space_id, integrationId: it.integration.id });
      }
    }
    if (r.verify) {
      // The read-back's outcome is a first-class entry in the run's
      // trace, whatever it found — match, mismatch, or unverifiable.
      verifyTally = tallyVerify(verifyTally, r.verify);
      const op = operationOf(it, call.input);
      if (r.verify.ok) {
        await addStep(admin, run.id, "action", `読み戻し確認: ${op}`, "書き込み後の状態が意図と一致しました。");
      } else if (r.verify.unverified) {
        await addStep(admin, run.id, "action", `読み戻し確認ができませんでした: ${op}`, r.verify.unverified);
      } else {
        await addStep(admin, run.id, "action", `読み戻し確認で不一致: ${op}`, verifyDiffText(r.verify.diff ?? []));
        // Graduated autonomy (B7): the mismatch is this command's
        // first incident — its earned grant is revoked here, in the
        // same flow that records the result, so the very next call
        // asks again. (The write itself stands; B2's rule — demotion
        // is about asking again, not undoing.)
        if (it.command && run.activity_space_id) {
          await revokeAutonomyForIncident(admin, {
            spaceId: run.activity_space_id, integrationId: it.integration.id, action: it.command.name,
            kind: "verify_mismatch", runId: run.id,
          });
        }
      }
    }
    if (!r.isError && isGithubRow(it.integration) && it.remote && /^(create|update)_pull_request$/i.test(it.remote.name)) {
      // The token the call ran with: bindingOf returns the binding the
      // executor just resolved (memoized on the tool for this slice).
      const binding = await bindingOf(it).catch(() => null);
      await linkOpenedPulls(r.text, binding?.secret ?? null);
    }
    // When retries happened and the call still failed, the model is
    // told so in the result itself: it must not re-issue the same
    // call on its own loop — the engine already spent the declared
    // patience on it.
    const retriesMade = attempts - 1;
    const content = r.isError && retriesMade > 0 && lastClass
      ? `${r.text}（失敗時の扱いにより ${retriesMade} 回再試行しました: ${lastClass}）`
      : r.text;
    return { content, ...(r.isError ? { is_error: true } : {}), ...(r.verify ? { verify: r.verify } : {}) };
  };

  // A pull request the agent opened (or updated) through GitHub becomes one of
  // the Element's code changes, so the team can read its diff against the
  // intent. A failure here never fails the call that opened it.
  const linkedPulls = new Set<string>();
  const linkOpenedPulls = async (text: string, token: string | null) => {
    for (const ref of pullUrlsIn(text).slice(0, 3)) {
      const key = `${ref.repo}#${ref.number}`;
      if (linkedPulls.has(key)) continue;
      linkedPulls.add(key);
      try {
        const pull = await withGithubToken([token, null], (t) => fetchPull(ref, t));
        await upsertCodeChange(admin, run.element_id, ref, pull, { linkedBy: user.id, via: "agent", runId: run.id });
        await addStep(admin, run.id, "artifact", `コード変更を紐付けました: ${key}`, pull.title);
      } catch (e) {
        await addStep(admin, run.id, "error", `PR ${key} を Element に紐付けられませんでした`, errorMessage(e));
      }
    }
  };

  // The coding publish's landing, recorded (coding PR3, design §8):
  // the PR the publish opened becomes a created entity on the run —
  // the step carries the extractor's record (the code_changes row
  // the call seam just linked, read back by its identity), and the
  // run's panel draws the card from it, re-reading the row live for
  // the PR's state. The link step above already named the PR; this
  // step is its card. A landing whose link could not be read back
  // still names the PR by its URL — the publish happened; only the
  // card's live read is missing, and the step says which.
  const notePublishLanded = async (resultText: string): Promise<void> => {
    const ref = pullUrlsIn(resultText)[0];
    if (!ref) {
      await addStep(admin, run.id, "error", "PR の URL を公開結果から読み取れませんでした", resultText.slice(0, 300));
      return;
    }
    let entity: ReturnType<typeof pullRequestCreatedOf>;
    if (run.element_id) {
      const { data: change } = await admin.from("code_changes")
        .select("id, title, url, repo, number, state")
        .eq("element_id", run.element_id).eq("repo", ref.repo).eq("number", ref.number).maybeSingle();
      entity = change ? pullRequestCreatedOf(change as Record<string, unknown>) : undefined;
    }
    await addStep(admin, run.id, "pull_request", `PR を開きました: ${ref.repo}#${ref.number}`,
      entity ? JSON.stringify({ created: [entity] }) : `https://github.com/${ref.repo}/pull/${ref.number}`);
  };

  // A call to the person's PC: queued for its runner, answered within a
  // minute or given up (the runner may have gone offline since). The
  // queue and the wait are separate halves because a sign-in call is
  // staged between them (its payload is armed once the call exists).
  const queueAssetCall = async (target: RunnerRow, tool: string, input: Record<string, unknown>): Promise<{ ok: true; id: string } | { ok: false; content: string }> => {
    const { data: queued, error } = await admin.from("asset_calls")
      .insert({ asset_id: target.id, run_id: run.id, tool, input }).select("id").single();
    if (error || !queued) return { ok: false, content: `PC に依頼できませんでした: ${error?.message ?? "unknown"}` };
    return { ok: true, id: queued.id as string };
  };
  const awaitAssetCall = async (id: string): Promise<{ ok: true; result: unknown } | { ok: false; content: string }> => {
    // A page takes seconds; the slice's soft deadline may be near, but an
    // answer thrown away costs the runner's work, so wait it out (within the
    // platform's wall clock, which the slice deadline leaves room under).
    const until = Date.now() + 45_000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 1500));
      const { data: c } = await admin.from("asset_calls").select("status, result, error").eq("id", id).maybeSingle();
      if (c?.status === "done") {
        // A screenshot is for this one model turn, not a record:
        // strip it from the call row so images never accumulate.
        if (c.result && typeof c.result === "object" && "screenshot_jpeg" in c.result) {
          const { screenshot_jpeg: _shot, ...kept } = c.result as Record<string, unknown>;
          await admin.from("asset_calls").update({ result: kept }).eq("id", id);
        }
        return { ok: true, result: c.result };
      }
      if (c?.status === "failed") return { ok: false, content: `PC のブラウザで失敗しました: ${c.error ?? ""}` };
    }
    await admin.from("asset_calls").update({ status: "expired", finished_at: new Date().toISOString() }).eq("id", id).in("status", ["pending", "claimed"]);
    return { ok: false, content: "PC のブラウザから時間内に答えがありませんでした（PC が眠っているか、実行役が止まっている可能性）。" };
  };

  // A login wall the runner reported in a page result becomes a
  // capture ask when the origin has neither a stored credential nor
  // a one-time stash waiting — the runner-wall seam (credentialRequests.ts)
  // judges the stored half from the row; the stash half is checked
  // here, because a person who already handed over a one-time login
  // needs no second ask. The origin is the runner's own report,
  // never the model's text. Best-effort, deduped by the creator.
  const noteSignInWall = async (result: unknown): Promise<void> => {
    if (!run.activity_space_id) return;
    const origin = loginWallOf(result);
    if (!origin) return;
    try {
      if (await onceRequestForOrigin(admin, run.activity_space_id, origin)) return;
      const got = await createRunnerWallCredentialRequest(admin, {
        spaceId: run.activity_space_id, userId: user.id, origin,
        waitingFor: "実行中の作業", runId: run.id,
      });
      if (!got?.created) return;
      await addStep(admin, run.id, CREDENTIAL_REQUEST_STEP, credentialRequestTitle(origin), credentialStepDetail(got.request, origin));
      await notifyCredentialRequestOwners(admin, {
        spaceId: run.activity_space_id, requesterId: user.id, label: origin, waitingFor: "実行中の作業", always: true,
      }).catch(() => 0);
    } catch { /* the ask is a courtesy on top of the run; never its failure */ }
  };

  const callRunner = async (call: ToolCall, target: RunnerRow | null, read: (result: unknown) => string): Promise<{ content: string; is_error?: boolean; images?: ToolImage[] }> => {
    if (!target) return { content: "この道具の実行役は今つながっていません。ほかの道具で進めるか、つながっていないことを報告してください。", is_error: true };
    // A pc_type step is written when the call lands, not before: only
    // the runner can say whether the field it filled was a password
    // field, and a step written first would carry the typed text into
    // the record before anyone could mask it. Masked unless the
    // runner affirmatively reported an ordinary field.
    const deferStep = call.name === "pc_type";
    if (!deferStep) await addStep(admin, run.id, "action", runnerStep(call.name, call.input));
    const queued = await queueAssetCall(target, runnerOperation(call.name), call.input);
    if (!queued.ok) return { content: queued.content, is_error: true };
    const settled = await awaitAssetCall(queued.id);
    if (deferStep) {
      await addStep(admin, run.id, "action", runnerStep(call.name, call.input, settled.ok ? passwordFieldOf(settled.result) !== false : true));
    }
    if (!settled.ok) return { content: settled.content, is_error: true };
    await noteSignInWall(settled.result);
    const shot = settled.result && typeof settled.result === "object"
      ? (settled.result as { screenshot_jpeg?: unknown }).screenshot_jpeg : null;
    return {
      content: read(settled.result),
      ...(typeof shot === "string" && shot ? { images: [{ mimeType: "image/jpeg", data: shot }] } : {}),
    };
  };

  /**
   * A machine call, behind the workspace's wall clock. The cap is
   * the server's, not the model's: a workspace past its deadline is
   * destroyed at this seam, so a run that keeps calling cannot
   * outlive its cap even if the tick's reaper has not come around
   * yet. A standing binding has no server wall clock (its caps are
   * the person's own machine's) and passes straight through.
   */
  const callMachine = async (call: ToolCall): Promise<{ content: string; is_error?: boolean }> => {
    if (machineWorkspace?.deadlineMs != null && Date.now() > machineWorkspace.deadlineMs) {
      await closeRunWorkspace(admin, (k) => Deno.env.get(k), run.id, "wall_clock", new Date()).catch(() => false);
      machine = null;
      return { content: "ワークスペースの時間上限に達したため、この実行の仮想マシンは終了しました。残りの作業はほかの道具で進めるか、時間が足りなかったことを報告してください。", is_error: true };
    }
    return await callRunner(call, machine, machineResultText);
  };

  /**
   * Where a sign-in would land, resolved from the runner's own mouth:
   * a probe read of its current page (a server-issued call, not a
   * model one), then the Space's rows for that page's origin. Null
   * when the page's address is not a site origin at all.
   */
  const resolveSignInTarget = async (call: ToolCall): Promise<{ target: SignInTarget; probe: unknown } | null> => {
    if (!runner || !run.activity_space_id) return null;
    const queued = await queueAssetCall(runner, "read", {});
    if (!queued.ok) return null;
    const settled = await awaitAssetCall(queued.id);
    if (!settled.ok) return null;
    const probeUrl = (settled.result as { url?: unknown } | null)?.url;
    if (typeof probeUrl !== "string" || !probeUrl) return null;
    const origin = normalizeSiteOrigin(probeUrl);
    if (!origin) return null;
    const [row, onceId] = await Promise.all([
      siteCredentialRowForOrigin(admin, run.activity_space_id, origin),
      onceRequestForOrigin(admin, run.activity_space_id, origin),
    ]);
    const target = signInTarget({
      probeUrl, probeWall: loginWallOf(settled.result) === origin, input: call.input, row, onceRequestId: onceId,
    });
    return target ? { target, probe: settled.result } : null;
  };

  /**
   * pc_sign_in: the only path a stored password ever travels. The
   * legs, in order — each one server-side, each refusal audited and
   * shown, the value itself in none of them:
   *
   *   1. resolve the target from the runner's reported page;
   *   2. the model's claimed origin, when it claims one, must equal
   *      the page's (a mismatch is refused before any value moves);
   *   3. a call riding a person's D6 decision must still match the
   *      card that was approved — origin and account alike;
   *   4. the pair is read (stored) or taken (use-once, single-take)
   *      only now, staged in the Vault under the call's id, and the
   *      relay delivers it at claim time into the runner's memory;
   *   5. the outcome is written where it belongs: the audit 'used'
   *      row, the credential's last_test, the run's step — origin
   *      and outcome only.
   *
   * No credential for the page is not an error of the world's: the
   * wall ask is raised (the runner-wall seam) and the run is told,
   * in the PR2 pattern — the starter's Resume is the continuation.
   */
  const callSignIn = async (call: ToolCall, approved: boolean): Promise<{ content: string; is_error?: boolean }> => {
    if (!runner) return { content: "この道具の実行役は今つながっていません。ほかの道具で進めるか、つながっていないことを報告してください。", is_error: true };
    if (!run.activity_space_id) return { content: "この実行は Space のものではないため、保存されたサインイン情報は使えません。", is_error: true };
    const spaceId = run.activity_space_id;
    const cached = signInGate.get(call.id);
    const resolved = cached ? { target: cached, probe: null } : await resolveSignInTarget(call).catch(() => null);
    if (!resolved) return { content: "ブラウザの今のページを確認できませんでした。pc_read でページを見てから、もう一度試してください。", is_error: true };
    const { target } = resolved;

    const refuse = async (detail: string, stepDetail: string, content: string) => {
      const credential = target.stored ? { kind: "site", id: target.stored.id } as const
        : target.onceRequestId ? { kind: "once" } as const : null;
      if (credential) {
        await recordSignInUse(admin, {
          spaceId, runId: run.id, event: "release_refused", origin: target.origin, detail, credential,
        }).catch(() => {});
      }
      await addStep(admin, run.id, "error", `PC: サインインを拒否しました ${target.origin}`, stepDetail);
      return { content, is_error: true as const };
    };

    // Leg 2: the claim. A model that believes it is somewhere it is
    // not gets nothing — and the refusal, not any value, is recorded.
    if (target.claimMismatch) {
      return await refuse("origin_mismatch",
        "申告されたサイトとブラウザの実際のページが一致しないため、資格情報は渡しませんでした。",
        `サインインしませんでした: ブラウザが実際に開いているのは ${target.origin} で、申告されたサイトと一致しません。pc_read で今のページを確認してください。`);
    }

    // Leg 3: a decided call is bound to its card — the origin and
    // the account the person saw. Either having moved since means
    // the consent no longer names this spend.
    if (approved) {
      const { data: actionRows } = await admin.from("agent_actions")
        .select("input").eq("run_id", run.id).eq("tool_use_id", call.id)
        .order("created_at", { ascending: false }).limit(5);
      const display = ((actionRows ?? []) as { input?: { display?: ApprovalDisplay[] } }[])
        .map((a) => a.input?.display?.[0]).find((d) => d?.operation === "sign_in");
      if (display) {
        const shownUsername = display.fields.find((f) => f.label === "Username")?.value ?? null;
        if (display.destination !== target.origin || (target.stored !== null && shownUsername !== target.stored.username)) {
          return await refuse("approval_mismatch",
            "承認されたサイト／アカウントと現在のページ・保存情報が一致しないため、資格情報は渡しませんでした。",
            "承認された内容（サイト／アカウント）と現在のページ・保存情報が一致しないため、サインインしませんでした。もう一度 pc_sign_in を呼ぶと、新しい確認が出ます。");
        }
      }
    }

    // The wall: nothing stored, nothing stashed. Raise the ask and
    // tell the run plainly; a person's capture is what unblocks it.
    if (!target.stored && !target.onceRequestId) {
      const got = await createRunnerWallCredentialRequest(admin, {
        spaceId, userId: user.id, origin: target.origin,
        waitingFor: "実行中の作業", runId: run.id, usernameHint: target.storedUsername,
      }).catch(() => null);
      if (got?.created) {
        await addStep(admin, run.id, CREDENTIAL_REQUEST_STEP, credentialRequestTitle(target.origin), credentialStepDetail(got.request, target.origin));
        await notifyCredentialRequestOwners(admin, {
          spaceId, requesterId: user.id, label: target.origin, waitingFor: "実行中の作業", always: true,
        }).catch(() => 0);
      }
      const page = resolved.probe ? `\n\n${runnerResultText(resolved.probe)}` : "";
      return {
        content: `${target.origin} へのサインイン情報はこの Space に保存されておらず、使う回数限定の預かりもありません。オーナーに資格情報の入力を求めました（この実行のカードに表示されます）。入力が済んだら、実行を再開すると続きから進めます。${page}`,
        is_error: true,
      };
    }

    // The call is queued before any value moves: its stored row
    // carries only the origin the fill must match, and the relay
    // will not deliver it until its payload is staged below.
    const queued = await queueAssetCall(runner, runnerOperation(call.name), { origin: target.origin });
    if (!queued.ok) return { content: queued.content, is_error: true };
    const dropQueued = async () => {
      await admin.from("asset_calls").update({ status: "expired", finished_at: new Date().toISOString() }).eq("id", queued.id).in("status", ["pending", "claimed"]);
    };

    // Leg 4: the pair exists in this process only from here to the
    // staging call. For a stash, the take IS the spend — it happens
    // only now, with every leg already passed and the call already
    // queued, so a failure from here spends nothing it cannot drop.
    let pair: SitePair | null = null;
    if (target.stored) {
      const { data: secretText } = await admin.rpc("get_site_credential", { p_site_credential_id: target.stored.id });
      pair = parseSitePair(secretText);
      if (!pair) {
        await dropQueued();
        return { content: "保存されたサインイン情報を読み解けませんでした。Settings › Customize の「サイトログイン」で入れ直してください。", is_error: true };
      }
    } else if (target.onceRequestId) {
      const { data: taken } = await admin.rpc("take_credential_once", { p_request_id: target.onceRequestId });
      pair = pairFromTakeRow((taken as unknown[] ?? [])[0]);
      if (!pair) {
        await dropQueued();
        return { content: "使う回数限定のサインイン情報が見つかりませんでした（期限切れか、使用済みの可能性があります）。", is_error: true };
      }
    }
    if (!pair) {
      await dropQueued();
      return { content: "サインイン情報を用意できませんでした。", is_error: true };
    }

    // The pair is staged in the Vault under the call's id; the relay
    // takes it — once — as it hands the call over to the runner.
    const { error: stageError } = await admin.rpc("stage_sign_in_payload", { p_call_id: queued.id, p_pair: JSON.stringify(pair) });
    pair = null;
    if (stageError) {
      await dropQueued();
      return { content: "サインイン情報を実行役に渡せませんでした。", is_error: true };
    }
    const settled = await awaitAssetCall(queued.id);
    // Burn an undelivered payload, whatever the outcome was: if the
    // relay delivered it, this take reads nothing; if it did not,
    // the value dies here instead of lingering past its call.
    await admin.rpc("take_sign_in_payload", { p_call_id: queued.id }).then(() => {}, () => {});
    if (!settled.ok) return { content: settled.content, is_error: true };

    // Leg 5: the records. Audit first (D6's memory), then the
    // credential's own state, then the run's step — origin and
    // outcome only, in every one of them.
    const outcome = signInOutcomeOf(settled.result);
    const outcomeLine = outcome.code === "signed_in" ? "サインインしました"
      : outcome.code === "still_walled" ? "ログイン画面が残りました（保存された情報が合っていない可能性があります）"
      : outcome.code === "page_moved" ? "ページが移動していたため、入力しませんでした"
      : outcome.code === "no_form" ? "入力欄が見つかりませんでした"
      : outcome.code === "no_pair" ? "資格情報が届きませんでした"
      : "サインインできませんでした";
    if (target.stored) {
      await recordSignInUse(admin, {
        spaceId, runId: run.id, event: "used", origin: target.origin, detail: outcome.code,
        credential: { kind: "site", id: target.stored.id },
      }).catch(() => {});
      if (outcome.ok) {
        await setSiteCredentialLastTest(admin, target.stored.id, { ok: true, at: new Date().toISOString() }).catch(() => {});
      } else if (outcome.code === "still_walled") {
        await setSiteCredentialLastTest(admin, target.stored.id, {
          ok: false, at: new Date().toISOString(), code: "auth_failed", detail: "the sign-in did not open the login wall",
        }).catch(() => {});
        // The audit's share of the same fact (PR4): the credential
        // was proven bad, in the event vocabulary the heartbeat's
        // repeated-failure signal counts.
        await recordSignInUse(admin, {
          spaceId, runId: run.id, event: "test_failed", origin: target.origin, detail: "auth_failed",
          credential: { kind: "site", id: target.stored.id },
        }).catch(() => {});
        // A refused password is a reauth need (§3.6): the card
        // reappears for the owners, prefilled, password empty.
        const got = await createSiteReauthCredentialRequest(admin, {
          spaceId, userId: user.id, origin: target.origin, siteCredentialId: target.stored.id,
          username: target.stored.username, waitingFor: "実行中の作業", runId: run.id,
        }).catch(() => null);
        if (got?.created) {
          await addStep(admin, run.id, CREDENTIAL_REQUEST_STEP, credentialRequestTitle(target.origin), credentialStepDetail(got.request, target.origin));
          await notifyCredentialRequestOwners(admin, {
            spaceId, requesterId: user.id, label: target.origin, waitingFor: "実行中の作業", always: true,
          }).catch(() => 0);
        }
      }
    } else if (target.onceRequestId) {
      // The take already wrote the 'used' row; name its run on it.
      await annotateOnceUseRun(admin, target.onceRequestId, run.id).catch(() => {});
    }
    if (outcome.ok) {
      await supersedePendingSiteRequests(admin, spaceId, target.origin).catch(() => {});
    }
    await addStep(admin, run.id, "action", signInStepTitle(target.origin), outcomeLine);
    return { content: signInResultText(settled.result), ...(outcome.ok ? {} : { is_error: true }) };
  };

  const executeCall = async (call: ToolCall, approved = false): Promise<{ content: string; is_error?: boolean; finish?: FinishPayload; verify?: VerifyCheck; question?: { ticketId: string }; images?: ToolImage[] }> => {
    const input = call.input;
    switch (call.name) {
      case "record_plan": {
        const steps = normalizePlanSteps(input.steps);
        await addStep(admin, run.id, "plan", "実行計画", steps.length ? serializePlanStepDetail(steps) : "(計画なし)");
        return { content: "計画を記録しました。" };
      }
      case "log_progress":
        await addStep(admin, run.id, "thought", String(input.title ?? "進捗"), input.detail ? String(input.detail) : null);
        return { content: "記録しました。" };
      case "complete_subelement": {
        const sid = String(input.subelement_id ?? "");
        if (!subelementIds.has(sid)) return { content: "この Element のサブ要素ではありません。", is_error: true };
        const r = await runBoardTool(userDb, "toggleSubelementComplete", { id: sid, isCompleted: true }, actor);
        if (!r.ok) return { content: r.error, is_error: true };
        await addStep(admin, run.id, "subelement", "サブ要素を完了", input.note ? String(input.note) : null);
        return { content: "完了にしました。" };
      }
      case "save_artifact": {
        const title = String(input.title ?? "").trim().slice(0, 200);
        const generatedFile = typeof input.file === "string" ? input.file.trim() : "";
        const content = String(input.content ?? "");
        if (!title) return { content: "title が必要です。", is_error: true };
        // tools-08c: allow saving a code_execution $OUTPUT_DIR file via save_artifact({ title, file }).
        if (generatedFile && !content) {
          if (external) return { content: "この実行では生成ファイルの保存は使えません。", is_error: true };
          try {
            const source = makeGeneratedFileSource({ client: modelClient, getMessages: () => state.messages });
            const fetched = await source.read(generatedFile);
            if ("error" in fetched) return { content: fetched.error, is_error: true };
            const saved = await saveFile(
              userDb,
              { kind: "element", id: run.element_id },
              fetched.name,
              fetched.mime,
              fetched.mime,
              fetched.bytes,
              "",
            );
            if ("error" in saved) return { content: saved.error, is_error: true };
            await addStep(admin, run.id, "artifact", `成果物ファイルを保存: ${title} (${fetched.name})`, `${fetched.bytes.byteLength} bytes (v${saved.version})`);
            return { content: `成果物「${title}」（ファイル ${fetched.name}）をこの Element に保存しました（id: ${saved.id}, v${saved.version}）。` };
          } catch (e) {
            return { content: errorMessage(e), is_error: true };
          }
        }
        const format = ["markdown", "html", "text", "csv", "json"].includes(String(input.format)) ? String(input.format) : "markdown";
        // The definition's output shape is checked before anything is saved.
        if (parsed?.output) {
          const problems = checkOutput(parsed.output, content, format);
          if (problems.length) {
            await addStep(admin, run.id, "thought", "成果物の型から外れているため差し戻し", problems.join("\n"));
            return { content: `成果物の型に合っていないため保存しませんでした。直してから保存し直してください。\n${problems.map((p) => `- ${p}`).join("\n")}`, is_error: true };
          }
        }
        const { data: existing } = await userDb.from("agent_artifacts").select("id").eq("element_id", run.element_id).eq("title", title).maybeSingle();
        const res = existing
          ? await userDb.from("agent_artifacts").update({ content, format, run_id: run.id, updated_at: new Date().toISOString() }).eq("id", existing.id).select("id").single()
          : await userDb.from("agent_artifacts").insert({ element_id: run.element_id, run_id: run.id, title, content, format, author_name: agentName }).select("id").single();
        if (res.error) return { content: res.error.message, is_error: true };
        // Also a file in the Space's Artifacts, on this Element. The output
        // above is saved either way; a file that could not be written says so.
        const file = await saveArtifactFile(userDb, run.element_id, title, content, format);
        const fileNote = "error" in file ? `（Artifacts への保存に失敗: ${file.error}）` : `、Artifacts に ${artifactFileName(title, format)}`;
        await addStep(admin, run.id, "artifact", `成果物を保存: ${title}`, `${content.length} 文字${fileNote}`);
        return { content: `成果物「${title}」を保存しました${"error" in file ? "" : `（Artifacts のファイル ${artifactFileName(title, format)}）`}。` };
      }
      case "saveGeneratedFile": {
        const file = typeof input.file === "string" ? input.file.trim() : "";
        const customName = typeof input.name === "string" ? input.name.trim().slice(0, 200) : "";
        if (!file) return { content: "file が必要です。", is_error: true };
        if (external) return { content: "この実行では生成ファイルの保存は使えません。", is_error: true };
        try {
          const source = makeGeneratedFileSource({ client: modelClient, getMessages: () => state.messages });
          const fetched = await source.read(file);
          if ("error" in fetched) return { content: fetched.error, is_error: true };
          const saveName = customName || fetched.name;
          // Owner is fixed to this run's Element (never model-supplied target) so
          // a run cannot write files onto arbitrary Objects/Portfolios/Folders.
          const saved = await saveFile(
            userDb,
            { kind: "element", id: run.element_id },
            saveName,
            fetched.mime,
            fetched.mime,
            fetched.bytes,
            "",
          );
          if ("error" in saved) return { content: saved.error, is_error: true };
          await addStep(admin, run.id, "artifact", `生成ファイルを保存: ${saveName}`, `${fetched.bytes.byteLength} bytes (v${saved.version})`);
          return { content: `ファイル「${saveName}」をこの Element に保存しました（id: ${saved.id}, v${saved.version}）。` };
        } catch (e) {
          return { content: errorMessage(e), is_error: true };
        }
      }
      case "record_round": {
        if (!parsed?.metric) return { content: "この Element の定義には指標がありません。", is_error: true };
        const { count } = await admin.from("run_iterations").select("id", { count: "exact", head: true }).eq("run_id", run.id);
        const n = (count ?? 0) + 1;
        const value = typeof input.value === "number" && Number.isFinite(input.value) ? input.value : null;
        await admin.from("run_iterations").insert({
          run_id: run.id, element_id: run.element_id, n, value,
          change: String(input.change ?? "").slice(0, 2000), kept: input.kept === true, note: input.note ? String(input.note).slice(0, 2000) : null,
        });
        await addStep(admin, run.id, "thought", `${n} 周目: ${parsed.metric.name} ${value ?? "—"}（${input.kept === true ? "残す" : "戻す"}）`, String(input.change ?? ""));
        const { data: rounds } = await admin.from("run_iterations").select("value").eq("run_id", run.id).order("n");
        const values = ((rounds ?? []) as { value: number | null }[]);
        const best = values.map((r) => r.value).filter((v): v is number => v != null);
        const bestText = best.length ? `最良 ${parsed.metric.direction === "max" ? Math.max(...best) : Math.min(...best)}` : "まだ値なし";
        const stop = loopStop(parsed, values, usage.cost);
        if (stop) {
          await addStep(admin, run.id, "status", `止める条件: ${stop}`);
          return { content: `${n} 周目を記録しました（${bestText}）。止める条件を満たしました: ${stop}\n定義の「止める条件」に最終確認があればそれを済ませ、最良の状態に戻っていることを確かめてから finish を呼んでください。` };
        }
        const checks = checksDue(parsed, n)
          ? `\n点検の周です。次の項目に照らして直近の作業を見直し、log_progress に結果を残してから続けてください:\n${parsed.checks.items.map((c) => `- ${c}`).join("\n")}`
          : "";
        return { content: `${n} 周目を記録しました（${bestText}）。続けてください。${checks}` };
      }
      case "record_commitment": {
        if (!runner) return { content: "ブラウザの実行役がつながっていないため、発注・予約の証拠を照合できません。", is_error: true };
        const kind = input.kind === "booking" ? "booking" : input.kind === "order" ? "order" : null;
        const provider = String(input.provider ?? "").trim().slice(0, 200);
        const reference = String(input.reference ?? "").trim();
        const summary = String(input.summary ?? "").trim().slice(0, 500);
        const total = String(input.total ?? "").trim().slice(0, 100);
        if (!kind || !provider || !summary || reference.length < 3 || reference.length > 120) {
          return { content: "kind / provider / reference（3〜120文字）/ summary が必要です。", is_error: true };
        }
        const { data: calls, error: callsError } = await admin.from("asset_calls")
          .select("id, tool, status, result, created_at")
          .eq("run_id", run.id).eq("asset_id", runner.id)
          .order("created_at", { ascending: true }).limit(200);
        if (callsError) return { content: `ブラウザ操作記録を読めませんでした: ${callsError.message}`, is_error: true };
        const evidence = commitmentEvidenceOf((calls ?? []) as BrowserCallRecord[], reference);
        if (!evidence) {
          return { content: "その確認番号は、この実行でブラウザ操作をした後の画面記録にありません。完了画面を読み直し、表示どおりの番号で記録してください。結果が不明なら再送信しないでください。", is_error: true };
        }
        const marker = `commitment-evidence:${await sha256(reference)}`;
        const { data: existing } = await admin.from("element_comments").select("id")
          .eq("element_id", run.element_id).ilike("content", `%${marker}%`).limit(1);
        if (existing?.length) return { content: `確認番号 ${reference} はすでに台帳に記録されています。` };
        const { error } = await admin.from("element_comments").insert({
          element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
          content: commitmentComment({ kind, provider, reference, summary, total: total || undefined, url: evidence.url, callId: evidence.callId, marker }),
        });
        if (error) return { content: `台帳に記録できませんでした: ${error.message}`, is_error: true };
        await addStep(admin, run.id, "action", `${kind === "booking" ? "予約" : "発注"}を台帳に記録: ${reference}`,
          `ブラウザ操作記録 ${evidence.callId} と照合済み`);
        return { content: `確認番号 ${reference} をブラウザ操作記録と照合し、Element の台帳に記録しました。` };
      }
      case "finish": {
        const outcome = ["completed", "partial", "blocked"].includes(String(input.outcome)) ? String(input.outcome) as FinishPayload["outcome"] : "completed";
        const claims = normalizeClaims(input.claims);
        const unconfirmed = normalizeUnconfirmed(input.unconfirmed);
        const finish: FinishPayload = {
          outcome, summary: String(input.summary ?? "").trim().slice(0, 300) || "完了", message: String(input.message ?? "").trim(),
          // Copied through unvalidated: the gate validates the proposals at
          // finish time, when the bound measures and the verdict are known.
          ...(Array.isArray(input.readings) ? { readings: input.readings as { measureId: string; value: number }[] } : {}),
          // The facts the finish states, typed (finishClaims.ts): the
          // mechanical check judges them at the gate; the record seals them.
          ...(claims.length ? { claims } : {}),
          ...(unconfirmed.length ? { unconfirmed } : {}),
        };
        return { content: "完了報告を受け取りました。", finish };
      }
      case "ask_question": {
        // Filing a question is a real act on the person's queue, so a
        // rehearsal never files one — what it cannot decide surfaces
        // in its own report as unconfirmed — and a plan run's
        // questions belong to the run that applies the plan, not to
        // the plan itself.
        if (run.rehearsal) return { content: "試走では質問は出せません。判断が要る点は、試走の報告に未確認として残してください。", is_error: true };
        if (planRun) return { content: "計画モードでは質問は出せません。判断が要る点は計画への注記として残し、実行時に質問してください。", is_error: true };
        const v = validateAskInput(input);
        if ("error" in v) return { content: v.error, is_error: true };
        if (!run.activity_space_id) return { content: "この実行には Space がないため、質問を出すことができません。", is_error: true };
        const { ticket, created } = await ensureQuestionTicket(admin, {
          spaceId: run.activity_space_id, runId: run.id, elementId: run.element_id,
          strategyId: recordScope?.strategyId ?? run.portfolio_id ?? null,
          toolUseId: call.id, ask: v.value, now: new Date(),
        });
        // A slice retried after the filing (its outcome was never
        // saved) can meet a ticket that already ended: an answered
        // one hands its answer over as this call's result directly,
        // an expired one answers honestly — the run never rests on a
        // ticket that is not standing.
        if (ticket.status === "answered" && ticket.answer) return { content: ticket.answer };
        if (ticket.status === "expired") return { content: "その質問は、回答がないまま期限を過ぎました。状況を確認し、必要なら新しい質問として出し直してください。", is_error: true };
        await addStep(admin, run.id, "question", `質問: ${questionShortForm(ticket.question)}`,
          created ? "人の回答があるまで、この実行は休止します。" : "同じ質問がすでに出ているため、そのチケットで回答を待ちます。");
        return { content: "質問を登録しました。回答があるまで、この実行は休止します。", question: { ticketId: ticket.id } };
      }
    }
    if (call.name === "save_records" || call.name === "read_records") {
      if (!recordScope) return { content: "この Element は Portfolio に属していないので、表は使えません。", is_error: true };
      try {
        if (call.name === "read_records") {
          const text = await readRecords(userDb, admin, recordScope, input);
          await addStep(admin, run.id, "action", `表を読む: ${String(input.table ?? "")}`);
          return { content: text };
        }
        const r = await saveRecords(userDb, admin, recordScope, input);
        const line = `表「${r.table}」${r.created ? "（新規）" : ""}: 追加 ${r.added}・更新 ${r.updated}・変化なし ${r.unchanged}`;
        await addStep(admin, run.id, "artifact", `表に保存: ${r.table}`, [line, ...r.skipped, r.notified ? `見直しを依頼した Element: ${r.notified} 件` : ""].filter(Boolean).join("\n"));
        return { content: `${line}${r.skipped.length ? `\n保存しなかったもの:\n${r.skipped.map((s) => `- ${s}`).join("\n")}` : ""}${r.notified ? `\nこの表を使って完了していた Element ${r.notified} 件を見直しに戻しました。` : ""}` };
      } catch (e) {
        return { content: errorMessage(e), is_error: true };
      }
    }
    if (call.name === SIGN_IN_TOOL) return await callSignIn(call, approved);
    if (isRunnerTool(call.name)) return await callRunner(call, runner, runnerResultText);
    if (isMachineTool(call.name)) return await callMachine(call);
    if (baseKindOf(call.name) === "board") {
      const r = await runCatalogTool(userDb, call.name, input, actor, { entry: "element", approved, spaceId: run.activity_space_id ?? null });
      await addStep(admin, run.id, "action", `Clayware: ${catalogOperation(call.name, input)}`, r.ok ? null : r.error);
      // A failed Element resolution is recorded with its evidence — the
      // raw identifier, the stage it died at, the session's user (audit
      // only; the surface keeps the translated line). A write-back that
      // fails as "Element not found" was undiagnosable while the
      // argument existed nowhere; the traced re-check is read-only and
      // runs only on that failure.
      if (!r.ok && r.error === "Element not found") {
        const idArg = String(input.elementId ?? input.id ?? "");
        const traced = await resolveElementIdTraced(userDb, idArg).catch(() => null);
        await addStep(admin, run.id, "error", "Element を特定できませんでした",
          JSON.stringify({ idArg, stage: traced?.stage ?? "unknown", userId: user.id }));
      }
      // A recall's bodies count as uses of those memories (PR3).
      if (call.name === "recall_memory" && r.ok) await noteMemoryUse(admin, run.id, usedIdsOf(r.data));
      // Track a self-selected harness read during an unbound run so
      // outcomeCollector attributes run_outcomes.definition_id (harness-index-in-context).
      if (call.name === "readHarness" && r.ok && !definition && r.data && typeof r.data === "object") {
        const hid = (r.data as { id?: unknown }).id;
        if (typeof hid === "string" && hid) readHarnessId = hid;
      }
      // A picture the tool read (readFile on an image) rides beside the
      // text; the loop passes it on when the model takes pictures.
      return r.ok ? { content: fitToolResult(r.data, resultCapFor("element")), ...(r.images?.length ? { images: r.images } : {}) } : { content: r.error, is_error: true };
    }
    const it = integrationTools.get(call.name);
    if (it) {
      const r = await callIntegration(call);
      await addStep(admin, run.id, "action", `${it.integration.name}: ${operationOf(it, call.input)}`, r.is_error ? r.content.slice(0, 500) : null);
      return r;
    }
    return { content: "Unknown tool.", is_error: true };
  };

  // ── Compensation (B9) ─────────────────────────────────────────────
  // The driver's half of the compensation pass: an undo command
  // resolves to its tool in this run's assembly (deterministic names,
  // so a decision invocation resolves the same ones), the verdict is
  // this driver's own composition for the call, and execution rides
  // executeCall — with the call marked as compensating its payload
  // row, so the record stage writes the rollback's own row, never a
  // fresh payload.
  const compensationDeps = {
    resolveUndoTool: (integrationId: string, commandName: string): { toolName: string } | null => {
      for (const [toolName, it] of integrationTools) {
        if (it.integration.id === integrationId && it.command?.name === commandName) return { toolName };
      }
      return null;
    },
    // B10 (§6.4): compensation verdicts carry NO chain fact — the
    // deliberate asymmetry. An undo is the clean-up of an act that
    // already stood inside the fence, judged by B9's own policy
    // path; fencing it could strand a half-rollback behind a scope
    // the undo command was never part of.
    verdictOf: (call: ToolCall) => verdictForCall(call, { noChain: true }),
    executeUndo: async (call: ToolCall): Promise<{ ok: boolean; errorText?: string }> => {
      const rowId = call.id.startsWith("undo-") ? call.id.slice("undo-".length) : null;
      if (rowId) compensationOfCall.set(call.id, rowId);
      try {
        const r = await executeCall(call, true);
        return { ok: !r.is_error, ...(r.is_error ? { errorText: r.content } : {}) };
      } finally {
        if (rowId) compensationOfCall.delete(call.id);
      }
    },
    displayFor: (call: ToolCall) => approvalDisplayFor(call),
  };

  const runFailureCompensation = async (failureClass: FailureClass): Promise<CompensationPassOutcome> => {
    try {
      return await runCompensationPass(admin, {
        runId: run.id, elementId: run.element_id, definitionId: definition?.id ?? null,
        deps: compensationDeps,
        // B13: the settle's class and the failure policy's resolution
        // reach the pass through B9's seam — a definition row's or an
        // installed entry's compensate word governs this rollback.
        failureClass, policySource: failureSource,
      });
    } catch {
      // The pass failing must never take the failure settle down with
      // it: the report then reads from whatever the records hold (a
      // row left mid-claim reads as interrupted — state unknown —
      // which is the truth of it).
      const report = await loadCompensationReport(admin, run.id).catch((): CompensationReportData => ({
        compensated: [], failed: [], declined: [], offered: [], uncompensated: [], failedWrites: [],
      }));
      return { kind: "settled", report };
    }
  };

  /**
   * The escalation a settled failure fires (B13 §6.4) — once, at the
   * moment the settle finalizes, never while a compensation batch
   * still rests undecided (the run is not yet "failed" to report).
   * owner: every Space owner is told; strategy: the Portfolio's
   * creator, falling back to the owners when they cannot be named —
   * and the fallback is said on the run (D4); inbox: no notification
   * at all — the heartbeat reads the run's failure_detail and raises
   * its failure_escalation instead of the plain failure. A run with
   * no Space tells the person who triggered it.
   */
  const fireFailureEscalation = async (failureClass: FailureClass, policy: ResolvedFailurePolicy): Promise<void> => {
    const target = policy.escalate;
    if (!target || target === "inbox") return;
    let recipients: string[] = [];
    let fellBack = false;
    if (target === "strategy" && run.portfolio_id) {
      const { data: st } = await admin.from("portfolios").select("created_by")
        .eq("id", run.portfolio_id).maybeSingle();
      const createdBy = (st as { created_by: string | null } | null)?.created_by ?? null;
      if (createdBy) recipients = [createdBy];
    }
    if (!recipients.length) {
      if (target === "strategy") fellBack = true;
      if (run.activity_space_id) {
        const { data: owners } = await admin.from("activity_space_members")
          .select("user_id").eq("activity_space_id", run.activity_space_id).eq("role", "owner");
        recipients = ((owners ?? []) as { user_id: string }[]).map((o) => o.user_id);
      }
    }
    if (!recipients.length && run.triggered_by) recipients = [run.triggered_by];
    if (fellBack) {
      await addStep(admin, run.id, "status", "エスカレーションの宛先を切り替えました",
        "Portfolio のオーナーを特定できなかったため、Space のオーナーに報告します。");
    }
    let elementTitle: string | null = null;
    if (run.element_id) {
      const { data: el } = await admin.from("elements").select("title").eq("id", run.element_id).maybeSingle();
      elementTitle = (el as { title: string } | null)?.title ?? null;
    }
    const title = `実行が失敗しました: ${elementTitle ?? agentName}`;
    const body = `失敗の種類: ${failureClass}（${POLICY_LAYER_LABEL[policy.source.escalate]}の規則によるエスカレーション）。実行の記録で詳細を確認できます。`;
    for (const recipient of [...new Set(recipients)]) {
      await admin.from("notifications").insert({
        recipient_id: recipient, actor_name: agentName, kind: "status_change", element_id: run.element_id,
        title, body,
      }).then(() => {}, () => {});
    }
  };

  /**
   * A failure settle's own record (B13 §6.5), written when the settle
   * FINALIZES — the finish sealed, the refusal sealed, or the
   * person's decision on a rested batch: the failure_detail on the
   * run (the audit's drill-down reads it), the step a person reads
   * in the trace, and then the escalation. A rehearsal settles
   * nothing here: a trial's failure is reported by its report, not
   * escalated to people (§6.6).
   */
  const finalizeFailureSettle = async (args: {
    failureClass: FailureClass;
    policy?: ResolvedFailurePolicy;
    giveUp?: { count: number } | null;
  }): Promise<void> => {
    if (run.rehearsal) {
      // A definition test run (B14 §6.2): the escalation is RESOLVED
      // — the same policy resolution a real run would deliver on —
      // and recorded as data on the run's test block, never
      // delivered. A test's failure reaching the real owner would be
      // noise; the resolution is the evidence the settle reports.
      // The terminal paths save the transcript before this settle,
      // so the resolution persists itself with a targeted merge.
      if (testTransport) {
        const resolved = args.policy ?? resolveFailurePolicy({
          class: args.failureClass, definition: parsedAll, entries: failureEntries,
        });
        if (resolved.escalate) {
          testEscalation = resolved.escalate;
          const { data: cur } = await admin.from("agent_runs")
            .select("transcript").eq("id", run.id).maybeSingle();
          const stored = (cur?.transcript ?? {}) as Transcript;
          await admin.from("agent_runs").update({
            transcript: {
              ...stored,
              test: { ...testTransport.state(), ...(stored.test ?? {}), escalation: resolved.escalate },
            },
          }).eq("id", run.id);
        }
      }
      return;
    }
    const policy = args.policy ?? resolveFailurePolicy({
      class: args.failureClass, definition: parsedAll, entries: failureEntries,
    });
    await sealFailureDetail(admin, run.id, failureDetailOf({
      failureClass: args.failureClass, policy, retries: failureRetriesTotal,
      giveUp: args.giveUp ?? null, at: new Date(),
    }));
    const compensateText = policy.compensate === "auto" ? "自動で巻き戻しました"
      : policy.compensate === "never" ? "巻き戻しません" : "確認のうえで判断します";
    await addStep(admin, run.id, "failure", `失敗の扱い: ${args.failureClass}`, [
      `補償は${compensateText}（${POLICY_LAYER_LABEL[policy.source.compensate]}）`,
      policy.escalate
        ? `エスカレーション: ${ESCALATE_TARGET_LABEL[policy.escalate]}（${POLICY_LAYER_LABEL[policy.source.escalate]}）`
        : "エスカレーション: なし",
      `この実行の再試行: ${failureRetriesTotal} 回`,
      ...(args.giveUp ? [`諦め: ${args.failureClass} の失敗 ${args.giveUp.count} 回で上限に達しました`] : []),
    ].join("。") + "。");
    await fireFailureEscalation(args.failureClass, policy);
  };

  /** Posts the compensation report where the failure's own report
   *  goes — the Element's thread — and onto the run's steps with its
   *  structured form. Silent when there is nothing to say. */
  const postCompensationReport = async (report: CompensationReportData): Promise<void> => {
    if (!compensationReportHasContent(report)) return;
    const text = compensationReportText(report);
    if (run.element_id) {
      await admin.from("element_comments").insert({
        element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
        content: text,
      });
    }
    await addStep(admin, run.id, "compensation", "補償（巻き戻し）の結果", `${text}\n\n${JSON.stringify(report)}`);
  };

  /**
   * A terminal finish's settle, shared by the finish that just
   * landed, the failure path that ran its compensation pass first,
   * and the decision that finalized a held rollback: the finishRun
   * itself (with the compensation outcome sealed into its record
   * when a pass ran), the report on the thread, and the memory
   * capture a sealed finish earns.
   */
  const settleFinish = async (
    finish: FinishPayload, verdict: RunVerdict | null, comp?: CompensationReportData,
  ): Promise<void> => {
    const sealed = await finishRun(a, run, agentName,
      comp ? { ...finish, compensation: compensationSummaryOf(comp) } : finish,
      undefined, verdict, boundMeasures);
    await cleanupSandboxFiles("completed");
    if (comp) await postCompensationReport(comp);
    // Memory: a sealed finish is distilled into episodes — the curated
    // layer above this run's sealed record. Best-effort by construction
    // (capture never throws); a run stopped meanwhile (not sealed)
    // teaches nothing, and an external-provider run is skipped (the
    // distillation calls are Anthropic-shaped). A rehearsal run is
    // skipped too: a trial's finish is evidence about a definition,
    // not work the person did, and its report is the record it leaves.
    // A plan run is skipped for the same reason: its finish is a plan
    // awaiting a decision, not completed work.
    if (sealed && !run.rehearsal && !planRun) {
      const { data: el } = await userDb.from("elements").select("title, description").eq("id", run.element_id).maybeSingle();
      await captureMemories({
        admin, userId: user.id,
        scope: captureScopeOf(run.activity_space_id), spaceId: run.activity_space_id,
        material: {
          finishSummary: finish.summary, finishMessage: finish.message,
          stepTitles: await loadStepTitles(admin, run.id),
          verdictGaps: verdict?.gaps ?? [],
          integrationNames: integrationSummary.filter((i) => !i.down).map((i) => i.name),
          subjectTitle: el?.title ?? null, subjectDescription: el?.description ?? null,
        },
        call: external ? null : { client: modelClient, model: DISTILL_MODEL, recordUsage },
        budgetOk: spentBefore + usage.cost < budget && usage.cost < runCap,
        sourceRunId: run.id, sourceSessionId: null,
        links: { elementId: run.element_id, strategyId: recordScope?.strategyId ?? null },
        noteKept: async (titles) => { await addStep(admin, run.id, "memory", `記憶に残しました: ${titles.join("、")}`); },
      });
    }
  };

  /**
   * Parks a compensation batch as the run's one pending approval:
   * the batch rides the transcript with the failure it interrupted,
   * the action carries the compensation marker (the card's label),
   * and the person is told a rollback — not new work — waits. The
   * decision entry's hash check covers these calls exactly as it
   * covers a turn's.
   */
  const restCompensationBatch = async (
    outcome: Extract<CompensationPassOutcome, { kind: "rest" }>,
    failure: NonNullable<SavedPending["compensation"]>["failure"],
    failureSummary: string,
    // The failure's class and its resolved policy (B13): rested with
    // the batch, so the decision that finalizes this settle seals
    // the failure record and fires the escalation under exactly
    // these — never a re-resolution at decision time.
    settle: { failureClass: FailureClass; policy: ResolvedFailurePolicy },
  ): Promise<void> => {
    const compPending: SavedPending = {
      calls: outcome.calls, partial: [],
      compensation: {
        failure, entries: outcome.entries, report: outcome.report,
        failureClass: settle.failureClass, failurePolicy: settle.policy,
      },
    };
    await saveTranscript(compPending);
    const display = displaysUnderMode(outcome.displays, mode);
    const summary = `補償（巻き戻し）の承認待ち: ${approvalSummary(display)}`;
    const inputHash = await sha256(canonicalCalls(outcome.calls));
    const { data: waiting } = await admin.from("agent_runs").update({ status: "awaiting_approval", summary })
      .eq("id", run.id).eq("status", "running").select("id").maybeSingle();
    if (!waiting) return; // cancelled meanwhile
    const { data: action } = await admin.from("agent_actions").insert({
      run_id: run.id, element_id: run.element_id, tool_use_id: outcome.calls[0].id, tool: "batch",
      input: { calls: outcome.calls, display, compensation: { setSize: outcome.entries.length, failureSummary, failureClass: settle.failureClass, escalate: settle.policy.escalate } },
      input_hash: inputHash, summary,
      integration_id: integrationTools.get(outcome.calls[0].name)?.integration.id ?? null,
    }).select("id").single();
    await recordRunEvent(admin, {
      runId: run.id, spaceId: run.activity_space_id, kind: "approval_stop",
      payload: { calls: outcome.calls.map((c) => c.name), input_hash: inputHash },
    });
    await addStep(admin, run.id, "compensation", summary, compensationReportText(outcome.report));
    if (run.element_id) {
      await admin.from("element_comments").insert({
        element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
        content: `**補償（巻き戻し）の承認待ち** — 失敗した実行の書き込みを巻き戻します。\n\n${compensationReportText(outcome.report)}`,
      });
    }
    if (run.triggered_by) {
      await admin.from("notifications").insert({
        recipient_id: run.triggered_by, actor_name: agentName, kind: "approval_requested", element_id: run.element_id,
        agent_action_id: (action as { id: string } | null)?.id ?? null,
        title: `${agentName} が補償（巻き戻し）の承認を求めています`, body: summary,
      }).then(() => {}, () => {});
    }
  };

  // ── The rehearsal gate ──────────────────────────────────────────────
  // A rehearsal run's choke point: the loop's executor wrapper sends
  // every call here first. Reads run live and are recorded; writes are
  // assembly-validated and recorded as plans, never executed; the run's
  // own bookkeeping tools (plan, progress, rounds, finish, artifact)
  // keep working — the artifact is the trial's own output, saved on the
  // trial's Element, and it is also how the definition's output shape
  // gets tried. A plan that could not be assembled is evidence, not a
  // stop: the model is told, and walks the procedure to its end so the
  // report covers it.
  const rehearsalGate = async (call: ToolCall): Promise<{ content: string; is_error?: boolean; finish?: FinishPayload }> => {
    const plan = async (tool: string, valid: boolean, problem: string | null) => {
      rehearsalReport.writes.push({ tool, valid, problem });
      await addStep(admin, run.id, "plan", `試走: 書き込みの計画 — ${tool}`,
        problem ? `組み立てに問題があります: ${problem}（実行はしません）` : "実行はしません。計画として記録しました。");
      return {
        content: problem
          ? `試走のため、この書き込みは実行しません。なお組み立てに問題があります: ${problem}`
          : "試走のため、この書き込みは実行しません。計画として記録しました。手順を続けてください。",
      };
    };
    const live = async (tool: string) => {
      const r = await executeCall(call);
      rehearsalReport.reads.push({ tool, ok: !r.is_error, authFailure: !!r.is_error && isAuthFailure(r.content) });
      return r;
    };
    switch (call.name) {
      case "record_plan": case "log_progress": case "record_round": case "finish": case "save_artifact":
        return await executeCall(call);
      case "saveGeneratedFile":
        return await plan(`生成ファイルを保存: ${String(call.input.name ?? call.input.file ?? "")}`, !!call.input.file,
          !call.input.file ? "file が必要です" : null);
      case "read_records":
        return await live(`表を読む: ${String(call.input.table ?? "")}`);
      case "save_records": {
        const problem = !recordScope
          ? "この Element は Portfolio に属していないので、表は使えません"
          : typeof call.input.table !== "string" || !call.input.table
            || typeof call.input.key !== "string" || !call.input.key
            || !Array.isArray(call.input.records)
            ? "table / key / records の形が要ります"
            : null;
        return await plan(`表に保存: ${String(call.input.table ?? "")}`, !problem, problem);
      }
      case "complete_subelement": {
        const ok = subelementIds.has(String(call.input.subelement_id ?? ""));
        return await plan("サブ要素を完了", ok, ok ? null : "この Element のサブ要素ではありません");
      }
      case "record_commitment":
        return await plan("発注・予約を台帳に記録", true, null);
    }
    // A rehearsal never signs in: the fill is a real submit on a real
    // site, so it is planned like a machine write, never lived.
    if (call.name === SIGN_IN_TOOL) return await plan("PC: サインイン", true, null);
    if (isRunnerTool(call.name)) return await live(call.name);
    if (isMachineTool(call.name)) return await plan(call.name, true, null);
    const it = integrationTools.get(call.name);
    if (it) {
      const label = `${it.integration.name}: ${operationOf(it, call.input)}`;
      if (integrationCallIsRead(it, call)) return await live(label);
      let problem: string | null = null;
      if (it.command) {
        const req = requestFor(it.command, call.input);
        if ("error" in req) problem = req.error;
      } else if (it.remote) {
        const def = tools.find((t) => t.name === call.name);
        const required = ((def?.input_schema as { required?: unknown } | undefined)?.required ?? []) as string[];
        const missing = required.filter((f) => call.input[f] === undefined || call.input[f] === null || call.input[f] === "");
        if (missing.length) problem = `${missing.join("、")} が必要です`;
      }
      // A definition test's planned write (B14 §4.6) must also match
      // the fixture: a match consumes the recorded write exchange; a
      // mismatch names the divergence in the plan's problem — the
      // classification reads it as write_plan_invalid, and the
      // transport's record carries it as data for the settle.
      if (testTransport) {
        const action = replayActionFor(it, call);
        const matched = await testTransport.matchWrite(action, call.input);
        if (!matched.valid) {
          const divergence = `write-divergence: ${action}（記録された書き込みと一致しません）`;
          problem = problem ? `${divergence} / ${problem}` : divergence;
        }
      }
      return await plan(label, !problem, problem);
    }
    if (isCatalogTool(call.name)) {
      const tool = catalogTool(call.name)!;
      const label = `Clayware: ${catalogOperation(call.name, call.input)}`;
      if (effectOfCall(tool, call.input) === "read") return await live(label);
      const decision = decideCall("element", tool, call.input);
      return await plan(label, decision !== "deny", decision === "deny" ? catalogDenyRefusal(call.name, call.input) : null);
    }
    return await executeCall(call);
  };

  // ── B8: a plan run's gate ──────────────────────────────────────────────
  // The rehearsal gate's recording sibling. Reads run live; every intended
  // write is recorded as a PlanCall with its exact arguments and the display
  // the approval machinery would show for it, and nothing is executed. The
  // differences from a rehearsal are the point of the piece: the record
  // keeps the ARGUMENTS (the plan is approvable as one unit), a call policy
  // would deny is marked denied at plan time (an approval cannot cover
  // it), a verify-declared write captures its expected post-state and its
  // pre-state baseline for the apply run's drift check, and runner actions
  // that would change the person's browser (open / click / type / back)
  // are planned rather than performed — a dry run does not drive the real
  // browser; pc_read still reads live.
  const planGate = async (call: ToolCall): Promise<{ content: string; is_error?: boolean; finish?: FinishPayload }> => {
    const planDisplay = (problem: string | null, denied: boolean, expected: PlanExpectedEffect | null): ApprovalDisplay => {
      const d = approvalDisplayFor(call);
      const fields = [...d.fields];
      if (expected) fields.push({ label: "読み戻し確認", value: expectedNote(expected) });
      if (denied) fields.push({ label: "ポリシー", value: "この引数では拒否されています。承認しても実行されません" });
      if (problem) fields.push({ label: "組み立て", value: problem });
      // A plan is approved as a whole; a per-call "remember" has no meaning.
      return { ...d, fields, rememberable: false };
    };
    const record = async (label: string, opts: {
      problem?: string | null; denied?: boolean; expected?: PlanExpectedEffect | null;
      critical?: PlanCall["critical"]; display?: ApprovalDisplay;
    } = {}): Promise<{ content: string }> => {
      const problem = opts.problem ?? null;
      const denied = opts.denied === true;
      const entry: PlanCall = {
        call, key: await planCallKey(call), label,
        display: opts.display ?? planDisplay(problem, denied, opts.expected ?? null),
        critical: opts.critical ?? null, denied, problem,
        expected: opts.expected ?? null,
      };
      planDraft.push(entry);
      await addStep(admin, run.id, "plan", `計画: 書き込み — ${label}`,
        denied ? "ポリシーで拒否される引数のため、承認しても実行されません。計画に記録しました（実行はしません）。"
          : problem ? `組み立てに問題があります: ${problem}（計画に記録しました。実行はしません）`
          : "実行はしません。計画に記録しました。");
      return {
        content: denied ? "計画のため、この書き込みは実行しません。なお、この引数ではポリシーで拒否されるため、承認されても実行されません。"
          : problem ? `計画のため、この書き込みは実行しません。なお組み立てに問題があります: ${problem}`
          : "計画のため、この書き込みは実行しません。計画に記録しました。手順を続けてください。",
      };
    };
    switch (call.name) {
      case "record_plan": case "log_progress": case "record_round": case "finish": case "save_artifact":
        return await executeCall(call);
      case "saveGeneratedFile":
        return await record(`生成ファイルを保存: ${String(call.input.name ?? call.input.file ?? "")}`, {
          problem: !call.input.file ? "file が必要です" : null,
        });
      case "read_records": return await executeCall(call);
      case "record_commitment": return await record("発注・予約を台帳に記録", {});
    }
    if (call.name === "save_records") {
      const problem = !recordScope
        ? "この Element は Portfolio に属していないので、表は使えません"
        : typeof call.input.table !== "string" || !call.input.table
          || typeof call.input.key !== "string" || !call.input.key
          || !Array.isArray(call.input.records)
          ? "table / key / records の形が要ります"
          : null;
      return await record(`表に保存: ${String(call.input.table ?? "")}`, { problem });
    }
    if (call.name === "complete_subelement") {
      const ok = subelementIds.has(String(call.input.subelement_id ?? ""));
      return await record("サブ要素を完了", { problem: ok ? null : "この Element のサブ要素ではありません" });
    }
    if (call.name === SIGN_IN_TOOL) {
      const resolved = runner && run.activity_space_id ? await resolveSignInTarget(call).catch(() => null) : null;
      return await record("PC: サインイン", {
        display: resolved?.target.stored
          ? {
            ...signInDisplayFor(call, {
              origin: resolved.target.origin, username: resolved.target.stored.username,
              runnerName: runner?.name ?? "PC のブラウザ",
            }),
            rememberable: false,
          }
          : undefined,
      });
    }
    if (isRunnerTool(call.name)) {
      if (call.name === "pc_read") return await executeCall(call);
      return await record(`PC: ${runnerOperation(call.name)}`, {});
    }
    if (isMachineTool(call.name)) {
      if (call.name === "vm_read_file") return await executeCall(call);
      return await record(call.name === "vm_write_file" ? `ファイルに書く: ${String(call.input.path ?? "")}` : "コマンドを実行", {});
    }
    const pit = integrationTools.get(call.name);
    if (pit) {
      const label = `${pit.integration.name}: ${operationOf(pit, call.input)}`;
      // B10 (§5.3, record time): the fence is judged before a call
      // is recorded OR run live — an out-of-scope write never enters
      // the plan (a plan approval gathered over it could not cover
      // what the fence refuses anyway: an approval never widens a
      // binding), and a read the plan mode would run live is refused
      // here exactly as the gate would refuse it.
      if (runScope) {
        const chainFact = chainFactFor(runScope, pit, call);
        if (chainFact && !chainFact.inScope) {
          chainDeniedCount++;
          return { content: chainDenyRefusal(pit.integration.name, operationOf(pit, call.input)), is_error: true };
        }
      }
      if (integrationCallIsRead(pit, call)) return await executeCall(call);
      let problem: string | null = null;
      if (pit.command) {
        const req = requestFor(pit.command, call.input);
        if ("error" in req) problem = req.error;
      } else if (pit.remote) {
        const def = tools.find((t) => t.name === call.name);
        const required = ((def?.input_schema as { required?: unknown } | undefined)?.required ?? []) as string[];
        const missing = required.filter((f) => call.input[f] === undefined || call.input[f] === null || call.input[f] === "");
        if (missing.length) problem = `${missing.join("、")} が必要です`;
      }
      // Denied at plan time, on the policy's own verdict — the mode never
      // enters it: the plan approval is the consent being gathered, and a
      // denied call is shown as uncoverable rather than silently dropped.
      const denied = approvalVerdict(integrationApprovalFacts(pit, call, true)) === "deny";
      const expected = !problem && pit.command?.verify ? await capturePlanExpected(pit, call) : null;
      return await record(label, { problem, denied, expected, critical: criticalOfTool(pit) });
    }
    if (isCatalogTool(call.name)) {
      const tool = catalogTool(call.name)!;
      const label = `Clayware: ${catalogOperation(call.name, call.input)}`;
      if (effectOfCall(tool, call.input) === "read") return await executeCall(call);
      const decision = decideCall("element", tool, call.input);
      return await record(label, {
        problem: decision === "deny" ? catalogDenyRefusal(call.name, call.input) : null,
        denied: decision === "deny",
      });
    }
    return await executeCall(call);
  };

  // The measures this run may report readings for: those of the Portfolios
  // its Element serves — the same set the verifier judges the finish
  // against. Loaded once: the task context lists them for the agent, and
  // finishRun gates the finish's proposals by them.
  const boundMeasures = await loadBoundMeasures(userDb, run.element_id);

  // B8 plan mode, both sides of the approval. A plan run accumulates its
  // plan here (the draft rides the transcript across slices, like the
  // rehearsal report); an apply run carries the approved plan it is
  // executing under, with consumption marked on the entries as covered
  // calls execute — also transcript-riding, so a slice boundary never
  // re-spends an approval on the same entry twice. Declared before the
  // run's state: the opening text already speaks of the plan.
  const planRun = run.plan_mode === true;
  const planDraft: PlanCall[] = planRun ? readPlanCalls(run.transcript?.planDraft) : [];
  const approvedPlan: RunPlan | null = !planRun ? readRunPlan(run.transcript?.approvedPlan) : null;
  // The iteration brief (coding PR4), transcript-riding like the
  // approved plan: parsed once here, re-spread by every save, and
  // consulted at delivery (the tree comes from the PR's head) and
  // at the finish (the patch goes back as an amend). A malformed
  // brief is no brief — the run is then an ordinary coding run.
  const codingAmendBrief: CodingAmendBrief | null = parseCodingAmend(run.transcript?.codingAmend);
  const planMatches = new Map<string, PlanCall>();
  let sealedPlan: RunPlan | null = null;

  // ── State ───────────────────────────────────────────────────────────────
  const deadline = Date.now() + SLICE_MS;
  // A model call gets what is left of the slice: one that hangs would eat
  // the platform's whole wall clock and be cut off mid-turn, leaving the
  // run 'running' with nothing left to resume it. Aborted at the deadline
  // instead, it surfaces as an error and the run pauses, resumable.
  const sliceSignal = () => AbortSignal.timeout(Math.max(deadline - Date.now(), 1));
  const imageStore = supabaseImageStore(admin);
  const imageScope = run.activity_space_id ?? run.triggered_by ?? run.id;
  let state: LoopState;
  let turnBudget: number;
  let pending: SavedPending | undefined = run.transcript?.pending
    ? await hydratePendingImages(run.transcript.pending, imageStore)
    : undefined;
  // The question rest this run stands in, if any (B12): the paused
  // turn's unanswered ask_question calls and their tickets. It rides
  // the transcript across slices like the approval pending does, and
  // saveTranscript below reads this variable, so every save keeps it
  // until the answer application clears it.
  let question: SavedQuestion | undefined = run.transcript?.question;
  // The compensation rest this run stands in, if any (B9): a failed
  // run's rollback, offered as one pending batch. Captured before
  // applyDecision consumes the pending: the person's decision on it
  // finalizes the failure settle instead of resuming the loop. Its
  // calls are seeded into the compensation context now, so the
  // record stage writes their executions as the rollback's own rows.
  const standingCompensation = pending?.compensation;
  if (standingCompensation) {
    for (const e of standingCompensation.entries) compensationOfCall.set(e.callId, e.rowId);
  }
  // The publish rest this run stands in, if any (coding PR3): a
  // finished coding run's publish, offered as one batch. Captured
  // before applyDecision consumes the pending, like the compensation
  // rest above: the person's decision finalizes the finish the
  // publish interrupted instead of resuming the loop.
  const standingPublish = pending?.publish;
  let readHarnessId: string | null = run.transcript?.readHarnessId ?? null;
  if (run.transcript?.messages?.length) {
    const hydratedMessages = await hydrateTranscriptImages(run.transcript.messages, imageStore);
    state = { messages: hydratedMessages, turns: run.transcript.turns ?? 0, nudges: run.transcript.nudges ?? 0, revisions: run.transcript.revisions ?? 0, sliceAborts: run.transcript.sliceAborts ?? 0 };
    turnBudget = run.transcript.turnBudget ?? maxTotalTurns;
    // Resuming grants a fresh allowance on top of the turns already taken.
    if (a.body.resume) turnBudget = state.turns + maxTotalTurns;
  } else {
    const ctx = await loadContext(userDb, run, integrationSummary, null, boundMeasures);
    if (!definition && run.activity_space_id) {
      ctx.harnessIndex = await loadSpaceHarnessIndex(userDb, run.activity_space_id).catch(() => "");
    }
    const task = taskMessage(ctx);
    // The injected bodies count as uses of those memories (PR3).
    if (ctx.memoryUsedIds?.length) await noteMemoryUse(admin, run.id, ctx.memoryUsedIds);
    // B6: the resolved definition's activated constraints render into
    // its effective body here, at resolution — computed from the
    // truth table, never written into the stored body, so
    // deactivating one takes effect on the next run and the person's
    // text is untouched. A rehearsal tries a draft body, not a row:
    // no constraints land on it.
    const defConstraints = !run.rehearsal && definition?.id
      ? await loadActiveConstraints(userDb, "definition", definition.id)
      : [];
    const effectiveBody = definition ? effectiveDefinitionText(definition.body, defConstraints) : "";
    const defText = definition && parsedAll
      ? definition.scope === "element"
        ? definitionPrompt(definition.name, effectiveBody, parsedAll)
        : definition.scope === "space"
        ? `# Space の既定ハーネス「${definition.name}」（この Space 全体の方針。成果物の型とループはこの Element には課されない）\n${effectiveBody.slice(0, 40_000)}`
        : `# Portfolio の定義「${definition.name}」（この Portfolio 全体の方針。依頼した人が定めたもので、従う。成果物の型とループはこの Element には課されない）\n${effectiveBody.slice(0, 40_000)}`
      : null;
    // clay-instructions: Element runs inject Space-only standing instructions (never personal).
    let spaceInstBlock: string | null = null;
    if (run.activity_space_id) {
      try {
        const { data: sp } = await userDb.from("activity_spaces").select("clay_instructions").eq("id", run.activity_space_id).maybeSingle();
        spaceInstBlock = buildInstructionsBlock({
          spaceInstructions: (sp as { clay_instructions?: string | null } | null)?.clay_instructions ?? null,
        });
      } catch { /* pre-migration safe */ }
    }
    const baseOpening = defText ? `${task}\n\n${defText}` : task;
    const opening = spaceInstBlock ? `${baseOpening}\n\n${spaceInstBlock}` : baseOpening;
    const openingText = run.rehearsal ? `${opening}\n\n${REHEARSAL_TASK_NOTICE}`
      : planRun ? `${opening}\n\n${PLAN_TASK_NOTICE}`
      : approvedPlan ? `${opening}\n\n${planApplyNotice(approvedPlan)}`
      : opening;
    state = { messages: [{ role: "user", content: openingText }], turns: 0, nudges: 0 };
    turnBudget = maxTotalTurns;
    await addStep(admin, run.id, "status", run.mode === "reply" ? "依頼を受けて実行を開始" : "任務の実行を開始", `${agentName} / ${config.modelLabel}${config.routedBy ? `（重さ: ${WEIGHT_LABEL[config.routedBy]}）` : ""}`);
  }

  // A rehearsal run's report, accumulated across its slices: the reads
  // it executed and the writes it planned. It rides the transcript, so
  // whoever settles the rehearsal (the tick, the promote driver) reads
  // the same evidence the run gathered.
  const rehearsalReport: RehearsalReport = run.rehearsal
    ? readRehearsalReport(run.transcript?.rehearsal)
    : emptyRehearsalReport();

  // The corrections this run's finishes have been sent back with so
  // far (B3): they ride the transcript across slices, and the
  // terminal finish seals them onto the verdict record — the run's
  // whole correction history, not just this slice's.
  const corrections: CorrectionEnvelope[] = parseCorrectionHistory(run.transcript?.corrections);

  // The run's total of engine retries (B13): accumulated here as the
  // call seam retries, carried across slices on the transcript, and
  // read by the settle's failure record — the run's own number.
  let failureRetriesTotal = run.transcript?.failureRetries ?? 0;

  // Per-run feature rollout snapshot (EVO-04) and frozen request snapshot (run-request-freeze).
  const engineChannel = run.transcript?.engine
    ? run.transcript.engine.channel
    : await resolveSpaceChannel(admin, run.activity_space_id);
  const engineSnapshot = resolveEngineFeatures(engineChannel, run.transcript?.engine);
  let requestSnapshot: RunRequestSnapshot | undefined = run.transcript?.request;
  let lastMessageId: string | null = run.transcript?.lastMessageId ?? null;
  let containerId: string | undefined = run.transcript?.container;
  const sandboxFiles: Record<string, string> = { ...(run.transcript?.sandboxFiles ?? {}) };
  const cleanupSandboxFiles = async (terminalStatus: string) => {
    if (!shouldDeleteSandboxFiles(terminalStatus) || external) return;
    const ids = Object.values(sandboxFiles);
    if (!ids.length) return;
    await deleteAnthropicFiles(modelClient, ids).catch(() => {});
  };

  const saveTranscript = async (p?: SavedPending) => {
    const persistedMessages = await externalizeTranscriptImages(state.messages, imageStore, imageScope);
    const persistedPending = p ? await externalizePendingImages(p, imageStore, imageScope) : undefined;
    const transcript: Transcript = {
      messages: persistedMessages, turns: state.turns, nudges: state.nudges, revisions: state.revisions ?? 0, turnBudget, tools,
      engine: engineSnapshot,
      ...(requestSnapshot ? { request: requestSnapshot } : {}),
      ...(lastMessageId ? { lastMessageId } : {}),
      ...(readHarnessId ? { readHarnessId } : {}),
      ...(containerId ? { container: containerId } : {}),
      ...(Object.keys(sandboxFiles).length ? { sandboxFiles } : {}),
      ...(state.sliceAborts ? { sliceAborts: state.sliceAborts } : {}),
      ...(persistedPending ? { pending: persistedPending } : {}),
      ...(question ? { question } : {}),
      ...(corrections.length ? { corrections } : {}),
      ...(failureRetriesTotal ? { failureRetries: failureRetriesTotal } : {}),
      ...(run.rehearsal ? {
        rehearsal: rehearsalReport,
        ...(run.transcript?.rehearsalDefinition ? { rehearsalDefinition: run.transcript.rehearsalDefinition } : {}),
      } : {}),
      // A test run's replay state (B14 §6.3): consumption and
      // divergences as the transport holds them now, the fixture
      // reference carried so a continuation rebuilds the transport
      // from the row, and the escalation resolution when the run's
      // failure settled one (data only — §6.2).
      ...(testTransport ? {
        test: { ...testTransport.state(), ...(testEscalation ? { escalation: testEscalation } : {}) },
        ...(run.transcript?.testFixture ? { testFixture: run.transcript.testFixture } : {}),
      } : {}),
      // The sealed plan supersedes the draft that produced it.
      ...(planRun ? (sealedPlan ? { plan: sealedPlan } : { planDraft }) : {}),
      ...(approvedPlan ? { approvedPlan } : {}),
      ...(codingAmendBrief ? { codingAmend: codingAmendBrief } : {}),
    };
    // jsonb refuses NUL; tool output can carry it.
    const clean = JSON.parse(JSON.stringify(transcript).replace(/\\u0000/g, ""));
    const { error } = await admin.from("agent_runs").update({ transcript: clean }).eq("id", run.id);
    if (error) throw new Error(`経過を保存できませんでした: ${error.message}`);
  };

  const scheduleContinuation = async () => {
    if (!a.body.resume && run.continuation_count + 1 > MAX_CONTINUATIONS) {
      await finishRun(a, run, agentName, { outcome: "partial", summary: "実行の上限に達しました", message: "作業量が多いため、実行の上限で区切りました。続きは「続きを実行」から再開できます。" }, "paused");
      return;
    }
    const token = crypto.randomUUID();
    const { data: armed } = await admin.from("agent_runs")
      .update({ continuation_count: (a.body.resume ? 0 : run.continuation_count) + 1, continuation_token: token })
      .eq("id", run.id).eq("status", "running").select("id").maybeSingle();
    if (!armed) return; // cancelled meanwhile
    await addStep(admin, run.id, "status", "区切りました — 続きを実行します");
    // The next slice, with the same person's session, in a fresh invocation.
    // A scoped run's next slice is driven under a FRESH chain token
    // minted from its row (B10): slices outlive the 300-second
    // carriage that brought this one here, so the hand-off re-mints
    // rather than forwarding a dying claim.
    const driveJwt = runScope ? await chainDriveJwt(user.id, runScope, run.id, a.jwt) : a.jwt;
    await fetch(`${a.supabaseUrl}/functions/v1/clay`, {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: `Bearer ${driveJwt}` },
      body: JSON.stringify({ runId: run.id, continue: true, token }),
    }).then(async (res) => {
      // A refused hand-off (a 409, a gateway error) would leave the run
      // 'running' with an armed token nobody will ever use: pause it, the
      // way a failed request does, so its starter can resume it.
      if (!res.ok) { await res.body?.cancel(); throw new Error(`続きの呼び出しが HTTP ${res.status} を返しました`); }
    }).catch(async (e) => {
      await admin.from("agent_runs").update({ status: "paused", error: `続きを開始できませんでした: ${errorMessage(e)}`, continuation_token: null }).eq("id", run.id).eq("status", "running");
    });
  };

  // A run resumed while a proposal is still unanswered (a stale decision, a
  // slice cut off before it stopped) goes back to waiting for it — sending
  // the transcript on with an unanswered tool_use would fail every time.
  if (pending && !pending.approved && !a.body.decision) {
    await restorePendingApproval({
      admin, runId: run.id, elementId: run.element_id, pending,
      displays: displaysUnderMode(pending.calls.map((c) => approvalDisplayFor(c)), mode),
      sha256, addStep: (type, title, detail) => addStep(admin, run.id, type, title, detail),
    });
    return;
  }

  // A run resting on question tickets takes only an answer (B12): any
  // other entry that reached here — a stale continuation, a resume —
  // must not run the loop over a turn whose tool calls still have no
  // results, so the run goes back to its rest, summary and all.
  if (question && !a.answer) {
    const standing = await loadQuestionTickets(admin, question.tickets.map((t) => t.ticketId));
    await admin.from("agent_runs").update({ status: "awaiting_input", summary: restingSummaryFor(standing) })
      .eq("id", run.id).eq("status", "running");
    return;
  }

  // ── An answer answers the paused turn first (B12) ─────────────────
  // serve() validated the answer against its ticket before claiming;
  // here the ticket is marked (the guarded transition races the
  // expiry sweep — the loser stops), and the resting set is re-read
  // from its rows, never from the transcript's memory of it.
  if (question && a.answer) {
    const q = question;
    const answer = a.answer;
    const marked = await markQuestionAnswered(admin, {
      ticketId: answer.ticketId, answer: answer.answer, answeredBy: user.id, now: new Date(),
    });
    const tickets = await loadQuestionTickets(admin, q.tickets.map((t) => t.ticketId));
    const byId = new Map(tickets.map((t) => [t.id, t]));
    // A standing answer is kept as the Space's durable fact — by the
    // engine, with the person's session, through the one memory writer
    // (a question is only ever asked from a Space's run). The agent
    // has no hand in the write, but it did name the topic, so the write
    // never replaces a fact the Space already holds under it: that
    // rule changes only where a person edits it (the memory settings).
    // A write that does not happen never holds the answer back — this
    // run still gets it — and the step says what stands for the next.
    const answeredTicket = marked ? byId.get(answer.ticketId) : undefined;
    const standing = answeredTicket && run.activity_space_id
      ? standingAnswerMemory(answeredTicket, answer.answer, answer.keep, new Date()) : null;
    if (standing && run.activity_space_id) {
      const kept = await writeDurableMemory(userDb, standing,
        { scope: "space", spaceId: run.activity_space_id }, user.id, { replace: false });
      if (kept.ok) {
        await addStep(admin, run.id, "status", `答えを次からも使う決まりとして残しました: ${standing.topic}`, standing.gist);
      } else if (kept.standing) {
        await addStep(admin, run.id, "status", `この話題にはすでに決まりがあるため、変えていません: ${standing.topic}`,
          "今回の答えは、この仕事にだけ使います。決まりを変えるときは、設定の記憶から直してください。");
      } else {
        await addStep(admin, run.id, "error", `答えを決まりとして残せませんでした: ${standing.topic}`, kept.error);
      }
    }
    const expired = tickets.filter((t) => t.status === "expired");
    if (!marked || expired.length) {
      // The expiry took this ticket (or a sibling) between serve's
      // check and the marking: the run ends blocked on the questions
      // that went unanswered, exactly as the tick settles it.
      await settleRunBlockedByQuestions(admin, {
        run, tickets: expired.length ? expired : tickets, expectStatus: "running",
        agentName, actorUserId: user.id, now: new Date(),
      });
      return;
    }
    const stillOpen = tickets.filter((t) => t.status === "open");
    if (stillOpen.length) {
      // One rest, several questions: the run goes back to waiting on
      // the ones still unanswered. Nothing is appended to the
      // transcript yet — the paused turn is answered in ONE message
      // when the last answer lands, so every tool_use still gets
      // exactly one tool_result in the message that follows it.
      await saveTranscript(pending);
      await admin.from("agent_runs").update({ status: "awaiting_input", summary: restingSummaryFor(stillOpen) })
        .eq("id", run.id).eq("status", "running");
      await addStep(admin, run.id, "question", "回答を受け取りました", `残りの質問（${stillOpen.length} 件）の回答を待っています。`);
      return;
    }
    // Every question answered: the answers are the calls' results —
    // the person's words verbatim, read from the ticket rows — in the
    // one message that answers the paused turn, the decision path's
    // own discipline (appendDecisionResults).
    const answerResults: ToolResult[] = q.calls.map((c) => {
      const ticketId = q.tickets.find((x) => x.callId === c.id)?.ticketId ?? "";
      return { type: "tool_result", tool_use_id: c.id, content: byId.get(ticketId)?.answer ?? "" };
    });
    appendDecisionResults(state, q, answerResults);
    question = undefined;
    await addStep(admin, run.id, "question", "回答を受け取りました", "質問への回答を受けて、作業を再開します。");
    await saveTranscript(pending);
  }

  // A standing approval, written when a decision asks to remember it
  // (decision.ts; the Agent's chat driver shares the same writer).
  const rememberApproval = makeRememberApproval({
    userDb, tools: integrationTools,
    addStep: (type, title, detail) => addStep(admin, run.id, type, title, detail),
  });

  const isCancelled = async () => {
    const { data } = await admin.from("agent_runs").select("status").eq("id", run.id).maybeSingle();
    return data?.status === "cancelled";
  };

  // ── A decision answers the paused turn first (decision.ts) ─────────────
  const decisionOutcome = await applyDecision(state, pending, a.body.decision, {
    admin, runId: run.id, userId: user.id,
    addStep: (type, title, detail) => addStep(admin, run.id, type, title, detail),
    saveTranscript, executeApproved: (call) => executeCall(call, true),
    cancelled: isCancelled,
    events: makeRunEventSink(admin, run, (name) => catalogTool(name)?.input_schema),
    // Graduated autonomy (B7): a rejection revokes the rejected
    // commands' earned grants in the same flow that records it, so
    // the next call to the command asks again.
    onRejected: async (_action, calls) => {
      // A compensation batch's rejection is not an incident against
      // the undo command (B9 §7.2): the person declined a rollback,
      // they did not judge the command — its earned grant stands.
      if (standingCompensation) return;
      // A publish batch's rejection is the same shape (coding PR3):
      // the person declined this PR, they did not judge the publish
      // commands — the batch was the server's composition of the
      // run's patch, not the agent's chosen act.
      if (standingPublish) return;
      if (!run.activity_space_id) return;
      const seen = new Set<string>();
      for (const c of calls) {
        const it = integrationTools.get(c.name);
        if (!it?.command) continue;
        const key = `${it.integration.id}:${it.command.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        await revokeAutonomyForIncident(admin, {
          spaceId: run.activity_space_id, integrationId: it.integration.id, action: it.command.name,
          kind: "rejection", runId: run.id,
        });
      }
    },
    // Under the ask mode nothing is rememberable: every write asks again,
    // so a decision's "from now on" is not accepted, as the card never
    // offered it.
    rememberApproval: mode === "ask" ? undefined : rememberApproval, scheduleContinuation, deadline,
  });
  if (decisionOutcome.decided) {
    // A decision answers any circuit-breaker hold this run rested on
    // (B11): the trip is acknowledged by the answer itself — approved
    // or rejected, a person has now seen what tripped and judged it.
    // Nothing else acknowledges a trip, and nothing auto-resumes one:
    // this update only follows a person's recorded decision.
    await admin.from("breaker_trips").update({
      status: "acknowledged", acknowledged_by: user.id, acknowledged_at: new Date().toISOString(),
    }).eq("run_id", run.id).eq("status", "open").then(() => {}, () => {});
  }
  if (decisionOutcome.continued) return;
  pending = decisionOutcome.pending;

  // A decision on a compensation batch finalizes the failure settle
  // the batch interrupted (B9): the batch's outcomes seal its payload
  // rows, the merged report posts, and the original failure — the
  // finish with its verdict, or the refusal — settles exactly as it
  // would have, with the compensation outcome in its record. The
  // loop never resumes: the model is done, there is no live turn.
  if (standingCompensation && decisionOutcome.decided && !decisionOutcome.continued) {
    const decided = decisionOutcome.decided;
    const outcomes = new Map<string, { ok: boolean; reason?: string }>();
    for (const e of standingCompensation.entries) {
      const res = decided.results.find((r) => r.tool_use_id === e.callId);
      outcomes.set(e.rowId, {
        ok: !!res && !res.is_error,
        ...(res?.is_error ? { reason: COMPENSATION_REASONS.executionError(toolResultText(res.content)) } : {}),
      });
    }
    for (const e of standingCompensation.entries) {
      const o = outcomes.get(e.rowId)!;
      await settleWriteCompensation(admin, e.rowId,
        decided.approved ? (o.ok ? "compensated" : "compensation_failed") : "declined",
        decided.approved ? (o.ok ? null : (o.reason ?? COMPENSATION_REASONS.resultMissing)) : null);
    }
    const report = mergeCompensationBatchOutcome(standingCompensation.report, { approved: decided.approved, outcomes });
    if (standingCompensation.failure.kind === "finish") {
      await settleFinish(standingCompensation.failure.finish, standingCompensation.failure.verdict, report);
    } else {
      await postCompensationReport(report);
      await failRun(admin, run, standingCompensation.failure.message);
    }
    // The decision finalizes the failure settle too (B13): its
    // record seals and its escalation fires now — under the class
    // and the policy the rest carried, not a re-resolution.
    await finalizeFailureSettle({
      failureClass: isFailureClass(standingCompensation.failureClass) ? standingCompensation.failureClass : "run_failure",
      ...(standingCompensation.failurePolicy ? { policy: standingCompensation.failurePolicy } : {}),
    });
    return;
  }

  /** Records an amend that landed: the code_changes row is read
   *  back from GitHub (its head moved to the amend's commit, its
   *  counts are the PR's new truth) and the run's step names the
   *  update. A read-back that fails does not unland the commit —
   *  the step then stands on the push's own result, and says so. */
  const noteAmendLanded = async (brief: { repo: string; number: number; branch: string }): Promise<void> => {
    const ref: PullRef = { repo: brief.repo, number: brief.number };
    let refreshed = false;
    if (run.element_id) {
      try {
        const tokens = await githubTokens(admin, run.activity_space_id).catch(() => [null] as (string | null)[]);
        const pull = await withGithubToken(tokens, (t) => fetchPull(ref, t));
        await upsertCodeChange(admin, run.element_id, ref, pull, { linkedBy: user.id, via: "agent", runId: run.id });
        refreshed = true;
      } catch (e) {
        console.error("clay: amend read-back failed", errorMessage(e));
      }
    }
    await addStep(admin, run.id, "pull_request", `PR を更新しました: ${brief.repo}#${brief.number}`,
      refreshed
        ? `検証済みのパッチを、PR のブランチ ${brief.branch} への追加コミットとして公開しました。PR の記録を読み戻して更新しています。`
        : `検証済みのパッチを、PR のブランチ ${brief.branch} への追加コミットとして公開しました（PR の記録の読み戻しはできませんでした）。`);
  };

  // A decision on a publish batch finalizes the finish the publish
  // interrupted (coding PR3): the batch has already executed through
  // applyDecision when approved — its create_pull_request landed
  // through the call seam, which linked the PR to the Element and
  // wrote its steps — or it was rejected, and no call ran. Either
  // way the finish now seals exactly as it would have, with the
  // publish's outcome said on the run and on the Element's thread:
  // the PR the batch opened (read back from the code_changes link
  // the seam wrote), the decline, or the failure that stopped it.
  // An amend rest (PR4) settles the same way under its own words:
  // the PR updated, the decline, or the failure. The loop never
  // resumes: the model is done, there is no live turn.
  if (standingPublish && decisionOutcome.decided && !decisionOutcome.continued) {
    const decided = decisionOutcome.decided;
    const amendRest = standingPublish.amend;
    if (decided.approved) {
      const prResult = decided.results.find((r) => r.tool_use_id === standingPublish.prCallId);
      const failed = decided.results.filter((r) => r.is_error).length;
      if (amendRest) {
        // An amend has no PR call to land: the batch is the commit,
        // and it landed whole or it did not (PR4).
        if (failed === 0 && decided.results.length > 0) {
          await noteAmendLanded(amendRest);
        } else {
          await addStep(admin, run.id, "error", "修正が完了しませんでした",
            `承認された修正のうち ${failed} 件の呼び出しが失敗し、PR は更新されていません。パッチは成果物として残っています。`);
          if (run.element_id) {
            await admin.from("element_comments").insert({
              element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
              content: "**修正が完了しませんでした** — 承認された修正の一部が失敗し、PR は更新されていません。変更パッチは実行の成果物として残っています。",
            });
          }
        }
      } else if (prResult && !prResult.is_error) {
        await notePublishLanded(toolResultText(prResult.content));
      } else {
        await addStep(admin, run.id, "error", "公開が完了しませんでした",
          `承認された公開のうち ${failed} 件の呼び出しが失敗し、PR は開かれていません。パッチは成果物として残っています。`);
        if (run.element_id) {
          await admin.from("element_comments").insert({
            element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
            content: "**公開が完了しませんでした** — 承認された公開の一部が失敗し、PR は開かれていません。変更パッチは実行の成果物として残っています。",
          });
        }
      }
    } else if (amendRest) {
      await addStep(admin, run.id, "approval", "修正は却下されました", "PR は更新されていません。変更パッチは実行の成果物として残っています。");
      if (run.element_id) {
        await admin.from("element_comments").insert({
          element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
          content: "**修正は却下されました** — PR は更新されていません。変更パッチは実行の成果物として残っています。",
        });
      }
    } else {
      await addStep(admin, run.id, "approval", "公開は却下されました", "PR は開かれていません。変更パッチは実行の成果物として残っています。");
      if (run.element_id) {
        await admin.from("element_comments").insert({
          element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
          content: "**公開は却下されました** — PR は開かれていません。変更パッチは実行の成果物として残っています。",
        });
      }
    }
    await settleFinish(standingPublish.finish, standingPublish.verdict);
    return;
  }

  // ── Model ───────────────────────────────────────────────────────────────
  // Another provider gets the plain Messages API: no betas, no cache marks.
  const cache = external ? {} : { cache_control: { type: "ephemeral" as const } };
  const index = external ? "" : catalogIndex(tools);
  const toolParams = toolParamsFor(tools, cache, external);
  const serverTools = [...webTools(model, parsedAll?.webPolicy), ...(needsToolSearch(tools) ? [TOOL_SEARCH] : [])];
  requestSnapshot = requestSnapshot ?? createRunRequestSnapshot({
    model,
    systemText: [systemPrompt({ name: agentName, instructions }), index].filter(Boolean).join("\n\n"),
    serverTools: external ? [] : serverTools,
    effort: config.effort,
    enableContextEditing: !external,
    enableCodeExecution: !external && !!engineSnapshot.features.run_code_execution,
    skills: parsedAll?.skills,
    enableAdvisor: !external && config.advisor,
    enableCompaction: !external && !!parsedAll?.metric,
    enableFallbacks: !external,
    hasWebPolicy: !!parsedAll?.webPolicy,
    maxTokens: external ? 8192 : 16000,
    external,
    envFeatures: Deno.env.get("CLAY_RUN_FEATURES"),
  });

  // The verdict record's raw material (runVerdict.ts): the last check the
  // verifier made, kept so the terminal finishRun can seal it onto the run.
  // Each attempt resets it — the record describes the finish that stood, so
  // a check of a finish that was sent back must not leak into it. When
  // revisions run out no new attempt happens, and the holder keeps the last
  // check (a fail), which is what the record then says.
  let lastCheck: VerdictInputs["lastCheck"] = null;
  let checkAttempted = false;

  // Which check is sending a finish back, and what it read (B3): the
  // correction envelope is assembled from this at revision time. The
  // two checks below record their provenance as they answer; the
  // loop's revision hook reads it in the same turn, so it always
  // names the check that actually returned the finish.
  let returnProvenance: { source: CorrectionSource; verifyStepIdx: number | null; artifactIds: string[] } | null = null;
  let elementTitleCache: string | null = null;
  const elementTitle = async (): Promise<string> => {
    if (elementTitleCache !== null) return elementTitleCache;
    try {
      const { data: el } = await userDb.from("elements").select("title").eq("id", run.element_id).maybeSingle();
      elementTitleCache = el?.title ?? "Element";
    } catch { elementTitleCache = "Element"; }
    return elementTitleCache ?? "Element";
  };

  // D12: revision cap follows the definition's `revisions_exhausted` retry row (1..5, default 2).
  const runMaxRevisions = maxRevisionsOf(parsedAll, failureEntries);

  // The return the agent receives is the correction envelope (B3):
  // unit, verdict, reason, evidence, scope — assembled here, kept in
  // `corrections` for the record, and formatted as the message.
  const revisionMessage = async (verdict: Verdict, revision: number): Promise<string | null> => {
    if (!returnProvenance) return null;
    const envelope = correctionEnvelopeOf({
      unit: { id: run.element_id, title: await elementTitle() },
      source: returnProvenance.source,
      reason: verdict.gaps,
      evidence: returnProvenance,
      attempt: revision,
      maxAttempts: runMaxRevisions + 1,
    });
    corrections.push(envelope);
    return formatCorrectionEnvelope(envelope);
  };

  // The mechanical check of a finish's claims, run by code at the gate
  // before the verifier is consulted (finishClaims.ts): a claim's source
  // and freshness are facts code can settle, so the model never grades
  // them. The holder keeps the latest attempt's counts — verifyFinish
  // hands them to the verifier as data, and the terminal finishRun seals
  // them into the verdict record.
  let attemptCheck: ClaimCheck | null = null;
  const freshness = freshnessTableOf(parsedAll);
  const usedReadsOf = (): boolean => usedWebFromMessages(state.messages) || state.messages.some((m) => Array.isArray(m.content) && m.content.some((b) => {
    if (b.type !== "tool_use" || !b.name) return false;
    const it = integrationTools.get(b.name);
    return it ? integrationCallIsRead(it, { id: "", name: b.name, input: (b.input ?? {}) as Record<string, unknown> }) : false;
  }));
  const checkClaimsOf = (finish: FinishPayload): ClaimCheck => {
    const { hosts } = webSourcesOf(state.messages);
    return checkFinishClaims(finish.claims ?? [], {
      usedReads: usedReadsOf(),
      freshness,
      now: Date.now(),
      retrieved: hosts,
    });
  };
  const mechanicalCheck = async (finish: FinishPayload) => {
    attemptCheck = checkClaimsOf(finish);
    returnProvenance = { source: "mechanical", verifyStepIdx: null, artifactIds: [] };
    const gaps = [...attemptCheck.gaps];
    // The coding gate (PR2): a coding finish is judged against the
    // run's own records — the declared test command's step record and
    // the change set captured from the workspace — by the same
    // mechanical path, before any verifier is consulted. The facts
    // are gathered by the coding block below (its closures read the
    // run's asset_calls and, for the change set, its workspace).
    if (codingDecl && !run.rehearsal && !planRun) {
      const evidence = await codingEvidence().catch(() => ({ state: "missing" }) as TestEvidence);
      const changeSet = codingSession?.delivered ? await captureChangeSet().catch(() => null) : null;
      gaps.push(...codingFinishGaps({
        decl: codingDecl, outcome: finish.outcome, claims: finish.claims, summary: finish.summary,
        delivered: !!codingSession?.delivered, evidence, changeSet,
      }));
    }
    return { gaps };
  };

  // The verifier reads the task, the Portfolio's success conditions and this
  // run's outputs fresh, in its own context, on the run's model at low effort.
  // Any failure to answer lets the finish stand rather than trap the run.
  const verifyFinish = async (finish: FinishPayload) => {
    lastCheck = null;
    checkAttempted = true;
    try {
      const [{ data: el }, { data: arts }] = await Promise.all([
        userDb.from("elements").select("title, description, object_id").eq("id", run.element_id).maybeSingle(),
        admin.from("agent_artifacts").select("id, title, content").eq("run_id", run.id),
      ]);
      if (!el) return null;
      const intents: string[] = [];
      if (el.object_id) {
        const { data: links } = await userDb.from("portfolio_objects").select("portfolio_id").eq("object_id", el.object_id).limit(2);
        for (const l of (links ?? []) as { portfolio_id: string }[]) {
          const r = await runStrategyTool(userDb, "getInitiative", { id: l.portfolio_id });
          if (!r.ok) continue;
          const d = r.data as { name: string; description: string | null; intents?: { kind: string | null; title: string }[] };
          intents.push(`${d.name}${d.description ? `：${d.description}` : ""}`);
          for (const i of d.intents ?? []) if (i.kind === "measure") intents.push(`成功条件: ${i.title}`);
        }
      }
      const usedWeb = usedWebFromMessages(state.messages);
      // deno-lint-ignore no-explicit-any
      const res: any = await modelClient.messages.create({
        model,
        max_tokens: 4000,
        system: VERIFY_SYSTEM,
        messages: [{ role: "user", content: verifyPrompt({ element: el, intents, finish, artifacts: (arts ?? []) as { id: string; title: string; content: string }[], usedWeb, definition: definition?.body ?? null, claimCheck: attemptCheck, checksItems: parsedAll?.checks.items ?? [], outputShape: parsedAll?.output ?? null }) }],
        output_config: { effort: "low", format: { type: "json_schema", schema: VERDICT_SCHEMA } },
      // deno-lint-ignore no-explicit-any
      } as any, { signal: sliceSignal() });
      await recordUsage(res.usage ?? {}, responseUsageMeta(res, { model }));
      const text = (res.content ?? []).find((b: { type: string }) => b.type === "text")?.text ?? "";
      const verdict = readVerdict(text);
      if (verdict) {
        const stepIdx = await addStep(admin, run.id, "thought", verdict.pass ? "検証: 合格" : `検証: 不足 ${verdict.gaps.length} 点`, verdict.gaps.join("\n") || null);
        const artifactRows = (arts ?? []) as { id: string; title: string }[];
        lastCheck = {
          pass: verdict.pass, gaps: verdict.gaps, model, checkedAt: new Date().toISOString(), verifyStepIdx: stepIdx,
          artifactIds: artifactRows.map((art) => art.id),
          // v3: the same answer's scoring, aligned by code to the
          // declared Checks items and the artifacts actually shown —
          // the seal (buildRunVerdict) derives any declared item this
          // left unscored. Absent blocks stay absent here.
          checksItems: parsedAll?.checks.items ?? [],
          ...alignVerdictScoring(verdict, { checksItems: parsedAll?.checks.items ?? [], artifacts: artifactRows }),
        };
        returnProvenance = { source: "verifier", verifyStepIdx: lastCheck.verifyStepIdx, artifactIds: lastCheck.artifactIds };
      }
      return verdict;
    } catch (e) {
      // run-slice-guard: let slice-deadline aborts propagate so agentLoop
      // defers verification to the next slice instead of skipping it.
      if (isSliceAbort(e, deadline, Date.now())) throw e;
      console.error("clay: verify failed", errorMessage(e));
      return null;
    }
  };

  // B8: plan coverage at apply time. A call is covered when its canonical
  // argument key matches an unconsumed, coverable entry of the approved
  // plan — and, for every call but a sign-in, policy's own verdict is not
  // deny (a denied call is never covered, whatever the plan says: the
  // plan gate already marked it, and this is the second wall). The claim
  // happens in the gate (needsApproval), before anything in the turn
  // executes, and consumption is marked on the plan itself, which
  // saveTranscript persists — so across slices an entry covers exactly
  // one execution. A call whose arguments drifted from the plan simply
  // finds no entry and asks on its own.
  const claimPlanCover = async (call: ToolCall): Promise<PlanCall | null> => {
    if (!approvedPlan) return null;
    if (call.name !== SIGN_IN_TOOL && verdictForCall(call).base === "deny") return null;
    const key = await planCallKey(call);
    const entry = matchPlanCall(approvedPlan, key);
    if (!entry) return null;
    entry.consumed = true;
    planMatches.set(call.id, entry);
    return entry;
  };

  // Circuit breakers (B11): the pre-write check the loop consults
  // before the approval gate — §6's ordering, after manifest deny and
  // before the approval composition (plan cover, sign-in, verdicts).
  // Only manifest-command writes are judged: they are the calls with
  // a target, a quota and a record. The check reads settled call
  // records only (the log callIntegration settles at the record
  // stage), and no verdict fact is consulted — not the mode, not a
  // delegation, not a standing rule, not a track record — so none of
  // them can lift a trip. A rehearsal plans its writes and a plan run
  // records them; neither dispatches, so neither can trip.
  const breakerTripsByCallId = new Map<string, BreakerTrip>();
  const breakerHold = async (call: ToolCall): Promise<{ reason: string } | null> => {
    if (run.rehearsal || planRun || !run.activity_space_id) return null;
    const it = integrationTools.get(call.name);
    if (!it?.command || it.command.effect !== "write") return null;
    // A denied call is the policy's refusal, never the breaker's
    // question: deny stands earlier in §6's ordering and the executor
    // answers it as a refusal.
    if (verdictForCall(call).base === "deny") return null;
    const targetKey = targetKeyOf(it.command, call.input);
    const counts = await loadBreakerCounts(admin, {
      spaceId: run.activity_space_id, runId: run.id, integrationId: it.integration.id,
      targetKey, now: new Date(),
    });
    const trip = evaluateBreakers(
      { integrationId: it.integration.id, integrationName: it.integration.name, command: it.command, targetKey },
      counts,
    );
    if (!trip) return null;
    breakerTripsByCallId.set(call.id, trip);
    return { reason: trip.reason };
  };

  // ── The coding loop (PR2): tree delivery, gate facts, the patch ──
  // A run whose definition declares a code change (parsedAll.coding)
  // and bound a workspace (PR1) receives its target repository's tree
  // in that workspace before the loop starts: the server resolves
  // repo + base branch → base SHA through the Space's GitHub
  // connection and delivers a snapshot the runner unpacks
  // (codingDelivery.ts); no credential ever enters the box. Delivery
  // is once per run — its step is the record a later slice reads
  // back instead of re-delivering (the branch may have moved; the
  // patch is against the delivered base). A rehearsal never receives
  // a tree (its machine calls are recorded, not run) and a plan run's
  // coding belongs to its apply run.
  const codingDecl = parsedAll?.coding ?? null;
  // A follow-up run (PR4) carries its amend brief on the session:
  // the tree then comes from the PR's head, and the finish publishes
  // back onto the same branch instead of opening a new PR.
  let codingSession: { target: CodingTarget; baseSha: string; delivered: boolean; amend: CodingAmendBrief | null } | null = null;

  /** A server-issued shell call into the run's bound machine, on the
   *  same asset_calls queue the model's own calls travel — one path
   *  (#7). Waits a little past the runner's own per-call cap: the
   *  command itself cannot outlive it. */
  const runCodingShell = async (command: string): Promise<{ ok: boolean; exitCode: number | null; stdout: string; stderr: string }> => {
    if (!machine) return { ok: false, exitCode: null, stdout: "", stderr: "ワークスペースがつながっていません" };
    const queued = await queueAssetCall(machine, "shell", { command });
    if (!queued.ok) return { ok: false, exitCode: null, stdout: "", stderr: queued.content };
    // A server-issued call never passes the loop's dispatch seam, so
    // the asset seam files its own pair on the mechanical log (P-22):
    // the asset_calls row and these events name each other.
    const shellStarted = Date.now();
    await recordRunEvent(admin, {
      runId: run.id, spaceId: run.activity_space_id, kind: "tool_call", toolName: "shell",
      argsSummary: await summarizeArgs({ command }).catch(() => null),
      payload: { asset_call_id: queued.id, via: "asset" },
    });
    const settleShell = async (outcome: string, errorClass: ErrorClass | null, r: { ok: boolean; exitCode: number | null; stdout: string; stderr: string }) => {
      await recordRunEvent(admin, {
        runId: run.id, spaceId: run.activity_space_id, kind: "tool_result", toolName: "shell",
        outcome, errorClass, durationMs: Date.now() - shellStarted,
        payload: { asset_call_id: queued.id, via: "asset" },
      });
      return r;
    };
    const until = Date.now() + 55_000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 1500));
      const { data: c } = await admin.from("asset_calls").select("status, result, error").eq("id", queued.id).maybeSingle();
      if (c?.status === "done") {
        const r = (c.result ?? {}) as { exit_code?: unknown; stdout?: unknown; stderr?: unknown };
        return await settleShell("ok", null, { ok: true, exitCode: typeof r.exit_code === "number" ? r.exit_code : null, stdout: String(r.stdout ?? ""), stderr: String(r.stderr ?? "") });
      }
      if (c?.status === "failed") return await settleShell("error", "tool_error", { ok: false, exitCode: null, stdout: "", stderr: String(c.error ?? "実行役で失敗しました") });
    }
    await admin.from("asset_calls").update({ status: "expired", finished_at: new Date().toISOString() }).eq("id", queued.id).in("status", ["pending", "claimed"]);
    return await settleShell("error", "timeout", { ok: false, exitCode: null, stdout: "", stderr: "時間内に答えがありませんでした" });
  };

  /** The finish gate's test evidence: this run's settled shell calls,
   *  read from asset_calls — the record, never the model's word. */
  const codingEvidence = async (): Promise<TestEvidence> => {
    const { data } = await admin.from("asset_calls").select("id, input, result, status, created_at")
      .eq("run_id", run.id).eq("tool", "shell").order("created_at", { ascending: true });
    const records: ShellCallRecord[] = ((data ?? []) as { id: string; input: unknown; result: unknown; status: string; created_at: string }[])
      .map((r) => {
        const exit = (r.result as { exit_code?: unknown } | null)?.exit_code;
        return {
          id: r.id,
          command: String((r.input as { command?: unknown } | null)?.command ?? ""),
          status: r.status,
          exitCode: typeof exit === "number" ? exit : null,
          at: r.created_at,
        };
      });
    return testEvidenceOf(records, codingDecl?.testCommand ?? null);
  };

  /** The change set, captured from the workspace at the gate / at
   *  the finish: null when the capture itself could not be read. */
  const captureChangeSet = async () => {
    const res = await runCodingShell(captureCommand());
    return res.ok ? parseChangeSet(res.stdout) : null;
  };

  /** The loop's end (design §4.2 step 6, §8): capture the change set,
   *  put its summary in the run record, and save the patch as the
   *  run's artifact — through the existing artifact machinery, not a
   *  new store. Once per run: a step of its title is the record. The
   *  change set is returned either way (a re-drive that finds the
   *  step already written re-captures without re-saving), because
   *  the publish (PR3) composes from the same capture. */
  const produceCodingPatch = async (): Promise<ChangeSet | null> => {
    if (!codingSession?.delivered || !codingDecl) return null;
    const { data: prior } = await admin.from("agent_run_steps").select("id")
      .eq("run_id", run.id).like("title", "変更パッチを保存:%").limit(1);
    const cs = await captureChangeSet().catch(() => null);
    if (!cs) {
      await addStep(admin, run.id, "error", "変更を読み取れませんでした", "ワークスペースから変更セットを読み取れなかったため、パッチは保存されませんでした。");
      return null;
    }
    if (prior?.length) return cs;
    const evidence = await codingEvidence().catch(() => ({ state: "missing" }) as TestEvidence);
    const summary = changeSetSummaryText({
      target: codingSession.target, baseSha: codingSession.baseSha, changeSet: cs, evidence,
      testCommand: codingDecl.testCommand,
    });
    if (cs.empty) {
      await addStep(admin, run.id, "artifact", "変更はありませんでした", summary);
      return cs;
    }
    const title = patchArtifactTitle(codingSession.target);
    const { data: existing } = await admin.from("agent_artifacts").select("id")
      .eq("element_id", run.element_id).eq("title", title).maybeSingle();
    const res = existing
      ? await admin.from("agent_artifacts").update({ content: cs.patch, format: "text", run_id: run.id, updated_at: new Date().toISOString() }).eq("id", existing.id).select("id").single()
      : await admin.from("agent_artifacts").insert({ element_id: run.element_id, run_id: run.id, title, content: cs.patch, format: "text", author_name: agentName }).select("id").single();
    await addStep(admin, run.id, "artifact", `変更パッチを保存: ${codingSession.target.repo}`,
      res.error ? `${summary}\n（パッチ本体の保存に失敗しました: ${res.error.message}）` : summary);
    return cs;
  };

  // ── The publish (PR3): the patch leaves through the connection ──
  // Design §4.2 step 7, §6 outbound, §7: the server composes the
  // run's verified patch into governed calls on the Space's GitHub
  // connection — branch at the delivered base, one tree commit of
  // the whole change set, the manifest's create_pull_request with
  // its verify read-back — and judges them with this run's own
  // machinery (breakerHold before verdicts, verdictForCall's
  // composition of manifest, mode, delegation and track record).
  // The calls then run through executeCall, so the call log, the
  // compensation record, the verify tally and the PR's link to the
  // Element (callIntegration's own post-step) all apply exactly as
  // for a call the model made. Nothing here is a model-facing tool,
  // and no credential enters the box: the box produced a patch, the
  // server applies it. When any call must ask — or a breaker holds
  // the batch, or the target sits outside the definition's declared
  // set (the critical class, §7) — the whole publish rests as ONE
  // pending approval carrying the finish (decision.ts' publish
  // rest), and the finish seals at the person's decision.
  type PublishOutcome = { kind: "landed" | "rested" | "refused" | "failed" };

  /** Parks the publish batch as the run's one pending approval —
   *  the compensation rest's shape (B9), for the same reason: the
   *  finish it interrupts rides with it, because the decision
   *  finalizes that settle instead of resuming a finished loop. */
  const restPublishBatch = async (
    calls: ToolCall[],
    settle: { finish: FinishPayload; verdict: RunVerdict | null; prCallId: string; amend?: { codeChangeId: string; repo: string; number: number; branch: string } },
    opts: { critical: boolean; trip: BreakerTrip | null },
  ): Promise<void> => {
    const pubPending: SavedPending = { calls, partial: [], publish: settle };
    await saveTranscript(pubPending);
    const display = displaysUnderMode(calls.map((c) => approvalDisplayFor(c)), mode);
    const trip = opts.trip;
    // An amend rests under its own name (PR4): the batch adds a
    // commit to an existing PR rather than opening one, and the
    // person judging it should read that, not "publish".
    const amend = settle.amend;
    const summary = trip ? trip.reason : `${amend ? "修正" : "公開"}の承認待ち: ${approvalSummary(display)}`;
    const inputHash = await sha256(canonicalCalls(calls));
    const { data: waiting } = await admin.from("agent_runs").update({ status: "awaiting_approval", summary })
      .eq("id", run.id).eq("status", "running").select("id").maybeSingle();
    if (!waiting) return; // cancelled meanwhile
    const { data: action } = await admin.from("agent_actions").insert({
      run_id: run.id, element_id: run.element_id, tool_use_id: calls[0].id, tool: "batch",
      input: {
        calls, display,
        publish: {
          repo: codingSession?.target.repo ?? "", critical: opts.critical,
          ...(amend ? { amend: { number: amend.number, branch: amend.branch } } : {}),
          ...(trip ? { breaker: { rule: trip.rule, target: trip.targetKey, evidence: trip.evidence } } : {}),
        },
      },
      input_hash: inputHash, summary,
      integration_id: integrationTools.get(calls[0].name)?.integration.id ?? null,
    }).select("id").single();
    await recordRunEvent(admin, {
      runId: run.id, spaceId: run.activity_space_id, kind: "approval_stop",
      payload: { calls: calls.map((c) => c.name), input_hash: inputHash },
    });
    if (trip) {
      // The trip's audit row, as the loop's own hold writes it: the
      // decision that answers this rest acknowledges it (the generic
      // acknowledgement in the decision path covers this run's trips).
      await admin.from("breaker_trips").insert({
        run_id: run.id, element_id: run.element_id, activity_space_id: run.activity_space_id,
        action_id: (action as { id: string } | null)?.id ?? null, rule: trip.rule,
        integration_id: trip.integrationId, integration_name: trip.integrationName,
        command_name: trip.commandName, target_key: trip.targetKey,
        evidence: trip.evidence, reason: trip.reason,
      }).then(() => {}, () => {});
    }
    await addStep(admin, run.id, "approval", summary,
      opts.critical && codingDecl ? publishCriticalReason(codingDecl, codingSession?.target.repo ?? "") : null);
    if (run.element_id) {
      await admin.from("element_comments").insert({
        element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
        content: amend
          ? `**修正の承認待ち** — ${summary}。承認すると、検証済みのパッチが GitHub 接続経由で PR ${amend.repo}#${amend.number} のブランチへ追加されます。`
          : `**公開の承認待ち** — ${summary}。承認すると、検証済みのパッチが GitHub 接続経由で適用され、PR が開かれます。`,
      });
    }
    if (run.triggered_by) {
      await admin.from("notifications").insert({
        recipient_id: run.triggered_by, actor_name: agentName, kind: "approval_requested", element_id: run.element_id,
        agent_action_id: (action as { id: string } | null)?.id ?? null,
        title: `${agentName} が${amend ? "修正" : "公開"}の承認を求めています`, body: summary,
      }).then(() => {}, () => {});
    }
  };

  /** The governed calls of a publish, resolved against the
   *  connection's declared commands: a publish exists only as the
   *  manifest declares it. Shared by the first publish and an
   *  iteration's amend (PR4) — one resolver, one route (#7). */
  const publishToolFor = (kind: PublishCommand) => {
    for (const [name, it] of integrationTools) {
      if (!isGithubRow(it.integration)) continue;
      if (publishCommandKind(it.command) === kind) return { name, it };
    }
    return null;
  };

  /**
   * Publishes one completed coding finish's patch. Every refusal is
   * a stated result on the run (and the Element's thread), never a
   * silent skip and never a partial tree: the base must not have
   * moved since delivery, the patch must prove itself whole against
   * the change set, and every base file it touches must read back
   * at the delivered base.
   */
  const publishCodingChange = async (input: {
    finish: FinishPayload; verdict: RunVerdict | null; changeSet: ChangeSet;
  }): Promise<PublishOutcome> => {
    if (!codingSession?.delivered || !codingDecl) return { kind: "refused" };
    const target = codingSession.target;
    const baseSha = codingSession.baseSha;
    // Once per run: a step of any of these titles is the record an
    // earlier attempt of this same finish already left.
    const { data: priorPublish } = await admin.from("agent_run_steps").select("id")
      .eq("run_id", run.id)
      .or("title.like.PR を開きました:%,title.like.公開の承認待ち:%,title.like.公開を止めました:%")
      .limit(1);
    if (priorPublish?.length) return { kind: "landed" };
    const refuse = async (reason: string): Promise<PublishOutcome> => {
      await addStep(admin, run.id, "error", "公開を止めました", reason);
      if (run.element_id) {
        await admin.from("element_comments").insert({
          element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
          content: `**PR は開かれていません** — ${reason}。変更パッチは実行の成果物として残っています。`,
        });
      }
      return { kind: "refused" };
    };
    if (!run.element_id) return refuse("この実行には Element がないため、PR の紐付け先がありません");
    if (input.changeSet.empty) return { kind: "refused" };

    // The base must be where delivery left it: the patch was
    // computed against that tree, and applying it over a moved base
    // would silently revert the base's own newer changes to the
    // files it touches.
    const tokens = await githubTokens(admin, run.activity_space_id).catch(() => [null] as (string | null)[]);
    let currentBase: string;
    try {
      currentBase = await fetchBaseSha(tokens, target);
    } catch (e) {
      return refuse(`ベースの現在位置を確認できませんでした: ${errorMessage(e)}`);
    }
    if (currentBase !== baseSha) {
      return refuse(`ベースブランチ ${target.baseBranch} が、ツリーを届けた時点（${baseSha.slice(0, 7)}）から ${currentBase.slice(0, 7)} へ動いています。古いベースに対するパッチを新しいベースへ公開はしません。実行し直してください`);
    }
    const patchFiles = parsePatchFiles(input.changeSet.patch);
    const baseFiles = new Map<string, { content: string; blobSha: string } | null>();
    for (const pf of patchFiles) {
      if (!pf.oldPath || pf.kind === "add") continue;
      const got = await fetchRepoFileAtSha(tokens, target, pf.oldPath, baseSha).catch(() => null);
      if (!got) return refuse(`${pf.oldPath} のベース内容を取得できませんでした`);
      if (!got.ok) {
        return refuse(got.code === "binary"
          ? `${pf.oldPath} はバイナリファイルのため、この公開では扱えません`
          : got.code === "too_large"
            ? `${pf.oldPath} が大きすぎて読み取れず、パッチを適用できません`
            : `${pf.oldPath} がベース（${baseSha.slice(0, 7)}）に見つかりませんでした`);
      }
      baseFiles.set(pf.oldPath, { content: got.content, blobSha: got.blobSha });
    }

    const title = pullRequestTitle(await elementTitle(), input.finish.summary);
    const evidence = await codingEvidence().catch(() => ({ state: "missing" }) as TestEvidence);
    const changeSummary = changeSetSummaryText({
      target, baseSha, changeSet: input.changeSet, evidence, testCommand: codingDecl.testCommand,
    });
    const composed = composePublish({
      target, branch: branchNameForRun(run.id), changeSet: input.changeSet, patchFiles, baseFiles,
      commitMessage: title,
      prTitle: title,
      prBody: pullRequestBody({ finishSummary: input.finish.summary, finishMessage: input.finish.message, changeSummary }),
    });
    if (!composed.ok) return refuse(composed.reason);
    const plan = composed.plan;

    // The governed calls, resolved against the connection's declared
    // commands: the publish exists only as the manifest declares it.
    const branchTool = publishToolFor("create_branch");
    const pushTool = plan.writes.length ? publishToolFor("push_files") : null;
    const deleteTool = plan.deletes.length ? publishToolFor("delete_file") : null;
    const prTool = publishToolFor("create_pull_request");
    if (!branchTool || !prTool || (plan.writes.length && !pushTool) || (plan.deletes.length && !deleteTool)) {
      return refuse("GitHub 接続の宣言に、公開に必要なコマンド（ブランチ作成・ファイルの一括反映・PR 作成）が揃っていません。接続テストでコマンドが宣言されているか確認してください");
    }
    const [owner, ...repoParts] = target.repo.split("/");
    const repoName = repoParts.join("/");
    const calls: ToolCall[] = [];
    const addCall = (toolName: string, callInput: Record<string, unknown>) =>
      calls.push({ id: `publish-${calls.length + 1}`, name: toolName, input: callInput });
    addCall(branchTool.name, { owner, repo: repoName, branch: plan.branch, from_branch: target.baseBranch });
    if (pushTool) {
      addCall(pushTool.name, {
        owner, repo: repoName, branch: plan.branch, files: plan.writes, message: plan.commitMessage,
      });
    }
    if (deleteTool) {
      for (const d of plan.deletes) {
        addCall(deleteTool.name, { owner, repo: repoName, path: d.path, message: plan.commitMessage, branch: plan.branch, sha: d.sha });
      }
    }
    addCall(prTool.name, {
      owner, repo: repoName, title: plan.pr.title, body: plan.pr.body, head: plan.pr.head, base: plan.pr.base,
    });
    const prCallId = calls[calls.length - 1].id;

    // Judged as any manifest write is judged — the breaker before
    // the verdict, the verdict the run's own composition — plus the
    // one class that is this seam's own: a target outside the
    // definition's declared set always rests (design §7), whatever
    // the mode, the delegation or the track record says.
    const critical = publishIsCritical(codingDecl, target.repo);
    let trip: BreakerTrip | null = null;
    let mustRest = critical;
    for (const call of calls) {
      const hold = await breakerHold(call);
      if (hold && !trip) trip = breakerTripsByCallId.get(call.id) ?? null;
      const v = verdictForCall(call);
      if (v.base === "deny") {
        const it = integrationTools.get(call.name);
        const refusal = chainDeniedCalls.has(call.id)
          ? chainDenyRefusal(it?.integration.name ?? call.name, it ? operationOf(it, call.input) : call.name)
          : it?.command ? manifestDenyRefusal(it.command.name) : "公開の呼び出しがポリシーで拒否されました";
        return refuse(`公開の呼び出しが拒否されました: ${refusal}`);
      }
      if (v.final === "ask") mustRest = true;
    }
    if (trip) mustRest = true;
    if (mustRest) {
      await restPublishBatch(calls, { finish: input.finish, verdict: input.verdict, prCallId }, { critical, trip });
      return { kind: "rested" };
    }

    // Nothing held the batch: it runs now, with the loop's own
    // bookkeeping for the asks it lifts — a policy approval for the
    // mode's or the track record's lift, the delegation disclosure
    // for full delegation's.
    const landed: string[] = [];
    for (const call of calls) {
      const it = integrationTools.get(call.name);
      const v = verdictForCall(call);
      let publishPolicyActionId: string | null = null;
      if (v.base === "ask" && (mode === "free" || v.lift === "track-record")) {
        const display = approvalDisplayFor(call);
        publishPolicyActionId = await recordPolicyApproval(admin, {
          runId: run.id, elementId: run.element_id, call, display, mode,
          integrationId: it?.integration.id ?? null,
          ...(v.lift === "track-record" ? { source: "track-record" as const } : {}),
        });
        await addStep(admin, run.id, "approval", `ポリシー承認で実行: ${approvalSummary([display])}`,
          v.lift === "track-record"
            ? "この公開の呼び出しは、これまで問題なく完了した実績により、承認を求めずに実行しました。記録はポリシー承認（実績）として残ります。"
            : "Space の承認モード（自由行動）により、承認を求めずに実行しました。");
      } else if (v.final === "allow" && liftOf(factsForCall(call)) === "delegation") {
        liftedDisplays.push(approvalDisplayFor(call));
      }
      const r = await executeCall(call);
      if (publishPolicyActionId) await settlePolicyApproval(admin, publishPolicyActionId, !r.is_error, r.verify);
      if (r.is_error) {
        await flushLifted();
        const doneText = landed.length ? `すでに実行された呼び出し: ${landed.join("、")}。` : "";
        await addStep(admin, run.id, "error", "公開が完了しませんでした",
          `${it?.integration.name ?? ""}: ${operationOf(it, call.input)} が失敗しました: ${r.content.slice(0, 300)}。${doneText}パッチは成果物として残っています。`);
        if (run.element_id) {
          await admin.from("element_comments").insert({
            element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
            content: `**公開が完了しませんでした** — ${operationOf(it, call.input)} が失敗しました。${doneText}変更パッチは実行の成果物として残っています。`,
          });
        }
        return { kind: "failed" };
      }
      landed.push(operationOf(it, call.input));
      if (publishCommandKind(it?.command) === "create_pull_request") {
        await notePublishLanded(r.content);
      }
    }
    await flushLifted();
    return { kind: "landed" };
  };

  /**
   * Publishes one follow-up finish's patch as an added commit on
   * its PR's existing branch (coding PR4). The same publish path as
   * the first publish — the same patch-integrity composition
   * (composeAmend shares resolvePublishWrites), the same manifest
   * calls resolved the same way, the same judging (breaker before
   * verdict, the critical law for a target outside the declared
   * set), the same rest when a call must ask — with the differences
   * the shape itself dictates: no branch is created and no PR is
   * opened; the base the patch applies against is the PR head the
   * tree was delivered at, and the head must not have moved since.
   */
  const publishCodingAmend = async (input: {
    finish: FinishPayload; verdict: RunVerdict | null; changeSet: ChangeSet;
  }): Promise<PublishOutcome> => {
    const brief = codingSession?.amend ?? null;
    if (!codingSession?.delivered || !codingDecl || !brief) return { kind: "refused" };
    const target = codingSession.target;
    const headSha = codingSession.baseSha;
    // Once per run, as the first publish's guard: a step of any of
    // these titles is the record an earlier attempt already left.
    const { data: priorAmend } = await admin.from("agent_run_steps").select("id")
      .eq("run_id", run.id)
      .or("title.like.PR を更新しました:%,title.like.修正の承認待ち:%,title.like.修正を止めました:%")
      .limit(1);
    if (priorAmend?.length) return { kind: "landed" };
    const refuse = async (reason: string): Promise<PublishOutcome> => {
      await addStep(admin, run.id, "error", "修正を止めました", reason);
      if (run.element_id) {
        await admin.from("element_comments").insert({
          element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
          content: `**PR は更新されていません** — ${reason}。変更パッチは実行の成果物として残っています。`,
        });
      }
      return { kind: "refused" };
    };
    if (!run.element_id) return refuse("この実行には Element がないため、PR の紐付け先がありません");
    if (input.changeSet.empty) return { kind: "refused" };

    // The head must be where delivery left it: the patch was
    // computed against the head's tree, and a head that moved (a
    // person's own push, another amend) makes this patch a stranger
    // to the branch it would land on.
    const tokens = await githubTokens(admin, run.activity_space_id).catch(() => [null] as (string | null)[]);
    const ref: PullRef = { repo: brief.repo, number: brief.number };
    let pull: GithubPull;
    try {
      pull = await withGithubToken(tokens, (t) => fetchPull(ref, t));
    } catch (e) {
      return refuse(`PR の現在の状態を確認できませんでした: ${errorMessage(e)}`);
    }
    if (pull.state !== "open") {
      return refuse(`PR ${brief.repo}#${brief.number} はすでに ${pull.state === "merged" ? "マージ" : "クローズ"}されているため、修正は追加しません`);
    }
    if (pull.head_sha !== headSha) {
      return refuse(`PR のヘッドが、ツリーを届けた時点（${headSha.slice(0, 7)}）から ${pull.head_sha?.slice(0, 7) ?? "不明"} へ動いています。古いヘッドに対するパッチを新しいヘッドへは追加しません。実行し直してください`);
    }
    if (pull.head_ref !== brief.branch) {
      return refuse(`PR のブランチが、届けた時点の ${brief.branch} から ${pull.head_ref ?? "不明"} へ変わっています`);
    }
    const patchFiles = parsePatchFiles(input.changeSet.patch);
    const baseFiles = new Map<string, { content: string; blobSha: string } | null>();
    for (const pf of patchFiles) {
      if (!pf.oldPath || pf.kind === "add") continue;
      const got = await fetchRepoFileAtSha(tokens, target, pf.oldPath, headSha).catch(() => null);
      if (!got) return refuse(`${pf.oldPath} のヘッド内容を取得できませんでした`);
      if (!got.ok) {
        return refuse(got.code === "binary"
          ? `${pf.oldPath} はバイナリファイルのため、この修正では扱えません`
          : got.code === "too_large"
            ? `${pf.oldPath} が大きすぎて読み取れず、パッチを適用できません`
            : `${pf.oldPath} がヘッド（${headSha.slice(0, 7)}）に見つかりませんでした`);
      }
      baseFiles.set(pf.oldPath, { content: got.content, blobSha: got.blobSha });
    }

    const composed = composeAmend({ changeSet: input.changeSet, patchFiles, baseFiles });
    if (!composed.ok) return refuse(composed.reason);
    const plan = composed.plan;

    const pushTool = plan.writes.length ? publishToolFor("push_files") : null;
    const deleteTool = plan.deletes.length ? publishToolFor("delete_file") : null;
    if ((plan.writes.length && !pushTool) || (plan.deletes.length && !deleteTool)) {
      return refuse("GitHub 接続の宣言に、修正に必要なコマンド（ファイルの一括反映・削除）が揃っていません。接続テストでコマンドが宣言されているか確認してください");
    }
    const [owner, ...repoParts] = target.repo.split("/");
    const repoName = repoParts.join("/");
    const message = amendCommitMessage(await elementTitle(), brief.number);
    const calls: ToolCall[] = [];
    const addCall = (toolName: string, callInput: Record<string, unknown>) =>
      calls.push({ id: `publish-${calls.length + 1}`, name: toolName, input: callInput });
    if (pushTool) {
      addCall(pushTool.name, {
        owner, repo: repoName, branch: brief.branch, files: plan.writes, message,
      });
    }
    if (deleteTool) {
      for (const d of plan.deletes) {
        addCall(deleteTool.name, { owner, repo: repoName, path: d.path, message, branch: brief.branch, sha: d.sha });
      }
    }
    const firstCallId = calls[0].id;

    // Judged exactly as the first publish is judged — the breaker
    // before the verdict, the verdict the run's own composition,
    // and the critical law over both.
    const critical = publishIsCritical(codingDecl, target.repo);
    let trip: BreakerTrip | null = null;
    let mustRest = critical;
    for (const call of calls) {
      const hold = await breakerHold(call);
      if (hold && !trip) trip = breakerTripsByCallId.get(call.id) ?? null;
      const v = verdictForCall(call);
      if (v.base === "deny") {
        const it = integrationTools.get(call.name);
        const refusal = chainDeniedCalls.has(call.id)
          ? chainDenyRefusal(it?.integration.name ?? call.name, it ? operationOf(it, call.input) : call.name)
          : it?.command ? manifestDenyRefusal(it.command.name) : "修正の呼び出しがポリシーで拒否されました";
        return refuse(`修正の呼び出しが拒否されました: ${refusal}`);
      }
      if (v.final === "ask") mustRest = true;
    }
    if (trip) mustRest = true;
    if (mustRest) {
      await restPublishBatch(calls, {
        finish: input.finish, verdict: input.verdict, prCallId: firstCallId,
        amend: { codeChangeId: brief.codeChangeId, repo: brief.repo, number: brief.number, branch: brief.branch },
      }, { critical, trip });
      return { kind: "rested" };
    }

    const landed: string[] = [];
    for (const call of calls) {
      const it = integrationTools.get(call.name);
      const v = verdictForCall(call);
      let publishPolicyActionId: string | null = null;
      if (v.base === "ask" && (mode === "free" || v.lift === "track-record")) {
        const display = approvalDisplayFor(call);
        publishPolicyActionId = await recordPolicyApproval(admin, {
          runId: run.id, elementId: run.element_id, call, display, mode,
          integrationId: it?.integration.id ?? null,
          ...(v.lift === "track-record" ? { source: "track-record" as const } : {}),
        });
        await addStep(admin, run.id, "approval", `ポリシー承認で実行: ${approvalSummary([display])}`,
          v.lift === "track-record"
            ? "この修正の呼び出しは、これまで問題なく完了した実績により、承認を求めずに実行しました。記録はポリシー承認（実績）として残ります。"
            : "Space の承認モード（自由行動）により、承認を求めずに実行しました。");
      } else if (v.final === "allow" && liftOf(factsForCall(call)) === "delegation") {
        liftedDisplays.push(approvalDisplayFor(call));
      }
      const r = await executeCall(call);
      if (publishPolicyActionId) await settlePolicyApproval(admin, publishPolicyActionId, !r.is_error, r.verify);
      if (r.is_error) {
        await flushLifted();
        const doneText = landed.length ? `すでに実行された呼び出し: ${landed.join("、")}。` : "";
        await addStep(admin, run.id, "error", "修正が完了しませんでした",
          `${it?.integration.name ?? ""}: ${operationOf(it, call.input)} が失敗しました: ${r.content.slice(0, 300)}。${doneText}パッチは成果物として残っています。`);
        if (run.element_id) {
          await admin.from("element_comments").insert({
            element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
            content: `**修正が完了しませんでした** — ${operationOf(it, call.input)} が失敗しました。${doneText}変更パッチは実行の成果物として残っています。`,
          });
        }
        return { kind: "failed" };
      }
      landed.push(operationOf(it, call.input));
    }
    await flushLifted();
    await noteAmendLanded(brief);
    return { kind: "landed" };
  };

  if (codingDecl && machine && !run.rehearsal && !planRun) {
    try {
      const { data: priorSteps } = await admin.from("agent_run_steps").select("detail")
        .eq("run_id", run.id).like("title", "コードを受け取りました:%")
        .order("idx", { ascending: false }).limit(1);
      const prior = parseDeliveryDetail((priorSteps?.[0] as { detail?: string | null } | undefined)?.detail);
      if (prior) {
        codingSession = { target: { repo: prior.repo, baseBranch: prior.baseBranch }, baseSha: prior.baseSha, delivered: true, amend: codingAmendBrief };
      } else if (codingAmendBrief) {
        // A follow-up run's delivery (PR4): the target is the brief's
        // PR, the tree is its head's as the router recorded it — the
        // declared set still governs (a definition changed since the
        // PR opened narrows this run exactly as it would a first
        // run), and the SHA is fixed, never re-resolved to wherever
        // the branch has moved since.
        const brief = codingAmendBrief;
        const inSet = codingDecl.repositories.some((r) => r.toLowerCase() === brief.repo.toLowerCase());
        if (!inSet) {
          await addStep(admin, run.id, "error", "コードを届けられませんでした", targetRefusalText("repo_outside_set", codingDecl));
        } else {
          const target: CodingTarget = { repo: brief.repo, baseBranch: brief.branch };
          const out = await deliverTreeAtShaToWorkspace({
            admin, runId: run.id, spaceId: run.activity_space_id, target, sha: brief.headSha, runShell: runCodingShell,
          });
          if (out.ok) {
            codingSession = { target, baseSha: out.baseSha, delivered: true, amend: brief };
            await addStep(admin, run.id, "action", deliveryStepTitle(target, out.baseSha),
              [`repo=${target.repo}`, `base=${target.baseBranch}`, `sha=${out.baseSha}`, `amend=${brief.codeChangeId}`, `pr=${brief.number}`, `event=${brief.eventKind}`, out.files != null ? `${out.files} ファイル` : ""].filter(Boolean).join("\n"));
          } else {
            await addStep(admin, run.id, "error", "コードを届けられませんでした",
              `${target.repo}（${target.baseBranch}）のツリー取得に失敗しました（理由コード: ${out.code}）。${out.detail}`);
          }
        }
      } else {
        const texts: string[] = [];
        if (run.element_id) {
          const { data: el } = await userDb.from("elements").select("title, description").eq("id", run.element_id).maybeSingle();
          if (el) texts.push(`${(el as { title?: string }).title ?? ""}\n${(el as { description?: string | null }).description ?? ""}`);
        }
        const resolved = resolveCodingTarget(codingDecl, texts);
        if (!resolved.ok) {
          await addStep(admin, run.id, "error", "コードを届けられませんでした", targetRefusalText(resolved.reason, codingDecl));
        } else {
          const out = await deliverTreeToWorkspace({
            admin, runId: run.id, spaceId: run.activity_space_id, target: resolved.target, runShell: runCodingShell,
          });
          if (out.ok) {
            codingSession = { target: resolved.target, baseSha: out.baseSha, delivered: true, amend: null };
            await addStep(admin, run.id, "action", deliveryStepTitle(resolved.target, out.baseSha),
              [`repo=${resolved.target.repo}`, `base=${resolved.target.baseBranch}`, `sha=${out.baseSha}`, out.files != null ? `${out.files} ファイル` : ""].filter(Boolean).join("\n"));
          } else {
            await addStep(admin, run.id, "error", "コードを届けられませんでした",
              `${resolved.target.repo}（${resolved.target.baseBranch}）のツリー取得に失敗しました（理由コード: ${out.code}）。${out.detail}`);
          }
        }
      }
    } catch (e) {
      // A delivery problem never breaks the run: it goes on without a
      // tree, and the finish gate refuses its "completed" in the open.
      console.error("clay: coding delivery failed", errorMessage(e));
    }
  }

  const outcome = await runLoop(state, {
    events: makeRunEventSink(admin, run, (name) => catalogTool(name)?.input_schema),
    // Every tool the run offers is held to its own definition before it
    // runs (toolArgsGate): the catalog's and a connection's declared
    // commands whole, a remote MCP server's schema to its required and
    // declared names, the run's own tools (finish, ask_question …) to
    // their required arguments — their executors read leniently.
    argumentsProblem: toolArgsGate(tools, (name) => {
      const it = integrationTools.get(name);
      if (it) return !it.drive && it.remote ? "required" : "full";
      return isCatalogTool(name) ? "full" : "missing";
    }),
    callModel: async (messages) => {
      const stopController = new AbortController();
      let stopPollInFlight = false;
      const stopTimer = setInterval(() => {
        if (stopController.signal.aborted || stopPollInFlight) return;
        stopPollInFlight = true;
        void isCancelled().then((stopped) => {
          if (stopped) stopController.abort();
        }).catch(() => {}).finally(() => { stopPollInFlight = false; });
      }, 1000);
      try {
        const signal = AbortSignal.any([sliceSignal(), stopController.signal]);
        let draftStepIdx: number | null = null;
        const { turn, raw: res, snapshot: nextSnap } = await callRunModel({
          client: modelClient,
          model,
          snapshot: requestSnapshot!,
          toolParams,
          messages,
          signal,
          external,
          containerId,
          lastMessageId,
          includeDiagnostics: !external && !!engineSnapshot.features.cache_diagnostics,
          streamDraft: external ? undefined : {
            onUpdate: async (toolName, partialText) => {
              const title = toolName === "save_artifact" ? "成果物を書いています" : "完了報告を書いています";
              if (draftStepIdx === null) {
                draftStepIdx = await addStep(admin, run.id, "draft", title, partialText);
              } else {
                await updateStep(admin, run.id, draftStepIdx, title, partialText);
              }
            },
            onClose: async () => {
              if (draftStepIdx !== null) {
                const idx = draftStepIdx;
                draftStepIdx = null;
                await deleteStep(admin, run.id, idx).catch(() => {});
              }
            },
          },
          onBaselineFallback: async (fallback, reason) => {
            requestSnapshot = fallback;
            await addStep(admin, run.id, "status", "拡張した呼び出しが断られたため、基本の呼び出しで続けます", reason);
          },
          onContainerReset: () => { containerId = undefined; },
          onToolJsonRetry: async () => {
            await addStep(admin, run.id, "status", "道具呼び出しの形式が崩れたため、引数を短くして自動でやり直します");
          },
          onAppliedEdits: async (cleared) => {
            await addStep(admin, run.id, "status", `古い道具の結果を ${cleared} 件片付けました`);
          },
          onResponseIds: ({ messageId, containerId: nextContainer }) => {
            if (messageId) lastMessageId = messageId;
            if (nextContainer) containerId = nextContainer;
          },
        });
        requestSnapshot = nextSnap;
        if (!external) {
          for (const s of webStepsWithResults(res.content ?? [])) {
            await addStep(admin, run.id, s.type === "error" ? "error" : "action", s.title, s.errorCode ?? null);
          }
          const fb = fallbackStepOf(res.content ?? []);
          if (fb) {
            await addStep(admin, run.id, "status", fb.title);
          }
        }
        return turn;
      } catch (e) {
        if (stopController.signal.aborted) {
          return { content: [], stop_reason: "end_turn", usage: {}, aborted: true as const };
        }
        throw e;
      } finally {
        clearInterval(stopTimer);
      }
    },
    kindOf,
    parallelSafe: (call) => {
      if (isCatalogTool(call.name)) {
        const tool = catalogTool(call.name);
        return !!tool && effectOfCall(tool, call.input) === "read";
      }
      const it = integrationTools.get(call.name);
      if (it) return integrationCallIsRead(it, call);
      return call.name === "pc_read";
    },
    breakerHold,
    // The give-up judgement (B13): the run's failure counts against
    // the declared caps, asked at every loop head. A plan run's calls
    // are records, not executions, so its patience is never spent.
    ...(planRun ? {} : { giveUp: currentGiveUp }),
    // A rehearsal never asks: its writes are blocked, not approved, so
    // nothing waits for a person mid-trial. A plan run never asks either:
    // its writes are recorded, not approved, and the plan as a whole is
    // the approval the person gives. An apply run asks for anything the
    // approved plan does not cover (claimPlanCover).
    needsApproval: async (call) => {
      if (run.rehearsal || planRun) return false;
      if (approvedPlan && (await claimPlanCover(call))) return false;
      if (call.name === SIGN_IN_TOOL) {
        // D6: only the ask mode ever holds a sign-in, and only a
        // stored credential's first-ever use. The verdict machinery's
        // facts cannot see this — it rests on the runner's page and
        // the audit trail — so it is judged here, from the same
        // server-side resolution the executor will use, and cached
        // for the card and the call. An unreadable trail reads as
        // never-used: when consent cannot be disproven, it is asked.
        if (mode !== "ask" || !runner || !run.activity_space_id) return false;
        const resolved = await resolveSignInTarget(call).catch(() => null);
        if (!resolved) return false;
        signInGate.set(call.id, resolved.target);
        const usedBefore = resolved.target.stored
          ? await hasSignInUse(admin, resolved.target.stored.id).catch(() => false)
          : false;
        return signInNeedsAsk({ mode, target: resolved.target, usedBefore });
      }
      return verdictForCall(call).final === "ask";
    },
    execute: async (call) => {
      // The rehearsal gate stands in front of every executor: a call in
      // a rehearsal run can only ever read, plan, or keep the run's own
      // books — the approval composition below is never reached.
      if (run.rehearsal) return await rehearsalGate(call);
      // The plan gate, likewise: a plan run's writes are recorded, never
      // executed, and the approval composition is never reached.
      if (planRun) return await planGate(call);
      // B8: a call the approved plan covers. Its premise is re-checked
      // first where the plan recorded one: the verify pre-state is
      // re-read, and a drifted premise fails the call closed with the
      // diff on the record — the plan was approved against the state it
      // saw. The execution itself is recorded as a plan approval (the
      // policy-approval discipline: the only code that lifts an ask
      // writes its row first), settled with the call's outcome.
      const covered = planMatches.get(call.id);
      if (covered) {
        const cit = integrationTools.get(call.name);
        // B10 (§5.3, apply time): the covered call is asserted
        // against the fence before it runs. The scope is immutable,
        // so this holds by construction — claimPlanCover already
        // refused to cover a call whose base verdict is a deny —
        // but an approval must never be able to widen a binding, so
        // the assert is made here too, and if it is ever reached it
        // fails closed the way a drifted premise does.
        if (runScope && cit) {
          const chainFact = chainFactFor(runScope, cit, call);
          if (chainFact && !chainFact.inScope) {
            const text = chainDenyRefusal(cit.integration.name, operationOf(cit, call.input));
            const chainActionId = await recordPlanApproval(admin, {
              runId: run.id, elementId: run.element_id, call, display: covered.display,
              planActionId: approvedPlan?.actionId ?? null,
              integrationId: cit.integration.id, decidedBy: run.triggered_by,
            });
            if (chainActionId) await settlePlanApproval(admin, chainActionId, false, { chainDenied: true });
            await addStep(admin, run.id, "approval", `連鎖の範囲外のため実行しません: ${covered.label}`, text);
            chainDeniedCount++;
            return { content: text, is_error: true };
          }
        }
        if (cit && covered.expected) {
          const drift = await checkPlanDrift(cit, call, covered.expected);
          if (drift && drift.length) {
            const text = `計画の前提が変わっています（${verifyDiffText(drift)}）。計画は計画時の状態に対して承認されたため、この呼び出しは実行しません。現在の状態を確認し、必要なら計画を立て直してください。`;
            const driftActionId = await recordPlanApproval(admin, {
              runId: run.id, elementId: run.element_id, call, display: covered.display,
              planActionId: approvedPlan?.actionId ?? null,
              integrationId: cit.integration.id, decidedBy: run.triggered_by,
            });
            if (driftActionId) await settlePlanApproval(admin, driftActionId, false, { drift });
            await addStep(admin, run.id, "approval", `計画の前提が変化: ${covered.label}`, text);
            return { content: text, is_error: true };
          }
        }
        const planActionId = await recordPlanApproval(admin, {
          runId: run.id, elementId: run.element_id, call, display: covered.display,
          planActionId: approvedPlan?.actionId ?? null,
          integrationId: cit?.integration.id ?? null, decidedBy: run.triggered_by,
        });
        await addStep(admin, run.id, "approval", `計画により自動実行: ${covered.label}`,
          "承認済みの計画に挙がった呼び出し（引数が一致）のため、承認を求めずに実行しました。");
        const r = await executeCall(call);
        if (planActionId) await settlePlanApproval(admin, planActionId, !r.is_error, { verify: r.verify });
        return r;
      }
      const v = verdicts.get(call.id);
      // A deny verdict is refused here, by the policy itself: the call is
      // never dispatched, so no executor path can grow around the
      // refusal. (Each executor still rechecks at the moment it runs —
      // an approval given before a rule denied these arguments must not
      // carry them through the decision path, which never passes here.)
      if (v?.final === "deny") {
        // B10: the fence's refusal, worded as the fence's. When a
        // call is refused twice over (the fence and the manifest),
        // the chain reason is the recorded one — it was judged
        // first, and it is the one that tells the model the truth:
        // no argument change inside this run can move it.
        if (chainDeniedCalls.has(call.id)) {
          const deniedTool = integrationTools.get(call.name);
          const refusal = chainDenyRefusal(
            deniedTool?.integration.name ?? call.name,
            deniedTool ? operationOf(deniedTool, call.input) : call.name,
          );
          await addStep(admin, run.id, "action", `${deniedTool?.integration.name ?? call.name}: ${deniedTool ? operationOf(deniedTool, call.input) : call.name}`, refusal.slice(0, 500));
          chainDeniedCount++;
          return { content: refusal, is_error: true };
        }
        if (isCatalogTool(call.name)) {
          const refusal = catalogDenyRefusal(call.name, call.input);
          await addStep(admin, run.id, "action", `Clayware: ${catalogOperation(call.name, call.input)}`, refusal);
          return { content: refusal, is_error: true };
        }
        const deniedTool = integrationTools.get(call.name);
        if (deniedTool?.command) {
          const refusal = manifestDenyRefusal(deniedTool.command.name);
          await addStep(admin, run.id, "action", `${deniedTool.integration.name}: ${operationOf(deniedTool, call.input)}`, refusal.slice(0, 500));
          return { content: refusal, is_error: true };
        }
      }
      // The free mode lifted this call's ask — or its earned track
      // record did (B7): either way it runs as a policy approval —
      // recorded before it runs, settled when it lands, and announced
      // when the call is critical, so what ran unasked is as visible
      // as what a person approved. The record's decision_source names
      // which lift it was: the mode's, or the action's own record.
      let policyActionId: string | null = null;
      if (v && v.base === "ask" && (mode === "free" || v.lift === "track-record")) {
        const display = approvalDisplayFor(call);
        const summary = approvalSummary([display]);
        const byTrackRecord = v.lift === "track-record";
        policyActionId = await recordPolicyApproval(admin, {
          runId: run.id, elementId: run.element_id, call, display, mode,
          integrationId: integrationTools.get(call.name)?.integration.id ?? null,
          ...(byTrackRecord ? { source: "track-record" as const } : {}),
        });
        if (byTrackRecord) {
          const it = integrationTools.get(call.name);
          const clean = grantFactFor(autonomyGrants, it?.integration.id, it?.command?.name)?.clean ?? 0;
          await addStep(admin, run.id, "approval", `実績により自動実行: ${summary}`,
            `この操作は、これまで問題なく完了した実績（${clean} 回）により、承認を求めずに実行しました。記録はポリシー承認（実績）として残ります。`);
        } else {
          await addStep(admin, run.id, "approval", `ポリシー承認で実行: ${summary}`, "Space の承認モード（自由行動）により、承認を求めずに実行しました。");
          if (display.critical) {
            await admin.from("element_comments").insert({
              element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
              content: `**ポリシー承認で実行** — ${summary}。重要な操作のため記録しています。Space の承認モード（自由行動）により、承認は求めませんでした。`,
            });
            if (run.triggered_by) {
              await admin.from("notifications").insert({
                recipient_id: run.triggered_by, actor_name: agentName, kind: "status_change", element_id: run.element_id,
                agent_action_id: policyActionId, title: "重要な操作をポリシー承認で実行しました", body: summary,
              }).then(() => {}, () => {});
            }
          }
        }
      }
      // A write full delegation lifted runs unasked: it is collected
      // here and announced once, when the turn's batch lands
      // (flushLifted, at the turn's end). Mutually exclusive with the
      // policy approval above — that one is a call whose verdict asked
      // and the mode lifted; this one's verdict never asked.
      if (!policyActionId && v?.final === "allow" && liftOf(factsForCall(call)) === "delegation") {
        liftedDisplays.push(approvalDisplayFor(call));
      }
      const r = await executeCall(call);
      if (policyActionId) await settlePolicyApproval(admin, policyActionId, !r.is_error, r.verify);
      return r;
    },
    onUsage: recordUsage,
    onSliceAbort: ({ sliceAborts, gaveUp }) => {
      void recordRunEvent(admin, {
        runId: run.id, spaceId: run.activity_space_id, kind: "failure",
        errorClass: "timeout", payload: { phase: "slice_abort", attempt: sliceAborts, gave_up: gaveUp },
      });
    },
    verify: run.mode === "reply" || external || planRun ? undefined : verifyFinish,
    mechanicalCheck: run.mode === "reply" || external || planRun ? undefined : mechanicalCheck,
    revisionMessage: run.mode === "reply" || external || planRun ? undefined : revisionMessage,
    afterTurn: async () => { await flushLifted(); await saveTranscript(); },
    // A Worker's own model endpoint may not take image blocks.
    acceptsImages: !external,
    budgetExceeded: () => spentBefore + usage.cost >= budget || usage.cost >= runCap,
    cancelled: async () => {
      const { data } = await admin.from("agent_runs").select("status").eq("id", run.id).maybeSingle();
      return data?.status === "cancelled";
    },
  }, {
    maxTurnsThisCall: MAX_TURNS_PER_SLICE,
    maxTotalTurns: turnBudget,
    deadline,
    minCallMs: minCallMsForSnapshot(requestSnapshot, RUN_CALL_RESERVE_MS),
    minVerifyMs: 30_000,
    maxRevisions: runMaxRevisions,
  });

  // ── Outcome ─────────────────────────────────────────────────────────────
  switch (outcome.kind) {
    case "children":
    case "deferred":
      await failRun(admin, run, "このドライバでは子タスク待機・繰越を使えません。");
      await cleanupSandboxFiles("failed");
      return;
    case "finished": {
      await flushLifted();
      // run-web-policy: emit one `sources` step summarizing Web URLs retrieved in this run.
      const { sources: retrievedSources } = webSourcesOf(state.messages);
      if (retrievedSources.length > 0 && !planRun) {
        const lines = retrievedSources.slice(0, 30).map((s) => (s.title ? `- ${s.title} (${s.url})` : `- ${s.url}`));
        await addStep(admin, run.id, "sources", `参照した出典（${retrievedSources.length} 件）`, lines.join("\n"));
      }
      // Coding PR2: the loop ends in a patch — before the finish
      // seals (whichever settle path it takes below), the change set
      // is captured and the patch lands as the run's artifact, with
      // its summary in the record. Best effort like every record
      // here: a failed production says so on a step, never unmakes
      // the finish. The capture is kept: the publish (PR3) composes
      // from the same change set.
      let codingChangeSet: ChangeSet | null = null;
      if (codingSession?.delivered && codingDecl && !planRun && !run.rehearsal) {
        codingChangeSet = await produceCodingPatch().catch((e) => {
          console.error("clay: patch production failed", errorMessage(e));
          return null;
        });
      }
      // B8: a plan run that recorded writes seals its plan as ONE approval
      // unit and waits for the person's decision on the whole — the plan
      // is the deliverable, so there is no verdict and no Element move.
      // An empty plan (the work needed no writes) settles as a normal
      // finish below, with a null verdict like a reply run's.
      if (planRun && planDraft.length) {
        const displays = planDraft.map((p) => p.display);
        const summary = `計画: ${approvalSummary(displays)}`;
        const hash = await planHashOf(planDraft.map((p) => p.call));
        const { data: planAction, error: planErr } = await admin.from("agent_actions").insert({
          run_id: run.id, element_id: run.element_id, tool_use_id: "plan", tool: "plan",
          input: { calls: planDraft.map((p) => p.call), display: displays, plan: true },
          input_hash: hash, summary,
          integration_id: planDraft.map((p) => integrationTools.get(p.call.name)?.integration.id).find((x) => x) ?? null,
        }).select("id").single();
        if (planErr || !planAction) throw new Error(`計画を保存できませんでした: ${planErr?.message ?? "unknown"}`);
        await recordRunEvent(admin, {
          runId: run.id, spaceId: run.activity_space_id, kind: "approval_stop",
          payload: { calls: planDraft.map((p) => p.call.name), input_hash: hash },
        });
        sealedPlan = { v: 1, planRunId: run.id, actionId: (planAction as { id: string }).id, hash, calls: planDraft };
        await saveTranscript();
        const { data: waiting } = await admin.from("agent_runs").update({ status: "awaiting_approval", summary: "計画の承認待ち" }).eq("id", run.id).eq("status", "running").select("id").maybeSingle();
        if (!waiting) return; // cancelled meanwhile
        await addStep(admin, run.id, "approval", `計画の承認待ち: ${approvalSummary(displays)}`,
          planDraft.map((p, i) => `${i + 1}. ${p.label}${p.denied ? "（ポリシーで拒否 — 承認しても実行されません）" : ""}${p.problem ? `（組み立ての問題: ${p.problem}）` : ""}`).join("\n"));
        await admin.from("element_comments").insert({
          element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
          content: `**計画の承認待ち** — ${approvalSummary(displays)}。計画全体を確認して、承認すれば計画どおりに適用します。`,
        });
        if (run.triggered_by) {
          await admin.from("notifications").insert({
            recipient_id: run.triggered_by, actor_name: agentName, kind: "approval_requested", element_id: run.element_id,
            title: `${agentName} が計画の承認を求めています`, body: summary,
          }).then(() => {}, () => {});
        }
        return;
      }
      await saveTranscript();
      // A reply run's finish is a reply, not checked work: its verdict stays
      // null. Any other run's record is built from the verifier's holder —
      // a checked pass/fail, or an honest "unchecked" with its reason. The
      // claim accounting is recomputed from the standing finish itself:
      // the counts describe that finish, whatever path it took to stand.
      // The record also seals the run's correction history (B3) and the
      // hash of the Element's inputs as they stand at this finish — the
      // pair the unit-return rule later compares at dispatch.
      let inputsHash: string | null = null;
      if (run.mode !== "reply" && run.element_id) {
        const { data: elNow } = await userDb.from("elements").select("title, description").eq("id", run.element_id).maybeSingle();
        if (elNow) {
          inputsHash = await sha256(elementInputsCanonical({
            title: elNow.title as string, description: (elNow.description as string | null) ?? null,
            definitionBody: definition?.body ?? null,
          }));
        }
      }
      const verdict = run.mode === "reply" || planRun ? null : buildRunVerdict({
        lastCheck, checkAttempted, revisions: state.revisions ?? 0, finish: outcome.finish, external,
        claimCheck: checkClaimsOf(outcome.finish),
        verifyTally,
        corrections,
        inputsHash,
        // B10: the fence's refusals in this slice, counted as they
        // were delivered — the record carries the block only when
        // the fence actually refused something.
        chainDenied: chainDeniedCount,
      });
      // The compensation pass (B9): a finish that failed — a partial
      // or blocked outcome, or a completed one the verifier marked
      // fail — settles its landed writes before the finish seals.
      // The pass runs the rollback now (auto), holds it as one batch
      // (ask: the run rests here, and the person's decision finalizes
      // this settle), or only reports it (never); the finish then
      // seals with the outcome in its record. A rehearsal landed no
      // real writes, and a plan run's finish is a plan, not a failure
      // (its apply run compensates its own failures) — neither fires.
      if ((outcome.finish.outcome !== "completed" || verdict?.result === "fail") && !run.rehearsal && !planRun) {
        // The settle's class (B13 §2.2): a failing verdict is judged
        // by its claims; a finish that merely fell short reads the
        // run's own call records. The class and its policy govern
        // the pass, and — once the settle finalizes — its record
        // and its escalation.
        const failureClass = await classifySettledFailure(admin, {
          runId: run.id, path: "finish",
          verdictResult: verdict?.result ?? null,
          claimsStale: checkClaimsOf(outcome.finish).counts.stale,
        });
        const failurePolicy = resolveFailurePolicy({ class: failureClass, definition: parsedAll, entries: failureEntries });
        const compOutcome = await runFailureCompensation(failureClass);
        if (compOutcome.kind === "rest") {
          await restCompensationBatch(compOutcome,
            { kind: "finish", finish: outcome.finish, verdict }, outcome.finish.summary,
            { failureClass, policy: failurePolicy });
          return;
        }
        await settleFinish(outcome.finish, verdict, compOutcome.report);
        await finalizeFailureSettle({ failureClass, policy: failurePolicy });
        return;
      }
      // Coding PR3: a completed coding finish (the only kind that
      // reaches here — a shortfall or a failed verdict settles
      // through the compensation branch above) publishes its patch
      // through the GitHub connection before it seals: the PR is
      // the run's output (design §4.2 step 7). A publish that must
      // ask rests the run on its batch, and the finish seals at the
      // person's decision instead (the publish rest's finalize,
      // before the loop). A refused or failed publish is a stated
      // result on the run; the finish seals regardless — the work
      // stands, its patch artifact remains.
      if (codingSession?.delivered && codingDecl && codingChangeSet && !codingChangeSet.empty) {
        // A follow-up run's finish amends its PR instead (PR4): the
        // same patch, the same governance, an added commit on the
        // PR's branch rather than a new PR.
        const pub = await (codingSession.amend
          ? publishCodingAmend({ finish: outcome.finish, verdict, changeSet: codingChangeSet })
          : publishCodingChange({ finish: outcome.finish, verdict, changeSet: codingChangeSet }))
          .catch((e) => {
            console.error("clay: publish failed", errorMessage(e));
            return null;
          });
        if (pub?.kind === "rested") return;
      }
      await settleFinish(outcome.finish, verdict);
      return;
    }

    case "approval": {
      await flushLifted();
      await saveTranscript(outcome.pending);
      const calls = outcome.pending.calls;
      // A circuit-breaker trip rests exactly like an approval wait —
      // the same pending decision, the same answer path — but what the
      // person is told is the trip: its reason is the action's summary
      // and the run's one line, one breaker_trips row records it for
      // audit, and the marker rides the action's input so every
      // surface (and the heartbeat, which skips these actions in
      // favour of the trip signal) knows this wait is a breaker hold.
      const breakerTrip = outcome.breaker ? breakerTripsByCallId.get(outcome.breaker.call.id) ?? null : null;
      const display = displaysUnderMode(calls.map((c) => approvalDisplayFor(c)), mode);
      const summary = breakerTrip ? breakerTrip.reason : approvalSummary(display);
      const inputHash = await sha256(canonicalCalls(calls));
      const { data: waiting } = await admin.from("agent_runs").update(
        breakerTrip ? { status: "awaiting_approval", summary } : { status: "awaiting_approval" },
      ).eq("id", run.id).eq("status", "running").select("id").maybeSingle();
      if (!waiting) return; // cancelled meanwhile
      const actionRow = {
        run_id: run.id, element_id: run.element_id, tool_use_id: calls[0].id, tool: calls.length === 1 ? calls[0].name : "batch",
        input: breakerTrip
          ? { calls, display, breaker: { rule: breakerTrip.rule, target: breakerTrip.targetKey, evidence: breakerTrip.evidence } }
          : { calls, display },
        input_hash: inputHash, summary, integration_id: integrationTools.get(calls[0].name)?.integration.id ?? null,
      };
      let actionId: string | null = null;
      if (breakerTrip) {
        const { data: inserted } = await admin.from("agent_actions").insert(actionRow).select("id").single();
        actionId = (inserted as { id: string } | null)?.id ?? null;
        await recordRunEvent(admin, {
          runId: run.id, spaceId: run.activity_space_id, kind: "approval_stop",
          payload: { calls: calls.map((c) => c.name), input_hash: inputHash },
        });
        // The trip's audit row. Best effort like the notification
        // below: the wait itself already stands, and a missing row
        // loses the drill-down, never the pause.
        await admin.from("breaker_trips").insert({
          run_id: run.id, element_id: run.element_id, activity_space_id: run.activity_space_id,
          action_id: actionId, rule: breakerTrip.rule, integration_id: breakerTrip.integrationId,
          integration_name: breakerTrip.integrationName, command_name: breakerTrip.commandName,
          target_key: breakerTrip.targetKey, evidence: breakerTrip.evidence, reason: breakerTrip.reason,
        }).then(() => {}, () => {});
        await addStep(admin, run.id, "approval", summary,
          "承認すれば、このターンの書き込みをそのまま続行します。却下すれば、このターンの書き込みは実行されません。");
        await admin.from("element_comments").insert({
          element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
          content: `**サーキットブレーカーで停止** — ${summary}。内容を確認して、承認すれば続行、却下すれば停止します。`,
        });
        if (run.triggered_by) {
          await admin.from("notifications").insert({
            recipient_id: run.triggered_by, actor_name: agentName, kind: "approval_requested", element_id: run.element_id,
            agent_action_id: actionId, title: `${agentName} がサーキットブレーカーで停止しました`, body: summary,
          }).then(() => {}, () => {});
        }
        return;
      }
      await admin.from("agent_actions").insert(actionRow);
      await recordRunEvent(admin, {
        runId: run.id, spaceId: run.activity_space_id, kind: "approval_stop",
        payload: { calls: calls.map((c) => c.name), input_hash: inputHash },
      });
      await addStep(admin, run.id, "approval", `承認待ち: ${summary}`);
      // One line on the thread; the details live in the approval card.
      await admin.from("element_comments").insert({
        element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
        content: `**承認待ち** — ${summary}。内容を確認して、承認するか指示を返してください。`,
      });
      if (run.triggered_by) {
        await admin.from("notifications").insert({
          recipient_id: run.triggered_by, actor_name: agentName, kind: "approval_requested", element_id: run.element_id,
          title: `${agentName} が承認を求めています`, body: summary,
        }).then(() => {}, () => {});
      }
      return;
    }

    case "question": {
      await flushLifted();
      // The run rests on its question ticket(s) (B12): the paused
      // turn rides the transcript with the ticket each call filed,
      // the run's one line is the question's short form (what the
      // Chain's waiting display reads), and each ticket raises its
      // own Inbox item — the question, its options as tappable
      // answers, its context — because two questions are two asks,
      // and neither may be lost in the other's shadow. Dependents
      // wait by the graph's own rule: this run has not completed.
      const q: SavedQuestion = { calls: outcome.pending.calls, partial: outcome.pending.partial, tickets: outcome.tickets };
      question = q;
      await saveTranscript(pending);
      const tickets = await loadQuestionTickets(admin, q.tickets.map((t) => t.ticketId));
      const summary = restingSummaryFor(tickets);
      const { data: waiting } = await admin.from("agent_runs").update({ status: "awaiting_input", summary })
        .eq("id", run.id).eq("status", "running").select("id").maybeSingle();
      if (!waiting) return; // cancelled meanwhile
      await addStep(admin, run.id, "question", `回答待ち: ${summary}`,
        tickets.map((t, i) => `${i + 1}. ${t.question}`).join("\n"));
      await admin.from("element_comments").insert({
        element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
        content: `**回答待ち** — ${tickets.map((t) => t.question).join(" / ")}\n\nInbox で回答すると、この実行は続きから再開します。`,
      });
      if (run.triggered_by) {
        for (const t of tickets) {
          await admin.from("notifications").insert({
            recipient_id: run.triggered_by, actor_name: agentName, kind: "question",
            agent_run_id: run.id, question_ticket_id: t.id,
            title: questionShortForm(t.question), body: ticketContextOf(t.context).decision ?? t.question,
          }).then(() => {}, () => {});
        }
      }
      return;
    }

    case "yield":
      await saveTranscript();
      await scheduleContinuation();
      return;

    case "limit":
      await saveTranscript();
      await finishRun(a, run, agentName, { outcome: "partial", summary: "ターン数の上限に達しました", message: "設定されたターン数の上限に達したため、ここで区切りました。続きは「続きを実行」から再開できます。" }, "paused");
      return;

    case "budget": {
      await saveTranscript();
      const why = usage.cost >= runCap
        ? `1 回の実行の上限（$${runCap}）に達したため一時停止しました。`
        : run.activity_space_id ? "この Space の今月の AI 予算の上限に達したため一時停止しました。" : "今月の AI 予算（個人）の上限に達したため一時停止しました。";
      await admin.from("agent_runs").update({ status: "paused", error: why }).eq("id", run.id).eq("status", "running");
      await addStep(admin, run.id, "error", "予算の上限に達しました", why);
      return;
    }

    case "cancelled": {
      await saveTranscript();
      // Compensation on a stop (B9, D4): a person stopped this run —
      // the rollback is never executed and never offered (the stop
      // may itself be the judgment that the writes stand), but the
      // landed writes are named on the record as not rolled back,
      // never silently dropped.
      if (!run.rehearsal) {
        const report = await loadCompensationReport(admin, run.id).catch(() => null);
        if (report && compensationReportHasContent(report)) {
          await addStep(admin, run.id, "compensation", "補償は実行されませんでした",
            `${compensationReportText(report)}\n\n${JSON.stringify(report)}`);
        }
      }
      await addStep(admin, run.id, "status", "停止しました");
      await cleanupSandboxFiles("cancelled");
      return;
    }

    case "refusal": {
      await saveTranscript();
      const refusalMessage = `モデルがこの依頼を断りました: ${outcome.detail.slice(0, 300)}`;
      // A refusal after writes landed is a terminal failure like any
      // other (B9): the pass fires before the run seals failed — or
      // rests the run on the rollback batch, and the refusal settles
      // when the person decides. A rehearsal landed nothing real.
      // Its failure class is its own (B13): model_refusal.
      const failurePolicy = resolveFailurePolicy({ class: "model_refusal", definition: parsedAll, entries: failureEntries });
      if (!run.rehearsal) {
        const compOutcome = await runFailureCompensation("model_refusal");
        if (compOutcome.kind === "rest") {
          await restCompensationBatch(compOutcome, { kind: "fail", message: refusalMessage }, refusalMessage,
            { failureClass: "model_refusal", policy: failurePolicy });
          return;
        }
        await postCompensationReport(compOutcome.report);
      }
      await failRun(admin, run, refusalMessage);
      await cleanupSandboxFiles("failed");
      await finalizeFailureSettle({ failureClass: "model_refusal", policy: failurePolicy });
      return;
    }

    case "giveup": {
      await saveTranscript();
      // A give-up (B13): the declared patience for this failure class
      // ran out — a terminal failure like a refusal, settled the
      // same way, under the class that fired it; the message names
      // the class and the count.
      const failureClass: FailureClass = isFailureClass(outcome.failureClass) ? outcome.failureClass : "run_failure";
      const failurePolicy = resolveFailurePolicy({ class: failureClass, definition: parsedAll, entries: failureEntries });
      if (!run.rehearsal) {
        const compOutcome = await runFailureCompensation(failureClass);
        if (compOutcome.kind === "rest") {
          await restCompensationBatch(compOutcome, { kind: "fail", message: outcome.detail }, outcome.detail,
            { failureClass, policy: failurePolicy });
          return;
        }
        await postCompensationReport(compOutcome.report);
      }
      await failRun(admin, run, outcome.detail);
      await cleanupSandboxFiles("failed");
      await finalizeFailureSettle({
        failureClass, policy: failurePolicy,
        giveUp: giveUpFired ? { count: giveUpFired.count } : null,
      });
      return;
    }
  }
}
