# S002 の組み立て

FDE として、器が出している入口（CLI `--profile sim`、area `sustainment` のコマンドだけ）で [scenario.md](scenario.md) の条件を組み立てた記録。2026-11-29、`origin/main` 18d462bd の時点。ELE_BLD-001。

## 作ったもの

| もの | id | ファイル |
|---|---|---|
| Sustainment【架空】アトリエ・ハコベ 経理 | `53969b97-422c-47f6-8d04-d4f1f344cc30` | — |
| 機能【架空】請求と入金消込（公開） | `8e54048e-5b12-491f-9f75-c86e4d56fdba` | [function.json](function.json) |
| 機能【架空】支払調書の取り込み（公開、reads: file、trigger: webhook） | `2b23f684-6158-42c4-a3f0-a3d9d9d1c318` | [statement-function.json](statement-function.json) |
| 機能【架空】検査の確認（公開しない下書き） | `448c1015-34bc-4b37-9647-931097a6b74a` | — |
| 入金の明細・支払調書 | — | [bank-2026-11.csv](bank-2026-11.csv)・[bank-2026-12.csv](bank-2026-12.csv)・[statements-2026.csv](statements-2026.csv)・[statement-soramame.txt](statement-soramame.txt) |
| 流したスクリプトと、器が返した id | — | [run.mjs](run.mjs)・[ids.json](ids.json) |

## 器が出している入口（この時点）

| 部品 | あるもの | ないもの |
|---|---|---|
| 定義書 | 型（REA の種類と会社の項目。金額は通貨つき）、規範（値か CEL の式、有効期間、版）、取り込み口（rows / file、trigger）、確認の流れ（型ごとの段階、role / workers / ai）。公開の前に名前・項目の型・参照・式の構文を検査する | 規範の式を評価する部品。段階を記録の中身で変える形 |
| 台帳 | 主張・確定・打ち消し・言い直し・訂正（打ち消しと記録し直しを一度に）。取り込みは行の鍵で重複を捨てる。人の段階は AI の確定を断り、確定する人の Inbox に出す | 参照（ref）の先が指定の型か、の検査。対応（約束と事実を額で結ぶ）と、残り・合計の射影 |
| 取り込み | CSV / 行、ファイル（Sustainment の AI が型で読む）、Webhook | 取り込んだ値の参照（取引先名 → 取引先の記録）の解決 |

## 条件ごとの結果

組み立て率 **0 / 8**。

| # | 結果 | 器のどの部品で組んだか／どこで止まったか | 会社の側に置いたもの |
|---|---|---|---|
| C1 | 未達 | 取引先の項目・消費税・源泉の率と閾値・許容幅は入った：消費税率 `0.10`・源泉の率 `0.1021` / `0.2042`・閾値 `1000000 JPY`・許容幅 `880 JPY` / `0 JPY` が、有効期間と版つきで読み戻せた。読み戻しは送った中身と同じ（違いは jsonb のキーの順だけ）。器のコードを `源泉`・`振込手数料`・`10.21`・`消費税` で grep して 0 件（業務の型 `businessTemplates.ts` を除く）。止まった所は承認の段階：「入金の取引先の確定は、別名にあれば経理、なければ代表」と「許容幅を超える差額の容認は代表」は、記録の中身で段階を選ぶ形が確認の流れにないので入らない（入れたのは請求の発行・入金の取引先の確定・消し込みの確定の 1 段ずつ）。確かめ方は率・閾値・許容幅と grep しか見ないが、条件の文は承認の段階を含むので未達とした | 取引先の項目（源泉の対象・手数料の負担・別名）、率と閾値と許容幅の値、承認の段階の名前 |
| C2 | 未達 | 請求は約束の主張として入り、確認の流れ（段階「代表」、role owner）が AI の確定を断った（確定した約束は増えない）。だが消費税・源泉・差引の請求額を規範から計算する部品がない。税抜の額だけ渡した I1 は何も計算されず、規範 `tax == net * consumption_tax_rate` に反する額の請求もそのまま入った。1 円未満の切り捨てと、閾値を超えた部分だけ率を変える式を書く関数もない。この先の条件のため、表の値を手で入れた（I1 は訂正で足した） | 源泉の式（100 万円で率が変わる・切り捨て）、消費税の端数 |
| C3 | 未達 | CSV を 2 回取り込んで入金の主張は 5 件のまま（2 回目は skipped 5）。依頼人名と別名の突き合わせは器にないので、FDE（このスクリプト）が D1〜D3・D5 に取引先の候補を言い直しの主張として付けた。候補は主張のままで確定されない。止まった所：(1) 確定する人が記録の中身で変わる（別名にあれば経理、なければ代表）形が確認の流れにない。型ごとに段階が 1 列だけ。(2) シミュレーションのトークンは AI として記録され、人の段階を確定できない（設計どおり）ので、経理・代表の確定を流せない | 依頼人名の別名の一覧、誰が確定するかの決まり |
| C4 | 未達 | 対応の部品がない。消し込みを「消し込み」の型（fact、入金と請求への ref、額）の事実として 7 件主張できたが、器はそれを対応として読まず、請求ごとの残り・売掛の合計を出さない。入金の額を超える対応も、入金の欄に請求の id を入れた対応も、入金の参照がない対応も、そのまま入った（最後のものはスクリプトの誤りで D5→I6 に入金が抜けたもので、訂正で足した） | — |
| C5 | 未達 | 不足を手数料の負担と許容幅で分ける規範の評価も、ずれの一覧も、容認を判断として残す形もない（C2・C4 と同じ所） | 許容幅の値と、どちらの許容幅を使うかの決まり |
| C6 | 未達 | 支払調書は行の取り込み口（3 件）でも、ファイルの取り込み口（本文 1 通、Webhook で 1 通）でも主張として入った。だが取引先の欄は名前の文字のままで取引先の記録に結ばれず、年は文字の `"2026"` になった。取引先ごと年ごとに源泉を合計する射影と、支払調書との比較がない | 支払調書の書式（どの語がどの項目か） |
| C7 | 未達 | I7・I8 を入れ、12 月の CSV を取り込み、D6 を I7 に当ててから `correct-sustainment-record` で I8 に直した。履歴に元の対応・打ち消し・新しい対応の 3 件が、誰がいつ付きで並んだ。だが直した後の残り（I7 33,000、I8 0）を器が出さず、経理の確定も流せない | 直してよい人 |
| C8 | 未達 | 組み立てと確かめは [run.mjs](run.mjs) と、手で打った CLI だけで流した（ブラウザは使っていない。手で打ったものは下の「手で打ったコマンド」）。だが C2〜C7 の確かめ方の値（計算値・残り・ずれ・集計）を器が出さず、人の段階の確定もスクリプトから流せない | — |

