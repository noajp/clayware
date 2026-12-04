# 記憶とスキル（ハーネス）（memory-skills）

[計画の概要](../2026-12-clay-agentic-port.md)に戻る。各項目は「レビューで直した設計」が正。元の設計は経緯と細部のために残す。

## 現状（設計時の調査）

- (前提) 以下の evidence の path は  からの相対。記憶の保管は memories 一表。episode(自動・未審査・90日で失効) と durable(期限なし) の2層、kind=event/procedure/fact、scope=space/personal、topic_key で「1事実=active な durable 1行」、置き換えは supersedes_id の連鎖、fingerprint で二重蒸留を止め、3回使われた episode は自動で durable になる。
  - 根拠: supabase/migrations/20261129090000_memories.sql:75-141 / supabase/functions/_shared/memoryStore.ts:71-73,135-155 / _shared/memoryDb.ts:121-173 / automations/index.ts:646-662(失効の sweep)
- MEMORY.md 相当の索引は保存された文書ではなく、行から毎回描く。durable だけ、最大60行・1,500トークン、pinned→use_count→新しい順。本文は検索の上位5件と同じ Element の episode 3件、全体で2,000トークン、溢れたら本文から落とす。「本文が文脈に入った」ものだけを使用と数える。
  - 根拠: _shared/memoryRetrieve.ts:24-28,47-63,79-111,121-138
- 記憶の道具は recall_memory / remember / start_promotion / note_pending_capability の4つ(一つの catalog の area "memory")。remember は常に本人の personal に durable で書く(Space には書けない)。recall は今の Space と本人の personal を検索する。Element の実行は remember を使えない(学びは finish の蒸留で episode になる)。
  - 根拠: _shared/memoryTools.ts:28-97,127-156,249-255 / _shared/catalog.ts:72-76,181-186
- 注入の場所は入口で違う。Element の実行と Portfolio の会話は最初の user メッセージに1回(append-only)。チャットは chat() が呼ばれるたび(人のメッセージ・承認の決定・slice の継続のすべて)に読み直し、top-level system の2つ目のブロックに入れる。継続では said が空なので検索が走らず、同じターンの途中で本文が system から消える。
  - 根拠: run-agent/context.ts:164 / run-agent/index.ts:8225-8229, 4850-4856, 558, 6817-6821, 6834 / _shared/copilotTurn.ts:287 / _shared/memoryDb.ts:73-75
- 自動の取り込みは2か所。Element の封じられた finish と、チャットで道具を2回以上使って着地したターン。蒸留は実行と同じモデルで max_tokens 2000・effort low・json_schema、材料は step の題名と finish の文だけ(道具の入出力は入れない)。候補は秘密の検査と命令形の除外を通る。
  - 根拠: run-agent/index.ts:2617-2634, 7309-7325 / run-agent/memoryCapture.ts:30-41,56-70 / _shared/memoryDistill.ts:57-79,82-93,104-148 / _shared/memoryScrub.ts:17-38
- 本番の記憶は8行。active な durable 4(personal 2・space 2、すべて人が書いたもの)、episode 2(どちらも 12/3 の execute 実行1件の finish から)、superseded 1、forgotten 1。memory_uses は3行ですべて copilot。チャットの着地から生まれた episode は0件で、最初の記憶ができた 11/11 以降に「道具2回以上で返事まで行ったターン」は58あった。promotion_drafts は0。
  - 根拠: 本番 rkugtcqztkkacvoylupw への集計 SQL(memories を layer/status/scope/origin で集計、source_run_id の mode、agent_run_steps を message 区切りで数えた)。copilot の memory step は「記憶を参照しました」3件のみ、「記憶に残しました」は execute の1件のみ
- 人が記憶を見て直す画面は Settings の Space と Account にある(一覧・検索・編集・ピン・昇格・削除・Space への共有・自動取り込みの切替・「定常化」の入口)。編集は行をその場で上書き、削除は行の削除で、版は残らない。会話からの置き換えは supersede で履歴が残る。
  - 根拠: web/src/Function/settings/MemorySettings.tsx:48-290 / ActivitySpaceSettings.tsx:291 / AccountSettings.tsx:95 / web/src/hooks/memoryData.ts:100-111 / _shared/memoryTools.ts:210-234
- CLAUDE.md 相当の「常に読み込む指示」は Space 単位にも人単位にも無い。あるのは口調(user_preferences.clay_tone)と AI Worker の ai_config.instructions だけで、後者は読むコードはあるが書く画面が無い。本番の AI Worker 16 のうち instructions があるものは0。
  - 根拠: 本番の activity_spaces / user_preferences / profiles の列一覧に指示の列なし / run-agent/index.ts:6824-6825 / _shared/clayVoice.ts:50-55 / run-agent/agentConfig.ts:120 / run-agent/context.ts:84 / web/src/Function/team/agentModel.ts:65(model 以外のキーは残すだけ) / web/src/Function/settings/AgentModelDialog.tsx:37
- ハーネスは definitions の行(見出しで読む Markdown、40,000字まで)。道具は listHarnesses(名前と「目的」の1行目)/ readHarness / createHarness / updateHarness で、保存時に checkHarness を通す。画面には公式カタログからの追加、既定の指定、Try、試験、検証役の較正、学んだ制約がそろっている。
  - 根拠: _shared/definition.ts:12-52,264 / _shared/harnessTools.ts:12-68,70,89-93,130-162 / web/src/AIP/harness/HarnessesPanel.tsx:297-482,668-710,732-860,916-1021 / web/src/Function/settings/SettingsView.tsx:86
- ハーネスの選ばれ方は「枠への結び付け」だけ。Element の実行は Element の definition_id → その Portfolio の definition_id の順で、Space の既定は見ない(既定を見るのは Portfolio の会話と Planner)。PRODUCT.md §6.2 の「1行の説明からモデルが選ぶ」は、チャットでモデルが listHarnesses を呼んだときにだけ起きる。panel の core に listHarnesses はあるが readHarness は無く、Element の実行の core からは listHarnesses も外してある。
  - 根拠: run-agent/index.ts:7749-7775(Element), 7421-7434(会話) / plan-initiative/index.ts:290-301 / PRODUCT.md:160-164 / _shared/copilotTurn.ts:53 / _shared/catalog.ts:157,163,172,185
- 本番でハーネスは一度も実行に結び付いていない。definitions 7行(公式6・自作1)、Space の既定 0/7、Portfolio に付いたもの0、Element に付いたもの0、automations に付いたもの0。copilot 79 実行で listHarnesses 10回・readHarness 3回・updateHarness 1回。definition_tests 0、verifier_calibration 0、見直し候補 0、constraint_drafts 0、rehearsal の実行 0、run_outcomes 50行のうち definition_id つき 0。
  - 根拠: 本番への集計 SQL(definitions, activity_spaces.default_definition_id, strategies/elements/automations.definition_id, agent_run_steps の題名, definition_tests ほか)
- SKILL.md の取り込みは Canvas 用にだけある。GitHub のリポジトリ・ファイル・貼り付けから SKILL.md と同じフォルダの .md を 30,000字まで束ね、canvas_skills に入れて generate-widget-app のプロンプトに足す。本番の canvas_skills は0行。
  - 根拠: web/src/Function/widget/generated/skills.ts:52-54,100-147 / supabase/functions/generate-widget-app/index.ts:52-64 / supabase/migrations/20270103090000_canvas_skills.sql:11-24
- Claude 側の対応物(同梱資料で確かめた範囲)。memory tool は client 側の道具 {type:"memory_20250818", name:"memory"} で、/memories に view/create/str_replace/insert/delete/rename。Managed Agents の memory store は変更ごとの版(memver)と redact を持つ。Agent Skills は説明だけ常に文脈に置き本文は必要時に読む。Messages API では container.skills と code execution で使う。動く文脈は top-level system を変えずに messages へ足す(role:"system" のメッセージは Sonnet 5.5 / Opus 5.5 / Haiku 5.5 で beta なし)。「Dreams」は同梱資料に記述が無い(要確認)。
  - 根拠: claude-api/shared/tool-use-concepts.md:323-345,463-478 / typescript/claude-api/tool-use.md:502-545,634-650 / shared/managed-agents-memory.md:138-170 / shared/agent-design.md:69,81-83 / shared/prompt-caching.md:5-13,65-81,95 / shared/preserved-thinking-migration/causes.md:38 / 同梱資料全体を dream で検索して0件

## 作ったのに使われていないもの

- **チャットの記憶の注入** — キャッシュは tools→system→messages の前方一致なので、system が変わると後ろの messages は一切キャッシュに乗らない。Sonnet 5.5 の thinking ブロックは system・tools・それまでの messages に束縛され、system の描き直しは system_rerendered として以後の thinking を無効にする(強制アカウントでは 400)。
  - 根拠: run-agent/index.ts:6817-6821,6834 と _shared/copilotTurn.ts:287。記憶は top-level system の2つ目のブロックに入り、chat() の呼び出しごとに描き直す。継続の slice では said が空(index.ts:558)で検索が走らず(_shared/memoryDb.ts:73-75)、同じターンの途中で system が変わる。
  - 直し方: port memory-turn-block-append-only。人のメッセージのときだけ読み、user メッセージ末尾の text ブロックとして transcript に残す。system からは外す。
