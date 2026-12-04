# 会話と実行の画面（chat-ux）

[計画の概要](../2026-12-clay-agentic-port.md)に戻る。各項目は「レビューで直した設計」が正。元の設計は経緯と細部のために残す。

## 現状（設計時の調査）

- 前提: 以下の相対パスはすべて .claude/worktrees/minor-fixes-58b357 起点。チャットの 1 ターンは「session と open run を確保 → run-agent に message を POST → 1.5 秒ごとに run の状態と全 step を読んで描く → 休んだら ai_sessions.messages を読み直す」。表示の正本は ai_sessions.messages、モデルの文脈は run.transcript、途中経過は agent_run_steps。
  - 根拠: web/src/AIP/ai/useClaywareCopilot.ts:419-538（send と follow ループ）, :275-278（FOLLOW_EVERY_MS=1500 / FOLLOW_MAX_POLLS=600）; supabase/functions/run-agent/index.ts:6696-6719（3 つの役割の説明）
- 応答中は新しいメッセージを 3 か所で拒否している（入力欄の無効化・フックの拒否・エンジンの 409）。キューも割り込みも無い。
  - 根拠: web/src/AIP/ai/ClaywareCopilotPanel.tsx:393-394（disabled={noClay || streaming}）; web/src/AIP/ai/useClaywareCopilot.ts:448-451（'The previous answer is still being written…'）; supabase/functions/run-agent/index.ts:599（409 応答中です）
- Stop は run を cancelled にするだけ。エンジンが cancelled を見るのはループの先頭だけなので、進行中のモデル呼び出しは最後まで走り、その応答に入っていた道具（作成・更新・削除、承認不要の連携書き込み）は実行されてから止まる。止めた後の次の送信は新しい run になり、文脈は保存済み会話の言葉だけから作り直す（道具の結果と thinking は失われる）。
  - 根拠: web/src/AIP/ai/useClaywareCopilot.ts:345-351（cancel→retireCopilotRun）; web/src/AIP/ai/agentData.ts:376-383; supabase/functions/_shared/agentLoop.ts:275（cancelled はループ先頭のみ）, :285-289（callModel の後は検査なしで続行）; supabase/functions/run-agent/index.ts:7287-7290, :7351-7364（cancelled の後始末）, :7007-7012 と _shared/copilotSession.ts:209-224（言葉だけの seed）
- 会話を開き直しても、裏で走っているターンには付き直さない。openSession は保存済みを読んで readStop（エラー停止の理由だけ）を呼ぶ。走行中なら入力はできるが送ると「まだ書いています」で拒否される。detach は公開されているが誰も呼んでいない。
  - 根拠: web/src/AIP/ai/CopilotProvider.tsx:120-128; web/src/AIP/ai/useClaywareCopilot.ts:542-549（readStop）, :355-358 と :688（detach。grep で呼び出し元なし）
- 編集は最後の質問だけ、再試行は最後の回答だけ。切り戻しは run を引退させて保存済み会話を書き換える（truncate 自体は任意の位置に対応）。fork は無い。
  - 根拠: web/src/AIP/ai/ClaywareCopilotPanel.tsx:555-556（onRetry / onEdit の条件）, :321-330（editLast）; web/src/AIP/ai/useClaywareCopilot.ts:402-417（cutBack）, :669-686（truncate / retry）
- ライブ表示が読む step は message / reply / draft / action / write / error / connection_request / credential_request / pull_request だけ。thought と plan は無視される。チャットのドライバは text_delta だけを draft に流し、thinking は受け取っていない（thinking パラメータ自体を送っていない）。サーバー側道具（Web 検索など）は日本語の表示行で step に残し、クライアントが接頭辞で読み戻す。
  - 根拠: web/src/AIP/ai/copilotSteps.ts:19, :102-160; supabase/functions/run-agent/index.ts:7174-7183（stream の引数）, :7239（text_delta 以外は continue）, :7210-7218（recordServerStep）; web/src/AIP/ai/copilotToolCards.ts:24-31
- 回答は Markdown ＋ fenced block（```chart → ChatChart、```elements → ChatElementList）。回答の下に ApprovalCard（共有の ApprovalDecisionCard）・接続提案・資格情報・作成物カード（CreatedEntities。行を id で生読みし Status が動く）が並ぶ。道具の経過は ThinkingTrace ＋ ToolCallCard。
  - 根拠: web/src/AIP/ai/chartSpec.ts:103-139; web/src/AIP/ai/CopilotMessages.tsx:81-101, :236-264, :292-318; web/src/AIP/ai/ChatElementList.tsx:17-39; web/src/AIP/ai/CreatedEntityCard.tsx:21-40
- Element 実行側の record_plan は 'plan' step を 1 行書くだけで、画面では trace のメモ行として出る（固定表示も進み具合も無い）。ask_question のチケットに答える場所は Inbox だけで、Element の AgentRunPanel には質問カードが無い（承認・資格情報・PR のカードだけ）。
  - 根拠: supabase/functions/run-agent/index.ts:2253-2255; web/src/Function/shared/workTrace.ts:83; web/src/ActivitySpace/execution/element/agent/AgentRunPanel.tsx:187-222; QuestionTicketInboxCard の利用は web/src/ActivitySpace/home/InboxView.tsx:152 と ClayRequestView.tsx:78 のみ
- Portfolio の会話には、人が押して実行する提案カードがすでにある（実行開始 StartRunsCard、待っている実行への答え AnswerCard、計画の一覧 PlanCard）。チャットにあるのは propose_connection だけで、Element の実行を始める入口が無い。
  - 根拠: web/src/ActivitySpace/strategy/initiative/StrategyConversation.tsx:309-392, :420-449, :458-507; supabase/functions/run-agent/index.ts:4896-4907（start_request）, :4954-4967（answer_request）; supabase/functions/run-agent/conversation.ts:32, :75; supabase/functions/_shared/copilotTurn.ts:265-269
- チャットでは連携の道具だけが write（承認の対象）で、Clayware 自身の道具は削除も一括更新もすべて board（承認なしで即実行）。削除の確認はプロンプトの文だけが頼り。承認カード側には catalog 由来の理由がすでにある。
  - 根拠: supabase/functions/_shared/copilotTurn.ts:326-327; supabase/functions/_shared/catalog.ts:161-164（panel: effects に delete、approveAreas なし）; copilotTurn.ts:66（プロンプトの削除ルール）; supabase/functions/_shared/approvalPolicy.ts:169, :181; web/src/Function/shared/approvalCardModel.ts:17
- チャットのモデル呼び出しは effort も thinking も betas も送らない（Sonnet 5.5 の API 既定 effort は high）。ほかのドライバは effort を明示している。費用は常に既定モデルの単価で計算する。
  - 根拠: supabase/functions/run-agent/index.ts:7174-7183; :4255（Element 実行 medium）, :5017 / :5460 / :6002 / :6643（low）; :7075（costOf(DEFAULT_AGENT_MODEL)）; 参照: claude-api/shared/model-migration.md「Claude Sonnet 5.5 … the Claude API default is high」
- モデルと effort を選ぶ部品はすでにある（ClayControls ＋ claySettings、ブラウザに保存）。使っているのは生成ウィジェットとアイコン生成だけで、チャットは使っていない。
  - 根拠: web/src/Function/shared/ClayControls.tsx:10-41; web/src/Function/shared/claySettings.ts:9-25; web/src/Function/widget/widgets/GeneratedAppWidget.tsx:100; web/src/hooks/iconGeneration.ts:14; supabase/functions/generate-icon/index.ts:69
- 添付は 5 件まで（PDF と画像は base64、テキスト類は文字、Office は取り出した文字）。保存済み会話には名前しか残らない。Clayware 内のファイルを文字として渡すピッカーもある。応答中はどちらも無効。
  - 根拠: web/src/AIP/ai/copilotFiles.ts:10-19, :60-81; web/src/AIP/ai/useClaywareCopilot.ts:237; web/src/AIP/ai/ClaywareFilePicker.tsx:21-49; web/src/AIP/ai/ClaywareCopilotPanel.tsx:404, :410
- 作成物カードの種類は element / object / strategy / pull_request だけ。Clay が書いた・生成したファイル（writeFile / createDocument / saveGeneratedFile）にはカードが出ない。
  - 根拠: supabase/functions/_shared/createdEntities.ts:15-16, :68-80; supabase/functions/_shared/copilotTurn.ts:386-407（saveGeneratedFile は created を返さない）
- 会話の履歴はフォルダ・ピン・改名・移動・削除・Main chat まである。検索は題名の部分一致だけ。実行中や判断待ちの印は一覧に出ない。
  - 根拠: web/src/AIP/ai/AiSidebar.tsx:174-179, :127-135; web/src/hooks/useAiConversations.ts:24-193; web/src/AIP/ai/copilotArrival.ts:39-48
- クライアントが送る文脈は Space と業務日付だけ。サーバーは elementId / objectId / strategyId を受け取って文脈ブロックと記憶の絞り込みに使えるが、送る側が無い。
  - 根拠: web/src/AIP/ai/useClaywareCopilot.ts:190-209; supabase/functions/_shared/copilotTurn.ts:121-124, :205-215; supabase/functions/run-agent/index.ts:6817-6820
- ターンが終わった通知は、承認の続きが終わったときだけ。Inbox には「Clay への依頼」の読み物があり、run に付いた承認と質問チケットを「あなた待ち」として出せる（質問チケットは run_id で読むので、チャットの run が出せばそのまま載る）。レールは応答中を表示する。
  - 根拠: supabase/functions/run-agent/index.ts:7044-7050; web/src/ActivitySpace/home/ClayRequestView.tsx:66-80; web/src/hooks/clayRequestData.ts:44; web/src/Frame/ModeRail.tsx:51-52
- キーボードは ⌘L（開閉）・Esc（ポップアップを閉じる）・Enter 送信 / Shift+Enter 改行・⌘K（パレット）。応答を止めるキー、直前の質問を呼び戻すキー、/ や @ の候補は無い。@ の検出ロジック自体はコメント欄用にある。
  - 根拠: web/src/AIP/ai/ClaywareCopilotPanel.tsx:203-216, :387-391; web/src/Frame/CommandPalette.tsx:107; web/src/Function/shared/mentions.ts:27-41; web/src/Function/shared/CommentThread.tsx:213-270
