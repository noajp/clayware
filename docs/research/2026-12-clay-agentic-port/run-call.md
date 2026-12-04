# Element 実行の呼び出しと Anthropic 側の道具（run-call）

[計画の概要](../2026-12-clay-agentic-port.md)に戻る。各項目は「レビューで直した設計」が正。元の設計は経緯と細部のために残す。

## 現状（設計時の調査）

- Element 実行のモデル呼び出しは非ストリーミングの beta.messages.create 一本。effort は重さに関係なく medium 固定、betas は context-management-2025-06-27 だけ、context_management は clear_tool_uses_20250919（trigger 150k / keep 6 / web と tool search を除外）。code execution・container・fallbacks・task_budget・compaction・advisor は無い。
  - 根拠: supabase/functions/run-agent/index.ts:4243-4268（リポジトリ直下は .claude/worktrees/minor-fixes-58b357）
- 実行では会話の末尾にキャッシュの印が無い。cache_control が付くのは system の 1 ブロックと、読み込み済み道具の最後の 1 つだけで、messages はそのまま渡る。ターンごとに経過の全文が未キャッシュの入力として課金される。
  - 根拠: supabase/functions/run-agent/index.ts:3378-3381, 4252；supabase/functions/_shared/toolLoading.ts:37-45
- スライスをまたいで凍結されるのは道具の定義（transcript.tools）だけ。system の文面（systemPrompt＋catalogIndex＋Worker の指示）とサーバー道具の並び（webTools＋TOOL_SEARCH）はスライスごとにコードから作り直される。デプロイや Worker の指示変更が走行中の実行の prefix を変えうる。
  - 根拠: supabase/functions/run-agent/index.ts:1328-1330, 1492（凍結）と 3380-3382（毎回再構築）、3032（保存は tools のみ）
- モデル呼び出しはスライスの残り時間で打ち切られる（AbortSignal）。ループが譲るのは締切を過ぎたときだけなので、残り数秒でも呼び出しを始める。打ち切りは例外になり pauseOnError で一時停止になる。本番の agent_runs.error に「エラーで一時停止しました: Request was aborted.」がある。
  - 根拠: supabase/functions/run-agent/index.ts:239, 2945-2950, 646, 709-716；supabase/functions/_shared/agentLoop.ts:285-287；本番 SQL（agent_runs.error の distinct）
- 実行の成果物は文字だけ。save_artifact の format は markdown/html/text/csv/json、agent_artifacts.format にも同じ 5 種の CHECK 制約がある。createDocument と writeFile は element 入口で許されているが core に無く（遅延読み込み）、実行の system prompt は一度も触れない。
  - 根拠: supabase/functions/run-agent/agentTools.ts:102-113；supabase/functions/_shared/catalog.ts:181-186；supabase/functions/run-agent/context.ts:57-84；本番 pg_constraint（agent_artifacts の CHECK）
- 実行の最初のメッセージに Element の添付ファイルは載らない。loadContext が読むのは agent_artifacts の title だけ。readFile は画像なら base64、テキストなら本文、PDF/Office は attachment_texts の抽出済み文字だけを返し、文字の無い PDF は読めない。
  - 根拠: supabase/functions/run-agent/index.ts:8181-8189, 8214；supabase/functions/_shared/fileTools.ts:438-489
- 道具の結果に入った画像は、経過を保存するときに文字のプレースホルダへ置き換えられる。次のスライス／次の発言はその書き換わった履歴を送る（履歴の編集）。実行・チャットの両方。
  - 根拠: supabase/functions/_shared/toolResultImages.ts:9-13, 62-80；supabase/functions/run-agent/index.ts:3032, 6908；本番: プレースホルダ入りの transcript 2 件（どちらもその直後に会話が止まっており、編集後の再送はまだ起きていない）
- チャットの code execution は container を引き継げていない。driver は messages.stream（非 beta）の finalMessage().container.id を読むが、SDK 0.110.0 の非 beta MessageStream は message_delta の container を取り込まない（Beta 版だけが取り込む）。本番では bash_code_execution を使った会話が 3 件あるのに transcript.container を持つ run は 0 件。
  - 根拠: supabase/functions/run-agent/index.ts:7174-7183, 7252-7253, 6905；~/Library/Caches/deno/npm/registry.npmjs.org/@anthropic-ai/sdk/0.110.0/lib/MessageStream.js:448-460（container 無し）と lib/BetaMessageStream.js:463；本番 SQL（runs_with_container=0）
- 出典（citations）はどこでも読まれていない。本番の assistant の text ブロック 153 個に citations は 0（web_search は 9 回）。検索結果そのもの（web_search_tool_result.content[] の url / title / page_age）は transcript に残っている。finish の claims の出典は、モデルが書いた文字列の有無と鮮度だけを検査する。
  - 根拠: grep（supabase/functions と web/src に citations の参照なし）；本番 SQL（text_block_keys=text,type、web_search_result_item_keys=encrypted_content,page_age,title,type,url）；supabase/functions/_shared/finishClaims.ts:147-177
- 「世界を読んだか」の判定は server_tool_use ブロックがあれば真。実行に code execution を足すと、計算しただけの実行でも全 claim に出典が要求される。verifier への usedWeb も同じ判定。
  - 根拠: supabase/functions/run-agent/index.ts:3446-3451, 3498
- webSteps は server_tool_use だけを見て 1 行にする。結果ブロックの成否は見ない。本番では web_fetch 2 回が 2 回とも invalid_tool_input、web_search も 9 回中 1 回がエラーだが、step は成功した操作と同じ action として残る。
  - 根拠: supabase/functions/_shared/webTools.ts:20-38；supabase/functions/run-agent/index.ts:4269；本番 SQL（web_fetch_errors, web_search_object_errors）
- 費用の計算は Sonnet 5.5 の cache read を $0.2/M としている（同梱ドキュメントは $0.10）。usage は input に cache_creation と cache_read を合算して保存するので、キャッシュの当たり具合は記録から読めない。usage.iterations（advisor / compaction / fallback の内訳）も読まない。
  - 根拠: supabase/functions/_shared/aiPricing.ts:6, 44-52；supabase/functions/run-agent/index.ts:3384-3394；claude-api/shared/model-migration.md:2103
- 重さによるモデルの振り分け（light=Haiku 5.5 / standard=Sonnet 5.5 / heavy=Opus 5.5）は実装済みだが、本番の elements.ai_weight は 480 件すべて null。書き込むのは定義パネルの 1 か所だけ。
  - 根拠: supabase/functions/run-agent/agentConfig.ts:20-24, 103-104；web/src/hooks/definitionData.ts:123；本番 SQL（element_weights=(null):480）
- ハーネスの宣言にあるのはワークスペースの egress（送信先のホスト）で、Web 検索・取得の宛先は制限できない。web 道具は max_uses だけを付けて渡している。
  - 根拠: supabase/functions/_shared/definition.ts:632-677；supabase/functions/_shared/webTools.ts:10-17
- transcript は jsonb、step の type に CHECK 制約は無い。transcript へのキー追加と新しい step 種別に migration は要らない。run_events.payload も jsonb。
  - 根拠: 本番 information_schema / pg_constraint；supabase/functions/_shared/runEvents.ts:268-285

## 作ったのに使われていないもの

- **チャットの container 再利用（transcript.container）** — 非 beta の messages.stream では finalMessage() に container が入らない（SDK 0.110.0 の MessageStream.js:448-460）。毎ターン新しい sandbox になり、前のターンで作ったファイルや入れたパッケージが消える
  - 根拠: index.ts:286-288 に型、6905 で保存、7252-7253 で取得。本番で持つ run は 0 件
  - 直し方: ストリームの message_delta イベントで e.delta?.container?.id を拾う（または beta.messages.stream に替える）。ports の container-capture-fix
- **webSteps の code execution 用の行（コードを実行 / 作業ファイル）** — 実行には code_execution 道具を渡していないので、この分岐は実行では一度も通らない
  - 根拠: webTools.ts:25-34。実行側も index.ts:4269 で webSteps を呼んでいる
  - 直し方: run-code-execution で実行にも道具を渡す。表示はそのまま使える
- **createDocument / writeFile（実行からの Office・テキストファイル作成）** — 遅延読み込みで、prompt が存在を教えない。tool search を引かない限り見つからない
  - 根拠: catalog.ts:181-186（element で許可、core 外）、context.ts:57-84（prompt に記載なし）
  - 直し方: element の core に createDocument を足し、実行の prompt に「人に渡す Word/Excel/PowerPoint は createDocument、作り込みが要るときは code_execution」と一行書く（run-code-execution に含める）
- **Element に添付されたファイル（attachments）** — 任務メッセージに一覧が無く、モデルは listFiles を呼ぶまで添付の存在を知らない。PDF/Office は抽出済みの文字しか読めない
  - 根拠: index.ts:8181-8189 は agent_artifacts.title だけ
  - 直し方: loadContext で attachments（id・名前・種類・サイズ）を読み、taskMessage に「# この Element のファイル」を足す。中身は open_in_sandbox（run-sandbox-files）と file 参照ブロック（run-file-blocks）で渡す
- **重さ（ai_weight）によるモデルの振り分け** — 重さを付ける入口が定義パネルの 1 か所で、Planner や createElements は付けない
  - 根拠: agentConfig.ts:20-24；本番は全件 null
  - 直し方: Planner と createElements が ai_weight を付ける（別ドメイン）。この領域では、重さに effort も連動させる（run-effort-by-weight）
- **context editing の適用結果（response.context_management.applied_edits）** — 読んでいないので、古い結果が片付けられたことが記録に出ない。clear_at_least も無い
  - 根拠: index.ts:4269-4270 は content / stop_reason / usage だけを返す
  - 直し方: applied_edits があれば step(status)「古い道具の結果を N 件片付けました」を残し、clear_at_least を付ける（run-tail-cache）
- **Web 道具の失敗** — 結果ブロックを見ないので、失敗が成功と同じ行で残る。web_fetch が本番で一度も成功していないことに誰も気付けない
  - 根拠: webTools.ts:20-38；本番で web_fetch は 2/2 が invalid_tool_input
  - 直し方: webSteps を結果ブロックと対にして、content が error オブジェクトなら error step（error_code つき）にする。invalid_tool_input の原因は要確認（同梱ドキュメント: web_fetch は会話に既に出た URL しか取得できない）
- **プロンプトキャッシュの計測** — cache_read と cache_creation を input に足して捨てている。価格表も Sonnet 5.5 の cache read が倍
  - 根拠: index.ts:3384-3394（6 か所に同じ式の複製: 3394, 4991, 5438, 5981, 6581, 7081）
  - 直し方: usage_delta に cache_read / cache_write を足す（payload は jsonb、migration なし）。式は 1 つの関数にまとめる。aiPricing.ts:6 を 0.1 に直す