- **remember で覚えたことが Space の会話の索引に出ない** — チャットはほぼ必ず Space の文脈で開くので、人が「覚えておいて」と頼んだ事実は索引に載らず、検索に当たったときしか戻らない。Space の durable な procedure も会話からは生まれないので、定常化(start_promotion は Space の durable procedure だけが対象: memoryTools.ts:314-319)の候補が出ない。本番の promotion_drafts は0。
  - 根拠: remember は常に personal に書く(_shared/memoryTools.ts:249-255)。Space の中で読む索引は activity_space_id = spaceId の durable だけ(_shared/memoryDb.ts:66-70)で、personal は入らない。
  - 直し方: port memory-tools-core-scope。索引を「その Space の durable + 本人の personal」にし、remember に scope(space/personal)を足す。RLS の memories_insert は Space のメンバーの書き込みを既に許している。
- **チャットの自動取り込み(着地の蒸留)** — 原因は記録からは特定できない。候補: (1) Sonnet 5.5 は thinking を切れず、max_tokens 2000(memoryCapture.ts:60)に thinking が含まれて JSON が途中で切れ、readDistilledCandidates が空を返す(memoryDistill.ts:125-129)。(2) 材料の step 題名が「実行の最初の60件」で、今回のターンのものではない(memoryCapture.ts:37-41)。チャットの step 題名は道具名だけ(index.ts:6870-6872)。(3) 道具の回数が slice ごとに0に戻る(index.ts:6884)。
  - 根拠: 条件を満たしたターン 58 に対し、チャット由来の episode は0行(source_session_id がある行なし、copilot の「記憶に残しました」step なし)。蒸留の結果はどこにも記録されない(run-agent/memoryCapture.ts:92-110 は失敗を console.error だけ)。
  - 直し方: port memory-capture-repair。蒸留を Haiku 5.5・thinking なし・max_tokens 4000 にし、候補数と stop_reason を run event に残す。材料を今回のターンの step に直す。
- **recall_memory / remember が panel で遅延読み込み** — 遅延の道具は道具の検索を先にしないと引数の形が見えない。本番の error step 61件中33件が、検索なしで呼んだ遅延の道具の必須引数の欠け(lead の集計)。
  - 根拠: panel の core に記憶の道具は無い(_shared/catalog.ts:163)。記憶の節は「recall_memory で本文を読めます」と案内する(_shared/memoryRetrieve.ts:128)。本番で remember は2回呼ばれて1回 error。
  - 直し方: port memory-tools-core-scope。recall_memory と remember を panel / conversation の core に、recall_memory を element の core に入れる。
- **記憶の検索(trigram)** — 短い日本語の語は前後の空白つき trigram が本文中の並びと合わず、完全に含まれていても閾値に届かない。recall_memory の典型的な呼び方(短い語)と、実行開始時の読み込み(長い依頼文)の両方で外れる。
  - 根拠: search_memories は word_similarity が 0.3 以上の行だけを通す(supabase/migrations/20261230090000_memory_search_within.sql:50-58)。本番で測ると、本文にそのまま含まれる3文字の日本語の語で 0.25、長い依頼文に対する title+gist で 0.136(title だけなら 0.5)、言い換え(同義語)は 0。
  - 直し方: port memory-search-lexical。部分一致・題名だけの一致・語ごとの一致率を rank に足す(SQL 関数の置き換えだけ)。
- **記憶の使用を記録する step の題名** — 単純な書き間違い。
  - 根拠: run-agent/index.ts:806 は `記憶を参照しました（${recorded} 件）` で、recorded は id の配列。本番の step 題名は件数ではなく id の先頭が出ている。空配列でも真なので0件でも書く。807 も昇格した記憶の id を並べる。
  - 直し方: recorded.length を出し、0件なら書かない。昇格は題名で書く(memory-tools-core-scope に含める)。
- **ハーネスの発見と選択(Element の実行)** — 人が Portfolio か Element に手で付けない限り、実行はハーネスなしで動く。Element の画面にはハーネスを選ぶ場所が無い(setElementDefinition の呼び手は Planner と Try だけ: web/src/hooks/initiativeMissionData.ts:267, web/src/AIP/harness/TryDefinition.tsx:39)。
  - 根拠: 結び付けは Element→Portfolio の枠だけで Space の既定は効かない(run-agent/index.ts:7749-7775)。element の core から listHarnesses を外してあり、開始メッセージに一覧も無い(_shared/catalog.ts:185, run-agent/context.ts:91-166)。本番の結び付けは0件。
  - 直し方: port harness-index-in-context と harness-slash-invocation。説明の索引を開始メッセージに置き、readHarness を core にし、Space の既定を解決の最後に足す。
- **ハーネスの試験(definition_tests)** — 試験を作る手段が製品のどこにも無いので、再生・較正・見直し候補・制約の起草まで後ろの仕組みがすべて空のまま。
  - 根拠: 切り出しの入口 capturePreview / captureSave はサーバーにだけある(run-agent/index.ts:474-486)。web・catalog・clayware-mcp に呼び手が無い(リポジトリ全体で capturePreview は index.ts だけ)。画面は「Audit log の終わった実行から記録する」と案内する(web/src/AIP/harness/HarnessesPanel.tsx:974)が、その画面は無い。本番 definition_tests は0行。
  - 直し方: port harness-evals-reachable。実行パネルに「試験例にする」を置き、チャットから試験を回す道具を足す。
- **AI Worker の指示(ai_config.instructions)** — 書く画面が無い。
  - 根拠: エンジンは読んで system に入れる(run-agent/agentConfig.ts:120, run-agent/context.ts:84)。設定のダイアログは model だけを編集し、instructions は残すだけ(web/src/Function/team/agentModel.ts:65)。本番 16 Worker 中 0件。
  - 直し方: port clay-instructions。AgentModelDialog に指示の欄を足す(Claude Code の subagent 定義の system prompt に当たる)。
- **記憶の版と取り消し** — 会話からの置き換えだけが履歴を残し、画面からの直しは残さない。forget は並行する作業が本番に先に入れたものと見られる(要確認)。
  - 根拠: 設定画面の編集は上書き、削除は物理削除(web/src/hooks/memoryData.ts:100-111)。本番の memories.status の CHECK には 'forgotten' があり migration 20270225100000_forget_memory が当たっているが、この worktree のコードと migration には無い。
  - 直し方: port memory-verbs-auto-memory。durable の編集を supersede に寄せ、忘れる操作は本番にある forgotten の扱いに合わせる(main を正とする)。
- **記憶の step がチャットに出ない** — Clay が何を覚え、何を思い出して答えたかが人に見えない。
  - 根拠: チャットの表示は reply・道具・接続などの step だけを拾い、type "memory" は拾わない(web/src/AIP/ai/copilotSteps.ts:103-151)。
  - 直し方: memory-verbs-auto-memory で1行の表示を足す。
- **context editing が記憶とハーネスの本文を消しうる** — recall_memory や readHarness で読んだ本文が長い実行の途中で消え、従うべきやり方を失う。
  - 根拠: Element の実行は入力 150k トークンで古い道具の結果を消し、除外は web と道具の検索だけ(run-agent/index.ts:4261-4266)。
  - 直し方: exclude_tools に recall_memory と readHarness を足す(memory-tools-core-scope / harness-index-in-context)。
- **SKILL.md の取り込み** — 取り込み先が Canvas の描き方の手引きだけ。
  - 根拠: GitHub から SKILL.md と参考の .md を読む実装は Canvas 用にある(web/src/Function/widget/generated/skills.ts:100-147)。ハーネスには使えず、本番の canvas_skills も0行。
  - 直し方: port harness-skill-format-and-import。同じ取得を共用し、SKILL.md をハーネスに変換して無効の状態で入れる。

## 項目

<a id="memory-turn-block-append-only"></a>
### memory-turn-block-append-only

- **Claude の機能**: Claude Code の MEMORY.md 索引(常に見える1行ずつの索引、本文は必要時に読む)を、プロンプトキャッシュと preserved thinking を壊さない append-only の形で注入する(prompt-caching.md の「system は凍らせ、動く文脈は messages に足す」)。
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

1) 回ごとに変わる文脈ブロック（ビュー・口調・記憶）を丸ごと system から外す。system は COPILOT_SYSTEM_PROMPT と道具の索引の1ブロックだけにして、会話の間バイト単位で変えない。キャッシュのドメインと一本の変更にまとめる。2) 人のメッセージのとき（chat.ts の state.messages.push の箇所）だけ loadMemoryContext を呼び、user メッセージに独立した text ブロックを足して transcript に保存する。ブロックは <clay-memory> のような見出しで囲み、人の言葉とは別ブロックにする（causes.md:102）。ビューの文脈と口調は、同じ位置で {role:"system"} メッセージとして足す。継続と承認の slice では足さない。3) transcript に contextShape: 2 の印を持たせる。印の無い既存の会話は今の組み立てのまま続け、deploy で prefix が変わらないようにする。4) 検証: web/tests で純関数 buildChatSystem(...) を試す。2回の組み立てでビューと記憶を変えても system が同一であることを確かめる。本番では、usage の run event に cache_read_input_tokens の比率を残し、response の input_transformations（thinking-binding-controls-2026-08-01 の beta が要る。要確認）も payload に残す。memory_uses は run 単位なので、メッセージごとの検証には使わない

#### レビューの指摘

