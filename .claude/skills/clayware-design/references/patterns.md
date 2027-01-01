# 部品の形

どの部品も正本はコード。寸法の理由はコードのコメントにある。ここには、作り直すときに外してはいけない形だけを書く。

## 状態の印 — `Function/shared/ElementProgressMark.tsx`

- 7 状態を形で見分ける：点線の輪（Backlog）、輪（Todo）、輪＋進み具合の扇（In Progress）、半分点線＋矢印（In Review）、塗りのチェック（Done）、輪＋棒（Blocked）、輪＋×（Cancelled）
- 色は `--element-status-*`。In Progress は緑、Done はキーの青、Blocked は赤
- 並びは `designTokens.ts` の `STATUS_ORDER`。Blocked は Cancelled の前
- 進み具合：Done にすると 100%、Done から戻すと 75%（DB のトリガー `elements_reopened_progress` が守る）。選ぶメニューの見本は今の値を出し、Done は 100% と読む（`statusProgress.ts`）

## Status — `workStatus.ts`・`StatusLook.tsx`・`StatusMenu.tsx`・`WorkStatusPicker.tsx`・`StatusPicker.tsx`・`ElementStatusMark.tsx`・`settings/work/StatusSettings.tsx`

- Object と Portfolio も Element と同じ 7 段階・同じマーク・同じピッカー（StatusMenu）（設定 › Objects › Statuses）。Element は設定 › Elements › Statuses。どちらも Space が段階ごとに Status を足せる（足した Status は別々）
- Element の Status は段階（`status`）と、その中の Status（`status_id`）の組。書くときは必ず段階と一緒に書く（`elementStatusWrite`）。アイコンを選んでいない Element の Status は、その段階の印（`ElementProgressMark`）で描く。表示は `ElementStatusMark` と `useElementStatusName` を通す
- 一つの Status は「段階・名前・アイコン・色」。アイコンは共通の `itemIcon/IconPicker` で選ぶ：製品のアイコン、絵文字、Custom（SVG のアップロードと、Agent に言葉で頼んで描かせた下書き）。色はラベルの 9 色。アイコンを選ぶ場所を部品ごとに作らない
- アップロードや生成の SVG は `itemIcon/svgIcon.ts` が図形だけに絞り、色をすべて `currentColor` にしてから保存する。描くときも同じ規則で読み直し、React の要素で描く（innerHTML にしない）
- Object と Portfolio は同じ部品を使う。片方だけの Status を作らない

## アイコン — `web/src/ui/icons/glyphs.tsx`

- 16 の格子で描く。「もの」（Box・Component・Tiers など）は塗り＋細い切れ込み、「動作」は 1.5 の線
- 概念には決まったアイコンがある：Vision＝CompassRose、Portfolio＝GuidingStar、Object＝Box、Element＝Component（`Function/shared/conceptIcons.tsx` の `ObjectIcon` などを使い、グリフを直接選ばない）
- Lucide の名前で書き出してあるので、新しく使うときもまず `ui/icons` から探す

## メニューとポップアップ — `ui/menu-styles.ts`・`ui/icons/MenuIcon.tsx`・`Function/shared/ActionMenus.tsx`

- 面・幅・行・区切り線は `menu-styles.ts` だけから取る。`dropdown-menu`・`context-menu`・`MenuShell` がこれで描く。手書きのポップアップも `MENU_SURFACE` と `MENU_ROW` を使う
- 動作の行は「細い線のアイコン＋名前」。一つの動作に一つのアイコン（`MenuIcon`）で、どのメニューでも同じ。削除も色を変えず、上の区切り線で分ける
- 値を選ぶ行は、アイコンの代わりに値の印（状態・人・色）を出し、選んでいる行の末尾にチェックを付ける
- 「…」は `ActionsButton`、右クリックは `ActionsContextMenu`。見出しの右端の「＋」は `SectionButton` / `PanelGroupButton`（どれも `MORE_BUTTON` の形）

