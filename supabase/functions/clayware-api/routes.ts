import type { ToolDef, ToolResult } from "../_shared/boardTools.ts";
import { sanitizeName } from "../_shared/callerName.ts";
import { withoutRetiredArgs } from "../_shared/validateArgs.ts";
import {
  EXTERNAL_READ_TOOLS, EXTERNAL_WRITE_TOOLS, externalToolDefs, isReadTool, type ExternalTool,
} from "../_shared/externalTools.ts";

// The REST shape of the outside-caller tools. Every route is one tool from
// the allowlist in _shared/externalTools.ts — the list MCP offers — so the
// API can neither read nor write anything MCP cannot, and a tool's input
// schema is the route's query or body schema. Pure: index.ts does the HTTP.

export type Method = "GET" | "POST" | "PATCH" | "PUT";

export interface Route {
  method: Method;
  /** `{id}` is the one path parameter a route may have. */
  path: string;
  tool: ExternalTool;
  /** The tool argument the `{id}` segment fills. */
  idArg?: string;
  /** `{id}` must be a UUID (no display_id lookup behind it). */
  idIsUuid?: boolean;
  /** Answered 201 instead of 200. */
  creates?: boolean;
  summary: string;
}

export const ROUTES: readonly Route[] = [
  { method: "GET", path: "/objects", tool: "listObjects", summary: "Objects (archived ones excluded)" },
  { method: "GET", path: "/objects/{id}", tool: "getObject", idArg: "id", idIsUuid: true, summary: "One Object with its description, span, Lead, linked Portfolios and Element counts by status" },
  { method: "GET", path: "/elements", tool: "listElements", summary: "Elements, filtered" },
  { method: "POST", path: "/elements", tool: "createElement", creates: true, summary: "Create an Element" },
  { method: "GET", path: "/elements/{id}", tool: "getElement", idArg: "id", summary: "One Element with its Sub-elements, labels, assignees and recent comments" },
  { method: "PATCH", path: "/elements/{id}", tool: "updateElement", idArg: "id", summary: "Update an Element's fields" },
  { method: "POST", path: "/elements/{id}/comments", tool: "addElementComment", idArg: "elementId", creates: true, summary: "Comment on an Element" },
  { method: "POST", path: "/elements/{id}/assignees", tool: "addElementAssignee", idArg: "elementId", summary: "Assign a Worker to an Element" },
  { method: "PUT", path: "/elements/{id}/labels", tool: "setElementLabels", idArg: "id", summary: "Replace an Element's labels" },
  { method: "POST", path: "/elements/{id}/subelements", tool: "createSubelement", idArg: "elementId", creates: true, summary: "Add a Sub-element (an Element under this one)" },
  { method: "PATCH", path: "/subelements/{id}", tool: "toggleSubelementComplete", idArg: "id", idIsUuid: true, summary: "Complete or reopen a Sub-element" },
  { method: "POST", path: "/elements/{id}/claim", tool: "claimElement", idArg: "elementId", summary: "Take the lease on an Element (who is working on it, on which branch)" },
  { method: "POST", path: "/elements/{id}/release", tool: "releaseElement", idArg: "elementId", summary: "Return the lease on an Element" },
  { method: "POST", path: "/elements/{id}/progress", tool: "logProgress", idArg: "elementId", creates: true, summary: "Report a plan or progress on an Element" },
  { method: "POST", path: "/elements/{id}/outcome", tool: "reportOutcome", idArg: "elementId", creates: true, summary: "Close work on an Element: completed, partial or blocked on a person" },
  { method: "GET", path: "/elements/{id}/comments", tool: "listElementComments", idArg: "elementId", summary: "All comments on an Element, oldest first" },
  { method: "GET", path: "/elements/{id}/history", tool: "getElementHistory", idArg: "elementId", summary: "How an Element came to be as it is: its changes, in order" },
  { method: "GET", path: "/dependencies", tool: "listDependencies", summary: "What an Element or Object waits for, and what waits for it" },
  { method: "POST", path: "/dependencies", tool: "addDependency", creates: true, summary: "Make one Element (or Object) wait for another" },
  { method: "GET", path: "/search", tool: "findByText", summary: "Find Elements by title or description" },
  { method: "GET", path: "/progress", tool: "getProgress", summary: "Status breakdown for a Space or an Object" },
  { method: "GET", path: "/activity", tool: "getRecentActivity", summary: "Recent Element changes" },
  { method: "GET", path: "/workers", tool: "listWorkers", summary: "Workers you can assign" },
  { method: "GET", path: "/me", tool: "getMe", summary: "Who you are here: your user, Spaces and Worker" },
  { method: "GET", path: "/search/all", tool: "search", summary: "Search Elements, Objects, Portfolios and Notes at once" },
  { method: "POST", path: "/objects", tool: "createObject", creates: true, summary: "Create an Object in a Space" },
  { method: "POST", path: "/visions", tool: "createVision", creates: true, summary: "Create a Vision in a Space" },
  { method: "GET", path: "/notes", tool: "listNotes", summary: "Notes: notebooks, or what is in one, or the Notes of an Object" },
  { method: "GET", path: "/notes/{id}", tool: "readNote", idArg: "id", idIsUuid: true, summary: "One Note: a page's text as Markdown, or what a notebook or section holds" },
  { method: "POST", path: "/notes", tool: "createNote", creates: true, summary: "Create a notebook, section or page (a page can be an Object's or an Element's Note)" },
  { method: "PATCH", path: "/notes/{id}", tool: "writeNote", idArg: "id", idIsUuid: true, summary: "Write a page you made: replace its text or add to it" },
  { method: "GET", path: "/initiatives", tool: "listInitiatives", summary: "Initiatives you can see" },
  { method: "GET", path: "/initiatives/{id}", tool: "getInitiative", idArg: "id", idIsUuid: true, summary: "An Initiative's intent and the Objects that execute it" },
  { method: "GET", path: "/initiatives/{id}/execution", tool: "getInitiativeExecution", idArg: "id", idIsUuid: true, summary: "How an Initiative's work is going: its Objects and Elements by status" },
  { method: "POST", path: "/initiatives", tool: "createInitiative", creates: true, summary: "Create an Initiative (Portfolio) under a Vision, or under another Initiative" },
  { method: "PATCH", path: "/initiatives/{id}", tool: "updateInitiative", idArg: "id", idIsUuid: true, summary: "Change an Initiative's name, purpose or stage" },
  { method: "POST", path: "/initiatives/{id}/objects", tool: "linkObjectToInitiative", idArg: "initiativeId", idIsUuid: true, summary: "Link an Object to an Initiative, so its Elements can rest on the Initiative's intents" },
  { method: "POST", path: "/initiatives/{id}/intents", tool: "addIntent", idArg: "initiativeId", idIsUuid: true, creates: true, summary: "Add a success condition, assumption or decision to an Initiative" },
  { method: "PATCH", path: "/intents/{id}", tool: "updateIntent", idArg: "id", idIsUuid: true, summary: "Update an Initiative's intent (initiativeId in the body), e.g. a success condition's actual value" },
  { method: "GET", path: "/sustainments", tool: "listSustainments", summary: "Sustainments (a company's business apps) with their functions" },
  { method: "GET", path: "/sustainment-design", tool: "getSustainmentDesignGuide", summary: "How to put a function together so its screens are an application people can use: read before writing a definition" },
  { method: "POST", path: "/sustainments", tool: "createSustainment", creates: true, summary: "Create a Sustainment: a builder writes the app the request describes" },
  { method: "GET", path: "/sustainments/{id}/app", tool: "getSustainmentApp", idArg: "id", idIsUuid: true, summary: "A free-standing app's request, how its data is laid out, and its data" },
  { method: "POST", path: "/sustainments/{id}/app", tool: "updateSustainmentApp", idArg: "id", idIsUuid: true, summary: "Rebuild a free-standing app with a change; its data stays" },
  { method: "POST", path: "/sustainments/{id}/app/restore", tool: "restoreSustainmentApp", idArg: "id", idIsUuid: true, summary: "Restore a free-standing app to a kept version; its data stays" },
  { method: "POST", path: "/sustainments/{id}/app/writers", tool: "setSustainmentAppWriters", idArg: "id", idIsUuid: true, summary: "Decide who may write a free-standing app data" },
  { method: "POST", path: "/sustainments/{id}/app/share", tool: "shareSustainmentApp", idArg: "id", idIsUuid: true, summary: "Share a static app by public link, or revoke it" },
  { method: "POST", path: "/sustainments/{id}/app/repair", tool: "repairSustainmentApp", idArg: "id", idIsUuid: true, summary: "Repair the runtime errors people actually hit in a free-standing app; its data stays" },
  { method: "GET", path: "/sustainments/{id}/app/actions", tool: "listSustainmentAppActions", idArg: "id", idIsUuid: true, summary: "The named actions a free-standing app declares, with their fields" },
  { method: "POST", path: "/sustainments/{id}/app/actions", tool: "invokeSustainmentAppAction", idArg: "id", idIsUuid: true, summary: "Run one declared action of a free-standing app" },
  { method: "PATCH", path: "/sustainments/{id}/app/data", tool: "updateSustainmentAppData", idArg: "id", idIsUuid: true, summary: "Set and remove top-level keys of a free-standing app's data" },
  { method: "POST", path: "/sustainments/{id}/functions", tool: "createSustainmentFunction", idArg: "sustainmentId", idIsUuid: true, creates: true, summary: "Add a function to a Sustainment, as a draft with its definition document" },
  { method: "GET", path: "/sustainment-functions/{id}", tool: "getSustainmentFunction", idArg: "id", idIsUuid: true, summary: "One function with its definition document and what publishing still needs" },
  { method: "PATCH", path: "/sustainment-functions/{id}", tool: "updateSustainmentFunction", idArg: "id", idIsUuid: true, summary: "Change a draft function's name, differences or definition document" },
  { method: "PUT", path: "/sustainment-functions/{id}/status", tool: "setSustainmentFunctionStatus", idArg: "id", idIsUuid: true, summary: "Publish a function, or take it back to a draft" },
  { method: "GET", path: "/sustainment-functions/{id}/records", tool: "listSustainmentRecords", idArg: "functionId", idIsUuid: true, summary: "A published function's ledger: its claims, with who confirmed or reversed each and when" },
  { method: "POST", path: "/sustainment-functions/{id}/records", tool: "assertSustainmentRecord", idArg: "functionId", idIsUuid: true, creates: true, summary: "State a claim in a published function's ledger" },
  { method: "POST", path: "/sustainment-functions/{id}/intake", tool: "ingestSustainmentRecords", idArg: "functionId", idIsUuid: true, summary: "Take rows (CSV or JSON) in through one of the definition's intakes, each as a claim; a row already taken in is skipped" },
  { method: "POST", path: "/sustainment-functions/{id}/intake-file", tool: "ingestSustainmentFile", idArg: "functionId", idIsUuid: true, summary: "Read a file that arrived (PDF, picture, mail text) through one of the definition's file intakes into one claim, with the file as its evidence; the same file is read once" },
  { method: "POST", path: "/sustainment-functions/{id}/intake-token", tool: "issueSustainmentIntakeToken", idArg: "functionId", idIsUuid: true, creates: true, summary: "Issue the address and token an outside system posts files or rows to, for an intake whose trigger is a webhook; the token is shown once" },
  { method: "GET", path: "/sustainment-functions/{id}/projection", tool: "getSustainmentProjection", idArg: "functionId", idIsUuid: true, summary: "What the ledger works out: what is left of each side of a match, totals grouped by fields, a view's rows for a day, and the rules current records now break, optionally as of a day" },
  { method: "GET", path: "/sustainment-functions/{id}/closings", tool: "listSustainmentClosings", idArg: "functionId", idIsUuid: true, summary: "A function's closed periods, with the rows of the views each kept when it closed" },
  { method: "POST", path: "/sustainment-functions/{id}/closings", tool: "closeSustainmentPeriod", idArg: "functionId", idIsUuid: true, creates: true, summary: "Close a period of a function under one of its definition's closings; refused while records are left, and to an AI unless the closing lets one" },
  { method: "POST", path: "/sustainment-functions/{id}/norm-versions", tool: "proposeSustainmentNormVersion", idArg: "functionId", idIsUuid: true, creates: true, summary: "Propose a new version of a rule of a published function; it waits for the rule's approval (norm_approvals) and takes effect once its last step is approved" },
  { method: "POST", path: "/sustainment-norm-versions/{id}/confirm", tool: "confirmSustainmentNormVersion", idArg: "id", idIsUuid: true, summary: "Approve the next step of a rule's proposed version; the last step puts it into the definition, with who proposed and approved it" },
  { method: "POST", path: "/sustainment-norm-versions/{id}/reject", tool: "rejectSustainmentNormVersion", idArg: "id", idIsUuid: true, summary: "Reject a rule's proposed version (the waiting step's people) or withdraw it (whoever proposed it), with a reason" },
  { method: "GET", path: "/sustainment-functions/{id}/subject-history", tool: "getSustainmentSubjectHistory", idArg: "functionId", idIsUuid: true, summary: "A subject's history: the rows of its record and of the records its definition ties to it, in the order recorded, each with its type and where it came from" },
  { method: "GET", path: "/sustainment-records/{id}/history", tool: "getSustainmentRecordHistory", idArg: "id", idIsUuid: true, summary: "A record's history: the first claim, its restatements, confirmations and reversals" },
  { method: "POST", path: "/sustainment-records/{id}/confirm", tool: "confirmSustainmentRecord", idArg: "id", idIsUuid: true, creates: true, summary: "Confirm a claim, as a new record of who and when" },
  { method: "POST", path: "/sustainment-records/{id}/reverse", tool: "reverseSustainmentRecord", idArg: "id", idIsUuid: true, creates: true, summary: "Reverse a claim, as a new record; nothing is removed" },
  { method: "POST", path: "/sustainment-records/{id}/correct", tool: "correctSustainmentRecord", idArg: "id", idIsUuid: true, creates: true, summary: "Correct a claim: reverse it and record the corrected one in one step" },
];

