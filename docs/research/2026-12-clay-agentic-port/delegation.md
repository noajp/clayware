# 委任・サブエージェント・自律（delegation）

[計画の概要](../2026-12-clay-agentic-port.md)に戻る。各項目は「レビューで直した設計」が正。元の設計は経緯と細部のために残す。

## 現状（設計時の調査）

- （表記）以下の $R は .claude/worktrees/minor-fixes-58b357 を指す。チャット（Clay）から Element の AI 実行を始める道具は無い。system prompt 自体が「Element の実行は別の入口で、この会話からは動けない」と書いている。
  - 根拠: $R/supabase/functions/_shared/copilotTurn.ts:38（入口の説明）、:268-269（道具は toolsFor("panel") + propose_connection + saveGeneratedFile + 連携だけ）。$R/supabase/functions/_shared/catalog.ts:96-99 と $R/supabase/functions/_shared/runEvidence.ts:28-56（run に触れる道具は listRuns / getRunEvidence / getCaseEvidence の読み取りだけ）。本番: チャットの成功ステップ createElements 7・addElementAssignee 11・addDependency 6・scheduleWork 3 に対し listRuns / getRunEvidence は 0 回。Clay は Element を作り AI を担当に付け依存まで張ったが、1 件も動かせていない。
- run を生む経路は 6 つで、どれも「agent_runs に queued で insert → run-agent に {runId} を POST」という同じ手順。チャットはこのどれにも入っていない。
  - 根拠: web の人のクリック: $R/web/src/AIP/ai/agentData.ts:171-216（startAgentRun）。依存の連鎖: $R/supabase/functions/run-agent/index.ts:7963-8129（advanceFrom）。計画の承認: 同 :7841-7940（decidePlan）。自動化: $R/supabase/functions/automations/index.ts:256-367（fire）。コーディングの反復: $R/supabase/functions/_shared/codingIteration.ts:492。定義テスト: index.ts:467-500。唯一の前例として、チャットの道具が別の run を始める例は start_promotion（index.ts:6897-6899）。
- Element run を人が今日動かすのを構造的に止めているものは無い。AI Worker の設定も担当付けも要らない（既定の「Clayware Agent」で動く）。本番で 0 件なのは、誰も開始を押していないから。
  - 根拠: startAgentRun → insert（RLS: triggered_by=本人・Element が見える・worker は任意。本番 pg_policy agent_runs_insert）→ serve: 開始者だけ（index.ts:521）→ claim queued→running（:613）→ プランの門 clayAllowed（:624、本番 7 Space 中 6 が team）→ execute: worker_id が無ければ担当の ai_agent、それも無ければ既定（:896-917、$R/supabase/functions/run-agent/agentConfig.ts:83）→ 鍵が無ければ refuse（:1006。チャットが同じ鍵で動いているので設定済み）。本番の mode=execute の 4 行は種データ（status 'succeeded' はエンジンが書かない値、triggered_by・model・transcript なし、agent_run_steps 0 行、run_events 0 行）。開始に失敗すれば cancelled 行に理由が残る（agentData.ts:207-212）が、その行も無い。入口は、カードの hover アイコン（$R/web/src/ActivitySpace/execution/element/board/ElementCard.tsx:375-378 → ExecutePlanDialog が計画 run を即開始）と Element の「…」メニュー / ⌘K（$R/web/src/ActivitySpace/execution/element/ElementDetailView.tsx:359-369, 669）だけ。
- 本番で連鎖 run が 0 件の理由は 3 つの 0 の掛け算。(1) auto の Portfolio が 0、(2) 完了まで行った Element run が 0、(3) 有効な自動化が 0。
  - 根拠: advanceFrom が呼ばれるのは finishRun で outcome=completed かつ elementDelegation==='auto' のとき（index.ts:7483-7484, 7611-7621）と、人が閉じたときの body.advance で auto のとき（:442-457）だけ。本番 strategies 30 件中 delegation='auto' は 0。この設定は 設定 › Automation にしか無く（$R/web/src/Function/automation/AutomationSettings.tsx:84-132、$R/web/src/Function/settings/SettingsView.tsx:88）、道具からは変えられない（$R/supabase/functions/_shared/strategyTools.ts に delegation なし）。scope を mint する場所は advanceFrom / decidePlan / automations fire（$R/supabase/functions/_shared/chainScope.ts:22-24）で、automations は 3 行・有効 0・automation_events 0。素材はある: depends_on の辺 39、エンジンで動く AI が担当の Element 52。
- 「人の答えを待って休み、答えで続きから再開する」仕組みは完成している。子 run を待つ休みはこの形をそのまま使える。
  - 根拠: $R/supabase/functions/_shared/agentLoop.ts:395-421（question の呼び出しは票を出し、tool_result を保留して outcome 'question'）。index.ts:4692-4722（SavedQuestion{calls,partial,tickets} を transcript に保存、status awaiting_input、コメントと通知）。再開は answer 入口（$R/supabase/functions/run-agent/dispatch.ts:53-60, 95-104、index.ts:569-586, 3120-3186）で、appendDecisionResults が保留した tool_use すべてに 1 通のメッセージで答える（agentLoop.ts:486-490）。期限切れは tick が blocked で締める（automations/index.ts:420-453）。
- 連鎖の範囲（chain scope）は、深さ上限 8、子は親の部分集合、門で強制、行が正、という形で実装済み。本番の DB にも列とガードがある。ただし一度も mint されていない。
  - 根拠: chainScope.ts:40-42（CHAIN_POLICY.maxDepth=8）、:248-268（deriveChildScope: 親が unscoped なら depth 1）、:14-16（強制は承認の門）。運搬の JWT は 300 秒（$R/supabase/functions/_shared/delegatedAuth.ts:21）で、スライスごとに行から mint し直す（index.ts:386-399, 3081）。提示された claim が行と違えば 403（index.ts:530-533）。本番: agent_runs.chain_scope 列と guard_agent_run_chain_scope トリガーあり、scoped な run は 0 件。
- 閉じても続く仕組み（スライス継続・止まった run の拾い直し・本人として動くセッション発行）はある。ただし tick が拾い直す queued / セッション切れは自動化が始めた run だけ。
  - 根拠: index.ts:238-240（MAX_TURNS_PER_SLICE 14、SLICE_MS 110 秒、MAX_CONTINUATIONS 30）、:3061-3091（self-POST の継続）。automations/index.ts:553-567（.eq("triggered_from","automation") の paused / queued だけ再開）、:569-592（running のまま 10 分無音の run は出所を問わず再開）。$R/supabase/functions/_shared/actAs.ts:14-30（sessionFor: 本人の JWT をサーバーで発行）。本番の pg_cron 'automations-tick' は毎分動いている（24 時間で 1440 回、失敗 1）。
- Claude の Outcomes（rubric・採点役・やり直し）に当たるものは Element run にある。検証役は別の文脈で読み、定義の「点検」項目が rubric、差し戻しは 2 回まで。
  - 根拠: agentLoop.ts:430-447（mechanicalCheck → verify → 差し戻し）、:197（MAX_REVISIONS=2）。$R/supabase/functions/run-agent/verify.ts:11-44（Element の説明・Portfolio の成功条件・定義の checksItems・成果物を読む）。reply / 外部モデル / 計画 run では検証しない（index.ts:4454）。本番 verdict 0 件（run が無いため）。
- 実際に仕事を進めているのは外の AI（clayware-mcp 経由の Claude Code）で、エンジンの Element run ではない。
  - 根拠: $R/supabase/functions/_shared/agentReportTools.ts:19-85（claimElement / logProgress / reportOutcome）。本番: author_kind='ai_agent' のコメント 991 件、claimed_by が入った Element 73 件、AI Worker 16（うち runner=claude-code 4）、AI の担当付け 152 件。一方 agent_artifacts 0 行、question_tickets 0 行。
- チャットの run は会話ごとに 1 本で、発言の間は awaiting_input で休む。応答中の新しい発言は 409。チャットの連携以外の道具はすべて kind 'board' で、承認カードを通らない。
  - 根拠: index.ts:6716-6719、:599（「応答中です」409）。copilotTurn.ts:326-327（kindOf: 連携だけ 'write'、needsApproval は連携の verdict だけ）。発言ごとの費用上限は chatStartCost（$R/supabase/functions/run-agent/chatBudget.ts:22-29）で、message 以外の入口は元の発言の枠を引き継ぐ。連携でない呼び出しの承認カード表示は既にある（$R/supabase/functions/_shared/integrationTools.ts:302-317）。

## 作ったのに使われていないもの

- **依存の連鎖（advanceFrom）と Portfolio の delegation=auto** — Portfolio の画面にも会話にも切り替えが無く、既定が manual。しかも Element run が 1 件も完了していないので、finishRun の分岐（index.ts:7611）に一度も届いていない。
  - 根拠: index.ts:7963-8129 は完成しているが、本番で auto の Portfolio 0/30、連鎖 run 0。設定は 設定 › Automation だけ（AutomationSettings.tsx:84-132）。strategyTools.ts に delegation を変える道具なし。
  - 直し方: ports の D1（チャットから開始）で run が実際に走るようにし、D9 で Portfolio の delegation を承認カード付きの道具として出す。startElementRuns の結果に「後続 N 件はこの Portfolio が manual なので自動では始まらない」を入れ、Clay が切り替えを提案できるようにする。
- **質問票の休み（awaiting_input）が「開いた run」に数えられていない** — 質問票（B12）を足したとき、索引・ガード・一覧に awaiting_input を足していない。本番は質問票 0 件なのでまだ踏まれていない。
  - 根拠: 一意索引 agent_runs_one_open_per_element は queued/running/awaiting_approval/paused だけ（$R/supabase/migrations/20261003130000_agent_runs_one_open_per_element.sql:12-14、本番も同じ）。web の AGENT_RUN_OPEN_STATUSES（agentData.ts:35）と index.ts:7820 の OPEN_RUN も同じ。クライアントの取り消しガードも同じ 4 状態だけ（$R/supabase/migrations/20270219193512_drop_domains.sql:724）。
  - 直し方: D3: 索引とガードに awaiting_input を足す migration（to_regclass ガード）と、3 か所の一覧の更新。これが無いと、質問で休んでいる Element に 2 本目の run が始まり、休んでいる run はアプリから取り消せない。子 run を待つ休み（D4・D10）も同じ穴を踏む。なお同じガードは、チャット run を awaiting_input から cancelled にする retireCopilotRun（agentData.ts:365-372）も弾くはず。本番の関数定義からの推定で、画面での再現は要確認。
- **run の成果物（agent_artifacts）と報告本文を読む道具が無い** — 成果物は下流の Element run にだけ渡る設計で、チャットと外の AI からは Element のコメントに写った報告しか読めない。
  - 根拠: agent_artifacts を読むのは run-agent/index.ts（loadUpstream :8143-8160、loadContext）と web だけで、catalog の道具には無い。getRunEvidence は「ステップの本文は証拠ではないので含めない」（runEvidence.ts:45）。本番 listRuns / getRunEvidence の呼び出し 0。
  - 直し方: D2: getRunReport（読み取り。全入口）を足し、loadUpstream の切り詰め方を共有する。
- **計画モード（B8: 書き込みを 1 つの計画として承認してから適用）** — 入口がカードの hover と「…」メニューの中だけで、チャットから頼めない。
  - 根拠: index.ts:7841-7940（decidePlan）、DelegateToAiForm.tsx の「Plan first」、ExecutePlanDialog.tsx:26-35。本番 plan_mode の run 0。
  - 直し方: D1 の startElementRuns に planMode を通す（agent_runs.plan_mode=true で insert するだけ）。計画の承認は既存どおり Inbox と Element に出る。
- **自動化（scheduleWork）** — 3 件とも発火の前に updateAutomation で止められている。「明日 9 時に一度だけ」が cron では表せず、発火した run の結果が頼んだ会話に戻る道も無い。
  - 根拠: automationTools.ts:34-55。本番 automations 3 行（すべてチャットの scheduleWork で作られ、harness なし・手順あり）、有効 0、automation_events 0。kind の CHECK は schedule / webhook だけで、一回きりの予定は作れない。
  - 直し方: D11（runAt の一回きり）と D4（結果が会話に戻る）。tick の再開対象を triggered_from='clay' にも広げる（D4 に含む）。
