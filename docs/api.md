# Clayware REST API

スクリプト、ノーコードツール、他の SaaS から、トークンを発行した本人の権限で Clayware のデータを読み書きする入口。MCP（[mcp.md](mcp.md)）のツールのうち、日常の読み書きを HTTP の形で出している。

- ベース URL: `https://rkugtcqztkkacvoylupw.supabase.co/functions/v1/clayware-api`
- 認証: `Authorization: Bearer <個人用アクセストークン>`（`clw_pat_…`。Settings › API で発行。以前に発行した `alc_pat_…` もそのまま使える）
- 名乗り（任意）: `X-Clayware-Client: n8n` を送ると、書き込みの記録が「n8n (API · token: ops)」になる。送らなければ「API · token: ops」
- 機械可読の仕様: `GET /openapi.json`（OpenAPI 3.1。トークンなしで読める）
- 端末から: CLI（[cli.md](cli.md)）。経路と一対一のコマンドで、同じトークンを使う

## 経路

| メソッド | パス | 内容 | 入力 |
|---|---|---|---|
| GET | `/domains` | 参加している Domain | — |
| GET | `/objects` | Object（アーカイブ済みは除く。説明を含む） | `domainId` |
| GET | `/objects/{id}` | Object の詳細（説明・期間・Lead・結び付いた Portfolio・Element のステータス別件数） | — |
| GET | `/elements` | Element の一覧（既定 50 件、最大 200） | `domainId` `objectId` `status` `priority` `dueWithinDays` `overdueOnly` `limit` |
| GET | `/elements/{id}` | Element の詳細（Sub-element・ラベル・担当・直近のコメント） | — |
| GET | `/search` | タイトル・説明の部分一致 | `query`（必須） `domainId` `limit` |
| GET | `/progress` | ステータスの内訳・完了率・遅延 | `domainId` か `objectId` |
| GET | `/activity` | 最近の Element の変更 | `domainId` `objectId` `limit` |
| GET | `/workers` | 担当にできる Worker | `elementId` `objectId` `domainId` |
| GET | `/initiatives` | 見える Portfolio | `parentId` `status` |
| GET | `/initiatives/{id}` | Portfolio の意図と、実行する Object | — |
| GET | `/sustainments` | Space の Sustainment と、その機能の id・名前・状態 | `spaceId`（必須） |
| GET | `/sustainment-functions/{id}` | 機能の定義書（`sustainment/v0`）と、公開の前に書き足すこと（`publishGaps`） | — |
| POST | `/elements` | Element を作る（201） | `objectId` `title`（必須） `description` `status` `priority` `type` `due_date` `labels` `assigneeWorkerIds` `basisIntentIds` |
| PATCH | `/elements/{id}` | Element を更新する | `title` `description` `status` `priority` `type` `due_date`（`null` で解除） `estimated_hours` `progress`（0〜100） `labels` |
| POST | `/elements/{id}/comments` | コメントする（201） | `body`（必須） |
| POST | `/elements/{id}/assignees` | Worker を担当にする | `workerId`（必須） |
| PUT | `/elements/{id}/labels` | ラベルを置き換える | `labels`（必須） |
| POST | `/elements/{id}/subelements` | Sub-element を足す（201） | `title`（必須） |
| PATCH | `/subelements/{id}` | Sub-element を完了（`done`）・再開（`todo`）する | `isCompleted`（省略で反転） |
| POST | `/elements/{id}/claim` | 着手を宣言する（lease を取る） | `branch` `session` |
| POST | `/elements/{id}/release` | lease を返す | `session` |
| POST | `/elements/{id}/progress` | 計画・進捗を報告する（201） | `title`（必須） `detail` `steps` `session` |
| POST | `/sustainments` | Sustainment を作る（201）。初期の機能を下書きとして一緒に作れる | `spaceId` `name`（必須） `icon` `description` `functions` |
| POST | `/sustainments/{id}/functions` | 機能を下書きとして足す（201） | `name`（必須） `differences` `intent` `sections` `types` `norms` |
| PATCH | `/sustainment-functions/{id}` | 下書きの機能を書き換える。`sections` は渡した節だけを、`types`（型）・`norms`（規範）は渡せば一覧を丸ごと置き換える | `name` `differences` `intent` `sections` `types` `norms` |
| PUT | `/sustainment-functions/{id}/status` | 公開する（`published`）、下書きに戻す（`draft`）。公開は定義書が揃い、型と規範の検査（名前・項目の型・参照・式の構文）を通るときだけ | `status`（必須） |
| POST | `/elements/{id}/outcome` | 作業を締めくくる（201） | `outcome`（必須。`completed / partial / blocked`） `summary`（必須） `message`（必須） `session` |
| GET | `/me` | 接続している本人（ユーザー・Space ごとの Worker・参加している Space） | — |
| GET | `/search/all` | Element・Object・Portfolio・Note をまとめて探す | `query`（必須） `kinds` `limit` |
| GET | `/elements/{id}/comments` | コメントを古い順にすべて | `limit` `offset` |
| GET | `/elements/{id}/history` | 変更の経緯 | `limit` `offset` |
| GET | `/dependencies` | Element か Object が待っている相手と、待たれている相手 | `target`（`element / object`）`id`（必須） |
| POST | `/dependencies` | 一方がもう一方を待つ依存を足す（201） | `target`（`element / object`）`waitingId` `blockerId`（必須） `kind` |
| POST | `/objects` | Domain に Object を作る（201） | `domainId` `name`（必須） `description` `start_date` `due_date` ほか |
| POST | `/domains` | Space に Domain を作る（201）。作った人が owner になる | `spaceId` `name`（必須） `description` `private` |
| POST | `/visions` | Space に Vision を作る（201） | `spaceId` `name`（必須） `description` |
| GET | `/initiatives/{id}/execution` | Portfolio の実行の様子（Object と Element のステータス） | — |
| POST | `/initiatives` | Portfolio を作る（201）。最上位は `visionId` の Vision に属し、`parentId` なら子になる | `name`（必須） `visionId` `parentId` `spaceId` `description` `domainIds` |
| PATCH | `/initiatives/{id}` | Portfolio の名前・目的・段階を変える | `name` `description` ほか |
| POST | `/initiatives/{id}/objects` | Object を Portfolio に結び付ける（その Object の Element が Portfolio の意図を根拠にできる） | `objectId`（必須） |
| POST | `/initiatives/{id}/intents` | 成功条件・前提・意思決定を足す（201） | `kind` `title`（必須） `note` `targetValue` `unit` `direction` `horizon` |
| PATCH | `/intents/{id}` | 意図を更新する（成功条件の実績など） | `initiativeId`（必須） `actualValue` `status` `note` ほか |
| GET | `/notes` | Note（Notebook の一覧、その中身、Object に結び付いた Note） | `parentId` `objectId` `query` |
| GET | `/notes/{id}` | Note を読む（page は Markdown で） | — |
| POST | `/notes` | Notebook・Section・page を作る（201）。page は Object や Element の Note にできる | `kind` `name`（必須） `parentId` `objectId` `elementId` `markdown` |
| PATCH | `/notes/{id}` | 自分が作った page を書く | `markdown`（必須） `mode`（`replace / append`） |