- **検索結果の URL・題名（web_search_tool_result）** — citations が text に付かない（0/153）ので出典を機械的に辿る経路が無いまま。検索結果そのものを読む発想が無かった
  - 根拠: 本番の transcript に url / title / page_age が残っている。エンジン側の読み手は無い
  - 直し方: pure 関数 webSourcesOf(messages) を作り、finish の機械検査と実行の表示に使う（run-sources）
- **tools の凍結（preserved thinking のための規律）** — 同じ理由が当てはまる system とサーバー道具が凍結の外にある。画像の置き換え（toolResultImages.ts）も履歴を変える
  - 根拠: index.ts:1328-1330 のコメントは「thinking は prefix に結び付く」と書くが、凍結は tools だけ（1492）
  - 直し方: run-request-freeze（features と system の凍結）と run-file-blocks（画像・PDF を file_id 参照にして置き換えをやめる）
- **スライスの継続（MAX_CONTINUATIONS・continuation token）** — 締切間際の呼び出しが打ち切られると、継続ではなくエラー停止になる（index.ts:646）。打ち切られた呼び出しは messages を変えていない（agentLoop.ts:287-290）ので、本来そのまま続けられる
  - 根拠: index.ts:3061-3090
  - 直し方: run-slice-guard: 残り時間が足りなければ呼ばずに譲る。締切による打ち切りは yield として扱う
- **ハーネスの宛先宣言（egress）** — ワークスペースにしか効かない。Web 検索・取得は同じ実行の中で無制限
  - 根拠: definition.ts:632-677
  - 直し方: Conditions に Web の宛先宣言を足し、web 道具の allowed_domains / blocked_domains に写す（run-web-policy）

## 項目

<a id="run-request-freeze"></a>
### run-request-freeze

- **Claude の機能**: リクエストの形を 1 か所で組み立て、会話の間は prefix（system・tools）を動かさない規律。あわせて 400 が返ったときの基準リクエストへの退避。以降の移植すべての土台。
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

pure モジュール _shared/runRequest.ts を作り、buildRunRequest(snapshot, messages, container?) が {body, betas} を返すようにする。snapshot = {v:1, system, serverTools, betas, output_config, context_management, cacheTopLevel}。最初のスライスで作った snapshot を transcript.request に保存し、以後のスライスはこれをそのまま使う。transcript.request が無い既存の run は、いまのリテラルと同じ BASELINE で続ける。execute・conversation・draft・promote・heartbeat の 5 driver の呼び出しをすべてこの関数に通す。400 の退避は turn 0（assistant ブロックがまだ一つも無い）に限る。さらに、API の文面が snapshot の機能名（パラメータ名か beta 名）を挙げている場合だけ BASELINE で一度だけ再送し、採用した snapshot を保存して status step を残す。turn>0 では退避しない（container id の期限切れだけは、チャットと同じく id を外して再送する）。block_binding の 400 と、残高・鍵・rate limit のエラーは、いまどおり pauseOnError にする。停止の弁は CLAY_RUN_FEATURES 環境変数のまま。検証は次の 3 つ。vitest で BASELINE の body がいまの execute のリテラルと deep-equal になること。配線テストで 5 driver に create のリテラルが残っていないこと。本番で transcript ? 'request' を数え、退避の step を数えること。

#### レビューの指摘

- 引用した場所がもう存在しない。レビュー中に worktree の HEAD が 5e6697e2（Stage 3 リファクタ、e84b16da）に進み、run-agent/index.ts は 1345 行になった。execute は clay/execute.ts に移っている。モデル呼び出しは clay/execute.ts:3446-3471、system と serverTools は 2583-2585、saveTranscript は 2233-2262、tools の凍結は 695、Transcript 型は index.ts:292 付近。files の一覧は全部書き直しが要る
- 同じ形の beta.messages.create がほかに 4 か所ある（index.ts:897 の Portfolio 会話、clay/drivers/draft.ts:376、promote.ts:491、heartbeat.ts:591）。runRequest.ts を execute 専用にすると、凍結の規律がほかの driver に効かない
- 400 で退避する仕組みが広すぎる。turn>0 で外せるものに task_budget を入れているが、output_config の変更が prefix・キャッシュにどう効くかは同梱ドキュメントに無い（要確認）。preserved thinking の 400（Invalid signature … bound to a different conversation）も invalid_request_error なので、機能を外しても直らないのに再送してしまう
- RunFeatures で抽象化するより、最初のスライスで実際に送ったリクエストの形を凍結する方が単純で確実（system、server tools、betas、output_config、context_management）
- 履歴の編集がこのアカウントで強制されているかを、本番で確かめる手段がない。thinking-binding-controls-2026-08-01 を使えば観測できる（missing を参照）

#### 元の設計

新規の pure モジュール run-agent/runRequest.ts を作る。(1) RunFeatures = { v:1, effort, tailCache, code, skills[], web: {searchType, fetchType, allowed[], blocked[], maxContentTokens}|null, advisor, fallbacks, compaction, taskBudget, stream }。(2) resolveRunFeatures({model, weight, definition, worker, env, external, rehearsal, planRun}) が最初のスライスで一度だけ決める。(3) buildRunRequest(features, {model, system, toolParams, toolSearch, messages, container}) が { body, betas } を返す。(4) BASELINE_FEATURES はいまの index.ts:4243-4266 と同じ形を出す。凍結: 最初のスライスで transcript.features と transcript.system（systemPrompt＋catalogIndex の文字列）を保存し、以後のスライスは保存した値で組む。features の無い既存の transcript は BASELINE で続ける。400 の退避: turn 0（履歴に thinking がまだ無い）で invalid_request_error なら BASELINE で一度だけ再送し、採用した形を transcript に保存、step(status) に「この実行では次の機能を使いません: …」と API の文面を残す。turn 1 以降は prefix に触れないもの（container の id、top-level cache_control、fallbacks、task_budget）だけを外して一度再送し、だめなら従来どおり pauseOnError。残高・鍵・rate limit（runErrorExplain の cause）は再送しない（本番の 400 は残高切れが実例）。Web の宛先制限がある実行は、退避しても制限を外さず Web 道具を外す。全体の止め弁は Edge Function の環境変数 CLAY_RUN_FEATURES（機能名のカンマ区切り）。

- **流用する資産**: Transcript.tools の凍結（index.ts:1492, 3032）と同じ保存経路。addStep、pauseOnError / explainRunError、webTools、toolParamsFor、TOOL_SEARCH。モデルの固定（agentConfig.ts:10-13, 105）と同じ「走行中は変えない」の扱い。
- **変えるファイル**: `supabase/functions/run-agent/runRequest.ts（新規）`, `supabase/functions/run-agent/index.ts（Transcript 型 272-、3376-3382、4226-4271、3030-3059）`, `supabase/functions/_shared/webTools.ts`, `web/tests/runRequest.test.ts（新規）`
- **migration**: なし（agent_runs.transcript は jsonb）
- **API**: 基準の形（いまと同一）: client.beta.messages.create({ model, max_tokens: 16000, system: [{type:'text', text, cache_control:{type:'ephemeral'}}], tools: [{type:'web_search_20260209', name:'web_search', max_uses:15}, {type:'web_fetch_20260209', name:'web_fetch', max_uses:10}, (deferred があれば){type:'tool_search_tool_bm25_20251119', name:'tool_search_tool_bm25'}, ...toolParams], messages, output_config:{effort:'medium'}, betas:['context-management-2025-06-27'], context_management:{edits:[{type:'clear_tool_uses_20250919', trigger:{type:'input_tokens', value:150000}, keep:{type:'tool_uses', value:6}, exclude_tools:['web_search','web_fetch','tool_search_tool_bm25']}]} })。他プロバイダ（external）は従来どおり素の messages.create。
- **リスク**: system を凍結すると、Worker の指示を直しても走行中の実行には効かない（次の実行から）。turn 0 の再送は「400 はモデルが走る前の検証で返り課金されない」ことに依る。履歴編集の検査がこのアカウントで強制されているかは未確認（要確認: 2026-08-31 以降に作られたアカウントは既定で強制）。
- **検証**: vitest: BASELINE の body がいまのリテラルと deep-equal、機能ごとの body のスナップショット、downgradeForRetry の表（turn 0 / turn>0 / 残高エラー）。配線テスト: index.ts の execute に create のリテラルが残っていないことを readFileSync で確かめる（codingWiring.test.ts と同じ手）。deno check。本番: select transcript->'features', transcript ? 'system' from agent_runs where mode in ('execute','reply')、退避の step を title で数える。

<a id="run-tail-cache"></a>
### run-tail-cache

- **Claude の機能**: エージェントループ向けのプロンプトキャッシュ（system の明示ブレークポイント＋会話末尾の自動キャッシュ）と、キャッシュを壊さない context editing の設定。
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: run-request-freeze

#### レビューで直した設計

順序を次のように変える。(1) usageDelta(u, price) を _shared/aiPricing.ts に一つ作り、6 か所をこれに替える。cache_read・cache_write を分けて payload に残す。Sonnet 5.5 の cacheRead を 0.1 にし、UNPRICED_MODEL も連動させる。Haiku 5.5 は prompt（input＋cache_creation＋cache_read）が 100k を超えたら $0.5/$2.5 で計算する。(2) top-level の cache_control:{type:'ephemeral'} を足す（ブレークポイントは計 3）。(3) context_management の trigger をモデルごとにする（Haiku は 90k、Sonnet・Opus は 300k、clear_at_least 50k）。(4) 1 回の応答が 20 位置を超えた turn には、直前の user メッセージの最後のブロックに明示の印を足す（計 4）。検証は cache-diagnosis-2026-04-07 を全リクエストに付け、transcript に前の応答の id を持ち、diagnostics.previous_message_id を渡し、応答の diagnostics を run_events に残す。本番では cache_read /(input+cache_read+cache_write) の比率と、diagnostics が分岐を報告しないことを見る。

#### レビューの指摘

- 「Haiku 5.5 は … 90k のまま」は誤り。いまの trigger は全モデル共通で 150k（clay/execute.ts:3463-3468）。Haiku 5.5 は 100K を超えると $0.50/$2.50 で 5 倍になる（models.md:91）。いまでも light の実行は 100k〜150k で割高に払っており、しかも aiPricing.ts:6-8 と costAt に段階の単価が無いので、費用を 1/5 に少なく記録する
- 検証が弱い。いまでも system と tools は cache 済みなので、2 ターン目以降に cache_read > 0 になるのは今日も同じで、末尾キャッシュが効いた証拠にならない
- 1 回の応答にサーバー道具のブロックが多いと（web_search 最大 15・web_fetch 10・code execution）20 位置の lookback を超えて、自動キャッシュが前の entry を見失う（prompt-caching.md:173, 244）
- usage を分けて記録する修正は 6 か所にある（index.ts:880、clay/execute.ts:2597、clay/drivers/chat.ts:439、draft.ts:362、promote.ts:478、heartbeat.ts:537）。これを先に入れないと、効果を観測できない

#### 元の設計

