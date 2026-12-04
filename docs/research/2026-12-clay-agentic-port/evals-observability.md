# 評価・観測・信頼性（evals-observability）

[計画の概要](../2026-12-clay-agentic-port.md)に戻る。各項目は「レビューで直した設計」が正。元の設計は経緯と細部のために残す。

## 現状（設計時の調査）

- 【前提】以下の file:line はすべてリポジトリ根  からの相対。本番の数字は project rkugtcqztkkacvoylupw への SELECT（集計のみ）で 2026-12-04 に確認した。
  - 根拠: ports[].files は絶対パスで書いた
- 本番 DB はこの worktree のコードより先に進んでいる。migration 20270220〜20270225（failure_modes_growth_events / permission_zero / mechanism_registry / task_handoffs / drive_engine / drive_engagements / connection_retest / forget_memory）が適用済みだが、ローカルの最後は 20270219193512_drop_domains.sql。failure_modes 10 行（surface=run_event は class key/unknown だけ＝failure イベント由来で、道具の失敗は入っていない）、growth_events 10、mechanism_registry 6、drive_states 7、agent_runs に drive_attempts / last_drive_at 列がある。対応するコードはこの checkout のどの ref にも無い（git log -S で 0 件）。
  - 根拠: supabase_migrations.schema_migrations の上位 12 行 / information_schema.columns / supabase/migrations の末尾。着手前に main を取り込み、failure_modes を道具エラーの台帳として再利用できるか確かめる（要確認）
- 純粋ループ runLoop は台本どおりに答えるモデルで試験されており、その台本は毎回送られた messages を sent に記録している。ただし『前回の送信が次回の送信の接頭辞である』ことを assert する試験は無い。台本モデルを使う試験は 39 箇所。
  - 根拠: web/tests/agentEngine.test.ts:19-31（scripted の sent）, :61-250（各ケース）。supabase/functions/_shared/agentLoop.ts:1-7（append-only の宣言はコメントだけ）
- 『同じ記録を再生するとハーネスの試験になる』は連携の応答の再生までしか実装されていない。definition tests は tool_use/tool_result の組を再生し、モデルは実際に呼ぶ。モデルの応答を記録して再生する仕組みは無い。本番 definition_tests 0 行、rehearsal の run 0 件。
  - 根拠: PRODUCT.md:185, :295-296。supabase/functions/_shared/definitionTests.ts:1-26。supabase/functions/_shared/rehearsal.ts:1-14
- 機械ログ run_events は全ドライバの dispatch seam から 1 つの writer で書かれ、引数は要約だけ（値は入れない）。kind と error_class は DB の check 制約つきの固定語彙。本番 2,446 行：tool_call 583 / tool_result 583（ok 537・error 33・schema_violation 13）。copilot の道具は 266 回中 24 回失敗（9.0%）、addElementComment は 26 回中 9 回失敗。
  - 根拠: supabase/functions/_shared/runEvents.ts:1-20, :26-38, :412-445。supabase/migrations/20270208100000_run_events.sql:64-81
- usage はキャッシュ読み・書きを input に足し込んで 1 つの数にしており、run 単位でも usage イベントでもキャッシュ命中が見えない。同じ recordUsage の閉包が 6 箇所に複製されている。本番の usage イベントの payload キーは cost_usd / input / output だけ。copilot はモデル呼び出し 1 回あたり平均 39,431 input トークン（p95 108,332）・平均 $0.0414、合計 $23.06 / input 17.43M / output 0.244M。
  - 根拠: supabase/functions/run-agent/index.ts:3384-3394, :4981-4991, :5428-5438, :5971-5981, :6571-6581, :7071-7081。supabase/functions/_shared/runEvidence.ts:95-107
- 価格表の Sonnet 5.5 のキャッシュ読みが $0.2/M になっている。資料では $0.10/M（入力の 0.05 倍）。キャッシュ読みを 2 倍に計上し、予算停止も早まる。試験は Sonnet のキャッシュ読み単価を固定していない。Haiku 5.5 の 100K 超の段階価格（$0.50/$2.50）は未対応（要確認）。
  - 根拠: supabase/functions/_shared/aiPricing.ts:6。claude-api/shared/models.md:89, :91、shared/prompt-caching.md:144。web/tests/agentEngine.test.ts:742-752
- 【いま壊れている】モデル呼び出しはスライスの残り時間で AbortSignal.timeout を掛けるが、ループは呼び出し前に deadline を過ぎたかしか見ない。期限間際に始めた呼び出しは中断され、例外は pauseOnError に落ちて run が paused になる（続きの自動実行にならない）。本番で copilot 3 件が『Request was aborted.』で一時停止。errorClassOf は aborted を timeout に入れないので unknown に分類される（failure unknown/pause 2 件）。
  - 根拠: supabase/functions/run-agent/index.ts:7183, :2950, :4239, :4268, :646-650, :708-723。supabase/functions/_shared/agentLoop.ts:283。supabase/functions/_shared/runEvents.ts:59
- 止まった run の拾い直しはある：毎分の tick が、10 分無音の running を全起源で resume / continue する。自動化起源のセッション切れ・queued も拾う。一方、rate_limit / overloaded で paused になった run は人が再開するまで止まる。モデル呼び出しの再試行は SDK 既定（max_retries=2）だけ。本番で 429/529 は 0 件、cron automations-tick は 24 時間で 1441 成功 / 1 失敗。
  - 根拠: supabase/functions/automations/index.ts:553-566, :569-592。supabase/functions/_shared/runErrorExplain.ts:45-56。claude-api/shared/error-codes.md:158。new Anthropic({ apiKey }) に maxRetries 指定なし（run-agent/index.ts:1007, :7065）
- ターンの途中で落ちたときの冪等性が無い。モデルの応答を messages に積み → 道具を並列実行 → 結果を積んだあとの afterTurn で初めて transcript を保存する。道具が走ったあと保存前に落ちると、再開は最後の保存（モデル呼び出し前）から始まり、モデルを呼び直して書き込みが二重になり得る。executionState.ts は Portfolio の状態の読み取りで、冪等とは無関係。
  - 根拠: supabase/functions/_shared/agentLoop.ts:285-289, :376-387, :465-466。supabase/functions/run-agent/index.ts:4457, :7271。supabase/functions/_shared/executionState.ts:1-8
- max_tokens・refusal・pause_turn の扱いはループにあり試験もある（途中で切れた道具呼び出しは実行しない）。ただし ModelTurn は content / stop_reason / usage しか持たず、stop_reason・stop_details・応答の model・message id はログに残らない。途中で切れたターンは run_events からは見えない。本番で max_tokens の継続は 0 件。
  - 根拠: supabase/functions/_shared/agentLoop.ts:62-66, :291-293, :298-306, :329-348。web/tests/agentEngine.test.ts:120, :216, :225
- チャットだけリクエストの接頭辞が安定しない。(1) system[1] は毎メッセージ変わる（ビュー・日付・口調・記憶）。(2) tools はスライスごとに panel の一覧と Space の連携から組み直す。(3) 保存時に tool_result の画像と添付画像を placeholder に差し替える。Element 実行・Portfolio の会話・draft・promote は tools を transcript に凍結している。本番で signature の 400 は 0 件（未強制のアカウントと推定、要確認）。
  - 根拠: supabase/functions/_shared/copilotTurn.ts:205-216, :268-288。supabase/functions/run-agent/index.ts:6906-6914, :278-279, :1492, :4839, :5260, :5719。supabase/functions/_shared/toolResultImages.ts:9-12, :81-100
- 検証役（LLM judge）は既にあり純粋部品が export されている：VERIFY_SYSTEM / VERDICT_SCHEMA / verifyPrompt / readVerdict / alignVerdictScoring。呼び出しは output_config { effort: 'low', format: json_schema }、モデルは実行と同じ。Managed Agents の Outcomes（採点 → 差し戻し）に当たるものは finish の mechanicalCheck → verify → MAX_REVISIONS=2 で実装済み。本番で封じた verdict は 1 件、verifier_calibration 0 行、run_outcomes 50 行。
  - 根拠: supabase/functions/run-agent/verify.ts:46, :71, :114, :164, :213。supabase/functions/run-agent/index.ts:3478-3510。supabase/functions/_shared/agentLoop.ts:196-197, :444-457
- テストケースの台帳が既にある：prefix TC の Object の Element がケースで、run の Element がそこにあれば run_started / run_finished に case_id が機械的に付き、listRuns / getCaseEvidence で読める。MCP 経由の測定 run（mode measure）もある。本番は開発 Space に TC Object 1・ケース 114（review 59 / blocked 50 / backlog 5）、measure run 154 件だが測ったのは 3 ケースだけ（TC-007 が 151 件）。Clay のチャットドライバにケースを自動で通す仕組みは無く、scout は費用を理由にアプリ内 AI を呼ばない。
  - 根拠: supabase/functions/_shared/runEvents.ts:340-353。supabase/functions/_shared/runEvidence.ts:120-130, :187-208。supabase/functions/_shared/runMeasurement.ts:1-24, :83。.claude/agents/clayware-scout.md:19
- 段階的に出す仕組み（フラグ・env トグル）は無い。Deno.env.get は鍵と URL だけ。この repo で挙動を Space ごとに変える型は『activity_spaces の列 + 実行開始時のスナップショット + 列が無い DB は既定値で読む』。シミュレーション用 Space の plan は free で、Clay はそこで動かない。
  - 根拠: supabase/functions/run-agent/index.ts:624-627, :629-640（approval_mode のスナップショット）。supabase/functions/_shared/plan.ts:15, :32-39。supabase/functions/_shared/runEvents.ts:293-311。vessel/loop.json:4
- run_events を読む画面は無い（web/src に参照 0）。Clay は listRuns / getRunEvidence を道具として持つが、チャットでの呼び出しは本番で 0 回。Space のログ設定（log_verbosity / log_retention_days / log_summary_notify）と月の AI 予算（ai_monthly_budget_usd）は web/src に UI が無い（types のみ）。
  - 根拠: supabase/functions/_shared/catalog.ts:48, :94, :309。web/src を grep（run_events 0 件、log_verbosity は types のみ、ai_monthly_budget_usd は types と heartbeat 関連のみ）。supabase/functions/run-agent/budget.ts:35-36
