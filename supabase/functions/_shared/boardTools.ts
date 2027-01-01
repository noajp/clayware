import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { basisErrorText, bindBasis } from "./elementBasis.ts";
import { beginHandoff, completeHandoff, HANDOFF_PROPERTY, parseHandoff } from "./handoff.ts";
import { linkOf, placedFilesOf } from "./recordLinks.ts";
import { inSpace, spaceSelect, withoutSpaceJoin } from "./spaceScope.ts";

// Board tools — Object / Element / Sub-element reads and writes that
// run with the caller's JWT, so RLS decides what each call can see and touch.
//
// Shared by the in-app Copilot (clayware-copilot) and the MCP server
// (clayware-mcp). Each entry exposes the subset it wants by name; a write the
// entry does not list cannot be reached from it.

export type ToolDef = {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  /** Validated example inputs (tools-13) shown in schema-violation hints. */
  examples?: Record<string, unknown>[];
};

export type ToolResult =
  | {
    ok: true;
    data: unknown;
    meta?: { rows?: number; nextOffset?: number | null; total?: number | null };
    /** Pictures the result carries (readFile on an image), base64. An entry that can show them passes them on. */
    images?: { mimeType: string; data: string }[];
  }
  | {
    ok: false;
    error: string;
    /** The caller may not do it (the API answers 403), when the words alone do not say so. */
    refused?: true;
  };

/**
 * Who is writing. `agent` is the AI's label ("Clayware Copilot",
 * "Claude Code (MCP)"): the comment author, and named in each Activity line.
 * `userId` is the person whose JWT the call runs under, so a comment stays
 * traceable to who delegated it.
 */
export interface BoardActor {
  agent: string;
  userId: string | null;
  /** A person at the app's own screens, not an AI or a script acting for
   *  them: only clayware-api says so, for a signed-in session (never a token). */
  person?: boolean;
}

/** The verbs an Element can ask for (elements.action); the first four only a
 *  person carries. Same table as web Function/shared/elementActionKinds.ts. */
export const ELEMENT_ACTIONS = ["judge", "decide", "approve", "answer", "plan", "research", "create", "execute", "verify", "report", "send", "delegate", "monitor"] as const;
export const HUMAN_ELEMENT_ACTIONS = ["judge", "decide", "approve", "answer"] as const;

/** Pure. True when an Element's action verb is reserved for a human (D3b). */
export function isHumanElementAction(action: unknown): boolean {
  return typeof action === "string" && (HUMAN_ELEMENT_ACTIONS as readonly string[]).includes(action);
}
const ACTION_SCHEMA = {
  type: "string",
  enum: [...ELEMENT_ACTIONS],
  description: "求める行動。judge（選択肢を量る）/ decide（決めて確定させる）/ approve（承認）/ answer（人にしか分からないことを答える）は人だけ。ほかは AI もできる",
};

/** Pure. A valid action, null to clear, or an error. */
export function actionOf(v: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (v === null) return { ok: true, value: null };
  return typeof v === "string" && (ELEMENT_ACTIONS as readonly string[]).includes(v)
    ? { ok: true, value: v }
    : { ok: false, error: `action must be one of ${ELEMENT_ACTIONS.join(" / ")}` };
}

/** Pure. Why a date field is not a calendar day ('YYYY-MM-DD' or null to
 *  clear), or null when every listed field present is one. */
export function dateFieldsError(input: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const k of keys) {
    const v = input[k];
    if (v === undefined || v === null) continue;
    const s = String(v);
    const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null;
    if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return `${k} must be YYYY-MM-DD (or null to clear)`;
  }
  return null;
}

/** Pure. Why a start comes after its due day, or null. */
export function spanError(start: unknown, due: unknown): string | null {
  return typeof start === "string" && typeof due === "string" && start > due ? "start_date must not be after due_date" : null;
}

/** The colours a label, an Object or an Element can wear: web
 *  Function/shared/labelColor.ts LABEL_PALETTE keys. */
export const PALETTE_KEYS = ["grey", "darkgrey", "purple", "teal", "green", "yellow", "orange", "pink", "red"] as const;

/** Pure. Why an icon string is not one the app draws, or null. Same forms
 *  as web Function/shared/itemIcon/itemIconValue.ts: 'glyph:<Name>',
 *  'lucide:<kebab-name>', an emoji, or null for the default. */
export function iconError(v: unknown): string | null {
  if (v === null) return null;
  const s = String(v ?? "").trim();
  if (/^glyph:[A-Z][A-Za-z0-9]*$/.test(s) || /^lucide:[a-z0-9]+(-[a-z0-9]+)*$/.test(s)) return null;
  if (s && s.length <= 16 && !/[A-Za-z0-9<>]/.test(s)) return null;
  return "icon must be 'glyph:<Name>', 'lucide:<kebab-name>', an emoji, or null";
}

/** Pure. Why a colour is not a palette key or '#rrggbb', or null. */
export function colorError(v: unknown): string | null {
  if (v === null) return null;
  const s = String(v ?? "");
  return (PALETTE_KEYS as readonly string[]).includes(s) || /^#[0-9a-fA-F]{6}$/.test(s)
    ? null : `color must be one of ${PALETTE_KEYS.join(" / ")}, '#rrggbb', or null`;
}

const OBJECT_LOOK = {
  start_date: { type: "string", description: "ISO 8601 YYYY-MM-DD。Timeline の帯の始まり。null で解除" },
  due_date: { type: "string", description: "ISO 8601 YYYY-MM-DD。Timeline の帯の終わり。null で解除" },
  icon: { type: "string", description: "'glyph:<Name>'（Clayware のアイコン）/ 'lucide:<kebab-name>' / 絵文字。null で既定の Object アイコン" },
  color: { type: "string", description: `アイコンの色。${PALETTE_KEYS.join(" / ")} か '#rrggbb'。null で既定` },
  type: { type: "string", description: "Object type 名（この Space に既存のもの推奨）" },
  leadWorkerId: { type: "string", description: "Lead（担当者）の Worker UUID。null で外す" },
};

/** Pure. The objects-row patch an Object tool's input asks for, or why not. */
export function objectPatch(input: Record<string, unknown>): { ok: true; patch: Record<string, unknown> } | { ok: false; error: string } {
  const patch: Record<string, unknown> = {};
  for (const k of ["name", "prefix", "description", "start_date", "due_date", "icon", "color", "type"]) {
    if (input[k] !== undefined) patch[k] = input[k];
  }
  if (input.leadWorkerId !== undefined) patch.lead_id = input.leadWorkerId;
  const error = dateFieldsError(patch, ["start_date", "due_date"]) ?? spanError(patch.start_date, patch.due_date)
    ?? (patch.icon !== undefined ? iconError(patch.icon) : null)
    ?? (patch.color !== undefined ? colorError(patch.color) : null);
  return error ? { ok: false, error } : { ok: true, patch };
}

/** Why a Worker cannot lead an Object of that Space, or null. The Space
 *  boundary an assignee keeps (worker_assignable) holds for a Lead too: the
 *  database's list of who can be assigned decides. */
async function leadRefusal(supabase: SupabaseClient, spaceId: string | null, workerId: unknown): Promise<string | null> {
  if (workerId === undefined || workerId === null) return null;
  const { data, error } = await supabase
    .rpc("list_assignable_workers", { p_space_id: spaceId, p_element_id: null })
    .select("id");
  if (error) throw error;
  const rows = (Array.isArray(data) ? data : data ? [data] : []) as { id: string }[];
  return rows.some((w) => w.id === String(workerId))
    ? null
    : "This Worker can't lead this Object: it is in another Space or inactive. listWorkers with objectId returns who can.";
}

/** Pure. The one Space a new Object is made in: what the call names (its
 *  Space, its Portfolio's) and the Space the entry works in have to agree. */
export function newObjectSpace(
  named: { spaceId: string | null; portfolioSpaceId: string | null },
  entrySpaceId: string | null,
): { ok: true; spaceId: string } | { ok: false; error: string } {
  const spaces = [...new Set([named.spaceId, named.portfolioSpaceId, entrySpaceId].filter((s): s is string => !!s))];
  if (spaces.length > 1) return { ok: false, error: "spaceId・initiativeId・開いている Space が、別々の Space を指しています" };
  return spaces.length
    ? { ok: true, spaceId: spaces[0] }
    : { ok: false, error: "どの Space に作るかを spaceId で渡してください（getMe の spaces で分かります）" };
}

