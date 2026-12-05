// Unified request builder and prefix freeze for all non-chat run-agent drivers
// (run-request-freeze, run-tail-cache, run-code-execution, run-skills,
//  run-advisor, run-compaction, run-fallbacks, run-task-budget, run-effort-by-weight).
//
// Builds { body, betas } from a frozen RunRequestSnapshot stored on
// transcript.request so system, serverTools, betas, output_config, container
// skills, fallbacks, and context_management stay identical across slices.

import type { Msg } from "./agentLoop.ts";
import { stripToolCacheBreakpoints, THINKING_BINDING_BETA, withReadPoint } from "./chatRequest.ts";
import type { AnthropicSkillId } from "./definition.ts";
import { explainRunError } from "./runErrorExplain.ts";
import { TOOL_SEARCH } from "./toolLoading.ts";
import { CODE_EXECUTION_TOOL } from "./webTools.ts";

export const CODE_EXECUTION_SKILLS_BETA = "code-execution-2025-08-25";
export const ADVISOR_TOOL_BETA = "advisor-tool-2026-03-01";
export const COMPACT_BETA = "compact-2026-01-12";
export const SERVER_FALLBACK_BETA = "server-side-fallback-2026-07-01";
export const TASK_BUDGET_BETA = "task-budgets-2026-03-13";
export const MIN_TASK_BUDGET_TOKENS = 20_000;

export const LOOP_COMPACTION_INSTRUCTIONS =
  "要約には必ず次を残すこと: (1) 元の任務と定義のゴール、(2) 現在の計画と未完了の手順、(3) 直近の周（run_iterations）で変えた内容と結果の所在、(4) 参照した出典の URL 一覧。";

export interface ContainerSkillSpec {
  type: "anthropic";
  skill_id: AnthropicSkillId;
  version: string;
}

export interface RunRequestSnapshot {
  v: 1;
  system: string;
  // deno-lint-ignore no-explicit-any
  serverTools: any[];
  betas: string[];
  output_config?: {
    effort?: string;
    task_budget?: { type: "tokens"; total: number };
  };
  // deno-lint-ignore no-explicit-any
  context_management?: any;
  cacheTopLevel?: boolean;
  maxTokens?: number;
  /** Frozen Anthropic Agent Skills for container.skills (run-skills). */
  containerSkills?: ContainerSkillSpec[];
  /** Server-side fallback policy (run-fallbacks: 'default' on Sonnet/Opus 5.5). */
  fallbacks?: "default";
  /** True when advisor tool is frozen in serverTools (minCallMs = 70s). */
  hasAdvisor?: boolean;
  /** True when server-side compaction is frozen for a metric loop (minCallMs = 90s). */
  hasCompaction?: boolean;
  /** True when web tools carry domain restrictions (never drop restrictions on fallback). */
  hasWebPolicy?: boolean;
}

/** Pure. Model-aware clear_tool_uses_20250919 context management edit (run-tail-cache). */
export function buildClearToolUsesConfig(model: string) {
  const isHaiku = /haiku/i.test(model);
  return {
    edits: [{
      type: "clear_tool_uses_20250919",
      trigger: { type: "input_tokens", value: isHaiku ? 90_000 : 300_000 },
      keep: { type: "tool_uses", value: 6 },
      clear_at_least: { type: "input_tokens", value: isHaiku ? 20_000 : 50_000 },
      exclude_tools: ["web_search", "web_fetch", TOOL_SEARCH.name, "recall_memory", "readHarness"],
    }],
  };
}

/**
 * Pure (run-compaction). Context management for metric-loop runs (`parsed.metric`):
 * `clear_tool_uses_20250919` triggers at 200K, followed by `compact_20260112` at
 * 400K (strictly above clear_tool_uses) with explicit state-preservation instructions.
 */
export function buildLoopContextManagement(model: string, enableCompaction: boolean) {
  if (!enableCompaction || /haiku/i.test(model)) {
    return buildClearToolUsesConfig(model);
  }
  return {
    edits: [
      {
        type: "clear_tool_uses_20250919",
        trigger: { type: "input_tokens", value: 200_000 },
        keep: { type: "tool_uses", value: 6 },
        clear_at_least: { type: "input_tokens", value: 50_000 },
        exclude_tools: ["web_search", "web_fetch", TOOL_SEARCH.name, "recall_memory", "readHarness"],
      },
      {
        type: "compact_20260112",
        trigger: { type: "input_tokens", value: 400_000 },
        instructions: LOOP_COMPACTION_INSTRUCTIONS,
      },
    ],
  };
}