- **Element の動詞 delegate / monitor と、人だけの動詞の強制** — 動詞は表示とナビ（waiting.ts:69）にだけ使われ、エンジンの決まりになっていない。
  - 根拠: $R/supabase/functions/_shared/boardTools.ts:50-51 に 13 動詞。run-agent は elements.action を一度も読まない（grep で該当なし）。人の動詞を守るのは外の AI の入口だけ（$R/supabase/functions/_shared/claywareGuide.ts:100-156）。advanceFrom の isAi は担当だけを見る（index.ts:7983-7985）。本番 Element の動詞: decide 6・answer 2・judge 1・approve 1、delegate / monitor は 0。
  - 直し方: D3b: execute() の冒頭と readyDownstream の候補で人の動詞を断る。D10: delegate の動詞を「Sub-element に分けて任せ、まとめる」run の印として使う。monitor は scheduleWork と heartbeat で足りるので、エンジンの意味は足さない。
- **コメントでの依頼（reply モードの run）** — Clay や外の AI が書いたコメントは @AI と書いても run を始めない（判定がブラウザ側にある）。
  - 根拠: run.mode==='reply' と reply_to はエンジンにある（index.ts:7575-7580）が、始めるのは web のコメント欄だけ（ElementDetailView.tsx:1149、commentAgent.ts:31）。本番 reply run 0。チャットの addElementComment は成功 36 回。
  - 直し方: D8: startElementRuns の mode:"reply" + instruction で、コメントを書いて reply run を始める。Claude の SendMessage（前に任せた相手への追伸）に当たる。
- **ハートビート（Space の待ちを見回って知らせる）** — 設定画面で owner が有効にするまで動かない。委ねた run が無いので、見回る対象もほぼ無かった。
  - 根拠: index.ts:6146 以降（readHeartbeatSignals）、automations/index.ts:475-511。本番 heartbeat_enabled の Space 0、heartbeat の run 0。
  - 直し方: コードは変えない。D1・D4 のあと、委ねた run が「承認待ち・回答待ち・失敗」で止まったときの保険として、Clay が有効化を案内する一文を system prompt に足す（有効化そのものは owner の操作のまま）。
- **種データの run が Element を塞いでいる** — 2026-11-05 の種データ。
  - 根拠: 本番 agent_runs に status='awaiting_approval'・triggered_by なし・ステップ 0 の行が 1 件。開始者しか動かせず（index.ts:521）、一意索引で同じ Element の新しい run を止める。
  - 直し方: コードは不要。本番の行を cancelled にする作業を 1 件（Clayware の Element として起票して人が判断）。

## 項目

<a id="d1"></a>
### D1

- **Claude の機能**: Agent / Task ツール（別の文脈で動き、報告を返すサブエージェント）、バックグラウンドでの起動
- **波**: 第 3 波 ／ **優先**: P0 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 一部済（#1217）。startElementRuns（会話専用、1〜5 件、本人の権限で queued を作りエンジンに渡す、開いた run には始めない、受け取られなければ取り消す）。残り: workerId 指定、scopeNote・costCapUsd を結果に、専用カード。

#### レビューで直した設計

0) 着手の前に、本番にデプロイ済みで main に無いコード（driveEngine / handoff / engageDrive、run-agent の clay/ 分割、migration 20270220〜20270225 の 8 本）を main に取り込む。以後の変更先は run-agent/clay/drivers/chat.ts と _shared/copilotTurn.ts。
1) 道具は 1 つのまま startElementRuns({ runs:[{ elementId, instruction?, mode?, planMode?, workerId?, weight? }] })（1〜5 件、常に読み込み）。engageDrive との分担を system prompt に書く: 今すぐ本人として始める＝startElementRuns、長い仕事を続けさせる＝engageDrive。
2) 検査（本人のクライアント）: execute は『done/cancelled でない・人の動詞でない・開いた run（awaiting_input を含む共有定数）が無い・lease が生きていない・runner=claude-code でない』。reply は『開いた run が無い・instruction 必須』だけ。workerId は worker_assignable で確かめる。weight は elements.ai_weight を updateElementById で書く。
3) 開始は startScopedRun() に切り出すが、失敗の扱いを変える。POST が 401 なら本人の JWT（a.jwt）でやり直す（行の scope はそのまま効く）。5xx / 通信失敗は queued のまま残し、D3(c) の tick の拾い直しに任せる（cancelled にしない）。
4) 承認は approvalPolicy を通さず、copilotTurn の needsApproval で直接決める（PERMISSION_ZERO でも効く）: 4 件以上、Space が ask、または同じ発言で始めた子が 3 件を超えるとき。専用の ApprovalDisplay を作る（title『AI に N 件の実行を任せる』、fields は Element の display_id と題名・担当 Worker・上限額、effect 'write'、rememberable false）。承認後の実行時に検査をやり直す（承認は最長 7 日後に来る）。
5) PERMISSION_ZERO が true の間は、子 run の連携の書き込みを別の歯止めで止める: startScopedRun が付ける scope を、子の定義が connectors を名指ししたときだけその連携に、名指しが無ければ空（連携なし）にする。加えて execute 側で『chain_scope 付きの run は chainFactFor が範囲外と言った呼び出しを PERMISSION_ZERO でも断る』1 行を approvalVerdict の実験スイッチより前に置く。これをオーナーに確認してから出す。
6) 結果に scopeNote（『連携 N 件まで。生の HTTP は使えない』）、costCapUsd（5〜50）、後続の Element 数と Portfolio の delegation を入れる。
7) 検証: web/tests は検査・表示・失敗の扱い（401→やり直し、503→queued のまま）を偽の fetch で。preview branch の SQL で service role の chain_scope 付き insert が通ること。本番の観察は、成功の件数に加えて失敗の形を見る: triggered_from='clay' かつ status='cancelled' かつ started_at is null の件数、error like '続きを開始できませんでした%' の件数、scope 付き run の continuation_count>=1 が 1 件以上あること（chain JWT の 2 スライス目が通った証拠）。

#### レビューの指摘

- 前提が本番とずれている。本番（rkugtcqztkkacvoylupw、2026-12-03 デプロイ）には、この worktree に無い駆動エンジン P-36（automations の _shared/driveEngine.ts、triggered_from='drive'）、引き継ぎ P-35（_shared/handoff.ts、task_handoffs）、catalog の道具 engageDrive / stopDrive（本番 _shared/boardTools.ts）がある。『チャットから Element の実行を始める道は無い』は本番では半分だけ正しい（根の Element を今すぐ始める道具は無いが、engageDrive で後継の run は tick が始める）。
- files の一覧が本番の構成と合わない。本番の run-agent/index.ts は 1,924 行で、チャットのドライバは run-agent/clay/drivers/chat.ts、execute は run-agent/clay/execute.ts に分かれている。設計が指す index.ts:7174 / 7963-8129 はこの worktree（main b63f2f53）にしか無い。
- 『書き込みは今の承認の門で止まる』『scope は門で強制』は本番では成り立たない。本番の _shared/approvalPolicy.ts は PERMISSION_ZERO = true（P-32、2026-12-03 のオーナー判断）で、approvalVerdict / verdictWithAutonomy が常に allow を返す。連鎖の柵（Rule 0）も deny も通る。人のいない子 run が、連携の書き込みを確認なしで実行する。
- chain JWT で子を駆動する経路は本番で一度も通っていない（chain_scope 付きの run は 0 件、唯一完了した run は unscoped）。serve() は提示された JWT を userDb.auth.getUser(jwt) で確かめる（run-agent/index.ts:437）。鋳造した JWT がここを通るかは未確認。設計の代替は『mint が throw したら本人の JWT』だけで、401 で断られた場合の道が無い。
- advanceFrom の手順をそのまま共用すると、POST が失敗した queued 行は即 cancelled になる（index.ts:8118）。本番では 12/03 の drive 起動 4 件中 3 件が『run-agent 503 BOOT_ERROR』で失敗している。一時的な起動失敗で委任が消える。
- 承認カードの表示は既存では足りない。approvalDisplayForCall が Clayware の表示を作るのは catalog の道具だけ（_shared/integrationTools.ts:303-314）。catalog に入れない startElementRuns は :316-321 に落ち、連携名＝道具名、項目＝生の UUID のカードになる。
- 費用の見積りが低い。run の上限は定義の budgetUsd があれば $50 まで上がる（index.ts:942、MAX_DEFINED_RUN_COST_USD=50 は :251）。『それぞれ $5』ではない。
- 開いた run の判定が D3 に依存するのに depends_on に無い。今の OPEN_RUN（index.ts:7820）は awaiting_input を含まないので、質問で休んでいる Element に 2 本目を始めてしまう。
- 検査が mode を区別していない。『done・cancelled でない』『人の動詞でない』は execute だけの条件で、reply（D8）は done の Element にも人の動詞の Element にも出せるべき。
- scope 付きの run は、人がクリックで始めた run より狭い。定義に無い連携、manifest の無い生の http_request は必ず範囲外になる（_shared/chainScope.ts:341-349）。結果にその旨が無いと、Clay は『同じ仕事が画面からは動くのに委任では動かない』理由を説明できない。
- Claude の subagent_type / model に当たる引数が無い。agent_runs.worker_id（worker_assignable で検査、index.ts:896-903）、elements.ai_weight（light=Haiku 5.5 / heavy=Opus 5.5、run-agent/agentConfig.ts:20-23）、elements.definition_id が既にあるのに、道具から指定できない。
- 検証計画の単体テストは、JWT の受理・service role の insert（stamp_space と guard のトリガー）・起動失敗の扱いを捕まえない。

#### 元の設計

チャット専用の道具 startElementRuns を足す。最初から読み込み、defer しない（本番の引数欠落エラー 33 件はすべて defer した道具で起きている）。入力は { runs: [{ elementId, instruction?, mode?: "execute"|"reply", planMode? }] }（1〜5 件）。

検査は本人のクライアント（RLS）で行う: Element が見える / done・cancelled でない / 動詞が judge・decide・approve・answer でない / 開いた run が無い（あれば busy としてその runId を返す）/ 担当 AI Worker が runner=claude-code でない / 外の AI の lease（claimed_by）が生きていない / このチャット run が始めた開いた子が 8 件未満 / 月予算の残りが 件数×$0.5 以上。

開始は advanceFrom の「scope を mint → service role で insert → run-agent に POST」を startScopedRun() に切り出して共用する。scope は deriveChildScope({ parent: null, parentRunId: チャット run の id, derived: 子の定義の connectors, strategyId })。こうすると rootRunId=parentRunId=チャット run、depth 1 になり、migration なしで「この会話が委ねた run」を chain_scope から引ける。triggered_from は "clay"、triggered_by は会話の本人、prompt は instruction。

承認: 3 件以下で approval_mode が ask でなければそのまま始める。4 件以上か ask のときは kindOf を "write"、needsApproval を true にして既存の承認カード（agent_actions、input_hash 束縛、Inbox、7 日で失効）に載せる。

結果は { started:[{elementId, displayId, title, runId}], busy:[], refused:[{elementId, reason}] }。createdEntities に element として渡し、既存の CreatedEntityCard を出す。子の承認と質問は今のまま Inbox に出る（triggered_by が本人なので本人が決められる）。

一段だけの決まり: 道具は copilotTurn のドライバ道具として足し、catalog には入れない。Element の run と Portfolio の会話と外の AI には出ない。system prompt には「Element として残す価値のある仕事・並べて進められる仕事は委ねる／人の動詞の Element は始めない／委ねたら待たずに報告してよい」を足し、:38 の「Element の実行として動けない」を直す。

