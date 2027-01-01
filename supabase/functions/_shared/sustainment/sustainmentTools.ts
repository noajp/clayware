import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { errorMessage, type BoardActor, type ToolDef, type ToolResult } from "../boardTools.ts";
import {
  DEFINITION_CONTRACT, DEFINITION_SECTIONS, SECTION_META, gapText, nextOrder, publishGaps, readDefinition, statusPatch, withSection,
  type DefinitionGap, type DefinitionSection, type FunctionDefinition, type FunctionStatus,
} from "./sustainmentDefinition.ts";
import { DESIGN_TOOLS, DESIGN_TOOL_NAMES, runDesignTool } from "./sustainmentDesign.ts";
import { APP_READ_TOOLS, APP_TOOL_NAMES, APP_WRITE_TOOLS, assertAppBudget, runAppTool, startAppBuild } from "./sustainmentApp.ts";
import { LEDGER_READ_TOOLS, LEDGER_TOOL_NAMES, LEDGER_WRITE_TOOLS, runLedgerTool } from "./sustainmentLedger.ts";
import { SCHEMA_VIOLATION_PREFIX } from "../runEvents.ts";
import { READING_TOOLS, READING_TOOL_NAMES, runReadingTool } from "./sustainmentReading.ts";
import { TRIGGER_TOOLS, TRIGGER_TOOL_NAMES, runTriggerTool } from "./sustainmentTriggers.ts";
import { NORM_VERSION_TOOLS, NORM_VERSION_TOOL_NAMES, readNormProposals, runNormVersionTool } from "../sustainmentNormVersions.ts";

// Sustainments — the containers a Space builds for itself (the apps on its
// ModeRail) — and their functions' definition documents (contract
// `sustainment/v0`, PRODUCT.md §9.4), for every entry, including one
// without a browser: an FDE or the Agent building a company's business apps
// over MCP or the REST API.
//
// A Sustainment is created through the create_sustainment RPC: it numbers
// order_index on the server, in the same statement that inserts, and lands
// the Sustainment and its initial functions in one transaction. A
// definition's shape is checked by the page's own pure functions
// (sustainmentDefinition.ts is web/src/Function/sustainment/definition.ts).
// Every call runs with the caller's JWT, so RLS draws the same line the
// page does: members read and add, drafts are any member's to edit, and
// publishing or taking a function back to a draft is for whoever made it or
// the Space's owner. As on the page, only a draft is edited. RLS refuses a
// change by matching no row; that is reported as a refusal, never as a save.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DEFINITION = 100_000;

const SECTIONS_HINT = `sections は節の名前 → 行の配列。節は ${
  DEFINITION_SECTIONS.map((s) => `${s}（${SECTION_META[s].hint}）`).join("・")
}。行は人が読める短い文。会社の業務の中身（科目・税率・締め日など）はここに書く。`;

