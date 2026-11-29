import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import type { BoardActor, ToolDef, ToolResult } from "./boardTools.ts";
import { resolveConnectionProposal } from "./connectProposal.ts";
import { CONNECTOR_PRESET_NAMES, connectorNeeds, foldConnectorName, type ConnectorNeed } from "./connectorNeeds.ts";
import { buildConnectorPresetRow, connectorPresetForName } from "./connectorPresets.ts";
import { ensureIntegrationCredentialRequest, type CaptureIntegrationRow } from "./credentialRequests.ts";

// Connection tools — reading a Space's connections, and starting one.
//
// The judgement is not new: resolveConnectionProposal / connectorNeeds
// (the core the internal propose_connection runs on) decide what is
// connected, what is missing and what needs reauth, so this surface
// cannot drift from the conversation's. What is new is only the reach:
// where the internal proposal stops at a card, a call here — by the
// Space's owner — builds the connection row from its preset
// (connectorPresets.ts, the server twin of the web's row builder) and
// takes the one next step that needs no person at a browser:
//
//   - OAuth: the sign-in is started through integration-oauth's
//     /start, relayed with the caller's own JWT, and the sign-in URL
//     is returned. Completion stays what it has always been — the
//     app's /finish, by the person who started it. That boundary is
//     deliberate and unchanged: no token passes through a tool.
//   - bearer / header: the row is created and a credential request
//     (credentialRequests.ts) is issued for it. The value is entered
//     on the capture surface alone; this tool never sees one.
//
// A caller who is not the Space's owner gets the judgement and
// nothing else — rows are the owner's to write (RLS says so too).
// A name no preset knows builds nothing and answers needsDraft: the
// drafting route (P-03) is where unknown services are made.
//
// The handlers never touch Vault secrets. The one service-role use
// is the credential-request creators, which take that client by
// design (credential_requests is written by the server alone) and
// move ids and display data, never a value — the callerNotify.ts
// pattern of a narrow, single-purpose service client.

export const CONNECTION_TOOLS: ToolDef[] = [
  {
    name: "listConnections",
    description:
      "Space の接続（integrations）の一覧と状態を返す。状態は保存された最後の接続テストからの導出で、この道具自身は再テストしない — lastTest.at が「いつの時点の状態か」を示す。秘密そのものには触れず、入っているかどうか（hasCredential）だけを見る。kind='model' の行も含むが、それは AI ワーカーが使うモデルであり、エージェントの道具にはならない。",
    input_schema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "Space（activity_space）UUID。省略時は入口の文脈の Space" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "proposeConnection",
    description:
      "仕事に必要な接続を開始する。判定は内部の propose_connection と同じ中核で行い、接続済みのサービスは行を増やさず「接続済み」で収束する。呼び出し者が Space owner の場合だけ行を作る: OAuth 型はサインイン開始 URL（signInUrl）を返し、完了はアプリ内で開始者本人が行う（トークンは道具を通らない）。bearer / header 型は資格情報リクエストを発行して credentialRequestId を返し、値の入力はキャプチャ画面だけが扱う。owner でなければ判定だけを返す。プリセットに無い名前は行を作らず needsDraft: true を返す。",
    input_schema: {
      type: "object",
      properties: {
        names: {
          type: "array",
          items: { type: "string" },
          description: "接続したいコネクタの公式名または preset id（最大5）",
        },
        waitingFor: { type: "string", description: "その接続を待っている仕事" },
        spaceId: { type: "string", description: "Space（activity_space）UUID。省略時は入口の文脈の Space" },
      },
      required: ["names", "waitingFor"],
      additionalProperties: false,
    },
  },
];

export const CONNECTION_TOOL_NAMES = new Set(CONNECTION_TOOLS.map((t) => t.name));

// ── last_test, read the web's way ─────────────────────────────────────────
// Server twins of web/src/AIP/connectors/catalog.ts's readLastTest /
// integrationStatus / signInUnfinished, with the same precedence, so
// the status word here is the word the app shows: off → a sign-in
// that never finished → never tested → a sign-in problem → verified
// connected → reachable without a credential check → any other
// failure. "connected" means "connected when last tested" — the
// at timestamp travels with it, and nothing here re-tests.

interface LastTestView {
  ok: boolean;
  code: string;
  at: string | null;
  detail: string;
  toolCount: number | null;
}

function readLastTest(raw: unknown): LastTestView | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.ok !== "boolean") return null;
  return {
    ok: r.ok,
    code: typeof r.code === "string" ? r.code : (r.ok ? "connected" : "error"),
    at: typeof r.at === "string" ? r.at : null,
    detail: typeof r.detail === "string" ? r.detail : "",
    toolCount: typeof r.tool_count === "number" ? r.tool_count : (Array.isArray(r.tools) ? r.tools.length : null),
  };
}