const NOT_FOUND_NOUN: Record<string, string> = {
  getInitiative: "Initiative", getObject: "Object", createSustainmentFunction: "Sustainment",
  getSustainmentFunction: "Function", updateSustainmentFunction: "Function", setSustainmentFunctionStatus: "Function",
  listSustainmentRecords: "Function", getSustainmentProjection: "Function", assertSustainmentRecord: "Function", ingestSustainmentRecords: "Function", ingestSustainmentFile: "Function", issueSustainmentIntakeToken: "Function",
  listSustainmentClosings: "Function", closeSustainmentPeriod: "Function", proposeSustainmentNormVersion: "Function", getSustainmentSubjectHistory: "Function",
  confirmSustainmentNormVersion: "Norm version", rejectSustainmentNormVersion: "Norm version",
  getSustainmentRecordHistory: "Record", confirmSustainmentRecord: "Record", reverseSustainmentRecord: "Record", correctSustainmentRecord: "Record",
  readNote: "Note", writeNote: "Note", getInitiativeExecution: "Initiative", updateInitiative: "Initiative", addIntent: "Initiative", updateIntent: "Intent", linkObjectToInitiative: "Initiative",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ApiError {
  status: 400 | 401 | 403 | 404 | 405 | 422 | 500;
  code: string;
  message: string;
  allow?: string;
}

function err(status: ApiError["status"], code: string, message: string, allow?: string): { ok: false; error: ApiError } {
  return { ok: false, error: { status, code, message, ...(allow ? { allow } : {}) } };
}

/**
 * Pure. The function's own path: Supabase hands the handler
 * `/clayware-api/elements` (and, behind some proxies, `/functions/v1/clayware-api/…`).
 */
export function apiPath(pathname: string): string {
  let p = pathname.replace(/^\/functions\/v1(?=\/|$)/, "").replace(/^\/clayware-api(?=\/|$)/, "");
  p = p.replace(/\/+$/, "");
  return p === "" ? "/" : p;
}

function segments(path: string): string[] {
  return path.split("/").filter(Boolean);
}

/** Pure. The route for a method and path, its `{id}` value, or why there is none. */
export function matchRoute(
  method: string,
  path: string,
): { ok: true; route: Route; id: string | null } | { ok: false; error: ApiError } {
  const parts = segments(path);
  const allowed: Method[] = [];
  for (const route of ROUTES) {
    const pattern = segments(route.path);
    if (pattern.length !== parts.length) continue;
    let id: string | null = null;
    let matched = true;
    for (let i = 0; i < pattern.length; i++) {
      if (pattern[i] === "{id}") {
        try {
          id = decodeURIComponent(parts[i]).trim();
        } catch {
          matched = false;
          break;
        }
        if (!id) matched = false;
      } else if (pattern[i] !== parts[i]) {
        matched = false;
      }
      if (!matched) break;
    }
    if (!matched) continue;
    if (route.method !== method) {
      allowed.push(route.method);
      continue;
    }
    return { ok: true, route, id };
  }
  if (allowed.length) {
    const allow = [...new Set(allowed), "OPTIONS"].join(", ");
    return err(405, "method_not_allowed", `${method} is not allowed on ${path}`, allow);
  }
  return err(404, "not_found", `No route for ${method} ${path}`);
}

type Schema = {
  type?: string;
  properties?: Record<string, { type?: string; enum?: unknown[]; items?: { type?: string } }>;
  required?: string[];
  additionalProperties?: boolean;
};

const DEFS = new Map(externalToolDefs("read_write").map((d) => [d.name, d]));

export function toolDef(tool: ExternalTool): ToolDef {
  const def = DEFS.get(tool);
  if (!def) throw new Error(`No definition for ${tool}`);
  return def;
}

/** Pure. Query-string values typed by the tool's schema; a repeated or untypable value is refused. */
export function queryArgs(params: URLSearchParams, schema: Schema): { ok: true; args: Record<string, unknown> } | { ok: false; error: ApiError } {
  const args: Record<string, unknown> = {};
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);
    if (values.length > 1) return err(422, "invalid_request", `"${key}" is given more than once`);
    const raw = values[0];
    const type = schema.properties && Object.hasOwn(schema.properties, key) ? schema.properties[key].type : undefined;
    if (type === "number") {
      const n = Number(raw);
      if (raw.trim() === "" || !Number.isFinite(n)) return err(422, "invalid_request", `"${key}" must be a number`);
      args[key] = n;
    } else if (type === "boolean") {
      if (raw !== "true" && raw !== "false") return err(422, "invalid_request", `"${key}" must be true or false`);
      args[key] = raw === "true";
    } else {
      args[key] = raw;
    }
  }
  return { ok: true, args };
}