const TYPED_HINT = "types・norms・intakes・approvals・norm_approvals・matches・allocations・views・closings・subjects・screens は器が値として読む部分。"
  + "types は型の配列：{ key, label?, kind（party / resource / place / document / commitment / fact）, fields: [{ key, label?, type（text / number / money / quantity / date / datetime / boolean / choice / ref）, currency?, unit?（数量の単位を一つに決める）, units?（記録ごとに単位の違う数量の、使える単位の配列。値は { amount, unit } でどれか一つを持つ。unit と units はどちらか一方）, options?, ref? }] }。"
  + "norms は規範の配列：{ key, label?, on?（型の key）, expr?（CEL の式。型・項目・規範の key を名前に使える）, value?（{ amount: \"60000\", currency: \"JPY\" } / { amount, unit } / { amount } / 文字列 / 真偽）, per?（day / week / month / quarter / year）, valid_from?, valid_to?（yyyy-MM-dd、両端を含む）, version（1 から。同じ key の版は期間が重ならない）, derive?（on の型の項目の key。式の値でその項目を埋める）, refuse?（true なら反した主張を断る） }。"
  + "on のある規範は、台帳に主張が入るとき、その記録の起きた日に有効な版で当たる。derive のない規範は検査（式が true なら守った）。金額は小数のまま正確に計算し、通貨や単位の違う額どうしの演算・比較は計算できない（合計は通貨・単位ごとに分かれる）。空の項目を名前で読むと計算できないので、空かもしれない項目は has で確かめてから読む：has(項目)＝その記録自身の項目に値があるか、has(x.項目)＝一覧の記録や参照の先の項目に値があるか（例：has(appeal) && appeal == \"KITCHEN\" ? \"KIT\" : \"GEN\"、確認の流れの条件 !has(client)）。式で使える関数：floor / ceil / round（x, 桁）、min / max、abs、sum / count / avg、size、addDays（日付, 日数）＝その日数後の日付、daysBetween（日付 a, 日付 b）＝a から b までの日数、addMonths（日付, 月数）・addYears（日付, 年数）＝その月数・年数後の同じ日（その月にない日は月の最後の日。例：有効の最後の日 addDays(addYears(obtained, 4), -1)）、日付や日時の .getFullYear()＝年・.getMonth()＝月（1〜12）・.getDayOfMonth()＝日（1〜31）・.getDayOfWeek()＝曜日（0 が日曜〜6 が土曜。日時は書かれた日で読む。例：日曜なら次の日 [d, addDays(d, 1)].filter(x, x.getDayOfWeek() != 0)[0]）、文字の .contains / .startsWith / .endsWith / .size()、minutesBetween（日時 a, 日時 b）＝a から b までの時間（min の数量）、addMinutes（日時, 時間）＝その時間後の日時（同じ書き方で返す。時間は min か h の数量）、floorTo（x, 刻み）＝x を刻みの倍数に切り捨てる（例：floorTo(worked - shift_length, ot_step)）、confirmed（型の記録の一覧）＝そのうち確定済みの記録だけ（承認の要る記録で、まだ認められていないものを数えない。例：sum(confirmed(credit).filter(c, c.contract == contract).map(c, c.amount))。射影を asOf で読むときは、その日の終わりまでに確定したものだけ）。日時は yyyy-MM-dd HH:mm か ISO 8601 で、UTC からの偏り（+05:30 など）があるものとないものは混ぜて計算できない。単位 min と h は時間として換算し合う（混ぜた演算は min になる）。ほかの単位は換算しない。日付（yyyy-MM-dd）どうし、同じ書き方の日時どうしは < や == で比べられる。参照の項目は、指す記録の項目を読める（例：client.withholding_target）。"
  + "intakes は取り込み口の配列：{ key, label?, reads?（\"rows\"＝列のある行〈既定〉 / \"file\"＝届いたファイル 1 通を 1 件として AI が読む）, type（行かファイルごとに入る型の key）, columns（項目の key → 取り込むデータの列の名前。reads が file なら書類上の呼び名。units の数量の項目は「qty.unit」→ 単位の列で単位を別の列から読める。単位の列がなければ「800 kg」のように数量の後ろに書かれた単位を読む）, row_key?（行を見分ける項目の key の配列。省略時は読むすべての項目。file では書かない）, on_change?（同じ行の鍵で中身が違う行、つまり元の仕組みが出し直した行の扱い。skip（既定）は入れずに答えの changed に違いを並べる、restate はその行の今の記録を訂正（打ち消しと、取り込み口からの言い直し）にする。file では書かない）, occurred?（起きた日を持つ date / datetime の項目）, currency?（通貨を固定しない金額の項目の通貨）, decimal?（\".\" か \",\"）, date_format?（例：yyyy/MM/dd、dd.MM.yyyy）, trigger?（人が渡さなくても取り込みを始めるきっかけ。{ on: \"mail\", from?（送り主のアドレスか @ の後ろ）, subject?（件名に含む語）, attachment?（pdf / image / text / any / body。省略時は添付、なければ本文）, every?（見る間隔の分。5〜1440、既定 15） }＝Space の Gmail の接続に届いたメール。reads が file の取り込み口だけで、from か subject が要る / { on: \"webhook\" }＝外のシステムが送る。アドレスとトークンは issueSustainmentIntakeToken / { on: \"schedule\", cron（分 時 日 月 曜日）, timezone?, url（https） }＝その時刻にファイルを取りに行く。動くのは公開した人の権限で、失敗はその人の Inbox に出る） }。取り込みは rows なら ingestSustainmentRecords、file なら ingestSustainmentFile。"
  + "approvals は確認の流れの配列：{ key, label?, type（確定する主張の型の key。型ごとに一つ）, steps: [{ label?, role?（\"owner\"＝Space の owner / \"member\"＝Space のメンバー）, workers?（確定してよい Worker の UUID の配列）, ai?（true なら、その段階を確定できる人の権限で動く Agent も確定してよい）, when?（その型の項目・規範・型を使う CEL の式。真になる主張だけがその段階を通る。例 \"!client.exists(c, c.payer_alias == payer_name)\"。ない段階はどの主張も通る。条件の中だけで corrects（その主張が確定済みの記録の訂正の提案なら true）と was.<項目>（訂正される確定済みの記録の項目）も読める。例 \"corrects\"・\"!corrects\"・\"corrects && was.rate != rate\"）, not_by?（[\"claimant\"] なら、その主張を出した人（記録した人。Agent や取り込みが人の代わりに入れた主張はその人、訂正の提案は提案した人）は名指しされていてもその段階を確定できない：出す人と承認する人を分ける） }]（上から順に。role か workers が要る）, reversal?（確定済みの記録を打ち消せる人：{ label?, role?, workers?, ai?（true なら、その人の権限で動く Agent も打ち消してよい）, reason?（true なら打ち消しに理由 note が要る） }。role か workers が要る。書くと、確定済みの記録の打ち消しはその人だけができ、どの reversal として打ち消したかが記録の evidence.reversal に残る。書かない型の確定済みの記録は、だれでも打ち消せる。確定済みの記録の訂正は打ち消しではなく、steps を通る提案になる） }。approvals のある型の主張は、主張の時点の項目で通る段階が決まり（式を評価できない段階は通す。どの段階も通らなければ全段階を通す。記録の evidence.route に理由が残る）、各段階で名指しされた人（ai の段階ではその人の Agent も）だけが確定でき、前の段階を確定した人（その人の Agent の確定を含む）は次の段階を確定できず、not_by に claimant のある段階は主張を出した人（その人の Agent を含む）が確定できず、通る最後の段階で確定になる。主張が入ると、次の段階の人の Inbox に確認待ちが出る。approvals のない型は、メンバーの誰かが一度確定すれば確定。"
  + "norm_approvals は規範の承認の配列：{ key, label?, norm（新しい版を認める規範の key。規範ごとに一つ）, steps: [{ label?, role?, workers?, ai?, not_by? }]（approvals の段階と同じ形で、条件 when は書かない。not_by の claimant は版を出した人） }。norm_approvals のある規範は、公開したまま proposeSustainmentNormVersion で新しい版を提案でき、提案は段階の人の Inbox に出て、confirmSustainmentNormVersion で上から順に認められ、最後の段階で定義書の norms に次の版として入る（始まる日の前日で、終わりのない前の版を閉じる）。認められるまでは前の版が当たる。誰が出し、誰がいつ認めたかは getSustainmentFunction の normProposals に残る。"
  + "matches は対応の配列：{ key, label?, type（対応の記録を持つ型の key。型ごとに一つ）, amount（その型の金額か数量の項目：一件の対応で当てる額）, commitment: { field（対応の型の ref の項目で、約束の側〈請求・発注・予定〉を指す）, amount（指す型の、全体の額の項目） }, fact: { field（事実の側〈入金・入荷・打刻〉を指す ref の項目）, amount } }。対応の記録はその型の普通の主張（assertSustainmentRecord）で、確定・打ち消し・訂正も同じ。少なくとも一方の側を指し、額は 0 より大きく、ある側に当てた額の合計がその側の額を超える対応は断る。残りと合計は getSustainmentProjection で読む。ref の項目は、参照先の型の今生きている記録の id でなければ断る（取り込みでは、参照先の型の文字の項目が一致する記録が一つだけなら、その id に結ぶ）。"
  + "allocations は配分の配列：{ key, label?, from（分ける記録の型の key）, amount（from の金額か数量の項目：分ける全体の額）, to（区分の行の型の key）, into（to の金額か数量の項目：各行の額）, share?（to の数の項目：各行の全体に対する割合）, places?（割合から出す額を丸める小数の桁。ペンスなら 2。省略時は全体の額の書かれた桁）, ref?（to の、from を指す ref の項目。台帳が元の記録を指させる）, lines（from の記録の項目・規範・型を読む CEL の式で、行ごとの map〈to の項目 → 値〉の配列を返す。例 \"employee == \\\"E1\\\" ? [{\\\"fund\\\": \\\"FC\\\", \\\"share\\\": share_e1_fc}, {\\\"fund\\\": \\\"AL\\\", \\\"share\\\": share_e1_al}] : [{\\\"fund\\\": \\\"GEN\\\", \\\"share\\\": 1}]\"） }。from の記録が台帳に入るとき（取り込み・主張・訂正）、台帳が式で行を作り、元の記録の一部として evidence.allocations に残す。into を渡さない行は 全体 × share を places の桁で四捨五入し、最後の行が残りを取る（share はすべての行に渡し、合計がちょうど 1）。行の額の合計が全体と 1 単位でも違えば主張を断る。各行には to の型の規範が当たる（ref で元の記録を読める）。行は元の記録の確認の流れ・確定・打ち消しに従い、射影・規範・合計からは to の型の記録として読める。分け方を人が変えるときは correctSustainmentRecord の allocations に行を渡す。人が渡した分け方は、その後の訂正と取り込みの言い直しでも同じ分け方で残る。締めで to の型を凍らせるときは from の型も凍らせる（行は元の記録と一緒にしか変わらない）。"
  + "views は射影の配列：{ key, label?, type（読む型の key）, columns（列の名前 → CEL の式。その型の規範と同じく型の項目・参照の先・規範・型の記録の一覧を読み、ほかに as_of＝基準の日〈yyyy-MM-dd〉と stage＝claim / confirmed を使える。例 { \"left\": \"qty - sum(delivery.filter(d, d.order_ref == ref).map(d, d.qty))\", \"overdue\": \"as_of > addDays(date, party.days)\" }）, where?（真になる記録だけを並べる CEL の式）, order?（行の並び：[{ column（射影の列の名前）, desc?（true なら大きい・遅い順） }] の配列。先の列から順に比べ、日付・数・金額・文字はそれぞれの順に並ぶ〈金額は通貨・単位ごと〉。値のない行は最後、すべて同じ行は台帳の順のまま。会社が決めた順は、順の数を出す列を足して並べる。例 [{ \"column\": \"valid_until\" }, { \"column\": \"staff_no\" }]。読み出し・CSV・締めが残す行はこの順。省略時は台帳の順）, params?（読む人がそのたびに指定する値〈研究費・荷主・事業所・月など、だれの・いつの報告か〉：[{ key（式で読む名前。型の項目・規範・型・as_of などと重ねない）, label?, type?（text〈既定〉・day〈yyyy-MM-dd〉・number） }]。列・where・export の行の式は as_of と同じく名前で値を読む。例 params [{ \"key\": \"for_proj\", \"label\": \"研究費\" }, { \"key\": \"period\" }] と where \"proj == for_proj && month == period\"。getSustainmentProjection の params ですべての値を渡す。締め〈closings の views〉には残せない）, export?（会社の外〈助成元・会計ソフト・給与計算の会社〉に渡す形：{ columns: [{ column（射影の列の名前）, name?（外の列名。空白や記号も書ける。省略時は列の名前） }]（書き出す順）, places?（数と金額の小数の桁。0〜12、四捨五入）, total?: { label（合計の行の見出し。例 \"Total\"）, column（見出しを置く列） }, after?: [{ label（終わりの行の見出し。例 \"COMPENSATION\"）, column（見出しを置く列）, values（列の名前 → CEL の式。射影の行 rows〈各行は射影の列の名前で読む map〉・as_of・規範を読み、型の記録は読まない。例 { \"Value\": \"abs(sum(rows.filter(r, r.Reason == \\\"R-DMG\\\").map(r, r.Value)))\" }。書かない列は空） }]（合計の行のあとに順に置く。補償・差し引きの残り・比・期間の名前など、和でない集計の行）, before?: [{ label, column, values }]（列の名前の行の上に順に置く行。形は after と同じで、式は射影の引数・as_of・規範・型の記録の一覧を読み、rows は読まない。例 { \"label\": \"Lab\", \"column\": \"No\", \"values\": { \"Date\": \"[project.filter(p, p.code == for_proj)].map(ps, ps[0].lab)[0]\" } }。報告の相手の名前・区分・番号など。型の記録を読む before の射影は締めに残せない） }。getSustainmentProjection の format=csv で、この形の CSV を返す。金額は通貨を外した数、合計の行は各列の金額の合計、終わりの行は式の値を places で書く） }。射影は保存せず、getSustainmentProjection の view で読むたびに今の台帳から計算する（規範も今の台帳で当て直す）。締めが残す射影では、ほかに closed（基準の日より前に閉じた最後の期間が残したその記録の行：列の名前 → 値）と closed_now（同じ期間を今の台帳で数え直した行）を使える。閉じた期間がその記録を残していなければ空の map（例 { \"lop_reversal\": \"has(closed.lop) ? closed.lop - closed_now.lop : 0.0\" }）。"
  + "closings は締めの配列：{ key, label?, types（閉じた期間に凍らせる型の key の配列。記録の起きた日、なければ記録した日で期間に入るかを決める）, role?・workers?（閉じられる人。確認の流れの段階と同じ）, ai?（true なら、閉じられる人の権限で動く Agent も閉じられる。既定は AI を断る）, requires?（\"confirmed\"＝期間の記録がすべて確定済み / \"no_exceptions\"＝規範に反した記録がない、の配列）, views?（閉じた時点の行を残す射影の key の配列。期間の最後の日で計算する） }。期間は閉じるときに closeSustainmentPeriod の from・to で渡す。"
  + "subjects は対象の配列：{ key, label?, type（対象の記録の型の key。請求・購買の請求書・社員の一日など）, by?（対象を名指す type の項目の key の配列。例 [\"claim_no\"]・[\"employee\", \"date\"]。履歴を値で引ける）, related（対象につながる記録：[{ type（つながる型の key）, of?（どの型の記録につながるか。省略時は対象の型。前の related の型を書くと二段でつながる）, on（type の項目 → of の項目。すべて等しい記録がつながる。type の ref の項目が of の記録を指すときは \"$id\"） }]（上から順に結ぶ）。例 [{ \"type\": \"serve\", \"on\": { \"claim_no\": \"claim_no\" } }, { \"type\": \"apply\", \"on\": { \"claim_no\": \"claim_no\" } }, { \"type\": \"receipt\", \"of\": \"apply\", \"on\": { \"txn\": \"txn\" } }]） }。配分の行の型は対象にも related にもできない（行の履歴は元の記録の履歴）。対象の履歴は getSustainmentSubjectHistory で読む。"
  + "screens は使う人が開く画面の配列（サイドバーの順）：{ key, label?（画面の名前）, icon?（\"lucide:receipt\" など）, type（記録を並べる型の key）か view（射影の key）のどちらか一つ, layout?（\"table\"＝一覧〈既定〉 / \"board\"＝group の値ごとの列にカードを並べる / \"calendar\"＝date の日に並べる）, columns?（出す項目の key を順に。射影なら列の名前）, group?（board の列を作る choice / ref / boolean の項目）, date?（calendar の date / datetime の項目）, order?（[{ column, desc? }]）, filter?（[{ field, is: [値] }]。その値の記録だけを並べる）, metrics?（一覧の上と概要に出す数字：[{ key, label?, sum?（合計する金額・数量・数の項目。なければ件数）, filter? }]）, totals?（一覧の足元で合計する項目。単価や率は合計しない）, labels?（射影の列の名前 → 人が読む名前） }。射影の画面は columns・totals・labels だけを書き、条件と順は射影に書く。画面に出てこない型と射影も、器が型から作った画面で開ける。"
  + "**業務アプリとして使える画面になるかは、types と screens で決まる**。記録する型は項目ごとに分け（取引先・金額・期日・状態を一つの文にしない）、状態は choice（並びが進む順）、相手は ref、お金は money（決まった通貨なら currency）にする。型に title（記録の名前にする項目の key）を、長い文の項目に format: \"multiline\"、ほかの文字の項目に必要なら \"email\" / \"phone\" / \"url\" を、書き方に迷う項目に help（書式や例を一行で）を書く。段階のある仕事（商談・申請・問い合わせ）は board、期日や予定は calendar も足し、毎日見る数字は metrics に書く。"
  + "金額は文字列の 10 進数で、通貨（ISO 4217）か単位を付ける。区分名・率・閾値・列の名前は会社の値としてここに書く。渡した types・norms・intakes・approvals・norm_approvals・matches・allocations・views・closings・subjects・screens はそれぞれ丸ごと置き換わり、渡さなければ残る。";