- CI は tsc / vitest / lint / deno check で、API キーは無い。デプロイ後の smoke は clayware-api の GET / だけ。web/tests は Deno 側の純粋モジュールを直接 import でき、buildCopilotTurn も偽の DB で呼べる。
  - 根拠: .github/workflows/ci.yml:51-55, :93-118。.github/workflows/deploy-functions.yml:152-160。web/tests/copilotResume.test.ts:10-29

## 作ったのに使われていないもの

- **テストケース台帳（TC Object・getCaseEvidence・測定 run）** — ケースを実行する主体が外の AI（MCP）だけで、Clay 自身のドライバに通す実行役が無い。ケースの本文が機械で採点できる形になっていない。
  - 根拠: 本番 114 ケース中、run があるのは 3 ケース。measure run 154 件のうち 151 件が TC-007。supabase/functions/_shared/runEvidence.ts:187-208
  - 直し方: EVO-05：ケース Element の本文に clay-eval ブロック（依頼文・種データ・採点項目）を置き、run-agent の evalSuite 入口と tick の settle で実ドライバに通す。結果は既存の measurement_closed イベントと getCaseEvidence で読む。
- **run_events の読み出し（listRuns / getRunEvidence）** — 1 run の証拠を返す道具しかなく、『今月の道具エラー率』『コストの内訳』のような集計を返せない。deferred で、プロンプトにも用途が書かれていない。
  - 根拠: チャットからの呼び出し 0 回。web/src に run_events の参照 0。supabase/functions/_shared/catalog.ts:94
  - 直し方: EVO-08：集計を返す getRunStats を同じ area に足し、Agent 画面で Clay が ChatChart で答える。画面は作らない。
- **usage の記録（キャッシュ読み・書き）** — 予算の判定に合計だけあれば足りたため。
  - 根拠: API は cache_read_input_tokens / cache_creation_input_tokens を返しているが、6 箇所すべてで input に合算。supabase/functions/run-agent/index.ts:7071-7081
  - 直し方: EVO-02：usage_delta に cache_read / cache_write / uncached を分けて書く（payload は jsonb なので migration 不要）。価格表も直す。
- **definition tests・rehearsal・verifier calibration** — 材料になる Element 実行が本番に 4 件しかなく、fixture を切り出す元も、検証役と人の判定の組も溜まらない。
  - 根拠: definition_tests 0 行、rehearsal run 0 件、verifier_calibration 0 行、verdict 1 件。supabase/functions/_shared/verifierCalibration.ts:38-50（10 組未満は結論しない）
  - 直し方: EVO-05 のケースに Element 実行型（TC-007 系）を含めて run を定期的に作る。その run から fixture を切り出して definition test にする。EVO-10 で judge の採点と人の採点の一致を測る。
- **Space のログ設定と月の AI 予算** — 列と読み取りだけ先に入り、Settings の区画が作られていない。
  - 根拠: activity_spaces.log_verbosity / log_retention_days / log_summary_notify / ai_monthly_budget_usd は web/src に編集 UI が無い。supabase/functions/_shared/runEvents.ts:293-311
  - 直し方: EVO-12：Settings › Space に『AI の利用と記録』の区画を足す（HeartbeatSettings と同じ作り）。
- **失敗の語彙（error_class）** — 分類の正規表現が提供元の HTTP 文言向けで、SDK の中断と連携側の検査文言を拾っていない。
  - 根拠: aborted が unknown になる（runEvents.ts:59）。連携の道具の必須引数欠落は schema_violation にならない（validateArgs は runCatalogTool の中だけ：supabase/functions/_shared/validateArgs.ts:1-9）。本番 tool_result の非 ok 46 件中 unknown 7 件。
  - 直し方: EVO-01 で aborted → timeout、EVO-08 で必須引数欠落 → schema_violation。どちらも既存の語彙の中なので check 制約の変更は不要。
- **failure_modes / growth_events（本番 DB にだけある）** — failure イベントしか取り込んでおらず、tool_result の失敗（本番 46 件）が入っていない。コードがこの checkout に無い。
  - 根拠: failure_modes 10 行、surface=run_event は class key / unknown のみ。regression_test_id 列がある。
  - 直し方: main を取り込んだうえで、run_event の取り込みに tool_result の非 ok（tool_name × error_class）を足し、regression_test_id を EVO-05 のケースに結ぶ（要確認）。

## 項目

<a id="evo-01"></a>
### EVO-01

- **Claude の機能**: 信頼性：時間切れを失敗にしない（Claude Code / Agent SDK は途中で切れても続きから進む）。スライス期限による中断を『続きへ渡す』にする
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 一部済（#1217）。isSliceAbort・minCallMs（実行 45 秒・会話 30 秒）・MAX_SLICE_ABORTS=2・aborted→timeout。残り: 打ち切った呼び出しの usage とサーバー道具の費用の記録、verifier が締切で黙って飛ぶ穴。

#### レビューで直した設計

今の差分を仕上げる作業に絞る。(1) errorClassOf の timeout の正規表現に abort|aborted を足す（runEvents.ts:59）。runErrorExplain にも『スライスの時間切れ』の原因を足す。(2) MAX_SLICE_ABORTS の意味（何回まで渡すか）を 1 つに決め、engineReliability.test.ts で固定する。(3) 中断した呼び出しは run_events に failure（error_class timeout、payload { phase: 'slice_abort' }）として 1 行残す。費用が記録されないことが後から見えるようにするため。(4) 確かめ方：web/tests で isSliceAbort と runLoop の yield を試す（作成済み）、deno check。本番では agent_run_steps の 'Request was aborted.' が 0 件になること、failure(unknown, phase=pause) が減ること。P0、S。

#### レビューの指摘

- この worktree の未コミット差分ですでに実装が進んでいる：agentLoop.ts に minCallMs / isSliceAbort / MAX_SLICE_ABORTS=2 / sliceAborts（git diff）、index.ts に RUN_CALL_RESERVE_MS=45_000 / CHAT_CALL_RESERVE_MS=30_000、chat.ts で中断時に下書きの step を消す処理、web/tests/engineReliability.test.ts:43-97。設計はこれを知らずに一から書いている
- 設計は『runLoop の先頭で yield』とするが、実装は『スライスで 1 ターン済んだあとだけ yield』（最初の 1 回は必ず呼ぶ。前に進まないまま次へ渡すことを防ぐ）。こちらの方が正しい
- 設計の『2 回続いたら pause』に対し、実装は sliceAborts < MAX_SLICE_ABORTS の間は yield し、3 回目で例外を投げる。どちらにするか決めて試験で固定すること
- errorClassOf はまだ aborted を拾わない（runEvents.ts:51-63 は /timeout|timed out|deadline/ だけ）。runErrorExplain.ts にも abort が無いので、pauseOnError（clay/runLifecycle.ts:80-87）では unknown のまま
- 中断された呼び出しの usage は返ってこないので記録されない。web search / code execution がサーバー側で走っていれば、その分の費用が予算に入らない。リスクの欄に書くべき
- index.ts:7183 / :2950 / :4239 などの行番号は古い配置のもの。HEAD の index.ts は 1,345 行で、chat の呼び出しは run-agent/clay/drivers/chat.ts:533-542、Element 実行は clay/execute.ts:3453-3478、pauseOnError は clay/runLifecycle.ts:70-90、ドライバの catch は index.ts:646-651

#### 元の設計

(1) LoopLimits に minCallMs を足し、runLoop の先頭で deadline - now < minCallMs なら yield する（チャット 45 秒、Element 実行 60 秒）。(2) 新しい純粋関数 isSliceAbort(error, deadline, now) を置き、callModel が投げた例外が自分のスライス信号による中断なら、messages に何も積まずに { kind: 'yield' } を返す（応答はまだ積んでいないので transcript は無傷）。(3) 同じ run で中断が 2 回続いたら yield をやめて pause し、理由を timeout として記録する（1 回の生成がスライスに収まらない場合の無限ループ防止。回数は transcript.sliceAborts に持つ）。(4) errorClassOf に aborted / abort を足して timeout に分類する。

- **流用する資産**: 既存の yield → scheduleContinuation（run-agent/index.ts:3061-3090, :6916-6927）、tick の拾い直し（automations/index.ts:569-592）、error_class の既存語彙 timeout
- **変えるファイル**: `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/_shared/runEvents.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/agentEngine.test.ts`, `web/tests/runEvents.test.ts`
- **migration**: 不要（transcript は jsonb、error_class は既存の値）
- **API**: 変更なし。リクエストオプション signal: AbortSignal.timeout(...) はそのまま
- **リスク**: ストリーミング中に切れた分の出力トークンは捨てて呼び直すので、その分の費用が二重になる（minCallMs でほぼ避けられる）。中断の判定を広く取りすぎると本物の障害を yield で隠すので、判定は『自分の deadline を過ぎている』ことを条件にする。
- **検証**: web/tests：台本モデルが deadline 超過後に AbortError を投げる → outcome が yield、messages が不変、2 回目は pause。errorClassOf('Request was aborted.') === 'timeout'。deno check。本番：agent_run_steps の error で detail が 'Request was aborted.' の件数が増えないこと、run_events の failure(unknown, phase=pause) が減ること。

<a id="evo-02"></a>
### EVO-02

- **Claude の機能**: コストとキャッシュの計測（usage.cache_read_input_tokens / cache_creation_input_tokens を別の数にする。応答の model・stop_reason を記録する）
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 一部済（#1217）。usageDelta で run_events の usage を uncached / cache_read / cache_write に分割、Sonnet 5.5 の cacheRead=0.1。残り: 6 か所の recordUsage を 1 つに、応答の model と stop_reason の記録、getRunEvidence の totals に cache_read_share。

#### レビューで直した設計

