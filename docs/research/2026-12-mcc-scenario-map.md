# S1〜S8 と移植 148 項目の対応表（ELE_MCC-003、第2版 2026-12-16）

[Clay への Claude の Agentic 機能の移植計画](2026-12-clay-agentic-port.md) の 148 項目を、合同実証（Object「Muse×Claude×Clay 合同実証」）のどこで証明するかに割り当てた表。判定は `run_events` へのクエリだけで出す（ELE_MCC-002）。

## 読み方

- **証明**: S1〜S8 = 本番の実証シナリオ、X = S1〜S8 の全 run をまとめて判定、G0 = 負荷の測定で判定、EVAL = eval 一式で判定、UI = スクリーンショットで判定、対象外 = 実装していない。
- **判定**: 下の「判定クエリ」の番号。`run_events` だけで書いてある。Q0（欠落チェック）は全シナリオの前に流す。
- **実装までは判定を Space 内の run に限る。** Space 外の run は所有者スコープ列で記録すると Takanori が決定済み（2026-12-16 10:59、ELE_MCC-002）。migration は G0 後。
- **前提 P1〜P5** は ELE_MCC-002 の修正で入れるもの。入るまで、その前提を使う Q は流せない（下の「前提」）。
- 着手の順は Clay の依存に従う: G1 → S1 / G0 → S4 → S3 → S6 / G0 → S2 → S7 → S5・S8 / (S5・S8, R5, R6) → C1。S2・S3 は G0 が通るまで着手しない。

## 前提（ELE_MCC-002 で入れるもの）

| 番号 | 内容 | 使う Q | 今の状態（2026-12-16） |
|---|---|---|---|
| P1 | `run_started` の payload に `parent_run_id`・`element_id`・`trigger`・`automation_id`・`model` を必ず入れる | Q7・Q9 | 無い。今あるのは `entry`（start / message / resume ほか）と `mode`（heartbeat / execute / copilot / draft）だけ |
| P2 | seq を DB 側で採番する（第一候補）。書き込みに失敗したら次の行の payload に `dropped_before`、`run_finished` の payload に `dropped_total` と seq 連続性の自己点検 `seq_ok` | Q0 | 無い |
| P3 | **すべての run** の終わりに `run_finished` を書く。会話のターンの終わり、heartbeat、停止（status=cancelled）、失敗を含む | Q3・Q6・Q7 | **本番14日で run_started 577 件に対し run_finished 23 件。** 書いているのは Element 実行（execute）の完了・失敗だけで、会話（copilot 21 件）・heartbeat（531 件）・停止は書いていない |
| P4 | Space 外の run は所有者スコープ列で記録する（Takanori 決定済み、2026-12-16 10:59） | 全部 | migration は G0 後。実装までは判定を Space 内の run に限る |
| P5 | `tool_result` の payload に、あるときだけ `container_id`・`file_id`・`idempotency_key` を入れる | Q8・Q13 | 無い。今の payload は `call_id` だけ |

P1・P2 は G1 の確定済みの範囲。**P3・P5 はこの表を作る中で見つかった追加の提案**で、入れるかは Clay の判断。入れない場合、その Q を使う項目は「run_events では判定できない」に移す。

## キー名の確認結果（コードと本番の行、2026-12-16）

本番の確認は、直近14日の `run_events` から payload のキー名と値の種類だけを数えた（行の中身は読んでいない）。

| 区分 | キー | 根拠 |
|---|---|---|
| 確定 | `usage.payload.usage_delta` の `input`・`uncached`・`cache_read`・`cache_write`・`cache_write_5m`・`cache_write_1h`・`output`・`cost_usd`・`model`・`stop_reason`・`message_id`・`web_search`・`input_transformations` | コード（`_shared/aiPricing.ts` の usageDelta）と本番の行の両方 |
| 確定 | `run_finished.payload` の `status`（本番では completed・awaiting_review）・`duration_ms`・`step_count`・`tool_call_count`・`failure_count`・`cost_usd` | 両方。**状態は `outcome` 列ではなく `payload.status`** |
| 確定 | `tool_result.outcome` は `ok`・`error`・`schema_violation`。`tool_call.payload` は `call_id` と `gate`（本番の値は none だけ） | 両方 |
| 確定 | `failure.payload` の `phase`・`tools`・`unbacked`、`verdict_sealed.payload` の `result`・`source` | 両方 |
| 確定 | `usage` の `purpose=memory_distill` の行は `candidates`・`written`・`skipped`・`stop_reason` を payload 直下に持ち、`usage_delta` に `model` が無い行がある | 本番の行 |
| コードにあるが本番で未出現 | `usage_delta.cache_miss_reason`・`stop_details_category` | 条件があるときだけ入る。S1 で出るかを見る |
| 実物の行を見ないと分からない | `args_summary` の中のキー（Web の URL など） | 道具の schema と記録の詳しさの設定で変わる |
| 存在しない（前提に入れる） | P1・P2・P3・P5 のキー | 上の「前提」 |

