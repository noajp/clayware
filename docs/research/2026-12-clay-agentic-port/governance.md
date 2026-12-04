# 権限・停止・監査（governance）

[計画の概要](../2026-12-clay-agentic-port.md)に戻る。各項目は「レビューで直した設計」が正。元の設計は経緯と細部のために残す。

## 現状（設計時の調査）

- 承認の判定は一つの純関数に集約済み。chain scope の deny → カタログの entry policy → manifest（deny / critical / permission / rule）→ delegation の順で allow / ask / deny を返し、Space のモード ask / auto / free は ask の扱いだけを変える（deny は動かない、read は聞かない）。実績による自動化（B7）は ask を一種類だけ持ち上げる。
  - 根拠: supabase/functions/_shared/approvalPolicy.ts:104-129（approvalVerdict）, :140-145（applyMode）, :245-271（grantLiftable / verdictWithAutonomy）
- チャット（panel）では Clayware 自身のカタログ道具はすべて kind "board" で、承認の門（needsApproval）に一度も届かない。verdictOf は連携の道具でないと null を返す。削除・一括削除・Sustainment 削除も即実行される。
  - 根拠: _shared/copilotTurn.ts:326（kindOf: 連携だけ "write"、他は "board"）, :327（needsApproval = verdictOf?.final === "ask"）, :294-296（連携でなければ null）, :481（runCatalogTool を approved なしで entry "panel"）; _shared/agentLoop.ts:350（write kind だけが門に入る）; _shared/catalog.ts:161-164（panel は read/write/delete すべて allow、コメントは「confirms deletes in the chat」）
- 削除の歯止めはプロンプトの一文だけ。しかも「削除は元に戻せない」と書いてあるが、Element の削除は DB がスナップショットを取り restore_element で同じ id のまま戻せる。
  - 根拠: _shared/copilotTurn.ts:66（進め方 4）; supabase/migrations/20261025200000_element_audit_and_restore.sql（element_deletions テーブル、snapshot_element_before_delete トリガ、restore_element RPC）; web/src/hooks/elementData.ts:736-749（fetchElementDeletions / restoreElement）; 本番 element_deletions 862 行
- チャットの承認の配管（承認待ちで休む → agent_actions に入力ハッシュ付きで保存 → Inbox 通知 → カードで決定 → 7 日で失効）は完成しているが、本番で一度も最後まで通っていない。
  - 根拠: _shared/copilotAnchor.ts:29-70（persistCopilotApproval）; run-agent/index.ts:7328-7345（approval outcome）, :539-548（決定時のハッシュ照合）; _shared/copilotSession.ts:20-25（TTL）; web/src/AIP/ai/CopilotMessages.tsx:159-202（ApprovalCard）; 本番: agent_actions 1 行（person/pending）、copilot の step type approval 0 件、run_events に approval_stop 0 件
- Element の実行では、カタログの Portfolio / ハーネスへの書き込みだけが承認に回る（approveAreas）。削除は deny。承認カードの表示は entry "element" を決め打ちしている。
  - 根拠: _shared/catalog.ts:181-186, :201-210（decideCall）, :221-224（mayNeedApproval）; run-agent/index.ts:1506（board → write に昇格）, :1563-1568（factsForCall）; _shared/integrationTools.ts:306-311（decideCall("element", …) 固定）
- 連携のコマンドには allow / ask / deny と引数条件のルール（先に合ったものが勝つ）があり、承認カードの「Don't ask again」でルールが足される。Clayware 自身の道具にはこの層がない。本番のルールは 0 件。
  - 根拠: _shared/connectorManifest.ts:438-453（ruleMatches / decide）, :468-480（ruleFromCalls）, :485（withRule）; run-agent/decision.ts:222-255（makeRememberApproval は manifest コマンド専用）; web/src/AIP/connectors/CommandPermissions.tsx:22-31; 本番: integrations 8 件すべて rules=0
- Space の承認モードは owner だけが RPC で変え、変更履歴が残る。本番は 7 Space すべて auto、変更 0 回。ask モードでもチャットのカタログ書き込みは聞かれない（verdict が null のため）。
  - 根拠: supabase/migrations/20261127090000_space_approval_modes.sql（set_space_approval_mode、space_approval_mode_changes）; web/src/Function/settings/ActivitySpaceSettings.tsx:293; web/src/AIP/connectors/approvalModeModel.ts:18-22; _shared/copilotTurn.ts:294-296
- 計画モード（B8）は Element 実行専用。計画の実行は読み取りだけ本物で書き込みは引数ごと記録、計画全体を 1 つの承認（ハッシュ）にし、承認後は別の適用実行が「引数が一致する未消費の項目」だけ聞かずに通す。UI もあるが本番 0 回（Element 実行自体が 4 回・0 トークン）。チャットからは使えない。
  - 根拠: _shared/planMode.ts:86-94, :135-141（matchPlanCall）, :270-303（recordPlanApproval）; run-agent/index.ts:2797-2913（planGate）, :2932-2934, :4283-4285, :4490-4504（計画の承認単位）; web/src/ActivitySpace/execution/element/agent/DelegateToAiForm.tsx:109-111, ExecutePlanDialog.tsx:118; 本番 agent_runs plan_mode=true 0 件
- サーキットブレーカー（B11）と呼び出し記録 integration_call_log は Element 実行の経路にしかない。チャットのループは breakerHold を渡さず、チャットの executor は記録を書かない。
  - 根拠: run-agent/index.ts:1781-1787（recordIntegrationCall の唯一の呼び出し）, :3565-3585（breakerHold）, :7267-7269（チャットの runLoop は kindOf / needsApproval / execute だけ）; _shared/copilotTurn.ts:364-398; 本番 integration_call_log 0 行、breaker_trips 0 行
- 停止（cancel）はループの先頭でしか見ない。モデル呼び出しの最中に止めても、そのターンでモデルが出した道具の呼び出しは実行されてから止まる。ストリームも打ち切らない。
  - 根拠: _shared/agentLoop.ts:275（cancelled はループ先頭のみ）, :285-289, :376-387（即時実行）; run-agent/index.ts:7175-7184（signal は slice の timeout だけ）, :7289-7292; web/src/AIP/ai/useClaywareCopilot.ts:342-350（「stops at its next turn boundary」）
- 機械ログ run_events（道具の呼び出し・結果・時間・エラー分類、引数は要約だけ）は書かれているが、判定（allow / ask / deny とその理由）は載らず、Web に読む画面がない。チャットの承認停止は approval_stop を書かない。
  - 根拠: _shared/runEvents.ts:26-30（kinds）, :413-441（sink の payload は call_id だけ）; _shared/copilotAnchor.ts:29-70（recordRunEvent なし）; web/src に run_events / getRunEvidence の参照 0 件（grep）; 本番 run_events 2387 行
- 外から来た内容の扱いは二箇所だけ。Webhook の受信内容は全行引用にして「データとして扱う」と付ける。チャットのプロンプトは添付・ファイル・Web だけを資料と呼び、連携の読み取り結果（メール本文など）は素のまま返る。全委任の連携では、そうした読み取りの直後の書き込みも聞かずに走る。
  - 根拠: _shared/receivedContent.ts:46-47, :122; _shared/copilotTurn.ts:89, :397（r.text をそのまま）; _shared/approvalPolicy.ts:123, :128（full_delegation → allow）; 本番: mcp 連携 2 件が full_delegation
- 承認カードの「編集」はメモ付きの却下だけ（モデルが作り直す）。承認時のメモは step に残るだけでモデルに届かない。
  - 根拠: web/src/Function/shared/ApprovalDecisionCard.tsx:17-18（「the note that is the edit path」）; run-agent/decision.ts:153-158（承認: addStep のみ）, :167-170（却下: tool_result に理由）
- チャットの「やったと言えるのは道具の結果で確かめられたものだけ」はプロンプトだけで、返答の機械チェック（replyCheck）は選択肢と推奨の形しか見ない。
  - 根拠: _shared/copilotTurn.ts:44 付近（概念の節の「作った・保存した・送ったと言えるのは…」）; run-agent/index.ts:7279-7287（replyShapeGaps のみ）

## 作ったのに使われていないもの

- **チャットの承認カード一式（agent_actions・Inbox 通知・失効・決定の続き）** — カードに届くのは連携の書き込みだけ（copilotTurn.ts:326-327）。本番の連携は接続テスト合格が 1 件で、聞かれる書き込みがほぼ起きない。一方、実際に起きている破壊的な操作（カタログの削除）は門の外
  - 根拠: _shared/copilotAnchor.ts:29-70, run-agent/index.ts:7328-7345。本番 agent_actions 1 行（pending のまま）、executed 0。チャットで deleteSustainment 1 回・bulkUpdateElements 2 回がカードなしで実行
  - 直し方: port G1。カタログの削除・大量更新を同じカードに通す
- **Element の削除スナップショットと復元（element_deletions / restore_element）** — Clay には復元の道具がなく、プロンプトは「元に戻せない」と教えている（copilotTurn.ts:66）。チャットで消した直後に戻す導線がない
  - 根拠: migrations/20261025200000_element_audit_and_restore.sql、web/src/hooks/elementData.ts:746、DeletedElementsDialog は MyElementsView.tsx:341 と Object 画面だけ。本番 862 行
  - 直し方: port G2。restoreElements 道具と、削除結果に付く「元に戻す」カード
- **承認モード ask / auto / free** — モードが効く対象（連携の書き込み）が本番にほぼ無い。ask にしてもチャットのカタログ書き込みは変わらないので、切り替える理由が見えない
  - 根拠: approvalPolicy.ts:140-145、ActivitySpaceSettings.tsx:293。本番 7 Space すべて auto、space_approval_mode_changes 0 行
  - 直し方: G1 で破壊的なカタログ操作をモードの対象に入れる（free ならポリシー承認として記録して実行）。G10 で会話ごとに厳しくできるようにする
- **以後の承認（standing rule）と実績による自動化（B7）** — どちらも「一度承認された実績」が入口。承認が一度も実行されていないので何も生まれない。カタログの道具は対象外
  - 根拠: decision.ts:222-255、autonomy.ts 全体。本番 rules 0、autonomy_grants 0、command_track_records 0
  - 直し方: G1 で承認が流れ始める。G3 でカタログの道具にもルール（Don't ask again）を持たせる
- **サーキットブレーカー（B11）と integration_call_log** — 記録も判定も Element 実行の経路だけにある。本番の連携呼び出しはチャットから（copilot の write step 50 件）なので証拠が溜まらない
  - 根拠: breakers.ts:229-248、index.ts:1781-1787、:3565-3585。本番 0 行 / 0 trip
  - 直し方: port G4。記録を共有の実行の継ぎ目（copilotTurn.execute）に置き、チャットのループにも breakerHold を渡す
- **計画モード（B8）** — 壊れてはいない。置き場所が Element 実行（本番 4 回・0 トークン、チャットからは始められない）だけで、人が実際に頼む場所（チャット）に無い
  - 根拠: planMode.ts、DelegateToAiForm.tsx:109-111、ExecutePlanDialog.tsx:118。本番 0 回
  - 直し方: port G5。チャットに propose_plan と「先に計画」を置き、planMode.ts の照合と記録をそのまま使う
- **機械ログ run_events** — 読めるのは Clay / MCP の getRunEvidence・listRuns だけ。人が「何が聞かれずに走ったか」を見る画面がなく、判定そのものも載っていない
  - 根拠: runEvents.ts:413-441、本番 2387 行。web/src に読む場所なし
  - 直し方: port G8。tool_call に判定を足し、既存の実行パネルとチャットの道具カードから開く
- **補償（B9）のチャット側の記録** — チャットは記録するだけで、失敗や却下のあとに巻き戻しを出す処理がない。undo を宣言した manifest コマンドも本番に無い
  - 根拠: copilotTurn.ts:367-381（「no pass ever fires for these rows」）。本番 write_compensations 0 行
  - 直し方: 今は足さない（excluded 参照）。G2 の「元に戻す」カードが Clayware 内の書き込みについて同じ役を果たす。連携の undo はコネクタ側の宣言が出てから、同じカード（compensation の pending）をチャットの cancelled / 却下後に出す
- **step の種別 "write"** — kindOf は名前単位なので、連携の読み取り（gmail_search など）も write と記録される。Inbox と監査が「書き込み」を数え違える
  - 根拠: run-agent/index.ts:6871（turn.kindOf(r.name) === "write" で決める）。本番 copilot の write step 50 件に対し承認・ポリシー承認の記録 0 件
  - 直し方: G8 に含める。呼び出しごとの integrationCallIsRead / effectOfCall で決める

## 項目

<a id="g1-chat-destructive-approval"></a>
### G1-chat-destructive-approval

- **Claude の機能**: PreToolUse の ask / permission rule の既定（破壊的な操作は実行前に確認、入力に結び付いた承認）。Managed Agents の always_ask + user.tool_confirmation に相当
- **波**: 外した（P-32） ／ **優先**: P0 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