function typeOk(value: unknown, type: string | undefined, items?: { type?: string }): boolean {
  switch (type) {
    case "string": return typeof value === "string";
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "boolean": return typeof value === "boolean";
    case "array": return Array.isArray(value) && (!items?.type || value.every((v) => typeOk(v, items.type)));
    default: return true;
  }
}

/** Fields a write may clear with null. Any other null is refused. */
export const NULLABLE_FIELDS: ReadonlySet<string> = new Set(["due_date", "estimated_hours", "description", "progress"]);

/**
 * Pure. The arguments checked against the tool's input schema: no unknown
 * field, every required one present, each value of its type and in its enum.
 * Only NULLABLE_FIELDS may be null (updateElement clears due_date with null).
 */
export function validateArgs(args: Record<string, unknown>, schema: Schema): ApiError | null {
  const props = schema.properties ?? {};
  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(props, key) && schema.additionalProperties === false) {
      return { status: 422, code: "invalid_request", message: `Unknown field "${key}"` };
    }
  }
  for (const key of schema.required ?? []) {
    if (args[key] === undefined || args[key] === null || args[key] === "") {
      return { status: 422, code: "invalid_request", message: `"${key}" is required` };
    }
  }
  for (const [key, value] of Object.entries(args)) {
    const prop = Object.hasOwn(props, key) ? props[key] : undefined;
    if (!prop || value === undefined) continue;
    if (value === null) {
      if ((schema.required ?? []).includes(key)) return { status: 422, code: "invalid_request", message: `"${key}" is required` };
      if (!NULLABLE_FIELDS.has(key)) return { status: 422, code: "invalid_request", message: `"${key}" cannot be null` };
      continue;
    }
    if (!typeOk(value, prop.type, prop.items)) {
      const what = prop.type === "array" ? `an array of ${prop.items?.type ?? "values"}s` : `a ${prop.type}`;
      return { status: 422, code: "invalid_request", message: `"${key}" must be ${what}` };
    }
    if (prop.enum && !prop.enum.includes(value)) {
      return { status: 422, code: "invalid_request", message: `"${key}" must be one of ${prop.enum.join(", ")}` };
    }
  }
  return null;
}