**G0 への参考:** 本番14日の `run_started` の 92%（531/577）が heartbeat の run だった。1 run ごとに `run_started` の重複確認の select と insert が走るので、G0 の内訳を見るときは heartbeat の分を分けて数えたい。

## 数のまとめ

| 証明 | 件数 | 内容 |
|---|---|---|
| S1 | 24 | 長い会話（30ターン以上）の費用・キャッシュ・追記だけの履歴・記憶 |
| S2 | 8 | 止める・つなぎ直す・取り消す |
| S3 | 16 | 委任：3件に配り、1件を kill、1件を timed_out にする |
| S4 | 20 | xlsx を上げる → コードで分析 → 文書（2経路） |
| S5 | 6 | 調べて出典つきで報告 |
| S6 | 11 | コネクタを切って、つなぎ直す |
| S7 | 8 | 一回きりの予定と、計画からワークフローへの展開 |
| S8 | 4 | 劣化と障害 |
| X | 10 | 横断（S1〜S8 の全 run をまとめて判定） |
| G0 | 1 | G0（負荷の測定）で判定 |
| EVAL | 5 | 本番の run では判定しない（覆えない） |
| UI | 17 | `run_events` に出ない（覆えない） |
| 対象外 | 18 | P-32 で外した 11 件・反証で却下した 7 件 |
| **計** | **148** | 本番の判定（S1〜S8・X・G0）で 108 件 |

## 先に共有しておくこと

1. **CM-05（どの入口の実行も同じ記録に残す）は未達。** 計画書では「完了」だが、`clayware-mcp` は `run_events` に書いていない。外部の Claude Code や Muse が MCP で行った操作は正本に入らない。MCP を書くかは別に判断する。
2. **CM-15（重い作業を外のエージェントに渡す）は `delegateToRunner` を使う。** 計画書の前提（PC の runner を前提にしない）と合うか、Clay に確認したい。
3. **compaction（chat-compaction・run-compaction）と task budget は、文脈が閾値に届かないと動かない。** シナリオの中で届かなければ「未判定」と記録し、合格とは数えない。
4. **画面だけの項目（UI）は 17 件。** `run_events` では判定できないので、スクリーンショットを Element に添えて合格とする。

## 判定クエリ

### Q0 欠落チェック（前提 P2）
判定の前に必ず流す。欠けがある run は判定から外し、数を報告する。
```sql
select run_id,
       max(seq)+1 - count(*)                                              as gaps,
       sum(coalesce((payload->>'dropped_before')::int,0))                 as dropped_before,
       max((payload->>'dropped_total')::int)  filter (where kind='run_finished') as dropped_total,
       bool_and((payload->>'seq_ok')::boolean) filter (where kind='run_finished') as seq_ok
from run_events where run_id = any(:runs)
group by run_id
having max(seq)+1 <> count(*)
    or sum(coalesce((payload->>'dropped_before')::int,0)) > 0
    or coalesce(max((payload->>'dropped_total')::int) filter (where kind='run_finished'),0) > 0
    or bool_and((payload->>'seq_ok')::boolean) filter (where kind='run_finished') is false;
```

### Q1 キャッシュ率（呼び出しごと）
```sql
select seq,
       (payload->'usage_delta'->>'input')::int       as input,
       (payload->'usage_delta'->>'cache_read')::int  as cache_read,
       (payload->'usage_delta'->>'cache_write')::int as cache_write,
       payload->'usage_delta'->>'cache_miss_reason'   as miss,   -- コードにはあるが、本番14日では未出現
       payload->'usage_delta'->>'model'               as model
from run_events
where run_id = :run and kind = 'usage' and jsonb_typeof(payload->'usage_delta') = 'object'
order by seq;
-- 合格の集計: 3 回目以降の sum(cache_read)/sum(input)
```

### Q2 thinking と入力の書き換え
```sql
select count(*) filter (where payload->'usage_delta' ? 'input_transformations') as transformed,
       count(*) filter (where kind='failure' and error_class='provider')       as provider_failures
from run_events where run_id = any(:runs);
-- provider_failures が出たら、その run の agent_run_steps で 400 の理由を確かめる（理由の本文は run_events に入れない設計）
```

### Q3 時間切れを失敗にしない（前提 P3）
```sql
select run_id,
       count(*) filter (where kind='failure' and error_class='timeout') as timeouts,
       max(payload->>'status') filter (where kind='run_finished')      as finished
from run_events where run_id = any(:runs) group by run_id;
-- 合格: timeouts > 0 の run でも finished が completed か awaiting_review
```

### Q4 費用と model
```sql
select payload->'usage_delta'->>'model' as model,
       coalesce(payload->>'purpose','turn') as purpose,
       count(*) as calls,
       sum((payload->'usage_delta'->>'cost_usd')::numeric) as cost_usd,
       count(*) filter (where payload->'usage_delta' ? 'stop_reason') as with_stop_reason
from run_events
where run_id = any(:runs) and kind='usage' and jsonb_typeof(payload->'usage_delta') = 'object'
group by 1,2;
-- 合格: 単価表（_shared/aiPricing.ts）で再計算した値との差 1% 未満
-- 注: purpose=memory_distill の行は stop_reason が usage_delta の外（payload 直下）にあり、model が入っていない行がある
```