実行のリクエストに top-level の cache_control を足す。system と最後の道具の印はそのまま（ブレークポイントは計 3 つで上限 4 以内）。clear_tool_uses は片付けるたびにキャッシュを書き直すので、trigger を上げて clear_at_least を付け、まとめて片付ける（Haiku 5.5 は 100K を超えると単価が上がるので 90k のまま）。usage の記録に cache_read / cache_write を分けて残し、applied_edits を step にする。aiPricing の Sonnet 5.5 の cacheRead を 0.1 に直し、usage.iterations があれば内訳をモデルごとの単価で足す関数を用意する（advisor・compaction・fallback の前提）。6 か所に複製された usage_delta の式を 1 関数にまとめる。

- **流用する資産**: recordUsage と run_events（kind: usage）、costAt、月次予算と runCap（budget.ts、index.ts:940-942, 4460）。予算の判定はそのまま正確になる。
- **変えるファイル**: `supabase/functions/run-agent/runRequest.ts`, `supabase/functions/_shared/aiPricing.ts`, `supabase/functions/run-agent/index.ts（3384-3395, 4269）`, `web/tests/aiPricing.test.ts（新規または既存に追加）`
- **migration**: なし
- **API**: body に cache_control: { type: 'ephemeral' }（top-level、5 分 TTL）。context_management.edits[0] = { type:'clear_tool_uses_20250919', trigger:{type:'input_tokens', value:300000}, keep:{type:'tool_uses', value:6}, clear_at_least:{type:'input_tokens', value:50000}, exclude_tools:['web_search','web_fetch','tool_search_tool_bm25'] }。betas は変わらず ['context-management-2025-06-27']。400 のときは cache_control を外して再送（request 級）。
- **リスク**: trigger 300k と clear_at_least 50k は観測前の初期値で、実測で詰める必要がある。1 ターンで 20 位置を超えて追加すると自動キャッシュの lookback が前の entry を見失う。スライスの継続が 5 分を超えて空くとキャッシュは切れる（承認待ち・質問待ちの後は必ず cold）。
- **検証**: vitest: costAt（cache read 0.1、iterations の合算）、body に cache_control が入ること。本番: select payload->'usage_delta' from run_events where kind='usage' で 2 ターン目以降に cache_read > 0、同じ仕事量の実行で cost_usd が下がること、片付けの step が毎ターン出ていないこと。

<a id="run-slice-guard"></a>
### run-slice-guard

- **Claude の機能**: 長い応答でリクエストが時間切れにならないための扱い（Claude 側の推奨はストリーミング。Edge Function の 110 秒の枠では、枠に合わせて譲る方が要る）。
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 一部済（EVO-01 と同じ）。残り: verifier の呼び出しが同じ締切で打ち切られて検証を飛ばす穴。

#### レビューで直した設計

LoopLimits に minCallMs を足し、agentLoop.ts の yield 判定（いまの Date.now() >= deadline）を deadline - now < minCallMs にする。値は execute・promote・draft・conversation が 45s、chat が 20s。締切後に callModel が投げた AbortError は yield にする（判定は e.name==='AbortError' && Date.now() >= deadline - 1000）。verifyFinish は残り時間が 30s 未満なら呼ばずに、finish 全体を次のスライスへ回す。具体的には、verify の前に残り時間を確かめて yield を返す分岐を agentLoop に足す（finish の tool_use にはまだ結果を付けていないので追記のみで済む）。chat では打ち切り時に draft step を消し、recorded を transcript に持って重複を防ぐ。2 回続けて打ち切られたら pause にする案はそのまま。vitest（agentLoop は pure）で次を確かめる。minCallMs 未満なら callModel も verify も呼ばれない。締切後の Abort は yield で messages が変わらない。締切前の例外はそのまま投げる。

#### レビューの指摘

- verifier の呼び出しも同じ sliceSignal で打ち切られる（clay/execute.ts:2703-2708）。失敗すると null を返し、finish は検証されないまま通る（agentLoop.ts:473-477 と verifyFinish の catch）。締切の近くで finish すると、検証を黙って飛ばす穴になる
- チャットのストリームが途中で打ち切られた場合、サーバー道具の step（recordServerStep）と draft step がもう書かれている。yield 後の再送で同じ検索が二重に記録される
- 同じパターンが draft・promote・heartbeat・conversation の各 driver にもある。agentLoop で直せば共通に効くが、どの driver も yield を継続として扱えるかを確かめる必要がある（heartbeat は MAX_HEARTBEAT_WAKE で別扱い）
- 打ち切った呼び出しで実行済みのサーバー道具（web_search $0.01/回など）は課金される。usage は返らないので記録にも残らない

#### 元の設計

agentLoop の LoopLimits に minCallMs を足し、deadline - now < minCallMs なら呼び出さずに { kind: 'yield' } を返す（execute は 45 秒、チャットは 20 秒を初期値に）。締切による打ち切り（callModel が投げ、now >= deadline）は例外にせず yield として返す。打ち切られた呼び出しは messages に何も足していないので、次のスライスが同じ経過から続けられる。同じ実行で締切打ち切りが 2 回続いたら（transcript.deadlineAborts）、一時停止にして「1 回の応答が実行の枠（110 秒）に収まりません。成果物を分けて保存してください」と伝える。

- **流用する資産**: scheduleContinuation と MAX_CONTINUATIONS（index.ts:3061-3090）、saveTranscript、pauseOnError。
- **変えるファイル**: `supabase/functions/_shared/agentLoop.ts（207-214, 277-290）`, `supabase/functions/run-agent/index.ts（4465, 7163-）`, `web/tests/agentEngine.test.ts`
- **migration**: なし
- **API**: なし（リクエストは変えない）
- **リスク**: 打ち切られた呼び出しのトークンは課金されうる。譲る回数が増えると MAX_CONTINUATIONS 30 に早く届く。Supabase のプランの wall clock が 400 秒なら SLICE_MS を上げる方が根本的（要確認）。
- **検証**: vitest（agentLoop は pure）: 残り時間が minCallMs 未満なら callModel が呼ばれず yield、締切後に callModel が投げたら yield で messages が変わらない、締切前の例外はそのまま投げる。本番: agent_runs.error に Request was aborted が出なくなること、「区切りました — 続きを実行します」の step が代わりに出ること。

<a id="container-capture-fix"></a>
### container-capture-fix

- **Claude の機能**: code execution の container 再利用（ファイル・入れたパッケージ・状態を次のリクエストへ持ち越す）。
- **波**: — ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 済（#1217、chat-container-capture と同じ）。

#### レビューで直した設計

chat.ts のイベントループで、message_start の e.message?.container?.id と message_delta の e.delta?.container?.id の両方を拾う。純関数 containerIdOf(event) に切り出す。または modelClient.beta.messages.stream に替えて final.container を読む（betas は無し、本文は同じ）。vitest で containerIdOf の表を確かめ、chat.ts が final.container だけに依存していないことを配線テストで確かめる。本番では transcript ? 'container' の件数が増えることと、同じ会話の 2 回目の bash_code_execution が前に作ったファイルを ls で見つけることを見る。

#### レビューの指摘

- 診断は正しい。非 beta の MessageStream は message_delta の container を snapshot に入れない（SDK 0.110.0 lib/MessageStream.js:448-470）。BetaMessageStream は入れる（lib/BetaMessageStream.js:463）
- ただし場所が移った。いまは clay/drivers/chat.ts:532（open）と 608-610（final.container）
- container は message_start の message.container に入る可能性もある（Message 型に container がある: messages.d.ts:665-668）。delta だけを読むと取りこぼすかもしれない
- beta.messages.stream に替えれば、container に加えて context_management も snapshot に入る（BetaMessageStream.js）。後で run-stream-draft と同じ道具を共用できる

#### 元の設計

チャット: ストリームのイベントループで message_delta の delta.container.id を拾って containerId に入れる（いまは finalMessage().container を読んでいて常に空）。期限切れの container を断られたら作り直す既存の再試行（index.ts:7187-7195）はそのまま。実行側は run-code-execution で、非ストリーミングの応答の res.container.id を同じ transcript.container に保存する。

- **流用する資産**: Transcript.container（index.ts:286-288）、carried()（6905）、期限切れの再試行。
- **変えるファイル**: `supabase/functions/run-agent/index.ts（7224-7253）`, `web/tests/chatDispatch.test.ts（配線の確認を追加）`
- **migration**: なし
- **API**: リクエストは変えない（container: '<id>' を渡す経路は既にある）。読む場所だけ変える: RawMessageDeltaEvent.delta.container（SDK 0.110.0 resources/messages/messages.d.ts:923-928）。
- **リスク**: 小さい。container は 30 日で消える（同梱ドキュメント）。消えた後は新しい環境になり、前のファイルは無い。
- **検証**: 配線テスト: index.ts が message_delta の container を読むこと。本番: select count(*) from agent_runs where transcript ? 'container' が 0 から増えること。同じ会話の 2 回目のコード実行が前のファイルを開けること。

<a id="run-code-execution"></a>
### run-code-execution

- **Claude の機能**: Element 実行での code execution（Python と Bash の sandbox）。container を継続のスライスをまたいで引き継ぎ、作ったファイルを成果物として残す。
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: run-request-freeze, container-capture-fix

#### レビューで直した設計

generatedFileSource と saveGeneratedFile の定義を _shared/generatedFiles.ts に移し、チャットと実行で共用する。実行の道具として element の runTools に saveGeneratedFile を足し、置き先は {kind:'element', id: run.element_id} に固定する（入力の置き先は無視）。agent_artifacts には触らず、artifact step と attachments の行を成果物の証拠にする。verifier にはファイル名・種類・サイズを渡す。usedReadsOf と usedWeb は、b.type==='server_tool_use' && (b.name==='web_search'||b.name==='web_fetch') だけを読み取りとする純関数にする（今すぐ入れる P0 の修正として分ける）。features.code は凍結した snapshot.serverTools に入れ、新しい実行だけに効かせる。container は応答の res.container?.id を transcript.container に保存する（execute の saveTranscript にキーを足す）。

#### レビューの指摘

- チャットには、生成ファイルを置く道具 saveGeneratedFile（_shared/copilotTurn.ts:104）と executor の generatedFileSource（clay/drivers/chat.ts:85-115、引用の index.ts:6727 ではない）が既にある。save_artifact に file を足して、CHECK 制約を避けるために 'text' 行を入れる案は、同じものをもう一つ作ることになる
- usedReadsOf は server_tool_use があれば真（clay/execute.ts:2649-2650）。tool_search_tool_bm25 も server_tool_use なので、遅延読み込みの道具を探しただけで、全 claim に出典が要求されている。code execution を足す前から壊れている
- 実行の system prompt は vm_* を前提に書かれている（context.ts:68）。code execution との使い分けを書くと、system が変わる。凍結（run-request-freeze）を先に入れないと、走行中の実行の prefix が変わる
- 同梱ドキュメントは、code_execution と _20260209 の web 道具を併用すると実行環境が二つになり混乱しうると警告している（tool-use-concepts.md:257）

#### 元の設計