export interface ApiCall {
  tool: ExternalTool;
  args: Record<string, unknown>;
  successStatus: 200 | 201;
}

/**
 * Pure. A request → the tool to run and its arguments, or the error to
 * answer with. `body` is the raw request body (ignored for GET).
 * A read-only caller is refused every write here, before any tool runs.
 */
export function planRequest(input: {
  method: string;
  path: string;
  query: URLSearchParams;
  body: string;
  access: "read" | "read_write";
}): { ok: true; call: ApiCall } | { ok: false; error: ApiError } {
  const match = matchRoute(input.method, input.path);
  if (!match.ok) return match;
  const { route, id } = match;

  if (input.access !== "read_write" && !isReadTool(route.tool)) {
    return err(403, "forbidden", "This token is read-only");
  }
  if (route.idIsUuid && id !== null && !UUID_RE.test(id)) {
    return err(404, "not_found", `${NOT_FOUND_NOUN[route.tool] ?? "Sub-element"} not found`);
  }

  const schema = toolDef(route.tool).input_schema as Schema;
  let args: Record<string, unknown>;
  if (route.method === "GET") {
    const q = queryArgs(input.query, schema);
    if (!q.ok) return q;
    args = q.args;
  } else {
    if ([...input.query.keys()].length > 0) {
      return err(422, "invalid_request", "Send the fields in the JSON body, not the query string");
    }
    let parsed: unknown = {};
    if (input.body.trim() !== "") {
      try {
        parsed = JSON.parse(input.body);
      } catch {
        return err(400, "bad_request", "The body is not valid JSON");
      }
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return err(400, "bad_request", "The body must be a JSON object");
    }
    args = { ...(parsed as Record<string, unknown>) };
  }

  if (route.idArg && id !== null) {
    if (route.idArg in args) {
      return err(422, "invalid_request", `"${route.idArg}" comes from the path`);
    }
    args[route.idArg] = id;
  }

  args = withoutRetiredArgs(route.tool, args);
  const invalid = validateArgs(args, schema);
  if (invalid) return { ok: false, error: invalid };
  return { ok: true, call: { tool: route.tool, args, successStatus: route.creates ? 201 : 200 } };
}

