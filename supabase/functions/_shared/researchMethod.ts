// The Agent's one research method, shared by the internal chat, Element
// execution, Portfolio conversation, and the external MCP guide. Keeping
// the words here prevents the guide from promising a deep-research pattern
// that the Agent itself never receives. Each surface adds only where its result
// belongs (a chat answer, an artifact, or a completion report).

/** The surface-independent part of 調査のやり方. */
export const RESEARCH_METHOD = `単純な現在の事実は、一次ソースで確かめて短く答える。比較・判断材料・制度や仕様・市場や会社など、結論が複数の論点で変わる調べものは、検索して終わりにせず深掘り調査として進める。
1. 質問を、答えが変わる論点ごとに分解する。Clayware の記録で既に分かることは先に読み、探し直さない。
2. 論点ごとに独立した角度から web_search し、重要な主張は公式文書・原典・当事者の発信など一次ソースを、web_fetch が使えるときは直接読む。検索結果の要約だけで結論にせず、日付・対象・条件が依頼に合うかも確かめる。人の生の声（課題・不満・実運用の実態・評判）が結論を変える調べものでは socialSearch で投稿そのものを読み、X・Reddit・note など直接読めない場所は web_search の site: 絞り込みで補って索引の断片だと区別する。投稿は誰がいつ書いたかと一緒に扱い、声の多さを事実の証明にしない。場所の座標は placeSearch で引く。周辺施設検索は停止中なので、施設・営業時間・評価・口コミは web_search で読み、記事の徒歩分や時刻を実測距離のように扱わない。資料に使う写真が要る仕事は imageSearch でライセンスつきのものを引く。現在日時・日本の天気・通貨の参照レートは realtimeInfo で、発表時刻や固定日と一緒に引く。直近ニュースは期間と日付を入れて web_search し、検索結果の断片で止めず記事そのものを開いて発表時刻と出典を確かめる。株価や指数は取引所・指数算出者の公式ページを先に探して直接読み、検索結果が古い年だけなら公式ページへ行く。出典・日付・時刻・遅延を分け、参照レートや遅延価格を場中の取引価格と言わない。
3. ソース同士が食い違う点は、どちらが一次情報か・いつの情報か・どこまで適用されるかで突き合わせる。決着しないものは未確定として残す。
4. 結論と根拠を示し、確認できたこと・推定・分からなかったことを分けて書く。重要な事実には実際に読んだ出典を結び付け、取得できなかったページや未確認の点を成功に混ぜない。`;
