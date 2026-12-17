import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { BOARD_TOOLS, errorMessage, runBoardTool, type BoardActor, type ToolDef, type ToolResult } from "./boardTools.ts";
import { STRATEGY_TOOLS, STRATEGY_WRITE_TOOLS, runStrategyTool, runStrategyWriteTool } from "./strategyTools.ts";
import { MEASURE_TOOLS, runMeasureTool } from "./measureTools.ts";
import { WIDGET_TOOLS, runWidgetTool } from "./widgetTools.ts";
import { BATCH_TOOLS, runBatchTool } from "./batchTools.ts";
import { DEPENDENCY_TOOLS, DEPENDENCY_TOOL_NAMES, runDependencyTool } from "./dependencyTools.ts";
import { FILE_TOOLS, runFileTool } from "./fileTools.ts";
import { HARNESS_TOOLS, HARNESS_WRITE_TOOLS, runHarnessTool } from "./harnessTools.ts";
import { MEMORY_TOOLS, runMemoryTool } from "./memoryTools.ts";
import type { AiMemoryBound } from "./memoryStore.ts";
import { CONTEXT_TOOLS, CONTEXT_TOOL_NAMES, runContextTool } from "./contextTools.ts";
import { SUSTAINMENT_READ_TOOLS, SUSTAINMENT_TOOLS, runSustainmentTool } from "./sustainment/sustainmentTools.ts";
import { CONNECTION_TOOLS, runConnectionTool } from "./connectionTools.ts";
import { RUNNER_TOOL_NAMES, RUNNER_TOOLS, runRunnerTool } from "./runnerTools.ts";
import { NOTE_WRITE_TOOLS, NOTE_WRITE_TOOL_NAMES, runNoteTool } from "./noteTools.ts";
import { ORG_TOOL_NAMES, VISION_TOOLS, runOrgTool } from "./orgTools.ts";
import { AUTOMATION_READ_TOOLS, AUTOMATION_TOOL_NAMES, AUTOMATION_WRITE_TOOLS, runAutomationTool } from "./automationTools.ts";
import { RUN_EVIDENCE_TOOLS, RUN_EVIDENCE_TOOL_NAMES, runRunEvidenceTool } from "./runEvidence.ts";
import { WAITING_WORK_TOOLS, WAITING_WORK_TOOL_NAMES, runWaitingWorkTool } from "./heartbeatSignals.ts";
import { SOCIAL_SEARCH_TOOLS, SOCIAL_SEARCH_TOOL_NAMES, runSocialSearch } from "./socialSearch.ts";
import { IMAGE_SEARCH_TOOLS, IMAGE_SEARCH_TOOL_NAMES, runImageSearch } from "./imageSearch.ts";
import { PLACE_SEARCH_TOOLS, PLACE_SEARCH_TOOL_NAMES, runPlaceSearch } from "./placeSearch.ts";
import { REALTIME_INFO_TOOLS, REALTIME_INFO_TOOL_NAMES, runRealtimeInfo } from "./realtimeInfo.ts";
import { schemaHint, schemaViolationMessage, signatureOf, validateArgs, withoutRetiredArgs } from "./validateArgs.ts";
import { bindSpaceInput } from "./spaceScope.ts";
import { readCharsFor } from "./toolResultFit.ts";
import type { RunToolDef } from "./toolLoading.ts";

// Every operation Clayware's AI can perform inside Clayware, in one list, with one
// executor. Each entry — the AI panel, a conversation on a Portfolio, an
// Element's run (automations start those) — takes its tools from here through
// its policy (ENTRY_POLICIES): the entries differ in the context they give
// and the permission they grant, never in which code does the work. A tool
// added here reaches every entry its effect is allowed in.
//
// Every call runs with the caller's JWT, so RLS decides what each call may
// see and change, exactly as for that person in the app.

export type ToolArea = "strategy" | "execution" | "table" | "board" | "files" | "harness" | "memory" | "sustainment" | "connection" | "automation";
/** read: changes nothing. write: creates or changes. delete: removes. */
export type ToolEffect = "read" | "write" | "delete";

export interface CatalogTool extends ToolDef {
  area: ToolArea;
  effect: ToolEffect;
}

