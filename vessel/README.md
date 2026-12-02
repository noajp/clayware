# 器を育てるループ

Sustainment を、会社ごとの業務アプリを組み立てる器に育てるための自走ループ。人の手を待たずに回り続ける。設計は [PRODUCT.md §9](../PRODUCT.md)。

**器は Clayware、中に入るものは会社の業務。** 器のコードに、特定の業種・国・会社の語（請求・給与・消費税・円など）を書かない。それらは会社の側の定義に置く。

## 一周と役割

一つのシミュレーションを、三人の係が Object をまたいで受け渡す。係はそれぞれ Clayware の Worker（AI）で、仕事は Element として板に載り、dispatcher が拾う。書くのも読むのも Claude。

```
業務を集める                           器で組み立てる                  器を直す
シナリオ係：シナリオを立てる（simulate）
   ↓ 依存（終わるとレビュー待ちへ）
レビュー係：シナリオを確かめる（sim-review）
   ├ 差し戻し → シナリオ係の Element を todo に戻す
   ↓ 通過（シナリオを done、組み立てを起票）
                                   組み立て係：器だけで組む（build）
                                      ↓ 組めなかった所を欠けとして起票 ─────→  組み立て係：欠けを直す（vessel）
                                      ↓ 次のシナリオを起票                       1 件 = 1 PR、マージまで
```

| 係 | Worker | 仕事 | Element | 始めの指示 |
|---|---|---|---|---|
| シナリオ係 | `workers.author` | シナリオを書き、リポジトリと Note に置き、レビューを起票する | Object `objects.scenario`、ラベル `simulate`、動詞 `create` | `.claude/ops/prompts/simulate.md` |
| レビュー係 | `workers.reviewer` | 「レビューの観点」で確かめ、通せば組み立てを起票する。コードは書かない | `objects.review`、`sim-review`、`verify` | `sim-review.md` |
| 組み立て係 | `workers.builder` | 器だけで組み、記録し、欠けを起票し、その欠けを直す | `objects.build`、`build`、`execute`／欠けは `objects.gaps`、`vessel` | `build.md`／欠けは `implement.md` |

- 受け渡しは Element の依存（`add-dependency`）。dispatcher は、待っている相手がすべてレビュー待ちか完了になるまで、その Element を始めない
- シナリオ係は締めくくり（`report-outcome completed`）で Element をレビュー待ちにする。完了にするのはレビュー係で、差し戻すときは todo に戻す。レビュー係と組み立て係は自分の Element を自分で完了にする
- 連鎖（`simulate`・`sim-review`・`build`）の Element は同時に 1 件だけ動く。`dispatch` の付いた欠け（`vessel`）が todo か in_progress の間は、新しいシナリオを始めない。人の判断待ちで blocked になった欠けと、止まっている仕事（blocked・cancelled・backlog）を待つ欠けはループを止めない
- 欠けを閉じると `recheck` が付き、次の組み立て係が確かめ直して外す（△ なら開け直す）。判断（`decision`）はループが動かさない
- 組み立て係は終わりに次のシナリオを起票する。鎖が切れていたら、毎日の見回りが起票し直す
- Element は担当（Worker）・期日・動詞・進み具合と、何のためにあるか（`--basis-intent-ids` に Portfolio の成功条件）を持たせ、節目ごとに進み具合（`update-element --progress`）と経過（`log-progress`）を更新する。期日は、シナリオとレビューは翌日、組み立ては 2 日後、欠けは 3 日後
- シナリオ・レビュー・組み立ての記録は、リポジトリ（`simulations/<id>/`）と同じ中身を Clayware の Note にも置き、その Element の Note にする。Notebook「器のループ」の Section（`notes.*`）に入れ、各係の Object に結び付ける

## Clayware の上の配置

ループは Clayware の機能だけで回す（結合試験を兼ねる）。id は [loop.json](loop.json) にあり、各係はそこから引く。

- Vision「器を完成させる」（`visionId`）の下に Portfolio を三つ置き、係の Object をそれぞれに結び付ける

| Portfolio | Object | 成功条件（Portfolio の measure） | 更新する係 |
|---|---|---|---|
| 業務を集める（`portfolios.collect`） | `objects.scenario` `objects.review` | レビューを通ったシミュレーションの数（`intents.reviewed`） | レビュー係 |
| 器で組み立てる（`portfolios.build`） | `objects.build` | 最初の一回の組み立て率、%（`intents.firstPassRate`） | 組み立て係 |
| 器を直す（`portfolios.fix`） | `objects.gaps` | 開いている欠けの数（`intents.openGaps`） | 組み立て係 |

