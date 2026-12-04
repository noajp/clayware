# 道具の層（tools）

[計画の概要](../2026-12-clay-agentic-port.md)に戻る。各項目は「レビューで直した設計」が正。元の設計は経緯と細部のために残す。

## 現状（設計時の調査）

- （前提）以下の evidence のパスは  からの相対。道具は 1 つの CATALOG（103 個）を入口の方針で配る作り。panel は 103 個すべてを出し、最初から読み込むのは 16 個（定義 約 10.9K 文字）、残り 87 個（約 80K 文字）は defer_loading。element は 72 個中 15 個を読み込み、57 個が deferred。
  - 根拠: supabase/functions/_shared/catalog.ts:57-108（CATALOG）, :157-198（ENTRY_POLICIES と core）, :227-231（toolsFor）。個数と文字数は catalog.ts を deno で読み込んで数えた（リポジトリは無変更）。
- 引数欠けの本当の仕組み: deferred の道具は「名前 + 1 行の要約」だけが system prompt の索引に載る（引数名は載らない）。モデルは道具の検索をせずにその名前を直接呼び、スキーマを見ていないので引数名を当て推量する。API は tools[] に宣言済み（defer_loading）の道具への tool_use をそのまま返し、エンジンの validateArgs / 各実行器が拒否する。
  - 根拠: 索引: _shared/catalog.ts:249-259（catalogIndex）、_shared/integrationTools.ts:824-832（integrationIndexLines）、組み立て _shared/copilotTurn.ts:280-285、案内は 1 行だけ（copilotTurn.ts:60）。検査: catalog.ts:302-303 → _shared/validateArgs.ts:71-94,108-110。本番 agent_run_steps（読み取り専用 SQL）: addElementComment（実スキーマは elementId, body: _shared/boardTools.ts:502-512）が {id, content} で 9 回、{elementId, content} で 12 回拒否、gmail_search（実引数 q）が {query} で 6 回拒否。
- 拒否のあとモデルは一度も道具の検索に行っていない。拒否文は「スキーマに合わせて直して」と言うがスキーマを返さない。自力で直せたのは addElementComment 12/19、gmail_search 1/7。
  - 根拠: _shared/validateArgs.ts:108-110（schemaViolationMessage はスキーマを含まない）。本番集計: 「必須です / is required / が必要です」の error step 31 件のうち、直後 4 step 以内に「道具を探す」があるもの 0 件。
- validateArgs が掛かるのは catalog の道具だけ。連携の道具（MCP / HTTP / Drive）、run の内部道具（finish・ask_question など）、chat の propose_connection・saveGeneratedFile は宣言したスキーマで検査されない。連携は必須引数だけを実行器が見て「q が必要です」と答え、余計なキー（query）は名指しされない。
  - 根拠: _shared/catalog.ts:296-303（検査は runCatalogTool の中だけ）、_shared/copilotTurn.ts:364-366（連携は executeIntegrationTool へ直行）、_shared/integrationTools.ts:413-437、_shared/connectorManifest.ts:627、run-agent/index.ts:2250-2262（内部道具は検査なしで実行）。
- chat は連携の道具を数に関係なく全部 deferred にする。Element run は 10 個以下なら最初から読み込む（withDeferral）。同じ連携でも入口で読み込み方が違う。
  - 根拠: _shared/integrationTools.ts:687,737（defer: true 固定）、_shared/toolLoading.ts:16-25（DEFER_AFTER=10, withDeferral）、run-agent/index.ts:1488-1491。
- 本番で多く呼ばれる道具が panel の core に入っていない: addElementComment 57 回（うち error 21）、listConnections 18 回（17 会話）、updateObject 12、addElementAssignee 11、listConnectionDrafts 9、listSustainments 8。core にあるのは読み取り 11 個と createInitiative・createElements・updateElement・writeFile・createDocument。
  - 根拠: _shared/catalog.ts:157,163。本番 agent_run_steps を道具名で集計（getElement 67, addElementComment 57, 道具を探す 36, updateElement 28, code_execution 25 …）。
- 道具の結果の長さの扱いが入口でばらばらで、JSON を途中で切る。chat は 100,000 文字、Element run と Portfolio の会話は 20,000 文字で JSON.stringify(...).slice()。readFile の 1 ページは 60,000 文字で nextOffset は text の後ろにあるため、run では本文が 1/3 で切れ nextOffset も消える。
  - 根拠: _shared/copilotTurn.ts:488, :397、run-agent/index.ts:2400, :4978、_shared/fileTools.ts:15（READ_CHARS）, :235-239（pageOf）, readFile の返り値は { id, name, ...page }（fileTools.ts の readFile 分岐末尾）。
- listElements などのページングは meta.nextOffset / total で返るが、モデルに渡るのは r.data だけなので、モデルは続きがあることを知れない（説明文は「meta.nextOffset を offset に渡す」と言っている）。
  - 根拠: _shared/boardTools.ts:181, :885（meta に nextOffset）、_shared/copilotTurn.ts:487-488 と run-agent/index.ts:2400（JSON.stringify(r.data) だけ）。
- 1 ターンの道具は、承認・質問・finish 以外すべて同時に実行される。書き込み（同名の writeFile、writeNote の append）や、状態を持つ pc_*（ブラウザ）・vm_* も同時に走る。結果は tool_use の順に 1 つの user メッセージへ並べ直している（ここは正しい）。
  - 根拠: _shared/agentLoop.ts:374-387（Promise.all）, :266-269（orderResults）。版の採番は読んでから書く（_shared/fileTools.ts:372-398 saveFile）ので同時実行で版が分岐しうる。
- ファイルと Note の道具は「全文の読み書き」だけ。writeFile は全文を新しい版として置く、writeNote は replace か append、searchFiles は 1 ファイルにつき抜粋 1 つ。部分置換（Edit）とファイル内検索（Grep）は無い。listFiles の名前検索は Space で絞らず RLS だけ、ページングも無い。
  - 根拠: _shared/fileTools.ts:37-129（listFiles / searchFiles / readFile / createDocument / writeFile）, :473-489（listFiles の query 経路）、_shared/noteTools.ts:39-52, :160-178、_shared/contextTools.ts:79-115, :281-296（readNote は全文・ページングなし、contentUpdatedAt を返す）。
- chat と Element run で持っている能力が違う。chat だけ: code_execution、saveGeneratedFile、propose_connection（カード）、削除・Table/ボードの書き込み・remember・Sustainment の書き込み・scheduleWork（catalog の 31 個）、ストリーミング。run だけ: record_plan、log_progress、ask_question（質問チケットで休止）、complete_subelement、save_artifact、finish（claims と検証）、record_round、pc_*、vm_*、context editing、effort。どちらにも無い: Element の実行を始める道具、Clayware のファイルをサンドボックスに載せる道。
  - 根拠: chat: _shared/copilotTurn.ts:268-279, :103-117。run: run-agent/agentTools.ts:20-158,181-183、run-agent/runnerTools.ts:18-97、run-agent/index.ts:1488-1491, :3382（server tools は web と tool search だけ）, :4243-4268。catalog の差分は toolsFor('panel') と toolsFor('element') を比べた（element だけの catalog 道具は 0 個）。container_upload はエンジンのどこにも無い（grep）。
- chat では catalog の削除（deleteElement・bulkDeleteElements・deleteObject・deleteInitiative・deleteSustainment・removeIntent・removeDependency・deleteSubelement、tableData / widgetBoard の delete）が承認カードなしで即実行される。止めているのはプロンプトの 1 行だけ。
  - 根拠: _shared/catalog.ts:41（DELETES）, :161-164（panel は effects に delete）, _shared/copilotTurn.ts:326-327（catalog の道具は kind "board"、needsApproval は連携だけ）, :66（プロンプトの規則 4）。
- Element run は道具の一覧を transcript に凍結するが、chat は毎スライス作り直す（連携の増減や索引の変化がそのまま tools と system の接頭辞を書き換える）。画像つきの tool_result は保存時にプレースホルダへ書き換えられ、次のスライスでは別の内容として送られる。
  - 根拠: run-agent/index.ts:1492（run）, :4839, :5260。chat: run-agent/index.ts:6826（buildCopilotTurn を毎回）, :6905-6910（transcript に tools なし）。画像: _shared/toolResultImages.ts:81-95、run-agent/index.ts:6908。
- strict・input_examples・eager_input_streaming・allowed_callers・tool_addition はどこでも使っていない。道具をワイヤ形式にする関数は name / description / input_schema の 3 項目しか送らない。CATALOG 103 個のうち 85 個は strict の条件（全オブジェクトに additionalProperties:false、数値・配列の制約なし）を満たし、残りは入れ子のオブジェクト 38 か所に additionalProperties:false が無い・minimum 8・maximum 4 など。プロパティ 395 個中 101 個に description が無い。
  - 根拠: _shared/toolLoading.ts:37-46（plain）。run-agent/index.ts を strict|eager_input|allowed_callers|input_examples|tool_reference で grep して 0 件。スキーマの集計は catalog.ts を deno で読み込んで数えた。

## 作ったのに使われていないもの

- **道具の検索（tool_search_tool_bm25）** — 索引に名前が載っているので、モデルは検索を飛ばして直接呼ぶ。拒否文も検索を促さず、スキーマも返さない。
  - 根拠: chat は常に TOOL_SEARCH を付ける（_shared/copilotTurn.ts:279）。本番では検索は 36 回 / 23 会話。一方、引数欠けで拒否された 31 件の直後に検索は 0 回、error のあった会話 33 件中 25 件は検索を一度もしていない。
  - 直し方: tools-01（拒否文に定義を付ける）と tools-02（よく使う道具を core に、索引を署名つきに）。検索は「型や選択肢が要るとき」の道として残す。
- **validateArgs（dispatch 前のスキーマ検査）と run_events の schema_violation 分類** — 検査が catalog の実行器の中にあり、連携・内部道具・chat の専用道具を通らない。記録された schema_violation を指標として読む場所が無い。
  - 根拠: _shared/validateArgs.ts 全体、_shared/runEvents.ts:434-439（outcome を schema_violation として記録）。使われるのは runCatalogTool の中だけ（catalog.ts:302）。
  - 直し方: tools-01 で検査を runLoop の dispatch 前（全道具共通）に移し、schema_violation の件数と「次の呼び出しが通った率」を受け入れ指標にする。
- **withDeferral / DEFER_AFTER（少ない道具は最初から読み込む）** — chat 用の組み立て（buildSpaceIntegrationTools）が defer を直書きしている。
  - 根拠: _shared/toolLoading.ts:16-25。使うのは run-agent/index.ts:1488 だけ。chat の連携道具は _shared/integrationTools.ts:687,737 で必ず defer。
  - 直し方: tools-02: buildSpaceIntegrationTools は defer を付けず、buildCopilotTurn が withDeferral を通す。
