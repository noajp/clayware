# 会話のモデル呼び出しとコンテキスト（chat-call）

[計画の概要](../2026-12-clay-agentic-port.md)に戻る。各項目は「レビューで直した設計」が正。元の設計は経緯と細部のために残す。

## 現状（設計時の調査）

- チャットのモデル呼び出しは非 beta のストリームで、model / max_tokens:16000 / system / tools / messages / container だけを送る。effort・thinking・betas・context_management・会話履歴のキャッシュ指定は無い。
  - 根拠: supabase/functions/run-agent/index.ts:7174-7183（modelClient.messages.stream）。Element 実行側は 同:4243-4268 で effort:'medium' と clear_tool_uses を送る。
- system は 2 ブロックで、2 つ目（キャッシュ無し）は画面の文脈・日付・話し方・記憶から毎スライス作り直す。記憶は発言文で検索するので発言ごとに変わり、承認の続き・continuation のスライスでは発言文が空になるため、同じ 1 ターンの途中でも中身が変わる。
  - 根拠: supabase/functions/_shared/copilotTurn.ts:281-288, 206-215。supabase/functions/run-agent/index.ts:558（said は message が無ければ空）, 6817-6821（毎スライス loadMemoryContext）, 6826-6834。
- キャッシュ対象の system 1 ブロック目にも会話中に変わる内容が入っている。連携ごとの道具数・委任・前回テスト失敗の文言と、連携の道具の索引。認証拒否が起きるとターンの途中で last_test を書き換えるので、次のスライスで system が変わる。
  - 根拠: supabase/functions/_shared/copilotTurn.ts:280-286, 355-359。supabase/functions/_shared/integrationTools.ts:808-822, 824-833。
- tools はスライスごとに今の状態から組み直す。Element 実行は最初のスライスで道具を transcript.tools に凍結して同じ接頭辞を送り続けるが、チャットはこの仕組みを使っていない。
  - 根拠: supabase/functions/_shared/copilotTurn.ts:268-279。supabase/functions/run-agent/index.ts:278（Transcript.tools）, 1328-1330, 1492（Element 実行の凍結）, 6826（チャットは毎回 buildCopilotTurn）。
- 保存する transcript は画像を置き換え文に差し替え、NUL を消す。同じスライスの中では画像つきで送り、次のスライス・次の発言では置き換え文で送るので、送信済みの履歴を書き換えている。PDF は base64 のまま jsonb に残り（1 件 最大約 14MB）、毎回送り直す。
  - 根拠: supabase/functions/run-agent/index.ts:6906-6915（stripToolResultImages と \u0000 の除去）。supabase/functions/_shared/toolResultImages.ts:81-100。supabase/functions/_shared/attachments.ts:15, 36-39。本番: 画像を外した chat run 2 件、document を持つ run 3 件（agent_runs.transcript）。
- 編集・やり直しは run を退役させ、新しい run を画面の文字だけから種まきする。道具の結果・thinking・キャッシュはすべて失う。
  - 根拠: web/src/AIP/ai/useClaywareCopilot.ts:396-417（cutBack）。supabase/functions/run-agent/index.ts:7009-7013。supabase/functions/_shared/copilotSession.ts:209-224。
- 本番の実測では、固定の接頭辞（tools と system）が約 21,000 トークンあり、会話の本体は毎回ほぼ定価で読み直している。記録上の入力単価は 100 万トークンあたり約 0.71 ドル。
  - 根拠: run_events kind='usage'（chat、2026-11-30〜12-03）: 184 呼び出し / 44 run、1 呼び出しの入力 最小 21,011・中央 26,202・平均 34,728・最大 176,881、出力 平均 558・最大 10,310。chat run 合計 入力 10,545,781・出力 157,141・費用 11.71 ドル。会話側にキャッシュ指定が無いのは supabase/functions/run-agent/index.ts:7181。
- 呼び出しの間隔はほぼ 5 分以内なので、キャッシュの TTL は 5 分で足りる。1 時間 TTL が効く場面は今は少ない。
  - 根拠: 同じ Space の連続するモデル呼び出し 181 組のうち 5 分未満 168、5〜60 分 9、1 時間超 4（run_events.at）。同じ会話の次の発言までの間隔 30 件のうち 5 分未満 19、5〜60 分 8、1 時間超 3（agent_run_steps type='message'）。TTL の選び方は (Claude API スキルの資料) shared/prompt-caching.md:146-154。
- preserved thinking の検査は、このアカウントでは今は強制されていないとみられる。ただし履歴の書き換えは実在するので、強制される条件（2026-08-31 以降に作ったアカウント、Fable 5.2 系）になると 400 になる。
  - 根拠: chat の transcript 61 件のうち 56 件が thinking ブロックを持ち、次の発言が 30 件あるのに、'bound to a different conversation' や signature のエラーは 0 件（agent_run_steps / agent_runs.error）。強制の条件は (Claude API スキルの資料) shared/model-migration.md:2171。
- code execution のコンテナ引き継ぎは作ってあるが、本番で一度も働いていない。非 beta の MessageStream は message_delta の container を最終メッセージに写さないので、final.container が常に空になる。
  - 根拠: supabase/functions/run-agent/index.ts:6774, 7182, 7252-7253。SDK 0.110.0 の lib/MessageStream.js:448-468 は container を写さず、lib/BetaMessageStream.js:463 は写す（~/Library/Caches/deno/npm/registry.npmjs.org/@anthropic-ai/sdk/0.110.0）。本番: コード実行のステップを持つ chat run 7 件のうち transcript に container があるもの 0 件。
- スライスの締め切りでストリームを打ち切るとエラー扱いで run が止まり、返事が残らない。ループは呼び出しの前にしか締め切りを見ない。チャットの continuation は本番で一度も起きていない。
  - 根拠: supabase/functions/run-agent/index.ts:7183（AbortSignal.timeout(deadline - now)）, 643-646 と 715（pauseOnError）。supabase/functions/_shared/agentLoop.ts:283。本番: chat run 2 件が 'Request was aborted.' で paused、continuation_count が 0 より大きい chat run は 0 件。
- 1 発言 24 ターンの上限は効いていない。上限をスライスごとに今のターン数から数え直すうえ、1 スライスは 14 ターンで区切るので届かない。チャットの continuation には回数の上限も無く、止めるのは 1 発言 5 ドルの費用上限だけ。
  - 根拠: supabase/functions/run-agent/index.ts:6719, 6770, 7291（maxTotalTurns: state.turns + CHAT_TURNS_PER_MESSAGE）, 238（MAX_TURNS_PER_SLICE=14）, 6917-6927（上限の検査なし。Element 実行は 3062 で検査）。
- 料金表と費用の計算が文書の価格と合っていない。Sonnet 5.5 のキャッシュ読み出しを 2 倍で数え、キャッシュ書き込みは TTL を区別せず 1.25 倍、Haiku 5.5 の 10 万トークン超の料金が無く、usage.iterations（要約・フォールバックの呼び出し分）を数えない。チャットはモデルを定数で決め打ちして課金する。
  - 根拠: supabase/functions/_shared/aiPricing.ts:6-8, 44-52。supabase/functions/run-agent/index.ts:7071-7081。価格は (Claude API スキルの資料) shared/model-migration.md:2103（Sonnet 5.5: 入力 2・出力 10・読み出し 0.10・5 分書き込み 2.50・1 時間書き込み 4）, 2256（Haiku 5.5 の 2 段階）。
- 道具の合間の経過メモが画面に出ない。Sonnet 5.5 は道具の合間の文章を thinking ブロックで返し、既定では中身が空になる。チャットは text_delta しか拾わず、進行中の表示は thought ステップを読まない。effort も未指定で、既定の high で動いている。
  - 根拠: supabase/functions/run-agent/index.ts:7239。web/src/AIP/ai/copilotSteps.ts:109-156。(Claude API スキルの資料) shared/model-migration.md:2191（経過メモ）, 2203-2207（既定 high、道具を使う仕事は medium が出発点）。

## 作ったのに使われていないもの

- **code execution のコンテナ引き継ぎ（transcript.container）** — 非 beta の MessageStream（SDK 0.110.0 lib/MessageStream.js:448-468）が message_delta の container を最終メッセージに写さないため、final.container が常に空。
  - 根拠: supabase/functions/run-agent/index.ts:6774, 7182, 7252-7253。本番でコード実行した chat run 7 件すべてで container が保存されていない。
  - 直し方: ストリームのイベントで message_delta の delta.container.id を直接拾う。beta のストリームに替えれば final.container でも取れる（ports の chat-container-capture）。
- **道具の凍結（Transcript.tools）** — Element 実行だけが書き、チャットは毎スライス buildCopilotTurn で組み直す（同:6826）。
  - 根拠: supabase/functions/run-agent/index.ts:278, 1328-1330, 1492。
  - 直し方: チャットも最初の呼び出しで送った tools と system を transcript に置き、以後はそれを送る。新しく増えた道具は defer_loading で末尾に足す（chat-prefix-freeze）。
- **始めたモデルを守る仕組み（agent_runs.model と resolveAgentConfig の startedOn）** — チャットは resolveAgentConfig を呼ばず、DEFAULT_AGENT_MODEL を呼び出しと課金の両方に直書きしている（index.ts:7175, 7075）。
  - 根拠: supabase/functions/run-agent/agentConfig.ts:78, 105。supabase/functions/run-agent/index.ts:917, 4827。web/src/AIP/ai/agentData.ts:366（chat run は model を入れない）。
  - 直し方: chat() でも resolveAgentConfig(null, weight, run.model) を使い、会話ごとにモデルを固定して、そのモデルの価格で数える（chat-model-choice）。
- **チャットの continuation（スライスをまたいで続ける道）** — 残り時間が少なくても次の呼び出しを始めてしまい、締め切りで打ち切られるとエラーの道（pauseOnError）に入る。yield に行くのはターン数 14 か、呼び出し前に締め切りを過ぎていた時だけ。
  - 根拠: supabase/functions/run-agent/index.ts:6917-6927, 7347-7350。本番で continuation_count が 0 より大きい chat run は 0 件、'Request was aborted.' で止まった run が 2 件。
  - 直し方: 残り時間が足りなければ呼び出す前に yield し、締め切りでの打ち切りは yield として続きに回す（chat-slice-deadline）。