/**
 * Pure. A refused tool call → its HTTP status. Something the caller cannot
 * see is "not found" (404) — never "forbidden" — so the API does not reveal
 * what exists outside their boundary. A write RLS refuses on a row they can
 * see is 403; a request the board rejects is 422.
 */
export function errorForToolFailure(message: string): ApiError {
  if (/not found/i.test(message)) return { status: 404, code: "not_found", message };
  if (/row-level security|permission denied|not allowed|not available to this connection/i.test(message)) {
    return { status: 403, code: "forbidden", message };
  }
  return { status: 422, code: "rejected", message };
}

/** Pure. A tool's outcome as the HTTP status and JSON body. */
export function toResponse(result: ToolResult, successStatus: 200 | 201): { status: number; body: unknown } {
  if (!result.ok) {
    const e = result.refused
      ? { status: 403, code: "forbidden", message: result.error }
      : errorForToolFailure(result.error);
    return { status: e.status, body: { error: { code: e.code, message: e.message } } };
  }
  return { status: successStatus, body: result.meta ? { data: result.data, meta: result.meta } : { data: result.data } };
}

/**
 * Pure. The name a write is recorded under: "API", with the caller's own
 * name (X-Clayware-Client) in front when it gave one, and how it signed in —
 * "n8n (API · token: ops)", "API · token: ops", "Claude (API · OAuth)".
 */