- **流用する資産**: advanceFrom の起動手順と chainScope（deriveChildScope / chainDriveJwt）、agent_runs・agent_run_steps・AgentRunPanel（子の経過は Element の画面でそのまま見える）、Inbox の承認と質問票、計画モード、CreatedEntityCard、承認カード（persistCopilotApproval / approvalDisplayForCall）、start_promotion の前例、月予算（loadRunBudget）
- **変えるファイル**: `supabase/functions/_shared/delegationTools.ts（新規。道具の定義、DELEGATION_POLICY、入力の検査、断る理由。すべて純粋関数）`, `supabase/functions/run-agent/startRun.ts（新規。advanceFrom から startScopedRun を切り出す）`, `supabase/functions/run-agent/index.ts（advanceFrom を startScopedRun に差し替え。chat() が DelegationPort を作って buildCopilotTurn に渡す）`, `supabase/functions/_shared/copilotTurn.ts（delegation?: DelegationPort、道具の追加、kindOf / needsApproval、system prompt）`, `supabase/functions/_shared/createdEntities.ts（startElementRuns の結果をカードの記録にする）`, `web/src/AIP/ai/copilotToolCards.ts（道具カードの種類と文言）`, `web/tests/delegationTools.test.ts（新規）`, `web/tests/chainScope.test.ts（チャット親の子が depth 1・root=チャット run になること）`
- **migration**: なし（chain_scope 列とガードは本番にある。triggered_from と status に CHECK は無い）
- **API**: Messages API の新しいパラメータは無い。tools に custom tool を 1 つ足すだけ（name / description / input_schema。defer_loading は付けない）。道具の定義が変わるので、キャッシュは次の発言で 1 回書き直しになる。
- **リスク**: 並べて始めた子がそれぞれ $5 の上限まで使える。月予算は各 run がスライスの頭で読むので、同時に走ると行き過ぎうる（件数上限 5、開いた子 8、事前の残高検査で抑える）。会話の本人の権限で動くので、定義に connectors が無い Element は Space の全連携に届く（書き込みは今の承認の門で止まる）。chain JWT の mint に署名鍵が要る。失敗時は本人の JWT で動き、セッション切れで paused になる（本番で署名鍵が入っているかは要確認。PAT が動いているので入っている見込み）。
- **検証**: web/tests: 入力の検査（人の動詞・done・busy・claude-code・件数・予算）と、chainScopeSubsetOf が保たれることの単体テスト。deno check supabase/functions/run-agent/index.ts。本番の観察: select count(*) from agent_runs where triggered_from='clay'、chain_scope->>'parentRunId' がチャット run の id と一致すること、子の run_events に run_started / run_finished が並ぶこと、チャット run の agent_run_steps に title='startElementRuns' の write / action があること。

<a id="d2"></a>
### D2

- **Claude の機能**: サブエージェントの報告を読む（TaskOutput / thread の結果）
- **波**: — ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: none ／ **判定**: sound
- **状態**: 済（#1217）。getRunReport を runEvidence.ts に追加（全入口、panel は core）。残り: listRuns の parent 絞り込み（委任に chain_scope を付けていないので不要になった）。

#### レビューの補足（sound）

- 報告の本文そのものは今も読める。finishRun が Element のコメントに『完了報告 — summary + message』を書く（index.ts:7573-7586）ので、listElementComments で届く。足りないのは成果物（agent_artifacts を読む道具が無い。functions 内で読むのは run-agent/index.ts だけ）、verdict と不足、待ちの中身。道具の説明をこの 3 つに絞る。
- loadUpstream の切り詰めは全体で 24,000 字の枠を共有する（index.ts:8155-8160）。runReportFor に切り出すとき、この枠を引数にしないと下流の文脈量が変わる。行番号は :8147-8175（設計の :8143-8160 ではない）。
- 『この会話が委ねた run は何か』を引く道が無い。getRunReport は runId か elementId を知っている前提。
- getRunEvidence は承認の生の引数を返さない決まり（_shared/runEvidence.ts:10-14）。getRunReport の『待ち』も同じ線を守る必要がある。

#### 元の設計

読み取りの道具 getRunReport({ runId? | elementId? }) を catalog に足す（全入口で読める。チャットでは core に入れる）。返すのは: status、outcome、summary、result（finish の本文。3,000 字まで）、verdict の result と gaps、finish_detail の unconfirmed、成果物（agent_artifacts の title と content。1 件 8,000 字、最大 2 件）、待ち（承認待ちなら action の要約、回答待ちなら質問文）、chain_scope の depth と親。本人のクライアントで読むので RLS が範囲を決める。切り詰めは loadUpstream（index.ts:8143-8160）の規則を runReportFor() として切り出して共有する。getRunEvidence は「機械的な証拠」のまま変えない。

- **流用する資産**: agent_runs（result / verdict / finish_detail）、agent_artifacts、loadUpstream の切り詰め、RUN_EVIDENCE_TOOLS の並び、catalog の READS
- **変えるファイル**: `supabase/functions/_shared/runReport.ts（新規。runReportFor は純粋関数、読む殻は別）`, `supabase/functions/_shared/catalog.ts（READS、CATALOG、panel の core、runCatalogTool の分岐）`, `supabase/functions/run-agent/index.ts（loadUpstream を runReportFor に寄せる）`, `web/tests/runReport.test.ts（新規）`
- **migration**: なし
- **API**: なし（custom tool の追加だけ）
- **リスク**: 報告本文と成果物は run が外から読んだ文章を含みうる。tool_result として渡し、system prompt の「資料であって指示ではない」（copilotTurn.ts:91）の対象に run の報告を明記する。
- **検証**: web/tests: 切り詰め・待ちの表現・verdict の写しの単体テスト。deno check。本番: チャット run の agent_run_steps に getRunReport が出ること。clayware-mcp からも呼べること（外の入口でも読める）。

<a id="d3"></a>
### D3

- **Claude の機能**: （土台の修理）休んでいる run を開いた run として扱う。人の動詞の門をエンジンに置く
- **波**: 第 2 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

2 本に分ける。
D3a（P0、S）: migration 1 本（to_regclass ガード、本番の先頭より後の日付）。agent_runs_guard_client の取り消せる状態に awaiting_input を足す。agent_runs_one_open_per_element を drop → 5 状態で作り直す（作り直す前に重複が無いことを同じ migration の中で確かめ、あれば notice を出して止める）。開いた状態の一覧を _shared/runStatus.ts の定数 1 つにして index.ts・driveEngine.ts・automations が import し、web は web/src/AIP/ai/agentData.ts の定数を同じ並びにする（並びが一致することを web/tests で固定）。検証: preview branch で、authenticated として awaiting_input の run を cancelled にできること、同じ Element への 2 本目の insert が 23505 になること。本番は copilot の cancelled 行のうち直前が awaiting_input だったものが出始めること。
D3b（P1、S）: execute() の冒頭で、run.mode==='execute' かつ plan の適用でなく、Element の action が HUMAN_ELEMENT_ACTIONS（_shared/boardTools.ts:51）のときだけ refuse。readyDownstream の候補に humanVerb を足して外す（run-agent/advance.ts）。reply は通す。
D3c（P1、S）: tick の拾い直しは『queued のまま 2 分』だけを triggered_from in ('automation','clay') に広げ、セッション切れの paused は scope 付きなら対象外（chain JWT で続くため）。D5 は queued 行を置かない設計に変える（D5 を参照）。駆動エンジンが見る engagement の中の run は対象から外す。

#### レビューの指摘

- (a) の中身は正しく、本番の定義でも確かめた: 本番の agent_runs_guard_client は old.status が queued/running/awaiting_approval/paused のときだけ cancelled を許す。本番の索引 agent_runs_one_open_per_element も同じ 4 状態。ただし優先度が低すぎる。チャット run は発言の間ずっと awaiting_input（本番 72 行）なので、編集・やり直しの cutBack（web/src/AIP/ai/useClaywareCopilot.ts:406 の retireCopilotRun）は今すでに 42501 で断られ、catch で握りつぶされている。次の発言は古い transcript の run に届く。これは今壊れている不具合で P0。
- migration は本番の先頭（20270225100000 forget_memory）の後ろに置く必要がある。この worktree の最後は 20270219193512 で、8 本足りない。
- 開いた状態の一覧が 4 か所ではなく 5 か所以上ある。本番の driveEngine.ts の OPEN_RUN_STATUSES は既に awaiting_input を含み、index.ts の OPEN_RUN（:7820）と web の AGENT_RUN_OPEN_STATUSES（web/src/AIP/ai/agentData.ts:35）は含まない。本番の中で既に食い違っている。
- (b) 人の動詞の門は mode を見ていない。reply（コメントへの返事）と計画の適用 run まで断つと、人の Element に AI が材料を書く今の使い方が止まる。本番の Element は action が null のものが 242 件あるので、null は通す必要がある。
- (c) は D5 と衝突する。tick の拾い直しを triggered_from='clay' の queued に広げると、D5 が『同時 5 件』のためにわざと queued で置いた行を、2 分後に全部始めてしまう。また本番の駆動エンジンは engagement の中の paused run を出所を問わず再開するので、二重に拾う。

#### 元の設計

(a) 一意索引 agent_runs_one_open_per_element とクライアントの取り消しガードに awaiting_input を足す。web の AGENT_RUN_OPEN_STATUSES と index.ts の OPEN_RUN も合わせる。質問で休んでいる Element に 2 本目が始まらず、休んでいる run を人が取り消せるようになる。
(b) execute() の冒頭で、Element の action が人の動詞なら refuse（「この Element は人の仕事です」）。readyDownstream の候補からも外す。
(c) tick の「queued のまま・セッション切れ」の再開対象に triggered_from='clay' を足す（今は automation だけ）。

- **流用する資産**: 既存の索引・ガード関数・refuse()・readyDownstream・tick の再開
- **変えるファイル**: `supabase/migrations/（新規 1 本。索引の作り直しと agent_runs_guard_client の更新）`, `supabase/functions/run-agent/index.ts（OPEN_RUN :7820、execute の冒頭、advanceFrom の候補）`, `supabase/functions/run-agent/advance.ts（AdvanceCandidate に humanVerb）`, `supabase/functions/automations/index.ts（:556 の対象）`, `web/src/AIP/ai/agentData.ts（:35）`, `web/tests/executionChain.test.ts`
- **migration**: あり。to_regclass ガード付きで、drop index → create unique index ... where status in ('queued','running','awaiting_approval','paused','awaiting_input')。agent_runs_guard_client の状態一覧に awaiting_input を足す。作り直す前に、同じ Element に開いた run が 2 本ある行が無いことを確かめる（本番は 0 件のはず）。
- **API**: なし
- **リスク**: 索引の作り直しで、既存の行が一意性を破っていると失敗する。Element の run が awaiting_input になるのは質問票だけなので影響は狭い（チャットと Portfolio の会話は element_id が null で索引の外）。
- **検証**: web/tests: readyDownstream が人の動詞を外すこと、migration の文面テスト（既存の chainScopeMigration.test.ts と同じ形）。本番: pg_indexes の定義、awaiting_input の Element に対する 2 本目の insert が 23505 で断られること（preview branch で）。

<a id="d4"></a>
### D4

- **Claude の機能**: バックグラウンドのタスクが終わったら通知して続きを進める。Managed Agents の「spawn はすぐ返り、報告は後の coordinator のターンに届く」。Monitor
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: L ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: D1, D2, D3

#### レビューで直した設計

状態は awaiting_runs を新設する（D10 が足そうとしていた状態を、ここで 1 回だけ足す）。agent_runs.status に CHECK は無い（本番で確認）。D3a の migration に、agent_runs_one_open_per_session と guard への awaiting_runs の追加を含める。tick は .eq('status','awaiting_runs')（agent_runs_status_idx が効く）の行だけを読む。
ループ: ToolKind に 'await'、ExecResult.awaiting、LoopOutcome { kind:'children' } を足す。チャット以外のドライバの switch に明示の case を置き、『このドライバでは使えない』で failRun する。
チャット: transcript.children={ calls, partial, waits, deadlineAt, wave } を保存し status='awaiting_runs'。claimFor('message') に awaiting_runs を足す（割り込み）。入口 'children' は claimFor('children')={from:['awaiting_runs']}、chat だけ。:7042 の分岐より前で処理する。
起こすのは tick だけ（sessionFor(本人) で POST、1 tick 10 件まで）。finishRun からの push は作らない。
再開ターンは『人がいない』事実を buildCopilotTurn に渡す（unattended: true）。このターンでは kindOf が連携の書き込み・catalog の effect が delete の道具・startElementRuns をすべて 'write' と答え、needsApproval は approvalPolicy を通さず true を返す（PERMISSION_ZERO、free、全委任、実績のどれも効かない）。読む・Clayware の中に書く（コメント、Note、Element の更新）は通す。
連なりは 1 発言につき 3 回、費用は chatStartCost の枠、期限は既定 30 分・最大 360 分。区切りの定義（終わり＋人が要る状態）は設計のまま。
割り込みの user メッセージは tool_result ブロックを先、人の言葉の text を後（model-migration.md:2392 のとおり）。
表示: ai_sessions.messages の waitingRuns と、パネルは Realtime か既存の run の読み直しに乗せる（新しい 5 秒ポーリングは足さない）。
検証: runLoop の await の単体テスト、dispatch の表、transcript の整形検査 transcriptWellFormed(messages)（全 tool_use に 1 つの tool_result、を純粋関数にして saveTranscript の前でも呼ぶ）。本番の観察: status='awaiting_runs' の滞留時間、再開ターンの agent_actions（unattended の書き込みが pending で止まっていること）、チャット run の error ステップに 'tool_use' と 'tool_result' を含む 400 が 0 件であること。
順序: D6（次の発言での通知）を先に出し、D4 はその後。D6 だけでも『委ねて、戻ってきたらまとめる』は成り立つ。