features.code が真のとき、サーバー道具に CODE_EXECUTION_TOOL を足す。条件はチャットと同じ（webTools が _20260209 を返すモデル、external でない）。container: 応答の res.container.id を transcript.container に保存し、次の呼び出しとスライスで渡す。断られたら id を外して再送し、step「作業環境を作り直しました（前のファイルは消えています）」。成果物: save_artifact に任意の file（$OUTPUT_DIR に書いたファイル名）を足す。executor は generatedFileSource（index.ts:6727-6757 を _shared/generatedFiles.ts に移して共用）で、この実行のコードが作ったファイルだけを conversationFileIds(state.messages) の中から取り、saveFile(userDb, {kind:'element', id}, …) で Element のファイルにする。agent_artifacts には format 'text' で「ファイル成果物: 名前（種類・サイズ）＋説明」を入れる（CHECK 制約のため）。content は file があるとき説明として任意。定義の「成果物の型」の検査は文字の成果物だけに掛ける。あわせて: usedReadsOf と usedWeb を web_search / web_fetch の名前だけで判定する pure 関数に替える（計算だけの実行に出典を要求しない）。element の core に createDocument を足し、実行の prompt に code execution と createDocument の使い分けを書く（system は凍結されるので新しい実行から効く）。試走・計画モードでも code execution は使える（外に何も書かない）。長い成果物は sandbox のファイルに書き足して file で保存できるので、1 回の応答に全文を載せずに済む（run-slice-guard の制約を避けられる）。

- **流用する資産**: CODE_EXECUTION_TOOL と conversationFileIds（webTools.ts:45-67）、webSteps の表示（webTools.ts:25-34、index.ts:4269）、saveFile と attachments のバージョン管理（fileTools.ts:373-398）、agent_artifacts と artifact step、試走／計画の素通しリスト（index.ts:2723, 2832）。
- **変えるファイル**: `supabase/functions/run-agent/index.ts（2269-2293, 3446-3451, 3498, 4226-4271）`, `supabase/functions/run-agent/agentTools.ts（102-113）`, `supabase/functions/run-agent/context.ts（57-84）`, `supabase/functions/_shared/generatedFiles.ts（新規）`, `supabase/functions/_shared/webTools.ts`, `supabase/functions/_shared/catalog.ts（185）`, `supabase/functions/_shared/copilotTurn.ts（generatedFiles の import 先）`, `web/tests/runRequest.test.ts`
- **migration**: なし
- **API**: tools に { type: 'code_execution_20260521', name: 'code_execution' }。body に container: '<container id>'（2 回目以降）。応答の container.id を保存。ベータヘッダは不要（TypeScript は素の呼び出しで可、同梱 SKILL.md の Server Tools）。ファイルの取得は client.beta.files.retrieveMetadata(id) と client.beta.files.download(id)（既存のチャットと同じ）。400 の退避: turn 0 は道具ごと外す、turn>0 は container の id だけ外す。
- **リスク**: _20260209 の web 道具は内部でもコードを動かすので、実行環境が 2 つになる（同梱ドキュメントが混乱の恐れを警告。本番のチャットでは code_execution 38 回・bash_code_execution 5 回が混在）。verifier は Office や画像の中身を開けず、説明文で判断する。sandbox は外に出られない。Files API のファイルは消すまで残る（保存後に消す処理を run-sandbox-files と共用）。web 道具と併用しない場合は container 時間に課金がある。
- **検証**: vitest: features.code の有無で道具の並びが変わること、usedWeb の pure 関数（code だけの履歴は偽、web_search があれば真）、save_artifact の入力検査（content か file のどちらか）。deno check。本番: mode が execute の run に「コードを実行」の step、transcript ? 'container'、attachments に実行が置いた xlsx / png、finish が出典不足で差し戻されていないこと。

<a id="run-sandbox-files"></a>
### run-sandbox-files

- **Claude の機能**: Files API へのアップロードと container_upload ブロック。保存済みの Excel・CSV・PDF・画像をコードで開けるようにする。
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: run-code-execution

#### レビューで直した設計

二段に分ける。第一段: Element の添付（attachments、依頼した人の JWT で RLS を通す）を、実行の最初の任務メッセージに container_upload として載せる。先頭の user メッセージなので、追記の規律にも休む turn の扱いにも触れない。添付の一覧（id・名前・種類・サイズ）も同じメッセージに書く。第二段（必要が出てから）: open_in_sandbox は tool_result の文字で「置いた場所」を返し、container_upload は要確認が解けてから同じ user メッセージの末尾に置く。削除は status が completed・failed・cancelled に確定したときだけ行い、paused では消さない。対応表は transcript.sandboxFiles に置く。検証は vitest で先頭メッセージの組み立て（RLS で見えない添付は載らない）と削除条件の表を確かめる。本番では settle 後の step の削除件数と、添付つきの実行の bash_code_execution が該当ファイルを読んでいることを見る。

#### レビューの指摘

- 新しい移植ではない。同じ経路（sandboxUploads → container_upload）はチャットで一度作られ、1384b0ab で意図して外された。理由は二つ。(1) 非 beta の呼び出しで受け付けられるか確かめられなかった。(2) Files API に業務データが残り続ける。(1) は同梱ドキュメントが非 beta の messages.create で container_upload を使う例を示しているので解消している（typescript/claude-api/tool-use.md:400-425）。(2) は設計の settle 時の削除で答えているが、経緯への言及が無い
- container_upload を tool_result の後ろに置けるかは同梱ドキュメントに無い（要確認）。また Sonnet 5.5 は、tool_result の直後に置かれた文章を注入と疑う（model-migration.md:2228）
- finishRun は status 'paused' でも呼ばれる（ターン上限 clay/execute.ts:3933-、実行の上限）。「終端の settle で消す」を finishRun に入れると、再開できる実行のファイルまで消える
- API 鍵は全 Space で共用なので、対応表の外の file_id を絶対に受け付けない規律は必須（設計は書いている）

#### 元の設計

実行（とチャット）に道具 open_in_sandbox({ fileId }) を足す。fileId は listFiles / searchFiles / placedFiles の attachments.id。executor は readFile と同じ経路で、依頼した人の JWT で attachments を読み（RLS が見える範囲を決める）、Storage の element-files から bytes を取り、25 MB までを Files API に上げる。結果は ExecResult に attach: [{type:'container_upload', file_id}] を持たせ、agentLoop がその turn の tool_result 群の後ろに並べる（同じ user メッセージ、追記のみ）。承認・質問で休む turn では pending に attach も持たせて再開時に付ける。重複アップロードは transcript.sandboxFiles（attachment id → file_id）で避け、実行が終端で settle するときに上げたファイルを client.beta.files.delete で消す（鍵は全 Space 共用なので残さない）。モデルが渡す file_id は一切受け付けない（自分の対応表だけを使う）。loadContext で Element の添付（id・名前・種類・サイズ）を読み、taskMessage に「# この Element のファイル」を足す。

- **流用する資産**: attachments の RLS と Storage のダウンロード（fileTools.ts:438-449）、FILE_TOOLS の id の体系、MAX_GENERATED_BYTES（index.ts:6722）、finishRun の後始末、taskMessage。
- **変えるファイル**: `supabase/functions/_shared/anthropicFiles.ts（新規: upload / delete / 対応表）`, `supabase/functions/_shared/agentLoop.ts（ExecResult.attach、PendingApproval、appendDecisionResults）`, `supabase/functions/_shared/fileTools.ts（bytes を返す読み手を切り出す）`, `supabase/functions/run-agent/agentTools.ts`, `supabase/functions/run-agent/index.ts（executeCall、loadContext 8177-、finishRun 7475-）`, `supabase/functions/run-agent/context.ts`, `supabase/functions/_shared/copilotTurn.ts`
- **migration**: なし
- **API**: アップロード: client.beta.files.upload({ file: await toFile(bytes, name, { type: mime }), betas: ['files-api-2025-04-14'] }) → id。メッセージ: user の content の末尾に { type: 'container_upload', file_id: 'file_…' }。削除: client.beta.files.delete(id)。messages 側にも betas 'files-api-2025-04-14' を足す（Files API は GA 化済みで不要の可能性あり、要確認。SDK 0.110.0 は client.beta.files）。container の中での置き場所のパスは要確認（SDK の型コメントは「container の input ディレクトリ」）。
- **リスク**: Edge Function のメモリ（25 MB のファイルを一度に持つ）。Files API は組織で 100 GB まで・消すまで残る。container を作り直したら再アップロードが要る（対応表を消す）。ファイルの中の文章は資料であって指示ではない旨を道具の説明に書く。
- **検証**: vitest: agentLoop が attach を tool_result の後ろに並べること、休む turn でも失われないこと、対応表の重複排除。deno check。本番: open_in_sandbox の step、その後の「コードを実行」が該当ファイル名を読んでいること、settle 後にファイルが消えていること（step に削除件数）。

<a id="run-file-blocks"></a>
### run-file-blocks

- **Claude の機能**: Files API の file_id で参照する画像・PDF の入力ブロック（PDF はページを見たまま読める）。履歴を書き換えずに済む。
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: run-request-freeze, run-sandbox-files

#### レビューで直した設計

画像: stripToolResultImages が tool_result の画像を {type:'text', text: IMAGE_PLACEHOLDER} にする代わりに、内部の印 {attachmentId, mime} を持つ占位にする。読み込み時に rehydrateImages(messages, db) が userDb で bytes を取り直し、元の image ブロックに戻す。読めないとき（権限を失った・消された）は占位の文字のまま送り、step に「画像を戻せませんでした」と残す。PDF: Anthropic のモデルで、32MB・600 ページ以内なら Files API に上げ、tool_result に document（source type file）を入れる。終端で確定したときに削除する。thinking-binding-controls-2026-08-01 を付けて input_transformations の thinking_mismatch_allowed を run_events に数え、件数があれば P0 に上げる。vitest で、占位と復元の往復で同じ base64 になること、復元できないときに文字に落ちることを確かめる。

#### レビューの指摘

- 画像だけなら、Files API を使わずに同じ bytes を戻せる。attachments の id は版ごとに不変で、path も不変（fileTools.ts:434-455 は id から path を引いて download する）。保存時に {attachmentId, mime} 付きの占位にし、次のスライスの読み込みで同じ base64 に戻せば、リクエストは byte 単位で同一になる。業務データを Anthropic 側に残さずに済む（1384b0ab の懸念を避けられる）
- この移植を P0 にするかどうかは、強制されているかで決まる。それを本番で測る手段を先に入れるべき（thinking-binding-controls の input_transformations）
- PDF の document ブロックを base64 で毎ターン再送すると重い。こちらは file_id 参照に意味がある

#### 元の設計

readFile が画像を返すとき、Anthropic のモデルなら bytes を Files API に上げ、tool_result の中身を {type:'image', source:{type:'file', file_id}} にする。保存する transcript にもそのまま残す（小さく、スライスをまたいで同一）。stripToolResultImages は file 参照のブロックに触らない。PDF は readFile が document ブロック（file 参照）を tool_result に入れて返す（32 MB・600 ページまで。超えるか他プロバイダなら、いまの抽出済み文字に戻る）。これで文字の無いスキャン PDF も読める。上げたファイルは run-sandbox-files の対応表に載せ、終端の settle で消す（一時停止中は消さない）。チャットは会話が長く残るので、まず実行だけに入れ、チャットは会話の削除時に消す設計を別に決める。