const DELETES = new Set(["deleteElement", "deleteSubelement", "deleteObject", "bulkDeleteElements", "removeIntent", "deleteInitiative", "removeDependency", "deleteSustainment", "forget_memory"]);
const READS = new Set([
  "listObjects", "getObject", "listElements", "getElement", "findByText", "getProgress", "getRecentActivity", "listWorkers", "listDependencies",
  "listDeletedElements",
  "listInitiatives", "getInitiative", "getInitiativeExecution", "listFiles", "searchFiles", "readFile", "listHarnesses", "readHarness", "listHarnessTests",
  "recall_memory",
  ...CONTEXT_TOOLS.map((t) => t.name),
  ...SUSTAINMENT_READ_TOOLS.map((t) => t.name),
  ...RUN_EVIDENCE_TOOLS.map((t) => t.name),
  ...WAITING_WORK_TOOLS.map((t) => t.name),
  "listConnections", "listConnectionDrafts", "searchConnectorDirectory",
  "listDelegatedElements",
  "listAutomations",
  ...SOCIAL_SEARCH_TOOLS.map((t) => t.name),
  ...IMAGE_SEARCH_TOOLS.map((t) => t.name),
  ...PLACE_SEARCH_TOOLS.map((t) => t.name),
  ...REALTIME_INFO_TOOLS.map((t) => t.name),
]);

function entries(defs: ToolDef[], area: ToolArea): CatalogTool[] {
  return defs.map((d) => ({ ...d, area, effect: READS.has(d.name) ? "read" : DELETES.has(d.name) ? "delete" : "write" }));
}

export const CATALOG: CatalogTool[] = [
  ...entries(STRATEGY_TOOLS, "strategy"),
  ...entries(STRATEGY_WRITE_TOOLS, "strategy"),
  // Setting up the Space's organisation: a Vision (orgTools.ts).
  ...entries(VISION_TOOLS, "strategy"),
  ...entries(MEASURE_TOOLS as ToolDef[], "strategy"),
  ...entries(BOARD_TOOLS, "execution"),
  ...entries(CONTEXT_TOOLS, "execution"),
  ...entries(BATCH_TOOLS, "execution"),
  ...entries(DEPENDENCY_TOOLS, "execution"),
  ...entries(RUNNER_TOOLS, "execution"),
  ...entries(FILE_TOOLS, "files"),
  // Writing Notes (noteTools.ts); reading them is a context tool.
  ...entries(NOTE_WRITE_TOOLS, "files"),
  ...entries(HARNESS_TOOLS, "harness"),
  ...entries(HARNESS_WRITE_TOOLS, "harness"),
  // Memory: recall reads in every entry; remember writes durable at a
  // person's word, so it is offered where a conversation can carry
  // that word (the panel, a Portfolio conversation) — never to an
  // Element's run, whose learning enters as episodes at its finish.
  ...entries(MEMORY_TOOLS, "memory"),
  // Sustainments (a Space's own apps) and their functions' definition
  // documents. Reading them is open to every entry; making and changing
  // them is the panel's and an outside agent's reach — a run or a Portfolio
  // conversation does not restructure the Space's apps while it works.
  ...entries(SUSTAINMENT_TOOLS, "sustainment"),
  // Connections: a Space's links to outside services. Reading them is
  // open to every entry; starting one is a write the panel, a
  // conversation and an outside agent may make — never an Element's
  // run, which meets a missing connection through its driver's
  // propose_connection instead of widening its own reach mid-run.
  // Starting a draft of an unknown service (startConnectionDraft)
  // follows the same rule, for the same reason; activating a draft
  // is no tool's reach at all — it stays the owner's RPC.
  ...entries(CONNECTION_TOOLS, "connection"),
  // The mechanical log's read surface (P-22): runs and their evidence,
  // the same shape from every entry — reads, so every entry that may
  // read may ask what a run did and what a case's runs show.
  ...entries(RUN_EVIDENCE_TOOLS as ToolDef[], "execution"),
  ...entries(WAITING_WORK_TOOLS, "execution"),
  // Firsthand voices (socialSearch.ts): public posts read where they live.
  // A read of the outside world, open to every entry that may read; an
  // Element run whose definition restricts the web drops it with the web
  // tools (execute.ts).
  ...entries(SOCIAL_SEARCH_TOOLS, "execution"),
  // Openly licensed visual material (imageSearch.ts), license attached.
  // Same outside-read rule as socialSearch in execute.ts.
  ...entries(IMAGE_SEARCH_TOOLS, "execution"),
  // OpenStreetMap places (placeSearch.ts). Same outside-read rule.
  ...entries(PLACE_SEARCH_TOOLS, "execution"),
  // Time-sensitive primary sources (realtimeInfo.ts). Same outside-read rule.
  ...entries(REALTIME_INFO_TOOLS, "execution"),
  // Schedules (automationTools.ts): reading them is open to every entry;
  // making and changing one is the panel's and an outside agent's reach —
  // a person asked for recurring work there. A run or a Portfolio
  // conversation does not set work going on its own clock.
  ...entries(AUTOMATION_READ_TOOLS, "automation"),
  ...entries(AUTOMATION_WRITE_TOOLS, "automation"),
  ...entries((WIDGET_TOOLS as ToolDef[]).filter((t) => t.name === "widgetBoard"), "board"),
  // Tables: the Space's records of the outside world (customers,
  // candidates, inquiries). Reading them is open to every entry;
  // changing them is the panel's and an outside agent's reach — a run
  // writes its records through its own save_records, a conversation
  // settles intent, not data.
  ...entries((WIDGET_TOOLS as ToolDef[]).filter((t) => t.name === "tableData"), "table"),
];