export function apiActorLabel(client: string | null, token: string | null, oauthClient: string | null = null): string {
  if (oauthClient !== null) {
    const name = sanitizeName(client) || sanitizeName(oauthClient);
    return name ? `${name} (API · OAuth)` : "API · OAuth";
  }
  const name = sanitizeName(client);
  const tokenName = token === null ? null : sanitizeName(token);
  const door = tokenName === null ? "API" : tokenName ? `API · token: ${tokenName}` : "API · token";
  return name ? `${name} (${door})` : door;
}

// ---- OpenAPI ---------------------------------------------------------------

function routeParameters(route: Route, schema: Schema): unknown[] {
  const params: unknown[] = [];
  if (route.idArg) {
    params.push({
      name: "id",
      in: "path",
      required: true,
      description: route.idIsUuid ? "UUID" : "UUID or display_id (e.g. ELE_PLT-006)",
      schema: { type: "string" },
    });
  }
  if (route.method === "GET") {
    for (const [name, prop] of Object.entries(schema.properties ?? {})) {
      if (name === route.idArg) continue;
      params.push({ name, in: "query", required: (schema.required ?? []).includes(name), schema: prop });
    }
  }
  return params;
}

function bodySchema(route: Route, schema: Schema): { schema: Record<string, unknown>; required: string[] } {
  const properties: Record<string, unknown> = {};
  for (const [name, prop] of Object.entries(schema.properties ?? {})) {
    if (name === route.idArg) continue;
    properties[name] = NULLABLE_FIELDS.has(name) && prop.type ? { ...prop, type: [prop.type, "null"] } : prop;
  }
  const required = (schema.required ?? []).filter((k) => k !== route.idArg);
  return {
    schema: { type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false },
    required,
  };
}

