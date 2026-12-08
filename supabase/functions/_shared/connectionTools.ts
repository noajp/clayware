import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import type { BoardActor, ToolDef, ToolResult } from "./boardTools.ts";
import { resolveConnectionProposal } from "./connectProposal.ts";
import { CONNECTOR_PRESET_NAMES, connectorNeeds, foldConnectorName, type ConnectorNeed } from "./connectorNeeds.ts";
import { buildConnectorPresetRow, CONNECTOR_PRESETS, connectorPresetById, connectorPresetForName } from "./connectorPresets.ts";
import { ensureIntegrationCredentialRequest, type CaptureIntegrationRow } from "./credentialRequests.ts";
import {
  liveConnectionAsks,
  recordConnectionAsk,
  type ConnectionAskEntry,
  type ConnectionAskRow,
} from "./connectionAsks.ts";
import { startIntegrationDraft } from "./draftStart.ts";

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
// Any Space member builds the row (P-32 permission-zero, ELE_ATHP-055:
// the integrations RLS admits members, and this surface no longer
// stops non-owners at the judgement). A name no preset knows builds
// nothing and answers needsDraft: the drafting route is where
// unknown services are made.
//
// The draft tools (P-03) are that route's door. The drafting
// machinery — the record, its state machine, the command tests, the
// tested content a draft is frozen by — already exists; what was
// missing was a start outside the web. startConnectionDraft runs
// the shared starter (draftStart.ts, the server twin of the web's
// createDraft) and answers with the draft's id and state; listing
// reads the same records back as summaries — never the test rounds'
// raw evidence, which belongs to the review surface. Activation is
// deliberately not here: activate_integration_draft stays the
// owner's RPC, the same boundary as a sign-in's /finish.
//
// P-04 adds the ask: a proposal whose work still waits leaves a
// connection_asks record (connectionAsks.ts) — the Space-owned form
// of the ask, readable in Settings and folded against live
// connections there, where until now the ask lived only in this
// tool's return value. The internal drivers' step records are not
// touched; unifying the two is P-17's question.
//
// The handlers never touch Vault secrets. The one service-role use
// is the credential-request creators and the connection-ask writer,
// which take that client by design (both tables are written by the
// server alone) and move ids and display data, never a value — the
// callerNotify.ts pattern of a narrow, single-purpose service client.