核（破壊的なカタログ呼び出しを既存の承認カードに通す）は正しく、P0 のまま。次を足して出す。
1) catalog.ts: destructiveOf(tool, input) を足す。delete は removeDependency / widgetBoard を除き {class:"delete", restore: "full"（deleteElement / bulkDeleteElements / deleteSubelement）| "elements"（deleteObject。配下の Element は個人 Element として戻せる）| "none"}。大量更新は新設の定数（例 BULK_ASK_THRESHOLD）で、値は本番の bulkUpdateElements 12 回の ids 件数を見て決める。EntryPolicy.approveDestructive は panel だけ true。
2) copilotTurn.ts に寄せる（index.ts には置かない）: (a) precheck(call) — validateArgs と対象の解決（userDb で名前が読めなければ is_error を返し、カードを出さない）を needsApproval の前に行う。(b) stepKindOf(call) — effectOfCall / integrationCallIsRead で呼び出しごとに read / write を返し、index.ts:6871 はこれを使う。(c) executeApproved(call) と loopExecute を buildCopilotTurn の返り値にし、approved:true はここで渡す。web/tests/copilotContract.test.ts で「approved なしは断る」「承認後は走る」「free はポリシー承認を書いて走る」を固定する。
3) boardTools.ts の delete 系 4 つは .delete().…select("id") にし、0 行なら ok:false（「削除できませんでした（権限または対象なし）」）。
4) catalogImpact.ts は非同期。fields に名前・件数・戻せる範囲を出す。restore が "none" / "elements" の呼び出しは実行直前に件数を読み直し、表示より増えていたら is_error で断る（planMode の drift と同じ扱い）。
5) web: useClaywareCopilot.ts:444 の拒否を「却下 + note=打った文」に変える（decideApproval(approval, false, {note})）。「はい」を承認にはしない（承認はカードのクリックだけがハッシュに結び付く）。入力欄の placeholder でそう示す。
6) プロンプト :66 は置換してよい。
7) external 入口と、後に効き続ける書き込みは missing の B・C として別に扱う。
検証（鍵なし）: destructiveOf / decideCall("panel") の表、precheck が引数不足をカードなしで返すこと、偽の db で 0 行削除が ok:false になること、copilotContract の 3 件。deno check。本番: 承認なしで走った破壊的呼び出しを直接探す — select e.run_id, e.tool_name from run_events e join agent_runs r on r.id=e.run_id where r.mode='copilot' and e.kind='tool_call' and e.tool_name in ('deleteElement','bulkDeleteElements','deleteSubelement','deleteObject','deleteInitiative','deleteSustainment') and not exists (select 1 from agent_actions a where a.run_id=e.run_id and a.input->'calls' @> jsonb_build_array(jsonb_build_object('id', e.payload->>'call_id'))) — が 0 行であること。

#### レビューの指摘

- BULK_LIMIT(20) という定数はリポジトリに無い（grep 0 件）。bulkUpdateElements の schema にも件数の上限は無い（_shared/boardTools.ts:517-533）。閾値は新設で、根拠が要る。
- 承認カードの前に引数検査が走らない。runCatalogTool は decideCall → 承認の有無 → bindSpaceInput → validateArgs の順（_shared/catalog.ts:283-300）なので、引数不足や存在しない id の削除が「カード → 承認 → 失敗」になる。本番のエラー 33/61 が引数不足なので、そのままカードの雑音になる。
- 削除の道具は消えた行数を見ない。deleteElement / deleteSubelement / deleteObject / bulkDeleteElements は .delete() の error だけを見て deleted:true を返す（boardTools.ts:1072-1074, 1211-1213, 1274-1276, 1395-1397）。RLS で 0 行でも成功になり、承認して「削除しました」と出るのに消えていない、が起きる。
- kindOf は名前単位。mayNeedApproval を ACTION_TOOLS まで広げると、tableData の list も kind "write" になり、index.ts:6871 の step 種別（turn.kindOf(r.name) === "write"）が読み取りを write と記録する。設計はこの修正を G8（P2）に回しているが、G1 が自分で作る誤記録なので G1 に含める。
- displaysFor は同期（run-agent/index.ts:6902）。catalogImpact は DB を読むので非同期になり、呼び出し元 3 箇所（:6929 の restorePendingApproval、:7322 の approval 分岐、:7130 のポリシー承認）が全部変わる。設計は 1 箇所しか挙げていない。
- 影響の表示は承認時点の値で、ハッシュが縛るのは id だけ。チャットの承認は 7 日有効（copilotSession.ts:20）なので、承認時に Object の配下が増えていても通る。
- 承認待ちの間、入力欄の発言は拒否される（web/src/AIP/ai/useClaywareCopilot.ts:444-445、run-agent/dispatch.ts:103 の message は awaiting_approval から claim できない）。設計は「既存の挙動」とだけ書くが、G1 で削除のたびにカードが出るようになると、人が「やっぱりやめて」と打って弾かれる場面が日常になる。
- external 入口を「変えない」としているが、本番の破壊的呼び出しはほぼ MCP 経由（mode='measure' の 23 run で deleteElement 32 / deleteObject 13 / deleteSubelement 3 / bulkDeleteElements 1 / bulkUpdateElements 8。チャットは deleteSustainment 1 と、会話を消した copilot run の bulkUpdateElements 4）。G1 だけでは実際の削除の大半が門の外に残る。
- panel で後に効き続ける書き込み（scheduleWork 3 回・updateAutomation 3 回・updateHarness 1 回が本番でカードなしに実行）を対象にしていない。Element 入口は strategy / harness の書き込みを承認に回している（catalog.ts:181-186）のに、チャットは素通り。
- 配線が run-agent/index.ts（8231 行、単体テスト不能）に散る。executeApproved（:6963）が今は loopExecute と同じ execute を使っているので、approved:true の渡し忘れは web/tests では捕まらず、本番で「承認したのに『承認を受けてから実行されます』で失敗」になる。
- 「システムプロンプトの文言を変えると保存済みの会話の prefix が変わる。新しい会話から効かせる」は、実装できる仕組みが無い（プロンプトの版を会話に固定する場所が無い）うえ、今も system の 2 つ目のブロックが毎メッセージ変わっている（copilotTurn.ts:287）。G1 固有のリスクではない。

#### 元の設計

チャットのカタログ呼び出しのうち破壊的なものを、既存の承認カードに通す。
1) catalog.ts に純関数 destructiveOf(tool, input) を足す: effectOfCall が delete（removeDependency と widgetBoard は除く）→ {class:"delete", restorable: deleteElement / bulkDeleteElements / deleteSubelement だけ true}、bulkUpdateElements で ids が BULK_LIMIT(20) 超 → {class:"bulk"}。EntryPolicy に approveDestructive?: boolean を足し panel だけ true。decideCall は except / also の次に「approveDestructive かつ destructiveOf が非 null → approve」。mayNeedApproval は「effect が delete、ACTION_TOOLS、bulkUpdateElements」も true にする。external / element / conversation は変えない。
2) copilotTurn.ts:326 kindOf を「連携、または mayNeedApproval("panel", name) → write」にする。entryOf（:293-305）にカタログの枝を足す: decideCall("panel") が allow なら今まで通り null（ask モードでも通常の書き込みは聞かない）、approve / deny なら {catalogDecision, isWrite:true, isRead:false} を verdictWithAutonomy に渡す（auto / ask → ask、free → allow、deny → deny）。execute(call, {approved}) にして :481 の runCatalogTool に approved を渡す（catalog.ts:287 が未承認を断る）。
3) index.ts chat(): executeApproved（:6963）は approved:true、loopExecute（:7126-7158）は free の持ち上げで既存のポリシー承認を記録して approved:true。displaysFor（:6902）は approvalDisplayForCall(tools, c, "panel") にし、critical は「復元できない削除 → "delete"」。
4) 新規 _shared/catalogImpact.ts: 承認カードに出す影響を人の RLS で読んで作る（Element の題名と件数、Object 名と配下の Element 数、Portfolio 名と子の数、Table の行数。復元できるものは「あとで戻せます」）。UUID ではなく名前で出す。
5) プロンプト :66 を「対象を確かめたらそのまま呼ぶ。実行前に承認カードが出る。文章で重ねて了承を求めない」に直す（二重確認を避ける）。

- **流用する資産**: agent_actions（入力ハッシュ）、persistCopilotApproval、ApprovalDecisionCard、Inbox の approval_requested 通知、7 日の失効、recordPolicyApproval（free）、runCatalogTool の approve 判定、AskReason "catalog" / "critical"
- **変えるファイル**: `supabase/functions/_shared/catalog.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/_shared/integrationTools.ts`, `supabase/functions/_shared/catalogImpact.ts（新規）`, `supabase/functions/run-agent/index.ts`, `web/tests/aipCatalog.test.ts`, `web/tests/copilotContract.test.ts`
- **migration**: 不要（agent_actions.element_id は 20261123090000_copilot_anchor_runs.sql:98 で nullable、decision_source policy は既存）
- **API**: なし（エンジン内の変更。Messages API の呼び出しは変えない）
- **リスク**: system プロンプトの文言を変えると保存済みの会話の prefix が変わる（Sonnet 5.5 の preserved thinking。強制アカウントでは 400）。文言の変更は新しい会話から効かせるか、既存の会話には role:"system" のメッセージで足す。承認待ちの間その会話は次の発言を受けない（既存の挙動）。aipCatalog.test.ts:80-81 は「panel は全部 allow」を固定しているので書き換える。
- **検証**: web/tests: destructiveOf / decideCall("panel") / mayNeedApproval の表、偽の callModel で runLoop が deleteElement を approval で止めること、approved なしの runCatalogTool が断ること、free で allow になること。deno check run-agent/index.ts。本番: select tool, status, decision_source, count(*) from agent_actions where tool in ('deleteElement','bulkDeleteElements','deleteObject','deleteInitiative','deleteSustainment','batch') group by 1,2,3、copilot の step type='approval' が出ること、削除の action step が承認なしで出ないこと。

<a id="g2-undo-restore"></a>
### G2-undo-restore

- **Claude の機能**: Claude Code の checkpoint / rewind（変更を戻せるから編集は軽く通す、acceptEdits の前提）
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: G1-chat-destructive-approval

#### レビューで直した設計

2 段に分ける。
段 1（S、道具を足さない）: boardTools の deleteElement / bulkDeleteElements / deleteSubelement / deleteObject は、削除後に userDb で element_deletions を読み（deleted_by = 本人、deleted_at がこの文のもの。列は id / element_id / title / deleted_at が select 許可済み）、結果に undo: {deletionIds, count, asPersonal: deleteObject のとき true} を返す。createdEntities.ts の隣に deletedOf を置き、tool event に載せる。CopilotMessages は CreatedEntityCard と同じ位置に「Deleted · Undo」を出し、restoreElement(deletionId) を親 → 子の順（parent_id が無いものから）に呼ぶ。カードは表示のたびに element_deletions を読み、行が無ければ「Restored」。
段 2（M）: カタログに listDeletedElements（read）と restoreElements({deletionIds})（write）。panel と external に出し、element 入口では except に入れる。G1 の承認カードは restore の範囲を出す（full: 「あとで戻せます」、elements: 「Object は戻せません。配下の Element N 件は個人の Element として戻せます」）。
Object そのものの復元は missing の E（object_deletions の migration）。
検証（鍵なし）: deletedOf の抽出、親 → 子の順、偽の db で deletion が無い削除に undo が付かないこと。deno check。本番: element_activity の kind='restored' の増加と element_deletions の減少。

#### レビューの指摘

- 「Object の削除は戻せない」は半分誤り。elements.object_id は ON DELETE CASCADE（本番の制約 elements_object_id_fkey で確認）で、配下の Element は行ごとに snapshot_element_before_delete が走る（migrations/20261025200000_element_audit_and_restore.sql:92-94）。restore_element は Object が無いとき持ち主の個人 Element として戻す（同 :108-121）。戻らないのは Object の行と結び付きだけ。本番の deleteObject は 13 回あり、ここが一番戻したい場面。
- restore_element の引数は element_deletions.id（p_deletion）で element_id ではない（同 :99）。設計の restoreElements({elementIds?, deletedAt?}) は一段引き直しが要る。道具の結果とカードは deletion の id を持つほうが単純。
- restoreElements を CATALOG（area execution / effect write）に足すと、element 入口は writeAreas に execution を持つ（catalog.ts:182）ので Element 実行にも出る。無人の実行が削除済みのものを戻せるようになる。設計はどの入口に出すかを決めていない。
- 削除の道具が 0 行でも成功を返す（G1 の指摘）ので、「元に戻す」カードが element_deletions に行の無い削除に付く。
- 画面の文言を日本語で書いているが、web の文言は英語のキー + i18n（CopilotMessages.tsx / ApprovalDecisionCard.tsx は t('…')）。clayware-design スキルに従う。
- 最小形を見落としている。道具を足さなくても、削除の tool event に deletion の id を載せ、カードのボタンが hooks/elementData.ts:746 の restoreElement を呼ぶだけで「AI なしで戻せる」は成立する。道具（Clay が戻す）は 2 段目でよい。

#### 元の設計

Element の削除を Clay が戻せるようにする。
1) boardTools.ts の deleteElement / bulkDeleteElements は、削除後に element_deletions を element_id で読み（RLS: deleted_by = 本人）、結果に undo: {deletedAt, count} を返す。同じ文で消えた行（子の Element の CASCADE を含む）は deleted_at（トランザクション開始時刻）と deleted_by が同じなので、それが「一回の削除操作」の鍵になる。
2) カタログに restoreElements({ elementIds? , deletedAt? })（effect write）と listDeletedElements（read）を足す。親を先に、次に同じ deletedAt の残りを restore_element RPC で戻す。権限は RPC が見る。
3) createdEntities.ts の隣に deletedOf を足し、チャットの tool event に deleted を載せる。CopilotMessages は CreatedEntityCard と同じ位置に「削除しました · 元に戻す」を出し、hooks/elementData.ts:746 の restoreElement を呼ぶ（AI なしで動く）。
4) G1 の承認カードには「あとで戻せます」を出す。Object / Portfolio / Sustainment / Table の削除は戻せないので critical のまま。