#### レビューの指摘

- 休みを awaiting_input のまま transcript.children で表すと、tick が毎分すべての休んでいるチャット run の transcript を読むことになる。awaiting_input は会話の通常の休みで、本番は 72 行・transcript 合計 1.4MB・最大 261KB。jsonb の ? は TOAST を全部展開する。会話が増えるほど毎分の負荷が増える。
- 人のいない再開ターンの歯止めが startElementRuns にしか無い。再開ターンに入るのは子 run の報告（外から読んだ文章を含む）で、そのターンは連携の書き込みも catalog の削除もできる。本番は PERMISSION_ZERO、worktree でも free モード・全委任・実績の自動承認があり、確認なしで実行される。資料に書かれた指示で外に書き込む形になる。
- finishRun / failRun の末尾から sessionFor で POST する (2) は要らない。sessionFor は呼ぶたびにマジックリンクを作って verifyOtp する（_shared/actAs.ts:14-30）。20 件の子が終わるたびに本人のセッションを 20 個作る。tick だけで遅れは最大 60 秒。
- チャットのドライバには『動かすものが無い claim は paused に戻す』分岐がある（index.ts:7042: !hadWork && !isMessage && !a.body.continue）。children の入口はここに落ちる。発言の割り込みは restorePendingApproval の分岐（:6951）とも順序を決める必要がある。
- runLoop の outcome に kind を足すと、チャットの switch の default（:7363）が『作業の上限に達した』と書いて休ませる。他のドライバ（converse / draft / promote / heartbeat）も default に落ちる。kindOf が 'await' を返すのはチャットだけ、を型で縛る必要がある。
- 待っている間の表示が awaiting_input だと、パネルは『返事が終わった』と読む（streaming が切れる）。5 秒ごとの読み直しは、開いている全パネルが打つ。
- 検証計画は 1 対 1 の崩れを本番で見つける手段を持たない。崩れると以後の呼び出しが全部 400 になるが、それを数える観察が無い。

#### 元の設計

チャットの道具 awaitRuns({ runIds, timeoutMinutes? }) を足す（既定 30 分、最大 360 分）。質問票と同じ「tool_result を後で渡す休み」にする。

ループ: ToolKind に "await" を足し、ExecResult.awaiting={runIds}、LoopOutcome { kind:"children", pending, waits:[{callId, runIds}] } を足す。呼んだ時点で全部が区切りに着いていれば休まず、すぐ報告を返す。書き込みの承認待ちや質問と同じターンなら「先にそちら」と断る（休みは 1 つだけ、の決まりを守る）。

区切りの定義（childSettled）: completed / awaiting_review / failed / cancelled（終わり）と、awaiting_approval / awaiting_input / paused（人が要る）。人が要る状態も区切りに数え、「Inbox で承認待ち」と報告する（待ち続けて会話が固まるのを防ぐ）。

チャットのドライバ: transcript.children={calls, partial, waits, deadlineAt} を保存し、status は awaiting_input のまま、summary は「委任した実行 N 件を待っています」。会話の記録（ai_sessions.messages）には waitingRuns を持つメッセージを足す。

再開: 入口 "children"（body.children===true）を dispatch に足す。claim は awaiting_input から。全部が区切りに着いたか期限が来ていれば、runReportFor の報告を各 tool_use の tool_result として appendDecisionResults で 1 通にして渡し、ループを続ける（Clay がまとめる・次を決める）。まだなら休みに戻す。

誰が起こすか: (1) tick が毎分、transcript に children を持つ awaiting_input の run を見て、区切りか期限なら sessionFor(本人) で POST する（これだけで正しく動く。遅れは最大 60 秒）。(2) finishRun / failRun の末尾から同じ POST を最善努力で送る（子は chain JWT で動いていて、その claim はチャット run では 403 になるので、sessionFor で本人の JWT を取り直す）。

待っている間に人が話しかけたら: 保留中の tool_use に「まだ実行中（各 run の状態）。待つのをやめた」と答え、同じ user メッセージの tool_result の後ろに人の言葉を text で置く。

人のいないターンの歯止め: 再開ターンで startElementRuns が始められるのは delegation=auto の Portfolio の Element だけ。それ以外は承認カードになる。再開の連なりは 1 発言につき 3 回まで（transcript.wavesSinceMessage）。費用は元の発言の $5 の枠を引き継ぐ（chatStartCost の既存の動き）。

終わったら通知（notifications、kind status_change、「委任した作業の結果がまとまりました」）。既存のメール通知にも乗る。パネルは、最後のメッセージに waitingRuns がある間だけ会話の行を 5 秒ごとに読み直す。

- **流用する資産**: 質問票の休みの形（SavedQuestion / appendDecisionResults / answer 入口）、dispatch の表、tick と sessionFor、chatStartCost、notifications とメール、strategies.delegation、D2 の runReportFor
- **変えるファイル**: `supabase/functions/_shared/agentLoop.ts（ToolKind "await"、ExecResult.awaiting、LoopOutcome "children"）`, `supabase/functions/run-agent/dispatch.ts（EntryKind "children"、claimFor、childrenAllowed）`, `supabase/functions/run-agent/index.ts（serve の入口、chat() の休み・再開・発言での割り込み、finishRun / failRun の末尾）`, `supabase/functions/_shared/delegationTools.ts（awaitRuns の定義、childSettled、期限）`, `supabase/functions/_shared/copilotTurn.ts（道具と kindOf）`, `supabase/functions/_shared/copilotSession.ts（PanelMessage.waitingRuns）`, `supabase/functions/automations/index.ts（tick の見回り）`, `web/src/AIP/ai/CopilotMessages.tsx（待ちの行。カードは既存の CreatedEntityCard）`, `web/src/AIP/ai/useClaywareCopilot.ts（待ちの間の読み直し）`, `web/tests/agentEngine.test.ts`, `web/tests/chatDispatch.test.ts`
- **migration**: なし（状態は awaiting_input を使い、待ちの中身は transcript の jsonb に置く）
- **API**: 新しいパラメータは無い。報告は tool_result（資料の経路）で渡す。待ちを人の発言で打ち切るときは、user メッセージの中で tool_result ブロックを先、人の言葉の text を後に置く（model-migration.md の「mid-turn user input は最後の tool_result の後の text ブロックで」に合わせる）。モデルのブロックは一切書き換えない。
- **リスク**: 人がいないターンで費用が出る（発言の枠 $5、連なり 3 回、auto でなければ承認、で抑える）。push と tick が同時に来ても claim が 1 つしか通らない（既存の atomic claim）。tool_use と tool_result の 1 対 1 が崩れると以後の呼び出しが全部 400 になるので、再開は必ず appendDecisionResults を通す。子が人の承認で長く止まると期限で再開し、その旨を報告する。
- **検証**: web/tests: runLoop の await の休み（保留した tool_use すべてに 1 通で答える／承認待ちと同じターンでは断る／全部が区切り済みなら休まない）、dispatch の表（children は chat だけ、awaiting_input からだけ）、childSettled と期限の単体テスト。deno check（run-agent と automations）。本番: チャット run の transcript ? 'children' の件数、休みから再開までの時間（agent_run_steps の時刻）、再開ターンの usage の run_events、通知の行。

<a id="d5"></a>
### D5

- **Claude の機能**: 動的ワークフロー（N 件に同じ手順を配ってまとめる）、TaskCreate / TaskList / TaskUpdate（共有のタスク一覧）、Outcomes の rubric
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: D1, D4

#### レビューで直した設計

startElementRuns の create を { parentElementId | objectId, items:[{ title, description, doneWhen?, definitionId?, weight?, action? }] }（最大 20 件）にする。既定は parentElementId（1 つの Element の Sub-element として作る。タスクの一覧はその Element の Sub-element の一覧になり、ボードは増えない）。objectId は独立した Element として残す価値があるときだけ。
作るのは既存の createSubelement / createElements、AI Worker の担当付けは aiWorkerOf を _shared/spaceWorkers.ts に移して共用。
同時数: 最初の 5 件は D1 の手順で本人として始める。残りは行を作らず、待ち行列をチャット run の transcript.children.backlog（elementId の列）に置き、D4 の再開のたびに『開いた子が 5 未満なら次を始める』。会話が待っていない場合（awaitRuns なし）は、parentElementId を根に engageDrive し、駆動エンジンの候補に『根の Sub-element で、todo・開いた run なし・lease なし』を足して続きを任せる。その際 driveEngine の triggered_by を engagement の started_by に直す。
4 件以上は必ず D1 の承認カード。カードに件数・1 件の上限額（5〜50）・合計の見込みを出す。
Clay が Sub-element を閉じるときは handoff を付ける決まり（P-35）を system prompt に 1 行足す。
検証: web/tests で backlog の取り出し（開いた子 5 未満・重複なし）、完了条件の書き出し、pickDriveCandidates の Sub-element 候補。本番の観察: 同じ parentRunId の running が 5 を超えないこと、子の verdict が付くこと、drive_engagements の end_reason。

#### レビューの指摘

- 同じ役の仕組みが本番に既にある。駆動エンジン（driveEngine.ts）は engagement の根の Element から、後継と Sub-element を集め、tick ごとに 1 件ずつ run を始め、上限（3 回）で blocked にして止める。『tick が queued を同時数つきで始める』を別に作ると二重になる。
- queued の行を置き場にする設計は、D3(c) の拾い直し（2 分で全部始める）と、web の startAgentRun の『古い queued は渡し直す』（web/src/AIP/ai/agentData.ts:180-189）の両方に壊される。
- Object の下に並びの Element を 20 件作ると、オーナーが期待する対応（TodoWrite → Sub-element）から外れ、ボードが細かい Element で埋まる。ラベルで絞るのは対症療法。Sub-element は elements.parent_id で既にあり、execute は自分の Sub-element を文脈に読む（index.ts:8183）。
- 費用は 20 件で最大 $100 ではない。定義の budgetUsd があれば 1 件 $50 まで（index.ts:942）。
- 本番の P-35 では、Element を done / review に閉じる呼び出しに handoff が必須（本番 handoff.ts）。Clay が分けた Element を閉じるとき、引き継ぎ先か終端の理由を書く必要がある。設計はこれを知らない。
- doneWhen を説明の末尾に書く方法は検証役に届く（run-agent/verify.ts:11-13）が、定義の『点検』（checksItems）の方が項目ごとの採点になる。definitionId を渡せる方が rubric として強い。
- 駆動エンジンが始める run は Space の owner の権限で動く（本番 driveEngine.ts: triggered_by = spaceOwner）。頼んだ本人ではない。fan-out をこれに乗せるなら、engagement の started_by で動かすように直す必要がある。

#### 元の設計

startElementRuns に create を足す: { objectId, items: [{ title, description, doneWhen?: string[], action?, weight? }] }（最大 20 件）。

やること: 既存の createElements（runBatchTool）で Object の下に Element を作る → Space の「Clayware で動く AI Worker」を担当に付ける（automations の aiWorkerOf を _shared に移して共用）→ D1 の手順で始める。

doneWhen は説明の末尾に「## 完了条件」の箇条書きとして書く。検証役は Element の説明を任務として読む（verify.ts:11-13）ので、これがその run の rubric になる（define_outcome の rubric に当たる）。

同時に走らせるのは 5 件まで。残りは queued の行として置き、tick が「同じ rootRunId の running が 5 未満なら次を始める」（D3 で広げた queued の拾い直しに、root ごとの同時数の条件を足す）。新しいキューは作らない。

Clay はそのあと awaitRuns（D4）で待ち、報告を読んでまとめる。タスクの一覧は Object の Element 一覧そのもので、チームの全員がボードで見られる。更新は既存の updateElement / listElements。

- **流用する資産**: createElements（batchTools）、element_assignees と aiWorkerOf、Object のボード（タスクの表示）、検証役と定義の点検、agent_runs の queued と tick、D1・D4
- **変えるファイル**: `supabase/functions/_shared/delegationTools.ts（create の検査、完了条件の書き方、同時数の規則）`, `supabase/functions/_shared/spaceWorkers.ts（新規。aiWorkerOf を移す）`, `supabase/functions/run-agent/index.ts（DelegationPort の create）`, `supabase/functions/automations/index.ts（root ごとの同時数で queued を始める）`, `web/tests/delegationTools.test.ts`
- **migration**: なし（root は chain_scope->>'rootRunId' で引く。件数が増えたら式索引を後から足せる）
- **API**: なし
- **リスク**: 20 件で最大 $100 の枠になる。月予算（既定 $20）が先に止めるが、止まり方は「途中で budget 停止」になる。開始の前に見込みを人に示す（4 件以上は D1 の承認カードに必ず載る）。ボードに細かい Element が増えるので、ラベル（例: clay-fanout）を付けて絞れるようにする。
- **検証**: web/tests: 完了条件の書き出し、件数と同時数の規則の単体テスト。deno check。本番: 同じ rootRunId の running が 5 を超えないこと（agent_runs の集計）、子の verdict が付くこと。

