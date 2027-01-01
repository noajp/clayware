import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { errorMessage, type ToolDef, type ToolResult } from "../boardTools.ts";
import { askJson } from "../modelCall.ts";
import { parseAppActions, planAppAction, type AppAction } from "./sustainmentAppActions.ts";

// A Sustainment as a free-standing app: the person says what they want, a
// builder with no other context writes one small web app for exactly that,
// and the app runs sandboxed with one shared JSON state. There is no
// definition document, no type system and no house idea of what a business
// app is in this path — the request is the specification, and the builder
// sees the request, the runtime API, and nothing else. The definition
// kernel (functions, ledger, norms) stays for the apps built on it; this
// is the way a new app comes into being.
//
// The app's code never receives credentials and has no network: the page
// runs it in the same sandboxed frame as a generated canvas
// (web/src/Function/widget/generated), and its only capability is saving
// its own state, merged top-level key by key so two people working at once
// both keep their change.

export interface SustainmentAppSource {
  title: string;
  html: string;
  css: string;
  js: string;
  /** How the app lays out its saved state, in the builder's words, so the Agent
   *  can read and write the app's data later without reading its code. */
  dataGuide: string;
  /** single | tabs | sidebar, and the screens, in the builder's words. */
  layout?: string;
  /** The records the Agent may touch by name, declared with the app. */
  actions?: AppAction[];
  /** The app's places, declared for Clayware's own sidebar to draw. */
  screens?: AppScreen[];
}