- **流用する資産**: readFile と ToolResult.images（fileTools.ts:438-455）、toolResultContent（toolResultImages.ts:41-52）、acceptsImages（index.ts:4459）、run-sandbox-files のアップローダと後始末。
- **変えるファイル**: `supabase/functions/_shared/toolResultImages.ts`, `supabase/functions/_shared/fileTools.ts（438-489）`, `supabase/functions/_shared/agentLoop.ts（ExecResult に documents）`, `supabase/functions/run-agent/index.ts`, `web/tests/toolResultImages.test.ts（新規または既存に追加）`
- **migration**: なし
- **API**: tool_result.content: [{type:'text', text}, {type:'image', source:{type:'file', file_id}}] または [{type:'text', text}, {type:'document', source:{type:'file', file_id}, title}]（tool_result が document を持てることは SDK 0.110.0 の BetaToolResultBlockParam で確認）。betas に 'files-api-2025-04-14'（要否は要確認）。
- **リスク**: ファイルを消した後にその履歴を再送すると失敗する（終端の後は再送しないので実行では安全）。PDF をページごと渡すとトークンが増える。履歴編集の検査が強制されているアカウントでは、いまの置き換えは 400 になりうる（その場合この移植は P0）。
- **検証**: vitest: file 参照の画像は保存時に置き換えられないこと、base64 の画像は従来どおり、他プロバイダでは文字に戻ること。本番: transcript に「経過の保存では外しました」が新しく増えないこと、PDF を読んだ実行の step、cache_read が画像を読んだ後のスライスでも続くこと。

<a id="run-web-policy"></a>
### run-web-policy

- **Claude の機能**: web_search / web_fetch の宛先制限（allowed_domains / blocked_domains）と取得量の上限、道具の版の選択。
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: run-request-freeze

#### レビューで直した設計

P0 として webSteps(content) を webStepsWithResults(content) に替える。server_tool_use と、同じ tool_use_id の *_tool_result を対にし、content が error オブジェクトなら error step（error_code つき）にする。execute（clay/execute.ts:3472）とチャットの recordServerStep の両方に入れる。P1 として Conditions に「- Web: host,…」「- Web 除外: host,…」「- Web: なし」を足す。読み方は egress と同じ fail-closed にし、両方を書いたら checkHarness のエラーにする。snapshot.serverTools の web 道具に allowed_domains か blocked_domains と、web_fetch の max_content_tokens を写す。新しい版はこの移植に含めない。

#### レビューの指摘

- webSteps を結果ブロックと対にして失敗を error step にする修正は、宛先制限とは独立した不具合の修正。本番で web_fetch が 2/2 失敗しているのに気付けない状態なので、P0 として分けるべき
- Conditions の読み方を足すなら、checkHarness の診断と、web 側の表示（web/src/AIP/harness）にも同じ文言が要る。definition.ts の pure 関数は web/tests から読まれるので、テストの置き場は合っている
- web_search_20260318 / web_fetch_20260318 は SDK 0.110.0 の型にある（beta messages.d.ts:2926, 3115）。ただし Sonnet 5.5 / Opus 5.5 が受け付けるかは同梱ドキュメントに無く、要確認のまま。web_fetch_20260318 は Fable 5.1 の道具一覧にだけ出てくる（model-migration.md:1711）
- 宛先は道具の定義の一部なので、凍結した snapshot に入れる必要がある（設計どおり）

#### 元の設計

ハーネスの「# 条件」に Web の宣言を足す: 「- Web: example.com, go.jp」（この宛先だけ）、「- Web 除外: example.com」（この宛先は使わない）、「- Web: なし」（Web 道具を渡さない）。読み方は egress と同じ fail-closed（読めない語は捨てる。宣言があって有効な宛先が 0 なら Web を切る）。両方を書いたら checkHarness がエラーにする。resolveRunFeatures がこれを features.web に写し、最初のスライスで凍結する（宛先は tools の一部なので途中では変えない）。web_fetch には max_content_tokens を付ける。webSteps を結果ブロックと対にし、失敗は error step にする。新しい版（web_search_20260318 / web_fetch_20260318 / web_fetch_20260309）は features.web の searchType / fetchType として持ち、既定は _20260209 のまま。環境変数で試し、turn 0 の 400 で基準へ戻る。Space 全体の除外リストは次の段（列の追加と設定画面が要る）。

- **流用する資産**: definition.ts の Conditions の書式と egress の読み方（632-677）、checkHarness の診断、ハーネスの保存時検査、webTools（model ごとの分岐）、webSteps。
- **変えるファイル**: `supabase/functions/_shared/definition.ts`, `supabase/functions/_shared/webTools.ts`, `supabase/functions/run-agent/runRequest.ts`, `web/tests/definition.test.ts`, `web/src/AIP/harness（診断の文言の表示だけ）`
- **migration**: ハーネス単位はなし。Space 全体の除外リストを足す段だけ activity_spaces に列を足す（to_regclass ガード）。
- **API**: { type:'web_search_20260209', name:'web_search', max_uses:15, allowed_domains:['example.com'] }（または blocked_domains。同じ道具に両方は不可）、{ type:'web_fetch_20260209', name:'web_fetch', max_uses:10, allowed_domains:[…], max_content_tokens:50000 }。宛先は素のホスト名（スキーム・ポート・ワイルドカード無し、サブドメインは含まれる）。件数の上限は Messages API については要確認（Managed Agents は 64）。新しい版は SDK 0.110.0 の型に web_search_20260318 / web_fetch_20260318（response_inclusion: 'full'|'excluded'、use_cache）があるが、Sonnet 5.5 / Opus 5.5 が受けるかは同梱ドキュメントに無く要確認。response_inclusion は 'full' のままにする（run-sources が結果を読むため）。
- **リスク**: 宛先の書き間違いで 400 になりうる（turn 0 の退避は Web を切る側に倒す）。web_search は範囲外の結果を黙って落とすので、結果が少ない理由がモデルに見えない。組織側の Console の Web 設定も重なる。
- **検証**: vitest: Conditions の読み取り（allow / block / なし / 両方 / 不正な語）、body の web 道具の形、退避で制限が外れないこと、webSteps が error を返すこと。本番: 宣言のあるハーネスの実行で transcript->'features'->'web'、範囲外の取得が error step になること。

<a id="run-sources"></a>
### run-sources

- **Claude の機能**: Web 検索・取得の出典（citations に相当するもの）を、完了報告の主張と表示に結び付ける。
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

_shared/webTools.ts に pure の webSourcesOf(messages) を作る。web_search_tool_result の content が配列のときだけ url・title・page_age を集め、web_fetch は成功した結果のときだけ数える。連携の tool_result の文字にある URL も照合に含める。ClaimFacts に retrieved:Set<host> を足し、checkFinishClaims は「facts.retrieved があり、claim.source が URL で、そのホストが集合に無い」場合に gap を出す。constraintDrafts.ts に新しい gap の分類を足し、テストも足す。sources step は finish の時に一つだけ残す。vitest で finishClaims.test.ts と constraintDrafts.test.ts を更新する。

#### レビューの指摘

- finishClaims の gap の文面は constraintDrafts.ts が文字列で分類している（web/tests/constraintDrafts.test.ts:25-27 が「checkFinishClaims が書くとおり」の文面で固定）。新しい gap の文面を足すなら、constraintDrafts.ts の分類とテストも直す必要がある。設計の files に入っていない
- mechanicalCheck は reply モードと plan run では掛からない（clay/execute.ts:3664-3666）。返信の実行は出典の検査を受けない
- web_fetch の成功時の結果の形は、本番に例が無く要確認。ホストの集合に web_fetch の input.url だけを入れると、失敗した取得まで「取得した」とみなす
- web_search の dynamic filtering は、コードで結果を絞る。絞った後のブロックの形（code_execution 経由の結果）は要確認

#### 元の設計

citations は本番で一度も付いていないので、検索結果そのものを読む。pure 関数 webSourcesOf(messages) を作り、web_search_tool_result.content[] の url / title / page_age、web_fetch の server_tool_use.input.url、text ブロックの citations[].url（あれば）を集める。使い道は 2 つ。(1) finish の機械検査: 出典が URL の主張は、そのホストがこの実行の検索・取得・連携の結果に現れていること。無ければ「出典の URL がこの実行の記録にありません」で差し戻す（作り話の出典を機械で止める）。ClaimFacts に retrieved（ホストの集合）を足すだけで、run-record と文書名の出典は従来どおり。(2) 表示: finish のときに step（type 'sources'、detail は JSON の一覧）を 1 つ残し、実行のトレースで「参照した出典」として出す。チャットの返信の下に出典を並べるのは同じ関数で作れる（チャット側の仕事）。

- **流用する資産**: finishClaims の機械検査と差し戻しの封筒（finishClaims.ts:147-177、index.ts:3452-3473）、mechanicalCheck → revisionMessage、step と workTrace の表示（workTrace.ts:83-93）、鮮度の表。
- **変えるファイル**: `supabase/functions/_shared/webTools.ts`, `supabase/functions/_shared/finishClaims.ts`, `supabase/functions/run-agent/index.ts（3446-3456、finish の settle）`, `web/src/types/database.ts（AgentRunStepType に 'sources'）`, `web/src/Function/shared/workTrace.ts`, `web/tests/finishClaims.test.ts`
- **migration**: なし（step の type に制約なし。finish_detail の形は変えない）
- **API**: リクエストは変えない。読む形: web_search_tool_result.content は成功なら配列（{type:'web_search_result', url, title, page_age, encrypted_content}）、失敗ならオブジェクト（error_code）。web_fetch の成功時の形は本番に例が無く要確認（同梱 SKILL.md: content は web_fetch_result で document を持つ）。
- **リスク**: ホスト単位の照合は緩い（同じサイトの別ページを出典にできる）。clear_tool_uses は web の結果を除外しているので履歴に残るが、compaction を入れた後も保存側の全履歴から読むこと。連携で読んだ URL を取りこぼすと誤って差し戻すので、tool_result の文字も照合に含める。
- **検証**: vitest: webSourcesOf（配列／エラーオブジェクト／code 経由の caller つき）、checkFinishClaims（記録に無い URL は gap、run-record は通す、Web を使っていない実行は検査しない）。本番: 差し戻しの step の文面、sources step の件数、完了報告の URL が検索結果に含まれている割合。

<a id="run-effort-by-weight"></a>
### run-effort-by-weight

- **Claude の機能**: effort（output_config.effort）を仕事の重さに合わせる。
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: run-request-freeze

#### レビューで直した設計