- **1 発言あたりのターン上限（CHAT_TURNS_PER_MESSAGE=24）と continuation の回数上限** — 上限をスライスごとに state.turns から数え直すので、14 ターンで区切るスライスの中では届かない。MAX_CONTINUATIONS の検査は execute にしか無い。
  - 根拠: supabase/functions/run-agent/index.ts:6719, 7291, 238, 3062。本番で上限に達した会話は 0 件。
  - 直し方: messageStartCost と同じ形で、発言が始まった時のターン数を transcript に持ち、上限をそこから数える。チャットの continuation にも回数の上限を掛ける（chat-slice-deadline に含める）。
- **run_events の usage 記録** — キャッシュの読み出し・書き込み・未キャッシュを 1 つの input に足してしまうので、キャッシュが効いているかを記録から確かめられない。
  - 根拠: supabase/functions/run-agent/index.ts:7081（payload は input / output / cost_usd だけ）。
  - 直し方: payload に uncached / cache_read / cache_write_5m / cache_write_1h / model / stop_reason を分けて残す。列は増やさない（pricing-usage-ledger）。
- **thought ステップ（経過の記録）** — チャットは経過を書く道具も、経過メモを受け取る設定も持たない。
  - 根拠: supabase/functions/run-agent/index.ts:2259（Element 実行の log_progress が書く）。web/src/AIP/ai/copilotSteps.ts:109-156（チャットの進行中表示は読まない）。
  - 直し方: thinking.display:'updates' で届く経過メモを thought ステップに書き、liveTurnFromSteps が最新の 1 行を返す（chat-progress-notes）。
- **1 発言あたりの費用上限と月次予算（chatBudget.ts / budget.ts）** — 上限の判定は正しいが、元になる費用が実際とずれている（Sonnet の読み出しを 2 倍、要約やフォールバックの呼び出しは 0）。打ち切られた呼び出しの入力も数えない。
  - 根拠: supabase/functions/run-agent/chatBudget.ts:34-40。supabase/functions/_shared/aiPricing.ts:6, 48。
  - 直し方: 料金表と costAt を文書の価格に合わせ、打ち切り時も message_start の usage を記録する（pricing-usage-ledger と chat-slice-deadline）。
- **保存した会話メッセージの拡張欄（PanelMessage は任意のキーを持てる）** — ターンの費用と文脈の大きさを画面に渡す先として使われていない。agent_runs には累計しか無い。
  - 根拠: supabase/functions/_shared/copilotSession.ts:114-134, 180-196。
  - 直し方: resumedAssistantMessage に usage:{contextTokens, costUsd, compacted} を足し、パネルはそこから文脈の残りを出す。migration は要らない（chat-context-meter）。

## 項目

<a id="chat-request-v2"></a>
### chat-request-v2

- **Claude の機能**: 会話履歴の prompt caching（トップレベルの自動 cache_control と、前回の末尾への明示の読み出し点）、effort の固定、beta ストリーム、400 のときの段階的な戻し
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

chat.ts:532 の open() を modelClient.beta.messages.stream に替える。純関数 _shared/chatRequest.ts:buildChatRequest(state, opts) が要求を組む: system=[{text, cache_control:{type:'ephemeral'}}]、トップレベル cache_control:{type:'ephemeral'}、前回の呼び出しの末尾への明示の読み出し点（user の文字列 content は全メッセージを text ブロック 1 つに正規化した写しで送る）、thinking:{type:'adaptive'}、output_config:{effort:'medium'}（定数 CHAT_EFFORT。下げる前に、エラーのステップ率と 1 発言あたりの道具の失敗率を前後 1 週間で比べる）、diagnostics:{previous_message_id}、betas=[...transcript.call.requiredBetas]。400 の扱いは純関数 classifyChatError(text) にまとめる: (1) thinking binding → chat-thinking-binding の回復、(2) /container/i → 今の再作成、(3) 欄名・beta 名を名指しした 400 → その機能だけ外して 1 回だけ再試行し、外した名前を transcript.call.disabled[] に残す、(4) それ以外 → 今と同じエラー。検証は単価ではなく、usage の内訳の比率で見る: 同じ発言の 2 回目以降の呼び出しで cache_read/(input+cache_read+cache_write) ≥ 0.8、cache_write が前回の出力＋新しい入力の程度に収まること。web/tests: buildChatRequest の印の数 ≤4、正規化が冪等であること、classifyChatError の分岐。

#### レビューの指摘

- 引用行が古い: worktree は 2026-12-04 18:35 に origin/main (5e6697e2) へ早送りされ、チャットの呼び出しは run-agent/index.ts:7170-7195 ではなく run-agent/clay/drivers/chat.ts:532-542（container 再試行 :544-552、text_delta :598、final.container :611）にある。中身は同じ。
- 効果の目標『0.71 ドル/M から 0.3 ドル/M 以下へ』は前提の数字が合わない。設計自身の合計（入力 10,545,781 / 出力 157,141 / 11.71 ドル）からは出力分 1.57 ドルを引いて入力 ≈0.96 ドル/M（全込み ≈1.11 ドル/M）になる。さらに同時に pricing-usage-ledger で cacheRead を 0.2→0.1 に直すので、記録上の単価は料金表の修正だけでも下がる。単価では効果を測れない。
- 400 なら何でも 1 段下げてその会話に固定するのは広すぎる。preserved thinking の 400（'bound to a different conversation'）や添付の不正も L1/L0 に落ち、その会話は以後ずっと拡張なしで動く。見分けは文言で。thinking binding の判定を先に、次に断られた欄名・beta 名（diagnostics / display / cache_control など）を見て、その機能だけを外す。
- withReadPoint の注意: 人の発言は state.messages に文字列 content で入る（chat.ts:392 の userContent）。印を付けるには text ブロックにする必要がある。送る写しでは、印の有無に関係なく全メッセージを毎回同じ形（文字列 → 1 つの text ブロック）に正規化しないと、前回送った形とずれる。
- effort を既定の high から medium に下げると答えの質が変わるのに、検証は費用だけ。文書の出発点は『multistep tool use は medium、chat は low』(model-migration.md:2205)。質の指標が無い。
- diagnostics がストリームのどのイベントで届くかと、ストリームで使えるかは文書に無く要確認。cost-optimization.md:113 によれば cache-diagnosis ヘッダは今は不要で、diagnostics オブジェクトを送ることが opt-in になる（送っても害は無い）。

#### 元の設計

1) 呼び出しを modelClient.beta.messages.stream に替える。2) 純関数 chatRequestParams(level, 入力) が 3 段階の形を作る。L2 は全部入り、L1 は GA の指定だけ、L0 は今と同じ形。3) withReadPoint(messages) が送信用の写しを作り、最後の assistant メッセージの 1 つ前（前回の呼び出しの末尾）の最後のブロックに cache_control を付ける。Web 検索やコード実行で 1 ターンに 20 ブロックを超えても前回のキャッシュに当たる。保存する transcript には印を付けない。4) tools 側の印は外す（system の印が tools も覆う）。印は system・前回末尾・自動の 3 つで、上限 4 に収まる。5) TTL は 5 分。本番の間隔（93% が 5 分未満）による。定数 CHAT_CACHE_TTL にして、書き込んだトークンの 6 割超が 5〜60 分あとに読まれるようになったら 1h に替える。そのときは system の印も 1h にする（長い TTL が先という決まり）。6) effort は 'medium' に固定する（Element 実行と同じ。途中で変えるとキャッシュが切れるので経路ごとに固定）。7) 400 の戻し: 最初のイベントを待つ所（今のコンテナ期限切れの再試行と同じ場所）で status 400 を受けたら、container の文言なら今の道、それ以外は 1 段下げて 1 回だけ再試行する。下げた段は transcript.call.level に残し、その会話では以後その段で送る。status ステップ『拡張した呼び出しが断られたため、基本の呼び出しで続けます』に API の文言を 500 字まで書き、run_events に failure（payload.phase:'request_downgrade'、from、to）を残す。8) 履歴に入ったブロックが必要とする beta 名は transcript.call.requiredBetas に足し続け、L0 でも送る（compaction ブロックや clear_at を持つ履歴は、ヘッダが無いと断られるため）。9) 応答の id を transcript.call.lastMessageId に残し、次の呼び出しで diagnostics.previous_message_id に渡す。返ってきた cache_miss_reason を usage イベントに書く。prefix-freeze より前に出しても、1 発言の中の道具ループ（呼び出しの大半）には効く。

- **流用する資産**: runLoop の callModel の継ぎ目と、コンテナ期限切れの再試行の骨組み（run-agent/index.ts:7170-7195）。addStep と recordRunEvent。toolParamsFor。transcript の保存（saveTranscript）。
- **変えるファイル**: `supabase/functions/run-agent/index.ts`, `supabase/functions/_shared/chatRequest.ts`, `supabase/functions/_shared/copilotTurn.ts`, `web/tests/chatRequest.test.ts`
- **migration**: なし。agent_runs.transcript（jsonb）に call:{level, requiredBetas, lastMessageId} を足す。
- **API**: L2: client.beta.messages.stream({ model, max_tokens:16000, system:[{type:'text', text, cache_control:{type:'ephemeral'}}], tools, messages: withReadPoint(messages), cache_control:{type:'ephemeral'}, thinking:{type:'adaptive'}, output_config:{effort:'medium'}, diagnostics:{previous_message_id: 前回の id または null}, betas:[...requiredBetas, 'cache-diagnosis-2026-04-07'], container? })。L1: L2 から diagnostics と追加の beta を外す。L0: { model, max_tokens, system, tools, messages, container?, betas: requiredBetas } だけ。SDK 0.110.0 は beta の stream、トップレベル cache_control、ttl、diagnostics、role:'system' の型を持つ。diagnostics がストリームのどのイベントで届くかは要確認（最終メッセージに無ければ message_delta から読む）。Web 検索などが自動で入れる 5 分書き込みと TTL の順序の関係は要確認（5 分 TTL なら関係しない）。
- **リスク**: 自動キャッシュは末尾の差分を 1.25 倍で書くので、次に読まれない最後の呼び出し分は少し損になる（差分だけなので小さい）。effort を high から medium に下げると答えの深さが変わる。未知の beta 名や指定が断られる可能性は、段階的な戻しで受ける。400 の原因が拡張と無関係な場合（添付の不正など）は L0 でも失敗し、今と同じエラーになる。
- **検証**: web/tests: chatRequestParams の 3 段階の形、withReadPoint が入力を書き換えず正しい位置に印を付けること、印の数が 4 以下、400 を受けたときの段の下げ方と requiredBetas の維持。deno check supabase/functions/run-agent/index.ts。本番: run_events の usage で、同じ発言の 2 回目以降の呼び出しの cache_read が前回の入力合計にほぼ等しいこと、入力単価が 100 万あたり 0.71 ドルから 0.3 ドル以下へ下がること、request_downgrade の failure が 0 件であること。

