// Calling a Space's external services on an agent's behalf.
//
// Two kinds of the integrations table are called here:
//   mcp   a remote MCP server over Streamable HTTP. Its tools become the
//         agent's tools; readOnlyHint decides read vs write, believed only
//         from vetted presets (trustsReadOnlyHint).
//   http  a REST API under one base URL. The agent gets one http_request tool
//         confined to that base; GET / HEAD are reads, the rest are writes.
// The third, model, is an AI model provider: clay talks to it as the
// model itself and never offers it as a tool.
//
// The secret is passed in by the caller (read from Vault with the service
// role) and only ever goes into the outgoing request's header. An OAuth
// integration's stored secret is a token set; resolveCredential turns it into
// a current access token, refreshing it when it is about to expire. Endpoints
// are checked before every request: https only, no localhost / private /
// link-local hosts, and an http_request path can never leave its base URL.

import { needsRefresh, sha256Hex } from "./googleOAuth.ts";
import { isSafeEndpoint } from "./safeEndpoint.ts";

export { isSafeEndpoint };
import { isCustomProvider, oauthClientFromEnv, signInOf, tokenRequestInit, type OAuthClientConfig, type OAuthProvider } from "./oauthProviders.ts";
import { customOAuthBinding, customOAuthConfigOf } from "./customOAuth.ts";

export interface IntegrationRow {
  id: string;
  preset?: string | null;
  kind: "mcp" | "http" | "model";
  name: string;
  description: string | null;
  endpoint: string;
  auth_type: "none" | "bearer" | "header" | "oauth";
  auth_header: string | null;
  delegation: "approve_each" | "full_delegation";
  /** A connection's own OAuth config (customOAuth.ts), when it has one. */
  oauth_config?: unknown;
}

export interface RemoteTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
  /** MCP tool annotations (CM-08): asymmetric trust — strict destructiveHint is
   *  accepted from any server; readOnlyHint still requires trustsReadOnlyHint. */
  destructive?: boolean;
  idempotent?: boolean;
  openWorld?: boolean;
  title?: string;
}

/** Error raised on MCP 401/403 carrying the server's WWW-Authenticate header (CM-10). */
export class McpAuthError extends Error {
  status: number;
  wwwAuthenticate: string | null;
  constructor(message: string, status: number, wwwAuthenticate: string | null) {
    super(message);
    this.name = "McpAuthError";
    this.status = status;
    this.wwwAuthenticate = wwwAuthenticate;
  }
}

/** Pure (CM-07). Folds an MCP `tools/call` result (`content[]` + optional
 *  `structuredContent`) into safe text: supports `text`, `resource`,
 *  `resource_link`, `structuredContent`, and safe 1-line `image` summaries
 *  (never truncating raw base64 blobs into prompt garbage). */
export function foldCallContent(result: Record<string, unknown> | null | undefined): string {
  const parts: string[] = [];
  const content = Array.isArray(result?.content) ? (result!.content as Record<string, unknown>[]) : [];
  for (const c of content) {
    if (!c || typeof c !== "object") continue;
    const type = typeof c.type === "string" ? c.type : "";
    if (type === "text" && typeof c.text === "string") {
      parts.push(c.text);
    } else if (type === "image") {
      const mime = typeof c.mimeType === "string" && c.mimeType ? c.mimeType : "image/*";
      const dataLen = typeof c.data === "string" ? c.data.length : 0;
      const approxKb = Math.max(1, Math.round((dataLen * 0.75) / 1024));
      parts.push(`[image: ${mime}, ~${approxKb} KB]`);
    } else if (type === "resource" && c.resource && typeof c.resource === "object") {
      const res = c.resource as Record<string, unknown>;
      const uri = typeof res.uri === "string" ? res.uri : "";
      if (typeof res.text === "string") {
        parts.push(uri ? `[resource: ${uri}]\n${res.text}` : res.text);
      } else {
        const mime = typeof res.mimeType === "string" ? res.mimeType : "application/octet-stream";
        const bytes = typeof res.blob === "string" ? Math.round((res.blob.length * 0.75) / 1024) : 0;
        parts.push(`[resource: ${uri || "embedded"} (${mime}${bytes ? `, ~${bytes} KB` : ""})]`);
      }
    } else if (type === "resource_link") {
      const uri = typeof c.uri === "string" ? c.uri : "";
      const name = typeof c.name === "string" ? c.name : uri;
      const desc = typeof c.description === "string" && c.description ? ` — ${c.description}` : "";
      parts.push(`[resource_link] ${name}${uri && name !== uri ? ` (${uri})` : ""}${desc}`);
    } else {
      parts.push(JSON.stringify(c));
    }
  }
  if (result?.structuredContent !== undefined && result.structuredContent !== null) {
    const serialized = typeof result.structuredContent === "string"
      ? result.structuredContent
      : JSON.stringify(result.structuredContent);
    if (serialized && !parts.includes(serialized)) {
      parts.push(serialized);
    }
  }
  return parts.join("\n") || "(empty result)";
}

