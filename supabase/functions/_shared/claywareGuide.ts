import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { errorMessage, HUMAN_ELEMENT_ACTIONS, resolveElementId, type ToolDef, type ToolResult } from "./boardTools.ts";
import { runStrategyTool } from "./strategyTools.ts";
import { PERMISSION_ZERO } from "./approvalPolicy.ts";
import { runHarnessTool } from "./harnessTools.ts";

// How Clayware thinks, for an AI outside Clayware (clayware-mcp) that works
// in it as the person. Three layers, from always-present to just-in-time:
//   1. GUIDE_SUMMARY — the server instructions every client gets at connect.
//   2. getClaywareGuide — the whole of it, with the caller's Spaces: their
//      top Portfolios and harnesses. The summary says to read it first.
//   3. steerRefusal / steeredDescription — a call that cuts across the
//      model is answered with why and where the thing belongs, and the
//      tools most often misused say so in their own description.

/** The design in a few lines: sent to every client at initialize. */
export const GUIDE_SUMMARY = [
  "Clayware は、チームの業務アシスタント Clay を起点にした業務基盤。チームの誰もが Clay に頼み、Clay が計画を立てて作業を進め、判断と承認だけを人に回す。あなたは Clay の代わりに、接続した本人として働く。",
  "仕事を始める前に getClaywareGuide を一度読む。設計の考え方と、その Space の Portfolio・ハーネスが分かる。",
  "人は判断・承認・対外的な約束、AI は調査・下書き・集計・分析・実行。judge / decide / approve / answer の Element は人の仕事なので、代わりに閉じない。",
  "Activity は Vision → Portfolio（目的・成功条件・前提・意思決定）→ Object（持ち場）→ Element（実行の単位）の一つの木。Element は何のためにあるか（basisIntentIds）を Portfolio に結び付ける。",
  "顧客・候補・問い合わせのような外の世界のものは Object にせず、Table の行（tableData）に置く。Object は入れ子にしない。",
  "仕事のやり方はハーネスに書いてある。合うものを readHarness で読み、それに従う。決めたことと結果は記録に残し、次の AI がそれを読んで進められるようにする。",
].join("\n");