<a id="chat-container-capture"></a>
### chat-container-capture

- **Claude の機能**: code execution のコンテナ再利用（container id の引き継ぎ）
- **波**: — ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: none ／ **判定**: sound
- **状態**: 済（#1217）。streamContainerId で message_start / message_delta から拾う。

#### レビューの補足（sound）

- 事実は合っている。SDK 0.110.0 の lib/MessageStream.js の message_delta 分岐は container を写さず、lib/BetaMessageStream.js:463 は写す。今の位置は chat.ts:611。
- 検証が deno check と本番の観察だけ。純関数があれば単体試験にできる。

#### 元の設計

ストリームのイベントループで message_delta の delta.container.id を拾って containerId に入れる（非 beta のままでも直る 1 か所の修正）。chat-request-v2 で beta ストリームに替えたあとは final.container でも取れるが、イベントからの取得を正にする。期限切れのコンテナを断られたときの作り直しは今のまま使う。

- **流用する資産**: Transcript.container と carried()（run-agent/index.ts:6905）、期限切れ時の再試行（同:7187-7195）、saveGeneratedFile と conversationFileIds。
- **変えるファイル**: `supabase/functions/run-agent/index.ts`
- **migration**: なし
- **API**: 応答: message_delta.delta.container.id。要求: container: <id>（今と同じ）。
- **リスク**: コンテナは 30 日残るので、別の発言のファイルが見えるようになる（狙いどおり）。期限切れの判定がエラー文言の一致（/container/i）に頼っている点は今のまま。
- **検証**: deno check。本番: コードを実行した chat run で transcript に container キーが入ること（今は 7 件中 0 件）、同じ会話の 2 回目のコード実行で前のファイルを読めていること（ステップの内容）。

<a id="pricing-usage-ledger"></a>
### pricing-usage-ledger

- **Claude の機能**: 料金表の修正と usage の内訳記録（キャッシュ書き込みの TTL 別、usage.iterations）
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 一部済（#1217）。Sonnet 5.5 の cacheRead=0.1。残り: 1 時間 TTL の書き込み 2 倍、Haiku 5.5 の 10 万トークン超の単価、usage.iterations の合算、会話の記憶取りの値付け。

#### レビューで直した設計

設計どおり aiPricing.ts を直す（cacheRead、TTL 別の書き込み、Haiku の 2 段、iterations があればその合計）。加えて costOf の呼び出し 3 か所（chat.ts:433, :439, captureMemories の recordUsage）を runModel 引数に替える。run_events の payload.usage_delta に uncached / cache_read / cache_write_5m / cache_write_1h / web_search_requests / model / stop_reason を足す。web/tests/aiPricing.test.ts: 各モデル、内訳あり・なし、iterations（fallback_message は entry.model の価格）。本番の検証は、usage_delta の内訳の和が input と一致することだけにする。

#### レビューの指摘

- 料金の事実は文書と合っている: Sonnet 5.5 は読み出し 0.10・5 分書き込み 2.50・1 時間書き込み 4（model-migration.md:2103）。Haiku 5.5 は 10 万トークン超で 0.5/2.5、読み出しは入力の 0.1 倍（同:2256）。aiPricing.ts:6-8 は cacheRead 0.2、:43-52 は書き込みを一律 1.25 倍で数えている。
- usage.iterations について文書にあるのは、フォールバックではトップレベルの usage が最後の試行だけを表すこと（model-migration.md:1443）。compaction のエントリの形は文書に無く要確認。
- チャットの中で起きる記憶の抽出（captureMemories, chat.ts:669 → model: DEFAULT_AGENT_MODEL）も決め打ちのモデルで課金している。料金表を直すなら、ここも run のモデルで数える対象に入れる。
- Console と突き合わせる検証は人が手で行うもので、API キーなしで自動化はできない。
- usage_delta.input の意味（3 つの和）を変えないのは正しい。

#### 元の設計

1) AGENT_MODELS を文書の価格に合わせる。Sonnet 5.5 の cacheRead を 0.1 に。Haiku 5.5 に 10 万トークン超の料金（入力 0.5・出力 2.5・読み出し 0.05）を足し、その呼び出しの入力合計で段を選ぶ。2) costAt: 書き込みは usage.cache_creation の ephemeral_5m を 1.25 倍、ephemeral_1h を 2 倍で数える（内訳が無ければ今の 1.25 倍）。3) usage.iterations があれば各エントリを足し合わせる（要約の呼び出し分。fallback_message はそのエントリの model の価格）。Web 検索の回数はトップレベルから。4) チャットの recordUsage は run のモデルで価格を引く。5) run_events の usage の payload に uncached / cache_read / cache_write_5m / cache_write_1h / output / model / context（入力合計）/ stop_reason を足す。agent_runs.input_tokens の意味（合計）は変えない。

- **流用する資産**: aiPricing.ts の costOf と costAt、recordRunEvent の usage、月次予算と 1 発言の上限（budget.ts、chatBudget.ts）はそのまま使う。
- **変えるファイル**: `supabase/functions/_shared/aiPricing.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/aiPricing.test.ts`
- **migration**: なし（payload は jsonb）
- **API**: 読む欄: usage.input_tokens, cache_read_input_tokens, cache_creation_input_tokens, cache_creation.ephemeral_5m_input_tokens, cache_creation.ephemeral_1h_input_tokens, iterations[].{type, model, input_tokens, output_tokens, cache_*}, server_tool_use.web_search_requests。Sonnet 5.5 が 20 万トークン超で割増になるかは文書に無く要確認。iterations とトップレベルの重なり方は要確認（iterations があればその合計を使う、で両方の場合に合う）。
- **リスク**: 記録される費用が下がるので、同じ予算で使える量が増える（実際の請求に近づく）。Haiku の長い入力は逆に高く数えるようになる。過去の run の費用は直らない。
- **検証**: web/tests: 各モデルの costAt（読み出し、5 分と 1 時間の書き込み、Haiku の 2 段、iterations の合算、内訳が無い古い usage）。本番: usage イベントの内訳の合計が input と一致すること、Anthropic Console の利用額と agent_runs.cost_usd の合計の差が縮むこと。

<a id="chat-slice-deadline"></a>
### chat-slice-deadline

- **Claude の機能**: ストリームと続き（continuation）の設計。110 秒のスライスの中でモデル呼び出しを安全に区切る
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 一部済（EVO-01 と同じ）。残り: 会話の 24 ターン上限が区切りごとに戻る問題（messageStartTurns）、会話の continuation の上限。

#### レビューで直した設計

_shared/agentLoop.ts の LoopLimits に callReserveMs を足し、runLoop は deadline - now < callReserveMs なら呼ぶ前に yield する。callModel が SliceTimeout を投げたら runLoop が yield として返す。chat・execute・conversation の 3 ドライバーとも、sliceSignal の打ち切りを SliceTimeout に包む。発言ごとの数は transcript に持つ: messageStartTurns と messageContinuations（発言の入口で 0 に戻し、yield のたびに +1、上限 MAX_CONTINUATIONS で limit）。2 回続けて打ち切られたときの指示は user 文字列ではなく {role:'system', content:'…'} にする（user 発言の直後なので置ける。spokenText に数えられない）。max_tokens の文言も同じ形に揃えるか、REVISION_MARK と同じ印を付けて spokenText の対象から外す。callReserveMs は本番の呼び出し時間の p95 から決める定数にする。web/tests: 時計を差し替えた runLoop、発言をまたいだ数え直し、spokenText がハーネスの文言を数えないこと。

#### レビューの指摘

- 同じ打ち切りのバグは Element 実行（clay/execute.ts:2153 sliceSignal → :3442, :3471）と Portfolio 会話（index.ts:891, :908）にもある。runLoop の LoopLimits で直すなら、全部のドライバーに callReserveMs を渡すべき。
- 『MAX_CONTINUATIONS を掛ける』は、そのままでは会話全体の上限になる。チャットは continuation_count を増やすだけで（chat.ts:277）、発言ごとに戻さない。execute.ts:2265-2271 は resume でしか戻さない。長い会話は、累計 30 回で新しい発言の続きまで止まる。
- 打ち切りの後に足す user 文字列『小さく分けて…』は spokenText で人の発言として数えられる（_shared/clayVoice.ts:96-103）。そのため revisedSinceLastMessage が戻ってしまい（返答の形の差し戻しがもう一度走る）、lastWords は空を返す（chat.ts:463-477）。chat-rewind の人の発言の数え方もずれる。既にある max_tokens の文言（agentLoop.ts:303-305）にも同じ問題がある。
- 打ち切り時は finalMessage が無い。usage は stream.currentMessage?.usage（message_start の時点の値）から読む必要がある。また打ち切りの前に動いたサーバー道具（コード実行によるコンテナの変更、課金される Web 検索）は記録されないまま残る。
- callReserveMs=40 秒の根拠が無い。呼び出しの所要時間の分布は run_events.at と steps から取れる。

#### 元の設計

1) LoopLimits に callReserveMs を足し、runLoop は残り時間が callReserveMs 未満なら呼び出す前に yield する（チャットは 40 秒）。2) 自分の締め切りで打ち切った呼び出しはエラーにしない。callModel が SliceTimeout を投げ、chat() が受けて yield と同じ扱いにする。下書きステップを消し、message_start で届いた入力の usage を記録し、transcript はそのまま保存して続きを予約する（assistant はまだ足していないので履歴は変わらない）。3) 同じ発言で 2 回続けて打ち切られたら、『時間内に書き終わりませんでした。小さく分けて進めてください』を user メッセージとして足す（max_tokens のときと同じ形）。3 回目は発言を止めて、会話に理由を残す。4) 発言の開始時のターン数（messageStartTurns）を transcript に持ち、24 ターンの上限をそこから数える。チャットの continuation にも MAX_CONTINUATIONS を掛ける。5) max_tokens は 16000 のまま（1 スライスで書き切れる量。本番の最大出力は 10,310）。

- **流用する資産**: runLoop の yield と scheduleContinuation（run-agent/index.ts:6917-6927, 7347-7350）、messageStartCost と同じ carried() の持ち方（同:6905）、max_tokens で切れたときの user メッセージの形（_shared/agentLoop.ts:303-305）、ステップの削除（deleteStep）。
- **変えるファイル**: `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/run-agent/index.ts`, `supabase/functions/run-agent/chatBudget.ts`, `web/tests/agentLoop.test.ts`
- **migration**: なし。transcript に messageStartTurns と call.sliceAborts を足す。
- **API**: 変更なし（AbortSignal の扱いだけ）。打ち切り時の usage は message_start の message.usage から読む。
- **リスク**: 打ち切った呼び出しの出力分は課金されるが記録できない（入力分だけ記録）。1 回で 110 秒を超える生成は分割の指示を挟んでも終わらないことがあり、その場合は発言を止める。Supabase のプランの実行時間上限（110 秒の根拠）は要確認。上限が長ければ SLICE_MS を延ばす方が単純。
- **検証**: web/tests: 時計を差し替えた runLoop が、残りが callReserveMs 未満なら呼び出さずに yield すること、24 ターンの上限が continuation をまたいで効くこと。deno check。本番: chat run の error に 'Request was aborted.' が出なくなること、continuation_count が 0 より大きい chat run が完了していること。

