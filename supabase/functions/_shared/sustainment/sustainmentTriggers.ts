import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { errorMessage, type BoardActor, type ToolDef, type ToolResult } from "../activity/boardTools.ts";
import { nextCronRun } from "../cron.ts";
import { toBase64 } from "../fileTools.ts";
import { GOOGLE_GMAIL_ENDPOINT } from "../googleOAuth.ts";
import { isAuthFailure, isSafeEndpoint, resolveCredential, resolvesToPublic, type IntegrationRow } from "../integrationClient.ts";
import { readDefinition, type IntakeDef, type IntakeTrigger } from "./sustainmentDefinition.ts";
import { runLedgerTool } from "./sustainmentLedger.ts";
import { MAX_FILE_BYTES, MAX_TEXT_CHARS, fileKind, fromBase64, runReadingTool, sha256Hex, type FileKind, type ReadingDeps } from "./sustainmentReading.ts";

// What starts a Sustainment intake without anyone sending it in (PRODUCT.md
// §9.2, §9.4). The definition gives an intake a trigger (`intakes[].trigger`):
//   mail      the Space's connected Gmail is searched every few minutes for
//             mail from the sender / with the subject words; each new mail's
//             attachments (or its text) go through the intake as files;
//   webhook   an outside system posts to the intake's own address with the
//             token issued for it (issueSustainmentIntakeToken);
//   schedule  at the cron's times, a file is fetched from an https address.
// What arrived is handed to the same entries a person uses —
// ingestSustainmentFile (a file intake) or ingestSustainmentRecords (rows) —
// as the person who published the function or issued the token, so RLS,
// the Space's AI budget and the ledger's checks apply unchanged.
//
// sustainment_intake_seen keeps what each trigger handled, so the same mail
// is taken in once and a failure is not paid for again every few minutes.
// A failure goes to that person's Inbox, once per new reason.
//
// It is not an automation: those start an Element's AI run, and a
// Sustainment's intake never makes an Element (§9.2). The automations tick
// only drives it, as it drives the other every-minute work.

/** Minutes between a mail trigger's looks when the definition does not say. */
export const DEFAULT_MAIL_EVERY = 15;
/** Mails read in one look; the rest wait for the next tick. */
export const MAILS_PER_LOOK = 5;
/** Gmail's page of ids, and how many pages one look reads. */
export const LIST_PAGE = 100;
export const MAX_LIST_PAGES = 5;
/** Triggers looked at in one tick. */
export const TRIGGERS_PER_TICK = 10;
/** Files (attachments, mail texts, fetched files) read in one tick: each is a model call. */
export const FILES_PER_TICK = 4;
/** Calls one webhook takes in a minute. */
export const WEBHOOK_PER_MINUTE = 20;
/** How long the same webhook body that failed is answered with its failure instead of read again. */
export const RETRY_FAILED_MS = 60 * 60_000;
/** How far back a look reaches before its cursor, so a mail Gmail files late is not missed. */
export const LOOK_BACK_SECONDS = 3600;
const FETCH_TIMEOUT_MS = 30_000;
const MAX_WEBHOOK_BYTES = Math.ceil(MAX_FILE_BYTES / 3) * 4 + 200_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A trigger's row, as the tick reads it. */
export interface TriggerRow {
  id: string;
  activity_space_id: string;
  function_id: string;
  intake_key: string;
  kind: "mail" | "webhook" | "schedule";
  config: unknown;
  owner_id: string | null;
  enabled: boolean;
  token_hash?: string | null;
  next_at: string | null;
  cursor_at: string;
  last_error: string | null;
}
const TRIGGER_COLUMNS = "id, activity_space_id, function_id, intake_key, kind, config, owner_id, enabled, next_at, cursor_at, last_error";

// ── Pure ────────────────────────────────────────────────────────────────────

/** Pure. The trigger as the definition reads it (the row keeps it as written). */
export function triggerOf(config: unknown): IntakeTrigger | null {
  const def = readDefinition({ intakes: [{ key: "t", type: "t", columns: {}, trigger: config }] });
  return def.intakes[0]?.trigger ?? null;
}

/** Pure. The Gmail search for a mail trigger, from `afterSec` (epoch seconds). */
export function mailQuery(t: IntakeTrigger, afterSec: number): string {
  const parts: string[] = [];
  // Only the characters an address or a word needs; Gmail's operators stay ours.
  const clean = (s: string) => s.replace(/[^\p{L}\p{N}@._+\- ]/gu, " ").replace(/\s+/g, " ").trim();
  if (t.from) parts.push(`from:${clean(t.from).replace(/ /g, "")}`);
  if (t.subject && clean(t.subject)) parts.push(`subject:(${clean(t.subject)})`);
  if (t.attachment === "pdf") parts.push("has:attachment filename:pdf");
  else if (t.attachment && t.attachment !== "body") parts.push("has:attachment");
  parts.push(`after:${Math.max(0, Math.floor(afterSec))}`);
  return parts.join(" ");
}