const BY_NAME = new Map(CATALOG.map((t) => [t.name, t]));

export function catalogTool(name: string): CatalogTool | undefined {
  return BY_NAME.get(name);
}

export function isCatalogTool(name: string): boolean {
  return BY_NAME.has(name);
}

/** Tools that take an action argument; each call's effect is its action's. */
const ACTION_TOOLS = new Set(["tableData", "widgetBoard", "campaignMeasure"]);
const READ_ACTIONS = new Set(["list", "get", "campaigns"]);

/** Pure. What one call does. A multi-action tool's call is a read, a write or
 *  a delete by its action; an unknown action counts as a delete. */
export function effectOfCall(tool: CatalogTool, input: Record<string, unknown>): ToolEffect {
  if (!ACTION_TOOLS.has(tool.name)) return tool.effect;
  const action = typeof input.action === "string" ? input.action : "";
  if (READ_ACTIONS.has(action)) return "read";
  if (action === "create" || action === "update") return "write";
  return "delete";
}

// ── Entries ─────────────────────────────────────────────────────────────────

export type Entry = "panel" | "conversation" | "element" | "external";

/** allow: runs now. approve: runs once the person who started the run approves
 *  exactly this call. deny: the entry may not run it. */
export type Decision = "allow" | "approve" | "deny";

export interface EntryPolicy {
  /** Effects allowed in every area. */
  effects: ToolEffect[];
  /** Areas where writes are allowed, when "write" is not in effects. */
  writeAreas?: ToolArea[];
  /** Areas where a write runs only after approval. */
  approveAreas?: ToolArea[];
  /** Further tools allowed by name. */
  also?: string[];
  /** Tools refused by name, whatever the effects allow. */
  except?: string[];
  /** Loaded up front; the rest load when the model searches for them. */
  core: string[];
}

const READ_CORE = ["listInitiatives", "getInitiative", "listObjects", "getObject", "listElements", "getElement", "findByText", "listFiles", "searchFiles", "readFile", "listHarnesses"];