- **ページング（nextOffset / total）** — meta はモデルに渡らず（copilotTurn.ts:488、index.ts:2400）、readFile の nextOffset は run の 20,000 文字切りで消える。
  - 根拠: listElements・listElementComments・getElementHistory・tableData・readFile が nextOffset を返す（_shared/boardTools.ts:885、_shared/contextTools.ts:199,216、_shared/fileTools.ts:235-239）。
  - 直し方: tools-03: fitToolResult で nextOffset / total を必ず本文に入れ、ページの大きさを入口の上限から決める。
- **save_records / read_records（run が見つけた対象を表に残す）** — コミット dda2d192 で道具だけ外し、プロンプトと実行器が残った。その後 tableData が catalog に戻ったが element は読み取りだけ（catalog.ts:181-186）。結果、run は表に 1 行も書けないのに、プロンプトは書けと言う。
  - 根拠: 定義 run-agent/records.ts:20-49、実行器 run-agent/index.ts:2362-2378、run の system prompt が使えと指示（run-agent/context.ts:65,69,150-151）。しかし道具の一覧には入らない（run-agent/agentTools.ts:181-183。名前の集合 :178 にだけ残る）。loadContext には tables として常に null を渡す（index.ts:2982）。
  - 直し方: tools-08: element の writeAreas に table を足して tableData の作成・更新を許し（削除は effect で拒否のまま）、save_records の文言・実行器・名前の集合を消す。
- **catalog の呼び出しに出す承認カード（approvalDisplayForCall の catalog 分岐、catalogOperation、effectOfCall）** — panel の方針が削除を allow にしており、chat の kindOf は catalog の道具を必ず "board" にする（copilotTurn.ts:326）。
  - 根拠: _shared/integrationTools.ts:302-317、_shared/catalog.ts:124-132, :233-238。使うのは element 入口だけ（mayNeedApproval('element', …)、run-agent/index.ts:1507 付近）。本番の agent_actions は 1 行、実行済み 0。
  - 直し方: tools-04: panel の削除を approve にして、既存のカード・入力ハッシュ・agent_actions に通す。
- **道具一覧の凍結（transcript.tools）** — chat は buildCopilotTurn が毎回 live を作る設計のまま。
  - 根拠: run-agent/index.ts:1492, :3032（run）, :4839（会話）, :5260（起草）。chat の transcript には無い（:6905-6910）。
  - 直し方: tools-05: chat も tools と静的 system を transcript に凍結し、増減は tool_addition / tool_removal の追記で伝える。
- **code_execution と saveGeneratedFile** — chat にしか無い。データは「行を読んで code_execution で計算」（copilotTurn.ts:55）なので、行はいったんモデルの文脈を通り、モデルがコードに書き写す。ファイルをサンドボックスに載せる口（container_upload）が無い。
  - 根拠: _shared/webTools.ts:45、_shared/copilotTurn.ts:103-117, :277-279、run-agent/index.ts:6727-6751（generatedFileSource）。本番で 25 回 / 7 会話。
  - 直し方: tools-08（run にも付ける）、tools-09（ファイルと表をサンドボックスへ載せる）、tools-11（読み取りの道具をコードから呼ぶ）。
- **ファイルの版の鎖（attachments.previous_id）** — 全文の書き直しにしか使っていない。部分編集の土台（前の版が残る = 元に戻せる、最新版かどうかで古い読みを検出できる）になるのに道具が無い。
  - 根拠: _shared/fileTools.ts:240-244（latestOnly）, :372-398（saveFile は同名を次の版にする）。
  - 直し方: tools-06: editFile を版の鎖の上に作る。
- **propose_connection（カード）と proposeConnection（catalog）の二重** — catalog 版は外の AI（MCP）向けの作り（行を作る・サインイン URL を返す）だが、panel の方針に除外が無い。chat で呼ぶとカードが出ない。
  - 根拠: _shared/connectProposal.ts:17-31、_shared/connectionTools.ts:78-94。panel には両方が出る（copilotTurn.ts:268-269）。本番で 4 回と 3 回。
  - 直し方: tools-02: panel の except に proposeConnection を足す。
- **record_plan / log_progress の step 表示** — run の内部道具として定義され、chat の組み立てに入っていない。
  - 根拠: run-agent/agentTools.ts:21-40、run-agent/index.ts:2253-2260（type 'plan' / 'thought' の step）。chat の表示は action / write / error の step だけを道具として読む（web/src/AIP/ai/copilotSteps.ts:19）。
  - 直し方: tools-10: 能力の表を 1 つにして chat にも record_plan / log_progress を出し、同じ step を chat の進行表示に使う（表示はタスク表示のドメインと合わせる）。
- **並列実行の指示** — chat のプロンプトに書かれていない。エンジン側は読み書きを区別せず全部同時。
  - 根拠: run の system prompt は「互いに依存しない道具は同じターンでまとめて呼ぶ。同時に実行される」と書く（run-agent/context.ts:72）。chat の COPILOT_SYSTEM_PROMPT には無い（_shared/copilotTurn.ts:36-89）。本番 chat の getElement は 67 回 / 15 会話。
  - 直し方: tools-07: 読み取りは同時・書き込みは順に、を runLoop に入れ、chat のプロンプトに 1 行足す。

## 項目

<a id="tools-01-schema-in-refusal"></a>
### tools-01-schema-in-refusal

- **Claude の機能**: 道具の入力検査と、直せるエラー結果（is_error + 何を直すか）。tool-use-concepts.md「Validate inputs」「Handle errors gracefully」
- **波**: — ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 済（#1217）。runLoop の argumentsProblem で全道具を検査し、定義を添えて返す。残り: tool_reference を返す案は未採用（要確認のため）。

#### レビューで直した設計

(1) validateArgs.ts に純関数 schemaHint(def) を足す（署名 1 行と、必須引数と第 1 階層の引数ごとに 1 行。全体の JSON は入れない）。schemaViolationMessage が hint を付ける。(2) runLoop に deps.schemaOf(name) を足し、toolCalls の直後・breakerHold と承認判定の前に、catalog・連携・chat 専用道具（propose_connection、saveGeneratedFile）を検査する。弾いた呼び出しにも events.toolCall/toolResult を出す。内部道具（finish・ask_question・record_round など）は、テストで「実行器が受ける入力の例は全部 validateArgs も通る」ことを確かめたものから対象にする。(3) 連携のスキーマは required だけ拒否する。宣言にないキーは注記だけにする。(4) tool_reference を tool_result に入れて定義を読み込ませる形は文書で確かめてから足す。(5) 知らない道具名には近い名前を 3 つ返す。検証: vitest（{id, content} の addElementComment の拒否文に elementId・body が入る / 違反した write が承認待ちにも breaker にも入らない / 全 INTERNAL_TOOLS の固定入力例が validateArgs を通る）、deno check。本番では run_events の outcome='schema_violation' のあと、同じ道具の次の呼び出しが ok になる率を見る。P0 / S。

#### レビューの指摘

- 方向は正しい（catalog の検査は _shared/catalog.ts:302-303、拒否文は _shared/validateArgs.ts:108-110 でスキーマを返さない、を確認）。ただし内部道具まで一律に厳格検査すると退行する。finish は normalizeClaims、ask_question は validateAskInput で意図的に寛容に受けており、run-agent/agentTools.ts の多くのスキーマが additionalProperties:false なので、今は通っている余計なキー付きの finish が拒否されうる
- runLoop で承認判定より前に弾くなら、breakerHold（_shared/agentLoop.ts:357-364）よりも前に置き、弾いた呼び出しにも events.toolCall / toolResult を出すこと。出さないと run_events の schema_violation が記録されず、受け入れ指標が測れない
- 拒否文にスキーマ JSON を最大 4,000 文字入れるより安く確実な道がある: tool_result の content に、拒否した deferred 道具の tool_reference を入れて本物の定義を読み込ませる（同梱文書 preserved-thinking-migration.md:88 は「tool result が名指しした defer_loading の道具」を想定している。ブロックの正確な形は 要確認）
- 連携の MCP スキーマは additionalProperties:false を持たないことが多いので、gmail_search {query} では余計なキーは名指しされない。拒否はせず「query という引数はありません（使える引数: q, …）」の注記だけ付ける

#### 元の設計

(1) runLoop に deps.schemaOf(name) を足し、tool_use を受けた直後・承認の判定より前に、全道具（catalog・連携・内部道具・chat の専用道具）を同じ validateArgs に掛ける。違反した呼び出しは実行も承認待ちにもせず、その場でエラー結果にする。runCatalogTool の中の検査は残す（MCP 入口用）。(2) validateArgs.ts に純関数 schemaHint(def) を足す: 署名 1 行（addElementComment(elementId, body)）、各引数の型・enum・説明、input_schema の JSON（4,000 文字まで。超える createSustainmentFunction などは必須引数と第 1 階層だけ）、examples があれば 1 件。(3) schemaViolationMessage が hint を付け、「この道具の定義はまだ読み込まれていません。下の定義どおりに呼び直してください」と書く。SCHEMA_VIOLATION_PREFIX は変えない。(4) 連携の MCP スキーマは、required と additionalProperties:false の違反だけ拒否し、型の違いは通す（サーバ側の実装と食い違う定義があるため）。(5) 知らない道具名（"Unknown tool."）には近い名前を 3 つ返す。

- **流用する資産**: validateArgs / schemaViolationMessage / SCHEMA_VIOLATION_PREFIX、run_events の schema_violation 分類（runEvents.ts:434-439）、凍結済みの道具定義（RunToolDef.input_schema）
- **変えるファイル**: `supabase/functions/_shared/validateArgs.ts`, `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/_shared/connectorManifest.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/validateArgs.test.ts`, `web/tests/agentEngine.test.ts`
- **migration**: 不要
- **API**: なし。tool_result の content（文字列）と is_error: true だけ。どのプロバイダでも効く。
- **リスク**: 拒否文が 1 回 1〜4K 文字に伸びる。MCP の定義が実サーバより厳しいと新しい拒否が出る（上の (4) で抑える）。
- **検証**: vitest: 全 CATALOG で schemaHint が上限内・例外なし。{id, content} で addElementComment を呼んだ拒否文に elementId・body と型が入る。違反した write 種の呼び出しが承認待ちに入らない（偽 deps）。deno check run-agent/index.ts。本番: run_events の tool_result outcome='schema_violation' のあと、同じ run・同じ道具の次の呼び出しが ok になる率（今は addElementComment 12/19、gmail_search 1/7）と、agent_run_steps type='error' の「必須です / が必要です」の件数。

<a id="tools-02-core-and-signature-index"></a>
### tools-02-core-and-signature-index