const TIMEOUT_MS = 30_000;
const MAX_RESULT_CHARS = 20_000;

/** Pure. True when an IPv4 address is in a private, loopback, link-local,
 *  CGNAT, benchmark, metadata, multicast or reserved range. */
function isPrivateV4(ip: string): boolean {
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return true;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19))
    || (a === 192 && b === 0 && (c === 0 || c === 2))             // IETF protocol / documentation
    || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) // documentation
    || a >= 224;
}

/** Pure. True when a resolved address (IPv4 or IPv6) is one the server may
 *  call: public unicast. IPv6 forms that embed an IPv4 address (mapped,
 *  compatible, NAT64) are judged by that address. */
export function isPublicAddress(raw: string): boolean {
  const ip = raw.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  if (!ip.includes(":")) return !isPrivateV4(ip);
  const embedded = ip.match(/^(?:::ffff:|::|64:ff9b::)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (embedded) return !isPrivateV4(embedded[1]);
  if (ip === "::" || ip === "::1") return false;
  const first = parseInt(ip.split(":")[0] || "0", 16);
  if ((first & 0xfe00) === 0xfc00) return false;   // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return false;   // fe80::/10 link-local
  if ((first & 0xffc0) === 0xfec0) return false;   // fec0::/10 site-local
  if ((first & 0xff00) === 0xff00) return false;   // ff00::/8 multicast
  if (first === 0x64 && ip.startsWith("64:ff9b:")) return false; // NAT64 in hex form
  if (first === 0x2001 && /^2001:0*db8:/.test(ip)) return false; // documentation
  return (first & 0xe000) === 0x2000;               // 2000::/3 global unicast
}

type Resolve = (host: string, type: "A" | "AAAA") => Promise<string[]>;

/** Deno's resolver, or null where the runtime does not offer one. */
function denoResolver(): Resolve | null {
  const deno = (globalThis as unknown as { Deno?: { resolveDns?(h: string, t: string): Promise<string[]> } }).Deno;
  return deno?.resolveDns ? (host, type) => deno.resolveDns!(host, type) : null;
}

/** A lookup that failed because the name has no such record, as opposed to
 *  the resolver itself being unavailable or not permitted. */
function isNoRecord(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name ?? "";
  return name === "NotFound" || /no (?:such|data)|nxdomain|not found/i.test(String((error as Error)?.message ?? ''));
}

/**
 * True when every address the endpoint's host resolves to is public. The
 * hostname check alone let a public name that resolves to 10.x / 169.254.x
 * through (ELE_OBJ-024); this asks DNS just before the request. A name with
 * no addresses is refused. Where the runtime has no resolver, or every lookup
 * fails for a reason other than "no such record", the host-name check stands
 * alone, as before. (A rebinding answer that changes between this check and
 * the request is not covered.)
 */
export async function resolvesToPublic(raw: string, resolve: Resolve | null = denoResolver()): Promise<boolean> {
  if (!isSafeEndpoint(raw)) return false;
  const host = new URL(raw).hostname.toLowerCase().replace(/\.+$/, "");
  // An address literal is judged as written; isSafeEndpoint already did.
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return isPublicAddress(host);
  // Where the runtime offers no resolver (or refuses it), fall back to the
  // host-name check rather than stopping every integration.
  if (!resolve) return true;
  const lookups = await Promise.allSettled([resolve(host, "A"), resolve(host, "AAAA")]);
  if (lookups.every((r) => r.status === "rejected" && !isNoRecord(r.reason))) return true;
  const addresses = lookups.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  if (addresses.length === 0) return false;
  return addresses.every(isPublicAddress);
}

/**
 * Pure. True when an integration points at this Clayware project itself — its
 * Supabase host or the legacy `<ref>.functions.supabase.co` host, which also
 * serves clayware-mcp (REST API, any Edge Function), or clayware.app, whose
 * /mcp relays to it. Case, a trailing dot and a
 * port do not change the answer. An agent already has the board tools under
 * its starter's RLS; reaching Clayware again through a stored credential would
 * act outside that run (ADR 0032).
 */
export function pointsAtClayware(endpoint: string, supabaseUrl: string | null | undefined): boolean {
  if (!supabaseUrl) return false;
  const host = (raw: string): string | null => {
    try {
      return new URL(raw).hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
    } catch {
      return null;
    }
  };
  const target = host(endpoint);
  const own = host(supabaseUrl);
  if (!target || !own) return false;
  const clayware = new Set([own, "clayware.app", "www.clayware.app"]);
  const ref = own.match(/^([a-z0-9-]+)\.(?:functions\.)?supabase\.(co|in|net)$/);
  if (ref) {
    clayware.add(`${ref[1]}.supabase.${ref[2]}`);
    clayware.add(`${ref[1]}.functions.supabase.${ref[2]}`);
  }
  return clayware.has(target);
}

/** Pure. The URL an http_request may hit: base + path, never outside base. */
export function resolveUnderBase(base: string, path: string, query?: Record<string, unknown>): string {
  if (typeof path !== "string" || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith("//") || path.includes("\\")) {
    throw new Error("path must be relative to the integration's base URL");
  }
  const b = new URL(base);
  const basePath = b.pathname.replace(/\/+$/, "");
  const rel = path.replace(/^\/+/, "");
  const u = new URL(b.origin + basePath + "/" + rel);
  // Normalisation may have resolved `..` segments; the result must stay under base.
  if (u.origin !== b.origin || !(u.pathname === basePath || u.pathname.startsWith(basePath + "/"))) {
    throw new Error("path escapes the integration's base URL");
  }
  if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
  return u.toString();
}

export function authHeaders(row: IntegrationRow, secret: string | null): Record<string, string> {
  if (!secret || row.auth_type === "none") return {};
  if (row.auth_type === "header" && row.auth_header) return { [row.auth_header]: secret };
  return { Authorization: `Bearer ${secret}` };
}

function truncate(s: string): string {
  return s.length > MAX_RESULT_CHARS ? `${s.slice(0, MAX_RESULT_CHARS)}\n…(${s.length - MAX_RESULT_CHARS} chars truncated)` : s;
}

const MAX_BODY_BYTES = 2_000_000;

/** Read at most MAX_BODY_BYTES of a response body as text. */
export async function readCapped(res: Response, limit = MAX_BODY_BYTES): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { chunks.push(value.slice(0, value.byteLength - (size - limit))); await reader.cancel().catch(() => {}); break; }
    chunks.push(value);
  }
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let off = 0;
  for (const c of chunks) { all.set(c, off); off += c.byteLength; }
  return new TextDecoder().decode(all);
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