### Q5 道具の結果
`tool_result.outcome` は `ok` / `error` / `schema_violation` の3値。
```sql
select tool_name, kind, outcome, error_class, count(*)
from run_events where run_id = any(:runs) and kind in ('tool_call','tool_result')
group by 1,2,3,4 order by 1,2;
```

### Q6 停止と再接続（前提 P3）
```sql
with stop as (
  select run_id, min(seq) as s from run_events
  where run_id = :run and kind='run_finished' and payload->>'status' = 'cancelled' group by run_id)
select count(*) as calls_after_stop
from run_events e join stop using (run_id)
where e.kind='tool_call' and e.seq > stop.s;
-- 合格: 0
```

### Q7 委任の木（前提 P1）
```sql
with kids as (
  select run_id from run_events
  where kind='run_started' and payload->>'parent_run_id' = :parent)
select k.run_id,
       max(e.payload->>'status') filter (where e.kind='run_finished') as finished,
       max(e.at)                 filter (where e.kind='run_finished') as finished_at
from kids k join run_events e using (run_id) group by k.run_id;
-- 親の続き: 最後の子の finished_at より後に、親 run に usage があるか
select count(*) from run_events
where run_id = :parent and kind='usage'
  and at > (select max(e.at) from run_events e join kids using (run_id) where e.kind='run_finished');
```

### Q8 冪等性（二重の書き込み、前提 P5）
```sql
select run_id, tool_name, payload->>'idempotency_key' as key, count(*)
from run_events
where run_id = any(:runs) and kind='tool_result' and outcome='ok'
  and payload ? 'idempotency_key'
group by 1,2,3 having count(*) > 1;
-- 合格: 0 行。親子をまたぐときは run_id を外して key だけで数える
```

### Q9 予定の発火（前提 P1）
```sql
select payload->>'automation_id' as automation, count(*) as fires
from run_events where kind='run_started' and payload->>'trigger'='automation'
  and at between :from and :to group by 1;
-- 合格: 一回きりの予定は fires = 1
```

### Q10 Web と出典
```sql
select tool_name, outcome, args_summary, count(*)       -- args_summary の中の URL のキー名は実物の行を見て決める
from run_events where run_id = any(:runs) and tool_name in ('web_search','web_fetch')
group by 1,2,3;
select kind, payload from run_events
where run_id = any(:runs) and (kind='verdict_sealed' or (kind='failure' and payload ? 'unbacked'));
-- verdict_sealed の payload は result と source。根拠のない主張は failure の payload.unbacked に出る
```

### Q11 コネクタ
```sql
select tool_name, outcome, error_class, min(seq), max(seq), count(*)
from run_events where run_id = :run and kind='tool_result'
  and tool_name like any (array[:connector_tool_patterns])
group by 1,2,3 order by 4;
-- 合格: error_class='key' の後に、同じ run で同じ連携の outcome=ok がある
```

### Q12 劣化と障害
```sql
select run_id, seq, kind, error_class, outcome, payload->>'phase' as phase
from run_events where run_id = any(:runs)
  and kind in ('failure','usage','run_started') order by run_id, seq;
-- 合格: failure（provider / overloaded / rate_limit）の直後に、同じ run の usage か run_started が続く
```

### Q13 ファイル・コード・文書（前提 P5）
```sql
select tool_name, outcome, error_class,
       payload->>'container_id' as container,
       payload->>'file_id'      as file_id,
       duration_ms
from run_events where run_id = any(:runs) and kind='tool_result'
  and tool_name in ('code_execution','createDocument') order by seq;
-- 合格: 区切りをまたいで container が同じ。文書の2経路を run ごとに費用（Q4）と時間（duration_ms）で比べる
```

## シナリオごとの項目

### S1 長い会話（30ターン以上）の費用・キャッシュ・追記だけの履歴・記憶（24 件、依存: G1）