const typedSchema = (what: string) => ({ type: "array", description: what, items: { type: "object" } });

const sectionsSchema = {
  type: "object",
  description: SECTIONS_HINT,
  properties: Object.fromEntries(DEFINITION_SECTIONS.map((s) => [s, { type: "array", items: { type: "string" } }])),
  additionalProperties: false,
};

export const SUSTAINMENT_READ_TOOLS: ToolDef[] = [
  {
    name: "listSustainments",
    description: "Space の Sustainment（会社ごとに作る業務アプリ。経理・CRM など）を order_index 順に返す。app: true のものは自由アプリ（getSustainmentApp で中身とデータを読む）。定義書でできたものには、機能（請求・経費など）の id・名前・状態（draft / published）の一覧 functions と、総数 function_count・公開済みの数 published_count を付ける。",
    input_schema: {
      type: "object",
      properties: { spaceId: { type: "string", description: "Space の UUID（getMe の spaces にある activity_space_id）" } },
      required: ["spaceId"],
      additionalProperties: false,
    },
  },
  {
    name: "getSustainmentFunction",
    description: `Sustainment の機能を 1 つ、定義書（契約 ${DEFINITION_CONTRACT}）ごと返す。definition は intent（誰が何のために使うか）・sections・types・norms・intakes・approvals・norm_approvals・matches・allocations・views・closings・subjects・screens。normProposals は規範の版の提案（古い順）で、規範（rule）・状態（waiting / approved / rejected）・版の中身・出した人と日（proposedBy・proposedAt）・段階ごとに認めた／却下した人と日（steps）・待っている段階（waitingOn）・認められて入った版の番号（version。定義書の norms の proposal がこの id）を持つ。publishGaps は公開の前に直すこと（型・規範・取り込み口・確認の流れの検査を含む）で、空なら公開できる。`,
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "機能の UUID（listSustainments の functions[].id）" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  ...APP_READ_TOOLS,
  ...DESIGN_TOOLS,
  ...LEDGER_READ_TOOLS,
];

export const SUSTAINMENT_WRITE_TOOLS: ToolDef[] = [
  {
    name: "createSustainment",
    description: "Space に Sustainment（会社ごとの業務アプリ）を、依頼からそのまま作る。request に本人が欲しいアプリを本人の言葉で渡すと、専用のビルダーがその仕事のためのアプリを一から書き、データも保存できる形でそのまま使えるようになる。定義書・型・画面を先に設計しない。getSustainmentDesignGuide も createSustainmentFunction も、この経路では使わない。本人が言ったことに、会話から分かる文脈（誰が使うか、今どうやっているか、決まっている区分や数字）があれば request に含める。言われていない機能を足さない。依頼を受けたらすぐ返り、生成は裏で進む（building: true）。本人には作っていることを伝え、出来たかは getSustainmentApp で確かめられる。アプリを作るときは spaceId と request で一度で呼ぶ。name は決まっていれば添え、無ければ生成したアプリの名前になる。入力を保存しない・static・公開リンク・料金表や案内のような固定ページは、必ず kind: \"static\" を一緒に渡す（省略すると保存アプリになる）。",
    input_schema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "Space の UUID（getMe の spaces にある activity_space_id）" },
        name: { type: "string", description: "アプリの名前（例：経費）" },
        request: { type: "string", description: "欲しいアプリの依頼。本人の言葉をそのまま、会話で分かった文脈を添えて" },
        kind: { type: "string", enum: ["app", "static"], description: "app はデータを保存する業務アプリ（既定）。static は内容が生成時に固定され入力を保存しないページ（料金表・案内・計算機）で、こちらだけ公開リンクで共有できる" },
        icon: { type: "string", description: "'glyph:<Name>' / 'lucide:<kebab-name>' / 絵文字（省略可）" },
        description: { type: "string", description: "何のためのものか（1〜2 文、省略可）" },
      },
      required: ["spaceId"],
      additionalProperties: false,
    },
  },
  {
    name: "updateSustainment",
    description: "Sustainment を更新（name / icon / description / orderIndex）。指定したフィールドだけ patch。orderIndex は並べ替えのときだけ指定する。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Sustainment UUID" },
        name: { type: "string", description: "新しい Sustainment 名" },
        icon: { type: "string", description: "新しいアイコン（'glyph:<Name>' / 'lucide:<kebab-name>' / 絵文字）" },
        description: { type: "string", description: "新しい説明" },
        orderIndex: { type: "number", description: "並び順。指定しなければ変えない" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "createSustainmentFunction",
    description: `Sustainment に機能（請求・経費など）を下書きとして足す。先に getSustainmentDesignGuide を一度読み、その決まりで types と screens を組む。定義書の intent・sections・types・norms・intakes・approvals・matches・allocations・views・closings・subjects・screens を一緒に渡せる。定義書はトップレベルに平らに渡すのが正形（getSustainmentFunction の返り値は definition に入れ子だが、書き込みはその中身を展開する）。definition に入れ子で渡しても中身を展開して受け取る。${SECTIONS_HINT}${TYPED_HINT}`,
    input_schema: {
      type: "object",
      properties: {
        sustainmentId: { type: "string", description: "Sustainment の UUID（listSustainments の id）" },
        name: { type: "string", description: "機能の名前（例：請求）" },
        differences: { type: "string", description: "この会社で違うところ（チームの言葉で、省略可）" },
        intent: { type: "string", description: "誰が何のために使うか（省略可）" },
        sections: sectionsSchema,
        types: typedSchema("型（器が読む）。省略可"),
        norms: typedSchema("規範（器が読む）。省略可"),
        intakes: typedSchema("取り込み口（器が読む）。省略可"),
        approvals: typedSchema("確認の流れ（器が読む）。省略可"),
        norm_approvals: typedSchema("規範の承認（規範の新しい版を誰が順に認めるか）。省略可"),
        matches: typedSchema("対応（器が読む）。省略可"),
        allocations: typedSchema("配分（器が読む）。省略可"),
        views: typedSchema("射影（器が読む）。省略可"),
        closings: typedSchema("締め（器が読む）。省略可"),
        subjects: typedSchema("対象（履歴を横断して読む単位。器が読む）。省略可"),
        screens: typedSchema("画面（使う人が開く一覧・ボード・カレンダー。器が描く）。省略可だが、業務アプリとして使うものには書く"),
        definition: { type: "object", description: "定義書を入れ子で渡す別形（getSustainmentFunction の返り値の形）。中身を展開して受け取る。トップレベルと両方ある場合はトップレベルが優先" },
      },
      required: ["sustainmentId", "name"],
      additionalProperties: false,
    },
  },
  {
    name: "updateSustainmentFunction",
    description: `機能の名前・違い・定義書を書き換える。定義書は intent・sections・types…をトップレベルに平らに渡すのが正形（getSustainmentFunction の返り値は definition に入れ子だが、書き込みはその中身を展開する）。definition に入れ子で渡しても中身を展開して受け取る。sections は渡した節だけを丸ごと置き換え、渡さない節はそのまま残す。書き換えられるのは下書きだけ。公開済みのものは setSustainmentFunctionStatus で下書きに戻してから。${SECTIONS_HINT}${TYPED_HINT}`,
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "機能の UUID" },
        name: { type: "string", description: "新しい機能の名前" },
        differences: { type: "string", description: "空文字で消す" },
        intent: { type: "string", description: "誰が何のために使うか" },
        sections: sectionsSchema,
        types: typedSchema("型の一覧を丸ごと置き換える"),
        norms: typedSchema("規範の一覧を丸ごと置き換える"),
        intakes: typedSchema("取り込み口の一覧を丸ごと置き換える"),
        approvals: typedSchema("確認の流れの一覧を丸ごと置き換える"),
        norm_approvals: typedSchema("規範の承認の一覧を丸ごと置き換える"),
        matches: typedSchema("対応の一覧を丸ごと置き換える"),
        allocations: typedSchema("配分の一覧を丸ごと置き換える"),
        views: typedSchema("射影の一覧を丸ごと置き換える"),
        closings: typedSchema("締めの一覧を丸ごと置き換える"),
        subjects: typedSchema("対象の一覧を丸ごと置き換える"),
        screens: typedSchema("画面の一覧を丸ごと置き換える"),
        definition: { type: "object", description: "定義書を入れ子で渡す別形（getSustainmentFunction の返り値の形）。中身を展開して受け取る。トップレベルと両方ある場合はトップレベルが優先" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "setSustainmentFunctionStatus",
    description: "機能を公開する（published）か、下書きに戻す（draft）。公開は画面と同じ検査（intent・もの・約束か事実、型と規範の名前・項目の型・参照・式の構文）を通り、足りなければ何を書き足すかを返して公開しない。公開と下書きへの戻しは作った人か Space の owner だけ。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "機能の UUID" },
        status: { type: "string", enum: ["published", "draft"], description: "公開するなら published、下書きに戻すなら draft" },
      },
      required: ["id", "status"],
      additionalProperties: false,
    },
  },
  ...APP_WRITE_TOOLS,
  ...LEDGER_WRITE_TOOLS,
  ...READING_TOOLS,
  ...TRIGGER_TOOLS,
  ...NORM_VERSION_TOOLS,
];