- **Claude の機能**: tool search + defer_loading の配分（よく使う道具は常時、まれな道具は検索）と、道具定義の書き方（いつ呼ぶかを説明に書く、全引数に説明）
- **波**: — ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 一部済（#1217）。core に 10 個と getRunReport、索引を署名つきに。(c) 会話の連携道具を最初から読み込む案はレビューの指摘で取りやめ（prefix が変わるため）。(e) 説明文の点検テストは未着手。

#### レビューで直した設計

(a) core に足す 10 個、(b) 署名つきの索引、(d) panel の except に proposeConnection、(e) 説明の点検テスト、はそのまま採る。(c) は tools-05（道具の凍結）が入るまで保留し、chat の連携は全部 deferred のままにする。デプロイ時の接頭辞の変更は避けられないので、索引の変更は tools-01 と同じリリースにまとめて 1 回で済ませる。検証: vitest（core に 10 個 / signatureOf が required と一致 / panel に proposeConnection が無い）。本番では addElementComment の error 率（今は 21/57）。P0 / S。

#### レビューの指摘

- (c) chat の連携道具に withDeferral を通して 10 個以下を最初から読み込む案は、chat が道具を凍結していない今は危険。定義が非 deferred になると、接続・切断・manifest の更新のたびに tools の接頭辞が変わる。キャッシュが外れ、preserved thinking では tool_set_changed / tool_schema_changed になる（causes.md:39-40。新しいアカウントでは 400）。今の「全部 deferred」は、defer_loading の道具が比較の外にある（causes.md:25）ので安全側になっている
- 個数が古い。今の HEAD 5e6697e2 では CATALOG 106、panel 106（core 16 / deferred 90）、element 74（15/59）、panel だけの道具 32 個（deno で toolsFor を数えた）
- 索引を署名つきにすると system が変わる。chat は system を毎回組み立てているので、デプロイの瞬間に進行中のすべての会話で、前の thinking の束縛が外れる。この影響はリスク欄に書かれていない
- 検証の「1 メッセージあたりのモデル呼び出し回数」はよいが、キャッシュの読み取り量は今の記録では測れない（run_events の usage は input を合計して記録するだけ: run-agent/clay/drivers/chat.ts:439）

#### 元の設計

(a) panel の core に本番で多く呼ばれた deferred を足す: addElementComment, listElementComments, addElementAssignee, listWorkers, createObject, updateObject, listConnections, getRecentActivity, search, recall_memory（16→26 個、+5.5K 文字）。element の core に listElementComments と search。(b) 索引の各行を署名つきにする純関数 signatureOf(def): 「- tableData(action, entity, id?, tableId?, …): 要約」。残り 77 個で +2.7K 文字。見出しは「引数名はここにあるとおり。型や選択肢が要るとき、拒否されたときは道具の検索で名前を探す」。連携の索引（integrationIndexLines）も同じ形。(c) chat の連携道具に withDeferral を通す（10 個以下は最初から読み込む）。(d) panel の except に proposeConnection（chat にはカードを出す propose_connection がある）。(e) テストで説明を点検: description 30 文字以上、全プロパティに description（今は 395 中 101 が無し）。addElementComment（19 文字）などに「いつ使うか」を書く。