`{id}` は Element なら UUID か display_id（`ELE_PLT-006` など）、Object・Portfolio・Sub-element は UUID。GET の入力はクエリ文字列、それ以外は JSON の本文で渡す。`null` を渡せるのは `due_date`・`estimated_hours`・`description`・`progress`（消す）だけ。ステータスは `backlog / todo / in_progress / review / done / blocked / cancelled`、優先度は `urgent / high / medium / low`、日付は `YYYY-MM-DD`。

Sub-element は、親の Element（`parent_id`）を持つ普通の Element で、親と同じ Object に入る。`/elements/{id}` の `subElements` に並び、それ自体も Element として読み書きできる。

削除、一括変更、Object 間の移動、Object の編集はできない（MCP からはできる）。Object・Domain・Vision・Portfolio を新しく作ることはできる。見える範囲と書ける範囲は、アプリでの本人の権限（RLS）と同じ。担当にできるのは Element と同じ Space の Worker だけ。読み取りのみのトークンは GET だけが通る。着手・報告の4経路の振る舞いは [mcp.md](mcp.md) の「Element を進めるとき」と同じ。

## 応答

成功すると `{ "data": …, "meta": { "rows": … } }` を返す（`meta` はツールが返したときだけ付く）。失敗すると次のステータスと `{ "error": { "code", "message" } }` を返す。