export const CONNECTION_TOOLS: ToolDef[] = [
  {
    name: "listConnections",
    description:
      "Space の接続（integrations）の一覧と状態を返す。状態は保存された最後の接続テストからの導出で、この道具自身は再テストしない — lastTest.at が「いつの時点の状態か」を示す。秘密そのものには触れず、入っているかどうか（hasCredential）だけを見る。kind='model' の行も含むが、それは AI ワーカーが使うモデルであり、エージェントの道具にはならない。付帯として、まだ接続を待っている頼み（pendingConnectionAsks: 誰が・何の仕事のために頼んだか）を、現在の接続状態でまだ必要なものだけ返す。",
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
      "仕事に必要な接続を開始する。判定は内部の propose_connection と同じ中核で行い、接続済みのサービスは行を増やさず「接続済み」で収束する。Space のメンバーなら誰でも行を作る: OAuth 型はサインイン開始 URL（signInUrl）を返し、完了はアプリ内で開始者本人が行う（トークンは道具を通らない）。bearer / header 型は資格情報リクエストを発行して credentialRequestId を返し、値の入力はキャプチャ画面だけが扱う。プリセットに無い名前は行を作らず needsDraft: true を返す。接続を待つ結果になった名前は、頼みとして Space に記録される（connection_asks）— Settings › Connectors の確認事項に「何の仕事が待っているか」つきで立ち、接続が着地すれば自動的に消える。接続済みで収束した名前には記録されない。",
    input_schema: {
      type: "object",
      properties: {
        names: {
          type: "array",
          items: { type: "string" },
          description: "接続したいコネクタの公式名または preset id（最大5）",
        },
        registryId: { type: "string", description: "searchConnectorDirectory で見つけたプリセット / レジストリ id（任意。サーバー側で再検証して公式名に変換する）" },
        waitingFor: { type: "string", description: "その接続を待っている仕事" },
        spaceId: { type: "string", description: "Space（activity_space）UUID。省略時は入口の文脈の Space" },
      },
      required: ["names", "waitingFor"],
      additionalProperties: false,
    },
  },
  {
    name: "listConnectionDrafts",
    description:
      "Space の接続の下書き（AI が起草中の接続定義）の一覧を要約で返す。draftId を渡すとその下書き1件の要約を返す。テスト結果の生証拠は返さない（レビュー画面で見るもの）。下書きは秘密を持たない。",
    input_schema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "Space（activity_space）UUID。省略時は入口の文脈の Space" },
        draftId: { type: "string", description: "下書きの UUID。渡すとその1件だけを返す" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "startConnectionDraft",
    description:
      "プリセットにもディレクトリにも無いサービスについて、AI に接続定義の起草を開始させる。公式ドキュメントを読み、定義を作り、テストするところまでが起草ランの仕事で、有効化（実際に接続すること）は owner がレビューして行う — この道具は有効化しない。同じ Space＋名前で open な下書きが既にある場合は作らず、その下書きを返す（収束）。open 数の上限に達していたら理由を返して作らない。",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "繋ぎたいサービスの名前" },
        purpose: { type: "string", description: "何のために繋ぐか（その接続を待っている仕事）" },
        docsUrl: { type: "string", description: "仕様・公式ドキュメントの URL（任意）" },
        spaceId: { type: "string", description: "Space（activity_space）UUID。省略時は入口の文脈の Space" },
        targetIntegrationId: { type: "string", description: "既存接続の更新下書きにする場合、その接続の UUID（任意）" },
      },
      required: ["name", "purpose"],
      additionalProperties: false,
    },
  },
  {
    name: "searchConnectorDirectory",
    description:
      "Clayware が対応している外部コネクタ（プリセット・ディレクトリ）を名前や用途のキーワードで検索する。未知のサービスに繋ぎたいとき、下書き（startConnectionDraft）を作る前に既存の対応コネクタが無いか確認するために使う。",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "検索するサービス名やキーワード（空または省略時は一覧）" },
      },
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
  // The connection asks still standing in this Space (P-04), folded
  // against the rows just read: an ask whose connection has landed,
  // or whose life has run out, is not pending whatever its stored
  // status says — resolution is derived, never stored. A read the
  // caller may not make reads as unknown, not as none.
  let pendingConnectionAsks: {
    name: string; needKind: string; waitingFor: string; entry: string;
    requestedBy: string | null; integrationId: string | null; createdAt: string;
  }[] | null = null;
  const asksRead = await db
    .from("connection_asks")
    .select(
      "id, activity_space_id, name, name_key, preset_key, integration_id, need_kind, waiting_for, entry, requested_by, status, expires_at, created_at, updated_at",
    )
    .eq("activity_space_id", spaceId)
    .eq("status", "pending")
    .order("created_at", { ascending: false });
  if (!asksRead.error) {
    pendingConnectionAsks = liveConnectionAsks(
      (asksRead.data ?? []) as ConnectionAskRow[],
      rows.filter((r) => r.kind === "mcp" || r.kind === "http"),
    ).map(({ ask, kind }) => ({
      name: ask.name,
      needKind: kind,
      waitingFor: ask.waiting_for,
      entry: ask.entry,
      requestedBy: ask.requested_by,
      integrationId: ask.integration_id,
      createdAt: ask.created_at,
    }));
  }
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
      pendingConnectionAsks,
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

/** The service-role client the credential-request creators and the
 *  connection-ask writer take by design — built for those calls, the
 *  callerNotify.ts pattern. It moves ids and display data only; no
 *  secret passes through it, and the Vault is never touched here.
 *  Null when the server is not configured for it. The client library
 *  is imported lazily, the plan.ts pattern: a static value import
 *  would make this module unloadable in the node test graph that
 *  loads the catalog. */
async function credentialRequestClient(): Promise<SupabaseClient | null> {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return null;
  const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2");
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
  /** Whether the waiting ask was recorded in the Space (P-04). */
  askRecorded?: boolean;
}