export interface AppScreen { id: string; label: string; icon?: string; group?: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const APP_COLUMNS = "id, activity_space_id, name, app_request, app_source, app_state, app_revision, app_building, app_error, app_writers, app_kind, app_share_token, app_shared_revision, updated_at";

/** Pure. Declared screens: few, named, unique. One screen is no
 *  navigation at all, so it declares none. */
export function parseAppScreens(value: unknown): AppScreen[] {
  if (!Array.isArray(value) || value.length === 1 || value.length > 12) throw new Error("screens must be [] or 2 to 12 places");
  const seen = new Set<string>();
  return value.map((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("a screen is not an object");
    const s = raw as Record<string, unknown>;
    if (typeof s.id !== "string" || !/^[a-z][a-z0-9-]{0,39}$/.test(s.id) || seen.has(s.id)) throw new Error("screen ids are unique kebab-case");
    seen.add(s.id);
    if (typeof s.label !== "string" || !s.label.trim() || s.label.length > 40) throw new Error("a screen needs a short label");
    if (s.icon !== undefined && (typeof s.icon !== "string" || !/^[a-z][a-z0-9-]{0,39}$/.test(s.icon))) throw new Error("a screen icon is a lucide kebab-case name");
    if (s.group !== undefined && (typeof s.group !== "string" || !s.group.trim() || s.group.length > 40)) throw new Error("a screen group is a short heading");
    return { id: s.id, label: s.label.trim(), ...(s.icon ? { icon: s.icon as string } : {}), ...(s.group ? { group: (s.group as string).trim() } : {}) };
  });
}

/** Pure. The builder's answer as an app, or why it is not one. The same
 *  bounds the page enforces when it runs the app (generated/model.ts). */
export function parseSustainmentApp(value: unknown, kind: string = "app"): SustainmentAppSource {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("the app is not an object");
  const v = value as Record<string, unknown>;
  for (const key of ["title", "html", "css", "js", "dataGuide", "layout", "actionsJson", "screensJson"]) {
    if (typeof v[key] !== "string") throw new Error(`the app has no ${key}`);
  }
  const app = v as unknown as SustainmentAppSource;
  // A static page may need no JavaScript at all; the runtime already
  // allows that. A saved-data app with no code cannot use its data.
  if (!app.title.trim()) throw new Error("the app title is empty");
  if (!app.html.trim()) throw new Error("the app html is empty");
  if (kind !== "static" && !app.js.trim()) throw new Error("the saved-data app js is empty");
  if (app.title.length > 100 || new TextEncoder().encode(JSON.stringify(app)).length > 120_000) {
    throw new Error("the app is too large");
  }
  // HTML is presentation only; executable code belongs to js, styles to css.
  if (/<\s*(script|iframe|frame|object|embed|base|meta|link)\b|\bon\w+\s*=|javascript\s*:/i.test(app.html)) {
    throw new Error("the html carries scripts, frames, links or inline handlers");
  }
  if (/\b(fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage)\b|document\.cookie|\beval\s*\(|document\.write/.test(app.js)) {
    throw new Error("the js reaches for the network, storage or eval, which the runtime does not have");
  }
  // Compiled, never run: code that does not parse is sent back to the
  // builder here rather than failing in front of the person.
  try {
    new Function(`return async () => {\n${app.js}\n}`);
  } catch (e) {
    throw new Error(`the js does not parse: ${e instanceof Error ? e.message : String(e)}`);
  }
  let actions: AppAction[];
  try { actions = parseAppActions(JSON.parse(String(v.actionsJson))); }
  catch (e) { throw new Error(`actionsJson is not declared actions: ${e instanceof Error ? e.message : String(e)}`); }
  let screens: AppScreen[];
  try { screens = parseAppScreens(JSON.parse(String(v.screensJson))); }
  catch (e) { throw new Error(`screensJson is not declared screens: ${e instanceof Error ? e.message : String(e)}`); }
  if (screens.length && !/clayware\.(screen|onScreen|context\.screen)/.test(app.js)) throw new Error("screens are declared but the js never reads clayware.screen or clayware.onScreen");
  if (kind === "static" && (actions.length || screens.length || /\b(?:clayware|alcon)\s*(?:\.\s*(?:save|readContext|readSpace)\b|\[\s*["'](?:save|readContext|readSpace)["']\s*\])/.test(app.js))) {
    throw new Error("a static page has no actions, host screens, saved state or host data reads");
  }
  return { title: app.title, html: app.html, css: app.css, js: app.js, dataGuide: app.dataGuide, layout: app.layout, actions, screens };
}

// The whole of what the builder knows. Deliberately flat: what to build is
// the request's to say, and this says only the runtime it runs in and what
// a finished small app looks like.
export const APP_BUILDER_SYSTEM = `You build one small, complete web app from one request. Build exactly the app the request describes, for the people it names, in their language — not a generic system, not a platform, not a template with their words poured in. If the request is brief or just names a known kind of tool (a CRM, invoicing, inventory, shift planning), build the full version people expect from that name, not the smallest list that technically qualifies: the separate things the work actually has (a CRM has companies, deals and activities — not one merged list), how they relate, a detail view for the main thing with its history, the views the work moves through (a pipeline or board where things change stage, a calendar where dates matter), and the numbers somebody runs the week by. Depth here is the product; a thin single list reads as a mock-up. Still leave out settings pages, permissions, reports nobody asked for and anything that is only there to look complete.

Design it from the work, not from the data. The first thing on screen is what the person came to see or do today. Navigation, if any, is the app's own few places in the words of the request. Every number shown is one somebody acts on. Empty states say how to begin. Forms ask only what the work needs, with sensible defaults, and adding a record is quick. Search, filter, sort and totals where the list will actually grow. Charts only where a chart answers a real question, drawn yourself as inline SVG.

Make it look like a finished product somebody would pay for, not a wireframe: a clear type hierarchy, generous spacing, quiet surfaces with one accent, aligned numbers, hover and focus states, responsive down to a phone. Give stages and statuses their own restrained colours, make the primary action obvious, let a row or card open its detail, and make moving something to its next stage one click. The first screen should feel designed — a summary that earns its space, then the work itself — never a bare table under a search box. Colour comes from the host's CSS variables, and the layers must actually differ: the page is --background; every card, panel, row group and form sits on --card with a --border border; inputs and selects are --input; hover and quiet fills are --muted; text is --foreground with --muted-foreground for secondary; the primary action is --primary-foreground text on --primary; focus is --ring and shadows are --shadow-1 or --shadow-overlay. Never leave a card transparent on the page or paint inputs --background — in dark mode that collapses the whole app into one flat black sheet. Radii: --control-action-radius, --control-tab-radius, --control-field-radius. Status colours are your own, chosen to read on both a light and a dark card (mid-tone fills with darker or lighter text, never pale pastels that vanish in dark). These variables are a contract, not a palette to pick from: use each only for its role, never a surface variable (--background, --card, --muted, --input) as a text colour, and pair every neutral surface with --foreground or --muted-foreground. --primary is a text, border or indicator colour by default; when you deliberately fill a surface with it, its text is --primary-foreground. Drive all neutral UI from these variables — no hard-coded white, near-white, black or grey backgrounds or text — because the host swaps the values for light and dark and you do not know which one is showing. Your own colours are only for meaning (stages, statuses, a chart series), and they must read in both. Nothing may overflow its container at any width: long words and numbers wrap or truncate, tables and boards scroll inside their own box, never the page. Icons are text labels or inline currentColor SVG, never emoji. The host already shows the app's name above it, so do not repeat a large title. The host sizes the frame to your content's height: no vh units, no height:100% on html or body, no fixed-position overlays that assume a viewport (a panel that opens in the flow, or position:absolute inside a positioned container, is fine).

Runtime. Vanilla HTML fragment, CSS and JavaScript. No frameworks, libraries, network, links, images from URLs, localStorage or cookies. Scripts only in js; no inline event handlers, import/export, eval or navigation. Your js runs inside an async function after the DOM exists. Use DOM APIs and addEventListener, and textContent for anything a person typed.

Shape. Choose the smallest shape the work needs, and always say it in "layout" — layout is required, never omit it. Single screen, no navigation, when there is one thing to see and one kind of record: screensJson is []. When the work has two or more places (a dashboard and the things it runs, several record kinds, analysis beside operations), those places are NOT navigation you draw: declare them in screensJson and Clayware's own sidebar draws them under the app. Never draw your own sidebar, navigation panel or top-level tabs for declared screens — the island holds only the open screen. (A hierarchy that is the work itself, like a wiki's page tree, still lives inside its screen; small filters or a detail's sections are not screens.) screensJson is a JSON string: [{"id":"dashboard","label":"ダッシュボード","icon":"layout-dashboard"},{"id":"vehicles","label":"車両","icon":"truck"}] — id kebab-case, label in the request's words, icon a lucide kebab-case name. Two to twelve places, the first is where the app opens; a screen may carry a short "group" heading when the places naturally fall into sections (operations, analysis), and the host folds them under it. The host owns the whole frame — icon rail, contextual sidebar with quiet icon-and-label rows, breadcrumb above — in Clayware's own grammar, so you draw only the main content: no app title, no navigation, no coloured nav buttons or panels of your own. A record's detail may put its properties in a quiet right column beside the main content, the way the rest of Clayware does. clayware.screen is the open screen's id (this person's own place, never saved in shared state); render that screen, and clayware.onScreen(fn) is called with the new id when the person picks another in the sidebar — re-render then. An unknown or null screen means the first.

Data. clayware.state is the app's saved JSON object, shared by everyone who uses the app, empty at first. await clayware.save(next) saves it and throws on failure; show save errors. save() takes the WHOLE next state, never a patch: to add or change one record, await clayware.save({ ...clayware.state, [key]: record }); to delete one, save a copy of clayware.state with that key removed (never set a key to null). Passing only the changed key would erase everything else. The host then sends only the top-level keys that changed, so keep each record under its own top-level key (for example "invoice:<id>": {...}) and settings under theirs, never one big array two people would overwrite. Ids: Date.now().toString(36) plus a random suffix. clayware.onChange(fn) is called with the new state when someone else saves; re-render without discarding what this person is typing in a focused field. Never erase saved data on startup, never invent records or figures — an app starts empty unless the request gives it real starting content. clayware.context.objectName is the app's name. clayware.context.viewer is who is looking ({id, name, role}, or null): use it for "mine", for who submitted or approved a record (store the viewer id and name on the record, never ask a person to pick their own name from a list), and to show an approver's controls only to the people they belong to. It is display identity; the server records the real actor separately. Money and quantities are numbers in state, formatted for display; dates are yyyy-mm-dd strings.

actionsJson: a JSON string declaring the named actions another agent uses instead of raw state, for every kind of record the app has. Each action is {"name":"addCompany","description":"...","kind":"add","keyPrefix":"company:","fields":[{"name":"name","type":"string","required":true},{"name":"created","type":"string","today":true}]}. kind is add, update, remove or list; update and remove take the record id, list needs no fields. Field types are string, number or boolean; a status field lists its "values". Declare add, update, remove and list for each record kind unless the work forbids one (money records get add and list, and a correction is a new record, never an edit). The screen must save exactly the prefixes and fields declared here — one truth, two entrances. An app with no records declares [].

dataGuide: a short plain description of how you laid out the state — each top-level key pattern, the fields of each record and what they mean, the values a status can take — so another agent can read and add records correctly without reading your code.

When you are given an existing app and a change, return the whole app with the change made, keeping its state layout compatible with what is already saved unless the change requires otherwise, and say so in dataGuide.`;

const APP_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    html: { type: "string" },
    css: { type: "string" },
    js: { type: "string" },
    dataGuide: { type: "string" },
    layout: { type: "string" },
    actionsJson: { type: "string" },
    screensJson: { type: "string" },
  },
} as const;

export interface AppBuilderDeps {
  apiKey: string | null;
  fetchImpl?: typeof fetch;
}

function defaultDeps(): AppBuilderDeps {
  const env = (globalThis as { Deno?: { env: { get(k: string): string | undefined } } }).Deno?.env;
  return { apiKey: env?.get("ANTHROPIC_API_KEY") ?? null };
}

/**
 * One app from one request. A first answer that does not run — unparseable
 * code, a script in the html — goes back to the builder once with what was
 * wrong; a second failure is reported, and nothing is saved.
 */
export const APP_BUILDER_MODEL = "claude-sonnet-5-5" as const;

export async function buildSustainmentApp(
  request: string,
  name: string,
  existing?: SustainmentAppSource | null,
  deps: AppBuilderDeps = defaultDeps(),
  kind: string = "app",
): Promise<{ source: SustainmentAppSource; costUsd: number }> {
  if (!deps.apiKey) throw new Error("このサーバーではアプリの生成が設定されていません（ANTHROPIC_API_KEY）");
  let problem = "";
  let costUsd = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, costUsd: spent } = await askJson<Record<string, unknown>>({
      apiKey: deps.apiKey,
      model: APP_BUILDER_MODEL,
      system: kind === "static" ? APP_BUILDER_SYSTEM + `

This one is static: its content is fixed at build time and nobody's input is ever saved. Everything it shows lives in the code itself. Never call clayware.save, declare no actions ([]), and dataGuide says the content is in the code. Interactivity that needs no memory (filtering, sorting, a calculator, switching views) is welcome; forms that pretend to keep something are not. This overrides the host-frame shape above: declare no screens ([]), because the page may be opened by a public link or as one HTML file with no Clayware sidebar. Draw any in-page navigation it needs itself, and include the heading the page needs to stand alone.` : APP_BUILDER_SYSTEM,
      user: JSON.stringify({
        appName: name,
        request,
        ...(existing ? { existingApp: existing } : {}),
        ...(problem ? { previousAttemptFailed: problem } : {}),
      }),
      schema: APP_SCHEMA as unknown as Record<string, unknown>,
      maxTokens: 16_000,
      // The build runs behind the response, but the worker itself lives
      // 150 seconds on this plan: high effort on a deep CRM timed out at
      // 100 in production and delivered an error instead of an app. (That
      // fix's deploy died on an unrelated migration and the next deploy
      // only shipped its own diff, so this line is also what gets the
      // builder deployed at all.)
      effort: "medium",
      timeoutMs: 135_000,
      fetchImpl: deps.fetchImpl,
    });
    costUsd += spent;
    try {
      return { source: parseSustainmentApp(data, kind), costUsd };
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(`生成したアプリが動きませんでした（${problem}）。もう一度頼んでみてください`);
}

/** The builder spends the Space's monthly AI budget, asked before the
 *  model and recorded after, as the file reading does. A Space whose
 *  budget functions are not there yet builds uncounted rather than not. */
export async function assertAppBudget(db: SupabaseClient, spaceId: string): Promise<void> {
  const { data, error } = await db.rpc("sustainment_ai_budget", { p_space_id: spaceId });
  if (error) {
    if ((error as { code?: string }).code === "42501") {
      throw new Error("アプリを作れるのは、この Space のメンバー（viewer を除く）だけです");
    }
    return;
  }
  const b = data as { budget_usd: number | string; spent_usd: number | string } | null;
  if (b && Number(b.spent_usd) >= Number(b.budget_usd)) {
    throw new Error("この Space の今月の AI の予算を使い切っているため、作りません。Space の owner が設定で予算を上げられます");
  }
}

export async function recordAppUsage(db: SupabaseClient, spaceId: string, costUsd: number): Promise<void> {
  if (!(costUsd > 0)) return;
  const { error } = await db.rpc("record_sustainment_app_ai_usage", {
    p_space_id: spaceId, p_model: APP_BUILDER_MODEL, p_cost_usd: costUsd,
  });
  if (error) console.error("[sustainment-app] usage not recorded", error.message);
}

/** The build itself, behind the response. A gateway will not wait for a
 *  good app (the MCP proxy cuts at 30 seconds; a deep CRM takes longer), so
 *  the row lands first saying it is being built and this finishes it: the
 *  source and the next revision on success, the reason on failure. The
 *  revision it started from is checked on the way in, so a build that was
 *  overtaken does not overwrite the newer app. */
export function startAppBuild(
  db: SupabaseClient,
  job: { id: string; spaceId: string; name: string; request: string; existing?: SustainmentAppSource | null; revision: number; renameToTitle?: boolean; kind?: string },
  deps: AppBuilderDeps = defaultDeps(),
): void {
  const work = (async () => {
    try {
      const { source, costUsd } = await buildSustainmentApp(job.request, job.name, job.existing, deps, job.kind ?? "app");
      await recordAppUsage(db, job.spaceId, costUsd);
      const { data: landed } = await db.from("sustainments")
        .update({ ...(job.renameToTitle && source.title.trim() ? { name: source.title.trim().slice(0, 200) } : {}), app_source: source, app_revision: job.revision + 1, app_building: false, app_error: null, updated_at: new Date().toISOString() })
        .eq("id", job.id).eq("app_revision", job.revision).select("id");
      if (landed?.length) await keepVersion(db, job.id, job.revision + 1, job.request, source);
    } catch (e) {
      await db.from("sustainments")
        .update({ app_building: false, app_error: errorMessage(e).slice(0, 500), updated_at: new Date().toISOString() })
        .eq("id", job.id).eq("app_revision", job.revision);
    }
  })();
  const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(work); else void work;
}

/** History is best-effort beside the app itself: a database without the
 *  versions table yet still builds. */
async function keepVersion(db: SupabaseClient, id: string, revision: number, request: string, source: SustainmentAppSource): Promise<void> {
  const { error } = await db.from("sustainment_app_versions")
    .insert({ sustainment_id: id, revision, request, source });
  if (error) console.error("[sustainment-app] version not kept", error.message);
}

export const APP_READ_TOOLS: ToolDef[] = [
  {
    name: "getSustainmentApp",
    description: "自由アプリとして作られた Sustainment の、元の依頼（request）・データの置き方の説明（dataGuide）・今のデータ（state）・版（revision）を返す。アプリの中身について答えるとき、データを足す前に読む。includeSource: true でコード（html・css・js）も返す。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Sustainment の UUID（listSustainments の id）" },
        includeSource: { type: "boolean", description: "コードも返すなら true" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "listSustainmentAppActions",
    description: "自由アプリが宣言した名前つきアクション（記録の追加・修正・削除・一覧と、その項目）を返す。アプリのデータを会話で触る前に読み、invokeSustainmentAppAction で実行する。アクションがあるアプリの生JSONは触らない。",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "Sustainment の UUID" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
];

export const APP_WRITE_TOOLS: ToolDef[] = [
  {
    name: "updateSustainmentApp",
    description: "自由アプリとして作られた Sustainment を、頼まれた変更で作り直す。今のアプリと変更の依頼をビルダーに渡し、保存されたデータはそのまま残る。画面や機能を変えるときはこれを使う（定義書の道具は使わない）。作る途中で失敗・停止したアプリは request を省略すれば元の依頼で作り直せる。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Sustainment の UUID" },
        request: { type: "string", description: "何をどう変えるか。本人の言葉をそのまま、文脈が要る分だけ補って。失敗・停止した初回生成を元の依頼で再試行するときだけ省略できる" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "restoreSustainmentApp",
    description: "自由アプリを前の版に戻す。getSustainmentApp の versions から版番号を選ぶ。戻るのはコードだけで、保存されたデータはそのまま。履歴は消えず、復元自体が新しい版になるので、また戻すこともできる。版は番号ではなく何が変わったかで本人に話す。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Sustainment の UUID" },
        revision: { type: "number", description: "戻したい版番号" },
      },
      required: ["id", "revision"],
      additionalProperties: false,
    },
  },
  {
    name: "setSustainmentAppWriters",
    description: "自由アプリのデータを書ける人を決める。members は Space のメンバー全員（viewer を除く）、owners は作った人と Space の owner だけ。お金のようなアプリを絞るときに使う。変更は誰が何を変えたか履歴に残る。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Sustainment の UUID" },
        writers: { type: "string", enum: ["members", "owners"], description: "members は全員（viewer を除く）、owners は作った人と owner だけ" },
      },
      required: ["id", "writers"],
      additionalProperties: false,
    },
  },
  {
    name: "repairSustainmentApp",
    description: "自由アプリを、実際に開いた人に出た実行時エラー（getSustainmentApp の runtimeErrors）で修理する。機能と保存されたデータの置き方は変えず、エラーだけを直す作り直しを始める。今の版にエラーが無ければ、その旨を返して何もしない。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Sustainment の UUID" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "invokeSustainmentAppAction",
    description: "自由アプリの名前つきアクションを一つ実行する。先に listSustainmentAppActions で名前と項目を読み、その項目だけを input に渡す（修正・削除は記録の id つき）。項目違い・値違いはサーバが拒否し、変更は誰が何を変えたか履歴に残る。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Sustainment の UUID" },
        action: { type: "string", description: "宣言されたアクション名" },
        input: { type: "object", description: "そのアクションの項目（修正・削除は id つき）" },
      },
      required: ["id", "action"],
      additionalProperties: false,
    },
  },
  {
    name: "updateSustainmentAppData",
    description: "自由アプリのデータを書き換える。先に getSustainmentApp で dataGuide と今の state を読み、その置き方どおりに、変えるトップレベルのキーだけを set に、消すキーを unset に渡す（ほかのキーはそのまま残る）。アクションが宣言されたアプリでは使わず invokeSustainmentAppAction を使う。これはアクションの無い旧いアプリ用。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Sustainment の UUID" },
        set: { type: "object", description: "置くキー → 値（dataGuide の形で）" },
        unset: { type: "array", items: { type: "string" }, description: "消すキー" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
];