| ステータス | code | いつ |
|---|---|---|
| 400 | `bad_request` | 本文が JSON のオブジェクトでない |
| 401 | `unauthorized` | トークンがない、無効、期限切れ、取り消し済み |
| 403 | `forbidden` | 読み取りのみのトークンで書き込んだ。書き込みを権限（RLS）が拒んだ。見えない Object・存在しない Object への Element の作成もここに入る |
| 404 | `not_found` | 経路がない。対象がない、または本人に見えない |
| 405 | `method_not_allowed` | そのパスにないメソッド（`Allow` ヘッダーに使えるもの） |
| 422 | `invalid_request` / `rejected` | 未知のフィールド、必須の欠落、型・選択肢の不一致。Clayware が受け付けなかった |
| 500 | `server_error` | サーバーの設定がない、または照会に失敗した |

見えない Element は 403 ではなく 404 になる。境界の外に何があるかは返さない。

## 例

```bash
export CLAYWARE_TOKEN=clw_pat_…
export CLAYWARE_API=https://rkugtcqztkkacvoylupw.supabase.co/functions/v1/clayware-api
```

Object の未完了の Element を読む:

```bash
curl -s "$CLAYWARE_API/elements?objectId=<Object の UUID>&status=todo" -H "Authorization: Bearer $CLAYWARE_TOKEN"
```

Element を作る:

```bash
curl -s -X POST "$CLAYWARE_API/elements" -H "Authorization: Bearer $CLAYWARE_TOKEN" -H "Content-Type: application/json" -d '{"objectId":"<Object の UUID>","title":"週次レポートを送る","due_date":"2026-10-10"}'
```

ステータスを変えてコメントする:

```bash
curl -s -X PATCH "$CLAYWARE_API/elements/ELE_PLT-006" -H "Authorization: Bearer $CLAYWARE_TOKEN" -H "Content-Type: application/json" -d '{"status":"in_progress"}'
```

```bash
curl -s -X POST "$CLAYWARE_API/elements/ELE_PLT-006/comments" -H "Authorization: Bearer $CLAYWARE_TOKEN" -H "Content-Type: application/json" -d '{"body":"着手しました"}'
```

## デプロイ

```bash
env -u SUPABASE_ACCESS_TOKEN supabase functions deploy clayware-api --project-ref rkugtcqztkkacvoylupw --no-verify-jwt --use-api
```

`--no-verify-jwt` を付けるのは、トークンがない・無効な場合に、関数自身がこの API の形式の 401 を返すため。トークンの検証は関数の中で行う。`_shared/externalTools.ts` を変更したら `clayware-mcp` も、`_shared/boardTools.ts` を変更したら `clayware-mcp` も再デプロイする。`clayware-copilot` はツールなし JSON 応答だけの関数で、`_shared/attachments.ts` と `_shared/models.ts` にのみ依存する（チャットは run-agent が担う）。PAT を受け付けるには、Edge Function のシークレット `CLAYWARE_JWT_SIGNING_KEY` が要る（[mcp.md](mcp.md) のデプロイを参照）。