/**
 * Pure (run-advisor). Returns the frozen advisor server tool definition for
 * valid (executor -> advisor) pairs only:
 * - claude-sonnet-5-5 -> claude-opus-5-5
 * - claude-haiku-5-5  -> claude-sonnet-5-5 (or explicit claude-opus-5-5)
 * - claude-opus-5-5   -> null (never attached to heavy runs)
 */
export function advisorToolFor(
  execModel: string,
  enabled: boolean,
  preferredAdvisor?: "claude-opus-5-5" | "claude-sonnet-5-5",
): Record<string, unknown> | null {
  if (!enabled) return null;
  let advisorModel: string | null = null;
  if (execModel === "claude-sonnet-5-5") {
    advisorModel = "claude-opus-5-5";
  } else if (execModel === "claude-haiku-5-5") {
    advisorModel = preferredAdvisor === "claude-opus-5-5" ? "claude-opus-5-5" : "claude-sonnet-5-5";
  }
  if (!advisorModel) return null;
  return {
    type: "advisor_20260301",
    name: "advisor",
    model: advisorModel,
    max_uses: 3,
    max_tokens: 4000,
    caching: { type: "ephemeral", ttl: "5m" },
  };
}

/** Pure (run-fallbacks). Server-side fallback is offered on Sonnet 5.5 and Opus 5.5 only (never Haiku or external). */
export function supportsServerFallbacks(model: string, external: boolean): boolean {
  if (external) return false;
  return model === "claude-sonnet-5-5" || model === "claude-opus-5-5";
}

/** Pure. Recommended `minCallMs` for a run snapshot (90s compaction, 70s advisor, 45s default). */
export function minCallMsForSnapshot(snapshot: RunRequestSnapshot | null | undefined, defaultMs = 45_000): number {
  if (snapshot?.hasCompaction) return Math.max(defaultMs, 90_000);
  if (snapshot?.hasAdvisor) return Math.max(defaultMs, 70_000);
  return defaultMs;
}