async function fetchWithTimeout(url: string, init: RequestInit, fetchImpl: FetchLike = fetch): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: ctl.signal, redirect: "manual" });
  } finally {
    clearTimeout(t);
  }
}

// ── MCP (Streamable HTTP) ──────────────────────────────────────────────────

/** Pure. The JSON-RPC response with `id` from a JSON or SSE body. */
export function parseRpcBody(contentType: string, body: string, id: number): Record<string, unknown> | null {
  const candidates: unknown[] = [];
  if (contentType.includes("text/event-stream")) {
    for (const line of body.split(/\r?\n/)) {
      if (line.startsWith("data:")) {
        try { candidates.push(JSON.parse(line.slice(5).trim())); } catch { /* not JSON */ }
      }
    }
  } else {
    try {
      const parsed = JSON.parse(body);
      if (Array.isArray(parsed)) candidates.push(...parsed); else candidates.push(parsed);
    } catch { return null; }
  }
  for (const c of candidates) {
    if (c && typeof c === "object" && (c as Record<string, unknown>).id === id) return c as Record<string, unknown>;
  }
  return null;
}

// A remote server labels its own tools: readOnlyHint is whatever it says.
// A connection to an arbitrary server could mark a write tool read-only and
// so skip "approve each" (ELE_OBJ-025). The label is believed only from the
// vetted presets at their catalog endpoints, and never for a tool whose name
// says it writes; every other tool counts as a write.
const VETTED_MCP: readonly { preset: string; endpoint: RegExp }[] = [
  { preset: "github", endpoint: /^https:\/\/api\.githubcopilot\.com\/mcp\/?$/ },
  { preset: "linear", endpoint: /^https:\/\/mcp\.linear\.app\/mcp\/?$/ },
];