| 項目 | 群 | 出所 | 判定 | 合格の目安 |
|---|---|---|---|---|
| `EVO-01` | evals-observability | #1217 | Q3 | timeout の failure があっても、その run の終わりの記録（前提 P3）の status が completed か awaiting_review |
| `chat-slice-deadline` | chat-call | #1217 | Q3 | timeout の failure があっても、その run の終わりの記録（前提 P3）の status が completed か awaiting_review |
| `EVO-02` | evals-observability | #1217 | Q4 | usage の cost_usd の合計が単価表からの再計算と一致（差 1% 未満）。model・stop_reason が全件に入っている |
| `pricing-usage-ledger` | chat-call | #1217 | Q4 | usage の cost_usd の合計が単価表からの再計算と一致（差 1% 未満）。model・stop_reason が全件に入っている |
| `chat-prefix-freeze` | chat-call | 第2波 | Q1 | 3回目以降の呼び出しで cache_read/input ≥ 0.7。cache_miss_reason を全件列挙して説明がつく |
| `CUX-00` | chat-ux | 第2波 | Q1 | 3回目以降の呼び出しで cache_read/input ≥ 0.7。cache_miss_reason を全件列挙して説明がつく |
| `chat-request-v2` | chat-call | 第2波 | Q1 | 3回目以降の呼び出しで cache_read/input ≥ 0.7。cache_miss_reason を全件列挙して説明がつく |
| `chat-wire-stable` | chat-call | 第2波 | Q1 | 3回目以降の呼び出しで cache_read/input ≥ 0.7。cache_miss_reason を全件列挙して説明がつく |
| `memory-turn-block-append-only` | memory-skills | 第2波 | Q5 | 記憶の道具（読み・書き・検索）の tool_result がすべて error_class なし。前の会話の事実を引いた回答が1件以上 |
| `EVO-09` | evals-observability | 第2波 | Q1+Q2 | キャッシュ率は上と同じ。input_transformations と thinking の 400 が 0 件 |
| `tools-05-frozen-toolset-and-tool-addition` | tools | 第2波 | Q1 | 3回目以降の呼び出しで cache_read/input ≥ 0.7。cache_miss_reason を全件列挙して説明がつく |
| `UND-04` | underused | 第2波 | Q4 | usage の cost_usd の合計が単価表からの再計算と一致（差 1% 未満）。model・stop_reason が全件に入っている |
| `memory-tools-core-scope` | memory-skills | 第2波 | Q5 | 記憶の道具（読み・書き・検索）の tool_result がすべて error_class なし。前の会話の事実を引いた回答が1件以上 |
| `memory-capture-repair` | memory-skills | 第2波 | Q5 | 会話の終わりに蒸留の書き込み（memoryCapture の run_event）が1件以上残る |
| `harness-index-in-context` | memory-skills | 第2波 | Q1+Q5 | 指示・スキルの索引を足してもキャッシュ率が落ちず、スキル本文の読み込みが tool_call に出る |
| `UND-13` | underused | 第3波 | Q5 | 記憶の道具（読み・書き・検索）の tool_result がすべて error_class なし。前の会話の事実を引いた回答が1件以上 |
| `chat-thinking-binding` | chat-call | 第4波 | Q1+Q2 | キャッシュ率は上と同じ。input_transformations と thinking の 400 が 0 件 |
| `chat-compaction` | chat-call | 第4波 | Q1 | compaction が起きた呼び出しの前後で run が続く。閾値に届かなければ「未判定」と記録 |
| `chat-effort-toggle` | chat-call | 第4波 | Q1+Q4 | 会話の途中で model・effort を変えた後もキャッシュ率が戻る。usage の model が切り替えを反映 |
| `chat-model-choice` | chat-call | 第4波 | Q1+Q4 | 会話の途中で model・effort を変えた後もキャッシュ率が戻る。usage の model が切り替えを反映 |
| `chat-turn-reminder` | chat-call | 第4波 | Q1 | 3回目以降の呼び出しで cache_read/input ≥ 0.7。cache_miss_reason を全件列挙して説明がつく |
| `clay-instructions` | memory-skills | 第4波 | Q1+Q5 | 指示・スキルの索引を足してもキャッシュ率が落ちず、スキル本文の読み込みが tool_call に出る |
| `memory-verbs-auto-memory` | memory-skills | 第4波 | Q5 | 記憶の道具（読み・書き・検索）の tool_result がすべて error_class なし。前の会話の事実を引いた回答が1件以上 |
| `memory-search-lexical` | memory-skills | 第4波 | Q5 | 記憶の道具（読み・書き・検索）の tool_result がすべて error_class なし。前の会話の事実を引いた回答が1件以上 |

### S2 止める・つなぎ直す・取り消す（8 件、依存: G0）

| 項目 | 群 | 出所 | 判定 | 合格の目安 |
|---|---|---|---|---|
| `CUX-01` | chat-ux | 第2波 | Q6 | 画面を開き直した後、同じ run_id に続きの usage・tool_call が付く（新しい run にならない） |
| `CUX-02` | chat-ux | 第2波 | Q6 | 停止の印（前提 P3）より後ろの seq に tool_call が 0 件 |
| `G6-stop-semantics` | governance | 第2波 | Q6 | 停止の印（前提 P3）より後ろの seq に tool_call が 0 件 |
| `G2-undo-restore` | governance | 第3波 | Q5 | undoRecentWrites / restoreElements の tool_result が outcome=ok で、戻した対象の id が args_summary にある |
| `G13-midturn-message` | governance | 第3波 | Q6 | 応答中に送った指示が、同じ run の次の呼び出しより前に入る（G13・CUX-04） |
| `chat-rewind` | chat-call | 第4波 | Q1 | 巻き戻し・編集の後も、残した先頭部分のキャッシュが読まれる（cache_read > 0） |
| `CUX-04` | chat-ux | 第4波 | Q6 | 応答中に送った指示が、同じ run の次の呼び出しより前に入る（G13・CUX-04） |
| `UND-11` | underused | 第4波 | Q5 | undoRecentWrites / restoreElements の tool_result が outcome=ok で、戻した対象の id が args_summary にある |