export const SUSTAINMENT_DELETE_TOOLS: ToolDef[] = [
  {
    name: "deleteSustainment",
    description: "Sustainment を削除。配下の functions もまとめて消えるので必ず予告。",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "Sustainment UUID" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
];

export const SUSTAINMENT_TOOLS: ToolDef[] = [...SUSTAINMENT_READ_TOOLS, ...SUSTAINMENT_WRITE_TOOLS, ...SUSTAINMENT_DELETE_TOOLS];
export const SUSTAINMENT_TOOL_NAMES = new Set(SUSTAINMENT_TOOLS.map((t) => t.name));

/** What a change RLS refused says (the page's NOT_ALLOWED, in the tools' words). */
export const NOT_ALLOWED = "この変更は許可されていません（not allowed）。作った人か Space の owner だけが変えられます。";

function uuidArg(v: unknown, label: string): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!UUID.test(s)) throw new Error(`${label} は UUID で渡してください`);
  return s;
}

function textArg(v: unknown, label: string, max: number): string {
  if (typeof v !== "string" || !v.trim()) throw new Error(`${label} を渡してください`);
  if (v.length > max) throw new Error(`${label} は ${max} 文字までです`);
  return v.trim();
}

/**
 * Pure. The definition with the caller's intent, sections, types, norms,
 * intakes, approvals, matches, allocations, views, closings, subjects and screens laid over it: a section given replaces that section's
 * lines (blank lines dropped), each typed list given replaces
 * the whole list, and what is not
 * given stays. An unknown section, lines that are not text, or a typed row
 * that is not an object with a key, are refused with what is accepted, so
 * the caller can correct the call. What the rows say is checked by
 * publishGaps, which the caller reads back.
 */