## ボタン・入力・見出し

- 言葉のあるボタンとタブは錠剤形、アイコンだけのボタンは角丸の四角（`ui/button.tsx`）。画面の中のタブは名前だけで、アイコンを付けない。上の帯のタブ（`TabStrip`）は開いている画面を示すので、その画面のアイコンと名前を出し、角丸の四角にする。選ぶ欄は `ui/select`、チェック欄は `ui/checkbox`
- **状態** — 作業中・待ち・保存済みは文字を添えずアイコンだけで示す。意味はカーソルを合わせたときと読み上げで出す（作業中は動く `ClayMark`、`AiWorkingMark.tsx`）
- **説明** — 見出しや設定の下に説明文を並べず、見出しの横の `InfoHint`（`Function/shared/InfoHint.tsx`）に入れる。文字で残すのは、エラーと、人が次にすることだけ
- 文字は 11 / 12 / 13 / 15 / 18 以上、アイコンは 12 / 14 / 16、角丸は 4 / 6 / 8 / 10 の段から選ぶ
- サイドバーの見出しは `SidebarFold`、画面の中の一覧は `PanelGroup`、ページの節は `PageSection` / `ConceptSection` を使い、手で組まない
- 人と AI の顔は `WorkerAvatar` だけで描く

## 一覧の表 — `Function/shared/listTable/`

- 列はすべて同じ幅 104px（`PITCH`）で開く。これが最小でもある。見出しが等間隔に並ぶのが目的
- 最大は値の種類で決める：日付 160（月日を漢字で書く言語は 168）、人 240、チップ 320、選択肢 220、文 400、数 160、チェック 104、帯 240、更新 160、件数 120
- 数と件数は見出しも値も右揃え。ほかは左
- 右詰め：Name（題名）が列の残りを全部取る。Name は手で 800 まで広げられ、残りより狭くはならない。題名は 320 まで必ず見え、列が多いと題名の端の下へ左の列から隠れて横にスクロールする
- 境目は普通の右端の取っ手。左へ引けばその列が狭まり、境目は指の下に留まる。ダブルクリックで中身に合わせる。手で決めた幅は `user_preferences.list_layouts` に残す（`set_list_layout`）
- 80 行を超えたら見えている所だけ描く（`rowWindow.ts`）。矢印キーでセルを移れる

## 進み具合の帯 — `ProgressBelt.tsx`・`pace.ts`

- 予定どおりなら青、余裕が薄い（0 < 見込み < 0.5）と先端が赤に寄り、遅れていれば赤
- 状態で変わる：Blocked と期限切れは赤（`withStates`）。Done と Cancelled は色を塗らない（`warnsAboutTime`）
- 日付を変えたらその場で塗り直す

## マイルストーンの菱形 — `MilestoneDiamond.tsx` の `ProgressDiamond`

- 菱形の枠だけ、20px、線 1.8。色は既定で赤 `--status-danger`。Settings › Preferences の Milestone color で、人ごとにトークンの色から選べる（`milestoneColor.ts`・`useMilestoneColor`）。期日を過ぎて仕事が残っているものは、選んだ色によらず赤
- 中は進み具合で時計回りに塗る（`milestoneProgress.ts`）

## 履歴の線 — `ActivitySpace/work/element/ActivityFeed.tsx`・`historyLine.ts`

- 欄の名前は「History（履歴）」
- 本線はキーの青。仕事を動かしたもの（作成・状態・移動・引き継ぎ）が線の上の点。いちばん新しい点は輪（今の状態）
- 承認依頼は黄の枝として本線から分かれ、承認で戻る。差し戻しと承認なしの終了も枝の上の点
- 日付・担当・文言の細かい変更は一つの番号付きの点にたたみ、開けば見える。点が 8 を超えたら古い分は「Earlier · n」にまとめる
- 1 行 26px。何が起きたかを 1 行で、時刻は右端。誰が・何を通して・全文はツールチップ
- 起票が起点。誰がしたかより、何が起きたかを線に出す