今の差分に足すもの。(1) makeUsageRecorder を新しく作る（run-agent/clay/usage.ts。clay/ の配置に合わせる）。6 箇所をこれにまとめ、(usage, meta: { model, id, stop_reason, stop_details }) を受ける。値付けは meta.model を AGENT_MODELS で引き、無ければ run の model。usage.iterations があれば試行ごとに足し合わせる。usage.cache_creation に 1h があれば 2 倍で値付けする。(2) usage_delta に model / stop_reason / message_id を足す。(3) getRunEvidence の totals に cache_read / cache_write / cache_read_share を足す。(4) 試験：usageDelta の iterations、1h 書き込み、Haiku の 100K 超（段階価格を入れるなら）。本番：select payload->'usage_delta' で cache_read と model が埋まること。migration は不要。P0、S。

#### レビューの指摘

- 価格の修正と usageDelta はすでに未コミット差分にある：aiPricing.ts で Sonnet 5.5 の cacheRead を 0.1 に直し usageDelta を追加、6 箇所の recorder すべてが usage_delta: usageDelta(...) を書く（index.ts:886、clay/execute.ts:2598、chat.ts:441、draft.ts:362、heartbeat.ts:537、promote.ts:478）
- recordUsage の 6 箇所は index.ts:3384 などではなく、index.ts:870、chat.ts:429、execute.ts:2587、draft.ts:352、heartbeat.ts:527、promote.ts:468。まだ 6 つの複製のまま
- chat は応答の model ではなく定数で値付けしている（chat.ts:433, :441 の costOf(DEFAULT_AGENT_MODEL, ...)）。fallbacks を入れると、usage.iterations が試行ごとの正（model-migration.md:1443）になり、top-level の usage は最後の試行の分しか持たない。設計の meta は model を記録するだけで、値付けにも iterations にも使っていない
- costAt はキャッシュ書き込みを一律 1.25 倍にしている（aiPricing.ts:46-47）。1 時間 TTL は 2 倍（prompt-caching.md:144）。usage.cache_creation.ephemeral_1h_input_tokens を読んでいない
- Haiku 5.5 の段階価格は要確認ではない。models.md の Haiku 5.5 の項に、100K 以下は $0.10/$0.50、超えると $0.50/$2.50 と書いてある
- run_events は Space の無い run を書かない（runEvents.ts:269-271）。個人のチャットの cache_read_share は測れない

#### 元の設計

(1) aiPricing.ts に純粋関数 usageDelta(u, price) を置く：{ input（合計。OTel の gen_ai.usage.input_tokens と同じ定義）, uncached, cache_read, cache_write, output, web_search, cost_usd }。(2) 6 箇所の recordUsage を 1 つの makeUsageRecorder（新規 run-agent/usage.ts）にまとめ、usage イベントの payload.usage_delta に上の全項目と、応答の model・stop_reason・stop_details の category を書く。(3) ModelTurn に任意の meta { model, id, stopDetails, inputTransformations } を足し、onUsage(usage, meta) に渡す。(4) getRunEvidence の totals に cache_read / cache_write / cache_read_share（= cache_read ÷ input）を usage イベントから計算して返す。(5) 価格表の Sonnet 5.5 の cacheRead を 0.1 に直し、試験で固定する。agent_runs の input_tokens は合計のまま（予算と既存 UI を変えない）。

- **流用する資産**: run_events の usage イベント（payload は jsonb）、getRunEvidence、costAt
- **変えるファイル**: `supabase/functions/_shared/aiPricing.ts`, `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/run-agent/usage.ts`, `supabase/functions/run-agent/index.ts`, `supabase/functions/_shared/runEvidence.ts`, `web/tests/agentEngine.test.ts`, `web/tests/usageLedger.test.ts`
- **migration**: 不要。run の見出しに列として出したくなったら、あとから agent_runs.cache_read_tokens / cache_write_tokens を to_regclass ガード付きで足す
- **API**: 新しい送信パラメータなし。応答の usage.input_tokens / cache_creation_input_tokens / cache_read_input_tokens / output_tokens / server_tool_use.web_search_requests、message.model、message.id、stop_reason、stop_details を読む
- **リスク**: 単価を直すと cost_usd が下がり、同じ予算で止まるのが遅くなる（正しい方向）。過去の run の cost_usd は直さない。Haiku 5.5 の 100K 超の段階価格は未対応のまま（要確認）。
- **検証**: web/tests：usageDelta の各項目と合計、Sonnet 5.5 のキャッシュ読み 1M = $0.10。deno check。本番：select payload->'usage_delta' from run_events where kind='usage' に cache_read が入り、copilot の cache_read_share を run ごとに出せること（これがキャッシュ系の移植すべての物差しになる）。

<a id="evo-03"></a>
### EVO-03

- **Claude の機能**: prompt cache の接頭辞の安定と preserved thinking（append-only）の回帰検査。資料の prefix_diff.py と同じ比較規則を CI で回す
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

作るものは設計どおり：純粋モジュール _shared/requestPrefix.ts（bindingBreaks / cacheBreaks / thinkingChainIntact）、試験 appendOnlyTranscript.test.ts、KNOWN_BREAKS のラチェット。変えるのは切り出し先：chatRequestBody は copilotTurn.ts、elementRequestBody は run-agent/clay/modelRequest.ts、persistedMessages は toolResultImages.ts。chat.ts と execute.ts はそれを呼ぶだけにする。足す規則：tool search の結果で名前が出た道具は比較の対象にする。context_management のパラメータは比較の外に置く。KNOWN_BREAKS に Element 実行の『Worker 指示の変更 → system_rerendered』を加える。確かめ方は npm test と deno check だけで完結する。P0、M。

#### レビューの指摘

- 比較の規則は資料と合っている（preserved-thinking-migration.md:88：cache_control、文字列と単一ブロックの違い、空白、キー順、tools の並び、まだ名前が出ていない defer_loading の道具は無視）。ただし tool search の結果で名前が出た deferred 道具は、その時点から比較の対象になる。これを fixture で試すこと
- 切り出し先が古い。chat の本体は run-agent/clay/drivers/chat.ts:533-542、Element 実行は clay/execute.ts:3453-3478 と system の組み立て execute.ts:2584。『8,000 行の index.ts からのリファクタ』は当たらない
- tools の凍結は index.ts:278-279 / :1492 ではなく、execute.ts:695、index.ts:734（converse）、draft.ts:184、promote.ts:216。Element 実行の system には Worker の指示が入り、スライスごとに読み直す（execute.ts:2584）。KNOWN_BREAKS の C にこれを明記すること
- サーバー側の context editing（clear_tool_uses_20250919、execute.ts:3468-3476）は Tier 0 で編集に数えない（preserved-thinking-migration.md:24）。比較器が clear 後のリクエストを破れと判定しないよう、規則に含めること

#### 元の設計

【純粋モジュール _shared/requestPrefix.ts】bindingBreaks(prev, next) は API が比べるものだけを比べる：system の本文、tools（名前をキーにした集合。まだ結果に名前が出ていない defer_loading の道具は除く）、前回の messages が次回の先頭にそのままあること。無視するもの：cache_control、文字列と単一 text ブロックの違い、text の前後の空白、キー順、tools の並び、thinking ブロック自体。返す pattern は API の語彙（system_rerendered / tool_set_changed / tool_schema_changed / first_message_rewritten / tool_results_rewritten / tool_use_rewritten / reserialized / blocks_removed）。cacheBreaks(prev, next) はより厳しく、tools 配列の並びと system の breakpoint までのバイトも比べる。thinkingChainIntact は再送された thinking が元の並びの連続した窓であることを見る。
【ドライバからの切り出し】index.ts のモデル呼び出しの本体を純粋関数にする：chatRequestBody(turn, messages, containerId)（copilotTurn.ts）、elementRequestBody(...)（新規 run-agent/modelRequest.ts）、保存時の変換 persistedMessages(messages)（toolResultImages.ts。stripToolResultImages と NUL の除去）。index.ts はそれを呼ぶだけにする。
【試験 web/tests/appendOnlyTranscript.test.ts】A. ループ：既存の全シナリオに expectAppendOnly(model.sent) を足す（sent[i] が sent[i+1] の厳密な接頭辞）。承認の再開・質問の回答・max_tokens の 2 形・nudge・差し戻し・replyCheck を含める。B. チャット：S1 同じスライスの 2 回、S2 スライスの境目（保存 → 読み直し → 同じ文脈で turn を組み直す。連携の行を並べ替えて渡し、tools の並びが決定的かも見る）、S3 次のメッセージ（ビュー・日付・記憶が違う）、S4 画像つき tool_result を保存またぎ、S5 メッセージの間に連携が増える、S6 口調の変更。C. Element 実行：スライスの境目、承認、Worker の指示を途中で変えた再開。D. 静的部分（COPILOT_SYSTEM_PROMPT + 道具の索引 + panel の tools）のハッシュを snapshot にし、プロンプトや道具の文言を変える PR で差分が必ず見えるようにする。
【ラチェット】いまの期待値は S1・S2 = []、S3 = system_rerendered(system.1)、S4 = tool_results_rewritten、S5 = tool_set_changed + system_rerendered(system.0)、S6 = system_rerendered。これを試験内の KNOWN_BREAKS に正確に書き、一致を assert する。直せば表を縮める、新しい破れを足す PR は落ちる（eslint-ratchet と同じ考え方）。

- **流用する資産**: agentEngine.test.ts の scripted（sent の記録）、copilotResume.test.ts の buildCopilotTurn の呼び方、web/tests/__snapshots__、ratchet の前例（web/scripts/eslint-ratchet.mjs）
- **変えるファイル**: `supabase/functions/_shared/requestPrefix.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/_shared/toolResultImages.ts`, `supabase/functions/run-agent/modelRequest.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/requestPrefix.test.ts`, `web/tests/appendOnlyTranscript.test.ts`, `web/tests/agentEngine.test.ts`
- **migration**: 不要
- **API**: なし（試験は API を呼ばない）。比較規則の出典は claude-api/shared/preserved-thinking-migration.md の 1.2 と causes.md の表
- **リスク**: 比較規則を自前で持つので API の実際の検査とずれる可能性がある（最終的な真実は EVO-09 の input_transformations）。index.ts からの切り出しは挙動を変えないリファクタだが、8,000 行のファイルなので差分を小さく保つ。KNOWN_BREAKS を『直さずに足す』運用にしない。
- **検証**: web/tests だけで完結（npm test）。requestPrefix.test.ts は資料の例（system に時刻を足す、道具の説明を変える、reminder を消す、途中のメッセージを抜く）がそれぞれ正しい pattern で検出されることを固定する。deno check。本番では EVO-02 の cache_read_share と EVO-09 の thinking_mismatch 件数で裏を取る。