<a id="chat-prefix-freeze"></a>
### chat-prefix-freeze

- **Claude の機能**: 接頭辞を変えない会話（system と tools の凍結、会話途中の role:'system' メッセージ）。prompt caching と preserved thinking の両方の前提
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: L ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: chat-request-v2

#### レビューで直した設計

設計どおり transcript.system（全員共通の文字列）と transcript.tools を最初の呼び出しで凍結する。文脈・日付・話し方・記憶・連携の節は、人の発言の直後の role:'system' メッセージで差分だけ送る。記憶は発言の入口でだけ読む。追加で 4 点: (1) 凍結版の識別子 transcript.frozenAt（system と tools の sha256）を残す。(2) 凍結にあって今の toolset に無い名前は、execute の入口で {is_error:true, content:'今は使えません'} を返す（kindOf より前）。(3) 必須引数の不足・schema 違反には、今の input_schema を含む is_error を返す（下の missing を参照）。(4) 増えた道具を足した呼び出しの cache_miss_reason を記録する。tools_changed が出るなら、増えた道具は足さずに role:'system' の連携節で名前だけ伝え、tool_addition（beta mid-conversation-tool-changes-2026-07-01）は別途検討する。web/tests/chatContext.test.ts は設計どおり。

#### レビューの指摘

- 方向は正しい。2 ブロック目の system は発言ごと・スライスごとに変わる（memory の query: said は chat.ts:175-176。said は index.ts:562 で message が無ければ空）。これは preserved thinking の『system_rerendered』そのもので、今は全会話で毎発言、それまでの thinking を無効にしている。
- 『増えた道具を defer_loading で末尾に足せばキャッシュも保たれる』は文書で確かめられない。キャッシュの無効化の表は、道具の追加・削除で全キャッシュが切れるとしている（prompt-caching.md の Invalidation hierarchy）。defer_loading の道具が対象外と明記されているのは preserved thinking の検査の方だけ（model-migration.md:1663, causes.md:25）。キャッシュへの影響は要確認で、本番で cache_miss_reason を見て判断する。
- 凍結した道具の schema がデプロイで変わった場合: モデルは古い schema で呼び、executor は今の定義で検査するので必須引数のエラーが続く（本番で既に最多のエラー）。エラーの結果に今の input_schema を返す仕組みが要る。
- 凍結したのに今の toolset に無い連携の道具は、kindOf が 'board' を返し（_shared/copilotTurn.ts:335）catalog の executor に回る。実害は『未知の道具』のエラーで済むが、明示的に is_error『今は使えません』で答え、write 扱いの検査より先に止めること。
- system をデプロイをまたいで凍結すると、プロンプトの修正が進行中の会話に届かない。安全はエンジン側で守るので許容できるが、凍結した版を transcript に記録しておくこと。
- role:'system' を断られたときの戻し方は文書どおり（prompt-caching.md: 400 『role 'system' is not supported』を受けて user 側の text へ）。Sonnet 5.5 は対応している。

#### 元の設計

1) system を 1 ブロックにする。中身は COPILOT_SYSTEM_PROMPT とカタログの索引だけ（全 Space・全員で同じ文字列になり、キャッシュを共有できる）。最初の呼び出しで送った文字列を transcript.system に置き、以後のデプロイや再起動でもその文字列を送る。2) tools は最初に送った定義を transcript.tools に置いて送り続ける。あとから増えた道具は defer:true で末尾に足す。消えた連携の道具は定義を残し、呼ばれたら『今は使えません』のエラーを返す（Element 実行と同じ扱い）。同じ名前で説明が変わっても最初の文面のまま送る。3) いまの 2 ブロック目（文脈・日付・話し方・記憶）と連携の節・連携の索引は、発言の直後に足す {role:'system', content:[{type:'text', text}]} で届ける。最初の発言では全部、以後は変わった分だけ。画面の文脈・日付・話し方は前回伝えた文字列と違うときだけ。連携の節は変わったら全体を出し直す。記憶は、まだ出していない索引の行と本文だけ。4) 何を伝え済みかは transcript.announced に持つ。5) 記憶の読み込みは発言の入口だけにする（承認の続き・continuation では読まない）。6) Msg の role に 'system' を足す。system メッセージは人の発言の直後にだけ置く（道具の結果の直後には置かない。Sonnet 5.5 が注入と疑うため）。7) デプロイの時点で進行中の会話（system を持たない transcript）は、次の呼び出しで凍結する。その 1 回だけキャッシュが切れる。8) 画面の Space が会話の途中で変わった場合も同じ扱い（新しい Space の連携を節として伝え、道具は deferred で足す）。

- **流用する資産**: Transcript.tools の凍結（run-agent/index.ts:278, 1492）、integrationPromptSection と integrationIndexLines、copilotContextHint と claySpeakingStyle、memorySection（_shared/memoryRetrieve.ts:120-137）、foldCopilotContext、tool search（deferred の道具を名前で見つける）。
- **変えるファイル**: `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/_shared/chatContext.ts`, `supabase/functions/_shared/memoryRetrieve.ts`, `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/chatContext.test.ts`
- **migration**: なし。transcript に system（文字列）、tools（既存の欄）、announced:{context, tone, date, connectors, memoryIndexIds, memoryBodyIds} を足す。行が大きくなるのが問題になったら、内容のハッシュで引く小さな表に system と tools を出す（そのときだけ migration）。
- **API**: system:[{type:'text', text: transcript.system, cache_control:{type:'ephemeral'}}]。messages の中に {role:'system', content:[{type:'text', text:'# 現在の文脈…'}]}（Sonnet 5.5 では beta ヘッダ不要。user メッセージの直後で、末尾か assistant の直前に置く。先頭には置けない）。tools の追加は {…, defer_loading:true}。role:'system' を断られた場合（別モデルなど）は、直前の user メッセージの末尾に text ブロックとして入れる形に切り替え、その選択を transcript.call に残す。
- **リスク**: 長く続く会話は古い system 文と古い道具の説明で動き続ける（compaction の区切りで作り直す。chat-compaction）。途中の system メッセージがトップレベルの system と同じ強さで効くかは実地で確かめる必要がある。transcript が system と tools の分だけ大きくなり（見込み 100KB 超、今の平均は 17.6KB）、保存のたびに書き直す。記憶の本文が履歴に積み上がる。
- **検証**: web/tests: 同じ入力で 2 回組んだ system と tools が同じ文字列になること、文脈が変わらなければ差分が空であること、変わったときに差分だけ出ること、道具の合成（凍結分はそのまま、新規は deferred で末尾、消えたものは残る）、記憶の差分。deno check。本番: 次の発言の最初の呼び出しで cache_read が前回の入力合計にほぼ等しいこと、cache_miss_reason に system_changed と tools_changed が出ないこと、thinking の不一致の記録が 0 になること（chat-thinking-binding の段階 A）。

<a id="chat-thinking-binding"></a>
### chat-thinking-binding

- **Claude の機能**: preserved thinking の検査への対応（thinking-binding-controls、input_transformations、drop_block）
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: chat-request-v2, chat-prefix-freeze

#### レビューで直した設計

段階 A を chat-request-v2 と同じ PR で出す。betas に thinking-binding-controls-2026-08-01 を入れ、message_start の message.input_transformations を usage_delta の payload に件数・最初の path・reason で残す。段階 B は設計どおり。回復は純関数 recoverThinkingBinding(messages, errorText, {hasSystemMsgs, hasSameRoleRuns}) にする。ヘッダが使えるなら drop_block を付けて 1 回だけ再試行し、transcript.call.thinkingDrop=true を以後も送る。使えないなら、system メッセージや同じ role の連続がある場合は全 thinking・redacted_thinking を、無い場合は名指しのブロック以降を外し、外した範囲を transcript.call.thinkingStripped に残して毎回同じ形で送る。web/tests で 3 つの場合を試す。

#### レビューの指摘

- 段階 A（ヘッダだけ付け、欄は送らない → thinking_mismatch_allowed）は文書どおり（model-migration.md:1663, 1673）。ストリームでは message_start の message に載る。ただし段階 A は計測なので、prefix-freeze に依存させず最初に出すべき。今の書き換え（system の 2 ブロック目、画像の差し替え）の量を測った基準値が無いと、各ポートの効果を示せない。
- 手で外す回復の『名指しされたブロック以降を外す』は、履歴に role:'system' メッセージか同じ role の連続がある場合には足りない。文書は、その場合は thinking を全部外せとしている（preserved-thinking-migration/causes.md の Failure modes, 'Resending the refused body'）。prefix-freeze の後は全会話に role:'system' が入り、今でも max_tokens の後は user が 2 つ続く。
- 強制の対象かどうかは推定ではなく確かめられる。ヘッダ無しで履歴を書き換えた要求を送り、ヘッダを名指しした 400 が返れば強制されている（model-migration.md:1641）。
- drop_block を常に入れたままにしないという段階 B の条件づけは正しい（causes.md の 'Setting drop_block and calling it done'）。

#### 元の設計

段階 A（記録だけ）: beta ヘッダ thinking-binding-controls-2026-08-01 を付け、欄は送らない。応答の input_transformations（message_start のメッセージに載る）を読み、thinking_mismatch_allowed と thinking_dropped の件数と最初の path を usage イベントに書く。強制されていないアカウントでは挙動を変えずに書き換えを数えられる。段階 B: A の件数が prefix-freeze・media-file-ids・wire-stable のあと 0 で続いたら、thinking:{type:'adaptive', block_binding:{prefix_mismatch_behavior:'drop_block'}} を明示で送る。チャットは止めずに続ける方を選ぶ。最初の prefix_binding_mismatch を会話ごとに 1 回、失敗イベントとして残す。回復（段階に関係なく入れる）: 400 の文言に 'bound to a different conversation' があれば、ヘッダと drop_block を付けて 1 回だけ再試行し、その選択を transcript.call.thinkingDrop に残して以後も送る。ヘッダが使えない場合は、名指しされたブロック以降の thinking と redacted_thinking を全部外し、外した位置を transcript に残して毎回同じ形で送る。