- 前提: 以下の path は  からの相対。worktree はこの設計を書いた後に進んでいる（HEAD 5e6697e2、run-agent/index.ts は 1,345 行）。チャットの driver は run-agent/clay/drivers/chat.ts に移った（loadMemoryContext は :175、stream は :532）。設計に書かれた index.ts の行番号はすべて古い
- 記憶だけを外しても system は固まらない。2つ目の system ブロックには copilotContextHint(ctx) と claySpeakingStyle(tone) も入っていて（_shared/copilotTurn.ts:281-288）、ビューの文脈は画面ごとに変わる。このため、キャッシュの改善も preserved thinking の system_rerendered の解消も、この port だけでは起きない。設計はこれを risk に書いただけで、手当てしていない
- 検証の「memory_uses がメッセージごとに付く」は成り立たない。memory_uses には unique (memory_id, run_id) がある（supabase/migrations/20261129090000_memories.sql:153）。チャットは1会話で1 run を使い続ける（78 run に対して 127 メッセージ）ので、同じ記憶の2回目以降は記録されない（_shared/memoryDb.ts:128-130）
- 検証の「error step に thinking 署名の不一致が出ないこと」は、強制されていないアカウントでは何も捉えない。不一致は記録されるだけで error にならない（preserved-thinking-migration.md:145 の input_transformations）
- deploy した時点で進行中の会話の system が1回変わる件に、手当てが無い

#### 元の設計

1) チャットの system の2つ目のブロックから記憶を外す(copilotTurn.ts:287 の args.memories)。2) 人のメッセージが来たとき(isMessage)だけ loadMemoryContext を呼び、結果を user メッセージ末尾の text ブロックとして足して transcript に保存する(index.ts:7031 の push)。継続・承認の決定の slice では読み直さない。3) 索引は会話の最初のメッセージで全体を出し、以後は transcript.memoryAnnounced(出した id)との差分だけを「索引に増えたもの」として足す。置き換えられた id は1行で知らせる。4) 記憶は記録(データ)なので role:"system" には上げず user ターンの text に置く。表示用の ai_sessions.messages には入れない。5) 使用の記録は今と同じく本文が入った id だけ。Element の実行と Portfolio の会話は今のまま(開始メッセージに1回)。

- **流用する資産**: loadMemoryContext / durableIndexLines / pickBodies / memorySection、transcript の保存、noteMemoryUse と memory_uses、設定画面
- **変えるファイル**: `supabase/functions/_shared/memoryRetrieve.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/memoryRetrieve.test.ts`, `web/tests/copilotContext.test.ts`
- **migration**: なし(Transcript 型に memoryAnnounced?: string[] を足すだけ。index.ts:272)
- **API**: 新しいパラメータなし。system を会話の間バイト単位で不変にする(描画順は tools → system → messages)。messages 末尾の cache_control: {type:"ephemeral"} を別ドメインが置く前提を作る。
- **リスク**: 同じ system ブロックに現在のビュー・口調・日付もある(copilotTurn.ts:287)。それらも同時に動かさないと system は変わり続ける。deploy 時に進行中の会話の system が1回だけ変わる(強制アカウントでは thinking の不一致で 400 になりうる。会話は短い: 79 実行中 67 が 20 メッセージ未満)。途中で増えた durable を差分で出し忘れても recall で届く。
- **検証**: web/tests: 純関数 memoryTurnBlock(indexRows, bodies, announcedIds) の試験、「同じ会話の2回の組み立てで system が記憶の有無によらず同一」「人のメッセージのときだけブロックが付く」。deno check。本番: agent_run_events の usage で cache_read の比率、error step に thinking 署名の不一致が出ないこと、memory_uses がメッセージごとに付くこと。

<a id="memory-tools-core-scope"></a>
### memory-tools-core-scope

- **Claude の機能**: memory tool の「いつでも読める・書ける」(/memories を常に view / create できる)。Claude Code の user memory と project memory の2つの置き場。
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

1) recall_memory と remember を panel / conversation の core に、recall_memory を element の core に入れる（catalog.ts の ENTRY_POLICIES）。対象は新しい会話だけで、transcript の版の印で分ける。2) remember は personal のままにする。loadMemoryContext に includePersonal を足して panel の入口だけ true にし、本人の personal durable を（個人）の印つきで索引に入れる。Element の実行と会話では false にする。search_memories の personal も、Element の実行のときは p_include_personal=false で外す。3) Space への共有は、新しい道具 shareMemoryToSpace(memoryId) を write・承認カード（入力の hash に結び付けた agent_actions）として足すか、今ある設定画面の共有に案内する。4) forget_memory を DELETES に入れる（会話では deny、external は destructive の印）。5) runLifecycle.ts:163 は recorded.length にし、0件なら書かない。昇格は題名で書く。6) clay/execute.ts:3468 の exclude_tools に "recall_memory" を足す（context editing はサーバー側の処理で、preserved thinking を壊さない: preserved-thinking-migration.md:24）。検証: aipCatalog.test の core・effect の一覧、loadMemoryContext のクエリを組む純関数の試験。本番: remember の error step 数、memory step の題名

#### レビューの指摘

- remember が personal にだけ書くのは意図した設計で、穴ではない。_shared/memoryTools.ts の remember 実行部のコメントに、Space の記憶は Space の仕事（取り込み・答えられた standing question）か、本文を見せたうえで設定画面から共有したものからだけ生まれる、と書いてある。設計はこの線を、承認なしの scope:"space" で越える
- Web や連携先から読んだ文章を Clay が remember(scope:space) で durable にすると、Space 全員の Clay の索引に毎回載る。今は personal なので被害は本人に限られている。RLS の memories_insert は is_activity_space_member だけを見る（memories.sql:168-172）。viewer でも書けるかは要確認
- 索引に personal を足す変更を loadMemoryContext（_shared/memoryDb.ts:61-70）に入れると、Element の実行と Portfolio の会話も同じ関数を通るので、本人の personal 記憶が Space で共有される run の記録に入る。search_memories は既に scope='personal' を通している（20270219193512_drop_domains.sql:1135-1141）。本文については、この漏れは今も起きている
- noteMemoryUse は run-agent/clay/runLifecycle.ts:163 に移った。recorded は string[] で（memoryDb.ts:121-146）、題名に id が出る不具合は本当にある
- forget_memory が既にある（memoryTools.ts の FORGET_TOOL、MEMORY_TOOLS は5つ）。DELETES に入っていないので effect は write になり（_shared/catalog.ts:41,53-55）、Portfolio の会話（writeAreas に memory）からも呼べ、取り消しできない消去が承認なしで走る
- 道具の定義から defer_loading を外すのは tool_schema_changed に当たりうる（causes.md:38）。チャットは道具を呼び出しのたびに組み直す（copilotTurn.ts:268-276）ので、進行中の会話すべてに効く

#### 元の設計

1) recall_memory と remember を panel / conversation の core に、recall_memory を element の core に入れる(catalog.ts:163,172,185)。2) 索引の読み込みを「その Space の durable または本人の personal」にする(memoryDb.ts:66-70)。personal の行には（個人）の印。3) remember に scope: "space" | "personal"(既定 personal)を足し、runMemoryTool が ambient の spaceId を remember に渡す(memoryTools.ts:117-118,237-258)。説明文に「チームの決まり・連携の癖は space、本人の好みは personal、迷ったら personal。保存先を返事に書く」。4) index.ts:806 を recorded.length に直し、0件なら書かない。807 は題名で書く。5) Element の実行の context editing の exclude_tools に recall_memory を足す(index.ts:4265)。AI なしでも設定画面から同じ行を読み書きできる。

- **流用する資産**: catalog の ENTRY_POLICIES、writeDurableMemory、RLS の memories_insert(メンバーは origin person で Space に書ける)、設定画面の Space/Account の Memory
- **変えるファイル**: `supabase/functions/_shared/catalog.ts`, `supabase/functions/_shared/memoryTools.ts`, `supabase/functions/_shared/memoryDb.ts`, `supabase/functions/_shared/memoryRetrieve.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/aipCatalog.test.ts`, `web/tests/memoryWriter.test.ts`, `web/tests/memoryRetrieval.test.ts`
- **migration**: なし
- **API**: 道具の定義から defer_loading を外す(recall_memory, remember)。context_management.edits[0].exclude_tools に "recall_memory" を追加。
- **リスク**: 道具の定義が変わるので、進行中のチャットの prefix が1回変わる。Space の記憶を会話から誰でも書けるようになる(RLS は既に許している)。Space に書いた事実は全員の Clay に効くので、説明文と返事での明示で受ける。
- **検証**: web/tests: core の一覧、scope ごとの書き先、索引に personal が入ること。deno check。本番: remember の error step が出ないこと、scope=space・origin=person の行、memory step の題名が件数になること。

<a id="memory-capture-repair"></a>
### memory-capture-repair

- **Claude の機能**: Claude Code の auto-memory のうち「仕事の後に自動で残す」側。Clay の蒸留(finish / 着地)が実際に動くようにする。
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

1) 判定を step から数える。最後の message step より後の action / write / error の step（server の web step を含む）を純関数 turnToolCount(steps) で数え、2以上で蒸留する。材料も同じ切り出しで、題名は catalogOperation の1行（catalog.ts:234-238）にする。2) capture は rest の前に、Haiku で同期して走らせる（数秒）。3) distillOnce: model "claude-haiku-5-5"、thinking {type:"disabled"}、max_tokens 4000、output_config {effort:"low", format:{type:"json_schema", schema}}。maxItems は残してよい（実行で通っている）。4) recordUsage(u, model) にして、costOf を呼び出し側の model で計算する。5) 試みのたびに kind "usage" の run event に {purpose:"memory_distill", skipped?: "toggle"|"budget"|"threshold"|"no_call", candidates, written, stop_reason} を残す（runEvents.ts の payload）。0件・失敗・スキップの理由が本番の記録で分かるようにする。検証: web/tests で turnToolCount と材料の切り出しを試す。本番: memories で source_session_id がある行、purpose=memory_distill の skipped と stop_reason の分布