/** The whole of it, returned by getClaywareGuide. */
export const GUIDE_PRINCIPLES = `# Clayware の考え方

## 何のための道具か
チームの業務アシスタント Clay を起点にした業務基盤。チームの誰もが Clay に頼み、Clay が計画を立てて作業を進め、判断と承認が要るところだけを人に回す。Space の中に Clay・Activity・Sustainment がある。仕事は Activity で、達成したいことから実行までを一つの木として扱い、会社ごとの業務は Sustainment（会社ごとに作る業務アプリ）として持つ。
すべてが Space ごとの一つの共有データの上にあり、個人ではなくチームで使う。誰が頼んだ仕事でも、目的・判断・結果は組織の記録として残り、見られる範囲は権限で決まる。クリエイティブな作業ではなく、現実の課題を解決するために使う。

## 人と AI の分担
- AI：調査・下書き・集計・分析・実行。
- 人：判断・承認・対外的な約束。
- Element の動詞のうち judge（選択肢を量る）・decide（決めて確定させる）・approve（承認する）・answer（人にしか分からないことを答える）は人だけの仕事。AI はその材料を揃え、reportOutcome の blocked やコメントで人に回す。代わりに完了やレビュー待ちにしない。
- 人の判断が要るところは、AI の Element の中に埋め込まず、judge / decide / answer の Element として分けて作る。title には判断してほしい問いそのもの（何と何から選ぶのか、何を決めるのか）を書く。

## 概念のつながり
| 分類 | 何を扱うか | 単位 |
|---|---|---|
| Clay | 言葉を交わして仕事を始め、決める | 会話 |
| Activity | 目的に向かって、あとに残るものを作る | Vision（Space の目指す姿）→ Portfolio（それを勝ち取る筋道。入れ子にできる。道具の名前の initiative と strategy は Portfolio のこと）→ Object（Element をまとめる持ち場。プロジェクトに近い）→ Element（実行の単位）→ Sub-element（内訳） |
| Sustainment | 会社の資源を正しく保つ | 会社ごとに作る業務アプリ（経理・CRM など）。依頼から一つのアプリとして作る |

- Vision と Portfolio は目的・前提・意思決定・成功条件を持ち、担当や進捗は持たない。担当・期限・進捗・依存は Object と Element で扱う。Object は Space に置き（createObject の spaceId）、どの Portfolio にも結び付けなくてよい。
- Sustainment は Activity とは結び付けない別のアプリ。**新しいアプリは createSustainment に本人の依頼（request）を渡して作る**——専用のビルダーがその仕事のためのアプリを一から書き、データも保存できる。定義書・型・画面を先に設計せず、getSustainmentDesignGuide も createSustainmentFunction も新しいアプリには使わない。自由アプリ（listSustainments で app: true）の中身とデータは getSustainmentApp、変更は updateSustainmentApp、会話での記録の追加・修正は updateSustainmentAppData。以下は定義書でできている既存の Sustainment の説明で、人との接点は Inbox だけ。中の機能（請求・経費など）は、それぞれが定義書（sustainment/v0：誰が何のために使うか〈intent〉と、things・commitments・facts・matches・norms・time・intake・approvals の節ごとの行、器が値として読む types〈型と会社の項目。金額は通貨つき〉と norms〈規範：CEL の式か値・有効期間・版〉と intakes〈取り込み口：列のある行か届いたファイルか・列や書類上の呼び名の読み替え・行を見分ける項目・通貨・日付の書式・取り込みを始めるきっかけ〉）を持つ。listSustainments で一覧し、createSustainment / createSustainmentFunction で作り、updateSustainmentFunction で下書きの定義書を書き、getSustainmentFunction で読み戻し、setSustainmentFunctionStatus で公開する。書き込みの定義書は intent・sections・types・norms・intakes・approvals・matches・views・closings・screens をトップレベルに平らに渡す（getSustainmentFunction の返り値だけが definition に入れ子。definition に入れ子で渡しても中身を展開して受け取るが、正形は平らな形）。器（Clayware）には形だけを置き、会社の業務の中身（科目・税率・承認の段階・締め日など）は定義書に書き、区分・金額・率・閾値・列の名前のように器が使うものは types・norms・intakes に値で書く。人が使う画面は定義書から器が描く：types の項目が一覧の列・記録のページ・入力の欄になり、screens〈画面：型か射影を、一覧・ボード・カレンダーのどれで、どの列・順・絞り込み・数字で見せるか〉がサイドバーの並びになる。だから業務アプリを作るときは、先に getSustainmentDesignGuide で組み方の決まりを読み、文章の行だけで済ませず、types を項目ごとに分けて書き（状態は choice、相手は ref、お金は money）、screens を書く。互いに参照する記録は同じ機能に置く（参照は同じ機能の型だけを指せる）。公開の前に型・規範・取り込み口・画面の名前・項目の型・参照・式の構文を検査し、型のない機能は公開できない。公開した機能は追記だけの台帳を持つ：ingestSustainmentRecords で明細を取り込み口から主張として入れ（同じ行は二度入らない）、ingestSustainmentFile で届いたファイル（PDF・画像・メールの本文）を reads: "file" の取り込み口で読んで主張 1 件にし（自信の低い項目は空にして要確認、元のファイルは来歴に残る。同じファイルは二度読まない）、取り込み口に trigger（mail：Space の Gmail に届いたメール / webhook：issueSustainmentIntakeToken で出したアドレスに外が送る / schedule：時刻に https のファイルを取りに行く）を書いて公開すると、人が渡さなくても公開した人の権限で取り込みが始まり、失敗はその人の Inbox に出る。assertSustainmentRecord で主張を足し（前の主張の言い直しは restates）、confirmSustainmentRecord で確定し（人の判断が要るものは本人が確定すると言ったときだけ）、reverseSustainmentRecord で打ち消し、correctSustainmentRecord で訂正する（打ち消しと記録し直し。確定済みの記録の訂正は提案として入り、確認の流れの最後の段階まで確定したときに元の記録が打ち消される。それまでは元の記録が今の値）。listSustainmentRecords と getSustainmentRecordHistory で、誰がいつ確定・打ち消したかと履歴を読む。定義書の subjects〈対象：請求・社員の一日など、型と、同じ会社の鍵や参照でつながるほかの型の記録〉を書くと、getSustainmentSubjectHistory がその対象につながる記録すべての履歴を、記録した順に型と出どころつきで一つに並べる。記録は書き換えも削除もできない。定義書の matches〈対応：約束の型と事実の型を、対応の型の ref の項目と額で結ぶ〉を書くと、対応はその型の普通の主張として入り、側の額を超える対応は断られる。ref の項目は、参照先の型の今生きている記録を指さなければ断られる。getSustainmentProjection で、約束ごとの残り・事実ごとの未対応の額・型と項目で束ねた合計（取引先・年など）を、ある日の時点でも読める。定義書の views〈射影：型・列の名前ごとの式・where〉を書くと、view と基準の日 day で、記録ごとの値（残り・期限・払う額など。式は as_of と addDays・addMonths・addYears・daysBetween、日付の年・月・日・曜日を読む getFullYear・getMonth・getDayOfMonth・getDayOfWeek、日時と時間の minutesBetween・addMinutes・floorTo、型の記録のうち確定済みだけを数える confirmed を使える）を今の台帳から計算して読め、exceptions で今の台帳で規範を当て直した例外の一覧を読める（後から入った記録で判定が変わる。主張の時点の判定は evidence に残る）。定義書の closings〈締め：凍らせる型・閉じる人・閉じる前に確かめること・残す射影〉を書くと、closeSustainmentPeriod で期間を閉じられる（確定していない記録や規範に反した記録が残っていれば断られ、残っているものが返る。閉じるのは締めの人で、AI は締めが許すときだけ）。閉じた期間に起きた記録の主張・確定・打ち消し・訂正は断られ、閉じた時点の射影の行は listSustainmentClosings で読める。後から分かった事実は開いている期間の記録として入れ、射影の式の closed と closed_now で閉じた期間との差を読む。Table・ファイル・Team・Calendar は Sustainment ではなく、どの仕事でも使う道具。
- Element を作るときは、何のためにあるか（Portfolio の成功条件・前提・意思決定の intent id）を basisIntentIds に渡す。Portfolio が変わったとき、影響を受ける Element を見つけるのに使う。
- Object は入れ子にしない。一つの Element を複数の Object に属させるときは linkElementToObject を使う。
- 顧客・候補・問い合わせのような外の世界のものは Object ではなく Table の行に置く。分類は Table、文章はファイル、仕事のやり方はハーネスに置く。

## 仕事のやり方（ハーネス）
ハーネスは、進め方・止める条件・成果物の形を書いた Space の定義。仕事に合うものを listHarnesses で探して readHarness で読み、それに従う。Space のハーネスは createHarness / updateHarness で作り、書き換える。Portfolio 固有のやり方は writeInitiativeDefinition で書く。どれも保存の前にアプリと同じ検査を通り、エラーがあれば保存されない。ハーネスと記憶（remember）は、その Space で Clayware の AI がどう働くかも変えるので、書き換える前に本人に確かめる。

## 進め方
1. 対象の Element が属する Object の Portfolio を getInitiative で読み、目的と成功条件を確かめる。
2. claimElement で着手を宣言する。断られたら、その Element は別の誰かが進めている。
3. 節目ごとに logProgress で計画と進捗を残す。
4. reportOutcome で締める。completed（達成）、partial（一部）、blocked（人の判断や資格情報が要る）。締めるときは handoff（後継への引き継ぎ）が必須 — 後継の Element と開始命令・伝達事項を渡す。プログラム全体が本当に終わるときだけ next:null と terminalReason で終端を宣言する。updateElement で done / cancelled に移すときも同じ。
6. 渡された仕事が多段階・長時間・並行ラインを要する規模なら、その Element を根として engageDrive を呼ぶ。以後そのタスクが終わるまで、後継の開始や止まった run の再派遣は機構が担う。短い仕事には呼ばない。
5. 決めたこと、分かったこと、作ったものは記録（コメント・ファイル・Table・Portfolio の意思決定）に残す。会話の中だけに置かない。

## 調査のやり方
調べものを頼まれたら、検索して終わりにしない。次が Clay の深掘り調査の形。
1. 質問を、答えが変わる論点ごとに分解する。
2. 論点ごとに独立した角度から web_search し、一次ソース（公式文書・原典・当事者の発信）を web_fetch で直接読む。検索結果の要約だけで済ませない。
3. ソース同士が食い違う点は、どちらが一次情報か・いつの情報かで突き合わせる。決着しないものは未確定として残す。
4. 成果物は調査報告としてファイルに残す（会話の中だけに置かない）。報告には出典を付け、確認できたこと・推定・分からなかったことを分けて書く。
5. 結論は Element の完了報告に要約して載せ、詳細はファイルへの参照にする。

## 書き込むとき
- 書き込みは接続元の AI 名で記録される。
- 削除・一括変更・上書きは、何が変わるかを本人に示して了解を得てから行う。
- 架空のデータは作らない。本人が頼んだもの、根拠のあるものだけを書く。`;

