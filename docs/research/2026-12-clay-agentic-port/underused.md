# 作ったのに使われていない機能（underused）

[計画の概要](../2026-12-clay-agentic-port.md)に戻る。各項目は「レビューで直した設計」が正。元の設計は経緯と細部のために残す。

## 現状（設計時の調査）

- この checkout（HEAD b63f2f53、2026-12-03 13:20 UTC）は本番より古い。本番には「drive」（Space が自分で Element を選んで実行を始める仕組み）ほか 9 本の migration が入っているが、ソースがここに無い。以下の設計は取り込み後に drive と突き合わせる必要がある（要確認）。
  - 根拠: 本番 supabase_migrations.schema_migrations の末尾: 20270219200000 integration_secret_oauth_clear_guard 〜 20270225100000 forget_memory（drive_engine / drive_engagements / task_handoffs / mechanism_registry / connection_retest を含む）。ローカル supabase/migrations の末尾は 20270219193512_drop_domains.sql。リポジトリ全体を grep しても drive_states は 0 件。本番 drive_states 7 行（running 4 / exhausted 3）、drive_engagements 6 行、agent_runs.triggered_from='drive' 4 行。
- pg_cron の tick は生きていて毎分 200 を返している。自動化が一度も動いていないのはインフラの問題ではない。
  - 根拠: cron.job jobid 6 'automations-tick' schedule '* * * * *' active=true。cron.job_run_details: succeeded 39,680 / failed 1（2026-11-06〜12-03）。net._http_response 直近 361 件すべて status 200、body は {fired:0, scheduled:0, resumed:0,...}。tick 本体は supabase/functions/automations/index.ts:514-923。
- automations の 3 行はすべて Clay のチャットが作り、同じ日にチャットが止めたもの。最初の発火時刻より前に無効化されたので automation_events は 0。
  - 根拠: automations 3 行: kind=schedule、enabled=false、definition_id null、workflow あり、created_at=updated_at=2026-11-30、last_fired_at null。copilot の agent_run_steps: scheduleWork 成功 3・失敗 1、updateAutomation 3、listAutomations 1。scheduleWork は enabled:true で insert する（_shared/automationTools.ts:204-209）、止めるのは updateAutomation（同 55-68, 228-256）。
- エンジンが実際に回した Element の実行は本番で 1 件だけ。lead が見た「4 件・0 トークン」は種データで、モデル以前にエンジンを通っていない。
  - 根拠: mode=execute は 8 行。2026-11-05 の 4 行は status='succeeded'（エンジンに無い状態名。エンジンは completed / awaiting_review / failed）、model null、triggered_from null、transcript null、agent_run_steps 0 行、4 行が 0.5 秒以内に insert され started_at が created_at より前。2026-12-03 の 4 行は triggered_from='drive': 1 行だけ completed（入力 67,651 / 出力 2,250 トークン、$0.097、9 ステップ、冒頭 2 ステップが「連携 GitHub / Google Drive は接続が必要」、outcome=partial、verdict.result='unchecked' reason='outcome-not-completed'）。
- 2026-12-03 17:26〜17:28 UTC に run-agent が起動できず、drive の実行 3 件と heartbeat 1 件が失敗のまま終わった。デプロイ後の確認は clayware-api しか見ていない。
  - 根拠: agent_runs.error = 'run-agent 503: {"code":"BOOT_ERROR","message":"Function failed to start (please check logs)"}'（execute 3 行・heartbeat 1 行、step_count 0、drive_attempts 1）。.github/workflows/deploy-functions.yml:151-159 の Smoke test は clayware-api の GET / だけ。run-agent には認証前に答える ping がある（run-agent/index.ts:423-425）が CI は使っていない。
- 画面からの Element 実行・plan mode・reply・連鎖は入口があるのに本番で 0 件。
  - 根拠: agent_runs に triggered_from in (board, detail, comment) 0 行、plan_mode=true 0 行、rehearsal=true 0 行、chain_scope 非 null 0 行、reply_to 非 null 0 行。入口: Element ページの「Delegate to AI」（web/src/ActivitySpace/execution/element/ElementDetailView.tsx:647-657, 662-677）、「Plan first」チェック（agent/DelegateToAiForm.tsx:53, 109-120）、カードの ▶（board/ElementCard.tsx:375-378）→ ExecutePlanDialog が開いた瞬間に plan run を始める（agent/ExecutePlanDialog.tsx:112-119）、コメントの @AI（ElementDetailView.tsx:1149、agent/commentAgent.ts:33-52）。
- AI 担当の Element は Clayware のエンジンではなく外の AI（MCP 経由の Claude Code）が片付けている。'measure' 154 件はその測定用の run。
  - 根拠: element_assignees×workers: ai_agent 担当 152 件（done 112）に対しエンジン実行 1 件。mode='measure' 154 行（2026-11-29〜12-01、tokens 0、step 0）。作るのは MCP の beginMeasuredRun だけ（_shared/runMeasurement.ts:7-18, 83、clayware-mcp/tools.ts:42-43）。run_events: measure の tool_call 314（71 run）、measurement_closed 130。run_outcomes 50 行 = measure 47 + draft 3、human_signal は全部 'none'。ai_config を持つ AI Worker 4 件（runner:'claude-code' は連鎖と自動化の対象外: run-agent/index.ts:7983-7985、automations/index.ts:243）。
- Clay のチャットから Element の実行を始める道具が無い。チャットがドライバ側で別の run を始める前例は start_promotion だけ。
  - 根拠: _shared/catalog.ts:57-112 の CATALOG に run を始める道具は無い。run-agent/index.ts:6896-6899 と 818-826（startPromotionRunFromTool: 道具が行を作り、ドライバが本人の JWT で run-agent を叩く）。agent_runs の insert ポリシーは triggered_by=本人 かつ Element が見えれば通り、triggered_from に CHECK 制約は無い（本番 pg_policy / pg_constraint）。
- チャットでは Clayware 自身の道具の削除・一括変更が承認カード無しで走る。承認の仕組み（agent_actions・input_hash）は連携の道具にしか掛かっていない。
  - 根拠: _shared/catalog.ts:161-164（panel: effects に delete）。_shared/copilotTurn.ts:326-327（kindOf はカタログ道具を 'board'、needsApproval は連携の verdict だけ）。本番 agent_actions は 1 行（2026-11-05 の種データ、pending）で、実行された承認は 0。一方 approvalDisplayForCall はカタログ道具のカードをすでに描ける（_shared/integrationTools.ts:302-322）。
- チャットのエラーの大半は、読み込まれていない道具を引数を当てずっぽうで呼んだもの。直し方を伝えるエラー文にスキーマが入っていない。
  - 根拠: copilot の agent_run_steps: error addElementComment 21、gmail_*__gmail_search 18、bulkUpdateElements 2 など。run_events: tool_result outcome='schema_violation' 13（6 run）。panel の core は 16 個だけ（catalog.ts:157, 163）で addElementComment・listConnections・remember・listRuns・scheduleWork は defer。schemaViolationMessage は「スキーマに合わせて直して」とだけ返す（_shared/validateArgs.ts:108-110）。
- ハーネスは一度も仕事に結び付いていない。Element にハーネスや重さを付ける入口が Planner の適用と試走画面にしか無い。
  - 根拠: definitions 7 行（うち 6 行はカタログ由来 source_id あり）。elements.definition_id 非 null 0/485、strategies.definition_id 0/30、activity_spaces.default_definition_id 0/7、elements.ai_weight 非 null 0/485。setElementDefinition / setElementAiWeight の呼び元は web/src/hooks/initiativeMissionData.ts:267-269 と AIP/harness/TryDefinition.tsx:39 だけ。updateElement の道具に definitionId / aiWeight は無い（_shared/boardTools.ts を grep して 0 件）。エンジンは読む側だけ持つ（run-agent/index.ts:916-917、agentConfig.ts:20-24、loadDefinition 7749-7777）。
- 依存の連鎖（終わったら次の AI Element を始める）は全 Portfolio が manual のため一度も動かない。delegation を変える道具も無い。
  - 根拠: strategies 30 行すべて delegation='manual'。body.advance は 'auto' のときだけ始める（run-agent/index.ts:454、elementDelegation 7810-7818）。_shared/strategyTools.ts に delegation は 0 件（UI は strategy/initiative/mission/MissionPanels.tsx など）。
- 後段の規律（質問チケット・段階的自律・ブレーカー・補償・検証器の較正・制約の下書き・定義テスト・昇格）は全部、連携に書き込む Element 実行からしか記録が生まれない。実行が 1 件なので全部 0。
  - 根拠: question_tickets 0、autonomy_grants 0、autonomy_changes 0、breaker_trips 0、write_compensations 0、integration_call_log 0、command_track_records 0、verifier_calibration 0、constraint_drafts 0、definition_revision_candidates 0、definition_tests 0、promotion_drafts 0、planning_constraints 0。ask_question は execute だけの道具（run-agent/index.ts:1502, 2334-2340、dispatch.ts:76-78）。
- 補償（undo）は実行が増えても発火しない。undo を宣言した連携の定義が一つも無く、チャットは記録だけして補償の周回を持たない。
  - 根拠: undo を扱うのは _shared/connectorManifest.ts と connectorDraft.ts だけ。唯一の first-party manifest である _shared/gmailManifest.ts は verify と reversibility だけ（104-105, 120-121）で undo 無し。_shared/copilotTurn.ts:364-378（「A chat turn has no failure settle of its own, so no pass ever fires for these rows」）。
- 連携は 8 件中 1 件しか通っていない。予定・実行・承認のどれも、連携が切れている限り実地で試されない。
  - 根拠: integrations: github(mcp) connected 1、github(mcp) oauth_required 1、gmail 3（oauth_expired / auth_failed / 未テスト）、google-drive 2（oauth_expired / auth_failed）、ai-drafted 1（無効）。failure_modes: credential_test/auth_failed 35 回。connection_asks 13（expired 10、pending 2、dismissed 1）。integration_drafts 8（rerouted 7、awaiting_input 1、有効化 0）。
- heartbeat は設計どおり動いている。待ちが無ければモデルを呼ばないので 0 トークン。ただし知らせるだけで、仕事は始めない。
  - 根拠: heartbeat_enabled の Space 1 件。2026-12-03 に 30 分おき 10 回: completed 9（ステップ「ハートビート: 待ちはありません」、tokens 0）、failed 1（BOOT_ERROR）。点検は決定的で候補があるときだけモデルを呼ぶ（run-agent/index.ts:6513-6540）。heartbeatSystemPrompt は「あなたは実行しません」（6112-6122）。待ちの読み取りは readHeartbeatSignals（6147-）。
- 記憶は使われ始めているが、チャットの「できること」に書かれておらず、昇格（記憶 → ハーネス）は条件に合う記憶が 1 件しか無い。
  - 根拠: memories 8 行（active: durable 4 + episode 2、forgotten 1、superseded 1）、memory_uses 3。copilot の recall_memory 6、remember 成功 1・失敗 1。COPILOT_SYSTEM_PROMPT の「できること」（_shared/copilotTurn.ts:49-60）に記憶の行は無い。昇格の候補は Space の durable な procedure だけ（_shared/promotion.ts:387-396）で該当 1 行。