- **流用する資産**: chat-request-v2 の段階と requiredBetas、recordRunEvent、status ステップ。
- **変えるファイル**: `supabase/functions/_shared/chatRequest.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/chatRequest.test.ts`
- **migration**: なし。transcript.call に thinkingDrop と thinkingStrippedFrom を足す。
- **API**: betas:['thinking-binding-controls-2026-08-01']。thinking:{type:'adaptive', block_binding:{prefix_mismatch_behavior:'drop_block'}}（adaptive でしか使えない。ヘッダ無しで欄を送ると 400）。応答: input_transformations:[{type:'thinking_dropped'|'thinking_mismatch_allowed', path, reason}]。SDK 0.110.0 に型は無いのでキャストで送る。
- **リスク**: 書き換えが残ったまま drop_block を入れると、考えた経過が毎ターン捨てられ、出力トークンが増えてキャッシュも切れる。だから段階 A で 0 を確かめてから B に進む。アカウントが強制の対象かどうかは本番の記録からの推定で、要確認。
- **検証**: web/tests: 400 の文言から回復の形を選ぶ純関数、thinking を末尾側からまとめて外す関数（途中だけ抜かない）。本番: usage イベントの mismatch 件数が各ポートの後に減って 0 になること。段階 B の後は prefix_binding_mismatch の失敗イベントが 0 件であること。

<a id="chat-media-file-ids"></a>
### chat-media-file-ids

- **Claude の機能**: Files API（画像と PDF を file_id で渡す）。履歴の画像を差し替えない
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: chat-request-v2

#### レビューで直した設計

画像はアプリの中だけで直す: 人の添付と道具が返す画像は Supabase Storage（既存の files の保存先）に置き、transcript には内部の参照 {type:'image', source:{type:'base64', media_type, data:'@storage:<path>'}} を入れる。送る直前に同じ bytes の base64 へ戻すので、送る bytes が毎回同じになり、Anthropic 側の掃除も要らない。PDF は大きい（1 件 最大約 14MB）ので Files API を使い（client.beta.files.upload、既にある generatedFileSource のクライアント）、掃除は既存の tick に載せる。stripToolResultImages は Storage への退避に置き換える。web/tests: 戻した base64 が元の bytes と一致すること、既存の base64 ブロックには触れないこと。

#### レビューの指摘

- 問題の本体は base64 そのものではない。送った後に画像を置き換え文へ差し替える（stripToolResultImages, chat.ts:266）ことが履歴の書き換えになっている。文書は Files API か、最初から base64 で送り続けるかのどちらでもよいとしている（model-migration.md:1660）。
- Files API の beta 名がまだ要るか、tool_result の中の file 参照の画像が通るかは文書に無く要確認。Anthropic 側にファイルが残り、掃除が必要になる。
- 既存の transcript のブロックを base64 から file_id に替えると、それ自体が書き換えになる。新しいブロックにだけ適用すること。

#### 元の設計

1) 人が添付した画像と PDF は、最初に送る前に Files API へ上げ、transcript には {type:'image', source:{type:'file', file_id}} と {type:'document', source:{type:'file', file_id}, title} を入れる。テキストの文書は今のまま。2) 道具が返す画像（readFile）も同じく上げて、tool_result の中に file 参照の image ブロックで入れる。3) stripToolResultImages は base64 の画像だけを置き換えるようにし、file 参照は残す。これで保存した履歴と送った履歴が一致し、jsonb から base64 が消える。4) 上げた id は transcript.files に持つ。会話が消えた run、退役して日が経った run のファイルは、今ある tick（pg_cron）の掃除で消す。5) 上げるのに失敗したら今の動き（その場は base64、保存時に差し替え）に戻る。

- **流用する資産**: requestContent（_shared/attachments.ts）、toolResultContent と ToolImage（_shared/toolResultImages.ts）、generatedFileSource が使っている Files API のクライアント（run-agent/index.ts:6727-6757）、automations の tick の掃除。
- **変えるファイル**: `supabase/functions/_shared/attachments.ts`, `supabase/functions/_shared/toolResultImages.ts`, `supabase/functions/run-agent/index.ts`, `supabase/functions/automations/index.ts`, `web/tests/toolResultImages.test.ts`
- **migration**: なし。transcript に files（id の配列）を足す。
- **API**: client.beta.files.upload({file: await toFile(bytes, name, {type})})、client.beta.files.delete(id)。ブロック: {type:'image', source:{type:'file', file_id}}、{type:'document', source:{type:'file', file_id}, title}。beta 'files-api-2025-04-14' がまだ要るかは要確認（要る前提で requiredBetas に入れる）。tool_result の中の file 参照の画像は SDK の型では許されているが、実際に通るかは要確認。
- **リスク**: ファイルは消すまで Anthropic 側に残る（組織で 100GB まで）。掃除が漏れると残り続ける。画像は以後の呼び出しでも読まれるので、その分のトークンが増える（キャッシュ読み出しの単価）。上げる時間がターンに足される。
- **検証**: web/tests: ブロックの変換、stripToolResultImages が file 参照を残すこと、失敗時の戻り。deno check。本番: 置き換え文『経過の保存では外しました』を含む transcript が増えないこと、PDF を添付した run の pg_column_size(transcript) が小さいこと、画像を読んだ後の発言で thinking の不一致が記録されないこと。

<a id="chat-wire-stable"></a>
### chat-wire-stable

- **Claude の機能**: 送った文字列をそのまま送り直す（履歴の直列化を安定させる）
- **波**: 第 2 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: chat-request-v2

#### レビューで直した設計

キーを並べ替える代わりに、送った bytes を保つ。transcript.messages を jsonb の中の JSON 文字列（transcript.messagesJson）として保存し、読むときは JSON.parse して返ってきた順をそのまま使う。列は変えないので migration は要らない。古い行は messages 配列から読む（後方互換）。NUL は道具の結果を取り込むときに消す（chat.ts の execute の包み）。saveTranscript の文字列置換（chat.ts:270）はやめる。web/tests: 保存→読み込みで JSON.stringify の結果が一致すること。効果は cache_miss_reason の messages_changed で確かめる。

#### レビューの指摘

- preserved thinking の検査は JSON のキー順を無視する（causes.md:81、preserved-thinking-migration.md:88）。だから効果があるのはキャッシュの側だけで、それも要確認（prompt-caching.md は決まらない直列化を無言の無効化の例に挙げる）。
- 正規化はモデルが生成した順を並べ替える。一度入れたら、すべての送信で永久に続ける必要があり、外せない。
- NUL を取り込み時に移す件は正しい。jsonb は \u0000 を受け付けない。

#### 元の設計

1) 送信の直前に canonicalMessages(messages) を通す。tool_use.input、サーバー道具のブロック、tool_result の中身のキーを決まった順に並べた写しを送る。同じスライスの中（API が返した順）と、jsonb から読み直した後（Postgres が並べ替えた順）で、送る文字列が同じになる。2) NUL の除去を保存時から取り込み時へ移す。道具の結果が tool_result になる前（chat の execute の包み）で消し、saveTranscript では消さない。

- **流用する資産**: canonicalCalls のキー並べ替え（_shared/agentLoop.ts:493-502）を取り出して共有する。chat の execute の包み（run-agent/index.ts:6885-6901）。
- **変えるファイル**: `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/_shared/chatRequest.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/chatRequest.test.ts`
- **migration**: なし
- **API**: なし（送る JSON のキー順だけ）。キャッシュが tool_use.input のキー順に左右されるかは文書に明記が無く要確認（prompt-caching.md は決まらない直列化を無言の無効化の例に挙げる）。preserved thinking の検査はキー順を無視する。
- **リスク**: キー順が実際には影響しない場合は効果が無い（害も無い）。thinking の signature など文字列の中身には触れないこと。
- **検証**: web/tests: canonical(x) と canonical(jsonb の順に並べ替えた x) が同じ文字列になること、thinking ブロックの値が変わらないこと。本番: スライスをまたいだ最初の呼び出しで cache_miss_reason に messages_changed が出ないこと。

<a id="chat-compaction"></a>
### chat-compaction

- **Claude の機能**: サーバー側の compaction（compact-2026-01-12、compact_20260112）
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: chat-request-v2, chat-prefix-freeze, pricing-usage-ledger

#### レビューで直した設計

P2 に下げる。compaction_20260112 の trigger を 150k で入れ、応答の content をそのまま足す規律は設計どおり。凍結し直しは行わない（system と tools は会話の間ずっと同じ。凍結の更新は新しい会話に任せる）。要約で止まったら、文脈の再掲は instructions で要約に必ず残させる。止まった直後の続きでは何も挿入しない。各点の挙動（stop_reason、instructions、道具との組み合わせ）は最初の本番発動の記録で確かめ、それまでは記録用の failure イベントを残す。

#### レビューの指摘

- Sonnet 5.5 はしきい値の compaction を引き継いでいる（model-migration.md:2216）。ただし pause_after_compaction、stop_reason 'compaction'、instructions が既定を置き換えるかどうか、trigger の下限、tool search やコード実行との組み合わせは、参照文書に記述が無く要確認。
- 道具のループの途中で要約が起きると、role:'system' で伝えた文脈（Space・日付・話し方・記憶）は要約の中にしか残らない。設計は次の人の発言まで伝え直さない。assistant(compaction) の直後には role:'system' を置けない（user の後か、サーバー道具で終わる assistant の後に限る）。
- 要約の時点で system と tools を凍結し直すのが安全なのは、要約より後に thinking が 1 つも無いときだけ。system と tools は要約の後も検査の対象として残る（model-migration.md:1641 の括弧書きは messages についてだけ）。要確認。
- 本番で 15 万を超えた呼び出しは最大 176,881 の 1 件だけ。P1 にするほどの価値は無い。

#### 元の設計