- **流用する資産**: element_deletions、snapshot_element_before_delete トリガ、restore_element RPC、hooks/elementData.ts の fetchElementDeletions / restoreElement、CreatedEntityCard の描き方
- **変えるファイル**: `supabase/functions/_shared/boardTools.ts`, `supabase/functions/_shared/catalog.ts`, `supabase/functions/_shared/createdEntities.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/run-agent/index.ts`, `web/src/AIP/ai/CopilotMessages.tsx`, `web/src/AIP/ai/CreatedEntityCard.tsx`, `web/src/AIP/ai/useClaywareCopilot.ts`
- **migration**: 不要（snapshot 列は読めないが、deleted_at / deleted_by / element_id は authenticated に select 許可済み）
- **API**: なし
- **リスク**: 道具を足すとチャットの tools 配列が変わる（保存済み会話の prefix。G1 と同じ注意）。同じトランザクションで別の削除が混ざると deletedAt だけでは広く戻しすぎるので、deleted_by と element_id の集合でも絞る。Object ごと消えた Element は restore_element の仕様で「持ち主の個人 Element」として戻る。
- **検証**: web/tests: deletedOf の抽出、restoreElements の順序（親 → 子）を偽の db で。deno check。本番: element_activity の kind='restored' が Clay 経由で増えること、element_deletions の行が減ること。

<a id="g3-space-tool-rules"></a>
### G3-space-tool-rules

- **Claude の機能**: permission rules（allow / ask / deny を道具ごと・引数パターンごとに。deny が最優先、設定は管理者）と「今後は聞かない」
- **波**: 外した（P-32） ／ **優先**: P1 ／ **規模**: L ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: G1-chat-destructive-approval

#### レビューで直した設計

今は作らず、P2 に下げて形を小さくする。
作る条件: G1 のあと agent_actions に同じカタログ道具の person 承認が溜まり、却下が無いこと（select tool, count(*) filter (where status='executed'), count(*) filter (where status='rejected') from agent_actions where decision_source is null group by 1）。
作るときの形: 道具ごとの三値だけ（rules / when は持たない）。対象は destructiveOf が非 null になる道具に限る。保存は set_space_approval_mode と同じ作りの RPC + 履歴 1 組（activity_spaces.tool_permissions jsonb、to_regclass ガード）。deny は runCatalogTool が全入口で断る（under に spaceId が既に渡っている: catalog.ts:274-276。ルールは呼び出し側が run の開始時に admin で一度読んで under.rules として渡す）。allow は restore が "full" の削除と大量更新だけ持ち上げ、それ以外は無視。画面は ApprovalModeSection の下に 1 節、CommandPermissions の行の見た目だけ再利用（条件の欄は出さない）。
検証（鍵なし）: 判定順の表（deny が勝つ、allow は restore="none" を持ち上げない）、migration の文面テスト。本番: 履歴テーブルの行。

#### レビューの指摘

- 引数条件のルール（when）は、対象の道具では意味を持たない。ruleMatches はスカラー引数の一致だけを見る（_shared/connectorManifest.ts:438-443）が、deleteElement {id}、bulkDeleteElements {ids}、deleteObject {id} の引数は id だけ。「この id の削除は以後聞かない」は二度と当たらない。rules 配列・ruleFromCalls・makeRememberApproval のカタログ枝は作っても使われない。
- 同じ層が連携側に前からあり、本番で一度も使われていない（integrations 8 件すべて rules 0、space_approval_mode_changes 0 行、autonomy_grants 0）。L の作り込みの前に、G1 で承認が流れて「同じ道具を何度も承認している」記録が出るのを待つべき。
- 「allow が持ち上げられるのは復元できる削除と大量更新だけ」は、Space のモードと restore の区分（G1 / G2）で同じことが言える。新しい列・RPC・履歴テーブル・設定画面・Web 側の道具一覧の写し（CATALOG と一致させるテスト）を足す理由が弱い。
- deny を「どの入口でも runCatalogTool が断る」にすると external（MCP）と element にも効く。これは価値がある（本番の削除の大半は MCP 経由）が、設計は画面と panel の話しかしておらず、runCatalogTool が Space のルールを読む経路（admin で読むのか、呼び出しごとか）が書かれていない。
- 優先度 P1 は高すぎる。G1 に依存し、G1 の記録が無いと要否が判断できない。

#### 元の設計

連携のコマンド権限と同じ形を、Clayware 自身の道具に Space 単位で持たせる。
- データ: activity_spaces.tool_rules jsonb（{commands:[{name, permission: allow|ask|deny|null, rules:[{when:{引数:値}, permission}]}]}）。変えるのは owner の RPC set_space_tool_rule だけ、履歴は space_tool_rule_changes（approval_mode と同じ作り）。エンジンはサーバー側で読み、道具からは変えられない。
- 判定: 新規 _shared/toolRules.ts の純関数 catalogFacts(entry, tool, input, rules)。順序は entry の deny → ルール（ruleMatches で先勝ち）→ 道具の permission → G1 の既定。deny はどの入口でも runCatalogTool が断る（境界は executor）。ask は panel と element でカードに回す。allow が持ち上げられるのは critical でない破壊的操作（復元できる削除、大量更新）だけで、戻せない削除は free モード以外では必ず聞く（連携の critical と同じ規律）。ルールは締める方向と、この一種類の ask の解除しかできない。
- カード: critical でないカタログ行は rememberable にし、makeRememberApproval にカタログの枝を足して ruleFromCalls → RPC（owner だけ通る）。
- 画面: Space 設定の ApprovalModeSection の下に「Clay 自身の操作」を置き、CommandPermissions の行（Allowed / Asks first / Not allowed と条件）を再利用。対象は削除・大量更新・上書き系（clayware-mcp/tools.ts:27-31 の OVERWRITES と DELETES）に絞る。

- **流用する資産**: connectorManifest.ts の ruleMatches / ruleFromCalls、CommandPermissions.tsx、ApprovalModeSection の置き場所、set_space_approval_mode の RPC + 履歴の型、makeRememberApproval、AskReason "rule" / "command"
- **変えるファイル**: `supabase/migrations/（新規）space_tool_rules.sql`, `supabase/functions/_shared/toolRules.ts（新規）`, `supabase/functions/_shared/catalog.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/run-agent/index.ts`, `supabase/functions/run-agent/decision.ts`, `web/src/AIP/connectors/CommandPermissions.tsx`, `web/src/AIP/connectors/ToolRulesSection.tsx（新規）`, `web/src/Function/settings/ActivitySpaceSettings.tsx`, `web/src/hooks/（新規）toolRulesData.ts`, `web/tests/toolRules.test.ts`
- **migration**: 必要。activity_spaces に列を足すので to_regclass('public.activity_spaces') ガード必須。列 + 履歴テーブル（RLS: メンバーが読む、書くのは RPC だけ）+ security definer の RPC（is_activity_space_owner）
- **API**: なし
- **リスク**: ルールを system プロンプトに書かないこと（会話の途中で変わると prefix が変わる）。効き目は門だけで出し、断った理由は tool_result で伝える。画面の道具一覧は Web 側に写しを持つので、CATALOG と一致することをテストで固定する。
- **検証**: web/tests: catalogFacts の順序（deny が勝つ、allow は critical を持ち上げない、ルールは先勝ち）、migration の文面テスト（approvalModesMigration.test.ts と同じ型）。deno check。本番: space_tool_rule_changes の行、agent_actions の askReason が rule / command の行。

<a id="g4-chat-breakers"></a>
### G4-chat-breakers

- **Claude の機能**: 暴走の歯止め（Claude Code の hooks で作る rate / loop guard、Managed Agents の session budget に相当する「間違った実行を止める」層）
- **波**: 外した（P-32） ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

2 つに分ける。
(a) 記録だけ（S、P1）: copilotTurn.ts の executeIntegrationTool の直後に recordIntegrationCall。条件は Element 実行と同じ（it.command があり、spaceId があり、replayed でない）に加えて、schema 違反と deny の断りは書かない（結果の文が SCHEMA_VIOLATION_PREFIX で始まるもの、verdict が deny のもの）。failureClass は classifyCallFailure を共有して付ける。
(b) 判定（M、P2）: breakers.ts に breakerHoldFor({admin, spaceId, runId, it, call, baseVerdict, since}) を出し、it?.command?.effect !== "write" なら null。チャットでは error_rate の標本を「この人の最後の発言以降」に絞る（since = その発言の時刻。loadBreakerCounts に created_at の下限を足す）。trip は approval 分岐で breaker_trips に 1 行、PanelApproval に breakerReason を足し、ApprovalDecisionCard の理由欄に出す（askReason と同じ位置）。
検証（鍵なし）: breakerHoldFor がカタログ道具と読み取りで null、since より前の失敗を数えないこと、偽の deps で runLoop が breaker 付きの approval を返すこと。本番: integration_call_log に mode='copilot' の run_id の行が増えること、failure_class の内訳に schema_violation が無いこと。

#### レビューの指摘

- first_destination の説明が違う。この規則は criticalClassOf(command) === "send" のコマンドだけ（_shared/breakers.ts:181）で、「初めて書く宛先のたびに止まる」ではない。send は auto モードでは元から必ず聞く（approvalPolicy.ts:119）ので、チャットで新しく効くのは free モードのときだけ。
- error_rate は run 単位（breakers.ts:281-285 は run_id で直近 20 件）。チャットの run は会話が続く限り同じなので、会話の序盤の失敗が後の書き込みを止める。しかも本番のチャットの失敗は引数不足が中心（33/61）。copilotTurn.execute の直後で無条件に記録すると、モデルの引数ミスが「連携が壊れている」証拠として数えられる。
- G1 のあと kind "write" にはカタログの道具も入る。agentLoop は write kind の全呼び出しに breakerHold を呼ぶ（agentLoop.ts:359-364）ので、共有関数は連携の manifest コマンド以外で必ず null を返す必要がある。設計に書かれていない。
- チャットの approval 分岐は outcome.breaker を捨てている（run-agent/index.ts:7318-7335）。PanelApproval に理由を載せる場所が無く（_shared/copilotSession.ts の PanelApproval）、チャットのカード（CopilotMessages.tsx:159-202）も出さない。「カードの要約に理由を出す」には型と画面の変更が要る（files に無い）。
- 優先度。本番で接続テストに通っている連携は 1 件、integration_call_log は 0 行。暴走を止める対象がまだ無い。ただし記録（1 行）は G12 の「初めての宛先」判定の前提になるので、記録だけ先に入れる価値はある。

#### 元の設計

既存のサーキットブレーカーをチャットにも効かせる。
1) 記録: copilotTurn.ts の execute（:365 の executeIntegrationTool の直後）で、manifest コマンドの呼び出しを recordIntegrationCall に書く（読み書き・成否・targetKey。再生された答えは書かない）。Element 実行と同じ一行。
2) 判定: index.ts:3565-3585 の breakerHold の本体を breakers.ts の共有関数 breakerHoldFor({admin, spaceId, runId, it, call, baseVerdict}) に出し、buildCopilotTurn が turn.breakerHold を返す。chat() の runLoop（:7267）に breakerHold を渡す。
3) trip したら既存の approval outcome の枝で breaker_trips を 1 行書き、カードの要約に理由を出す（承認で続行、却下で止まる。Element 実行と同じ扱い）。

- **流用する資産**: breakers.ts（BREAKER_POLICY、evaluateBreakers、loadBreakerCounts、recordIntegrationCall、breaker_trips）、agentLoop の breakerHold、チャットの承認カード
- **変えるファイル**: `supabase/functions/_shared/breakers.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/breakers.test.ts`
- **migration**: 不要（integration_call_log / breaker_trips は 20261208090000_breakers.sql に既存）
- **API**: なし
- **リスク**: first_destination の規則は、チャットで初めて書く宛先のたびに止まる。人が目の前にいるチャットではカードが一枚増えるだけだが、多いようなら panel では write_rate と error_rate だけにする。記録の失敗は握りつぶす既存の方針を保つ。
- **検証**: web/tests: breakerHoldFor の純粋部分、偽の deps で runLoop が breaker つきの approval を返すこと。deno check。本番: integration_call_log に copilot の run_id の行が増えること、breaker_trips。

<a id="g5-chat-plan"></a>
### G5-chat-plan

- **Claude の機能**: plan mode（EnterPlanMode / ExitPlanMode: 読み取りは本物、書き込みは計画を承認してから。計画の承認は一回）
- **波**: 外した（P-32） ／ **優先**: P1 ／ **規模**: L ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: G1-chat-destructive-approval

#### レビューで直した設計