async function proposeConnection(
  db: SupabaseClient,
  input: Record<string, unknown>,
  actor: BoardActor,
  ambientSpaceId: string | null,
  entry: string = "external",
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

  // The asks (P-04): every name the work still waits on leaves its
  // record in the Space — including the results that built nothing
  // (needsDraft, needsSetup, a failed row creation),
  // which are exactly the asks that used to leave no trace. A name
  // that converged to connected never reaches this loop (the early
  // return above), and a standing ask for it needs no touch: readers
  // derive it closed. Recording rides the same narrow service client
  // as the credential creators; a failure is reported on the result,
  // never swallowed, and never changes the proposal's own answer.
  const askEntry: ConnectionAskEntry = entry === "panel" || entry === "conversation" ? entry : "external";
  const askAdmin = await credentialRequestClient();
  for (const result of results) {
    if (!askAdmin) {
      result.askRecorded = false;
      continue;
    }
    const integrationId = result.integrationId ??
      rows.find((r) => rowAnswersName(r, foldConnectorName(result.name)))?.id ?? null;
    const recorded = await recordConnectionAsk(askAdmin, {
      spaceId,
      name: result.name,
      presetKey: result.preset ?? null,
      integrationId,
      needKind: result.need === "reauth" ? "reauth" : "missing",
      waitingFor,
      entry: askEntry,
      requestedBy: userId,
    });
    result.askRecorded = recorded != null;
  }

  return { ok: true, data: { spaceId, waitingFor, results }, meta: { rows: results.length } };
}

// ── connection drafts ─────────────────────────────────────────────────────

const DRAFT_LIST_COLUMNS =
  "id, name, kind, status, awaiting_question, failure_class, required_commands, dropped_commands, " +
  "materialized_integration_id, activated_integration_id, expires_at, created_at, updated_at";