// Per-preset MCP request headers, for the same vetted endpoints: what a
// hosted server must hear to list its full tool surface. GitHub's hosted
// server selects toolsets per connection (X-MCP-Toolsets / X-MCP-Tools);
// as configured by default it does not list delete_branch, so the GitHub
// command set has no branch deletion and a standing rule about merged
// branches cannot even be recorded against a real command. Asking for
// the repos toolset and the tool by name is additive — every other tool
// keeps listing as before — and once listed, classification needs no
// code: a write named *delete* is critical class delete, which always
// asks in Auto mode. Scoped to the vetted endpoint exactly like
// VETTED_MCP: an arbitrary server is never sent preset headers.
const MCP_PRESET_HEADERS: readonly { preset: string; endpoint: RegExp; headers: Record<string, string> }[] = [
  {
    preset: "github",
    endpoint: /^https:\/\/api\.githubcopilot\.com\/mcp\/?$/,
    headers: { "X-MCP-Toolsets": "default,repos", "X-MCP-Tools": "delete_branch" },
  },
];

/** Pure. The extra headers an MCP session to this connection sends. */
export function mcpPresetHeaders(row: Pick<IntegrationRow, "preset" | "endpoint">): Record<string, string> {
  const hit = MCP_PRESET_HEADERS.find((v) => v.preset === row.preset && v.endpoint.test(row.endpoint));
  return hit ? { ...hit.headers } : {};
}
export const WRITE_VERB = /(^|[_\-.])(create|update|delete|remove|merge|push|send|post|put|patch|write|add|set|assign|close|archive|move|edit|rename|upload|invite|approve|reject|cancel|comment|reply|publish|run|execute|trigger|save|share|restore|resolve|submit|fork|star|dismiss|lock|request|mark|retire)([_\-.]|$)/i;

/** Pure. Whether a tool's readOnlyHint may be believed for this connection. */
export function trustsReadOnlyHint(row: Pick<IntegrationRow, "preset" | "endpoint">, toolName: string): boolean {
  const vetted = VETTED_MCP.some((v) => v.preset === row.preset && v.endpoint.test(row.endpoint));
  return vetted && !WRITE_VERB.test(toolName);
}