P2 に下げ、最小形にする。
段 1（S）「先に計画」だけ: 入力欄のトグルで body.planFirst。サーバーは人の発言の末尾に text で「（先に計画を示し、了承を得てから書き込んでください）」を足す（role:"system" は使わない）。carried() に planMode:"planning" を足し、その間は turn.execute の手前で effect が read 以外のカタログ呼び出しと連携の書き込みを is_error で断る（「計画モードです。計画を文章で示してください」）。計画は普通の返答（elements ブロックや表）で出す。人が次の発言で進めてよいと言えば planMode を外し、書き込みは G1 の承認（同じターンなら 1 枚にまとまる）を通る。新しい道具もカードの変更も要らない。
段 2（M、段 1 が使われたら）propose_plan: covers は提案時に validateArgs と precheck（G1）を通し、通らない行は is_error で返して直させる。needsApproval は verdict に乗せず名前で true。agent_actions.tool は "plan" ではなく "chat_plan"（Element の計画の文言と planPopupState.ts:55 に当たらないように）。CopilotApproval に display の列を calls と別に持たせ、カードは covers の行を並べる。承認で RunPlan を carried() に置き、matchPlanCall が当たった呼び出しは recordPlanApproval（decision_source "plan"）を書いて通す。consumed は slice ごとに保存する。
検証（鍵なし）: planning 中に書き込みが断られること、carried() を通した保存 → 復元で planMode と RunPlan が残ること、covers の schema 違反が提案時に返ること。本番: agent_actions の decision_source='plan' の行。

#### レビューの指摘

- 「カードは既存の isPlan 表示」はチャットでは成り立たない。チャットの ApprovalCard は AgentAction を自前で組み、tool を常に '' にする（web/src/AIP/ai/CopilotMessages.tsx:180）。display も approval.calls と 1 対 1（同 :182-183）で、呼び出しは propose_plan の 1 件なので covers の各行を並べられない。CopilotApproval の形（tool と、calls から独立した display の列）と PanelApproval の両方を変える必要がある。
- isPlan の文言は Element の計画実行のもの（「エージェントは何も書かずに仕事を通した」「却下すると計画が終わる」: ApprovalDecisionCard.tsx:104-108, 173）。チャットの設計は却下で Clay が計画を直すので、文言が逆になる。
- transcript.approvedPlan / planMode は保存されない。チャットの saveTranscript は transcript を messages / turns / nudges / carried() / pending から毎回作り直す（run-agent/index.ts:6905-6914）。persistCopilotApproval も keep に渡したものしか残さない（_shared/copilotAnchor.ts:49-51）。carried() に足さないと、次の slice で計画の承認も consumed の印も消える。
- covers はモデルが引数を二度書く前提（計画に一度、実行で一度）。読み込んでいない遅延道具の引数を計画に書くことになり、本番の失敗の型（遅延道具の必須引数の欠け）がそのまま出る。提案時に covers[].input を各道具の schema で検査していない。
- 「複数の削除を 1 枚に」は既にある。同じターンで出た要承認の呼び出しは 1 つの pending にまとまり、tool は "batch"（agentLoop.ts:366-372、copilotAnchor.ts:58）。bulkDeleteElements なら 1 呼び出し。propose_plan が効くのは、ターンをまたぐ・前の結果に依存する書き込みだけで、それは covers に書けない（設計自身が認めている）。自発的に propose_plan を出させる部分は価値が薄い。
- role:"system" を入れるには Msg の role（agentLoop.ts:14 は user | assistant）を広げ、messages を読む全箇所（clayVoice.ts:86 の revisedSinceLastMessage、index.ts の lastWords、stripToolResultImages、記憶の抽出）を見直す必要がある。API の制約（user の直後、末尾か assistant の前、text のみ、Sonnet 5.5 はヘッダなしで可）は資料どおりだが、「先に計画」は人が自分で入れたトグルなので、人の発言の text に印を足すだけで足り、型を変えずに済む。
- 「free モードでも聞く」は needsApproval を verdict の外で true にする特例。loopExecute のポリシー承認（index.ts:7129）は v.base === "ask" を見るので、propose_plan が verdictOf に乗ると free で記録付きの allow になる。verdict には乗せない、と明記が要る。
- 優先度 P1 / L は重い。Element 側の計画モードは本番 0 回で、同じ限界（引数の完全一致）を持つ仕組みをもう一箇所に広げることになる。

#### 元の設計

チャットに計画の入口を置く。道具の集合もプロンプトも差し替えない（モードは記録と門で表す）。
- 道具 propose_plan（常に読み込み、propose_connection と同じ並び）: {summary, steps:[{title, detail?}], covers?:[{tool, input}]}。covers は、聞かれるはずの書き込み（削除・大量更新・連携の書き込み）のうち引数が確定しているものを引数そのままで挙げる。kind は write、needsApproval は常に true（free モードでも聞く。これは人への問いで、書き込みではない）。
- 止まり方: 既存の承認停止。agent_actions は tool:"plan"、input.calls はこの 1 呼び出し、display は covers の各行を approvalDisplayForCall + G1 の影響で作る。ハッシュは canonicalCalls([call]) なので決定時の照合（index.ts:539-548）はそのまま通る。カードは既存の isPlan 表示（ApprovalDecisionCard.tsx:65）。
- 承認: executeApproved が covers を RunPlan（planCallKey）にして transcript.approvedPlan に置き、tool_result で「承認済み。計画どおりに進める」と返す。以後 needsApproval は先に matchPlanCall を見て、一致した未消費の項目は recordPlanApproval（decision_source "plan"）を書いて聞かずに通す。挙げていない・引数が違う呼び出しは普通に聞く。deny は通らない。
- 却下: 理由が tool_result で戻り、Clay が計画を直す。
- 「先に計画」: 入力欄のトグルで body.planFirst を送る。transcript.planMode="planning" の間、読み取り以外の呼び出しは executor の手前で断る（「計画モードです。propose_plan で計画を出してください」）。モードの切り替えは messages に {role:"system"} を足して伝える。承認で applying、そのターンが終わると消える。
- トグルなしでも、複数の削除・大量更新・外部への書き込みを含む依頼では Clay が自分から propose_plan を出す（カードが N 枚ではなく 1 枚になる）。