- Portfolio の会話・Planner の適用・gap 点検は本番で 0 件。Planner の下書きを木に落とす処理はブラウザ側にしか無く、チャットからは呼べない。
  - 根拠: agent_runs に mode='converse' 0 行（web/src/hooks/strategyConversationData.ts:107-108 が作る）。strategy_gap_checks 0。plan-initiative は下書きを返すだけ（plan-initiative/index.ts:1-8）で、Object・Element・依存・ハーネス・重さを作るのは web/src/hooks/initiativeMissionData.ts:235-275。ai_weight / definition_id が全 Element で null なので AI 向けの計画が適用された形跡も無い。
- 画面ごとの AI（Note・Sustainment の読み取り・Canvas・Slides）と外からの入口（CLI・MCP）は使われている。PC runner は誰も動かしていない。
  - 根拠: note_ai_usage 21（structure 19）、sustainment_ai_usage 58、widgets kind='generated-app' 4、decks 5（chat あり 1）、canvas_skills 0。personal_access_tokens 1（last_used_client='clayware-cli'、2026-12-02）、oauth_client_access 3。assets 4（script 2 / ai_agent 2、last_seen 2026-10-29 と 11-05）、asset_calls 0。runner は sdk/node の常駐プロセスが要る（run-agent/runnerTools.ts:1-7、index.ts:1332-1337）。
- AI の設定画面（ハーネス・自動化・連携・heartbeat・記憶）はすべて Settings の中にあり、サイドバーからは直接開けない。
  - 根拠: web/src/Function/settings/SettingsView.tsx:22-25, 86-87（HarnessesPanel / ConnectorsSettings）、Function/automation/AutomationSettings.tsx ← SettingsView、Function/settings/ActivitySpaceSettings.tsx（HeartbeatSettings / MemorySettings / ApprovalModeSection）。web/src/Frame/viewRegistry.ts:57-76 に automations / harness の view は無い。
- モデル・API の負債（1）: 単価と古いモデル id。
  - 根拠: _shared/aiPricing.ts:6 Sonnet 5.5 の cacheRead 0.2（参照資料 shared/models.md:89 は $0.10）。aiPricing.ts:7 Haiku 5.5 は 0.1/0.5 固定（同 :91 は入力 100K 超で $0.50/$2.50。cacheRead は資料に無く要確認）。summarize-note/index.ts:163 と draft-object/index.ts:166 は claude-haiku-4-5-20251001（前世代。AGENT_MODELS に無く費用を記録しない）。integration-test/index.ts:104 は claude-sonnet-4-5（models.md では Deprecated・2026-11-30 退役）で、404 は 'reachable' に落ちる（同 :113）。
- モデル・API の負債（2）: 強制 tool_choice と手書き fetch。
  - 根拠: 強制 tool_choice: summarize-note/index.ts:167、draft-object/index.ts:172（Haiku 4.5 なので今は通るが Sonnet/Opus 5.5 に上げると 400）、automations/index.ts:206（Haiku 5.5 は受けるが thinking を飛ばす: model-migration.md:2310）。plan-initiative は強制をやめて再試行で補っている（plan-initiative/index.ts:463-466）。SDK を使わず fetch で anthropic-version 2023-06-01 を直書き: plan-initiative:362-366、strategy-gap:167-177、code-changes:456-466、note-ai:129-143、summarize-note:155-170、draft-object:158-175、automations:173-176、_shared/sustainmentReading.ts:259、generate-widget-app:80-84、generate-icon:76。
- モデル・API の負債（3）: 計量・refusal・fallback・effort の不揃い。
  - 根拠: 費用を記録せず月次予算にも入らない: summarize-note、draft-object、plan-initiative、slides-chat、generate-widget-app、generate-design、generate-icon、clayware-copilot（各 index.ts に costOf / cost_usd が 0 件。予算の集計元は agent_runs と sustainment_ai_usage: run-agent/budget.ts:31, 38）。refusal を見ない: summarize-note、draft-object、plan-initiative、clayware-copilot。fallbacks は generate-design:80-81、slides-chat:131-132、generate-widget-app:82-83、generate-icon:76-78 だけ。チャットは effort 指定なし（run-agent/index.ts:7174-7182。Sonnet 5.5 の既定は high）、Element 実行は medium（4255）、会話・起草・昇格・heartbeat は low（5017, 5460, 6002, 6643）。cache_control は run-agent と copilotTurn だけ。
- チャットは実際に使われている唯一の AI 入口で、費用もここに集中している。
  - 根拠: mode='copilot' 79 run、入力 17.4M / 出力 24.4 万トークン、$23.06、ステップ 923。ai_sessions 66。よく使う道具: getElement 67、addElementComment 36、setLabelColor 33、updateElement 28、findByText 28、listElements 23、listObjects 21、listConnections 18。

## 作ったのに使われていないもの

- **自動化（予定）** — 壊れてはいない。チャットで作って同じ日に止めた試し打ちだけ。作っても最初の発火まで何も見えず、試しに今すぐ動かす手段がチャットに無い（手動起動は Settings の画面だけ: web/src/hooks/automationData.ts:187）。発火の前提（Space に Clayware 内で動く AI Worker がいること: automations/index.ts:289-290）は作るときに確かめていない。連携が切れていて頼める定常業務が無い。
  - 根拠: automations 3 行・enabled 0・automation_events 0。tick は毎分 200（cron.job 6）。チャットの scheduleWork 3 回成功。_shared/automationTools.ts:36-52, 204-209、automations/index.ts:540-551, 256-360。
  - 直し方: UND-06: チャットに runAutomationNow と発火の履歴を足し、作った直後に一度試す流れを作る。scheduleWork で AI Worker の有無も警告する。
- **Webhook の自動化** — チャットからは意図的に作れない（トークンを会話に載せないため: _shared/automationTools.ts:12-14）。画面は Settings の奥。受けた先で動かす連携も切れている。
  - 根拠: kind='webhook' の行 0。入口は automations/index.ts:935-952、画面は Function/automation/AutomationBuilder.tsx（Settings 内）。
  - 直し方: チャットには載せない（除外）。listAutomations が Webhook の行と直近の受信結果を読めるようにする程度に留める（UND-06）。
- **Space の heartbeat** — 動いている。ただ待ち（承認・質問・止まった実行）そのものが生まれていないので知らせる中身が無い。待ちの読み取り（readHeartbeatSignals）は heartbeat 専用で、チャットで「何が止まっている？」と聞いても使えない。
  - 根拠: 1 Space で有効、12/03 に 10 回、9 回は「待ちはありません」で 0 トークン。run-agent/index.ts:6474-6720。
  - 直し方: UND-07: readHeartbeatSignals を _shared に出し、読み取り道具 listWaitingWork としてチャットに出す。
- **plan mode（先に計画だけ作って一括承認）** — Element の実行自体が画面から一度も始められていない。チャットからは実行を始められない。
  - 根拠: plan_mode=true の run 0。_shared/planMode.ts、DelegateToAiForm.tsx:109-120、ExecutePlanDialog.tsx:112-119。
  - 直し方: UND-01: startElementRun に planFirst を持たせ、既存の plan run と承認カードをそのまま使う。
- **試走（rehearsal）と定義テスト** — 定義テストは終わった実 run から切り出す（run-agent/index.ts:468-484）ので、元になる run が無い。試走の入口は Settings の奥で、昇格の流れからしか自動では始まらない。
  - 根拠: rehearsal=true 0、definition_tests 0。_shared/rehearsal.ts、_shared/definitionTests.ts、AIP/harness/TryDefinition.tsx（Settings › Harnesses）。
  - 直し方: 新しい入口は足さない。UND-01・UND-05 で実 run とハーネスの結び付きが生まれれば材料ができる。
- **検証器と verdict の記録** — 検証器は outcome=completed の finish にだけ掛かる。唯一の実行は道具が無く partial で終わった。
  - 根拠: verdict 付き run 1（result='unchecked'）。pass / fail は 0。run-agent/index.ts:3454-3524、4542-4562。
  - 直し方: 連携の復旧と UND-01。検証結果をチャットで読めるようにする（UND-07 の listRuns / getRunEvidence）。
- **段階的自律（autonomy grants）** — 材料が連携コマンドの承認記録と outcome。連携への書き込みが一度も承認を通っていない。
  - 根拠: autonomy_grants 0、autonomy_changes 0、command_track_records 0。_shared/autonomy.ts、AIP/connectors/CommandPermissions.tsx。
  - 直し方: 変更なし。実行が流れ始めれば tick が勝手に計算する（automations/index.ts の autonomyRecords）。
- **サーキットブレーカー** — 連携コマンドの呼び出し記録が 0。チャットの連携呼び出しにはブレーカーが掛かっていない（breakerHold は execute だけ: index.ts:4273）。
  - 根拠: breaker_trips 0、integration_call_log 0。_shared/breakers.ts、run-agent/index.ts:3554-3583。
  - 直し方: 今回は足さない。チャットにも掛けるかは実行が流れてから判断する（要確認）。
- **補償（undo）** — 宣言が無いので記録が生まれない。チャットは記録しても補償の周回を持たない。
  - 根拠: write_compensations 0。undo を宣言する manifest が無い（gmailManifest.ts:104-121）。copilotTurn.ts:364-378。
  - 直し方: UND-11: Gmail のラベル変更に undo を宣言し、チャットに「直前の書き込みを取り消す」道具を足す。
- **質問チケット** — ask_question は Element 実行だけの道具で、実行が 1 件。
  - 根拠: question_tickets 0。_shared/questionTickets.ts、Inbox の QuestionTicketInboxCard（ActivitySpace/home/InboxView.tsx:144-166）。
  - 直し方: UND-01 で実行が増えれば使われる。チャット本人への問いは選択肢カード（UND-14）で、チケットにはしない。
- **Element の reply（コメントで AI に話しかける）** — 起動がブラウザの Element ページのコメント欄だけ。Clay やMCP が addElementComment で「@AI」と書いても何も起きない。AI 担当の多くが claude-code runner で、その場合は dispatch に渡すだけ（ElementDetailView.tsx:1136-1147）。
  - 根拠: mode='reply' の run 0。ElementDetailView.tsx:1149、commentAgent.ts:33-52。
  - 直し方: UND-01 の startElementRun に instructions を持たせ、チャットから同じ「追加の指示つきで実行」を出せるようにする。コメントからの自動起動はサーバーに移さない（費用の発生を人の操作に留める）。
- **ai_weight（軽い / 標準 / 重いでモデルを選ぶ）** — 設定する場所が Planner の適用だけ（initiativeMissionData.ts:269）。Element の画面にも道具にも無い。
  - 根拠: 0/485。run-agent/agentConfig.ts:20-24、index.ts:916-917。
  - 直し方: UND-05: updateElement / createElements に aiWeight、「Delegate to AI」に重さの選択を足す。
- **PC runner と assets** — 人の PC で常駐プロセスを動かす必要がある。今は誰も動かしていない。
  - 根拠: assets 4（最後に見えたのは 10-29 と 11-05）、asset_calls 0。run-agent/runnerTools.ts、asset-relay/index.ts。
  - 直し方: 必須にしない（除外）。ページを読む用途は web_fetch で足りる。