## 起票した欠け

| Element | 部品 | 効く条件 |
|---|---|---|
| ELE_GAP-021 | 規範の評価（計算と検査） | C2・C5、C6 の集計の式 |
| ELE_GAP-022 | 対応と残りの射影 | C4・C5・C6・C7 |
| ELE_GAP-023 | 記録の中身で変わる確認の流れ | C1・C3・C5 |

選んだ順：どの条件の確かめ方も「器が出す値」を見るので、値を出す二つ（規範の評価、対応と射影）を先にした。三つ目は、承認の段階が記録の中身（別名の有無、差額の大きさ）で変わる形で、S003・S004・S012 も同じ所で止まる。

## 確かめ直し（前の回の欠け）

| 欠け | 結果 | 理由 |
|---|---|---|
| ELE_VES-005 FDE の入口 | ◎ | CLI だけで作り、公開し、同じ中身で読み戻せた |
| ELE_VES-006 型と規範 | ◎ | 規範が通貨つきの値・有効期間・版で返り、型にない項目を指す規範は公開を断られた |
| ELE_VES-007 台帳と取り込み | ◎ | 2 回の取り込みで 5 件のまま、訂正で履歴が 3 件 |
| ELE_VES-011 CLI | ＋ | すべて呼べた。`--current true` のように boolean に値を付けると断られる |
| ELE_GAP-013 取り込みの実行 | ○ | 本文（text）では型の項目を持つ主張と来歴が入った。PDF は確かめていない |
| ELE_GAP-014 確認の流れ | ○ | AI の確定は断られ Inbox に回る。人が確定するところはシミュレーションから確かめられない |
| ELE_GAP-015 きっかけ | ○ | Webhook で人の手なしに入った。メールは送る手段がない |

## 手で打ったコマンド

run.mjs の外で、CLI（`node sdk/cli/clayware.mjs --profile sim …`）を手で打ったもの。`<F>` は請求と入金消込、`<S>` は支払調書の取り込みの機能の id。

```bash
create-sustainment --name "【架空】アトリエ・ハコベ 経理" --description "…"
create-sustainment-function <Sustainment> --json @function.json
set-sustainment-function-status <F> --status published
get-sustainment-function <F>                                   # C1 の読み戻し
assert-sustainment-record <F> --type-key invoice …              # I1 を税抜の額だけで（何も計算されない）
assert-sustainment-record <F> --type-key invoice --note "規範 tax_amount の検査の確認（誤った税額）" …   # 入った → reverse
correct-sustainment-record <I1> --fields '{"tax":…,"withholding":…,"billed":…}'
ingest-sustainment-records <F> --intake bank_csv --csv @bank-2026-11.csv    # 2 回（inserted 5 → skipped 5）
assert-sustainment-record <F> --type-key allocation --note "検査の確認（入金の額を超える対応・型の違う参照）" …   # 入った → reverse
ingest-sustainment-records <F> --intake withholding_statements --csv @statements-2026.csv
create-sustainment-function <Sustainment> --json '{… 型にない項目を指す規範 …}'   # 下書き
set-sustainment-function-status <下書き> --status published     # 断られた
create-sustainment-function <Sustainment> --json @statement-function.json
set-sustainment-function-status <S> --status published
ingest-sustainment-file <S> --intake statement_file --text @statement-soramame.txt
issue-sustainment-intake-token <S> --intake statement_file      # 返った url に本文を POST（ナギサ出版の支払調書）
correct-sustainment-record <D5→I6 の対応> --fields '{"deposit":"<D5>"}'   # スクリプトの誤りを直す
```

## 気づいたこと

- シミュレーションのトークンは AI として記録されるので、確認の流れに人の段階がある条件（S002 の C3・C5・C7、S003 の例外の承認、S004 の 2 段の承認、S012 の過不足の承認）は、どれも無人のセッションでは最後まで流せない。人の代わりに確定させるのは承認の境界に触るので、架空の人の役をシミュレーションの Space だけに置くかどうかは判断として起票した（ELE_GAP-024）
- 取り込みは型の項目の型（number・ref）を値に当てない。`year` は文字の `"2026"`、`client`（ref）は名前の文字のまま入る。対応と射影の欠けで参照を結ぶときに一緒に扱う
- `list-sustainment-records --type-key` は記録を絞るが、`counts` は機能全体の数を返す
