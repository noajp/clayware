# Clayware CLI

端末から Clayware を読み書きする入口。REST API（[api.md](api.md)）の上の薄いクライアントで、コマンドは API の経路と一対一。経路の一覧（`supabase/functions/clayware-api/routes.ts`）から作った `sdk/cli/routes.json` を読むので、API と MCP が出しているもの以外には届かない。Sustainment の器を組み立てる FDE や、無人のセッションが使う。

- 本体: `sdk/cli/clayware.mjs` と `sdk/cli/routes.json`（2 つを同じフォルダに置く）。依存なし、Node 18 以上
- 認証: 個人用アクセストークン（`clw_pat_…`。Settings › API で発行。以前に発行した `alc_pat_…` もそのまま使える）。トークンを発行した本人の権限で動く
- 記録: 書き込みは「clayware-cli (API · token: <トークン名>)」として残る
- 入力を求めない。端末でない所（CI・無人のセッション）でも止まらない。標準入力を読むのは、値に `@-`（`--json` は `-` も）を渡したときだけ

## 準備

```bash
export CLAYWARE_API=https://rkugtcqztkkacvoylupw.supabase.co/functions/v1/clayware-api
export CLAYWARE_TOKEN=clw_pat_…
alias clayware="node /path/to/sdk/cli/clayware.mjs"
```

`--api` と `--token` でも渡せるが、トークンはプロセスの一覧に見えるので環境変数で渡す。

### ループ用の設定

器を育てるループ（`vessel/README.md`）は、二つの profile で呼ぶ。どちらも環境変数から、なければリポジトリの `web/.env.local` から読み、Space を取るコマンドにはその Space を入れ、ほかの Space を渡すと（`--json` の中でも）終了コード 2 で断る。

| profile | Space | 通すコマンド | API とトークン |
|---|---|---|---|
| `sim` | `CLAYWARE_SIM_SPACE_ID`（架空の会社を作る Space） | area `sustainment` だけ | `CLAYWARE_SIM_API`・`CLAYWARE_SIM_TOKEN` |
| `dev` | `CLAYWARE_DEV_SPACE_ID`（ループの板がある Space） | area `sustainment` 以外 | `CLAYWARE_DEV_API`・`CLAYWARE_DEV_TOKEN`、なければ sim のもの |

```bash
node sdk/cli/clayware.mjs list-sustainments --profile sim
node sdk/cli/clayware.mjs create-sustainment --profile sim --name 【架空】経理
node sdk/cli/clayware.mjs update-element ELE_SCN-001 --progress 60 --profile dev
```

## 使い方

```bash
clayware commands                         # すべてのコマンド（API の経路ごとに 1 つ）
clayware commands --area sustainment      # 器の入口だけ
clayware help create-sustainment-function # 1 つのコマンドの引数
```

コマンド名は MCP の道具の名前を小文字とハイフンにしたもの（`getSustainmentFunction` → `get-sustainment-function`）。道具の名前そのままでも呼べる。経路が `{id}` を持つものは、id を最初の語か `--id` で渡す。

```bash
clayware get-me                                                  # Space の id（spaces の activity_space_id）を引く
clayware list-sustainments --space-id <Space の UUID>
clayware create-sustainment --space-id <Space の UUID> --name 経理
clayware create-sustainment-function <Sustainment の UUID> --json @function.json
clayware get-sustainment-function <機能の UUID>
clayware update-sustainment-function <機能の UUID> --sections @sections.json --intent "…"
clayware set-sustainment-function-status <機能の UUID> --status published
clayware ingest-sustainment-records <機能の UUID> --intake <取り込み口の key> --note statement-2026-11.csv --csv @statement-2026-11.csv
base64 -i invoice.pdf -o invoice.pdf.b64                         # 届いた PDF を AI が読んで主張にする（reads: "file" の取り込み口）
clayware ingest-sustainment-file <機能の UUID> --intake <取り込み口の key> --name invoice.pdf --base64 @invoice.pdf.b64
clayware confirm-sustainment-record <記録の UUID>
```

### 引数

- `--<項目> <値>`：項目は道具の入力の名前をハイフンにしたもの（`spaceId` → `--space-id`、`due_date` → `--due-date`）。型は道具の入力の定義に従って変換する
  - 数：`--limit 20`
  - 真偽：`--overdue-only`（真）、`--overdue-only=false` / `--no-overdue-only`（偽）
  - 配列：`--labels a --labels b`、または `--labels '["a","b"]'`。1 件ずつ続けて書いた分は足し合わさり、それより前の値（`--json` の配列を含む）は置き換わる
  - オブジェクト：JSON で `--sections '{"facts":["…"]}'`
  - `null`：`--due-date null`（API が null を受け付ける項目だけ）
- `@path` はファイルの中身、`@-` は標準入力、`@@…` は `@` で始まる文字そのもの。CSV や定義書はファイルから渡す
- `--json <オブジェクト|@file|->`：項目をまとめて JSON で渡す。後に書いた `--<項目>` が上書きする
- `--dry-run`：送らずに、組み立てた要求（メソッド・URL・ヘッダ・本文）を出す。トークンは出さない。トークンがなくても使える

未知の項目や必須の欠けは、送る前に断る（終了コード 2）。値の中身の検査は API が行う。

## 出力と終了コード

成功すると API の答え（`{ "data": …, "meta": … }`）を整形した JSON で標準出力に出す。失敗すると API の答え（`{ "error": { "code", "message" } }`）か理由を標準エラー出力に出す。

| 終了コード | 意味 |
|---|---|
| 0 | 成功 |
| 1 | 届かない、サーバーの誤り（5xx）、その他 |
| 2 | 入力の誤り：未知のコマンド・項目、必須の欠け、型の不一致（手元、または API の 400 / 405 / 422 `invalid_request`） |
| 3 | トークンがない、または断られた（401） |
| 4 | Clayware が断った：権限がない（403）、検査を通らない（422 `rejected`） |
| 5 | 見つからない（404。見えないものも 404 になる） |

## 経路の一覧を更新する

API に経路を足したら、`cd web && npm run cli-routes` で `sdk/cli/routes.json` を作り直す。`npm test` が、`routes.json` が API の経路の一覧と同じであることと、全経路について CLI が組み立てた要求を API が同じ道具と引数として受け取ることを確かめる。
