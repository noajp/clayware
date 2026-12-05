import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import type { BoardActor } from "../_shared/boardTools.ts";
import { agentToolDefs, runAgentTool, type AgentToolDef } from "../_shared/externalTools.ts";
import type { CallerAccess } from "../_shared/callerAuth.ts";
import type { CallerNotifier } from "../_shared/agentReportTools.ts";
import { catalogTool } from "../_shared/catalog.ts";
import {
  MEASUREMENT_TOOL_NAMES, recordMeasuredCall, recordMeasurementBadToken,
  runMeasurementTool, verifyMeasurementToken,
} from "../_shared/runMeasurement.ts";
import type { McpTool, ToolHost } from "./protocol.ts";

// The tools an external AI is offered over MCP: what Clayware's own AI
// reaches from the panel (_shared/externalTools.ts agentToolDefs), with
// MCP's hints. A read-only connection is offered the reads alone (and the
// action tools for their reads), and runAgentTool refuses its writes.

// Writes that land the same state when repeated. Exported so a test
// can pin the two sets against the catalog they annotate
// (tests/toolCatalogSingularity.test.ts): a name that stops being a
// tool, or a read that lands in either set, fails there instead of
// drifting silently.
export const IDEMPOTENT = new Set([
  "updateElement", "updateSubelement", "updateObject", "updateInitiative", "updateIntent",
  "addElementAssignee", "removeElementAssignee", "setElementLabels", "linkElementToObject", "unlinkElementFromObject",
  "moveElement", "writeFile", "createDocument", "writeInitiativeDefinition", "updateHarness", "claimElement", "releaseElement",
  "addDependency", "removeDependency", "setLabelColor", "updateSustainment", "updateSustainmentFunction", "setSustainmentFunctionStatus",
]);
// Writes that overwrite what was there — a client should confirm these the
// way it confirms a delete.
export const OVERWRITES = new Set([
  "updateElement", "updateSubelement", "updateObject", "updateInitiative", "updateIntent",
  "setElementLabels", "bulkUpdateElements", "moveElement", "writeFile", "createDocument", "writeInitiativeDefinition", "updateHarness",
  "updateSustainment", "updateSustainmentFunction",
]);

// Display titles for the tool list. Client directories (Claude, ChatGPT)
// require a human-readable title on every tool. Names that humanize badly
// get an explicit title here; the rest are derived from the tool name.
const TITLES: Record<string, string> = {
  getClaywareGuide: "Clayware guide",
  tableData: "Table data",
  widgetBoard: "Widget board",
  campaignMeasure: "Campaign measure",
  note_pending_capability: "Note a pending capability",
  beginMeasuredRun: "Begin a measured run",
  endMeasuredRun: "End a measured run",
  startEvalSuite: "Start an eval suite",
};

function toolTitle(name: string): string {
  const known = TITLES[name];
  if (known) return known;
  const words = name.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function toMcp(def: AgentToolDef): McpTool {
  const readOnly = def.effect === "read";
  return {
    name: def.name,
    title: toolTitle(def.name),
    description: def.description,
    inputSchema: def.input_schema,
    annotations: {
      readOnlyHint: readOnly,
      destructiveHint: def.effect === "delete" || OVERWRITES.has(def.name),
      idempotentHint: readOnly || IDEMPOTENT.has(def.name),
      openWorldHint: false,
    },
  };
}

export function mcpTools(access: CallerAccess = "read_write"): McpTool[] {
  return agentToolDefs(access).map(toMcp);
}

export function mcpHost(
  supabase: SupabaseClient,
  actor: BoardActor,
  access: CallerAccess = "read_write",
  notify?: CallerNotifier,
  // The service-role client the measurement bookkeeping writes with,
  // built by the entry point (_shared/measurementClient.ts, the
  // callerNotify pattern) and injected the way notify is. Null when
  // the function is not configured with the key, in which case
  // measurement calls answer honestly instead of half-working.
  admin: SupabaseClient | null = null,
): ToolHost {
  return {
    tools: mcpTools(access),
    // protocol.ts already refuses tools that are not listed; runAgentTool
    // keeps a read-only host read-only even if called directly.
    call: async (name, args, measurement) => {
      // Measurement runs (P-22): opening and closing one is the host's
      // own work — it needs the service role the bookkeeping writes
      // with, which runAgentTool never holds.
      if (MEASUREMENT_TOOL_NAMES.has(name)) {
        if (access !== "read_write") return { ok: false, error: "This connection is read-only" };
        if (!admin) return { ok: false, error: "測定 run はこの環境では使えません" };
        return await runMeasurementTool(supabase, admin, name, args, actor);
      }
      const run = () => runAgentTool(supabase, name, args, actor, access, notify);
      // No measurement meta: exactly the behaviour every caller has
      // always had — unmeasured, unrecorded, no run created.
      if (!measurement || !admin) return await run();
      const ok = await verifyMeasurementToken(admin, measurement.run_id, measurement.token).catch(() => false);
      if (!ok) {
        // A bad token never blocks the work: the call runs unmeasured
        // and the measurement run carries the failure as evidence.
        await recordMeasurementBadToken(admin, measurement.run_id).catch(() => {});
        return await run();
      }
      const { data: mRun } = await admin.from("agent_runs")
        .select("id, activity_space_id, status, mode").eq("id", measurement.run_id).maybeSingle();
      const mRow = mRun as { id: string; activity_space_id: string | null; status: string; mode: string } | null;
      if (!mRow || mRow.mode !== "measure" || mRow.status !== "running") {
        await recordMeasurementBadToken(admin, measurement.run_id).catch(() => {});
        return await run();
      }
      const started = Date.now();
      const result = await run();
      await recordMeasuredCall(
        admin, { id: mRow.id, activity_space_id: mRow.activity_space_id },
        { name, args, schema: catalogTool(name)?.input_schema },
        { ok: result.ok, ...(result.ok ? {} : { error: result.error }) },
        Date.now() - started,
      ).catch(() => {});
      return result;
    },
  };
}