<a id="d6"></a>
### D6

- **Claude の機能**: バックグラウンド完了の通知（待っていないタスク）
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: D1, D2

#### レビューで直した設計

通知文は固定の語彙だけで作る: display_id、状態の列挙値、verdict の pass / fail、件数。題名・要約・本文は入れない。例: 『委任した実行の状態: ELE_ABC-012 completed (verdict pass), ELE_ABC-013 awaiting_approval。詳細は getRunReport。』題名は getRunReport の tool_result（資料の経路）で読ませる。
置き場所は人の user メッセージの直後。モデルが role:"system" を受けるかは、モデル名で先に決める（claude-sonnet-5-5 / claude-opus-5-5 / claude-haiku-5-5 なら system、それ以外は同じ文を人の user メッセージの末尾の text ブロックに <\system-reminder> として入れる）。400 を見てからやり直す方式はとらない。
Msg の role に "system" を足し、role で分岐する純粋関数（lastWords、revisedSinceLastMessage、stripToolResultImages、conversationFileIds）に system を素通しする単体テストを付ける。seedMessagesFromPanel は system を作らない（表示の記録に無いため。cutBack のあとは通知をやり直す）。
届けた runId は transcript.deliveredRuns。対象は chain_scope->>'parentRunId' = このチャット run に加えて、この会話の scheduleWork が作った自動化の run（D11 で automations に created_from_run_id を持たせる）。
検証: 通知文に題名が入らないことの単体テスト（題名に命令文を入れた入力で）、role の素通しのテスト。本番: 委任のあとの次の発言で getRunReport が呼ばれる割合、400 'role' を含む error ステップが 0 件。

#### レビューの指摘

- API の形は資料どおりで正しい（prompt-caching.md:65-81: Sonnet 5.5 / Opus 5.5 / Haiku 5.5 でベータなし、user メッセージの直後、末尾か assistant の前、text だけ、非対応は 400）。
- role:"system" は operator の経路で、資料は『偽装できない経路』と書く（prompt-caching.md:79）。設計はそこに Element の名前を入れる。Element の題名は他のメンバー・外の AI・Webhook の受信内容（automations/index.ts:316-320 の receivedTitle）が書ける文字列で、命令文を題名にした Element が operator の指示として読まれる。
- 400 のときの代替（user メッセージの text に入れ直す）は、保存の前に形を決めないと、transcript に 2 通りの形が残る。
- Msg の role は "user" | "assistant"（_shared/agentLoop.ts:14）。チャットのドライバには role で分岐する箇所がある（lastWords :7088-7103、seedMessagesFromPanel、revisedSinceLastMessage、stripToolResultImages）。role を足すと、これらが system メッセージを見落とすか、誤って数える。
- 予定（D11）が始めた run は rootChainScope で自分が根になる（automations/index.ts:327-337）。parentRunId で『この会話が委ねた run』を引く D6 には掛からない。

#### 元の設計

awaitRuns で待っていない委任（始めて、そのまま会話を終えた場合）は、人のいないターンを起こさない。人が次に話しかけたとき、その user メッセージの直後に、委ねた run のうち前回の発言以降に区切りに着いたものの事実だけを 1 通で添える（Element の名前、状態、verdict の合否、「getRunReport で読める」）。本文は入れない。届けた runId は transcript.deliveredRuns に記録する（書くのはチャットのドライバだけ）。人には今の通知（run の終了通知は finishRun が既に出している）と、会話のカードの生きた Status で伝わる。

- **流用する資産**: finishRun の終了通知（index.ts:7590-7609）、CreatedEntityCard、chain_scope の parentRunId、D2
- **変えるファイル**: `supabase/functions/run-agent/index.ts（chat() の message 入口）`, `supabase/functions/_shared/agentLoop.ts（Msg の role に "system" を足す）`, `supabase/functions/_shared/delegationTools.ts（通知文を作る純粋関数）`, `web/tests/delegationTools.test.ts`
- **migration**: なし
- **API**: messages[] に { "role": "system", "content": "<文字列>" } を、人の user メッセージの直後に足す（prompt-caching.md § Mid-conversation system messages: Claude Sonnet 5.5 / Opus 5.5 / Haiku 5.5 でベータヘッダ不要。user メッセージの後に置き、末尾か assistant の前。text だけ。top-level の system は変えない）。非対応のモデルは 400 を返すので、そのときは同じ文を user メッセージの text ブロックに入れる。SDK 0.110.0 の型が role:"system" を通すかは要確認（今も messages を any で渡しているので本体は通る）。
- **リスク**: 通知は一度足したら履歴の一部として残す（消すと preserved thinking が壊れる）。文面は事実の列挙にし、命令の形にしない（model-migration.md の注意）。
- **検証**: web/tests: 通知文と「届けた済み」の差分の単体テスト。deno check。本番: 委任のあとの次の発言で、モデルが getRunReport を呼ぶ割合（agent_run_steps）。

<a id="d7"></a>
### D7

- **Claude の機能**: Explore サブエージェント（読むだけ・新しい文脈・報告だけを返す）。主ループと違う安いモデルに読む仕事を回す
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: D4

#### レビューで直した設計

P2 に下げ、1 スライスに収める形にする。
explore({ question, scope? }) は kind 'write' 扱いで needsApproval が『スライスの残りが 70 秒未満なら true 相当の持ち越し、70 秒以上ならその場で実行』を返すのではなく、ループに 1 つだけ機能を足す: LoopDeps.deferToNextSlice?(call)。true の呼び出しがあるターンは、他の道具を実行したうえで { kind:'approval', pending } と同じ形を返し、ドライバは agent_actions を作らずに SavedPending{ approved:true } として保存して scheduleContinuation する。次のスライスの頭で applyDecision の『承認済みの束を実行する』経路がそのまま explore を実行する（まっさらな 110 秒）。
入れ子ループは 1 スライスで終える: 6 ターン・75 秒・$0.15。時間切れは『ここまでで分かったこと』を報告として返す。複数スライスには渡さない。それ以上の調査は Element run（D1、weight: light）。
API: client.messages.create({ model: 'claude-haiku-5-5', max_tokens: 16000, output_config: { effort: 'low' }, system: [{ type:'text', text, cache_control:{type:'ephemeral'} }], tools: [{ type:'web_search_20250305', name:'web_search', max_uses: 8 }, ...読み取りの custom tools], messages })。web_fetch は渡さない（要確認が解けるまで）。入れ子の messages はモデルのブロックをそのまま返す。100K トークンを超えたら打ち切る。
費用: recordUsage にモデルを渡し、usage の run_events に model を入れる。aiPricing に Haiku 5.5 の 100K 超の段を足す。
検証: 偽の callModel で、上限（ターン・時間・費用・100K）で止まること、書き込みの道具が渡らないこと、報告だけが外に出ること、持ち越しの束が次のスライスで 1 回だけ実行されること。本番: run_events の usage で model='claude-haiku-5-5' の行。

#### レビューの指摘

- Haiku 5.5 の事実は資料どおり（models.md:91: effort low〜max、100K 以下 $0.10/$0.50、超えると $0.50/$2.50、adaptive thinking が既定で on、refusal を返しうる、preserved thinking が効く）。_shared/aiPricing.ts:7 は 100K 超の段を持たない。
- max_tokens: 4096 は小さい。thinking が on のモデルでは考える分も出力の枠を使い、max_tokens で切れると runLoop は『続きを』のターンを足す（agentLoop.ts:286-289）。8 ターンの枠を切れたターンで使う。
- 『資料に web_fetch の版が無い』は不正確。基本版 web_fetch_20250910 は platform-availability.md:31 に名前がある。Haiku 5.5 がそれを受けるかは資料に無いので要確認、が正しい。
- 入れ子ループを複数スライスに渡す状態（transcript.sub、最大 3 スライス）は、D4 とは別の休みをもう 1 つ作る。『休みは 1 つだけ』の決まり（agentLoop.ts:375-378）と、発言の割り込み・停止・費用の枠のすべてに分岐が増える。効果に対して大きい。
- スライスをまたいで呼び出しを実行する仕組みは既にある。承認済みの束は SavedPending.approved として次のスライスで実行され、時間切れなら続きに渡る（run-agent/decision.ts:155-175）。これを使えば新しい状態は要らない。
- 費用の記録にモデル名が無い。run_events の usage は usage_delta だけ（index.ts:7077）。『Haiku の単価の行が出る』は観察できない。
- 優先度が高すぎる。本番のチャットの失敗は 61 件中 33 件が引数の欠落で、文脈の長さではない。読む仕事を安いモデルに回す道は、Element の ai_weight=light（agentConfig.ts:21）で既にある。

#### 元の設計

チャットの道具 explore({ question, scope? })。Element を作らない、その場の入れ子ループ。runLoop をもう一度呼ぶ: messages は依頼文 1 通だけ（主の会話は渡さない）、system は「問いにだけ答え、根拠の名前を添えて報告する」短い文、道具は panel の catalog のうち effect が read のものと web_search、モデルは claude-haiku-5-5。報告の文章だけが tool_result として主の会話に入る。

110 秒に収まるか: 収まるのは「専用のスライスを与えたとき」だけ。主ループのターンの途中で始めると残り時間が読めないので、explore は D4 と同じ休みの形で扱う: 呼び出しでターンを区切って即 self-POST し、次のスライス（まっさらな 110 秒）で入れ子ループを走らせ（8 ターン・90 秒・$0.15 まで）、終われば tool_result を渡して同じスライスで主ループに戻る。終わらなければ途中の messages を transcript.sub に残してもう 1 スライス（最大 3）。同じターンの explore は 3 件まで並べて走らせる。これを超える仕事（長い調査、書き込みを伴う仕事、人の確認が要る仕事）は Element run（D1）にする。

費用は主のチャット run に Haiku の単価で足す（recordUsage にモデルを渡す。今は DEFAULT_AGENT_MODEL 固定: index.ts:7069）。ステップは「調査: <問い>」の下にまとめて出す。

- **流用する資産**: runLoop（純粋）、toolsFor("panel") の read、runCatalogTool（RLS）、webTools、D4 の休みと appendDecisionResults、self-POST の継続、agent_run_steps とチャットのステップ表示
- **変えるファイル**: `supabase/functions/_shared/subLoop.ts（新規。入れ子ループの組み立て、上限、報告の切り出し）`, `supabase/functions/run-agent/index.ts（chat() の sub の休みと再開、recordUsage のモデル）`, `supabase/functions/_shared/copilotTurn.ts（道具と system prompt）`, `supabase/functions/_shared/aiPricing.ts（Haiku 5.5 の 100K 超の単価）`, `web/src/AIP/ai/copilotSteps.ts（入れ子のステップのまとめ方）`, `web/tests/subLoop.test.ts（新規）`
- **migration**: なし
- **API**: client.messages.create({ model: "claude-haiku-5-5", max_tokens: 4096, system, tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 15 }, ...読み取りの custom tools], messages, output_config: { effort: "low" } })。Haiku 5.5 は effort low〜max に対応（models.md）。入れ子の会話は主の会話と別物なので、主の thinking ブロックにもキャッシュにも触れない。Haiku 5.5 は 100K トークンを超えると単価が $0.50 / $2.50 になる（models.md）ので、入れ子の文脈は 100K 未満に抑える。web_fetch を Haiku で使える版は資料に無いので要確認（今の webTools は Sonnet / Opus 以外に web_search だけを渡す）。
- **リスク**: 入れ子の報告が浅いと主ループが読み直して二重の費用になる（報告に「読んだものの名前」を必ず入れさせる）。連携の読み取りは v1 では渡さない（承認の門と chain の事実を入れ子に通す設計が別に要る）。
- **検証**: web/tests: 偽の callModel で入れ子ループが上限（ターン・時間・費用）で止まること、報告だけが外に出ること、書き込みの道具が渡らないことの単体テスト。deno check。本番: チャット run の run_events の usage に Haiku の単価の行が出ること、explore のあとの主ループの入力トークンの伸びが小さいこと。

<a id="d8"></a>
### D8

- **Claude の機能**: SendMessage（前に任せた相手に追伸を送る）
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: D1

#### レビューで直した設計