export const BOARD_TOOLS: ToolDef[] = [
  {
    name: "listObjects",
    description: "Object 一覧（description を含む）。spaceId を省略すると、ユーザーに見える全 Space のものを返す。アーカイブした Object は含まない。",
    input_schema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "この Space のものに絞る（Space UUID）" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "getObject",
    description: "Object 単体の詳細（description / 期間 / アイコンと色 / type / Lead / 結び付いた Portfolio / 配下の Element のステータス別件数 / アプリで開く url）。description に置かれたファイル（画像など）は placedFiles に並び、readFile で読める。Element の一覧は listElements に objectId を渡して読む。",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "Object UUID または display_id" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "listElements",
    description: "Element を任意条件で一覧。既定 50 件、order_index asc。答えは { items, nextOffset, total }。続きは nextOffset を offset に渡す（null なら終わり）。自分の担当は assigneeWorkerId に \"me\"。",
    input_schema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "この Space のものに絞る（Space UUID）" },
        objectId: { type: "string", description: "Object UUID で絞る" },
        status: {
          type: "string",
          enum: ["backlog", "todo", "in_progress", "review", "done", "blocked", "cancelled"],
          description: "ステータスで絞る",
        },
        dueWithinDays: { type: "number", description: "今日から N 日以内に due のものに絞る" },
        overdueOnly: { type: "boolean", description: "true なら未完で due 過ぎたものだけ" },
        assigneeWorkerId: { type: "string", description: "この Worker が担当の Element だけ。\"me\" で接続している本人" },
        label: { type: "string", description: "このラベルが付いた Element だけ" },
        parentId: { type: "string", description: "この Element の Sub-element だけ（UUID または display_id）。\"none\" で親を持たない Element だけ" },
        updatedSince: { type: "string", description: "この日時（ISO 8601）以降に更新されたものだけ" },
        limit: { type: "number", description: "最大件数（既定 50、最大 200）" },
        offset: { type: "number", description: "前の答えの nextOffset" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "getElement",
    description: "Element 単体のフル詳細（Sub-element（この Element を親に持つ Element）/ labels / assignees / 所属 Object / 直近のコメント10件とコメントの総数 / アプリで開く url を含む）。description に置かれたファイル（画像など）は placedFiles に並び、readFile で読める。コメントをすべて読むときは listElementComments、変更履歴は getElementHistory。",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "Element UUID または ELE-NNN 形式の display_id" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "findByText",
    description: "title / description を部分一致検索する。クエリは短い日本語/英語 OK。",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "検索クエリ" },
        spaceId: { type: "string", description: "この Space のものに絞る（Space UUID）" },
        limit: { type: "number", description: "最大件数（既定 20、最大 100）" },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "getProgress",
    description: "スコープ内のステータス内訳・完了率・遅延件数を返す。Space か Object でスコープ指定。",
    input_schema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "この Space のものに絞る（Space UUID）" },
        objectId: { type: "string", description: "この Object のものに絞る（Object UUID）" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "getRecentActivity",
    description: "最新の Element 更新（status / title / due の変化）を返す。",
    input_schema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "この Space のものに絞る（Space UUID）" },
        objectId: { type: "string", description: "この Object のものに絞る（Object UUID）" },
        limit: { type: "number", description: "既定 20、最大 50" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "listWorkers",
    description: "担当にできる Worker の一覧。assignee 追加・削除の時にこの id を渡す。担当にできるのは Element と同じ Space の人と AI だけ。elementId を渡すと、その Element に実際に割り当てられる Worker だけを返す。引数なしなら、自分が属する Space 全体の Worker。",
    input_schema: {
      type: "object",
      properties: {
        elementId: { type: "string", description: "この Element に割り当てられる Worker だけ（uuid または display_id）" },
        objectId: { type: "string", description: "この Object の仕事を任せられる Worker に絞る" },
        spaceId: { type: "string", description: "この Space の Worker に絞る（Space UUID）" },
      },
      additionalProperties: false,
    },
  },

  // ── Write: Element ──────────────────────────────────────────────────────
  {
    name: "createElement",
    description: "Element を新規作成する。primary object_id を必須に取り、element_objects junction にも自動で 1 行入る。",
    input_schema: {
      type: "object",
      properties: {
        objectId: { type: "string", description: "親 Object UUID（必須）" },
        title: { type: "string", description: "Element タイトル（必須）" },
        description: { type: "string", description: "Element の詳細説明（Markdown 可）" },
        status: { type: "string", enum: ["backlog", "todo", "in_progress", "review", "done", "blocked", "cancelled"], description: "初期ステータス（既定 backlog）" },
        type: { type: "string", description: "Element type 名（この Space に既存のもの推奨）" },
        start_date: { type: "string", description: "ISO 8601 YYYY-MM-DD。Timeline の帯の始まり" },
        due_date: { type: "string", description: "ISO 8601 YYYY-MM-DD" },
        labels: { type: "array", items: { type: "string" }, description: "付けるラベル名の配列" },
        action: ACTION_SCHEMA,
        assigneeWorkerIds: { type: "array", items: { type: "string" }, description: "初期アサインの worker id 群" },
        approverWorkerIds: { type: "array", items: { type: "string" }, description: "この Element を承認する人の worker id 群。渡すと承認の手順が付き、その人の受信箱に届いて、承認するまで完了にできない。「〜さんに見せて承認をもらって」と頼まれたら使い、見てもらう資料は createDocument などでこの Element に置く。人だけで、作業する人（assigneeWorkerIds）とは別の人にする" },
        basisIntentIds: { type: "array", items: { type: "string" }, description: "この Element が何のためにあるか：根拠にする Portfolio の成功条件・前提・意思決定の intent id（getInitiative で読んだもの）。Portfolio が変わったとき、影響を受ける Element を見つけるのに使う" },
      },
      required: ["objectId", "title"],
      additionalProperties: false,
    },
  },
  {
    name: "updateElement",
    description: "Element を更新する。指定したフィールドだけ patch。status を done にすると progress=100 に正規化される。status を done / cancelled（終端）へ移すときは handoff（後継への引き継ぎ）が必須 — 後継なしには閉じられない。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Element id (UUID または ELE-NNN)" },
        title: { type: "string", description: "新しいタイトル" },
        description: { type: "string", description: "新しい説明（Markdown 可）" },
        status: { type: "string", enum: ["backlog", "todo", "in_progress", "review", "done", "blocked", "cancelled"], description: "新しいステータス" },
        type: { type: "string", description: "Element type 名" },
        start_date: { type: "string", description: "ISO 8601 YYYY-MM-DD。Timeline の帯の始まり。null で解除" },
        due_date: { type: "string", description: "ISO 8601 YYYY-MM-DD。null で解除" },
        estimated_hours: { type: "number", description: "見積もり工数（時間）" },
        progress: { type: "number", description: "進み具合（0〜100）。Timeline の帯に塗られる。done にすると 100、todo / backlog に戻すと消える" },
        labels: { type: "array", items: { type: "string" }, description: "ラベル名の配列（完全置き換え）" },
        action: ACTION_SCHEMA,
        handoff: HANDOFF_PROPERTY,
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "deleteElement",
    description: "Element を削除する。Sub-element（子の Element）と element_objects は CASCADE で消える（DB 制約に従う）。破壊的なので必ず予告してから呼ぶ。",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "Element id (UUID または ELE-NNN)" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "moveElement",
    description: "Element の primary object_id を変更する。element_objects の primary 行はトリガが追従し、他の multi-home 先は残る。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Element id (UUID または ELE-NNN)" },
        targetObjectId: { type: "string", description: "移動先 Object UUID" },
      },
      required: ["id", "targetObjectId"],
      additionalProperties: false,
    },
  },
  {
    name: "linkElementToObject",
    description: "Element を別 Object にも multi-home する（element_objects に追加）。既にリンク済みなら no-op。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Element id" },
        objectId: { type: "string", description: "追加先 Object UUID" },
      },
      required: ["id", "objectId"],
      additionalProperties: false,
    },
  },
  {
    name: "unlinkElementFromObject",
    description: "Element の multi-home リンクを 1 本解除する。それが唯一のホームなら拒否され、primary のホームなら残る別のホームが primary になる。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Element id" },
        objectId: { type: "string", description: "解除する Object UUID" },
      },
      required: ["id", "objectId"],
      additionalProperties: false,
    },
  },

  // ── Write: Sub-element (an Element under another) ───────────────────────
  {
    name: "createSubelement",
    description: "Sub-element を Element の下に作成する。Sub-element は親 Element（parent_id）を持つ普通の Element で、親と同じ Object に入る。",
    input_schema: {
      type: "object",
      properties: {
        elementId: { type: "string", description: "親 Element id" },
        title: { type: "string", description: "Sub-element のタイトル" },
      },
      required: ["elementId", "title"],
      additionalProperties: false,
    },
  },
  {
    name: "toggleSubelementComplete",
    description: "Sub-element を完了（status done）/ 再開（status todo）する。isCompleted を渡さない時は反転。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Sub-element の Element UUID" },
        isCompleted: { type: "boolean", description: "省略時は現在値を反転" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "updateSubelement",
    description: "Sub-element のタイトルや完了状態（done / todo）を更新するときに使う。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Sub-element の Element UUID" },
        title: { type: "string", description: "新しいタイトル" },
        isCompleted: { type: "boolean", description: "true で status done、false で todo" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "deleteSubelement",
    description: "不要になった Sub-element を削除するときに使う。破壊的なので対象を確かめてから呼ぶ。",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "Sub-element の Element UUID" } },
      required: ["id"],
      additionalProperties: false,
    },
  },

  // ── Write: Object ───────────────────────────────────────────────────────
  {
    name: "createObject",
    description: "Space に新しい Object を作成する。作れるのはその Space のメンバーだけ（一部の Object に招かれているだけの人は作れない）。期間（start_date / due_date）を入れると Timeline に帯が出る。Portfolio に結び付けるのは linkObjectToInitiative。",
    input_schema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "Space UUID（省略すると、initiativeId の Space か、開いている Space）" },
        initiativeId: { type: "string", description: "この Portfolio と同じ Space に作る（Portfolio UUID）" },
        name: { type: "string", description: "Object の名前" },
        prefix: { type: "string", description: "Element 採番用プレフィックス（任意）" },
        description: { type: "string", description: "Object の説明" },
        ...OBJECT_LOOK,
      },
      required: ["name"],
      additionalProperties: false,
    },
  },
  {
    name: "updateObject",
    description: "Object を更新（name / prefix / description / 期間 / アイコンと色 / type / Lead）。指定したフィールドだけ patch。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Object UUID" },
        name: { type: "string", description: "新しい名前" },
        prefix: { type: "string", description: "新しい Element 採番プレフィックス" },
        description: { type: "string", description: "新しい説明" },
        ...OBJECT_LOOK,
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "deleteObject",
    description: "Object を削除。配下の Element もまとめて消える可能性があるので必ず予告。",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "Object UUID" } },
      required: ["id"],
      additionalProperties: false,
    },
  },

  // ── Write: Assignee / Labels / Comment ──────────────────────────────────
  {
    name: "addElementAssignee",
    description: "Element に Worker をアサイン（element_assignees に追加）。既にアサイン済みなら no-op。",
    input_schema: {
      type: "object",
      properties: {
        elementId: { type: "string", description: "Element id" },
        workerId: { type: "string", description: "Worker UUID" },
      },
      required: ["elementId", "workerId"],
      additionalProperties: false,
    },
  },
  {
    name: "removeElementAssignee",
    description: "Element から Worker のアサイン（担当）を解除するときに使う。担当変更や外しに使う。",
    input_schema: {
      type: "object",
      properties: {
        elementId: { type: "string", description: "Element id" },
        workerId: { type: "string", description: "Worker UUID" },
      },
      required: ["elementId", "workerId"],
      additionalProperties: false,
    },
  },
  {
    name: "setElementLabels",
    description: "Element の labels 配列を完全置き換え。既存を消して新しい配列に。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Element id" },
        labels: { type: "array", items: { type: "string" }, description: "設定するラベル名の配列" },
      },
      required: ["id", "labels"],
      additionalProperties: false,
    },
  },
  {
    name: "addElementComment",
    description: "Element にコメントを投稿する。進捗報告・確認メモ・作業結果の共有を Element に残すときに使う。",
    input_schema: {
      type: "object",
      properties: {
        elementId: { type: "string", description: "Element id" },
        body: { type: "string", description: "コメント本文 (Markdown 可)" },
      },
      required: ["elementId", "body"],
      additionalProperties: false,
    },
  },

  // ── Write: Bulk ─────────────────────────────────────────────────────────
  {
    name: "bulkUpdateElements",
    description: "複数 Element を同じ patch で一括更新（status / type / start_date / due_date / labels）。status を done / cancelled（終端）へ移すときは handoff（後継への引き継ぎ）が必須で、各 Element に同じ引き継ぎが記録される。",
    input_schema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "string" }, description: "Element id 配列 (UUID / ELE-NNN 混在可)" },
        status: { type: "string", enum: ["backlog", "todo", "in_progress", "review", "done", "blocked", "cancelled"], description: "一括設定するステータス" },
        type: { type: "string", description: "一括設定する Element type 名" },
        start_date: { type: "string", description: "一括設定する開始日（ISO 8601 YYYY-MM-DD）" },
        due_date: { type: "string", description: "一括設定する期限日（ISO 8601 YYYY-MM-DD）" },
        labels: { type: "array", items: { type: "string" }, description: "一括置き換えするラベル名の配列" },
        handoff: HANDOFF_PROPERTY,
      },
      required: ["ids"],
      additionalProperties: false,
    },
  },
  {
    name: "setLabelColor",
    description: "Space のラベルの色を決める。決めるまでは名前から自動で色が付く。同じ Space のその名前のラベルすべてに効く。決めた色を外すのは Settings から（このラベルの一覧も一緒に消えるため）。",
    input_schema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "Space UUID（省略すると、開いている Space）" },
        label: { type: "string", description: "ラベル名" },
        color: { type: "string", enum: [...PALETTE_KEYS], description: "色" },
      },
      required: ["label", "color"],
      additionalProperties: false,
    },
  },
  {
    name: "bulkDeleteElements",
    description: "複数 Element を一括削除。破壊的なので必ず予告してから呼ぶ。",
    input_schema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "string" }, description: "Element id 配列 (UUID / ELE-NNN 混在可)" },
      },
      required: ["ids"],
      additionalProperties: false,
    },
  },
  {
    name: "engageDrive",
    description: "長時間タスクに駆動エンジン（P-36）を関与させる。渡された仕事が多段階・長時間・並行ラインを要する規模なら、その Element を根として engageDrive を呼ぶ。以後、そのタスクの生存期間中だけ、後継チェーンの開始・停止した run の再派遣・自動復帰が機構で回る。短い通常タスクには呼ばない。台帳が尽きるか根が終端に達すれば engagement は自動で終わり、記録が残る。",
    input_schema: {
      type: "object",
      properties: {
        elementId: { type: "string", description: "長時間タスクの根にする Element id" },
        reason: { type: "string", description: "なぜ長時間駆動が要るか（任意）" },
      },
      required: ["elementId"],
      additionalProperties: false,
    },
  },
  {
    name: "stopDrive",
    description: "関与中の駆動 engagement を人が止める。理由は必須で、台帳に残る。",
    input_schema: {
      type: "object",
      properties: {
        engagementId: { type: "string", description: "drive engagement id" },
        elementId: { type: "string", description: "根 Element id（engagementId の代わり）" },
        reason: { type: "string", description: "止める理由" },
      },
      required: ["reason"],
      additionalProperties: false,
    },
  },
  {
    name: "listDeletedElements",
    description: "削除されて履歴（element_deletions）に残っている Element を新しい順に返す。objectId を渡すとその Object から消えたもの、省略すると自分が消した・所有していたもの。",
    input_schema: {
      type: "object",
      properties: {
        objectId: { type: "string", description: "Object UUID で絞る（任意）" },
        limit: { type: "number", description: "件数上限（既定 20、最大 50）" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "restoreElements",
    description: "element_deletions の id（deletionIds）を指定して削除済み Element を元の場所と履歴ごと復元する。Object ごと消えた Element は個人 Element として戻る。権限は restore_element RPC が検査する。",
    input_schema: {
      type: "object",
      properties: {
        deletionIds: {
          type: "array",
          items: { type: "string" },
          description: "復元する element_deletions.id の配列（1〜50 件）",
        },
      },
      required: ["deletionIds"],
      additionalProperties: false,
    },
  },
];

const DELETE_REFUSED_MSG = "削除できませんでした（権限がないか、対象がありません）";

export interface DeletionOrderRow {
  id: string;
  element_id: string;
  title?: string | null;
  parent_id?: string | null;
  deleted_at?: string | null;
}

/**
 * Pure. Orders element_deletions rows parent-first (rows whose `parent_id` is
 * null/absent before rows with a `parent_id`, preserving relative order within
 * each tier) so `restore_element` restores parent Elements before their
 * sub-elements.
 */
export function orderDeletionsParentFirst<T extends { id: string; element_id?: string; parent_id?: string | null }>(
  rows: readonly T[],
  parentByElementId?: ReadonlyMap<string, string | null>,
): T[] {
  const parents: T[] = [];
  const children: T[] = [];
  for (const r of rows) {
    const pid = r.parent_id !== undefined
      ? r.parent_id
      : (r.element_id ? (parentByElementId?.get(r.element_id) ?? null) : null);
    if (pid) children.push(r);
    else parents.push(r);
  }
  return [...parents, ...children];
}

export interface UndoDeletionSummary {
  deletionIds: string[];
  count: number;
  asPersonal: boolean;
  titles?: string[];
}

async function lookupUndoDeletions(
  supabase: SupabaseClient,
  actor: BoardActor,
  opts: {
    elementIds: readonly string[];
    parentByElementId: ReadonlyMap<string, string | null>;
    asPersonal: boolean;
  },
): Promise<UndoDeletionSummary | undefined> {
  if (!opts.elementIds.length) return undefined;
  let query = supabase
    .from("element_deletions")
    .select("id, element_id, title, deleted_at")
    .in("element_id", [...opts.elementIds])
    .order("deleted_at", { ascending: false })
    .limit(Math.max(50, opts.elementIds.length * 2));
  if (actor.userId) query = query.eq("deleted_by", actor.userId);
  const { data, error } = await query;
  if (error || !Array.isArray(data) || data.length === 0) return undefined;
  // Keep only the newest deletion row per element_id (in case an Element was
  // deleted, restored, and deleted again earlier).
  const latestByElement = new Map<string, { id: string; element_id: string; title: string | null }>();
  for (const row of data as { id: string; element_id: string; title?: string | null }[]) {
    if (!latestByElement.has(row.element_id)) {
      latestByElement.set(row.element_id, {
        id: row.id,
        element_id: row.element_id,
        title: typeof row.title === "string" ? row.title : null,
      });
    }
  }
  const ordered = orderDeletionsParentFirst([...latestByElement.values()], opts.parentByElementId);
  if (!ordered.length) return undefined;
  const titles = ordered.map((r) => r.title).filter((t): t is string => !!t && t.trim() !== "");
  return {
    deletionIds: ordered.map((r) => r.id),
    count: ordered.length,
    asPersonal: opts.asPersonal,
    ...(titles.length ? { titles: titles.slice(0, 5) } : {}),
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Pure. The display_ids a person might mean by what they typed. Element
 * display_ids are `ELE_PREFIX-NNN` (older rows `el_PREFIX-NNN`); people type
 * `PLT-003`, `plt-003`, `ELE-003` or the full id, so each form maps to the
 * stored spellings it could stand for.
 */
export function displayIdCandidates(raw: string): string[] {
  const v = raw.trim();
  if (!v) return [];
  const out = new Set<string>([v]);
  const bare = v.replace(/^(ELE_|el_|ELE-)/i, "");
  for (const body of [bare, bare.toUpperCase()]) {
    out.add(body);
    out.add(`ELE_${body}`);
    out.add(`el_${body}`);
  }
  return [...out];
}

// Resolve an Element identifier into the canonical UUID:
//   1. UUID — when the caller can see that Element.
//   2. A display_id in any of the spellings displayIdCandidates() knows.
//   3. Bare sequence number ("024", "ELE-024"): a display_id ending in
//      `-024`, only when EXACTLY one visible Element matches — otherwise we'd
//      silently grab the wrong row.
// Returns null when nothing visible to this user (RLS scope) matches.
// display_id is matched on its own column: an `id.eq.<display_id>` filter
// makes Postgres reject the whole query as an invalid uuid.
/** The Worker ids an assignee filter names: "me" is the caller's own Workers (one per Space). */
export async function assigneeWorkerIds(supabase: SupabaseClient, ref: string, actor: BoardActor): Promise<string[]> {
  if (ref.trim().toLowerCase() !== "me") return [ref.trim()];
  let userId = actor.userId;
  if (!userId) userId = (await supabase.auth.getUser()).data.user?.id ?? null;
  if (!userId) return [];
  const { data } = await supabase.from("workers").select("id").eq("user_id", userId);
  return ((data ?? []) as { id: string }[]).map((w) => w.id);
}

// Display ids are numbered per Space, so the same spelling (ELE_OBJ-005)
// names an Element in each Space the caller can see, and an unscoped
// lookup finds two and gives up. A client that acts for one Space — the
// clay engine's per-run client, for the run's Space — is scoped once
// (scopeElementIdsToSpace), and every lookup through it looks in that
// Space first. The registry is keyed by the client object, which each
// request makes for itself, so one run's Space never reaches another's.
const elementIdSpace = new WeakMap<object, string>();

/** Looks display ids up in this Space first, for every resolution through `client`. */
export function scopeElementIdsToSpace(client: SupabaseClient, spaceId: string | null | undefined): void {
  if (spaceId) elementIdSpace.set(client, spaceId);
  else elementIdSpace.delete(client);
}

/** The Space a client's lookups are scoped to, if any. */
export function elementIdSpaceOf(client: SupabaseClient): string | null {
  return elementIdSpace.get(client) ?? null;
}

/** One Element out of what a lookup found: the scoped lookup's single hit
 *  wins, two or more there is ambiguous (null), and nothing there falls
 *  back to the unscoped rule — exactly one visible match, or null. An
 *  Element with no Object (a personal one) is only ever found unscoped. */
export async function pickElementHit(
  scoped: readonly string[] | null,
  unscoped: () => Promise<readonly string[]>,
): Promise<string | null> {
  if (scoped && scoped.length === 1) return scoped[0];
  if (scoped && scoped.length > 1) return null;
  const all = await unscoped();
  return all.length === 1 ? all[0] : null;
}

export async function resolveElementId(supabase: SupabaseClient, idArg: string, spaceId?: string | null): Promise<string | null> {
  return (await resolveElementIdTraced(supabase, idArg, spaceId)).id;
}

/** The stage a resolution reached: the last lookup it ran. A failure's
 *  stage says WHERE the identifier died — a UUID the session cannot see
 *  (stage "uuid") is a different defect from a display spelling nothing
 *  answers to ("display") or a sequence number that matched nothing or
 *  too much ("sequence") — and until failures recorded it, a failed
 *  write-back was undiagnosable: the argument was recorded nowhere. */
export type ResolveStage = "empty" | "uuid" | "display" | "sequence";

export interface TracedResolution {
  id: string | null;
  stage: ResolveStage;
}

/** resolveElementId, reporting the stage it reached either way. */
export async function resolveElementIdTraced(supabase: SupabaseClient, idArg: string, spaceId?: string | null): Promise<TracedResolution> {
  const v = String(idArg ?? "").trim();
  if (!v) return { id: null, stage: "empty" };
  // A UUID is checked too: some child tables (element_comments) are wider
  // than elements under RLS, so an id the caller cannot see must not pass.
  if (UUID_RE.test(v)) {
    const { data } = await supabase.from("elements").select("id").eq("id", v).maybeSingle();
    return { id: (data?.id as string | undefined) ?? null, stage: "uuid" };
  }

  const space = spaceId ?? elementIdSpaceOf(supabase);
  const idsOf = (rows: unknown) => ((rows ?? []) as { id: string }[]).map((r) => r.id);
  // elements has no Space column: the Space is the home Object's.
  // deno-lint-ignore no-explicit-any
  const inSpace = async (match: (q: any) => any): Promise<string[] | null> => {
    if (!space) return null;
    const { data } = await match(supabase.from("elements")
      .select("id, home:objects!elements_object_id_fkey!inner(activity_space_id)")
      .eq("home.activity_space_id", space)).limit(2);
    return idsOf(data);
  };
  // deno-lint-ignore no-explicit-any
  const anywhere = async (match: (q: any) => any): Promise<string[]> => {
    const { data } = await match(supabase.from("elements").select("id")).limit(2);
    return idsOf(data);
  };

  // deno-lint-ignore no-explicit-any
  const byDisplay = (q: any) => q.in("display_id", displayIdCandidates(v));
  const scopedDisplay = await inSpace(byDisplay);
  if (scopedDisplay && scopedDisplay.length > 0) {
    return { id: await pickElementHit(scopedDisplay, () => Promise.resolve([])), stage: "display" };
  }
  const anyDisplay = await anywhere(byDisplay);
  if (anyDisplay.length === 1) return { id: anyDisplay[0], stage: "display" };
  if (anyDisplay.length > 1) return { id: null, stage: "display" };

  const seqMatch = v.replace(/^(ELE_|el_|ELE-)/i, "").match(/^(\d{1,4})$/);
  if (seqMatch) {
    const seqStr = seqMatch[1].padStart(3, "0");
    // deno-lint-ignore no-explicit-any
    const bySequence = (q: any) => q.ilike("display_id", `%-${seqStr}`);
    const id = await pickElementHit(await inSpace(bySequence), () => anywhere(bySequence));
    return { id, stage: "sequence" };
  }
  return { id: null, stage: "display" };
}

/** Pure. A progress value (a whole percent 0–100), null to clear, or an error. */
export function progressOf(v: unknown): { ok: true; value: number | null } | { ok: false; error: string } {
  if (v === null) return { ok: true, value: null };
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100
    ? { ok: true, value: Math.round(n) }
    : { ok: false, error: "progress must be a number from 0 to 100" };
}

/**
 * The visible parent of a Sub-element (an Element with a parent_id), or
 * null when the id is not a Sub-element the caller can see. The Sub-element
 * tools act only on Elements under another, never on a top-level Element.
 */
async function visibleSubelementParent(supabase: SupabaseClient, subelementId: string): Promise<string | null> {
  if (!UUID_RE.test(subelementId)) return null;
  const { data } = await supabase.from("elements").select("parent_id").eq("id", subelementId).maybeSingle();
  if (!data?.parent_id) return null;
  return await resolveElementId(supabase, data.parent_id as string);
}

// "done" → progress 100; "todo" / "backlog" → null. Mirrors the client's
// updateElement normalization so the mark stays in sync.
export function normalizeStatusPatch(patch: Record<string, unknown>): Record<string, unknown> {
  if (patch.status === "done") return { ...patch, progress: 100 };
  if (patch.status === "todo" || patch.status === "backlog") return { ...patch, progress: null };
  return patch;
}

/**
 * One line on the Element's Activity rail for each write an agent makes, so
 * "who / which AI did what" is readable where people already look. The
 * database stamps actor_id and author from the caller's JWT
 * (stamp_element_activity) — the person who delegated — so the agent is
 * named in the detail. Status changes also get the trigger's own line; this
 * one says which agent made them.
 */
async function audit(supabase: SupabaseClient, actor: BoardActor, elementId: string, detail: string): Promise<void> {
  const { error } = await supabase
    .from("element_activity")
    .insert({ element_id: elementId, kind: "note", detail: `${detail} — via ${actor.agent}`, author: actor.agent });
  if (error) console.error("element_activity audit failed:", error.message);
}

/** Pure. The fields a patch touched, for the audit line. */
export function describePatch(patch: Record<string, unknown>): string {
  const keys = Object.keys(patch).filter((k) => k !== "progress" && k !== "updated_at");
  return keys.length ? `Updated ${keys.join(", ")}` : "Updated";
}

/**
 * updateElement's write, addressed by a canonical id the caller already
 * holds — no resolution. The board case resolves a model-supplied string
 * first and then lands here; a caller with an authoritative id (a run's
 * agent_runs.element_id, threaded by agentReportTools) lands here
 * directly, so its write never depends on the resolver's view.
 */
export async function updateElementById(
  supabase: SupabaseClient,
  id: string,
  input: Record<string, unknown>,
  actor: BoardActor,
): Promise<ToolResult> {
  const patch: Record<string, unknown> = {};
  for (const k of ["title", "description", "status", "type", "start_date", "due_date", "due_time", "estimated_hours"]) {
    if (input[k] !== undefined) patch[k] = input[k];
  }
  const dateError = dateFieldsError(patch, ["start_date", "due_date"]) ?? spanError(patch.start_date, patch.due_date);
  if (dateError) return { ok: false, error: dateError };
  const crossed = await storedSpanCrossed(supabase, [id], patch);
  if (crossed) return { ok: false, error: crossed };
  if (Array.isArray(input.labels)) patch.labels = input.labels;
  if (input.progress !== undefined) {
    const p = progressOf(input.progress);
    if (!p.ok) return { ok: false, error: p.error };
    patch.progress = p.value;
  }
  if (input.action !== undefined) {
    const a = actionOf(input.action);
    if (!a.ok) return { ok: false, error: a.error };
    patch.action = a.value;
  }
  if (Object.keys(patch).length === 0) return { ok: false, error: "no fields to update" };
  const normalized = normalizeStatusPatch(patch);
  const { data, error } = await supabase
    .from("elements").update({ ...normalized, updated_at: new Date().toISOString() }).eq("id", id)
    .select("id, display_id, title, status, progress").single();
  if (error) throw error;
  await audit(supabase, actor, id, describePatch(patch));
  return { ok: true, data, meta: { rows: 1 } };
}

/** Why moving one end of these Elements' spans would cross the stored
 *  other end, or null. Only one end moving needs the stored dates. */
async function storedSpanCrossed(supabase: SupabaseClient, ids: string[], patch: Record<string, unknown>): Promise<string | null> {
  const moves = (patch.start_date && patch.due_date === undefined) || (patch.due_date && patch.start_date === undefined);
  if (!moves || ids.length === 0) return null;
  const { data, error } = await supabase.from("elements").select("title, start_date, due_date").in("id", ids);
  if (error) throw error;
  for (const e of (data ?? []) as { title: string; start_date: string | null; due_date: string | null }[]) {
    if (spanError(patch.start_date ?? e.start_date, patch.due_date ?? e.due_date)) {
      return `「${e.title}」: start_date must not be after due_date`;
    }
  }
  return null;
}

/**
 * addElementComment's write, addressed by a canonical id the caller
 * already holds — no resolution (see updateElementById for why the
 * bound form exists).
 */
export async function addElementCommentById(
  supabase: SupabaseClient,
  elementId: string,
  body: unknown,
  actor: BoardActor,
): Promise<ToolResult> {
  const text = String(body ?? "").trim();
  if (!text) return { ok: false, error: "body is required" };
  const { data, error } = await supabase
    .from("element_comments").insert({
      element_id: elementId,
      content: text,
      author_id: actor.userId,
      author_kind: "ai_agent",
      author_name: actor.agent,
    })
    .select("id, content, author_name, created_at").single();
  if (error) throw error;
  return { ok: true, data, meta: { rows: 1 } };
}

/**
 * P-35: the fixed close order for a terminal transition (status -> done /
 * cancelled) through the board tools — the same mechanism reportOutcome
 * enforces on the reporting path. Parses the handoff, records it and
 * starts the successor; the caller applies its own close only when this
 * returns ok, and marks the handoff closed afterwards.
 */
export async function handoffForClose(
  supabase: SupabaseClient,
  actor: BoardActor,
  id: string,
  rawHandoff: unknown,
): Promise<{ ok: true; handoffId: string | null } | { ok: false; error: string }> {
  const parsed = parseHandoff(rawHandoff);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const { data: elRow } = await supabase.from("elements").select("object_id, display_id, title").eq("id", id).maybeSingle();
  const el = elRow as { object_id?: string | null; display_id?: string | null; title?: string | null } | null;
  const user = (actor.userId ?? "anon").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 8) || "anon";
  const holder = `${actor.agent}@${user}`;
  try {
    const began = await beginHandoff(supabase, actor, holder, { id, object_id: el?.object_id ?? null, display_id: el?.display_id, title: el?.title }, parsed.handoff);
    return { ok: true, handoffId: began.handoffId };
  } catch (e) {
    return { ok: false, error: `handoff failed, the close did not happen: ${errorMessage(e)}` };
  }
}

export async function runBoardTool(
  supabase: SupabaseClient,
  name: string,
  input: Record<string, unknown>,
  actor: BoardActor,
  /** The entry's Space: listings and searches keep to it (spaceScope.ts). */
  entrySpaceId: string | null = null,
): Promise<ToolResult> {
  try {
    const asked = typeof input.spaceId === "string" ? input.spaceId.trim().toLowerCase() : "";
    if (asked && !UUID_RE.test(asked)) return { ok: false, error: "spaceId must be a Space UUID" };
    // Inside a Space the entry's is the one; a call naming another is refused
    // before it gets here (catalog.ts). Outside one, the call may name it.
    const spaceId = entrySpaceId ?? (asked || null);
    switch (name) {
      case "listObjects": {
        let q = supabase
          .from("objects")
          .select(spaceSelect("object", "id, name, prefix, description, activity_space_id, order_index, created_at", spaceId))
          .is("archived_at", null)
          .order("order_index", { ascending: true, nullsFirst: false });
        q = inSpace(q, "object", spaceId);
        const { data: rows, error } = await q;
        if (error) throw error;
        const data = withoutSpaceJoin(rows);
        return { ok: true, data, meta: { rows: data.length } };
      }

      case "getObject": {
        const ref = String(input.id ?? "").trim();
        if (!ref) return { ok: false, error: "Object not found" };
        const { data: obj, error } = await supabase
          .from("objects")
          .select("id, display_id, name, prefix, description, activity_space_id, type, icon, color, start_date, due_date, lead_id, archived_at, created_at, updated_at, lead:workers!objects_lead_id_fkey(id, name)")
          .eq(UUID_RE.test(ref) ? "id" : "display_id", ref).maybeSingle();
        if (error) throw error;
        if (!obj) return { ok: false, error: "Object not found" };
        const id = (obj as { id: string }).id;
        const [links, els] = await Promise.all([
          supabase.from("portfolio_objects").select("strategy:portfolios(id, name)").eq("object_id", id),
          supabase.from("elements").select("status").eq("object_id", id).is("parent_id", null),
        ]);
        const elementCounts: Record<string, number> = {};
        for (const e of (els.data ?? []) as { status: string | null }[]) {
          const k = e.status ?? "backlog";
          elementCounts[k] = (elementCounts[k] ?? 0) + 1;
        }
        return {
          ok: true,
          data: {
            ...obj,
            strategies: ((links.data ?? []) as { strategy: unknown }[]).map((l) => l.strategy).filter(Boolean),
            elementCounts,
            placedFiles: await placedFilesOf(supabase, (obj as { description: string | null }).description),
            url: linkOf("object", id),
          },
        };
      }

      case "listElements": {
        const limit = Math.min(Math.max(Number(input.limit ?? 50), 1), 200);
        const offset = Number.isFinite(Number(input.offset)) && Number(input.offset) > 0 ? Math.floor(Number(input.offset)) : 0;
        let q = supabase
          .from("elements")
          .select(spaceSelect("element", "id, display_id, seq_number, title, status, type, labels, due_date, object_id, parent_id, order_index, updated_at", spaceId), { count: "exact" })
          .order("order_index", { ascending: true, nullsFirst: false })
          .order("seq_number", { ascending: true })
          .range(offset, offset + limit - 1);
        q = inSpace(q, "element", spaceId);
        if (input.assigneeWorkerId) {
          const workerIds = await assigneeWorkerIds(supabase, String(input.assigneeWorkerId), actor);
          if (!workerIds.length) return { ok: true, data: { items: [], nextOffset: null, total: 0 }, meta: { rows: 0, nextOffset: null, total: 0 } };
          const { data: rows } = await supabase.from("element_assignees").select("element_id").in("worker_id", workerIds);
          const ids = [...new Set(((rows ?? []) as { element_id: string }[]).map((r) => r.element_id))];
          if (!ids.length) return { ok: true, data: { items: [], nextOffset: null, total: 0 }, meta: { rows: 0, nextOffset: null, total: 0 } };
          q = q.in("id", ids);
        }
        if (input.label) q = q.contains("labels", JSON.stringify([String(input.label)]));
        if (input.parentId === "none") q = q.is("parent_id", null);
        else if (input.parentId) {
          const parent = await resolveElementId(supabase, String(input.parentId));
          if (!parent) return { ok: false, error: "Element not found" };
          q = q.eq("parent_id", parent);
        }
        if (input.updatedSince) {
          const since = new Date(String(input.updatedSince));
          if (Number.isNaN(since.getTime())) return { ok: false, error: "updatedSince must be an ISO 8601 date-time" };
          q = q.gte("updated_at", since.toISOString());
        }
        if (input.objectId) q = q.eq("object_id", input.objectId as string);
        if (input.status) q = q.eq("status", input.status as string);
        if (input.dueWithinDays != null) {
          const today = new Date(); today.setUTCHours(0,0,0,0);
          const end = new Date(today); end.setUTCDate(end.getUTCDate() + Number(input.dueWithinDays));
          q = q.gte("due_date", today.toISOString().slice(0,10))
               .lte("due_date", end.toISOString().slice(0,10));
        }
        if (input.overdueOnly) {
          const today = new Date().toISOString().slice(0,10);
          q = q.lt("due_date", today).not("status", "in", "(done,cancelled)");
        }
        const { data: found, error, count } = await q;
        if (error) throw error;
        const items = withoutSpaceJoin(found);
        const rows = items.length;
        const total = count ?? null;
        const nextOffset = total !== null && offset + rows < total ? offset + rows : null;
        return { ok: true, data: { items, nextOffset, total }, meta: { rows, nextOffset, total } };
      }

      case "getElement": {
        const elementId = await resolveElementId(supabase, String(input.id ?? ""));
        if (!elementId) return { ok: false, error: "Element not found" };
        const { data: el, error } = await supabase
          .from("elements")
          .select("id, display_id, seq_number, title, description, status, type, labels, due_date, due_time, estimated_hours, progress, object_id, created_at, updated_at")
          .eq("id", elementId).maybeSingle();
        if (error) throw error;
        if (!el) return { ok: false, error: "Element not found" };
        const [subs, assignees, homes, comments] = await Promise.all([
          supabase.from("elements")
            .select("id, display_id, seq_number, title, status, order_index")
            .eq("parent_id", elementId)
            .order("order_index", { ascending: true }).order("seq_number", { ascending: true }),
          supabase.from("element_assignees")
            .select("worker_id, worker:workers(id, name)")
            .eq("element_id", elementId),
          supabase.from("element_objects")
            .select("object_id, is_primary")
            .eq("element_id", elementId),
          supabase.from("element_comments")
            .select("id, parent_id, author_name, author_kind, content, created_at", { count: "exact" })
            .eq("element_id", elementId).order("created_at", { ascending: false }).limit(10),
        ]);
        return {
          ok: true,
          data: {
            ...el,
            subElements: subs.data ?? [],
            assignees: assignees.data ?? [],
            objects: homes.data ?? [],
            recentComments: comments.data ?? [],
            commentCount: comments.count ?? null,
            placedFiles: await placedFilesOf(supabase, (el as { description: string | null }).description),
            url: linkOf("element", elementId),
          },
        };
      }

      case "findByText": {
        const query = String(input.query ?? "").trim();
        if (!query) return { ok: false, error: "query is required" };
        const limit = Math.min(Math.max(Number(input.limit ?? 20), 1), 100);
        const pattern = quoteFilterValue(`%${query.replace(/[\\%_]/g, m => "\\" + m)}%`);
        let q = supabase
          .from("elements")
          .select(spaceSelect("element", "id, display_id, seq_number, title, status, object_id, updated_at", spaceId))
          .or(`title.ilike.${pattern},description.ilike.${pattern},display_id.ilike.${pattern}`)
          .order("updated_at", { ascending: false })
          .limit(limit);
        q = inSpace(q, "element", spaceId);
        const { data: found, error } = await q;
        if (error) throw error;
        const data = withoutSpaceJoin(found);
        return { ok: true, data, meta: { rows: data.length } };
      }

      case "getProgress": {
        // Scope to an Object or a Space, or "all visible" if neither is named.
        let q = supabase.from("elements").select(spaceSelect("element", "status, due_date", spaceId), { count: "exact" });
        q = inSpace(q, "element", spaceId);
        if (input.objectId) q = q.eq("object_id", input.objectId as string);
        const { data, error } = await q;
        if (error) throw error;
        const byStatus: Record<string, number> = {};
        const today = new Date().toISOString().slice(0,10);
        let overdue = 0;
        for (const r of (data ?? []) as unknown as { status: string | null; due_date: string | null }[]) {
          const s = r.status ?? "todo";
          byStatus[s] = (byStatus[s] ?? 0) + 1;
          if (r.due_date && r.due_date < today && s !== "done" && s !== "cancelled") overdue++;
        }
        const total = data?.length ?? 0;
        const done = byStatus["done"] ?? 0;
        const completionRate = total === 0 ? 0 : Math.round((done / total) * 100);
        return { ok: true, data: { total, byStatus, completionRate, overdue }, meta: { rows: total } };
      }

      case "getRecentActivity": {
        const limit = Math.min(Math.max(Number(input.limit ?? 20), 1), 50);
        let q = supabase
          .from("elements")
          .select(spaceSelect("element", "id, display_id, title, status, updated_at, object_id", spaceId))
          .order("updated_at", { ascending: false })
          .limit(limit);
        q = inSpace(q, "element", spaceId);
        if (input.objectId) q = q.eq("object_id", input.objectId as string);
        const { data: found, error } = await q;
        if (error) throw error;
        const data = withoutSpaceJoin(found);
        return { ok: true, data, meta: { rows: data.length } };
      }

      case "listWorkers": {
        // Who can be assigned follows the Space boundary; the database decides
        // (list_assignable_workers). No arguments: the entry's Space, or every
        // Space the caller is in when the entry has none.
        let elementId: string | null = null;
        if (input.elementId) {
          elementId = await resolveElementId(supabase, String(input.elementId));
          if (!elementId) return { ok: false, error: "Element not found" };
        }
        let workersSpace = elementId ? null : spaceId;
        if (!elementId && input.objectId) {
          const { data: obj } = await supabase
            .from("objects").select("activity_space_id").eq("id", String(input.objectId)).maybeSingle();
          if (!obj) return { ok: false, error: "Object not found" };
          workersSpace = (obj as { activity_space_id: string | null }).activity_space_id ?? spaceId;
        }
        const { data, error } = await supabase
          .rpc("list_assignable_workers", { p_space_id: workersSpace, p_element_id: elementId })
          .select("id, name, type, role, user_id");
        if (error) throw error;
        const rows = Array.isArray(data) ? data : data ? [data] : [];
        return { ok: true, data: rows, meta: { rows: rows.length } };
      }

      // ── Write: Element ────────────────────────────────────────────────
      case "createElement": {
        const objectId = String(input.objectId ?? "");
        const title = String(input.title ?? "").trim();
        if (!objectId) return { ok: false, error: "objectId is required" };
        if (!title) return { ok: false, error: "title is required" };
        const payload: Record<string, unknown> = { object_id: objectId, title };
        for (const k of ["description", "status", "type", "start_date", "due_date"]) {
          if (input[k] !== undefined) payload[k] = input[k];
        }
        const dateError = dateFieldsError(payload, ["start_date", "due_date"]) ?? spanError(payload.start_date, payload.due_date);
        if (dateError) return { ok: false, error: dateError };
        if (Array.isArray(input.labels)) payload.labels = input.labels;
        if (input.action !== undefined) {
          const a = actionOf(input.action);
          if (!a.ok) return { ok: false, error: a.error };
          payload.action = a.value;
        }
        // Who approves it: people only, and never someone doing the work (the
        // database would let neither decide), so that is refused before
        // anything is written.
        const idsOf = (v: unknown) => Array.isArray(v) ? [...new Set(v.map(String).filter(Boolean))] : [];
        const approvers = idsOf(input.approverWorkerIds);
        if (approvers.length > 0) {
          const working = idsOf(input.assigneeWorkerIds);
          if (approvers.some((w) => working.includes(w))) return { ok: false, error: "An approver can't also be an assignee of the same Element" };
          const { data: people, error: pErr } = await supabase.from("workers").select("id").in("id", approvers).eq("type", "human");
          if (pErr) throw pErr;
          if ((people ?? []).length !== approvers.length) return { ok: false, error: "approverWorkerIds takes people only. listWorkers returns who they are." };
          payload.is_approval = true;
        }
        const normalized = normalizeStatusPatch(payload);
        const { data, error } = await supabase
          .from("elements")
          .insert(normalized)
          .select("id, display_id, seq_number, title, status, object_id")
          .single();
        if (error) throw error;
        // The primary junction row is the trigger's job (sync_element_primary_object):
        // it follows elements.object_id on insert and on every move, so nothing
        // written here can disagree with it.
        await audit(supabase, actor, data.id, `Created “${title}”`);
        // initial assignees — a refused assignment is reported, not dropped:
        // the Element exists either way, and the caller should know who is on it.
        // A Worker outside the Element's Space is skipped and named here.
        let assigneeError: string | undefined;
        if (Array.isArray(input.assigneeWorkerIds) && input.assigneeWorkerIds.length > 0) {
          const requested = [...new Set((input.assigneeWorkerIds as unknown[]).map(String).filter(Boolean))];
          const allowed: string[] = [];
          const refused: string[] = [];
          for (const wid of requested) {
            const { data: ok } = await supabase.rpc("worker_assignable", { p_worker: wid, p_element: data.id });
            (ok === true ? allowed : refused).push(wid);
          }
          const problems: string[] = [];
          if (refused.length > 0) problems.push(`Worker is outside this Element's Space: ${refused.join(", ")}`);
          if (allowed.length > 0) {
            const { error: aErr } = await supabase.from("element_assignees")
              .insert(allowed.map((wid) => ({ element_id: data.id, worker_id: wid })));
            if (aErr) problems.push(aErr.message);
          }
          if (problems.length > 0) assigneeError = problems.join("; ");
        }
        // The approvers, one at a time: each refusal is named, and the approval
        // step stays on, so the Element can't be finished without one.
        const approverProblems: string[] = [];
        for (const wid of approvers) {
          const { data: ok } = await supabase.rpc("worker_assignable", { p_worker: wid, p_element: data.id });
          if (ok !== true) { approverProblems.push(`${wid}: can't see this Element`); continue; }
          const { error: rErr } = await supabase.from("element_assignees").insert({ element_id: data.id, worker_id: wid, role: "reviewer" });
          if (rErr) approverProblems.push(`${wid}: ${rErr.message}`);
        }
        const approverError = approverProblems.join("; ");
        // The reason it exists — like a refused assignee, an intent that did not
        // bind is reported; the Element stands either way.
        const basis = await bindBasis(supabase, { id: data.id, objectId }, input.basisIntentIds);
        const basisError = basisErrorText(basis.refused);
        const extra = { ...(assigneeError ? { assigneeError } : {}), ...(approverError ? { approverError } : {}), ...(basisError ? { basisError } : {}) };
        return { ok: true, data: { ...data, ...extra }, meta: { rows: 1 } };
      }

      case "updateElement": {
        const id = await resolveElementId(supabase, String(input.id ?? ""));
        if (!id) return { ok: false, error: "Element not found" };
        const target = typeof input.status === "string" ? input.status : "";
        if (target === "done" || target === "cancelled") {
          const gate = await handoffForClose(supabase, actor, id, input.handoff);
          if (!gate.ok) return gate;
          const result = await updateElementById(supabase, id, input, actor);
          if (result.ok) await completeHandoff(supabase, gate.handoffId);
          return result;
        }
        return await updateElementById(supabase, id, input, actor);
      }

      case "deleteElement": {
        const id = await resolveElementId(supabase, String(input.id ?? ""));
        if (!id) return { ok: false, error: "Element not found" };
        const parentByEl = new Map<string, string | null>([[id, null]]);
        const { data: children } = await supabase.from("elements").select("id, parent_id").eq("parent_id", id);
        for (const c of (children ?? []) as { id: string; parent_id: string | null }[]) {
          parentByEl.set(c.id, c.parent_id ?? id);
        }
        const { data: removed, error } = await supabase.from("elements").delete().eq("id", id).select("id");
        if (error) throw error;
        if (!Array.isArray(removed) || removed.length === 0) {
          return { ok: false, refused: true, error: DELETE_REFUSED_MSG };
        }
        const undo = await lookupUndoDeletions(supabase, actor, {
          elementIds: [...parentByEl.keys()],
          parentByElementId: parentByEl,
          asPersonal: false,
        }).catch(() => undefined);
        return { ok: true, data: { id, deleted: true, ...(undo ? { undo } : {}) }, meta: { rows: removed.length } };
      }

      case "moveElement": {
        const id = await resolveElementId(supabase, String(input.id ?? ""));
        if (!id) return { ok: false, error: "Element not found" };
        const targetObjectId = String(input.targetObjectId ?? "");
        if (!targetObjectId) return { ok: false, error: "targetObjectId is required" };
        const { error: elErr } = await supabase
          .from("elements").update({ object_id: targetObjectId }).eq("id", id);
        if (elErr) throw elErr;
        // The junction follows: the trigger drops the old primary row, marks the
        // new one primary and leaves the Element's other homes alone. Deleting
        // every row here used to erase the primary the trigger had just written.
        await audit(supabase, actor, id, `Moved to Object ${targetObjectId}`);
        return { ok: true, data: { id, targetObjectId }, meta: { rows: 1 } };
      }

      case "linkElementToObject": {
        const id = await resolveElementId(supabase, String(input.id ?? ""));
        if (!id) return { ok: false, error: "Element not found" };
        const objectId = String(input.objectId ?? "");
        if (!objectId) return { ok: false, error: "objectId is required" };
        const { data: existing } = await supabase
          .from("element_objects").select("element_id")
          .eq("element_id", id).eq("object_id", objectId).maybeSingle();
        if (existing) return { ok: true, data: { id, objectId, already: true }, meta: { rows: 0 } };
        const { error } = await supabase
          .from("element_objects").insert({ element_id: id, object_id: objectId });
        if (error) throw error;
        return { ok: true, data: { id, objectId }, meta: { rows: 1 } };
      }

      case "unlinkElementFromObject": {
        const id = await resolveElementId(supabase, String(input.id ?? ""));
        if (!id) return { ok: false, error: "Element not found" };
        const objectId = String(input.objectId ?? "");
        if (!objectId) return { ok: false, error: "objectId is required" };
        const { data: el } = await supabase
          .from("elements").select("object_id, owner_id").eq("id", id).maybeSingle();
        const { data: links } = await supabase
          .from("element_objects").select("object_id").eq("element_id", id);
        // Its home is this Object, or (no object_id, not personal) its links.
        const homedHere = el?.object_id === objectId || (!!el && !el.object_id && !el.owner_id);
        if (homedHere && !(links ?? []).some((l) => l.object_id !== objectId)) {
          return { ok: false, error: "cannot remove the only home of an Element; move it first" };
        }
        if (el?.object_id === objectId) {
          // Unlinking the primary home: another home takes over as primary
          // first, and the trigger removes the old primary row with the move.
          // Deleting the row outright would leave object_id pointing at an
          // Object the junction no longer records.
          const next = links!.find((l) => l.object_id !== objectId)!.object_id;
          const { error: mvErr } = await supabase
            .from("elements").update({ object_id: next }).eq("id", id);
          if (mvErr) throw mvErr;
          return { ok: true, data: { id, objectId, newPrimaryObjectId: next }, meta: { rows: 1 } };
        }
        const { error } = await supabase
          .from("element_objects").delete()
          .eq("element_id", id).eq("object_id", objectId);
        if (error) throw error;
        return { ok: true, data: { id, objectId }, meta: { rows: 1 } };
      }

      // ── Write: Sub-element (an Element under another) ─────────────────
      case "createSubelement": {
        const elementId = await resolveElementId(supabase, String(input.elementId ?? ""));
        if (!elementId) return { ok: false, error: "Element not found" };
        const title = String(input.title ?? "").trim();
        if (!title) return { ok: false, error: "title is required" };
        // A Sub-element lives where its parent lives: the parent's Object, or
        // the parent's owner when it sits in no Object.
        const { data: parent, error: parentError } = await supabase
          .from("elements").select("object_id, owner_id").eq("id", elementId).single();
        if (parentError) throw parentError;
        const { data: last } = await supabase
          .from("elements").select("order_index").eq("parent_id", elementId)
          .order("order_index", { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
        const { data, error } = await supabase
          .from("elements").insert({
            title, parent_id: elementId, status: "todo",
            object_id: parent.object_id ?? null,
            owner_id: parent.object_id ? null : parent.owner_id ?? null,
            order_index: ((last?.order_index as number | null) ?? -1) + 1,
          })
          .select("id, display_id, seq_number, title, status, parent_id").single();
        if (error) throw error;
        await audit(supabase, actor, elementId, `Added sub-element “${title}”`);
        return { ok: true, data, meta: { rows: 1 } };
      }

      case "toggleSubelementComplete": {
        const id = String(input.id ?? "");
        if (!id) return { ok: false, error: "id is required" };
        const parentId = await visibleSubelementParent(supabase, id);
        if (!parentId) return { ok: false, error: "Sub-element not found" };
        let nextDone: boolean;
        if (input.isCompleted !== undefined) {
          nextDone = !!input.isCompleted;
        } else {
          const { data: cur } = await supabase
            .from("elements").select("status").eq("id", id).maybeSingle();
          if (!cur) return { ok: false, error: "Sub-element not found" };
          nextDone = cur.status !== "done";
        }
        const { data, error } = await supabase
          .from("elements").update(normalizeStatusPatch({ status: nextDone ? "done" : "todo" }))
          .eq("id", id).not("parent_id", "is", null)
          .select("id, parent_id, title, status").single();
        if (error) throw error;
        await audit(supabase, actor, parentId, `${nextDone ? "Completed" : "Reopened"} sub-element “${data.title}”`);
        return { ok: true, data, meta: { rows: 1 } };
      }

      case "updateSubelement": {
        const id = String(input.id ?? "");
        if (!id) return { ok: false, error: "id is required" };
        const parentId = await visibleSubelementParent(supabase, id);
        if (!parentId) return { ok: false, error: "Sub-element not found" };
        let patch: Record<string, unknown> = {};
        if (input.title !== undefined) patch.title = String(input.title);
        if (input.isCompleted !== undefined) patch.status = input.isCompleted ? "done" : "todo";
        if (Object.keys(patch).length === 0) return { ok: false, error: "no fields to update" };
        patch = normalizeStatusPatch(patch);
        const { data, error } = await supabase
          .from("elements").update(patch).eq("id", id).not("parent_id", "is", null)
          .select("id, parent_id, title, status").single();
        if (error) throw error;
        await audit(supabase, actor, parentId, `Updated sub-element “${data.title}”`);
        return { ok: true, data, meta: { rows: 1 } };
      }

      case "deleteSubelement": {
        const id = String(input.id ?? "");
        if (!id) return { ok: false, error: "id is required" };
        const parentId = await visibleSubelementParent(supabase, id);
        if (!parentId) return { ok: false, error: "Sub-element not found" };
        const { data: removed, error } = await supabase.from("elements").delete().eq("id", id).not("parent_id", "is", null).select("id");
        if (error) throw error;
        if (!Array.isArray(removed) || removed.length === 0) {
          return { ok: false, refused: true, error: DELETE_REFUSED_MSG };
        }
        const undo = await lookupUndoDeletions(supabase, actor, {
          elementIds: [id],
          parentByElementId: new Map([[id, parentId]]),
          asPersonal: false,
        }).catch(() => undefined);
        return { ok: true, data: { id, deleted: true, ...(undo ? { undo } : {}) }, meta: { rows: removed.length } };
      }

      // ── Write: Object ─────────────────────────────────────────────────
      case "createObject": {
        const name = String(input.name ?? "").trim();
        if (!name) return { ok: false, error: "name is required" };
        const initiativeId = input.initiativeId ? String(input.initiativeId) : null;
        if (initiativeId && !UUID_RE.test(initiativeId)) return { ok: false, error: "initiativeId must be a Portfolio UUID" };
        const look = objectPatch(input);
        if (!look.ok) return look;
        const portfolioRow = initiativeId
          ? await supabase.from("portfolios").select("activity_space_id").eq("id", initiativeId).maybeSingle()
          : null;
        if (portfolioRow?.error) throw portfolioRow.error;
        if (portfolioRow && !portfolioRow.data) return { ok: false, error: "Portfolio not found" };
        const home = newObjectSpace({
          spaceId: asked || null,
          portfolioSpaceId: (portfolioRow?.data as { activity_space_id: string | null } | null | undefined)?.activity_space_id ?? null,
        }, entrySpaceId);
        if (!home.ok) return home;
        const leadError = await leadRefusal(supabase, home.spaceId, look.patch.lead_id);
        if (leadError) return { ok: false, error: leadError };
        const payload: Record<string, unknown> = { ...look.patch, activity_space_id: home.spaceId, name };
        const { data, error } = await supabase
          .from("objects").insert(payload)
          .select("id, name, prefix, activity_space_id, start_date, due_date, icon, color, type, lead_id").single();
        if (error?.code === "42501") return { ok: false, refused: true, error: "Object は自分が入っている Space にだけ作れます。一部の Object に招かれているだけの Space では作れないので、その Space のメンバーに頼んでください" };
        if (error) throw error;
        return { ok: true, data, meta: { rows: 1 } };
      }

      case "updateObject": {
        const id = String(input.id ?? "");
        if (!id) return { ok: false, error: "id is required" };
        const look = objectPatch(input);
        if (!look.ok) return look;
        const patch = look.patch;
        if (Object.keys(patch).length === 0) return { ok: false, error: "no fields to update" };
        // One end of the span may move alone; it must not cross the stored other end.
        if ((patch.start_date && patch.due_date === undefined) || (patch.due_date && patch.start_date === undefined)) {
          const { data: current } = await supabase.from("objects").select("start_date, due_date").eq("id", id).maybeSingle();
          const crossed = spanError(patch.start_date ?? current?.start_date, patch.due_date ?? current?.due_date);
          if (crossed) return { ok: false, error: crossed };
        }
        if (patch.lead_id) {
          const { data: obj } = await supabase.from("objects").select("activity_space_id").eq("id", id).maybeSingle();
          if (!obj) return { ok: false, error: "Object not found" };
          const leadError = await leadRefusal(supabase, (obj as { activity_space_id: string | null }).activity_space_id, patch.lead_id);
          if (leadError) return { ok: false, error: leadError };
        }
        const { data, error } = await supabase
          .from("objects").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id)
          .select("id, name, prefix, start_date, due_date, icon, color, type, lead_id").single();
        if (error) throw error;
        return { ok: true, data, meta: { rows: 1 } };
      }

      case "deleteObject": {
        const id = String(input.id ?? "");
        if (!id) return { ok: false, error: "id is required" };
        const parentByEl = new Map<string, string | null>();
        const { data: objectEls } = await supabase.from("elements").select("id, parent_id").eq("object_id", id);
        for (const e of (objectEls ?? []) as { id: string; parent_id: string | null }[]) {
          parentByEl.set(e.id, e.parent_id ?? null);
        }
        const { data: removed, error } = await supabase.from("objects").delete().eq("id", id).select("id");
        if (error) throw error;
        if (!Array.isArray(removed) || removed.length === 0) {
          return { ok: false, refused: true, error: DELETE_REFUSED_MSG };
        }
        const undo = await lookupUndoDeletions(supabase, actor, {
          elementIds: [...parentByEl.keys()],
          parentByElementId: parentByEl,
          asPersonal: true,
        }).catch(() => undefined);
        return { ok: true, data: { id, deleted: true, ...(undo ? { undo } : {}) }, meta: { rows: removed.length } };
      }

      // ── Write: Assignee / Labels / Comment ────────────────────────────
      case "addElementAssignee": {
        const elementId = await resolveElementId(supabase, String(input.elementId ?? ""));
        if (!elementId) return { ok: false, error: "Element not found" };
        const workerId = String(input.workerId ?? "");
        if (!workerId) return { ok: false, error: "workerId is required" };
        const { data: existing } = await supabase
          .from("element_assignees").select("element_id")
          .eq("element_id", elementId).eq("worker_id", workerId).maybeSingle();
        if (existing) return { ok: true, data: { elementId, workerId, already: true }, meta: { rows: 0 } };
        const { data: assignable, error: aErr } = await supabase
          .rpc("worker_assignable", { p_worker: workerId, p_element: elementId });
        if (aErr) throw aErr;
        if (assignable !== true) {
          return {
            ok: false,
            error: "This Worker can't be assigned to this Element: it is in another Space, inactive, or the person can't see this Element. listWorkers with elementId returns who can be.",
          };
        }
        const { error } = await supabase
          .from("element_assignees").insert({ element_id: elementId, worker_id: workerId });
        if (error) throw error;
        await audit(supabase, actor, elementId, `Assigned Worker ${workerId}`);
        return { ok: true, data: { elementId, workerId }, meta: { rows: 1 } };
      }

      case "removeElementAssignee": {
        const elementId = await resolveElementId(supabase, String(input.elementId ?? ""));
        if (!elementId) return { ok: false, error: "Element not found" };
        const workerId = String(input.workerId ?? "");
        if (!workerId) return { ok: false, error: "workerId is required" };
        const { error } = await supabase
          .from("element_assignees").delete()
          .eq("element_id", elementId).eq("worker_id", workerId);
        if (error) throw error;
        await audit(supabase, actor, elementId, `Unassigned Worker ${workerId}`);
        return { ok: true, data: { elementId, workerId, removed: true }, meta: { rows: 1 } };
      }

      case "setElementLabels": {
        const id = await resolveElementId(supabase, String(input.id ?? ""));
        if (!id) return { ok: false, error: "Element not found" };
        const labels = Array.isArray(input.labels) ? input.labels : [];
        const { data, error } = await supabase
          .from("elements").update({ labels, updated_at: new Date().toISOString() }).eq("id", id)
          .select("id, labels").single();
        if (error) throw error;
        await audit(supabase, actor, id, `Labels: ${labels.join(", ") || "none"}`);
        return { ok: true, data, meta: { rows: 1 } };
      }

      case "addElementComment": {
        const elementId = await resolveElementId(supabase, String(input.elementId ?? ""));
        if (!elementId) return { ok: false, error: "Element not found" };
        return await addElementCommentById(supabase, elementId, input.body, actor);
      }

      // ── Write: Bulk ───────────────────────────────────────────────────
      case "bulkUpdateElements": {
        const idsRaw = Array.isArray(input.ids) ? input.ids as string[] : [];
        if (idsRaw.length === 0) return { ok: false, error: "ids required" };
        const patch: Record<string, unknown> = {};
        for (const k of ["status", "type", "start_date", "due_date"]) {
          if (input[k] !== undefined) patch[k] = input[k];
        }
        const dateError = dateFieldsError(patch, ["start_date", "due_date"]) ?? spanError(patch.start_date, patch.due_date);
        if (dateError) return { ok: false, error: dateError };
        if (Array.isArray(input.labels)) patch.labels = input.labels;
        if (Object.keys(patch).length === 0) return { ok: false, error: "no fields to update" };
        const resolved: string[] = [];
        for (const v of idsRaw) {
          const r = await resolveElementId(supabase, v);
          if (r) resolved.push(r);
        }
        if (resolved.length === 0) return { ok: false, error: "no resolvable Element ids" };
        const crossed = await storedSpanCrossed(supabase, resolved, patch);
        if (crossed) return { ok: false, error: crossed };
        const normalized = normalizeStatusPatch(patch);
        // P-35: a bulk move to a terminal status closes each Element, so
        // each one goes through the handoff gate with the batch's
        // handoff. A gate failure stops the batch at that Element; the
        // ones already closed stay closed (partial progress, reported).
        if (patch.status === "done" || patch.status === "cancelled") {
          const closedRows: unknown[] = [];
          for (const rid of resolved) {
            const gate = await handoffForClose(supabase, actor, rid, input.handoff);
            if (!gate.ok) {
              return { ok: false, error: `${gate.error} (bulk close stopped: ${closedRows.length} of ${resolved.length} already closed)` };
            }
            const { data, error } = await supabase
              .from("elements").update(normalized).eq("id", rid)
              .select("id, display_id, status");
            if (error) throw error;
            for (const row of data ?? []) await audit(supabase, actor, row.id, describePatch(patch));
            closedRows.push(...(data ?? []));
            await completeHandoff(supabase, gate.handoffId);
          }
          return { ok: true, data: { updated: closedRows.length, patch: normalized, items: closedRows }, meta: { rows: closedRows.length } };
        }
        const { data, error } = await supabase
          .from("elements").update(normalized).in("id", resolved)
          .select("id, display_id, status");
        if (error) throw error;
        for (const row of data ?? []) await audit(supabase, actor, row.id, describePatch(patch));
        return { ok: true, data: { updated: data?.length ?? 0, patch: normalized, items: data ?? [] }, meta: { rows: data?.length ?? 0 } };
      }

      case "setLabelColor": {
        const label = String(input.label ?? "").trim();
        const color = String(input.color ?? "");
        if (!spaceId) return { ok: false, error: "spaceId is required" };
        if (!label) return { ok: false, error: "label is required" };
        if (!(PALETTE_KEYS as readonly string[]).includes(color)) {
          return { ok: false, error: `color must be one of ${PALETTE_KEYS.join(" / ")}` };
        }
        // The same atomic merge the app's Label settings use, so a pick made
        // here and one made in the app at the same time both land. It only
        // sets: a key removed from label_colors is a label removed from
        // Settings' catalogue, so clearing a colour is left to Settings.
        const { data, error } = await supabase.rpc("merge_space_setting", {
          p_space_id: spaceId, p_key: "label_colors", p_set: { [label]: color }, p_remove: [],
        });
        if (error?.code === "42501") return { ok: false, refused: true, error: "この Space のラベルの色を変える権限がありません" };
        if (error) throw error;
        return { ok: true, data: { spaceId, label, color, labelColors: data ?? {} }, meta: { rows: 1 } };
      }

      case "bulkDeleteElements": {
        const idsRaw = Array.isArray(input.ids) ? input.ids as string[] : [];
        if (idsRaw.length === 0) return { ok: false, error: "ids required" };
        const resolved: string[] = [];
        for (const v of idsRaw) {
          const r = await resolveElementId(supabase, v);
          if (r) resolved.push(r);
        }
        if (resolved.length === 0) return { ok: false, error: "no resolvable Element ids" };
        const parentByEl = new Map<string, string | null>();
        const { data: preRows } = await supabase.from("elements").select("id, parent_id").in("id", resolved);
        for (const e of (preRows ?? []) as { id: string; parent_id: string | null }[]) {
          parentByEl.set(e.id, e.parent_id ?? null);
        }
        const { data: childRows } = await supabase.from("elements").select("id, parent_id").in("parent_id", resolved);
        for (const c of (childRows ?? []) as { id: string; parent_id: string | null }[]) {
          parentByEl.set(c.id, c.parent_id ?? null);
        }
        const { data: removed, error } = await supabase.from("elements").delete().in("id", resolved).select("id");
        if (error) throw error;
        const deletedIds = Array.isArray(removed) ? (removed as { id: string }[]).map((r) => r.id) : [];
        if (deletedIds.length === 0) {
          return { ok: false, refused: true, error: DELETE_REFUSED_MSG };
        }
        const undoElementIds = new Set<string>(deletedIds);
        for (const [cid, pid] of parentByEl.entries()) {
          if (pid && undoElementIds.has(pid)) undoElementIds.add(cid);
        }
        const undo = await lookupUndoDeletions(supabase, actor, {
          elementIds: [...undoElementIds],
          parentByElementId: parentByEl,
          asPersonal: false,
        }).catch(() => undefined);
        return {
          ok: true,
          data: { requested: resolved.length, deleted: deletedIds.length, ids: deletedIds, ...(undo ? { undo } : {}) },
          meta: { rows: deletedIds.length },
        };
      }

      case "engageDrive": {
        const id = await resolveElementId(supabase, String(input.elementId ?? ""));
        if (!id) return { ok: false, error: "Element not found" };
        const { data: el } = await supabase.from("elements").select("object_id").eq("id", id).maybeSingle();
        const objectId = (el as { object_id?: string | null } | null)?.object_id;
        if (!objectId) return { ok: false, error: "the Element has no Object, so its Space cannot be determined" };
        const { data: obj } = await supabase.from("objects").select("activity_space_id").eq("id", objectId).maybeSingle();
        const spaceId = (obj as { activity_space_id?: string | null } | null)?.activity_space_id;
        if (!spaceId) return { ok: false, error: "the Element's Object has no Space" };
        const { data: existing } = await supabase.from("drive_engagements")
          .select("id").eq("root_element_id", id).eq("state", "active").limit(1).maybeSingle();
        if (existing) return { ok: true, data: { engagementId: (existing as { id: string }).id, already: true }, meta: { rows: 0 } };
        const { data, error } = await supabase.from("drive_engagements")
          .insert({ activity_space_id: spaceId, root_element_id: id, started_by: actor.userId })
          .select("id").single();
        if (error) throw error;
        return { ok: true, data: { engagementId: (data as { id: string }).id, rootElementId: id }, meta: { rows: 1 } };
      }

      case "stopDrive": {
        const reason = String(input.reason ?? "").trim();
        if (!reason) return { ok: false, error: "reason is required: a human stop is recorded with its reason" };
        let engagementId = String(input.engagementId ?? "").trim();
        if (!engagementId && input.elementId) {
          const rid = await resolveElementId(supabase, String(input.elementId));
          if (!rid) return { ok: false, error: "Element not found" };
          const { data: eng } = await supabase.from("drive_engagements")
            .select("id").eq("root_element_id", rid).eq("state", "active").limit(1).maybeSingle();
          engagementId = (eng as { id?: string } | null)?.id ?? "";
        }
        if (!engagementId) return { ok: false, error: "engagementId or elementId (with an active engagement) is required" };
        const { data, error } = await supabase.from("drive_engagements")
          .update({ state: "stopped", end_reason: reason, ended_at: new Date().toISOString() })
          .eq("id", engagementId).eq("state", "active").select("id").maybeSingle();
        if (error) throw error;
        if (!data) return { ok: false, error: "no active engagement with that id" };
        return { ok: true, data: { engagementId, stopped: true }, meta: { rows: 1 } };
      }

      case "listDeletedElements": {
        const objectId = input.objectId ? String(input.objectId).trim() : null;
        if (objectId && !UUID_RE.test(objectId)) return { ok: false, error: "objectId must be an Object UUID" };
        const limit = Math.min(Math.max(1, Number(input.limit ?? 20) || 20), 50);
        let query = supabase
          .from("element_deletions")
          .select("id, element_id, object_id, title, display_id, deleted_by_name, deleted_at")
          .order("deleted_at", { ascending: false })
          .limit(limit);
        if (objectId) {
          query = query.eq("object_id", objectId);
        } else if (actor.userId) {
          query = query.or(`deleted_by.eq.${actor.userId},owner_id.eq.${actor.userId}`);
        }
        const { data, error } = await query;
        if (error) throw error;
        const rows = ((data ?? []) as {
          id: string; element_id: string; object_id: string | null; title: string;
          display_id: string | null; deleted_by_name: string | null; deleted_at: string;
        }[]).map((r) => ({
          deletionId: r.id,
          elementId: r.element_id,
          objectId: r.object_id,
          title: r.title,
          displayId: r.display_id,
          deletedByName: r.deleted_by_name,
          deletedAt: r.deleted_at,
        }));
        return { ok: true, data: { deletions: rows, count: rows.length }, meta: { rows: rows.length } };
      }

      case "restoreElements": {
        const rawIds = Array.isArray(input.deletionIds) ? input.deletionIds : [];
        const deletionIds = [...new Set(rawIds.map((v) => String(v ?? "").trim()).filter((v) => UUID_RE.test(v)))];
        if (deletionIds.length === 0) return { ok: false, error: "deletionIds must contain at least one element_deletions UUID" };
        if (deletionIds.length > 50) return { ok: false, error: "deletionIds may contain at most 50 entries" };
        const restored: { deletionId: string; elementId: string }[] = [];
        const failed: { deletionId: string; error: string }[] = [];
        for (const deletionId of deletionIds) {
          const { data, error } = await supabase.rpc("restore_element", { p_deletion: deletionId });
          if (error) {
            failed.push({ deletionId, error: error.message });
          } else {
            restored.push({ deletionId, elementId: String(data ?? "") });
          }
        }
        if (restored.length === 0 && failed.length > 0) {
          return { ok: false, error: `復元できませんでした: ${failed[0].error}` };
        }
        return {
          ok: true,
          data: { restored, failed, restoredCount: restored.length },
          meta: { rows: restored.length },
        };
      }

      default:
        return { ok: false, error: `Unknown tool: ${name}` };
    }
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

/**
 * Pure. A value for a PostgREST `.or()` filter, double-quoted so commas,
 * parentheses and dots in it stay part of the value instead of adding
 * conditions; `"` and `\\` are backslash-escaped inside the quotes.
 */
export function quoteFilterValue(value: string): string {
  return `"${value.replace(/["\\]/g, (m) => "\\" + m)}"`;
}

/** Pure. Supabase throws plain `{ message }` objects, not Error instances. */
export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && typeof (e as { message?: unknown }).message === "string") {
    return (e as { message: string }).message;
  }
  return String(e);
}