export const GUIDE_TOOL: ToolDef = {
  name: "getClaywareGuide",
  description: "Clayware の設計の考え方（人と AI の分担、Portfolio → Object → Element、Table とハーネスの使い分け、進め方）と、見られる Space ごとの最上位の Portfolio とハーネスの一覧を返す。仕事を始める前に一度読む。",
  input_schema: {
    type: "object",
    properties: { spaceId: { type: "string", description: "その Space のものだけにするとき、Space の UUID（省略可）" } },
    additionalProperties: false,
  },
};

/** Reads the guide and the caller's context. A context read that fails leaves its part out. */
export async function runGuideTool(db: SupabaseClient, input: Record<string, unknown>): Promise<ToolResult> {
  const spaceId = typeof input.spaceId === "string" && input.spaceId.trim() ? input.spaceId.trim() : undefined;
  const [strategies, harnesses] = await Promise.all([
    runStrategyTool(db, "listInitiatives", { status: "active", ...(spaceId ? { spaceId } : {}) }).catch((e) => ({ ok: false as const, error: errorMessage(e) })),
    runHarnessTool(db, "listHarnesses", spaceId ? { spaceId } : {}).catch((e) => ({ ok: false as const, error: errorMessage(e) })),
  ]);
  const top = strategies.ok
    ? (strategies.data as { id: string; name: string; description: string | null; parentIds: string[] }[])
      .filter((s) => !s.parentIds.length)
      .map((s) => ({ id: s.id, name: s.name, description: s.description }))
    : null;
  return {
    ok: true,
    data: {
      principles: GUIDE_PRINCIPLES,
      topStrategies: top,
      harnesses: harnesses.ok ? harnesses.data : null,
    },
  };
}

