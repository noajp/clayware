// Single capability matrix across all Clayware AI entries (tools-10-one-capability-table).
//
// Documents every non-catalog (and cross-cutting) capability across the 4 entries
// (`panel`, `conversation`, `element`, `external`) with an explicit reason whenever
// an entry intentionally omits a capability so drift between entries is caught by tests.

import type { Entry } from "./catalog.ts";

export type CapabilityId =
  | "web"
  | "tool_search"
  | "code_execution"
  | "save_generated_file"
  | "load_into_sandbox"
  | "edit_file"
  | "record_plan"
  | "log_progress"
  | "ask_question"
  | "save_artifact"
  | "finish"
  | "record_round"
  | "pc_browser"
  | "vm_machine"
  | "propose_connection"
  | "start_element_runs"
  | "remember";

export interface EntryCapability {
  available: boolean;
  /** Required whenever `available === false` (and optionally notes conditions when true). */
  reason?: string;
}

export const ENTRY_CAPABILITIES: Record<CapabilityId, Record<Entry, EntryCapability>> = {
  web: {
    panel: { available: true },
    conversation: { available: true },
    element: { available: true, reason: "ハーネスの Web ポリシー（- Web: なし等）で制限可能" },
    external: { available: false, reason: "外部クライアント自身のモデルと Web 検索を使うため" },
  },
  tool_search: {
    panel: { available: true },
    conversation: { available: true },
    element: { available: true },
    external: { available: false, reason: "MCP クライアント側が道具一覧を直接管理するため" },
  },
  code_execution: {
    panel: { available: true },
    conversation: { available: false, reason: "Portfolio 会話は意図・目的の合意が主務で計算サンドボックスは不要" },
    element: { available: true, reason: "対応モデル（Sonnet/Opus 5.5）かつ非外部プロバイダ時" },
    external: { available: false, reason: "外部クライアント側の実行環境を使うため" },
  },
  save_generated_file: {
    panel: { available: true },
    conversation: { available: false, reason: "code_execution を持たないため" },
    element: { available: true, reason: "保存先は実行中 Element に固定（model 指定の owner 不可）" },
    external: { available: false, reason: "外部クライアントは writeFile / createDocument を直接呼ぶため" },
  },
  load_into_sandbox: {
    panel: { available: true },
    conversation: { available: false, reason: "code_execution を持たないため" },
    element: { available: true, reason: "添付ファイル・Table を RLS 経由でサンドボックスへ載せる" },
    external: { available: false, reason: "外部クライアントは readFile / tableData で直接読むため" },
  },
  edit_file: {
    panel: { available: true },
    conversation: { available: true },
    element: { available: true },
    external: { available: true },
  },
  record_plan: {
    panel: { available: true, reason: "3 手以上の作業のときだけ計画を共有する" },
    conversation: { available: false, reason: "Portfolio 会話は対話で意図を固めるため" },
    element: { available: true },
    external: { available: false, reason: "外部クライアント自身の計画 UI を使うため" },
  },
  log_progress: {
    panel: { available: true, reason: "長い作業の節目だけを簡潔に残す" },
    conversation: { available: false, reason: "会話の返答自体が経過になるため" },
    element: { available: true },
    external: { available: true, reason: "clayware-mcp の logProgress として提供" },
  },
  ask_question: {
    panel: { available: true, reason: "チャット上の質問カードとして提示" },
    conversation: { available: false, reason: "対話の返事で直接尋ねるため" },
    element: { available: true, reason: "質問チケットを発行して awaiting_input で休止" },
    external: { available: false, reason: "外部エージェントは人担当の answer/decide Element かコメントで尋ねる" },
  },
  save_artifact: {
    panel: { available: false, reason: "チャットは特定の Element に紐づかず writeFile / createDocument を使うため" },
    conversation: { available: false, reason: "Portfolio の成果物は writeInitiativeDefinition / writeFile を使うため" },
    element: { available: true },
    external: { available: false, reason: "外部クライアントは writeFile / createDocument を Element に直接保存するため" },
  },
  finish: {
    panel: { available: false, reason: "チャットは複数ターンの対話で完了検証ループを持たないため" },
    conversation: { available: false, reason: "Portfolio 会話は対話継続型のため" },
    element: { available: true },
    external: { available: false, reason: "外部クライアントは reportOutcome を使うため" },
  },
  record_round: {
    panel: { available: false, reason: "指標ループ定義を持つ Element 実行専用のため" },
    conversation: { available: false, reason: "指標ループ定義を持つ Element 実行専用のため" },
    element: { available: true, reason: "定義に指標（metric）がある Element 実行のみ" },
    external: { available: false, reason: "指標ループは Element 実行ドライバが管理するため" },
  },
  pc_browser: {
    panel: { available: false, reason: "任意の PC ランナー資産は Element 実行で接続時のみ利用するため" },
    conversation: { available: false, reason: "任意の PC ランナー資産は Element 実行専用のため" },
    element: { available: true, reason: "依頼者の PC ランナーがオンラインのときのみ" },
    external: { available: false, reason: "外部クライアント側の環境を使うため" },
  },
  vm_machine: {
    panel: { available: false, reason: "管理ワークスペースはハーネスで宣言した Element 実行専用のため" },
    conversation: { available: false, reason: "管理ワークスペースは Element 実行専用のため" },
    element: { available: true, reason: "定義が実行環境（machine）を宣言したときのみ" },
    external: { available: false, reason: "外部クライアント自身のシェル環境を使うため" },
  },
  propose_connection: {
    panel: { available: true },
    conversation: { available: true },
    element: { available: false, reason: "Element 実行は不足を finish(blocked) で報告し自分で接続を増やさないため" },
    external: { available: false, reason: "外部クライアントは catalog の proposeConnection を使うため" },
  },
  start_element_runs: {
    panel: { available: true },
    conversation: { available: true, reason: "propose_start で人のボタン押下による開始を提案" },
    element: { available: false, reason: "Element 実行の下流進行は Portfolio 委任・driveEngine が担うため" },
    external: { available: false, reason: "外部エージェント自身が claimElement で実行するため" },
  },
  remember: {
    panel: { available: true },
    conversation: { available: true },
    element: { available: false, reason: "Element 実行の学びは finish 時の自動蒸留で episode として記録するため" },
    external: { available: true },
  },
};

export const CAPABILITY_IDS = Object.keys(ENTRY_CAPABILITIES) as CapabilityId[];

/** Pure. Lists all capability IDs available in the given entry. */
export function capabilitiesFor(entry: Entry): CapabilityId[] {
  return CAPABILITY_IDS.filter((id) => ENTRY_CAPABILITIES[id][entry].available);
}