P2 に下げる。WEIGHT_EFFORT = {light:'low', standard:'medium', heavy:'high'} を agentConfig.ts の ResolvedAgentConfig に足し、snapshot.output_config.effort に写す。Worker の上書きは、チーム設定の AI エージェント欄に入力を足すまで入れない。重さを付ける入口（Planner・createElements）を別ドメインで作るのが前提。vitest の agentModel.test.ts に表を足す。

#### レビューの指摘

- Worker の ai_config.effort を設定する画面が無い。CLAUDE.md の「画面から辿れない機能を作らない」に反する
- elements.ai_weight を書くのは定義パネルの 1 か所だけ（web/src/hooks/definitionData.ts:123）。重さが付かない限り、全実行が standard になって何も変わらない。P1 の価値は無い
- effort の値は凍結した snapshot.output_config に入れる必要がある（設計どおり）

#### 元の設計

Element の重さで effort を決める: light → low（Haiku 5.5）、standard → medium（Sonnet 5.5、いまと同じ）、heavy → high（Opus 5.5。既定が medium なので明示する）。Worker の ai_config.effort があればそれを優先。決めた値は transcript.features.effort に凍結する（top-level の effort を途中で変えるとキャッシュが切れる）。開始の step に effort も書く。verifier は low のまま。

- **流用する資産**: WEIGHT_MODELS と resolveAgentConfig（agentConfig.ts:20-24, 78-123）、elements.ai_weight、開始 step（index.ts:3008）、Worker の ai_config（jsonb）。
- **変えるファイル**: `supabase/functions/run-agent/agentConfig.ts`, `supabase/functions/run-agent/runRequest.ts`, `supabase/functions/run-agent/index.ts（917, 3008）`, `web/tests/agentModel.test.ts`
- **migration**: なし
- **API**: output_config: { effort: 'low' | 'medium' | 'high' }。ベータ不要。xhigh / max は使わない。
- **リスク**: 本番の ai_weight は全件 null なので、重さを付ける入口（Planner・createElements）が無い限り全部 standard のまま。low は早く切り上げやすい（同梱ドキュメント）。verifier の差し戻しが増えないか見る。
- **検証**: vitest: 重さ → モデルと effort の表、Worker の上書き、凍結後は重さを変えても変わらないこと。本番: 開始 step の detail、重さごとの cost_usd とターン数、差し戻し回数。

<a id="run-skills"></a>
### run-skills

- **Claude の機能**: Messages API の Agent Skills（Anthropic 提供の pptx / xlsx / docx / pdf）。
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: run-code-execution, run-sandbox-files

#### レビューで直した設計

P2 にする。Conditions の「- スキル: xlsx, pptx, docx, pdf」を読み、snapshot.container.skills に入れる。version は最初のスライスで 'latest' を送り、応答の container に解決済みの版が返るならそれを保存し、以後はその版で送る（返らないなら 'latest' の影響を要確認として記録する）。出来たファイルは共用の saveGeneratedFile で Element に置く。

#### レビューの指摘

- パラメータは同梱ドキュメントと合っている。beta の create、betas ['code-execution-2025-08-25']、container.skills、code_execution_20260521（tool-use-concepts.md:325-338、typescript tool-use.md:637-650）
- version:'latest' は実行の途中で中身が変わりうる。container.skills は prefix の一部かもしれない（要確認）。凍結するなら版を固定するべき
- run-code-execution と run-sandbox-files に依存していて、本番の実行は 4 本・トークン 0 という状況で P1 にする根拠が無い

#### 元の設計

結論: createDocument は残して既定の道（決まった形の Word・Excel・PowerPoint を、コード無しで速く確実に作る）。Skills はハーネスが宣言したときだけ使う。「# 条件」に「- スキル: xlsx, pptx」と書くと（受け付けるのは pptx / xlsx / docx / pdf）、features.skills に入り container.skills として渡る。使いどころは createDocument にできないこと: 既存の Office ファイルの編集（open_in_sandbox で入れてから）、グラフや書式の作り込み、PDF の生成。出来たファイルは save_artifact の file で Element に置く。カスタム Skills は使わない（仕事のやり方はハーネスが持つ）。

- **流用する資産**: ハーネスの Conditions、createDocument（officeFiles.ts、fileTools.ts:152-207）、run-code-execution の container と save_artifact(file)。
- **変えるファイル**: `supabase/functions/_shared/definition.ts`, `supabase/functions/run-agent/runRequest.ts`, `web/tests/definition.test.ts`
- **migration**: なし
- **API**: client.beta.messages.create({ …, betas: [… , 'code-execution-2025-08-25'], container: { id: '<あれば>', skills: [{ type:'anthropic', skill_id:'xlsx', version:'latest' }] }, tools: [… , { type:'code_execution_20260521', name:'code_execution' }] })。生成物は Files API の file id で返る。400 の退避: turn 0 で skills を外す。
- **リスク**: Skill の手順を読む分だけトークンとターンが増え、110 秒の枠で区切られやすい。version 'latest' は実行の途中で変わりうる（影響は要確認）。container.skills が prefix の一部として扱われるかは要確認（凍結しておく）。
- **検証**: vitest: Conditions の読み取り（不明な名前は捨てる）、body の container と betas。本番: 宣言したハーネスの実行で xlsx / pptx が attachments に残ること、費用とターン数を createDocument の実行と比べる。

<a id="run-stream-draft"></a>
### run-stream-draft

- **Claude の機能**: ストリーミング（途中経過の表示）と、道具の入力の逐次ストリーム（eager_input_streaming）。
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: run-request-freeze, run-slice-guard

#### レビューで直した設計

このまま P2。チャットの stream ループを pure な部品（draftDue、partialStringField）に分けて共用する。execute は modelClient.beta.messages.stream に替え、締切が近いときは stream.abort() で yield する（run-slice-guard）。draft step は close または abort で必ず消す。

#### レビューの指摘

- run-task-budget がこの移植に依存する理由が無い。task budget がストリーミングを要るという記述は同梱ドキュメントに見つからない
- beta.messages.stream にすれば container と context_management も snapshot に入る（BetaMessageStream.js）。container の取り込みと applied_edits の記録を同じ変更で解決できる
- eager_input_streaming は SDK 0.110.0 の道具型にある（beta messages.d.ts:2166）。道具の定義に付けるので凍結の対象（設計どおり）

#### 元の設計

実行の呼び出しを beta.messages.stream に替える（features.stream）。サーバー道具の行は、ブロックが閉じた時点で step にする（チャットと同じ recordServerStep の形）。save_artifact と finish に eager_input_streaming を付け、input_json_delta をためて content / message の伸びていく文字を pure 関数で取り出し、draft step（「成果物を書いています: 題名」）を draftDue の間隔で更新する。ブロックが閉じたら draft を消す（本物の artifact step が続く）。入力は検証されずに届くので、実行前に required を確かめ、欠けていれば実行せず誤りとして返す。締切が近づいたら stream を止めて yield（run-slice-guard）。

- **流用する資産**: draft step と draftDue（run-agent/draft.ts）、updateStep / deleteStep（index.ts:830-838）、チャットのイベントループ（7196-7247）、実行パネルのポーリング表示（web/src/AIP/ai/agentData.ts）と workTrace、max_tokens で切れた呼び出しを実行しない既存の扱い（agentLoop.ts:329-348）。
- **変えるファイル**: `supabase/functions/run-agent/index.ts（4228-4271）`, `supabase/functions/run-agent/draft.ts（partial JSON から文字列を取り出す pure 関数）`, `supabase/functions/_shared/toolLoading.ts（eager_input_streaming を出す）`, `web/src/Function/shared/workTrace.ts（draft の見せ方）`, `web/tests/chatDraft.test.ts`
- **migration**: なし
- **API**: client.beta.messages.stream({ 同じ body })。道具の定義に eager_input_streaming: true（save_artifact と finish だけ。サーバー道具には付けない）。イベント: content_block_start / content_block_delta（delta.type 'input_json_delta' の partial_json）/ content_block_stop / message_delta（container もここ）。最後は stream.finalMessage()。
- **リスク**: 道具の定義が変わるので新しい実行だけに効かせる（凍結）。step の書き込みが増える。壊れた JSON は例外にならず途中で切れた入力として届くので、検証を必ず通す。得られるのは見え方だけで、110 秒の枠は変わらない。
- **検証**: vitest: partial JSON からの取り出し（エスケープ・途中切れ）、required 欠けの入力が実行されないこと、draftDue。本番: 実行中に draft step が現れて消えること、完了後に draft が残っていないこと。

<a id="run-advisor"></a>
### run-advisor

- **Claude の機能**: advisor tool（速いモデルが作業し、上位モデルに要所で相談する）。
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: run-request-freeze, run-tail-cache

#### レビューで直した設計

P2 のまま。有効にする入口をチーム設定の AI エージェント欄に置いてから入れる。advisor の定義は snapshot.serverTools に凍結し、caching:{type:'ephemeral', ttl:'5m'} も最初に決める。advisor を使う実行の minCallMs は 70s。費用は usage.iterations の advisor_message を advisor モデルの単価で足す。

#### レビューの指摘

- 組み合わせの表は正しい（tool-use-concepts.md:441-445）
- Worker の ai_config.advisor を設定する画面が無い（画面から辿れない機能になる）
- advisor は同じ呼び出しの中で走り、上位モデルの思考の分だけ 1 回の呼び出しが長くなる。110 秒の枠と minCallMs に影響する
- advisor の呼び出しが pending の間（pause_turn の後など）に道具を外すと 400 になる（tool-use-concepts.md:457）。承認待ちで何日も休む実行でも、凍結を絶対に守る必要がある

#### 元の設計

standard の実行（Sonnet 5.5）に Opus 5.5 の advisor を付ける。既定は切り、Worker の ai_config.advisor が真のときだけ有効にする（チーム設定の AI エージェントごと）。任務メッセージの末尾に「計画を立てる前と、検証で差し戻されたときは advisor に相談する」と書く（道具の強制はできない）。助言は暗号化されて返るので、step は「上位モデルに相談しました」だけを残す。費用は usage.iterations の advisor_message を Opus の単価で足す（run-tail-cache の関数）。light は Sonnet 5.5 を advisor にできる。heavy（Opus 5.5）には付けない。

- **流用する資産**: Worker（ai_agent）の ai_config、record_plan と verifier の差し戻し、step、費用と上限。
- **変えるファイル**: `supabase/functions/run-agent/runRequest.ts`, `supabase/functions/run-agent/agentConfig.ts`, `supabase/functions/_shared/webTools.ts（webSteps に advisor の行）`, `supabase/functions/_shared/aiPricing.ts`
- **migration**: なし（workers.ai_config は jsonb）
- **API**: betas に 'advisor-tool-2026-03-01'。tools に { type:'advisor_20260301', name:'advisor', model:'claude-opus-5-5', max_uses:3, max_tokens:4000, caching:{ type:'ephemeral', ttl:'5m' } }。応答の advisor_tool_result（content は advisor_redacted_result）は履歴にそのまま返す。組み合わせ: 実行 claude-sonnet-5-5 → claude-opus-5-5 可、claude-haiku-5-5 → claude-sonnet-5-5 / claude-opus-5-5 可、claude-opus-5-5 → 同格以上のみ。
- **リスク**: 途中で道具を外す・model や caching を変えると thinking が無効になる（実行の間は固定）。同梱ドキュメントは「effort を上げるのと同程度の効果だった例がある。相談する率が下がると単独より悪い」と書く。評価の仕組みが無いまま既定で入れない。Opus の単価で費用が増える。
- **検証**: vitest: 組み合わせの表（不正な組は付けない）、body と betas、iterations の費用。本番: 有効にした Worker の実行で相談の step の回数、差し戻し回数と cost_usd を無しの実行と比べる。