### S3 委任：3件に配り、1件を kill、1件を timed_out にする（16 件、依存: G0 → S4）

| 項目 | 群 | 出所 | 判定 | 合格の目安 |
|---|---|---|---|---|
| `D1` | delegation | #1217 | Q7 | startElementRuns の子が run_started に parent_run_id 付きで出て、全員に run_finished がある |
| `UND-01` | underused | #1217 | Q7 | startElementRuns の子が run_started に parent_run_id 付きで出て、全員に run_finished がある |
| `D2` | delegation | #1217 | Q7 | getRunReport の tool_result が子ごとにあり、親の最終報告がそれを根拠にしている |
| `D3` | delegation | 第2波 | Q7 | startElementRuns の子が run_started に parent_run_id 付きで出て、全員に run_finished がある |
| `D4` | delegation | 第3波 | Q7 | 子が全員終わった後に親の usage が続く（待ってから続きを進めた）。timed_out の子がいても親が completed |
| `D5` | delegation | 第3波 | Q7 | 子が全員終わった後に親の usage が続く（待ってから続きを進めた）。timed_out の子がいても親が completed |
| `D6` | delegation | 第3波 | Q7 | 子が全員終わった後に親の usage が続く（待ってから続きを進めた）。timed_out の子がいても親が completed |
| `D7` | delegation | 第3波 | Q7+Q5 | explore の子が書き込みの tool_call を 0 件で終わり、usage の model が親より安い |
| `D8` | delegation | 第3波 | Q7 | 追伸を送った子に、送った後の usage が付く |
| `D9` | delegation | 第3波 | Q7 | startElementRuns の子が run_started に parent_run_id 付きで出て、全員に run_finished がある |
| `D12` | delegation | 第3波 | Q7 | 子が全員終わった後に親の usage が続く（待ってから続きを進めた）。timed_out の子がいても親が completed |
| `CUX-08` | chat-ux | 第3波 | Q7 | getRunReport の tool_result が子ごとにあり、親の最終報告がそれを根拠にしている |
| `UND-05` | underused | 第3波 | Q7+Q5 | explore の子が書き込みの tool_call を 0 件で終わり、usage の model が親より安い |
| `UND-07` | underused | 第3波 | Q7 | 実行の一覧・ログ・待ちの確認の道具の tool_result が子の状態と一致 |
| `EVO-07` | evals-observability | 第3波 | Q8 | 子を途中で kill して再開しても、同じ冪等キーの書き込みが outcome=ok で2件にならない（冪等キーは前提 P5） |
| `CM-15` | connectors-mcp | 第4波 | Q5 | delegateToRunner は PC runner 前提のため、呼ばれたら「対象外の経路」として数だけ報告（計画の前提との確認待ち） |

### S4 xlsx を上げる → コードで分析 → 文書（2経路）（20 件、依存: G0）

| 項目 | 群 | 出所 | 判定 | 合格の目安 |
|---|---|---|---|---|
| `chat-container-capture` | chat-call | #1217 | Q13 | code_execution の tool_result が outcome=ok で、区切りをまたいでも container の id が同じ（container_id は前提 P5） |
| `container-capture-fix` | run-call | #1217 | Q13 | code_execution の tool_result が outcome=ok で、区切りをまたいでも container の id が同じ（container_id は前提 P5） |
| `run-slice-guard` | run-call | #1217 | Q1+Q3 | Element 実行でもキャッシュ率 ≥ 0.7、timeout から続きで終わる、verifier が締切で飛ばない |
| `run-request-freeze` | run-call | 第2波 | Q1+Q3 | Element 実行でもキャッシュ率 ≥ 0.7、timeout から続きで終わる、verifier が締切で飛ばない |
| `run-tail-cache` | run-call | 第2波 | Q1+Q3 | Element 実行でもキャッシュ率 ≥ 0.7、timeout から続きで終わる、verifier が締切で飛ばない |
| `tools-15-tool-result-images-append-only` | tools | 第2波 | Q13 | アップロードしたファイルが container_upload / file_id で渡り、本文に大きな表を流していない（usage の input が急増しない） |
| `run-code-execution` | run-call | 第4波 | Q13 | code_execution の tool_result が outcome=ok で、区切りをまたいでも container の id が同じ（container_id は前提 P5） |
| `run-sandbox-files` | run-call | 第4波 | Q13 | アップロードしたファイルが container_upload / file_id で渡り、本文に大きな表を流していない（usage の input が急増しない） |
| `run-file-blocks` | run-call | 第4波 | Q13 | アップロードしたファイルが container_upload / file_id で渡り、本文に大きな表を流していない（usage の input が急増しない） |
| `run-skills` | run-call | 第4波 | Q13 | Agent Skills（pdf/docx/xlsx/pptx）経路と createDocument 経路の両方で成果物が残り、費用・時間を run ごとに比べられる |
| `run-compaction` | run-call | 第4波 | Q3 | 長い実行で compaction / task budget が効いた呼び出しの後も run が completed。届かなければ「未判定」 |
| `run-task-budget` | run-call | 第4波 | Q3 | 長い実行で compaction / task budget が効いた呼び出しの後も run が completed。届かなければ「未判定」 |
| `tools-06-edit-grep-glob` | tools | 第4波 | Q5 | Edit/Grep/Glob/Read の tool_result がすべて error_class なし |
| `tools-08-run-code-execution-and-tables` | tools | 第4波 | Q13 | code_execution の tool_result が outcome=ok で、区切りをまたいでも container の id が同じ（container_id は前提 P5） |
| `tools-09-files-into-sandbox` | tools | 第4波 | Q13 | アップロードしたファイルが container_upload / file_id で渡り、本文に大きな表を流していない（usage の input が急増しない） |
| `tools-11-programmatic-tool-calling-reads` | tools | 第4波 | Q5 | コードから道具を呼んだとき、中間結果が文脈に入らない（その呼び出しの usage の input が小さい） |
| `tools-14-eager-input-streaming` | tools | 第4波 | Q5 | 大きな引数（文書の本文）を持つ tool_call が schema_violation にならない |
| `chat-media-file-ids` | chat-call | 第4波 | Q13 | アップロードしたファイルが container_upload / file_id で渡り、本文に大きな表を流していない（usage の input が急増しない） |
| `CUX-17` | chat-ux | 第4波 | Q13 | アップロードしたファイルが container_upload / file_id で渡り、本文に大きな表を流していない（usage の input が急増しない） |
| `anthropic-prebuilt-skills-in-chat` | memory-skills | 第4波 | Q13 | Agent Skills（pdf/docx/xlsx/pptx）経路と createDocument 経路の両方で成果物が残り、費用・時間を run ごとに比べられる |