/** A part of a mail the tick can hand over. */
export interface MailFile {
  name: string;
  mime: string;
  kind: FileKind;
  size: number;
  /** Gmail's id for an attachment fetched on its own. */
  attachmentId?: string;
  /** base64url data carried in the message itself (a small attachment). */
  data?: string;
  /** A picture shown inside the mail rather than attached to it. */
  inline?: boolean;
}

export interface MailView {
  id: string;
  subject: string;
  from: string;
  files: MailFile[];
  /** The mail's text (its plain text, or the words of its HTML), when it has one. */
  text: string | null;
}

interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: { name?: string; value?: string }[];
  body?: { attachmentId?: string; size?: number; data?: string };
  parts?: GmailPart[];
}

/** Pure. base64url (Gmail's) as standard base64. */
export function base64FromUrl(raw: string): string {
  const s = raw.replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
  return s + "=".repeat((4 - (s.length % 4)) % 4);
}

/** Pure. A Gmail message resource (format=full) as its subject, sender, files and text. */
export function mailView(message: { id?: string; payload?: GmailPart }): MailView {
  const header = (name: string) => message.payload?.headers?.find((h) => h.name?.toLowerCase() === name)?.value ?? "";
  const files: MailFile[] = [];
  let text: string | null = null;
  let html: string | null = null;
  const decode = (data: string) => {
    const bytes = fromBase64(base64FromUrl(data));
    return bytes ? new TextDecoder("utf-8").decode(bytes) : null;
  };
  const walk = (p: GmailPart | undefined) => {
    if (!p) return;
    const mime = (p.mimeType ?? "").toLowerCase();
    const partHeader = (name: string) => p.headers?.find((h) => h.name?.toLowerCase() === name)?.value ?? "";
    // A picture shown inside the mail (a logo, a signature) is part of the
    // mail's look, not a document that arrived. Only pictures: some mail
    // programs send a PDF as "inline" too, and it is still the document.
    const inline = mime.startsWith("image/") && (/^\s*inline/i.test(partHeader("content-disposition")) || !!partHeader("content-id"));
    if (p.filename) {
      const kind = fileKind(mime, p.filename);
      if (kind) files.push({ name: p.filename.slice(0, 200), mime, kind, size: Number(p.body?.size ?? 0), attachmentId: p.body?.attachmentId, data: p.body?.data, ...(inline ? { inline } : {}) });
    } else if (mime === "text/plain" && text === null && p.body?.data) {
      text = decode(p.body.data);
    } else if (mime === "text/html" && html === null && p.body?.data) {
      html = decode(p.body.data);
    }
    for (const c of p.parts ?? []) walk(c);
  };
  walk(message.payload);
  // A mail sent only as HTML is read as its words.
  const body = text ?? (html === null ? null : htmlText(html));
  return { id: message.id ?? "", subject: header("subject").slice(0, 300), from: header("from").slice(0, 300), files, text: body === null ? null : body.slice(0, MAX_TEXT_CHARS) };
}

/** Pure. The words of an HTML mail: no tags, scripts or styles, one line per block. */
export function htmlText(html: string): string {
  const named: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };
  return html
    .replace(/<(script|style|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6]|table)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ";
      }
      return named[e.toLowerCase()] ?? m;
    })
    .split("\n").map((l) => l.replace(/[ \t\f\v]+/g, " ").trim()).filter(Boolean).join("\n");
}

/** Pure. What of a mail goes through the intake: the attachments the trigger
 *  reads, or the mail's text. Empty when the mail has nothing it reads. */
export function mailPicks(view: MailView, t: IntakeTrigger): { files: MailFile[]; text: string | null } {
  const want = t.attachment;
  if (want === "body") return { files: [], text: view.text?.trim() ? view.text : null };
  // A picture shown inside the mail is read only by an intake that reads
  // pictures (a photo of a receipt pasted into the mail); otherwise it is a
  // logo or a signature.
  const files = want === undefined || want === "any" ? view.files.filter((f) => !f.inline) : view.files.filter((f) => f.kind === want);
  if (files.length) return { files, text: null };
  // With no part named, a mail with nothing attached is read as its text.
  return { files: [], text: want === undefined && view.text?.trim() ? view.text : null };
}

/** Pure. The next time a trigger is looked at after `now`. */
export function nextLook(row: Pick<TriggerRow, "kind" | "config">, now: Date): Date | null {
  const t = triggerOf(row.config);
  if (!t) return null;
  if (row.kind === "mail") {
    // The definition's check holds `every` to 5–1440 minutes.
    const every = Number.isInteger(t.every) && t.every! >= 5 && t.every! <= 1440 ? t.every! : DEFAULT_MAIL_EVERY;
    return new Date(now.getTime() + every * 60_000);
  }
  if (row.kind === "schedule" && t.cron) {
    try { return nextCronRun(t.cron, now, t.timezone ?? "UTC"); } catch { return null; }
  }
  return null;
}

