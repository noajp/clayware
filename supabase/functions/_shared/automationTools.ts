import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { errorMessage, type ToolDef, type ToolResult } from "./boardTools.ts";
import { describeCron, nextCronRun, parseCron } from "./cron.ts";
import { parseDefinition } from "./definition.ts";
import { connectorMatches, rowNeedsReauth } from "./connectorNeeds.ts";

// Scheduling work: the Space's schedule automations, made and changed the
// way the Automation screen makes them, under the same RLS — a member makes
// one as its owner (the runs act with the owner's authority), the owner or a
// Space owner changes it. A schedule fires on its 5-field cron in its time
// zone (the every-minute tick, automations/index.ts): it makes an Element in
// its Object and runs it, following its harness, or — without one — the
// steps written on the automation itself. A chat may also make one that a
// webhook starts (onWebhook) — the way it would watch for an outside event —
// but never its token: the automation is made without one, so the URL
// answers 404 until a person issues the token on the Automation screen,
// where it is shown once. The token never passes through the model.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The tightest schedule a chat may set. */
export const MIN_INTERVAL_MS = 15 * 60 * 1000;
const COLUMNS = "id, name, enabled, kind, cron, timezone, definition_id, object_id, run_once, target_element_id, created_from_run_id, next_run_at, last_fired_at, last_status, last_error";

export const MAX_RUN_ONCE_HORIZON_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * Pure. Validates a one-shot `runAt` ISO timestamp (future, within 1 year) and
 * converts it into a 5-field cron expression (`min hour day month *`) in `timezone` (D11).
 */
export function cronFromRunAt(
  runAt: unknown,
  timezone: string,
  now = new Date(),
): { cron: string; target: Date; reads: string } | { error: string } {
  if (typeof runAt !== "string" || !runAt.trim()) return { error: "runAt は ISO 8601 の日時で渡してください（例: 2026-12-10T09:00:00+09:00）" };
  const ms = Date.parse(runAt.trim());
  if (!Number.isFinite(ms)) return { error: `runAt の日時を読めません: ${runAt}` };
  if (ms <= now.getTime() + 30_000) return { error: "runAt には現在より未来の日時を指定してください" };
  if (ms > now.getTime() + MAX_RUN_ONCE_HORIZON_MS) return { error: "一回きりの予定（runAt）は 1 年以内の日時のみ指定できます" };
  const target = new Date(ms);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hour12: false,
  }).formatToParts(target);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const minute = get("minute");
  const hour = get("hour") % 24;
  const day = get("day");
  const month = get("month");
  const cron = `${minute} ${hour} ${day} ${month} *`;
  return { cron, target, reads: `一回きり（${month}/${day} ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}）` };
}

export const AUTOMATION_READ_TOOLS: ToolDef[] = [
  {
    name: "listAutomations",
    description: "Space の自動化（予定の時刻や外部の受信で、ハーネスや手順を自動で始めるもの）の一覧。名前・種類・cron・時間帯・有効か・次の実行・前回の結果を返す。",
    input_schema: {
      type: "object",
      properties: { spaceId: { type: "string", description: "Space の UUID" } },
      required: ["spaceId"],
      additionalProperties: false,
    },
  },
];