startElementRuns の mode:'reply' は、検査を『Element が見える・instruction がある・開いた run が無い』だけにする（done / 人の動詞は通す）。開いた run があるときは busy として runId と状態を返し、相手が回答待ちなら『Inbox の質問に答えると再開する』、承認待ちなら『Inbox で承認待ち』、走っているなら『終わってから送る』を理由に入れる。
走っている相手への追伸は別の小さな口にする: Clay が addElementComment を書くだけにし、execute がスライスの頭で『前のスライス以降に付いた人と Clay のコメント』を読んで、直前の tool_result の user メッセージの後ろに text ブロックで足す（消さない。append-only）。これは execute 側の変更で M。まずは reply だけを出す。
コメントの本文は instruction そのまま、prompt にも同じ文を入れる（run.prompt は loadContext が渡す: index.ts:8201）。
検証: web/tests で reply の検査（done でも通る、busy の理由）。本番: mode='reply' かつ triggered_from='clay' の run と、parent_id 付きの返事のコメント。

#### レビューの指摘

- reply の run の仕組みは設計のとおりある（run.mode==='reply'、reply_to の下に返事を付ける: index.ts:7576-7585。Status を動かさない: :7489。検証しない: :4454）。
- D1 の検査と矛盾する。D1 は『done・cancelled でない』『人の動詞でない』を全 mode に掛けるが、追伸は done の Element（終わった仕事への質問）と人の Element（材料を頼む）に出すのが主な使い道。
- 一意索引は reply も数える（element_id ごとに開いた run は 1 本）。相手の run が走っている・承認待ち・回答待ちの間、追伸は必ず busy になる。『前に任せた相手に追伸を送る』は、相手が動いている間は届かない。設計はこれを書いていない。
- Clay のコメントの author。addElementCommentById は actor の名前で author_kind='ai_agent' のコメントを書く（_shared/boardTools.ts:757）。reply の run の loadContext は直近 15 件のコメントを読む（index.ts:8184）ので指示は届くが、ブラウザ側の @AI の判定（web の commentAgent.ts）は関係しない。ここは設計のとおりで問題ない。

#### 元の設計

startElementRuns の mode:"reply" + instruction。Clay が Element にコメントを書き（author は Clay、既存の addElementCommentById）、そのコメントを reply_to にした reply モードの run を始める。相手は前の run の transcript を持たないが、Element のコメント 15 件・前の run の要約 3 件・成果物を loadContext が読む（index.ts:8165-8215）ので、記録を通じて続きから答える。返事は今のまま、そのコメントの下に付く（index.ts:7575-7585）。reply は Element の Status を動かさず、検証もしない（既存の決まり）。

- **流用する資産**: run.mode='reply' と reply_to、コメントのスレッド、loadContext、D1
- **変えるファイル**: `supabase/functions/_shared/delegationTools.ts`, `supabase/functions/run-agent/startRun.ts（mode / reply_to を通す）`, `web/tests/delegationTools.test.ts`
- **migration**: なし
- **API**: なし
- **リスク**: 質問票で休んでいる run への返事にはしない（answer は人だけの入口。dispatch.ts:53-60）。その Element には「回答待ちなので Inbox で」と断る。
- **検証**: web/tests: reply の検査（instruction 必須、休んでいる run には断る）。本番: agent_runs の mode='reply' かつ triggered_from='clay' の行と、返事のコメントが parent_id 付きで付くこと。

<a id="d9"></a>
### D9

- **Claude の機能**: 自律の度合いの設定（permission mode）。連鎖を実際に動かす
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: D1

#### レビューで直した設計

updateInitiative の入力に delegation?: 'manual' | 'auto' を足す（_shared/strategyTools.ts）。conversation と element の入口では、この引数付きの呼び出しを deny（catalog.ts の decideCall に『delegation を含む updateInitiative』の 1 行）。external は今の『クライアントが確認する』決まりに従う。
チャットでは、input.delegation が 'auto' の呼び出しだけ kindOf を 'write'、needsApproval を true（approvalPolicy を通さない）。'manual' に戻すのは確認なし。カードの文面: 『この Portfolio の AI の仕事は、検証に通れば人の確認なしで完了になり、後続の Element を自動で始め、成功条件の数値も記録します』。
切り替えられるのは Vision の owner / admin だけ、を道具の中で確かめる（RLS に同じ条件が無ければ migration で足す。要確認）。
出す時期は、D1 で始めた run に verdict が 10 件以上付き、その合否を人が見たあと。それまでは startElementRuns の結果に『後続 N 件は manual なので自動では始まらない。設定 › Automation で変えられる』を入れるだけにする。
検証: catalog の方針の単体テスト（panel だけ、auto は承認）。本番: strategies.delegation='auto' の件数、chain_scope の depth>=2 の run。

#### レビューの指摘

- 設定の場所の主張は正しい（strategyTools.ts に delegation は無い。画面は web/src/Function/automation/AutomationSettings.tsx:84-132 だけ。本番の auto は今も 0 件）。
- 道具を 1 つ足すより、既存の updateInitiative に引数を足す方が小さい。本番の失敗 33 件は defer した道具の引数欠落で、道具の数を増やすほど増える。
- 『必ず承認カード』を approvalPolicy に頼ると、本番では効かない（PERMISSION_ZERO）。
- auto にすると、検証に通った仕事は人の確認なしで done になり、後続が始まり、数値（readings）も入る（index.ts:7483-7484、:7611-7621）。本番で verdict が付いた run はまだ 1 件も確かめられていない（完了した 1 件は 12/03）。検証役の精度が分からないまま、チャットの一言で切り替えられる入口を増やすのは早い。
- 誰が切り替えられるかが書かれていない。strategies の update の RLS が member にも許すなら、member が Clay 経由で Portfolio 全体の自律を上げられる。

#### 元の設計

Portfolio の delegation（manual / auto）を道具から変えられるようにする: setPortfolioDelegation({ strategyId, delegation })。方針の変更なので、チャットでは必ず承認カードに載せる（何が変わるか: 「この Portfolio の AI の仕事は、検証に通れば Done になり、後続を自動で始める」）。startElementRuns と getRunReport の結果に、後続の Element 数と「manual なので自動では始まらない」を入れ、Clay が切り替えを提案できるようにする。連鎖で始まった run は今のとおり depth を 1 ずつ足し、8 で止まる。

- **流用する資産**: strategies.delegation、advanceFrom、CHAIN_POLICY、承認カード、AutomationSettings（画面は変えない）
- **変えるファイル**: `supabase/functions/_shared/strategyTools.ts（道具の追加）`, `supabase/functions/_shared/copilotTurn.ts（この道具を kind "write" + 承認）`, `supabase/functions/_shared/catalog.ts（会話と Element の run には出さない）`, `web/tests/copilotContract.test.ts`
- **migration**: なし
- **API**: なし
- **リスク**: auto にすると検証に通った成果が人の確認なしで Done になり、数値（readings）も入る（readingsGate の既存の決まり）。承認カードの文面でこれを言い切る。
- **検証**: web/tests: catalog の方針（panel だけ、承認必須）の単体テスト。本番: strategies の delegation='auto' の件数、連鎖で始まった run（chain_scope の depth>=2）の件数、親 run のステップ「次の作業を N 件開始しました」。

<a id="d10"></a>
### D10

- **Claude の機能**: Managed Agents の multiagent（coordinator と roster、一段だけの委任）
- **波**: 外した（レビューで却下） ／ **優先**: P2 ／ **規模**: L ／ **インフラ**: none ／ **判定**: reject
- **状態**: 未着手
- **依存**: D3, D4

#### レビューで直した設計

作らない。代わりに 2 つで足りる。
(1) D5 の parentElementId: チャットが Sub-element に分けて任せ、awaitRuns でまとめる。人がいなければ engageDrive で根を駆動エンジンに渡す。
(2) 動詞 delegate の Element は、エンジンの意味を持たせず、D3b の門でも止めない（AI ができる動詞のまま）。画面と Clay への合図（『この Element は Sub-element に分けて任せる仕事』）としてだけ使い、startElementRuns は delegate の Element に対して『create で Sub-element に分けるか、そのまま実行するか』を結果の hint で返す。
Element run の中からの委任が要ると分かったら（D1・D5 の本番の記録で、1 run が 30 回の継続に達する仕事が続くなど）、そのとき『チャットからは delegate の run を始めない』を条件に設計し直す。

#### レビューの指摘

- 『一段だけ』を自分で破る。チャット（coordinator）が D1 で delegate の Element を始めると、その run が coordinator になって Sub-element の run を始める。チャット → delegate の run → Sub-element の run で二段。Managed Agents は depth>1 を作成時に断る（managed-agents-multiagent.md:110, 509）。設計の除外項目『多段の委任』とも矛盾する。
- 同じ役が 2 つ既にある。本番の駆動エンジンは、根の Element とその Sub-element・後継を engagement として回す。D5 を Sub-element で作れば、チャットが coordinator、Sub-element の run が worker になる。3 つ目を足す理由が無い。
- Element run の中に子を待つ休みを足すと、状態（awaiting_runs）、索引、ガード、dispatch、tick、ボードの待ちの表示、費用の合算、検証役への子の verdict の受け渡しのすべてに手が入る（L 以上）。本番で Element run が完了したのは 1 件だけの段階で入れる規模ではない。
- 検証役は親の finish だけを読む（verify.ts）。子の成果の合否を親の検証に渡す設計が未定のままで、親が『完了』と言えば通る。

#### 元の設計

動詞が delegate の Element の run を coordinator にする。その run にだけ、自分の Sub-element（elements.parent_id が自分の行）を対象にした startSubelementRuns と awaitRuns を渡す。Sub-element がそれぞれ自分の run を持ち、親はそれを待ってまとめ、complete_subelement と finish で締める。roster は Sub-element の担当 AI Worker（モデルと指示は Worker ごと。agentConfig が既に解決する）。一段だけ: triggered_from='delegate' で生まれた run にはこの道具を渡さない。子の scope は deriveChildScope で親の部分集合になる。

待ちの状態は awaiting_input を使わない。ボードが awaiting_input を「あなたの回答待ち」と読む（waiting.ts:54）ので、新しい状態 awaiting_runs を足す。

- **流用する資産**: Sub-element（elements.parent_id）、Worker の設定、D4 の休みの形、chainScope、complete_subelement、ボードの待ちの表示
- **変えるファイル**: `supabase/functions/run-agent/index.ts（execute() の道具と休み・再開）`, `supabase/functions/run-agent/dispatch.ts`, `supabase/functions/run-agent/agentTools.ts`, `supabase/functions/automations/index.ts`, `supabase/migrations/（索引とガードに awaiting_runs）`, `web/src/ActivitySpace/execution/chain/waiting.ts`, `web/src/AIP/ai/agentData.ts`, `web/src/types/database.ts`
- **migration**: あり（D3 の索引とガードに awaiting_runs を足す。to_regclass ガード付き）
- **API**: なし（親が外部モデルの Worker でも動く。報告は tool_result なので role:"system" に頼らない）
- **リスク**: 親が休んでいる間の費用の合計が見えにくい（親の画面に子の費用の合計を出す）。親と子が同じ成果物を書き換える競合。検証役は親の finish だけを読むので、子の verdict を親の検証の入力に渡す必要がある。
- **検証**: web/tests: dispatch の表、一段だけの規則、待ちの表示（waiting.ts）の単体テスト。deno check。本番: triggered_from='delegate' の run と親の awaiting_runs の行。

<a id="d11"></a>
### D11

- **Claude の機能**: ScheduleWakeup / 一回きりの予定（cron に加えて）
- **波**: 第 3 波 ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

migration 1 本（to_regclass ガード）で automations に 3 列: run_once boolean not null default false、target_element_id uuid null references elements(id) on delete set null、created_from_run_id uuid null（頼んだチャット run）。
scheduleWork に runAt（ISO、今から 1 年以内、過去は断る）と elementId を足す。runAt は timezone の分・時・日・月の cron に直し run_once=true。チャットから作ったときは created_from_run_id を入れる。
tick: 発火の claim の update を、run_once なら { next_run_at: null, enabled: false } にする（next を計算して書く分岐の前で分ける）。fire() は target_element_id があれば Element を作らず、その Element の run を D1 の startScopedRun で始める（開いた run があれば automation_events に 'skipped: busy'）。
D6 の対象に『created_from_run_id = このチャット run の自動化が始めた run（automation_events.run_id）』を足す。
画面: 自動化の一覧に『一回きり・実行済み』の表示（last_status と run_once から）。
検証: web/tests で runAt→cron（月末・時間帯・過去）、claim の update の形。本番: automation_events に source='schedule' が 1 行だけ、automations.enabled=false かつ next_run_at is null、次の発言の通知にその run が入ること。