- **流用する資産**: planMode.ts（planCallKey、matchPlanCall、RunPlan、recordPlanApproval / settlePlanApproval）、agent_actions の decision_source "plan"、ApprovalDecisionCard の計画表示、persistCopilotApproval、Element 実行の claimPlanCover の考え方
- **変えるファイル**: `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/_shared/planMode.ts`, `supabase/functions/_shared/copilotAnchor.ts`, `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/run-agent/index.ts`, `web/src/AIP/ai/ClaywareCopilotPanel.tsx`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/AIP/ai/CopilotMessages.tsx`, `web/tests/planMode.test.ts`
- **migration**: 不要（20261207090000_plan_mode.sql が decision_source 'plan' を許可済み）
- **API**: messages に {"role":"system","content":"…"} を追記（beta ヘッダなし。Sonnet 5.5 は対応。user メッセージの直後で、末尾か assistant の前に置く。text のみ。非対応モデルは 400 → user ターンの text ブロックに落とす）。SDK 0.110.0 の型が role "system" を通すかは要確認（今も messages は any にキャストしている: index.ts:7183）
- **リスク**: agentLoop の Msg の role に "system" を足す必要がある。system メッセージを tool_result の直後に毎回置くと Sonnet 5.5 が注入を疑うので、モードの切り替え時だけにする。前の手順で作られる id に依存する呼び出しは covers に書けず、その場で聞かれる（B8 と同じ限界。置換の仕組みは作らない）。propose_plan の追加は tools の変更（G1 と同じ注意）。
- **検証**: web/tests: covers → RunPlan、matchPlanCall の消費（同じ呼び出し 2 回は 2 件まで）、planning 中に書き込みが断られること、偽の callModel で propose_plan が approval で止まること。deno check。本番: agent_actions の tool='plan' と decision_source='plan' の行、copilot の step。

<a id="g6-stop-semantics"></a>
### G6-stop-semantics

- **Claude の機能**: interrupt（user.interrupt: 待ち行列を飛び越えて止める。エージェントは止まるだけ）と、止めたあと未実行の道具を実行しないこと
- **波**: 第 2 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

1) agentLoop.ts: (a) ModelTurn に aborted?: true。callModel の直後、state.turns++ より前に if (turn.aborted) return {kind:"cancelled"}。(b) toolCalls を取り出した直後に cancelled() を再確認し、止まっていたら全呼び出しに is_error「停止されたため実行していません」を返して user メッセージを足し cancelled を返す（events.toolCall / toolResult も書く。max_tokens の枝と同じ形）。
2) decision.ts: 承認済みバッチのループの先頭で deps.cancelled?.() を見て、止まっていたら残りの呼び出しに同じ文で答え、agent_actions.result に stopped:true を残す。
3) チャットの callModel: 停止用の AbortController を作り、signal は AbortSignal.any([slice の timeout, controller.signal])。ストリームのイベントごとに「前回の確認から 1 秒以上たっていたら status を読む」（text_delta に限らない）。加えて 1 秒の setInterval でも読む（サーバー道具の実行中はイベントが来ないため）。cancelled なら controller.abort()。例外を捕まえて {aborted:true, partialText: shown} を返す。費用は message_start の usage（stream.currentMessage?.usage）があれば onUsage に渡す。
4) cancelled の分岐は partialText があればそれを stoppedAssistantMessage に渡す。
5) Element 実行の callModel（index.ts:4230 付近）にも同じ controller + 1 秒の確認を入れる。
検証（鍵なし）: agentEngine.test.ts に 3 件 — 道具を返した直後に cancelled が true になる偽 deps で execute が 0 回、aborted で messages の長さが変わらない、applyDecision が 2 件目の前に止まる。deno check。本番: status='cancelled' の run について、finished_at より後の tool_call が run_events に無いこと（select count(*) from run_events e join agent_runs r on r.id=e.run_id where r.status='cancelled' and e.kind='tool_call' and e.at > r.finished_at）。

#### レビューの指摘

- 「下書きを書く間隔（draftDue）で status を読む」では止まらない場面が多い。draftDue の判定は text_delta のときしか通らない（run-agent/index.ts:7232 の continue の後ろ）。思考中、道具の引数を出している間、web_search / code_execution がサーバー側で動いている間は一度も読まれない。削除の呼び出しを組み立てている最中こそ止めたい場面。
- 承認済みのバッチの実行は停止を見ない。applyDecision のループは deadline だけを見る（run-agent/decision.ts:188-201）。5 件の書き込みを承認した直後に止めても全部走る。
- aborted のとき、ループは callModel の後で turns++・onUsage・messages.push を済ませている（agentLoop.ts:281-284）。「何も足さない」には push の前に分岐が要る。usage を渡さないと onUsage が落ちるので、空の usage を許す必要もある。
- 止めたあとの画面の文字。cancelled の分岐は lastWords()（messages の最後の assistant の text）を使う（index.ts:7361）。aborted では messages に何も無いので、途中まで出た文字（shown）を別に運ぶ経路が要る（設計は一言だけ）。
- Element 実行は 1) だけで足りる、は正しいが、非ストリームの呼び出しは最長で slice（110 秒）いっぱい続く。止めてから反応が無い時間が長い。同じ controller を使えば切れる。
- SDK の stream.abort() は同梱の資料に名前が無い（要確認のままでよい）。messages.stream の第 2 引数 signal は既存コードが使っている（index.ts:7183）ので、AbortSignal.any([...]) で足りる。

#### 元の設計

「止める」を、押した時点から先の書き込みが起きない意味にする。
1) agentLoop.ts: モデルの応答を受けて道具の呼び出しを取り出した直後（:295 の後）に cancelled() をもう一度見る。止まっていたら、どの呼び出しも実行せず「停止されたため実行していません」（is_error）で答えて user メッセージを足し、cancelled を返す（tool_use と tool_result の対は保たれ、追記だけ）。
2) ModelTurn に aborted?: true を足す。ドライバが呼び出しを打ち切ったら、ループは何も messages に足さずに cancelled を返す（途中の assistant ブロックは保存しない）。
3) チャットの callModel（index.ts:7175-）: 下書きを書く間隔（draftDue）で run の status を読み、cancelled なら AbortController でストリームを切って aborted を返す。止めた時点までの文字は表示用（stoppedAssistantMessage）にだけ渡す。
4) Element 実行は非ストリームなので 1) だけで足りる。

- **流用する資産**: agent_runs.status = cancelled（retireCopilotRun）、stoppedAssistantMessage、draft step の書き込み間隔、cancelled outcome の枝（index.ts:7352-7365）
- **変えるファイル**: `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/agentEngine.test.ts`
- **migration**: 不要
- **API**: messages.stream の第 2 引数 signal に AbortSignal.any([slice の timeout, 停止用 controller.signal]) を渡す（Deno の AbortSignal.any。SDK の stream.abort() でも可、0.110.0 での名前は要確認）
- **リスク**: 打ち切った呼び出しの usage は取れないので、その分の費用が記録から漏れる（message_start の input 分だけでも足す）。status を読む回数が増える（下書きの間隔に合わせるので秒に 1 回程度）。
- **検証**: web/tests: callModel が道具を返した直後に cancelled が true になる偽 deps で、execute が一度も呼ばれず cancelled で終わること、aborted で messages が増えないこと。deno check。本番: status='cancelled' の copilot run で、停止後の時刻の tool_call が run_events に無いこと。

<a id="g7-unbacked-claim-check"></a>
### G7-unbacked-claim-check

- **Claude の機能**: Stop hook（終わる前に条件を確かめ、満たさなければ続けさせる）
- **波**: 第 3 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

P2。2 段にする。
段 1（S、差し戻さず記録だけ）: clayVoice.ts に純関数 turnWriteLedger(messages) を置く。最後の「人のことば」（tool_result を含まない user メッセージ）以降の tool_use と、その tool_result の is_error から {succeeded: name[], failed: name[]} を作る。slice をまたいでも messages から同じ答えが出る。書き込みの名前は、catalog の effect が read 以外・連携の書き込み・saveGeneratedFile・remember・propose_connection。返答が finished になるとき、failed にあって succeeded に無い道具が 1 つでもあれば run_events に kind 'failure'、payload {unbacked: true, tools: [...]} を書く（値は入れない）。完了の言い回しの判定はまだしない。
段 2（記録が溜まってから）: 「失敗した書き込みがあり、同じ道具の成功が無く、返答に失敗への言及（できません / 失敗 / エラー / could not / failed）が無い」ときだけ差し戻す。replyShapeGaps より先に見る（事実の誤りは形より重い）。書き込みが 0 件のターンは対象にしない。
検証（鍵なし）: turnWriteLedger の表（slice をまたぐ messages、承認で走った呼び出し、is_error の扱い）。本番: run_events の payload->>'unbacked' の件数と、その run の返答の step を目で確かめて段 2 の要否を決める。

#### レビューの指摘

- 「このターンで成功した書き込み」を toolEvents で数えると誤検知する。toolEvents は chat() の呼び出しごとに空から始まる（run-agent/index.ts:6800）。継続の slice（yield → 自分への POST）や承認のあとの再開では、前の slice の書き込みが入っていない。長い仕事ほど「書き込み 0 件」に見える。
- 書き込みの定義が狭い。catalog の effect と integrationCallIsRead だけでは、saveGeneratedFile・propose_connection・code_execution で作ったファイル・remember が抜ける。「保存しました」「記憶しました」が差し戻される。
- 文型が日本語だけ。返答は依頼者の言語で書く決まり（copilotTurn.ts の進め方 6）なので、英語の "Created…" は素通りする。逆に「先ほど作成しました」「〜と Element に書かれています」のような言い直し・引用は当たる。
- 差し戻しは 1 メッセージに 1 回（revisedSinceLastMessage: index.ts:7278）。形のチェック（replyShapeGaps）が先に使うと、このチェックは走らない。逆も同じで、どちらを優先するか決めていない。
- 差し戻しのたびに返答の step が消えて出直す（index.ts:7281 の deleteStep）ので、誤検知は人に見える。本番にこの失敗（やっていないのに完了と言った）の実測が無いまま P1 で有効にするのは早い。
- 一番確かな信号を使っていない。本番で実際に多いのは「書き込みの道具が is_error で終わった」ターン（addElementComment 19 回など）。そのあとの返答が完了を言っているかは、誤検知なしで判定できる。

#### 元の設計

チャットの返答チェック（replyCheck）に、機械で見られる一項目を足す。返答が完了を言っている（作成 / 保存 / 送信 / 登録 / 更新 / 削除 / 予定 + しました）のに、このターンで成功した書き込みの道具が 0 件なら、一度だけ差し戻す（「道具の結果で確かめられない完了の報告があります。実行するか、していないと書き直してください」）。clayVoice.ts に純関数 unbackedClaimGaps(text, successfulWrites) を置き、index.ts:7279-7287 で replyShapeGaps と合わせる。書き込みかどうかは catalog の effect と integrationCallIsRead で決める。ループは replyCheck を一回しか聞かないので、二度目はそのまま通る。

- **流用する資産**: LoopDeps.replyCheck、clayVoice.ts の replyShapeGaps / replyRevisionMessage、toolEvents、差し戻しの step 表示（「返答の形を直しています」）
- **変えるファイル**: `supabase/functions/_shared/clayVoice.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/clayVoice.test.ts`
- **migration**: 不要
- **API**: なし
- **リスク**: 誤検知（前のターンの成果を言い直しただけ、など）。条件を「このターンの成功した書き込みが 0 件」かつ「一人称の完了形」に絞り、差し戻しは一回だけにする。差し戻しは user メッセージの追記で、既存の形チェックと同じ扱い。
- **検証**: web/tests: 文例の表（完了形 + 書き込み 0 → gap、書き込み 1 以上 → なし、質問文や引用 → なし）。deno check。本番: step「返答の形を直しています」の件数と、その後の返答に道具の step があるかを見る。

<a id="g8-permission-audit"></a>
### G8-permission-audit

- **Claude の機能**: evaluated_permission / evaluation（各呼び出しがどう判定されたかを記録に残す）と session viewer（会話・道具・トークン・費用を設定なしで見る）
- **波**: 第 3 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: G1-chat-destructive-approval

#### レビューで直した設計

1) 記録（S）: (a) persistCopilotApproval で approval_stop を書く（payload: calls の名前と input_hash。Element 実行と同じ形）。(b) チャットの全委任の持ち上げを recordPolicyApproval で残す。decision_source に 'delegation' を足す（agent_actions_decision_source_check の migration、to_regclass ガード）。step は今のまま。(c) run_events の tool_call には書き込み kind のときだけ payload.gate: "asked" | "policy" | "track-record" | "plan" | "delegation" | "none" を足す（agent_actions と突き合わせる鍵は call_id）。
2) 画面（M）: 新しい view は作らない。hooks に agentRunTraceData.ts を足し、agent_run_steps と agent_actions を読んで agentRunEvents（既存）に通す。AgentRunPanel.tsx と、チャットの道具カードの詳細から同じ一覧を開く。チャット側は triggered_by = 本人の run に限る。run_events は時間とエラー分類を足すためだけに読む。
検証（鍵なし）: agentRunEvents の既存テストに 'delegation' の文言を足す、sink が読み取りに gate を付けないこと、payload に値が入らないこと。deno check。本番: select decision_source, count(*) from agent_actions group by 1、run_events の kind='approval_stop' の件数。

#### レビューの指摘

- 既にある部品を見落としている。web/src/Function/audit/auditModel.ts:1043 の agentRunEvents は、agent_run_steps と agent_actions（decision_source の policy / track-record / plan を言い分ける）を一本の時系列にする関数で、テストもある（web/tests/auditModel.test.ts:243）が、web/src のどこからも呼ばれていない。聞かれずに走った書き込みは recordPolicyApproval / recordPlanApproval が既に agent_actions に 1 行ずつ残す。run_events に判定を二重に載せる前に、これを画面につなげば「何が聞かれずに走ったか」は出る。
- 抜けているのは全委任の持ち上げだけ。チャットの全委任は step（「確認なしで実行（全委任）」: run-agent/index.ts:7111-7118）にしか残らず、agent_actions に行が無い。ここを埋めれば判定の記録は agent_actions で閉じる。
- sink に verdictOf を渡しても、承認で止まった呼び出しは止まった時点では toolCall が来ない（agentLoop.ts:376 は immediate だけ）。走るのは applyDecision の中（decision.ts:196）で、そのときの判定は「人が承認した」。設計の payload の形（verdict / lift / mode）にこの場合が無い。
- 読み取りにも verdict: allow を全件載せると、run_events（本番 2486 行の大半が道具の呼び出し）が全部太る。書き込み kind だけでよい。
- run_events の RLS は Space のメンバー全員（migrations/20270208100000_run_events.sql:98-100）。チャットは個人の会話なので、道具カードから run_events を開く hook は、他人の run の id を渡せば他人のチャットの道具名と引数の要約も読める（今も getRunEvidence で読めるので新しい穴ではないが、チャットの画面に出すなら自分の run に限る条件を hook に入れる）。
- step 種別の修正（index.ts:6871）は G1 が作る誤記録なので G1 で直す。
- persistCopilotApproval に approval_stop を足す点は正しい（_shared/copilotAnchor.ts に recordRunEvent が無い。本番 approval_stop 0 行）。

#### 元の設計

1) 記録: makeRunEventSink に verdictOf?(call) を渡し、tool_call の payload に permission: {verdict: allow|ask|deny, reason: AskReason|null, lift: delegation|track-record|policy|plan|null, mode} を足す（値ではなく分類だけ。payload は jsonb）。persistCopilotApproval でも approval_stop を書く（今は Element 実行と復元時だけ）。index.ts:6871 の step 種別は呼び出しごとの読み書きで決める。
2) 画面: 新しい view は作らない。Element の実行パネル（execution/element/agent）とチャットの道具カードの詳細に「実行の記録」を開き、run_events を時系列で出す（道具、時間、結果、エラー分類、判定と理由）。聞かれずに走った書き込み（lift あり）には印を付ける。読むのは hooks の新しい runEventsData.ts（RLS の run_events_select がそのまま効く）。

- **流用する資産**: run_events（P-22）、summarizeArgs、agent_run_steps、approvalPolicy の askReasonOf / liftOf、既存の実行パネル
- **変えるファイル**: `supabase/functions/_shared/runEvents.ts`, `supabase/functions/_shared/copilotAnchor.ts`, `supabase/functions/run-agent/index.ts`, `web/src/hooks/runEventsData.ts（新規）`, `web/src/ActivitySpace/execution/element/agent/（記録の欄）`, `web/src/AIP/ai/CopilotMessages.tsx`, `web/tests/runEvents.test.ts`
- **migration**: 不要（payload jsonb に載せる。kind は既存の tool_call / approval_stop）
- **API**: なし
- **リスク**: payload に引数の値やモデルの文章を入れない（runEvents.ts の決まり）。画面の文言と印は clayware-design スキルに従う。
- **検証**: web/tests: sink が verdict を payload に載せること、値が入らないこと。deno check。本番: select payload->'permission'->>'verdict', count(*) from run_events where kind='tool_call' group by 1、kind='approval_stop' の件数。

<a id="g9-approve-with-edit"></a>
### G9-approve-with-edit

- **Claude の機能**: 承認時の入力の修正（Agent SDK の canUseTool が返す updatedInput。名前は同梱の資料に無いので要確認）と、承認者の一言
- **波**: 外した（P-32） ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: G1-chat-destructive-approval

#### レビューで直した設計

(a) メモを届ける（S、P1、G1 と一緒に出す）: appendDecisionResults に note?: string を足し、承認で note があるとき user メッセージの content を [tool_result…, {type:"text", text:"承認した人からの一言: …"}] にする（tool_result の中には入れない。資料の「途中の人の入力は tool_result の後ろの text ブロック」に合う）。却下は今の形のまま。
(b) 直して承認（M、P2、連携の書き込みが流れてから）: 対象は manifest コマンドで present.fields を持つ呼び出しだけ（display.editable）。決定の本文に edits:[{callId, input}]。サーバーは見せたハッシュの照合（index.ts:539-548）のあと、直した呼び出しごとに validateArgs、判定のやり直し（deny なら 409 で pending のまま）、breakerHoldFor（write_rate だけ）を通す。実行・verify・recordWriteCompensation には直した入力を渡す。agent_actions.result に edited:[{callId, fields, beforeHash, afterHash}]。tool_result の先頭に「承認者が次の項目を直しました: 項目名 = 値」。記憶（Don't ask again）は直した後の値で作る。計画・補償の束・カタログの呼び出しは直せない。
検証（鍵なし）: approvalDecision.test.ts に (a) note が text ブロックで最後に付くこと、(b) schema 違反と deny が決定を受け付けないこと、補償の記録が直した入力を持つこと。本番: agent_actions の decision_note が非 null の行と、その run の次の返答。

#### レビューの指摘

- 二つの別の変更が一つになっている。(a) 承認時のメモがモデルに届かない（run-agent/decision.ts:153-158 は addStep だけ）は実害のある穴で S。(b) 引数を直して承認、は M で、今の本番では直せる対象がほぼ無い（接続テストに通っている連携が 1 件、カタログの削除は id しか引数が無い）。
- (b) で直した呼び出しは breaker を通っていない。承認済みの呼び出しは executeApproved で直接走る（decision.ts:196）。宛先を直した結果が「初めての宛先」でも止まらない。人が自分で打った値なので同意とみなせるが、write_rate は見るべき。
- verify の読み戻しと補償の記録は call.input を使う（copilotTurn.ts:375-381 の writeInput: call.input）。直した入力で実行するなら、ここにも直した入力を渡さないと、補償が元の引数で作られる。設計に無い。
- Inbox など他の面は agent_actions.input（元の引数）を出す。result.edited を出す場所（approvalCardModel.ts の approvalRows）が files にあるが、何をどう出すかが無い。
- updatedInput という名前は同梱の資料に無い（設計は要確認としており、それでよい）。Managed Agents の user.tool_confirmation は allow / deny と deny_message だけで、入力の修正は無い（shared/managed-agents-client-patterns.md:84-94）。

#### 元の設計

カードの項目を直してから承認できるようにする。追記だけ・ハッシュ結び付きは崩さない。
- 決定の本文に edits:[{callId, input}] と note を足す。サーバーは、見せたハッシュの照合（index.ts:539-548）を通したうえで、直した呼び出しごとに (a) 道具の schema（validateArgs / manifest の required）、(b) 判定のやり直し（deny なら決定を受け付けず pending のまま）を確かめ、agent_actions.result に edited（項目名と前後のハッシュ）と executed_hash を残して、直した入力で実行する。
- モデルの tool_use ブロックは書き換えない。tool_result の先頭に「承認者が引数を直して承認しました。実行した引数: …」を入れ、何が走ったかを正しく伝える。
- 承認時の note は、同じ user メッセージの tool_result の後ろに text ブロックで足す（今は step に残るだけで届かない）。
- 直せる項目は display.editable（表示している単純な値の項目）に限る。計画（tool:"plan"）と補償の束は直せない。

- **流用する資産**: agent_actions（input / input_hash / result）、applyDecision、ApprovalDecisionCard の項目表示とメモ欄、validateArgs、verdictWithAutonomy
- **変えるファイル**: `supabase/functions/run-agent/decision.ts`, `supabase/functions/run-agent/index.ts`, `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/_shared/integrationTools.ts`, `web/src/Function/shared/ApprovalDecisionCard.tsx`, `web/src/Function/shared/approvalCardModel.ts`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/tests/approvalDecision.test.ts`
- **migration**: 不要（result jsonb に載せる）
- **API**: なし（user メッセージの content は tool_result 群 + text ブロック。人のことばを tool_result の中に入れない）
- **リスク**: 直した結果が別のルールや critical に当たる場合の扱い（やり直した判定が ask ならそのまま承認済みとして実行、deny なら拒否）。記憶（Don't ask again）は直した後の値で作る。
- **検証**: web/tests: applyDecision に edits を渡した表（schema 違反は断る、deny は pending のまま、executed_hash が直した入力のもの、tool_result の文面）。deno check。本番: agent_actions.result ? 'edited' の行。