### S5 調べて出典つきで報告（6 件、依存: S7）

| 項目 | 群 | 出所 | 判定 | 合格の目安 |
|---|---|---|---|---|
| `G7-unbacked-claim-check` | governance | 第3波 | Q10 | 根拠のない主張があった run に failure（payload.unbacked）が出て、完了前に止まる。verdict_sealed の result も見る |
| `run-web-policy` | run-call | 第4波 | Q10 | 禁止ドメインへの web_fetch が 0 件。取得量の上限で切られた呼び出しが記録される |
| `run-sources` | run-call | 第4波 | Q10 | 完了報告の主張に出典が付き、出典の URL が同じ run の web_search/web_fetch の結果に含まれる |
| `run-effort-by-weight` | run-call | 第4波 | Q4 | 仕事の重さに応じて effort が変わり、usage に反映される |
| `run-advisor` | run-call | 第4波 | Q4 | advisor の呼び出しが usage に別 model として出て、費用が分かれて記録される |
| `tools-07-parallel-safe-scheduling` | tools | 第4波 | Q5 | 読み取りの tool_call が同じ呼び出しで並列に出て、書き込みは順に出る（seq の並び） |

### S6 コネクタを切って、つなぎ直す（11 件、依存: S3）

| 項目 | 群 | 出所 | 判定 | 合格の目安 |
|---|---|---|---|---|
| `CM-02` | connectors-mcp | 第2波 | Q11 | サインイン直後の同じ会話で、その連携の tool_call が成功する |
| `CM-03` | connectors-mcp | 第2波 | Q11 | 切れた連携の tool_result が error_class=key 等で記録され、再接続後に同じ run_id で成功する |
| `CM-04` | connectors-mcp | 第2波 | Q11+Q1 | 連携が増減しても会話のキャッシュ率が落ちない（履歴を書き換えていない） |
| `CM-06` | connectors-mcp | 第4波 | Q11 | 切れた連携の tool_result が error_class=key 等で記録され、再接続後に同じ run_id で成功する |
| `CM-07` | connectors-mcp | 第4波 | Q11 | 画像・structuredContent・埋め込みリソースを返す MCP の tool_result が outcome=ok |
| `CM-08` | connectors-mcp | 第4波 | Q11 | readOnlyHint の道具は並列、destructiveHint の道具は順に、評価が payload に残る（P-32 のため止めはしない） |
| `CM-09` | connectors-mcp | 第4波 | Q11 | 未接続のサービスを頼んだとき、連携の提案の tool_call が出る |
| `CM-10` | connectors-mcp | 第4波 | Q11 | サインイン直後の同じ会話で、その連携の tool_call が成功する |
| `CM-11` | connectors-mcp | 第4波 | Q11 | MCP の resources / prompts を読む tool_call が成功する |
| `CM-12` | connectors-mcp | 第4波 | Q11 | MCP の resources / prompts を読む tool_call が成功する |
| `CM-14` | connectors-mcp | 第4波 | Q11 | 切れた連携の tool_result が error_class=key 等で記録され、再接続後に同じ run_id で成功する |

### S7 一回きりの予定と、計画からワークフローへの展開（8 件、依存: S2）