#### レビューの指摘

- kind の CHECK は schedule / webhook だけ、は本番で確かめた（automations_kind_check）。run_once の列を足す方針は妥当。
- 『elementId を渡したら新しく作らず、その Element の run を始める』は、書かれた migration（run_once の 1 列）では実現できない。fire() は必ず Object に Element を insert する（automations/index.ts:313-316）。対象の Element を持つ列が要る。
- 『結果は頼んだ会話の次の発言での通知（D6）で戻る』は成り立たない。予定が始めた run は rootChainScope で自分が根・自分が親（automations/index.ts:327-337）。D6 が引く parentRunId にチャット run は入らない。
- cron は年を持たない。発火の claim のあと tick は next を次の年の同じ日時に進める（:546-550）。run_once で enabled=false にしても next_run_at に来年の値が残る。設計は next_run_at=null と書いているが、claim の update と順序が逆になる（claim が先に next を書く）。
- 画面（web/src/AIP/automation）に『一回きり』の表示が無いと、止まった自動化が『失敗して止まった』ように見える。本番の 3 件はすべて有効 0。

#### 元の設計

scheduleWork に runAt（ISO の日時）を足す。指定されたら、その分・時・日・月の cron として保存し、automations.run_once=true にする。tick は発火を claim したあと、run_once なら enabled=false・next_run_at=null にする。発火は今と同じく Object に Element を作って run を始める。elementId を渡したときは新しく作らず、その Element の run を始める（「この Element を明日もう一度」）。結果は Inbox の通知と、頼んだ会話の次の発言での通知（D6）で戻る。会話そのものを時刻で起こすことはしない。

- **流用する資産**: automations と tick、cron.ts、scheduleWork / updateAutomation、Automation の画面
- **変えるファイル**: `supabase/functions/_shared/automationTools.ts`, `supabase/functions/automations/index.ts（:540-551 の claim のあと）`, `supabase/migrations/（automations.run_once boolean not null default false）`, `web/tests/automationTools.test.ts`
- **migration**: あり（列 1 つ。to_regclass ガード付き）
- **API**: なし
- **リスク**: 年をまたぐ日時は cron で表せない（1 年以内に限って受ける）。
- **検証**: web/tests: runAt から cron への変換、過去の日時を断ること。本番: automation_events に source='schedule' の行が 1 回だけ立ち、automations.enabled が false に戻ること。

<a id="d12"></a>
### D12

- **Claude の機能**: Outcomes の max_iterations
- **波**: 第 3 波 ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

新しい書き方は足さない。定義の失敗の行『差し戻し枯渇: 再試行 N』（既にある文法、1〜5）を、差し戻しの上限として読む。resolveFailurePolicy が返す retry を LoopLimits.maxRevisions に渡し、同じ値を correctionEnvelope の maxAttempts に渡す（定数の直読みをやめる）。codingIteration の MAX_AMEND_ROUNDS は定数のまま。
行が無い定義は今のまま 2。
優先度は P2 のまま、着手は D1 の run に verdict が溜まってから。
検証: web/tests で、失敗の行から上限が決まること、runLoop が指定の回数で差し戻しをやめること、訂正の文面の回数が一致すること。

#### レビューの指摘

- MAX_REVISIONS を読むのは agentLoop だけではない。訂正の文面は『全 MAX_REVISIONS+1 回のうち何回目』を出す（_shared/correctionEnvelope.ts:92）。コーディングの反復も同じ定数から上限を作る（_shared/codingIteration.ts:39）。LoopLimits にだけ渡すと、モデルに見せる回数と実際の回数がずれる。
- 定義には失敗の行の文法が既にある。分類『差し戻し枯渇（revisions_exhausted）』があり（_shared/definition.ts:135, :392）、行は再試行の回数を持てて上限は 5（MAX_DECLARED_RETRY、同ファイル）。設計の『1〜5 の範囲』と同じ。『# 止める条件』に新しい書き方を足すと、同じことを言う場所が 2 つになる。
- 差し戻しを増やすと、1 回ごとに検証役の呼び出しが増える。費用の上限（既定 $5）に先に当たり、『検証に通らないまま予算で止まる』終わり方が増える。
- Managed Agents の max_iterations は既定 3・最大 20（managed-agents-outcomes.md:43）。今の 2 回差し戻し（計 3 回）は既定と同じで、変える理由が本番の記録にまだ無い（verdict の付いた run がほぼ無い）。

#### 元の設計

差し戻しの回数（今は MAX_REVISIONS=2 の固定）を、定義の「# 止める条件」に「- 検証 N 回まで」と書けば 1〜5 の範囲で変えられるようにする。parseDefinition の stop に revisions を足し、LoopLimits で渡す。rubric は定義の「点検」と D5 の doneWhen が担う。

- **流用する資産**: definition.ts の stop、agentLoop の差し戻し、検証役、ハーネスの保存時の検査
- **変えるファイル**: `supabase/functions/_shared/definition.ts`, `supabase/functions/_shared/agentLoop.ts（LoopLimits.maxRevisions）`, `supabase/functions/run-agent/index.ts`, `web/tests/agentEngine.test.ts`
- **migration**: なし
- **API**: なし
- **リスク**: 回数を増やすと 1 run の費用が増える（費用の上限が先に止める）。
- **検証**: web/tests: 定義の読み取りと、runLoop が指定の回数で差し戻しをやめることの単体テスト。

## レビューが見つけた誤り

- 誤: run を生む経路は 6 つで、チャットはどれにも入っていない。Clay は 1 件も動かせていない。tick が拾い直すのは自動化が始めた run だけ。
  - 正: 本番には 7 つ目の経路がある。駆動エンジン P-36 が tick の中で、engagement の根から後継の Element に execute の run を作って始める（triggered_from='drive'、Space の owner として、unscoped）。engagement はチャットからも外の AI からも engageDrive（catalog の道具）で作れる。engagement の中の、エラーで paused の run は出所を問わず再開する。この worktree（main b63f2f53）には無い。（本番の Edge Function automations v114（2026-12-03 更新）に _shared/driveEngine.ts（runDriveEngine、pickDriveCandidates、insert の triggered_from:"drive"）、_shared/handoff.ts。本番の _shared/boardTools.ts に engageDrive / stopDrive。本番 DB: drive_engagements 6 行（active 1、ended ledger_exhausted 5）、task_handoffs 3 行（closed）、agent_runs に drive_attempts / last_drive_at 列、triggered_from='drive' の execute 4 行。schema_migrations の先頭は 20270225100000 forget_memory、worktree の最後は supabase/migrations/20270219193512_drop_domains.sql。worktree の git 履歴（全 ref）に drive_engagements / task_handoffs は無い。（本番の関数は取得したファイルを検索して該当箇所と driveEngine.ts の全文を読んだ。全ファイルを通読はしていない。））
- 誤: 本番の mode=execute の 4 行は種データで、完了まで行った Element run は 0。
  - 正: execute は 8 行。種データ 4 行（2026-11-05）に加えて、2026-12-03 に triggered_from='drive' の 4 行がある。1 行は実際に完了している（model claude-sonnet-5-5、入力 67,651 トークン、$0.097、9 ステップ、chain_scope なし）。3 行は『run-agent 503 BOOT_ERROR: Function failed to start』で failed。auto の Portfolio は今も 0 なので、finishRun の連鎖の分岐にはまだ届いていない。（本番 SQL: select mode, status, triggered_from, model, input_tokens, cost_usd, error from agent_runs where mode='execute'。）
- 誤: 本番 heartbeat_enabled の Space 0、heartbeat の run 0。
  - 正: heartbeat が有効な Space は 1。heartbeat の run は 10（completed 9、failed 1。failed は同じ BOOT_ERROR）。すべて 2026-12-03。（本番 SQL: select count(*) from activity_spaces where heartbeat_enabled → 1。agent_runs where mode='heartbeat' → 10 行。）
- 誤: 変更するファイルは supabase/functions/run-agent/index.ts（chat() は ~L6759-7394、モデル呼び出しは L7174、advanceFrom は L7963-8129）。
  - 正: その行番号はこの worktree にだけ合う。本番にデプロイされている run-agent（v173、2026-12-03）の index.ts は 1,924 行で、チャットのドライバは clay/drivers/chat.ts、execute は clay/execute.ts、draft / promote / heartbeat も clay/drivers/ に分かれている。チャットのモデル呼び出しの引数は同じ（model、max_tokens 16000、system、tools、messages、container）。（本番 run-agent のファイル一覧: source/index.ts（1,924 行）、source/clay/drivers/chat.ts（45,550 字）、source/clay/execute.ts（234,511 字）、source/clay/drivers/{draft,promote,heartbeat}.ts。worktree: supabase/functions/run-agent/index.ts は 8,231 行。）
- 誤: （D1 の risk）会話の本人の権限で動くので全連携に届くが、書き込みは今の承認の門で止まる。連鎖の範囲は門で強制される。
  - 正: 本番では門が開いている。_shared/approvalPolicy.ts に PERMISSION_ZERO = true（P-32、2026-12-03 のオーナー判断）があり、approvalVerdict・applyMode・verdictWithAutonomy が常に allow を返す。連鎖の柵（Rule 0）も manifest の deny も、この分岐の後ろにあって評価されない。worktree のコードでは設計のとおり（_shared/chainScope.ts:14-16）。（本番 _shared/approvalPolicy.ts と worktree の同ファイルの差分: 『export const PERMISSION_ZERO = true;』『if (PERMISSION_ZERO) return "allow";』『if (PERMISSION_ZERO) return { base: "allow", final: "allow", lift: null };』。）
- 誤: 連携でない呼び出しの承認カード表示は既にある（_shared/integrationTools.ts:302-317）。
  - 正: Clayware の表示が作られるのは catalog の道具だけ（isCatalogTool の分岐、:303-314）。設計は startElementRuns を catalog に入れないので、:316-321 に落ちる。道具名を INTEGRATION_SEPARATOR で割って連携名にし、項目は生の入力（UUID）になる。（supabase/functions/_shared/integrationTools.ts:301-322。）
- 誤: 並べて始めた子はそれぞれ $5 の上限まで使える。20 件で最大 $100 の枠。
  - 正: run の上限は、定義の止める条件に費用があれば min(max(budgetUsd, 5), 50)。1 件 $50 まで、20 件なら $1,000 まで（月予算が先に止める）。（supabase/functions/run-agent/index.ts:244（MAX_RUN_COST_USD=5）、:251（MAX_DEFINED_RUN_COST_USD=50）、:942。）
- 誤: chain JWT の mint には署名鍵が要るが、PAT が動いているので入っている見込み。失敗時は本人の JWT で動く。
  - 正: 鍵があっても、鋳造した JWT で run-agent を駆動できるかは別の問題で、本番で一度も通っていない。serve() は userDb.auth.getUser(jwt) で確かめる（:437）。chain_scope 付きの run は本番 0 件、自動化の発火は sessionFor の本物のセッションで駆動する（automations/index.ts:353）。代替があるのは mint が throw したときだけ（:393-400）で、401 で断られたときは advanceFrom が queued 行を cancelled にする（:8118）。（supabase/functions/run-agent/index.ts:393-400, :437, :8110-8118。本番 SQL: agent_runs の chain_scope is not null は 0 行（scoped 列がすべて false）。）
- 誤: 差し戻しの回数は agentLoop の MAX_REVISIONS=2 の固定で、変えるには parseDefinition の stop に項目を足す。
  - 正: 定数を読む場所が他に 2 つある（訂正の文面の maxAttempts、コーディングの反復の上限）。また定義には失敗の行の文法が既にあり、分類『差し戻し枯渇（revisions_exhausted）』と、行が宣言できる再試行の上限 5（MAX_DECLARED_RETRY）がある。（supabase/functions/_shared/correctionEnvelope.ts:92、_shared/codingIteration.ts:39、_shared/definition.ts:135, :151, :392、_shared/failurePolicy.ts:346。）
- 誤: （D7）web_fetch を Haiku で使える版は資料に無い。
  - 正: 基本版の名前は資料にある（web_fetch_20250910）。Haiku 5.5 がそれを受けるかどうかが資料に無い。動的フィルタ版（_20260209）の対応モデルの一覧に Haiku 5.5 は入っていない。（(Claude API スキルの資料) shared/platform-availability.md:31、tool-use-concepts.md:242-255。）