export function applyDefinitionInput(
  base: FunctionDefinition,
  input: { intent?: unknown; sections?: unknown; types?: unknown; norms?: unknown; intakes?: unknown; approvals?: unknown; norm_approvals?: unknown; matches?: unknown; allocations?: unknown; views?: unknown; closings?: unknown; subjects?: unknown; screens?: unknown },
): FunctionDefinition {
  let def = base;
  if (input.intent !== undefined) {
    if (typeof input.intent !== "string") throw new Error("intent は文字列で渡してください");
    def = { ...def, intent: input.intent.trim() };
  }
  if (input.sections !== undefined) {
    const raw = input.sections;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("sections は節の名前 → 行の配列のオブジェクトで渡してください");
    const known = new Set<string>(DEFINITION_SECTIONS);
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!known.has(key)) throw new Error(`節「${key}」はありません。使える節: ${DEFINITION_SECTIONS.join(", ")}`);
      if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) throw new Error(`節「${key}」は文字列の配列で渡してください`);
      def = withSection(def, key as DefinitionSection, value as string[]);
    }
  }
  for (const list of ["types", "norms", "intakes", "approvals", "norm_approvals", "matches", "allocations", "views", "closings", "subjects", "screens"] as const) {
    const raw = input[list];
    if (raw === undefined) continue;
    if (!Array.isArray(raw)) throw new Error(`${list} は配列で渡してください`);
    const needKey = (row: unknown, at: string): Record<string, unknown> => {
      const obj = row && typeof row === "object" && !Array.isArray(row) ? row as Record<string, unknown> : null;
      if (!obj || typeof obj.key !== "string" || !obj.key.trim()) throw new Error(`${at} は key を持つオブジェクトで渡してください`);
      return obj;
    };
    raw.forEach((row, i) => {
      const obj = needKey(row, `${list}[${i}]`);
      if (list === "intakes") {
        const cols = obj.columns;
        if (!cols || typeof cols !== "object" || Array.isArray(cols) || Object.values(cols).some((c) => typeof c !== "string")) {
          throw new Error(`${list}[${i}].columns は項目の key → 列の名前（文字列）のオブジェクトで渡してください`);
        }
        if (obj.row_key !== undefined && (!Array.isArray(obj.row_key) || obj.row_key.some((k) => typeof k !== "string"))) {
          throw new Error(`${list}[${i}].row_key は項目の key の配列で渡してください`);
        }
        if (obj.on_change !== undefined && typeof obj.on_change !== "string") {
          throw new Error(`${list}[${i}].on_change は "skip" か "restate" で渡してください`);
        }
        return;
      }
      if (list === "views") {
        const cols = obj.columns;
        if (!cols || typeof cols !== "object" || Array.isArray(cols) || Object.values(cols).some((c) => typeof c !== "string")) {
          throw new Error(`${list}[${i}].columns は列の名前 → CEL の式（文字列）のオブジェクトで渡してください`);
        }
        if (obj.where !== undefined && typeof obj.where !== "string") throw new Error(`${list}[${i}].where は CEL の式の文字列で渡してください`);
        if (obj.order !== undefined && (!Array.isArray(obj.order) || obj.order.some((o) => typeof o !== "string" && (!o || typeof o !== "object" || Array.isArray(o) || typeof (o as Record<string, unknown>).column !== "string")))) {
          throw new Error(`${list}[${i}].order は [{ column: 列の名前, desc?: true }] の配列で渡してください`);
        }
        if (obj.params !== undefined && (!Array.isArray(obj.params) || obj.params.some((p) => typeof p !== "string" && (!p || typeof p !== "object" || Array.isArray(p) || typeof (p as Record<string, unknown>).key !== "string")))) {
          throw new Error(`${list}[${i}].params は [{ key: 引数の名前, label?, type?: "text" | "day" | "number" }] の配列で渡してください`);
        }
        return;
      }
      if (list === "closings") {
        for (const part of ["types", "workers", "requires", "views"] as const) {
          const v = obj[part];
          if (v !== undefined && (!Array.isArray(v) || v.some((x) => typeof x !== "string"))) throw new Error(`${list}[${i}].${part} は文字列の配列で渡してください`);
        }
        if (obj.ai !== undefined && typeof obj.ai !== "boolean") throw new Error(`${list}[${i}].ai は true か false で渡してください`);
        return;
      }
      if (list === "subjects") {
        if (obj.by !== undefined && (!Array.isArray(obj.by) || obj.by.some((x) => typeof x !== "string"))) throw new Error(`${list}[${i}].by は項目の key の配列で渡してください`);
        const related = obj.related;
        if (!Array.isArray(related) || related.some((l) => !l || typeof l !== "object" || Array.isArray(l))) {
          throw new Error(`${list}[${i}].related はつながる記録（{ type, of?, on }）の配列で渡してください`);
        }
        related.forEach((l, j) => {
          const on = (l as Record<string, unknown>).on;
          if (!on || typeof on !== "object" || Array.isArray(on) || Object.values(on).some((v) => typeof v !== "string")) {
            throw new Error(`${list}[${i}].related[${j}].on は項目の key → つながる先の項目の key（文字列）のオブジェクトで渡してください`);
          }
        });
        return;
      }
      if (list === "approvals" || list === "norm_approvals") {
        const steps = obj.steps;
        if (!Array.isArray(steps) || steps.some((s) => !s || typeof s !== "object" || Array.isArray(s))) {
          throw new Error(`${list}[${i}].steps は段階（{ role?, workers?, ai?, label?, when?, not_by? }）の配列で渡してください`);
        }
        steps.forEach((s, j) => {
          const step = s as Record<string, unknown>;
          if (step.workers !== undefined && (!Array.isArray(step.workers) || step.workers.some((w) => typeof w !== "string"))) {
            throw new Error(`${list}[${i}].steps[${j}].workers は Worker の UUID の配列で渡してください`);
          }
          if (step.ai !== undefined && typeof step.ai !== "boolean") throw new Error(`${list}[${i}].steps[${j}].ai は true か false で渡してください`);
          if (step.when !== undefined && typeof step.when !== "string") throw new Error(`${list}[${i}].steps[${j}].when は CEL の式の文字列で渡してください`);
          if (step.not_by !== undefined && (!Array.isArray(step.not_by) || step.not_by.some((w) => typeof w !== "string"))) {
            throw new Error(`${list}[${i}].steps[${j}].not_by は文字列の配列（["claimant"]）で渡してください`);
          }
        });
        if (list === "approvals" && obj.reversal !== undefined) {
          const r = obj.reversal as Record<string, unknown>;
          if (!r || typeof r !== "object" || Array.isArray(r)) throw new Error(`${list}[${i}].reversal は打ち消せる人（{ role?, workers?, ai?, reason?, label? }）で渡してください`);
          if (r.workers !== undefined && (!Array.isArray(r.workers) || r.workers.some((w) => typeof w !== "string"))) {
            throw new Error(`${list}[${i}].reversal.workers は Worker の UUID の配列で渡してください`);
          }
          for (const flag of ["ai", "reason"] as const) {
            if (r[flag] !== undefined && typeof r[flag] !== "boolean") throw new Error(`${list}[${i}].reversal.${flag} は true か false で渡してください`);
          }
        }
        return;
      }
      if (list !== "types" || obj.fields === undefined) return;
      if (!Array.isArray(obj.fields)) throw new Error(`${list}[${i}].fields は配列で渡してください`);
      obj.fields.forEach((f, j) => needKey(f, `${list}[${i}].fields[${j}]`));
    });
    def = { ...def, [list]: readDefinition({ [list]: raw })[list] };
  }
  if (JSON.stringify(def).length > MAX_DEFINITION) throw new Error(`定義書は ${MAX_DEFINITION} 文字までです`);
  return def;
}