- **昇格の下書き（記憶 → ハーネス）** — 候補は Space の durable な procedure だけで 1 件。本人が「定常化して」と言ったときだけ start_promotion を呼ぶ決まり。remember が defer で失敗もしている。
  - 根拠: promotion_drafts 0。_shared/promotion.ts:387-406、memoryTools.ts:64-78、run-agent/index.ts:5641-。
  - 直し方: UND-13: 記憶をチャットの「できること」に書き、remember / recall_memory を core に入れる。昇格の条件は変えない。
- **制約の下書き・検証器の較正・outcome の記録** — tick は毎分回っているが、材料になる「verdict が付き、人が受け入れた / 差し戻した実行」が無い。
  - 根拠: constraint_drafts 0、verifier_calibration 0、run_outcomes 50（measure 47 + draft 3、human_signal 全部 none）、outcome_rollups 8。_shared/constraintDrafts.ts、verifierCalibration.ts、outcomeCollector.ts。
  - 直し方: 変更なし。UND-01 以降に材料が生まれる。チャットから人の反応を記録する別経路は作らない（Element を閉じる・差し戻す操作がすでに信号になる）。
- **測定 run（mode='measure'）** — 使われている。MCP 経由の外の AI がテストケースの Element に対して開く開発用の測定で、利用者の機能ではない。24 件は endMeasuredRun されず（closed 130）、tick の 30 分タイムアウトで閉じる。
  - 根拠: 154 行、2026-11-29〜12-01。_shared/runMeasurement.ts。
  - 直し方: チャットには出さない（除外）。
- **実行の証拠を読む道具（listRuns / getRunEvidence / getCaseEvidence）** — defer で、プロンプトの「できること」に書かれていない。聞くべき実行も無かった。
  - 根拠: チャットでの呼び出し 0。_shared/runEvidence.ts:30-57、catalog.ts:48, 98。
  - 直し方: UND-07: listRuns を core に入れ、「実行が何をしたか・なぜ止まったか」をプロンプトに書く。
- **Portfolio の会話・Planner・ExecutePlan** — Portfolio の画面を開いて会話を始め、Planner に渡し、Execution タブで適用する、と段が多い。チャットからは Planner を呼べず、適用はブラウザ側のコードにしか無い。
  - 根拠: mode='converse' 0。plan-initiative/index.ts、hooks/initiativeMissionData.ts:140-290、agent/ExecutePlanDialog.tsx。
  - 直し方: UND-08: チャットから下書きを取り（draftPortfolioPlan）、createElements の拡張で適用する。
- **strategy-gap（Portfolio の抜けの点検）** — Portfolio ページのパネルを開いて押したときだけ動く。
  - 根拠: strategy_gap_checks 0。strategy-gap/index.ts、strategy/initiative/StrategyGapPanel.tsx。
  - 直し方: UND-08 に含める: checkPortfolioGap として同じ関数をチャットから呼ぶ（結果は strategy_gap_checks に残る）。
- **note-ai / summarize-note / draft-object** — note-ai は使われている。残り 2 つは古いモデルで計量も無く、使われているか分からない。
  - 根拠: note_ai_usage 21。summarize-note と draft-object は利用記録を残さない。summarize-note/index.ts:163-167、draft-object/index.ts:166-172。
  - 直し方: UND-04・UND-12: claude-haiku-5-5 と構造化出力に替え、費用を記録する。チャットには出さない（Note は createNote / writeNote で足りる）。
- **slides-chat / generate-widget-app（Canvas）/ generate-design** — 画面の中では使われている。費用が月次予算に入っていない（Opus 5.5 を effort high で呼ぶ箇所あり: generate-design/index.ts:78-82）。
  - 根拠: decks 5、generated-app 4、canvas_skills 0。slides-chat/index.ts:126-140、generate-widget-app/index.ts:66-98。
  - 直し方: UND-12 で計量だけ揃える。チャットからは呼ばない（除外: 現実の課題解決が主で、創作は対象外）。
- **公式ハーネスのカタログ（Discover）と例外カタログ** — 導入はされたが、どの Element・Portfolio・自動化にも結び付いていない（definition_id がどこも null）。
  - 根拠: catalog_items 18（definition 13 / exception 5）、導入済みの定義 6、space_exception_installs 0。web/src/Frame/DiscoverModal.tsx、AIP/harness/ExceptionCatalog.tsx。
  - 直し方: UND-05: チャットと「Delegate to AI」からハーネスを選んで結び付けられるようにする。listHarnesses は core にある。
- **CLI・SDK・clayware-api・clayware-mcp** — 使われている。むしろ AI の仕事はここを通って外で片付いている。外の AI から Clay の実行を始めることはできない（external は start_promotion も除外: catalog.ts:193-197）。
  - 根拠: PAT 1（clayware-cli、12-02 使用）、oauth_client_access 3、measure run 154。sdk/cli/clayware.mjs、clayware-api/index.ts、clayware-mcp/。
  - 直し方: 変更なし。startElementRun は external に出さない（Space の予算を外の AI が使い始めるため）。
- **依存の連鎖と chain scope** — auto に切り替えた Portfolio が無い。切り替えは Portfolio の画面だけで、道具に無い。
  - 根拠: chain_scope 付き run 0、strategies.delegation 全部 manual。run-agent/index.ts:7963-8140、_shared/chainScope.ts。
  - 直し方: UND-09: updateInitiative に delegation を足し、auto にするときは承認カードを通す。
- **承認（agent_actions）と承認モード** — 承認が掛かるのは連携の書き込みだけで、連携が動いていない。チャットで実際に起きている危ない操作（削除・一括変更）には掛かっていない。
  - 根拠: agent_actions 1 行（種）、実行済み 0。activity_spaces.approval_mode は全 Space 'auto'。_shared/approvalPolicy.ts、AIP/connectors/ApprovalModeSection.tsx。
  - 直し方: UND-03: カタログの削除と大量更新を同じ承認の待ちに載せる。
- **連携と接続の起草（drafter）** — OAuth の期限切れと認証失敗が放置されている（credential_test/auth_failed 35 回）。起草は 7 件が既存プリセットへの付け替え（rerouted）で終わり、1 件は質問待ちのまま。Google の更新トークンが切れる原因は未確認（要確認）。
  - 根拠: integrations 8 中 connected 1。integration_drafts 8（有効化 0）。connection_asks 13（expired 10）。run-agent/index.ts:5217-。
  - 直し方: コードより先に人が接続し直す必要がある。本番に入っている connection_retest（ソース未取り込み）と propose_connection のカードを使う。チャット側は UND-02 で gmail_search などの引数エラーを直す。

## 項目

<a id="und-01"></a>
### UND-01

- **Claude の機能**: サブエージェント（Task ツール）・バックグラウンドエージェント・plan mode
- **波**: — ／ **優先**: P0 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 一部済（D1 と同じ）。

#### レビューで直した設計

_shared/runStartTools.ts に startAgentRun と同じ規則を純粋関数 startRunPlan として置く（開いている run があれば返す / 人の動詞は断る / runner:'claude-code' は dispatch に回す / 1 メッセージ 3 件まで）。道具 startElementRun（衝突を避けるなら名前は runElementWithAi）は userDb で insert する（列の権限に plan_mode まで入っている: 20261207090000_plan_mode.sql:22。activity_space_id は trg_agent_runs_stamp_space が埋める）。起動はチャットのドライバが run-agent に { runId } を POST し、応答を await する（202 はすぐ返る）。5xx なら行を cancelled にして error を残し、失敗を道具の結果として返す。プロンプトの「できること」には「多段階の長い仕事は、根の Element に startElementRun をしてから engageDrive」と 1 行書く。出すのは panel だけ（conversation・element・external は except）。検証: web/tests/runStartTools.test.ts（startRunPlan）、aipCatalog.test.ts（panel だけに出ること）、deno check。本番では triggered_from='copilot' かつ input_tokens>0 の行が増えること、error に 'run-agent 5' を含む cancelled 行が残ることを見る。

#### レビューの指摘