- 板の読み書きはすべて CLI の `--profile dev`（Space を取るコマンドは開発の Space に縛られ、Sustainment のコマンドは通さない。トークンは持ち主のものなので、id で呼ぶコマンドには、`loop.json` の Object とそこで作った・読んだものの id だけを渡す）、組み立ては `--profile sim`（下の「シミュレーション」）。DB を直接書かない。例外は dispatcher と `.claude/ops/vessel.mjs`（判断の起票と通知、欠けの状態の付け外し、確かめ直しの一覧）
- 係の仕事に要る入口が Clayware にないときは、回り道をせず、その入口を足す欠けとして起票する（器の欠けと同じ 2 つの条件は問わない。開発の Space に起票する）

## レビューの観点

レビュー係は、次のすべてが ◎ のときだけ通す。

1. 条件 C1〜Cn が観察できる形で、器ができていれば機械で確かめられる
2. 会社の業務の中身（科目・税率・承認の段階・締め日）が会社の側にあり、器に入れる形と分かれている
3. catalog のほかの行と、地域・規模・業務の形のどれかが違う（同じものを二度試さない）
4. 会社と人は架空（実在の会社名・人名を使わない）で、Clayware に作るものは【架空】で始まる
5. 規模と条件の数が一回の組み立てで扱える（条件は 3〜8）
6. 今のやり方（どこを Excel やメールでつないでいるか）が具体的で、条件がそこから出ている

## 土台にするもの

Clay は別の作業の流れ（Muse）が作っている。Sustainment の作成・読み書きの道具（`supabase/functions/_shared/catalog.ts` と `sustainmentTools.ts`、`create_sustainment` などの RPC）もそこから入る。

- それを土台にする。同じものを器の側で別に作らない。欠けを直す前に `origin/main` を取り込み、すでに入っているものを確かめる
- 重なったら、`main` に入っている方を正とし、その上に載せる。置き換えない
- 器の入口（FDE が使う操作のすべて：Sustainment と定義書の読み書き、操作の実行、取り込み、射影や締めの読み出し）は、Clay の道具と同じ一覧 `supabase/functions/_shared/catalog.ts` の `CATALOG` に、area `sustainment` の道具として載せ、REST の経路（`supabase/functions/clayware-api/routes.ts`）にも出す。CLI（[docs/cli.md](../docs/cli.md)）のコマンドはその経路の一覧から作る（`cd web && npm run cli-routes`）。シミュレーションの一覧 `vessel/catalog.md` とは別物
- Sustainment の中で動く AI（届いたものを読んで主張を出す、意図から定義書を書く）は入口とは別で、[PRODUCT.md §9.2](../PRODUCT.md) の Sustainment 専用の仕組みに従う。入口の道具と AI の仕組みのどちらに置くか決めきれなければ、判断として起票する
- シミュレーションの FDE が使えるのは、`CATALOG` のうち area `sustainment` の道具だけで、CLI の `clayware commands --area sustainment` に並ぶコマンドとして呼ぶ（Space の id を引く `get-me` も使ってよい）。Table や Element など器でない道具で代わりに組んで、条件を満たしたことにしない
- 土台を書き換えないとは、既存の道具の挙動・引数・効果と、それが使える入口の範囲を変えないこと。新しく足す道具のための追記（`CATALOG`・`READS`・`DELETES`・`ToolArea`、その道具の許可）はしてよい。既存の道具が届く範囲を広げる変更（`ENTRY_POLICIES` の `writeAreas` に既存の area を足すなど）は、権限を広げることなので判断として起票する

## シミュレーション

[catalog.md](catalog.md) の上から順に回す。1 件の置き場所は `simulations/<id>/`。

| ファイル | 中身 |
|---|---|
| `scenario.md` | 会社（国・規模・業種）、今のやり方（どこを Excel でつないでいるか）、できたと言える条件 C1〜Cn（観察できる形で） |
| `build.md` | FDE として組み立てた記録。条件ごとに、器のどの部品で組んだか、どこで詰まったか、会社の側に置いたもの |
| その他 | 器が受け付ける形の定義や入力（器が出している入口だけで作ったもの） |

- シミュレーションの中では FDE の立場に立つ。使えるのは `CATALOG` のうち area `sustainment` の道具だけ（上の「土台にするもの」）で、CLI（`node sdk/cli/clayware.mjs --profile sim …`）から呼ぶ。器のコードを書き換えない、DB に直接書かない。器を直すのは欠けの Element の仕事
- 架空の会社は、シミュレーション用の Space（`CLAYWARE_SIM_SPACE_ID`）にだけ作り、名前の頭に【架空】を付ける。`--profile sim` は `web/.env.local` の `CLAYWARE_SIM_API`・`CLAYWARE_SIM_TOKEN`・`CLAYWARE_SIM_SPACE_ID` を読み、area `sustainment` のコマンドだけを通し、Space を取るコマンドにはその Space を入れ、ほかの Space を断る。トークンは Space の持ち主のものなので、id で呼ぶコマンドには、その Space で作ったもの・読んだものの id だけを渡す。設定がない（終了コード 2・3）ときは回り道をせず、止まる理由として扱う
- シミュレーションのセッションはブラウザを持たない。器の入口がブラウザなしで使えないこと自体が、欠け（FDE の入口）になる
- 条件は、器ができていれば機械で確かめられる形にする。器が再生を持ったら、各シミュレーションは CI の回帰試験になる
- 会社の業務の中身（科目・税率・承認の段階・締め日）は会社の側に置く。器に入れるのは形だけ