export const DEFINITION_INPUT_KEYS = ["intent", "sections", "types", "norms", "intakes", "approvals", "norm_approvals", "matches", "allocations", "views", "closings", "subjects", "screens"] as const;

/**
 * Pure. The read-back shape is nested (`definition: {...}` — what
 * getSustainmentFunction returns) while the write shape is flat, and
 * that asymmetry made callers hand the nested shape straight back:
 * the executor used to drop the unknown `definition` key without a
 * word, so a create "succeeded" with its definition missing and an
 * update failed as an unclassed empty patch (DEF-P1-001, runs
 * 4703cf4c seq14/18). Accept the nested form explicitly: its known
 * keys are laid over the flat input (a flat key already present wins),
 * and an unknown key inside it is refused by name, the way
 * initialFunctions refuses one — never dropped silently.
 */
export function flattenDefinitionArg(input: Record<string, unknown>): Record<string, unknown> {
  const nested = input.definition;
  if (nested === undefined) return input;
  if (!nested || typeof nested !== "object" || Array.isArray(nested)) {
    throw new Error("definition は定義書のオブジェクトで渡してください");
  }
  const inner = nested as Record<string, unknown>;
  const unknownKeys = Object.keys(inner).filter((k) => !(DEFINITION_INPUT_KEYS as readonly string[]).includes(k));
  if (unknownKeys.length) {
    throw new Error(`definition に ${unknownKeys.join(", ")} は書けません。${DEFINITION_INPUT_KEYS.join("・")} だけです`);
  }
  const out: Record<string, unknown> = { ...input };
  delete out.definition;
  for (const key of DEFINITION_INPUT_KEYS) {
    if (out[key] === undefined && inner[key] !== undefined) out[key] = inner[key];
  }
  return out;
}

/**
 * Pure. createSustainment's initial functions as the RPC stores them: each
 * definition checked as createSustainmentFunction checks one, so an unknown
 * section or a line that is not text is refused rather than dropped, and
 * what lands is the shape the page writes. A function needs a name (or a
 * template_key to take it from).
 */
export function initialFunctions(raw: unknown): Record<string, unknown>[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error("functions は配列で渡してください");
  return raw.map((f, i) => {
    if (!f || typeof f !== "object" || Array.isArray(f)) throw new Error(`functions[${i}] はオブジェクトで渡してください`);
    const fn = f as Record<string, unknown>;
    const label = typeof fn.name === "string" && fn.name.trim() ? fn.name : fn.template_key;
    if (typeof label !== "string" || !label.trim()) throw new Error(`functions[${i}] に name を渡してください`);
    const given = fn.definition ?? {};
    if (typeof given !== "object" || Array.isArray(given)) throw new Error(`functions[${i}].definition はオブジェクトで渡してください`);
    const { contract, intent, sections, types, norms, intakes, approvals, norm_approvals, matches, allocations, views, closings, subjects, screens, ...rest } = given as Record<string, unknown>;
    if (contract !== undefined && contract !== DEFINITION_CONTRACT) throw new Error(`functions[${i}].definition の contract は ${DEFINITION_CONTRACT} です`);
    const unknownKeys = Object.keys(rest);
    if (unknownKeys.length) throw new Error(`functions[${i}].definition に ${unknownKeys.join(", ")} は書けません。intent・sections・types・norms・intakes・approvals・norm_approvals・matches・allocations・views・closings・subjects・screens だけです`);
    return { ...fn, name: label.trim(), definition: applyDefinitionInput(readDefinition({}), { intent, sections, types, norms, intakes, approvals, norm_approvals, matches, allocations, views, closings, subjects, screens }) };
  });
}