export const ENTRY_POLICIES: Record<Entry, EntryPolicy> = {
  // The AI panel: the person at the keyboard asked, and confirms deletes in the chat.
  panel: {
    effects: ["read", "write", "delete"],
    // The core is what the panel's conversations actually call (the run
    // records' counts): a tool used in most conversations is loaded up
    // front, so its call carries its real argument names; the rest wait
    // behind the search.
    core: [...READ_CORE, "createInitiative", "createElements", "updateElement", "writeFile", "createDocument",
      "addElementComment", "listElementComments", "addElementAssignee", "listWorkers", "createObject", "updateObject",
      "listConnections", "getRecentActivity", "search", "recall_memory", "remember", "readHarness", "listRuns", "getRunReport"],
  },
  // A conversation settles a Portfolio's intent: it reads anything and writes
  // the Portfolio's record and files. Breaking it down into Objects and
  // Elements is the Planner's (hand_to_planner).
  conversation: {
    effects: ["read"],
    writeAreas: ["strategy", "files", "memory", "connection"],
    also: ["removeIntent"],
    except: ["setPortfolioDelegation"],
    core: [...READ_CORE, "getInitiativeExecution", "updateInitiative", "createInitiative", "addIntent", "updateIntent", "removeIntent", "writeInitiativeDefinition", "readHarness", "recall_memory", "remember"],
  },
  // An Element's run (started by a person or an automation, possibly on
  // input from outside): it reads anything and does the work on the board
  // and in files. A change to a Portfolio — the purpose, the success
  // conditions the verifier checks, the harness the run follows (its own
  // or the Space's) — waits for the person's approval. It never removes
  // anything, and Tables and boards it changes only through its own
  // save_records.
  element: {
    effects: ["read"],
    writeAreas: ["execution", "files"],
    approveAreas: ["strategy", "harness"],
    except: ["setPortfolioDelegation", "restoreElements", "listDeletedElements"],
    core: [...READ_CORE, "createElement", "updateElement", "addElementComment", "createSubelement", "toggleSubelementComplete",
      "listElementComments", "search", "recall_memory", "readHarness", "createDocument"],
  },
  // An AI outside Clayware (clayware-mcp) working as the person who
  // connected it: the panel's reach, with the outside model as the brain
  // in place of Clayware's, so no Clayware model is called. The person
  // is in that client's chat, and the client confirms deletes and
  // overwrites there (clayware-mcp marks them destructive). Not offered:
  // start_promotion, which hands the work to Clayware's own model.
  external: {
    effects: ["read", "write", "delete"],
    except: ["start_promotion"],
    core: [],
  },
};

/** Pure. What the entry does with one call. */
export function decideCall(entry: Entry, tool: CatalogTool, input: Record<string, unknown>): Decision {
  // D9: toggling Portfolio delegation is panel/external only — never allowed from conversation or element runs.
  if (tool.name === "updateInitiative" && input?.delegation !== undefined && (entry === "conversation" || entry === "element")) {
    return "deny";
  }
  const p = ENTRY_POLICIES[entry];
  if (p.except?.includes(tool.name)) return "deny";
  if (p.also?.includes(tool.name)) return "allow";
  const effect = effectOfCall(tool, input);
  // tools-08b: Element runs may create/update Table rows & cells directly,
  // need approval to create/update table/column schema, and can never delete.
  if (entry === "element" && tool.name === "tableData") {
    if (effect === "read") return "allow";
    if (effect === "write") {
      const entity = typeof input.entity === "string" ? input.entity : "";
      if (entity === "row" || entity === "cell") return "allow";
      if (entity === "table" || entity === "column") return "approve";
      return "deny";
    }
    return "deny";
  }
  if (p.effects.includes(effect)) return "allow";
  if (effect === "write" && p.writeAreas?.includes(tool.area)) return "allow";
  if (effect === "write" && p.approveAreas?.includes(tool.area)) return "approve";
  return "deny";
}

/** Pure. True when some call of the tool may be allowed or approved in the
 *  entry — the tools the entry offers. A multi-action tool is offered for its
 *  reads; its writes and deletes are decided call by call. */
export function offeredIn(entry: Entry, tool: CatalogTool): boolean {
  if (ACTION_TOOLS.has(tool.name)) return decideCall(entry, tool, { action: "list" }) !== "deny";
  return decideCall(entry, tool, {}) !== "deny";
}

/** Pure. True when a call of the tool may have to wait for approval in the entry. */
export function mayNeedApproval(entry: Entry, name: string): boolean {
  if (entry === "element" && name === "tableData") return true;
  const tool = BY_NAME.get(name);
  return !!tool && tool.effect !== "read" && (ENTRY_POLICIES[entry].approveAreas?.includes(tool.area) ?? false);
}