/** Parses CLAY_RUN_FEATURES kill-switch env var (comma-separated flags). */
export function parseRunFeatureKillSwitch(envVal: string | undefined | null): Set<string> {
  if (!envVal) return new Set();
  return new Set(envVal.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
}

/** Pure. Creates a frozen RunRequestSnapshot for slice 0 of a run. */
export function createRunRequestSnapshot(args: {
  model: string;
  systemText: string;
  // deno-lint-ignore no-explicit-any
  serverTools?: any[];
  effort?: "low" | "medium" | "high" | "max";
  enableContextEditing?: boolean;
  /** Metric-loop compaction (run-compaction). */
  enableCompaction?: boolean;
  /** Code execution sandbox tool (run-code-execution). */
  enableCodeExecution?: boolean;
  /** Anthropic Agent Skills declared in Conditions (run-skills). */
  skills?: readonly AnthropicSkillId[];
  /** Advisor consultation tool enabled on Worker (run-advisor). */
  enableAdvisor?: boolean;
  /** Server-side fallback for Sonnet/Opus 5.5 (run-fallbacks). */
  enableFallbacks?: boolean;
  /** Optional token task budget >= 20,000 (run-task-budget). */
  taskBudgetTokens?: number | null;
  /** True when web tools carry domain restrictions. */
  hasWebPolicy?: boolean;
  maxTokens?: number;
  external?: boolean;
  envFeatures?: string | null;
}): RunRequestSnapshot {
  const kill = parseRunFeatureKillSwitch(args.envFeatures);
  const baselineOnly = kill.has("baseline");
  const external = !!args.external;
  const betas: string[] = [];
  const addBeta = (b: string) => { if (!betas.includes(b)) betas.push(b); };

  // deno-lint-ignore no-explicit-any
  const serverTools: any[] = [...(args.serverTools ?? [])];

  // run-code-execution
  const supportsCode = !external && (args.model === "claude-sonnet-5-5" || args.model === "claude-opus-5-5");
  if (supportsCode && args.enableCodeExecution && !baselineOnly && !kill.has("no_code")) {
    if (!serverTools.some((t) => t?.name === CODE_EXECUTION_TOOL.name)) {
      serverTools.push(CODE_EXECUTION_TOOL);
    }
  }

  // run-skills
  let containerSkills: ContainerSkillSpec[] | undefined;
  if (!external && !baselineOnly && !kill.has("no_skills") && args.skills?.length) {
    containerSkills = args.skills.map((skill_id) => ({
      type: "anthropic" as const,
      skill_id,
      version: "latest",
    }));
    addBeta(CODE_EXECUTION_SKILLS_BETA);
    if (supportsCode && !serverTools.some((t) => t?.name === CODE_EXECUTION_TOOL.name)) {
      serverTools.push(CODE_EXECUTION_TOOL);
    }
  }

  // run-advisor
  const advisorTool = !external && !baselineOnly && !kill.has("no_advisor")
    ? advisorToolFor(args.model, !!args.enableAdvisor)
    : null;
  if (advisorTool) {
    serverTools.push(advisorTool);
    addBeta(ADVISOR_TOOL_BETA);
  }

  // context_management + run-compaction
  const useCompaction = !external && !baselineOnly && !kill.has("no_compaction") && !!args.enableCompaction && !/haiku/i.test(args.model);
  if (!external && args.enableContextEditing) {
    addBeta("context-management-2025-06-27");
  }
  if (useCompaction) {
    addBeta(COMPACT_BETA);
  }

  // run-fallbacks
  const useFallbacks = !baselineOnly && !kill.has("no_fallbacks") && !!args.enableFallbacks && supportsServerFallbacks(args.model, external);
  if (useFallbacks) {
    addBeta(SERVER_FALLBACK_BETA);
  }

  // output_config: effort + run-task-budget (reject < 20_000; never send remaining)
  const validTaskBudget =
    !external && !baselineOnly && !kill.has("no_task_budget") &&
    typeof args.taskBudgetTokens === "number" &&
    Number.isFinite(args.taskBudgetTokens) &&
    args.taskBudgetTokens >= MIN_TASK_BUDGET_TOKENS
      ? Math.floor(args.taskBudgetTokens)
      : null;
  if (validTaskBudget !== null) {
    addBeta(TASK_BUDGET_BETA);
  }

  const outputConfig: RunRequestSnapshot["output_config"] = {};
  if (!external && args.effort) outputConfig.effort = args.effort;
  if (validTaskBudget !== null) outputConfig.task_budget = { type: "tokens", total: validTaskBudget };

  return {
    v: 1,
    system: args.systemText,
    serverTools,
    betas,
    ...(Object.keys(outputConfig).length > 0 ? { output_config: outputConfig } : {}),
    ...(!external && args.enableContextEditing
      ? { context_management: buildLoopContextManagement(args.model, useCompaction) }
      : {}),
    cacheTopLevel: !external && !baselineOnly && !kill.has("no_tail_cache"),
    maxTokens: args.maxTokens ?? 16000,
    ...(containerSkills ? { containerSkills } : {}),
    ...(useFallbacks ? { fallbacks: "default" as const } : {}),
    ...(advisorTool ? { hasAdvisor: true } : {}),
    ...(useCompaction ? { hasCompaction: true } : {}),
    ...(args.hasWebPolicy ? { hasWebPolicy: true } : {}),
  };
}

/** Pure. Builds the conservative baseline snapshot matching legacy driver behavior
 *  (no top-level cache_control, no optional Wave-4 betas). If the run had a
 *  Web domain restriction (`hasWebPolicy`), drops web tools completely rather
 *  than lifting the domain restriction (fail-closed, run-web-policy). */
export function baselineSnapshotOf(snapshot: RunRequestSnapshot): RunRequestSnapshot {
  const safeBetas = snapshot.betas.filter((b) => b === "context-management-2025-06-27");
  const safeServerTools = snapshot.serverTools.filter((t) => {
    if (t?.name === "advisor" || t?.name === CODE_EXECUTION_TOOL.name) return false;
    if (snapshot.hasWebPolicy && (t?.name === "web_search" || t?.name === "web_fetch")) return false;
    return true;
  });
  const baseEffort = snapshot.output_config?.effort ? { effort: snapshot.output_config.effort } : undefined;
  const baseContext = snapshot.context_management?.edits
    ? {
      edits: (snapshot.context_management.edits as { type?: string }[]).filter((e) => e?.type !== "compact_20260112"),
    }
    : snapshot.context_management;
  return {
    v: 1,
    system: snapshot.system,
    serverTools: safeServerTools,
    betas: safeBetas,
    ...(baseEffort ? { output_config: baseEffort } : {}),
    ...(baseContext ? { context_management: baseContext } : {}),
    cacheTopLevel: false,
    maxTokens: snapshot.maxTokens ?? 16000,
    ...(snapshot.hasWebPolicy ? { hasWebPolicy: true } : {}),
  };
}

function lastAssistantBlockCount(messages: Msg[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "assistant") {
      return Array.isArray(m.content) ? m.content.length : 1;
    }
  }
  return 0;
}