/**
 * Pure. A webhook's body as the input of the intake's entry: rows (CSV or a
 * JSON array of objects) for a rows intake, a file or a text for a file
 * intake. Returns the input, or why the body cannot be taken in.
 */
export function webhookInput(
  intake: Pick<IntakeDef, "reads">, contentType: string, body: Uint8Array, fileName: string | null,
): { tool: "ingestSustainmentFile" | "ingestSustainmentRecords"; input: Record<string, unknown> } | string {
  const type = contentType.toLowerCase().split(";")[0].trim();
  const readsFile = intake.reads === "file";
  const tool = readsFile ? "ingestSustainmentFile" as const : "ingestSustainmentRecords" as const;
  if (!body.length) return "本文が空です";
  if (type === "application/json") {
    let parsed: unknown;
    try { parsed = JSON.parse(new TextDecoder("utf-8").decode(body)); } catch { return "JSON として読めません"; }
    if (!readsFile && Array.isArray(parsed)) return { tool, input: { rows: parsed } };
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "JSON はオブジェクトで送ってください";
    const obj = parsed as Record<string, unknown>;
    const allowed = readsFile ? ["base64", "text", "name", "mimeType", "note"] : ["csv", "rows", "note"];
    const extra = Object.keys(obj).filter((k) => !allowed.includes(k));
    if (extra.length) return `この取り込み口では ${extra.join(", ")} は受け付けません（使えるもの: ${allowed.join(", ")}）`;
    return { tool, input: obj };
  }
  if (!readsFile) {
    if (type === "text/csv" || type === "text/plain") return { tool, input: { csv: new TextDecoder("utf-8").decode(body) } };
    return "列を読む取り込み口には、CSV（text/csv）か JSON の行を送ってください";
  }
  const name = (fileName ?? "").trim().slice(0, 200) || (type === "application/pdf" ? "webhook.pdf" : type.startsWith("text/") ? "webhook.txt" : "webhook");
  if (type.startsWith("text/")) return { tool, input: { text: new TextDecoder("utf-8").decode(body).slice(0, MAX_TEXT_CHARS), name } };
  if (!fileKind(type, name)) return `${type || "種類のない本文"} は読めない形式です。PDF・PNG・JPEG・GIF・WebP・テキストで送ってください`;
  return { tool, input: { base64: toBase64(body), name, mimeType: type } };
}

/** Pure. One line for a person: what failed, for the Inbox. */
export function failureLine(where: string, why: string): string {
  return `${where}：${why}`.slice(0, 1000);
}

// ── The token tool ──────────────────────────────────────────────────────────

export const TRIGGER_TOOLS: ToolDef[] = [
  {
    name: "issueSustainmentIntakeToken",
    description: "定義書で trigger が webhook の取り込み口に、外のシステムが記録を送り込むためのアドレスとトークンを発行する（前のトークンは使えなくなる）。トークンは一度だけ返り、Clayware には sha256 だけが残る。送られたものは、発行した人の権限で取り込み口に入る（ファイルなら ingestSustainmentFile、行なら ingestSustainmentRecords と同じ検査と費用）。発行できるのは機能を作った人か Space の owner だけ。機能は公開済みであること。送り方：POST <url>、ヘッダ x-clayware-token にトークン。本文は PDF・画像（Content-Type とヘッダ x-file-name）、テキスト、CSV、または JSON（ファイルなら { base64, name, mimeType } か { text, name }、行なら { csv } か { rows } か行の配列）。",
    input_schema: {
      type: "object",
      properties: {
        functionId: { type: "string", description: "公開済みの機能の UUID" },
        intake: { type: "string", description: "trigger が webhook の取り込み口の key" },
      },
      required: ["functionId", "intake"],
      additionalProperties: false,
    },
  },
];
export const TRIGGER_TOOL_NAMES = new Set(TRIGGER_TOOLS.map((t) => t.name));

/** The address an intake's webhook is called at. */
export function webhookUrl(supabaseUrl: string, triggerId: string): string {
  return `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/automations?intake=${triggerId}`;
}