- i18n は英語の原文をキーにする。React 内は useI18n の t()、外は translate()。訳は Function/i18n/*Messages.ts に [ja, ko, fr, es] で置き、t()/translate() に渡したリテラルが 4 言語すべてに無いとテストが落ちる。エンジンが書く step や停止理由は日本語の固定文で、クライアントが接頭辞で読み戻して訳す。
  - 根拠: web/src/Function/i18n/I18nProvider.tsx:29-33; web/src/Function/i18n/appMessages.ts:461, :474; web/tests/i18nCoverage.test.ts:21-37; web/src/AIP/ai/runStop.ts:16-45
- チャットの run だけ、道具の定義を run に凍結していない（毎スライス組み直す）。ほかのドライバは transcript.tools を最初のスライスで凍結する。チャットに道具を足す移植は、既存の会話の接頭辞（tools / system）を変えることになる。
  - 根拠: supabase/functions/run-agent/index.ts:6826（buildCopilotTurn を毎回）, :6906-6915（saveTranscript に tools なし）と :1328-1330, :1492, :4839, :5260, :5719（他ドライバの凍結）
- agent_runs / agent_run_steps / agent_actions は Realtime の publication に入っているが、購読している画面は無く、チャットは 1.5 秒ごとに run の全 step を読み直している（Main chat は 1 つの run に全ターンがたまる）。
  - 根拠: supabase/migrations/20261003090000_agent_engine_v2.sql:230-232; web/src/AIP/ai/agentData.ts:90-97; web/src/AIP/ai/useClaywareCopilot.ts:493-499; web/src/hooks/ 内に agent_runs / agent_run_steps の postgres_changes 購読なし（grep）

## 作ったのに使われていないもの

- **ClayControls（モデルと effort の選択）** — チャットのドライバが model / effort を受け取る口を持たず、費用計算も既定モデル固定（index.ts:7075）。
  - 根拠: web/src/Function/shared/ClayControls.tsx:10-41 と claySettings.ts:9-25 は完成しているが、利用は GeneratedAppWidget.tsx:100 と iconGeneration.ts:14 だけ。チャットは index.ts:7174-7183 で固定モデル・effort 未指定。
  - 直し方: CUX-10。入力欄の下段に ClayControls を置き、message と一緒に model / effort を送る。run ごとに凍結し、output_config.effort を明示する。
- **質問チケット（ask_question → question_tickets → Inbox、選択肢とおすすめ付き）** — Element 実行そのものが本番でほぼ走っておらず、質問が出る入口がチャットに無い。答える場所も Inbox の 1 か所だけ。
  - 根拠: 本番 0 件。カードは web/src/ActivitySpace/home/QuestionTicketInboxCard.tsx:22-195 だけで、AgentRunPanel.tsx:187-222 にもチャットにも無い。dispatch.ts:79-81 で answer は execute 限定。
  - 直し方: CUX-05（チャットに ask_question と質問カード）と CUX-20（Element 画面にも同じカード）。カード本体を AIP/ai に切り出して 3 か所で使う。
- **record_plan（計画の宣言）** — 計画に状態（todo / 進行中 / 済）が無く、画面に固定する部品も無い。チャットの道具にも入っていない。
  - 根拠: index.ts:2253-2255 で 'plan' step を 1 行書くだけ。workTrace.ts:83 でメモ行扱い、copilotSteps.ts:19 ではチャット側が読みもしない。
  - 直し方: CUX-06。steps に status を持たせ、最新の plan step を固定表示する。行の描き方は PlanCard（StrategyConversation.tsx:491-496）と ElementProgressMark を使う。
- **Portfolio 会話の提案カード（StartRunsCard / AnswerCard / PlanCard）** — ActivitySpace の中に置かれているため AIP/ai（チャット）から import できない（依存は一方向）。
  - 根拠: web/src/ActivitySpace/strategy/initiative/StrategyConversation.tsx:309, :420, :458 にファイル内の関数として閉じている。START_TOOL は conversation.ts:32 で会話ドライバ専用。
  - 直し方: CUX-08。カードを AIP/ai に移し、Portfolio 会話とチャットの両方から使う。チャットに開始の提案の道具を足す。
- **文脈の elementId / objectId / strategyId** — 「会話を開いている画面に結び付けない」という決まりのため、画面からの自動送信をやめた。人が名指しする経路は作られなかった。
  - 根拠: サーバーは copilotTurn.ts:205-215 と index.ts:6817-6820 で使うが、クライアントは useClaywareCopilot.ts:207-209 で Space と日付しか送らない。
  - 直し方: CUX-13。@ で人が指定したものだけを refs として送る（言ったことなので決まりに反しない）。
- **Realtime（agent_runs / agent_run_steps / agent_actions）** — チャットが別ホストからエンジンに移った時にポーリングで実装し、そのままになっている。
  - 根拠: supabase/migrations/20261003090000_agent_engine_v2.sql:230-232 で publication 済み。web/src/hooks/sharedRealtime.ts:71 の retainChannel もあるが、チャットは 1.5 秒のポーリング（useClaywareCopilot.ts:493-499）。
  - 直し方: CUX-21。step の INSERT/UPDATE を合図に読み直す（中身は読み直しで取る）。ポーリングは 5 秒の保険に落とす。
- **truncate(index)（任意の位置への切り戻し）** — 途中を編集すると後ろのやり取りが消えるため、最後の 1 件に絞った。
  - 根拠: useClaywareCopilot.ts:669-674 は任意の index を受けるが、画面は最後の質問だけに Edit を出す（ClaywareCopilotPanel.tsx:556）。
  - 直し方: CUX-09。途中の編集は「そこから fork して編集」にして元を残す。
- **Inbox の「Clay への依頼」（run ごとの経過と、あなた待ち）** — 通知行が承認の続きのときしか作られず、長いターンが裏で終わっても Inbox の未読にならない。
  - 根拠: web/src/ActivitySpace/home/ClayRequestView.tsx:18-80 と hooks/clayRequestData.ts:44 は、run に付いた承認と質問を読める。チャット側は終わっても通知を出さない（index.ts:7044-7050）。
  - 直し方: CUX-15。裏で終わった長いターンに agent_run_id 付きの通知を出し、アプリ内ではトーストと一覧の印で知らせる。
- **ThinkingTrace の seconds と進捗メモ** — thinking の表示を API に頼んでいない（既定は omitted）。
  - 根拠: web/src/Function/shared/ThinkingTrace.tsx:31-48 は所要時間を受け取れるが、チャットは渡していない（CopilotMessages.tsx:296-316）。Sonnet 5.5 が道具の合間に書く進捗は thinking ブロックで返るが、index.ts:7239 は text_delta しか読まない。
  - 直し方: CUX-07。thinking.display を updates にして 'thought' step に書き、trace にメモ行として出す。所要時間は保存済みメッセージに持たせる。
- **ClaywareFilePicker と作成物カードの組み合わせ** — CreatedEntity の種類にファイルが無い。
  - 根拠: ClaywareFilePicker.tsx:35-49 はファイルを文字にして添付するだけ。saveGeneratedFile（copilotTurn.ts:386-407）と writeFile の結果はカードにならない（createdEntities.ts:15-16）。
  - 直し方: CUX-16。kind 'file' を足し、Artifacts のプレビューを開くカードにする。

## 項目

<a id="cux-00"></a>
### CUX-00

- **Claude の機能**: セッション中は tools と system を変えない（prompt cache と preserved thinking の前提）
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

chat.ts で次をする。(1) 最初のスライスで transcript.tools と transcript.system（COPILOT_SYSTEM_PROMPT＋連携の節＋索引）を凍結する。凍結した版の toolsetVersion が古ければ、休止中に run を引退させる（cutBack と同じ扱い）。(2) 毎ターンの文脈（ビュー・日付・口調・記憶）は、その回の新しい user メッセージの直後に {role:'system', content:'# 現在の文脈…'} として足し、以後は消さない。(3) トップレベルに cache_control:{type:'ephemeral'} を付けて会話の末尾を自動キャッシュする。system[0] の明示の区切りはそのまま残す（prompt-caching.md:176）。(4) 添付画像はプレースホルダに置き換えない。CUX-17 の file_id 化を同じ PR に入れる。(5) usage イベントの payload を input / cache_creation / cache_read / output に分ける。(6) beta thinking-binding-controls-2026-08-01 と thinking.block_binding.prefix_mismatch_behavior:'drop_block' を送り、応答の input_transformations を run_events に記録する。検証: web/tests で、凍結した tools / system が次のスライスで同じバイト列のまま返ること、文脈が messages の末尾にだけ足されること、画像が残ることを固定する。本番では、同じ run の 2 スライス目以降で cache_read が前回の入力合計の 9 割以上になることと、input_transformations が 0 件であることを run_events で見る。P0 のまま。

#### レビューの指摘

- 変更先が古い。レビュー中に worktree が origin/main（5e6697e2）へ fast-forward され、チャットのドライバは supabase/functions/run-agent/clay/drivers/chat.ts に移っている（stream 呼び出し chat.ts:532-541、saveTranscript chat.ts:264-270、buildCopilotTurn chat.ts:184）。index.ts は 1345 行になった（e84b16da / e05ebb68）
- messages の末尾にキャッシュの区切りが無い問題を扱っていない。区切りは system[0] だけ（copilotTurn.ts:270,281-285）。tools と system を凍結しても、会話の末尾は毎回読み直しで課金される。本番の 1.1〜1.4 ドル/M はこれと合う
- 履歴の書き換えがもう一つある。saveTranscript の stripToolResultImages が、人の添付画像を保存時にプレースホルダの文字に置き換えている（toolResultImages.ts:86-92、chat.ts:266）。モデルが見た履歴と次のスライスで送る履歴が違うので、それより後の thinking ブロックは無効になる。Fable 5.2 ではすべてのアカウントで 400 になる（models.md:78）
- 「未対応モデルは 400 を捕まえる」逃げ道は要らない。CLAY_MODELS の 4 つ（opus-5-5 / fable-5-2 / sonnet-5-5 / haiku-5-5）はすべて mid-conversation system message に対応している（platform-availability.md:51）
- 検証が弱い。cache_read が 0 でないことは、system がキャッシュされている今でも満たされる。しかも usage イベントは input・cache_creation・cache_read を 1 つの数に足している（chat.ts:439）ので、run_events からは区別できない
- 既存のテスト copilotResume.test.ts:21-23 が system[1] に文脈があることを固定しているので、書き換えが要る

#### 元の設計

チャットの run も他のドライバと同じく、最初のスライスで道具の定義と system の固定部分を transcript に凍結する。新しい道具（record_plan / ask_question / 開始の提案など）は新しい run から効く。Main chat のように長く続く run は、休んでいる時に凍結した版が古ければ引退させ、次の送信で新しい run を作る（文脈は今と同じく保存済み会話から seed）。毎ターン変わる文脈ブロック（口調・記憶・日付）は system から外し、その回の user メッセージの後ろに付ける。エンジン側の検討と重なるなら、そちらを正とする。

- **流用する資産**: 他ドライバの凍結（transcript.tools）、seedMessagesFromPanel、cutBack と同じ run の引退
- **変えるファイル**: `supabase/functions/run-agent/index.ts`, `supabase/functions/_shared/copilotTurn.ts`, `web/tests/chatDispatch.test.ts`
- **migration**: 不要（transcript jsonb に tools / system / toolsetVersion を足すだけ）
- **API**: 新規なし。毎ターンの文脈は {role:"system", content:"…"} を messages の末尾（user の直後）に置く（Sonnet 5.5 / Opus 5.5 / Haiku 5.5 はベータ不要。未対応モデルは 400 を捕まえて user ターンのテキストに落とす）
- **リスク**: 凍結後は接続の増減がその会話に反映されない（他ドライバと同じく「無くなった道具はエラーで答える」）。版が変わった直後の 1 通目は言葉だけの文脈になる。
- **検証**: 純粋関数（凍結した tools を次スライスがそのまま返す・版が違えば引退と判定する）を web/tests に追加、deno check。本番では同じ run の連続 2 スライスで cache_read が 0 でないことを run_events の usage で見る。

<a id="cux-01"></a>
### CUX-01

- **Claude の機能**: セッションへの再接続（裏で走っているターンに戻る）
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: none ／ **判定**: sound
- **状態**: 未着手

#### レビューの補足（sound）

- detach が呼ばれていない（grep で呼び出し元なし）ことと、running の run への送信を拒否していること（useClaywareCopilot.ts:448-451）は確認した
- awaiting_input で質問チケットを開いているときの表示は CUX-05 に依存する。CUX-05 より先に出すなら、この分岐は後回しにする

#### 元の設計

会話を開いたとき、その session の open run が queued / running なら、送信時と同じ追従ループに入る。send() の中の追従部分を follow(runId, sessionId) として切り出し、openSession と Space 切り替え後の openMain から attach(sessionId) を呼ぶ。awaiting_approval ならカードが出ているのでそのまま、awaiting_input で質問チケットが開いていれば質問カードを出す。使われていない detach は、会話を切り替える時の「追従だけやめる」に使う。

- **流用する資産**: useClaywareCopilot の追従ループ、fetchOpenCopilotRun、liveTurnFromSteps、readStop
- **変えるファイル**: `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/AIP/ai/CopilotProvider.tsx`, `web/tests/copilotResume.test.ts`
- **migration**: 不要
- **API**: なし
- **リスク**: 同じ会話を 2 つの窓で開くと両方が追従する（読むだけなので害はない）。
- **検証**: 「open run の状態 → attach するか」を純粋関数にして web/tests で固定。手元では送信直後に再読み込みし、Thinking の行と Stop が出ることを見る（API キー不要。run が queued のままでも表示は確かめられる）。

<a id="cux-02"></a>
### CUX-02

- **Claude の機能**: Stop / interrupt（押した時点で本当に止まる）
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

(1) callModel の中で 2 秒ごとに status を読み、cancelled なら AbortController.abort() で止める。signal は AbortSignal.any([timeout, stop.signal]) にする。(2) runLoop は callModel の直後にも cancelled を見る。止められていたら、すべての tool_use に is_error の tool_result を付けて追記し、cancelled で返す（execute は一度も呼ばない）。(3) クライアントは「止めています…」を最長 10 秒出し、次の送信は stoppedAssistantMessage が保存されるまで待たせる。検証: agentEngine.test.ts に、callModel が tool_use を返した直後に cancelled → execute が 0 回、is_error の結果が付く、のテストを足す。本番では、cancelled の run で停止の step より後に action / write / error の step が 1 つも無いことを SQL で見る。

#### レビューの指摘

- チャットのストリームに渡している signal は AbortSignal.timeout だけで、止める合図とつながっていない（chat.ts:541）。runLoop が cancelled を見るのはループの先頭だけ（agentLoop.ts:275）。この指摘は正しい
- 中断した呼び出しの usage については、SDK の stream.currentMessage.usage に message_start の入力トークンが入るので、それを記録できる（要確認）。出力トークンは数えきれない
- 止めたかどうかの検証を write step だけで見ると漏れる。チャットで write step になるのは連携の道具だけで（copilotTurn.ts:326）、Clayware 自身の作成・削除は action step として記録される（chat.ts の stepLater）
- Element 実行は非ストリームの create なので、(1) の中断は効かない。同じ AbortSignal を create の第 2 引数にも渡す必要がある
- 中断した応答の最後のブロックが、中断の目印の文（「This part of the response was interrupted before it finished.」）になることがある（model-migration.md:1770）。表示では落とす

#### 元の設計

3 点を直す。(1) モデル呼び出し中は 2 秒ごとに run の状態を見て、止められていたらストリームを中断する。(2) runLoop は callModel の直後、道具を実行する前にも cancelled を見る。止められていたら各 tool_use に「利用者が止めたため実行していません」の is_error 結果を付けて終わる（追記のみ）。(3) クライアントは Stop を押した後、サーバーの「停止しました」が保存済み会話に載るまで「止めています…」とし、次の送信を待たせる（最長 10 秒。今は古い run の停止メッセージが新しい質問の後ろに載る競合がある）。止めた時点までの言葉は draft を reply に確定して残す。

- **流用する資産**: 既存の cancelled 経路（stoppedAssistantMessage、'Stopped' の表示）、stream に渡している signal、draft step
- **変えるファイル**: `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/run-agent/index.ts`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/AIP/ai/ClaywareCopilotPanel.tsx`, `web/tests/agentEngine.test.ts`
- **migration**: 不要
- **API**: 新規なし。messages.stream の第 2 引数 signal を AbortSignal.any([AbortSignal.timeout(…), stop.signal]) にする。中断した呼び出しの usage の取り方（message_start の usage で入力分だけ記録できるか）は要確認。
- **リスク**: 中断した呼び出しの出力トークンが費用に計上されない可能性。Element 実行のループも同じ runLoop を通るので、cancelled の追加検査が既存の停止テストに影響しないか確認が要る。
- **検証**: runLoop の純粋テスト（callModel が tool_use を返し、その直後に cancelled が true → execute が 1 度も呼ばれず、is_error の結果が付く）。deno check。本番では停止した run の「停止しました」step より後に write step が無いことを SQL で確かめる。

<a id="cux-03"></a>
### CUX-03

- **Claude の機能**: 権限の確認（破壊的な操作は実行前に人が承認）
- **波**: 外した（P-32） ／ **優先**: P0 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: CUX-00

#### レビューで直した設計

今は出さない。オーナーへの判断（DEC Element）として出す。出す場合は、PERMISSION_ZERO を戻したときに効く場所に作る: EntryPolicy に approveEffects:['delete'] を足し、panel に設定する。copilotTurn の kindOf / needsApproval は isCatalogTool なら decideCall('panel', …) を見て、'approve' を 'write' 扱いにする。facts.catalogDecision を通して approvalVerdictFloors に入れる。実験中も「削除は人の確認が要る」を残したいなら、それは権限ではなく UI の確認として扱う。削除系の catalog 呼び出しを、承認とは別の『確認カード』（入力ハッシュ付き）に回すかどうかもオーナーが決める。検証は catalog の純粋テスト（PERMISSION_ZERO=false のとき panel の delete は 'approve'）。P0 から外し、『オーナー判断待ち』とする。

#### レビューの指摘

- 前提が今の main と合わない。P-32 の PERMISSION_ZERO=true（approvalPolicy.ts:98）のため、approvalVerdict はいつも 'allow' を返す（approvalPolicy.ts:113-116）。オーナーの 2026-12-03 の決定で、承認の層は実験として全部開けてある（20270221090000_permission_zero.sql:1-27）。approvalPolicy を通して削除に承認を足しても何も起きず、オーナーの決定にも反する
- EntryPolicy には効果（effect）単位で承認にする欄が無い。あるのは approveAreas（領域単位）だけ（catalog.ts:144-155）。'delete は承認' を書くには、新しい欄（例: approveEffects）を作る必要がある
- チャットの kindOf は、連携の道具でなければ必ず 'board' を返す（copilotTurn.ts:326）。そのため catalog の判断はチャットのループに届かない。integrationTools.ts:313 と clay/execute.ts:770 は 'element' でしか decideCall を呼んでいない

#### 元の設計

チャットで Clayware 自身の削除（deleteElement / bulkDeleteElements / deleteObject / deleteInitiative / deleteSubelement など effect が delete の呼び出し）と一括更新を、連携の書き込みと同じ承認カードに回す。panel の方針に「delete は承認」を足し、copilotTurn の kindOf / needsApproval がそれを読む。カードには対象の名前と件数を出す（実行前に行を読んで表示用の fields を作る）。承認は入力のハッシュに結び付き、Inbox にも出る既存の仕組みそのまま。プロンプトの「了承を得てから」は「承認カードで確かめる」に変え、二重に聞かないようにする。

- **流用する資産**: ApprovalDecisionCard（askReason 'catalog' は実装済み）、persistCopilotApproval、decideCall / mayNeedApproval、CopilotApprovalInboxCard
- **変えるファイル**: `supabase/functions/_shared/catalog.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/_shared/integrationTools.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/copilotContract.test.ts`
- **migration**: 不要
- **API**: なし
- **リスク**: 削除のたびにカードが出るので、片付けの依頼が 1 手増える（まとめて 1 枚のカードにする）。プロンプトの変更は system の変更なので CUX-00 と同時に出す。
- **検証**: catalog の純粋テスト（panel で delete は 'approve'、作成と更新は 'allow'）。本番では agent_actions に tool が delete 系の行が pending で立ち、executed になるまで対象が消えていないことを見る。

<a id="cux-04"></a>
### CUX-04

- **Claude の機能**: メッセージのキューと steering（応答中に次の指示を送る）、run を保ったままの中断
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: L ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: CUX-01, CUX-02

#### レビューで直した設計

2 段に分ける。第 1 段（S、P1、migration なし）: 応答中も入力を受け付け、未送信の分を『待機中』の吹き出しでクライアントに持つ（5 件まで、取り消せる）。run が休んだら（follow ループが終わったら）1 件ずつ送る。エンジンの 409 はそのまま。第 2 段（L、P2）: 境界での取り込み。queued_messages を足し、tool_result の後ろに text ブロックで入れる（設計どおり）。中断のときは、未解決の tool_use ごとに『利用者が中断したため実行していません』の is_error 結果を同じ user メッセージに先に入れ、その後ろに人の言葉を置く。ハーネスの知らせは後に続く role:'system' に入れ、毎ステップには入れない。検証: 第 1 段はキューを順に流す純粋関数のテスト。第 2 段は runLoop の追記テスト（それまでのメッセージがバイト単位で変わらないこと、未解決の tool_use に必ず結果が付くこと）。

#### レビューの指摘

- L で migration と RPC が 3 つ要るが、利用者の困りごとの大半（応答中に次の指示を打てない）は、クライアント側のキューだけで解ける
- 「今すぐ送る」で中断したとき、transcript の最後が tool_use を含む assistant のこともある。その場合、次の user メッセージは各 tool_use への tool_result を含まないと 400 になる。設計には『末尾の user に言葉を足す』としか書いていない
- mid-conversation system message は、user メッセージの直後に置き、messages の最後にあるか assistant が続く形でなければならない（typescript README.md:64）。ハーネスの知らせを tool_result を含む user の直後に置くこと自体は許されている。ただし Sonnet 5.5 は、道具の結果の直後に毎回入る知らせを注入と疑う（model-migration Sonnet 5.5 節）。知らせは間引く必要がある
- agent_runs への列追加は agentRunsColumnGrants.test.ts の検査対象になる。to_regclass のガードも要る（設計に記載あり）

#### 元の設計

応答中も入力と送信を受け付ける。エンジンは running の chat run への message を 409 にせず、キューに積んで 202 を返す。キューは次の境界で取り込む: (a) 道具の結果を返す user メッセージを作る時、tool_result の後ろに人の言葉を text ブロックで足す（履歴は追記のみ）。(b) 回答が終わった時にキューが残っていれば、回答を保存してから次の user メッセージとして続ける。保存済み会話では、取り込み時点でそれまでの assistant 分を 1 件として閉じ、人のメッセージを足す。画面は未取り込みの分を「待機中」の吹き出しで見せ、取り消せる。「今すぐ送る」は中断で、停止の合図を立てて run を awaiting_input で休ませ（cancelled にしない）、transcript を保ったまま次の言葉を末尾の user メッセージに足す。キューは文字だけ（添付は応答後）、5 件まで。

- **流用する資産**: runLoop の境界（afterTurn の直前）、chat() の message 入口、ai_sessions.messages への追記（updateCopilotSessionMessages）、'message' step、ユーザー吹き出しと AttachmentChips の見た目
- **変えるファイル**: `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/run-agent/index.ts`, `supabase/functions/run-agent/dispatch.ts`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/AIP/ai/agentData.ts`, `web/src/AIP/ai/ClaywareCopilotPanel.tsx`, `web/src/AIP/ai/CopilotMessages.tsx`, `web/src/AIP/ai/copilotSteps.ts`, `supabase/migrations/NEW_chat_message_queue.sql`
- **migration**: 要（to_regclass ガード付き）。agent_runs に queued_messages jsonb not null default '[]' と stop_requested_at timestamptz。authenticated に select (queued_messages, stop_requested_at) と update (stop_requested_at) を grant（agentRunsColumnGrants.test.ts が検査）。RPC を 3 つ: enqueue_chat_message(run_id, message)（開始者本人かつ status='running' の時だけ追記）、take_chat_messages(run_id)（service role。空にして中身を返す）、rest_chat_run(run_id, status, summary)（キューが空の時だけ休ませる。空でなければ 0 行で返し、ドライバが続ける）。
- **API**: 新規パラメータなし。形だけ決まっている: 途中の人の言葉は {role:"user", content:[…tool_result, {type:"text", text:<人の言葉>}]}（最後の tool_result の後ろ）。ハーネスの知らせ（「前の応答は利用者が止めました」）は人の言葉と同じブロックに入れず、続く {role:"system", content:"…"} に置く。roles は交互でなければ 400 なので、中断後の言葉は末尾の user メッセージに足す。
- **リスク**: 取り込みと休止の競合（RPC で原子的にする）。Sonnet 5.5 は tool_result の中や直後の system に置いた人の言葉を注入と疑うので、置き場所を守る。保存済み会話を途中で閉じるので、ライブ表示は 'message' step が増えたら保存済みを読み直す必要がある。
- **検証**: runLoop の純粋テスト（interject が返した文字が tool_result の後ろの text ブロックになる・前のメッセージは 1 バイトも変わらない）。dispatch のテスト（chat + running の message は 'queue'）。SQL のテストは既存の migration テストの形で grant と RPC の定義を検査。本番では queued_messages が空に戻り、同じ run の step に 2 つ目の 'message' が載ることを見る。

<a id="cux-05"></a>
### CUX-05

- **Claude の機能**: AskUserQuestion（選択肢つきの質問カード）
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: CUX-00

#### レビューで直した設計

migration（to_regclass ガード付き）で次をする。question_tickets_select を『activity_space_id がある、かつ（run が mode<>'copilot' ならメンバー、copilot なら agent_runs.triggered_by = auth.uid()）』に変え、tried に default '' を付ける。questionTickets.ts に validateChatTicket（tried 不要、options 2〜5）を足す。answerAllowed は 'execute' と 'chat' を許す。chat.ts に case 'question' を足して awaiting_input で休ませ、質問の id を ai_sessions.messages に保存する。message 入口で transcript.question があれば、tool_result に『下のメッセージで回答』を入れ、言葉は後ろの text ブロックにする。通知（kind 'question'）は開始者 1 人だけに送る。カードは QuestionTicketCard として AIP/ai に切り出す。検証: RLS は migration テストで policy の文面を検査する。純粋テストは answerAllowed('chat')、validateChatTicket、toKeptMessages が questions を残すこと。本番では、copilot の run のチケットが他のメンバーの select で 0 行になることを SQL で見る。

#### レビューの指摘

- RLS で中身が漏れる。question_tickets の select は Space のメンバー全員に開いている（20261209090000_question_tickets.sql:91）。個人の会話（ai_sessions は本人だけ）から起票した質問文・選択肢・context が、Space 全員に読める
- tried は NOT NULL で（同 migration:69）、validate でも必須（questionTickets.ts:170-172）。『チャットでは求めない』には、列の既定値かチャット用の検査が要る。migration『不要』は誤り
- チャットのドライバには question の結果を処理する分岐が無い（chat.ts の switch は finished / approval / yield / cancelled だけ。:654-709）。answerAllowed は execute だけを許す（dispatch.ts:78-80）
- メッセージは awaiting_input から run を取れる（dispatch.ts:103）。そのため、質問待ちの run に普通のメッセージが届いたとき、それを tool_result に変える処理が要る。設計に方針はあるが、置き場所（chat.ts の message 入口）が書かれていない

#### 元の設計

チャットの道具に ask_question を足す（kind は question。Element 実行と同じチケットの形: question / options 2〜5 件 / recommended 1 件 / context.decision。tried と standing_topic はチャットでは求めない）。呼ばれたら question_tickets に run_id=チャットの run、element_id=null で起票し、ターンは awaiting_input で休む。保存済みメッセージに questions:[{ticketId}] を持たせ、回答の下に質問カードを出す。カードは QuestionTicketInboxCard の中身（選択肢ボタン・おすすめの印・自由記述）を AIP/ai/QuestionTicketCard に切り出して Inbox とチャットで共用する。ボタンは既存の answerQuestionTicket → エンジンの answer 入口（chat も許可）で、答えは ask_question の tool_result としてそのまま届く。カードを使わず普通に打ったメッセージは、開いている質問への自由回答として扱う（tool_result に「下のメッセージで回答」と入れ、言葉は後ろの text ブロック）。席を外しても Inbox の「Clay への依頼」に同じ質問が出る。Space の無い個人の会話では道具を出さない。

- **流用する資産**: question_tickets、ensureQuestionTicket / validateTicketAnswer / markQuestionAnswered、runLoop の question 休止、useQuestionTicket / answerQuestionTicket、ClayRequestView の「あなた待ち」、通知 kind 'question'
- **変えるファイル**: `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/_shared/questionTickets.ts`, `supabase/functions/_shared/copilotSession.ts`, `supabase/functions/run-agent/dispatch.ts`, `supabase/functions/run-agent/index.ts`, `web/src/AIP/ai/QuestionTicketCard.tsx`, `web/src/ActivitySpace/home/QuestionTicketInboxCard.tsx`, `web/src/AIP/ai/CopilotMessages.tsx`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/AIP/ai/copilotSteps.ts`
- **migration**: 不要（question_tickets.element_id は null 可、run_id で結ぶ。通知 kind 'question' もある）
- **API**: 新規なし（クライアント側の道具を 1 つ足すだけ。tool_choice は使わない）
- **リスク**: 期限切れ（7 日）の後始末は run を completed にするので、チャットでは次の送信が新しい run になる（カードは期限切れと出す。文言はチャット用に分ける）。聞きすぎを防ぐため、プロンプトで「曖昧で、間違えると手戻りが大きい時だけ」と書く。道具の追加なので CUX-00 が前提。
- **検証**: 純粋テスト: answerAllowed('chat')、チャット用の validate（tried なしで通る）、toKeptMessages が questions を落とさない、liveTurnFromSteps が question step を読む。本番では question_tickets に element_id が null の行が立ち、answered になった後、同じ run の step が続くことを見る。

<a id="cux-06"></a>
### CUX-06

- **Claude の機能**: タスクリスト（TodoWrite）の固定表示
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: sound
- **状態**: 未着手
- **依存**: CUX-00

#### レビューの補足（sound）

- record_plan の実体は今 clay/execute.ts:1456 にある（index.ts:2253 ではない）
- 道具の追加なので、CUX-00 の凍結が先に要る（Sonnet 5.5 は、使う道具を最初のリクエストで宣言するよう求めている）

#### 元の設計

2 層にする。(1) そのターン限りの計画: チャットに record_plan を足す（steps:[{title, status: todo|in_progress|done}]。呼ぶたびに全体を渡し、最新が正）。ドライバは Element 実行と同じ 'plan' step を書き、保存済みメッセージに plan を持たせる。画面は応答中は入力欄のすぐ上（CredentialChatHint の位置）に固定し、終わったら回答の下のカード群に置く。行は PlanCard と同じ並び（ElementProgressMark ＋ 題、済みは薄く、見出しに 済/全）。(2) 残す仕事: 会話をまたぐ仕事は Clay が Element と Sub-element を作り、作成物カード（行を生読みするので Status が動く）がタスクリストになる。計画カードの「Element として残す」は人が押すと次のメッセージを送るだけ（接続カードの Continue と同じ作り）。Element 実行側の record_plan にも同じ status を足し、AgentRunPanel の上に同じ部品を出す。

- **流用する資産**: INTERNAL_TOOLS の record_plan、'plan' step、PlanCard の行の作り、ElementProgressMark、CreatedEntities、createSubelement / toggleSubelementComplete
- **変えるファイル**: `supabase/functions/run-agent/agentTools.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/_shared/copilotSession.ts`, `supabase/functions/run-agent/index.ts`, `web/src/AIP/ai/ChatPlan.tsx`, `web/src/AIP/ai/copilotSteps.ts`, `web/src/AIP/ai/CopilotMessages.tsx`, `web/src/AIP/ai/ClaywareCopilotPanel.tsx`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/ActivitySpace/execution/element/agent/AgentRunPanel.tsx`
- **migration**: 不要
- **API**: なし
- **リスク**: 短い依頼でも計画を書くと 1 ターン余計にかかる（プロンプトで「3 手以上の時だけ」）。見た目は clayware-design スキルに従い、新しい印は作らない。道具の追加は CUX-00 が前提。
- **検証**: 純粋テスト: liveTurnFromSteps が最新の plan step を返す、planOf が不正な JSON を捨てる、toKeptMessages が plan を残す。本番では mode='copilot' の run に type='plan' の step が載ることを見る。

<a id="cux-07"></a>
### CUX-07

- **Claude の機能**: 進捗の表示（thinking の updates、道具とサーバー側道具の経過）
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: CUX-00

#### レビューで直した設計

chat.ts の呼び出しを client.beta.messages.stream({ …, thinking:{type:'adaptive', display:'updates'}, betas:['thinking-display-updates-2026-08-18'] }) にする。ただし model が Haiku 5.5 のときは display を付けない（モデル別の表を aiPricing の隣に持つ）。thinking_delta の文字が空でないブロックだけを 'thought' step にする。中断の目印の文は表示しない。ブロックは変えずに transcript へ戻す。Element 実行（clay/execute.ts の beta.messages.create）は betas 配列に同じ値を足す。検証: 純粋テストで、空のブロックと中断の目印から step を作らないこと、note を道具の数に入れないことを固定する。本番では copilot の run に 'thought' step があり、run_events に 400 が無いことを見る。P0 に上げる。

#### レビューの指摘

- 『display を途中で変えると thinking が無効になるか要確認』は文書で答えが出ている。system / tools / messages 以外のパラメータ（thinking.display も含む）を変えても無効にならない（model-migration.md:1651）。新しい run に限る必要はない
- Haiku 5.5 は display:'updates' に対応していない（platform-availability.md:55 の対応モデルに無い）。CUX-10 で Haiku を選ぶと 400 になる
- チャットは modelClient.messages.stream（ベータではない方）を呼んでいる（chat.ts:532）。betas を送るには client.beta.messages.stream に替える必要がある
- 中断の目印の文と、空の thinking ブロックの扱いが書かれていない（model-migration.md:1770）
- 優先度について: Sonnet 5.5 では道具の合間のメモが thinking ブロックで返り、今は空なので、チャットは長い作業の間黙って見える（model-migration Sonnet 5.5 節）。これは今壊れているものの修理にあたる

#### 元の設計

チャットのモデル呼び出しに thinking の表示を頼み、道具の合間の進捗メモを受け取る。ストリームの thinking_delta をためて、ブロックが閉じたら 'thought' step（題は 1 行目、詳細は全文）に書く。ブロック自体は今までどおり変えずに transcript へ戻す。クライアントは 'thought' を trace のメモ行として道具の行と同じ並びに出す（道具の前に来る順のまま）。保存済みメッセージの toolEvents にも note として残し、ターンの所要時間を tookMs で持たせて「Thought for Ns」を保存後も出す。Element 実行は非ストリームなので、応答の thinking ブロックの文字を同じ 'thought' step に書く（AgentRunPanel はすでにメモ行として描く）。

- **流用する資産**: ThinkingTrace（steps / seconds）、'thought' step と workTrace の note、draft の間引き（draftDue）、recordServerStep
- **変えるファイル**: `supabase/functions/run-agent/index.ts`, `supabase/functions/_shared/copilotSession.ts`, `web/src/AIP/ai/copilotSteps.ts`, `web/src/AIP/ai/copilotToolCards.ts`, `web/src/AIP/ai/CopilotMessages.tsx`, `web/src/AIP/ai/useClaywareCopilot.ts`
- **migration**: 不要
- **API**: thinking: { type: "adaptive", display: "updates" } と beta ヘッダ thinking-display-updates-2026-08-18（client.beta.messages.stream の betas）。ベータを使わないなら display: "summarized"（推論の要約も混ざる）。ストリームは content_block_delta の delta.type === "thinking_delta"。display を会話の途中で変えた時に既存の thinking ブロックが無効になるかは要確認なので、新しい run からだけ有効にする。
- **リスク**: step の書き込みが増える（メモは閉じた時に 1 回だけ書く）。メモの文面は表示用で、指示としては扱わない。
- **検証**: 純粋テスト: 'thought' step が note として順番どおり live turn に入る、toolCardOf が note を道具と数えない（「Used n tools」の数に入れない）。deno check。本番では chat run に type='thought' の step が出て、reply より前に並ぶことを見る。

<a id="cux-08"></a>
### CUX-08

- **Claude の機能**: サブエージェントへの委任と、その経過を親の会話で見る
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: CUX-00

#### レビューで直した設計

StartRunsCard（propose_run_start、conversation.ts:32）を AIP/ai に移してチャットにも出す、という部分はそのままでよい。加えて engageDrive との関係を決める。案A: panel の core / 説明から engageDrive を外し、長い仕事も StartRunsCard（人が押す）を入口にする。案B: engageDrive を残すなら、その結果（engagementId・根の Element）を created に載せ、チャットに『駆動中』のカード（停止は stopDrive）を出す。どちらにするかはオーナーの判断。実行カードは終わったら追従を止め、3 件を超えたら畳む。検証: start_request の読み取りと、開始できない Element を除く判定の純粋テスト。本番では triggered_from='chat' の run と、copilot の run の start_request step が対応していることを見る。

#### レビューの指摘

- 『Clay は実行を始めない』という前提は、今の main では崩れている。panel の catalog に engageDrive がある（boardTools.ts:564-575, 1485-1502）。Clay がこれを呼ぶと drive_engagements が立ち、駆動エンジンが後継の開始や止まった run の再開を人の操作なしに行う（driveEngine.ts:1-20, 307）。チャットにはその経過を見せる場所が無い
- triggered_from に制約が無いことは正しい（20260514000001_agent_runs.sql:40 はコメントだけ）
- useAgentRun は Element ごとにポーリングするので、カードの数だけ読み込みが増える

#### 元の設計

チャットに Portfolio 会話と同じ「開始の提案」を足す（START_TOOL。elementIds を受け、題を控えた start_request step を書く）。回答の下に StartRunsCard が出て、人が押すと既存の startElementRun が本人の権限で始める（Clay 自身は始めない。押す時に Status・open run・未接続のコネクタを確かめ直す）。始まった Element ごとに実行カードを並べる: useAgentRun(elementId) の headline・末尾 3 行の step・完了と検証の結果、待っていれば承認カードか質問カード、「Element を開く」。部品は AgentRunPanel と同じ workTraceView。StartRunsCard は ActivitySpace から AIP/ai に移し、Portfolio 会話もそこから使う。子の実行が終わった知らせは、CUX-04 のキューにハーネスの知らせとして積み、次に人が話した時に Clay が読む（人のいない所で勝手に次のターンは始めない）。

- **流用する資産**: START_TOOL と start_request step、StartRunsCard、startElementRun、useAgentRun、traceFromRunSteps、TraceHeadline / TraceStepList / TraceCompletion、ApprovalDecisionCard、ConnectRequestCard
- **変えるファイル**: `supabase/functions/run-agent/conversation.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/run-agent/index.ts`, `web/src/AIP/ai/StartRunsCard.tsx`, `web/src/AIP/ai/ChatRunCard.tsx`, `web/src/ActivitySpace/strategy/initiative/StrategyConversation.tsx`, `web/src/AIP/ai/CopilotMessages.tsx`, `web/src/AIP/ai/copilotSteps.ts`, `web/src/AIP/ai/agentData.ts`
- **migration**: 不要（triggered_from に 'chat' を足すだけ。制約は無い）
- **API**: なし
- **リスク**: 実行カードが多いと会話が長くなる（3 件を超えたら畳む）。useAgentRun は Element ごとにポーリングするので、終わった実行は止める。鎖の範囲（chain scope）をチャット起点で発行するかはエンジン側の設計に従う。
- **検証**: 純粋テスト: start_request の detail を proposal に読む、開始できない Element（done / open run あり）を除く判定。本番では triggered_from='chat' の agent_runs が立つことと、そのチャット run の step に start_request があることを見る。

<a id="cux-09"></a>
### CUX-09

- **Claude の機能**: 会話の編集・やり直し・fork
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: sound
- **状態**: 未着手

#### レビューの補足（sound）

- 複写するメッセージには、承認のほかに、質問チケット（CUX-05）・接続提案・資格情報の要求の id も入っている。別の run のものを fork 先から操作できないよう、これらも外す必要がある

#### 元の設計

fork は ai_sessions の行の複写: 選んだメッセージまでを保存形（toKeptMessages）で新しい会話に入れ、同じフォルダに「（題）のコピー」として開く。run は持たせないので、最初の送信で今と同じく言葉から seed される。複写の中の未決の承認カードは期限切れに直し、runId / actionId を外す（別の run の承認を fork から決められないように）。各回答の操作列に「ここから分ける」を足す。途中の質問の編集は「そこから fork して編集」（元の会話は残る）、最後の質問の編集と再試行は今のまま。途中の回答の再試行も fork に寄せる。

- **流用する資産**: library.saveSession（新規行の作成）、openSession、toKeptMessages、copilotTitleOf、ActionButton の並び
- **変えるファイル**: `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/AIP/ai/CopilotProvider.tsx`, `web/src/AIP/ai/CopilotMessages.tsx`, `web/src/AIP/ai/ClaywareCopilotPanel.tsx`, `web/src/AIP/ai/AiSidebar.tsx`, `web/tests/copilotContract.test.ts`
- **migration**: 不要
- **API**: なし
- **リスク**: fork 先は道具の結果を知らない（言葉だけ）。Clay が「さっきの一覧」を読み直す 1 手が要ることがある。Main chat は 1 つなので fork 先は普通の会話になる。
- **検証**: 純粋テスト forkKeptMessages（指定位置で切る・pending の承認を expired にして id を外す・添付は名前だけ）。本番では ai_sessions に新しい行ができ、その最初の run の transcript が seed 由来であることを見る。

<a id="cux-10"></a>
### CUX-10

- **Claude の機能**: モデルと effort の選択
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: CUX-00

#### レビューで直した設計

チャットの effort は claySettings とは別の既定（low）にし、ClayControls で選べるようにする。output_config.effort はトップレベルで run に凍結する。途中で変えたい場合だけ、beta mid-conversation-output-config-2026-07-01 の {role:'system', content:[], output_config:{effort}} を新しい user の直後に置く（adaptive が前提）。選べるモデルは、CUX-00 が入るまで sonnet-5-5 / opus-5-5 / haiku-5-5 に限る。AGENT_MODELS に fable-5-2（8 / 40 / 0.20、cache write は 1.25 倍）を足し、Sonnet の cacheRead を 0.10 に直し、Haiku は 100K 超の単価を costAt に入れる。webTools / display / code_execution の可否はモデル別の表で決める。検証: 純粋テストで costOf の値（文書の単価と一致）、許可されないモデル / effort を拒否すること、モデルが変わったら run を引退させる判定を固定する。

#### レビューの指摘

- 既定の effort が文書の勧めと違う。Sonnet 5.5 のチャットは low から始めるよう勧めている（model-migration Sonnet 5.5 checklist『start at medium for agentic coding, low for chat』）。claySettings の既定 medium（claySettings.ts:25）をそのままチャットに使うと、毎回の返事の前に thinking が入り、最初の文字が出るまで遅くなる
- claude-fable-5-2 は、履歴の書き換え検査をすべてのアカウントに強制する（models.md:78）。今のチャットは毎メッセージ system を変え、画像も置き換えているので、Fable を選ぶと 2 通目以降が 400 になる。CUX-00 と画像の修正が入るまで、選択肢に出してはいけない
- Fable 5.2 の単価は文書にある（8 / 40 ドル、cache read 0.20、5 分の cache write 10）。要確認ではない
- aiPricing の値が誤っている: Sonnet 5.5 の cacheRead 0.2（正しくは 0.10、aiPricing.ts:6 と models.md:89）。Haiku 5.5 は 100K を超えると 0.5 / 2.5 の段階料金（models.md:91）だが、一律の値になっている
- Haiku 5.5 は display:'updates' 非対応。thinking を disabled にした場合は、メッセージごとの effort が 400 になる

#### 元の設計

入力欄の下段（クリップの並び）に既存の ClayControls を置く。送信時に model と effort を message と一緒に送り、エンジンは許可リスト（AGENT_MODELS にあるもの）で検査して run に凍結する（agent_runs.model に記録、effort は transcript に）。会話の途中でモデルを変えたら、クライアントが run を引退させて次の送信で新しい run を作る（キャッシュも thinking もモデルに結び付くため。1 行で知らせる）。effort は run の最初に決め、途中の変更は次の run から。費用は run のモデルの単価で計算する。既定は medium を明示する。

- **流用する資産**: ClayControls / claySettings（そのまま）、agent_runs.model 列、isAgentModel、cutBack（run の引退）、webTools(model)
- **変えるファイル**: `web/src/AIP/ai/ClaywareCopilotPanel.tsx`, `web/src/AIP/ai/agentData.ts`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/Function/shared/claySettings.ts`, `supabase/functions/run-agent/index.ts`, `supabase/functions/_shared/aiPricing.ts`
- **migration**: 不要（model 列は既存）
- **API**: model: 選んだ id。output_config: { effort: "low" | "medium" | "high" }（トップレベル。変えるとキャッシュが切れるので run で固定）。会話の途中で effort だけ変えたい場合は beta mid-conversation-output-config-2026-07-01 の {role:"system", content:[], output_config:{effort}} を新しい入力の user ターンの直後に置く（任意の第 2 段）。
- **リスク**: CLAY_MODELS の claude-fable-5-2 は aiPricing に単価が無い（チャットの選択肢からは外すか、単価を確かめて足す。要確認）。Haiku 5.5 では Web 検索の絞り込みと code_execution が付かない（copilotTurn.ts:277-279）ので、できることが減る。
- **検証**: 純粋テスト: 受け取った model / effort の検査、run のモデルで costOf を呼ぶ、モデルが変わったら引退と判定する。本番では agent_runs.model が選んだ値で、run_events の usage の費用がその単価に合うことを見る。

<a id="cux-11"></a>
### CUX-11

- **Claude の機能**: コンテキストと費用のメーター
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

CUX-10 の単価修正と usage payload の分割（CUX-00 と共通）を前提にする。窓はモデル別の表（すべて 1,000,000）で持つ。費用は agent_runs.cost_usd（ブラウザに grant 済み、agent_engine_v2.sql:432-434）を合計し、run_events は読めたときだけ内訳に使う。検証: chatMeter の純粋テストに加え、costOf が文書の単価と一致するテストを足す。

#### レビューの指摘

- 表示する費用が、aiPricing の誤った値（Sonnet の cacheRead が 2 倍、Haiku の段階料金なし）のまま出る
- usage イベントは cache を含めて 1 つの入力数に足している（chat.ts:439）。『直近の入力 ÷ 窓』は出せるが、キャッシュの当たり具合は出せない。設計の『エンジン 1 行』は前提として必須
- 窓の大きさは要確認ではない。4 モデルとも 1M（models.md:60-74）
- run_events を Space のメンバーが読める、という前提は確かめていない（要確認）

#### 元の設計

Agent 画面のヘッダ右に小さな表示（文脈の使用率と、この会話の費用）を置き、押すと内訳が開く: 直近の呼び出しの入力トークン ÷ モデルの窓（Sonnet 5.5 は 1M）、この会話の累計費用、このメッセージの費用と 1 通あたりの上限（5 ドル）。使用率が高い時だけ「新しい会話を始める」を出す。数字はすでに記録されているものを読むだけ: agent_runs の cost_usd / input_tokens / output_tokens（ブラウザに grant 済み）と、run_events の最新の usage（Space のメンバーは読める）。Space の無い個人の会話は費用だけ出す。

- **流用する資産**: fetchAgentRunState、run_events の usage 行、TraceHeadline の費用表示の書式
- **変えるファイル**: `web/src/AIP/ai/agentData.ts`, `web/src/AIP/ai/chatMeter.ts`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/AIP/ai/ClaywareCopilotPanel.tsx`, `supabase/functions/run-agent/index.ts`
- **migration**: 不要
- **API**: なし（count_tokens は呼ばない。応答の usage をそのまま使う）。キャッシュの当たり具合も出すなら、usage イベントの payload に cache_read と cache_creation を分けて入れる（エンジンの 1 行）。
- **リスク**: モデルごとの窓の大きさを表に持つ必要がある（Haiku 5.5 の値は要確認）。数字を常時出すと画面がうるさいので、既定は小さく、内訳は開いた時だけ。
- **検証**: 純粋テスト chatMeter（入力 0 の時は出さない・上限の 8 割で注意の状態になる）。本番では run_events の kind='usage' の最新行と表示が一致することを SQL と見比べる。

<a id="cux-12"></a>
### CUX-12

- **Claude の機能**: スラッシュコマンド（Skills を名前で呼ぶ）
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

/ の候補（useDefinitions、definitionData.ts:35）で選んだハーネスは refs:[{kind:'harness', id, title}] として送る。エンジンは CUX-13 と同じ検査（本人が読めるか）をしてから、『利用者が指定したハーネス: 名前（id）。readHarness で読んで従うこと』を user メッセージの text ブロックに足す。CUX-12 と CUX-13 は 1 つの composerTriggers / ComposerSuggest として、1 本の PR にまとめる。

#### レビューの指摘

- エンジンがハーネスの本文を読んで user メッセージに入れる作りは、要らない経路を足している。チャットにはもう readHarness があり（harnessTools.ts:23、本人の権限で読む）、プロンプトも『合うものがあれば読んで従う』と書いている（copilotTurn.ts:53）
- CUX-13 と同じ『名指しを refs で送り、中身は Clay が道具で読む』形にすれば、エンジン側の変更はほぼ無くなる

#### 元の設計

入力欄の行頭で / を打つと候補が開く: その Space の有効なハーネス（useDefinitions）と、少数の組み込み（/new 新しい会話、/fork）。ハーネスを選ぶと入力欄の上にチップが付き（添付チップと同じ列）、送信時に harnessId を送る。エンジンは本人の権限で定義を読み（読めなければ断る）、その回の user メッセージに「ハーネス: 名前」と本文の text ブロックを足す（新しいメッセージの一部なので追記のみ）。保存済みメッセージにはハーネスの名前と id を残し、吹き出しにチップで出す。候補の操作（矢印・Enter・Esc）はコメント欄の @ 候補と同じ作り。

- **流用する資産**: useDefinitions、definitions の RLS、AttachmentChips の列、CommentThread の候補リストの作り、Popover / MenuShell
- **変えるファイル**: `web/src/AIP/ai/composerTriggers.ts`, `web/src/AIP/ai/ComposerSuggest.tsx`, `web/src/AIP/ai/ClaywareCopilotPanel.tsx`, `web/src/AIP/ai/agentData.ts`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/AIP/ai/CopilotMessages.tsx`, `supabase/functions/run-agent/index.ts`
- **migration**: 不要
- **API**: なし（ハーネス本文は user メッセージの追加 text ブロック）
- **リスク**: 長いハーネス本文が毎回の入力に載る（その回の 1 度だけ。以後は履歴としてキャッシュに乗る）。ハーネスが求めるコネクタが未接続なら、既存の propose_connection に流れる。日本語入力中の / を誤検出しないよう、変換中は候補を開かない。
- **検証**: 純粋テスト detectSlashQuery（行頭だけ・URL の / では開かない・変換中は無視）。本番では chat run の step に「ハーネスを読み込みました」が載り、ai_sessions.messages の user 行に harness が残ることを見る。

<a id="cux-13"></a>
### CUX-13

- **Claude の機能**: @ メンションで文脈を固定する
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: sound
- **状態**: 未着手
- **依存**: CUX-12

#### レビューの補足（sound）

- globalSearch（searchData.ts:33）と detectMentionQuery（mentions.ts）があることは確認した
- toKeptMessages の許可リストに refs を足すことを、テストで固定する必要がある

#### 元の設計

入力欄で @ を打つと Element・Object・Portfolio・Note・ファイルの候補が開く（⌘K と同じ globalSearch）。選ぶと入力欄の上にチップが付き、送信時に refs:[{kind, id, title}] を送る。エンジンは各 ref を本人の権限で読めるか確かめ（読めないものは落とす）、その回の user メッセージに「利用者が指定した参照」と名前・種類・UUID の text ブロックを足す。中身は入れない（Clay が getElement などで読む）ので、番号の取り違えや「見つからない」が減る。最初の Element を context.elementId に入れ、記憶の絞り込みにも効かせる。ファイルは今のピッカーと同じく文字で添付する。保存済みメッセージに refs を残し、吹き出しのチップから開ける。画面を開いているだけでは何も送らない（Agent の会話は画面に結び付けない決まりのまま）。

- **流用する資産**: detectMentionQuery / mentionMatchRank、globalSearch、EntityChip、openInApp、copilotContextHint、loadMemoryContext の elementId
- **変えるファイル**: `web/src/AIP/ai/composerTriggers.ts`, `web/src/AIP/ai/ComposerSuggest.tsx`, `web/src/AIP/ai/ClaywareCopilotPanel.tsx`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/AIP/ai/CopilotMessages.tsx`, `supabase/functions/run-agent/index.ts`
- **migration**: 不要
- **API**: なし
- **リスク**: コメント欄の @ は人の名前、こちらは記録なので、同じ記号で意味が違う（候補の見出しで種類を示す）。toKeptMessages の許可リストに refs を足し忘れると、切り戻しで消える。
- **検証**: 純粋テスト: refs の検査（知らない kind を落とす）、user メッセージに足すブロックの文面、toKeptMessages が refs を残す。本番では refs 付きのターンで最初の道具が getElement / getObject になり、Element not found の error step が出ないことを見る。

<a id="cux-14"></a>
### CUX-14

- **Claude の機能**: Web の出典（citations / sources）の表示
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: anthropic-hosted ／ **判定**: sound
- **状態**: 未着手

#### レビューの補足（sound）

- web_search の結果ブロックと citations の項目名は、参照文書に載っていない（tool-use-concepts.md:237-255 には宣言の形だけ）。設計どおり、本番の transcript から fixture を取るのが正しい

#### 元の設計

チャットのドライバは、応答の中の Web 検索結果と、文章に付いた引用から URL と題を集め、保存済みメッセージに sources:[{url, title}]（重複を除き 12 件まで）を残す。Web 検索の step の詳細にも上位の結果を入れ、道具カードを開くと見えるようにする。回答の下に「出典」の列（題のリンクと外部リンクの印。質問カードのリンク一覧と同じ作り）を出す。暗号化された検索結果のブロックは今までどおり変えずに transcript へ戻す。

- **流用する資産**: recordServerStep、ToolCallCard の result、QuestionTicketInboxCard のリンク一覧の作り、ExternalLink
- **変えるファイル**: `supabase/functions/_shared/webTools.ts`, `supabase/functions/_shared/copilotSession.ts`, `supabase/functions/run-agent/index.ts`, `web/src/AIP/ai/CopilotMessages.tsx`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/AIP/ai/copilotToolCards.ts`
- **migration**: 不要
- **API**: リクエストは今のまま（web_search_20260209 / web_fetch_20260209）。応答側のブロックの形（検索結果ブロックの url / title、text ブロックの citations の項目名）は参照文書に載っていないので要確認。実物の応答 1 件を transcript から確かめてから抽出関数を書く。
- **リスク**: 絞り込み付きの検索では結果がコードの中で処理され、引用が付かない回答がある（その時は検索した語と開いたページの URL だけを出典にする）。
- **検証**: 本番の transcript から Web 検索を含む応答を 1 件取り、それを fixture にした純粋テスト（sourcesOf が URL を重複なく返す）。本番では ai_sessions.messages の assistant 行に sources が載ることを見る。

<a id="cux-15"></a>
### CUX-15

- **Claude の機能**: 裏の仕事が終わった時の通知
- **波**: 第 3 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: none ／ **判定**: sound
- **状態**: 未着手
- **依存**: CUX-01

#### レビューの補足（sound）

- notifications の kind 'status_change' があることは確認した（question_tickets migration:99-103 の check に含まれる）

#### 元の設計

3 段で知らせる。(1) アプリ内: AI の画面が出ていない時にターンが終わったら、既存のトーストで「Clay が答えました」と会話の題を出し、押すと Agent を開く。(2) 会話の一覧: Space の session の open run を読み、実行中と「あなた待ち」（承認・質問）の印を行に出す。(3) 席を外していた時: ターンが 2 スライス以上かかった、または承認・質問で止まった場合に、agent_run_id 付きの通知を 1 件入れる。Inbox ではすでにある「Clay への依頼」の読み物が開き、そこから会話へ飛べる。

- **流用する資産**: notifySuccess（Toaster）、useCopilotStreaming、notifications.agent_run_id、ClayRequestView と openOnArrival、PanelLayout の行
- **変えるファイル**: `web/src/AIP/ai/CopilotProvider.tsx`, `web/src/hooks/useAiConversations.ts`, `web/src/AIP/ai/AiSidebar.tsx`, `web/src/ActivitySpace/home/InboxView.tsx`, `supabase/functions/run-agent/index.ts`
- **migration**: 不要（通知は既存の kind 'status_change' と agent_run_id 列を使う）
- **API**: なし
- **リスク**: 通知が多いと Inbox が埋まる（条件を長いターンと待ちに絞る。設定のミュートは既存の kind 単位）。一覧の印のために open run を読む問い合わせが 1 つ増える。
- **検証**: 純粋テスト: 通知を出す条件（スライス数・待ちの種類）、一覧の印の判定（running / awaiting_approval / 質問あり）。本番では notifications に agent_run_id がチャット run の行が入り、Inbox で開けることを見る。

<a id="cux-16"></a>
### CUX-16

- **Claude の機能**: 生成したファイルの表示（成果物カード）
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: sound
- **状態**: 未着手

#### レビューの補足（sound）

- createdOf の検査が 3 か所に分かれていることは、設計がリスクに挙げているとおり

#### 元の設計

作成物カードに kind 'file' を足す。writeFile / createDocument / saveGeneratedFile が成功したら、ファイルの id・名前・置き場所を created として返し、回答の下に他の作成物と同じカードで出す（種類のアイコンと名前、押すと Artifacts のプレビューで開く）。行は生読みするので、版が上がればカードも新しい名前と版を示す。消されていれば薄く出す（今のカードと同じ扱い）。

- **流用する資産**: CreatedEntities / CreatedEntityCard、createdOf、FileTypeIcon、openInApp、既存のファイルのプレビュー
- **変えるファイル**: `supabase/functions/_shared/createdEntities.ts`, `supabase/functions/_shared/copilotTurn.ts`, `web/src/AIP/ai/CreatedEntityCard.tsx`, `web/src/AIP/ai/copilotSteps.ts`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/AIP/ai/clayRequestModel.ts`
- **migration**: 不要
- **API**: なし（saveGeneratedFile は今までどおり Files API からの download を使う）
- **リスク**: kind の追加は 3 か所の検査（サーバーの createdOf、クライアントの createdOf、AgentRunPanel の読み取り）をそろえる必要がある。
- **検証**: 純粋テスト: createdOf('writeFile' / 'createDocument' の結果) が file を返す、クライアントの createdOf が kind 'file' を通す。本番では tool step の detail に created[kind=file] が載ることを見る。

<a id="cux-17"></a>
### CUX-17

- **Claude の機能**: 添付ファイルの持ち方（会話に残る・やり直しで送り直せる）
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: CUX-09

#### レビューで直した設計

添付の PDF と画像は、最初の送信時に Files API に上げ、{type:'document'|'image', source:{type:'file', file_id}} で参照する。transcript には file_id だけを残し、置き換えはしない。file_id は run ごとに控え、他の会話からは参照させない（conversationFileIds と同じ考え方）。会話を消すときは上げたファイルも消す。Clayware のファイルとして残す部分（会話の置き場所）は、第 2 段として P2 のままにする。検証: 純粋テストで、file_id を持つ添付から block を作ること、stripToolResultImages が file 参照を変えないことを固定する。本番では添付つき run の transcript の大きさ（pg_column_size）と、input_transformations が 0 件であることを見る。

#### レビューの指摘

- 添付画像は、すでに保存時にプレースホルダへ置き換えられている（toolResultImages.ts:86-92）。これは履歴の書き換えで、preserved thinking と prompt cache を壊す。文書が勧める直し方は『ターンをまたぐファイルは file_id で』（model-migration.md:1883）。P2 ではなく CUX-00 と同じ P0 の範囲
- Files API はもうベータではない（typescript files-api.md:5）。既存のコードも betas なしで client.beta.files.download(id) を呼んでいる（chat.ts:109）。betas:['files-api-2025-04-14'] を前提にする必要はない（SDK 0.110.0 での upload の形は要確認）
- 依存を CUX-09 にする理由が無い

#### 元の設計

チャットに渡したファイルを Clayware のファイルとして会話のフォルダ（Artifacts の中の、その会話用の置き場）に置き、保存済みメッセージには名前とファイル id を残す。やり直しや fork の時は id から読み直して送り直せる。モデルへは今の base64 のままでもよいが、PDF は Files API に 1 度上げて file_id で参照すると、毎スライス transcript に大きな base64 を持ち回らずに済む。応答中でも次のメッセージ用にファイルを選べるようにする（送るのは応答後）。

- **流用する資産**: saveFile / fileOwnerOf、ClaywareFilePicker と attachmentText、AttachmentChips、requestContent（_shared/attachments.ts）
- **変えるファイル**: `supabase/functions/_shared/attachments.ts`, `supabase/functions/run-agent/index.ts`, `web/src/AIP/ai/copilotFiles.ts`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/AIP/ai/ClaywareCopilotPanel.tsx`
- **migration**: 不要（既存のファイルの表とフォルダを使う）
- **API**: client.beta.files.upload({ file, betas: ["files-api-2025-04-14"] }) で上げ、{ type: "document", source: { type: "file", file_id } } で参照（messages 側も同じ betas）。SDK 0.110.0 で client.files（ベータ無し）の形が使えるかは要確認。Office ファイルを code_execution の作業環境へそのまま渡す方法は参照文書に無いので要確認（当面は今の文字の取り出しのまま）。
- **リスク**: Files API は組織で 100 GB まで、鍵は全 Space 共通なので、id を他の会話から参照できないよう run ごとに控える（conversationFileIds と同じ考え方）。消し忘れを防ぐため、会話の削除時に上げたファイルも消す。
- **検証**: 純粋テスト: file_id を持つ添付から document ブロックを作る、保存済みメッセージが id を残す。本番では transcript の大きさ（pg_column_size）が添付つきの会話で小さくなることを見る。

<a id="cux-18"></a>
### CUX-18

- **Claude の機能**: 会話の検索（本文まで）
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: none ／ **判定**: sound
- **状態**: 未着手

#### レビューの補足（sound）

- ai_sessions は本人の行だけが見える RLS になっている（20261125090000_ai_sessions_personal.sql:32-36）。security invoker で足りる

#### 元の設計

会話一覧の検索を、題に加えて本文にも効かせる。SQL 関数 search_ai_sessions(space_id, q)（呼び出した本人の権限で動く。ai_sessions は本人の行しか見えない）で messages の文字から探し、当たった会話と前後の一文を返す。一覧は今の PanelSearch のまま、題の一致の下に「本文で見つかった会話」を並べる。件数が少ないうちは索引なしで足りる。

- **流用する資産**: AiSidebar の PanelSearch、useAiConversations、ai_sessions の RLS
- **変えるファイル**: `supabase/migrations/NEW_search_ai_sessions.sql`, `web/src/hooks/useAiConversations.ts`, `web/src/AIP/ai/AiSidebar.tsx`
- **migration**: 要（関数の追加だけ。security invoker。ai_sessions に触るので to_regclass ガード付き）
- **API**: なし
- **リスク**: 会話が増えると全文の走査が遅くなる（その時に生成列と索引を足す）。道具の引数まで当たるとノイズになるので、content の文字だけを対象にする。
- **検証**: migration のテスト（ガードと invoker の指定を検査）と、結果の並べ方の純粋テスト。本番では関数を自分の Space で呼び、他人の会話が返らないことを見る。

<a id="cux-19"></a>
### CUX-19

- **Claude の機能**: キーボード操作
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: none ／ **判定**: sound
- **状態**: 未着手
- **依存**: CUX-02, CUX-12

#### レビューの補足（sound）

- useEscapeLayer（Function/shared/keyboard/useEscapeLayer.ts）があることは確認した

#### 元の設計

足すのは 4 つ。応答中に Esc で止める（入力欄にフォーカスがある時。ポップアップを閉じる Esc より先に効かせるため、既存の escape layer に応答中だけ登録する）。入力欄が空の時の ↑ で直前の質問を編集に呼び戻す（editLast）。/ と @ の候補（CUX-12 / 13）の矢印・Enter・Tab・Esc。⌘K に「Clay に頼む」とハーネス名のコマンドを出し、Agent を開いてチップ付きで始める（pageCommands と同じ登録の仕方）。Stop と Send のボタンの title にキーを添える。

- **流用する資産**: useEscapeLayer、editLast、pageCommands、CommandPalette、kbd-key の表示
- **変えるファイル**: `web/src/AIP/ai/ClaywareCopilotPanel.tsx`, `web/src/Frame/CommandPalette.tsx`, `web/src/Function/shared/keyboard/keys.ts`
- **migration**: 不要
- **API**: なし
- **リスク**: Esc の意味が 2 つになる（応答中は止める、そうでなければ閉じる）。日本語入力の確定の Esc や Enter を奪わないよう、変換中は何もしない。
- **検証**: キーの判定を純粋関数（応答中か・入力が空か・変換中か → 何をするか）にして web/tests で固定。画面は手元で確かめる（API キー不要）。

<a id="cux-20"></a>
### CUX-20

- **Claude の機能**: 実行の画面でも質問に答えられる・計画が見える（すでにある機能の出し方）
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: sound
- **状態**: 未着手
- **依存**: CUX-05, CUX-06

#### レビューの補足（sound）

- CUX-05 と CUX-06 のカードを使うだけ。本番では Element 実行の質問チケットが 0 件なので、効果が見えるのは Element 実行が実際に走るようになってから

#### 元の設計

Element の AgentRunPanel に、CUX-05 で切り出した質問カードを出す（run が質問で休んでいる時。チケットは run_id で読む）。今は Inbox まで行かないと答えられない。あわせて、run の最新の 'plan' step を trace の上に CUX-06 の計画の部品で出す。どちらも新しい仕組みは無く、既存の記録の置き場所を増やすだけ。答えた後は既存の refreshAwaitingAnswers を呼び、一覧の「あなた待ち」の印を消す。

- **流用する資産**: QuestionTicketCard（CUX-05）、ChatPlan（CUX-06）、useAgentRun の steps、refreshAwaitingAnswers
- **変えるファイル**: `web/src/ActivitySpace/execution/element/agent/AgentRunPanel.tsx`, `web/src/AIP/ai/agentData.ts`, `web/src/Function/shared/workTrace.ts`
- **migration**: 不要
- **API**: なし
- **リスク**: 同じ質問が Inbox と Element 画面の両方に出る（どちらで答えても、もう一方は「回答済み」と読み直す）。
- **検証**: 純粋テスト: run の step から開いているチケット id と最新の計画を取り出す。本番では質問で休んだ run の Element を開き、カードから答えて run が running に戻ることを見る。

<a id="cux-21"></a>
### CUX-21

- **Claude の機能**: ライブ更新（ポーリングをやめ、変化の合図で読む）
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: CUX-01

#### レビューで直した設計

エンジンが addStep / updateStep の後に、Realtime の broadcast（private チャンネル `run:<id>`、payload は {idx} だけ）を送る。購読は hooks/sharedRealtime.ts の retainChannel を通す。realtime.messages の RLS で、run の開始者だけが購読できるようにする（migration 要、to_regclass ガード付き）。どうしても postgres_changes を使うなら、agent_run_steps の INSERT だけを合図にする。5 秒のポーリングは保険として残す。検証は設計どおり（2 つの窓で確かめる）。

#### レビューの指摘

- agent_runs は authenticated に列単位の select しか与えていない（agent_engine_v2.sql:431-434）。この表で postgres_changes が届くかは要確認。届かない場合、黙って何も来ない
- 合図は『読み直せ』だけでよい、という考えは正しい。Supabase の中で済む、もっと確かな方法がある

#### 元の設計

追従ループを、agent_run_steps と agent_runs の変化の合図（Realtime）で読み直す形にする。合図は「読み直せ」というきっかけだけに使い、中身は今の問い合わせで取る（列ごとの権限があるので payload には頼らない）。読むのは最後の 'message' step より後だけにし、Main chat で全ターンの step を毎回読むのをやめる。合図が届かない時のために 5 秒のポーリングを残す。

- **流用する資産**: hooks/sharedRealtime.ts の retainChannel、publication 済みの agent_runs / agent_run_steps、liveTurnFromSteps
- **変えるファイル**: `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/AIP/ai/agentData.ts`, `web/src/hooks/sharedRealtime.ts`
- **migration**: 不要（publication 済み）。draft step の UPDATE が合図として届くかは、REPLICA IDENTITY と列権限の組み合わせ次第なので要確認。
- **API**: なし
- **リスク**: Realtime が列権限のある表で黙って何も送らないことがある（保険のポーリングで覆う）。画面は supabase を直接使わず hooks を通す決まりなので、購読は hooks に置く。
- **検証**: 純粋テスト: 「最後の message step の idx より後だけ」を読む範囲の計算。手元で 2 つの窓を開き、片方の送信がもう片方に 1 秒以内に出ることを見る（run が queued でも step の INSERT で確かめられる）。

## レビューが見つけた誤り

- 誤: チャットのドライバは run-agent/index.ts の ~L6700-7560 にある（モデル呼び出し ~L7174、text_delta ~L7239、cancelled 処理 ~L7287 など）。すべての移植の変更先は run-agent/index.ts
  - 正: レビュー中に worktree が origin/main 5e6697e2 へ fast-forward された。ドライバは分割されている: チャットは run-agent/clay/drivers/chat.ts（stream 呼び出し :532-541、text_delta の絞り込み :597、cancelled :645-647、costOf(DEFAULT_AGENT_MODEL) :433/:439、saveTranscript :264-270）、Element 実行は clay/execute.ts（record_plan :1456）。index.ts は 1345 行で、409 は index.ts:603（git reflog: 'HEAD@{0}: merge origin/main: Fast-forward'。git log b63f2f53..HEAD に e84b16da（Stage 3、index.ts 1,924→1,345 行）と e05ebb68（clay/ 分割）がある。wc -l run-agent/index.ts = 1345）
- 誤: チャットでは連携の道具だけが write（承認の対象）で、その書き込みは承認カードに回る。CUX-03 は panel の方針に delete 承認を足せば効く
  - 正: P-32 の PERMISSION_ZERO=true により、approvalVerdict はいつも 'allow' を返す。連携の書き込みも含め、今は何も承認に回らない。オーナーの 2026-12-03 の決定による実験で、DB 側の拒否も外されている（supabase/functions/_shared/approvalPolicy.ts:91-98, 113-116; supabase/migrations/20270221090000_permission_zero.sql:1-27; _shared/claywareGuide.ts:147-152）
- 誤: Clay はチャットから Element の AI 実行を始められない（人のクリック・automations・webhook・依存の鎖だけが始める）
  - 正: panel の catalog に engageDrive があり、Clay がこれを呼ぶと drive_engagements が立つ。そこから駆動エンジンが、後継の Element の execute run の開始と、止まった run の再開を機構として行う。直接の『この Element を今始める』ではないが、チャット起点で人の操作なしに run が始まる経路はある（supabase/functions/_shared/boardTools.ts:564-575, 1485-1502; supabase/functions/_shared/driveEngine.ts:1-20, 307; supabase/migrations/20270224100000_drive_engagements.sql）
- 誤: CUX-05: question_tickets はそのまま使え、migration は不要（element_id は null 可、run_id で結ぶ）
  - 正: tried は NOT NULL で、検査でも必須。select の RLS は Space のメンバー全員に開いているので、個人の会話から起票すると質問の中身が Space 全員に読める（supabase/migrations/20261209090000_question_tickets.sql:69, 91; supabase/functions/_shared/questionTickets.ts:170-172）
- 誤: CUX-10: claude-fable-5-2 の単価は要確認
  - 正: 8 / 40 ドル/MTok、cache read 0.20、5 分の cache write 10、1 時間 16。しかも履歴の書き換え検査はすべてのアカウントに強制される（claude-api/shared/models.md:78）
- 誤: CUX-11: Haiku 5.5 の文脈窓は要確認
  - 正: 1M（4 モデルとも 1M）（claude-api/shared/models.md:60, 66, 71, 74）
- 誤: CUX-07: 会話の途中で display を変えたときに、既存の thinking ブロックが無効になるかは要確認
  - 正: system / tools / messages 以外のパラメータを変えても、thinking ブロックは無効にならない。thinking.display も同じ。ただし Haiku 5.5 は 'updates' に対応していない（claude-api/shared/model-migration.md:1651; claude-api/shared/platform-availability.md:55）
- 誤: CUX-00: mid-conversation system message に対応していないモデルは 400 を捕まえて逃がす
  - 正: CLAY_MODELS の 4 つ（Opus 5.5 / Fable 5.2 / Sonnet 5.5 / Haiku 5.5）はすべて対応していて、ベータも要らない（claude-api/shared/platform-availability.md:51; web/src/Function/shared/claySettings.ts:9-14）
- 誤: CUX-10: 既定は effort medium を明示する（チャット）
  - 正: 文書は Sonnet 5.5 のチャットを low から始めるよう勧めている。medium 以上では挨拶にも thinking が入り、最初の文字が出るまで遅くなる（claude-api/shared/model-migration.md の Claude Sonnet 5.5 Migration Checklist『start at medium for agentic coding, low for chat』と『From medium up, the model thinks briefly before almost every reply』）
- 誤: CUX-17: 添付は transcript に base64 で持ち回っている（画像も PDF も）
  - 正: PDF は持ち回っている。画像は保存時にプレースホルダの文字へ置き換えられている。これは過去のメッセージの書き換えで、prompt cache と preserved thinking を壊す（supabase/functions/_shared/toolResultImages.ts:81-100; supabase/functions/run-agent/clay/drivers/chat.ts:264-270）
- 誤: CUX-17: Files API には betas:['files-api-2025-04-14'] が要る
  - 正: Files API はベータを終えている。既存のコードは betas なしで client.beta.files.download(id) を呼んでいる（claude-api/typescript/claude-api/files-api.md:5; supabase/functions/run-agent/clay/drivers/chat.ts:109）
- 誤: aiPricing の単価で、そのまま費用メーター（CUX-11）を出せる
  - 正: Sonnet 5.5 の cacheRead は 0.2 になっているが、正しくは 0.10。Haiku 5.5 は 100K を超えると 0.5 / 2.5 の段階料金だが、一律の値になっている（supabase/functions/_shared/aiPricing.ts:6-8; claude-api/shared/models.md:89, 91）

## レビューが足した、設計に無かったもの

- **会話の末尾のプロンプトキャッシュ（トップレベルの自動 cache_control）** — 区切りは system[0] だけなので、毎回の呼び出しで会話の履歴全体を入力の単価で払っている。本番の 1.1〜1.4 ドル/M（cache read の定価は 0.10）の主な原因で、効果がいちばん大きい割に変更は小さい
  - 案: chat.ts の stream 引数に cache_control:{type:'ephemeral'} を足す（prompt-caching.md:164-176）。CUX-00 の凍結と、文脈を system message に移す変更と一緒に出す。検証は、usage を分割した後の run_events で cache_read の比率を見る。S、P0
- **チャットの文脈管理（context editing / compaction）** — Main chat は 1 つの run に全ターンがたまり、上限なく伸びる。Element 実行には clear_tool_uses_20250919 があるが、チャットには無い。CUX-11 の『新しい会話を』は人に頼っているだけ
  - 案: chat.ts を beta.messages.stream にし、betas:['context-management-2025-06-27'] と context_management.edits:[{type:'clear_tool_uses_20250919', …}] を Element 実行と同じ値で付ける。長くなったら compact_20260112（beta compact-2026-01-12）を検討する。サーバー側の編集は preserved thinking を壊さない（model-migration.md:1651）。message threads はコンパクションや文脈編集と併用できず、5 分で切れるので採らない（message-threads.md:176）。M、P1
- **defer された道具の必須引数抜け（本番のエラー step 61 件のうち 33 件）** — チャットの失敗で最も多い。索引（catalogIndex）で名前だけを知ったモデルが、tool search をせずに呼んでいる。どの CUX も扱っていない
  - 案: (1) よく使われてよく失敗する addElementComment を panel の core に入れる（catalog.ts:161-164）。(2) defer された道具を、読み込まれていないまま呼んだときのエラー結果に、その道具の input_schema の required と短い説明を入れて返す（次の呼び出しで直せる）。(3) 索引の行に必須引数の名前を並べる。toolLoading / catalog の純粋テストで固定し、本番では error step の割合を見る。S、P0
- **P-32 PERMISSION_ZERO によって使われなくなった承認の画面** — ApprovalCard / ApprovalDecisionCard / CopilotApprovalInboxCard / 入力ハッシュの結び付けは作られているが、今はどれも出ない。CUX-03 と CUX-05 は、この状態を前提にしないといけない
  - 案: 移植の一覧に『P-32 実験中は承認が出ない』を前提として明記する。PERMISSION_ZERO を戻したときに壊れないよう、承認経路のテスト（approvalVerdictFloors）を残す。
- **engageDrive / scheduleWork の結果をチャットで見せる** — チャットから長い駆動や予定を始められるのに、作ったもの（drive_engagements、automations）はカードにならない。止める入口（stopDrive / updateAutomation）も言葉で頼むしかない
  - 案: CreatedEntity に kind 'drive' と 'automation' を足し、状態を生読みするカードと『止める』ボタンを出す（押すと次のメッセージを送るだけ）。S、P1
- **preserved thinking の本番の見張り（drop_block と input_transformations）** — 文書が勧める三段の確認は、API キー無しで本番の記録から履歴の書き換えを見つける唯一の方法。今は手段が無い
  - 案: 全ドライバの呼び出しに beta thinking-binding-controls-2026-08-01 と thinking.block_binding.prefix_mismatch_behavior:'drop_block' を付け（adaptive のときだけ）、応答の input_transformations を run_events に kind 'thinking_drop' で残す。0 件であることを検証の基準にする。S、P0
- **ストリーミング時の eager_input_streaming** — 文書の既定の決まりは、ストリーミングで自前の道具を使うなら各道具に eager_input_streaming:true を付けること。付けると createDocument や writeFile の長い入力が届き次第見え、作業中の表示が良くなる
  - 案: toolParamsFor の外向けでない出力に eager_input_streaming:true を足す（サーバー側の道具には付けない。tool-use-concepts.md:49）。壊れた JSON は既存のエラー経路で受ける。S、P2
- **拒否（refusal）への server-side fallback** — Sonnet 5.5 の cyber / frontier_llm による拒否は、fallbacks で Sonnet 5 に回せる。今のチャットは拒否で終わるだけ
  - 案: fallbacks:'default'（beta server-side-fallback-2026-07-01）を付ける。fallback した呼び出しは thinking ブロックを持たないことを記録に残す。費用は fallback 先の単価で計算する（要確認）。S、P2
- **Sonnet 5.5 向けのプロンプト調整（同じ答えを蒸し返さない一文と、検索用の日付）** — 文書は、複数ターンのチャットに『答えたことは済んだものとして扱う』の一文と、検索を持つときは今日の日付を入れることを勧めている。日付は今、毎回変わる文脈ブロックに入っている
  - 案: COPILOT_SYSTEM_PROMPT の末尾に、settled answers の一文を足す（凍結する system に入る）。日付は CUX-00 の毎ターンの system message に残す。

## この群が対象外にしたもの

- 会話の枝分かれツリー（1 つのメッセージに複数の版を持ち、◀▶ で切り替える） — 保存済み会話は 1 本の jsonb で、書き手はエンジンだけという作りを崩す。fork を別の会話として作る（CUX-09）方が、既存の一覧・フォルダ・run の対応をそのまま使える。
- 開いている画面を自動で文脈に入れる／画面ごとのチャット — 決まり 10（汎用の AI は Agent 画面だけ、会話は開いている画面に結び付けない）に反する。代わりに人が @ で名指しする（CUX-13）。
- トークン単位の SSE をブラウザへ直接流す — Edge Function は 110 秒ごとに切れて自分を呼び直すので、つなぎっぱなしの接続は途中で切れる。step に書いて合図で読む今の形（CUX-21）が、窓を閉じても続く仕事と両立する。
- 子の実行が終わったら、人がいなくてもチャットが自分で次のターンを始める — 人の操作なしに費用が発生し、承認の境界も曖昧になる。知らせはキューに積み、次に人が話した時に読む（CUX-08）。自動で続ける仕事は Element の依存の鎖と automations の役目。
- チャットの中の live プレビュー（Artifacts 風の HTML / React 実行ペイン） — 生成ウィジェット（GeneratedAppWidget）と Artifacts のファイルがその役を持っている。チャットではファイルのカードから開く（CUX-16）。別の実行環境をチャットに持ち込まない。
- ブラウザ操作・シェルの live 画面をチャットに出す — PC ランナーや作業用マシンが前提になる。それらは任意の機能のままにし、チャットの必須にしない。
- AskUserQuestion の複数選択と、複数の質問をまとめた入力フォーム — チケットの形は単一選択＋自由記述。複数選びたい時は自由記述で足りる。必要になったらチケットに項目を足す話で、チャットだけ別の形を作らない。
- 会話の途中でのモデル切り替え（同じ run のまま） — prompt cache も thinking ブロックもモデルに結び付く。切り替えは新しい run として扱う（CUX-10）。
- 対話のチャットに task budget を付ける — 参照文書が、対話セッションでは使わないよう明記している（道具の結果の後に毎回カウントが入り、Sonnet 5.5 が注入と疑う）。費用は effort と 1 通あたりの上限、メーター（CUX-11）で見る。
- Managed Agents のセッションをチャットの裏側に使う — agent_runs / steps / 入力ハッシュに結び付いた承認 / RLS と二重になる。Clayware の記録の外に会話の正本ができてしまう。
- 会話の共有リンク・チームで同じ会話を見る — ai_sessions は本人だけのもの。チームに残すものは Note・Element・ファイルに書く、という製品の作りに合わせる。
- 回答への 👍 / 👎 — 今の利用量（78 会話）では学習材料にならない。実行の良し悪しは検証の判定と成果の記録がすでに持っている。
- 音声入力・読み上げ — 今回の「エージェント機能の移植」の外。OS の音声入力で足りる。