#### レビューの指摘

- 原因の推定 (1)（thinking で JSON が切れる・スキーマ）には反証がある。Element の実行の finish も同じ distillOnce・同じ DISTILL_SCHEMA（maxItems:2 を含む）・Sonnet 5.5 を通り（run-agent/clay/execute.ts:1822、memoryCapture.ts:56-70）、12/3 に episode を2件作っている。チャットにだけ当てはまる原因の方が強い
- toolCallsThisTurn は client 側で実行した道具だけを数える（clay/drivers/chat.ts:242-245）。web_search / web_fetch / code_execution / tool_search はサーバーの道具で execute を通らない。一方、webSteps は step を書く（chat.ts:572）。「道具2回以上のターン 58」は step から数えているので多めに出ている可能性が高く、基準の数え方がコードの判定と合っていない
- capture は rest("awaiting_input") と notifyDone の後に走る（chat.ts:661-668）。人の次のメッセージで別の chat() が同じ run を動かすので、recordUsage の読み・足し・書き（chat.ts:429-439）が競合して費用が失われうる。waitUntil の壁時計の中で打ち切られる可能性もある
- recordUsage は costOf(DEFAULT_AGENT_MODEL, u) に固定されている（chat.ts:433）。Haiku に変えても Sonnet の単価で数える。「Haiku の単価で recordUsage」には model を引数に取る変更が要る
- 材料が実行の最初の60件という指摘（memoryCapture.ts:37-41）は正しい
- API の引数は正しい。Haiku 5.5 は effort high 以下で thinking: {type:"disabled"} を受ける（models.md:91）。Haiku 5.5 にはサーバー側の fallback が無い

#### 元の設計

1) distillOnce を claude-haiku-5-5 固定・thinking なし・max_tokens 4000 にする(今は実行のモデルで max_tokens 2000: memoryCapture.ts:58-63)。費用は Haiku の単価で recordUsage。2) DISTILL_SCHEMA の maxItems: 2 を外す(構造化出力は配列の複雑な制約に非対応。件数は readDistilledCandidates が既に2件に切る: memoryDistill.ts:131)。3) 候補数と stop_reason を返し、usage の run event の payload に {purpose:"memory_distill", candidates, stop_reason} を足す(runEvents.ts:217,283 の payload は jsonb)。4) チャットの材料を「最後の message step より後の step」にする(今は実行の最初の60件: memoryCapture.ts:37-41)。題名が道具名だけなので catalogOperation(catalog.ts:234-238)の1行を使う。5) 道具の回数は step から数える(今は slice ごとに0に戻る: index.ts:6884)。

- **流用する資産**: captureMemories / writeDistilledEpisodes / scrubCandidate、agent_run_steps、agent_run_events、aiPricing の Haiku の単価
- **変えるファイル**: `supabase/functions/run-agent/memoryCapture.ts`, `supabase/functions/_shared/memoryDistill.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/memoryCapture.test.ts`, `web/tests/memoryDistill.test.ts`
- **migration**: なし
- **API**: client.messages.create({ model: "claude-haiku-5-5", max_tokens: 4000, thinking: {type: "disabled"}, system, messages, output_config: { effort: "low", format: { type: "json_schema", schema } } })。Haiku 5.5 は effort high 以下で thinking を切れる(models.md:91)。Sonnet 5.5 のままにするなら thinking: {type:"between_tools"}(models.md:89)。
- **リスク**: 0件の原因は未特定なので、記録を足してから原因を確かめる順になる。Haiku の蒸留の質は Sonnet より落ちうるが、episode は索引に載らず90日で消える層なので雑音の影響は限られる。
- **検証**: web/tests: スキーマ、材料の切り出し(純関数)、しきい値。deno check。本番: memories で source_session_id がある行の数、agent_run_events の purpose=memory_distill の candidates と stop_reason の分布。

<a id="harness-index-in-context"></a>
### harness-index-in-context

- **Claude の機能**: Agent Skills の progressive disclosure(説明は常に文脈、本文は必要時に読む)と、説明による自動選択。PRODUCT.md §6.2 の 2。
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: memory-turn-block-append-only

#### レビューで直した設計

1) Element の実行: loadDefinition の candidates の最後に Space の既定を足す。scope は "space" として strategy と同じ方針の扱いにする（型・ループ・点検は課さない）。2) 結び付けが無いとき、開始メッセージ（context.ts の opening、append-only）に harnessIndexLines(defs, defaultId)（最大30行・harnessSummary）を置き、readHarness と listHarnesses を element の core に入れる。3) Element の実行で readHarness が成功したら、その id を run の状態に残し、finish の outcome 記録の definition に渡す（outcomeCollector の args.definition）。較正と試験の対象に乗せるため。4) チャットは readHarness を panel の core に足すだけにする（新しい会話から）。5) execute.ts:3468 の exclude_tools に "readHarness"。検証: definitionResolution.test に既定を含む解決、索引の純関数、aipCatalog.test の core。本番: execute の step の readHarness、run_outcomes で definition_id がある行

#### レビューの指摘

- Element の解決は run-agent/clay/contextLoad.ts:139-166 に移った。Element の定義 → Portfolio の定義の順で、Space の既定は見ない（主張は正しい。行番号は古い）
- Space の既定を Element の実行に足すとき、どう扱うかが書かれていない。今は scope が "element"（契約: 成果物の型・ループ・点検）か "strategy"（方針）の二つしかない（contextLoad.ts:165）。既定は Portfolio の会話・Planner 向けに選ばれる（chat.ts:775-792、plan-initiative/index.ts:290-301）ので、契約として課すと自動化の実行が型違いで止まりうる
- モデルが選んだハーネスが run_outcomes に乗らない件を risk で済ませている。outcomeCollector は args.definition から definition_id を入れる（_shared/outcomeCollector.ts:172）ので、記録の口は既にある
- チャット側は listHarnesses が既に panel の core にあり（catalog.ts:158 READ_CORE）、プロンプトも案内している（copilotTurn.ts:53）。会話の最初に索引を差し込むより、readHarness を core に足すだけで足りる。memory-turn-block に依存させる理由が弱い

#### 元の設計

1) 純関数 harnessIndexLines(defs, spaceDefaultId) を harnessTools.ts に置く。1行は「名前 — 目的の1行 [id]（既定）」、最大30行・800トークン(harnessSummary: harnessTools.ts:90-93 を使う)。2) Element の実行で定義が結び付いていないとき(index.ts:7749-7775 が null)、開始メッセージに「この Space のハーネス。合うものがあれば readHarness で読んで従う。無ければ使わない」を足す。readHarness と listHarnesses を element の core に(catalog.ts:185)。読んだハーネスは方針として従い、成果物の型とループは課さない(Portfolio の定義と同じ扱い: index.ts:2996-2999)。3) Space の既定を Element の実行の解決の最後に足す(Element → Portfolio → Space の既定。会話と Planner は既にそうしている: index.ts:7421-7434)。4) チャットは会話の最初のメッセージのブロックに同じ索引を置く(transcript.harnessAnnounced、append-only)。readHarness を panel の core に(catalog.ts:163)。5) 名前で指定されたもの(Element / 自動化の definition_id)が常に勝つ。6) exclude_tools に readHarness。

- **流用する資産**: definitions、listHarnesses / readHarness、harnessSummary、resolveDefinition、Space の既定(default_definition_id)、ハーネスの画面
- **変えるファイル**: `supabase/functions/_shared/harnessTools.ts`, `supabase/functions/_shared/catalog.ts`, `supabase/functions/run-agent/context.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/harnessWriteTools.test.ts`, `web/tests/definitionResolution.test.ts`, `web/tests/aipCatalog.test.ts`
- **migration**: なし
- **API**: 道具の定義から defer_loading を外す(readHarness: panel と element、listHarnesses: element)。context_management.edits[0].exclude_tools に "readHarness" を追加。
- **リスク**: 合わないハーネスを読んで従うことがある(方針扱いなので型やループは課されない)。開始メッセージが最大800トークン増える。Space の既定が Element の実行に効き始めるのは挙動の変更(本番は既定0件なので今は影響なし)。モデルが選んだハーネスは run_outcomes の definition_id に入らない(リンクから解決するため)ので較正には乗らない。
- **検証**: web/tests: 索引の純関数、Space の既定を含む解決、core の一覧。deno check。本番: execute の実行の step に readHarness が出ること、copilot の readHarness の回数(今は 79 実行で3回)。

<a id="clay-instructions"></a>
### clay-instructions

- **Claude の機能**: CLAUDE.md(常に読み込む指示。プロジェクト単位と個人単位)と、subagent 定義の system prompt。
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: memory-turn-block-append-only

#### レビューで直した設計

1) migration: activity_spaces.clay_instructions text check(char_length<=4000)、user_preferences.clay_instructions text check(<=2000)。to_regclass ガードを付ける。Space の列の更新は owner / admin だけに限る（列 grant と、既存の update ポリシーに role 条件を足す。形は既存ポリシーを読んで決める）。2) チャット: 会話の最初の人のメッセージで、Space と本人の指示を <clay-instructions> の text ブロックとして user ターンに1回だけ置く。途中で変わったら、次の人のメッセージの直後に {role:"system", content:"指示が更新されました: …"} を足す。非対応モデルの 400 では user ターンの text に落とす。3) Element の実行と Portfolio の会話は、開始メッセージに Space の指示だけを入れる。4) AgentModelDialog に instructions の欄を足すのは単独で S・P1 として先に出す（agentModel.ts の draft に1キー足すだけ）。5) scrubText で保存時に秘密を検査する。検証: migration の文字列試験、instructionBlocks の純関数、agentModelPatch の試験。本番: 列に値がある件数、Worker で instructions がある件数