/** Pure. A refused publish, in words the caller can act on. */
export function publishRefusal(gaps: readonly DefinitionGap[]): string {
  return `公開の前に直すことがあるため、公開していません。\n${gaps.map((g) => `- ${gapText(g)}`).join("\n")}`;
}

type FunctionRow = {
  id: string; activity_space_id: string; sustainment_id: string; name: string; differences: string | null;
  definition: unknown; status: FunctionStatus; published_at: string | null; created_by: string | null; updated_at: string;
};

/** Pure. A function as the tools return it: its definition read through the page's reader. */
export function functionView(row: FunctionRow) {
  const definition = readDefinition(row.definition);
  return {
    id: row.id,
    sustainmentId: row.sustainment_id,
    spaceId: row.activity_space_id,
    name: row.name,
    differences: row.differences,
    status: row.status,
    publishedAt: row.published_at,
    updatedAt: row.updated_at,
    definition,
    publishGaps: publishGaps(definition).map(gapText),
  };
}

const FUNCTION_COLUMNS = "id, activity_space_id, sustainment_id, name, differences, definition, status, published_at, created_by, updated_at, order_index";

async function readFunction(db: SupabaseClient, id: string): Promise<FunctionRow | null> {
  const { data, error } = await db.from("sustainment_functions").select(FUNCTION_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw error;
  return (data as FunctionRow | null) ?? null;
}

const FUNCTION_NOT_FOUND = "機能が見つかりません（not found。ないか、見る権限がありません）";
const SUSTAINMENT_NOT_FOUND = "Sustainment が見つかりません（not found。ないか、権限がありません）";

type SustainmentRow = {
  id: string; activity_space_id: string; name: string; icon: string | null; description: string | null;
  order_index: number | null; created_by: string | null; created_at: string; updated_at: string; app_revision?: number; app_building?: boolean;
};
const SUSTAINMENT_COLUMNS = "id, activity_space_id, name, icon, description, order_index, created_by, created_at, updated_at, app_revision, app_building";

/** What a write that lost a race says: the row changed after it was read. */
export const CHANGED_MEANWHILE = "読んだあとに、この機能が変わりました。getSustainmentFunction で読み直してから、もう一度書いてください。";

/**
 * Writes `patch` only onto the row as `current` read it: the same
 * updated_at, and still a draft when `draftOnly`. Each write is decided on
 * what was read (the sections kept, the publish check), so a change in
 * between — another session's sections, someone publishing it — is not
 * overwritten; the caller is told to read again. A row that is unchanged
 * yet matched nothing, or failed RLS's check (42501), was refused.
 */
async function writeIfUnchanged(
  db: SupabaseClient, current: FunctionRow, patch: Record<string, unknown>, opts: { draftOnly: boolean },
): Promise<ToolResult> {
  let q = db.from("sustainment_functions").update(patch).eq("id", current.id).eq("updated_at", current.updated_at);
  if (opts.draftOnly) q = q.eq("status", "draft");
  const { data, error } = await q.select(FUNCTION_COLUMNS);
  if (error) {
    if ((error as { code?: string }).code === "42501") return { ok: false, error: NOT_ALLOWED };
    throw error;
  }
  if (data?.length) return { ok: true, data: functionView(data[0] as FunctionRow) };
  const now = await readFunction(db, current.id);
  if (!now) return { ok: false, error: FUNCTION_NOT_FOUND };
  if (now.updated_at !== current.updated_at || now.status !== current.status) return { ok: false, error: CHANGED_MEANWHILE };
  return { ok: false, error: NOT_ALLOWED };
}

/**
 * Every row of a query, page by page, so PostgREST's max_rows never cuts a
 * list short unseen. A page ends the list only when it comes back empty: a
 * short page may be max_rows (below `size`) rather than the end.
 */
export async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>, size = 500): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; ) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    if (!rows.length) return all;
    all.push(...rows);
    from += rows.length;
  }
}

async function callerId(db: SupabaseClient, actor?: BoardActor): Promise<string> {
  const id = actor?.userId ?? (await db.auth.getUser()).data.user?.id ?? null;
  if (!id) throw new Error("誰として書くかが分かりません。ログインし直してください");
  return id;
}