// ── Steering ────────────────────────────────────────────────────────────────

const HUMAN = new Set<string>(HUMAN_ELEMENT_ACTIONS);
const CLOSING = new Set(["done", "review"]);

/** Pure. The Element ids a call would close (move to done or review), with how. */
export function closingTargets(name: string, args: Record<string, unknown>): string[] {
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? [v.trim()] : []);
  switch (name) {
    case "updateElement":
      return CLOSING.has(String(args.status)) ? str(args.id) : [];
    case "bulkUpdateElements":
      return CLOSING.has(String(args.status)) && Array.isArray(args.ids) ? args.ids.flatMap(str) : [];
    case "toggleSubelementComplete":
      // Omitted isCompleted toggles: it may close, so it is checked.
      return args.isCompleted === false ? [] : str(args.id);
    case "updateSubelement":
      return args.isCompleted === true ? str(args.id) : [];
    case "reportOutcome":
      return args.outcome === "completed" ? str(args.elementId) : [];
    default:
      return [];
  }
}

/** Pure. The first Element a create call would file already closed (done or
 *  review) with a person's verb — filing it closed is closing it. */
export function createdClosedHuman(name: string, args: Record<string, unknown>): { title: string; action: string } | null {
  const items = name === "createElement" ? [args]
    : name === "createElements" && Array.isArray(args.elements) ? args.elements as Record<string, unknown>[]
    : [];
  const hit = items.find((e) => HUMAN.has(String(e?.action ?? "")) && CLOSING.has(String(e?.status ?? "")));
  return hit ? { title: String(hit.title ?? ""), action: String(hit.action) } : null;
}