type ConnectionStatus = "off" | "not-tested" | "connected" | "reachable" | "action-needed";

interface StatusRow {
  enabled: boolean;
  auth_type: string | null;
  secret_id: string | null;
  last_test: unknown;
}

/** Pure. A sign-in connection holding no token: its sign-in was
 *  abandoned, refused or is still waiting — none of which writes a
 *  test result. */
function signInUnfinished(row: StatusRow): boolean {
  return row.auth_type === "oauth" && row.secret_id === null;
}

function connectionStatusOf(row: StatusRow): ConnectionStatus {
  if (!row.enabled) return "off";
  if (signInUnfinished(row)) return "action-needed";
  const last = readLastTest(row.last_test);
  if (!last) return "not-tested";
  if (
    !last.ok &&
    (last.code === "auth_failed" || last.code === "oauth_expired" || last.code === "oauth_required" ||
      last.code === "oauth_scope_missing")
  ) return "action-needed";
  if (last.code === "connected") return "connected";
  if (last.ok) return "reachable";
  return "action-needed";
}

function manifestCommandCount(manifest: unknown): number | null {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return null;
  const commands = (manifest as { commands?: unknown }).commands;
  return Array.isArray(commands) ? commands.length : null;
}

// ── listConnections ───────────────────────────────────────────────────────

const LIST_COLUMNS =
  "id, name, preset, kind, enabled, auth_type, external_account, secret_id, last_test, delegation, manifest, created_by, updated_at";

interface ConnectionListRow extends StatusRow {
  id: string;
  name: string;
  preset: string | null;
  kind: string;
  external_account: string | null;
  delegation: string | null;
  manifest: unknown;
  created_by: string | null;
  updated_at: string;
}

async function listConnections(
  db: SupabaseClient,
  input: Record<string, unknown>,
  ambientSpaceId: string | null,
): Promise<ToolResult> {
  const spaceId = (typeof input.spaceId === "string" && input.spaceId) || ambientSpaceId || "";
  if (!spaceId) return { ok: false, error: "spaceId is required" };
  const { data, error } = await db
    .from("integrations")
    .select(LIST_COLUMNS)
    .eq("activity_space_id", spaceId)
    .order("created_at", { ascending: true });
  if (error) return { ok: false, error: error.message };
  const rows = (data ?? []) as ConnectionListRow[];
  // The asks still waiting on a person in this Space. A count only —
  // the requests themselves are worked from their cards. A read the
  // caller may not make reads as unknown, not as zero.
  let pendingCredentialRequests: number | null = null;
  const count = await db
    .from("credential_requests")
    .select("id", { count: "exact", head: true })
    .eq("activity_space_id", spaceId)
    .eq("status", "pending");
  if (!count.error) pendingCredentialRequests = count.count ?? 0;
  return {
    ok: true,
    data: {
      spaceId,
      connections: rows.map((r) => ({
        id: r.id,
        name: r.name,
        preset: r.preset,
        kind: r.kind,
        enabled: r.enabled,
        authType: r.auth_type,
        externalAccount: r.external_account,
        hasCredential: r.secret_id != null,
        status: connectionStatusOf(r),
        signInUnfinished: signInUnfinished(r),
        lastTest: readLastTest(r.last_test),
        delegation: r.delegation,
        manifestCommands: manifestCommandCount(r.manifest),
        createdBy: r.created_by,
        updatedAt: r.updated_at,
      })),
      pendingCredentialRequests,
    },
    meta: { rows: rows.length },
  };
}

// ── proposeConnection ─────────────────────────────────────────────────────

const ROW_COLUMNS =
  "id, name, preset, kind, auth_type, auth_header, secret_id, last_test, enabled, endpoint, external_account";

interface IntegrationRow extends StatusRow {
  id: string;
  name: string;
  preset: string | null;
  kind: string;
  auth_header: string | null;
  endpoint: string;
  external_account: string | null;
}

/** The names one connection answers to (connectorNeeds' alias rule). */
function rowAnswersName(row: { name: string; preset: string | null }, foldedName: string): boolean {
  return [row.name, row.preset ?? "", CONNECTOR_PRESET_NAMES[row.preset ?? ""] ?? ""]
    .some((a) => !!a && foldConnectorName(a) === foldedName);
}

async function callerUserId(db: SupabaseClient, actor: BoardActor): Promise<string | null> {
  if (actor.userId) return actor.userId;
  const { data } = await db.auth.getUser();
  return data.user?.id ?? null;
}