#### レビューの指摘

- activity_spaces の更新ポリシー（activity_spaces_update と is_delegated_request: migrations/20261029120000_activity_space_scope.sql）と列ごとの grant の形を確かめていない（要確認）。owner だけが書けることを保証する手段が書かれていない
- チャットで「静的な system の後ろに固定ブロック」を置く案は、今そのブロックがビューの文脈で毎回変わる（copilotTurn.ts:287）ので、memory-turn-block の手当てが済むまで成り立たない。causes.md:38 は「会話ごとの事実は最初のターンに入れ、変更は role:"system" を足す」を勧めている
- role:"system" の途中挿入の位置の規則は正しく書けている（prompt-caching.md:81: user の後、最後か assistant の前、text のみ）。Sonnet 5.5 は beta なしで使える（prompt-caching.md:67）
- AI Worker の instructions は Element の実行の system に入る（run-agent/context.ts:84）。チャットは AI Worker を通らないので、Worker の指示はチャットに効かない。設定画面ではこれを明示する必要がある

#### 元の設計

1) Space の指示: activity_spaces.clay_instructions(4,000字、owner が書く)。Settings の Space の Memory の上に欄。2) 人の指示: user_preferences.clay_instructions(2,000字)。Preferences の Clay の口調(SettingsView.tsx:229-231)の下。3) AI Worker の指示: 既にある ai_config.instructions に AgentModelDialog で欄を足す(agentModel.ts の draft に加える)。4) 読み込み: チャットは会話の開始時に1回描いて transcript に固定し、静的な system の後ろのブロックとして毎回同じバイトで送る。途中で変わったら、次の人のメッセージの後に role:"system" のメッセージで差分を足す。Element の実行と Portfolio の会話は開始メッセージに Space の指示を1回(人の指示はチームの記録を変えないので入れない。clay_tone と同じ線: clayVoice.ts:47-55)。5) 保存時に scrubText で秘密を止める。6) 指示は人が書く決まりで従う、記憶は記録で従わない、と見出しで分ける。Clay は指示を自分で書き換えず、提案までにする。