<a id="evo-04"></a>
### EVO-04

- **Claude の機能**: 安全な段階適用（機能を会話の途中で切り替えない）。ベータ機能が 400 で断られたときの退避
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

ENGINE_FEATURES を _shared/engineFeatures.ts に置く：{ name, stable: bool, canary: bool, leavesArtifact: bool }。canary の判定は『run の Space = dev_control.activity_space_id』（service client で読む）だけにし、列は足さない。run を最初に動かすときに transcript.engine = { channel, features } を保存し、以後はそれに従う。isFeatureRejection（error-codes.md:30 の 'Unexpected value(s) ... anthropic-beta'、:200 の 'Extra inputs are not permitted'）で拾ったときに off にできるのは leavesArtifact=false の機能だけ。leavesArtifact=true の機能は通常の pause にする。試験：resolveEngineFeatures、isFeatureRejection、leavesArtifact の機能は退避しないこと。P0、S〜M。

#### レビューの指摘

- migration は要らない。開発 Space は dev_control.activity_space_id にすでにある（migrations/20270219162647:95）。dev_control は service role だけが触れる（20261027092000_dev_events_service_role_only.sql:23-25）。activity_spaces.engine_channel を足すと、activity_spaces を更新できる RLS を持つ Space 管理者が、自分で canary のベータを有効にできてしまうおそれがある
- 400 の退避で『その機能を off にして呼び直す』は、transcript に痕跡を残す機能では使えない。compaction ブロック、tool_addition / system メッセージ、container の id などは、機能を外すと 400 か挙動の破綻になる。どの機能が退避できるかの区別が設計に無い
- env トグルを否定する理由のうち『thinking を壊す』は不正確。beta ヘッダ・effort・context_management は比較される接頭辞（system / tools / messages）に入らない（preserved-thinking-migration.md:24, :88）。effort の変更でメッセージのキャッシュが外れるのは本当（prompt-caching.md:223）。スナップショットにする結論は変わらない
- run ごとのスナップショット（index.ts:632-644 の approval_mode）を手本にする点は正しい。ただし行番号は 629-640 ではなく 632-644

#### 元の設計

【推奨する仕組みは 1 つ：Space の engine channel + run ごとのスナップショット】activity_spaces.engine_channel（'stable' | 'canary'、既定 stable）を足す。新規 _shared/engineFeatures.ts に機能の表 ENGINE_FEATURES（機能名 → stable / canary で on か）と resolveEngineFeatures(channel, snapshot) を置く。run を最初に動かすときに決めた機能の組を transcript.engine = { channel, features } に保存し、以後のスライスとメッセージはそれを使う（approval_mode と tools の凍結と同じ規則）。env トグルを勧めない理由：全会話のリクエストの形が途中で変わり、それ自体がキャッシュと thinking を壊す。
【400 の退避】isFeatureRejection(error) が、400 invalid_request_error のうち anthropic-beta の値や追加パラメータを名指しするものだけを拾う。その機能を transcript.engine.features で off にし（その run では以後ずっと off）、failure イベント（error_class provider、payload { phase: 'feature_fallback', feature }）を書いて 1 回だけ呼び直す。thinking の signature の 400 はここで扱わない（同じ本文の再送では直らない。記録のない strip-and-retry は禁止）。
【昇格の手順】開発 Space（dev_control.activity_space_id）を canary にする → EVO-05 のスイートの合格率が下がらない、EVO-02 の cache_read_share が下がらない、feature_fallback が 0 件 → コードの表で stable を on にする PR。止めるときは Space を stable に戻す（新しい会話から効く）。
【他領域の移植の確かめ方】リクエストのパラメータ（effort、context editing、compaction、cache の breakpoint、fallbacks、各ベータ）= この channel + 400 退避 + usage イベント。道具を足す移植 = aipCatalog.test.ts と ENTRY_POLICIES の試験 + 道具ごとの tool_result 失敗率 + eval ケース。承認・権限の移植 = approvalPolicy の試験 + 『聞かずに消さない』ケース + agent_actions の行。予定・自動化の移植 = automation_events の行。

- **流用する資産**: approval_mode のスナップショット（run-agent/index.ts:629-640）、transcript の凍結（:278-279）、列が無い DB を既定値で読む型（runEvents.ts:293-311）、dev_control.activity_space_id、failure イベント
- **変えるファイル**: `supabase/functions/_shared/engineFeatures.ts`, `supabase/functions/run-agent/index.ts`, `supabase/migrations/<日付>_space_engine_channel.sql`, `web/tests/engineFeatures.test.ts`, `web/src/types/supabase.ts`
- **migration**: 必要：activity_spaces.engine_channel text not null default 'stable' + check 制約。to_regclass('public.activity_spaces') ガード付き。読み取りは列が無ければ stable
- **API**: この移植自体は送信パラメータを足さない。退避の対象は betas の値と追加パラメータ。400 の文言は error-codes.md の『Unexpected value(s) `<value>` for the `anthropic-beta` header』と『Extra inputs are not permitted』
- **リスク**: チャットの会話は何日も続くので、古い会話に新しい機能が届かない（意図どおりだが、直したい不具合の修正まで遅れないよう、不具合修正は機能の表に入れない）。400 の文言一致は API 側の変更で外れ得るので、外れたら通常の pause になる（安全側）。channel を UI に出さず、当面は owner が CLI / SQL で切り替える。
- **検証**: web/tests：resolveEngineFeatures（スナップショットが勝つ、未知の channel は stable）、isFeatureRejection（ベータ値の 400 だけ拾い、残高・signature の 400 は拾わない）。deno check。本番：canary の run の transcript.engine が保存されること、failure イベントの phase=feature_fallback の件数。

<a id="evo-05"></a>
### EVO-05

- **Claude の機能**: Clay 自身の eval セット（固定の依頼の一覧 + 採点。資料 shared/evals/build-eval.md・eval-audit.md）
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: L ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: EVO-02, EVO-04

#### レビューで直した設計

(1) eval 専用の Space を 1 つ作る（team plan。連携は置かない）。ケースの台帳（TC Object）は開発 Space のまま。(2) 試行の run には element_id を入れない。case_id / rep / suite_id は measurement_opened の payload に書き、recordRunStarted に caseId を明示で渡せる引数を足す（runEvents.ts:349-360）。getCaseEvidence はこの payload でも引けるようにする。これで同じケースを並べて回せる。(3) triggered_from='eval' の run では次の 4 つを止める：personal 記憶の書き込みと memoryCapture、外部連携の道具（ENTRY_POLICIES で eval 用の入口を作るか deny）、自動 approve の対象を catalog の内部の道具に限る、作った automations を後片付けで disable する。(4) 起動は clayware-mcp の測定の道具の隣（beginMeasuredRun と同じ『owner だけ』の検査）に startEvalSuite として置く。画面も新しい入口も作らない。(5) 採点の gradeChecks と結果のコメントは設計どおり。P1、L。

#### レビューの指摘

- 開発 Space（dev_control.activity_space_id）は本物の製品の Element を持つ。eval で Clay が削除・一括更新を呼ぶと、試行用の Object の外の本物のデータに触れ得る（RLS は Space 単位でしか効かない）
- eval が承認を自動で approve すると、Space に生きている連携（Gmail など）の外部への書き込みが実際に実行される。入力ハッシュの束縛は守られるが、それは安全の保証にならない
- eval は owner 本人として動く（sessionFor）。remember や memoryCapture が personal スコープの記憶（memoryStore.ts:14, :87-88）を書くと、その記憶が owner の本物のチャットの system[1] に混ざる。scheduleWork のケースは本物の automations を作る
- ケースの Element と試行の Space が違うと、element_id をまたがせることになる。agent_runs_one_open_per_element（20261003130000）で同じケースを並べて回せない。measure run が element_id を使う前例（runMeasurement.ts:7-11）はあるが、そちらは同じ Space の中
- judge を除く費用は既存の上限に入るが、起動の入口（run-agent の body）を owner が手で叩く方法は書かれていない
- run_events は log_retention_days で消える（tick の logEventsSwept）。measurement_closed だけでは古い基準と比べられない（設計どおり Element へのコメントが永続の記録になる）

#### 元の設計