async function isSpaceOwner(db: SupabaseClient, spaceId: string, userId: string | null): Promise<boolean> {
  if (!userId) return false;
  const { data } = await db
    .from("activity_space_members")
    .select("role")
    .eq("activity_space_id", spaceId)
    .eq("user_id", userId)
    .limit(1);
  return (data ?? [])[0]?.role === "owner";
}

/** The service-role client the credential-request creators take by
 *  design — built for that one call, the callerNotify.ts pattern. It
 *  moves ids and display data only; no secret passes through it, and
 *  the Vault is never touched here. Null when the server is not
 *  configured for it. The client library is imported lazily, the
 *  plan.ts pattern: a static value import would make this module
 *  unloadable in the node test graph that loads the catalog. */
async function credentialRequestClient(): Promise<SupabaseClient | null> {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return null;
  const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2.86.2");
  return createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

type StartResult =
  | { ok: true; url: string }
  | { ok: false; message: string; code: string | null };

/** Start a connection's OAuth sign-in through integration-oauth,
 *  relayed with the caller's own client — the function's /start
 *  re-checks the JWT and the Space ownership itself. The URL it
 *  returns is short-lived (its ticket lasts two minutes); if it goes
 *  unused, the row's unfinished sign-in stays visible in Settings. */
async function startOAuthSignIn(db: SupabaseClient, integrationId: string): Promise<StartResult> {
  const { data, error } = await db.functions.invoke("integration-oauth/start", { body: { integrationId } });
  if (!error) {
    const url = (data as { url?: unknown } | null)?.url;
    if (typeof url === "string" && url.startsWith("https://")) return { ok: true, url };
    return { ok: false, message: "Sign-in could not be started.", code: null };
  }
  // The function's own refusal ({ error, code }) rides on the
  // response body — the web's functionError reads it the same way.
  let message = error.message;
  let code: string | null = null;
  if ("context" in error && error.context instanceof Response) {
    try {
      const body = (await error.context.json()) as { error?: unknown; code?: unknown };
      if (typeof body.error === "string") message = body.error;
      if (typeof body.code === "string") code = body.code;
    } catch { /* keep the transport error */ }
  }
  return { ok: false, message, code };
}

interface ProposeResultItem {
  name: string;
  need?: string;
  status: string;
  preset?: string;
  integrationId?: string;
  created?: boolean;
  signInUrl?: string;
  credentialRequestId?: string | null;
  needsDraft?: boolean;
  reason?: string;
  note?: string;
}

async function proposeConnection(
  db: SupabaseClient,
  input: Record<string, unknown>,
  actor: BoardActor,
  ambientSpaceId: string | null,
): Promise<ToolResult> {
  const spaceId = (typeof input.spaceId === "string" && input.spaceId) || ambientSpaceId || "";
  if (!spaceId) return { ok: false, error: "spaceId is required" };

  // The judgement is the shared core's — validation included.
  const judgement = await resolveConnectionProposal(db, spaceId, input);
  if (judgement.kind === "invalid") return { ok: false, error: judgement.error };
  const waitingFor = judgement.kind === "proposed"
    ? judgement.waitingFor
    : (typeof input.waitingFor === "string" ? input.waitingFor.trim().slice(0, 300) : "");
  if (judgement.kind === "already") {
    return {
      ok: true,
      data: {
        spaceId,
        waitingFor,
        results: judgement.asked.map((name) => ({ name, status: "connected" } as ProposeResultItem)),
      },
      meta: { rows: judgement.asked.length },
    };
  }

  // The needs with their kinds, from the same pure judgement the core
  // ran (connectorNeeds over the Space's mcp/http rows).
  const asked = (Array.isArray(input.names) ? input.names : [])
    .map((n) => (typeof n === "string" ? n.trim().slice(0, 80) : ""))
    .filter(Boolean)
    .slice(0, 5);
  const { data: allRows, error: rowsError } = await db
    .from("integrations")
    .select(ROW_COLUMNS)
    .eq("activity_space_id", spaceId)
    .order("created_at", { ascending: true });
  if (rowsError) return { ok: false, error: rowsError.message };
  const rows = (allRows ?? []) as IntegrationRow[];
  const needs: ConnectorNeed[] = connectorNeeds(
    asked,
    rows.filter((r) => r.kind === "mcp" || r.kind === "http"),
  );
  const effectiveNeeds: ConnectorNeed[] = needs.length
    ? needs
    : judgement.names.map((name) => ({ name, kind: "missing" as const }));

  const userId = await callerUserId(db, actor);
  const owner = await isSpaceOwner(db, spaceId, userId);

  const results: ProposeResultItem[] = [];
  for (const need of effectiveNeeds) {
    const preset = connectorPresetForName(need.name);
    if (!preset) {
      // No preset knows this name: nothing is built. Drafting it —
      // reading the service's docs and defining the connection — is
      // P-03's route, named here so the caller can hand off.
      results.push({ name: need.name, need: need.kind, status: "needsDraft", needsDraft: true });
      continue;
    }
    if (!owner) {
      // Judgement only. Making the connection is the owner's act;
      // RLS would refuse the write anyway — say so plainly instead
      // of failing against it.
      results.push({
        name: need.name,
        need: need.kind,
        status: "ownerRequired",
        preset: preset.id,
        note: "接続を作れるのは Space owner だけです。判定だけを返しました — owner に Settings › Connectors での接続を頼んでください。",
      });
      continue;
    }
    if (!preset.endpoint) {
      // A custom preset: its endpoint (and possibly its auth) is a
      // person's to type. There is no row to build from a name.
      results.push({
        name: need.name,
        need: need.kind,
        status: "needsSetup",
        preset: preset.id,
        note: "この種別は endpoint を人が入力して作ります。Settings › Connectors から作成してください。",
      });
      continue;
    }

    // The row: an existing one that answers to this name or carries
    // this preset is used as it stands (a reauth never makes a
    // second row); otherwise the preset's row is born.
    const folded = foldConnectorName(need.name);
    let row: IntegrationRow | undefined =
      rows.find((r) => r.enabled && rowAnswersName(r, folded)) ??
      rows.find((r) => rowAnswersName(r, folded)) ??
      rows.filter((r) => r.preset === preset.id).at(-1);
    let created = false;
    if (!row) {
      const insertRow = buildConnectorPresetRow(preset, spaceId);
      if (!insertRow) {
        results.push({ name: need.name, need: need.kind, status: "needsSetup", preset: preset.id });
        continue;
      }
      const { data: inserted, error: insertError } = await db
        .from("integrations")
        .insert(insertRow)
        .select(ROW_COLUMNS)
        .single();
      if (insertError || !inserted) {
        results.push({
          name: need.name, need: need.kind, status: "createFailed", preset: preset.id,
          reason: insertError?.message ?? "the connection row could not be created",
        });
        continue;
      }
      row = inserted as IntegrationRow;
      rows.push(row);
      created = true;
    }

    if (preset.auth === "oauth") {
      const start = await startOAuthSignIn(db, row.id);
      if (start.ok) {
        results.push({
          name: need.name, need: need.kind, status: "signInStarted", preset: preset.id,
          integrationId: row.id, created, signInUrl: start.url,
        });
      } else {
        // not_configured / client_missing: the provider cannot sign
        // in on this server yet. The row stays, its sign-in
        // unfinished and visible — the reason is the function's own.
        results.push({
          name: need.name, need: need.kind,
          status: start.code === "not_configured" || start.code === "client_missing" ? "notConfigured" : "startFailed",
          preset: preset.id, integrationId: row.id, created, reason: start.message,
        });
      }
      continue;
    }

    if (preset.auth === "bearer" || preset.auth === "header") {
      // The row exists; what it waits on is its credential, asked
      // for through the capture route. The creator judges the row
      // itself (an empty slot, or a refused one) and reuses a live
      // ask — a filled, healthy slot is not a need and makes none.
      const admin = await credentialRequestClient();
      let credentialRequestId: string | null = null;
      let note: string | undefined;
      if (admin) {
        const made = await ensureIntegrationCredentialRequest(admin, {
          spaceId, userId, row: row as CaptureIntegrationRow, waitingFor,
        }).catch(() => null);
        credentialRequestId = made?.request.id ?? null;
        if (!made) note = "資格情報リクエストは作られませんでした（スロットに有効な資格情報が入っている接続には不要です）。";
      } else {
        note = "資格情報リクエストを作るサーバ設定がありません。Settings › Connectors で接続を開いて資格情報を入力してください。";
      }
      results.push({
        name: need.name, need: need.kind,
        status: credentialRequestId ? "credentialRequested" : "exists",
        preset: preset.id, integrationId: row.id, created, credentialRequestId,
        ...(note ? { note } : {}),
      });
      continue;
    }

    results.push({
      name: need.name, need: need.kind, status: "exists", preset: preset.id,
      integrationId: row.id, created,
    });
  }

  return { ok: true, data: { spaceId, waitingFor, results }, meta: { rows: results.length } };
}

export async function runConnectionTool(
  db: SupabaseClient,
  name: string,
  input: Record<string, unknown>,
  actor: BoardActor,
  ambientSpaceId: string | null,
): Promise<ToolResult> {
  switch (name) {
    case "listConnections":
      return await listConnections(db, input, ambientSpaceId);
    case "proposeConnection":
      return await proposeConnection(db, input, actor, ambientSpaceId);
    default:
      return { ok: false, error: `Unknown tool: ${name}` };
  }
}