| 項目 | 群 | 出所 | 判定 | 合格の目安 |
|---|---|---|---|---|
| `D11` | delegation | 第3波 | Q9 | 一回きりの予定が run_started（trigger=automation、前提 P1）を1回だけ出す |
| `CUX-05` | chat-ux | 第3波 | Q5 | ask_question の tool_call の後、答えを受けて同じ run が続く |
| `CUX-06` | chat-ux | 第3波 | Q5 | タスクリストの書き込みが tool_call に出て、表示はスクリーンショットで確認 |
| `CUX-20` | chat-ux | 第3波 | Q5 | ask_question の tool_call の後、答えを受けて同じ run が続く |
| `UND-06` | underused | 第3波 | Q9 | 一回きりの予定が run_started（trigger=automation、前提 P1）を1回だけ出す |
| `UND-08` | underused | 第3波 | Q9+Q5 | record_plan / scheduleWork の後、計画のタスクが依存の順に run_started を出す |
| `UND-09` | underused | 第3波 | Q9+Q5 | record_plan / scheduleWork の後、計画のタスクが依存の順に run_started を出す |
| `UND-14` | underused | 第3波 | Q5 | ask_question の tool_call の後、答えを受けて同じ run が続く |

### S8 劣化と障害（4 件、依存: S7）

| 項目 | 群 | 出所 | 判定 | 合格の目安 |
|---|---|---|---|---|
| `EVO-04` | evals-observability | 第2波 | Q12 | ベータ機能の 400 の failure の直後に、元のリクエストでの usage が同じ run に付く |
| `UND-10` | underused | 第2波 | Q12 | 起動失敗（503 BOOT_ERROR 等）の後、再試行の run_started が出る |
| `UND-12` | underused | 第2波 | Q12 | refusal・構造化出力・fallbacks の結果が usage の stop_reason / model に記録される |
| `run-fallbacks` | run-call | 第4波 | Q12 | refusal・構造化出力・fallbacks の結果が usage の stop_reason / model に記録される |

### X 横断（S1〜S8 の全 run をまとめて判定）（10 件、依存: S1〜S8）

| 項目 | 群 | 出所 | 判定 | 合格の目安 |
|---|---|---|---|---|
| `tools-01-schema-in-refusal` | tools | #1217 | Q5 | S1〜S8 全体で error_class=schema_violation が tool_call の 2% 未満 |
| `tools-02-core-and-signature-index` | tools | #1217 | Q5 | S1〜S8 全体で error_class=schema_violation が tool_call の 2% 未満 |
| `CM-01` | connectors-mcp | #1217 | Q5 | S1〜S8 全体で error_class=schema_violation が tool_call の 2% 未満 |
| `UND-02` | underused | #1217 | Q5 | S1〜S8 全体で error_class=schema_violation が tool_call の 2% 未満 |
| `tools-03-result-size-discipline` | tools | 第2波 | Q5 | 一覧系の tool_result に続きの印があり、後から切った結果が 0 件（続きの印は run_events に無い。前提 P5 に足すか、UI で確認） |
| `G8-permission-audit` | governance | 第3波 | Q5 | 各 tool_call の payload に gate がある（今は 222 件中 16 件、値は none だけ） |
| `EVO-08` | evals-observability | 第3波 | Q4+UI | 計測（エラー率・費用・キャッシュ）が run_events の集計と一致し、画面の表示もそれに合う |
| `tools-10-one-capability-table` | tools | 第4波 | Q5 | 会話・Element 実行・予定のどの入口でも、同じ tool_name が同じ形で記録される |
| `tools-13-tool-examples` | tools | 第4波 | Q5 | S1〜S8 全体で error_class=schema_violation が tool_call の 2% 未満 |
| `CM-05` | connectors-mcp | 第4波 | Q0 | **未達**。clayware-mcp（外部の Claude Code・Muse）は run_events に書いていない。MCP を書くかは別判断 |

### G0 G0（負荷の測定）で判定（1 件、依存: —）

| 項目 | 群 | 出所 | 判定 | 合格の目安 |
|---|---|---|---|---|
| `CUX-21` | chat-ux | 第4波 | — | ライブ更新はポーリングを減らす変更なので、G0 の Disk IO 測定で判定する |

## 本番の run では覆えない項目

### eval 一式で判定するもの（5 件）

| 項目 | 群 | 出所 | 覆えない理由 |
|---|---|---|---|
| `EVO-03` | evals-observability | 第2波 | eval / 再生の仕組みそのもの。本番の run ではなく、eval 一式を走らせて結果を残す |
| `EVO-05` | evals-observability | 第3波 | eval / 再生の仕組みそのもの。本番の run ではなく、eval 一式を走らせて結果を残す |
| `EVO-06` | evals-observability | 第3波 | eval / 再生の仕組みそのもの。本番の run ではなく、eval 一式を走らせて結果を残す |
| `EVO-10` | evals-observability | 第3波 | eval / 再生の仕組みそのもの。本番の run ではなく、eval 一式を走らせて結果を残す |
| `harness-evals-reachable` | memory-skills | 第4波 | eval / 再生の仕組みそのもの。本番の run ではなく、eval 一式を走らせて結果を残す |

### 画面で判定するもの（17 件）