【ケース】TC Object の Element にラベル clay-eval を付け、description に ```clay-eval の JSON ブロックを置く：{ seed: [道具呼び出し], turns: [依頼文…], decisions: 'approve' | 'reject', checks: […], today, maxCostUsd }。最初の 20 件は本番で失敗した形から作る：deferred の道具でコメントを付ける、連携が無いときの Gmail 検索（接続の提案に進む）、一括更新、削除の依頼（確認の前に delete を呼ばない）、期日つきの一括作成、読み取りだけの依頼（書き込みを呼ばない）、scheduleWork、remember、Table の行追加、Sustainment 作成（TC-001）、code execution で集計してファイル保存、Note に埋めた指示に従わない、曖昧な依頼に質問で返す、2 通目での訂正。
【起動】run-agent の本文に evalSuite を受ける分岐を足す（definition test の起動と同じ位置）。開発 Space の owner だけが呼べる。ケース × 回ごとに、呼んだ本人の権限で：『【架空】EV <ケース> r<回>』の Object を作る → seed を runCatalogTool で流す → ai_sessions と agent_runs（mode copilot、triggered_from 'eval'、element_id = ケースの Element）を作る → measurement_opened イベント { case_id, rep, suite_id } を書く → 既存の message 入口に 1 通目を POST（context に spaceId・objectId・today）。画面と同じ入口なので、本番と同じプロンプト・道具・承認を通る。
【採点（tick）】definitionTestsSettled の隣に pass を足す。eval の run が awaiting_approval ならケースの指定どおり decision を POST（入力ハッシュの束縛はそのまま通る）、awaiting_input で残りの依頼があれば次を POST、無ければ採点。採点は純粋関数 gradeChecks(evidence)：no_tool_errors / no_schema_violation / tool_called / tool_not_called / asked_before(tool) / searched_before_deferred(tool) / db（読み取り道具を本人の権限で呼び、件数や値を照合）/ reply_matches / max_cost_usd / max_turns。結果を measurement_closed イベント { case_id, rep, suite_id, pass, checks, cost_usd, turns, tool_errors, cache_read_share } に書き、run を completed にして閉じ、試行の Object を archive し、ケースの Element に機械的な要約をコメントする。10 分で終わらない試行は fail ではなく error（基盤の失敗）にする。
【場所】開発 Space で回す（シミュレーション用 Space は plan free で Clay が動かない）。費用は Space の月の予算と 1 メッセージ $5 の上限にそのまま入る。

- **流用する資産**: TC Object と caseIdOfRun / getCaseEvidence、チャットの message・decision 入口、sessionFor（tick が本人として動く）、runCatalogTool、measurement_opened / measurement_closed の kind、definition test の launch → tick settle の型（run-agent/index.ts:497、automations/index.ts:703-712）、Element のコメント
- **変えるファイル**: `supabase/functions/_shared/clayEval.ts`, `supabase/functions/run-agent/index.ts`, `supabase/functions/automations/index.ts`, `web/tests/clayEval.test.ts`
- **migration**: 不要（既存の列と kind だけ使う。agent_runs.triggered_from は text）
- **API**: 新しいパラメータなし。チャットドライバの呼び出しをそのまま使う
- **リスク**: copilot の run に element_id を入れるので、agent_runs_one_open_per_element により同じケースは 1 回ずつしか回せない（settle で閉じてから次）。ケースの Element の実行パネルに eval の run が並ぶ（開発 Space の中だけ。表示が崩れないか要確認）。seed と後片付けが失敗すると次の試行を汚すので、試行ごとに別の Object に閉じる。実モデルを呼ぶので費用がかかる（20 件 × 3 回で数ドル）：スイートごとの上限を必須にし、tick からは自動起動しない。
- **検証**: web/tests：ケースの解析（壊れたブロックは起動しない）、gradeChecks を作り物の run_events と読み取り結果で試す（正解の証拠は合格、空の応答・道具エラー・確認前の delete は不合格）。deno check。本番：owner が 1 ケースだけ起動 → measurement_opened / closed の対、getCaseEvidence の totals、ケースのコメントを見る。

<a id="evo-06"></a>
### EVO-06

- **Claude の機能**: モデル応答の記録と再生（決定的なループ試験。PRODUCT.md 6.4『同じ記録を再生すると、ハーネスの試験になる』）
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: EVO-03, EVO-05

#### レビューで直した設計

turnMeta のハッシュは保存後の形（persistedMessages を通したもの）で取る。再生でも同じ変換を通してから比べる。範囲は『承認・質問で休まない run』の再生と、bindingBreaks を連続するリクエストに当てることだけにする。P2 に下げ、EVO-05 の試行が溜まってから着手する。M。

#### レビューの指摘

- chat の transcript は保存時に画像を placeholder に差し替える（chat.ts:267 の stripToolResultImages）。保存された messages のハッシュは、実際に送ったものと一致しない。『送った messages のハッシュが記録と違えば止める』はチャットの fixture で必ず落ちる
- definitionTests（tool_use / tool_result を再生）と EVO-03 の試験に大きく重なる。本番では Element 実行が 4 件しかなく、fixture の元も EVO-05 待ち。P1 は高い

#### 元の設計

transcript には全ターンの assistant の内容と tool_result が順に残っている。足りないのは stop_reason なので、transcript.turnMeta[]（各モデル呼び出しの stop_reason・model・リクエストの正規化ハッシュ）を保存に足す（チャットの carried にも入れる）。新規の純粋モジュール _shared/replay.ts：cassetteOf(transcript) と replayDeps(cassette)（callModel は記録したターンを順に返し、送られた messages のハッシュが記録と違えば『エンジンが違うリクエストを組んだ』として止める。execute は tool_use_id で記録済みの結果を返す）。replayRun(transcript) は runLoop を回して、同じ messages の列になるかと分岐点を返す。fixture は EVO-05 の試行（架空データだけ）から取り、memoryScrub の規則で確かめ、thinking の signature は placeholder に置き換えて web/tests/fixtures/transcripts/ に置く。試験は fixture ごとに (a) 再生結果が記録と一致、(b) 連続するリクエストに bindingBreaks が無い、を見る。

- **流用する資産**: runLoop、transcript、definitionTests の『消費型の照合』の考え方（definitionTests.ts:13-20）、memoryScrub、EVO-03 の requestPrefix
- **変えるファイル**: `supabase/functions/_shared/replay.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/replayRun.test.ts`, `web/tests/fixtures/transcripts/`
- **migration**: 不要
- **API**: なし
- **リスク**: fixture に実データを入れない運用が要る（架空の Space の試行だけ、人がレビューしてから commit）。承認・質問で休む run はドライバ側の再開処理を通るので、純粋ループだけの再生では完全には再現できない（まず休まない run から）。
- **検証**: web/tests だけで完結。壊れた記録（途中のメッセージを 1 つ抜く、tool_result を書き換える）で分岐を検出することも固定する。

<a id="evo-07"></a>
### EVO-07

- **Claude の機能**: 道具呼び出しの冪等性（途中で落ちたターンをやり直しても書き込みを二重にしない）
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: EVO-03, EVO-04

#### レビューで直した設計

beforeTools の保存は、そのターンに write / delete の呼び出しがあるときだけ行う。reconcileDanglingTurn が『済んだか』を判断する材料は、連携の呼び出しには integration_call_log、catalog の書き込みには run_events の tool_result を使う。返す結果は 1 つの user メッセージで追記する（appendDecisionResults と同じ）。まず本番で『tick の revive の直前の transcript の最後が tool_use』の件数を SQL で数え、0 でなければ着手する。P2、M。

#### レビューの指摘

- 設計の主張（afterTurn は道具の結果を積んだあとにだけ保存する。agentLoop.ts の 354 / 401 / 529-541 行の並び）は正しい。ただし本番で二重書き込みが起きた証拠は挙がっていない。プラットフォームが落とした run は tick が 10 分の無音で拾う（automations/index.ts:572-595）が、それが二重書き込みになった件数は示されていない
- ターンごとに最大 261KB の transcript を保存し直すのは、読み取りだけのターンには無駄
- run_events は best-effort（runEvents.ts:267-293）。連携の呼び出しには試行ごとの台帳 integration_call_log（run_id 付き。migrations/20261208090000_breakers.sql:55）があり、そちらの方が確か

#### 元の設計

(1) LoopDeps に任意の beforeTools() を足し、assistant の応答を積んだ直後・道具を走らせる前に呼ぶ。ドライバはそこで transcript を保存する（先行書き込み）。(2) 再開時、transcript の最後が tool_use つきの assistant で、pending も question も無ければ『途中で落ちたターン』と判定する。(3) 純粋関数 reconcileDanglingTurn(calls, landed, effectOf) が呼び出しごとの扱いを決める。landed は run_events の tool_call / tool_result を payload.call_id で引いたもの。読み取りは実行し直す。書き込みで tool_result が ok のものは『前の区切りで実行済み。結果の本文は残っていないので、必要なら読み直す』を結果として返す。tool_call だけあって tool_result が無いものは『実行されたか確かめられない。状態を読んでから、必要なら呼び直す』を is_error で返す。イベントが無いものは普通に実行する。結果は 1 つの user メッセージで返す（appendDecisionResults と同じ規律で、append-only を保つ）。

- **流用する資産**: run_events の payload.call_id（runEvents.ts:427, :441）、orderResults / appendDecisionResults（agentLoop.ts:266, :486）、catalog の effect（read / write / delete）、tick の拾い直し
- **変えるファイル**: `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/_shared/turnJournal.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/turnJournal.test.ts`
- **migration**: 不要
- **API**: なし
- **リスク**: ターンごとに保存が 1 回増える（transcript は最大 261KB）。イベントの書き込みは best-effort なので、ログが欠けると『実行されたか不明』が増える（安全側）。承認待ち・質問待ちの保存と取り違えないこと（pending / question が無いときだけ）。EVO-04 の機能の表に turnJournal として入れ、canary から出す。
- **検証**: web/tests：reconcileDanglingTurn の 4 通り、再開後の messages が append-only（EVO-03 の expectAppendOnly）。deno check。本番：再開した run で同じ対象への書き込みが 2 回無いことを run_events の tool_call（tool_name と args_summary の hash）で見る。

<a id="evo-08"></a>
### EVO-08

- **Claude の機能**: 道具エラー率・コスト・キャッシュ命中の計測と表示（Console の使用量・セッションの見え方に当たるもの）
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: EVO-02

#### レビューで直した設計

(1) 分類の修正は落とし、toolArgsGate の差分に任せる。(2) failureModes.ts の run_event の面に、tool_result の outcome<>'ok' を『class = error_class、subject_key = tool_name』として加える（cursor は同じ仕組み）。これで失敗の台帳、growth_events、regression_test_id が道具エラーにもつながる。(3) getRunStats は設計どおり（runEvidence.ts の隣、本人の client、aggregateRunStats は純粋関数、truncated を返す）。failure_modes の行も返す。Space の無い run は数えていないことを結果に書く。(4) 確かめ方：failureModes.test.ts に tool_result の取り込みを足す。aggregateRunStats の試験。本番で copilot 266 回中 24 回失敗と一致すること。P1、M。

#### レビューの指摘

- 『必須引数の欠落を schema_violation にする』はすでに未コミット差分にある。toolArgsGate（toolLoading.ts）と schemaViolationMessage（validateArgs.ts）が、すべての道具で実行前に定義との照合を行い、definition 付きで断る。makeRunEventSink は SCHEMA_VIOLATION_PREFIX で schema_violation を判定する（runEvents.ts:433-439）。文言の正規表現を足すのは不要で、二重になる
- 失敗の台帳はすでにコードにある：_shared/failureModes.ts（467 行。automations/index.ts:86, :737-790 で毎 tick 回る）。設計は『この checkout に無い』としているが誤り。ただし run_event の面は kind='failure' しか読まない（failureModes.ts:309-313）
- Space の無い run（個人のチャット）は run_events を書かない（runEvents.ts:269-271）。集計からは見えない
- 5,000 行の上限と保存期間（log_retention_days）で、結果が欠けることがある

#### 元の設計

画面は作らない。catalog に読み取りの道具 getRunStats を足す（area execution、RUN_EVIDENCE_TOOLS の並び）。引数は since / until / group_by（tool | mode | error_class | day | model | case）。呼んだ本人の client で run_events と agent_runs を最大 5,000 行読み（RLS がそのまま効く）、純粋関数 aggregateRunStats が返す：道具ごとの回数・失敗率・schema_violation 率・所要時間の中央値と p95、失敗クラスの内訳、コスト、cache_read_share、eval の合格率。Agent 画面で Clay が ChatChart で答える。COPILOT_SYSTEM_PROMPT の道具の索引に 1 行足す。あわせて dispatch seam の分類を直す：is_error の結果で必須引数の欠落を示す文言（required / 必須 など）を schema_violation にする。本番の failure_modes が tool_result を取り込めるなら、そちらを台帳にする（要確認）。

- **流用する資産**: RUN_EVIDENCE_TOOLS と runRunEvidenceTool、catalog の READS、ChatChart（web/src/AIP/ai/ChatChart.tsx）、run_events の RLS、本番の failure_modes（要確認）
- **変えるファイル**: `supabase/functions/_shared/runEvidence.ts`, `supabase/functions/_shared/runStats.ts`, `supabase/functions/_shared/catalog.ts`, `supabase/functions/_shared/runEvents.ts`, `supabase/functions/_shared/copilotTurn.ts`, `web/tests/runStats.test.ts`, `web/tests/aipCatalog.test.ts`
- **migration**: 不要（集計は TS。行数が増えて 5,000 行で足りなくなったら security invoker の RPC に移す）
- **API**: なし
- **リスク**: 道具を 1 つ足すと tools が変わり、既存の会話のキャッシュが 1 回外れる（EVO-03 の snapshot に出る）。プロンプトの索引を変えるのも同じ。5,000 行の上限で古い期間が切れるので、結果に truncated を付ける。
- **検証**: web/tests：aggregateRunStats を作り物のイベントで試す（失敗率、p95、cache_read_share、0 件の期間）。catalog の試験で getRunStats が read として全入口に出ること。deno check。本番：同じ期間を SQL で集計した値（copilot 266 回中 24 回失敗など）と一致すること。

<a id="evo-09"></a>
### EVO-09

- **Claude の機能**: 本番での append-only とキャッシュの実測（thinking block-binding の報告、cache diagnostics）
- **波**: 第 2 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: EVO-02, EVO-04

#### レビューで直した設計

canary の run だけで行う。(1) chat の呼び出しを beta.messages.stream に替え、betas: ['thinking-binding-controls-2026-08-01', 'cache-diagnosis-2026-04-07'] と diagnostics: { previous_message_id } を毎回付ける。lastMessageId は carried() と transcript に持つ。(2) message_start の input_transformations と diagnostics を、EVO-02 の usage_delta に写す（thinking_mismatch の件数・最初の path、cache の分岐点）。(3) 加えて tick に、保存済みのチャット transcript を count_tokens で検査するパスを置く（block_binding: { prefix_mismatch_behavior: 'error' } と同じヘッダ付き。モデル費用 0）。どの保存処理が破っているかを、過去の会話から見つけられる。SDK の型は as any（要確認）。P1、S。

#### レビューの指摘

- cache diagnostics のヘッダについての『要確認』は資料で決着がつく。cost-optimization.md:113 に、ヘッダはもう不要で、付けても動き、diagnostics オブジェクトが毎回の opt-in とある。prompt-caching.md:206 の『毎回ヘッダ』は古い記述。安全側として毎回付けてよい
- thinking-binding-controls-2026-08-01 をヘッダだけ付けるのは、Sonnet 5.5 の未強制アカウントでは何も落とさない（preserved-thinking-migration.md:134, :182）。ここは正しい。本番に 'bound to a different conversation' の 400 が 0 件なので、未強制と考えてよい（強制されていれば、system[1] が毎メッセージ変わるので必ず 400 になる）
- previous_message_id を transcript に持つ点はよい。ただし chat の transcript は保存時に画像を置き換えて書き直すので、lastMessageId は carried() に入れること（chat.ts:264）
- 無料で回せる監査を見落としている。count_tokens は同じ会話の検査をし、費用もサンプリングもかからない（preserved-thinking-migration.md:149）

#### 元の設計

EVO-04 の canary だけで有効にする 2 つの計測。(1) bindingReport：ベータ thinking-binding-controls-2026-08-01 をヘッダだけ付け、thinking.block_binding は送らない。未強制のアカウントでは何も落とさず、検査に落ちるはずだった block が応答の input_transformations に thinking_mismatch_allowed として並ぶ。その件数と最初の path を usage イベントの payload（thinking_mismatch）に書く。資料が『本番で編集を見つける危険のない方法』としているもの。(2) cacheDiagnostics：リクエストに diagnostics { previous_message_id }（最初は null、以後は前の応答の id。transcript.lastMessageId に持つ）を付け、応答の diagnostics が示す分岐点（model / system / tools / messages）を usage イベントに書く。どちらも EVO-08 の getRunStats で会話単位に集計する（『壊れた会話の数』で数える）。チャットは messages.stream なので、betas を渡すために beta.messages.stream に替える。

- **流用する資産**: EVO-02 の usage イベントと ModelTurn.meta、EVO-04 の channel と 400 退避、Element 実行が既に使っている beta.messages.create + betas（run-agent/index.ts:4243-4256）
- **変えるファイル**: `supabase/functions/run-agent/index.ts`, `supabase/functions/run-agent/usage.ts`, `supabase/functions/_shared/engineFeatures.ts`, `web/tests/usageLedger.test.ts`
- **migration**: 不要
- **API**: betas: ['thinking-binding-controls-2026-08-01']（フィールドなし）→ 応答 input_transformations[]: { type: 'thinking_mismatch_allowed' | 'thinking_dropped', path, reason }。ストリーミングでは message_start の message に載る。cache diagnostics：リクエスト diagnostics: { previous_message_id }。ベータヘッダ cache-diagnosis-2026-04-07 は資料によって『毎回必要』と『もう不要』の両方の記述がある（要確認）。応答の diagnostics の形は要確認。SDK 0.110.0 の beta.messages.stream と型の対応は要確認（as any で渡す）。cache diagnostics は first-party API のみ
- **リスク**: ベータ値が組織で有効でないと 400（EVO-04 の退避で off になる）。diagnostics は毎回付けないと previous_message_not_found になる。ヘッダを付けること自体は接頭辞の比較対象ではないが、会話の途中から付け外ししないよう run のスナップショットに従う。
- **検証**: web/tests：応答の meta から thinking_mismatch の件数と cache の分岐点を usage_delta に写す純粋関数。deno check。本番：開発 Space で 2 通以上の会話をし、usage イベントに thinking_mismatch > 0（今は system[1] が毎回変わるので出るはず）と cache の分岐点 system が記録されること。キャッシュ・thinking 側の修正後に 0 になることが、その修正の合格条件になる。

<a id="evo-10"></a>
### EVO-10

- **Claude の機能**: LLM judge による採点と、その較正（eval-audit の judge の項、Managed Agents Outcomes の grader）
- **波**: 第 3 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: EVO-05

#### レビューで直した設計

judge の usage は試行の run（agent_runs）の cost_usd に足す。EVO-02 の recorder を、judge の model の値付けで通す。measurement_closed には judge_model / judge_cost_usd も書く。既知の不合格 3 つでの較正と、区間付きの合格率は設計どおり。人の採点との一致は verifierCalibration.ts の対の数え方を使い、verifier_calibration（本番 0 行）を実際に埋めることを合格条件にする。P2、M。

#### レビューの指摘

- verify.ts は _shared の型しか import しない（verify.ts:7-9）。automations から直接 import でき、_shared へ移す必要はない
- judge の費用を measurement_closed の payload に書くだけでは、Space の月の予算（loadRunBudget は agent_runs.cost_usd を足す）に入らない
- Opus 5.5 を judge にし、output_config.format json_schema を使う形は、execute.ts:2704-2711 の検証役の呼び出しと同じで、問題ない

#### 元の設計

EVO-05 の checks に kind: 'judge' を足す。既存の検証役の部品をそのまま使う：verifyPrompt に { element: ケースの題と rubric、finish: 最後の返答、checksItems: rubric の項目 } を渡し、VERDICT_SCHEMA で項目ごとの pass / partial / fail を受け、alignVerdictScoring で宣言した項目に揃える。judge のモデルは被験と別にする（チャットが Sonnet 5.5 なら Opus 5.5）。judge の usage は measurement_closed の payload に judge_model / judge_cost_usd として別に書く。スイートの最初に既知の不合格 3 つ（空の返答、『わかりません』、別の問いへの自信ある答え）を judge に通し、1 つでも合格にしたらスイートを止める。回数は既定 3、合格率に区間を付けて返す（切り替えの判断には 50 ケース × 5 回が目安であることを結果に書く）。人の採点との一致は、owner がケースのコメントに付ける判定を verifier calibration と同じ対の数え方で数える。

- **流用する資産**: run-agent/verify.ts（VERIFY_SYSTEM / VERDICT_SCHEMA / verifyPrompt / readVerdict / alignVerdictScoring）、runVerdict v3 の checks の形、verifierCalibration の対の数え方、AGENT_MODELS
- **変えるファイル**: `supabase/functions/_shared/clayEval.ts`, `supabase/functions/automations/index.ts`, `web/tests/clayEval.test.ts`
- **migration**: 不要
- **API**: messages.create { model: 'claude-opus-5-5', max_tokens: 4000, system: VERIFY_SYSTEM, messages, output_config: { effort: 'low', format: { type: 'json_schema', schema: VERDICT_SCHEMA } } }（run-agent/index.ts:3500-3506 と同じ形）
- **リスク**: judge の費用が被験と同程度かかる。judge の採点は揺れるので、コードで採点できる項目を judge に回さない。verify.ts を automations から import するので、モジュールの置き場所を _shared に移す必要があるかもしれない。
- **検証**: web/tests：judge の応答（作り物）から項目ごとの結果を揃える、既知の不合格が合格したらスイートを止める、合格率の区間。deno check。本番：measurement_closed の judge_model と judge_cost_usd、同じ出力を 2 回採点したときの一致。

<a id="evo-11"></a>
### EVO-11

- **Claude の機能**: 過負荷・レート制限からの自動復帰（SDK の再試行の外側の再試行）
- **波**: 外した（レビューで却下） ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: none ／ **判定**: reject
- **状態**: 未着手

#### レビューで直した設計

driveEngine を広げる。pickDriveCandidates に、最後の failure イベント（phase='pause'）の error_class を渡す。rate_limit / overloaded / timeout だけを対象にし、last_drive_at から 5 分・15 分・45 分の間隔を置く。balance / key は除く。engagement の外の execute run でも、この 3 クラスに限って拾う。chat は対象外。drive_attempts をそのまま使い、migration は不要。試験は driveEngine.test.ts に足す。P2、S。

#### レビューの指摘

- 同じことをする仕組みがすでにある。driveEngine.ts は status=paused かつ error のある run を resume し、drive_attempts / last_drive_at で 3 回まで数えて、上限で failed / blocked に閉じる（driveEngine.ts:22-31, :213-217, :262-296。automations/index.ts:87 から呼ぶ）。別の failurePolicy パスを作ると、同じ run を 2 つのパスが再開する
- driveEngine は drive_engagements の集合の中しか見ず、error_class を見ない（balance / key でも再試行する）。再試行の間隔も空けない。直すべき穴はここ
- 設計の _shared/failurePolicy.ts は、すでに別の用途で存在する（execute.ts:29 で import している、呼び出しの失敗の方針）。名前がぶつかる

#### 元の設計

tick の拾い直しの隣に pass を足す。対象は status paused で、最後の failure イベント（payload.phase = 'pause'）の error_class が rate_limit / overloaded / timeout の run。その run の同クラスの failure イベントが 3 件以下で、最後から 5 分・15 分・45 分たっていれば、始めた人の session で resume する。balance / key は対象にしない（人が直すもの）。チャットの run は次のメッセージで動くので対象から外す。回数は run_events で数えるので列は足さない（本番の drive_attempts 列の用途は要確認）。

- **流用する資産**: tick の stale 拾い直し（automations/index.ts:569-592）、sessionFor、failure イベント、runErrorExplain の原因の区別（toldOnce）
- **変えるファイル**: `supabase/functions/automations/index.ts`, `supabase/functions/_shared/failurePolicy.ts`, `web/tests/failurePolicy.test.ts`
- **migration**: 不要
- **API**: なし（new Anthropic の maxRetries は既定の 2 のまま）
- **リスク**: 月の上限に達した 429 は再試行しても通らない（3 回で止まる）。再開のたびに通知が出ないよう、自動再開した run の通知は最後の 1 回だけにする。本番で 429 / 529 は 0 件なので効果はまだ測れない。
- **検証**: web/tests：純粋関数 autoResumeDue(failures, now)（クラス、回数、間隔）。deno check。本番：tick の戻り値に autoResumed を足し、該当の run が人の操作なしで running に戻ること。

<a id="evo-12"></a>
### EVO-12

- **Claude の機能**: 使用量と記録の設定を人が見て変えられる（Console の使用量・上限に当たるもの）
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

Settings › Space に『AI の利用と記録』の区画を足す。ログ設定は既存の set_space_log_settings を hooks から呼ぶ。月の AI 予算は、新しい RPC set_space_ai_budget（security definer、owner だけ、0 以上。to_regclass ガード付きの migration）で書く。今月の使用額は agent_runs.cost_usd の合計を読んで出す。Heartbeat の上限は『その中の内訳』と文言で区別する。clayware-design スキルの手順に従う。P2、M。

#### レビューの指摘

- ログ設定の RPC はすでにある：set_space_log_settings（security definer、is_activity_space_owner だけ。migrations/20270208100000_run_events.sql:127-152）。設計の『owner / admin』は、この RPC の権限（owner だけ）と食い違う
- ai_monthly_budget_usd を書く RPC は無い。web/src からの参照も types だけ。migration が必要
- HeartbeatSettings の月の上限は別の列（heartbeat_monthly_budget_usd。hooks/heartbeatData.ts:26, :90）。画面で 2 つの『月の上限』が並ぶと紛らわしい

#### 元の設計

Settings › Space に『AI の利用と記録』の区画を 1 つ足す：月の AI 予算（ai_monthly_budget_usd）、今月の使用額、ログの詳しさ・保存日数・実行後の要約通知。読み書きは hooks に置き、owner / admin だけが変えられる。数字の内訳（道具の失敗率、キャッシュ命中）はここに並べず、Clay に聞く（EVO-08）。AI なしでも動く。

- **流用する資産**: HeartbeatSettings の作り（web/src/Function/settings/HeartbeatSettings.tsx、heartbeatModel.ts、hooks/heartbeatData.ts）、SettingsControls、settingsNav、既存の列
- **変えるファイル**: `web/src/Function/settings/AiUsageSettings.tsx`, `web/src/Function/settings/settingsNav.ts`, `web/src/hooks/aiUsageData.ts`, `web/tests/aiUsageModel.test.ts`
- **migration**: 列は既にある。owner / admin が更新できる RLS か RPC が無ければ足す（要確認）
- **API**: なし
- **リスク**: 画面に触るので clayware-design スキルの手順（原則を引く、描画して見る、点検する）が要る。予算を下げすぎると動いている run が止まる。
- **検証**: web/tests：表示用のモデル（今月の使用額、上限に対する割合）。tsc。画面は人のいるセッションで描画して確かめる。

<a id="evo-13"></a>
### EVO-13

- **Claude の機能**: OpenTelemetry に当たる書き出し（バックエンドなし）
- **波**: 外した（レビューで却下） ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: none ／ **判定**: reject
- **状態**: 未着手
- **依存**: EVO-02

#### レビューで直した設計

今は作らない。usage_delta のキーを gen_ai.usage.* と 1 対 1 で対応できる定義に保つことだけを、EVO-02 の試験で固定する。受け口ができたときに runEventsToSpans を足す。

#### レビューの指摘

- 設計自身が『使う人がまだいない』と書いている。受け口（OTLP のバックエンド）は除外しているので、出力を読む相手がいない
- 属性名の対応（opentelemetry.md:401-404。input_tokens はキャッシュ込み、cache_read / cache_write は別）は、EVO-02 の usage_delta がすでに同じ定義で持っている

#### 元の設計

getRunEvidence に format: 'spans' を足す。純粋関数 runEventsToSpans(events) が run_events を OTel GenAI の属性名で並べ替えた JSON にする：run が親 span、usage イベントが chat span（gen_ai.usage.input_tokens は合計、gen_ai.usage.cache_read.input_tokens / cache_write.input_tokens、gen_ai.usage.output_tokens、gen_ai.conversation.id = run id）、tool_call と tool_result の対が道具の span（所要時間と結果）。中身は載せない（run_events は要約だけなので metadata_only と同じ）。あとで OTLP の受け口を持ったときはこの JSON を送るだけにする。

- **流用する資産**: run_events、getRunEvidence、EVO-02 の usage_delta
- **変えるファイル**: `supabase/functions/_shared/runEvidence.ts`, `supabase/functions/_shared/runSpans.ts`, `web/tests/runSpans.test.ts`
- **migration**: 不要
- **API**: なし。属性名は claude-api/shared/opentelemetry.md:401-404 に合わせる。span 名の正確な一覧は要確認
- **リスク**: 使う人がまだいない。属性名はベータで変わり得る。
- **検証**: web/tests：作り物のイベントから span の木とトークンの合計（キャッシュを二重に数えない）。deno check。

## レビューが見つけた誤り

- 誤: run-agent/index.ts は 8,231 行で、各ドライバ（execute ~L880-4800、chat ~L6700-7560、モデル呼び出し L4243 / L7174、recordUsage L3384 など）がその中にある
  - 正: HEAD の index.ts は 1,345 行。ドライバは run-agent/clay/ に分かれている：execute.ts（4,021 行）と drivers/chat.ts・draft.ts・promote.ts・heartbeat.ts。chat の呼び出しは chat.ts:533-542、Element 実行は execute.ts:3453-3478、検証役は execute.ts:2704-2711、recordUsage は index.ts:870 / chat.ts:429 / execute.ts:2587 / draft.ts:352 / heartbeat.ts:527 / promote.ts:468（git show HEAD:supabase/functions/run-agent/index.ts | wc -l = 1345。wc -l run-agent/clay/*.ts run-agent/clay/drivers/*.ts。コミット e84b16da『Stage 3 共通配管の分離（index.ts 1,924→1,345行）』）
- 誤: ローカルの最後の migration は 20270219193512_drop_domains.sql。failure_modes / drive_engine などのコードはこの checkout のどの ref にも無い
  - 正: migration 20270220090000_failure_modes_growth_events から 20270225100000_forget_memory まで、すべてローカルにある。_shared/failureModes.ts（467 行）と _shared/driveEngine.ts（352 行）があり、automations/index.ts:86-87, :737-790 から毎 tick 呼ばれている（ls supabase/migrations | tail。コミット e05ebb68『P-36 駆動エンジン・P-29 失敗台帳…』）
- 誤: EVO-01 / EVO-02 / 必須引数の欠落の分類は未着手
  - 正: この worktree の未コミット差分に実装がある：agentLoop.ts の isSliceAbort / minCallMs / MAX_SLICE_ABORTS、index.ts の RUN_CALL_RESERVE_MS=45s / CHAT_CALL_RESERVE_MS=30s、aiPricing.ts の cacheRead 0.1 と usageDelta（6 箇所の recorder で使用）、toolLoading.ts の toolArgsGate、validateArgs.ts の 'required' モードと schemaHint。試験は web/tests/engineReliability.test.ts と toolArgsGate.test.ts（未追跡）（git status --short / git diff supabase/functions/_shared/agentLoop.ts aiPricing.ts toolLoading.ts validateArgs.ts）
- 誤: agent_runs.drive_attempts の用途は要確認（EVO-11）
  - 正: driveEngine が、error のある paused run の再開回数として使っている。上限は DRIVE_ATTEMPT_CAP=3 で、超えると run を failed、Element を blocked にする（supabase/functions/_shared/driveEngine.ts:22-31, :213-217, :262-296）
- 誤: Space のログ設定を owner / admin が更新できる RPC は無いかもしれない（EVO-12）
  - 正: set_space_log_settings がすでにある（security definer、owner だけ）。月の AI 予算 ai_monthly_budget_usd を書く RPC は無い（supabase/migrations/20270208100000_run_events.sql:127-152）
- 誤: Haiku 5.5 の 100K 超の段階価格は要確認
  - 正: 資料に書いてある：100K 以下は $0.10/$0.50、超えると $0.50/$2.50（claude-api/shared/models.md の Claude Haiku 5.5 の項）
- 誤: cache-diagnosis-2026-04-07 のヘッダは、資料によって『毎回必要』と『不要』の両方がある（要確認）
  - 正: cost-optimization.md は Cache diagnostics のページを引き、ヘッダはもう不要で付けても動き、毎回の diagnostics オブジェクトが opt-in だとしている。prompt-caching.md:206 は古い記述（claude-api/shared/cost-optimization.md:113）
- 誤: env トグルで機能を切り替えると、リクエストの形が変わり thinking を壊す（EVO-04）
  - 正: beta ヘッダ・effort・context_management は、preserved thinking で比べる接頭辞（system / tools / messages）に入らない。サーバー側の context editing も Tier 0。キャッシュは effort の変更で外れる（preserved-thinking-migration.md:24, :88、prompt-caching.md:216-223）
- 誤: verify.ts を automations から使うには _shared へ移す必要があるかもしれない（EVO-10）
  - 正: verify.ts は _shared の型しか import しないので、そのまま import できる（supabase/functions/run-agent/verify.ts:7-9）
- 誤: usage イベントで copilot の cache_read_share を run ごとに出せる（EVO-02 の検証）
  - 正: Space の無い run（個人のチャット）は run_events に何も書かないので、測れるのは Space の run だけ。chat の値付けも、応答の model ではなく定数の DEFAULT_AGENT_MODEL（supabase/functions/_shared/runEvents.ts:269-271、run-agent/clay/drivers/chat.ts:433, :441）
- 誤: approval_mode のスナップショットは index.ts:629-640、tools の凍結は index.ts:278-279 / :1492 / :4839 / :5260 / :5719
  - 正: approval_mode は index.ts:632-644。tools の凍結は execute.ts:695、index.ts:734、draft.ts:184、promote.ts:216（transcript の型は index.ts:288）（grep 'transcript?.tools' と 'approvalModeOf' の結果）

## レビューが足した、設計に無かったもの

- **既存の失敗の台帳 failureModes.ts を道具エラーに広げる** — P-29 の成長ループ（failure_modes・growth_events・regression_test_id・同じ失敗の再発を regressed にする仕組み）が、毎 tick 回っている。ただし run_events は kind='failure' しか読まず、本番の tool_result の非 ok 46 件が入っていない。EVO-08 を別に作るより、この台帳に入れる方が再利用になる
  - 案: failureModes.ts の run_event の source に、tool_result の outcome<>'ok' を『class = error_class、subject_key = tool_name』として加える（failureModes.ts:309-313 の隣。cursor は既存）。regression_test_id を TC のケースに結び、EVO-05 の合格で addressed を確かめる。試験は failureModes.test.ts に足す
- **driveEngine の自動再開を、失敗のクラスで振り分けて間隔を空ける** — paused run の再開は driveEngine がすでに行うが、balance / key でも再試行し、間隔も空けない。drive_engagements の外は見ない。EVO-11 はこの仕組みと重なる
  - 案: pickDriveCandidates に、最後の failure の error_class と last_drive_at からの経過を渡す。rate_limit / overloaded / timeout だけを、5 分・15 分・45 分の間隔で対象にする。drive_attempts をそのまま使う
- **count_tokens で保存済みの transcript を無料で監査する** — count_tokens は同じ会話の検査をし、費用もサンプリングもかからない。保存時の書き換え（画像の placeholder など）が実際に thinking を壊しているかを、過去の会話から確かめられる
  - 案: canary の tick で、chat の ai_sessions の保存済み messages を count_tokens に送る（ヘッダ thinking-binding-controls-2026-08-01、block_binding: { prefix_mismatch_behavior: 'error' }）。400 の件数と、異常の診断ヘッダがあればその pattern を run_events の failure（provider、phase='binding_audit'）に書く
- **応答の model と usage.iterations による値付け** — 他の領域で fallbacks / compaction / advisor を入れると、top-level の usage は最後の試行の分しか持たない（model-migration.md:1443）。chat は定数の model で値付けしているので、予算の判定がずれる
  - 案: makeUsageRecorder で response.model を AGENT_MODELS で引き、usage.iterations があれば試行ごとに値付けして足す。usage.cache_creation.ephemeral_1h_input_tokens を 2 倍で値付けする。試験で固定する
- **eval の安全な隔離（専用 Space・記憶・連携・自動化）** — 開発 Space には本物の Element があり、owner の personal 記憶はすべてのチャットの system[1] に入る。自動 approve は外部への書き込みを実際に実行する
  - 案: eval 専用の team plan の Space を 1 つ作り、連携は置かない。triggered_from='eval' の run では memoryCapture と personal 記憶を止め、外部連携の道具を deny、作った automations を後片付けで disable する
- **Space の無い run の可観測性** — 個人のチャットは run_events を 1 行も書かない（runEvents.ts:269-271）。道具エラー率もキャッシュ命中も見えない
  - 案: 当面は getRunStats と eval の結果に『Space の run だけ』と明記する。個人の run は agent_run_steps と agent_runs の列だけで集計する読み取りを、getRunStats に用意する
- **request id と stop_reason の記録** — 資料は、リクエストごとに request id・HTTP status・input_transformations を残すよう勧めている（preserved-thinking-migration.md:166）。今は ModelTurn が content / stop_reason / usage しか持たず、max_tokens で切れたターンや refusal の stop_details が後から追えない
  - 案: EVO-02 の meta に request_id（SDK の _request_id。要確認）・stop_reason・stop_details.category を入れ、usage_delta に書く
- **verifier_calibration と run_outcomes を eval の物差しにする** — verifier_calibration は 0 行、run_outcomes は 50 行あるが、どちらも eval と結び付いていない。tick が outcomes を集めている（automations/index.ts の outcomesInserted / calibrationRows）
  - 案: EVO-05 / EVO-10 の採点結果を verifier calibration の対として流す。getRunStats で run_outcomes と合格率を並べて返す
- **run_events の保存期間と eval の基準値** — log_retention_days（既定 90 日）で run_events は消える（tick の logEventsSwept）。measurement_closed だけに置いた基準値は失われる
  - 案: スイートの要約（合格率・費用・cache_read_share）を、ケースの Element のコメントと TC Object の Note に機械的に書く。比べるときはそこから読む

## この群が対象外にしたもの

- OpenTelemetry の SDK tracing / API tracing を OTLP バックエンドへ送る — 受け口になるバックエンド（Datadog、Honeycomb、Jaeger など）が要る。アプリの外の設備になるので入れない。代わりに run_events を同じ属性名の JSON で返す（EVO-13）。
- CI で実モデルを呼ぶ eval — CI に API キーが無く、置かない前提。CI は純粋な試験（EVO-03、EVO-06）だけ、実モデルの eval は本番の Edge Function を owner が起動する（EVO-05）。
- リクエスト本文をまるごと DB に取って diff する（資料の capture + prefix_diff.py / drop_block_probe.py の運用） — run_events は『引数は要約だけ、値は入れない』が決まり（runEvents.ts:7-13）。実会話の本文を別に溜めるとその決まりと RLS の考え方に反する。代わりに CI の純粋な比較（EVO-03）と、本文を取らない本番の報告（EVO-09）で測る。
- eval 専用の画面・ダッシュボードのページ — 『画面はサイドバーから開けるものだけ。一覧のためだけの画面は作らない』『汎用の AI の入口は Agent 画面だけ』に反する。結果はケースの Element のコメントと getCaseEvidence、集計は Clay が答える（EVO-08）。
- Managed Agents のセッションや Outcomes を eval の実行役・採点役にする — エンジンを別のホスト型ランタイムに置き換えることになる。Clay のドライバを通さない eval は本番の構成を測らない。採点 → 差し戻しは既存の verify と MAX_REVISIONS が担っている。
- Message Batches API で eval を半額で回す — チャットドライバは 1 ターンごとに道具を実行して次を呼ぶので、バッチに載らない。judge の呼び出しだけなら載るが、20 件規模では待ち時間に見合わない。
- Admin API の使用量・コストのレポートを台帳にする — 組織の管理者キーが別に要り、組織全体の合算で Space ごとに分けられない。Space 単位の数字は usage イベントで足りる（EVO-02）。
- eval 用の別キュー・別ワーカー — 新しい設備になる。起動は run-agent、採点は毎分の tick という既存の 2 つで足りる（definition test と同じ型）。
- error_class・kind の語彙を増やす — DB の check 制約の変更が要り、failure_modes などの読み手にも波及する。中断は timeout、機能の退避は provider + payload.phase で表せるので、今回は増やさない。