<a id="g10-session-mode"></a>
### G10-session-mode

- **Claude の機能**: permission mode の会話ごとの切り替え（default / acceptEdits / plan / auto / bypass を Shift+Tab で）
- **波**: 外した（P-32） ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

P2 のまま、次の形なら通る。
- body.sessionMode（"ask" だけ受ける）を carried() に入れる。turnMode = stricter(Space のモード, sessionMode)。agent_runs.approval_mode は check 制約（ask / auto / free）の範囲内なので migration 不要。
- 画面の項目名は中身どおりにする（英語キーで 'Ask before every external write in this chat'）。Clayware 内の書き込みまで毎回聞く版が要るなら、verdictOf のカタログ枝で「sessionMode が ask かつ effect が read でない」を approve として渡す一行を足す（Claude Code の default に当たる）。どちらにするかを先に決める。
- 対応表は「acceptEdits に当たるものは今は無い（G3 を作れば戻せる削除の allow がそれになる）」に直す。
検証（鍵なし）: stricter の表、carried() を通した保存 → 復元。本番: Space と違う approval_mode の copilot run。

#### レビューの指摘

- 対応表の「acceptEdits ≒ Clayware 内の戻せる書き込みは聞かない（G1 + G2 で成立）」は成立しない。G1 の destructiveOf は戻せる削除（deleteElement など）も approve にする。聞かなくなるのは G3 の allow ルールを入れたときだけ。
- transcript.sessionMode は保存されない（G5 と同じ。saveTranscript は carried() の項目しか残さない: run-agent/index.ts:6905-6914）。
- 「ask（毎回聞く）」の中身が画面の言葉と合わない。applyMode の ask は「allow になった外部への書き込みを ask に上げる」だけ（approvalPolicy.ts:140-145）で、チャットのカタログ書き込みは verdictOf が null のまま（G1 でも通常の書き込みは null）。会話を「毎回聞く」にしても Element の作成・更新は聞かれない。Space の設定の文言（'This Space asks every time.'）と同じ誤解を会話単位で増やす。
- 効く対象が今ほぼ無い（接続テストに通っている連携 1 件、本番の Space は全部 auto で変更 0 回）。

#### 元の設計

対応表: default ≒ auto（critical と ask 指定だけ聞く）、acceptEdits ≒ auto のうち「Clayware 内の戻せる書き込みは聞かない」部分（G1 + G2 で成立）、plan ≒ G5、auto（分類器）≒ 実績による自動化 B7（決定的）、bypass ≒ free（ただしポリシー承認の記録は必ず残る）。
足すのは会話ごとの「厳しくする」だけ: 人は自分の会話を ask（毎回聞く）にできる。Space より緩くはできない。body.sessionMode を transcript.sessionMode に置き、chat() の turnMode（index.ts:6788-6792）を stricter(Space のモード, sessionMode)（ask > auto > free）にする。run の approval_mode 列にはその結果が入る。画面はチャットのヘッダのメニューに一項目。