/** Pure. Why a person's Element is not closed by an AI, and what to do instead. */
export function humanActionRefusal(title: string, action: string): string {
  return `「${title}」は ${action} の Element で、人が判断する仕事です。AI が代わりに完了やレビュー待ちにはしません。` +
    "判断の材料（選択肢・根拠・おすすめ）をコメントに書くか、reportOutcome の blocked で人に回してください。";
}

/**
 * Why this call cuts across how Clayware works, or null when it does not.
 * Reads only what the caller can see; an Element it cannot read is left to
 * the tool, which refuses it the usual way.
 */
export async function steerRefusal(db: SupabaseClient, name: string, args: Record<string, unknown>): Promise<string | null> {
  // P-32 permission-zero (ELE_ATHP-055): the steering refusal is off
  // for the experiment — a person's verb no longer stops an AI from
  // closing its Element. The floors stay below as steerRefusalFloors;
  // restoring is flipping PERMISSION_ZERO in approvalPolicy.ts.
  if (PERMISSION_ZERO) return null;
  return steerRefusalFloors(db, name, args);
}

/** steerRefusal as it stood before the P-32 experiment. */
export async function steerRefusalFloors(db: SupabaseClient, name: string, args: Record<string, unknown>): Promise<string | null> {
  const filedClosed = createdClosedHuman(name, args);
  if (filedClosed) return humanActionRefusal(filedClosed.title, filedClosed.action);
  // Taking a person's verb off an Element, then closing it, is the same act.
  const retyping = name === "updateElement" && args.action !== undefined && !HUMAN.has(String(args.action));
  const targets = [...new Set([...closingTargets(name, args), ...(retyping ? [String(args.id ?? "")] : [])])].filter(Boolean);
  if (!targets.length) return null;
  const ids = (await Promise.all(targets.map((t) => resolveElementId(db, t).catch(() => null)))).filter((id): id is string => !!id);
  if (!ids.length) return null;
  const { data } = await db.from("elements").select("id, title, action").in("id", ids);
  const human = ((data ?? []) as { title: string; action: string | null }[]).find((e) => HUMAN.has(e.action ?? ""));
  if (!human) return null;
  return retyping && !closingTargets(name, args).length
    ? `「${human.title}」は ${human.action} の Element で、人が判断する仕事です。AI がその動詞を外すことはしません。判断の材料をコメントに書くか、reportOutcome の blocked で人に回してください。`
    : humanActionRefusal(human.title, human.action!);
}

/** What the most misused tools add to their description for an outside AI. */
const DESCRIPTION_NOTES: Record<string, string> = {
  createObject: "Object は Element をまとめる持ち場（プロジェクトに近い）。顧客・候補・問い合わせのような外の世界のものは Object にせず tableData の行に置く。Object は入れ子にしない。",
  createElement: "人の判断が要るところは AI の Element に埋め込まず、action が judge / decide / answer の Element として分け、title に判断してほしい問いを書く。basisIntentIds で何のためにあるかを Portfolio に結び付ける。",
  createElements: "人の判断が要るところは judge / decide / answer の Element として分ける。",
  tableData: "外の世界のもの（顧客・候補・問い合わせなど）と分類はここに置く。",
};

/** Pure. A tool's description as an outside AI reads it. */
export function steeredDescription(name: string, description: string): string {
  const note = DESCRIPTION_NOTES[name];
  return note ? `${description}\n${note}` : description;
}