export async function runTriggerTool(db: SupabaseClient, name: string, input: Record<string, unknown>, supabaseUrl: string | null): Promise<ToolResult> {
  if (name !== "issueSustainmentIntakeToken") return { ok: false, error: `Unknown tool: ${name}` };
  try {
    const functionId = typeof input.functionId === "string" ? input.functionId.trim() : "";
    if (!UUID.test(functionId)) throw new Error("functionId は UUID で渡してください");
    const intake = typeof input.intake === "string" ? input.intake.trim() : "";
    if (!intake) throw new Error("intake（取り込み口の key）を渡してください");
    const { data, error } = await db.rpc("issue_sustainment_intake_token", { p_function_id: functionId, p_intake: intake });
    if (error) {
      const e = error as { message?: string; code?: string };
      if (e.code === "42501") return { ok: false, error: "トークンを発行できるのは、機能を作った人か Space の owner だけです" };
      if (e.code === "P0002") return { ok: false, error: "機能が見つかりません（not found。ないか、見る権限がありません）" };
      if (/not started by a webhook/.test(e.message ?? "")) {
        return { ok: false, error: `取り込み口「${intake}」は、公開済みの定義書で trigger が webhook になっていません。定義書の intakes[].trigger に { "on": "webhook" } を書いて公開してください` };
      }
      return { ok: false, error: e.message ?? errorMessage(error) };
    }
    const row = data as { trigger_id: string; token: string };
    return {
      ok: true,
      data: {
        url: supabaseUrl ? webhookUrl(supabaseUrl, row.trigger_id) : null,
        header: "x-clayware-token",
        token: row.token,
        note: "トークンはこの一度だけ表示されます。送り先のシステムに設定してください。",
      },
    };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

// ── Running ─────────────────────────────────────────────────────────────────

export interface TriggerDeps {
  /** The service-role client. */
  admin: SupabaseClient;
  /** A client acting as `userId` (actAs.sessionFor). */
  sessionFor: (userId: string) => Promise<SupabaseClient>;
  fetch: typeof fetch;
  /** The Gmail access token for a connection, or null when it has to be signed in again. */
  gmailToken?: (row: IntegrationRow) => Promise<string | null>;
  /** True when an https address resolves to public addresses only. */
  isPublic?: (url: string) => Promise<boolean>;
  /** The reading model's key and fetch; the environment's when missing. */
  reading?: ReadingDeps;
  now?: () => Date;
}

type Handled = { outcome: "inserted" | "skipped" | "failed" | "ignored"; recordIds: string[]; detail?: string };

/** What the entry answered, as a handled outcome. */
function outcomeOf(res: ToolResult): Handled {
  if (!res.ok) return { outcome: "failed", recordIds: [], detail: res.error.slice(0, 1000) };
  const d = (res.data ?? {}) as { ids?: string[]; id?: string | null; inserted?: number; restated?: number };
  const ids = (d.ids ?? (d.id ? [d.id] : [])).filter((x) => typeof x === "string");
  // A row sent again corrected and restated changed the ledger too.
  return { outcome: (d.inserted ?? 0) + (d.restated ?? 0) > 0 ? "inserted" : "skipped", recordIds: ids };
}

/** One way of combining several parts of one mail into the mail's outcome. */
function combine(all: Handled[]): Handled {
  const failed = all.filter((h) => h.outcome === "failed");
  return {
    outcome: failed.length ? "failed" : all.some((h) => h.outcome === "inserted") ? "inserted" : all.length ? "skipped" : "ignored",
    recordIds: all.flatMap((h) => h.recordIds),
    detail: failed.map((h) => h.detail).filter(Boolean).join(" / ").slice(0, 1000) || undefined,
  };
}

async function markSeen(admin: SupabaseClient, row: TriggerRow, ref: string, h: Handled): Promise<void> {
  const { error } = await admin.from("sustainment_intake_seen").upsert({
    trigger_id: row.id, ref: ref.slice(0, 500), activity_space_id: row.activity_space_id,
    outcome: h.outcome, record_ids: h.recordIds, detail: h.detail ?? null, created_at: new Date().toISOString(),
  }, { onConflict: "trigger_id,ref" });
  if (error) console.error("[intake-trigger] seen not recorded", error.message);
}

/** Tells the trigger's owner in the Inbox, once per new reason, and keeps the reason on the row. */
async function noteFailure(admin: SupabaseClient, row: TriggerRow, label: string, message: string): Promise<void> {
  const line = message.slice(0, 1000);
  await admin.from("sustainment_intake_triggers").update({ last_error: line, last_error_at: new Date().toISOString() }).eq("id", row.id);
  if (!row.owner_id || row.last_error === line) return;
  row.last_error = line;
  await admin.from("notifications").insert({
    recipient_id: row.owner_id, actor_name: "Clayware", kind: "status_change", element_id: null,
    title: `取り込みに失敗しました: ${label}`.slice(0, 200),
    body: `${line.slice(0, 600)}（Sustainment の取り込み口「${row.intake_key}」のきっかけ）`,
  }).then(() => {}, () => {});
}

async function noteRun(admin: SupabaseClient, row: TriggerRow, patch: Record<string, unknown>): Promise<void> {
  await admin.from("sustainment_intake_triggers").update({ last_run_at: new Date().toISOString(), ...patch }).eq("id", row.id);
}

/** The intake the trigger serves, from the published definition, read as its owner. */
async function intakeOf(db: SupabaseClient, row: TriggerRow): Promise<IntakeDef | string> {
  const { data, error } = await db.from("sustainment_functions").select("status, definition").eq("id", row.function_id).maybeSingle();
  if (error) return error.message;
  const fn = data as { status: string; definition: unknown } | null;
  if (!fn) return "機能が見つかりません（見る権限がなくなったか、消えました）";
  if (fn.status !== "published") return "機能が下書きに戻っています";
  const intake = readDefinition(fn.definition).intakes.find((i) => i.key === row.intake_key);
  return intake ?? `取り込み口「${row.intake_key}」が定義書にありません`;
}

const actorFor = (row: TriggerRow, how: string): BoardActor => ({ agent: `取り込みのきっかけ（${how}）`, userId: row.owner_id });

async function gmailGet(deps: TriggerDeps, token: string, path: string): Promise<{ ok: true; body: unknown } | { ok: false; error: string; auth: boolean }> {
  const res = await deps.fetch(`${GOOGLE_GMAIL_ENDPOINT}${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) {
    const detail = await res.text().then((t) => t.slice(0, 200), () => "");
    return { ok: false, error: `Gmail が ${res.status} を返しました${detail ? `: ${detail}` : ""}`, auth: res.status === 401 || res.status === 403 };
  }
  return { ok: true, body: await res.json() };
}

/** The columns of the Gmail connection a mail trigger reads (the Space's enabled one, the oldest first). */
const GMAIL_COLUMNS = "id, preset, kind, name, description, endpoint, auth_type, auth_header, delegation, oauth_config";

/** Looks for new mail for one trigger and takes it in. Returns how many mails it handled, and whether more wait. */
export async function lookForMail(
  deps: TriggerDeps, row: TriggerRow, db: SupabaseClient, label: string, budget: { files: number }, deadline: number,
): Promise<{ handled: number; more: boolean }> {
  const t = triggerOf(row.config);
  if (!t) return { handled: 0, more: false };
  const { data: rows, error } = await db.from("integrations").select(GMAIL_COLUMNS)
    .eq("activity_space_id", row.activity_space_id).eq("preset", "gmail").eq("enabled", true).order("created_at").limit(1);
  if (error) throw error;
  const gmail = (rows ?? [])[0] as IntegrationRow | undefined;
  if (!gmail) {
    await noteFailure(deps.admin, row, label, "この Space に Gmail の接続がありません。Settings › Connectors で Gmail を接続してください");
    return { handled: 0, more: false };
  }
  const token = await (deps.gmailToken ?? defaultGmailToken(deps.admin))(gmail);
  if (!token) {
    await noteFailure(deps.admin, row, label, `Gmail の接続「${gmail.name}」にサインインし直す必要があります（Settings › Connectors）`);
    return { handled: 0, more: false };
  }
  try {
    await deps.admin.from("credential_uses").insert({ activity_space_id: row.activity_space_id, credential_kind: "integration", integration_id: gmail.id, event: "used", run_id: null });
  } catch { /* the audit never fails the work */ }

  const startedAt = (deps.now ?? (() => new Date()))();
  const after = Math.floor(new Date(row.cursor_at).getTime() / 1000) - LOOK_BACK_SECONDS;
  // Every page of the window, so the cursor can move once all of it is handled.
  const found: string[] = [];
  let pageToken: string | undefined;
  let pages = 0;
  do {
    const list = await gmailGet(deps, token, `/messages?maxResults=${LIST_PAGE}&q=${encodeURIComponent(mailQuery(t, after))}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`);
    if (!list.ok) {
      await noteFailure(deps.admin, row, label, list.auth ? `Gmail の接続「${gmail.name}」が断られました。サインインし直してください` : list.error);
      return { handled: 0, more: false };
    }
    const body = list.body as { messages?: { id: string }[]; nextPageToken?: string };
    found.push(...(body.messages ?? []).map((m) => m.id).filter(Boolean));
    pageToken = body.nextPageToken || undefined;
    pages += 1;
  } while (pageToken && pages < MAX_LIST_PAGES);
  // Past the pages it reads, the window is more than one look can follow.
  const overflow = !!pageToken;
  if (!found.length) {
    await noteRun(deps.admin, row, { cursor_at: startedAt.toISOString(), last_error: null, last_error_at: null });
    return { handled: 0, more: false };
  }
  const seen = new Set<string>();
  for (let i = 0; i < found.length; i += 100) {
    const { data: seenRows, error: seenError } = await deps.admin.from("sustainment_intake_seen").select("ref")
      .eq("trigger_id", row.id).in("ref", found.slice(i, i + 100).map((id) => `mail:${id}`));
    if (seenError) throw seenError;
    for (const r of (seenRows ?? []) as { ref: string }[]) seen.add(r.ref);
  }
  // Oldest first: Gmail lists the newest first.
  const fresh = found.filter((id) => !seen.has(`mail:${id}`)).reverse();

  let handled = 0;
  let cut = false;
  let failure: string | null = null;
  for (const id of fresh.slice(0, MAILS_PER_LOOK)) {
    if (budget.files <= 0 || Date.now() > deadline) break;
    const got = await gmailGet(deps, token, `/messages/${encodeURIComponent(id)}?format=full`);
    if (!got.ok) { failure = got.error; break; }
    const view = mailView(got.body as { id?: string; payload?: GmailPart });
    const picks = mailPicks(view, t);
    const where = `メール「${view.subject || "（件名なし）"}」`;
    const note = `${where}（${view.from}）`.slice(0, 2000);
    const parts: Handled[] = [];
    let gaveUp = false;
    for (const f of picks.files) {
      // Out of time mid-mail. With nothing failed so far, the mail is left
      // unmarked and read again on the next look, where the files already
      // taken in cost nothing. With a failure, it is marked failed now, so a
      // failing file is never paid for again on every look.
      if (Date.now() > deadline) {
        if (parts.some((p) => p.outcome === "failed")) {
          parts.push({ outcome: "failed", recordIds: [], detail: `時間内に読み切れず、残りの添付（${picks.files.length - parts.length} 件）は読んでいません` });
          gaveUp = true;
        } else cut = true;
        break;
      }
      budget.files -= 1;
      if (f.size > MAX_FILE_BYTES) { parts.push({ outcome: "failed", recordIds: [], detail: `${f.name} は大きすぎます（${MAX_FILE_BYTES / 1_000_000} MB まで）` }); continue; }
      let data = f.data;
      if (!data && f.attachmentId) {
        const att = await gmailGet(deps, token, `/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(f.attachmentId)}`);
        if (!att.ok) { parts.push({ outcome: "failed", recordIds: [], detail: `${f.name}: ${att.error}` }); continue; }
        data = (att.body as { data?: string }).data;
      }
      if (!data) { parts.push({ outcome: "failed", recordIds: [], detail: `${f.name} の中身を読めませんでした` }); continue; }
      parts.push(outcomeOf(await runReadingTool(db, "ingestSustainmentFile", {
        functionId: row.function_id, intake: row.intake_key, base64: base64FromUrl(data), name: f.name, mimeType: f.mime, note,
      }, actorFor(row, "メール"), deps.reading)));
    }
    if (cut) break;
    if (picks.text && !gaveUp) {
      budget.files -= 1;
      parts.push(outcomeOf(await runReadingTool(db, "ingestSustainmentFile", {
        functionId: row.function_id, intake: row.intake_key, text: picks.text, name: view.subject || "メールの本文", note,
      }, actorFor(row, "メール"), deps.reading)));
    }
    const h = combine(parts);
    if (!parts.length) h.detail = "読める添付も本文もありませんでした";
    await markSeen(deps.admin, row, `mail:${id}`, h);
    if (h.outcome === "failed") failure = failureLine(where, h.detail ?? "理由なし");
    handled += 1;
  }
  const left = fresh.length - handled;
  if (left === 0 && overflow) {
    // All it could list is handled and the window holds more than it can
    // list: the cursor moves on, and the person is told to narrow the trigger.
    failure = `条件に合うメールが ${LIST_PAGE * MAX_LIST_PAGES} 通を超えたため、それより古いものは取り込んでいません。送り主か件名の条件を絞ってください`;
  }
  // A mail cut short waits for the trigger's own next look, not the next tick.
  const more = left > 0 && !cut;
  // The cursor moves only once everything it covers is handled.
  if (failure) await noteFailure(deps.admin, row, label, failure);
  await noteRun(deps.admin, row, left > 0 ? {} : { cursor_at: startedAt.toISOString(), ...(failure ? {} : { last_error: null, last_error_at: null }) });
  return { handled, more };
}

function defaultGmailToken(admin: SupabaseClient): (row: IntegrationRow) => Promise<string | null> {
  return async (row) => {
    const { data: raw } = await admin.rpc("get_integration_secret", { p_integration_id: row.id });
    return await resolveCredential(admin, row, (raw as string | null) ?? null);
  };
}

/** Reads a response body up to `limit` bytes, or null when it is longer. */
async function bytesCapped(res: Response, limit: number): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > limit) return null;
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** Fetches the schedule's file and takes it in. */
export async function fetchOnSchedule(deps: TriggerDeps, row: TriggerRow, db: SupabaseClient, intake: IntakeDef, label: string): Promise<Handled> {
  const t = triggerOf(row.config);
  const url = t?.url ?? "";
  if (!isSafeEndpoint(url) || !(await (deps.isPublic ?? ((u: string) => resolvesToPublic(u)))(url))) {
    return { outcome: "failed", recordIds: [], detail: `${url || "アドレスなし"} は公開されている https のアドレスではないため取りに行きません` };
  }
  let res: Response;
  try {
    // No redirects: a redirect could point at an address the check above refused.
    res = await deps.fetch(url, { redirect: "error", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (e) {
    return { outcome: "failed", recordIds: [], detail: `${url} を取りに行けませんでした: ${errorMessage(e)}` };
  }
  if (!res.ok) return { outcome: "failed", recordIds: [], detail: `${url} が ${res.status} を返しました` };
  const body = await bytesCapped(res, MAX_FILE_BYTES);
  if (!body) return { outcome: "failed", recordIds: [], detail: `${url} のファイルは大きすぎます（${MAX_FILE_BYTES / 1_000_000} MB まで）` };
  const ref = `schedule:${await sha256Hex(body)}`;
  const { data: seen } = await deps.admin.from("sustainment_intake_seen").select("outcome").eq("trigger_id", row.id).eq("ref", ref).maybeSingle();
  if (seen) return { outcome: "skipped", recordIds: [] };
  const name = decodeURIComponent(new URL(url).pathname.split("/").pop() || "") || "download";
  const contentType = res.headers.get("content-type") ?? "";
  const given = webhookInput(intake, intake.reads === "file" ? contentType || "application/octet-stream" : "text/csv", body, name);
  const h: Handled = typeof given === "string"
    ? { outcome: "failed", recordIds: [], detail: given }
    : outcomeOf(given.tool === "ingestSustainmentFile"
      ? await runReadingTool(db, given.tool, { ...given.input, functionId: row.function_id, intake: row.intake_key, note: `${label}（${url}）`.slice(0, 2000) }, actorFor(row, "時刻"), deps.reading)
      : await runLedgerTool(db, given.tool, { ...given.input, functionId: row.function_id, intake: row.intake_key, note: `${url}`.slice(0, 2000) }, actorFor(row, "時刻")));
  await markSeen(deps.admin, row, ref, h);
  return h;
}

/**
 * The tick's part: looks at the mail and schedule triggers that are due, as
 * their owners, until `deadline`. A trigger is claimed by moving its next
 * time, so two ticks never take the same one.
 */
export async function runIntakeTriggers(deps: TriggerDeps, deadline: number): Promise<{ looked: number; mails: number; fetched: number; failed: number }> {
  const now = (deps.now ?? (() => new Date()))();
  const out = { looked: 0, mails: 0, fetched: 0, failed: 0 };
  // A schedule with no next time yet: its first one from the cron.
  const { data: unset } = await deps.admin.from("sustainment_intake_triggers").select(TRIGGER_COLUMNS)
    .eq("enabled", true).eq("kind", "schedule").is("next_at", null).limit(50);
  for (const r of (unset ?? []) as TriggerRow[]) {
    const next = nextLook(r, now);
    await deps.admin.from("sustainment_intake_triggers").update(next ? { next_at: next.toISOString() } : { enabled: false, last_error: "cron を読めないため止めました" }).eq("id", r.id);
  }
  const { data: due, error } = await deps.admin.from("sustainment_intake_triggers").select(TRIGGER_COLUMNS)
    .eq("enabled", true).in("kind", ["mail", "schedule"]).lte("next_at", now.toISOString())
    .order("next_at").limit(TRIGGERS_PER_TICK);
  if (error) throw error;
  const budget = { files: FILES_PER_TICK };
  for (const row of (due ?? []) as TriggerRow[]) {
    if (Date.now() > deadline || budget.files <= 0) break;
    if (!row.owner_id) {
      // Its person is gone: it stops, rather than holding a place in every tick.
      await deps.admin.from("sustainment_intake_triggers").update({ enabled: false, last_error: "動かす人がいないため止めました。機能を公開し直すと、公開した人の権限で動きます", last_error_at: now.toISOString() }).eq("id", row.id);
      continue;
    }
    const next = nextLook(row, now);
    const { data: claimed } = await deps.admin.from("sustainment_intake_triggers")
      .update(next ? { next_at: next.toISOString() } : { next_at: null, enabled: false, last_error: "きっかけを読めないため止めました" })
      .eq("id", row.id).eq("next_at", row.next_at!).select("id").maybeSingle();
    if (!claimed || !next) continue;
    out.looked += 1;
    const label = `取り込み口「${row.intake_key}」`;
    try {
      const db = await deps.sessionFor(row.owner_id);
      const intake = await intakeOf(db, row);
      if (typeof intake === "string") { await noteFailure(deps.admin, row, label, intake); out.failed += 1; continue; }
      const named = `取り込み口「${intake.label ?? intake.key}」`;
      if (row.kind === "mail") {
        const r = await lookForMail(deps, row, db, named, budget, deadline);
        out.mails += r.handled;
        // More mail waits: look again on the next tick.
        if (r.more) await deps.admin.from("sustainment_intake_triggers").update({ next_at: now.toISOString() }).eq("id", row.id);
      } else {
        budget.files -= 1;
        const h = await fetchOnSchedule(deps, row, db, intake, named);
        out.fetched += 1;
        if (h.outcome === "failed") { await noteFailure(deps.admin, row, named, h.detail ?? "理由なし"); out.failed += 1; }
        else await noteRun(deps.admin, row, { last_error: null, last_error_at: null });
      }
    } catch (e) {
      out.failed += 1;
      const message = errorMessage(e);
      await noteFailure(deps.admin, row, label, isAuthFailure(message) ? `接続が断られました: ${message}` : message);
    }
  }
  return out;
}

/**
 * A call to an intake's webhook: `POST …/automations?intake=<trigger id>`
 * with the issued token in `x-clayware-token`. Returns the HTTP status and
 * the answer.
 */
export async function intakeWebhook(
  deps: TriggerDeps, triggerId: string, token: string | null, contentType: string, body: Uint8Array, fileName: string | null,
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!UUID.test(triggerId)) return { status: 404, body: { error: "not found" } };
  if (!token) return { status: 401, body: { error: "x-clayware-token がありません" } };
  if (body.length > MAX_WEBHOOK_BYTES) return { status: 413, body: { error: `本文が大きすぎます（ファイルは ${MAX_FILE_BYTES / 1_000_000} MB まで）` } };
  const { data } = await deps.admin.from("sustainment_intake_triggers").select(`${TRIGGER_COLUMNS}, token_hash`).eq("id", triggerId).maybeSingle();
  const row = data as TriggerRow | null;
  const hash = await sha256Hex(new TextEncoder().encode(token));
  if (!row || row.kind !== "webhook" || !row.token_hash || row.token_hash !== hash) return { status: 401, body: { error: "トークンが違います" } };
  if (!row.enabled || !row.owner_id) return { status: 409, body: { error: "この取り込み口のきっかけは止まっています（機能が下書きか、発行した人がいません）" } };
  // Counted per call, in one statement, before anything else is done.
  const { data: allowed, error: limitError } = await deps.admin.rpc("sustainment_intake_webhook_call", { p_trigger_id: row.id, p_limit: WEBHOOK_PER_MINUTE });
  if (limitError) return { status: 500, body: { error: limitError.message } };
  if (allowed !== true) return { status: 429, body: { error: "送る数が多すぎます。1 分おいてから送ってください" } };
  // The same body that just failed is answered with that failure, not read
  // (and paid for) again; after a while it may be tried once more.
  const ref = `webhook:${await sha256Hex(body)}`;
  const { data: before } = await deps.admin.from("sustainment_intake_seen").select("outcome, detail, created_at")
    .eq("trigger_id", row.id).eq("ref", ref).maybeSingle();
  const prior = before as { outcome: string; detail: string | null; created_at: string } | null;
  if (prior?.outcome === "failed" && Date.now() - new Date(prior.created_at).getTime() < RETRY_FAILED_MS) {
    return { status: 422, body: { error: prior.detail ?? "前に送られた同じ本文が取り込めませんでした", repeated: true } };
  }
  const label = `取り込み口「${row.intake_key}」`;
  try {
    const db = await deps.sessionFor(row.owner_id);
    const intake = await intakeOf(db, row);
    if (typeof intake === "string") { await noteFailure(deps.admin, row, label, intake); return { status: 409, body: { error: intake } }; }
    const given = webhookInput(intake, contentType, body, fileName);
    if (typeof given === "string") return { status: 400, body: { error: given } };
    const input: Record<string, unknown> = { ...given.input, functionId: row.function_id, intake: row.intake_key };
    if (input.note === undefined) input.note = `Webhook${fileName ? `（${fileName}）` : ""}`;
    const res = given.tool === "ingestSustainmentFile"
      ? await runReadingTool(db, given.tool, input, actorFor(row, "Webhook"), deps.reading)
      : await runLedgerTool(db, given.tool, input, actorFor(row, "Webhook"));
    const h = outcomeOf(res);
    await markSeen(deps.admin, row, ref, h);
    if (!res.ok) {
      await noteFailure(deps.admin, row, `取り込み口「${intake.label ?? intake.key}」`, failureLine("Webhook", res.error));
      return { status: 422, body: { error: res.error } };
    }
    await noteRun(deps.admin, row, { last_error: null, last_error_at: null });
    return { status: 200, body: { ok: true, ...(res.data as Record<string, unknown>) } };
  } catch (e) {
    const message = errorMessage(e);
    await noteFailure(deps.admin, row, label, message);
    return { status: 500, body: { error: message } };
  }
}