/** Pure. Updates frozen skill versions if the API resolved 'latest' to concrete versions. */
export function freezeResolvedSkillVersions(
  snapshot: RunRequestSnapshot,
  // deno-lint-ignore no-explicit-any
  containerFromResponse: any,
): RunRequestSnapshot {
  const resolved = containerFromResponse?.skills;
  if (!snapshot.containerSkills?.length || !Array.isArray(resolved) || !resolved.length) return snapshot;
  const byId = new Map<string, string>();
  for (const s of resolved) {
    if (typeof s?.skill_id === "string" && typeof s?.version === "string" && s.version && s.version !== "latest") {
      byId.set(s.skill_id, s.version);
    }
  }
  if (!byId.size) return snapshot;
  let changed = false;
  const nextSkills = snapshot.containerSkills.map((s) => {
    const v = byId.get(s.skill_id);
    if (v && v !== s.version) { changed = true; return { ...s, version: v }; }
    return s;
  });
  return changed ? { ...snapshot, containerSkills: nextSkills } : snapshot;
}

/** Pure. Assembles the Messages API request body and betas from a frozen snapshot. */
export function buildRunRequest(
  snapshot: RunRequestSnapshot,
  args: {
    model: string;
    // deno-lint-ignore no-explicit-any
    toolParams: any[];
    messages: Msg[];
    containerId?: string;
    lastMessageId?: string | null;
    external?: boolean;
    includeDiagnostics?: boolean;
  },
): {
  // deno-lint-ignore no-explicit-any
  body: Record<string, any>;
  betas: string[];
} {
  const external = !!args.external;
  const cacheTop = !!snapshot.cacheTopLevel && !external;
  const tools = cacheTop
    ? [...snapshot.serverTools, ...stripToolCacheBreakpoints(args.toolParams)]
    : [...snapshot.serverTools, ...args.toolParams];

  const needsExplicitReadPoint = cacheTop && lastAssistantBlockCount(args.messages) > 20;
  const wireMessages = needsExplicitReadPoint ? withReadPoint(args.messages) : args.messages;

  const betas = [...snapshot.betas];
  if (!external && args.includeDiagnostics && !betas.includes(THINKING_BINDING_BETA)) {
    betas.push(THINKING_BINDING_BETA);
  }

  // deno-lint-ignore no-explicit-any
  const body: Record<string, any> = {
    model: args.model,
    max_tokens: snapshot.maxTokens ?? 16000,
    system: external
      ? snapshot.system
      : [{ type: "text", text: snapshot.system, cache_control: { type: "ephemeral" } }],
    tools,
    messages: wireMessages,
  };

  if (!external) {
    if (cacheTop) body.cache_control = { type: "ephemeral" };
    if (snapshot.output_config) body.output_config = snapshot.output_config;
    if (snapshot.context_management) body.context_management = snapshot.context_management;
    if (snapshot.fallbacks) body.fallbacks = snapshot.fallbacks;
    if (betas.length > 0) body.betas = betas;
    if (args.includeDiagnostics) {
      body.diagnostics = { previous_message_id: args.lastMessageId ?? null };
    }
    if (snapshot.containerSkills?.length) {
      body.container = {
        ...(args.containerId ? { id: args.containerId } : {}),
        skills: snapshot.containerSkills,
      };
    } else if (args.containerId) {
      body.container = args.containerId;
    }
  }

  return { body, betas };
}

/** Pure. Whether a turn-0 400 error should retry once with baselineSnapshotOf().
 *  Strictly limited to turn 0 (no assistant turn yet) and errors naming a snapshot
 *  feature/beta — never retries on balance, key, rate limit, or thinking signature. */
export function shouldRetryRunWithBaseline(
  errorText: string,
  hasAssistantTurn: boolean,
  snapshot: RunRequestSnapshot,
): boolean {
  if (hasAssistantTurn) return false;
  const explained = explainRunError(errorText);
  if (explained.cause !== "unknown") return false;
  if (/bound to a different conversation|thinking.*signature|prefix_binding_mismatch/i.test(errorText)) {
    return false;
  }
  const t = errorText || "";
  const looks400 = /\b400\b|invalid_request_error|Extra inputs are not permitted|Unexpected value\(s\)/i.test(t);
  if (!looks400) return false;
  if (snapshot.cacheTopLevel && /\bcache_control\b/i.test(t)) return true;
  if (/\bdiagnostics\b|previous_message_id|anthropic-beta|clear_at_least|context_management|output_config|task_budget|fallbacks|advisor|compact_20260112|skills|allowed_domains|blocked_domains/i.test(t)) {
    return true;
  }
  return snapshot.betas.some((b) => t.includes(b));
}

/** Pure. Counts applied context_management edits returned by the API. */
// deno-lint-ignore no-explicit-any
export function appliedEditsCount(res: any): number {
  const edits = res?.context_management?.applied_edits;
  if (!Array.isArray(edits) || edits.length === 0) return 0;
  let total = 0;
  for (const e of edits) {
    if (typeof e?.cleared_tool_uses === "number") total += e.cleared_tool_uses;
    else total += 1;
  }
  return total;
}