/** Pure. The catalog tools an entry offers, its core loaded and the rest deferred. */
export function toolsFor(entry: Entry): (RunToolDef & { area: ToolArea; effect: ToolEffect })[] {
  const core = new Set(ENTRY_POLICIES[entry].core);
  const offered = CATALOG.filter((t) => offeredIn(entry, t));
  return [...offered.filter((t) => core.has(t.name)), ...offered.filter((t) => !core.has(t.name)).map((t) => ({ ...t, defer: true }))];
}

/** Pure. One line for an approval card or a log: the operation and what it is about. */
export function catalogOperation(name: string, input: Record<string, unknown>): string {
  const about = ["name", "title", "body"].map((k) => input[k]).find((v) => typeof v === "string" && v.trim()) as string | undefined;
  const action = typeof input.action === "string" ? ` ${input.action}` : "";
  return `${name}${action}${about ? `「${about.trim().replace(/\s+/g, " ").slice(0, 60)}」` : ""}`;
}

/** Pure. A tool's one line: its description up to the first sentence's end. */
export function summaryOf(description: string): string {
  const m = /^(.+?(?:[。！？]|[.!?](?=\s|$)))/.exec(description.trim());
  return (m ? m[1] : description.trim()).slice(0, 120);
}

/** The line every deferred-tool index opens with: what the parentheses
 *  are, and that a wrong guess is answered with the definition. */
export const INDEX_HEAD = "括弧の中は引数の名前（? は省略できる）。ここにない名前を推測しない。型や選択肢が要るときは道具の検索で名前を探すと定義が読み込まれる。引数が違えば、答えにその道具の定義が返る。";

/** Pure. The names, argument names and one-line descriptions of the
 *  deferred tools, for the system prompt: the model knows what exists and
 *  how to call it, and loads the full definition by searching its name. */
export function catalogIndex(tools: (RunToolDef & { area?: ToolArea })[]): string {
  const deferred = tools.filter((t) => t.defer);
  if (!deferred.length) return "";
  const label: Record<ToolArea, string> = { strategy: "Portfolio", execution: "Execution", table: "Table", board: "ボード", files: "ファイル", harness: "ハーネス", memory: "記憶", sustainment: "Sustainment", connection: "接続", automation: "予定" };
  const groups = new Map<string, string[]>();
  for (const t of deferred) {
    const g = t.area ? label[t.area] : "その他";
    groups.set(g, [...(groups.get(g) ?? []), `- ${signatureOf(t.name, t.input_schema)}: ${summaryOf(t.description)}`]);
  }
  return `# ほかに使える道具\n${INDEX_HEAD}\n${[...groups].map(([g, lines]) => `## ${g}\n${lines.join("\n")}`).join("\n")}`;
}

// ── Executor ────────────────────────────────────────────────────────────────

/** Pure. The refusal a denied catalog call is answered with — one wording,
 *  whether the refusal comes from the approval gate (a deny verdict is
 *  answered before dispatch) or from the executor's own recheck below. */
export function catalogDenyRefusal(name: string, input: Record<string, unknown>): string {
  return `この操作（${catalogOperation(name, input)}）はここからは実行できません。必要なら人に頼んでください。`;
}

/**
 * Runs one catalog tool with the caller's client, under the entry's policy:
 * a call the entry may not run is refused, and one that needs approval runs
 * only when `approved` says the person approved this call. Never throws.
 * `spaceId` is the entry's ambient Space (the chat's context, a run's
 * Space), threaded to every tool the way `actor` threads who is acting:
 * listings and searches keep to it, and a call naming another Space is
 * refused. The model never supplies it.
 */