- **流用する資産**: approvalModeOf / applyMode、agent_runs.approval_mode（実行ごとのスナップショット）、displaysUnderMode（ask では記憶を出さない）
- **変えるファイル**: `supabase/functions/_shared/approvalPolicy.ts`, `supabase/functions/run-agent/index.ts`, `web/src/AIP/ai/ClaywareCopilotPanel.tsx`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/tests/approvalPolicy.test.ts`
- **migration**: 不要
- **API**: なし
- **リスク**: 緩める方向を足さないこと（個人が Space の決まりを越えない）。モードを system プロンプトに書かない。
- **検証**: web/tests: stricter の表、未知の値は Space のモードに落ちること。deno check。本番: agent_runs.approval_mode が Space と違う copilot run。

<a id="g11-harness-permissions"></a>
### G11-harness-permissions

- **Claude の機能**: Skill / subagent の allowed-tools・disallowedTools（その仕事で使ってよい道具を定義側が絞る）、skill に付く hooks
- **波**: 外した（P-32） ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: G3-space-tool-rules

#### レビューで直した設計

今は作らず、Element 実行が本番で流れてから次の順で。
1) まず既存の scope を全実行に効かせる（M）: 人が始めた実行でも、ハーネスが「使うコネクタ」を宣言していれば、factsForCall（run-agent/index.ts:1563-1590）で deriveScopeFromDefinition の結果を chain 事実として合成する。agent_runs.chain_scope は insert 専用なので行には書かず、slice ごとに定義と連携の行から計算する（計算の入力が毎回同じなら結果も同じ）。関数の引数の形は要確認。これで chain-scoped の経路が本番で初めて通る。
2) カタログ道具の締め（S、要望が出たら）: ハーネスの「# 条件」の中に「使わない道具: updateElement, writeFile」の 1 行だけを足す（新しい節や ask の指定は作らない）。definition.ts と harnessDefinition.ts の両方で読み、checkHarness が道具名の実在を検査する。factsForCall のカタログ枝で、挙がった名前は catalogDecision を deny にする。
連携のコマンド単位の ask / deny はハーネスに書かせず、manifest の一箇所に残す。
検証（鍵なし）: 合成が締める方向だけであること（scope 外は deny、scope 内は元の判定のまま）の表、節の parse と検査。本番: run_events の error_class='denied_by_policy' と、その run の定義。

#### レビューの指摘

- 観測できない。Element 実行は本番 4 回・0 トークン。設計も認めているとおり、入れても効いたかどうか分からない。
- 連携のコマンドの許可が 3 箇所になる。manifest の permission と rules（CommandPermissions）、chain scope の許可リスト、そしてハーネスの「- Gmail.send_message: 確認」。同じ判定を言う場所が増えると、どれが効いたかを人が追えない。
- 既にある「使うコネクタ」→ chain scope の導出（_shared/chainScope.ts:216 deriveScopeFromDefinition、:249 rootChainScope）は、子の実行と automations の実行にしか使われない（scope を書くのは automations/index.ts:340 と run-agent/index.ts:7884, 8092）。人が始めた実行には scope が無く、ハーネスが宣言した連携は上限になっていない。Skill の allowed-tools に当たるのはこちらで、新しい節より先に埋めるべき穴。
- Element 入口はカタログの削除を既に断り、strategy / harness の書き込みを承認に回す（catalog.ts:181-186）。ハーネスで追加に締められるのは execution / files の書き込みだけで、需要が見えない。
- web/tests/harnessDefinition.test.ts は存在しない（定義のテストは definition.test.ts、claimFlowDefinition.test.ts など）。definition.ts と Web の写しが同じであることを固定するテストがどれかは要確認。
- G3 への依存は不要（締めるだけの合成に Space のルールは要らない）。

#### 元の設計

ハーネスに「# 権限 / Permissions」の節を足す。行は「- deleteElement: 不可」「- updateInitiative: 確認」「- Gmail.send_message: 確認」。definition.ts が読み、checkHarness が道具名・コマンド名の実在を保存時に検査する（Web 側の写し harnessDefinition.ts も同じに）。Element 実行の factsForCall（index.ts:1563-1590）で、entry policy と manifest の後に「締めるだけ」で合成する（allow → ask / deny。緩める指定は無視して検査で警告）。chain scope の許可リストと同じく上限であって許可ではない。チャットはハーネスに結び付かないので対象外。

- **流用する資産**: definitions（ハーネス）、definition.ts / checkHarness、使うコネクタの節と chainScope の導出、approvalPolicy の catalogDecision / manifest の事実
- **変えるファイル**: `supabase/functions/_shared/definition.ts`, `web/src/AIP/harness/harnessDefinition.ts`, `supabase/functions/run-agent/index.ts`, `web/src/AIP/harness/DefinitionFlow.tsx`, `web/tests/harnessDefinition.test.ts`
- **migration**: 不要（本文の Markdown に書く）
- **API**: なし
- **リスク**: definition.ts と Web の写しは一字一句同じでなければならない（テストが固定）。Element 実行が本番で動いていない間は効果を観測できない。
- **検証**: web/tests: 節の parse、checkHarness の指摘、合成が締める方向だけであること。deno check。本番: 実行の run_events で denied_by_policy / approval_stop が定義の行と対応すること（G8 の後）。

<a id="g12-untrusted-raise"></a>
### G12-untrusted-raise

- **Claude の機能**: 道具の結果は指示ではなく資料として扱う（auto の評価も、tool result・取得したページ・MCP の応答には重みを与えない）
- **波**: 外した（P-32） ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: G8-permission-audit

#### レビューで直した設計

「外から読んだあと」かつ「初めての宛先 / 後に残る書き込み」に絞り、breaker と G1 の門に載せる。
1) taint.ts（純関数）: untrustedSince(messages) は設計どおり（web の server_tool_use、連携の読み取り、添付・readFile の結果）。Element 実行では、run の入力が Webhook / 受信内容のとき最初から tainted。
2) 連携の書き込み: breakers.ts に規則 untrusted_new_target を足す。tainted かつ priorSuccessfulWritesToTarget === 0（この Space がその宛先に成功した書き込みをしたことが無い）なら hold。クラスは問わない。breaker は判定の合成を一切見ない（index.ts:3555-3564 の説明どおり）ので、全委任・ルール・実績・free のどれでも止まり、liftOf に頼らない。manifest の無い道具は targetKey が作れないので、tainted なら連携単位で「この連携への初めての書き込み」を見る。前提は G4(a) の記録。
3) Clayware 内の後に残る書き込み: G1 の destructiveOf に class "standing"（updateHarness / createHarness / writeInitiativeDefinition / scheduleWork / updateAutomation / remember）を足し、tainted のときだけ approve。tainted でなければ今のまま聞かない。
4) カードの理由は breaker の reason（「外から読んだ内容のあとの、初めての宛先への書き込みです」）で出す。AskReason は増やさない。
5) 最初の 2 週間は hold せず breaker_trips に dry_run の行だけ書いて頻度を見る（evidence に dry_run:true。列の追加は不要）。
検証（鍵なし）: untrustedSince の表、evaluateBreakers が tainted でなければ新しい規則を出さないこと、成功した書き込みが 1 件あれば出さないこと、destructiveOf の standing が tainted のときだけ approve になること。本番: breaker_trips の rule='untrusted_new_target' の件数。

#### レビューの指摘

- 持ち上げの判定に liftOf を使うと、設計が挙げた本番の例（全委任の mcp 連携 2 件）を取りこぼす。liftOf は manifest コマンドでしか "delegation" を返さない（_shared/approvalPolicy.ts:204-211）。manifest の無い MCP の道具は approvalVerdict の最後の行（:128）で全委任により allow になり、liftOf は null。記憶したルールによる allow（m.rule !== null で permission allow）も liftOf では見分けられない。
- 上げ方が広すぎる。連携に書く仕事のほとんどは、同じターンで先に読む（探してから送る、読んでから起票する）。「読み取りのあとの持ち上げは全部 ask」にすると、全委任・記憶したルール・実績による自動化がチャットでは実質無効になる。設計自身が「まず記録だけ」と書いており、その場合この port は記録の 1 項目でしかない。
- 一番危ない経路を対象にしていない。人のいない Element 実行（Webhook や予定から始まる）は「最後の人のことば」が無く、受信内容は receivedContent.ts が引用にするだけ。全委任の連携があれば、受信した文面に従った書き込みが聞かれずに走る。設計はチャットの話しかしていない。
- Clayware 内の書き込みを一律に対象外にしている。チャットは updateHarness / scheduleWork / remember / writeInitiativeDefinition をカードなしで実行する（本番で updateHarness 1、scheduleWork 3）。外から読んだ内容のあとにこれらが走ると、指示が次の実行や予定に残り続ける。外への送信より後を引く。
- AskReason に "untrusted" を足すと、Web 側の ApprovalAskReason と WHY_ASKED（ApprovalDecisionCard.tsx:27-33）、i18n も変わる。files に ApprovalDecisionCard.tsx が無い。
- プロンプト :89 を「新しい会話から」変える仕組みは無い（G1 と同じ）。普通に置換でよい。

#### 元の設計

プロンプトの一文に頼らず、門で締める。
- 新規 _shared/taint.ts の純関数 untrustedSince(messages, isUntrusted): 最後の「人のことば」（tool_result を含まない user メッセージ）以降に、web_search / web_fetch の server_tool_use、連携の読み取り、添付や readFile の結果があれば {tainted:true, sources}。
- ApprovalFacts に untrusted?: boolean を足し、合成の最後に raiseForUntrusted を置く: 最終が allow の外部への書き込みで、通した理由が全委任・記憶したルール・実績のいずれかなら ask に上げる（AskReason に "untrusted" を足し、カードに「外から読んだ内容のあとの書き込みです」と出す）。コマンド自体が Allowed のもの、Clayware 内の書き込み、free モードは上げない。critical は元から必ず聞く。
- プロンプトの資料の一文（copilotTurn.ts:89）に「連携の結果・メール本文・Table や Note の中身」を足す（新しい会話から）。

- **流用する資産**: approvalPolicy の合成、liftOf、integrationCallIsRead、承認カードの askReason 表示、receivedContent の「データとして扱う」の考え方
- **変えるファイル**: `supabase/functions/_shared/taint.ts（新規）`, `supabase/functions/_shared/approvalPolicy.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/run-agent/index.ts`, `web/src/Function/shared/approvalCardModel.ts`, `web/tests/taint.test.ts`, `web/tests/approvalPolicy.test.ts`
- **migration**: 不要
- **API**: なし
- **リスク**: 全委任の「聞かずに走る」が、読み取りを挟むと聞くようになる（メールを読んで起票する、のような普通の流れでカードが増える）。まず記録だけ（G8 の payload に untrusted を載せる）で頻度を見てから ask に上げる段取りがよい。
- **検証**: web/tests: untrustedSince の表（人のことばで切れる、web / 連携読み取りで立つ）、raiseForUntrusted が critical・deny・free・コマンド Allowed を動かさないこと。deno check。本番: run_events の permission.reason='untrusted' の件数。

<a id="g13-midturn-message"></a>
### G13-midturn-message

- **Claude の機能**: 実行中に届いたメッセージの待ち行列（Managed Agents は順に処理、interrupt だけ先頭へ）と、途中の人の入力の渡し方
- **波**: 第 3 波 ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: G6-stop-semantics

#### レビューで直した設計

画面だけで 3 つ（S、P2。承認待ちの分だけ G1 と一緒に P0 で出す）。
1) 承認待ち中の発言: useClaywareCopilot.ts:444 の拒否をやめ、開いている承認カードに decideApproval(approval, false, {note: 発言}) を送る。会話には人の発言として残す。placeholder は 'Approve on the card, or type here to decline and say what to change'。
2) 応答中の発言: 入力欄を開け、送った文は入力欄の上に 'Queued' として 1 件だけ持つ（もう一度送ると置き換え）。run が awaiting_input になったら送る。paused（予算）や承認待ちになったら送らずに残す。ai_sessions に下書きとして保存すればタブを閉じても残る（列は足さず、既存の messages とは別の保存先が要るなら localStorage）。
3) 'Stop and send': G6 の停止のあと新しい run で送る。文脈が会話の記録から作り直されることは変えない。
検証（鍵なし）: copilotArrival.test.ts に状態遷移（running → queued、awaiting_input で送る、awaiting_approval では却下として送る、paused では送らない）。本番: agent_actions の status='rejected' で decision_note が非 null の行（チャットの run）。

#### レビューの指摘

- 入力欄は応答中は無効になっている（web/src/AIP/ai/ClaywareCopilotPanel.tsx:393 の disabled={noClay || streaming}）。「待機中として置く」には入力欄を開ける変更が要り、送信ボタンと停止ボタンの出し分けも変わる。files にはあるが、何を変えるかが無い。
- 承認待ちの扱いが逆。設計は「承認待ちの間は送らず、カードが先」とするが、G1 のあとはこの場面が一番多い。打った文は却下の理由として渡すのが、既にある道（却下 + note → tool_result に理由: run-agent/decision.ts:167-170）を使う自然な形で、Claude Code の「No, and tell Claude what to do differently」と Managed Agents の deny_message に当たる。
- 「止めて送る」は、止めると run が retire され、次の発言は新しい run で、保存した会話（ai_sessions.messages）から文脈を作り直す（agentData.ts:373-382、useClaywareCopilot.ts の cutBack の説明）。API の履歴（thinking、道具の結果の全文）は引き継がれない。待って送るのとは結果が違うので、ボタンの文言で分かるようにする。
- 検証の「409 が減ること（Edge Function のログ）」は弱い。今は入力欄が無効なので 409 はそもそも出ていないはず。
- サーバー側で差し込む版の形（tool_result の後ろの text ブロック。tool_result の中や直後の system メッセージには入れない）は資料どおりで正しい。後回しでよい。

#### 元の設計

チャットは実行中の run に新しい発言を受けない（index.ts:597-615 の claim が 409）。まず画面側で持つ: 実行中に送った発言は入力欄の上に「待機中」として置き、run が休んだら自動で送る。「止めて送る」は G6 の停止の後に送る。サーバー側で途中に差し込む版（agent_runs に queued_message を置き、ループが tool_result の user メッセージの末尾に text ブロックとして足す）は、列の追加と書き手の競合があるので後に回す。差し込むときは人のことばを tool_result の中や直後の system メッセージに入れない。

- **流用する資産**: useClaywareCopilot の send / streaming 状態、run の claim（dispatch.ts）、G6 の停止
- **変えるファイル**: `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/AIP/ai/ClaywareCopilotPanel.tsx`, `web/tests/copilotArrival.test.ts`
- **migration**: 画面側だけなら不要。サーバー側で差し込む版は agent_runs に列を足す migration（to_regclass ガード）が要る
- **API**: サーバー側の版: user メッセージの content を [tool_result…, {type:"text", text: 人の発言}] にする（Sonnet 5.5 / Haiku 5.5 の移行手引きの形）
- **リスク**: 待機中の発言がタブを閉じると消える（ai_sessions に下書きとして置けば残せる）。承認待ちの間は送らず、カードが先。
- **検証**: web/tests: 待機 → 休んだら送る、承認待ちでは送らない、の状態遷移。本番: 409「実行中です」の応答が減ること（Edge Function のログ）。

## レビューが見つけた誤り

- 誤: bulkUpdateElements で ids が BULK_LIMIT(20) 超 → {class:"bulk"}（既存の定数であるかのように書かれている）
  - 正: BULK_LIMIT という定数は supabase/functions にも web/src にも無い。bulkUpdateElements / bulkDeleteElements の schema は ids の件数を制限していない。（grep -rn BULK_LIMIT supabase/functions web/src が 0 件。_shared/boardTools.ts:517-533（bulkUpdateElements の schema）、:549-560（bulkDeleteElements の schema））
- 誤: チャットの承認の配管は完成しているが最後まで通っていない。本番: agent_actions 1 行（person/pending）
  - 正: その 1 行は Element 実行の承認（run の mode='execute'、element_id あり、tool='offer_discount'、2026-11-05 から pending、expires_at は null）。チャットの run には agent_actions が 1 行も無い。チャットの配管は「通っていない」ではなく「一度も始まっていない」。（本番 SQL（agent_actions を agent_runs に結合: mode=execute, has_session=false, has_element=true, expires_at=null）。チャットの承認だけが期限を持つ: _shared/copilotAnchor.ts:60、_shared/copilotSession.ts:20-25）
- 誤: Object / Portfolio / Sustainment / Table の削除は戻せないので critical のまま
  - 正: Object の削除は配下の Element を CASCADE で消し、Element ごとに削除前スナップショットが取られる。restore_element は Object が無くなった Element を、消した人または持ち主の個人 Element として戻す。戻らないのは Object の行と結び付きだけ。（本番の制約 elements_object_id_fkey = ON DELETE CASCADE（pg_constraint で確認）。supabase/migrations/20261025200000_element_audit_and_restore.sql:92-94（BEFORE DELETE トリガ）、:108-121（v_home が false のとき object_id を null、owner_id を本人にして戻す））
- 誤: 計画のカードは既存の isPlan 表示（ApprovalDecisionCard.tsx:65）。display は covers の各行を並べる
  - 正: チャットのカードは AgentAction を自前で組み、tool を常に '' にするので isPlan は立たない。display は approval.calls と 1 対 1 で作られるため、呼び出しが propose_plan の 1 件なら行も 1 つ。isPlan の文言も Element の計画実行用（却下で計画が終わる）で、チャットの設計（却下で直す）と合わない。（web/src/AIP/ai/CopilotMessages.tsx:176-184（tool: ''、display: approval.calls.map(...)）、web/src/Function/shared/ApprovalDecisionCard.tsx:60-65, 104-108, 173）
- 誤: 下書きを書く間隔（draftDue）で run の status を読み、cancelled ならストリームを切る
  - 正: draftDue の判定に届くのは text_delta のイベントだけ。content_block_stop は server_tool_use の記録をして continue、それ以外のイベントも continue で飛ばす。思考中・道具の引数の出力中・サーバー道具の実行中は一度も通らない。（supabase/functions/run-agent/index.ts:7224-7238（if (e.type !== "content_block_delta" || e.delta?.type !== "text_delta" …) continue; の後ろに draftDue））
- 誤: transcript.approvedPlan / transcript.planMode / transcript.sessionMode に置く（G5・G10）
  - 正: チャットの saveTranscript は transcript を毎回作り直し、残すのは messages / turns / nudges / revisions / carried()（context、messageStartCost、container）/ pending だけ。承認で止まるときも keep に渡した carried() しか残らない。carried() に足さない項目は次の保存で消える。（supabase/functions/run-agent/index.ts:6905-6914、_shared/copilotAnchor.ts:49-51）
- 誤: first_destination の規則は、チャットで初めて書く宛先のたびに止まる
  - 正: この規則が見るのは criticalClassOf(command) === "send" のコマンドだけ。send は auto / ask モードでは元から必ず聞くので、チャットで新しく止まるのは free モードのときだけ。（supabase/functions/_shared/breakers.ts:177-187、_shared/approvalPolicy.ts:119（m.critical → ask））
- 誤: G12: 通した理由が全委任・記憶したルール・実績のいずれかなら ask に上げる（reuses に liftOf）。本番の mcp 連携 2 件が全委任
  - 正: liftOf が "delegation" を返すのは manifest コマンドで permission が ask のときだけ。manifest の無い道具（typed MCP）は approvalVerdict の最後の行で全委任により allow になるが liftOf は null。記憶したルールの allow も liftOf では拾えない。liftOf を鍵にすると、挙げた本番の例がそのまま漏れる。（supabase/functions/_shared/approvalPolicy.ts:204-211（liftOf）、:113-128（approvalVerdict。:128 が manifest なしの全委任））
- 誤: system プロンプトの文言や tools を変えると保存済み会話の prefix が変わる。文言の変更は新しい会話から効かせるか、既存の会話には role:"system" で足す（G1・G2・G5・G12 のリスク）
  - 正: チャットの system は今も毎メッセージ変わっている（2 つ目のブロックが画面の文脈・口調・記憶で、キャッシュなし）。tools も slice ごとに Space の連携から組み直す。プロンプトの版を会話に固定する仕組みは無く、定数を変えれば全会話に同時に効く。これらの port が新しく持ち込むリスクではなく、既にある状態。効く対策は別（missing の H）。（supabase/functions/_shared/copilotTurn.ts:281-288（system の 2 ブロック目）、run-agent/index.ts:7176-7183（thinking も betas も無い呼び出し）。資料: shared/model-migration.md「Migrating to Claude Sonnet 5.5」Breaking change 3（system・tools・それ以前の messages が同一であることの検査））
- 誤: G7: このターンで成功した書き込みの道具が 0 件かどうかを toolEvents で数える
  - 正: toolEvents は chat() の呼び出し（slice）ごとに空の配列から始まる。継続の slice や承認後の再開では、それ以前の書き込みが入っていない。（supabase/functions/run-agent/index.ts:6800（const toolEvents: PanelToolEvent[] = []）、:7340-7342（yield で次の slice へ））
- 誤: 対応表: acceptEdits ≒ auto のうち「Clayware 内の戻せる書き込みは聞かない」部分（G1 + G2 で成立）
  - 正: G1 の destructiveOf は戻せる削除（deleteElement / bulkDeleteElements / deleteSubelement）も approve にするので、G1 + G2 では聞かれる。聞かなくなるのは G3 の allow を入れた場合だけ。設計の中で食い違っている。（設計 G1 の 1)（effect が delete → class "delete"、approveDestructive かつ非 null → approve）と G10 の対応表）
- 誤: 対象は clayware-mcp/tools.ts:27-31 の OVERWRITES と DELETES。テストは web/tests/harnessDefinition.test.ts
  - 正: clayware-mcp/tools.ts:27-31 にあるのは OVERWRITES だけ。DELETES は _shared/catalog.ts:41。web/tests/harnessDefinition.test.ts は存在しない（定義のテストは definition.test.ts、claimFlowDefinition.test.ts、definitionMachine.test.ts など）。（supabase/functions/clayware-mcp/tools.ts:27-31、_shared/catalog.ts:41、ls web/tests）
- 誤: 実際に起きている破壊的な操作（カタログの削除）はチャットの門の外。チャットで deleteSustainment 1 回・bulkUpdateElements 2 回がカードなしで実行
  - 正: チャットの数字はほぼ合っている（deleteSustainment 1、会話を消した copilot run で bulkUpdateElements 4 回うち成功 2）。ただし本番の破壊的な呼び出しの大半は MCP（external 入口）の mode='measure' の run: 23 run で deleteElement 32、deleteObject 13、deleteSubelement 3、bulkDeleteElements 1、bulkUpdateElements 8。設計が「変えない」とした入口のほうが主。（本番 SQL（run_events の kind='tool_call' を agent_runs に結合し mode / ai_session_id / element_id / measurement_opened で集計）。external の方針: _shared/catalog.ts:187-197）

## レビューが足した、設計に無かったもの

- **A. 承認待ちの間に打った発言を「却下 + 指示」として扱う（Claude Code の「No, and tell Claude what to do differently」、Managed Agents の deny_message）** — 今は拒否される（web/src/AIP/ai/useClaywareCopilot.ts:444-445、run-agent/dispatch.ts:103）。G1 で削除のたびにカードが出ると、人は入力欄に「やっぱり 3 件だけにして」と打つ。却下 + note の道は既にあり、理由は tool_result でモデルに届く（run-agent/decision.ts:162-170）。画面の数行で、承認の体験が会話として成立する。
  - 案: useClaywareCopilot.send で run.status === 'awaiting_approval' のとき、開いているカードに decideApproval(approval, false, {note: 発言}) を送る。会話には人の発言として残す。肯定の言葉（はい / OK）を承認にはしない（承認はハッシュに結び付いたカードのクリックだけ）。placeholder で明示。G1 と同時に出す（P0、S）。検証: copilotArrival.test.ts の状態遷移、本番の agent_actions（status='rejected'、decision_note 非 null）。
- **B. external（clayware-mcp）入口の破壊的操作の門と、復元の道具** — 本番の削除はここで起きている（mode='measure' の 23 run で deleteObject 13、deleteElement 32 など）。この入口は「クライアントが確認する」前提（_shared/catalog.ts:187-197）で、サーバー側は destructiveHint の注釈だけ（clayware-mcp/tools.ts:62）。相手のクライアントが自動承認の設定なら何も挟まらない。Claude の permission rule の deny / ask に当たるものがこの入口に無い。
  - 案: 1) G2 の listDeletedElements / restoreElements を external にも出す（CATALOG に入れれば出る）。2) 戻せない削除（destructiveOf の restore が "none" / "elements"）は、external では agent_actions を使った二段にする: 呼び出しの入力ハッシュ（canonicalCalls）で、本人が承認済みで未消費の agent_actions を探す。無ければ pending の行と Inbox の通知を作り、「Clayware の Inbox で承認してからもう一度呼んでください」を is_error で返す。あれば executed にして実行。run のループが無くても、ハッシュ結び付きの承認がそのまま使える。期限は copilotApprovalExpiresAt。migration 不要（element_id は nullable）。検証: 純関数（ハッシュの一致・消費は一度だけ）のテスト、本番の agent_actions。P1、M。
- **C. チャットの「後に効き続ける書き込み」の確認（予定・ハーネス・定義・記憶）** — scheduleWork は時刻が来るたびに AI を本人の権限で動かす予定を作り、updateHarness / createHarness / writeInitiativeDefinition は次の実行が従う指示を書き換え、remember は以後の会話に入る記憶を足す。チャットはどれもカードなしで実行する（本番: scheduleWork 3、updateAutomation 3、updateHarness 1）。Element 入口は strategy / harness を承認に回している（catalog.ts:181-186）のに、panel は全部 allow（:161-164）。外から読んだ内容に従ってこれらが書かれると、一度の注入が残り続ける。Claude 側の「永続する設定や常設のルールの変更は確認する」に当たるものが無い。
  - 案: G1 の destructiveOf に class "standing" を足す。常に聞くと「毎朝やって」と頼んだ人に二度手間なので、G12 の untrustedSince が立っているターンだけ approve にする（立っていなければ今のまま）。scheduleWork だけは、作った直後のカード（CreatedEntityCard）に「次に動く日時・使う連携・Disable」を出し、AI なしで止められるようにする。検証: destructiveOf の表、本番の agent_actions（tool が scheduleWork / updateHarness の行）。P1、S（G1・G12 の上に乗る）。
- **D. 削除の道具が「消えた件数」を確かめない** — deleteElement / deleteSubelement / deleteObject / bulkDeleteElements は .delete() の error だけを見て deleted:true を返す（_shared/boardTools.ts:1072-1074, 1211-1213, 1274-1276, 1395-1397）。RLS で対象外なら 0 行でエラーにならない。「やったと言えるのは道具の結果で確かめられたものだけ」という決まりの土台（道具の結果）が嘘をつく。G1 の承認、G2 の undo、G7 のチェックのどれもこの上に立つ。
  - 案: .delete().eq(...).select("id") にして、返った行数を data.deleted に入れ、0 行なら ok:false（refused:true、「削除できませんでした（権限がないか、対象がありません）」）。bulk は要求した件数と消えた件数を両方返す。検証: 偽の db で 0 行のときに ok:false、既存の boardTools のテストに追加。P0、S。
- **E. Object の削除スナップショットと復元** — Object を消すと配下の Element は戻せるが、個人の Element としてばらばらに戻る。Object の行・Portfolio との結び付き・並びは戻らない。本番で deleteObject は 13 回。Element には仕組みがある（element_deletions / restore_element）のに、被害の大きいほうに無い。
  - 案: migration（to_regclass('public.objects') ガード）: object_deletions（object の行と、strategy との結び付きなどの jsonb スナップショット、deleted_by、deleted_at）、objects の BEFORE DELETE トリガ、restore_object(p_deletion) — Object を同じ id で戻し、同じ deleted_at・deleted_by の element_deletions を親 → 子の順に restore_element で戻す（Object が戻っていれば元の場所に入る: restore_element の v_home）。hooks と G2 のカードは deleteObject にも同じ「Undo」を出す。これで deleteObject の restore は "full" になり、承認カードの critical を外せる。検証: migration の文面テスト、本番の object_deletions。P2、M。
- **F. Element 実行の承認に期限も再通知も無い** — 本番の唯一の承認待ち（Element 実行、tool='offer_discount'）は 2026-11-05 から 4 週間 pending のまま。期限を持つのはチャットの承認だけ（_shared/copilotAnchor.ts:60）。Managed Agents なら requires_action で止まったセッションとして一覧に出続ける。Clayware では通知が一度出るだけで、放置が見えない。「判断だけを人に」の出口が詰まっても誰も気づかない。
  - 案: automations の tick（pg_cron は動いている。本番の cron.job は 3 件、直近の実行あり）に 1 手順: pending で created_at が 3 日以上前、かつ最後の通知から 3 日以上の agent_actions について、notifications に kind 'approval_requested' をもう一度入れる（agent_action_id で重複を防ぐ）。Inbox の承認の行に待っている日数を出す。期限で自動却下にはしない（Element の仕事は人の判断を待つのが正しい）。検証: tick の対象を選ぶ純関数のテスト、本番の notifications。P1、S。
- **G. 使われていない部品: agentRunEvents（実行の step と承認を一本の時系列にする）** — web/src/Function/audit/auditModel.ts:1043 にあり、テストもある（web/tests/auditModel.test.ts:243）が、web/src のどこからも呼ばれていない。decision_source の policy / track-record / plan を言い分ける文言まで入っている。G8 が作ろうとしている「何が聞かれずに走ったか」の表示は、これを画面につなぐだけで大半が出る。
  - 案: G8 の corrected_design のとおり。hooks に agent_run_steps と agent_actions を読む関数を足し、AgentRunPanel.tsx とチャットの道具カードの詳細から開く。unwired-lint の対象から外れる。
- **H. 履歴の編集検査への備え（thinking.block_binding）— このドメインの port の前提** — G1・G2・G5・G12 はどれも tools かシステムプロンプトを変える。Sonnet 5.5 は system・tools・それ以前の messages が同一かを検査し、2026-08-31 以降に作られたアカウントでは編集後に thinking ブロックを返すと 400 になる。Clayware は今も毎メッセージ system を変え（copilotTurn.ts:287）、連携を足すと tools も変わる。今のアカウントで 400 が出ていないのは検査が強制されていないからで、新しい組織の鍵に替えた日に全会話が壊れる。
  - 案: チャットの呼び出し（run-agent/index.ts:7176-7183）を beta 付きにして、betas: ["thinking-binding-controls-2026-08-01"]、thinking: {type:"adaptive", block_binding:{prefix_mismatch_behavior:"drop_block"}} を送る（資料: shared/preserved-thinking-migration.md:127、shared/model-migration.md の Sonnet 5.5 Breaking change 3。block_binding は adaptive でだけ使える）。SDK 0.110.0 の beta.messages.stream での渡し方は要確認。あわせて 2 つ目の system ブロック（文脈・口調・記憶）を messages 側へ移すのは別ドメイン（キャッシュ）の仕事だが、入れば drop も減る。infra は anthropic-hosted。検証: 鍵なしでは deno check まで。本番では応答の input_transformations（drop の件数）を run_events の usage の payload に数だけ残して見る。P1、S。
- **I. 承認カードに出す Clayware 内の対象が UUID のまま** — カタログの呼び出しの display は fallbackFields(c.input)（_shared/integrationTools.ts:317）で、引数をそのまま並べる。deleteElement なら id の UUID が 1 行出るだけ。Element 実行の承認（Portfolio / ハーネスの書き込み）は今もこの表示で、人は何を承認するのか分からない。設計の catalogImpact は panel の削除だけを対象にしているが、同じ問題が既にある入口に残る。
  - 案: catalogImpact.ts を入口に依らない形（catalogDisplayFor(db, call)）にして、Element 実行の approvalDisplayFor（run-agent/index.ts:1531-1539）からも使う。対象の名前・種類・変わる項目（updateInitiative なら変わる欄の名前）を fields に出す。検証: 偽の db で名前が出ること、読めないときは id にフォールバックすること。P1、S（G1 の catalogImpact と同じ作業）。

## この群が対象外にしたもの

- 自動モードの分類器（書き込みを依頼に照らして安いモデルで判定し、allow を出す）と Managed Agents の permission_policy: auto — permission_policy は Managed Agents のセッションがサーバーで動かす道具にだけ効き、Clay の自前ループ（Messages API + 自前の道具）には使えない。自前で作ると書き込みごとにモデル呼び出しが増え、資料自身が「auto は人の確認点ではない」としている。Clayware は決定的な床（critical は必ず聞く、ルール、実績 B7）で同じ役を持つので、モデルの判定で ask を外す道は作らない。締める方向だけなら G12 の決定的な印で足りる。無人の実行が実際に流れ始めたら「ask に上げるだけの判定」として見直す。
- bypassPermissions / dontAsk を新しいモードとして足す — free が既にその位置にあり、聞かずに走ったものはポリシー承認として必ず記録される。記録を残さないモードは「操作の履歴」「実行する内容に結び付いた承認」に反する。
- hooks のうち、シェルコマンド・HTTP・プロンプト / エージェント型の hook、入力を書き換える hook、PreCompact — シェルは実行環境（サンドボックス）が要る。HTTP は任意の送信先へ中身を出す道になり、送信先の制限に反する。モデルで評価する hook は呼び出しごとの費用と遅れが増え、決定的でない。入力の書き換えは入力ハッシュの結び付きを崩す（人が直す G9 だけにする）。PreCompact は圧縮をサーバー側の context editing に任せているので対象がない。hook の出来事は既存の仕組みに対応済み: PreToolUse = 承認の合成 + breaker + schema 検査、PostToolUse = verify の読み戻し / 補償の記録 / 呼び出し記録、Stop = replyCheck と finish の検査、UserPromptSubmit = 記憶と文脈の読み込み、Notification = notifications と Inbox、SubagentStop = advanceFrom と verdict、ConfigChange = モード変更の履歴。
- 個人の設定で Space の決まりを緩める（ユーザー単位の allow ルール） — 決まりは Space の owner が持ち、見られる範囲と権限はチームで共有する。個人ができるのは厳しくする方向だけ（G10）。
- 連携を Anthropic の MCP connector（mcp_servers パラメータ）に載せ替える — 道具の呼び出しがモデル呼び出しの中で実行され、ループの実行の継ぎ目を通らない。入力ハッシュに結び付いた承認、deny の再確認、breaker、呼び出し記録、verify の読み戻しがどれも掛けられない。読み取り専用の公開サーバーに限るなら別の領域で検討できるが、書き込める連携には使わない。
- OpenTelemetry の出力と Console の session viewer — OTLP を受けるバックエンドが要る（新しい設備）。session viewer は Managed Agents のセッション専用。アプリ内では run_events と steps を既存の画面で開く（G8）。owner が受け口を持った時点で、API 側のトレース送信は管理画面の設定だけで足せる。
- 会話全体の巻き戻し（checkpoint で DB の状態を戻す）と OS レベルのサンドボックス — 共有データをある時点へ一括で戻すと他の人の変更も消える。戻すのは対象ごと（Element の復元、ファイルの版、連携の undo 宣言）にする。サンドボックスは重い設備で、計算は Anthropic 側の code execution（外へ出られない）に任せている。
- チャットでの連携書き込みの補償パス（失敗・却下のあと自動で巻き戻しを出す） — 本番に undo を宣言した manifest コマンドが無く、write_compensations は 0 行。先に G1・G2・G4 で実際の書き込みと記録が流れるようにする。宣言が出てきたら、既存の compensation の pending カードをチャットの停止・却下後に出すだけで足りる。
- 承認を却下したときの理由を tool_result から外に出す変更 — Managed Agents の deny_message も却下された tool result として渡す設計で、今の形（decision.ts:167-170）はそれと同じ。直すのは承認時の一言が届かない点だけ（G9）。