export const AUTOMATION_WRITE_TOOLS: ToolDef[] = [
  {
    name: "scheduleWork",
    description: "決まった時刻に繰り返し行う仕事（cron）、一回きりの予定（runAt、1 年以内の未来の ISO 日時）、または外部のサービスから届いたときに始める仕事（onWebhook: true）を予定する。その時刻になる（または外から届く）と Object に Element を作って AI が実行する（elementId を渡すと新しく作らずその Element を実行する。onWebhook では使えない）。外から届いた内容は、作られる Element の入力になる。onWebhook で作った自動化は、受信用の URL を返すが、トークンは渡さない：人が Automation 画面で「トークンを発行」を押すまで受信しないので、そのことと URL を必ず人に伝える。実行は予定した人の権限で動く。何をするかは、ハーネス（definitionId）か手順（steps）で渡す。手順だけのときに connectors に連携の名前を並べると、実行はその連携だけに絞られる。cron は 5 項目（分 時 日 月 曜日）。断られたとき、頼まれた時刻や間隔を自分で変えて作り直さず、人に聞く。答えに connectorWarnings があれば、必ずそのまま人に伝える。",
    input_schema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "Space の UUID" },
        name: { type: "string", description: "自動化の名前（例: 週次の売上報告）" },
        objectId: { type: "string", description: "起動のたびに Element を作る Object の UUID" },
        cron: { type: "string", description: "繰り返しの 5 項目 cron（例: \"0 9 * * 1\"）。runAt を使う場合は省略可" },
        runAt: { type: "string", description: "一回きりの実行日時（ISO 8601、今から 1 年以内の未来。指定すると 1 回実行して自動停止する）" },
        onWebhook: { type: "boolean", description: "true にすると、時刻ではなく外部のサービスが受信用の URL に POST したときに始める（cron・runAt・elementId とは併用しない）" },
        elementId: { type: "string", description: "既存の Element をそのまま実行したい場合の Element UUID（任意。指定時は新規 Element を作らない）" },
        timezone: { type: "string", description: "IANA の時間帯（既定 Asia/Tokyo）" },
        definitionId: { type: "string", description: "従うハーネスの UUID（listHarnesses / createHarness）" },
        steps: { type: "string", description: "ハーネスを使わないときの手順（Markdown の箇条書き）" },
        connectors: { type: "array", items: { type: "string" }, description: "手順で使う連携の名前。並べると実行はこの連携だけに絞られる（例: [\"Gmail\"]）" },
      },
      required: ["spaceId", "name", "objectId"],
      additionalProperties: false,
    },
    examples: [
      {
        spaceId: "00000000-0000-0000-0000-000000000001",
        name: "週次の売上報告",
        objectId: "00000000-0000-0000-0000-000000000002",
        cron: "0 9 * * 1",
        timezone: "Asia/Tokyo",
        steps: "- 先週の売上を集計する\n- 結果を報告する",
      },
    ],
  },
  {
    name: "updateAutomation",
    description: "自動化を止める・再開する（enabled）、時刻（cron・timezone）や名前を変える。止めるのは削除ではなく、記録は残る。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "自動化の UUID（listAutomations）" },
        enabled: { type: "boolean", description: "有効なら true、一時停止なら false" },
        cron: { type: "string", description: "実行スケジュールの cron 式（5 項目）" },
        timezone: { type: "string", description: "IANA の時間帯（例: Asia/Tokyo）" },
        name: { type: "string", description: "新しい自動化の表示名" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "runAutomationNow",
    description: "予定した自動化を今すぐ 1 回試しに実行する（持ち主だけ・1 回の発言につき 1 回まで）。実行結果（eventId / runId / elementId）を返す。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "実行する自動化の UUID（listAutomations）" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
];

export const AUTOMATION_TOOL_NAMES = new Set([...AUTOMATION_READ_TOOLS, ...AUTOMATION_WRITE_TOOLS].map((t) => t.name));

/** Pure. A time zone the runtime knows, or null. */
export function validTimeZone(raw: unknown): string | null {
  const tz = typeof raw === "string" && raw.trim() ? raw.trim() : "Asia/Tokyo";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

/** Pure. The automation's own workflow when it has no harness: its steps
 *  under 手順, and the connectors it may use under 使うコネクタ — the
 *  sections the engine reads (definition.ts). */
export function workflowOf(steps: string, connectors: string[]): string {
  const parts = [`## 手順\n${steps.trim()}`];
  const names = connectors.map((c) => c.trim()).filter(Boolean);
  if (names.length) parts.push(`## 使うコネクタ\n${names.map((n) => `- ${n}`).join("\n")}`);
  return parts.join("\n\n");
}

/** The connection codes a person fixes by connecting again. */
const RECONNECT_CODES = new Set(["auth_failed", "oauth_expired", "oauth_required", "oauth_scope_missing"]);

export interface ConnectorRow { name: string; preset?: string | null; enabled?: boolean | null; auth_type?: string | null; secret_id?: string | null; last_test?: { ok?: boolean; code?: string } | null }

/**
 * Pure. What stands between a schedule and the connectors its work names,
 * as the Space's connections stand now: a name no connection answers to
 * (connectorMatches — the run would get no such connector), a connection
 * turned off, or one whose last check failed (a sign-in that expired
 * fails every firing until someone connects again). The schedule is still
 * made — the person can fix the connection before it fires — but they
 * are told now, not by a failed run next week.
 */
export function connectorWarnings(names: readonly string[], rows: readonly ConnectorRow[]): string[] {
  const out: string[] = [];
  for (const name of [...new Set(names.map((n) => n.trim()).filter(Boolean))]) {
    const matched = rows.filter((r) => connectorMatches(r, [name]));
    if (!matched.length) { out.push(`「${name}」はこの Space に接続されていません。接続するまで、実行はこの連携を使えません。`); continue; }
    if (matched.every((r) => r.enabled === false)) { out.push(`「${name}」の接続は無効になっています。有効にするまで、実行はこの連携を使えません。`); continue; }
    const live = matched.filter((r) => r.enabled !== false);
    if (live.every((r) => rowNeedsReauth(r))) {
      const code = live[0].last_test?.code ?? (live[0].auth_type === "oauth" && live[0].secret_id === null ? "oauth_required" : "");
      out.push(RECONNECT_CODES.has(code)
        ? `「${name}」のサインインが切れています（${code}）。最初の実行までに、設定の連携から接続し直してもらう必要があります。`
        : `「${name}」の接続の確認が失敗しています（${code || "理由不明"}）。最初の実行までに、設定の連携で接続を確かめてもらう必要があります。`);
    }
  }
  return out;
}

/** Pure. A schedule's cron, checked; with when it next runs and how it reads. */
export function checkedSchedule(cron: unknown, timezone: string, now: Date): { cron: string; next: Date; reads: string } | { error: string } {
  const expr = typeof cron === "string" ? cron.trim().replace(/\s+/g, " ") : "";
  if (!expr) return { error: "cron を渡してください（例: 毎週月曜 9:00 は \"0 9 * * 1\"）" };
  try {
    parseCron(expr);
  } catch (e) {
    return { error: `cron を読めません: ${errorMessage(e)}` };
  }
  const next = nextCronRun(expr, now, timezone);
  if (!next) return { error: "この cron では次の実行時刻がありません" };
  // A schedule a chat sets runs at most every 15 minutes: each firing is a
  // run that spends. A tighter one is set on the Automation screen.
  // Every firing over the coming week, so "0,50 * * * *" read at 9:55 is
  // seen as the 10-minute schedule it is, not one 50-minute gap.
  let prev = next, tightest = Infinity;
  for (let i = 0; i < 2000; i++) {
    const after = nextCronRun(expr, prev, timezone);
    if (!after || after.getTime() - next.getTime() > 7 * 86_400_000) break;
    tightest = Math.min(tightest, after.getTime() - prev.getTime());
    prev = after;
  }
  if (tightest < MIN_INTERVAL_MS) {
    return { error: "チャットから予定できるのは 15 分おき以上です（もっと細かい予定は Automation 画面で作れます）。頼まれた間隔を勝手に変えて作らず、15 分おき以上にするか Automation 画面で作るかを人に聞いてください" };
  }
  return { cron: expr, next, reads: describeCron(expr) };
}

/** Pure. Returns a warning string when a Space has no active in-Clayware AI Worker
 *  capable of running scheduled automations (UND-06). */
export function aiWorkerWarning(
  workers: readonly { type?: string | null; status?: string | null; ai_config?: unknown }[],
): string | null {
  const hasWorker = workers.some(
    (w) => w.type === "ai_agent" && w.status === "active"
      && (w.ai_config as Record<string, unknown> | null)?.runner !== "claude-code",
  );
  return hasWorker
    ? null
    : "この Space には Clayware 内で動く有効な AI Worker がいないため、時刻が来ても実行が失敗します。設定のチームで AI Worker を追加してください。";
}

export interface AutomationEventSummary {
  id: string;
  automation_id: string;
  source: string;
  status: string;
  element_id: string | null;
  run_id: string | null;
  error: string | null;
  created_at: string;
}

/** Pure. Groups up to `limitPerAutomation` most recent events per automation id (UND-06). */
export function groupRecentAutomationEvents(
  events: readonly AutomationEventSummary[],
  limitPerAutomation = 3,
): Map<string, Omit<AutomationEventSummary, "automation_id">[]> {
  const out = new Map<string, Omit<AutomationEventSummary, "automation_id">[]>();
  const sorted = [...events].sort((a, b) => b.created_at.localeCompare(a.created_at));
  for (const ev of sorted) {
    const list = out.get(ev.automation_id) ?? [];
    if (list.length >= limitPerAutomation) continue;
    list.push({
      id: ev.id,
      source: ev.source,
      status: ev.status,
      element_id: ev.element_id,
      run_id: ev.run_id,
      error: ev.error,
      created_at: ev.created_at,
    });
    out.set(ev.automation_id, list);
  }
  return out;
}

/** What starts the work: a schedule (cron), one time (runAt), or a webhook. */
export type ScheduledTrigger =
  | { kind: "schedule"; cron: string; next: Date; reads: string; runOnce: boolean }
  | { kind: "webhook"; reads: string };

/** Pure. Reads scheduleWork's cron / runAt / onWebhook into one trigger, or
 *  says which combination it refuses. */
export function triggerOf(input: Record<string, unknown>, timezone: string, now: Date): ScheduledTrigger | { error: string } {
  const given = (v: unknown) => v !== undefined && v !== null && String(v).trim() !== "";
  if (input.onWebhook === true) {
    if (given(input.cron) || given(input.runAt)) return { error: "onWebhook と cron・runAt は一緒に使えません。外から届いたときに始めるか、時刻で始めるかのどちらかにしてください" };
    if (given(input.elementId)) return { error: "onWebhook では elementId は使えません。届くたびに、その内容を入力にした新しい Element を作ります" };
    return { kind: "webhook", reads: "外部のサービスから届いたとき" };
  }
  if (given(input.runAt)) {
    const oneShot = cronFromRunAt(input.runAt, timezone, now);
    if ("error" in oneShot) return oneShot;
    return { kind: "schedule", cron: oneShot.cron, next: oneShot.target, reads: oneShot.reads, runOnce: true };
  }
  const schedule = checkedSchedule(input.cron, timezone, now);
  if ("error" in schedule) return schedule;
  return { kind: "schedule", cron: schedule.cron, next: schedule.next, reads: schedule.reads, runOnce: false };
}

/** Where an outside service posts to start a webhook automation (the
 *  automations function's ?hook=). Not a secret: it answers nothing without
 *  the token, which only a person issues. */
export function webhookUrlOf(supabaseUrl: string, id: string): string {
  return `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/automations?hook=${id}`;
}

const localTime = (d: Date, tz: string) =>
  new Intl.DateTimeFormat("ja-JP", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit" }).format(d);

export async function runAutomationTool(
  db: SupabaseClient,
  name: string,
  input: Record<string, unknown>,
  userId: string,
  createdFromRunId?: string | null,
): Promise<ToolResult> {
  try {
    if (name === "listAutomations") {
      const spaceId = String(input.spaceId ?? "");
      if (!UUID.test(spaceId)) return { ok: false, error: "spaceId は UUID で渡してください" };
      const { data, error } = await db.from("automations").select(COLUMNS).eq("activity_space_id", spaceId).order("created_at");
      if (error) throw error;
      const list = (data ?? []) as { id: string; cron: string | null; timezone: string; next_run_at: string | null }[];
      const ids = list.map((a) => a.id);
      let recentByAuto = new Map<string, Omit<AutomationEventSummary, "automation_id">[]>();
      if (ids.length) {
        try {
          const { data: evRows } = await db
            .from("automation_events")
            .select("id, automation_id, source, status, element_id, run_id, error, created_at")
            .in("automation_id", ids)
            .order("created_at", { ascending: false })
            .limit(Math.min(ids.length * 5, 100));
          recentByAuto = groupRecentAutomationEvents((evRows ?? []) as AutomationEventSummary[], 3);
        } catch { /* best-effort recent events */ }
      }
      const rows = list.map((a) => ({
        ...a,
        ...(a.cron ? { reads: (() => { try { return describeCron(a.cron); } catch { return null; } })() } : {}),
        ...(a.next_run_at ? { nextRunLocal: localTime(new Date(a.next_run_at), a.timezone) } : {}),
        recentEvents: recentByAuto.get(a.id) ?? [],
      }));
      return { ok: true, data: rows, meta: { rows: rows.length } };
    }

    if (name === "scheduleWork") {
      const spaceId = String(input.spaceId ?? "");
      const objectId = String(input.objectId ?? "");
      if (!UUID.test(spaceId) || !UUID.test(objectId)) return { ok: false, error: "spaceId と objectId は UUID で渡してください" };
      const label = typeof input.name === "string" ? input.name.trim().slice(0, 120) : "";
      if (!label) return { ok: false, error: "name を渡してください" };
      const timezone = validTimeZone(input.timezone);
      if (!timezone) return { ok: false, error: `timezone を読めません: ${String(input.timezone)}（例: Asia/Tokyo）` };

      // D11: one-shot `runAt` (ISO timestamp within 1 year), recurring 5-field
      // `cron`, or a webhook that an outside service calls.
      const now = new Date();
      const trigger = triggerOf(input, timezone, now);
      if ("error" in trigger) return { ok: false, error: trigger.error };

      // Where its work lands: an Object of this Space, as the person sees it.
      const { data: obj } = await db.from("objects").select("id, activity_space_id").eq("id", objectId).maybeSingle();
      if (!obj || (obj as { activity_space_id?: string | null }).activity_space_id !== spaceId) return { ok: false, error: "objectId はこの Space の Object にしてください" };

      // D11: optional target_element_id (fire runs that existing Element directly instead of creating a new one).
      const targetElementId = typeof input.elementId === "string" && input.elementId.trim() ? input.elementId.trim() : null;
      if (targetElementId) {
        if (!UUID.test(targetElementId)) return { ok: false, error: "elementId は UUID で渡してください" };
        // elements has no Space column: the Space is the home Object's.
        const { data: el } = await db.from("elements").select("id, home:objects!elements_object_id_fkey(activity_space_id)").eq("id", targetElementId).maybeSingle();
        if (!el || (el as { home?: { activity_space_id?: string | null } | null }).home?.activity_space_id !== spaceId) {
          return { ok: false, error: "elementId はこの Space の Element にしてください" };
        }
      }

      const definitionId = typeof input.definitionId === "string" && input.definitionId.trim() ? input.definitionId.trim() : null;
      const steps = typeof input.steps === "string" ? input.steps.trim() : "";
      const connectors = Array.isArray(input.connectors) ? input.connectors.map((c) => String(c ?? "")) : [];
      if (!definitionId && !steps && !targetElementId) return { ok: false, error: "definitionId（従うハーネス）か steps（手順）または elementId を渡してください" };
      // The connectors a firing will use: the harness's, as the tick reads
      // them (automations/index.ts), or those named with the steps.
      let harnessConnectors: string[] = [];
      if (definitionId) {
        if (!UUID.test(definitionId)) return { ok: false, error: "definitionId は UUID で渡してください" };
        // A harness of this Space: another company's Space's harness is not
        // carried into this one (spaceScope.ts).
        const { data: def } = await db.from("definitions").select("id, name, enabled, body").eq("id", definitionId).eq("activity_space_id", spaceId).maybeSingle();
        if (!def) return { ok: false, error: "そのハーネスがこの Space に見つからないか、見る権限がありません" };
        if ((def as { enabled?: boolean }).enabled === false) return { ok: false, error: `ハーネス「${(def as { name: string }).name}」は無効化されています` };
        harnessConnectors = parseDefinition((def as { body?: string | null }).body ?? "").connectors;
      }

      const { data, error } = await db.from("automations").insert({
        activity_space_id: spaceId, name: label, enabled: true, kind: trigger.kind,
        cron: trigger.kind === "schedule" ? trigger.cron : null, timezone, object_id: objectId, definition_id: definitionId,
        workflow: steps ? workflowOf(steps, connectors) : "", owner_id: userId,
        // A webhook is made without a token (token_hash stays null): it
        // receives nothing until a person issues one on the screen.
        next_run_at: trigger.kind === "schedule" ? trigger.next.toISOString() : null,
        run_once: trigger.kind === "schedule" && trigger.runOnce,
        ...(targetElementId ? { target_element_id: targetElementId } : {}),
        ...(createdFromRunId && UUID.test(createdFromRunId) ? { created_from_run_id: createdFromRunId } : {}),
      }).select(COLUMNS).single();
      if (error) throw error;
      // Read back the way a firing reads them (definition.ts), so a name
      // with a note on it — "Gmail（読み取り）" — is checked as "Gmail".
      const named = definitionId ? harnessConnectors : parseDefinition(workflowOf(steps, connectors)).connectors;
      let warnings: string[] = [];
      if (named.length) {
        const { data: rows } = await db.from("integrations").select("name, preset, enabled, auth_type, secret_id, last_test").eq("activity_space_id", spaceId);
        warnings = connectorWarnings(named, (rows ?? []) as ConnectorRow[]);
      }
      // UND-06: warn when the Space lacks an active in-Clayware AI Worker.
      let workerWarn: string | null = null;
      try {
        const { data: workerRows } = await db
          .from("workers")
          .select("type, status, ai_config")
          .eq("activity_space_id", spaceId)
          .eq("type", "ai_agent")
          .eq("status", "active");
        if (Array.isArray(workerRows)) {
          workerWarn = aiWorkerWarning(workerRows as { type?: string | null; status?: string | null; ai_config?: unknown }[]);
        }
      } catch { /* best-effort worker check */ }
      return {
        ok: true,
        data: {
          ...data, reads: trigger.reads, runsAs: "予定した人の権限",
          ...(trigger.kind === "schedule" ? { nextRunLocal: localTime(trigger.next, timezone) } : {}),
          ...(trigger.kind === "schedule" && trigger.runOnce ? { runOnce: true } : {}),
          ...(trigger.kind === "webhook" ? {
            webhook: {
              url: webhookUrlOf(Deno.env.get("SUPABASE_URL") ?? "", (data as { id: string }).id),
              token: "未発行。人が Automation 画面でこの自動化を開き「トークンを発行」を押すと一度だけ表示される。AI には渡らない",
              howToSend: "外部のサービスから、この URL に JSON を POST し、トークンを x-clayware-token ヘッダに入れる。本文が作られる Element の入力になる",
            },
          } : {}),
          ...(warnings.length ? { connectorWarnings: warnings } : {}),
          ...(workerWarn ? { workerWarning: workerWarn } : {}),
        },
      };
    }

    if (name === "runAutomationNow") {
      const id = String(input.id ?? "");
      if (!UUID.test(id)) return { ok: false, error: "id は UUID で渡してください" };
      const { data: current, error: readError } = await db.from("automations").select("id, name, owner_id").eq("id", id).maybeSingle();
      if (readError) throw readError;
      if (!current) return { ok: false, error: "その自動化が見つからないか、見る権限がありません" };
      if ((current as { owner_id?: string | null }).owner_id !== userId) {
        return { ok: false, error: "今すぐ実行できるのは、その自動化を作った本人だけです" };
      }
      return { ok: false, error: "この入口からは自動化の即時実行を起動できません（Agent のチャットまたは Automations 画面から実行してください）" };
    }

    if (name === "updateAutomation") {
      const id = String(input.id ?? "");
      if (!UUID.test(id)) return { ok: false, error: "id は UUID で渡してください" };
      const { data: current, error: readError } = await db.from("automations").select(COLUMNS).eq("id", id).maybeSingle();
      if (readError) throw readError;
      if (!current) return { ok: false, error: "その自動化が見つからないか、見る権限がありません" };
      const cur = current as { kind: string; cron: string | null; timezone: string; enabled: boolean };
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (typeof input.name === "string" && input.name.trim()) patch.name = input.name.trim().slice(0, 120);
      if (typeof input.enabled === "boolean") patch.enabled = input.enabled;
      const timezone = input.timezone !== undefined ? validTimeZone(input.timezone) : cur.timezone;
      if (!timezone) return { ok: false, error: `timezone を読めません: ${String(input.timezone)}` };
      if (input.timezone !== undefined) patch.timezone = timezone;
      let reads: string | null = null;
      const enabled = typeof input.enabled === "boolean" ? input.enabled : cur.enabled;
      if (cur.kind === "schedule" && (input.cron !== undefined || input.timezone !== undefined || patch.enabled === true)) {
        const schedule = checkedSchedule(input.cron ?? cur.cron, timezone, new Date());
        if ("error" in schedule) return { ok: false, error: schedule.error };
        patch.cron = schedule.cron;
        if (enabled) patch.next_run_at = schedule.next.toISOString();
        reads = schedule.reads;
      } else if (input.cron !== undefined) {
        return { ok: false, error: "時刻を持つのは予定（schedule）の自動化だけです" };
      }
      const { data, error } = await db.from("automations").update(patch).eq("id", id).select(COLUMNS).maybeSingle();
      if (error) throw error;
      if (!data) return { ok: false, error: "この自動化を変えられるのは、作った人か Space の owner です" };
      const row = data as { next_run_at: string | null; timezone: string };
      return { ok: true, data: { ...row, ...(reads ? { reads } : {}), ...(row.next_run_at ? { nextRunLocal: localTime(new Date(row.next_run_at), row.timezone) } : {}) } };
    }

    return { ok: false, error: `Unknown tool: ${name}` };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