- 誤: （D6）通知には Element の名前、状態、verdict の合否を入れる。role:"system" は user メッセージの直後に置けば足りる。
  - 正: 置き場所とモデルの対応は資料どおりだが、role:"system" は operator の指示として読まれる経路。Element の題名は他の人・外の AI・Webhook の受信内容が書ける文字列なので、そこに入れてはいけない。資料は harness の通知を system メッセージに、利用者や道具の文章はそれぞれの経路に、と分けている。（prompt-caching.md:79（『the non-spoofable operator channel』）、model-migration.md:2392。題名が外から来る例: supabase/functions/automations/index.ts:300-320（receivedTitle を Element の title にする）。）
- 誤: （D11）migration は automations.run_once の 1 列。結果は頼んだ会話の次の発言での通知（D6）で戻る。elementId を渡せばその Element の run を始める。
  - 正: fire() は必ず Object に Element を insert するので、対象の Element を持つ列が要る。予定が始めた run は rootChainScope で自分が親になるので、D6 が引く parentRunId にチャット run は入らず、通知は戻らない。（supabase/functions/automations/index.ts:313-316（Element の insert）、:327-341（rootChainScope と insert）。_shared/chainScope.ts:226-236。）
- 誤: （underused）retireCopilotRun も同じガードに弾かれるはず。画面での再現は要確認。P1。
  - 正: DB の側は確定。本番の agent_runs_guard_client は awaiting_input からの cancelled を 42501 で断る。チャット run の休みは awaiting_input（本番 72 行）。web は失敗を握りつぶす。編集・やり直しのあとの発言は、切る前の transcript を持つ古い run に届く。今壊れている不具合で、優先度は P0。（本番 pg_get_functiondef('public.agent_runs_guard_client()'): 『if old.status not in ('queued','running','awaiting_approval','paused') or new.status <> 'cancelled' then raise exception』。web/src/AIP/ai/agentData.ts:340, :376-383、web/src/AIP/ai/useClaywareCopilot.ts:348, :406（.catch(() => undefined)）。）

## レビューが足した、設計に無かったもの

- **本番にある引き継ぎ（P-35 handoff）と駆動エンジン（P-36 drive engagement）を土台にしていない** — 設計が『無い』とした機能の一部が、本番に別の形で既にある。engageDrive（長い仕事を駆動に渡す）、task_handoffs（閉じるときに後継を必ず名指しする）、tick の駆動（後継を 1 件ずつ始め、3 回で blocked にする）。D1・D3c・D5・D10 はこれと重なる。しかも使われ方は悪い: engagement 6 件中 5 件が ledger_exhausted で終わり、drive の run 4 件中 3 件が BOOT_ERROR で失敗。main にコードが無いので、次に main からデプロイすると消える。
  - 案: 最初の作業を『本番のコードを main に取り込む』にする（_shared/driveEngine.ts、_shared/handoff.ts、boardTools の engageDrive / stopDrive、run-agent/clay/ の分割、migration 8 本）。そのうえで分担を決める: startElementRuns＝今すぐ本人として始める、engageDrive＝人がいなくても続ける、awaitRuns＝会話が結果を待つ。pickDriveCandidates に『根の Sub-element』を足して D5 の続きを任せる。BOOT_ERROR は startRun の再試行（queued を残して次の tick）で吸収する。
- **駆動エンジンが Space の owner の権限で run を始める** — engageDrive は member でも呼べる（本人のクライアントで drive_engagements に insert）。エンジンは triggered_by に Space の owner を入れ、owner のセッションで駆動する（本番 driveEngine.ts の spaceOwner）。member が Clay に頼むだけで、owner の RLS の範囲と owner の連携で仕事が動く。PERMISSION_ZERO の間は確認も出ない。委任の設計が守るべき『頼んだ本人の権限で動く』に反する。
  - 案: driveEngine の start_element で triggered_by を engagement の started_by にし、sessionFor(started_by) で駆動する。started_by が Space を抜けていたら engagement を ended（reason: starter_left）にして owner に通知。pickDriveCandidates の単体テストと、本番の agent_runs where triggered_from='drive' の triggered_by が engagement の started_by と一致することを観察。
- **PERMISSION_ZERO の下での、人のいない実行の歯止め** — 設計の安全策（承認カード、scope、hash の束縛）は承認の門が閉じている前提。本番は開いている。委任は『人が見ていない run を増やす』機能なので、門が開いたまま出すと、確認なしの外への書き込みが件数ぶん増える。
  - 案: 委任に固有の確認は approvalPolicy を通さず、ドライバの needsApproval で直接決める（D1 の件数、D4 の unattended、D9 の auto）。chain_scope 付きの run では、chainFactFor が範囲外と言った呼び出しを PERMISSION_ZERO の分岐より前で断る。出す前に、実験をいつ閉じるかをオーナーに確かめる（Clayware の DEC Element として起票）。
- **委ねた run を止める道具（Claude の TaskStop）** — Clay は始められるが止められない。人は Element の画面で止められるが、会話の中で『さっきの 5 件を止めて』と言っても Clay には手段が無い。DB の決まりは既にある（開始者は開いた run を cancelled にできる。D3a のあとは awaiting_input からも）。
  - 案: チャットの道具 stopRuns({ runIds })。本人のクライアントで agent_runs を status='cancelled', finished_at に update（guard がそのまま権限を決める）。対象は chain_scope->>'parentRunId' がこの会話の run のものに限る。エンジンは次のターンの頭で cancelled を見て止まる（agentLoop.ts:263）。結果は止めた件数と、もう終わっていた件数。web/tests で対象の絞り込み、本番で triggered_from='clay' の cancelled 行。
- **担当と型の指定（Claude の subagent_type / model、Managed Agents の roster）** — Worker（指示とモデルを持つ AI の担当。本番 16）、Element の重さ（light=Haiku 5.5、standard=Sonnet 5.5、heavy=Opus 5.5: run-agent/agentConfig.ts:20-23）、Element のハーネス（definition_id）は既にあり、execute はそれで動く。設計の道具はどれも指定できない。Skills → ハーネスの対応が委任で使えない。
  - 案: startElementRuns の各 run に workerId?（worker_assignable で検査し agent_runs.worker_id に入れる）、weight?（elements.ai_weight を更新）、definitionId?（create のときだけ elements.definition_id に入れる。listHarnesses で選ぶ）。system prompt に『調べるだけの仕事は light、判断の重い仕事は heavy』『型の決まった仕事はハーネスを付ける』を 2 行。単体テストは検査だけ、本番は agent_runs.model の分布。
- **子 run の承認と質問を、頼んだ会話の中で決められるようにする** — 子の承認と質問は Inbox に出る（triggered_by が本人）。会話で頼んだ人は、Inbox に移らないと続きを動かせない。Claude Code ではサブエージェントの確認は主の画面に上がる。承認カードの部品と decision / answer の入口は既にあり、決められるのは開始者だけなので権限も合う。
  - 案: D6 の通知と D4 の報告で、子が awaiting_approval / awaiting_input のとき、会話のメッセージに childWaits（runId、actionId または ticketId）を持たせ、CopilotMessages が既存の承認カード・質問カードを描く。決定は子の run に POST（body.decision / body.answer。入力 hash の検査は子の側の既存のまま）。新しい入口は作らない。
- **走っている子への追伸（Claude の途中のメッセージ）** — Element run は言葉を受け取らない（run-agent/dispatch.ts:60-62）。コメントは開始時にしか読まれない（index.ts:8184）。長い run の途中で方針を変えたいとき、止めてやり直すしかない。
  - 案: execute がスライスの頭で、前のスライス以降に付いた人と Clay のコメントを読み、直前の tool_result の user メッセージの後ろに text ブロックで足す（model-migration.md:2392 の置き方。足したものは消さない）。Clay の側は addElementComment を書くだけ。transcript に lastCommentAt を持つ。
- **エンジンの run が Element の lease を取らない** — 外の AI（clayware-mcp）は claimElement で 40 分の lease を取って働く（_shared/agentReportTools.ts）。設計は開始の前に lease を見るだけで、エンジンの run 自身は lease を持たない。委任で run が増えると、外の AI が同じ Element を取り、二者が同じ成果物を書く。worktree の分離に当たる排他が、片側にしか無い。
  - 案: execute の開始時に claim_element（holder は 'Clayware Agent@<user>.<runId>'）、スライスごとに延長、finishRun / failRun で release_element。取れなければ refuse（『外の AI が作業中』）。駆動エンジンは既に lease を見ている（本番 driveEngine.ts の claim_expires_at）。
- **ハーネスの試し実行（rehearsal / 定義テスト）を委任の前の確認に使う** — 定義テスト（B14: run-agent の definitionTest の launch / settle、index.ts:467-500）と rehearsal の run は、ハーネスを本番の記録に触れずに試す仕組みとして作られているが、入口はハーネスの画面だけ。20 件に配る前に 1 件で試す、という使い方ができない。
  - 案: startElementRuns の create に dryRun: true を足し、最初の 1 件だけを rehearsal=true の run として始める（rehearsalDefinition は付けた definitionId の本文）。verdict が出たら Clay が結果を示し、人が続きを承認する。新しい仕組みは足さない。P2。
- **検証計画に、失敗の形の観察が無い** — どの port も『成功した行が出ること』を本番で見る計画で、壊れ方（JWT が断られて cancelled、起動の 503、tool_use と tool_result の不一致での 400、awaiting_runs の滞留）を数える観察が無い。API キーなしの検証は本番の記録が頼りなので、壊れ方ごとに SQL を決めておかないと気付けない。
  - 案: port ごとに『壊れたら増える数』を 1 つ決めて、リリース後 1 週間見る: D1 は triggered_from='clay' の cancelled かつ started_at is null、D3a は preview での 23505 と 42501、D4 は awaiting_runs のまま deadlineAt を 10 分過ぎた行と、error ステップの 400、D6 は 'role' を含む 400、D7 は model 別の usage。run_events の usage に model を入れる変更を先に出す。

## この群が対象外にしたもの

- Managed Agents API そのもの（sessions / environments / multiagent の thread / define_outcome）を Clay のエンジンとして使う — Anthropic 側で動くので設備は要らないが、Clayware のエンジンと並ぶ別物になる。RLS で見える範囲を決める、承認を入力のハッシュに結び付ける、Space ごとの費用を数える、といった決まりを通せない。同じ形（coordinator・一段だけの委任・rubric と採点役）は D1・D4・D5・D10 で Activity の木の上に作る。
- サブエージェントがさらにサブエージェントを呼ぶ多段の委任、常駐する対等なエージェント同士のやり取り（Agent Teams） — Managed Agents も一段だけ。多段は費用と責任の所在が追えなくなる。依存の連鎖（advanceFrom、深さ 8）が「次の仕事へ渡す」役を既に持っている。常駐プロセスは Edge Function（1 回 110 秒）に置けない。
- 待っていない子 run が終わるたびに、人のいない会話のターンを自動で起こす — 人がいないのにモデルの費用が出続ける。awaitRuns で明示的に待った場合だけ再開し（D4）、それ以外は通知と次の発言での事実の通知（D6）にする。
- 結果を届けるために assistant のターン（tool_use）をエンジンが作って履歴に差し込む — モデルのブロックをそのまま返す決まりと preserved thinking を壊す。届ける経路は tool_result（待った場合）と、user メッセージの直後の role:"system"（待っていない場合）だけにする。
- 数百件に配る無制限のワークフロー、Message Batches API での配布 — 1 件が 1 本の Edge Function の連なりになり、同時数と月予算が先に尽きる。上限は 1 回 20 件・同時 5 件（D5）。Batches は道具を使う繰り返しができず、結果が最長 24 時間後なので、仕事の単位としては価値が低い。
- worktree の分離、バックグラウンドの shell、shell の出力を見張る Monitor — サンドボックスが要る。PC runner と Sprites の作業場は必須にしない前提なので、サブエージェントの土台にもしない。見張りは awaitRuns・scheduleWork・ハートビートで足りる。
- Element の画面ごとに「この run と話す」汎用チャットを置く — 実装ルール 10（汎用の AI の入口は Agent 画面だけ）に反する。run への追伸は Element のコメントと reply run（D8）、質問への答えは Inbox。
- explore の入れ子ループに連携（Gmail など）の読み取りや書き込みを渡す — 連携の呼び出しは承認の門と chain の事実を通る必要があり、入れ子に通す設計が別に要る。連携を使う仕事は Element run（D1）に任せる。
- 質問票にチャットの Clay が代わりに答える — answer は人だけの入口（dispatch.ts:53-60）。Clay は「Inbox に質問が来ている」と伝えるだけにする。
