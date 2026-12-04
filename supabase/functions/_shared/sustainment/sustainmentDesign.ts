import type { ToolDef, ToolResult } from "../activity/boardTools.ts";

// How a Sustainment's function is put together so that the screens the
// vessel draws from it are an application people can use every day. Read by
// whoever writes a definition (Clay, an FDE's AI) before writing one; the
// same decisions for whoever builds the parts are in the clayware-design
// skill (references/sustainment.md). It says how to compose, never what a
// company's business is.

export const SUSTAINMENT_DESIGN_GUIDE = `# 業務アプリの組み方

画面は定義書の types と screens から器が描く。色・寸法・配置は書けない。書くのは型・画面・決まり。screens を書かなくても型から画面ができるが、仕事に合わせて書くほうが使いやすい。

## 器が描く画面
- ホーム（数字・確認待ち・入口）、一覧（検索・絞り込み・合計・まとめて確定・CSV）、ボード、カレンダー、レポート（射影）、記録のページ（要点・詳細・関連する記録・承認・履歴）、入力のページ、設定
- サイドバーは screens の順。当事者・資源・場所の型はマスター、射影はレポートになる

## 組む順
1. まとまり：互いに参照する記録は一つの機能に入れる（参照は同じ機能の型だけを指せる）。別の人が別の調子で使うものは機能を分ける
2. 型：一つの型は「一件」と数えられるもの。kind は party / resource / place（マスター）、commitment / fact / document（仕事）
3. 項目：一項目に一つの値。並びは 名前 → 相手（ref）→ 状態（choice）→ 金額（money）→ 日付（date）→ 担当 → 補足（format: "multiline"）。label は業務の言葉で必ず書く
4. 名前：title は人が呼ぶもの（番号・件名・社名）。日付や金額を名前にしない
5. 状態：choice の options は進む順に並べ、終わりと取りやめを分ける。確認待ち・確定は器の段階なので状態に書かない
6. 画面：毎日使う順。段階のある仕事は layout: "board" と group、期日のある仕事は date（カレンダーにも切り替わる）、ほかは一覧。columns は名前のほか 7 つまでで、長い文は入れない
7. 数字：metrics は一画面 4 つまで。次に動くもの（未回答・期限切れ・未入金）を先に。合計は意味のあるものだけ（単価や率は合計しない。必要なら totals で決める）
8. 決まり：計算する項目は norms の derive（入力では聞かれない）、守る条件は refuse: true。複雑な条件の一覧は views に書き、screens の view と labels で見せる
9. 承認：お金が出る・外に約束する・取り返しがつかないものだけ。承認のない型は、書いた人の保存で確定する
10. 取り込み：届く書類や明細は intakes にする。打ち直させない。書き方に迷う項目には help（書式や例を一行）を書く

## 名前の付け方
- 画面の名前は業務の言葉の名詞（請求書・入金）。「一覧」「管理」を付けない
- 会社が使っている呼び名をそのまま使う。key は英字、label はその会社の言葉

## しないこと
- 型のない機能、文章一つだけの型（項目に分ける）、label のない項目
- 絞り込みの違いだけの画面をいくつも作る（毎日別の人が使うときだけ分ける）
- 眺めるだけの数字、すべての型への承認、架空の記録での見本

## 公開の前に
publishGaps が空か、確認する人が実在するか、参照の先の型があるか、毎日の仕事を最初の画面から始められるかを確かめ、本人に見せてから公開する。

## 器がまだ持たないもの
機能をまたぐ参照、グラフ、明細行をまとめて書く入力、添付。要るときは無理に文章の項目で代えず、器に足りないものとして本人に伝える。`;

export const DESIGN_TOOLS: ToolDef[] = [
  {
    name: "getSustainmentDesignGuide",
    description: "Sustainment の機能を業務アプリとして使える形に組むための決まり（器が描く画面の種類、型・項目・状態・画面・数字・承認の決め方、しないこと、器がまだ持たないもの）を返す。createSustainment・createSustainmentFunction・updateSustainmentFunction で定義書を書く前に一度読む。",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
];
export const DESIGN_TOOL_NAMES = new Set(DESIGN_TOOLS.map((t) => t.name));

export function runDesignTool(): ToolResult {
  return { ok: true, data: { guide: SUSTAINMENT_DESIGN_GUIDE } };
}