1) context_management に compact_20260112 を入れる。trigger は入力 150,000 トークン、pause_after_compaction:true、instructions に Clay 用の要約の指示を渡す（既定の指示を置き換えるので全部書く。依頼の目的と決めたこと、触った Element・Object・Portfolio の名前と UUID、作ったファイルと置き場所、まだ置いていないサンドボックスのファイル名、承認待ちや人への問い、今の Space・日付・話し方）。2) runLoop は stop_reason が 'compaction' で道具の呼び出しが無ければ、pause_turn と同じく保存して続ける。3) 応答の content は今までどおりそのまま transcript に足す（compaction ブロックもそのまま戻す）。'compact-2026-01-12' を requiredBetas に足す。4) 要約で止まった時点を作り直しの区切りにする。transcript.system と tools を今の内容で凍結し直し、announced を空にして、次の人の発言で文脈を全部伝え直す（この時点では要約より後に thinking が無いので、検査にもキャッシュにも安全）。5) status ステップ『ここまでの会話を要約しました』を書き、保存する会話メッセージに compacted:true を付ける。6) 履歴は jsonb に全部残す（API は要約より前を無視する）。コンテナの id は transcript.container にあり、要約の影響を受けない。conversationFileIds も全履歴から拾える。7) 要約の呼び出し分は usage.iterations から費用に足す。8) チャットには clear_tool_uses を入れない（消すたびにキャッシュを書き直す。文脈の上限は compaction で足りる）。

- **流用する資産**: runLoop の pause_turn の扱い（_shared/agentLoop.ts:298-301）、応答の content をそのまま足す規律（同:289）、chat-prefix-freeze の凍結と announced、chat-request-v2 の requiredBetas、pricing-usage-ledger の iterations。
- **変えるファイル**: `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/_shared/chatRequest.ts`, `supabase/functions/_shared/copilotSession.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/agentLoop.test.ts`
- **migration**: なし。compaction ブロック {type:'compaction', content, encrypted_content} は assistant メッセージの content の中にそのまま入る。
- **API**: betas:['compact-2026-01-12']、context_management:{edits:[{type:'compact_20260112', trigger:{type:'input_tokens', value:150000}, pause_after_compaction:true, instructions}]}。応答: stop_reason:'compaction'、content に compaction ブロック、usage.iterations に type:'compaction' のエントリ。trigger の下限は要確認。要約より前のメッセージを送らずに済ませられるか（jsonb を切り詰められるか）は要確認。SDK 0.110.0 の BetaMessageStream は compaction_delta を扱える。
- **リスク**: 要約より前の thinking と、途中の system メッセージで伝えた内容は引き継がれない（要約の指示と伝え直しで補う）。要約が大事な UUID を落とすと、次の書き込みで探し直しになる。要約のたびにキャッシュは作り直しになる。本番で 15 万を超えた呼び出しは 1 回だけなので、発動はまれ。
- **検証**: web/tests: runLoop が stop_reason 'compaction' で続けること、compaction ブロックを含む assistant メッセージがそのまま履歴に入ること、区切りで announced が空になること。deno check。本番: 15 万トークンを超えた会話で『要約しました』のステップが出て、次の呼び出しの入力合計が下がること、usage に compaction の費用が載ること。

<a id="chat-progress-notes"></a>
### chat-progress-notes

- **Claude の機能**: thinking.display:'updates'（道具の合間の経過メモをチャットの進行中表示に出す）
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: sound
- **状態**: 未着手
- **依存**: chat-request-v2

#### レビューの補足（sound）

- beta 名・値・描き方は文書と合っている（model-migration.md:2189-2191: thinking-display-updates-2026-08-18、display:'updates'、空でない thinking を後に続く tool_use の前に出し、ブロックは変えずに返す）。SDK 0.110.0 の型は 'summarized' | 'omitted' だけなので、キャストして送る。
- 画面に足す部分は、clayware-design スキルとユーザーの Better Design 手順（get-ui-principle / review）に沿うこと。

#### 元の設計

1) L2 の要求に thinking:{type:'adaptive', display:'updates'} と beta を足す。2) ストリームのループで thinking_delta の文字が来たら、そのブロックを経過メモとして thought ステップに書く（下書きと同じ間引きで更新。空のブロックと、打ち切りの定型文は出さない）。3) パネル: liveTurnFromSteps が、今の発言より後の最新の thought を progress として返し、CopilotMessages が道具のステップの上に 1 行で出す。保存する会話メッセージには入れない（経過は run のステップに残る）。4) thinking ブロックは文字つきのまま transcript に入り、そのまま送り返す。5) system 文に 1 行足す（始める前に何をするかを一言、作業中は短く進み具合を伝える）。凍結があるので新しい会話から効く。6) L1 以下では display を送らず、今と同じ表示になる。

- **流用する資産**: thought ステップ（Element 実行の log_progress が使う種類。run-agent/index.ts:2259）、下書きの間引き（run-agent/draft.ts の draftDue）、addStep と updateStep、liveTurnFromSteps（web/src/AIP/ai/copilotSteps.ts:102）。
- **変えるファイル**: `supabase/functions/run-agent/index.ts`, `supabase/functions/_shared/chatRequest.ts`, `supabase/functions/_shared/copilotTurn.ts`, `web/src/AIP/ai/copilotSteps.ts`, `web/src/AIP/ai/CopilotMessages.tsx`, `web/tests/copilotSteps.test.ts`
- **migration**: なし
- **API**: betas:['thinking-display-updates-2026-08-18']、thinking:{type:'adaptive', display:'updates'}。ストリーム: content_block_delta の delta.type:'thinking_delta'（文字が空でなければ経過メモ）。beta 無しでは 'updates' は不明な値として断られる。SDK 0.110.0 の型は 'summarized' と 'omitted' だけなのでキャストで送る。
- **リスク**: 経過メモは無いこともある（0 個以上として作る）。表示の作りは clayware-design スキルに沿って決める必要がある。メモの課金は表示の有無で変わらない。
- **検証**: web/tests: liveTurnFromSteps が thought を progress として返し、前の発言の thought は返さないこと。deno check。本番: 道具を 2 回以上使った発言の run に thought ステップが付くこと、request_downgrade が出ていないこと。

<a id="chat-effort-toggle"></a>
### chat-effort-toggle

- **Claude の機能**: 発言ごとの effort（mid-conversation-output-config）
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: sound
- **状態**: 未着手
- **依存**: chat-request-v2, chat-prefix-freeze

#### レビューの補足（sound）

- 形は文書どおり: content:[] の role:'system' に output_config を付ける。置き場所の規則の例外で、今まで送ったものの後に置き、動かさない（prompt-caching.md の Mid-conversation system messages、:84）。adaptive thinking が必要。
- 入口は Agent 画面の入力欄だけなので、CLAUDE.md の AI の入口の規則に反しない。

#### 元の設計

入力欄に『じっくり考える』の切り替えを置く（その発言だけ）。サーバーは望む段（medium か high）が transcript.call.effort と違うときだけ、人の発言の前に {role:'system', content:[], output_config:{effort}} を足す（発言の前に置くと、その発言への返事から効く）。次の発言で切り替えが外れていれば、同じ形で medium に戻す。トップレベルの effort は medium のまま変えない（変えるとキャッシュが切れる）。使った段は保存する会話メッセージに残して表示する。

- **流用する資産**: chat-request-v2 の requiredBetas、chat-prefix-freeze の途中の system メッセージの持ち方、送信時のオプション（useClaywareCopilot の send の opts）。
- **変えるファイル**: `supabase/functions/run-agent/index.ts`, `supabase/functions/_shared/chatContext.ts`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/AIP/ai/ClaywareCopilotPanel.tsx`
- **migration**: なし。transcript.call に effort を足す。
- **API**: betas:['mid-conversation-output-config-2026-07-01']、messages の中に {role:'system', content:[], output_config:{effort:'high'}}。ヘッダが無いと 400。thinking が adaptive のときだけ使える。一度入れたメッセージは動かさない。
- **リスク**: 上げる方向は大きく変えたときに効きやすい（文書の記述）。high は返事までの時間と出力が増える。beta が断られたら切り替えは無視して medium で続ける。
- **検証**: web/tests: 段が変わるときだけメッセージを足すこと、置く位置が人の発言の前であること。本番: 切り替えを使った発言で出力トークンが増えること、その前後で cache_read が保たれること。

<a id="chat-model-choice"></a>
### chat-model-choice

- **Claude の機能**: モデルの選択（会話ごと。Element の ai_weight と同じ対応表）
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: pricing-usage-ledger, chat-request-v2

#### レビューで直した設計

まず会話ごとの固定（agent_runs.model、resolveAgentConfig の startedOn）と価格の反映だけを入れる。途中での切り替えは出さない。高性能が要る場面への対応は、advisor 道具を P2 の別案として、beta 名を確かめてから比べる。

#### レビューの指摘

- Sonnet 5.5 から Opus 5.5 へは thinking が引き継がれる（model-migration.md:2170）。逆方向は失われる。設計の一方向の制限は正しい。
- 凍結した tools は webTools(model) でモデルによって変わる（_shared/copilotTurn.ts:270-272）。途中でモデルを替えるなら、凍結した道具の変種と食い違わないことを確かめる必要がある。
- 見落としている選択肢: advisor 道具（Sonnet 5.5 が実行し、Opus 5.5 に助言を求める。組み合わせは model-migration.md:2187）。会話のモデル・キャッシュ・thinking を替えずに難所だけ強いモデルを使える。beta 名は要確認。

#### 元の設計

会話を始めるときに 標準（Sonnet 5.5）か 高性能（Opus 5.5）を選べるようにし、agent_runs.model に入れて会話の間は固定する。chat() は resolveAgentConfig(null, weight, run.model) でモデルを決め、buildCopilotTurn の model と課金に渡す。途中での切り替えは Sonnet から Opus への一方向だけ（Claude API では Opus 5.5 が Sonnet 5.5 の thinking を読める。キャッシュは 1 回作り直し）。逆方向は出さない。軽量（Haiku）は出さない（Web の道具が簡易版になり、コード実行が付かないため）。既定は標準のまま。

- **流用する資産**: WEIGHT_MODELS と resolveAgentConfig の startedOn（run-agent/agentConfig.ts:20-24, 78, 105）、agent_runs.model、buildCopilotTurn の model 引数（_shared/copilotTurn.ts:245-246）。
- **変えるファイル**: `supabase/functions/run-agent/index.ts`, `web/src/AIP/ai/agentData.ts`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/AIP/ai/ClaywareCopilotPanel.tsx`
- **migration**: なし（agent_runs.model は既存の列）
- **API**: model:'claude-sonnet-5-5' または 'claude-opus-5-5'。Opus 5.5 の effort の既定は medium、価格は入力 4・出力 20・読み出し 0.20。
- **リスク**: Opus は単価が 2 倍。キャッシュはモデルごとなので、共有の接頭辞もモデル別に書かれる。Opus は preserved thinking の検査が同じ条件で掛かる。
- **検証**: web/tests: resolveAgentConfig が始めたモデルを保つこと（既存の試験に chat の場合を足す）。本番: agent_runs.model が入り、usage イベントの model と費用がその価格になっていること。

<a id="chat-rewind"></a>
### chat-rewind