## コンソール

Sustainment を組み立てる画面は、コンソール一つ（[PRODUCT.md §9.8](../PRODUCT.md)）。FDE が主に使い、社内 SE も使い、Clay は同じ操作を道具で呼ぶ。

- 画面は人のいるセッションで作る。無人のセッションは [clayware-design スキル](../.claude/skills/clayware-design/SKILL.md) の手順（原則を引く、描画して見る、点検する）に要る道具とブラウザを持たないため
- 器に部品を足す欠けは、無人のセッションで操作と検査と道具までを作る。その部品のコンソールの画面は、同じ欠けの中では作らず、`vessel.mjs file --kind console` で別に起票する（ラベル `console`、dispatch なし。人のいるセッションが拾う）
- コンソールの画面は、骨組み（部品の一覧の枠とレールの＋からの入口）が先。骨組みの Element が閉じるまで、部品の画面は作らない
- 画面と道具は同じ操作と同じ検査を通る。操作と検査は、画面と道具が共有できる所に置く：`web/src/Function/sustainment/definition.ts` と `supabase/functions/_shared/sustainmentDefinition.ts` の対（同じ中身であることをテストが確かめる）か、SQL（RPC・制約・RLS）。道具の中だけにある検査は作らない（画面が後から同じものを呼べなくなる）。道具を先に出し、画面を後から足すのはこの規則に反しない
- シミュレーションの FDE は CLI（道具と同じ操作を REST で呼ぶ）で組み立てる。コンソールは同じ操作の上に作るので、その部品の画面ができれば、CLI で組み立てられるものは画面でも組み立てられる

## 欠け

組み立てられなかった所のうち、次の 2 つを満たすものだけを欠けとして起票する。満たさないものは会社の側の定義として `build.md` に書く。

1. 特定の会社の業務ではなく、器の部品（型・対応・操作・規範・計算・取り込み・射影・締め・画面・権限・履歴など。PRODUCT.md §9.4）の話である
2. catalog の別のシミュレーションも、それなしでは組み立てられない（2 件以上を名前で挙げる）

1 回のシミュレーションで起票するのは 3 件まで。同じ欠けがすでにあれば、新しく作らずその Element に観察をコメントする。

欠けの description は `## 観察`（シミュレーションの id と条件の番号、何が起きたか）/ `## 器に足りないもの`（なぜ他の会社にも要るか）/ `## 既にあるもの` / `## 最小の案` / `## 受け入れ条件`（どのシミュレーションのどの条件が通れば閉じるか）。

## 測るもの

シミュレーションごとに、条件のうち器を変えずに組み立てられた数 / 条件の数（組み立て率）を catalog に残す。目標は、新しいシミュレーションが最初の一回で組み立てられること。それが、FDE が実際の会社に入って器から即組み立てられる状態の目安になる。

## 止まるとき

[clayware スキル](../.claude/skills/clayware/SKILL.md) の 4 つ（費用・取り消せない操作・根拠で決めきれない設計の判断・同じ原因で 2 回進まない）だけ。止まるときは `node .claude/ops/vessel.mjs file --kind decision` で判断を起票し（同じ Object に `decision` ラベルで入り、Space の owner に reviewer として割り当てて通知する）、その判断に関係しない仕事を先に進める。

緊急停止は `update dev_control set paused = true, note = '理由' where id = 1;`（dispatcher がすべて止まる）。

## 道具

```bash
node sdk/cli/clayware.mjs --profile dev <command>                         # 板（Element・依存・Note・Portfolio）
node sdk/cli/clayware.mjs --profile sim <command>                         # 組み立て（器のコマンドだけ、シミュレーションの Space だけ）
node .claude/ops/vessel.mjs open                                          # 欠けの Object の開いている Element
node .claude/ops/vessel.mjs show <display_id>                             # 本文とコメントを読む
node .claude/ops/vessel.mjs recheck                                       # 閉じたが、まだ確かめ直していない欠け
node .claude/ops/vessel.mjs done|block|reopen|checked <display_id>        # 欠けの状態を変える（dispatch・recheck も付け外し）
node .claude/ops/vessel.mjs file --kind decision --title "…" --file body.md   # 判断（Space の owner に回す）
node .claude/ops/vessel.mjs file --kind console --title "…" --file body.md    # コンソールの画面（人のいるセッションが拾う）
```