/** Pure. The OpenAPI 3.1 description of every route, built from the route table and the tools' schemas. */
export function openApiDocument(serverUrl: string): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of ROUTES) {
    const def = toolDef(route.tool);
    const schema = def.input_schema as Schema;
    const error = { $ref: "#/components/responses/Error" };
    const errors = {
      ...(isReadTool(route.tool) ? {} : { "400": error, "403": error }),
      "401": error,
      "404": error,
      "405": error,
      "422": error,
      "500": error,
    };
    const body = route.method === "GET" ? null : bodySchema(route, schema);
    paths[route.path] ??= {};
    paths[route.path][route.method.toLowerCase()] = {
      operationId: route.tool,
      summary: route.summary,
      description: def.description,
      parameters: routeParameters(route, schema),
      ...(body
        ? { requestBody: { required: body.required.length > 0, content: { "application/json": { schema: body.schema } } } }
        : {}),
      responses: {
        [route.creates ? "201" : "200"]: { $ref: "#/components/responses/Data" },
        ...errors,
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "Clayware API",
      version: "0.1.0",
      description: "Read and write the Clayware board, and Sustainments' function definitions and ledgers, as the person who issued the token. Reads: " +
        `${EXTERNAL_READ_TOOLS.length} routes; writes: ${EXTERNAL_WRITE_TOOLS.length} routes. ` +
        "Deletes and bulk changes are not offered.",
    },
    servers: [{ url: serverUrl }],
    security: [{ bearerAuth: [] }],
    paths,
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", description: "A personal access token (clw_pat_…) from Settings › Customize" },
      },
      responses: {
        Data: {
          description: "The result",
          content: { "application/json": { schema: { type: "object", properties: { data: {}, meta: { type: "object" } }, required: ["data"] } } },
        },
        Error: {
          description: "Why the request was refused",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  error: {
                    type: "object",
                    properties: { code: { type: "string" }, message: { type: "string" } },
                    required: ["code", "message"],
                  },
                },
                required: ["error"],
              },
            },
          },
        },
      },
    },
  };
}