| 項目 | 群 | 出所 | 覆えない理由 |
|---|---|---|---|
| `CUX-15` | chat-ux | 第3波 | 画面の振る舞いで、run_events には出ない。スクリーンショットで確認する |
| `run-stream-draft` | run-call | 第4波 | 画面の振る舞いで、run_events には出ない。スクリーンショットで確認する |
| `chat-progress-notes` | chat-call | 第4波 | 画面の振る舞いで、run_events には出ない。スクリーンショットで確認する |
| `chat-context-meter` | chat-call | 第4波 | 画面の振る舞いで、run_events には出ない。スクリーンショットで確認する |
| `CUX-07` | chat-ux | 第4波 | 画面の振る舞いで、run_events には出ない。スクリーンショットで確認する |
| `CUX-09` | chat-ux | 第4波 | 画面の振る舞いで、run_events には出ない。スクリーンショットで確認する |
| `CUX-10` | chat-ux | 第4波 | 画面の振る舞いで、run_events には出ない。スクリーンショットで確認する |
| `CUX-11` | chat-ux | 第4波 | 画面の振る舞いで、run_events には出ない。スクリーンショットで確認する |
| `CUX-12` | chat-ux | 第4波 | 画面の振る舞いで、run_events には出ない。スクリーンショットで確認する |
| `CUX-13` | chat-ux | 第4波 | 画面の振る舞いで、run_events には出ない。スクリーンショットで確認する |
| `CUX-14` | chat-ux | 第4波 | 画面の振る舞いで、run_events には出ない。スクリーンショットで確認する |
| `CUX-16` | chat-ux | 第4波 | 画面の振る舞いで、run_events には出ない。スクリーンショットで確認する |
| `CUX-18` | chat-ux | 第4波 | 画面の振る舞いで、run_events には出ない。スクリーンショットで確認する |
| `CUX-19` | chat-ux | 第4波 | 画面の振る舞いで、run_events には出ない。スクリーンショットで確認する |
| `harness-skill-format-and-import` | memory-skills | 第4波 | 画面の振る舞いで、run_events には出ない。スクリーンショットで確認する |
| `harness-slash-invocation` | memory-skills | 第4波 | 画面の振る舞いで、run_events には出ない。スクリーンショットで確認する |
| `EVO-12` | evals-observability | 第4波 | 画面の振る舞いで、run_events には出ない。スクリーンショットで確認する |

### 対象外（実装していない）（18 件）

| 項目 | 群 | 出所 | 覆えない理由 |
|---|---|---|---|
| `CUX-03` | chat-ux | P-32で除外 | P-32（権限ゼロ化）で外した。実装されていないので実証しない |
| `G1-chat-destructive-approval` | governance | P-32で除外 | P-32（権限ゼロ化）で外した。実装されていないので実証しない |
| `G10-session-mode` | governance | P-32で除外 | P-32（権限ゼロ化）で外した。実装されていないので実証しない |
| `G11-harness-permissions` | governance | P-32で除外 | P-32（権限ゼロ化）で外した。実装されていないので実証しない |
| `G12-untrusted-raise` | governance | P-32で除外 | P-32（権限ゼロ化）で外した。実装されていないので実証しない |
| `G3-space-tool-rules` | governance | P-32で除外 | P-32（権限ゼロ化）で外した。実装されていないので実証しない |
| `G4-chat-breakers` | governance | P-32で除外 | P-32（権限ゼロ化）で外した。実装されていないので実証しない |
| `G5-chat-plan` | governance | P-32で除外 | P-32（権限ゼロ化）で外した。実装されていないので実証しない |
| `G9-approve-with-edit` | governance | P-32で除外 | P-32（権限ゼロ化）で外した。実装されていないので実証しない |
| `UND-03` | underused | P-32で除外 | P-32（権限ゼロ化）で外した。実装されていないので実証しない |
| `tools-04-chat-delete-approval` | tools | P-32で除外 | P-32（権限ゼロ化）で外した。実装されていないので実証しない |
| `CM-13` | connectors-mcp | 却下 | 反証レビューで却下。実装されていないので実証しない |
| `D10` | delegation | 却下 | 反証レビューで却下。実装されていないので実証しない |
| `EVO-11` | evals-observability | 却下 | 反証レビューで却下。実装されていないので実証しない |
| `EVO-13` | evals-observability | 却下 | 反証レビューで却下。実装されていないので実証しない |
| `chat-refusal-fallback` | chat-call | 却下 | 反証レビューで却下。実装されていないので実証しない |
| `memory-dream-consolidation` | memory-skills | 却下 | 反証レビューで却下。実装されていないので実証しない |
| `tools-12-strict-internal-tools` | tools | 却下 | 反証レビューで却下。実装されていないので実証しない |

## 更新のしかた

- 実証で合格したら、その項目の行に Element の番号と判定した run_id を足す。落ちたら、落ちた Q の結果を Element に貼る。
- 前提 P1〜P5 が入ったら、この表の「今の状態」を直し、その Q を本番の行で一度流して結果を ELE_MCC-003 に貼る。
- 割り当ての変更は、ELE_MCC-003 にコメントしてからこの表を直す。