<a id="run-compaction"></a>
### run-compaction

- **Claude の機能**: サーバー側の compaction（古い文脈を要約して続ける）。
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: run-request-freeze, run-tail-cache

#### レビューで直した設計

P2 のまま。ループ型（parsed.metric）だけ、compact_20260112 を入れ、trigger は clear_tool_uses より上にする。ループ型の clear_tool_uses の trigger は 200k、compaction の trigger は 400k。instructions には、残すべき状態（任務・計画・未完の手順・周の記録の所在・出典の URL）を列挙する。minCallMs はループ型で 90s。保存は全履歴のまま。行の大きさを run_events に記録して観測する。

#### レビューの指摘

- clear_tool_uses の trigger が 150k または 300k で、それが先に効いて入力を抑える。trigger 500k の compaction はほとんど起きない。二つの edit の順序の決まりは要確認
- instructions を独自に書くと、要約は見えている会話だけから作られ、それ以前の thinking は入力にならない（model-migration.md:1973）。compaction の後はキャッシュも初期化される（同:1697）
- 要約の呼び出しは同じリクエストの中で走る。500k の入力では 110 秒の枠に収まらない恐れがある
- ループ型の実行は agent_runs.transcript（jsonb）に全履歴を毎ターン書き戻すので、400 ターンでは行の書き込みが重くなる

#### 元の設計

通常の実行は clear_tool_uses のまま（上限 $5・60 ターンでは窓に届かない）。ループ型（定義に指標があり、400 ターン・最大 $50 まで走る: index.ts:939-942）だけ features.compaction を真にし、同じ context_management に compact_20260112 を足す。要約の指示は短くてよい（各周の値は run_iterations、成果物は agent_artifacts、計画は step に残っている）: 任務・定義・いまの計画・直近の周で変えたこと・未完の手順・出典の URL を残す。応答の compaction ブロックは履歴にそのまま返す（ループは content を丸ごと積むので対応済み）。保存する transcript は全履歴のままにし、出典やファイル id の読み手に影響させない。費用は usage.iterations の compaction を足す。

- **流用する資産**: ループ型の判定（parsed.metric）、record_round と run_iterations、agentLoop の追記のみの扱い（agentLoop.ts:288）。
- **変えるファイル**: `supabase/functions/run-agent/runRequest.ts`, `supabase/functions/run-agent/index.ts（939-942 の近くで features に渡す）`
- **migration**: なし
- **API**: betas に 'compact-2026-01-12'。context_management.edits に { type:'compact_20260112', trigger:{ type:'input_tokens', value:500000 }, instructions:'…' } を追加（pause_after_compaction は付けない）。clear_tool_uses と同じ配列に並べられることは SDK の型で確認、順序の決まりは要確認。
- **リスク**: compaction ブロックが一度できた後は、このベータを外せない（turn>0 の退避の対象にしない）。instructions は既定の要約文を置き換えるので、落とすと困る状態を書き漏らさない。要約の呼び出しも課金される。
- **検証**: vitest: ループ型のときだけ edits に入ること。本番: ループ型の実行の transcript に compaction ブロック、その後のターンの入力トークンが下がること、周の記録が続いていること。

<a id="run-fallbacks"></a>
### run-fallbacks

- **Claude の機能**: サーバー側の fallbacks（安全分類で断られたとき、同じ呼び出しの中で別モデルが続ける）。
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: run-request-freeze, run-tail-cache

#### レビューで直した設計

P2 のまま。実際に返ったモデル（応答の model、または fallback ブロックの to）で費用を計算する。step には行き先のモデル名を残す。単価表に claude-sonnet-5・claude-opus-5・claude-opus-4-8 を足す。betas は server-side-fallback-2026-07-01、body は fallbacks:'default'。

#### レビューの指摘

- Sonnet 5.5 の 'default' の行き先は Claude Sonnet 5 で、再試行するのは cyber と frontier_llm だけ（model-migration.md:2212）。行き先の単価表（claude-sonnet-5、Opus 5.5 の行き先の claude-opus-5 と claude-opus-4-8）が aiPricing.ts に無い
- fallback は約 1 時間固定される（model-migration.md:1444）。その間の応答は fallback モデルが作るので、config.price と transcript の model が実態と合わなくなる
- Haiku 5.5 には付けないという判断は正しい（model-migration.md:2371）

#### 元の設計

Sonnet 5.5 と Opus 5.5 の実行に fallbacks: 'default' を付ける。Haiku 5.5（light）と他プロバイダには付けない。応答に fallback ブロックがあれば step「安全分類で止まったため、別のモデルが続きを担当しました」を残し、ブロックは履歴にそのまま返す。費用は usage.iterations の fallback_message を、そのモデルの単価で足す（AGENT_MODELS に無いモデルの単価表を足す）。それでも refusal なら、いまの refusal の扱いのまま。

- **流用する資産**: ループの refusal の扱い（agentLoop.ts:292-294）、step、費用の計算。
- **変えるファイル**: `supabase/functions/run-agent/runRequest.ts`, `supabase/functions/_shared/aiPricing.ts`, `supabase/functions/run-agent/index.ts`
- **migration**: なし
- **API**: betas に 'server-side-fallback-2026-07-01'、body に fallbacks: 'default'（SDK 0.110.0 の型は配列だけだが、body はそのまま通る）。応答: content の { type:'fallback', from, to }、usage.iterations の { type:'fallback_message', … }。
- **リスク**: 本番で refusal の step は 0 件で、効く場面はまれ。fallback 先は Sonnet 5.5 の thinking を読めない（その呼び出しは thinking 無しで走る）。Sonnet 5.5 で再試行されるのは cyber と frontier_llm だけ。1 時間ほど同じ fallback 先に固定される。
- **検証**: vitest: モデルごとに付ける／付けない、fallback の費用。本番: fallback の step の有無（出なければ害も無い）、400 が出ていないこと。

<a id="run-task-budget"></a>
### run-task-budget

- **Claude の機能**: task budget（モデルが自分の残りトークンを見て配分し、切られる前にまとめる）。
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: run-stream-draft, run-tail-cache

#### レビューで直した設計

P2。依存は run-request-freeze と run-tail-cache だけにする。値は実測の p90 から決める方針のまま。snapshot.output_config.task_budget に凍結する。remaining は使わない。

#### レビューの指摘

- 「ストリーミングで呼ぶ（同梱ドキュメント）」の根拠が見つからない。run-stream-draft への依存は外すべき
- SDK の BetaTokenTaskBudget には remaining があり、「クライアント側で compaction するときに文脈をまたいで追うためのもの」と説明されている（beta messages.d.ts:2111-2125）。「再送する履歴は数えない」という数え方の記述は同梱ドキュメントに無い（要確認）
- Sonnet 5.5 では、残量の知らせが毎回の tool_result の後に system メッセージとして届く。人のいる会話では使わないように、と同梱ドキュメントは書く（model-migration.md:2228）。実行は人が見ていないループなので使ってよい側

#### 元の設計

役割を分ける。MAX_RUN_COST_USD・定義の「$N まで」・月次予算は、エンジンが止める固い上限のまま（budgetExceeded）。task budget は、その手前でモデルが自分で切り上げて finish するための目安。上限に当たって何も残さず一時停止する実行を減らす。値は実行の実測から決める: トークン付きの Element 実行が 20 本たまったら p90 を出し、そこから始める。それまでは入れない（本番の Element 実行は 4 本・すべて 0 トークン）。入れるときは最初のリクエストで決めて凍結し、remaining は渡さない。

- **流用する資産**: runCap と定義の stop.budgetUsd（index.ts:940-942、definition.ts:338）、budgetExceeded、finish の partial。
- **変えるファイル**: `supabase/functions/run-agent/runRequest.ts`
- **migration**: なし
- **API**: betas に 'task-budgets-2026-03-13'。output_config: { effort, task_budget: { type:'tokens', total: N } }（N は 20000 以上）。ストリーミングで呼ぶ（同梱ドキュメント）。数えるのはモデルが生成した分と、その turn に読んだ道具の結果で、再送する履歴は数えない。
- **リスク**: Sonnet 5.5 では、道具の結果の後ろに毎回届く残量の知らせを、差し込まれた指示と疑うことがある（同梱ドキュメント）。値が小さすぎると仕事を浅く終える。途中で変えるとキャッシュが切れる。
- **検証**: vitest: 値が無ければ body に出ないこと、20000 未満を弾くこと。本番: 予算で一時停止した実行の割合と、partial で finish した割合の変化。

## レビューが見つけた誤り

- 誤: run-agent/index.ts:4243-4268 などの引用した行番号（execute の呼び出し、3376-3394 の system と usage、1328 と 1492 の tools 凍結、3032 の保存、6727 の generatedFileSource、7174-7253 のチャットの stream、8181 の loadContext）
  - 正: レビュー中に HEAD が 5e6697e2 になり、index.ts は 1345 行に分割された。新しい場所は次のとおり。execute の呼び出しは clay/execute.ts:3446-3471、system と serverTools は 2583-2585、recordUsage は 2587-2598、saveTranscript は 2233-2262、tools の凍結は 695、締切は 2148-2153。チャットは clay/drivers/chat.ts:532（stream）・608-610（container）・264（carried）。generatedFileSource は chat.ts:85。loadContext は clay/contextLoad.ts:242。pauseOnError は clay/runLifecycle.ts:70（wc -l run-agent/index.ts = 1345。git log -- index.ts の e84b16da「Stage 3 共通配管の分離」。clay/execute.ts:3446）
- 誤: Haiku 5.5 は 100K を超えると単価が上がるので、clear_tool_uses の trigger は 90k のまま
  - 正: いまの trigger は全モデル共通で 150k で、90k の設定は存在しない。light（Haiku）の実行は 100k〜150k の間、5 倍の単価で払っている。しかも aiPricing.ts は段階の単価を持たないので、費用を 1/5 に少なく記録する（clay/execute.ts:3463-3468（value: 150_000）。_shared/aiPricing.ts:7（haiku input 0.1 固定）。claude-api/shared/models.md:91（$0.10/$0.50 は 100K 以下、超えると $0.50/$2.50））