- 引用した行番号はすべて古い。run-agent/index.ts は今 1346 行で、ドライバは run-agent/clay/drivers/*.ts と clay/execute.ts に移っている。startPromotionRunFromTool は index.ts:671-679、チャット側の呼び出しは clay/drivers/chat.ts:255-257。
- startPromotionRunFromTool を写すと void fetch(...).catch(()=>{}) になり、応答を待たない（index.ts:674-678）。run-agent が 503 BOOT_ERROR を返しても行は queued のまま残り、誰も気づかない。queued で止まった行を tick が拾い直すのは triggered_from='automation' だけ（automations/index.ts:557-559）。web が拾い直すのは同じ人が開いたときだけ（web/src/AIP/ai/agentData.ts:181-185）。
- drive はもうソースにある。_shared/driveEngine.ts、migrations 20270224100000_drive_engagements.sql、そして engageDrive / stopDrive がカタログの道具として panel に出ている（_shared/boardTools.ts:563-589, 1485-1523）。drive は engagement の後継と、止まった run だけを始める（driveEngine.ts:216-260, 298-321）。根の Element そのものは始めない。だから startElementRun は今も要るが、engageDrive と組み合わせる前提で設計し直す必要がある。
- 道具の名前 startElementRun は web の関数名とぶつかる（agentData.ts:226。run-agent/index.ts:1160 付近のコメントもこの関数を指している）。
- web の startAgentRun（agentData.ts:170-224）は、開いている run を返す・23505 で再試行・開始に失敗したら取り消す、をすでに持っている。道具側でこの規則を作り直すと二重になる。

#### 元の設計

Clay のチャットから Element の AI 実行を始める道具 startElementRun をカタログに足す（area: execution、effect: write）。入力は { elementId, instructions?, planFirst?, workerId? }。実行器は本人の JWT で (1) Element を読む（RLS が範囲を決める）、(2) action が judge / decide / approve / answer なら断る、(3) 担当の AI Worker が runner:'claude-code' なら「dispatch に渡す仕事」と返して始めない、(4) 開いている run があればその id と状態を返す、(5) agent_runs に { element_id, triggered_by: 本人, triggered_from: 'copilot', status: 'queued', mode: 'execute', prompt: instructions, plan_mode: planFirst } を insert する。起動は start_promotion と同じくチャットのドライバ側で run-agent に { runId } を POST する（道具は JWT を持たない）。チャットは完了を待たず、「始めました。結果は Element と Inbox に出ます」と返す。1 メッセージで始められるのは 3 件まで。出すのは panel だけ（conversation・element・external は except）。planFirst=true は既存の plan run になり、計画の承認は ExecutePlanDialog と Inbox の既存カードで行う。チャットの返事には CreatedEntity に kind 'run' を足して、Element のカードに実行の状態の印を出す。

- **流用する資産**: agent_runs の insert ポリシーと agent_runs_one_open_per_element、run-agent の start 入口（dispatch.ts）、startPromotionRunFromTool の型（run-agent/index.ts:818-826）、plan mode（_shared/planMode.ts・ExecutePlanDialog）、質問チケットと Inbox、承認、検証器、AgentRunPanel の表示、月次予算（budget.ts）
- **変えるファイル**: `supabase/functions/_shared/runStartTools.ts（新規: 道具の定義と純粋な判定 startRunRequestOf）`, `supabase/functions/_shared/catalog.ts（登録、ENTRY_POLICIES の except）`, `supabase/functions/run-agent/index.ts（chat の execute ラッパ 6889-6900 付近に起動を足す）`, `supabase/functions/_shared/copilotTurn.ts（「できること」に 1 行）`, `supabase/functions/_shared/createdEntities.ts`, `web/src/AIP/ai/CreatedEntityCard.tsx`, `web/src/AIP/ai/copilotToolCards.ts`, `web/tests/aipCatalog.test.ts`, `web/tests/runStartTools.test.ts（新規）`
- **migration**: 不要。triggered_from に CHECK 制約は無く、insert ポリシーは triggered_by=本人 と Element の可視で通る（本番 pg_policy で確認済み）。
- **API**: 新しい API パラメータは無し。始まった実行は既存の Element 実行の呼び出し（beta.messages.create、output_config.effort 'medium'）をそのまま使う。
- **リスク**: チャットの一言で 1 件最大 $5 の費用が発生する → 件数上限と月次予算で抑える。本番の drive エンジンと同じ Element を取り合う → 一意インデックスが二重起動を防ぐが、drive の選び方との整合は取り込み後に要確認。チャットの transcript には道具の結果が 1 つ足されるだけで追記のみ。
- **検証**: web/tests: startRunRequestOf の単体テスト（人の動詞を断る、開いている run を返す、claude-code Worker を断る、件数上限）、aipCatalog.test.ts で panel にだけ出ること。deno check run-agent。本番: select count(*) from agent_runs where triggered_from='copilot' and mode='execute' and input_tokens>0、plan_mode=true の行、question_tickets の行が生まれること。

<a id="und-02"></a>
### UND-02

- **Claude の機能**: Tool search / defer_loading（道具の遅延読み込み）
- **波**: — ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 済（tools-01 / tools-02 と同じ）。

#### レビューで直した設計

未コミットの差分（toolArgsGate / schemaHint / core の拡張）を UND-02 の実装とみなして仕上げ、テスト web/tests/toolArgsGate.test.ts と aipCatalog.test.ts を通す。(c) は落とす。加えて、ai_session の transcript にその会話が始まったときの core の版（ENTRY_POLICIES.panel.core のハッシュ）と、defer を外した連携の一覧を保存し、同じ会話の中ではそれを使い続ける。新しい core は新しい会話から効かせる。listRuns も core に足す（UND-07）。検証: 純粋関数のテストと deno check。本番では run_events の outcome='schema_violation' と、同じ tool_use の直後にある再呼び出しが成功した割合を見る。

#### レビューの指摘

- (a)(b) はこのブランチの未コミットの差分ですでに作られている。validateArgs.ts に schemaHint / signatureOf / ArgCheck が入り、toolLoading.ts に toolArgsGate、agentLoop.ts に argumentsProblem の門、catalog.ts の panel core に addElementComment・listElementComments・addElementAssignee・listWorkers・createObject・updateObject・listConnections・getRecentActivity・search・recall_memory が入った。index の行には引数の名前が載り、copilotTurn.ts は連携が DEFER_AFTER 以下なら defer を外す（git diff）。これを知らずに作り直すと衝突する。
- (c) の tool_addition は、門がすでに定義を返すので要らない。preserved-thinking-migration.md:197-199 によると、tool_addition は user メッセージの後にしか置けず、server tool の結果で終わる止まった assistant ターンの直後では 400 になる。チャットは web_search と code_execution を使うので、この条件に当たりやすい。
- core を変えると「キャッシュを一度作り直す」だけでは済まない。defer の道具は、どこからも参照されていないうちは比較される接頭辞の外にある（preserved-thinking-migration.md:197）。core に移すと接頭辞が変わり、会話の途中でデプロイを挟んだ会話では、それより前の thinking が無効になる（強制されるアカウントでは 400）。未コミットの差分にある「連携が少なければ defer を外す」も同じで、会話の途中で連携が増減すると接頭辞が変わる。
- integrationTools.ts の「必須引数エラーの箇所は要確認」は、もう解けている。toolArgsGate が、リモート MCP には 'required' だけを掛ける（copilotTurn.ts 差分の argumentsProblem）。

#### 元の設計

(a) スキーマ違反の返事にその道具の input_schema（必須項目と型）を JSON で添える。読み込まれていない道具を当てずっぽうで呼んでも、次の一手で正しい引数に直せる。連携の道具の必須引数エラーにも同じ形で添える（該当箇所は要確認）。(b) panel の core を本番の利用頻度で組み直す: addElementComment・listConnections・addElementAssignee・listSustainments・remember・recall_memory・listRuns を core に足す（16 → 23 個）。core の変更はデプロイ時に一度だけキャッシュを作り直す。(c) 任意: 読み込まれていない defer の道具が呼ばれたら、次のモデル呼び出しの前に role:'system' のメッセージで tool_addition（tool_reference）を追記して定義を出す。追記だけなので transcript の規律は保つ。

- **流用する資産**: validateArgs / schemaViolationMessage、catalogIndex、ENTRY_POLICIES.core、run_events の schema_violation 記録
- **変えるファイル**: `supabase/functions/_shared/validateArgs.ts`, `supabase/functions/_shared/catalog.ts（302-303 の返事、161-164 の core）`, `supabase/functions/_shared/integrationTools.ts（必須引数エラーの文。箇所は要確認）`, `web/tests/aipCatalog.test.ts`, `web/tests/copilotContract.test.ts`
- **migration**: 不要
- **API**: (a)(b) は無し。(c) は beta ヘッダ mid-conversation-tool-changes-2026-07-01 または inline-tools-2026-09-15 と、messages[] に追記する { role: 'system', content: [{ type: 'tool_addition', tool: { type: 'tool_reference', name } }] }（Sonnet 5.5 対応。SDK 0.110.0 の型と tool search との併用は要確認）
- **リスク**: core を増やすとキャッシュされる接頭辞が約 7 道具ぶん長くなる（毎回の cache read が少し増える）。スキーマを添えるとエラー文が長くなるが、失敗の往復が減る。
- **検証**: web/tests: schemaViolationMessage が required と properties を含むこと、toolsFor('panel') の core の一覧。deno check。本番: run_events の outcome='schema_violation' と agent_run_steps の type='error'（addElementComment / gmail_search）がデプロイ後に減ること。

<a id="und-03"></a>
### UND-03

- **Claude の機能**: 権限ルール（ask）と hooks の PreToolUse
- **波**: 外した（P-32） ／ **優先**: P0 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

catalog.ts に純粋関数 panelAsks(tool, input) を置く。effectOfCall が 'delete' のとき、bulkUpdateElements の ids が 10 件以上か status が終端のとき、updateInitiative で delegation を 'auto' にするとき（UND-09）に true を返す。copilotTurn は kindOf を「連携か panelAsks の対象なら 'write'」にし、needsApproval を「verdict の ask または panelAsks」にする。カードは、ドライバが pending を作る前に userDb で対象の title と件数を読み、ApprovalDisplay.fields に入れる。askReason は panel 用の固定値（例: 'delete'）にし、rememberable:false。承認モードが free でもこの判定はモードを通さない。input_hash の拘束は今の decision の道（decision.ts の applyDecision）をそのまま使う。検証: panelAsks の単体テスト（deleteElement・tableData の delete・ids 12 件・updateElement は false）と copilotContract.test.ts。本番では agent_actions.tool in (deleteElement, bulkDeleteElements…) の行と、その status が approved / rejected / executed になることを見る。

#### レビューの指摘

- 行番号が古い。kindOf / needsApproval は今 _shared/copilotTurn.ts:343-344、approvalDisplayForCall は integrationTools.ts:306-321。
- approvalDisplayForCall がカタログ道具に付ける askReason は、decideCall('element', ...) から作られる（integrationTools.ts:313-315）。panel の削除にそのまま使うと理由がずれる。catalogOperation は name / title / body しか見ない（catalog.ts:226-230）ので、deleteElement { id } のカードには対象の名前が出ない。名前を出すには読み取り（I/O）が要り、「名前と件数を足すだけ」では済まない。
- チャットには breakerHold が無い（execute.ts:2769 にしか無い）ので、kindOf を 'write' にしても breaker は効かない。これは問題ではないが、'write' にすると verdictOf や recordPolicyApproval が連携の項目（integration_id）を前提にしていないか、確かめる必要がある（要確認）。
- 丸ごと置き換える bulkUpdateElements の status=done / cancelled は handoff の門を通る（boardTools.ts:1423-1439）。件数だけでなく、終端にする一括更新も聞くべき。

#### 元の設計

チャットで Clayware 自身の道具の削除と大量更新を、連携の書き込みと同じ承認の待ちに載せる。copilotTurn の kindOf が、削除しうるカタログ道具（DELETES、tableData / widgetBoard / campaignMeasure、bulkUpdateElements、bulkDeleteElements）を 'write' と答え、needsApproval(call) が effectOfCall(tool, input)==='delete'、または bulkUpdateElements の件数がしきい値（例: 10 件）以上のときに true を返す。待ちは既存のループがそのまま作る（pending の束 → agent_actions に input_hash つきで記録 → チャットの承認カード → decision 入口で照合）。カードは approvalDisplayForCall がすでにカタログ道具を描けるので、消す対象の名前と件数を足すだけ。Space の承認モードが free でも削除は必ず聞く。プロンプトの「削除の前に了承を得る」は「カードが出る」に書き換える。

- **流用する資産**: agentLoop の承認の待ち（350-367）、agent_actions と input_hash、decision 入口（run-agent/index.ts:544-553）、approvalDisplayForCall（integrationTools.ts:302-322）、effectOfCall（catalog.ts:127-133）、チャットの承認カード UI
- **変えるファイル**: `supabase/functions/_shared/copilotTurn.ts（326-327）`, `supabase/functions/_shared/catalog.ts（承認が要る呼び出しの純粋な判定 panelAsks を足す）`, `supabase/functions/_shared/integrationTools.ts（カードの項目）`, `web/tests/copilotContract.test.ts`, `web/tests/aipCatalog.test.ts`
- **migration**: 不要
- **API**: 無し
- **リスク**: 削除のたびに 1 往復増える。承認の待ちは追記だけなので preserved thinking は保たれる。期限切れの承認は tick がすでに片付ける（automations/index.ts:371-）。
- **検証**: web/tests: panelAsks が deleteElement・tableData の delete・件数の多い bulkUpdateElements で true、updateElement で false。deno check。本番: agent_actions に tool が deleteElement などの行ができ、status が approved / rejected になること。

<a id="und-04"></a>
### UND-04

- **Claude の機能**: モデル移行と単価の整合（model-migration / models）
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

(1) aiPricing の Sonnet 5.5 の cacheRead を 0.1 にし、web/tests に costOf の期待値テストを足す。(2) Haiku 5.5 の段は costAt に足すが、cacheRead は要確認として、資料が確かめられるまで input と同じ値にしておく（予算は早めに止まる側に倒す）。(3) summarize-note / draft-object / automations の言い換えを output_config.format（json_schema、additionalProperties:false）に替え、tools と tool_choice を外す。refusal を見る。(4) integration-test の Anthropic プリセットは GET /v1/models で 200 / 401 / 403 を見る。検証: 純粋関数のテストと deno check。本番では、Edge Function のログで 400 が出ないことと、agent_runs.cost_usd を run_events の usage_delta から計算し直した値とを突き合わせる（請求書は見られないので）。

#### レビューの指摘

- Sonnet 5.5 の cacheRead を 0.1 に直す点は正しい（shared/models.md:96。aiPricing.ts:6 は 0.2）。
- Haiku 5.5 の cacheRead 0.01（aiPricing.ts:7）は資料に無い（要確認）。100K の境目が、キャッシュ分を含めたプロンプト全体で数えるのかも要確認。
- integration-test の接続テストは、モデルを差し替えるより GET /v1/models の方がよい。トークンを使わず、Sonnet 5.5 は thinking が常に on なので max_tokens:1 が通るかも分からない（要確認）。退役した claude-sonnet-4-5 の 404 が 'reachable' に落ちる、という指摘は正しい（integration-test/index.ts:104-113）。
- summarize-note と draft-object の Haiku 4.5 は今も Active（models.md:75）。急ぐ理由は「壊れているから」ではなく「計量が無いから」。

#### 元の設計

今ずれている値を直す。(1) aiPricing の Sonnet 5.5 の cacheRead を 0.1 にする。(2) Haiku 5.5 は入力 100K トークン超で $0.50 / $2.50 になるので、costAt に段を足す（cacheRead は要確認）。(3) summarize-note と draft-object を claude-haiku-5-5 に上げ、強制 tool_choice をやめて構造化出力にする（note-ai と同じ形）。(4) integration-test のモデル接続テストは退役済みの claude-sonnet-4-5 をやめ、その接続に設定されたモデル名（Worker の ai_model）か DEFAULT_AGENT_MODEL を使う。(5) automations の制約の言い換えは強制 tool_choice のままだと thinking を飛ばすので、同じく構造化出力に替える。

- **流用する資産**: _shared/aiPricing.ts の AGENT_MODELS / costAt、note-ai の strictSchema と output_config の書き方（note-ai/index.ts:137-141）
- **変えるファイル**: `supabase/functions/_shared/aiPricing.ts`, `supabase/functions/summarize-note/index.ts`, `supabase/functions/draft-object/index.ts`, `supabase/functions/integration-test/index.ts`, `supabase/functions/automations/index.ts（158-228）`, `web/tests/aiPricing の既存テスト（無ければ新規）`
- **migration**: 不要
- **API**: model: 'claude-haiku-5-5'、output_config: { format: { type: 'json_schema', schema } }（tool_choice と tools を外す）、max_tokens は thinking のぶん余裕を持たせる。温度などのサンプリング指定は送らない。
- **リスク**: Haiku 5.5 はトークナイザが新しく同じ文で約 30% 多く数える（models.md:91）ので max_tokens を見直す。構造化出力のスキーマは additionalProperties:false が要る。
- **検証**: web/tests: costOf の期待値（Sonnet 5.5 の cache read、Haiku 5.5 の 100K 境界）。deno check 各関数。本番: agent_runs.cost_usd の合計と Anthropic の請求の差が縮むこと、Note の要約と Object の下書きが 200 を返すこと（Edge Function のログ）。

<a id="und-05"></a>
### UND-05

- **Claude の機能**: Skills（仕事のやり方の読み込み）とサブエージェントごとのモデル選択
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: UND-01

#### レビューで直した設計

新しい道具 setElementHarness { elementId, definitionId|null, aiWeight? } を area 'harness' に置く。こうすると element 入口では approveAreas の harness で自動的に承認に回り、panel と external ではそのまま通る。Portfolio と Space の既定には既存の writeInitiativeDefinition / updateInitiative を使う。同じ Space の有効なハーネスかどうかの検査を道具に入れる。updateElement と createElements は変えない。画面の選択肢は第 2 段にし、clayware-design と Better Design の review を通す。検証: harnessWriteTools.test.ts に Space 外・無効なハーネスを断るケースと、decideCall('element', setElementHarness) が 'approve' になるケースを足す。本番では elements.definition_id / ai_weight が非 null の行を見る。

#### レビューの指摘

- updateElement に definitionId を足すと element 入口から書けてしまう。updateElement は area 'execution' で、element 入口は writeAreas に execution を持つ（catalog.ts:181-190）。実行中の AI が自分のハーネスを承認なしで差し替えられる。decideCall は道具と action の単位でしか判定せず（catalog.ts:205-214）、項目ごとに分ける仕組みは無い。
- ハーネスの解決はすでに Element → Portfolio → Space の既定と継承する（_shared/definitionResolution.ts。strategies.definition_id / activity_spaces.default_definition_id）。Element ごとに結び付けるより、Portfolio に一度付けるほうが少ない操作で効く。
- 画面（DelegateToAiForm）を変えるには、clayware-design スキルとユーザーの Better Design の手順（get-ui-principle・get-review-rules・inspect-spacing）が要る。

#### 元の設計

ハーネスと重さを Element に結び付ける入口を足す。(1) updateElement と createElements の項目に definitionId（その Space の有効なハーネスだけ）と aiWeight（light / standard / heavy）を足す。(2) startElementRun は definitionId と aiWeight を受け、実行の前に Element に書く。(3) Element ページの「Delegate to AI」に、ハーネスと重さの選択を足す（今は Worker の選択と Plan first だけ）。エンジン側は読むだけなので変更なし。Clay は依頼に合うハーネスを listHarnesses / readHarness で選び、結び付けてから実行を始める。

- **流用する資産**: definitions、elements.definition_id / ai_weight、loadDefinition（run-agent/index.ts:7749-7777）、resolveAgentConfig と WEIGHT_MODELS（agentConfig.ts:20-24）、hooks/definitionData.ts の setElementDefinition / setElementAiWeight、DelegateToAiForm
- **変えるファイル**: `supabase/functions/_shared/boardTools.ts（updateElement の項目と検査）`, `supabase/functions/_shared/batchTools.ts`, `supabase/functions/_shared/runStartTools.ts`, `web/src/ActivitySpace/execution/element/agent/DelegateToAiForm.tsx`, `web/src/ActivitySpace/execution/element/ElementDetailView.tsx`, `web/tests/copilotBatchTools.test.ts`, `web/tests/harnessWriteTools.test.ts`
- **migration**: 不要（列はある）
- **API**: 無し（重さが選ぶモデルは既存の claude-haiku-5-5 / claude-sonnet-5-5 / claude-opus-5-5）
- **リスク**: element 入口（実行中の AI）が自分のハーネスを書き換えられると検証の基準が動く → definitionId と aiWeight は panel と external でだけ受け、element 入口では承認に回す（approveAreas の harness と同じ扱い）。画面の変更は clayware-design スキルに従う。
- **検証**: web/tests: updateElement が他 Space のハーネスと無効なハーネスを断ること、aiWeight の値の検査。tsc と npm test。本番: elements.definition_id / ai_weight が非 null の行、agent_run_steps の開始ステップにモデル名と「重さ」が出ること。

<a id="und-06"></a>
### UND-06

- **Claude の機能**: スケジュール実行（scheduled agents）と「今すぐ実行」
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: UND-01

#### レビューで直した設計

runAutomationNow { id }（area automation、effect write、panel と external）を置き、チャットのドライバが automations に { fire: id } を本人の JWT で POST して応答を await する。その eventId / runId / error を道具の結果にする。1 メッセージ 1 回まで。listAutomations に直近 3 件の automation_events を足す。scheduleWork は、AI Worker が見つからなければ connectorWarnings と同じ形で警告する。run_once は今回入れない。検証: automationTools.test.ts に警告と整形のテストを足す。本番では automation_events.source='manual'、その run の input_tokens>0、enabled=true のまま残る行を見る。

#### レビューの指摘

- 手動起動（automations/index.ts:1084-1090）は持ち主だけで、fire は startRun を await し、失敗は 500 と automation_events.failed で返る（259-360）。チャットからも結果を待って返せる。
- AI Worker の有無の判定 aiWorkerOf（automations/index.ts:243-248）は admin で読む。道具は userDb で同じ条件（type='ai_agent'、status='active'、runner≠'claude-code'）を読む必要がある。workers が RLS で見えるかは要確認。
- 行番号のずれ: copilotTurn の予定の説明は 54 行目付近の「できること」の中。

#### 元の設計

予定をチャットの中で最後まで確かめられるようにする。(1) runAutomationNow { id }: 道具は本人がその自動化の持ち主であることを確かめ、ドライバが automations 関数に { fire: id } を本人の JWT で POST する（既存の手動起動。持ち主だけ）。返事には作られた Element と run を出す。(2) listAutomations に直近 3 件の automation_events（状態・エラー・Element）を足す。(3) scheduleWork は、その Space に Clayware の中で動く AI Worker がいないとき connectorWarnings と同じ形で警告する（発火時に必ず失敗する条件）。(4) プロンプト: 予定を作ったら「今すぐ一度試しますか」と聞く。一度きりの予定（明日 9 時に 1 回）は run_once 列が要るので第 2 段にする。

- **流用する資産**: automations の手動起動（automations/index.ts:1021-1027）と fire（256-360）、automation_events、chain scope の付与、connectorWarnings（automationTools.ts:112-130）、aiWorkerOf（automations/index.ts:240-245）
- **変えるファイル**: `supabase/functions/_shared/automationTools.ts`, `supabase/functions/_shared/catalog.ts`, `supabase/functions/run-agent/index.ts（chat の execute ラッパで fire を POST）`, `supabase/functions/_shared/copilotTurn.ts（54 行目の予定の説明）`, `web/tests/automationTools.test.ts`
- **migration**: 第 1 段は不要。一度きりの予定を入れるなら automations に run_once boolean を足す（to_regclass ガードつき）。
- **API**: 無し
- **リスク**: 手動起動は 1 回ごとに実行の費用がかかる → 1 メッセージ 1 回まで。発火は予定した人の権限で動く点は変えない。
- **検証**: web/tests: AI Worker 不在の警告、listAutomations の整形。deno check automations と run-agent。本番: automation_events に source='manual' の行、agent_runs に triggered_from='automation' で tokens>0 の行、enabled=true の automations が残ること。

<a id="und-07"></a>
### UND-07

- **Claude の機能**: タスクの状況確認（実行の一覧・ログ・待ちの確認）
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: sound
- **状態**: 未着手

#### レビューの補足（sound）

- 移す元の行番号が古い。readHeartbeatSignals は run-agent/clay/drivers/heartbeat.ts:103-428 にあり、userDb だけで読む（113-416）ので _shared に移せる。heartbeatSystemPrompt は heartbeat.ts:68-80。

#### 元の設計

「昨日の実行は何をした？」「何が止まっている？」に Clay が記録から答えられるようにする。(1) readHeartbeatSignals（承認待ち・質問待ち・止まった実行・ブレーカーの保留などを本人の権限で読む）を run-agent から _shared/heartbeatSignals.ts に移し、読み取り道具 listWaitingWork としてカタログに出す（種類ごとの件数と最古の待ち時間、対象の Element）。(2) listRuns を panel の core に入れる。(3) プロンプトの「できること」に、実行の一覧・証拠・待ちの読み方を 2 行足す。失敗の説明は run の failure_detail と getRunEvidence の構造化記録から書かせ、ステップの本文（モデルの自己申告）は証拠にしない決まりを保つ。

- **流用する資産**: readHeartbeatSignals と heartbeatSnapshot.ts、runEvidence.ts の 3 道具、run_events、failure_detail、Inbox のカード
- **変えるファイル**: `supabase/functions/_shared/heartbeatSignals.ts（run-agent/index.ts:6147-6470 から移す）`, `supabase/functions/run-agent/index.ts`, `supabase/functions/_shared/catalog.ts`, `supabase/functions/_shared/copilotTurn.ts`, `web/tests/heartbeatSnapshot.test.ts`, `web/tests/aipCatalog.test.ts`
- **migration**: 不要
- **API**: 無し
- **リスク**: 移動だけなので heartbeat の挙動を変えないこと（既存の heartbeat のテストで守る）。待ちの一覧は本人の RLS で読むので、見えないものは出ない。
- **検証**: web/tests: heartbeatSnapshot と heartbeatDispatch の既存テストが通ること、listWaitingWork が read として全入口に出ること。deno check。本番: copilot のステップに listRuns / getRunEvidence / listWaitingWork が現れること。

<a id="und-08"></a>
### UND-08

- **Claude の機能**: 計画づくり（plan mode の計画）とタスクリストへの展開
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: L ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: UND-03, UND-05

#### レビューで直した設計

draftPortfolioPlan は作らない。Planner は Portfolio の画面（対象に結び付いた AI）に残す。チャットで要るのは次の 2 つだけ。(1) createElements の各項目に key と dependsOn（同じ束の key）を足し、束の中で element_edges の depends_on を張る。循環と束の外の key は断る（純粋関数で判定）。ハーネスと重さは UND-05 の setElementHarness で付ける。(2) checkPortfolioGap は strategy-gap を本人の JWT で呼び、AbortSignal.timeout で残り時間に収める。30 件を超える createElements は UND-03 の panelAsks に載せる。検証: copilotBatchTools.test.ts（dependsOn、循環）。本番ではチャット由来の element_edges と strategy_gap_checks の行を見る。

#### レビューの指摘

- plan-initiative は fetch で非ストリーミング、max_tokens 16000 を最大 2 回、それに digest と count_tokens が付く（plan-initiative/index.ts:411, 421, 464-467）。チャットの道具から同期で呼ぶと、110 秒のスライス（run-agent/index.ts:243）とモデル呼び出しの abort（chat.ts の AbortSignal.timeout(deadline)）を使い切る。plan-initiative には run の行が無いので、続きのスライスで結果を受け取る道も無い。
- 計画を木に落とす処理がブラウザ（initiativeMissionData.ts:225-290）と道具の 2 か所にできる。Clay はすでに createObject・createElements・addDependency・addIntent で自分で計画を書ける。
- strategy-gap は 1 回きりの呼び出しなので、道具から呼んでもよい。

#### 元の設計

Planner と gap 点検をチャットから呼べるようにし、計画を木に落とす処理をサーバー側の道具で足りるようにする。(1) draftPortfolioPlan { initiativeId, guidance?, answers? }: ドライバが plan-initiative を本人の JWT で呼び、質問か下書きをそのまま道具の結果として返す。(2) 適用は既存の道具で行う: createObject、addIntent、そして createElements を拡張して各項目に key・dependsOn（同じ束の key）・definitionId・aiWeight・assigneeWorkerId を受ける。束の中で依存の辺（element_edges）も張る。(3) checkPortfolioGap { strategyId }: strategy-gap を本人の JWT で呼び、結果は今までどおり strategy_gap_checks に残る。計画の適用は「作る依頼」なので確認を挟まないが、Element が 30 件を超える適用は UND-03 の承認カードに載せる。

- **流用する資産**: plan-initiative（下書き・質問・ハーネスの「分け方」）、strategy-gap と strategy_gap_checks、createElements（batchTools.ts）、addDependency（dependencyTools.ts）、Elements / Sub-elements の表示、ChatElementList
- **変えるファイル**: `supabase/functions/_shared/planTools.ts（新規: 2 つの道具の定義）`, `supabase/functions/_shared/batchTools.ts`, `supabase/functions/_shared/catalog.ts`, `supabase/functions/run-agent/index.ts（ドライバ側の fetch）`, `supabase/functions/_shared/copilotTurn.ts`, `web/tests/copilotBatchTools.test.ts`, `web/tests/planTools.test.ts（新規）`
- **migration**: 不要
- **API**: 無し（plan-initiative と strategy-gap は今の呼び出しのまま。UND-12 で計量を足す）
- **リスク**: 計画を適用する処理がブラウザ側（hooks/initiativeMissionData.ts:235-290）と道具側の 2 つになる → 計画から行への写像を純粋関数にして両方のテストで同じ入力を当てる（web から _shared を import できるかは要確認。テストは import している）。plan-initiative は 110 秒の枠を使い切ることがあるので、チャットの 1 スライスに収まらないときは続きのスライスで結果を受ける（要確認）。
- **検証**: web/tests: createElements の dependsOn（循環を断る、束の外の key を断る）、definitionId / aiWeight の検査、normalizePlan の既存テスト。deno check。本番: copilot のステップに draftPortfolioPlan、element_edges の増加、strategy_gap_checks の行。

<a id="und-09"></a>
### UND-09

- **Claude の機能**: ワークフロー（依存のあるタスクを順に自動で進める）
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: UND-03

#### レビューで直した設計

updateInitiative の delegation は panel と external にだけ許し、conversation と element では decideCall の except で断る（項目ごとに分けられないので、道具 setPortfolioDelegation を area strategy として別に置き、conversation の except に入れる）。auto への変更は panelAsks で承認カードにする。プロンプトで役割を書き分ける。依存の順に自動で進めるのは delegation='auto'、一つの長い仕事を続けて押すのは engageDrive。検証: aipCatalog.test.ts で conversation に出ないこと、panelAsks のテスト。本番では strategies.delegation='auto' と agent_runs.chain_scope が非 null の行を見る。

#### レビューの指摘

- conversation 入口は writeAreas に strategy を持つ（catalog.ts:174-178）。updateInitiative に delegation を足すと、Portfolio の会話が承認なしで auto にできてしまう。
- 連鎖の仕組みが 2 つある。delegation='auto' の advanceFrom（depends_on の辺、run-agent/index.ts:1165-）と、drive engagement（task_handoffs の辺、driveEngine.ts:110-140）。同じ Element を両方が始めうる。どちらを使うかが決まっていない。
- drive の後継の run は chain_scope を持たずに生まれる（driveEngine.ts:304-308）。advanceFrom が子に必ず scope を付けるという規律（index.ts:1150-1160 のコメント）と食い違う。

#### 元の設計

Portfolio の delegation（manual / auto）をチャットから変えられるようにする。updateInitiative に delegation を足し、auto にする呼び出しは UND-03 の承認カードに載せる（「この Portfolio では、前の作業が終わると次の AI の作業が自動で始まります」と範囲を示す）。auto になれば、人が Element を閉じたとき（body.advance）と AI の実行が終わったときに、既存の advanceFrom が次の AI Element を chain scope つきで始める。深さの上限と範囲の絞り込みは既存のまま。

- **流用する資産**: advance.ts（readyDownstream・delegationOf）、advanceFrom、chainScope.ts（深さ上限・連携の許可リスト）、MissionPanels の切り替え UI
- **変えるファイル**: `supabase/functions/_shared/strategyTools.ts（updateInitiative）`, `supabase/functions/_shared/catalog.ts（panelAsks に追加）`, `supabase/functions/_shared/copilotTurn.ts`, `web/tests/aipCatalog.test.ts`
- **migration**: 不要
- **API**: 無し
- **リスク**: auto は費用が連鎖する設定なので必ず承認を通す。conversation 入口（Portfolio の会話）からは変えさせない。
- **検証**: web/tests: updateInitiative が delegation の値を検査すること、auto への変更が承認になること。本番: strategies.delegation='auto' の行、agent_runs.chain_scope 非 null の行。

<a id="und-10"></a>
### UND-10

- **Claude の機能**: （基盤）デプロイの確認と起動失敗の扱い
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

Smoke test を、デプロイした関数ごとの確認に広げる。run-agent には Authorization: Bearer $SUPABASE_ANON_KEY（Secrets に足す）付きで POST {ping:true} を送り、200 と key_configured=true を見る。automations と clayware-mcp は OPTIONS で 5xx でないことを見る。driveEngine の startRun 失敗では、run を failed にせず queued のまま残し、drive_attempts を数える（上限 DRIVE_ATTEMPT_CAP は既存）。tick が queued を拾い直す条件に triggered_from in ('automation','drive','copilot') を足す。検証: スクリプトを単体で、503 を返すローカルのモックに当てて落ちることを見る。本番では error に BOOT_ERROR を含む新しい failed 行が出ないことを見る。

#### レビューの指摘

- run-agent はゲートウェイで JWT を検査する（deploy-functions.yml:55 の NO_VERIFY_JWT に入っていない）。Authorization を付けない POST {ping:true} は 401 で止まり、関数に届かない。anon key（publishable key）を Bearer に付ける必要がある。
- BOOT_ERROR で失敗に終わった 3 件は drive が作った。drive は startRun が throw すると、その run を failed にする（driveEngine.ts:313-320）。automations の fire は失敗しても run を queued のまま残し、tick が 2 分後に拾い直す（automations/index.ts:557-569）。だから直すのは drive 側。
- 「わざと壊したブランチで Smoke test が落ちること」では確かめられない。Smoke test はデプロイ後の main でしか動かない（deploy-functions.yml:152）。deno check（check-edge-functions.sh）は起動時だけの失敗を拾わない。

#### 元の設計

run-agent が起動できない版を本番に残さない。deploy-functions.yml の Smoke test に、デプロイした関数ごとの起動確認を足す: run-agent は POST { ping: true }（認証の前に答える）で 200 と key_configured を見る。automations・clayware-mcp・asset-relay は OPTIONS で 5xx でないことを見る。失敗したら job を落として通知する。加えて、開始の POST が 5xx だった実行は failed にせず queued のまま残し、tick の再開（今は triggered_from='automation' だけ）を 'copilot' と drive にも広げる（drive 側はソース取り込み後に要確認）。

- **流用する資産**: run-agent の ping（index.ts:423-425）、tick の再開（automations/index.ts:553-567）、check-edge-functions.sh
- **変えるファイル**: `.github/workflows/deploy-functions.yml（151-159）`, `supabase/functions/automations/index.ts（556 の絞り込み）`
- **migration**: 不要
- **API**: 無し
- **リスク**: ping は API キーの有無しか見ないので、起動はするが実行で落ちる不具合は拾えない。再開を広げると、本人のセッションが無い実行を tick が sessionFor で動かすことになる → 予定と同じく始めた人の権限のまま。
- **検証**: CI: わざと import を壊したブランチで Smoke test が落ちること（PR のプレビューで確認）。本番: agent_runs.error に BOOT_ERROR を含む新しい行が出ないこと、queued のまま 2 分を超えた行が再開されること。

<a id="und-11"></a>
### UND-11

- **Claude の機能**: チェックポイント / 巻き戻し（書き込みの取り消し）
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: UND-03

#### レビューで直した設計

Gmail には undo を足さない。チャットの undoRecentWrites は、その会話の run の write_compensations（pending、Calendar の予定作成などすでに宣言のあるもの）を逆順に並べ、runCompensationPass（compensation.ts:579）を承認つきで回す。結果は compensationReportText（335）で返す。Gmail で取り消したいなら、変更前のラベルを読んで記録してから書く、という manifest の変更が別に要る（別件）。検証: compensation の既存テストに、Calendar の作成→削除の resolveUndoPayload を足す。本番では write_compensations.status='compensated' を見る。

#### レビューの指摘

- 「undo を宣言した manifest が無い」は誤り。_shared/googleCalendarManifest.ts:99-100 の calendar_create_event が undo: { command: 'calendar_delete_event', input: {calendarId, id} } を宣言している。
- Gmail のラベル変更を逆にする undo は正しくない。もともと付いていたラベルに addLabelIds を当てると何も変わらないが、undo はそれを外してしまう。verify で読み直しても、変更前の状態は分からない。
- チャットに補償の周回が無い点は正しい（copilotTurn.ts:384-391 のコメント）。

#### 元の設計

補償を実際に使える形にする。(1) Gmail の定義で gmail_modify_labels に undo を宣言する（付けたラベルを外し、外したラベルを付け直す）。gmail_send は reversibility 'none' のまま。(2) チャットに undoRecentWrites を足す: その会話の run に残っている write_compensations（pending）を逆順に並べ、既存の runCompensationPass を policy 'ask' で回す。取り消しの束は 1 つの承認カードになり、結果（取り消せた・失敗した・宣言が無く取り消せない）を既存の報告の文で返す。Clayware 自身の道具の取り消しは今回の対象外。

- **流用する資産**: connectorManifest の undo 宣言、recordWriteCompensation（copilotTurn.ts:372-378 ですでに記録）、runCompensationPass と compensationReportText（compensation.ts:579, 335）、承認カード
- **変えるファイル**: `supabase/functions/_shared/gmailManifest.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/run-agent/index.ts`, `supabase/functions/_shared/catalog.ts`, `web/tests/（compensation の既存テストに Gmail の undo を足す）`
- **migration**: 不要（write_compensations はある）
- **API**: 無し
- **リスク**: undo は「戻せる」という約束なので、宣言を誤ると信頼を損なう → verify の読み直しがある操作に限る。Gmail の接続が切れている間は実地で確かめられない。
- **検証**: web/tests: resolveUndoPayload が Gmail のラベル変更から逆の引数を作ること、compensationSetOf の順序。deno check。本番: write_compensations に行ができ、status が compensated になること。

<a id="und-12"></a>
### UND-12

- **Claude の機能**: Messages API の共通の呼び方（構造化出力・refusal・fallbacks・計量）
- **波**: 第 2 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: UND-04

#### レビューで直した設計

第 1 段: _shared/budget.ts に spentThisMonth(admin, spaceId|userId) を 1 つ置き、agent_runs・sustainment_ai_usage・note_ai_usage を足す。run-agent/budget.ts と note-ai の写しをこれに替える。第 2 段: _shared/modelCall.ts の askJson が SDK で output_config.format と refusal / max_tokens を扱い、note_ai_usage に mode（'summarize' / 'draft-object' / 'strategy-gap' など）で記録する。mode に CHECK 制約があるかは要確認で、あれば to_regclass ガード付きの migration で広げる。fallbacks は要確認が解けるまで付けない。clayware-copilot は呼び元が無いので消すか、askJson に載せて計量する。検証: spentThisMonth と askJson の分岐の単体テスト。本番では note_ai_usage に新しい mode の行ができることを見る。

#### レビューの指摘

- 予算の集計が二重で、しかも食い違っている。run-agent の loadRunBudget は agent_runs と sustainment_ai_usage だけを足し（budget.ts:31-43）、note_ai_usage を入れない。note-ai は自前の写しで note_ai_usage も足す（note-ai/index.ts:603-613）。新しい ai_usage テーブルより先に、ここを 1 つにするべき。
- fallbacks:'default' が Sonnet 5.5 の allowed_fallback_models に入っているかは、資料で確かめられない（要確認）。資料にあるのは、エントリの上書きを合わせた要求がフォールバック先のモデルにそのまま通る必要がある、ということ（model-migration.md:1440）。Haiku 5.5 に fallbacks を付けると 400（error-codes.md:127）、という点は正しい。
- clayware-copilot（mode json）は計量されないモデルの入口で、web にも sdk にも呼び元が無い（grep で 0 件）。この設計は扱っていない。

#### 元の設計

道具を使わない 1 回きりのモデル呼び出しを 1 つの関数にまとめる。_shared/modelCall.ts に askJson({ model, system, user, schema, effort, spaceId, userId, usage }) を置き、SDK（npm:@anthropic-ai/sdk@0.110.0）で呼ぶ。中で (1) 構造化出力、(2) stop_reason の refusal と max_tokens の扱い、(3) costOf で費用を出して Space の月次予算に入る場所へ記録、(4) 予算切れなら呼ぶ前に断る、(5) Haiku 以外には fallbacks を付ける、を一度だけ書く。手書きの fetch をこれに替える: summarize-note、draft-object、strategy-gap、code-changes、note-ai、plan-initiative の本体と digest、automations の言い換え、sustainmentReading。generate-design・slides-chat・generate-widget-app・generate-icon は呼び方はそのままで費用の記録だけ足す。

- **流用する資産**: aiPricing.ts の costOf、budget.ts の loadRunBudget、plan.ts の clayAllowed、note_ai_usage / sustainment_ai_usage の記録の型、memoryCapture.ts の呼び方（58-63）
- **変えるファイル**: `supabase/functions/_shared/modelCall.ts（新規）`, `supabase/functions/summarize-note/index.ts`, `supabase/functions/draft-object/index.ts`, `supabase/functions/strategy-gap/index.ts`, `supabase/functions/code-changes/index.ts`, `supabase/functions/note-ai/index.ts`, `supabase/functions/plan-initiative/index.ts`, `supabase/functions/automations/index.ts`, `supabase/functions/_shared/sustainmentReading.ts`, `supabase/functions/run-agent/budget.ts`, `web/tests/modelCall.test.ts（新規）`
- **migration**: 費用の置き場を 1 つにするなら ai_usage（space, user, source, model, cost_usd）を足す migration が要る（to_regclass ガード）。既存の note_ai_usage に source 列を足す案でもよい。どちらにするかは要確認。
- **API**: client.messages.create({ model, max_tokens, system, messages, output_config: { effort, format: { type: 'json_schema', schema } } })。Haiku 以外は client.beta.messages.create に betas: ['server-side-fallback-2026-07-01'] と fallbacks: 'default'（Haiku 5.5 にはサーバー側 fallback が無い: models.md:91）。
- **リスク**: 8 関数を一度に触るので、1 関数ずつ PR を分ける。予算に入れると今まで通っていた呼び出しが予算切れで止まるようになる（意図どおりだが、利用者への文言が要る）。
- **検証**: web/tests: askJson の純粋な部分（refusal と max_tokens の分岐、費用の計算、予算切れの判定）をモデル呼び出しを差し替えてテスト。deno check 全関数。本番: 新しい記録先に各 source の行ができ、月の合計が請求に近づくこと。

<a id="und-13"></a>
### UND-13

- **Claude の機能**: メモリ（記憶の読み書き）
- **波**: 第 3 波 ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: UND-02

#### レビューで直した設計

「できること」に記憶の 1 行を足すのは、UND-02 で作る会話ごとの版の固定に乗せ、新しい会話から効かせる。remember の失敗は agent_run_steps の error 本文を見て原因を確かめてから直す。記憶を文脈ブロックで渡す方式を追記型（初回の user ターンか、追記する role:'system' メッセージ）に替えるのは別ドメインの課題として渡す。Sonnet 5.5 で素の role:'system' が使えるかは要確認。

#### レビューの指摘

- recall_memory はすでに panel の core に入っている（未コミットの catalog.ts 差分）。remember はまだ defer。
- 「できること」を書き換えると system の静的部分が変わる。会話の途中でデプロイを挟んだ会話では、それより前の thinking が無効になる（preserved-thinking-migration.md:195）。そもそも記憶は、メッセージごとに変わる system の文脈ブロックに差し込まれている（copilotTurn の system[1]）。これは同じ規律に反する既存の問題で、この設計は触れていない。
- remember が失敗した原因（引数か、権限か）は確かめていない。

#### 元の設計

記憶をチャットの普通の道具にする。プロンプトの「できること」に記憶の行を足す（覚えてと言われたら remember、過去の決まりや経緯を聞かれたら recall_memory、「定常化して」と言われたら start_promotion）。remember と recall_memory は UND-02 で core に入れる。昇格の条件（Space の durable な procedure・本人の言葉・owner の審査）は変えない。Settings の記憶の画面はそのまま。

- **流用する資産**: memories / memory_uses、memoryTools.ts、記憶の差し込み（文脈ブロック）、promotionOfferCandidate、MemorySettings
- **変えるファイル**: `supabase/functions/_shared/copilotTurn.ts（49-60）`, `supabase/functions/_shared/catalog.ts`, `web/tests/copilotContract.test.ts`
- **migration**: 不要
- **API**: 無し
- **リスク**: プロンプトの静的部分が変わるので、デプロイ時に一度キャッシュを作り直す（会話の途中で版が替わると以後の thinking が無効になるのは既存の課題。他ドメインの扱い）。
- **検証**: web/tests: プロンプトに記憶の行があること、core の一覧。本番: memories の行数と memory_uses、copilot の remember のエラーが 0 になること、promotion_drafts に行ができること。

<a id="und-14"></a>
### UND-14

- **Claude の機能**: AskUserQuestion（選択肢つきの質問）
- **波**: 第 3 波 ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

chartSpec.ts の読み取りに 'choices' を足す（純粋関数。選択肢 2〜5 件、recommended は 1 つまで、壊れていれば普通の文として出す）。選択肢のボタンは Function/shared か ui/ に部品を切り出し、QuestionTicketInboxCard と ChatChoices の両方から使う。画面の変更は clayware-design スキルと Better Design の review を通す。検証: web/tests の chartSpec の読み取りテスト、tsc、npm test。

#### レビューの指摘

- fenced block の読み取りは CopilotMessages ではなく web/src/AIP/ai/chartSpec.ts（parts の kind 'chart' / 'elements'、24-25 行と 113-117 行）にある。
- QuestionTicketInboxCard は ActivitySpace/home/QuestionTicketInboxCard.tsx にある。AIP/ai から import すると、依存の向きの決まり（CLAUDE.md 実装ルール 2: AIP は ActivitySpace を import しない）に反する。

#### 元の設計

チャットで Clay が候補を示して確認するとき、選択肢をカードで出す。既存の elements / chart と同じ fenced block を 1 つ足す: ```choices に { question, options: [{ label, recommended? }] }。画面は質問チケットのカードの選択肢の描き方を流用し、押すとその label を次のメッセージとして送る。エンジンは変えない（会話は追記だけ、チケットは作らない）。Element の実行の中の質問は今までどおり ask_question と Inbox。

- **流用する資産**: CopilotMessages の fenced block の描画（elements / chart）、QuestionTicketInboxCard の選択肢 UI、ticketOptionsOf（questionTickets.ts:121）
- **変えるファイル**: `supabase/functions/_shared/copilotTurn.ts（進め方の 3）`, `web/src/AIP/ai/CopilotMessages.tsx`, `web/src/AIP/ai/（choices の純粋な読み取りを足す）`, `web/tests/（choices の読み取りのテスト）`
- **migration**: 不要
- **API**: 無し
- **リスク**: モデルが JSON を崩したときは普通の文として出す。画面の変更は clayware-design スキルに従う。
- **検証**: web/tests: choices の読み取り（壊れた JSON、選択肢 2〜5 件、recommended は 1 つまで）。tsc と npm test。本番: チャットの返事に choices ブロックが現れ、次のメッセージが選択肢と一致すること（件数だけ集計）。

## レビューが見つけた誤り

- 誤: この checkout は本番より古く、drive のソースが無い（drive_states をリポジトリで grep すると 0 件）
  - 正: この worktree の HEAD は 5e6697e2（2026-12-04）で、drive はすでに入っている。_shared/driveEngine.ts（drive_states を読み書きする）、migrations 20270224100000_drive_engagements.sql・20270225090000_connection_retest.sql・20270225100000_forget_memory.sql、カタログの道具 engageDrive / stopDrive がある。（ls supabase/migrations | tail（3 本とも存在）、_shared/driveEngine.ts:103-108、_shared/boardTools.ts:563-589, 1485-1523）
- 誤: run-agent/index.ts は 8231 行で、execute ~L880-4800、chat ~L6700-7560、heartbeat ~L6560 にある
  - 正: index.ts は 1346 行。ドライバは run-agent/clay/execute.ts（4021 行）と clay/drivers/{chat,heartbeat,draft,promote}.ts に分かれた。チャットのモデル呼び出しは chat.ts:533-543、Element 実行のモデル呼び出しは execute.ts:3466-3473。設計が引く run-agent/index.ts の行番号は、ほぼすべて古い。（wc -l run-agent/index.ts = 1346、clay/drivers/chat.ts:533、clay/execute.ts:3466）
- 誤: startPromotionRunFromTool は run-agent/index.ts:818-826、チャットの execute ラッパは 6896-6899
  - 正: index.ts:671-679 と clay/drivers/chat.ts:255-257。void fetch(...).catch(()=>{}) で、応答を待たない。（run-agent/index.ts:671-679、chat.ts:255-257）
- 誤: 唯一の first-party manifest である gmailManifest.ts には undo が無いので、undo を宣言した連携の定義が一つも無い
  - 正: googleCalendarManifest.ts の calendar_create_event が undo（calendar_delete_event）を宣言している。（_shared/googleCalendarManifest.ts:99-100）
- 誤: copilotTurn.ts:326-327 が kindOf / needsApproval、integrationTools.ts:302-322 が approvalDisplayForCall
  - 正: 今は copilotTurn.ts:343-344 と integrationTools.ts:306-321。カタログ道具の askReason は element 入口の decideCall から作られる。（_shared/copilotTurn.ts:343-344、_shared/integrationTools.ts:313-315）
- 誤: heartbeatSystemPrompt は run-agent/index.ts:6112-6122、readHeartbeatSignals は 6147-
  - 正: run-agent/clay/drivers/heartbeat.ts:68-80 と 103-428。（heartbeat.ts:68, 103）
- 誤: panel の core は 16 個で、addElementComment・listConnections・recall_memory は defer（UND-02 / UND-13 はこれを前提にしている）
  - 正: このブランチの未コミットの差分で、core に addElementComment・listElementComments・addElementAssignee・listWorkers・createObject・updateObject・listConnections・getRecentActivity・search・recall_memory がすでに入っている。schemaHint / toolArgsGate も入っている。（git diff supabase/functions/_shared/catalog.ts（ENTRY_POLICIES.panel.core）、validateArgs.ts、toolLoading.ts）
- 誤: run-agent には認証の前に答える ping があるので、CI からそのまま叩ける
  - 正: 関数の中では認証の前に答えるが、run-agent はゲートウェイで verify_jwt が有効（NO_VERIFY_JWT に入っていない）。Authorization を付けない呼び出しは関数に届かず 401 になる。（run-agent/index.ts:427-429、.github/workflows/deploy-functions.yml:55）
- 誤: 月次予算の集計元は agent_runs と sustainment_ai_usage で、note-ai などは計量していない
  - 正: note-ai は計量して note_ai_usage に記録し、自前の予算計算でもそれを足している。一方 run-agent の loadRunBudget は note_ai_usage を足さない。集計が二重で食い違っている。（note-ai/index.ts:603-613, 670-672、run-agent/budget.ts:31-43）

## レビューが足した、設計に無かったもの

- **drive エンジンの権限・連鎖範囲・失敗の扱い** — drive の後継の run は、engagement を始めた人（drive_engagements.started_by）ではなく Space の owner の権限で始まる。「始めた人の権限で動く」（CLAUDE.md）に反する。chain_scope も持たずに生まれ（B10 の規律に反する）、startRun が失敗すると failed で終わる。12/03 の BOOT_ERROR 3 件はこれ。
  - 案: driveEngine.ts:301-308: triggered_by を eng.started_by にし（いなければ owner）、sessionFor もその人で作る。chain_scope は advanceFrom と同じ derivation（index.ts の derivationFor）で、根の最新 run の scope から作る。startRun の 5xx では queued を残す（UND-10）。プロンプトに engageDrive の使いどころを 1 行書く。単体テストは pickDriveCandidates と engagementElementSet の既存テストに足す。
- **呼び元の無い clayware-copilot（mode json）** — 計量も予算も無いモデルの入口で、サインインした誰でも呼べる。web にも sdk にも呼び元が無い（grep で 0 件）。使われていない、しかも費用の穴になる機能。
  - 案: 呼び元が無いことを確かめて消すか、UND-12 の askJson に載せて note_ai_usage に記録し、予算切れなら断るようにする。deploy-functions.yml は消えた関数を出さない（113-117）。
- **会話ごとに道具の集合とプロンプトを固定すること** — core の変更、defer を外す連携、「できること」の変更、メッセージごとに変わる system の文脈ブロック。どれも同じ会話の中で比較される接頭辞を変え、preserved thinking を無効にする（強制されるアカウントでは 400）。UND-02 と UND-13 はこれを「キャッシュの作り直し」としか見ていない。
  - 案: ai_session の transcript に、その会話の system[0] のハッシュ・core の一覧・defer を外した道具の一覧を保存し、以後はそれで組み立てる。新しい道具は defer:true で足し、tool_addition（mid-conversation-tool-changes-2026-07-01、Sonnet 5.5 での対応は要確認）で知らせる。変わる文脈は追記する。
- **このブランチの未コミットの差分（引数の門）を前提にすること** — agentLoop の argumentsProblem、toolArgsGate、schemaHint、index の引数名、core の拡張が、すでにこのブランチにある。設計はこれを知らずに同じものを作ろうとしていて、衝突する。
  - 案: UND-02 をこの差分の仕上げ（テストを通す、コミット、PR）と定義し直す。UND-07 と UND-13 の core の追加は同じ ENTRY_POLICIES の差分に重ねる。
- **2 つの連鎖（delegation='auto' と drive engagement）をどう分けるか** — advanceFrom（depends_on の辺）と drive（task_handoffs の辺）が、どちらも後続の Element を始める。どちらをいつ使うかが文書にも道具にも無い。同じ Element を二重に取りに行くのは一意インデックスが防ぐが、試行の数え方や権限が食い違う。
  - 案: プロンプトとコードのコメントに役割を書く（依存の順に進める＝auto、一つの長い仕事を押し続ける＝engageDrive）。driveEngine の候補から、delegation='auto' の Portfolio に属し depends_on で始まる Element を外す（純粋関数でテストする）。
- **Calendar の undo を、補償の実地の材料として使うこと** — write_compensations が 0 なのは「宣言が無いから」ではない。宣言のある Calendar の連携がつながっていないからで、Gmail に新しい宣言を足しても解決しない。
  - 案: Google Calendar の接続を、connection_retest と propose_connection で人に回す。UND-11 は Calendar の作成→削除で確かめる。
- **Element 実行の画面入口が本番で 0 件である理由の確認** — current_state は「入口はあるのに 0 件」とまでしか書いておらず、壊れているのか使われていないだけなのかを確かめていない。web の startAgentRun は 202 を前提にしていて、失敗した行を cancelled にして error を残す（agentData.ts:211-219）。だから cancelled で error がある行を数えれば、どちらかが分かる。
  - 案: 本番で select status, error, count(*) from agent_runs where triggered_from in ('board','detail','comment') group by 1,2 を見る。0 行なら UI の到達性を browser pane で確かめる（clayware-design / run スキル）。

## この群が対象外にしたもの

- PC runner（pc_*）と Sprites の作業環境（vm_*）をチャットや予定の前提にすること — 人の PC の常駐プロセスや外の仮想マシンが要る。アプリだけで完結する条件に反する。本番でも assets は 1 か月以上見えておらず asset_calls は 0。ページを読む用途は web_fetch で足りる。
- Webhook の自動化をチャットから作ること — 受信用のトークンを会話に載せない、という既存の決まりに反する（_shared/automationTools.ts:12-14）。Settings の画面に残す。
- startElementRun を外の AI（external / MCP）に出すこと — 外の AI が Space の予算で Clayware のモデルを動かし始められてしまう。start_promotion を external から外しているのと同じ理由（catalog.ts:186-197）。
- コメントの @AI をサーバー側で検知して実行を始めること — Clay や MCP が書いたコメントで費用のかかる実行が始まる。実行の開始は人の操作かチャットでの依頼に留める。チャットからは startElementRun の instructions で同じことができる。
- heartbeat に仕事を始めさせること — heartbeat は知らせるだけ、と設計で決めている（run-agent/index.ts:6112-6122）。自分で仕事を取りに行く役は本番の drive エンジンが持っている（ソース未取り込み）。二重に作らない。
- 段階的自律・ブレーカー・較正・制約の下書き・定義テストに新しい入口を足すこと — どれも実行の記録から tick が計算する仕組みで、入口が無いのではなく材料が無い。UND-01 以降で実行が流れれば動く。先に入口を足すと、空の画面が増えるだけ。
- 測定 run（beginMeasuredRun / endMeasuredRun）をチャットに出すこと — MCP 経由の作業を測るための開発用の仕組みで、Space の owner だけが開ける。利用者の機能ではない。
- slides-chat・generate-widget-app・generate-design・generate-icon をチャットの道具にすること — 創作寄りで、現実の課題を解くという Clayware の目的から外れる。対象に結び付いた画面の AI として既に使われている。費用の計量だけ UND-12 で揃える。
- Portfolio の会話をチャットに統合すること — Portfolio の会話は対象の範囲に限られ、成果が Portfolio の記録に残る入口として別に置く決まり（CLAUDE.md 実装ルール 10）。チャットからは Planner と gap 点検を道具として呼ぶだけにする（UND-08）。
- 画面ごとに「Clay に頼む」ボタンを足して使われていない機能へ誘導すること — 汎用の AI の入口は Agent 画面だけ、AI は人が呼んだときに使う、という決まりに反する。使われていない機能はチャットの道具として届くようにする。
- 連携の OAuth 期限切れをコードで自動修復すること — 再接続は本人のサインインが要る。原因（Google 側の設定か、更新の失敗か）は未確認。本番に入っている connection_retest と propose_connection のカードで人に回すのが正しい。