## Agent と動詞

- Agent は印を持たず名前の文字だけ。例外はレールの Action の入口で、六角形の顔のアイコン（`ui/icons/railMarks.tsx` の `ClayChat`）を使う。モデル名を出さない。性能は Most capable / Advanced / Standard / Fast（`claySettings.ts`・`ClayControls.tsx`）
- 用途ごとの Agent は、レールに並べない。チャットの一覧と新しいチャットの画面で選ぶ
- **Agent の顔**（`AiFace.tsx`）— 線だけのキャラクター（`character.tsx`）で描き、選ぶのは形と線の色だけ。体の輪郭と縦長の目二つだけで描き、塗り・口・ほっぺ・飾りを足さない。用意された5つは役割ごとに形と色が決まっている（調査員＝ねこ、段取り屋＝くま、相談相手＝うさぎ、書き手＝おばけ、分析員＝ロボット）。最初からいる「ヘキサゴン」だけは六角形に同じ目で、色を持たず文字の色の線で描く。アイコンや絵文字を選んだときは、その色で塗った六角形の中に置く。カードや画面の地に色やグラデーションを敷かない。名前・アイコン・色は本人が変えられ（`AiLookDialog`。左に大きな顔と名前、右にアイコンの選択を開いたまま置き、「キャラクター」「カスタム」の順に先頭へ置く。新しい Agent もこの画面から作り始める）、変えた顔はどの画面でも同じに出す。複数の Agent のチャットは先の二人を重ねる（`AiFaces`）。人は丸、Agent は六角形か線のキャラクターで見分ける
- **新しいチャットの画面**（`action/chat/PeoplePicker.tsx`）— Agent は顔の大きいカード、メンバーは丸い顔で並べ、選んだ相手は上の入力欄に入る。カードの番号は選んだ順。選べない方は隠さず薄くし、画面の高さを変えない
- **チャットの一覧**（`action/chat/ChatList.tsx`）— 一行に顔・名前・最後のメッセージ・時刻・未読。同じ相手とのチャットが二本以上あるときだけ、名前の後ろに薄く題を添える。表示の切り替えは見出しのスライダーのアイコン（`ChatDisplayMenu.tsx`。一覧表の Display と同じ部品）に置く。まとめた表示では、相手の見出しの下は題だけ、Portfolio・Object の見出しの下は顔と題にする
- 答えの上の Agent の名前は、複数の Agent のチャットでだけ出す
- **承認のカード**（`ApprovalDecisionCard.tsx`）— 一行目に何をするか、その下に変わる値だけを「前 → 後」で並べる。中身の全文は開いて見る
- **作業の跡** — 作業中は使った道具を一行ずつ出し、終わると「10 件の Object と 6 件の依存関係」のように読んだものの件数だけに畳む（`copilotToolCards.ts` の `workSummary`）
- 人だけの動詞 Judge / Decide / Approve / Answer は警告の橙。ほかの 9 動詞は AI もできる。13 の動詞の印（`ui/icons/verbMarks.tsx`）は、同じ太さ（2）の線だけ・塗りなし・二、三画までで描き、12px でも形が分かるようにする

## 面と島

- 画面は `--surface-bg` の上に `--surface-raised` の島を置く。カードは `designTokens.ts` の `CARD` / `CARD_FLAT` を使う
- メニューは `--surface-overlay` と `--shadow-overlay`。ダイアログは `gloss-overlay gloss-dialog`（`--surface-dialog` と `--shadow-dialog`）で、後ろの画面を暗くもぼかしもしない
- 作成カードはどれも `QuickCreateFrame`（題名・説明・項目の札・作成）で、画面の中央の少し上に出す。項目の札と検索欄の枠は錠剤形
- 既にあるものを足すときは追加カード（`AddPanel`）。チェックで足し外しし、その場で保存する。行の高さと名前の太さは一覧（`ListTable`）と同じ
