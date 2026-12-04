# Clay への Claude の Agentic 機能の移植計画（2026-12）

Claude（Messages API・Managed Agents・Claude Code・Agent SDK）の Agentic 機能を、インフラを足さずに Clay へ移植する計画。10 の機能群ごとに設計し、別のエージェントが反証で検証した結果を、実装の順に並べ直した。実装する AI はこの文書を起点にし、項目ごとの詳細は機能群のファイルを読む。

## 前提（必ず守る）

- **アプリの中で完結する。** 使えるのは web（Next.js）、Supabase（Postgres・RLS・Edge Functions・Vault・Realtime・pg_cron）、Anthropic の Messages API だけ。自前のサンドボックス・VM・キュー・ベクタ DB・ブラウザ群は作らない。Anthropic が API のパラメータとして提供するもの（code execution・web search / fetch・tool search・advisor・Files API・Agent Skills・compaction・context editing・キャッシュ・fallbacks）は使ってよい。PC の runner と Sprites のワークスペースを前提にしない。
- **既存の仕組みを流用する。** タスク表は Element・Sub-element・record_plan、質問は question tickets と Inbox、サブエージェントは Element の run、スキルはハーネス、定期実行は automations、記憶は memories。並行する別の仕組みを作らない。
- **P-32（権限ゼロ化）を守る。** オーナーが 2026-12-03 に決めた実験（ELE_ATHP-055、`_shared/approvalPolicy.ts` の `PERMISSION_ZERO = true`）で、承認・拒否の層は開けてある。追補で「制約を前提にせず、Clay が最大限自律実行し自己改善できる完全体に」と指示されている。承認カード・拒否・許可ルールを足す設計はこの計画から外した（下の「外したもの」）。残す線は機械ログ（P-22、`run_events`）だけで、どの変更も全操作がログに残ることを壊さない。
- **履歴は追記だけ。** モデルの応答ブロックは変えずに返し、system・tools・過去のメッセージを会話の途中で書き換えない。prompt cache と preserved thinking（Sonnet 5.5 / Opus 5.5。強制されるアカウントでは 400）がこれに依存する。変える必要があるときは `role:"system"` のメッセージを足す。
- **リポジトリの規則に従う。** `.claude/CLAUDE.md`（依存の向き、`hooks/` 経由の Supabase、migration の `to_regclass` ガード、日付は dateUtils、色はトークン、変更後に `npx tsc --noEmit` と `npm test`）。画面に触るときは clayware-design スキルを読む。Element を取って進めるときは clayware スキルを読む。
- **手元に Anthropic の API キーは無い。** API のパラメータを変える項目は、400 で断られたら元のリクエストで 1 回やり直して step を残す作りにし（EVO-04 の段階適用）、純粋関数の単体テスト（`web/tests`、vitest）と `bash .github/scripts/check-edge-functions.sh run-agent automations clayware-mcp`（CI と同じ deno check）で確かめ、本番は記録（`agent_runs`・`agent_run_steps`・`run_events`）で観察する。

## 設計の行番号について

設計の多くは `main` b63f2f53 を見て書かれ、行番号はその配置を指す。2026-12-04 の `main` 5e6697e2 で `run-agent/index.ts` は分割された。会話のドライバは `run-agent/clay/drivers/chat.ts`、Element の実行は `run-agent/clay/execute.ts`、ほかに `clay/drivers/{draft,heartbeat,promote}.ts`・`clay/runLifecycle.ts`・`clay/contextLoad.ts`。レビュー（「レビューで直した設計」）は新しい配置で確かめ直したものが多い。実装の前に必ずファイルを開き直し、関数名で探す。`_shared/` の大半は変わっていない。

## 本番の事実（2026-12-03 時点、設計の根拠）

- 会話: 78 件・発言 127・道具などの操作 545。エラーの出た会話 26 件（33%）。エラー 61 件のうち 33 件が、遅延読み込みの道具を定義を見ずに呼んだ引数違い（#1217 で対処）。
- Element の実行: エンジンが実際に回したのは 1 件。AI 担当の Element 152 件は外の Claude Code（MCP）が片付けている。開始を押す人がいないため（#1217 の startElementRuns で会話から始められるようにした）。
- automations 3 件（有効 0、発火 0）、plan mode 0、連鎖 0、検証の判定 0、質問票 0、PC 操作 0。接続テストに通っている連携は 8 件中 1 件。
- 会話の入力の実効単価は 100 万トークンあたり 1.1〜1.4 ドル（キャッシュ読み取りの一覧価格は 0.10）。履歴にキャッシュの印が無く、system の 2 つ目のブロックが発言ごとに変わるため。
- 「Request was aborted.」による会話の一時停止 3 件（#1217 で対処）。run-agent の 503 BOOT_ERROR も出ている（UND-10）。

## 済んだもの（PR #1217）

| 項目 | 状態 |
|---|---|
| `tools-01-schema-in-refusal` | 済（#1217）。runLoop の argumentsProblem で全道具を検査し、定義を添えて返す。残り: tool_reference を返す案は未採用（要確認のため）。 |
| `tools-02-core-and-signature-index` | 済（#1217 + Wave 2.4）。core 拡張・署名つき索引・全道具説明文（>=30字）および全トップレベル引数の説明文点検テスト。 |
| `CM-01` | 済（#1217 の共通の検査で代替）。連携の索引に署名、MCP のスキーマは必須と宣言済みの名前だけ検査。 |
| `UND-02` | 済（tools-01 / tools-02 と同じ）。 |
| `chat-container-capture` | 済（#1217）。streamContainerId で message_start / message_delta から拾う。 |
| `container-capture-fix` | 済（#1217、chat-container-capture と同じ）。 |
| `EVO-01` | 一部済（#1217）。isSliceAbort・minCallMs（実行 45 秒・会話 30 秒）・MAX_SLICE_ABORTS=2・aborted→timeout。残り: 打ち切った呼び出しの usage とサーバー道具の費用の記録、verifier が締切で黙って飛ぶ穴。 |
| `chat-slice-deadline` | 一部済（EVO-01 と同じ）。残り: 会話の 24 ターン上限が区切りごとに戻る問題（messageStartTurns）、会話の continuation の上限。 |
| `run-slice-guard` | 一部済（EVO-01 と同じ）。残り: verifier の呼び出しが同じ締切で打ち切られて検証を飛ばす穴。 |
| `EVO-02` | 一部済（#1217）。usageDelta で run_events の usage を uncached / cache_read / cache_write に分割、Sonnet 5.5 の cacheRead=0.1。残り: 6 か所の recordUsage を 1 つに、応答の model と stop_reason の記録、getRunEvidence の totals に cache_read_share。 |
| `pricing-usage-ledger` | 一部済（#1217）。Sonnet 5.5 の cacheRead=0.1。残り: 1 時間 TTL の書き込み 2 倍、Haiku 5.5 の 10 万トークン超の単価、usage.iterations の合算、会話の記憶取りの値付け。 |
| `D1` | 一部済（#1217）。startElementRuns（会話専用、1〜5 件、本人の権限で queued を作りエンジンに渡す、開いた run には始めない、受け取られなければ取り消す）。残り: workerId 指定、scopeNote・costCapUsd を結果に、専用カード。 |
| `UND-01` | 一部済（D1 と同じ）。 |
| `D2` | 済（#1217）。getRunReport を runEvidence.ts に追加（全入口、panel は core）。残り: listRuns の parent 絞り込み（委任に chain_scope を付けていないので不要になった）。 |

## 実装の順

波の中では上から順に進める。依存（「依存」欄）がある項目は、依存先を先に終える。一つの PR に入れるのは、一つの機能群の数項目まで。どの PR も、`run_events` に全操作が残ることと、履歴が追記だけであることを壊さない。

### 第 2 波 — 基盤の修理（費用・追記だけの履歴・今壊れている所）