- **流用する資産**: user_preferences の読み込み(index.ts:6824)、設定画面の Space / Preferences、AgentModelDialog、memoryScrub の scrubText、列ごとの grant の書式(20261129090000_memories.sql:239-248)
- **変えるファイル**: `supabase/migrations/`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/run-agent/index.ts`, `supabase/functions/run-agent/context.ts`, `supabase/functions/run-agent/conversation.ts`, `web/src/Function/settings/ActivitySpaceSettings.tsx`, `web/src/Function/settings/SettingsView.tsx`, `web/src/Function/settings/useUserPreferences.ts`, `web/src/Function/settings/AgentModelDialog.tsx`, `web/src/Function/team/agentModel.ts`
- **migration**: あり。activity_spaces.clay_instructions と user_preferences.clay_instructions を足す(to_regclass ガード、長さの check、列ごとの grant)。Space の列を owner だけが書けるかは activity_spaces の既存の policy を確かめる(要確認)。Worker の指示は列を足さない。
- **API**: system: [{type:"text", text: 静的な部分, cache_control:{type:"ephemeral"}}, {type:"text", text: 会話開始時に固定した指示}]。途中の変更は messages に {role:"system", content:"…"} を足す(Sonnet 5.5 / Opus 5.5 / Haiku 5.5 は beta なし。user メッセージの直後に置く。非対応モデルは 400 なので user ターンの text に落とす)。
- **リスク**: 指示で承認や権限は越えられない(エンジンが守る)が、過大な文言で Clay の振る舞いがぶれる。途中の変更が効くのは次のメッセージから。Sonnet 5.5 は道具の結果の直後の system メッセージを信用しないことがある(causes.md:102)ので、必ず人のメッセージの直後に置く。
- **検証**: web/tests: 純関数 instructionBlocks(space, person) と「2回の組み立てで system が同一」、migration の文字列試験、agentModel の patch。deno check。本番: 列に値がある Space の実行の status step、Worker の ai_config.instructions の件数(今は 0/16)。

<a id="memory-verbs-auto-memory"></a>
### memory-verbs-auto-memory

- **Claude の機能**: memory tool の create / str_replace / delete / rename と、Claude Code の auto-memory(モデルが会話の途中で自分から書く)。Managed Agents の memory version と redact。
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: memory-tools-core-scope, memory-capture-repair

#### レビューで直した設計

1) noticed は作らない。自動の取り込みは memory-capture-repair の landing 蒸留に一本化する。2) update_memory(id, title?, gist?, body?) を足し、supersede で書く（writeDurableMemory の置き換え手順を使う）。設定画面の updateMemory も RPC か同じ手順に寄せ、履歴に版が出るようにする。3) 設定画面の deleteMemory を forget（status forgotten、内容消去）に置き換え、台帳を一つにする。4) チャットの copilotSteps.ts:103-151 に type 'memory' の1行表示を足す（純関数を試験する）。検証: memoryWriter.test に supersede の連鎖、copilotSteps の純関数。本番: supersedes_id の連鎖、memory step の表示

#### レビューの指摘

- forget_memory は既にある（_shared/memoryTools.ts の FORGET_TOOL、supabase/migrations/20270225100000_forget_memory.sql、web/tests/memoryForget.test.ts）。「この worktree に無い・要確認」という前提は誤り
- basis:"noticed" は、landing の蒸留（memory-capture-repair）と同じ episode を作る二つ目の経路になる。外から読んだ文章を episode に入れる経路にもなり、使用3回で自動昇格する（memoryStore.ts:73）。重複を避けて今あるものを使う原則に反する
- 設定画面の編集は行の上書き（web/src/hooks/memoryData.ts:99-105）、削除は物理削除（:107-110）で、forget の台帳（行を forgotten で残す）とも一致していない

#### 元の設計

1) remember に basis: "asked" | "noticed" を足す。asked は今と同じ durable(人の言葉)。noticed は Clay が自分で気づいたことで、episode(未審査・90日・3回使用で昇格)として書く。道具は検査済みの候補を pendingEpisode で返し、driver が service role で writeDistilledEpisodes に通す(recall の usedIds、start_promotion の promotionRunId と同じ受け渡し: index.ts:6885-6899)。Element の実行にも noticed だけ出す。2) update_memory(id, title?, gist?, body?): 新しい行を書いて古い行を superseded にする(memoryTools.ts:210-234 の手順)。設定画面の durable の編集(memoryData.ts:100-106)も同じ関数に寄せ、「Show history」(MemorySettings.tsx:139)に版が出る。3) forget_memory(id): 本番にある forgotten の扱いに合わせる。削除と同じく、名前を示して了承を得てから。4) チャットに type "memory" の step を1行で出す(「覚えました: 題名」「記憶を参照しました」)。

- **流用する資産**: memories、writeDurableMemory、writeDistilledEpisodes、scrubCandidate と命令形の除外、supersedes_id の連鎖、設定画面の履歴、promotionDue
- **変えるファイル**: `supabase/functions/_shared/memoryTools.ts`, `supabase/functions/_shared/memoryDistill.ts`, `supabase/functions/_shared/catalog.ts`, `supabase/functions/run-agent/index.ts`, `web/src/hooks/memoryData.ts`, `web/src/Function/settings/MemorySettings.tsx`, `web/src/AIP/ai/copilotSteps.ts`, `web/src/AIP/ai/CopilotMessages.tsx`, `web/tests/memoryWriter.test.ts`
- **migration**: なし(本番の status の CHECK には forgotten が既にある。migration 20270225100000_forget_memory はこの worktree に無いので、main に入った形を確かめてから合わせる: 要確認)
- **API**: なし(自前の client tool の定義だけ)。memory_20250818 は使わない。
- **リスク**: 外から読んだ文章を Clay が noticed で残す経路になる。episode 止まり・秘密の検査・命令形の除外・「記憶は記録」の見出しで受けるが、使用3回で自動昇格する(memoryStore.ts:73)ので、Web や連携を読んだターンの noticed は自動昇格させない印が要る(本文先頭の由来行で持つ)。雑音が増える。
- **検証**: web/tests: basis ごとの layer と origin、supersede の連鎖、copilotSteps の純関数。deno check。本番: layer=episode で source_session_id がある行、supersedes_id の連鎖の長さ、memory step の表示。

<a id="memory-search-lexical"></a>
### memory-search-lexical

- **Claude の機能**: memory tool の view(/memories を確実に引ける)に当たる、検索の当たりやすさ。
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

drop_domains の版の本文をそのまま写し、found.rank の greatest(...) に3つを足す: case when strpos(lower(m.search_text), lower(btrim(p_query)))>0 then 1.0 else 0 end、word_similarity(m.title, p_query)、語ごとの一致率（regexp_split_to_table で2文字以上の語に割り、strpos で含まれる割合を数える）。to_regclass('public.memories') と to_regprocedure のガードを付け、ファイル名は最新の migration より後にする。recall_memory の説明に「短い語を2〜3個、空白区切り」と足す。検証: memoryMigration.test の文字列試験（strpos と、戻りの列に domain_id が無いこと）。本番では読むだけ: 実データの語で RPC を呼んだ件数

#### レビューの指摘

- search_memories の最新の定義は 20261230090000 ではなく、20270219193512_drop_domains.sql:1117-1141 で drop して作り直したもの（domain_id を外した戻りの型）。「同じ署名で置き換え」はこの版を元にしないと、戻りの型の不一致で create or replace が失敗する
- それ以外の方向（閾値・RLS invoker・Space の絞り込みはそのまま、部分一致を rank に足す）は妥当

#### 元の設計

search_memories の rank を「既存の2つ・部分一致(search_text に query がそのまま含まれれば 1.0)・題名だけの一致(word_similarity(title, query))・語ごとの一致率(query を空白と句読点で割った2文字以上の語のうち本文に含まれる割合)」の最大にする。閾値 0.3、引数、戻り、RLS(invoker)、Space の絞り込みは変えない。recall_memory の説明に「短い語を2〜3個、空白で区切る」と書く。行数が小さい設計(topic ごとに durable 1行、索引60行はモデルが直接読む)なので、意味の突き合わせは索引を読むモデルに任せる。

- **流用する資産**: search_memories、pg_trgm、memories_search_trgm の索引、recall_memory、loadMemoryContext
- **変えるファイル**: `supabase/migrations/`, `supabase/functions/_shared/memoryTools.ts`, `web/tests/memoryMigration.test.ts`
- **migration**: あり。search_memories を同じ署名で置き換える(to_regclass('public.memories') ガード。本番の最新 20270225100000 より後の版)。
- **API**: なし
- **リスク**: 部分一致と語の一致で、長い依頼文に弱い当たりが増える(上位5件と2,000トークンの上限で受ける)。
- **検証**: web/tests: migration の文字列試験。本番(読み取りだけ): 実データの題名の語で search_memories を呼んだ件数の集計、memory_uses の増え方。測定の出発点は 締め日=0.25、title+gist 対 長文=0.136。

<a id="harness-skill-format-and-import"></a>
### harness-skill-format-and-import

- **Claude の機能**: SKILL.md(frontmatter の name / description、本文、同じフォルダの参考資料)と、公開されている Skill の取り込み。
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: harness-index-in-context

#### レビューで直した設計

1) 見出し「使う場面」「参考資料」を足し、harnessSummary は目的と使う場面の1行にする。2) 取り込みは resolveSkillImport（web/src/Function/widget/generated/skills.ts:100-147）を web/src/Function/shared に上げて共用し、純関数 skillToHarness で変換する。参考の .md は Note にせず、本文の「# 参考資料」の下に束ねる（40,000字の上限の中で、超えた分は落としたことを1行書く）。scripts は落として明記する。3) enabled:false で入れ、由来の URL を残す。createHarness に enabled を足す。検証: canvasSkills.test と definition.test に skillToHarness・新しい見出し・上限の試験

#### レビューの指摘

- 取り込みの時点で横の .md を Space の Note にすると、人が確かめる前の外から来た文章が、Space のすべての Clay の readNote・検索から読める記録になる。ハーネスを無効で入れる安全の線が Note の側で破れる
- definition.ts と web/src/AIP/harness/harnessDefinition.ts の写しは両方ある（試験が一致を保つ前提は妥当）

#### 元の設計

1) definition.ts の見出しに「使う場面 / When to use」と「参考資料 / References」を足す(definition.ts:264。web 側の写し harnessDefinition.ts は同じバイトで更新。試験が一致を保つ)。harnessSummary は「目的の1行 + 使う場面の1行」(240字)。checkHarness は使う場面が無いと hint。2) 参考資料は Note の名前か添付ファイル名の箇条書き。モデルは必要時に readNote / searchFiles / readFile で読む。3) 取り込み: Settings の Harnesses に「Skill を取り込む」。Canvas の resolveSkillImport(skills.ts:100-147)を Function/shared に上げて共用し、純関数 skillToHarness(text) で変換する(name → 名前、description → 目的の1行と使う場面、本文 → 進め方、横の .md → Space の Note にして参考資料に並べる)。scripts は取り込まず、落としたことを本文に1行残す。4) 取り込んだものは enabled: false で入り、人がエディタで読んで On にする。由来の URL は本文末尾に1行。5) createHarness に enabled の引数を足し、Clay がチャットから作るときも無効で作れるようにする。

- **流用する資産**: definitions と checkHarness、ハーネスのエディタ、resolveSkillImport と guideName、Note(readNote / listNotes)、ファイルの道具、enabled の列
- **変えるファイル**: `supabase/functions/_shared/definition.ts`, `web/src/AIP/harness/harnessDefinition.ts`, `supabase/functions/_shared/harnessTools.ts`, `web/src/Function/widget/generated/skills.ts`, `web/src/AIP/harness/HarnessesPanel.tsx`, `web/src/hooks/definitionData.ts`, `web/tests/canvasSkills.test.ts`, `web/tests/definition.test.ts`
- **migration**: なし
- **API**: なし
- **リスク**: 取り込んだ Skill は外から来た指示なので、無効で入れて人が読むことを必ず通す。Skill が前提にするシェル・ファイル・スクリプトは Clay に無いので、変換で落としたものを明記する。definition.ts と web の写しのずれ(試験が止める)。
- **検証**: web/tests: skillToHarness(frontmatter・参考の切り出し・scripts を落とす)、新しい見出しの読み取り、harnessSummary。deno check。本番: enabled=false で由来の行がある definitions、readNote の step。

<a id="harness-slash-invocation"></a>
### harness-slash-invocation

- **Claude の機能**: Claude Code の /skill-name(人が名前で呼ぶ)。PRODUCT.md §6.2 の 3。
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: memory-turn-block-append-only, harness-index-in-context

#### レビューで直した設計

1) Agent 画面の入力欄の / 一覧は useDefinitions（有効なものだけ）から出す。2) driver は userDb で definitions を読み、Space の一致と enabled を確かめる（だめなら readHarness と同じ文で断る）。同じ会話で初めてのときだけ本文を text ブロックとして足し、transcript.harnessAnnounced に id を残す。2回目以降は「ハーネス『X』[id] に従う」の1行だけにする。3) DelegateToAiForm に選択を足し、setElementDefinition（web/src/hooks/definitionData.ts）で elements.definition_id を書く。clayware-design スキルの手順を通す。検証: body からブロックを作る純関数の試験。本番: elements で definition_id がある件数、run_outcomes の definition_id

#### レビューの指摘

- user メッセージにハーネスの本文（最大40,000字）を毎回貼ると、指定のたびに prefix が膨らむ
- body の harnessId を、その run の Space に属していて有効であることを userDb（RLS）で確かめる手順が書かれていない

#### 元の設計

1) Agent 画面の入力欄で / を打つと Space の有効なハーネスの一覧が出る。選ぶとメッセージに印が付き、送信の body に harnessId が乗る。2) driver はその user メッセージの末尾に「この依頼はハーネス『X』に従う」と本文を text ブロックで足す(記憶のブロックと同じ場所、append-only)。step に「ハーネス『X』を指定」。3) 同じ選択を Element の「AI に任せる」(DelegateToAiForm)に足し、elements.definition_id を書く(setElementDefinition は今 Planner と Try からしか呼ばれない)。汎用のチャットは Agent 画面だけのまま。

- **流用する資産**: useDefinitions、definitionPrompt、setElementDefinition(web/src/hooks/definitionData.ts:127-130)、チャットの body、Element の definition_id による解決
- **変えるファイル**: `web/src/AIP/ai/ClaywareCopilotPanel.tsx`, `web/src/AIP/ai/useClaywareCopilot.ts`, `web/src/ActivitySpace/execution/element/agent/DelegateToAiForm.tsx`, `supabase/functions/run-agent/index.ts`
- **migration**: なし
- **API**: なし(user メッセージの content に text ブロックを1つ足すだけ)
- **リスク**: 画面の作業なので clayware-design スキルの手順を通す。無効化されたハーネスの id が送られたときは断る(readHarness と同じ: harnessTools.ts:126)。
- **検証**: web/tests: body からブロックを作る純関数。本番: 指定の step、elements.definition_id が付いた件数(今は0)、run_outcomes の definition_id。

<a id="harness-evals-reachable"></a>
### harness-evals-reachable

- **Claude の機能**: skill-creator の evals(Skill を試験例で確かめて直す)。
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: harness-index-in-context, harness-slash-invocation

#### レビューで直した設計

1) definitionTestData.ts に invokeDefinitionTest({action:'capturePreview'|'captureSave'}) の薄い関数を2つ足す。AgentRunPanel の終わった実行に「試験例にする」を置き、HarnessesPanel.tsx:974 の案内を直す。2) チャットの runHarnessTests は panel だけの write とし、件数と見込みの費用を示す承認カードを通す。月の予算の検査も通す。3) last_model の migration は後回しにする。優先度は P2（ハーネスに結び付いた実行が出てから）。検証: definitionTestModel の入口の試験。本番: definition_tests の行数

#### レビューの指摘

- 「reuses: previewDefinitionTestCapture / saveDefinitionTestCapture」は web に無い。web/src/hooks/definitionTestData.ts には型 CapturePreview / CaptureSave（:54-72）と launchDefinitionTestRun / deleteDefinitionTest しか export されていない。サーバー側の入口は run-agent/index.ts:478-481
- runHarnessTests をチャットから呼ぶと、試験の実行（rehearsal の Element run）が複数始まり、費用が発生する。read と write の分け方だけでは足りない
- 本番の Element run は4件で、すべて 0 トークン。切り出す元の記録がほぼ無いので、P1 の価値はまだ出ない

#### 元の設計

既にある definition_tests(記録から切り出し、連携の応答を記録から再生)と rehearsal を、届く場所に出す。1) Element の実行パネル(AgentRunPanel)の終わった実行に「試験例にする」を置き、capturePreview → 伏せる項目を選ぶ → captureSave を呼ぶ(サーバーは index.ts:474-486 に既にある)。HarnessesPanel.tsx:974 の案内を実際の場所に直す。2) catalog に listHarnessTests(read)と runHarnessTests(definitionId、panel だけの write)を足し、Clay が「ハーネスを直した → 試験を回した → 結果」を返せるようにする。createHarness / updateHarness の返り値に試験の件数を足す。3) モデルを変えた後の再試験は、結果に使ったモデルを残して「古いモデルでの結果」の印を出す。

- **流用する資産**: definition_tests、previewDefinitionTestCapture / saveDefinitionTestCapture / launchDefinitionTest、HarnessesPanel の試験の節、TryDefinition、verifier_calibration と constraint_drafts(後段)
- **変えるファイル**: `web/src/ActivitySpace/execution/element/agent/AgentRunPanel.tsx`, `web/src/hooks/definitionTestData.ts`, `web/src/AIP/harness/HarnessesPanel.tsx`, `supabase/functions/_shared/harnessTools.ts`, `supabase/functions/_shared/catalog.ts`, `supabase/functions/_shared/definitionTests.ts`
- **migration**: 1) と 2) はなし。3) は definition_tests.last_model を足す小さな migration(to_regclass ガード)。
- **API**: なし
- **リスク**: 試験は連携の応答がある実行からしか切り出せない。ハーネスに結び付いた実行が0の間は試験も0なので、結び付けの port が先。
- **検証**: web/tests: definitionTestModel / definitionTestsShells に入口の試験、catalog の一覧。deno check。本番: definition_tests の行数と last_run_at、verifier_calibration に行が出始めること。

<a id="memory-dream-consolidation"></a>
### memory-dream-consolidation

- **Claude の機能**: 「Dreams」(保管と過去の記録を読み、重複をまとめ、古い事実を直した保管を書き直すジョブ)。同梱資料に API の記述は無い(要確認)ので、自前のジョブとして作る。
- **波**: 外した（レビューで却下） ／ **優先**: P2 ／ **規模**: L ／ **インフラ**: none ／ **判定**: reject
- **状態**: 未着手
- **依存**: memory-capture-repair, memory-verbs-auto-memory

#### レビューで直した設計

今は作らない。必要になったら、人が Agent 画面で「記憶を整理して」と頼み、Clay が recall_memory と update_memory（supersede）と forget_memory で直す形にする。自動のジョブは、1つの Space の active な記憶が数百を超えてから見直す。そのときも、durable は人が決める線と supersede で残す形を守る

#### レビューの指摘

- 本番の記憶は8行で、効果の出る量が無い。新しい表・列・Inbox カードの L に見合わない
- 「Dreams」は同梱資料に API の記述が無い（設計でも要確認）
- merge と archive の提案は、今ある supersede・promotion_drafts・設定画面の昇格と重なる

#### 元の設計

1) automations の tick(pg_cron 毎分)に「整理」を足す。Space ごと・人ごとに、前回から active な記憶が10件増えたとき、1日1回まで。費用は Space の月の予算に含める。2) 入力は記憶の行(title / gist / body / kind / layer / use_count / topic_key)と実行の要約(agent_runs.summary)だけ。transcript と道具の入出力は入れない(蒸留と同じ線: memoryDistill.ts:1-12)。3) モデルが返すのは id を指す操作だけ: merge(ids, 候補)、replace(durableId, episodeId, 理由)、archive(ids, 理由)、gist の直し。コードが id の実在・同じ scope・秘密・命令形を検査する。4) episode 同士の merge と Clay 由来の gist の直しは自動で当てる。durable に触る操作は提案として置き、Space は owner、personal は本人が Settings の Memory の「整理の提案」と Inbox で決める。当てるときは supersede(promoteMemory / writeDurableMemory)。5) 記憶が多い Space は Batches API で次の tick に結果を取る。

- **流用する資産**: automations の tick、memories と supersede、promoteMemory、scrubCandidate、Inbox のカード(PromotionReviewInboxCard と同じ出し方: web/src/ActivitySpace/home/InboxView.tsx:201)、設定画面の Memory、予算の台帳
- **変えるファイル**: `supabase/migrations/`, `supabase/functions/automations/index.ts`, `supabase/functions/_shared/memoryDb.ts`, `web/src/Function/settings/MemorySettings.tsx`, `web/src/hooks/memoryData.ts`, `web/src/ActivitySpace/home/InboxView.tsx`
- **migration**: あり。memory_reviews(scope、activity_space_id、user_id、kind、source_ids uuid[]、candidate jsonb、reason、status open/applied/dismissed、decided_by)、memories.merged_into_id、activity_spaces.memory_last_dream_at。to_regclass ガード、RLS は memories と同じ線。純粋な判断は新しい _shared/memoryDream.ts に置く。
- **API**: client.messages.create({ model: "claude-haiku-5-5", max_tokens: 8000, thinking: {type:"disabled"}, output_config: { effort: "low", format: { type: "json_schema", schema } } })。多いときは client.messages.batches.create({ requests: [{ custom_id, params }] })(半額、多くは1時間以内)。
- **リスク**: まとめ過ぎで事実が失われる。durable は必ず人が決め、元の行は superseded で残すことで受ける。本番の記憶は8行なので、今は効果が出ない。
- **検証**: web/tests: 操作の検査・適用の計画・発火の条件(純関数)、migration の文字列試験。deno check。本番: memory_reviews の行、tick の戻り値の件数、superseded の連鎖。

<a id="anthropic-prebuilt-skills-in-chat"></a>
### anthropic-prebuilt-skills-in-chat

- **Claude の機能**: Agent Skills(Anthropic 製の pptx / xlsx / docx / pdf)を Messages API の container で使う。
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

新しい会話の最初のリクエストから、固定の版の4 skill（pptx / xlsx / docx / pdf。version は "latest" ではなく番号）を常に渡す。進行中の会話には足さない（transcript の印で分ける）。生成物は今の generatedFileSource → saveGeneratedFile で Clayware のファイルにする。検証: container の引数を組む純関数の試験と deno check。本番: saveGeneratedFile の step と error step。P2

#### レビューの指摘

- 引数は同梱資料と一致する: betas ["code-execution-2025-08-25"]、container.skills [{type:"anthropic", skill_id, version}]、code_execution_20260521（tool-use-concepts.md:322-345）。チャットは今、beta でない messages.stream（chat.ts:532）なので、beta 版に替える変更が要る
- 会話の途中で container.skills を足したり変えたりしたときの、キャッシュと preserved thinking への影響は不明（要確認）。既存の container id と skills を同時に渡す形も要確認

#### 元の設計

チャットは既に code_execution と container の使い回しを持つ(copilotTurn.ts:277-279、index.ts:7174-7183)。container に skills を足し、できたファイルは今の saveGeneratedFile(copilotTurn.ts:103-117)で Clayware のファイルにする。自前の createDocument は Element の実行と AI なしの経路に残す。

- **流用する資産**: チャットの code_execution、transcript.container、saveGeneratedFile と Files API からの取得(index.ts:6727-6757)、ファイルの置き場
- **変えるファイル**: `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/_shared/webTools.ts`, `supabase/functions/run-agent/index.ts`
- **migration**: なし
- **API**: client.beta.messages.stream({ betas: ["code-execution-2025-08-25"], container: { skills: [{ type: "anthropic", skill_id: "pptx", version: "latest" }] }, tools: [{ type: "code_execution_20260521", name: "code_execution" }, …] })。既存の container の id と skills を同じ container で渡す形は同梱資料に無い(要確認)。skills を会話の途中で足すことが preserved thinking とキャッシュにどう効くかも要確認(message threads では container の skills は固定の項目: message-threads.md:28)。
- **リスク**: 要確認が2点あり、API キーなしでは確かめられない。version "latest" は挙動が変わるので固定の版にする。
- **検証**: web/tests: container の引数を組む純関数。deno check。本番: saveGeneratedFile の step と置かれたファイルの行、error step。

## レビューが見つけた誤り

- 誤: forget の処理と migration 20270225100000_forget_memory はこの worktree に無い（要確認）。記憶の道具は4つ
  - 正: worktree にある。記憶の道具は forget_memory を含めて5つ（supabase/migrations/20270225100000_forget_memory.sql、supabase/functions/_shared/memoryTools.ts の FORGET_TOOL と MEMORY_TOOLS=[RECALL, REMEMBER, START_PROMOTION, NOTE_PENDING_CAPABILITY, FORGET]、web/tests/memoryForget.test.ts）
- 誤: run-agent/index.ts の行番号（6817-6834、7309-7325、4261-4266、7749-7775、806-807 など）
  - 正: worktree が進んで（HEAD 5e6697e2）index.ts は1,345行になり、driver は分割された。チャットは run-agent/clay/drivers/chat.ts（記憶 :175、道具の回数 :242、stream :532、capture :661-680）、Element の実行は clay/execute.ts（context_management :3460-3469、capture :1822）、noteMemoryUse は clay/runLifecycle.ts:163、ハーネスの解決は clay/contextLoad.ts:139-166（wc -l run-agent/index.ts = 1345、git log e84b16da（Stage 3 の分離））
- 誤: チャットの蒸留が0件なのは、thinking で max_tokens 2000 が埋まり JSON が切れるため（候補 1）
  - 正: Element の finish は同じ distillOnce・同じスキーマ・Sonnet 5.5 で episode を2件作っているので、それだけでは説明できない。チャットにだけ当てはまる原因がある。toolCallsThisTurn は server の道具を数えない、capture が rest の後に走る、材料が実行の最初の60件、の3つ（run-agent/memoryCapture.ts:56-70、clay/execute.ts:1822、clay/drivers/chat.ts:242-245,572,661-668）
- 誤: search_memories の定義は 20261230090000_memory_search_within.sql:50-58 にあり、同じ署名で置き換えられる
  - 正: 最新の定義は drop_domains で drop して作り直したもので、domain_id を外した戻りの型になっている（supabase/migrations/20270219193512_drop_domains.sql:1117-1141）
- 誤: remember が Space に書けないのは穴である
  - 正: 意図した設計。Space の記憶は Space の仕事か、本文を見せたうえで設定画面から共有したものからだけ生まれる、とコメントに書いてある（supabase/functions/_shared/memoryTools.ts の remember 実行部のコメント（writeDurableMemory(..., {scope:"personal"}) の直前））
- 誤: 試験の切り出しは previewDefinitionTestCapture / saveDefinitionTestCapture を使い回せる
  - 正: web にその関数は無い。あるのは型と launchDefinitionTestRun / deleteDefinitionTest だけ（web/src/hooks/definitionTestData.ts:17-100 の export 一覧）
- 誤: 検証: memory_uses がメッセージごとに付くことを本番で見る
  - 正: memory_uses は (memory_id, run_id) で一意。チャットは1会話1 run なので、同じ記憶はメッセージをまたいで1回しか記録されない（supabase/migrations/20261129090000_memories.sql:153、supabase/functions/_shared/memoryDb.ts:128-130）
- 誤: Haiku で蒸留すれば、費用は Haiku の単価で recordUsage に乗る
  - 正: チャットの recordUsage は DEFAULT_AGENT_MODEL の単価に固定されているので、model を引数に取る変更が要る（supabase/functions/run-agent/clay/drivers/chat.ts:429-439）

## レビューが足した、設計に無かったもの

- **forget_memory の effect の誤分類** — 取り消しできない消去（本文・題名を消して forgotten にする）が DELETES に入っておらず write 扱いになっている。Portfolio の会話（writeAreas に memory）から承認なしで呼べ、clayware-mcp でも destructive の印が付かない
  - 案: _shared/catalog.ts:41 の DELETES に "forget_memory" を足す。aipCatalog.test で effect と、conversation で deny になることを試す。S・P0
- **personal 記憶が Space で共有される run の記録に漏れる** — search_memories は p_space_id があっても scope='personal' を通す（drop_domains.sql:1135-1141）。Element の実行と Portfolio の会話の開始メッセージ（Space で共有される記録）に、始めた人の personal 記憶の本文が入りうる。口調は個人のものなのでチームの記録に入れない、という線（clayVoice.ts）と食い違う
  - 案: search_memories に p_include_personal boolean default true を足し（drop+create）、loadMemoryContext に includePersonal を通す。Element の実行と会話では false、panel では true。memoryRetrieval.test で試す。S・P0
- **蒸留の試みを本番の記録で追えるようにする** — 今は失敗が console.error だけで（memoryCapture.ts:105-108）、スキップの理由（切替・予算・しきい値・client 無し）も残らない。API キーなしで原因を確かめる手段がこれしかない
  - 案: captureMemories がどの道でも RunEvent（kind "usage" か新しい "memory_capture"）に理由・候補数・stop_reason を書く。memory-capture-repair に含める
- **外の Claude Code に、ハーネスを slash command として出す** — clayware-mcp は MCP の prompts（Claude Code の /clayware:...）を持つが、固定の3つだけ（clayware-mcp/prompts.ts:19-62）。Space のハーネスを外のエージェントの Skill として使う一番安い入口が空いている
  - 案: prompts.ts に follow-harness（引数 harness: 名前か id）を足す。本文は listHarnesses → readHarness で読んで従う、と案内するだけにし、境界は今の道具のまま。needs:"readHarness"。S・P2
- **答えられた standing question から Space の記憶が生まれる経路** — ask_question の answer topic（run-agent/agentTools.ts:63）と questionTickets.standingAnswerMemory が、Space の durable を人の答えから作る正規の経路。ただ、ask_question は Element の実行にしか無く、本番の question tickets は0。Space の記憶が育たない主因の一つ
  - 案: 他ドメイン（AskUserQuestion の移植）で、チャットに ask_question 相当を足すとき、topic を付けた答えが Space の記憶になる経路を一緒に通す。記憶の側は今のコードのままで足りる
- **preserved thinking の検証の手段** — 記憶・指示・道具の core の変更はどれも prefix を動かす。強制されていないアカウントでは不一致が 400 にならず記録されるだけなので、error step を見ても分からない
  - 案: チャットと実行の model 呼び出しで input_transformations を usage の run event の payload に残す（thinking-binding-controls-2026-08-01 の beta が要る。要確認）。キャッシュのドメインと共有
- **aiPricing の Sonnet 5.5 の cacheRead** — aiPricing.ts:6 は cacheRead 0.2。同梱資料では Sonnet 5.5 の cache reads は $0.10（models.md:89）。キャッシュ改善を費用で確かめる検証が、2倍ずれる
  - 案: aiPricing.ts の claude-sonnet-5-5 を cacheRead 0.1 に直し、aiPricing の試験を更新する。S
- **道具の core と会話の版を固定する** — チャットは道具の一覧を呼び出しのたびに組み直す（copilotTurn.ts:268-276）ので、core や defer の変更を deploy するたびに、進行中の会話すべてで tool_schema_changed が起きる（causes.md:38）
  - 案: transcript に toolsetVersion を持たせ、会話を始めた時点の版で core を決める（toolsFor(entry, version)）。この領域の port（core の変更）をすべてこの印の下に置く
- **AI Worker を subagent 定義として使う** — Claude Code の subagent 定義（system prompt・model・道具）に当たるのは AI Worker の ai_config（model・instructions・turn limit: agentConfig.ts:50-51,120）。ハーネスや指示との関係が設計に無い
  - 案: clay-instructions の Worker の欄と一緒に、Worker の既定のハーネス（ai_config.definition_id）を解決の候補に足すかを検討する。要確認・P2

## この群が対象外にしたもの

- 型付きの memory tool(memory_20250818)をそのまま使う — Clay の記憶は行(scope・RLS・topic の枠・由来・秘密の検査)で、ファイルパスという二つ目の名前の体系を持ち込むことになる。同じ動詞(見る・作る・直す・消す)は今の道具に足せば届く(memory-verbs-auto-memory)。型付きの道具の挙動(自動で足される指示の有無、道具の検索との併用)は同梱資料に無く、API キーなしで確かめられない。
- Managed Agents の memory store(/v1/memory_stores、container へのマウント) — Managed Agents の session と container が前提で、アプリの外にもう一つの保管ができ、RLS の外に出る。版と redact の考え方だけを supersede の連鎖と forgotten で取り込む。
- pgvector と埋め込みによる意味検索 — 拡張そのものは今の Postgres で使える(pg_available_extensions に vector がある)が、埋め込みを作るモデルが要る。同梱資料に Anthropic の埋め込みの API は無く、別のプロバイダ(鍵・送信先・費用)を足すことになり、アプリだけで完結する条件に反する。Supabase の Edge に組み込みの埋め込みがあるかと日本語での質は未確認。記憶は設計上小さく(topic ごとに durable 1行、索引60行)、意味の突き合わせは索引を読むモデルがしている。
- PGroonga による日本語の全文検索(今は入れない) — 拡張は使える(pgroonga がある)が、本番の記憶は8行。部分一致と語の一致を足す SQL の置き換えで足りる。1つの Space の active な記憶が数百を超えたら見直す。
- 自作の Skill を Anthropic の Skills API(/v1/skills)に上げて container で使う — 上げる要求の形が同梱資料に無い(要確認)。Space ごとのハーネスを Anthropic 側の組織単位の置き場に写すことになり、RLS の外にもう一つの正本ができる。ハーネスの本文と参考の Note を Clayware の道具で必要時に読む形で、同じ段階的な読み込みになる。
- Skill に同梱されたスクリプトの実行(Element の実行で) — Element の実行にコードを動かす場所が無く、任意の PC ランナーや workspace を必須にできない。チャットの code execution で動かす案は別ドメインの判断に任せ、取り込みではスクリプトを落として明記する。
- ハーネスごとの allowed-tools — 道具の許可は入口の方針・連鎖の範囲・コネクタの操作ごとの許可が既に決めている。ハーネスに別の許可表を持たせると並行する仕組みになる。「使うコネクタ」の節が絞り込みの役を果たしている。
- Clay が Space や人の指示(CLAUDE.md 相当)を自分で書き換える — 指示は全員の Clay の働き方を変える決まりで、決めるのは人。Clay は提案までにし、会話で覚えることは remember で記憶として残す。
- 整理のジョブに transcript や道具の入出力を読ませる — 蒸留が守っている線(材料は step の題名と finish の文だけ)を越え、秘密や外から読んだ文章が記憶に入る経路になる。
- 画面ごとの「覚える」「Skill を使う」ボタンや汎用チャット — 汎用の AI の入口は Agent 画面だけ、という決まりに反する。ハーネスの指定は Agent 画面の入力欄と、Element の「AI に任せる」にだけ置く。
- Managed Agents の GitHub リポジトリからの Skill の自動読み込みやプラグインの配布 — Managed Agents の環境とリポジトリのマウントが前提。配布は既にある公式カタログ(Discover)の役で、外からは取り込み(無効で入れて人が確かめる)で足りる。