export async function runSustainmentTool(db: SupabaseClient, name: string, input: Record<string, unknown>, actor?: BoardActor): Promise<ToolResult> {
  // The ledger of a published function: its records, taken in, stated,
  // confirmed, reversed and corrected (sustainmentLedger.ts).
  if (DESIGN_TOOL_NAMES.has(name)) return runDesignTool();
  if (APP_TOOL_NAMES.has(name)) return await runAppTool(db, name, input);
  if (LEDGER_TOOL_NAMES.has(name)) return await runLedgerTool(db, name, input, actor);
  // A file that arrived, read by the Sustainment's own AI into one claim
  // (sustainmentReading.ts).
  if (READING_TOOL_NAMES.has(name)) return await runReadingTool(db, name, input, actor);
  // A webhook intake's address and token (sustainmentTriggers.ts).
  // A rule's new version, proposed and approved (sustainmentNormVersions.ts).
  if (NORM_VERSION_TOOL_NAMES.has(name)) return await runNormVersionTool(db, name, input, actor);
  if (TRIGGER_TOOL_NAMES.has(name)) {
    const env = (globalThis as { Deno?: { env: { get(k: string): string | undefined } } }).Deno?.env;
    return await runTriggerTool(db, name, input, env?.get("SUPABASE_URL") ?? null);
  }
  try {
    switch (name) {
      case "listSustainments": {
        const spaceId = uuidArg(input.spaceId, "spaceId");
        const rows = await readAll<SustainmentRow>((from, to) => db.from("sustainments").select(SUSTAINMENT_COLUMNS)
          .eq("activity_space_id", spaceId)
          .order("order_index", { ascending: true, nullsFirst: false }).order("created_at", { ascending: true }).order("id")
          .range(from, to));
        const fns = await readAll<{ id: string; sustainment_id: string; name: string; status: FunctionStatus }>((from, to) => db.from("sustainment_functions")
          .select("id, sustainment_id, name, status, order_index, created_at")
          .eq("activity_space_id", spaceId)
          .order("order_index", { ascending: true, nullsFirst: false }).order("created_at", { ascending: true }).order("id")
          .range(from, to));
        const functions = new Map<string, { id: string; name: string; status: FunctionStatus }[]>();
        for (const f of fns) {
          functions.set(f.sustainment_id, [...(functions.get(f.sustainment_id) ?? []), { id: f.id, name: f.name, status: f.status }]);
        }
        const list = rows.map((r) => {
          const own = functions.get(r.id) ?? [];
          return { ...r, app: (r.app_revision ?? 0) > 0 || r.app_building === true, function_count: own.length, published_count: own.filter((f) => f.status === "published").length, functions: own };
        });
        return { ok: true, data: list, meta: { rows: list.length } };
      }
      case "getSustainmentFunction": {
        const row = await readFunction(db, uuidArg(input.id, "id"));
        if (!row) return { ok: false, error: FUNCTION_NOT_FOUND };
        const view = functionView(row);
        // The versions proposed for its rules, with who proposed and approved them.
        return { ok: true, data: { ...view, normProposals: await readNormProposals(db, row.id, view.definition) } };
      }
      case "createSustainment": {
        const spaceId = uuidArg(input.spaceId, "spaceId");
        const givenName = typeof input.name === "string" && input.name.trim() ? textArg(input.name, "name", 200) : null;
        // The way a new app comes into being: the request goes to a builder
        // that sees nothing else, and what it writes is the app. The
        // definition path below stays for callers that still bring their
        // own functions; it is no longer offered in the tool's schema.
        // request stays optional in the schema only so the vessel
        // simulations can still make an empty shell for a definition.
        if (typeof input.request === "string" && input.request.trim()) {
          const request = textArg(input.request, "request", 8_000);
          // No name asked of the person: the request stands in until the
          // built app names itself.
          const sustainmentName = givenName ?? (request.split(/\n/)[0].replace(/(を)?(作って|つくって|ください|。)+$/u, "").trim().slice(0, 40) || "アプリ");
          await assertAppBudget(db, spaceId);
          // The row first, the build behind the response: no gateway's
          // patience decides whether an app can be made.
          const { data, error } = await db.rpc("create_sustainment_app", {
            p_space_id: spaceId,
            p_name: sustainmentName,
            p_icon: typeof input.icon === "string" ? input.icon : null,
            p_description: typeof input.description === "string" ? input.description : null,
            p_request: request,
            p_source: null,
          });
          if (error) throw error;
          const row = data as Record<string, unknown>;
          const kind = input.kind === "static" ? "static" : "app";
          if (kind === "static") await db.from("sustainments").update({ app_kind: kind }).eq("id", row.id);
          startAppBuild(db, { id: String(row.id), spaceId, name: sustainmentName, request, revision: 0, renameToTitle: !givenName, kind });
          return { ok: true, data: { id: row.id, name: row.name, app: true, building: true, note: "作っています。出来たら画面にそのまま現れます" }, meta: { rows: 1 } };
        }
        if (!givenName) throw new Error("request か name を渡してください");
        const { data, error } = await db.rpc("create_sustainment", {
          p_space_id: spaceId,
          p_name: givenName,
          p_icon: typeof input.icon === "string" ? input.icon : null,
          p_description: typeof input.description === "string" ? input.description : null,
          p_functions: initialFunctions(input.functions),
        });
        if (error) throw error;
        return { ok: true, data, meta: { rows: 1 } };
      }
      case "updateSustainment": {
        const id = uuidArg(input.id, "id");
        const patch: Record<string, unknown> = {};
        if (input.name !== undefined) patch.name = textArg(input.name, "name", 200);
        if (input.icon !== undefined) patch.icon = input.icon === null ? null : String(input.icon);
        if (input.description !== undefined) {
          const description = input.description === null ? "" : String(input.description).trim();
          patch.description = description || null;
        }
        if (input.orderIndex !== undefined) {
          if (typeof input.orderIndex !== "number" || !Number.isFinite(input.orderIndex)) throw new Error("orderIndex は数で渡してください");
          patch.order_index = input.orderIndex;
        }
        if (!Object.keys(patch).length) return { ok: false, error: "name・icon・description・orderIndex のどれかを渡してください" };
        const { data, error } = await db.from("sustainments")
          .update({ ...patch, updated_at: new Date().toISOString() })
          .eq("id", id).select(SUSTAINMENT_COLUMNS);
        if (error) throw error;
        if (!data?.length) return { ok: false, error: SUSTAINMENT_NOT_FOUND };
        return { ok: true, data: data[0], meta: { rows: 1 } };
      }
      case "deleteSustainment": {
        const id = uuidArg(input.id, "id");
        const { data, error } = await db.from("sustainments").delete().eq("id", id).select("id");
        if (error) throw error;
        if (!data?.length) return { ok: false, error: SUSTAINMENT_NOT_FOUND };
        return { ok: true, data: { id, deleted: true }, meta: { rows: 1 } };
      }
      case "createSustainmentFunction": {
        const sustainmentId = uuidArg(input.sustainmentId, "sustainmentId");
        const fnName = textArg(input.name, "name", 200);
        const flat = flattenDefinitionArg(input);
        const definition = applyDefinitionInput(readDefinition({}), flat);
        const createdBy = await callerId(db, actor);
        const { data: parent, error: parentError } = await db.from("sustainments").select("id, activity_space_id").eq("id", sustainmentId).maybeSingle();
        if (parentError) throw parentError;
        if (!parent) return { ok: false, error: SUSTAINMENT_NOT_FOUND };
        const { data: siblings, error: siblingError } = await db.from("sustainment_functions").select("order_index").eq("sustainment_id", sustainmentId);
        if (siblingError) throw siblingError;
        const differences = typeof flat.differences === "string" && flat.differences.trim() ? flat.differences.trim() : null;
        const { data, error } = await db.from("sustainment_functions").insert({
          activity_space_id: (parent as { activity_space_id: string }).activity_space_id,
          sustainment_id: sustainmentId,
          name: fnName,
          template_key: null,
          differences,
          definition,
          order_index: nextOrder((siblings ?? []) as { order_index: number | null }[]),
          created_by: createdBy,
        }).select(FUNCTION_COLUMNS).single();
        if (error) throw error;
        return { ok: true, data: functionView(data as FunctionRow) };
      }
      case "updateSustainmentFunction": {
        const id = uuidArg(input.id, "id");
        const current = await readFunction(db, id);
        if (!current) return { ok: false, error: FUNCTION_NOT_FOUND };
        // As on the page, a published function is changed as a draft:
        // what runs stays what the team checked until it is published again.
        if (current.status === "published") {
          return { ok: false, error: "公開済みの機能は書き換えられません。setSustainmentFunctionStatus で下書き（draft）に戻してから書き換え、もう一度公開してください" };
        }
        const flat = flattenDefinitionArg(input);
        const patch: Record<string, unknown> = {};
        if (flat.name !== undefined) patch.name = textArg(flat.name, "name", 200);
        if (flat.differences !== undefined) {
          if (typeof flat.differences !== "string") throw new Error("differences は文字列で渡してください");
          patch.differences = flat.differences.trim() || null;
        }
        if (DEFINITION_INPUT_KEYS.some((k) => flat[k] !== undefined)) {
          patch.definition = applyDefinitionInput(readDefinition(current.definition), flat);
        }
        if (!Object.keys(patch).length) return { ok: false, error: `${SCHEMA_VIOLATION_PREFIX}（updateSustainmentFunction）: name・differences・intent・sections・types・norms・intakes・approvals・matches・views・closings・subjects・screens のどれかを渡してください（definition:{} のような空の入れ子では何も変わりません）` };
        return await writeIfUnchanged(db, current, patch, { draftOnly: true });
      }
      case "setSustainmentFunctionStatus": {
        const id = uuidArg(input.id, "id");
        const status = input.status;
        if (status !== "published" && status !== "draft") throw new Error("status は published か draft で渡してください");
        const current = await readFunction(db, id);
        if (!current) return { ok: false, error: FUNCTION_NOT_FOUND };
        if (status === "published") {
          const gaps = publishGaps(readDefinition(current.definition));
          if (gaps.length) return { ok: false, error: publishRefusal(gaps) };
        }
        // RLS keeps publishing to whoever made it or the owner: a member's
        // update of a draft to published fails its check (42501), and a
        // published row they may not change matches nothing.
        return await writeIfUnchanged(db, current, statusPatch(status), { draftOnly: false });
      }
      default:
        return { ok: false, error: `Unknown tool: ${name}` };
    }
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