| 順 | 項目 | 群 | 優先 | 規模 | 判定 | Claude の機能 | 状態 |
|---|---|---|---|---|---|---|---|
| 1 | [`chat-prefix-freeze`](2026-12-clay-agentic-port/chat-call.md#chat-prefix-freeze) | chat-call | P0 | L | needs_change | 接頭辞を変えない会話（system と tools の凍結、会話途中の role:'system' メッセージ）。prompt cachin… | 済（Wave 2.1） |
| 2 | [`CUX-00`](2026-12-clay-agentic-port/chat-ux.md#cux-00) | chat-ux | P0 | M | needs_change | セッション中は tools と system を変えない（prompt cache と preserved thinking の前提） | 済（Wave 2.1） |
| 3 | [`chat-request-v2`](2026-12-clay-agentic-port/chat-call.md#chat-request-v2) | chat-call | P0 | M | needs_change | 会話履歴の prompt caching（トップレベルの自動 cache_control と、前回の末尾への明示の読み出し点）、effort… | 済（Wave 2.1） |
| 4 | [`chat-wire-stable`](2026-12-clay-agentic-port/chat-call.md#chat-wire-stable) | chat-call | P1 | S | needs_change | 送った文字列をそのまま送り直す（履歴の直列化を安定させる） | 済（Wave 2.1） |
| 5 | [`memory-turn-block-append-only`](2026-12-clay-agentic-port/memory-skills.md#memory-turn-block-append-only) | memory-skills | P0 | M | needs_change | Claude Code の MEMORY.md 索引(常に見える1行ずつの索引、本文は必要時に読む)を、プロンプトキャッシュと preser… | 済（Wave 2.6） |
| 6 | [`EVO-03`](2026-12-clay-agentic-port/evals-observability.md#evo-03) | evals-observability | P0 | M | needs_change | prompt cache の接頭辞の安定と preserved thinking（append-only）の回帰検査。資料の prefix_… | 済（Wave 2.2） |
| 7 | [`EVO-04`](2026-12-clay-agentic-port/evals-observability.md#evo-04) | evals-observability | P0 | M | needs_change | 安全な段階適用（機能を会話の途中で切り替えない）。ベータ機能が 400 で断られたときの退避 | 済（Wave 2.2） |
| 8 | [`EVO-09`](2026-12-clay-agentic-port/evals-observability.md#evo-09) | evals-observability | P1 | S | needs_change | 本番での append-only とキャッシュの実測（thinking block-binding の報告、cache diagnostic… | 済（Wave 2.2） |
| 9 | [`run-request-freeze`](2026-12-clay-agentic-port/run-call.md#run-request-freeze) | run-call | P0 | M | needs_change | リクエストの形を 1 か所で組み立て、会話の間は prefix（system・tools）を動かさない規律。あわせて 400 が返ったときの… | 済（Wave 2.3） |
| 10 | [`run-tail-cache`](2026-12-clay-agentic-port/run-call.md#run-tail-cache) | run-call | P0 | S | needs_change | エージェントループ向けのプロンプトキャッシュ（system の明示ブレークポイント＋会話末尾の自動キャッシュ）と、キャッシュを壊さない co… | 済（Wave 2.3） |
| 11 | [`tools-03-result-size-discipline`](2026-12-clay-agentic-port/tools.md#tools-03-result-size-discipline) | tools | P0 | M | needs_change | 道具の結果の大きさの規律（送る前に大きさを決め、後から切らない。一覧は limit と続きの印を返す） | 済（Wave 2.4） |
| 12 | [`tools-05-frozen-toolset-and-tool-addition`](2026-12-clay-agentic-port/tools.md#tools-05-frozen-toolset-and-tool-addition) | tools | P1 | L | needs_change | 会話途中の道具の増減（tool_addition / tool_removal）と、「tools は最初に宣言し、エントリを書き換えない」規… | 済（Wave 2.1 + 2.4） |
| 13 | [`tools-15-tool-result-images-append-only`](2026-12-clay-agentic-port/tools.md#tools-15-tool-result-images-append-only) | tools | P2 | M | needs_change | 履歴を書き換えない画像の扱い（画像は tool_result の中に置き、バイトが変わらない参照で持つ。Files API の file_i… | 済（Wave 2.4） |
| 14 | [`D3`](2026-12-clay-agentic-port/delegation.md#d3) | delegation | P1 | S | needs_change | （土台の修理）休んでいる run を開いた run として扱う。人の動詞の門をエンジンに置く | 済（Wave 2.5） |
| 15 | [`CUX-01`](2026-12-clay-agentic-port/chat-ux.md#cux-01) | chat-ux | P0 | S | sound | セッションへの再接続（裏で走っているターンに戻る） | 済（Wave 2.5） |
| 16 | [`CUX-02`](2026-12-clay-agentic-port/chat-ux.md#cux-02) | chat-ux | P0 | M | needs_change | Stop / interrupt（押した時点で本当に止まる） | 済（Wave 2.5） |
| 17 | [`G6-stop-semantics`](2026-12-clay-agentic-port/governance.md#g6-stop-semantics) | governance | P1 | S | needs_change | interrupt（user.interrupt: 待ち行列を飛び越えて止める。エージェントは止まるだけ）と、止めたあと未実行の道具を実行し… | 済（Wave 2.5） |
| 18 | [`UND-10`](2026-12-clay-agentic-port/underused.md#und-10) | underused | P0 | S | needs_change | （基盤）デプロイの確認と起動失敗の扱い | 済（Wave 2.7） |
| 19 | [`UND-04`](2026-12-clay-agentic-port/underused.md#und-04) | underused | P0 | S | needs_change | モデル移行と単価の整合（model-migration / models） | 済（Wave 2.7） |
| 20 | [`UND-12`](2026-12-clay-agentic-port/underused.md#und-12) | underused | P1 | M | needs_change | Messages API の共通の呼び方（構造化出力・refusal・fallbacks・計量） | 済（Wave 2.7） |
| 21 | [`CM-02`](2026-12-clay-agentic-port/connectors-mcp.md#cm-02) | connectors-mcp | P0 | S | needs_change | MCP サーバへのサインイン直後に道具が使える（Claude のコネクタは認可が済むと道具一覧が出る） | 済（Wave 2.7） |
| 22 | [`CM-03`](2026-12-clay-agentic-port/connectors-mcp.md#cm-03) | connectors-mcp | P0 | M | needs_change | コネクタの状態を正直に示し、再接続したら元の会話に戻る（Claude の『Connect』→ 認可 → 同じ会話で続行） | 済（Wave 2.7） |
| 23 | [`CM-04`](2026-12-clay-agentic-port/connectors-mcp.md#cm-04) | connectors-mcp | P1 | M | needs_change | 会話の途中でコネクタが増減しても履歴を書き換えない（MCP の tools list_changed、Claude Code の『後から接続… | 済（Wave 2.1 + 2.4） |
| 24 | [`memory-tools-core-scope`](2026-12-clay-agentic-port/memory-skills.md#memory-tools-core-scope) | memory-skills | P0 | S | needs_change | memory tool の「いつでも読める・書ける」(/memories を常に view / create できる)。Claude Cod… | 済（Wave 2.6） |
| 25 | [`memory-capture-repair`](2026-12-clay-agentic-port/memory-skills.md#memory-capture-repair) | memory-skills | P0 | S | needs_change | Claude Code の auto-memory のうち「仕事の後に自動で残す」側。Clay の蒸留(finish / 着地)が実際に動く… | 済（Wave 2.6） |
| 26 | [`harness-index-in-context`](2026-12-clay-agentic-port/memory-skills.md#harness-index-in-context) | memory-skills | P0 | M | needs_change | Agent Skills の progressive disclosure(説明は常に文脈、本文は必要時に読む)と、説明による自動選択。PR… | 済（Wave 2.6） |
| 27 | [`EVO-01`](2026-12-clay-agentic-port/evals-observability.md#evo-01) | evals-observability | P0 | S | needs_change | 信頼性：時間切れを失敗にしない（Claude Code / Agent SDK は途中で切れても続きから進む）。スライス期限による中断を『続… | 済（Wave 2.1 + 2.3） |
| 28 | [`chat-slice-deadline`](2026-12-clay-agentic-port/chat-call.md#chat-slice-deadline) | chat-call | P0 | M | needs_change | ストリームと続き（continuation）の設計。110 秒のスライスの中でモデル呼び出しを安全に区切る | 済（Wave 2.1） |
| 29 | [`run-slice-guard`](2026-12-clay-agentic-port/run-call.md#run-slice-guard) | run-call | P0 | S | needs_change | 長い応答でリクエストが時間切れにならないための扱い（Claude 側の推奨はストリーミング。Edge Function の 110 秒の枠で… | 済（Wave 2.3） |
| 30 | [`EVO-02`](2026-12-clay-agentic-port/evals-observability.md#evo-02) | evals-observability | P0 | S | needs_change | コストとキャッシュの計測（usage.cache_read_input_tokens / cache_creation_input_toke… | 済（Wave 2.1） |
| 31 | [`pricing-usage-ledger`](2026-12-clay-agentic-port/chat-call.md#pricing-usage-ledger) | chat-call | P0 | S | needs_change | 料金表の修正と usage の内訳記録（キャッシュ書き込みの TTL 別、usage.iterations） | 済（Wave 2.1） |

### 第 3 波 — 分業と自律（任せる・待つ・聞く・続ける）

| 順 | 項目 | 群 | 優先 | 規模 | 判定 | Claude の機能 | 状態 |
|---|---|---|---|---|---|---|---|
| 1 | [`D1`](2026-12-clay-agentic-port/delegation.md#d1) | delegation | P0 | M | needs_change | Agent / Task ツール（別の文脈で動き、報告を返すサブエージェント）、バックグラウンドでの起動 | 済（Wave 3.1a） |
| 2 | [`D4`](2026-12-clay-agentic-port/delegation.md#d4) | delegation | P1 | L | needs_change | バックグラウンドのタスクが終わったら通知して続きを進める。Managed Agents の「spawn はすぐ返り、報告は後の coordi… | 済（Wave 3.1b） |
| 3 | [`D5`](2026-12-clay-agentic-port/delegation.md#d5) | delegation | P1 | M | needs_change | 動的ワークフロー（N 件に同じ手順を配ってまとめる）、TaskCreate / TaskList / TaskUpdate（共有のタスク一覧… | 済（Wave 3.1b） |
| 4 | [`D6`](2026-12-clay-agentic-port/delegation.md#d6) | delegation | P1 | S | needs_change | バックグラウンド完了の通知（待っていないタスク） | 済（Wave 3.1a） |
| 5 | [`D7`](2026-12-clay-agentic-port/delegation.md#d7) | delegation | P1 | M | needs_change | Explore サブエージェント（読むだけ・新しい文脈・報告だけを返す）。主ループと違う安いモデルに読む仕事を回す | 済（Wave 3.1b） |
| 6 | [`D8`](2026-12-clay-agentic-port/delegation.md#d8) | delegation | P1 | S | needs_change | SendMessage（前に任せた相手に追伸を送る） | 済（Wave 3.1a） |
| 7 | [`D9`](2026-12-clay-agentic-port/delegation.md#d9) | delegation | P1 | S | needs_change | 自律の度合いの設定（permission mode）。連鎖を実際に動かす | 済（Wave 3.1a） |
| 8 | [`D11`](2026-12-clay-agentic-port/delegation.md#d11) | delegation | P2 | S | needs_change | ScheduleWakeup / 一回きりの予定（cron に加えて） | 済（Wave 3.1b） |
| 9 | [`D12`](2026-12-clay-agentic-port/delegation.md#d12) | delegation | P2 | S | needs_change | Outcomes の max_iterations | 済（Wave 3.1a） |
| 10 | [`CUX-05`](2026-12-clay-agentic-port/chat-ux.md#cux-05) | chat-ux | P1 | M | needs_change | AskUserQuestion（選択肢つきの質問カード） | 未着手 |
| 11 | [`CUX-06`](2026-12-clay-agentic-port/chat-ux.md#cux-06) | chat-ux | P1 | M | sound | タスクリスト（TodoWrite）の固定表示 | 未着手 |
| 12 | [`CUX-08`](2026-12-clay-agentic-port/chat-ux.md#cux-08) | chat-ux | P1 | M | needs_change | サブエージェントへの委任と、その経過を親の会話で見る | 未着手 |
| 13 | [`CUX-15`](2026-12-clay-agentic-port/chat-ux.md#cux-15) | chat-ux | P2 | M | sound | 裏の仕事が終わった時の通知 | 未着手 |
| 14 | [`CUX-20`](2026-12-clay-agentic-port/chat-ux.md#cux-20) | chat-ux | P1 | S | sound | 実行の画面でも質問に答えられる・計画が見える（すでにある機能の出し方） | 未着手 |
| 15 | [`UND-05`](2026-12-clay-agentic-port/underused.md#und-05) | underused | P1 | S | needs_change | Skills（仕事のやり方の読み込み）とサブエージェントごとのモデル選択 | 未着手 |
| 16 | [`UND-06`](2026-12-clay-agentic-port/underused.md#und-06) | underused | P1 | M | needs_change | スケジュール実行（scheduled agents）と「今すぐ実行」 | 未着手 |
| 17 | [`UND-07`](2026-12-clay-agentic-port/underused.md#und-07) | underused | P1 | S | sound | タスクの状況確認（実行の一覧・ログ・待ちの確認） | 未着手 |
| 18 | [`UND-08`](2026-12-clay-agentic-port/underused.md#und-08) | underused | P1 | L | needs_change | 計画づくり（plan mode の計画）とタスクリストへの展開 | 未着手 |
| 19 | [`UND-09`](2026-12-clay-agentic-port/underused.md#und-09) | underused | P1 | S | needs_change | ワークフロー（依存のあるタスクを順に自動で進める） | 未着手 |
| 20 | [`UND-13`](2026-12-clay-agentic-port/underused.md#und-13) | underused | P2 | S | needs_change | メモリ（記憶の読み書き） | 未着手 |
| 21 | [`UND-14`](2026-12-clay-agentic-port/underused.md#und-14) | underused | P2 | S | needs_change | AskUserQuestion（選択肢つきの質問） | 未着手 |
| 22 | [`G2-undo-restore`](2026-12-clay-agentic-port/governance.md#g2-undo-restore) | governance | P1 | M | needs_change | Claude Code の checkpoint / rewind（変更を戻せるから編集は軽く通す、acceptEdits の前提） | 未着手 |
| 23 | [`G7-unbacked-claim-check`](2026-12-clay-agentic-port/governance.md#g7-unbacked-claim-check) | governance | P1 | S | needs_change | Stop hook（終わる前に条件を確かめ、満たさなければ続けさせる） | 未着手 |
| 24 | [`G8-permission-audit`](2026-12-clay-agentic-port/governance.md#g8-permission-audit) | governance | P2 | M | needs_change | evaluated_permission / evaluation（各呼び出しがどう判定されたかを記録に残す）と session viewe… | 未着手 |
| 25 | [`G13-midturn-message`](2026-12-clay-agentic-port/governance.md#g13-midturn-message) | governance | P2 | S | needs_change | 実行中に届いたメッセージの待ち行列（Managed Agents は順に処理、interrupt だけ先頭へ）と、途中の人の入力の渡し方 | 未着手 |
| 26 | [`EVO-05`](2026-12-clay-agentic-port/evals-observability.md#evo-05) | evals-observability | P1 | L | needs_change | Clay 自身の eval セット（固定の依頼の一覧 + 採点。資料 shared/evals/build-eval.md・eval-aud… | 未着手 |
| 27 | [`EVO-06`](2026-12-clay-agentic-port/evals-observability.md#evo-06) | evals-observability | P1 | M | needs_change | モデル応答の記録と再生（決定的なループ試験。PRODUCT.md 6.4『同じ記録を再生すると、ハーネスの試験になる』） | 未着手 |
| 28 | [`EVO-07`](2026-12-clay-agentic-port/evals-observability.md#evo-07) | evals-observability | P1 | M | needs_change | 道具呼び出しの冪等性（途中で落ちたターンをやり直しても書き込みを二重にしない） | 未着手 |
| 29 | [`EVO-08`](2026-12-clay-agentic-port/evals-observability.md#evo-08) | evals-observability | P1 | M | needs_change | 道具エラー率・コスト・キャッシュ命中の計測と表示（Console の使用量・セッションの見え方に当たるもの） | 未着手 |
| 30 | [`EVO-10`](2026-12-clay-agentic-port/evals-observability.md#evo-10) | evals-observability | P2 | M | needs_change | LLM judge による採点と、その較正（eval-audit の judge の項、Managed Agents Outcomes の … | 未着手 |

### 第 4 波 — Anthropic 側の道具を使い切る（実行・会話・画面）

| 順 | 項目 | 群 | 優先 | 規模 | 判定 | Claude の機能 | 状態 |
|---|---|---|---|---|---|---|---|
| 1 | [`run-code-execution`](2026-12-clay-agentic-port/run-call.md#run-code-execution) | run-call | P1 | M | needs_change | Element 実行での code execution（Python と Bash の sandbox）。container を継続のスライ… | 未着手 |
| 2 | [`run-sandbox-files`](2026-12-clay-agentic-port/run-call.md#run-sandbox-files) | run-call | P1 | M | needs_change | Files API へのアップロードと container_upload ブロック。保存済みの Excel・CSV・PDF・画像をコードで開… | 未着手 |
| 3 | [`run-file-blocks`](2026-12-clay-agentic-port/run-call.md#run-file-blocks) | run-call | P1 | M | needs_change | Files API の file_id で参照する画像・PDF の入力ブロック（PDF はページを見たまま読める）。履歴を書き換えずに済む。 | 未着手 |
| 4 | [`run-web-policy`](2026-12-clay-agentic-port/run-call.md#run-web-policy) | run-call | P1 | M | needs_change | web_search / web_fetch の宛先制限（allowed_domains / blocked_domains）と取得量の上限… | 未着手 |
| 5 | [`run-sources`](2026-12-clay-agentic-port/run-call.md#run-sources) | run-call | P1 | M | needs_change | Web 検索・取得の出典（citations に相当するもの）を、完了報告の主張と表示に結び付ける。 | 未着手 |
| 6 | [`run-effort-by-weight`](2026-12-clay-agentic-port/run-call.md#run-effort-by-weight) | run-call | P1 | S | needs_change | effort（output_config.effort）を仕事の重さに合わせる。 | 未着手 |
| 7 | [`run-skills`](2026-12-clay-agentic-port/run-call.md#run-skills) | run-call | P1 | S | needs_change | Messages API の Agent Skills（Anthropic 提供の pptx / xlsx / docx / pdf）。 | 未着手 |
| 8 | [`run-stream-draft`](2026-12-clay-agentic-port/run-call.md#run-stream-draft) | run-call | P2 | M | needs_change | ストリーミング（途中経過の表示）と、道具の入力の逐次ストリーム（eager_input_streaming）。 | 未着手 |
| 9 | [`run-advisor`](2026-12-clay-agentic-port/run-call.md#run-advisor) | run-call | P2 | M | needs_change | advisor tool（速いモデルが作業し、上位モデルに要所で相談する）。 | 未着手 |
| 10 | [`run-compaction`](2026-12-clay-agentic-port/run-call.md#run-compaction) | run-call | P2 | S | needs_change | サーバー側の compaction（古い文脈を要約して続ける）。 | 未着手 |
| 11 | [`run-fallbacks`](2026-12-clay-agentic-port/run-call.md#run-fallbacks) | run-call | P2 | S | needs_change | サーバー側の fallbacks（安全分類で断られたとき、同じ呼び出しの中で別モデルが続ける）。 | 未着手 |
| 12 | [`run-task-budget`](2026-12-clay-agentic-port/run-call.md#run-task-budget) | run-call | P2 | S | needs_change | task budget（モデルが自分の残りトークンを見て配分し、切られる前にまとめる）。 | 未着手 |
| 13 | [`tools-06-edit-grep-glob`](2026-12-clay-agentic-port/tools.md#tools-06-edit-grep-glob) | tools | P1 | M | needs_change | Claude Code の Edit（一意な文字列の部分置換）/ Grep（中身の検索）/ Glob（一覧）/ Read（範囲読み） | 未着手 |
| 14 | [`tools-07-parallel-safe-scheduling`](2026-12-clay-agentic-port/tools.md#tools-07-parallel-safe-scheduling) | tools | P1 | S | needs_change | 並列の道具呼び出しと結果の順序（読み取りは並列可、書き込みは順に。結果は 1 つの user メッセージで返す） | 未着手 |
| 15 | [`tools-08-run-code-execution-and-tables`](2026-12-clay-agentic-port/tools.md#tools-08-run-code-execution-and-tables) | tools | P1 | M | needs_change | code execution（Anthropic 側のサンドボックス）と Files API での生成物の取り出しを、Element run… | 未着手 |
| 16 | [`tools-09-files-into-sandbox`](2026-12-clay-agentic-port/tools.md#tools-09-files-into-sandbox) | tools | P1 | M | needs_change | Files API + code execution の container_upload（大きな表やファイルは文脈に流さず、サンドボックス… | 未着手 |
| 17 | [`tools-10-one-capability-table`](2026-12-clay-agentic-port/tools.md#tools-10-one-capability-table) | tools | P1 | M | needs_change | どの入口のエージェントも同じ道具箱を持つ（TodoWrite 相当の計画・進捗を含む） | 未着手 |
| 18 | [`tools-11-programmatic-tool-calling-reads`](2026-12-clay-agentic-port/tools.md#tools-11-programmatic-tool-calling-reads) | tools | P2 | M | needs_change | programmatic tool calling（コード実行のスクリプトから道具を呼び、中間結果を文脈に入れない） | 未着手 |
| 19 | [`tools-13-tool-examples`](2026-12-clay-agentic-port/tools.md#tools-13-tool-examples) | tools | P2 | S | sound | 道具定義に呼び出し例を付ける（Tool Use Examples） | 未着手 |
| 20 | [`tools-14-eager-input-streaming`](2026-12-clay-agentic-port/tools.md#tools-14-eager-input-streaming) | tools | P2 | S | needs_change | eager_input_streaming（大きな引数を生成しながら流す） | 未着手 |
| 21 | [`chat-thinking-binding`](2026-12-clay-agentic-port/chat-call.md#chat-thinking-binding) | chat-call | P1 | M | needs_change | preserved thinking の検査への対応（thinking-binding-controls、input_transformat… | 未着手 |
| 22 | [`chat-media-file-ids`](2026-12-clay-agentic-port/chat-call.md#chat-media-file-ids) | chat-call | P1 | M | needs_change | Files API（画像と PDF を file_id で渡す）。履歴の画像を差し替えない | 未着手 |
| 23 | [`chat-compaction`](2026-12-clay-agentic-port/chat-call.md#chat-compaction) | chat-call | P1 | M | needs_change | サーバー側の compaction（compact-2026-01-12、compact_20260112） | 未着手 |
| 24 | [`chat-progress-notes`](2026-12-clay-agentic-port/chat-call.md#chat-progress-notes) | chat-call | P1 | M | sound | thinking.display:'updates'（道具の合間の経過メモをチャットの進行中表示に出す） | 未着手 |
| 25 | [`chat-effort-toggle`](2026-12-clay-agentic-port/chat-call.md#chat-effort-toggle) | chat-call | P2 | M | sound | 発言ごとの effort（mid-conversation-output-config） | 未着手 |
| 26 | [`chat-model-choice`](2026-12-clay-agentic-port/chat-call.md#chat-model-choice) | chat-call | P2 | M | needs_change | モデルの選択（会話ごと。Element の ai_weight と同じ対応表） | 未着手 |
| 27 | [`chat-rewind`](2026-12-clay-agentic-port/chat-call.md#chat-rewind) | chat-call | P2 | M | sound | 巻き戻し（編集・やり直しを、履歴の先頭部分をそのまま残す形にする） | 未着手 |
| 28 | [`chat-context-meter`](2026-12-clay-agentic-port/chat-call.md#chat-context-meter) | chat-call | P2 | S | sound | 文脈の使用量の表示（token counting の代わりに応答の usage を使う） | 未着手 |
| 29 | [`chat-turn-reminder`](2026-12-clay-agentic-port/chat-call.md#chat-turn-reminder) | chat-call | P2 | S | needs_change | そのターンだけ効く注意書き（clear_at:'next_user_message' の system メッセージ） | 未着手 |
| 30 | [`CUX-04`](2026-12-clay-agentic-port/chat-ux.md#cux-04) | chat-ux | P1 | L | needs_change | メッセージのキューと steering（応答中に次の指示を送る）、run を保ったままの中断 | 未着手 |
| 31 | [`CUX-07`](2026-12-clay-agentic-port/chat-ux.md#cux-07) | chat-ux | P1 | M | needs_change | 進捗の表示（thinking の updates、道具とサーバー側道具の経過） | 未着手 |
| 32 | [`CUX-09`](2026-12-clay-agentic-port/chat-ux.md#cux-09) | chat-ux | P1 | S | sound | 会話の編集・やり直し・fork | 未着手 |
| 33 | [`CUX-10`](2026-12-clay-agentic-port/chat-ux.md#cux-10) | chat-ux | P1 | M | needs_change | モデルと effort の選択 | 未着手 |
| 34 | [`CUX-11`](2026-12-clay-agentic-port/chat-ux.md#cux-11) | chat-ux | P1 | S | needs_change | コンテキストと費用のメーター | 未着手 |
| 35 | [`CUX-12`](2026-12-clay-agentic-port/chat-ux.md#cux-12) | chat-ux | P1 | M | needs_change | スラッシュコマンド（Skills を名前で呼ぶ） | 未着手 |
| 36 | [`CUX-13`](2026-12-clay-agentic-port/chat-ux.md#cux-13) | chat-ux | P1 | M | sound | @ メンションで文脈を固定する | 未着手 |
| 37 | [`CUX-14`](2026-12-clay-agentic-port/chat-ux.md#cux-14) | chat-ux | P1 | S | sound | Web の出典（citations / sources）の表示 | 未着手 |
| 38 | [`CUX-16`](2026-12-clay-agentic-port/chat-ux.md#cux-16) | chat-ux | P1 | S | sound | 生成したファイルの表示（成果物カード） | 未着手 |
| 39 | [`CUX-17`](2026-12-clay-agentic-port/chat-ux.md#cux-17) | chat-ux | P2 | M | needs_change | 添付ファイルの持ち方（会話に残る・やり直しで送り直せる） | 未着手 |
| 40 | [`CUX-18`](2026-12-clay-agentic-port/chat-ux.md#cux-18) | chat-ux | P2 | S | sound | 会話の検索（本文まで） | 未着手 |
| 41 | [`CUX-19`](2026-12-clay-agentic-port/chat-ux.md#cux-19) | chat-ux | P2 | S | sound | キーボード操作 | 未着手 |
| 42 | [`CUX-21`](2026-12-clay-agentic-port/chat-ux.md#cux-21) | chat-ux | P2 | M | needs_change | ライブ更新（ポーリングをやめ、変化の合図で読む） | 未着手 |
| 43 | [`clay-instructions`](2026-12-clay-agentic-port/memory-skills.md#clay-instructions) | memory-skills | P1 | M | needs_change | CLAUDE.md(常に読み込む指示。プロジェクト単位と個人単位)と、subagent 定義の system prompt。 | 未着手 |
| 44 | [`memory-verbs-auto-memory`](2026-12-clay-agentic-port/memory-skills.md#memory-verbs-auto-memory) | memory-skills | P1 | M | needs_change | memory tool の create / str_replace / delete / rename と、Claude Code の a… | 未着手 |
| 45 | [`memory-search-lexical`](2026-12-clay-agentic-port/memory-skills.md#memory-search-lexical) | memory-skills | P1 | S | needs_change | memory tool の view(/memories を確実に引ける)に当たる、検索の当たりやすさ。 | 未着手 |
| 46 | [`harness-skill-format-and-import`](2026-12-clay-agentic-port/memory-skills.md#harness-skill-format-and-import) | memory-skills | P1 | M | needs_change | SKILL.md(frontmatter の name / description、本文、同じフォルダの参考資料)と、公開されている Ski… | 未着手 |
| 47 | [`harness-slash-invocation`](2026-12-clay-agentic-port/memory-skills.md#harness-slash-invocation) | memory-skills | P1 | M | needs_change | Claude Code の /skill-name(人が名前で呼ぶ)。PRODUCT.md §6.2 の 3。 | 未着手 |
| 48 | [`harness-evals-reachable`](2026-12-clay-agentic-port/memory-skills.md#harness-evals-reachable) | memory-skills | P1 | M | needs_change | skill-creator の evals(Skill を試験例で確かめて直す)。 | 未着手 |
| 49 | [`anthropic-prebuilt-skills-in-chat`](2026-12-clay-agentic-port/memory-skills.md#anthropic-prebuilt-skills-in-chat) | memory-skills | P2 | M | needs_change | Agent Skills(Anthropic 製の pptx / xlsx / docx / pdf)を Messages API の co… | 未着手 |
| 50 | [`CM-05`](2026-12-clay-agentic-port/connectors-mcp.md#cm-05) | connectors-mcp | P1 | S | needs_change | 道具の実行をどの入口でも同じ記録に残す（Claude の hooks / 監査ログ相当。権限と実績が入口で変わらない） | 未着手 |
| 51 | [`CM-06`](2026-12-clay-agentic-port/connectors-mcp.md#cm-06) | connectors-mcp | P1 | M | needs_change | コネクタの健全性を先に知らせる（Claude の『Reconnect』表示。仕事が失敗する前に切れを知る） | 未着手 |
| 52 | [`CM-07`](2026-12-clay-agentic-port/connectors-mcp.md#cm-07) | connectors-mcp | P1 | S | needs_change | MCP の道具結果をそのまま受け取る（画像、structuredContent、埋め込みリソース、リソースへのリンク） | 未着手 |
| 53 | [`CM-08`](2026-12-clay-agentic-port/connectors-mcp.md#cm-08) | connectors-mcp | P1 | S | needs_change | MCP の tool annotations を権限の判断に使う（readOnlyHint / destructiveHint / idem… | 未着手 |
| 54 | [`CM-09`](2026-12-clay-agentic-port/connectors-mcp.md#cm-09) | connectors-mcp | P1 | M | needs_change | コネクタの提案（Claude の suggest connectors / レジストリ検索） | 未着手 |
| 55 | [`CM-10`](2026-12-clay-agentic-port/connectors-mcp.md#cm-10) | connectors-mcp | P1 | L | needs_change | MCP サーバの OAuth（Claude のコネクタは URL を入れるだけでサインインに進む） | 未着手 |
| 56 | [`CM-11`](2026-12-clay-agentic-port/connectors-mcp.md#cm-11) | connectors-mcp | P2 | M | needs_change | MCP の resources（list / read）を読める文脈にする（Claude Code の @ でリソースを指す機能） | 未着手 |
| 57 | [`CM-12`](2026-12-clay-agentic-port/connectors-mcp.md#cm-12) | connectors-mcp | P2 | M | sound | MCP の prompts（サーバが配る手順）をハーネスの入口にする（Claude Code のスラッシュコマンド相当） | 未着手 |
| 58 | [`CM-14`](2026-12-clay-agentic-port/connectors-mcp.md#cm-14) | connectors-mcp | P2 | S | needs_change | MCP クライアントの堅さと、道具一覧の変化の検知（listChanged をポーリングで代替） | 未着手 |
| 59 | [`CM-15`](2026-12-clay-agentic-port/connectors-mcp.md#cm-15) | connectors-mcp | P2 | M | needs_change | 重い作業を外のエージェントに渡す（サブエージェント / サンドボックス相当を、Clayware が何もホストせずに得る） | 未着手 |
| 60 | [`EVO-12`](2026-12-clay-agentic-port/evals-observability.md#evo-12) | evals-observability | P2 | M | needs_change | 使用量と記録の設定を人が見て変えられる（Console の使用量・上限に当たるもの） | 未着手 |
| 61 | [`UND-11`](2026-12-clay-agentic-port/underused.md#und-11) | underused | P2 | M | needs_change | チェックポイント / 巻き戻し（書き込みの取り消し） | 未着手 |

「判定」は反証レビューの結果。sound はそのまま、needs_change は詳細の「レビューで直した設計」に従う。

## 外したもの

### P-32 に反するため（承認・拒否を足す）

| 項目 | 群 | 内容 |
|---|---|---|
| `CUX-03` | chat-ux | 権限の確認（破壊的な操作は実行前に人が承認） |
| `G1-chat-destructive-approval` | governance | PreToolUse の ask / permission rule の既定（破壊的な操作は実行前に確認、入力に結び付いた承認）。Managed Agents の always_ask + user.… |
| `G10-session-mode` | governance | permission mode の会話ごとの切り替え（default / acceptEdits / plan / auto / bypass を Shift+Tab で） |
| `G11-harness-permissions` | governance | Skill / subagent の allowed-tools・disallowedTools（その仕事で使ってよい道具を定義側が絞る）、skill に付く hooks |
| `G12-untrusted-raise` | governance | 道具の結果は指示ではなく資料として扱う（auto の評価も、tool result・取得したページ・MCP の応答には重みを与えない） |
| `G3-space-tool-rules` | governance | permission rules（allow / ask / deny を道具ごと・引数パターンごとに。deny が最優先、設定は管理者）と「今後は聞かない」 |
| `G4-chat-breakers` | governance | 暴走の歯止め（Claude Code の hooks で作る rate / loop guard、Managed Agents の session budget に相当する「間違った実行を止める」層） |
| `G5-chat-plan` | governance | plan mode（EnterPlanMode / ExitPlanMode: 読み取りは本物、書き込みは計画を承認してから。計画の承認は一回） |
| `G9-approve-with-edit` | governance | 承認時の入力の修正（Agent SDK の canUseTool が返す updatedInput。名前は同梱の資料に無いので要確認）と、承認者の一言 |
| `UND-03` | underused | 権限ルール（ask）と hooks の PreToolUse |
| `tools-04-chat-delete-approval` | tools | 戻せない操作を専用の道具にして人の確認で止める（agent-design.md「Security boundary」）、Claude Code の permission rules |

P-32 の実験が終わり、オーナーが承認の層を戻すと決めたら、詳細ファイルの設計がそのまま使える。

### 反証レビューで却下されたもの

| 項目 | 群 | 却下の理由 |
|---|---|---|
| `CM-13` | connectors-mcp | 今は capabilities:{} を送っている（integrationClient.ts:310）。MCP では、capability を名乗らないクライアントにサーバは elicitation を送らない（MCP 仕様。同梱ドキュメントに記載なし、要確認）。設計は『名乗ったうえで常に cancel を返す』だが、名乗らない場合と比べて得られるのは message の文面だけ。そのために SSE の逐次読みと、tool 呼び出しの途中での応答の POST を作ることになる / elicitation は、引数で渡せない入力のための仕組み。『答えを引数に入れて呼び直す』が成り立つ道具はほとん… |
| `D10` | delegation | 『一段だけ』を自分で破る。チャット（coordinator）が D1 で delegate の Element を始めると、その run が coordinator になって Sub-element の run を始める。チャット → delegate の run → Sub-element の run で二段。Managed Agents は depth>1 を作成時に断る（managed-agents-multiagent.md:110, 509）。設計の除外項目『多段の委任』とも矛盾する。 / 同じ役が 2 つ既にある。本番の駆動エンジンは、根の Element とその Sub-elem… |
| `EVO-11` | evals-observability | 同じことをする仕組みがすでにある。driveEngine.ts は status=paused かつ error のある run を resume し、drive_attempts / last_drive_at で 3 回まで数えて、上限で failed / blocked に閉じる（driveEngine.ts:22-31, :213-217, :262-296。automations/index.ts:87 から呼ぶ）。別の failurePolicy パスを作ると、同じ run を 2 つのパスが再開する / driveEngine は drive_engagements の集合の中し… |
| `EVO-13` | evals-observability | 設計自身が『使う人がまだいない』と書いている。受け口（OTLP のバックエンド）は除外しているので、出力を読む相手がいない / 属性名の対応（opentelemetry.md:401-404。input_tokens はキャッシュ込み、cache_read / cache_write は別）は、EVO-02 の usage_delta がすでに同じ定義で持っている |
| `chat-refusal-fallback` | chat-call | 本番で拒否は 0 件。 / フォールバック先の Claude Sonnet 5 は会話途中の role:'system' を受け付けない（prompt-caching.md の Mid-conversation system messages）。prefix-freeze の後は全会話に role:'system' が入るので、フォールバックが働く場面で断られる見込みが高い。 / フォールバックすると、Sonnet 5.5 の thinking を失ったまま約 1 時間その会話が続く。 |
| `memory-dream-consolidation` | memory-skills | 本番の記憶は8行で、効果の出る量が無い。新しい表・列・Inbox カードの L に見合わない / 「Dreams」は同梱資料に API の記述が無い（設計でも要確認） / merge と archive の提案は、今ある supersede・promotion_drafts・設定画面の昇格と重なる |
| `tools-12-strict-internal-tools` | tools | 同梱文書は structured outputs（strict tool use を含む）を「Incompatible with: Citations (returns 400 error)」としている（tool-use-concepts.md の Structured Outputs › Important Notes）。chat も run も毎回 web_search_20260209 / web_fetch_20260209 を付けていて（copilotTurn.ts:277-279、execute.ts:2585）、検索の答えには引用が付く。strict の道具を同じリクエストに入れ… |

### 各群が対象外にしたもの

- **権限・停止・監査**: 自動モードの分類器（書き込みを依頼に照らして安いモデルで判定し、allow を出す）と Managed Agents の permission_policy: auto（permission_policy は Managed Agents のセッションがサーバーで動かす道具にだけ効き、Clay の自前ループ（Messages A…）；bypassPermissions / dontAsk を新しいモードとして足す（free が既にその位置にあり、聞かずに走ったものはポリシー承認として必ず記録される。記録を残さないモードは「操作の履歴」「実行する内容に結び付いた承認」に反す…）；hooks のうち、シェルコマンド・HTTP・プロンプト / エージェント型の hook、入力を書き換える hook、PreCompact（シェルは実行環境（サンドボックス）が要る。HTTP は任意の送信先へ中身を出す道になり、送信先の制限に反する。モデルで評価する hook は呼び出しごとの費用と…）；個人の設定で Space の決まりを緩める（ユーザー単位の allow ルール）（決まりは Space の owner が持ち、見られる範囲と権限はチームで共有する。個人ができるのは厳しくする方向だけ（G10）。）；連携を Anthropic の MCP connector（mcp_servers パラメータ）に載せ替える（道具の呼び出しがモデル呼び出しの中で実行され、ループの実行の継ぎ目を通らない。入力ハッシュに結び付いた承認、deny の再確認、breaker、呼び出し記録、v…）；OpenTelemetry の出力と Console の session viewer（OTLP を受けるバックエンドが要る（新しい設備）。session viewer は Managed Agents のセッション専用。アプリ内では run_ev…）；会話全体の巻き戻し（checkpoint で DB の状態を戻す）と OS レベルのサンドボックス（共有データをある時点へ一括で戻すと他の人の変更も消える。戻すのは対象ごと（Element の復元、ファイルの版、連携の undo 宣言）にする。サンドボックスは…）；チャットでの連携書き込みの補償パス（失敗・却下のあと自動で巻き戻しを出す）（本番に undo を宣言した manifest コマンドが無く、write_compensations は 0 行。先に G1・G2・G4 で実際の書き込みと記…）；承認を却下したときの理由を tool_result から外に出す変更（Managed Agents の deny_message も却下された tool result として渡す設計で、今の形（decision.ts:167-17…）
- **委任・サブエージェント・自律**: Managed Agents API そのもの（sessions / environments / multiagent の thread / define_outcome）を Clay のエンジンとして使う（Anthropic 側で動くので設備は要らないが、Clayware のエンジンと並ぶ別物になる。RLS で見える範囲を決める、承認を入力のハッシュに結び付ける、…）；サブエージェントがさらにサブエージェントを呼ぶ多段の委任、常駐する対等なエージェント同士のやり取り（Agent Teams）（Managed Agents も一段だけ。多段は費用と責任の所在が追えなくなる。依存の連鎖（advanceFrom、深さ 8）が「次の仕事へ渡す」役を既に持って…）；待っていない子 run が終わるたびに、人のいない会話のターンを自動で起こす（人がいないのにモデルの費用が出続ける。awaitRuns で明示的に待った場合だけ再開し（D4）、それ以外は通知と次の発言での事実の通知（D6）にする。）；結果を届けるために assistant のターン（tool_use）をエンジンが作って履歴に差し込む（モデルのブロックをそのまま返す決まりと preserved thinking を壊す。届ける経路は tool_result（待った場合）と、user メッセージ…）；数百件に配る無制限のワークフロー、Message Batches API での配布（1 件が 1 本の Edge Function の連なりになり、同時数と月予算が先に尽きる。上限は 1 回 20 件・同時 5 件（D5）。Batches は道…）；worktree の分離、バックグラウンドの shell、shell の出力を見張る Monitor（サンドボックスが要る。PC runner と Sprites の作業場は必須にしない前提なので、サブエージェントの土台にもしない。見張りは awaitRuns・…）；Element の画面ごとに「この run と話す」汎用チャットを置く（実装ルール 10（汎用の AI の入口は Agent 画面だけ）に反する。run への追伸は Element のコメントと reply run（D8）、質問への…）；explore の入れ子ループに連携（Gmail など）の読み取りや書き込みを渡す（連携の呼び出しは承認の門と chain の事実を通る必要があり、入れ子に通す設計が別に要る。連携を使う仕事は Element run（D1）に任せる。）；質問票にチャットの Clay が代わりに答える（answer は人だけの入口（dispatch.ts:53-60）。Clay は「Inbox に質問が来ている」と伝えるだけにする。）
- **Element 実行の呼び出しと Anthropic 側の道具**: Message Batches（記憶の蒸留・verifier の較正・週次の分析）（tick でのポーリングはできる（pg_cron が毎分 automations を呼ぶ。batch id を置くテーブルを 1 つ足し、ended を確かめて…）；実行での per-message effort（途中で effort を変える system メッセージ）（変更が効くのは「新しい入力のある user ターン」から。実行の user ターンは道具の結果だけなので、ループの中では効かない（同梱 model-migrat…）；実行での文書の citations（document ブロックの citations: enabled）（citations は応答の text ブロックに付く。実行の成果は finish と save_artifact の道具入力で、text ではないので届かない…）；カスタム Skills（container.skills の type: custom）（仕事のやり方はハーネスが持ち、保存時に検査され、実行の最初のメッセージに入る。同じ内容を Anthropic 側にもう 1 つ置くと正本が 2 つになる。Ant…）；MCP connector（mcp_servers と mcp_toolset）（連携の呼び出しがモデル呼び出しの内側で実行され、Clayware の承認（入力のハッシュに結び付く）・コマンド権限・連鎖の範囲・Vault の資格情報の扱いを通…）；programmatic tool calling（コードから Clayware の道具を呼ぶ）（コードの途中で止まった container が人の承認を待つことになるが、承認は数日かかりうる。保留中は user メッセージに tool_result しか置…）；computer use / ブラウザ操作の道具（操作される側の環境（VM かブラウザ）を自前で持つ必要がある。Clayware には人の PC の runner（pc_*）が任意の機能として既にあり、必須には…）；message threads（会話をサーバーに預けて差分だけ送る）（ベータで、compaction・大半の context editing・Batches と併用できない。best-effort なので結局こちらで全履歴を持つ。…）；fast mode（Opus 5.5 だけ・倍の単価。実行は人が待たない仕事で、遅さの原因は 110 秒の枠と区切り。費用の上限（$5）に対して割に合わない。）；自前の sandbox / VM での bash・text editor 道具（実行環境を自前で持つ必要がある（重いインフラ）。ワークスペース（vm_*）は定義が宣言したときだけの任意機能のまま。計算とファイル作成は Anthropic 側…）
- **会話と実行の画面**: 会話の枝分かれツリー（1 つのメッセージに複数の版を持ち、◀▶ で切り替える）（保存済み会話は 1 本の jsonb で、書き手はエンジンだけという作りを崩す。fork を別の会話として作る（CUX-09）方が、既存の一覧・フォルダ・run…）；開いている画面を自動で文脈に入れる／画面ごとのチャット（決まり 10（汎用の AI は Agent 画面だけ、会話は開いている画面に結び付けない）に反する。代わりに人が @ で名指しする（CUX-13）。）；トークン単位の SSE をブラウザへ直接流す（Edge Function は 110 秒ごとに切れて自分を呼び直すので、つなぎっぱなしの接続は途中で切れる。step に書いて合図で読む今の形（CUX-21）…）；子の実行が終わったら、人がいなくてもチャットが自分で次のターンを始める（人の操作なしに費用が発生し、承認の境界も曖昧になる。知らせはキューに積み、次に人が話した時に読む（CUX-08）。自動で続ける仕事は Element の依存の鎖…）；チャットの中の live プレビュー（Artifacts 風の HTML / React 実行ペイン）（生成ウィジェット（GeneratedAppWidget）と Artifacts のファイルがその役を持っている。チャットではファイルのカードから開く（CUX-1…）；ブラウザ操作・シェルの live 画面をチャットに出す（PC ランナーや作業用マシンが前提になる。それらは任意の機能のままにし、チャットの必須にしない。）；AskUserQuestion の複数選択と、複数の質問をまとめた入力フォーム（チケットの形は単一選択＋自由記述。複数選びたい時は自由記述で足りる。必要になったらチケットに項目を足す話で、チャットだけ別の形を作らない。）；会話の途中でのモデル切り替え（同じ run のまま）（prompt cache も thinking ブロックもモデルに結び付く。切り替えは新しい run として扱う（CUX-10）。）；対話のチャットに task budget を付ける（参照文書が、対話セッションでは使わないよう明記している（道具の結果の後に毎回カウントが入り、Sonnet 5.5 が注入と疑う）。費用は effort と 1 …）；Managed Agents のセッションをチャットの裏側に使う（agent_runs / steps / 入力ハッシュに結び付いた承認 / RLS と二重になる。Clayware の記録の外に会話の正本ができてしまう。）；会話の共有リンク・チームで同じ会話を見る（ai_sessions は本人だけのもの。チームに残すものは Note・Element・ファイルに書く、という製品の作りに合わせる。）；回答への 👍 / 👎（今の利用量（78 会話）では学習材料にならない。実行の良し悪しは検証の判定と成果の記録がすでに持っている。）；音声入力・読み上げ（今回の「エージェント機能の移植」の外。OS の音声入力で足りる。）
- **道具の層**: Anthropic 定義の client 側 bash / text editor（bash_20250124、text_editor_20250728）（実行先のファイルシステムとサンドボックスを自前で持つ必要がある（重いインフラ）。計算は Anthropic 側の code execution、Clayware…）；computer use（computer_toolset_20260801）（デスクトップ環境が要る。任意の PC runner（pc_*）を必須にしてはいけない。）；MCP connector（mcp_servers + mcp_toolset、ベータ mcp-client-2025-11-20）で自前の連携クライアントを置き換える（呼び出しがモデル呼び出しの中で Anthropic 側から行われるので、1 件ごとの承認（入力ハッシュ）、遮断器、verify の読み返し、補償の記録を挟めない…）；開いている画面に合わせて道具を先に読み込む（画面の文脈で tool_addition）（CLAUDE.md の実装ルール 10「Agent 画面の会話は、開いている画面に結び付けない」に反する。）；道具の検索を正規表現版（tool_search_tool_regex_20251119）に替える（本番の検索は道具名で引けている。失敗の原因は検索の質ではなく検索をしないことなので、効果が小さい。道具の name の値も同梱文書に無い。）；tool_choice で道具を強制する / disable_parallel_tool_use で直列にする（Claude Sonnet 5.5 は any / tool の強制が 400。直列化は速度を落とすだけで、順序の問題は tools-07 で解く。）；SDK の tool runner（betaTool / betaZodTool）で agentLoop を置き換える（承認の休止、質問の休止、finish の検証、スライスの継続は agentLoop.ts が持っている。runner を入れると同じ役の輪が 2 つになる。）；Agent Skills（container.skills の pptx / xlsx / docx / pdf）と advisor tool、memory tool（/memories ディレクトリ）（道具の層ではなく、スキル（ハーネス）・モデル・記憶のドメインで決める。記憶は memories テーブルと recall_memory / remember が…）；pc_*（ブラウザ）と vm_*（仮想マシン）を chat にも出す（任意の資産で、本番の asset_calls は 0 件。共有する能力の表には入れず、Element run で「あるときだけ」のままにする。）；chat から Element の実行を始める道具、chat での ask_question の形（必要だが、サブエージェント（Element run）と質問チケットのドメインで設計する。tools-10 の表に欄だけ用意する。）
- **会話のモデル呼び出しとコンテキスト**: 1 時間 TTL のキャッシュと、max_tokens:0 の空打ちでキャッシュを温め続ける方法（本番では同じ Space の連続する呼び出しの 93% が 5 分以内に始まり、次の発言までの間隔も 63% が 5 分未満。1 時間 TTL は書き込みが 2…）；チャットでの task budget（task-budgets-2026-03-13）（文書が対話のセッションでは使わないよう明記している。残量の知らせが道具の結果のたびに system 文として入り、Sonnet 5.5 が注入と疑う。費用は今あ…）；fast mode（speed:'fast'）（Sonnet 5.5 では使えない（対象は Opus 5.5 / Opus 5 / Opus 4.8 と Fable 5.2 系）。Opus 5.5 でも単価が…）；チャットでの context editing（clear_tool_uses_20250919 / clear_thinking_20251015）（消すたびにキャッシュ済みの会話を書き直すので、文書の実測でも節約より損が大きい。文脈の上限は compaction で足りる。Element 実行の既存の設定に…）；count_tokens エンドポイントによる事前の計数（サーバー道具（Web 検索、コード実行、道具の検索）を含む要求は数えられず、preserved thinking の検査も同じように掛かる。文脈の大きさは応答の…）；eager_input_streaming（道具の入力を逐次受け取っても、チャットの画面はそれを表示しない。検証されない JSON が届くようになり、実行前の厳密な検査と不正な JSON の戻しを足す必要…）；max_tokens を 64000 に上げる（1 スライス 110 秒で書き切れる量を超える。本番の最大出力は 10,310 トークンで、16000 で足りている。長い出力は chat-slice-dead…）；message threads（message-threads-2026-08-12）（スレッドは 5 分で切れ、compaction と context editing が使えず、beta の集合や cache_control を途中で変えられな…）；オンデマンド compaction（compact-2026-09-04）とクライアント側の要約・切り詰め（しきい値の compaction で足りる。クライアント側で古いターンを要約して末尾を残す形や、後ろで要約して差し替える形は、残したターンの thinking …）；会話途中の道具の変更（tool_addition / tool_removal、inline-tools）（道具は凍結し、増えた分は defer_loading で足して道具の検索で見つけさせれば足りる。消えた連携は定義を残してエラーで答える。beta を 1 つ増や…）；チャットでの Haiku 5.5（Web の道具が簡易版になり、コード実行が付かない（_shared/copilotTurn.ts:277-279、_shared/webTools.ts:10-…）；実行中の発言の受け付け（途中で割り込む・並べて待たせる）（別ドメイン（チャットの入口）。transcript の形だけ決めておく: 途中の発言は、道具の結果の user メッセージの末尾に text ブロックとして足す…）；キャッシュの事前書き込み（pre-warm）と Batch（呼び出しが続いている間は最初の実呼び出しがキャッシュを書くので、事前の書き込みは余分になる。Batch は対話に使えない。）
- **コネクタと MCP**: Anthropic ホストの MCP connector（mcp_servers + mcp_toolset、beta mcp-client-2025-11-20）で Space の接続を呼ぶ（Anthropic 側が MCP サーバに接続して道具を実行するので、Clay の実行前の継ぎ目（manifest の deny / ルール、入力ハッシュに結び…）；Managed Agents の MCP（vault の資格情報 + always_ask の tool_confirmation）へ実行を移す（承認の継ぎ目は得られるが、セッション・イベント・vault という別の実行基盤になり、Clayware の transcript（追記のみ）、Supabase …）；stdio / ローカルの MCP サーバ（サーバを動かす機械が要る。Clayware は接続をクラウドから呼ぶ（connectorDirectory.ts:4-5 でも packages を除いている）…）；サーバからの常時ストリーム（GET の SSE、list_changed の通知、resources/subscribe）（Edge Function は 110 秒で終わり、接続を保てない。常駐プロセスは新しいインフラになる。代わりに 15 分の計画キャッシュと差の表示（CM-14…）；MCP の sampling（サーバが Clay のモデルに生成を頼む）と roots（sampling は第三者のサーバが Space の費用と文脈でモデルを動かせることになり、費用の上限と『AI に見せるものは RLS が決める』規則の外に出る…）；elicitation に、承認の外で値を渡して accept する（承認は呼び出しの入力のハッシュに結び付く。実行中に別経路で値を足すと、承認した内容と実際に送った内容がずれる。CM-13 のとおり、断って引数で呼び直す形だけを…）；新しく現れたサーバの道具を manifest に自動で足す／任意のサーバの readOnlyHint を信じる（manifest が名指しした操作だけを出す、vetted な接続だけ読み取りと認める、という今の規則（integrationClient.ts:233-237…）；Claude Code の dispatcher を製品機能として Clayware がホストする／外部ランナーを必須にする（dispatcher は開発者の Mac で Claude Code を起動する常駐で、ホストすればサンドボックスの運用そのものになる。必須にすると、外の契約や…）；接続カードからの自動再開（接続が済んだら待っていた仕事を勝手に続ける）（接続は別の理由でも起きるので、古い頼みで勝手に動くおそれがある（ConnectRequestCard.tsx:41-46 の方針）。対外的な操作の開始は人の操作…）
- **評価・観測・信頼性**: OpenTelemetry の SDK tracing / API tracing を OTLP バックエンドへ送る（受け口になるバックエンド（Datadog、Honeycomb、Jaeger など）が要る。アプリの外の設備になるので入れない。代わりに run_events を…）；CI で実モデルを呼ぶ eval（CI に API キーが無く、置かない前提。CI は純粋な試験（EVO-03、EVO-06）だけ、実モデルの eval は本番の Edge Function を…）；リクエスト本文をまるごと DB に取って diff する（資料の capture + prefix_diff.py / drop_block_probe.py の運用）（run_events は『引数は要約だけ、値は入れない』が決まり（runEvents.ts:7-13）。実会話の本文を別に溜めるとその決まりと RLS の考え方…）；eval 専用の画面・ダッシュボードのページ（『画面はサイドバーから開けるものだけ。一覧のためだけの画面は作らない』『汎用の AI の入口は Agent 画面だけ』に反する。結果はケースの Element …）；Managed Agents のセッションや Outcomes を eval の実行役・採点役にする（エンジンを別のホスト型ランタイムに置き換えることになる。Clay のドライバを通さない eval は本番の構成を測らない。採点 → 差し戻しは既存の verif…）；Message Batches API で eval を半額で回す（チャットドライバは 1 ターンごとに道具を実行して次を呼ぶので、バッチに載らない。judge の呼び出しだけなら載るが、20 件規模では待ち時間に見合わない。）；Admin API の使用量・コストのレポートを台帳にする（組織の管理者キーが別に要り、組織全体の合算で Space ごとに分けられない。Space 単位の数字は usage イベントで足りる（EVO-02）。）；eval 用の別キュー・別ワーカー（新しい設備になる。起動は run-agent、採点は毎分の tick という既存の 2 つで足りる（definition test と同じ型）。）；error_class・kind の語彙を増やす（DB の check 制約の変更が要り、failure_modes などの読み手にも波及する。中断は timeout、機能の退避は provider + pay…）
- **作ったのに使われていない機能**: PC runner（pc_*）と Sprites の作業環境（vm_*）をチャットや予定の前提にすること（人の PC の常駐プロセスや外の仮想マシンが要る。アプリだけで完結する条件に反する。本番でも assets は 1 か月以上見えておらず asset_calls…）；Webhook の自動化をチャットから作ること（受信用のトークンを会話に載せない、という既存の決まりに反する（_shared/automationTools.ts:12-14）。Settings の画面に残す…）；startElementRun を外の AI（external / MCP）に出すこと（外の AI が Space の予算で Clayware のモデルを動かし始められてしまう。start_promotion を external から外しているの…）；コメントの @AI をサーバー側で検知して実行を始めること（Clay や MCP が書いたコメントで費用のかかる実行が始まる。実行の開始は人の操作かチャットでの依頼に留める。チャットからは startElementRun…）；heartbeat に仕事を始めさせること（heartbeat は知らせるだけ、と設計で決めている（run-agent/index.ts:6112-6122）。自分で仕事を取りに行く役は本番の drive…）；段階的自律・ブレーカー・較正・制約の下書き・定義テストに新しい入口を足すこと（どれも実行の記録から tick が計算する仕組みで、入口が無いのではなく材料が無い。UND-01 以降で実行が流れれば動く。先に入口を足すと、空の画面が増えるだ…）；測定 run（beginMeasuredRun / endMeasuredRun）をチャットに出すこと（MCP 経由の作業を測るための開発用の仕組みで、Space の owner だけが開ける。利用者の機能ではない。）；slides-chat・generate-widget-app・generate-design・generate-icon をチャットの道具にすること（創作寄りで、現実の課題を解くという Clayware の目的から外れる。対象に結び付いた画面の AI として既に使われている。費用の計量だけ UND-12 で揃…）；Portfolio の会話をチャットに統合すること（Portfolio の会話は対象の範囲に限られ、成果が Portfolio の記録に残る入口として別に置く決まり（CLAUDE.md 実装ルール 10）。チャッ…）；画面ごとに「Clay に頼む」ボタンを足して使われていない機能へ誘導すること（汎用の AI の入口は Agent 画面だけ、AI は人が呼んだときに使う、という決まりに反する。使われていない機能はチャットの道具として届くようにする。）；連携の OAuth 期限切れをコードで自動修復すること（再接続は本人のサインインが要る。原因（Google 側の設定か、更新の失敗か）は未確認。本番に入っている connection_retest と propose…）
- **記憶とスキル（ハーネス）**: 型付きの memory tool(memory_20250818)をそのまま使う（Clay の記憶は行(scope・RLS・topic の枠・由来・秘密の検査)で、ファイルパスという二つ目の名前の体系を持ち込むことになる。同じ動詞(見る・作る…）；Managed Agents の memory store(/v1/memory_stores、container へのマウント)（Managed Agents の session と container が前提で、アプリの外にもう一つの保管ができ、RLS の外に出る。版と redact の…）；pgvector と埋め込みによる意味検索（拡張そのものは今の Postgres で使える(pg_available_extensions に vector がある)が、埋め込みを作るモデルが要る。同梱資…）；PGroonga による日本語の全文検索(今は入れない)（拡張は使える(pgroonga がある)が、本番の記憶は8行。部分一致と語の一致を足す SQL の置き換えで足りる。1つの Space の active な記憶…）；自作の Skill を Anthropic の Skills API(/v1/skills)に上げて container で使う（上げる要求の形が同梱資料に無い(要確認)。Space ごとのハーネスを Anthropic 側の組織単位の置き場に写すことになり、RLS の外にもう一つの正本が…）；Skill に同梱されたスクリプトの実行(Element の実行で)（Element の実行にコードを動かす場所が無く、任意の PC ランナーや workspace を必須にできない。チャットの code execution で動…）；ハーネスごとの allowed-tools（道具の許可は入口の方針・連鎖の範囲・コネクタの操作ごとの許可が既に決めている。ハーネスに別の許可表を持たせると並行する仕組みになる。「使うコネクタ」の節が絞り込…）；Clay が Space や人の指示(CLAUDE.md 相当)を自分で書き換える（指示は全員の Clay の働き方を変える決まりで、決めるのは人。Clay は提案までにし、会話で覚えることは remember で記憶として残す。）；整理のジョブに transcript や道具の入出力を読ませる（蒸留が守っている線(材料は step の題名と finish の文だけ)を越え、秘密や外から読んだ文章が記憶に入る経路になる。）；画面ごとの「覚える」「Skill を使う」ボタンや汎用チャット（汎用の AI の入口は Agent 画面だけ、という決まりに反する。ハーネスの指定は Agent 画面の入力欄と、Element の「AI に任せる」にだけ置く…）；Managed Agents の GitHub リポジトリからの Skill の自動読み込みやプラグインの配布（Managed Agents の環境とリポジトリのマウントが前提。配布は既にある公式カタログ(Discover)の役で、外からは取り込み(無効で入れて人が確かめ…）

## 機能群ごとの詳細

- [権限・停止・監査](2026-12-clay-agentic-port/governance.md)（governance）
- [委任・サブエージェント・自律](2026-12-clay-agentic-port/delegation.md)（delegation）
- [Element 実行の呼び出しと Anthropic 側の道具](2026-12-clay-agentic-port/run-call.md)（run-call）
- [会話と実行の画面](2026-12-clay-agentic-port/chat-ux.md)（chat-ux）
- [道具の層](2026-12-clay-agentic-port/tools.md)（tools）
- [会話のモデル呼び出しとコンテキスト](2026-12-clay-agentic-port/chat-call.md)（chat-call）
- [コネクタと MCP](2026-12-clay-agentic-port/connectors-mcp.md)（connectors-mcp）
- [評価・観測・信頼性](2026-12-clay-agentic-port/evals-observability.md)（evals-observability）
- [作ったのに使われていない機能](2026-12-clay-agentic-port/underused.md)（underused）
- [記憶とスキル（ハーネス）](2026-12-clay-agentic-port/memory-skills.md)（memory-skills）