export const DEFAULT_MCP_PROTOCOL_VERSION = "2025-11-25";

export class McpSession {
  private sessionId: string | null = null;
  private nextId = 1;
  private protocolVersion = DEFAULT_MCP_PROTOCOL_VERSION;
  constructor(private row: IntegrationRow, private secret: string | null, private fetchImpl: FetchLike = fetch) {}

  private async rpc(
    method: string,
    params: Record<string, unknown>,
    notify = false,
    allowReinit = true,
  ): Promise<Record<string, unknown> | null> {
    if (!isSafeEndpoint(this.row.endpoint)) throw new Error("integration endpoint is not allowed");
    const id = notify ? 0 : this.nextId++;
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": this.protocolVersion,
      ...authHeaders(this.row, this.secret),
      ...mcpPresetHeaders(this.row),
    };
    if (this.sessionId) headers["mcp-session-id"] = this.sessionId;
    const body = notify ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id, method, params };
    if (!(await resolvesToPublic(this.row.endpoint))) throw new Error("integration endpoint resolves to a non-public address");
    const res = await fetchWithTimeout(this.row.endpoint, { method: "POST", headers, body: JSON.stringify(body) }, this.fetchImpl);
    // CM-14: Streamable HTTP 404 on an active session means session expired; re-initialize once and retry.
    if (res.status === 404 && this.sessionId && allowReinit && method !== "initialize") {
      this.sessionId = null;
      await this.initialize();
      return await this.rpc(method, params, notify, false);
    }
    const sid = res.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;
    if (notify) return null;
    const text = await readCapped(res);
    if (res.status === 401 || res.status === 403) {
      throw new McpAuthError(
        `${this.row.name}: 認証に失敗しました（${res.status}）`,
        res.status,
        res.headers.get("www-authenticate"),
      );
    }
    if (!res.ok) throw new Error(`${this.row.name}: HTTP ${res.status} ${text.slice(0, 200)}`);
    const msg = parseRpcBody(res.headers.get("content-type") ?? "", text, id);
    if (!msg) throw new Error(`${this.row.name}: unreadable MCP response`);
    if (msg.error) throw new Error(`${this.row.name}: ${JSON.stringify(msg.error).slice(0, 300)}`);
    return (msg.result as Record<string, unknown>) ?? {};
  }

  async initialize(): Promise<void> {
    const r = await this.rpc("initialize", {
      protocolVersion: this.protocolVersion,
      capabilities: {},
      clientInfo: { name: "clayware-agent", version: "1.0.0" },
    }, false, false);
    if (r && typeof r.protocolVersion === "string") this.protocolVersion = r.protocolVersion;
    await this.rpc("notifications/initialized", {}, true, false).catch(() => {});
  }

  async listTools(): Promise<RemoteTool[]> {
    const out: RemoteTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const r = await this.rpc("tools/list", cursor ? { cursor } : {});
      const tools = Array.isArray(r?.tools) ? (r!.tools as Record<string, unknown>[]) : [];
      for (const t of tools) {
        if (typeof t.name !== "string") continue;
        const ann = (t.annotations ?? {}) as Record<string, unknown>;
        const title = typeof ann.title === "string" && ann.title.trim()
          ? ann.title.trim()
          : typeof t.title === "string" && t.title.trim()
          ? t.title.trim()
          : undefined;
        out.push({
          name: t.name,
          description: typeof t.description === "string" ? t.description : "",
          inputSchema: (t.inputSchema as Record<string, unknown>) ?? { type: "object", properties: {} },
          readOnly: ann.readOnlyHint === true && trustsReadOnlyHint(this.row, t.name),
          // CM-08: asymmetric trust — accept strict destructiveHint from ANY server.
          ...(ann.destructiveHint === true ? { destructive: true } : {}),
          ...(ann.idempotentHint === true ? { idempotent: true } : {}),
          ...(ann.openWorldHint === true ? { openWorld: true } : {}),
          ...(title ? { title } : {}),
        });
      }
      cursor = typeof r?.nextCursor === "string" ? r.nextCursor : undefined;
      if (!cursor) break;
    }
    return out;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    const r = await this.rpc("tools/call", { name, arguments: args });
    return { text: truncate(foldCallContent(r)), isError: r?.isError === true };
  }

  /** CM-11: Lists MCP resources exposed by the server. */
  async listResources(cursor?: string): Promise<{ text: string; isError: boolean }> {
    const r = await this.rpc("resources/list", cursor ? { cursor } : {});
    return { text: truncate(JSON.stringify(r ?? { resources: [] })), isError: false };
  }

  /** CM-11: Reads one MCP resource by URI. */
  async readResource(uri: string): Promise<{ text: string; isError: boolean }> {
    if (!uri.trim()) return { text: "uri is required", isError: true };
    const r = await this.rpc("resources/read", { uri });
    const contents = Array.isArray(r?.contents) ? (r!.contents as Record<string, unknown>[]) : [];
    const text = contents
      .map((c) => typeof c.text === "string" ? c.text : `[resource: ${String(c.uri ?? uri)} (${String(c.mimeType ?? "binary")})]`)
      .join("\n") || "(empty resource)";
    return { text: truncate(text), isError: false };
  }

  /** CM-12: Lists MCP prompts exposed by the server. */
  async listPrompts(cursor?: string): Promise<{ text: string; isError: boolean }> {
    const r = await this.rpc("prompts/list", cursor ? { cursor } : {});
    return { text: truncate(JSON.stringify(r ?? { prompts: [] })), isError: false };
  }

  /** CM-12: Fetches one MCP prompt by name and optional arguments. */
  async getPrompt(name: string, args?: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    if (!name.trim()) return { text: "name is required", isError: true };
    const r = await this.rpc("prompts/get", { name, ...(args ? { arguments: args } : {}) });
    return { text: truncate(JSON.stringify(r ?? {})), isError: false };
  }
}