- **Claude の機能**: 巻き戻し（編集・やり直しを、履歴の先頭部分をそのまま残す形にする）
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: none ／ **判定**: sound
- **状態**: 未着手
- **依存**: chat-prefix-freeze

#### レビューの補足（sound）

- 巻き戻し・分岐・再生成は preserved thinking の検査の対象外（preserved-thinking-migration.md:24 Tier 0）。
- 今の cutBack はクライアントが ai_sessions.messages を直接書いている（web/src/AIP/ai/useClaywareCopilot.ts:402-417）。サーバー側で切る形にすれば、書き手が driver だけという決まりにも合う。
- サンドボックス（container）の中のファイルは巻き戻らない。モデルが知らないファイルが残る。

#### 元の設計

編集・やり直しで run を捨てるのをやめ、transcript を『n 番目の人の発言の直前』で切る。先頭部分は一字も変わらないので、道具の結果・thinking・キャッシュが残る。入口: message に rewindTo（人の発言の番号）を付ける。サーバーが transcript と ai_sessions.messages を同時に切ってから、新しい発言を足す。切れない場合は今の道（run を退役して文字から種まき）に戻る。切れないのは、transcript の人の発言の数が画面と合わないとき、承認待ちがあるとき、切る位置が compaction より前のとき。すでに行った書き込みは残る（今と同じ）。