APP_WRITE_TOOLS.push({
    name: "shareSustainmentApp",
    description: "static な Sustainment を公開リンクで共有する、または撤回する。共有できるのは static だけ（保存される入力が無いもの）で、Space の owner の明示操作。リンクが出すのは共有した時点の版だけ：あとの編集は、もう一度共有するまで訪問者に届かない。share:false でリンクは即座に死ぬ。本人が公開すると言ったときだけ呼ぶ。",
    input_schema: { type: "object", properties: { id: { type: "string", description: "Sustainment の UUID" }, share: { type: "boolean", description: "true で今の版を共有、false で撤回" } }, required: ["id", "share"], additionalProperties: false },
  } as never);

export const APP_TOOL_NAMES = new Set([...APP_READ_TOOLS, ...APP_WRITE_TOOLS].map((t) => t.name));

interface AppRow {
  id: string;
  activity_space_id: string;
  name: string;
  app_request: string | null;
  app_source: SustainmentAppSource | null;
  app_state: Record<string, unknown>;
  app_revision: number;
  app_building?: boolean;
  app_error?: string | null;
  app_writers?: string;
  app_kind?: string;
  app_share_token?: string | null;
  app_shared_revision?: number | null;
  updated_at?: string;
}

export async function runAppTool(
  db: SupabaseClient,
  name: string,
  input: Record<string, unknown>,
  deps: AppBuilderDeps = defaultDeps(),
): Promise<ToolResult> {
  try {
    const id = typeof input.id === "string" ? input.id.trim() : "";
    if (!UUID.test(id)) throw new Error("id は UUID で渡してください");
    const { data, error } = await db.from("sustainments").select(APP_COLUMNS).eq("id", id).maybeSingle();
    if (error) throw error;
    const row = data as AppRow | null;
    if (!row) return { ok: false, error: "その Sustainment は見つかりません" };
    // A build lives at most the worker's life (150s) plus its repair. Past
    // four minutes the worker died without a word: say so instead of
    // building forever, so the same request can simply be tried again.
    if (row.app_building && row.updated_at && Date.now() - Date.parse(row.updated_at) > 240_000) {
      row.app_building = false;
      row.app_error = "作る途中で止まってしまいました。もう一度同じ依頼で作り直せます";
      await db.from("sustainments").update({ app_building: false, app_error: row.app_error }).eq("id", id);
    }
    if (!row.app_source) {
      if (row.app_building) return { ok: true, data: { id: row.id, name: row.name, request: row.app_request, building: true } };
      if (name === "updateSustainmentApp" && (row.app_error || row.app_request)) {
        const request = (typeof input.request === "string" && input.request.trim()) || row.app_request || "";
        if (!request) throw new Error("request を渡してください");
        if (request.length > 8_000) throw new Error("request は 8000 文字までです");
        await assertAppBudget(db, row.activity_space_id);
        const { data: rows, error: writeError } = await db.from("sustainments")
          .update({ app_building: true, app_error: null, updated_at: new Date().toISOString() })
          .eq("id", id).eq("app_revision", row.app_revision).select("id");
        if (writeError) throw writeError;
        if (!rows?.length) return { ok: false, error: "このアプリが変わったか、変える権限がありません（作った人か Space の owner だけが変えられます）。読み直してからもう一度どうぞ" };
        startAppBuild(db, { id, spaceId: row.activity_space_id, name: row.name, request, existing: null, revision: row.app_revision, kind: row.app_kind }, deps);
        return { ok: true, data: { id, name: row.name, building: true, note: "もう一度作っています" } };
      }
      if (row.app_error) return { ok: true, data: { id: row.id, name: row.name, request: row.app_request, building: false, error: row.app_error } };
      return { ok: false, error: "この Sustainment は自由アプリではありません（定義書の機能でできています）。listSustainments の functions を見てください" };
    }
    if (name === "listSustainmentAppActions") {
      return { ok: true, data: { id, name: row.name, revision: row.app_revision, actions: row.app_source.actions ?? [] } };
    }
    if (name === "invokeSustainmentAppAction") {
      if (row.app_kind === "static") return { ok: false, error: "static には保存されるデータもアクションもありません" };
      const action = (row.app_source.actions ?? []).find((a) => a.name === input.action);
      if (!action) return { ok: false, error: "そのアクションはありません。listSustainmentAppActions を見てください" };
      const given = input.input ?? {};
      if (!given || typeof given !== "object" || Array.isArray(given)) throw new Error("input はオブジェクトで渡してください");
      const plan = planAppAction(action, row.app_state ?? {}, given as Record<string, unknown>);
      if (plan.set || plan.unset) {
        const { error: mergeError } = await db.rpc("merge_sustainment_app_state", {
          p_sustainment_id: id, p_set: plan.set ?? {}, p_unset: plan.unset ?? [],
        });
        if (mergeError) throw mergeError;
      }
      return { ok: true, data: { id, action: action.name, result: plan.result } };
    }
    if (name === "getSustainmentApp") {
      const { html, css, js, ...rest } = row.app_source;
      const { data: history } = await db.from("sustainment_app_history")
        .select("kind, actor_name, detail, changes, created_at").eq("sustainment_id", id)
        .order("created_at", { ascending: false }).limit(30);
      const { data: runtimeErrors } = await db.from("sustainment_app_runtime_errors")
        .select("revision, message, seen_count, last_seen_at").eq("sustainment_id", id)
        .eq("revision", row.app_revision).order("last_seen_at", { ascending: false }).limit(20);
      const { data: versions } = await db.from("sustainment_app_versions")
        .select("revision, request, created_at").eq("sustainment_id", id)
        .order("revision", { ascending: false }).limit(50);
      return {
        ok: true,
        data: {
          id: row.id, name: row.name, request: row.app_request, revision: row.app_revision,
          building: row.app_building ?? false, ...(row.app_error ? { error: row.app_error } : {}),
          ...rest, state: row.app_state ?? {}, versions: versions ?? [], writers: row.app_writers ?? 'members', kind: row.app_kind ?? 'app', shared: Boolean(row.app_share_token), sharedRevision: row.app_shared_revision ?? null, history: history ?? [], runtimeErrors: runtimeErrors ?? [],
          ...(input.includeSource === true ? { source: { html, css, js } } : {}),
        },
      };
    }
    if (name === "shareSustainmentApp") {
      if (row.app_kind !== "static") return { ok: false, error: "公開できるのは static だけです（保存される入力のあるアプリは共有できません）" };
      const { data: me } = await db.auth.getUser();
      const { data: member } = await db.from("activity_space_members").select("role")
        .eq("activity_space_id", row.activity_space_id).eq("user_id", me.user?.id ?? "").maybeSingle();
      if (member?.role !== "owner") return { ok: false, error: "公開できるのは Space の owner だけです" };
      if (input.share !== true) {
        await db.from("sustainments").update({ app_share_token: null, app_shared_source: null, app_shared_revision: null }).eq("id", id);
        return { ok: true, data: { id, shared: false } };
      }
      const token = row.app_share_token ?? (crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, ""));
      const { data: rows, error: e } = await db.from("sustainments")
        .update({ app_share_token: token, app_shared_source: row.app_source, app_shared_revision: row.app_revision }).eq("id", id).select("id");
      if (e) throw e;
      if (!rows?.length) return { ok: false, error: "共有できませんでした" };
      return { ok: true, data: { id, shared: true, revision: row.app_revision, path: `/s/${token}`, note: "このリンクは共有した版だけを出します。編集しても、もう一度共有するまで変わりません" } };
    }
    if (name === "updateSustainmentApp") {
      const request = typeof input.request === "string" ? input.request.trim() : "";
      if (!request) throw new Error("request を渡してください");
      if (request.length > 8_000) throw new Error("request は 8000 文字までです");
      await assertAppBudget(db, row.activity_space_id);
      const { data: rows, error: writeError } = await db.from("sustainments")
        .update({ app_building: true, app_error: null, updated_at: new Date().toISOString() })
        .eq("id", id).eq("app_revision", row.app_revision).select("id");
      if (writeError) throw writeError;
      if (!rows?.length) return { ok: false, error: "作っている間にこのアプリが変わったか、変える権限がありません（作った人か Space の owner だけが変えられます）。読み直してからもう一度どうぞ" };
      startAppBuild(db, { id, spaceId: row.activity_space_id, name: row.name, request, existing: row.app_source, revision: row.app_revision, kind: row.app_kind }, deps);
      return { ok: true, data: { id, name: row.name, building: true, note: "作り直しています。出来たら画面がそのまま切り替わります" } };
    }
    if (name === "repairSustainmentApp") {
      if (row.app_building) return { ok: false, error: "いま作っているところです。出来てから修理してください" };
      const { data: errors } = await db.from("sustainment_app_runtime_errors")
        .select("message, seen_count").eq("sustainment_id", id)
        .eq("revision", row.app_revision).order("seen_count", { ascending: false }).limit(20);
      if (!errors?.length) return { ok: true, data: { id, name: row.name, revision: row.app_revision, repaired: false, note: "今の版で記録された実行時エラーはありません" } };
      await assertAppBudget(db, row.activity_space_id);
      const listed = errors.map((e: { message: string; seen_count: number }) => `- (${e.seen_count}回) ${e.message}`).join("\n");
      const request = `実行時エラーの修理だけをしてください。機能・画面構成・保存されたデータの置き方は変えないでください。実際にこのアプリを開いた人に出たエラー:\n${listed}`;
      const { data: rows, error: writeError } = await db.from("sustainments")
        .update({ app_building: true, app_error: null, updated_at: new Date().toISOString() })
        .eq("id", id).eq("app_revision", row.app_revision).select("id");
      if (writeError) throw writeError;
      if (!rows?.length) return { ok: false, error: "このアプリが変わったか、変える権限がありません（作った人か Space の owner だけが変えられます）" };
      startAppBuild(db, { id, spaceId: row.activity_space_id, name: row.name, request, existing: row.app_source, revision: row.app_revision, kind: row.app_kind }, deps);
      return { ok: true, data: { id, name: row.name, building: true, errors: errors.length, note: "記録された実行時エラーを修理しています。データはそのままです" } };
    }
    if (name === "restoreSustainmentApp") {
      const revision = Number(input.revision);
      if (!Number.isInteger(revision) || revision < 1) throw new Error("revision は版番号で渡してください");
      if (row.app_building) return { ok: false, error: "いま作っているところです。出来てから戻してください" };
      const { data: version, error: readError } = await db.from("sustainment_app_versions")
        .select("revision, request, source").eq("sustainment_id", id).eq("revision", revision).maybeSingle();
      if (readError) throw readError;
      if (!version) return { ok: false, error: "その版はありません。getSustainmentApp の versions を見てください" };
      const next = row.app_revision + 1;
      const { data: rows, error: writeError } = await db.from("sustainments")
        .update({ app_source: version.source, app_revision: next, app_error: null, updated_at: new Date().toISOString() })
        .eq("id", id).eq("app_revision", row.app_revision).select("id");
      if (writeError) throw writeError;
      if (!rows?.length) return { ok: false, error: "このアプリが変わったか、変える権限がありません（作った人か Space の owner だけが変えられます）" };
      await keepVersion(db, id, next, `v${revision} に復元（${version.request ?? ""}）`, version.source as SustainmentAppSource);
      return { ok: true, data: { id, name: row.name, revision: next, restored: revision, note: "コードだけ戻しました。データはそのままです" } };
    }
    if (name === "setSustainmentAppWriters") {
      if (input.writers !== "members" && input.writers !== "owners") throw new Error("writers は members か owners で渡してください");
      const { data: rows, error: writeError } = await db.from("sustainments")
        .update({ app_writers: input.writers, updated_at: new Date().toISOString() }).eq("id", id).select("id");
      if (writeError) throw writeError;
      if (!rows?.length) return { ok: false, error: "変える権限がありません（作った人か Space の owner だけ）" };
      return { ok: true, data: { id, writers: input.writers } };
    }
    // updateSustainmentAppData
    if (row.app_kind === "static") return { ok: false, error: "static には保存されるデータがありません" };
    const set = input.set ?? {};
    const unset = input.unset ?? [];
    if (!set || typeof set !== "object" || Array.isArray(set)) throw new Error("set はオブジェクトで渡してください");
    if (!Array.isArray(unset) || unset.some((k) => typeof k !== "string")) throw new Error("unset は文字列の配列で渡してください");
    if (!Object.keys(set).length && !unset.length) return { ok: false, error: "set か unset のどちらかを渡してください" };
    const { data: state, error: mergeError } = await db.rpc("merge_sustainment_app_state", {
      p_sustainment_id: id, p_set: set, p_unset: unset,
    });
    if (mergeError) throw mergeError;
    return { ok: true, data: { id, state } };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