export async function runCatalogTool(
  db: SupabaseClient, name: string, input: Record<string, unknown>, actor: BoardActor,
  under: {
    entry: Entry; approved?: boolean; spaceId?: string | null; runId?: string | null;
    /** The AI this turn runs as, for the memory tools alone
     *  (memoryStore.ts). The model never supplies it. */
    aiMemory?: AiMemoryBound | null;
  },
): Promise<ToolResult> {
  const tool = BY_NAME.get(name);
  if (!tool) return { ok: false, error: `Unknown tool: ${name}` };
  const decision = decideCall(under.entry, tool, input);
  if (decision === "deny") return { ok: false, error: catalogDenyRefusal(name, input) };
  if (decision === "approve" && !under.approved) return { ok: false, error: `この操作（${catalogOperation(name, input)}）は承認を受けてから実行されます。` };
  // Inside a Space, the call keeps to it (spaceScope.ts): a spaceId naming
  // another Space is refused, and the listings and searches below are
  // bounded to the entry's Space.
  const spaceId = under.spaceId ?? null;
  const props = (tool.input_schema as { properties?: Record<string, unknown> }).properties ?? {};
  const bound = bindSpaceInput(input, { takesSpaceId: "spaceId" in props, read: tool.effect === "read", spaceId });
  if (!bound.ok) return { ok: false, error: bound.error };
  input = withoutRetiredArgs(name, bound.input);
  // The declared schema is checked here, at the one executor every
  // entry shares, after the policy decision and the Space binding —
  // a call whose arguments break the tool's own schema never reaches
  // its executor (HG-3). The refusal is a fixable problem in the same
  // shape as the executor's own, and the dispatch seam files it on
  // the mechanical log as a schema violation.
  const problems = validateArgs(tool.input_schema, input);
  if (problems.length) return { ok: false, error: schemaViolationMessage(name, problems, schemaHint(name, tool.input_schema)) };
  // A Portfolio made from a Space-bound entry stays in that Space: its
  // Vision and parent are checked against it (strategyTools.ts).
  if (name === "createInitiative" && spaceId && !input.spaceId) input = { ...input, spaceId };
  try {
    if (name === "campaignMeasure") return await runMeasureTool(db, input);
    if (RUN_EVIDENCE_TOOL_NAMES.has(name)) return await runRunEvidenceTool(db, name, input, actor);
    if (WAITING_WORK_TOOL_NAMES.has(name)) return await runWaitingWorkTool(db, name, input);
    if (SOCIAL_SEARCH_TOOL_NAMES.has(name)) return await runSocialSearch(input);
    if (IMAGE_SEARCH_TOOL_NAMES.has(name)) return await runImageSearch(input);
    if (PLACE_SEARCH_TOOL_NAMES.has(name)) return await runPlaceSearch(input);
    if (REALTIME_INFO_TOOL_NAMES.has(name)) return await runRealtimeInfo(input);
    if (name === "createElements") return await runBatchTool(db, input, actor);
    if (DEPENDENCY_TOOL_NAMES.has(name)) return await runDependencyTool(db, name, input);
    if (RUNNER_TOOL_NAMES.has(name)) return await runRunnerTool(db, name, input, actor, spaceId);
    if (CONTEXT_TOOL_NAMES.has(name)) return await runContextTool(db, name, input, actor, spaceId, readCharsFor(under.entry));
    if (NOTE_WRITE_TOOL_NAMES.has(name)) return await runNoteTool(db, name, input, actor.userId);
    if (ORG_TOOL_NAMES.has(name)) return await runOrgTool(db, name, input, actor.userId);
    if (AUTOMATION_TOOL_NAMES.has(name)) {
      if (!actor.userId) return { ok: false, error: "予定は、サインインした人として作ります" };
      return await runAutomationTool(db, name, input, actor.userId, under.runId ?? null);
    }
    if (tool.area === "memory") return await runMemoryTool(db, name, input, actor, spaceId, under.aiMemory ?? null);
    if (name === "tableData" || name === "widgetBoard") return await runWidgetTool(db, name, input, spaceId);
    switch (tool.area) {
      case "strategy":
        return tool.effect === "read" ? await runStrategyTool(db, name, input) : await runStrategyWriteTool(db, name, input);
      case "files":
        return await runFileTool(db, name, input, { spaceId, readChars: readCharsFor(under.entry) });
      case "harness":
        return await runHarnessTool(db, name, input, actor);
      case "sustainment":
        return await runSustainmentTool(db, name, input, actor);
      case "connection":
        return await runConnectionTool(db, name, input, actor, spaceId, under.entry);
      default:
        return await runBoardTool(db, name, input, actor, spaceId);
    }
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