- **流用する資産**: spokenText と REVISION_MARK で人の発言を見分ける（_shared/clayVoice.ts:86-103）、updateCopilotSessionMessages、今の cutBack と seedMessagesFromPanel（戻り先として残す）。
- **変えるファイル**: `supabase/functions/_shared/copilotSession.ts`, `supabase/functions/run-agent/index.ts`, `supabase/functions/run-agent/dispatch.ts`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/tests/copilotResume.test.ts`
- **migration**: なし
- **API**: なし（履歴を先頭部分で切って送るだけ。文書は巻き戻しと分岐を検査の対象外としている）。
- **リスク**: 切った後に伝え済みの文脈（announced）を切る位置の状態へ戻す必要がある。位置の対応がずれると別の発言から切ってしまうので、数が合わないときは必ず今の道に戻す。
- **検証**: web/tests: cutTranscriptAtPersonMessage が道具の結果だけの user メッセージや検査の差し戻しを人の発言に数えないこと、数が合わないときに null を返すこと。本番: やり直しの後の最初の呼び出しで cache_read が付くこと。

<a id="chat-context-meter"></a>
### chat-context-meter

- **Claude の機能**: 文脈の使用量の表示（token counting の代わりに応答の usage を使う）
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: none ／ **判定**: sound
- **状態**: 未着手
- **依存**: pricing-usage-ledger

#### レビューの補足（sound）

- usage の和が文脈の大きさになるのは文書どおり（prompt-caching.md の Verifying cache hits）。費用を画面に出すかは製品の判断。

#### 元の設計

最後の呼び出しの入力合計（未キャッシュ・読み出し・書き込みの和）を文脈の大きさとして、ターンの終わりに保存する会話メッセージへ usage:{contextTokens, compactAt:150000, costUsd（この発言の費用）, compacted?} を付ける。パネルは contextTokens が compactAt の半分を超えたら細い目盛りを出し、要約が起きたターンには『会話を要約しました』を添える。count_tokens は呼ばない（サーバー道具を含む要求は数えられず、usage が正確で無料）。

- **流用する資産**: PanelMessage の任意キーと resumedAssistantMessage（_shared/copilotSession.ts:133, 180-196）、messageStartCost（1 発言の費用の起点）、pricing-usage-ledger の内訳。
- **変えるファイル**: `supabase/functions/_shared/copilotSession.ts`, `supabase/functions/run-agent/index.ts`, `web/src/AIP/ai/CopilotMessages.tsx`, `web/src/AIP/ai/useClaywareCopilot.ts`
- **migration**: なし
- **API**: usage.input_tokens + cache_read_input_tokens + cache_creation_input_tokens（最後の呼び出し）。
- **リスク**: 費用を画面に出すかは製品の判断。目盛りの見た目は clayware-design スキルで決める。
- **検証**: web/tests: resumedAssistantMessage が usage を持つこと。本番: ai_sessions.messages の最後の assistant メッセージに usage が入り、run_events の値と一致すること。

<a id="chat-turn-reminder"></a>
### chat-turn-reminder

- **Claude の機能**: そのターンだけ効く注意書き（clear_at:'next_user_message' の system メッセージ）
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: chat-prefix-freeze, chat-slice-deadline

#### レビューで直した設計

afterToolResults フックで足すのは設計どおり。打ち切りの後に何かを足す処理（chat-slice-deadline）は、最後が role:'system' なら新しいメッセージを足さず、その system の文言を残したまま続ける。純関数 canAppendAfter(messages, role) で役割の並びを検査し、web/tests で並びの規則を試す。

#### レビューの指摘

- clear_at の形と回数の絞り方は文書どおり（model-migration.md:2195, prompt-caching.md:82）。
- chat-slice-deadline と組み合わせると 400 になる: clear_at の system メッセージを足した後に呼び出しが打ち切られると、assistant が足されない。そこへ user（分割の指示）を足すと、system の後が assistant でなくなり断られる。

#### 元の設計

使い道は 2 つに絞る。道具だけのターンが 5 回続いて人に何も伝えていないときの一言（『しばらく報告がありません。今していることを短く伝えてから続けてください』）と、1 発言のターン上限まで残り 3 回になったときの知らせ。道具の結果の user メッセージの直後に足し、以前のものは消さずに残す（消えたものはトークンを使わない）。1 発言で 3 回まで。runLoop に、道具の結果を足した後で追加のメッセージを返せるフック（afterToolResults）を足す。

- **流用する資産**: chat-prefix-freeze の role:'system' の扱い、chat-slice-deadline の messageStartTurns、今ある nudge と差し戻しの文言の置き方（追記して残す）。
- **変えるファイル**: `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/agentLoop.test.ts`
- **migration**: なし
- **API**: betas:['mid-conversation-system-clear-at-2026-08-21']、{role:'system', clear_at:'next_user_message', content:'…'}（文字だけ。cache_control は付けられない。直後に user メッセージが続くと 400 なので、道具の結果は 1 つの user メッセージにまとめた後に置く）。beta が無いときは、道具の結果の後ろの text ブロックとして足して残す。
- **リスク**: Sonnet 5.5 は道具の結果の直後の system 文を注入と疑うことがあるので、回数を絞る。自動キャッシュの印はこのメッセージに載らず、手前の user メッセージまで下がる。
- **検証**: web/tests: フックが条件を満たしたときだけ 1 通足すこと、3 回で止まること、以前のメッセージを書き換えないこと。本番: 長い道具ループの発言で thought または返事の間隔が縮むこと。

<a id="chat-refusal-fallback"></a>
### chat-refusal-fallback

- **Claude の機能**: サーバー側の拒否フォールバック（fallbacks:'default'、ストリーム上）
- **波**: 外した（レビューで却下） ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: reject
- **状態**: 未着手
- **依存**: chat-request-v2, pricing-usage-ledger

#### レビューで直した設計

入れない。拒否のときは stop_details.category を会話に出す（下の missing を参照）。

#### レビューの指摘

- 本番で拒否は 0 件。
- フォールバック先の Claude Sonnet 5 は会話途中の role:'system' を受け付けない（prompt-caching.md の Mid-conversation system messages）。prefix-freeze の後は全会話に role:'system' が入るので、フォールバックが働く場面で断られる見込みが高い。
- フォールバックすると、Sonnet 5.5 の thinking を失ったまま約 1 時間その会話が続く。

#### 元の設計

L2 の要求に fallbacks:'default' を足す。Sonnet 5.5 では cyber と frontier_llm の拒否だけが Claude Sonnet 5 で再実行される。受け取り側で 3 つ直す。1) content に fallback ブロックがあるターンは、最後の fallback ブロックより前の tool_use を実行しない（断られた側の書きかけ）。2) 送り返すときは、最後の fallback ブロックより前の thinking・redacted_thinking・tool_use・相手のいない server_tool_use を省き、fallback ブロックは元の位置に残す（保存はそのまま、送る写しで省く）。3) 費用は usage.iterations のエントリごとのモデルで数える（Sonnet 5 の価格を料金表に足す）。それでも拒否で終わったら今の文言で止める。status ステップに『別のモデルが続きを答えました』を残す。

- **流用する資産**: 拒否の扱い（_shared/agentLoop.ts:291-293、run-agent/index.ts:7376）、chat-request-v2 の段階と requiredBetas、pricing-usage-ledger の iterations。
- **変えるファイル**: `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/_shared/chatRequest.ts`, `supabase/functions/_shared/aiPricing.ts`, `supabase/functions/run-agent/index.ts`
- **migration**: なし
- **API**: betas:['server-side-fallback-2026-07-01']、fallbacks:'default'。応答: content の {type:'fallback', from:{model}, to:{model}}、usage.iterations の type:'fallback_message'、トップレベルの model は答えたモデル。SDK 0.110.0 の型は配列形だけなのでキャストで送る。フォールバック先の Claude Sonnet 5 は会話途中の role:'system' を受け付けないと文書にあり、chat-prefix-freeze の履歴で通るかは要確認。
- **リスク**: 本番で拒否は 0 件で、得るものが小さい。一度フォールバックすると約 1 時間その会話は別モデルが答え、Sonnet 5.5 の thinking は使われない。role:'system' の件が通らなければ、このポートは入れない。
- **検証**: web/tests: fallback ブロックより前の tool_use を呼び出しに数えないこと、送り返す写しの省き方、iterations の費用。本番: 拒否で止まった会話の数と、fallback_message を含む usage イベント。

## レビューが見つけた誤り

- 誤: チャットのドライバーは run-agent/index.ts の約 6700〜7560 行にあり、モデル呼び出しは :7174-7183 などにある（current_state と ports が引用する行の全体）。
  - 正: worktree は 2026-12-04 18:35 に origin/main 5e6697e2 へ早送りされた。index.ts は 1,345 行になり、チャットは run-agent/clay/drivers/chat.ts に移っている。中身は同じ。主な場所: 呼び出し :532-542、container :611、text_delta :598、memory :175-176、saveTranscript :264-273、recordUsage :427-440、maxTotalTurns :649、CHAT_TURNS_PER_MESSAGE :77、yield :706。Element 実行の呼び出しは clay/execute.ts:3446-3471。（git reflog（HEAD@{2026-12-04 18:35:44} merge origin/main: Fast-forward）、wc -l run-agent/index.ts = 1345、grep で chat.ts の該当行を確認。）
- 誤: 記録上の入力単価は 100 万トークンあたり約 0.71 ドル。
  - 正: 設計自身の合計と合わない。11.71 ドルから出力 157,141×10 ドル/M＝1.57 ドルを引くと、入力 10,545,781 トークンで ≈0.96 ドル/M、全込みでは ≈1.11 ドル/M（lead の 1.1〜1.4 ドル/M に近い）。本番の DB は今回認証できず、再集計できなかった。（設計の current_state の数字から計算。料金の計算は aiPricing.ts:43-52。）
- 誤: あとから増えた道具を defer_loading で末尾に足せば、接頭辞（キャッシュ）は保たれる（chat-prefix-freeze）。
  - 正: 文書で保たれると確かめられるのは preserved thinking の検査の方だけ。キャッシュの無効化の表は、道具の追加で全段のキャッシュが切れるとしており、defer_loading の例外は書いていない。要確認。（prompt-caching.md の Invalidation hierarchy の表（Tool definitions add/remove → 全部 No）、model-migration.md:1663 と preserved-thinking-migration/causes.md:25（defer_loading の例外は検査についてだけ）。）
- 誤: preserved thinking で 400 になったら、名指しされたブロック以降の thinking を外せば回復できる（chat-thinking-binding）。
  - 正: 履歴に role:'system' メッセージか同じ role の連続があるときは、thinking を全部外す必要がある。prefix-freeze の後は全会話がこれに当たる。今も max_tokens の文言で user が連続する。（preserved-thinking-migration/causes.md の Failure modes 'Resending the refused body'。_shared/agentLoop.ts:303-305。）
- 誤: チャットの continuation に MAX_CONTINUATIONS を掛ければ、1 発言の続きに上限が付く。
  - 正: チャットの continuation_count は発言ごとに戻らない（chat.ts:277 は +1 するだけ）。そのまま検査すると会話全体の累計になり、長い会話では新しい発言の続きまで止まる。execute は resume でしか戻さない。（run-agent/clay/drivers/chat.ts:277、run-agent/clay/execute.ts:2265-2271。）
- 誤: compaction の pause_after_compaction、stop_reason 'compaction'、instructions が既定を置き換えること（chat-compaction）を前提にした設計。
  - 正: 参照文書にあるのは、compact-2026-01-12 と compact_20260112 の名前、既定のしきい値 150K、instructions で自前の要約指示を渡せることだけ。pause の挙動、stop_reason、既定を置き換えるかどうかは書かれておらず要確認。（typescript/claude-api/README.md の Compaction 節、model-migration.md:1695（表の Compacting 行）、tool-use-concepts.md:120。）
- 誤: 打ち切った呼び出しの入力 usage は message_start から読んで記録できる（chat-slice-deadline）。
  - 正: 読めるのは stream.currentMessage の時点の値だけで、finalMessage は無い。打ち切りの前に動いたコード実行・Web 検索は、記録されないまま課金とコンテナの変更が残る。（run-agent/clay/drivers/chat.ts:542（AbortSignal.timeout）、:607 stream.finalMessage()。）

## レビューが足した、設計に無かったもの

- **遅延読み込みの道具が必須引数を欠いて呼ばれる、本番で最多のエラーへの対処** — エラーのステップ 61 件のうち 33 件がこれで（addElementComment ×19、gmail_search ×7）、25 件は道具の検索を一度も走らせていない会話で起きている。チャット呼び出しの領域で最も実害が大きいのに、設計にポートが無い。文書も、ほぼ合っている呼び出しには期待する形を is_error で返せとしている（model-migration.md の Tolerant tool-call handling）。
  - 案: _shared/catalog.ts の executor と integrationTools の入口に、純関数 schemaGapError(def, input) を置く。必須の欠落・型違い・名前の大文字小文字違いのときは {is_error:true, content:'<name> には次の引数が要ります: …' + input_schema の要約} を返す。大文字小文字だけの違いは一意なら受け付ける。失敗が多い上位の道具（addElementComment）を toolsFor('panel') の core（遅延しない側）に移す。web/tests で欠落・型違い・大文字小文字の 3 通りを試す。本番では error ステップに占める missing の割合を見る。
- **変更前の基準値の計測（preserved thinking の段階 A と cache diagnostics を最初に出す）** — 各ポートの効果（書き換えの件数、キャッシュの外れの理由）を示すには、変更前の値が要る。今の設計では段階 A が prefix-freeze の後になっている。
  - 案: chat-request-v2 と同じ PR で betas に thinking-binding-controls-2026-08-01 を入れ、diagnostics を送る。usage_delta に input_transformations の件数と cache_miss_reason を残す。この PR 自体は挙動を変えない。
- **打ち切りと料金の修正を他のドライバーにも当てる** — 同じ AbortSignal.timeout(deadline) が execute（clay/execute.ts:2153, 3442, 3471）と Portfolio 会話（index.ts:891, 908）にもあり、決め打ちの costOf(DEFAULT_AGENT_MODEL) は記憶の抽出（chat.ts:669）にもある。チャットだけ直すと同じ壊れ方が残る。
  - 案: callReserveMs と SliceTimeout は runLoop（_shared/agentLoop.ts）の LoopLimits に置き、3 ドライバーとも渡す。費用は recordUsage(model, usage) の形に揃える。
- **拒否の理由を会話に出す（stop_details.category）** — チャットは拒否をいつも同じ文言で返している（chat.ts の default 分岐『モデルがこの依頼を断ったため…』）。Sonnet 5.5 の拒否は 5 種類あり、reasoning_extraction や general_harms は言い方を変えれば通ることがある。人が次に何をすればよいか分からない。
  - 案: runLoop の refusal に final.stop_details を渡し、chatRefusalNote(category) という純関数の対応表で文言を選ぶ。web/tests で各カテゴリを試す。
- **Agent Skills（container の skills）によるコード実行での文書づくり** — チャットは既に code_execution と saveGeneratedFile を持つが、docx・xlsx・pptx を作る手順はモデル任せになっている。Anthropic が用意する skills は API の引数だけで使え（anthropic-hosted）、インフラを足さずにファイル成果物の質を上げられる。
  - 案: container:{skills:[…]} の形と beta 名は要確認。chat.ts の open() に条件付きで足し、凍結した tools と同じく会話の最初に決めて替えない。
- **advisor 道具（Sonnet 5.5 が実行し、Opus 5.5 が助言する）** — 会話のモデルを替えずに難所だけ強いモデルに相談できる。モデルの切り替え（キャッシュの作り直し・thinking の一方向の制約）の代わりになる。
  - 案: Sonnet 5.5 の実行者に使える助言者は Opus 5.5 など（model-migration.md:2187）。tool_choice で強制できないのでプロンプトで促す。beta 名と道具の型は要確認。

## この群が対象外にしたもの

- 1 時間 TTL のキャッシュと、max_tokens:0 の空打ちでキャッシュを温め続ける方法 — 本番では同じ Space の連続する呼び出しの 93% が 5 分以内に始まり、次の発言までの間隔も 63% が 5 分未満。1 時間 TTL は書き込みが 2 倍になり、書いたトークンの 6 割超が 5〜60 分あとに読まれて初めて得になる。空打ちは pg_cron で会話ごとに打つ仕組みが要り、Sonnet 5.5 では効果が小さい。TTL は定数にしておき、間隔の分布が変わったら替える。
- チャットでの task budget（task-budgets-2026-03-13） — 文書が対話のセッションでは使わないよう明記している。残量の知らせが道具の結果のたびに system 文として入り、Sonnet 5.5 が注入と疑う。費用は今ある 1 発言 5 ドルの上限と月次予算で止める（料金表を直せば正確になる）。人のいない Element 実行向けの検討は別ドメイン。
- fast mode（speed:'fast'） — Sonnet 5.5 では使えない（対象は Opus 5.5 / Opus 5 / Opus 4.8 と Fable 5.2 系）。Opus 5.5 でも単価が 2 倍で、切り替えるとキャッシュが切れる。
- チャットでの context editing（clear_tool_uses_20250919 / clear_thinking_20251015） — 消すたびにキャッシュ済みの会話を書き直すので、文書の実測でも節約より損が大きい。文脈の上限は compaction で足りる。Element 実行の既存の設定には触れない。
- count_tokens エンドポイントによる事前の計数 — サーバー道具（Web 検索、コード実行、道具の検索）を含む要求は数えられず、preserved thinking の検査も同じように掛かる。文脈の大きさは応答の usage から正確に無料で取れる。
- eager_input_streaming — 道具の入力を逐次受け取っても、チャットの画面はそれを表示しない。検証されない JSON が届くようになり、実行前の厳密な検査と不正な JSON の戻しを足す必要がある。大きな入力の道具を準備中であることは、tool_use ブロックの開始イベントだけで出せる。
- max_tokens を 64000 に上げる — 1 スライス 110 秒で書き切れる量を超える。本番の最大出力は 10,310 トークンで、16000 で足りている。長い出力は chat-slice-deadline の分割で受ける。
- message threads（message-threads-2026-08-12） — スレッドは 5 分で切れ、compaction と context editing が使えず、beta の集合や cache_control を途中で変えられない。Clayware は transcript を自分で持つのが決まりで、作り直しの道も別に要る。得られるのは送信量の削減だけ。
- オンデマンド compaction（compact-2026-09-04）とクライアント側の要約・切り詰め — しきい値の compaction で足りる。クライアント側で古いターンを要約して末尾を残す形や、後ろで要約して差し替える形は、残したターンの thinking が無効になる。別の要求を組む仕組みも増える。
- 会話途中の道具の変更（tool_addition / tool_removal、inline-tools） — 道具は凍結し、増えた分は defer_loading で足して道具の検索で見つけさせれば足りる。消えた連携は定義を残してエラーで答える。beta を 1 つ増やすほどの差が無い。
- チャットでの Haiku 5.5 — Web の道具が簡易版になり、コード実行が付かない（_shared/copilotTurn.ts:277-279、_shared/webTools.ts:10-17）。サーバー側の拒否フォールバックも無い。記憶の抽出など脇の呼び出しを Haiku に回す話は別ドメイン。
- 実行中の発言の受け付け（途中で割り込む・並べて待たせる） — 別ドメイン（チャットの入口）。transcript の形だけ決めておく: 途中の発言は、道具の結果の user メッセージの末尾に text ブロックとして足す（system メッセージや tool_result の中には入れない）。
- キャッシュの事前書き込み（pre-warm）と Batch — 呼び出しが続いている間は最初の実呼び出しがキャッシュを書くので、事前の書き込みは余分になる。Batch は対話に使えない。