interface DraftListRow {
  id: string;
  name: string;
  kind: string;
  status: string;
  awaiting_question: string | null;
  failure_class: string | null;
  required_commands: unknown;
  dropped_commands: unknown;
  materialized_integration_id: string | null;
  activated_integration_id: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

/** A draft as the tools show it: the state and what it waits on,
 *  never the test rounds' raw evidence (the review surface's). */
function draftSummary(row: DraftListRow) {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    status: row.status,
    awaitingQuestion: row.awaiting_question,
    failureClass: row.failure_class,
    requiredCommands: Array.isArray(row.required_commands) ? row.required_commands : [],
    droppedCommands: Array.isArray(row.dropped_commands) ? row.dropped_commands : [],
    materialized: row.materialized_integration_id != null,
    activated: row.activated_integration_id != null,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function listConnectionDrafts(
  db: SupabaseClient,
  input: Record<string, unknown>,
  ambientSpaceId: string | null,
): Promise<ToolResult> {
  const draftId = typeof input.draftId === "string" && input.draftId ? input.draftId : null;
  if (draftId) {
    const { data, error } = await db
      .from("integration_drafts")
      .select(DRAFT_LIST_COLUMNS)
      .eq("id", draftId)
      .maybeSingle();
    if (error) return { ok: false, error: error.message };
    if (!data) return { ok: false, error: "その下書きは見つかりません。" };
    return { ok: true, data: { draft: draftSummary(data as unknown as DraftListRow) }, meta: { rows: 1 } };
  }
  const spaceId = (typeof input.spaceId === "string" && input.spaceId) || ambientSpaceId || "";
  if (!spaceId) return { ok: false, error: "spaceId is required" };
  const { data, error } = await db
    .from("integration_drafts")
    .select(DRAFT_LIST_COLUMNS)
    .eq("activity_space_id", spaceId)
    .order("created_at", { ascending: false });
  if (error) return { ok: false, error: error.message };
  const rows = (data ?? []) as unknown as DraftListRow[];
  return { ok: true, data: { spaceId, drafts: rows.map(draftSummary) }, meta: { rows: rows.length } };
}

async function startConnectionDraft(
  db: SupabaseClient,
  input: Record<string, unknown>,
  actor: BoardActor,
  ambientSpaceId: string | null,
  entry: string,
): Promise<ToolResult> {
  const spaceId = (typeof input.spaceId === "string" && input.spaceId) || ambientSpaceId || "";
  if (!spaceId) return { ok: false, error: "spaceId is required" };
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 120) : "";
  if (!name) return { ok: false, error: "name is required" };
  const purpose = typeof input.purpose === "string" ? input.purpose.trim().slice(0, 1000) : "";
  if (!purpose) return { ok: false, error: "purpose is required" };
  const docsUrl = typeof input.docsUrl === "string" && input.docsUrl.trim() ? input.docsUrl.trim().slice(0, 1000) : null;
  const targetIntegrationId = typeof input.targetIntegrationId === "string" && input.targetIntegrationId
    ? input.targetIntegrationId
    : null;

  const userId = await callerUserId(db, actor);
  // The purpose is the work waiting on this connection: it fills
  // both slots of the request context, as the tool's one ask is
  // both what the connection is for and what waits on it.
  const result = await startIntegrationDraft(db, spaceId, userId, {
    name, purpose, docsUrl, entry, waitingFor: purpose, targetIntegrationId,
  });
  if (result.kind === "refused") {
    return { ok: true, data: { spaceId, status: "refused", name, reason: result.reason }, meta: { rows: 0 } };
  }
  if (result.kind === "existing") {
    return {
      ok: true,
      data: {
        spaceId, status: "alreadyOpen", name,
        draftId: result.draft.id, draftStatus: result.draft.status,
        note: "同じ名前の下書きが既に open です。新しい下書きは作りませんでした。",
      },
      meta: { rows: 1 },
    };
  }
  return {
    ok: true,
    data: {
      spaceId, status: "created", name,
      draftId: result.draft.id, draftStatus: result.draft.status,
      runId: result.runId, runStarted: result.runStarted,
      ...(result.note ? { note: result.note } : {}),
    },
    meta: { rows: 1 },
  };
}

/** Pure (CM-09). Searches built-in connector presets / directory by substring. */
export function searchConnectorDirectoryMatches(query: string): {
  id: string; name: string; kind: string; authType: string; description: string;
}[] {
  const q = (query ?? "").trim().toLowerCase();
  const matched = CONNECTOR_PRESETS.filter((p) => {
    if (!q) return true;
    const hay = `${p.id} ${p.name} ${p.description ?? ""} ${p.kind} ${p.auth}`.toLowerCase();
    return hay.includes(q);
  });
  return matched.slice(0, 20).map((p) => ({
    id: p.id,
    name: p.name,
    kind: p.kind,
    authType: p.auth,
    description: p.description ?? "",
  }));
}

export async function runConnectionTool(
  db: SupabaseClient,
  name: string,
  input: Record<string, unknown>,
  actor: BoardActor,
  ambientSpaceId: string | null,
  entry: string = "external",
): Promise<ToolResult> {
  switch (name) {
    case "listConnections":
      return await listConnections(db, input, ambientSpaceId);
    case "searchConnectorDirectory": {
      const q = typeof input.query === "string" ? input.query : "";
      const hits = searchConnectorDirectoryMatches(q);
      return { ok: true, data: { query: q, results: hits }, meta: { rows: hits.length } };
    }
    case "proposeConnection": {
      // CM-09: server-side re-lookup of registryId against presets so unverified
      // client endpoints are never trusted.
      const regId = typeof input.registryId === "string" ? input.registryId.trim() : "";
      let nextInput = input;
      if (regId) {
        const hit = connectorPresetById(regId);
        if (hit) {
          const existingNames = Array.isArray(input.names) ? input.names.filter((x): x is string => typeof x === "string") : [];
          if (!existingNames.some((n) => foldConnectorName(n) === foldConnectorName(hit.name))) {
            nextInput = { ...input, names: [hit.name, ...existingNames].slice(0, 5) };
          }
        }
      }
      return await proposeConnection(db, nextInput, actor, ambientSpaceId, entry);
    }
    case "listConnectionDrafts":
      return await listConnectionDrafts(db, input, ambientSpaceId);
    case "startConnectionDraft":
      return await startConnectionDraft(db, input, actor, ambientSpaceId, entry);
    default:
      return { ok: false, error: `Unknown tool: ${name}` };
  }
}