- 誤: code execution を足すと、計算しただけの実行でも全 claim に出典が要求される（足すまでは問題がない、という含み）
  - 正: usedReadsOf は server_tool_use であれば何でも真にする。tool_search_tool_bm25 も server_tool_use なので、遅延読み込みの道具を探しただけの実行で、すでに全 claim に出典が要求されている（clay/execute.ts:2649-2650（if (b.type === "server_tool_use") return true）。clay/execute.ts:2701（usedWeb も同じ判定）。_shared/toolLoading.ts:18（TOOL_SEARCH））
- 誤: run-sandbox-files は新しい経路（Files API へのアップロードと container_upload）
  - 正: 同じ経路はチャットで一度作られ、1384b0ab で意図して外された。理由は、非 beta の呼び出しで受け付けられるか確かめられなかったことと、Files API に業務データが残り続けること。前者は同梱ドキュメントの非 beta の例で解消している（git show 1384b0ab（sandboxUploads の削除。コミットの説明文）。claude-api/typescript/claude-api/tool-use.md:400-425）
- 誤: task budget はストリーミングで呼ぶ（同梱ドキュメント）。数えるのは生成した分とその turn の道具の結果で、再送する履歴は数えない
  - 正: 同梱ドキュメントにどちらの記述も無い。SDK の型には remaining（クライアント側の compaction で文脈をまたいで追うためのもの）がある（claude-api/shared/model-migration.md:692-714（Task Budgets の節。ストリーミングの要件は無い）。SDK 0.110.0 resources/beta/messages/messages.d.ts:2111-2125）
- 誤: save_artifact に file を足し、agent_artifacts に format 'text' の説明行を入れて生成ファイルを成果物にする
  - 正: 生成ファイルを Clayware に置く道具 saveGeneratedFile と、その executor の generatedFileSource（この会話のコードの出力だけを受け付ける）はチャットに既にある。CHECK 制約を避ける行を足す必要は無い（_shared/copilotTurn.ts:58, 104。clay/drivers/chat.ts:85-115, 187-190）
- 誤: 締切による打ち切りは pauseOnError の一時停止になる、という問題の範囲がモデル呼び出しだけ
  - 正: verifier の呼び出しも同じ sliceSignal で打ち切られる。そのときは null を返し、finish は検証されずに通る（一時停止にはならない）（clay/execute.ts:2703-2708（signal: sliceSignal()）。verifyFinish の catch が null を返す（clay/execute.ts:2730 付近）。_shared/agentLoop.ts:473-477）

## レビューが足した、設計に無かったもの

- **thinking-binding-controls-2026-08-01 で履歴の編集を本番で観測する** — 画像の置き換え（stripToolResultImages）と、スライスごとの system の再構築が、thinking の束縛を壊しているかどうか。このアカウントで強制されているかどうか。どちらもローカルの API 鍵なしでは確かめられない。この beta header を付けると、強制されていないアカウントでは応答の input_transformations に thinking_mismatch_allowed が並び、要求は失敗しない。run-file-blocks と run-request-freeze を P0 にするかの判断材料になる
  - 案: execute（と chat）の betas に thinking-binding-controls-2026-08-01 を足し、block_binding は設定しない（設定すると強制側に入る）。応答の input_transformations を run_events（kind 'binding'）に件数と種類で残す。件数が 0 でなければ、該当の移植を P0 に上げる。根拠は model-migration.md:1641, 1673。
- **cache diagnostics（cache-diagnosis-2026-04-07）でキャッシュの効き方を検証する** — run-tail-cache の検証「cache_read > 0」は、今日でも system と tools の分で満たされていて、末尾キャッシュの効果の証拠にならない。diagnostics を使えば、サーバー側でどこで分岐したか（model・system・tools・history）を教えてくれる。ローカルの鍵なしで本番の記録から確かめられる
  - 案: 全リクエストに header を付ける。transcript.lastMessageId に前の応答の id を保存し、次のリクエストの diagnostics.previous_message_id に渡す（SDK の MessageCreateParams に diagnostics がある: beta messages.d.ts:113）。応答の diagnostics を usage イベントの payload に入れる。根拠は prompt-caching.md:206。
- **Haiku 5.5 の 100K 超の単価と、モデルごとの context editing の trigger** — いまの trigger 150k では、light の実行が 100k〜150k の間 5 倍の単価で払い、costAt はそれを 1/5 に少なく記録する。月次の予算と $5 の上限が実態より緩くなる
  - 案: aiPricing.ts の ModelPrice に longContext?: {above:100_000, input:0.5, output:2.5} を足し、costAt で prompt の合計（input＋cache_creation＋cache_read）を見る。clear_tool_uses の trigger は Haiku 90k、ほかは run-tail-cache の値にする。web/tests/aiPricing.test.ts で境界を確かめる。
- **mid-conversation の system メッセージと道具の変更で、走行中の実行にも追記で伝える** — 凍結すると、Worker の指示の修正や新しい道具（code execution）は次の実行からしか効かない。Sonnet 5.5 は role:'system' のメッセージ（header 不要）と tool_addition / tool_removal（beta）を持っている。prefix を変えずに途中から伝える正規の方法がある
  - 案: Worker の instructions のハッシュを transcript に持つ。次のスライスでハッシュが違えば、最後の user メッセージの後に {role:'system', content:'エージェントの指示が更新されました: …'} を追記する。追記できる位置の決まりは prompt-caching.md:81 に従う。道具の追加は mid-conversation-tool-changes-2026-07-01 と、最初から defer_loading で宣言しておいた道具の参照で行う。外部プロバイダの実行と、受け付けないモデルには使わない。
- **本番に Element 実行が実質ゼロである問題（検証の前提が欠けている）** — この領域の検証はすべて「本番の記録で見る」だが、Element 実行は 4 本・すべてトークン 0 で、automations も有効なものが 0。誰も実行を始めない限り、どの移植も観測できない。トークン 0 は、呼び出しの前で失敗していることを示す（残高の 400 が実例として挙がっている）
  - 案: P0 として、4 本の agent_runs.error と steps を確かめ、呼び出しの前で止まる原因を取り除く。各移植を出したら、人が Element の「実行」から規定数（たとえば 5 本）を始めて観測する、と検証計画に明記する。Clay のチャットから実行を始める道具（別ドメインの課題）が入れば、観測できる量が増える。
- **5 つの driver に重複したモデル呼び出しと usage の式** — conversation（index.ts:897）、draft（clay/drivers/draft.ts:376）、promote（promote.ts:491）、heartbeat（heartbeat.ts:591）、execute が同じ形の beta.messages.create と同じ usage_delta の式を持つ。execute だけを直すと、キャッシュ・凍結・費用の修正が残りの 4 つから漏れる
  - 案: runRequest.ts の buildRunRequest と aiPricing.ts の usageDelta を 5 driver で共用する。配線テストで、各 driver に create のリテラルと usage の式が残っていないことを readFileSync で確かめる。
- **web 道具の失敗の可視化を、独立した P0 として分ける** — 本番の web_fetch は 2/2 が失敗しているのに、step は成功と同じ形で残る。宛先制限（P1）と束ねると、直るのが遅れる
  - 案: webTools.ts に pure の webStepsWithResults を作り、server_tool_use と結果ブロックを tool_use_id で対にする。error_code があれば error step にする。execute（clay/execute.ts:3472）とチャットの recordServerStep の両方に入れる。web/tests の agentEngine.test.ts に配列・エラーオブジェクト・結果の欠落の場合を足す。
- **verifier の差し戻し（user の文章のターン）での per-message effort** — 除外の理由は「実行の user ターンは道具の結果だけ」だった。しかし verifier や機械検査の差し戻しは、文章の user ターンとして入る（revisionMessage）。差し戻しの後だけ effort を上げれば、キャッシュを壊さずに直しの質を上げられる
  - 案: 差し戻しの user メッセージの後に {role:'system', content:[], output_config:{effort:'high'}} を追記する（beta mid-conversation-output-config-2026-07-01）。Sonnet 5.5 と Opus 5.5 だけに入れる。差し戻しの回数と、その後の合格率を verdict で比べる。

## この群が対象外にしたもの

- Message Batches（記憶の蒸留・verifier の較正・週次の分析） — tick でのポーリングはできる（pg_cron が毎分 automations を呼ぶ。batch id を置くテーブルを 1 つ足し、ended を確かめて結果を取り込めばよい）。ただし一発で済む呼び出しは記憶の蒸留だけ（memoryCapture.ts:56-70）。verifier は finish を止めて待つので同期が要り、較正はモデルを呼ばず、週次の分析や heartbeat は道具のループなのでバッチにできない。本番の memories は 5 行で、半額にしても数セント。テーブルとポーリングを足す価値がまだ無い。蒸留が日に数百件になったら入れる。
- 実行での per-message effort（途中で effort を変える system メッセージ） — 変更が効くのは「新しい入力のある user ターン」から。実行の user ターンは道具の結果だけなので、ループの中では効かない（同梱 model-migration.md）。実行は開始時に決めて凍結する。チャットでは有効（発言ごとに変えられる）なので、チャット側の移植に回す。
- 実行での文書の citations（document ブロックの citations: enabled） — citations は応答の text ブロックに付く。実行の成果は finish と save_artifact の道具入力で、text ではないので届かない。structured outputs とも併用できない。返信が text のチャットでは価値があるので、チャット側で扱う。実行の出典は run-sources（検索結果そのものを読む）で賄う。
- カスタム Skills（container.skills の type: custom） — 仕事のやり方はハーネスが持ち、保存時に検査され、実行の最初のメッセージに入る。同じ内容を Anthropic 側にもう 1 つ置くと正本が 2 つになる。Anthropic 提供の 4 つだけを run-skills で使う。
- MCP connector（mcp_servers と mcp_toolset） — 連携の呼び出しがモデル呼び出しの内側で実行され、Clayware の承認（入力のハッシュに結び付く）・コマンド権限・連鎖の範囲・Vault の資格情報の扱いを通らない。既存の integrationClient を使い続ける。
- programmatic tool calling（コードから Clayware の道具を呼ぶ） — コードの途中で止まった container が人の承認を待つことになるが、承認は数日かかりうる。保留中は user メッセージに tool_result しか置けず、strict とも併用できない。読み取り専用の道具に限れば可能性はあるので、run-code-execution が本番で使われてから見直す。
- computer use / ブラウザ操作の道具 — 操作される側の環境（VM かブラウザ）を自前で持つ必要がある。Clayware には人の PC の runner（pc_*）が任意の機能として既にあり、必須にはしない。
- message threads（会話をサーバーに預けて差分だけ送る） — ベータで、compaction・大半の context editing・Batches と併用できない。best-effort なので結局こちらで全履歴を持つ。transcript が正本という作りと、末尾キャッシュで足りる。
- fast mode — Opus 5.5 だけ・倍の単価。実行は人が待たない仕事で、遅さの原因は 110 秒の枠と区切り。費用の上限（$5）に対して割に合わない。
- 自前の sandbox / VM での bash・text editor 道具 — 実行環境を自前で持つ必要がある（重いインフラ）。ワークスペース（vm_*）は定義が宣言したときだけの任意機能のまま。計算とファイル作成は Anthropic 側の code execution で賄う。