- **流用する資産**: ENTRY_POLICIES.core / except、toolsFor、catalogIndex、summaryOf、withDeferral / DEFER_AFTER
- **変えるファイル**: `supabase/functions/_shared/catalog.ts`, `supabase/functions/_shared/integrationTools.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/_shared/boardTools.ts`, `web/tests/aipCatalog.test.ts`
- **migration**: 不要
- **API**: 既存のまま: 道具に defer_loading: true、{type:"tool_search_tool_bm25_20251119", name:"tool_search_tool_bm25"}。deferred の道具を検索なしで呼んだときの API の正式な扱いは同梱文書に記載なし → 要確認（本番では tool_use がそのまま返り、会話も続いている）。
- **リスク**: tools と system の接頭辞が変わるので、デプロイ直後は全会話でキャッシュが 1 回外れる。chat は会話ごとに凍結していないので進行中の会話にも変更が入る（tools-05 までは今と同じ状態）。毎リクエスト +2〜3K トークン（キャッシュ読み）。
- **検証**: vitest: toolsFor('panel') の core に 10 個が入る、signatureOf が required / 任意と一致、索引の全行が「名前(」で始まる、panel に proposeConnection が無い、連携 3 個の toolset が defer なしになる。本番: addElementComment の error 率（今 21/57）、1 メッセージあたりのモデル呼び出し回数。

<a id="tools-03-result-size-discipline"></a>
### tools-03-result-size-discipline

- **Claude の機能**: 道具の結果の大きさの規律（送る前に大きさを決め、後から切らない。一覧は limit と続きの印を返す）
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

大きな汎用の包み方は要らない。(1) listElements が data に {items, nextOffset, total} を返す（ほかの一覧と同じ形にそろえる）。(2) readFile の返り値を {id, name, nextOffset, total, text} の順にし、ページの大きさを FileToolContext.readChars（入口ごとの表）から決める。(3) fitToolResult(json, cap) は最後の安全網として、切ったときに必ず解析できる JSON {truncated:true, totalChars, head} を返すだけにする。(4) 上限は panel 40,000 / conversation 40,000 / element 40,000 から始める（chat の context editing は文脈のドメインと合わせる）。(5) readNote に offset/nextOffset を足す。検証: vitest（出力が常に JSON.parse でき上限内 / 60,001 文字を読んでも nextOffset が残る / listElements の 51 件目で nextOffset）。本番では offset つきの readFile が続くこと。P0 / S〜M。

#### レビューの指摘

- 現状の認識が一部誤っている。nextOffset/total が meta にしか無いのは listElements だけ（_shared/boardTools.ts:942）。listElementComments・getElementHistory（_shared/contextTools.ts:199,216）と tableData（_shared/widgetTools.ts:166,170,230）は data にも入れているので、モデルは続きがあることを知れる
- 連携の結果は、すでに上流で 20,000 文字に切られ「…(N chars truncated)」が付く（_shared/integrationClient.ts:48,174、_shared/googleDrive.ts:23,285）。「切ったら末尾に注記を付ける」は新しい仕事ではない。chat の 100,000 文字切り（_shared/copilotTurn.ts:397）は連携には効いていない
- 引用した index.ts の行（2400, 4978）は今の HEAD には無い。Element run は run-agent/clay/execute.ts:1603、Portfolio の会話は run-agent/index.ts:867
- panel の上限 100,000 文字は大きすぎる。chat には context editing が無く、1 回の結果が 1 メッセージの最大 24 ターンのあいだ毎回送り直される

#### 元の設計

新しい純関数 fitToolResult(data, meta, cap)（_shared/toolResultFit.ts）: (1) meta.nextOffset / total があれば必ず本文に入れる（配列は {items, nextOffset, total}）。(2) 上限を超える配列は末尾の要素を落として {items, returned, nextOffset, truncated:true}。(3) それ以外は {truncated:true, totalChars, head} にして、必ず読める JSON を返す。上限は入口ごとの 1 つの表（panel 100,000 / conversation 40,000 / element 40,000）。FileToolContext に readChars を足し、readFile の 1 ページ = min(60,000, 上限−2,000)。readNote にも offset / nextOffset（pageOf を使う）。copilotTurn.ts:488、index.ts:2400・4978 の slice を置き換える。連携の結果は切ったとき末尾に「N 文字で切りました」を付ける。

- **流用する資産**: pageOf / READ_CHARS、ToolResult.meta（nextOffset・total）、listElements・listElementComments・tableData の既存ページング
- **変えるファイル**: `supabase/functions/_shared/toolResultFit.ts`, `supabase/functions/_shared/fileTools.ts`, `supabase/functions/_shared/contextTools.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/toolResultFit.test.ts`
- **migration**: 不要
- **API**: なし
- **リスク**: listElements の答えが配列から {items, …} に変わる（説明文も合わせる）。run の上限を 20K→40K に上げるので 1 回の結果が最大 2 倍（古い結果の消去 clear_tool_uses 150K は既にある）。
- **検証**: vitest: どんな入力でも出力が JSON.parse でき上限以内。60,001 文字のテキストを element の上限で読んでも nextOffset が残る。51 件の listElements で nextOffset が出る。本番: run の readFile のあとに offset つきの readFile が続くこと（run_events の tool_call）。

<a id="tools-04-chat-delete-approval"></a>
### tools-04-chat-delete-approval

- **Claude の機能**: 戻せない操作を専用の道具にして人の確認で止める（agent-design.md「Security boundary」）、Claude Code の permission rules
- **波**: 外した（P-32） ／ **優先**: P0 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

EntryPolicy に approveEffects を足す（panel は ['delete']）。decideCall は effect が delete なら 'approve' を返す。mayNeedApproval(entry, name) は approveEffects と、ACTION_TOOLS（tableData / widgetBoard）の delete の可能性も見る。copilotTurn では、catalog の道具に mayNeedApproval('panel') が立てば kindOf を 'write' にする。needsApproval は facts={catalogDecision: decideCall('panel', tool, input), isWrite:true} を verdictWithAutonomy(facts, approvalMode) に通して final==='ask' のときにする。そのうえで、削除はモードで持ち上げない（free でも ask）と決め、approvalPolicy に catalogCritical のような事実を 1 つ足して表に書く。execute(call, approved?) を足し、decision.ts の executeApproved は (call)=>execute(call, true)（Element run の execute.ts と同じ形）。カードは approvalDisplayForCall(tools, c, entry)。入力ハッシュは今の canonicalCalls のまま。プロンプトの規則 4 を直す。検証: vitest（decideCall('panel', deleteElement)==='approve'、tableData delete も approve、free モードでも削除は ask）。本番では agent_actions に delete 系の行ができ、approved のあとにだけ tool_result ok が出る。P0 / M。

#### レビューの指摘

- Space の承認モードとの関係が抜けている。chat は turnMode（run-agent/clay/drivers/chat.ts:146-149）を使い、Element run の catalog の承認は catalogDecision → approvalVerdict → applyMode を通る（_shared/approvalPolicy.ts:113-114, 141-146）。'free' では ask が allow に変わる。設計の「needsApproval = decideCall(...)==='approve'」はこの合成を迂回するので、chat の削除と run の Portfolio 書き込みで、モードの効き方が食い違う
- 承認後の実行経路に approved が無い。chat の executeApproved は execute（chat.ts:319 付近 → turn.execute(call)）で approved を渡さないので、runCatalogTool(entry:'panel') が 'approve' を承認なしとして拒否する（_shared/catalog.ts:290）。設計はこれを書いているが、decision.ts:105 の executeApproved(call) の型と、chat の execute ラッパーの両方を変える必要がある
- approvalDisplayForCall の catalog 分岐は decideCall('element', …) を直書きしている（_shared/integrationTools.ts:302-317）ので、panel の削除の askReason が誤る（設計の「entry を引数に」で直る）
- mayNeedApproval は approveAreas だけを見る（catalog.ts:226-229）。approveEffects を足すならここも変える。tableData・widgetBoard の delete は入力で決まる（effectOfCall）ので、kindOf は道具名だけでは決められない（名前で 'write' にし、needsApproval で呼び出しごとに判定する）

#### 元の設計

EntryPolicy に approveEffects を足し、panel は ["delete"]。decideCall が削除を approve にする（tableData / widgetBoard の delete も effectOfCall で同じ）。bulkUpdateElements は 10 件以上で approve。copilotTurn: mayNeedApproval('panel', name) の道具は kind "write"、needsApproval は decideCall(...)==='approve'、execute(call, approved) で runCatalogTool に approved を渡す（承認後の実行経路で true）。カードは approvalDisplayForCall の catalog 分岐（entry を引数に）と catalogOperation をそのまま使う。プロンプトの規則 4 は「削除は承認カードが出る。文章で確認を取り直さない」に直す。外の AI（external）は今のまま。

- **流用する資産**: decideCall / effectOfCall / mayNeedApproval / catalogOperation、approvalDisplayForCall の catalog 分岐、agent_actions と chat の承認カード、canonicalCalls（入力ハッシュ）
- **変えるファイル**: `supabase/functions/_shared/catalog.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/_shared/integrationTools.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/aipCatalog.test.ts`
- **migration**: 不要（agent_actions は integration_id が空の catalog 承認を Element run で既に受けている）
- **API**: なし
- **リスク**: 承認のドメインと重なる。そちらに同じ項目があればそちらを正とする。削除が 1 手増える。
- **検証**: vitest: decideCall('panel', deleteElement)==='approve'、tableData {action:'delete'} も approve、list は allow。kindOf / needsApproval の純部分。本番: agent_actions に delete 系の行ができ、決定のあとにだけ run_events の tool_result ok が出る。

<a id="tools-05-frozen-toolset-and-tool-addition"></a>
### tools-05-frozen-toolset-and-tool-addition

- **Claude の機能**: 会話途中の道具の増減（tool_addition / tool_removal）と、「tools は最初に宣言し、エントリを書き換えない」規律
- **波**: 第 2 波 ／ **優先**: P1 ／ **規模**: L ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: tools-01-schema-in-refusal

#### レビューで直した設計

段階に分ける。(A, P1, M) chat の transcript に、最初のスライスで送った tools（RunToolDef[]）と system[0] の文字列を保存し、以後は保存したものを送る。毎回変わる文脈ブロックと接続状態の行は、人のメッセージの直後に置く role:'system' メッセージ（または人のメッセージ末尾の text ブロック）として追記し、保存して毎回同じ内容で送る。chat の usage イベントに cache_read と cache_creation を別々に記録する。(B) 連携の増減は client.beta.messages.stream + betas:['mid-conversation-tool-changes-2026-07-01'] で行う。足す道具は tools 末尾に defer_loading で置き、tool_addition で知らせる。消すときは定義を残して tool_removal を送り、実行器は「外されました」と答える。manifest の更新で定義が変わる場合は inline-tools-2026-09-15（要確認）か、新しい会話で取り込む。(C) 他プロバイダには role:'system' を送らない。検証: vitest（2 スライス目の tools/system が 1 スライス目とバイト一致 / 文脈の変化は追記メッセージになる / removal の位置）。本番では cache_read の比率を見る。可能なら thinking-binding-controls-2026-08-01 + prefix_mismatch_behavior:'drop_block' で input_transformations を記録して prefix_binding_mismatch を数える（adaptive thinking が必要。chat の thinking 設定は 要確認）。

#### レビューの指摘

- 静的 system だけ凍結しても接頭辞は安定しない。chat の system[1]（現在の文脈・口調・記憶）は人のメッセージのたびに変わり（_shared/copilotTurn.ts:286-288）、integrationPromptSection（接続状態の行）も system[0] に入っている。どちらも history の編集にあたる（model-migration.md:1973「a system prompt changed mid-session」）。Sonnet 5.5 はヘッダなしで mid-conversation の role:'system' メッセージを使える（model-migration.md:2216）ので、毎回変わる部分は人のメッセージの直後に追記する
- 画像の差し替え（toolResultImages.ts:81-95。人が添付した画像も含む）も history の編集なので、凍結と同時に直さないと目的を果たせない（tools-15）
- (3) の「拒否した deferred 道具を tool_addition で読み込む」は、tools-01 の拒否文、または tool_result の tool_reference で足りる。ベータに頼る理由が弱い
- 圧縮を入れると、要約された範囲の tool_addition は採用時に効かなくなる（causes.md:69）。文脈のドメインとの取り決めが要る
- 検証の「cache_read_input_tokens が落ちない（run_events の usage）」は今のままでは測れない。run_events の usage_delta は input を合計して記録するだけ（chat.ts:439）
- API の細部は文書と合っている: tools[] に defer_loading で先に宣言する（後から足す道具も deferred で末尾に置けば安全: causes.md:39）、removal は assistant の直前か末尾、pause_turn の直後に道具の変更を置かない、Sonnet 5.5 は対応で Sonnet 5 は非対応

#### 元の設計

(1) chat の transcript に tools（RunToolDef[]）と静的 system の文字列を保存し、以後のスライスは保存したものを送る（Element run と同じ）。buildCopilotTurn は実行器の対応表だけ毎回作る。(2) 人のメッセージが来たとき、今つながっている連携の道具と凍結済みを名前で比べる。増えた道具は tools の末尾に defer: true で足し、人のメッセージの直後に role:"system" の tool_addition を追記する。消えた連携は定義を残して tool_removal を追記し、実行器は「この連携は外されました」と答える。(3) 引数違反で拒否した deferred の道具は、tool_result の user メッセージの直後に tool_addition を追記して定義を読み込ませる（runLoop に afterResults(calls, results) を足す）。(4) Msg.role に "system" を足し、追記したメッセージは保存して毎回同じ内容で送る。他プロバイダには送らない。

- **流用する資産**: run.transcript.tools の凍結、toolParamsFor（defer_loading）、saveTranscript、buildSpaceIntegrationTools（差分の元）、propose_connection からの接続完了
- **変えるファイル**: `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/_shared/toolLoading.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/agentEngine.test.ts`
- **migration**: 不要（agent_runs.transcript は jsonb）
- **API**: client.beta.messages.stream({ …, betas:["mid-conversation-tool-changes-2026-07-01"] })。messages に {role:"system", content:[{type:"tool_addition", tool:{type:"tool_reference", name:"…"}}]} / {type:"tool_removal", tool:{type:"tool_reference", name:"…"}}。追加は user メッセージの直後、removal は assistant の直前か末尾。server tool の結果で終わる assistant（pause_turn）の直後に置くと 400。定義そのものを差し替えるときだけ inline-tools-2026-09-15 の {type:"tool_definition", definition}。Claude Sonnet 5.5 は対応（Sonnet 5 は非対応）。道具の検索と同じリクエストで、検索できる道具を tool_addition で表に出す組み合わせは同梱文書に明記なし → 要確認。SDK 0.110.0 の型に無いので any で渡す。
- **リスク**: ベータ。置き場所を誤ると 400。凍結するとプロンプトや道具の更新が進行中の会話に届かないので、描き直す境界（新しい会話、圧縮の直後）を決める必要がある（文脈のドメインと合わせる）。
- **検証**: vitest: 2 スライス目の toolParams が 1 スライス目と同じ JSON。連携が増えたとき末尾への追加と system メッセージの位置。removal のあとの実行が拒否文になる。deno check。本番: 同じ会話の連続リクエストで cache_read_input_tokens が落ちない（run_events の usage）、400 の有無、接続直後のメッセージでその連携の道具が呼ばれる。

<a id="tools-06-edit-grep-glob"></a>
### tools-06-edit-grep-glob

- **Claude の機能**: Claude Code の Edit（一意な文字列の部分置換）/ Grep（中身の検索）/ Glob（一覧）/ Read（範囲読み）
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: tools-03-result-size-discipline

#### レビューで直した設計

(1) editFile {id, old_string, new_string, replace_all?}: テキストのファイルだけ。saveFile の直前に「id が最新版か」をもう一度確かめ、違えば拒否して新しい id を返す。(2) readFile に pattern / context / limit を足し、一致した行と offset を返す（grepFile は作らない）。(3) listFiles の Space 絞り込みとページング。(4) editNote は別の項目として後回しにし、まず readNote の contentUpdatedAt を条件にした writeNote(replace) で、古い読みのまま書くことを防ぐ。純関数 applyEdit / grepText は _shared/textEdit.ts。検証: vitest（0 件・複数件・replace_all、grep の位置が offset として使える）。本番では全文 writeFile が editFile に移る割合と出力トークン。P1 / M。

#### レビューの指摘

- editNote（HTML を最上位ブロックに分けて Markdown で一致を探し、当たったブロックだけ描き直す）は、往復で装飾が落ちる危険が大きく、M では収まらない。まず editFile と grepFile に絞るべき
- editFile の「最新版か」の確認と saveFile の版の採番（_shared/fileTools.ts:378-381 は名前で最新を取る）の間に競合が残る。人や別の run の同時書き込みは、tools-07 でも防げない
- grepFile は新しい道具を足さず、readFile に pattern 引数を足せば済む（カタログが増えない）

#### 元の設計

editFile {id, old_string, new_string, replace_all?}: テキストのファイルだけ。id が最新版でなければ「新しい版があります」と拒否。一致 0 件・複数件はエラー（件数を返す）。置換後を saveTextFile で次の版として置く（前の版が残るので戻せる）。答えは新しい id・版・置換数・前後 2 行。editNote {id, old_string, new_string, replace_all?, expectedUpdatedAt?}: 保存された HTML を最上位のブロックに分け、ブロックごとの Markdown で一致を探し、当たったブロックだけ描き直す（ほかのブロックは 1 バイトも変えない）。ファイルを含むブロックは拒否。expectedUpdatedAt（readNote の contentUpdatedAt）が違えば読み直しを求める。grepFile {id, pattern, ignoreCase?, context?, limit?}: readFile と同じ文字（PDF・Office は取り出し済みの文字）から、一致した行・行番号・readFile の offset に使える文字位置を返す。listFiles: 名前検索を今いる Space に絞り、ext と offset / nextOffset を足す。純関数は _shared/textEdit.ts（applyEdit・grepText・ブロック分割）。

- **流用する資産**: saveTextFile / saveFile と版の鎖（attachments.previous_id）、latestOnly、isTextFile、pageOf、attachment_texts、htmlToMarkdown / markdownToHtml、readNote の contentUpdatedAt、writeNote の本人確認
- **変えるファイル**: `supabase/functions/_shared/textEdit.ts`, `supabase/functions/_shared/fileTools.ts`, `supabase/functions/_shared/noteTools.ts`, `supabase/functions/_shared/catalog.ts`, `web/tests/textEdit.test.ts`, `web/tests/aipCatalog.test.ts`
- **migration**: 不要
- **API**: なし（自前の道具）。Anthropic の text_editor_20250728 は path とファイルシステムが前提なので使わない。
- **リスク**: Note はブロック単位の Markdown 往復で、当たったブロックの装飾が落ちうる。人が同時に編集中の Note は後勝ち（expectedUpdatedAt で気付ける）。grep のパターンは既定で文字どおり、正規表現は長さを制限する。
- **検証**: vitest: applyEdit（0 件 / 複数件 / replace_all）、grepText の位置が readFile の offset として使える、Note で触らないブロックがバイト一致、catalog 上 editFile は write・grepFile は read。deno check。本番: 既存ファイルへの writeFile（全文書き直し）が editFile に移る割合と出力トークン。

<a id="tools-07-parallel-safe-scheduling"></a>
### tools-07-parallel-safe-scheduling

- **Claude の機能**: 並列の道具呼び出しと結果の順序（読み取りは並列可、書き込みは順に。結果は 1 つの user メッセージで返す）
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

deps.parallelSafe(call) が true の呼び出し（catalog の effectOfCall==='read'、integrationCallIsRead）は Promise.all で同時に実行する。それ以外は tool_use の順に 1 つずつ実行する。直列の各呼び出しの前に limits.deadline を見て、時間が足りなければ残りに「時間切れで実行していません。もう一度呼んでください」という is_error の結果を返す（max_tokens の分岐 agentLoop.ts:329-348 と同じ形）。結果は orderResults で 1 つの user メッセージにまとめる。chat のプロンプトに context.ts:72 と同じ 1 行を足す。検証: vitest（読み取り 3 + 書き込み 2 で、書き込みが重ならず順に走る / 期限を過ぎた残りが未実行の結果になる / 結果が tool_use 順）。P1 / S。

#### レビューの指摘

- 直列にすると 1 ターンが長くなる。runLoop の期限は各ループの頭（agentLoop.ts:276）でしか見ていない。結果を確定させる仕組みもないので、110 秒のスライスや Edge の上限で途中で切れると、tool_use に結果がない assistant が保存されないか、再開時に書き込みが二重に走る
- 「1 件ずつ結果を確定させる」と書いているが、runLoop にその仕組みは無い

#### 元の設計

runLoop の即時実行（agentLoop.ts:376）を二段にする。deps.parallelSafe(call) が true の呼び出し（catalog の effectOfCall==='read'、連携の読み取り）は同時に、それ以外（書き込み、log_progress、save_artifact、pc_*、vm_*）は tool_use の順に 1 つずつ実行する。parallelSafe を渡さないドライバは今のまま。結果は従来どおり orderResults で tool_use 順に 1 メッセージ。COPILOT_SYSTEM_PROMPT に run と同じ 1 行（独立した読み取りは同じターンでまとめて呼ぶ）を足す。

- **流用する資産**: runLoop / orderResults、effectOfCall、integrationCallIsRead、run の system prompt の並列の指示（context.ts:72）
- **変えるファイル**: `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/agentEngine.test.ts`
- **migration**: 不要
- **API**: なし。tool_choice の disable_parallel_tool_use は使わない（並列は残す）。
- **リスク**: 書き込みの多いターンが遅くなる（createElements のような一括の道具で吸収）。110 秒のスライスをまたぐと途中で切れるので、1 件ずつ結果を確定させる。
- **検証**: vitest: 偽の deps に読み取り 3 + 書き込み 2 を 1 ターンで渡し、書き込みが呼び出し順で重ならず、読み取りが同時に始まり、結果が tool_use 順になること。本番: 同じ名前の writeFile が同じターンにあっても版が 1 本の鎖になる。

<a id="tools-08-run-code-execution-and-tables"></a>
### tools-08-run-code-execution-and-tables

- **Claude の機能**: code execution（Anthropic 側のサンドボックス）と Files API での生成物の取り出しを、Element run にも
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: tools-03-result-size-discipline

#### レビューで直した設計

tools-08a（P0 / S）: run のプロンプトから save_records / read_records の文を消して tableData（読み取り）を指す。RECORD_TOOLS を INTERNAL の集合（agentTools.ts:178）と実行器から消す。loadContext の tables 引数（execute.ts:2185 で null）も外す。tools-08b（P1 / M、持ち主の判断が要る）: element で tableData の row/cell の create/update を allow、table/column の create を approve、delete を deny にする。見直しに戻す働きを残すなら、その処理を tableData 側の行の更新に移す。tools-08c（P1 / M）: web が _20260209 のモデルのときに、run の serverTools に CODE_EXECUTION_TOOL を足す。chat の container の持ち回りと generatedFileSource（chat.ts:80-115）を _shared/generatedFiles.ts に出して共有する。save_artifact に file を足す。検証: vitest（decideCall('element', tableData, {action:'create', entity:'row'})==='allow'、entity:'table' は 'approve'、systemPrompt に save_records が無い）。本番では run の agent_run_steps に「コードを実行」の行と attachments の行が出ること。

#### レビューの指摘

- 2 つの別の項目が混ざっている。表の部分は「今壊れている」: run のプロンプトは save_records を使えと言う（run-agent/context.ts:65,69,150-151）のに、道具の一覧に無い（baseAgentTools = INTERNAL_TOOLS + toolsFor: agentTools.ts:181-183）。実行器だけが残っている（run-agent/clay/execute.ts:1567-1580）。プロンプトの修正は P0 / S に分けるべき
- element の writeAreas に table を足すと、表と列の作成まで許すことになる。これは dda2d192（「AI no longer makes or opens Tables」）と catalog.ts:177-181 のコメントを覆す方針の変更で、持ち主の判断が要る。最小限なら、行とセルの作成・更新だけを allow にし、表と列の作成は approve にする
- saveRecords にはキーでの upsert と、表を使って完了した Element を見直しに戻す働き（recordStore.ts の notified）がある。tableData に置き換えると、この働きが失われることが書かれていない
- コード実行を _20260209 の web と並べると、実行環境が 2 つになりモデルが迷う（tool-use-concepts.md「Including it alongside _20260209 web tools creates a second execution environment that can confuse the model」）。chat では並べた実績があるが、run の品質への影響を測る指標が要る
- run のモデル呼び出しは非ストリーミングの create（execute.ts:3446）。コード実行が長い呼び出しはスライスの信号で中断されうる。pause_turn の処理はあるが、中断されると費用だけ掛かる
- 引用の行（index.ts:3382, 6774, 7174-7196）は今の HEAD には無い。server tools は execute.ts:2585、chat の container は chat.ts:532-541、生成物は chat.ts:88,109

#### 元の設計

(1) run の server tools（index.ts:3382）に、web が _20260209 のモデルのとき CODE_EXECUTION_TOOL を足す。container の id を transcript に持ち回り、失効したら作り直す（chat の index.ts:6774, 7174-7196 と同じ処理を共有関数に）。(2) 生成物: save_artifact に file（$OUTPUT_DIR のファイル名）を受ける形を足し、content か file のどちらかで保存。取り出しは generatedFileSource / conversationFileIds をそのまま使う（_shared/generatedFiles.ts に出す）。置き場所は run の Element に固定。(3) Table: element の writeAreas に table を足し、tableData の作成・更新を許す（削除は effect で拒否のまま）。save_records / read_records のプロンプト文（context.ts:65,69,150-151）、実行器（index.ts:2362-2378 ほか）、名前の集合（agentTools.ts:178）を消し、プロンプトは tableData を指す。(4) 試走と計画モードでもコード実行は許す（外に出られず、Clayware を書けない）。

- **流用する資産**: CODE_EXECUTION_TOOL、webTools / webSteps（コード実行の step 行は既にある）、generatedFileSource / conversationFileIds、chat の container 持ち回り、save_artifact、catalog の tableData
- **変えるファイル**: `supabase/functions/run-agent/index.ts`, `supabase/functions/run-agent/agentTools.ts`, `supabase/functions/run-agent/context.ts`, `supabase/functions/run-agent/records.ts`, `supabase/functions/_shared/catalog.ts`, `supabase/functions/_shared/generatedFiles.ts`, `supabase/functions/_shared/copilotTurn.ts`, `web/tests/aipCatalog.test.ts`, `web/tests/agentEngine.test.ts`
- **migration**: 不要
- **API**: tools に {type:"code_execution_20260521", name:"code_execution"}（web_search_20260209 / web_fetch_20260209 と同じリクエストなら追加料金なし）。container: "<前の応答の container.id>"。生成物は client.beta.files.retrieveMetadata(id) / client.beta.files.download(id)。pause_turn は既存の処理。context_management はそのまま。
- **リスク**: サンドボックスはネットに出られない（Clayware のデータは tools-09 / tools-11 で渡す）。container の失効。run が表と列を作れるようになる。web の動的フィルタと別の実行環境が並ぶ点は chat で実績あり。
- **検証**: vitest: code_execution が入る条件（対象モデルだけ、他プロバイダでは入らない）。decideCall('element', tableData, {action:'create', entity:'row'})==='allow'、delete は deny。systemPrompt に save_records が残っていない。deno check。本番: Element run の agent_run_steps に「コードを実行」、保存したファイルの attachments 行。

<a id="tools-09-files-into-sandbox"></a>
### tools-09-files-into-sandbox

- **Claude の機能**: Files API + code execution の container_upload（大きな表やファイルは文脈に流さず、サンドボックスに載せて計算する）
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: tools-08-run-code-execution-and-tables

#### レビューで直した設計

loadFileIntoSandbox {id} と loadTableIntoSandbox {tableId} は案のまま（本人の JWT と RLS で読む / file_id は引数に取らない / transcript.sandboxFiles で重複を防ぐ）。ただし container_upload は、道具の結果のあとに「次の user メッセージの先頭」に置く形を、文書か本番の 1 件で確かめてから決める。消す処理は automations の pg_cron の時刻処理に「最終利用から N 日の sandboxFiles を files.delete」を足し、Space の設定で切れるようにする。検証: vitest（同じ attachment は 1 回だけ upload / sandboxFiles と生成物の id が混ざらない）、deno check。本番では loadFileIntoSandbox のあとに「コードを実行」が続くことと、400 が出ないこと。P1 / M。

#### レビューの指摘

- container_upload を tool_result と同じ user メッセージに置けるかは文書に無い（例は text と並べた user メッセージだけ: typescript/claude-api/tool-use.md:410-425）。置き場所を誤ると 400 になる
- Files API は「out of beta」（typescript/claude-api/files-api.md:5）。このリポジトリも betas なしで client.beta.files を呼んでいる（chat.ts:88,109）。files-api-2025-04-14 の指定は要らない見込み（SDK 0.110.0 での扱いは 要確認）
- 会社のファイルが Anthropic の Files に、消すまで残る（files-api.md:11）。「会話を閉じるときに消す」とあるが、chat の会話に閉じる瞬間は無い。消す契機（pg_cron で古い sandboxFiles を消す）を決める必要がある

#### 元の設計

新しい道具 loadFileIntoSandbox {id}（code execution がある入口だけ。saveGeneratedFile の逆向き）: 本人の JWT で attachments を読み（RLS がそのまま効く）、バイトを Files API に上げ、container_upload のブロックを tool_result と同じ user メッセージの末尾に置く。transcript.sandboxFiles に {attachmentId, fileId} を残し、同じファイルは上げ直さない。会話を閉じるときに files.delete。上限 30MB、CSV・Excel・JSON・テキスト・画像。Table は loadTableIntoSandbox {tableId} で行を CSV にして同じ道筋。file_id を道具の引数には取らない。Space の設定で切れるようにする（既定は入）。

- **流用する資産**: readFile の読み取り経路（storage + RLS）、generatedFileSource の Files API クライアント、transcript.container、saveGeneratedFile（戻り道）、tableData の読み取り
- **変えるファイル**: `supabase/functions/_shared/generatedFiles.ts`, `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/agentEngine.test.ts`
- **migration**: 不要（設定の列を足すなら activity_spaces に 1 列。to_regclass ガード付き）
- **API**: client.beta.files.upload({ file }, { betas:["files-api-2025-04-14"] })、user メッセージに {type:"container_upload", file_id:"file_…"}、tools に code_execution_20260521。container_upload を tool_result と同じ user メッセージに置けるか、別メッセージが要るかは同梱文書に記載なし → 要確認。
- **リスク**: 会社のファイルが Anthropic の Files に置かれ、消すまで残る。鍵は Space をまたいで共有なので、transcript に記録した id だけを扱う。
- **検証**: vitest: 同じ attachment を 2 回頼んでも upload の依頼は 1 回、引数に file_id を取らない、sandboxFiles が conversationFileIds（生成物）に混ざらない。deno check。本番: loadFileIntoSandbox のあとに「コードを実行」が続く、readFile を何ページも読む会話が減る、入力トークン。

<a id="tools-10-one-capability-table"></a>
### tools-10-one-capability-table

- **Claude の機能**: どの入口のエージェントも同じ道具箱を持つ（TodoWrite 相当の計画・進捗を含む）
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: tools-08-run-code-execution-and-tables

#### レビューで直した設計

まず表（_shared/capabilities.ts）と、その表に対するスナップショットテストだけを入れる。各能力が両方の入口にあるか、無いならその理由を書く。組み立ての一本化は、tools-08c と tools-05 の凍結が入ってから進める。chat への record_plan / log_progress は「3 手以上の依頼だけ」と説明に書き、step type 'plan' / 'thought' を copilotSteps が読むようにする。P2 / M（表だけなら S）。

#### レビューの指摘

- tools-08 への依存は要らない。能力の表は今の差分（chat だけ / run だけ）をそのまま書けば作れる
- 4,000 行の execute.ts と copilotTurn の組み立てを 1 本にするのは M では収まらない。chat の道具の集合が変わるので、デプロイ時に接頭辞も変わる
- chat に record_plan / log_progress を出すなら、表示（copilotSteps.ts:19 は action / write / error だけを読む）を clayware-design スキルに従って作る必要がある。L 寄り

#### 元の設計

catalog 以外の能力（web、道具の検索、コード実行、生成物の保存、サンドボックスへの読み込み、計画、進捗、質問、成果物、finish、周回、ブラウザ、仮想マシン、接続カード）を 1 つの表 ENTRY_CAPABILITIES（_shared/capabilities.ts）に書き、buildCopilotTurn と execute ドライバの両方が assembleTools(entry, facts) から道具を取る。入口で違ってよい理由を表に書く: finish / record_round / save_artifact は Element の完了と検証に結び付くので run だけ。pc_* / vm_* は任意の資産なので run だけ・あるときだけ。remember は人の言葉が要るので chat と会話だけ。共有するもの: code execution と生成物（tools-08）、record_plan と log_progress を chat にも出す（step の type は run と同じ 'plan' / 'thought'。chat の進行表示が読む）。ask_question の chat での形と、chat から Element の実行を始める道具は、それぞれ質問・サブエージェントのドメインで決め、ここでは表に欄だけ用意する。

- **流用する資産**: ENTRY_POLICIES（catalog 側の同じ考え方）、INTERNAL_TOOLS の record_plan / log_progress と実行器、agent_run_steps の type 'plan' / 'thought'、AgentRunPanel の計画表示
- **変えるファイル**: `supabase/functions/_shared/capabilities.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/run-agent/agentTools.ts`, `supabase/functions/run-agent/index.ts`, `web/src/AIP/ai/copilotSteps.ts`, `web/src/AIP/ai/CopilotMessages.tsx`, `web/tests/aipCatalog.test.ts`
- **migration**: 不要
- **API**: なし（組み立ての一本化）
- **リスク**: chat の道具が 2 つ増える。短い依頼でも計画を書くと遅くなるので、説明に「3 手以上かかる依頼のときだけ」と書く。画面の変更は clayware-design スキルに従う。
- **検証**: vitest: 能力の表のスナップショット（各能力が両方の入口にあるか、無い理由が書いてあるか）、assembleTools('panel') と ('element') の差が表どおり。npx tsc --noEmit。本番: chat の run に type='plan' の step が出る。

<a id="tools-11-programmatic-tool-calling-reads"></a>
### tools-11-programmatic-tool-calling-reads

- **Claude の機能**: programmatic tool calling（コード実行のスクリプトから道具を呼び、中間結果を文脈に入れない）
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: tools-03-result-size-discipline, tools-07-parallel-safe-scheduling

#### レビューで直した設計

文書（programmatic-tool-calling のページ）を読み、caller・allowed_callers・待ち時間を確かめてから設計を固める。それまでは、tools-09（表をサンドボックスに CSV で載せる）で「行を文脈に通さない」という効果の大部分が得られる。確かめたあとは、読み取りの道具だけに allowed_callers を付け、caller がコードで effect が read でない呼び出しは拒否し、承認・質問では休止しない。P2 / M。

#### レビューの指摘

- allowed_callers の値、tool_use の caller の形、結果を返すときの制約、コンテナの待ち時間の上限は、どれも同梱文書に無い（tool-use-concepts.md:261-270 は URL だけ）。設計どおり全部 要確認
- コードからの呼び出しを chat のストリームで受けたとき、server_tool_use や code の実行の途中で client の tool_use が返る形かどうかで runLoop の扱いが変わる。pause_turn との関係も不明
- 前提の tools-07 は不要。読み取りだけを許すなら並列の制御とは独立している

#### 元の設計

コードから呼べるのは読み取りだけ: catalog の effect が read の道具（listElements、getElement、search、readFile、listFiles、grepFile、read 系の Sustainment、tableData の list / get）に allowed_callers を付ける。ToolCall に caller を足し（toolCalls() が今は捨てている）、実行器は caller がコードで effectOfCall が read でない呼び出しを「コードからは呼べません。直接呼んでください」と拒否する。承認・質問の休止には決して入れない（サンドボックスが待ち時間で切れる）。strict を付けた道具は対象にしない。step は 1 スクリプトにつき 1 行にまとめる（「コードから listElements ×12」）。RLS は今のまま（本人の JWT で実行）。

- **流用する資産**: CODE_EXECUTION_TOOL、catalog の READS / effectOfCall、runLoop の即時実行と orderResults、tools-03 のページング
- **変えるファイル**: `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/_shared/toolLoading.ts`, `supabase/functions/_shared/catalog.ts`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/agentEngine.test.ts`
- **migration**: 不要
- **API**: コード実行は code_execution_20260120 以降が必要（model-migration.md。Clay は _20260521）。道具側の allowed_callers の値、tool_use に付く caller の形、strict や disable_parallel_tool_use との非互換、結果を返すメッセージの制約、待ち時間の上限は同梱文書に無い → すべて要確認（platform.claude.com の programmatic-tool-calling のページ）。Foundry の Azure ホストは非対応。
- **リスク**: 文書で確かめる項目が多い。110 秒のスライスの切れ目で、答えていない呼び出しを残さないこと（今のループは 1 ターン分をすべて実行してから切れるので守れる）。deferred の道具をコードから呼べるかは不明。
- **検証**: vitest: caller がコードの書き込み呼び出しが拒否される、承認待ちに入らない、caller のない呼び出しは今までどおり。deno check。本番: tableData を多く読む会話の入力トークンと、run_events の tool_call 数に対するモデル呼び出し回数。

<a id="tools-12-strict-internal-tools"></a>
### tools-12-strict-internal-tools

- **Claude の機能**: strict tool use（strict: true でスキーマどおりの引数を保証。tool_choice の強制が使えない Sonnet 5.5 での代わり）
- **波**: 外した（レビューで却下） ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: none ／ **判定**: reject
- **状態**: 未着手
- **依存**: tools-01-schema-in-refusal

#### レビューで直した設計

採らない。代わりに tools-01 の検査を finish / ask_question / record_plan に広げる（実行器の寛容さと合わせる）。将来、web の道具を持たないリクエスト（たとえば verifier の json_schema 呼び出し execute.ts:2708）で必要になったら、そのときに strict を検討する。

#### レビューの指摘

- 同梱文書は structured outputs（strict tool use を含む）を「Incompatible with: Citations (returns 400 error)」としている（tool-use-concepts.md の Structured Outputs › Important Notes）。chat も run も毎回 web_search_20260209 / web_fetch_20260209 を付けていて（copilotTurn.ts:277-279、execute.ts:2585）、検索の答えには引用が付く。strict の道具を同じリクエストに入れると 400 になる見込みが高い
- 得られるものが小さい。引数欠けの主因（スキーマを見ずに deferred の道具を呼ぶ）は直らない。内部道具の形の崩れは tools-01 の検査で直せる
- 道具の定義が変わるので、chat では（凍結していない今は）デプロイ時に接頭辞が変わる

#### 元の設計

RunToolDef に strict を足し、toolParamsFor がワイヤに出す。対象は少数の「形が崩れると仕事が止まる」道具だけ: run の finish / ask_question / record_plan、chat の propose_connection / saveGeneratedFile。純関数 strictWireSchema(schema) が、送る用の写しから minItems・maxItems・minimum・maximum を外し、全オブジェクトに additionalProperties:false があることを確かめる（無ければ strict を付けない）。外した制約は validateArgs とエンジン側の検査（validateAskInput など）で見る。道具は run ごとに凍結されるので、新しい run から効く。

- **流用する資産**: toolParamsFor、validateArgs、validateAskInput / normalizeClaims、transcript.tools の凍結
- **変えるファイル**: `supabase/functions/_shared/toolLoading.ts`, `supabase/functions/run-agent/agentTools.ts`, `supabase/functions/_shared/connectProposal.ts`, `supabase/functions/_shared/copilotTurn.ts`, `web/tests/agentEngine.test.ts`
- **migration**: 不要
- **API**: 道具に strict: true。スキーマは全オブジェクトに additionalProperties:false。使えないもの: 再帰、minimum / maximum / multipleOf、minLength / maxLength、複雑な配列制約。Claude Sonnet 5.5 は対応。初回はスキーマのコンパイルで遅く、24 時間キャッシュ。1 リクエストあたりの strict 道具の数や任意引数の上限、Web 検索の引用との相性、deferred の道具に効くかは同梱文書に無い → 要確認。他プロバイダには付けない。
- **リスク**: 上限に当たると 400。programmatic tool calling の対象にはできない見込み（要確認）。引数欠けの主因（スキーマを見ずに呼ぶ）は直さないので、効果は内部道具に限られる。
- **検証**: vitest: strictWireSchema が finish / ask_question で制約を外し、additionalProperties の欠けた道具には strict を付けない。deno check。本番: run_events の finish / ask_question の schema_violation が 0、初回の応答時間。

<a id="tools-13-tool-examples"></a>
### tools-13-tool-examples

- **Claude の機能**: 道具定義に呼び出し例を付ける（Tool Use Examples）
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: none ／ **判定**: sound
- **状態**: 未着手
- **依存**: tools-01-schema-in-refusal

#### レビューの補足（sound）

- ワイヤのフィールド名は同梱文書に無い（tool-use-concepts.md:376-383 は URL だけ）。設計どおり、確かめるまでは拒否文と説明文にだけ使えばよい
- 説明文に例を足すと、core の道具の文字が増える。chat を凍結する前は、それが接頭辞の変更にもなる

#### 元の設計

ToolDef に examples（入力の例の配列）を足す。まず形の複雑な道具に 1〜2 件: tableData（entity と action の組み合わせ）、scheduleWork、createElements、createDocument、addIntent、finish、ask_question。使い道は 3 つ: tools-01 の拒否文、説明の末尾の「例: {…}」、API が受けるならワイヤの input_examples。テストで全例が自分のスキーマを通ることを確かめる（例が古くなるのを防ぐ）。

- **流用する資産**: ToolDef、validateArgs、toolParamsFor、schemaHint（tools-01）
- **変えるファイル**: `supabase/functions/_shared/boardTools.ts`, `supabase/functions/_shared/widgetTools.ts`, `supabase/functions/_shared/automationTools.ts`, `supabase/functions/_shared/toolLoading.ts`, `web/tests/aipCatalog.test.ts`
- **migration**: 不要
- **API**: 同梱文書は「道具定義に例を付けられる」とだけ書き、フィールド名とベータの要否は載せていない → 要確認（implement-tool-use のページ）。確かめるまでは説明文と拒否文にだけ使う（API に依らない）。
- **リスク**: 例が定義の文字数を増やす（deferred の道具なら読み込まれたときだけ）。例に引きずられて同じ値を入れる。
- **検証**: vitest: 全 examples が validateArgs を通る、例のある道具の拒否文に例が入る。本番: tableData・scheduleWork の schema_violation 率。

<a id="tools-14-eager-input-streaming"></a>
### tools-14-eager-input-streaming

- **Claude の機能**: eager_input_streaming（大きな引数を生成しながら流す）
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: tools-01-schema-in-refusal

#### レビューで直した設計

chat の自前の道具に eager_input_streaming:true を付ける（toolParamsFor にストリーミング用の印）。出し直しは「まだ server tool のブロックも text も受け取っていないとき」だけにする。受け取ったあとなら、その呼び出しに INVALID_JSON の is_error の結果を返す（tool_use_id があるとき）か、ターンを失敗として記録する。content_block_start / input_json_delta から「準備しています」の step を間引いて出すのは、表示を clayware-design スキルに従って作る。検証: vitest（server tool に付かない / ストリーミングのときだけ付く）。本番では最初の step までの時間と、schema_violation が増えないこと。P2 / S。

#### レビューの指摘

- 「SDK が組み立てられない JSON を投げたら、ストリームの消費全体を囲んで 1 回だけ出し直す」とすると、すでに消費した部分で記録した server tool の step（chat.ts の recordServerStep）と draft が二重になり、web 検索やコード実行も二度走る（費用）
- 文書の既定の規則（ストリーミングで client 道具があれば付ける: tool-use-concepts.md:47-49）とは合っている。server tool に付けない点も正しい。ただし前提として、連携と chat 専用道具の検査（tools-01）が要る

#### 元の設計

chat はストリーミングなので、自前の道具（catalog・連携・専用道具）に eager_input_streaming: true を付ける。Element run は非ストリーミングなので付けない。chat のストリーム処理（index.ts:7198-7222）は今 text_delta だけ見ているので、tool_use の content_block_start で「writeFile を準備しています」の step を出し、input_json_delta のたびに文字数を間引いて更新する（draft と同じ間引き）。検査は tools-01 が全道具に掛かっていること、max_tokens で切れた呼び出しを実行しないこと（agentLoop.ts:329-348 に既にある）、refusal で止めること（:291）が前提。SDK が組み立てられない JSON を投げたら、ストリームの消費全体を囲んで 1 回だけ出し直す。

- **流用する資産**: draft step と draftDue の間引き、runLoop の max_tokens / refusal の処理、validateArgs
- **変えるファイル**: `supabase/functions/_shared/toolLoading.ts`, `supabase/functions/run-agent/index.ts`, `web/src/AIP/ai/copilotSteps.ts`, `web/tests/agentEngine.test.ts`
- **migration**: 不要
- **API**: 自前の道具に eager_input_streaming: true。server tool（web_search、code_execution、tool search）には付けない。非ストリーミングでは無視される。@anthropic-ai/sdk 0.110.0 の型には無いのでそのままのオブジェクトで渡す（betaZodTool の対応は 0.136.0 以降）。
- **リスク**: API 側の検査と補正が無くなるので、壊れた JSON が欠けたオブジェクトとして届くことがある（tools-01 の検査で止める）。他プロバイダや中継には付けない。
- **検証**: vitest: toolParamsFor がストリーミング用のときだけ付ける、server tool には付かない。deno check。本番: writeFile / createDocument のターンで最初の step が出るまでの時間、schema_violation が増えていないこと。

<a id="tools-15-tool-result-images-append-only"></a>
### tools-15-tool-result-images-append-only

- **Claude の機能**: 履歴を書き換えない画像の扱い（画像は tool_result の中に置き、バイトが変わらない参照で持つ。Files API の file_id）
- **波**: 第 2 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: anthropic-hosted ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: tools-09-files-into-sandbox

#### レビューで直した設計

Files API は使わない。base64 のバイトを Clayware の storage（または attachments の既存の行）にハッシュで置き、transcript には参照 {imageRef, sha256} を保存する。送るたびに、同じバイトの base64 に戻してから送る（バイトが一致するので編集にならない）。人の添付画像も同じ扱いにする。古い画像を減らすのは、chat への clear_tool_uses の導入（文脈のドメイン）に任せる。検証: vitest（保存→復元で tool_result と画像ブロックの JSON がバイト一致する）。本番では、画像を読んだ次のスライスで cache_read が落ちないこと（usage を別々に記録してから）。P2 / M。

#### レビューの指摘

- 文書の推奨は file_id ではない。画像は取り込み時に縮め、作った道具の tool_result の中に置き、古いものは server 側の context editing に消させる。file_id は「バイトが揺れるものだけ」（causes.md:51 の media_stripped 行）
- 差し替えは tool_result だけでなく、人が添付した画像も placeholder に変えている（toolResultImages.ts:85-91）。こちらも history の編集
- tool_result の中の画像を file_id で参照できるかは 要確認。会社の画像を Anthropic の Files に残すのは tools-09 と同じ懸念がある

#### 元の設計

readFile が画像を返すとき、base64 を tool_result に入れて保存時にプレースホルダへ書き換える今の形（toolResultImages.ts:81-95）をやめる。画像を一度 Files API に上げ、tool_result の画像ブロックを file_id の参照にする。transcript にはその参照がそのまま残り、次のスライスも同じ内容を送る。上げた id は tools-09 と同じ sandboxFiles の記録に入れて、会話を閉じるときに消す。古い結果を減らすのは server 側の context editing に任せる。

- **流用する資産**: readFile の画像の読み取り、toolResultContent、generatedFileSource の Files API クライアント、Element run の clear_tool_uses
- **変えるファイル**: `supabase/functions/_shared/toolResultImages.ts`, `supabase/functions/_shared/agentLoop.ts`, `supabase/functions/_shared/generatedFiles.ts`, `supabase/functions/run-agent/index.ts`, `web/tests/agentEngine.test.ts`
- **migration**: 不要
- **API**: client.beta.files.upload（betas:["files-api-2025-04-14"]）、画像ブロックの source を {type:"file", file_id}。同梱文書の例は document ブロックだけで、tool_result の中の画像を file_id で参照できるかは記載なし → 要確認。
- **リスク**: 画像が Anthropic の Files に残る。file_id の画像もトークンは同じだけ掛かる（減らすには取り込み時に縮める必要があり、Edge Function では難しい）。
- **検証**: vitest: 保存前後で tool_result のブロックが同じ JSON、プレースホルダへの書き換えが起きない。本番: 画像を読んだあとの次のスライスで cache_read_input_tokens が落ちない。

## レビューが見つけた誤り

- 誤: run-agent/index.ts の行番号（1488-1491, 1492, 2250-2262, 2362-2378, 2400, 2982, 3032, 3382, 4243-4268, 4839, 4978, 5260, 6727-6751, 6774, 6826, 6905-6910, 7174-7196, 7198-7222）を根拠にしている
  - 正: 今の HEAD 5e6697e2（2026-12-04 18:35 に origin/main を fast-forward で取り込んだ）では index.ts は 1345 行しかない。Element run は run-agent/clay/execute.ts（withDeferral :691、tools の凍結 :695、kindOf と mayNeedApproval :709、save_records の実行器 :1567-1580、catalog の結果の 20,000 文字切り :1603、loadContext(..., null) :2185、serverTools :2585、モデル呼び出しと context_management :3446-3470）。chat は run-agent/clay/drivers/chat.ts（Files の取り出し :88,:109、transcript の保存 :265-268、stream :532-541、usage の記録 :431-439）。Portfolio の会話は run-agent/index.ts:859-867, :897（git reflog: 5e6697e2 HEAD@{2026-12-04 18:35:44} merge origin/main: Fast-forward。wc -l run-agent/index.ts = 1345。grep で messages.stream は clay/drivers/chat.ts:532、beta.messages.create は clay/execute.ts:3446）
- 誤: listElements などのページングは meta.nextOffset / total で返るが、モデルに渡るのは r.data だけなので、モデルは続きがあることを知れない（listElementComments・getElementHistory・tableData も同じ扱い）
  - 正: meta にしか無いのは listElements だけ。listElementComments と getElementHistory は data に nextOffset と total を入れていて、tableData も data に {items, nextOffset, total} を返す。readFile も data に入れているが、JSON で text の後ろに来るので 20,000 文字切りで消える（_shared/boardTools.ts:942（listElements は meta だけ）、_shared/contextTools.ts:199,216、_shared/widgetTools.ts:166,170,230、_shared/fileTools.ts:486）
- 誤: tools-03: 連携の結果は、切ったときに末尾へ「N 文字で切りました」を付ける（新しい仕事として）
  - 正: すでに上流で 20,000 文字に切り、「…(N chars truncated)」を付けている。chat の 100,000 文字切りは連携の結果には効いていない（_shared/integrationClient.ts:48,174、_shared/googleDrive.ts:23,285）
- 誤: CATALOG は 103 個。panel は 16 個を読み込み 87 個が deferred。element は 72 個中 57 個が deferred。panel だけの道具は 31 個
  - 正: 今の HEAD では CATALOG 106、panel 106（読み込み 16 / deferred 90）、element 74（15 / 59）、conversation 59（19 / 40）、panel だけの道具 32（deno で _shared/catalog.ts の toolsFor を数えた（リポジトリは無変更。スクリプトは （一時スクリプト）））
- 誤: 検証: 同じ会話の連続リクエストで cache_read_input_tokens が落ちないことを run_events の usage で確かめる（tools-05、tools-15、tools-02 の副作用）
  - 正: run_events の usage は、input_tokens・cache_creation・cache_read を合計した input だけを記録していて、cache_read を別に見ることはできない。先に usage_delta へ cache_read と cache_creation を分けて記録する必要がある（run-agent/clay/drivers/chat.ts:439、run-agent/index.ts:880、run-agent/clay/drivers/draft.ts:362）
- 誤: tools-12: strict と Web 検索の引用との相性は同梱文書に無い（要確認）
  - 正: 同梱文書は structured outputs（strict tool use を含む）を「Incompatible with: Citations (returns 400 error)」と書いている。chat も run も毎回 web_search_20260209 を付けている（tool-use-concepts.md の Structured Outputs › Important Notes。copilotTurn.ts:277-279、clay/execute.ts:2585）
- 誤: tools-15: 履歴を書き換えない画像の扱いは Files API の file_id で参照すること
  - 正: 文書の推奨は、取り込み時に縮め、作った道具の tool_result の中に置き、server 側の context editing に消させること。file_id は「バイトが揺れるものだけ」。さらに今のコードは、tool_result の画像だけでなく、人が添付した画像も placeholder に変えている（preserved-thinking-migration/causes.md:51（media_stripped 行）、_shared/toolResultImages.ts:85-91）
- 誤: tools-09 / tools-15: Files API は betas:["files-api-2025-04-14"] で呼ぶ
  - 正: 同梱文書は Files API を out of beta としている。このリポジトリも betas を付けずに client.beta.files.retrieveMetadata / download を呼んでいる（SDK 0.110.0 での扱いは 要確認）（typescript/claude-api/files-api.md:5、run-agent/clay/drivers/chat.ts:88,109）
- 誤: tools-04: needsApproval は decideCall(...)==='approve' で決めれば、Element run と同じ承認になる
  - 正: Element run の catalog の承認は、catalogDecision を approvalVerdict に通し、Space の承認モードで合成している（'free' では ask が allow になる）。chat も turnMode を持つ。decideCall を直接見ると、モードの扱いが入口で食い違う（_shared/approvalPolicy.ts:113-114, 141-146、run-agent/clay/drivers/chat.ts:146-149）

## レビューが足した、設計に無かったもの

- **拒否した deferred 道具の定義を、tool_result の tool_reference で読み込ませる** — 引数欠けの主因は「スキーマを見ずに呼ぶ」こと。拒否文にスキーマの文字列を入れるより、本物の定義を読み込ませる方が確実で短い。ベータのヘッダも要らない見込み（同梱文書は「tool result が名指しした defer_loading の道具」に触れている: preserved-thinking-migration.md:88）
  - 案: runLoop の検査（tools-01）で deferred の道具を弾いたとき、tool_result の content を [text(拒否文), {type:'tool_reference', tool_name:<name>}] にする。ブロックの正確な形と、client の tool_result に入れてよいかは tool-search-tool のページで 要確認。確かめるまでは tools-01 の文字の hint だけで進める。検証: vitest で content の形。本番では拒否の次の呼び出しが ok になる率
- **usage の記録で cache_read と cache_creation を分ける** — キャッシュに関わる項目（tools-02, 05, 15、文脈のドメイン）の受け入れを、本番の記録で測る唯一の手段だから。今は合計しか残らない（chat.ts:439）
  - 案: recordRunEvent の usage_delta に {fresh_input, cache_read, cache_creation} を足す（chat / execute / draft / heartbeat / promote / index の 6 か所。共有関数 usageDeltaOf(u) を 1 つ作る）。migration は不要（payload は jsonb）。vitest で usageDeltaOf の純関数を確かめる
- **chat の毎回変わる system ブロックと、messages にキャッシュの区切りが無いこと** — chat は 1 メッセージで最大 24 ターン回り、道具の結果が積み上がるのに、messages に cache_control が無い。毎ターン会話の全体を定価で送り直している。system[1]（文脈・記憶）がメッセージごとに変わることも、preserved thinking の上では history の編集になる
  - 案: 毎回変わる文脈は、人のメッセージの直後に置く role:'system' メッセージとして追記する（Sonnet 5.5 はヘッダ不要）。各ターンの最後の user メッセージの最後のブロックに cache_control を付ける。道具の結果の上限（tools-03）と chat の clear_tool_uses の導入は、文脈のドメインと合わせる
- **Element run のプロンプトが、持っていない道具（save_records / read_records）を使えと言っている問題を、単独の P0 として切り出す** — 今まさに壊れている。run は表に書けないのに書けと言われ、道具を探して時間と費用を使う。tools-08 の P1（コード実行）と一緒にすると、直るのが遅れる
  - 案: context.ts:65,69,150-151 の文を tableData（読み取り）の案内に替える。agentTools.ts:178 から RECORD_TOOLS を外し、execute.ts:1567-1580 の分岐と loadContext の tables 引数を消す。vitest で systemPrompt に save_records が無いこと
- **検査で弾いた呼び出しと、breaker・承認の順序** — 引数違反の書き込みが breakerHold に入ると、遮断器が誤って作動したり、承認カードに壊れた入力が出たりする
  - 案: runLoop の順序を「toolCalls → schema の検査（弾いたものは結果を確定）→ breakerHold → needsApproval → 実行」に固定し、agentEngine.test.ts で順序を確かめる
- **すでに作ってあるが使われていない道具 listRuns / getRunEvidence（RUN_EVIDENCE_TOOLS）を、chat の「Element の実行を見る」入口として使う** — chat から run を始める道具が無いことは他のドメインの課題だが、走った run の証拠を読む道具はすでに catalog にある（deno で確認: listRuns, getRunEvidence）。chat の core にも索引の案内にも入っていないので、「さっきの実行どうなった？」に答えられていない
  - 案: panel の core に listRuns を足すか、署名つきの索引（tools-02）の見出しで「実行の結果は listRuns / getRunEvidence」と案内する。vitest で panel に両方があること
- **MCP connector の除外理由のうち、認証情報についての前提を確かめること** — 除外の結論（1 件ごとの承認と入力ハッシュを挟めない）は正しく、それだけで十分な理由になる。補足として、mcp_servers の authorization_token は「モデルに見せる」のではなく API に渡すもので、問題の本質は承認を挟めないことの方にある
  - 案: 除外の理由を「呼び出しが Anthropic 側で行われ、agent_actions の承認・verify の読み返し・補償の記録を挟めない」に絞って書く

## この群が対象外にしたもの

- Anthropic 定義の client 側 bash / text editor（bash_20250124、text_editor_20250728） — 実行先のファイルシステムとサンドボックスを自前で持つ必要がある（重いインフラ）。計算は Anthropic 側の code execution、Clayware のファイルの部分編集は tools-06 の editFile / editNote で足りる。
- computer use（computer_toolset_20260801） — デスクトップ環境が要る。任意の PC runner（pc_*）を必須にしてはいけない。
- MCP connector（mcp_servers + mcp_toolset、ベータ mcp-client-2025-11-20）で自前の連携クライアントを置き換える — 呼び出しがモデル呼び出しの中で Anthropic 側から行われるので、1 件ごとの承認（入力ハッシュ）、遮断器、verify の読み返し、補償の記録を挟めない。認証情報もリクエストに載せることになり、「AI に見せない認証情報」の規律に反する。integrationClient / integrationTools を使い続ける。
- 開いている画面に合わせて道具を先に読み込む（画面の文脈で tool_addition） — CLAUDE.md の実装ルール 10「Agent 画面の会話は、開いている画面に結び付けない」に反する。
- 道具の検索を正規表現版（tool_search_tool_regex_20251119）に替える — 本番の検索は道具名で引けている。失敗の原因は検索の質ではなく検索をしないことなので、効果が小さい。道具の name の値も同梱文書に無い。
- tool_choice で道具を強制する / disable_parallel_tool_use で直列にする — Claude Sonnet 5.5 は any / tool の強制が 400。直列化は速度を落とすだけで、順序の問題は tools-07 で解く。
- SDK の tool runner（betaTool / betaZodTool）で agentLoop を置き換える — 承認の休止、質問の休止、finish の検証、スライスの継続は agentLoop.ts が持っている。runner を入れると同じ役の輪が 2 つになる。
- Agent Skills（container.skills の pptx / xlsx / docx / pdf）と advisor tool、memory tool（/memories ディレクトリ） — 道具の層ではなく、スキル（ハーネス）・モデル・記憶のドメインで決める。記憶は memories テーブルと recall_memory / remember が既にあり、ファイル型の記憶は並行の仕組みになる。
- pc_*（ブラウザ）と vm_*（仮想マシン）を chat にも出す — 任意の資産で、本番の asset_calls は 0 件。共有する能力の表には入れず、Element run で「あるときだけ」のままにする。
- chat から Element の実行を始める道具、chat での ask_question の形 — 必要だが、サブエージェント（Element run）と質問チケットのドメインで設計する。tools-10 の表に欄だけ用意する。