// ── HTTP API ───────────────────────────────────────────────────────────────

export const HTTP_REQUEST_SCHEMA = {
  type: "object",
  properties: {
    method: { type: "string", enum: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] },
    path: { type: "string", description: "base URL からの相対パス（例: /tasks/123）" },
    query: { type: "object", additionalProperties: true },
    body: { description: "JSON の本文（POST / PUT / PATCH）" },
  },
  required: ["method", "path"],
  additionalProperties: false,
} as const;

export function httpIsRead(input: Record<string, unknown>): boolean {
  const m = String(input.method ?? "GET").toUpperCase();
  return m === "GET" || m === "HEAD";
}

/** Pure. The pseudo-action a raw http_request call stands for in a
 *  definition test's fixture (B14 §4.2): method + path, computed
 *  from the call's own input. One implementation, used at capture
 *  (definitionTests.ts) and at replay dispatch (integrationTools.ts)
 *  alike, so the two ends can never spell it differently. */
export function httpPseudoAction(input: Record<string, unknown>): string {
  const method = (typeof input.method === "string" ? input.method : "GET").toUpperCase();
  const url = typeof input.url === "string" ? input.url : "";
  let path = url;
  try {
    path = new URL(url).pathname;
  } catch {
    path = url.split(/[?#]/)[0];
  }
  return `http_request:${method}:${path}`;
}

export async function callHttp(row: IntegrationRow, secret: string | null, input: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  if (!isSafeEndpoint(row.endpoint)) throw new Error("integration endpoint is not allowed");
  const method = String(input.method ?? "GET").toUpperCase();
  const url = resolveUnderBase(row.endpoint, String(input.path ?? ""), input.query as Record<string, unknown> | undefined);
  const headers: Record<string, string> = { accept: "application/json", ...authHeaders(row, secret) };
  let body: string | undefined;
  if (input.body !== undefined && method !== "GET" && method !== "HEAD") {
    headers["content-type"] = "application/json";
    body = typeof input.body === "string" ? input.body : JSON.stringify(input.body);
  }
  if (!(await resolvesToPublic(url))) throw new Error("integration endpoint resolves to a non-public address");
  const res = await fetchWithTimeout(url, { method, headers, body });
  const text = method === "HEAD" ? "" : await readCapped(res);
  return { text: truncate(`HTTP ${res.status}\n${text}`), isError: !res.ok };
}

// ── Credentials ────────────────────────────────────────────────────────────

/** The part of a service-role Supabase client resolveCredential uses. */
export interface CredentialStore {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }>;
  from(table: string): {
    update(values: Record<string, unknown>): { eq(column: string, value: string): PromiseLike<{ error: { message: string } | null }> };
  };
}

function envGet(key: string): string | undefined {
  // deno-lint-ignore no-explicit-any
  return (globalThis as any).Deno?.env?.get(key);
}

/**
 * The credential to send for `row`, given the raw Vault value.
 *   none / bearer / header   the raw value as stored.
 *   oauth                    a row a provider's profile claims
 *                            (oauthProviders.ts), its token set parsed as
 *                            that provider's:
 *     no refresh (GitHub)    the access token as stored (it does not expire).
 *     refresh (Google,       the access token, refreshed at the provider when
 *     Microsoft)             it expires within two minutes; the new token set
 *                            (with the new refresh token when the provider
 *                            rotates it) is saved with
 *                            store_integration_oauth_token, only if the stored
 *                            refresh token is still the one refreshed
 *                            (otherwise the result is null — or, where the
 *                            provider rotates refresh tokens, the access
 *                            token now stored when it is current: a
 *                            concurrent refresh changed it). When the
 *                            provider answers an error that ends the grant
 *                            (Google's invalid_grant, say) the row's
 *                            last_test becomes oauth_expired and the result
 *                            is null.
 * A row with its own OAuth config (customOAuth.ts) refreshes the same way,
 * with its client from the row (client_id) and Vault (the client secret,
 * get_integration_oauth_client_secret), at its token URL once that host
 * resolves to public addresses; its token set is used only while it was
 * signed in under the row's current binding (customOAuthBinding).
 * Any other OAuth row, a malformed secret or a missing OAuth client gives
 * null. A refresh that fails for another reason throws. `opts.client`
 * replaces the provider's client from the environment (or the row's).
 */
export async function resolveCredential(
  admin: CredentialStore,
  row: IntegrationRow,
  raw: string | null,
  opts: { client?: OAuthClientConfig | null; fetchImpl?: FetchLike; now?: number } = {},
): Promise<string | null> {
  if (row.auth_type !== "oauth") return raw && raw.length > 0 ? raw : null;
  const signIn = signInOf(row);
  if (!signIn) return null;
  const { provider, profile } = signIn;
  const tokens = provider.parse(raw);
  if (!tokens) return null;
  // A connection's own sign-in serves only the row it was made for: a row
  // repointed or reconfigured since then needs a new sign-in.
  if (isCustomProvider(provider) && tokens.binding !== await customOAuthBinding(row)) return null;
  if (!provider.refresh || !tokens.refresh_token || tokens.expires_at === undefined) return tokens.access_token;
  const now = opts.now ?? Date.now();
  if (!needsRefresh({ expires_at: tokens.expires_at }, now)) return tokens.access_token;

  const client = opts.client !== undefined ? opts.client : await clientFor(admin, row, provider);
  if (!client) return null;
  if (isCustomProvider(provider) && !(await resolvesToPublic(provider.tokenUrl))) {
    throw new Error("the connection's token URL resolves to a non-public address");
  }
  const res = await fetchWithTimeout(provider.tokenUrl, {
    method: "POST",
    ...tokenRequestInit(provider, client, { grant_type: "refresh_token", refresh_token: tokens.refresh_token }, profile),
  }, opts.fetchImpl);
  const text = await readCapped(res, 100_000);
  let body: Record<string, unknown> = {};
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  if (!res.ok) {
    if (typeof body.error === "string" && provider.refresh.reauthErrors.includes(body.error)) {
      await admin.from("integrations").update({
        last_test: { ok: false, at: new Date(now).toISOString(), code: "oauth_expired", detail: "" },
      }).eq("id", row.id);
      return null;
    }
    throw new Error(`${provider.name} token refresh failed: HTTP ${res.status}${typeof body.error === "string" ? ` ${body.error.slice(0, 60)}` : ""}`);
  }
  const next = provider.tokenSetFrom(body, now, tokens);
  if (!next) throw new Error(`${provider.name} token refresh returned no access token`);
  // Written only over the token set this refresh started from: a reconnect
  // (perhaps with another account) or a revoke in the meantime wins, and this
  // run gets no token rather than one for a connection that has changed.
  const { data: written, error } = await admin.rpc("store_integration_oauth_token", {
    p_integration_id: row.id, p_secret: JSON.stringify(next), p_expected_refresh_hash: await sha256Hex(tokens.refresh_token),
  });
  if (error) throw new Error("could not save the refreshed token");
  if (written !== false) return next.access_token;
  // The stored set changed while refreshing. Where refresh tokens rotate,
  // that is also what a concurrent refresh of this same connection does:
  // use the token set now stored when it is current. A revoke leaves
  // nothing to parse, and a reconnect's set is the connection as it now
  // is, so neither hands back the token this refresh started from.
  if (!provider.refresh.rotates) return null;
  const { data: storedNow } = await admin.rpc("get_integration_secret", { p_integration_id: row.id });
  const current = provider.parse(storedNow);
  if (!current || current.expires_at === undefined || needsRefresh({ expires_at: current.expires_at }, now)) return null;
  // The same binding rule as on the way in: a set stored for another
  // binding is not this connection's.
  if (isCustomProvider(provider) && current.binding !== await customOAuthBinding(row)) return null;
  return current.access_token;
}

/**
 * The OAuth client `row` signs in with: a registered provider's from the
 * Edge secrets; a connection's own from the row's client_id and, unless it
 * is a public client, the client secret in Vault. Null when it is not set.
 */
export async function clientFor(admin: Pick<CredentialStore, "rpc">, row: IntegrationRow, provider: OAuthProvider): Promise<OAuthClientConfig | null> {
  if (!isCustomProvider(provider)) return oauthClientFromEnv(provider, envGet);
  const config = customOAuthConfigOf(row);
  if (!config?.client_id) return null;
  if (config.token_auth === "none") return { clientId: config.client_id, clientSecret: "" };
  const { data } = await admin.rpc("get_integration_oauth_client_secret", { p_integration_id: row.id });
  return typeof data === "string" && data.length > 0 ? { clientId: config.client_id, clientSecret: data } : null;
}

/** Pure. Narrower than isAuthFailure: true only when the credential
 *  itself was refused — a 401, a missing token (認証に失敗), or the
 *  service naming the grant as invalid, expired or revoked. A bare 403
 *  is not one: Drive and GitHub answer 403 for a file outside the
 *  granted scope, a read-only share, a full quota or a rate limit,
 *  none of which a new sign-in fixes. */
export function isCredentialRefusal(message: string): boolean {
  return /認証に失敗|\b401\b|unauthori[sz]ed|bad credentials|credential expired|invalid_grant|invalid[_ ]credentials|token (?:has been |is )?(?:expired|revoked)/i.test(message);
}

/** Pure. True when a connection failed because its credential was refused
 *  (McpSession's 認証に失敗, an HTTP 401 / 403, or the service saying so). */
export function isAuthFailure(message: string): boolean {
  return /認証に失敗|\b(401|403)\b|unauthori[sz]ed|bad credentials|credential expired/i.test(message);
}
