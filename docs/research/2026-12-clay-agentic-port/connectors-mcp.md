# コネクタと MCP（connectors-mcp）

[計画の概要](../2026-12-clay-agentic-port.md)に戻る。各項目は「レビューで直した設計」が正。元の設計は経緯と細部のために残す。

## 現状（設計時の調査）

- Clay 自前の MCP クライアントは initialize / tools/list / tools/call だけ。capabilities は空で、resources・prompts・elicitation・listChanged・サーバ発リクエストは扱わない。プロトコル版は 2025-06-18 固定で送り、セッションは束縛ごとに毎回 initialize する。
  - 根拠: supabase/functions/_shared/integrationClient.ts:275-347（rpc / initialize の capabilities: {} は :310、listTools :317-337、callTool :339-346、protocolVersion :278）。supabase/functions 配下に elicitation / resources/ / prompts/ / mcp_servers の実装は grep で 0 件（clayware-mcp サーバ側を除く）。
- tools/call の結果は text 以外の content（image・resource・resource_link）を JSON.stringify して 20,000 字で切る。画像は base64 文字列としてモデルに渡り、途中で切れる。structuredContent は content が空のときだけ使う。
  - 根拠: integrationClient.ts:339-346（map で c.type==="text" 以外は JSON.stringify(c)、truncate は :173-175、MAX_RESULT_CHARS :48）。一方で画像を tool_result に載せる仕組みは既にある: _shared/toolResultImages.ts:16-52、copilotTurn.ts:328 と run-agent/index.ts:2250 の execute 戻り値は images を受ける。
- MCP の tool annotations は readOnlyHint だけ読み、しかも vetted な 2 プリセット（GitHub・Linear の固定 endpoint）でしか信じない。destructiveHint / idempotentHint / openWorldHint / title は捨てている。Clay 自身の MCP サーバはこれらを全部出している。
  - 根拠: integrationClient.ts:238-241（VETTED_MCP）、:269-273（trustsReadOnlyHint）、:325-331（readOnly だけ取り込む）。出す側: clayware-mcp/tools.ts:53-67。criticalClass は名前のトークンからの導出のみで、manifest に明示フィールドが無い: connectorManifest.ts:651-661, 706-710。
- 本番の接続 8 行のうち last_test.ok=true は 1 行だけで、その 1 行も使えない。内訳: connected 1（GitHub MCP・OAuth。manifest が null なのでチャットでも run でも閉じられる）、oauth_required 1、oauth_expired 2（Gmail・Drive）、auth_failed 2（Gmail は 401、Drive はサインイン切れの拒否）、未テスト 2（うち 1 行は 12-03 作成の Gmail で secret 無し、1 行は無効の ai-drafted）。credential_uses は used 34 件がすべて 11-09 の週、以後は test_failed だけ（計 35 件）。
  - 根拠: 本番 SQL（integrations を kind/preset/last_test->>'code'/manifest の有無/secret_id の有無で集計、credential_uses を event×週で集計）。manifest 無しの MCP を閉じるコード: integrationTools.ts:704-709、run-agent/index.ts:1104-1108。
- OAuth サインインの完了（/finish）は last_test を connected と書くだけで、tools/list も manifest 作成もしない。接続テストは詳細ダイアログの手動ボタンからしか走らない。だから GitHub（MCP）はサインイン直後『接続済み』と表示されるのに道具が 1 つも出ない。
  - 根拠: integration-oauth/index.ts:467-472（last_test の書き込みのみ）。manifest を作るのは integration-test/index.ts:274-280 だけ。web 側の呼び出しは web/src/AIP/connectors/IntegrationDetailDialog.tsx:349 と data.ts:239-248 のみ。サインイン戻りは web/src/app/page.tsx:605-617 で Settings を開くだけ。
- secret の無い OAuth 行（last_test が null）は『接続済み』として扱われる。connectorNeeds は last_test が無い行を reauth と見なさず、チャットの組み立ても usable に載せる。呼んだ時点で初めてサインイン切れの拒否になる。
  - 根拠: _shared/connectorNeeds.ts:43-47（lastTestNeedsReauth は null で false）、:83-84。integrationTools.ts:624-628（lastCheckOf）、:716-751（oauthRowOpens を通れば offer）、拒否は :156。サーバ側のプリセット行は last_test 無しで生まれる: connectorPresets.ts:134-150。本番に該当 1 行（gmail、12-03 作成、secret 無し、code null）。
- 再接続の流れは途中で切れる。接続カードから始めても、プロバイダから戻ると Settings が開き、仕事が待っているチャットには戻らない。戻り先として覚えられるのは Settings のページ 2 種だけ。connection_asks は 13 件あるが、接続に至ったものは 0（expired 10、pending 2、dismissed 1）。
  - 根拠: web/src/AIP/connectors/oauthReturn.ts:55-57（RETURN_PAGES = harnesses, connectors）、web/src/app/page.tsx:611-616。カードの『続ける』は ConnectRequestCard.tsx:41-46 にあるがチャットに戻る導線が無い。本番 SQL: connection_asks を status/need_kind/entry で集計。
- 遅延読み込みのコネクタ道具は、索引に『名前: 説明の 1 文目』しか出ない。モデルは schema を読まずに引数名を推測して呼び、gmail_search を q ではなく query で呼んで『q が必要です』になった（7 件・7 会話）。拒否文は足りない名前だけを返し、受け付ける引数も、渡された未知の引数も言わない。
  - 根拠: integrationTools.ts:824-832（integrationIndexLines）、catalog.ts:241-244（summaryOf）、connectorManifest.ts:625-627（required 検査と文言）、gmailManifest.ts:46-57（q が必須）。本番 SQL: agent_run_steps の gmail_search エラーを分類（missing_required_arg 7、http_401 7、signed_out 3、http_403 1、成功 4）。
- チャットは毎メッセージ、生きている接続行から system（連携の節＋道具索引）と tools（連携の定義）を作り直す。接続が増える・切れる・lastCheckFailed が付くと、会話の途中でキャッシュ済みの system と tools が変わる。Element run は初回スライスで道具を凍結しているが、チャットにはそれが無い。
  - 根拠: run-agent/index.ts:6826（buildCopilotTurn を毎回呼ぶ）、copilotTurn.ts:254-256（toolset を毎回組む）、:279-286（integrationPromptSection と index を cache_control 付きの system に入れる）、integrationTools.ts:813（lastCheckFailed の文言が system に入る）。run 側の凍結: run-agent/index.ts:278, 1328-1330。ドキュメント: preserved-thinking-migration/causes.md:39-41（tool_set_changed / system_and_tools_changed『a connector landing on request 2』）。
- チャットの連携呼び出しは integration_call_log に残らない（本番 0 行）。ブレーカー・quota・自律の実績はこの表を読むので、チャットで何回呼んでも実績にならない。さらにチャットは連携の読み取りも step の type を write と記録する。接続の使い方（integrations.guide）は run の文脈には入るがチャットでは select するだけで使わない。
  - 根拠: recordIntegrationCall の呼び出しは run-agent/index.ts:1782 の 1 か所だけ（定義は _shared/breakers.ts:229）。step の種別: run-agent/index.ts:6871 と copilotTurn.ts:326（kindOf は連携なら常に write）。本番: get_file_contents・gmail_read など読み取り 40 件超が type=write。guide: run-agent/context.ts:112 で使用、integrationTools.ts:667-669 は select のみ。
- コネクタ一覧（公開 MCP Registry）は Settings の Discover と起草の照合でしか使われず、Clay 自身は検索できない。起草が Registry に当たると『Registry 経由の接続を使ってください』という文で閉じるだけで、接続行もカードも作らない。Registry から取れる認証は none / bearer / header だけで、OAuth の MCP サーバは接続できない。
  - 根拠: connector-directory/index.ts:1-52、_shared/connectorDirectory.ts:47-71（auth の判定）、run-agent/index.ts:5130-5150（registryHitFor）、:5184-5185（rerouted の文）。本番: integration_drafts 8 件中 rerouted 7、有効化 0。web は Registry の項目からダイアログを開ける: web/src/AIP/connectors/ConnectDialogHost.tsx:30。
- MCP サーバ向けの OAuth は半分ある。接続ごとの OAuth 設定（authorize_url・token_url・client_id、PKCE、Vault の client secret）と共通のサインイン経路はあるが、MCP の認可メタデータの発見（401 の WWW-Authenticate → protected resource metadata → authorization server metadata → 動的クライアント登録）が無い。Clay 自身の MCP サーバはその発見に必要なものを全部返している。本番で oauth_config を持つ行は 0。
  - 根拠: _shared/customOAuth.ts:1-16（『後の発見が自動で埋める』とコメントにあるが実装無し）、integrationClient.ts:299（401 は WWW-Authenticate を読まずに例外）、サーバ側: clayware-mcp/oauth.ts:5-12, 52-56、clayware-mcp/index.ts:52-56。本番 SQL: oauth_config is not null が 0/8。
- clayware-mcp は tools・resources（clayware://element|object|strategy|note|file）・prompts（work-on-element / review-object / my-work）を実装済み。外部呼び出し 314 件はすべて mode='measure' の run（154 本、テストケース 3 件、開始者 1 人、11-29〜12-01、平均 88 秒、83 本は呼び出し 0）で、テストケースの測定であって実務の委任ではない。多い順に createElement 93、updateElement 43、createObject 40、deleteElement 32、logProgress 22、getCaseEvidence 13、deleteObject 13、bulkUpdateElements 8。claimElement は 5、reportOutcome は 2。
  - 根拠: clayware-mcp/protocol.ts:118-179、resources.ts:9-23、prompts.ts:19-62、tools.ts:89-125（測定の記録）、_shared/runMeasurement.ts:1-23。本番 SQL: agent_runs（mode='measure'）と run_events（kind='tool_call'）の集計。
- 外部ランナーへの受け渡しは、製品側に入口（Worker の runner='claude-code'、『Claude Code に渡す』、dispatch ラベル）があるが、拾う側は開発用の dispatcher だけで、dev Space とこのリポジトリに限られる。MCP 側には外のエージェントが人に質問する道具（question ticket）や成果物を run の記録として残す道具が無い。
  - 根拠: web/src/Function/team/agentModel.ts:16-17, 73、web/src/ActivitySpace/execution/chain/ChainCard.tsx:118、web/src/Function/team/claudeCodeHandoff.ts:7-12、.claude/ops/dispatch.mjs:1-50（dev Space 限定の記述は :14-16）。外部に出している書き込み道具: _shared/externalTools.ts:60-98（claimElement / logProgress / reportOutcome はあるが ask_question・save_artifact 相当は無い）。
- Anthropic がホストする MCP connector は、Anthropic 側で MCP サーバに接続して道具を実行する。Messages API の mcp_toolset に書かれている設定は enabled の切り替えだけで、実行前に人へ回す permission_policy（always_ask）は Managed Agents 側の機能として書かれている。道具一覧を固定しないと Sonnet 5.5 でも thinking ブロックが無効になる。
  - 根拠: claude-api/shared/tool-use-concepts.md:349-372（mcp_servers / mcp_toolset / beta mcp-client-2025-11-20 / default_config・configs）、managed-agents-tools.md:56-69（permission_policy は Managed Agents の toolset 設定）、preserved-thinking-migration/causes.md:61 と model-migration.md:2446（一覧の固定は beta mcp-client-2026-09-15）。Messages API の mcp_toolset に承認の継ぎ目があるかは同梱ドキュメントに記載が無い（要確認）。

## 作ったのに使われていないもの

- **OAuth サインイン後の MCP 接続（GitHub）** — manifest は接続テストでしか作られず、テストは詳細ダイアログの手動ボタンだけ（IntegrationDetailDialog.tsx:349）。サインイン直後に『接続済み』と出るので、人はテストを押す理由が無い。
  - 根拠: integration-oauth/index.ts:467-472 は last_test だけ書く。本番に『connected・secret あり・manifest null』の GitHub 行が 1 行あり、integrationTools.ts:704-709 と run-agent/index.ts:1104-1108 で閉じられる。
  - 直し方: CM-02: /finish の中で接続テストと同じ処理（tools/list → manifestFromTools → 計画の保存）を走らせる。
- **接続の頼み（connection_asks）と接続カード** — サインインは全画面遷移で、戻り先が Settings 固定（page.tsx:611-616、oauthReturn.ts:57）。チャットの『続ける』まで戻る導線が無い。オーナー以外は接続できない（ConnectRequestCard.tsx:114）。
  - 根拠: 本番 13 件、接続に至ったもの 0（expired 10 / pending 2 / dismissed 1）。connectionAsks.ts:9-35、ConnectRequestCard.tsx:41-46。
  - 直し方: CM-03: 始めた画面（Agent 画面の会話）へ戻す。戻ったらカードが接続済みを示し『続ける』を出す。
- **コネクタの起草（integration_drafts・drafter）** — 既存の経路（プリセット・Registry・接続済み）に当たると文章で閉じるだけで、次の一手（行の作成、カード）が出ない。
  - 根拠: 本番 8 件中 7 件が rerouted、有効化 0。run-agent/index.ts:5176-5187。
  - 直し方: CM-09: Registry に当たったら、その項目から接続カードを出す（行はオーナーがダイアログで作る）。
- **コネクタ一覧（公開 MCP Registry の検索）** — 人が Settings › Discover を開いたときしか使えない。Clay は『何がつなげるか』を知らないので、プリセット名しか提案できない。
  - 根拠: connector-directory/index.ts、web/src/hooks/customizeData.ts:51-64、web/src/AIP/harness/RegistrySection.tsx。Clay の道具には無い（connectionTools.ts:66-110 は listConnections / proposeConnection / listConnectionDrafts / startConnectionDraft のみ）。
  - 直し方: CM-09: searchConnectorDirectory を読み取りの道具として足し、propose_connection が Registry の id を受けられるようにする。
- **接続ごとの OAuth 設定（integrations.oauth_config、customOAuth.ts）** — authorize_url・token_url・client_id を人が調べて手入力する必要がある。MCP サーバが自分で告げる認可メタデータを読む実装が無い。
  - 根拠: 本番 0/8 行。customOAuth.ts:1-16、integration-oauth/index.ts:9-12。
  - 直し方: CM-10: MCP の認可メタデータの発見と動的クライアント登録で oauth_config を自動で埋める。
- **ブレーカー・quota・自律の実績（integration_call_log、autonomy grants）** — 記録が Element run の実行経路にしか無く、Element run は本番でモデルを呼んだものがほぼ無い。実際に連携を呼んでいるのはチャット。
  - 根拠: integration_call_log は本番 0 行。書き手は run-agent/index.ts:1782 のみ。チャットの連携呼び出しは 70 件超あるのに記録されない。
  - 直し方: CM-05: チャットの実行経路（copilotTurn.ts の execute）でも recordIntegrationCall を呼ぶ。
- **接続の使い方メモ（integrations.guide）** — チャット用の組み立てを足したとき、guide を節に入れる行が書かれなかった。
  - 根拠: run の文脈には入る（run-agent/context.ts:112）。チャットは select するだけ（integrationTools.ts:667-669）で、integrationPromptSection（:808-820）に出ない。
  - 直し方: CM-05: チャットの連携の節に guide の先頭 500 字を入れる（CM-04 の凍結枠の中）。
- **tool_result の画像（toolResultImages.ts）** — MCP クライアントの callTool が text しか返さない型のまま。
  - 根拠: readFile の画像は tool_result に画像ブロックで渡る（toolResultImages.ts:40-52）。MCP の image content は JSON 文字列にされる（integrationClient.ts:341-345）。
  - 直し方: CM-07: callTool が images を返し、executeIntegrationTool → 両ドライバの execute へ通す。
- **外部ランナーへの受け渡し（runner='claude-code'、dispatch ラベル、claimElement の lease）** — 拾う側が開発用スクリプトしか無い。一般の Space でラベルを付けても何も起きない。外のエージェントが人に聞く手段も無い。
  - 根拠: AgentModelDialog.tsx:62-69、ChainCard.tsx:118、.claude/ops/dispatch.mjs:14-16（dev Space 限定）。本番の claimElement は測定 run の 5 件だけ。
  - 直し方: CM-15: clayware-mcp に受け渡しの一覧・質問・成果物の道具を足し、拾うのは利用者自身の Claude Code / claude.ai に任せる（任意の経路。必須にしない）。
- **接続テストの権限と文言の食い違い（last_test の上書き）** — 同じ記録を 2 つの経路が別の規則で書いている。ダイアログは auth_failed を『認証情報を直す』と読むので、サインインし直せば済む行が違う案内になる。
  - 根拠: チャットは oauth_expired などを auth_failed で潰さない（copilotTurn.ts:352-358）。run 側の 3 か所は無条件で auth_failed に上書きする（run-agent/index.ts:1229, 1276, 1855）。
  - 直し方: CM-03: 上書きの条件を 1 つの関数にまとめ、run 側もそれを通す。

## 項目

<a id="cm-01"></a>
### CM-01

- **Claude の機能**: 遅延読み込みの道具を正しい引数で呼ばせる（tool search の索引、引数の誤りへの有用なエラー）
- **波**: — ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 済（#1217 の共通の検査で代替）。連携の索引に署名、MCP のスキーマは必須と宣言済みの名前だけ検査。

#### レビューで直した設計

(1) 純関数 argumentRefusal(schema, input) を _shared/connectorManifest.ts に置く: required の不足と、additionalProperties===false のときの未知の名前を返す。(2) integrationTools.ts の executeIntegrationTool の冒頭（bind() より前）で、HTTP コマンドには commandSchema(c)、MCP には remote.inputSchema を渡して呼ぶ。拒否文は『q が必要です。query は受け付けません。この道具の引数: {schema JSON 2,000 字まで}』。(3) 索引の各行に signatureOf（必須に *、6 個まで）を足すのは残す（キャッシュ済み system が大きくなるのは許容）。(4) strict: true と使用例は要確認のまま採らない。検証: web/tests/connectorManifest.test.ts に query→q と MCP schema の場合を足す。deno check supabase/functions/run-agent/index.ts。本番: 連携道具の error step で『が必要です』を含むもの、および同じ会話でその次の呼び出しが成功した割合を見る。

#### レビューの指摘

- 前提は正しい: integrationIndexLines は『名前: summaryOf(説明)』だけ（_shared/integrationTools.ts:824-832, catalog.ts:241-244）。requestFor は足りない名前だけ返す（connectorManifest.ts:621）。commandSchema は additionalProperties:false（:615-617）
- MCP の道具には実行前の引数検査が一つも無い（planManifestTools は remote.inputSchema をそのまま渡すだけ: integrationTools.ts:534-564）。argumentRefusal を MCP にも掛けるなら、inputSchema の required と additionalProperties を読む小さな検査器が要る。設計の『additionalProperties を許すなら未知の引数では断らない』は正しい
- needsApproval の中で refusal を判定する案だが、P-32 で PERMISSION_ZERO=true（_shared/approvalPolicy.ts:99）なので、今は承認カード自体が出ない。検査は execute の冒頭（Vault を読む前、lazyBinding の前）に置けば十分で、needsApproval を触る必要は無い
- docs は『実行前に schema で検証し、失敗は is_error の tool_result で返して再試行させる』を勧めている（shared/tool-use-concepts.md:71-80）。エラー文に受け付ける引数の一覧だけでなく、その道具の input_schema 全体（JSON、2,000 字まで）を入れると、tool search を通らずに呼んだ場合でも 1 回で直る。索引に引数を足すだけより確実
- run-agent/index.ts は main で分割された（5e6697e2。run-agent/clay/execute.ts と clay/drivers/chat.ts）。files に挙げたパスのうち run-agent 側は古い
- 検証の『が必要です』を含む error step の数え方は妥当。ただし本番 SQL の数字はこのレビューでは確かめられなかった（Supabase MCP が未認可）

#### 元の設計

連携の道具索引の各行に引数の形を足す。例: `- gmail_cd47__gmail_search(q*, maxResults): …`（* は必須、最大 6 個、80 字）。索引の見出しに『括弧の中が引数名。無い名前を推測しない。型は道具の検索で読み込む』と 1 行。実行前に純関数 argumentRefusal(schema, input) で必須の不足と未知の引数名を調べ、承認カードを出す前・Vault を読む前に断る。文言は『q が必要です。受け付ける引数: q*, maxResults。query は受け付けません』。HTTP コマンド（commandSchema）と MCP の道具（remote.inputSchema）の両方に同じ関数を使う。

- **流用する資産**: integrationIndexLines（integrationTools.ts:824-832）、commandSchema / requestFor（connectorManifest.ts:615-627）、catalog.ts の summaryOf。カタログ道具の索引も同じ signatureOf を使える（別ドメインと共有）。
- **変えるファイル**: `supabase/functions/_shared/toolLoading.ts（signatureOf を追加）`, `supabase/functions/_shared/integrationTools.ts（integrationIndexLines、executeIntegrationTool の冒頭）`, `supabase/functions/_shared/connectorManifest.ts（argumentRefusal、requestFor の文言）`, `supabase/functions/_shared/copilotTurn.ts（needsApproval の前に引数検査）`, `web/tests/copilotIntegrations.test.ts`, `web/tests/connectorManifest.test.ts`
- **migration**: なし
- **API**: 変更なし（既存の defer_loading: true と tool_search_tool_bm25_20251119 のまま）。道具定義に使用例を付ける機能（tool-use-concepts.md:376-382）と strict: true は、パラメータ名と defer_loading との併用可否が同梱ドキュメントに無いので要確認。採るなら manifest の HTTP コマンドだけ。
- **リスク**: 索引の文字列が変わるので、進行中の会話では system が変わる（今も毎回作り直しているので悪化はしない。CM-04 の後は新しい会話から効く）。MCP サーバの schema が additionalProperties を許す場合は未知の引数で断らず、必須の不足だけ断る。
- **検証**: web/tests で signatureOf と argumentRefusal の単体テスト（query→q の例を含む）。deno check supabase/functions/run-agent/index.ts。本番: agent_run_steps で type='error' かつ detail に『が必要です』を含む連携道具の行が、リリース後の会話で 0 に近づくこと。出た場合も同じ会話の次の呼び出しが成功していること。

<a id="cm-02"></a>
### CM-02

- **Claude の機能**: MCP サーバへのサインイン直後に道具が使える（Claude のコネクタは認可が済むと道具一覧が出る）
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

/finish で token を保存して last_test を書いたあと、同じリクエストの中で integration-test を fetch で呼ぶ（呼び出し元の JWT を転送し、20 秒で打ち切る。失敗しても /finish は ok を返す）。これで manifest・plan・pending capability の照合が既存のコードで走る。後で必要になれば testAndRecord を _shared に切り出す。web では、finishIntegrationOAuth の後に integrations の query を無効化する。P-32 の食い違い（メンバーは行を作れるがサインインできない）は、どちらに揃えるかを人が決める事項として別に挙げる。検証: deno check supabase/functions/integration-oauth/index.ts。本番では、サインイン後に kind='mcp' で manifest が null かつ last_test.ok の行が 0 であること、integration_tool_plans の行が増えること。

#### レビューの指摘

- /finish は last_test={ok:true, code:'connected'} だけを書く（integration-oauth/index.ts:467-472）。manifest を書くのは integration-test だけ（integration-test/index.ts:274-280）。ここまでは正しい
- 誤り: 『サインイン直後は接続済みと表示されるので、人がテストを押す理由が無い』は Settings については違う。web の integrationStatus は、manifest が無い MCP 行で test が通ったもの（toolsUndeclared）を action-needed にし、『Test the connection again to make its tools usable』と出している（web/src/AIP/connectors/catalog.ts:694-713, 732。表示は ConnectedRow.tsx:45、connectorsAttention.ts:99）。『接続済み』と誤って出るのは、チャットの接続カード（installFlow.ts:57-80 の missingConnectors）とサーバ側の connectorNeeds だけ
- integration-test を _shared に移すより安い道がある。main に入った P-05 の再テスト（_shared/connectionRetest.ts、automations/index.ts の tick）は、integration-test を利用者の JWT で fetch して呼んでいる。/finish も呼び出し元の JWT を持っているので、同じ形で integration-test を呼べば移植は要らない。ただし Edge Function を 2 段呼ぶので時間はかかる
- integration-test はオーナーだけが使える（integration-test/index.ts:~264 の role!=='owner'）。/finish も stillOwned でオーナーを確かめている（integration-oauth:460）ので矛盾はしない。しかし P-32 で proposeConnection はメンバーでも OAuth 行を作り signInUrl を返すようになった（connectionTools.ts の e05ebb68 差分）。一方 /start と /finish はオーナーに限ったまま（integration-oauth/index.ts:162, 173）。メンバーが作った行はサインインできずに残る
- テストが失敗しても token の保存は成功として返す、という方針は正しい

#### 元の設計

integration-test の本体（runTest / runOAuthTest、manifestFromTools、計画の保存、能力待ちの通知）を _shared/connectionTest.ts の testAndRecord(admin, row, actorUserId) に移す。integration-oauth の /finish は token を保存した直後にこれを呼び、last_test と manifest を同じ処理で書く（今の『connected だけ書く』を置き換える）。/finish の応答に last_test を載せ、web は戻った時点で integrations の query を無効化する。API プロファイル（Google・Microsoft）は account check、MCP プロファイル（GitHub）と接続独自の OAuth は tools/list まで行く。

- **流用する資産**: integration-test/index.ts:116-222, 274-337 の処理そのもの。manifestFromTools（connectorManifest.ts:757-799）、saveToolPlan、matchPendingCapabilities。
- **変えるファイル**: `supabase/functions/_shared/connectionTest.ts（新規。integration-test から移す）`, `supabase/functions/integration-test/index.ts`, `supabase/functions/integration-oauth/index.ts（:467-472）`, `web/src/AIP/connectors/data.ts（finishIntegrationOAuth の後に refresh）`, `web/tests/integrationOAuth.test.ts`
- **migration**: なし。本番の『connected・manifest null』の 1 行は、接続テストを 1 回押すか CM-06 の巡回で直る。
- **API**: なし（Messages API に触らない）
- **リスク**: /finish が tools/list の分（最大 30 秒 ×2 回）だけ遅くなる。テストが失敗しても token の保存は成功として返し、last_test に失敗を書く。integration-oauth は verify_jwt=false なので、テストは /finish の JWT 検査とオーナー検査（stillOwned）の後にだけ走らせる。
- **検証**: connectionTest.ts の純粋部分（結果コードの判定）を web/tests で。deno check supabase/functions/integration-oauth/index.ts と integration-test/index.ts。本番: select count(*) from integrations where kind='mcp' and manifest is null and (last_test->>'ok')='true' が 0。サインイン後に integration_tool_plans に行が増えること。

<a id="cm-03"></a>
### CM-03

- **Claude の機能**: コネクタの状態を正直に示し、再接続したら元の会話に戻る（Claude の『Connect』→ 認可 → 同じ会話で続行）
- **波**: 第 2 波 ／ **優先**: P0 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: CM-02

#### レビューで直した設計

(1) connectorNeeds の ConnectorRowLike に secret_id を足す。auth_type==='oauth' && secret_id===null を reauth と読む（web の signInUnfinished と同じ規則にする）。integrationTools.lastCheckOf にも同じ条件を入れ、lastCheckFailed='oauth_required' とする。migration は作らない。(2) oauthReturn に {view:'ai', sessionId} を保存する口を足し、page.tsx の戻りで ai を分ける。(3) 純関数 failedTestPatch を connectorNeeds.ts に置き、clay/execute.ts の 4 か所と copilotTurn.ts:352-358 から呼ぶ（Supabase の .or 条件と同じ意味を純関数として持つ）。検証: web/tests/connectorNeeds.test.ts で『secret 無しの OAuth 行は reauth』を確かめる。npx tsc --noEmit。本番では、connection_asks のうち、後で同じ名前の行の last_test.ok が true になった件数。

#### レビューの指摘

- (1) は正しい: lastTestNeedsReauth は null を false と読む（connectorNeeds.ts:43-47）。web の双子も同じ（web/src/AIP/harness/installFlow.ts:38-42）
- もっと単純な形がある。web には既に signInUnfinished（auth_type='oauth' かつ secret_id IS NULL。web/src/AIP/connectors/catalog.ts:714-720）がある。サーバの connectorNeeds とチャットの lastCheckOf が同じ条件を読めば、プリセット行の last_test を書き換える必要も、データ補正の migration も要らない。/revoke で token が消えた行もこれで拾える。どちらも select に secret_id を足すだけ
- (3) の行番号は main ではもう古い。auth_failed の無条件上書きは今 run-agent/clay/execute.ts:432, 479, 1058, 1420 の 4 か所。設計の 3 か所は run-agent/index.ts の旧行番号
- オーナーへの案内の前提が崩れている: P-32 でメンバーも行を作れるようになったが、カードのボタンはオーナーにしか出ない（ConnectRequestCard.tsx:114-128）。/start もオーナーに限る
- 戻り先: oauthReturn.ts:55-57 の RETURN_PAGES を広げる案は妥当。ただし page.tsx:611-616 は常に setActiveView('settings') にしている。会話へ戻すには、そこを分けたうえで Agent 画面の session を開く API が要る（要確認）

#### 元の設計

(1) OAuth のプリセット行は last_test={ok:false, code:'oauth_required'} を持って生まれる（サーバの buildConnectorPresetRow と web の行ビルダーの両方）。既存の lastTestNeedsReauth がそのまま reauth と読むので、select も判定も変えない。(2) サインインを始めた場所を覚える。接続カードが Agent 画面の会話から始めたときは {view:'ai', sessionId} を sessionStorage に置き、戻ったら /finish の後にその会話を開く。カードは生きた接続から『接続済み』を読み、『続ける』を出す（既存の onContinue）。(3) last_test を失敗で書く条件を純関数 failedTestPatch(current, code) にまとめ、oauth_expired / oauth_required / oauth_scope_missing を auth_failed で潰さない規則を run 側 3 か所にも適用する。

- **流用する資産**: connectorNeeds（connectorNeeds.ts:43-87）、ConnectRequestCard の onContinue（:41-46）、oauthReturn.ts の戻り先の仕組み（:55-70）、copilotTurn.ts:352-358 の上書き規則。オーナー以外への案内は connection_asks の通知（connectionAsks.ts:213-258）が既にある。
- **変えるファイル**: `supabase/functions/_shared/connectorPresets.ts（ConnectorInsertRow に last_test）`, `web/src/AIP/connectors/catalog.ts（行ビルダーの双子）`, `web/src/AIP/connectors/oauthReturn.ts（戻り先に会話を足す）`, `web/src/app/page.tsx（:605-617）`, `web/src/AIP/connectors/ConnectRequestCard.tsx`, `supabase/functions/_shared/connectorNeeds.ts（failedTestPatch）`, `supabase/functions/run-agent/index.ts（:1229, :1276, :1855）`, `supabase/functions/_shared/copilotTurn.ts（:352-358 を同じ関数に）`, `web/tests/connectorNeeds.test.ts`
- **migration**: あり（データの補正のみ）。to_regclass('public.integrations') ガード付きで、auth_type='oauth' かつ secret_id is null かつ last_test is null の行に oauth_required を入れる。スキーマ変更なし。
- **API**: なし
- **リスク**: 戻り先を sessionStorage に置くので、別タブで戻ると従来どおり Settings が開く（害は無い）。会話に戻しても自動では再開しない（『続ける』は人の操作のまま。古い頼みで勝手に動かさないという今の方針を保つ）。
- **検証**: connectorNeeds.test.ts に『secret 無しの OAuth 行は reauth』を追加。oauthReturn の戻り先の読み書きを単体テスト。npx tsc --noEmit。本番: select count(*) from integrations where auth_type='oauth' and secret_id is null and last_test is null が 0。connection_asks のうち、後で同じ integration の last_test.ok が true になった件数が 0 から増えること。

<a id="cm-04"></a>
### CM-04

- **Claude の機能**: 会話の途中でコネクタが増減しても履歴を書き換えない（MCP の tools list_changed、Claude Code の『後から接続した MCP サーバ』の扱い）
- **波**: 第 2 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: CM-01

#### レビューで直した設計

チャットの初回ターンで turn.toolParams と system[0] を transcript.tools / transcript.frozenSystem（既存の Transcript 型に 1 フィールド足す）に保存し、以後は再生する。実行は生きた toolset を名前で引く。増えた連携道具は defer_loading:true で末尾に追記する。知らせは user 発言に text ブロックで入れる（beta の tool_addition は、chat.ts:532 の messages.stream を beta に移す作業と一緒にして要確認とする）。lastCheckFailed の文言は system[0] から外し、system[1]（毎ターン変わる文脈）に移す。観測のため、chat.ts:439 の usage_delta に cache_read と cache_creation を別の項目として足す（migration なし。payload は jsonb）。優先度は P1 のままでよいが、system[1] を messages へ移す別ドメインの port に依存すると書く。検証: buildCopilotTurn の純粋部分で『2 ターン目に行が増えても system[0] と tools の先頭が一致する』ことをテストする。本番では、上の usage_delta.cache_read の推移を見る。

#### レビューの指摘

- 前提は正しい: チャットは毎メッセージ buildCopilotTurn を呼ぶ（run-agent/clay/drivers/chat.ts:184）。連携の節と索引は cache_control 付きの system に入る（copilotTurn.ts:279-286）。チャットの transcript は tools を保存していない（chat.ts:265-268）。run は transcript.tools を再生している（clay/execute.ts:695）
- docs との照合: 参照されていない defer_loading の道具を末尾に足すのは比較の対象外（preserved-thinking-migration.md:88, 197-199。causes.md:39）。『足した道具は tool_addition で知らせる』が推奨の形。inline-tools-2026-09-15 なら定義ごと差し替えられる（tool-use-concepts.md:300-330）
- system の第 2 ブロックは毎ターン変わる（copilotTurn.ts:286: 文脈・口調・記憶）。このため、ここだけを凍結しても preserved thinking の利点は 0 で、キャッシュも tools と system 第 1 ブロックまでしか効かない。設計は認めているが、優先度と検証がこれに見合っていない
- 検証の誤り: run_events kind='usage' の payload は input に cache_read と cache_creation を足し込んだ 1 つの数しか持たず、cache_read_input_tokens を別に残していない（chat.ts:431, 439）。設計の観測方法では確かめられない
- 変化の知らせを user 発言の先頭に text として入れる案は、追記だけなので規則に合う。ただし UI が user メッセージの本文を描くなら、本人の言葉と混ざらないように step 側で分ける必要がある
- 既存の Transcript.tools（run-agent/index.ts:282）をそのまま使えば、新しい形を作らずに済む

#### 元の設計

チャットの会話ごとに『連携の枠』を初回ターンで凍結し、会話の記録（agent_runs.transcript の状態）に保存する: 連携の道具定義の配列、連携の節の文、道具索引の文。以後のターンは保存した枠を system と tools にそのまま送る。実行と承認は今どおり生きた toolset を名前で引く（行が消えた道具は『今は使えません』のエラーを返す。run の規則と同じ）。変化は純関数 diffConnectionFrame(frozen, live) で求め、(a) 増えた道具は tools の末尾に defer_loading: true で足して枠にも追記、(b) 知らせは新しいユーザー発言の content の先頭に text ブロックで『［接続の変化］GitHub がつながりました。道具: …(引数)』『Gmail のサインインが切れました』と入れる。lastCheckFailed の文言は system から外し、この知らせに移す。

- **流用する資産**: Element run の凍結（run-agent/index.ts:278 の SavedState.tools、:1328-1330）、toolParamsFor（toolLoading.ts:37-46）、integrationPromptSection / integrationIndexLines の文面。
- **変えるファイル**: `supabase/functions/_shared/copilotTurn.ts（:254-286。凍結した枠を引数で受ける）`, `supabase/functions/_shared/integrationTools.ts（diffConnectionFrame、connectionDeltaText。:813 の文言を移す）`, `supabase/functions/run-agent/index.ts（チャットドライバ :6826 付近で枠の保存と再生）`, `web/tests/copilotIntegrations.test.ts`, `web/tests/integrationPlanAssembly.test.ts`
- **migration**: なし（transcript の jsonb に入れる）
- **API**: 後から足す道具は tools の末尾に defer_loading: true（未参照の遅延道具の追記は比較対象の外: preserved-thinking-migration.md:197）。任意で beta mid-conversation-tool-changes-2026-07-01 を使い、追記した {role:'system', content:[{type:'tool_addition', tool:{type:'tool_reference', name}}]} で明示できる（Sonnet 5.5 は対象: tool-use-concepts.md:284）。ただし今の client.messages.stream を beta 呼び出しに変える必要があり、既存の streaming・container との併用は要確認。まずは text ブロックの知らせだけで始める（tool search は遅延道具を見つけられる）。
- **リスク**: system の第 2 ブロック（毎ターン変わる文脈）は別ドメインの課題で、これだけでは system 全体は固定にならない。枠が古くなる（道具の説明が変わっても会話中は旧文面）。manifest の許可が変わった場合は実行時の decide が効くので安全側。transcript が道具定義の分だけ大きくなる（GitHub 46 コマンドで数十 KB）。
- **検証**: diffConnectionFrame の単体テスト（追加・削除・状態変化・変化なし）。『2 回目のターンで接続行が増えても、system のバイト列と tools の先頭 N 件が 1 回目と一致する』ことを buildCopilotTurn の純粋部分でテスト。deno check。本番: 接続が変わった会話で、次のターンの usage の cache_read_input_tokens が落ちないこと（run_events kind='usage'）。

<a id="cm-05"></a>
### CM-05

- **Claude の機能**: 道具の実行をどの入口でも同じ記録に残す（Claude の hooks / 監査ログ相当。権限と実績が入口で変わらない）
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

(1) copilotTurn.ts の execute で recordIntegrationCall を呼ぶ。failure_class は classifyCallFailure を共有して求める。target_key は targetKeyOf。(2) 同じ seam に breakerHold を足す: needsApproval の前に loadBreakerCounts と evaluateBreakers を評価し、当たったら承認待ちとして休ませる。今の P-32 でもブレーカーは verdict の外にあるので効く。(3) step の種別は integrationCallIsRead で action と write に分ける。(4) guide は system[1] 側に入れる（CM-04 の凍結を壊さないように）。検証: 種別と breaker の判定を純関数で単体テストする。本番では、integration_call_log を agent_runs.mode='copilot' と結んだ件数が増えること、breaker_trips にチャット由来の行が出得ること。

#### レビューの指摘

- recordIntegrationCall の書き手は run だけ（今は run-agent/clay/execute.ts:985）。チャットの step の種別は kindOf が連携なら常に write を返すので write になる（copilotTurn.ts:326、chat.ts:229）。guide はチャットで select されるだけで使われない（integrationTools.ts:667-669。run は context.ts:112）。ここまでは正しい
- 誤り: 『自律の実績はこの表を読む』。autonomy の評価は run_outcomes を読む（_shared/autonomy.ts:594）。integration_call_log を読むのはブレーカー（breakers.ts:261-290）、失敗分類（failurePolicy.ts:377）、補償の報告（compensation.ts:375）
- 誤り: 『ブレーカーがチャットの呼び出しも数えるので、チャットで保留が出る』。チャットにはブレーカーの関門がそもそも無い（breakerHold は clay/execute.ts:2768-2790 だけ。chat.ts と copilotTurn.ts には breaker の参照が無い）。記録を足して起きるのは、run 側の Space 全体の同一宛先カウントと、初めての宛先の判定（priorSuccessfulWritesToTarget）がチャットの書き込みを数え始めることだけ。チャットで承認された書き込みが、run で初めての宛先への同意として扱われることになる。これは意味の変更で、決めておく必要がある
- P-32 で承認がすべて allow になった今、run に残る機械的な止め具はブレーカーだけ。実際の連携トラフィックはほぼチャットにあるのに、そのチャットには止め具が無い。記録だけを足しても安全にはならない
- failure_class はチャットに classifyCallFailure が無いので null になる。run と同じ関数を通すべき
- kindOf は変えずに step の種別だけ変える、という方針は正しい（kindOf=write は承認の経路に乗せるためのもの）

#### 元の設計

チャットの execute（copilotTurn.ts）で、連携の呼び出しのたびに recordIntegrationCall を呼ぶ（run と同じ列: run_id は会話の run、command_name、is_write、ok、target_key、failure_class）。target_key と failure_class の求め方は run の実行経路（index.ts:1782 付近）の関数を _shared に出して共有する。step の種別は integrationCallIsRead で決め、読み取りは action、書き込みだけ write にする（CopilotTurn に isReadCall を足す）。連携の節に guide の先頭 500 字を『使い方』として入れる。

- **流用する資産**: recordIntegrationCall（_shared/breakers.ts:229-250）、integrationCallIsRead（integrationTools.ts:280-284）、context.ts:112 の guide の書式。
- **変えるファイル**: `supabase/functions/_shared/copilotTurn.ts（:326-375）`, `supabase/functions/run-agent/index.ts（:1782 付近の target_key 計算を共有化、:6871 の種別）`, `supabase/functions/_shared/integrationTools.ts（integrationPromptSection に guide）`, `web/tests/copilotIntegrations.test.ts`
- **migration**: なし
- **API**: なし
- **リスク**: ブレーカーがチャットの呼び出しも数えるようになるので、同じ宛先への書き込みが多い会話で保留が出る（設計どおりだが、初めて起きる）。記録の失敗で呼び出しを失敗させない（既存の best effort のまま）。
- **検証**: step 種別の純関数を単体テスト。deno check。本番: select count(*) from integration_call_log l join agent_runs r on r.id=l.run_id where r.mode='copilot' が増えること。新しい agent_run_steps で、読み取りコマンド（effect='read'）が type='write' になっていないこと。

<a id="cm-06"></a>
### CM-06

- **Claude の機能**: コネクタの健全性を先に知らせる（Claude の『Reconnect』表示。仕事が失敗する前に切れを知る）
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: CM-02, CM-03

#### レビューで直した設計

connectionRetest.dueRetests の除外を緩め、secret のある OAuth 行も対象に入れる（行に secret_id を select する）。間隔は OAuth 行だけ 1 日にする。integration-test の runOAuthTest は refresh まで通るので、失効は既存の経路で oauth_expired として書かれる。新たに切れた行については、runConnectionRetests の後で connection_asks に need_kind='reauth' を 1 件立てる。これには entry の CHECK に 'system' を足す migration が要る（to_regclass ガード付き）。CM-02 の後なら、manifest の無い MCP 行もこの再テストで埋まる。検証: web/tests に dueRetests の OAuth の場合を足す（connectionRetest.ts は純関数を持つ）。deno check supabase/functions/automations/index.ts。本番では tick の戻り値 retestsStarted と、credential_uses の test_failed を見る。

#### レビューの指摘

- 重複: main に P-05 の接続の再テストが入った（_shared/connectionRetest.ts、automations/index.ts の tick から runConnectionRetests を呼ぶ。migration は 20270225090000_connection_retest.sql）。対象を選ぶ dueRetests、二重に実行しないための claim、オーナーの session での integration-test の呼び出し、Space ごとの間隔（既定 7 日）まで揃っている。ただし OAuth 行は『この段では除外』（connectionRetest.ts:42 の auth_type==='oauth' で continue）
- 新しい connectionHealth.ts と sweepConnections を作るのは、CLAUDE.md の『並行物を作らず再利用する』に反する
- connection_asks.entry の CHECK は ('external','panel','conversation')（20270202090000_connection_asks.sql:70）。'system' を足すには制約を変える migration が要る、と確定した
- Google の refresh token が 7 日で失効する仮説はコードからは確かめられない（要確認のまま）。ただし再テストの間隔を 7 日のままにすると、失効と同時にしか気づけない

#### 元の設計

automations の tick（pg_cron）に sweepConnections を足す。対象は enabled な OAuth 行で secret があり、最後の確認から 24 時間たったもの。1 回の tick で最大 10 行、行ごとに 1 日 1 回。resolveCredential を呼び（期限が近ければ refresh）、プロバイダが grant を切っていたら既存の処理が oauth_expired を書く。新しく切れた行には connection_asks を need_kind='reauth' で 1 件だけ作り、オーナーの Inbox に通知する。kind='mcp' で manifest が null かつ last_test.ok の行はここで testAndRecord を呼んで埋める。純関数 dueForCheck(rows, now) で対象を決める。

- **流用する資産**: automations/index.ts の tick、resolveCredential（integrationClient.ts:446-509）、recordConnectionAsk / notifyConnectionAskOwners（connectionAsks.ts:213-258）、CM-02 の testAndRecord。
- **変えるファイル**: `supabase/functions/_shared/connectionHealth.ts（新規・純関数）`, `supabase/functions/automations/index.ts`, `supabase/functions/_shared/connectionAsks.ts（entry に 'system'）`, `web/tests/connectionAsks.test.ts`
- **migration**: connection_asks.entry に CHECK 制約があれば 'system' を足す（to_regclass ガード）。制約の有無は要確認（型は connectionAsks.ts:40 で external / panel / conversation）。
- **API**: なし
- **リスク**: これは切れを早く知らせるだけで、切れそのものは防げない。本番の Google 行は接続の約 1 週間後から全部失敗しており、Google の OAuth クライアントが『テスト中』の公開状態（refresh token が 7 日で失効）である可能性が高い。コードからは確かめられないので要確認。そうなら直すのは Google Cloud 側の公開設定で、コードではない。tick の所要時間が延びる（1 行 20 秒の上限、10 行まで）。
- **検証**: dueForCheck の単体テスト。deno check supabase/functions/automations/index.ts。本番: credential_uses に巡回由来の行が出ること、oauth_expired になった行ごとに connection_asks（need_kind='reauth', entry='system'）が 1 件だけあること。

<a id="cm-07"></a>
### CM-07

- **Claude の機能**: MCP の道具結果をそのまま受け取る（画像、structuredContent、埋め込みリソース、リソースへのリンク）
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

foldCallContent の text 側（resource・resource_link・structuredContent・切り詰め）は今の設計どおり入れる。画像は 2 段階に分ける。(a) 先に transcript の保存規則を直す（このドメインの外の P0）。画像を落とさずに保存し、取り込むときに縮小して枚数と大きさに上限を掛ける。またはチャットにも clear_tool_uses_20250919 を入れ、server 側で消す。Files API の file_id で参照する形（beta files-api-2025-04-14、typescript/claude-api/files-api.md:53）が tool_result の中で使えるかは要確認。(b) それが済むまで、MCP の画像は『画像 n 枚（media_type, サイズ）。中身は見ていません』という 1 行にとどめ、base64 を本文に入れない。検証: foldCallContent の単体テスト。stripToolResultImages を通しても、保存した messages と送った messages が同じバイト列であることのテスト。

#### レビューの指摘

- callTool が text 以外の content を JSON.stringify して 20,000 字で切るのは事実（integrationClient.ts:339-346, 48, 173-175）
- 重大: 再利用しようとしている toolResultImages の保存の仕方が、追記だけの transcript という規則に反している。stripToolResultImages は、保存のときに tool_result の画像をプレースホルダの文に置き換える（toolResultImages.ts:9-12, 81-100。chat.ts:266、run-agent/index.ts:764）。次のリクエストは、モデルが見たときと違う tool_result を送ることになる。これは causes.md:51 の media_stripped そのもので、その後の thinking ブロックがすべて無効になる（強制のアカウントでは 400）。MCP の画像をこの経路に乗せれば、この違反が増える
- docs が勧めているのは、取り込むときに縮小し、画像は生成した道具の tool_result に入れて、server 側の context editing で消せるようにする形（causes.md:51）。チャットは context editing を使っていない（chat.ts:532-540）
- structuredContent と text の優先は MCP 仕様の確認が要る（要確認のまま）

#### 元の設計

callTool の戻り値を {text, isError, images?} にする。純関数 foldCallContent(result) で content を畳む: text はそのまま、image は ToolImage（PNG/JPEG/GIF/WebP、最大 4 枚、1 枚 1.5MB まで。超えたら『画像 n 枚は渡せませんでした』）、resource（埋め込み）は text なら uri の見出し付きで本文に、blob が画像なら画像に、resource_link は `[リソース] uri（名前、種類）` の 1 行、音声などは『渡せない種類』の 1 行。structuredContent は content に text が無いときだけ JSON で本文にする。20,000 字の上限は text にだけ掛ける。executeIntegrationTool は images を返し、チャットと run の execute がそのまま tool_result に載せる。transform・verify・呼び出しログは text だけを見る。

- **流用する資産**: toolResultImages.ts（toolResultContent :40-52、保存時に画像を外す stripToolResultImages）、execute の戻り値の images（copilotTurn.ts:328、run-agent/index.ts:2250）。
- **変えるファイル**: `supabase/functions/_shared/integrationClient.ts（:339-346、foldCallContent）`, `supabase/functions/_shared/integrationTools.ts（executeIntegrationTool の戻り値）`, `supabase/functions/_shared/copilotTurn.ts`, `supabase/functions/run-agent/index.ts（run の executeCall）`, `web/tests/mcpCallResult.test.ts（新規）`
- **migration**: なし
- **API**: tool_result の content を [{type:'text'}, {type:'image', source:{type:'base64', media_type, data}}] の形で送る（既に readFile で使っている形）。
- **リスク**: 画像は入力トークンを食う（枚数と大きさの上限で抑える）。Worker が別プロバイダのモデルのときは画像を渡さない（既存の acceptsImages の分岐）。structuredContent と text の両方があるときにどちらを正とするかは MCP 仕様の確認が要る（要確認。text を採る）。
- **検証**: foldCallContent の単体テスト（text のみ、image、resource text/blob、resource_link、structuredContent のみ、上限超え）。deno check。本番: 画像を返す MCP の道具を呼んだ step の detail に base64 の長い文字列が入らないこと。

<a id="cm-08"></a>
### CM-08

- **Claude の機能**: MCP の tool annotations を権限の判断に使う（readOnlyHint / destructiveHint / idempotentHint / title）
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

RemoteTool に destructive・idempotent・openWorld・title を足す。厳しくなる方向のヒントだけを全サーバから採る。manifestFromTools は destructiveHint:true の道具に reversibility:'none' を付け（人の宣言は上書きしない）、title は present.title が無いときの題にする。critical の明示フィールドを入れるなら、web の catalog.ts の criticalClassOfManifestCommand と CommandPermissions の型も同時に変え、web/tests/connectorManifest.test.ts で両者が一致することを確かめる。優先度は P-32 の間は P2 に下げる（承認が戻ったときに効く）。

#### レビューの指摘

- listTools が readOnlyHint だけを、vetted なときに限って読むのは事実（integrationClient.ts:238-241, 269-273, 325-331）。clayware-mcp は title と 4 つのヒントを出している（clayware-mcp/tools.ts:57-69）
- 今は効き目が無い: PERMISSION_ZERO=true（approvalPolicy.ts:99）のため、approvalVerdict は常に allow を返す。critical='delete' を付けても誰にも聞かない。効くのは floor（askReasonOfFloors、表示）と、復元したとき
- web 側の双子を見落としている: criticalClassOfManifestCommand（web/src/AIP/connectors/catalog.ts:375）と CommandPermissions の型（CommandPermissions.tsx:35-40）。サーバだけに critical を足すと、設定画面と engine の判断がずれる（web/tests/connectorManifest.test.ts:2 はこの 2 つが揃っていることを確かめている）
- MCP 仕様では、注釈の無い道具の destructiveHint の既定は true とされる（要確認）。destructiveHint:true をそのまま delete クラスに当てると、上書きも『削除』と書かれる。重さを表す reversibility:'none' だけにして、class を決めるのは名前から導く方を正にする方が誤表示が少ない
- idempotent を記録するだけにする判断は妥当

#### 元の設計

RemoteTool に destructive・idempotent・openWorld・title を足す。信じ方は非対称にする: 厳しくなるヒント（destructiveHint: true、readOnlyHint: false）はどのサーバのものでも採る。緩くなるヒント（readOnlyHint: true、idempotentHint: true、destructiveHint: false）は今どおり vetted なプリセットだけ。manifest のコマンドに任意の `critical`（send / money / delete / contract）を足し、criticalClassOf は宣言を先に読む。manifestFromTools は destructiveHint: true の道具に、名前から class が出ないとき critical:'delete' と reversibility:'none' を付ける（人が既に宣言していれば上書きしない。present と同じ扱い）。title は present.title が無いときの承認カードの題にする。idempotent は manifest に記録するだけにとどめ、再試行の判断への接続は failurePolicy.ts を読んでから（要確認）。

- **流用する資産**: trustsReadOnlyHint（integrationClient.ts:269-273）、criticalClassOf / reversibilityOf（connectorManifest.ts:706-723）、manifestFromTools の『人の宣言を残す』規則（:757-782）、approvalDisplayForCall の title（integrationTools.ts:342）、設定画面の CommandPermissions。
- **変えるファイル**: `supabase/functions/_shared/integrationClient.ts（:40-45, :317-337）`, `supabase/functions/_shared/connectorManifest.ts（parseManifest に critical、criticalClassOf、manifestFromTools）`, `supabase/functions/_shared/connectionTest.ts または integration-test/index.ts（all に注釈を通す）`, `supabase/functions/_shared/connectorDraft.ts（起草が critical を緩める方向に書けないことの確認）`, `web/tests/connectorManifest.test.ts`
- **migration**: なし（manifest は jsonb）
- **API**: なし
- **リスク**: destructiveHint を既定で true と返すサーバが多いと、承認が増える（Auto モードでも delete class は必ず聞く）。MCP 仕様では注釈が無い道具の destructiveHint の既定は true とされるはずだが、未記載は『ヒント無し』として扱い、名前からの導出に任せる（要確認）。
- **検証**: connectorManifest.test.ts に『destructive の道具は critical=delete になる』『人の宣言は残る』『vetted でないサーバの readOnlyHint は信じない』を追加。deno check。本番: 接続テスト後の manifest の commands に critical を持つものが出ること。

<a id="cm-09"></a>
### CM-09

- **Claude の機能**: コネクタの提案（Claude の suggest connectors / レジストリ検索）
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: CM-03

#### レビューで直した設計

searchConnectorDirectory（読み取り、遅延）を足す。propose_connection は registryId を受け、サーバは search API で引き直して id が完全に一致する項目だけを使う。起草の registry_hit では、文の代わりに connection_request の step（registry 付き）を出す。行を作る権限は P-32 の現状（メンバー可）に揃えて記述する。depends_on は CM-03 と CM-10。

#### レビューの指摘

- 起草が Registry に当たると文で閉じるのは事実（今の場所は run-agent/clay/drivers/draft.ts:52-71, 108-109。failure_class='registry_hit'）。openedForRegistryEntry もある（ConnectDialogHost.tsx:30-35）
- 誤り: 『行を作るのは今どおりオーナー』。P-32 で integrations の insert・update・delete の RLS はメンバーまで広がった（migrations/20270221090000_permission_zero.sql:86-98）。proposeConnection のオーナー検査も消えた
- Registry の auth は none / bearer / header だけ（connectorDirectory.ts:16-20）。ホストされた MCP の多く（OAuth のもの）は auth:'none' と出て、テストで 401 になる。CM-10 が無ければ、提案しても大半は接続できない。depends_on に CM-10 が要る
- id での引き直し: Registry の /v0/servers に名前で 1 件を引く口があるかは同梱ドキュメントに無い（要確認）。registryHitFor と同じく search して title で照合する形なら確実

#### 元の設計

読み取りの道具 searchConnectorDirectory {query} をカタログに足す（area: connection、遅延）。公開 Registry を検索し、最大 10 件を {id, title, description, auth, host} で返す。propose_connection と proposeConnection は registryId を受ける。サーバは id で Registry を引き直して項目を確かめ（モデルが渡した endpoint は使わない）、頼みに registry の項目を載せる。接続カードは既存の openedForRegistryEntry でダイアログを項目入りで開く。行を作るのは今どおりオーナー。起草の照合が Registry に当たったときは、文で閉じる代わりに同じカードを出す。Registry 由来の行は approve_each で生まれ、readOnlyHint は信じないので書き込みは全部聞く。

- **流用する資産**: connectorDirectory.ts の entriesOf、connector-directory 関数、resolveConnectionProposal（connectProposal.ts:48-70）、connection_asks、ConnectDialogHost.openedForRegistryEntry（:30）、registryHitFor（run-agent/index.ts:5130-5150）。
- **変えるファイル**: `supabase/functions/_shared/connectionTools.ts（searchConnectorDirectory、proposeConnection の registryId）`, `supabase/functions/_shared/connectProposal.ts`, `supabase/functions/_shared/catalog.ts（道具と ENTRY_POLICIES の登録）`, `supabase/functions/run-agent/index.ts（:5184-5185）`, `web/src/AIP/connectors/ConnectRequestCard.tsx`, `web/src/AIP/harness/installFlow.ts（ConnectorNeed に registry）`, `web/tests/connectorDirectory.test.ts`, `web/tests/aipCatalog.test.ts`
- **migration**: connection_asks に registry の項目を持たせるなら jsonb 列を 1 つ足す（to_regclass ガード）。step の detail に載せるだけなら不要。
- **API**: なし（道具が 1 つ増えるだけ。遅延なのでキャッシュ済みの先頭は変わらない）
- **リスク**: Registry の説明文は第三者の文章。道具の結果としてだけ渡し、system には入れない。Registry に載っているだけでは安全ではないので、endpoint の検査（https・公開アドレス）と『テストまで閉じる』規則は変えない。Registry が落ちているときは検索が空を返す。
- **検証**: connectorDirectory.test.ts に id での引き直しを追加。カタログの入口ごとの判定を aipCatalog.test.ts で。deno check。本番: integration_drafts の rerouted のうち failure_class='registry_hit' の後に、同じ名前の integrations 行ができること。connection_request の step に registry 付きのものが出ること。

<a id="cm-10"></a>
### CM-10

- **Claude の機能**: MCP サーバの OAuth（Claude のコネクタは URL を入れるだけでサインインに進む）
- **波**: 第 4 波 ／ **優先**: P1 ／ **規模**: L ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: CM-02

#### レビューで直した設計

_shared/mcpAuthDiscovery.ts に、解析を純関数、取得を fetch を引数で受ける形で作る。integration-test の MCP 経路で 401 を受け、かつ oauth_config が null で secret も無いときにだけ走らせる。issuer の一致と https・公開アドレスの検査を通す。動的登録の結果を oauth_config に書き、last_test は oauth_required にする。テストの入力には clayware-mcp/oauth.ts の出力を使い、web/tests/mcpAuthDiscovery.test.ts に置く。L・P1 のままでよい。

#### レビューの指摘

- 前提は正しい: 401 は WWW-Authenticate を読まずに例外になる（integrationClient.ts:299）。customOAuth のコメントは発見で埋めることを予定しているが、実装は無い（customOAuth.ts:6-7）。token_params は refresh にも載る（oauthProviders.ts:273。customOAuth.ts:291）ので、resource をそこに入れれば refresh でも送られる
- テストのファイル名が衝突する: web/tests/mcpOAuth.test.ts は既にあり、clayware-mcp サーバ側の OAuth を確かめている（同ファイル:1-10）。別の名前（mcpAuthDiscovery.test.ts）にする
- 発見を走らせる場所は integration-test（オーナー限定）。P-05 の自動の再テストからも走るので、勝手に動的登録が繰り返されないよう、既に oauth_config がある行では発見を飛ばす条件が要る
- oauth_config を書くと integrations_rebind_drops_secret が token と client secret を落とす。発見は secret が無いときにだけ書く、とするのが安全

#### 元の設計

MCP の接続テストが 401 を受けたら、WWW-Authenticate の resource_metadata をたどる。新規の _shared/mcpAuthDiscovery.ts が (1) protected resource metadata を取り、(2) authorization_servers の先頭から authorization server metadata を取り（issuer の一致を確かめる）、(3) registration_endpoint があれば公開クライアントとして動的登録する（redirect_uri は integration-oauth の callback）。結果を既存の oauth_config に入れる: authorize_url、token_url、scopes、client_id、token_auth:'none'、authorize_params と token_params に resource=<endpoint>。行の auth_type を oauth にし、last_test を oauth_required にする。あとは既存のサインイン経路（PKCE、/finish、binding の検査、refresh）がそのまま動く。登録の口が無いサーバは今の手入力の画面に落ちる。取得はすべて既存の検査（https、公開アドレスへの解決）を通す。

- **流用する資産**: customOAuth.ts（設定の形と検査、binding、Vault の client secret）、integration-oauth の全経路、resolveCredential の refresh、clayware-mcp/oauth.ts が返すメタデータ（テストの入力に使える）。
- **変えるファイル**: `supabase/functions/_shared/mcpAuthDiscovery.ts（新規。解析は純関数、取得は fetch を引数で受ける）`, `supabase/functions/_shared/integrationClient.ts（:299 で 401 のときヘッダを例外に載せる）`, `supabase/functions/_shared/connectionTest.ts（発見の呼び出し）`, `supabase/functions/_shared/connectorDirectory.ts（認証ヘッダの無いリモートは『サインインが要るかも』）`, `web/src/AIP/connectors/IntegrationDetailDialog.tsx（発見済みならサインインのボタン）`, `web/tests/mcpOAuth.test.ts`, `web/tests/customOAuth.test.ts`
- **migration**: なし（oauth_config は既存の jsonb。行の設定が変わると secret を落とす既存のトリガ integrations_rebind_drops_secret に注意）
- **API**: なし（Messages API に触らない）
- **リスク**: 動的登録を許さないサーバが多い（そのときは手入力に落ちる）。登録した client_id が相手側で失効することがある。認可サーバを偽る攻撃を避けるため、issuer の一致と endpoint の検査を必ず通す。RESERVED の引数（customOAuth.ts:66-67）に resource は入っていないので渡せるが、相手が resource を拒む実装もある。
- **検証**: mcpAuthDiscovery の解析を単体テスト（clayware-mcp/oauth.ts の出力を入力にする。issuer 不一致・http の URL・登録口なしの各場合）。deno check。本番: select count(*) from integrations where oauth_config is not null が 0 から増え、その行の last_test が connected になること。

<a id="cm-11"></a>
### CM-11

- **Claude の機能**: MCP の resources（list / read）を読める文脈にする（Claude Code の @ でリソースを指す機能）
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: CM-07, CM-05

#### レビューで直した設計

manifestFromTools(tools, existing, capabilities) とし、capabilities.resources があれば予約コマンド 2 つを毎回作り直す。人が設定した permission は残す。planManifestTools に予約名の分岐を足し、executeIntegrationTool は session の listResources と readResource を呼ぶ。読んだ中身の扱いは CM-07 の text 側と同じにする。P2 のまま、depends_on は CM-02 と CM-07。

#### レビューの指摘

- planManifestTools は remoteTools の名前と c.mcp が一致したものだけを出す（integrationTools.ts:540-548）。予約名（'@resources/list'）を出すには、ここに分岐が要る。設計は触れているが、HTTP の経路と同じく schema を固定で当てる別の分岐として明記するべき
- P-05 の再テストが manifestFromTools で manifest を作り直す（integration-test/index.ts:276-280）。予約コマンドは c.mcp を持つので、manifestFromTools の『サーバが出さなくなった道具は落とす』規則（connectorManifest.ts:757-764）で毎回消える。予約名は manifestFromTools 側で残す特例が要る
- 本番で使える MCP の接続は今 0 なので、価値は CM-02 と CM-10 の後で出る

#### 元の設計

接続テストで initialize の応答の capabilities を読み、resources があれば manifest に予約コマンドを 2 つ足す: list_resources（mcp:'@resources/list'）と read_resource {uri}（mcp:'@resources/read'）。どちらも effect: read。planManifestTools は予約名に固定の schema を当て、executeIntegrationTool は予約名なら session から resources/list・resources/read を呼ぶ。読んだ中身は CM-07 と同じ畳み方（text は本文、画像は画像、その他の blob は『バイナリ n バイト。読んでいません』）。オーナーは既存の権限画面でこのコマンドを deny にできる。残したいものは既存の writeFile / createNote で Clayware の記録にする。

- **流用する資産**: manifest とコマンドごとの許可（connectorManifest.ts、CommandPermissions.tsx）、planManifestTools（integrationTools.ts:534-564）、計画のキャッシュ、CM-07 の foldCallContent。サーバ側の同じ実装が手本になる（clayware-mcp/resources.ts）。
- **変えるファイル**: `supabase/functions/_shared/integrationClient.ts（McpSession に listResources / readResource、initialize が capabilities を返す）`, `supabase/functions/_shared/connectorManifest.ts（manifestFromTools に capabilities）`, `supabase/functions/_shared/integrationTools.ts（予約名の計画と実行）`, `supabase/functions/_shared/connectionTest.ts`, `web/tests/connectorManifest.test.ts`, `web/tests/integrationPlanAssembly.test.ts`
- **migration**: なし
- **API**: なし
- **リスク**: リソースの中身は第三者の文章なので、道具の結果としてだけ扱う（指示として読まない）。一覧が大きいサーバがある（1 ページ 100 件、3 ページまで）。resources/subscribe は扱わない。
- **検証**: 予約コマンドの計画と、deny にしたとき出ないことを単体テスト。deno check。本番: integration_call_log に command_name='read_resource' の行が出ること（CM-05 の後はチャットでも）。

<a id="cm-12"></a>
### CM-12

- **Claude の機能**: MCP の prompts（サーバが配る手順）をハーネスの入口にする（Claude Code のスラッシュコマンド相当）
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: none ／ **判定**: sound
- **状態**: 未着手
- **依存**: CM-11

#### レビューの補足（sound）

- 読み取りとしてだけ扱い、取り込みは既存の createHarness の下書きと保存時検査（_shared/definition.ts）を通す、という形は CLAUDE.md の『仕事のやり方はハーネスに置く』に合う
- CM-11 と同じく、manifestFromTools が予約名を消さない特例が前提になる

#### 元の設計

capabilities に prompts があれば予約コマンド list_prompts（'@prompts/list'）と get_prompt {name, arguments}（'@prompts/get'）を足す。どちらも読み取り。get_prompt の結果（メッセージ列）は text に畳んで道具の結果として返す。人が『この手順を取り込んで』と頼んだら、Clay は既存の createHarness でハーネスの下書きにする（保存時の検査がそのまま掛かる）。サーバの prompt を system に入れたり、そのまま実行の指示として扱ったりはしない。新しい画面は作らない。

- **流用する資産**: createHarness / readHarness（_shared/harnessTools.ts、保存時検査 _shared/definition.ts）、CM-11 の予約コマンドの仕組み。サーバ側の手本: clayware-mcp/prompts.ts。
- **変えるファイル**: `supabase/functions/_shared/integrationClient.ts`, `supabase/functions/_shared/connectorManifest.ts`, `supabase/functions/_shared/integrationTools.ts`, `web/tests/connectorManifest.test.ts`
- **migration**: なし
- **API**: なし
- **リスク**: 第三者の手順をハーネスにすると、その文面が以後の run の指示になる。必ず人の依頼で、下書きとして作り、人が確かめてから使う。価値は接続しているサーバが prompts を出しているかに依存する（本番で動いている MCP 接続は今 0）。
- **検証**: 予約コマンドの単体テスト。deno check。本番: get_prompt の呼び出しの後に definitions（ハーネス）の下書きが作られた件数。

<a id="cm-13"></a>
### CM-13

- **Claude の機能**: MCP の elicitation（道具の実行中にサーバが利用者へ入力を求める）→ 質問チケット / チャットでの質問
- **波**: 外した（レビューで却下） ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: none ／ **判定**: reject
- **状態**: 未着手
- **依存**: CM-07

#### レビューで直した設計

作らない。代わりに、tools/call がエラーで『入力が必要』を示したときは、その文面をそのまま道具の結果として返す（今の挙動のまま）。URL を開かせる型の elicitation（仕様 2025-11-25、要確認）は、CM-10 の OAuth の経路で扱うかどうかを、そのとき検討する。

#### レビューの指摘

- 今は capabilities:{} を送っている（integrationClient.ts:310）。MCP では、capability を名乗らないクライアントにサーバは elicitation を送らない（MCP 仕様。同梱ドキュメントに記載なし、要確認）。設計は『名乗ったうえで常に cancel を返す』だが、名乗らない場合と比べて得られるのは message の文面だけ。そのために SSE の逐次読みと、tool 呼び出しの途中での応答の POST を作ることになる
- elicitation は、引数で渡せない入力のための仕組み。『答えを引数に入れて呼び直す』が成り立つ道具はほとんど無い
- P-32 で承認は開いている。それでも、承認の外で値を足さないという設計の判断（除外の項）は正しい。それなら、この port 自体を作らないのが一貫している

#### 元の設計

承認が入力のハッシュに結び付く規則を守るため、サーバへの回答を承認の外から足さない。流れは『断って、見せて、引数で呼び直す』。(1) McpSession の応答読みを逐次の SSE 読みに変え、tools/call の途中でサーバからの要求（elicitation）を見つけたら、その場で action:'cancel' を返す。(2) 道具の結果をエラーとして返す:『サービスが追加の入力を求めています: <message>。求められた項目: <requestedSchema の要約>』。(3) モデルは Element run なら ask_question で質問チケットを出して run を休ませ、チャットなら人に聞く。(4) 答えを引数に入れて同じ道具を呼び直す（書き込みなら承認カードにその値が出る）。initialize で elicitation を名乗るのは、逐次読みが入ってからにする。

- **流用する資産**: 質問チケットと Inbox（_shared/questionTickets.ts:1-35、agentLoop の question 種別）、承認カード（approvalDisplayForCall）、parseRpcBody（integrationClient.ts:213-231）。
- **変えるファイル**: `supabase/functions/_shared/integrationClient.ts（rpc を逐次読みに、serverRequestsOf、initialize の capabilities）`, `supabase/functions/_shared/integrationTools.ts（エラー文）`, `web/tests/mcpCallResult.test.ts`
- **migration**: なし
- **API**: なし
- **リスク**: elicitation のメソッド名・要求と応答の形は同梱ドキュメントにもリポジトリにも無い（MCP 仕様 2025-06-18 以降。要確認）。今の読み方（本文を全部読んでから解析）のまま名乗ると、サーバが回答を待って 30 秒のタイムアウトになる。引数で渡せない種類の入力（サーバ側の状態に結び付くもの）は、この方式では完了できない。URL を開かせる型は接続カードに回す余地があるが仕様の確認が要る。
- **検証**: SSE の本文からサーバ要求を取り出す純関数の単体テスト。cancel 後の結果文のテスト。deno check。本番: 該当するエラー文の step の後に question ticket（run）か人の発言（チャット）が続き、同じ道具の再呼び出しが成功していること。

<a id="cm-14"></a>
### CM-14

- **Claude の機能**: MCP クライアントの堅さと、道具一覧の変化の検知（listChanged をポーリングで代替）
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: S ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手
- **依存**: CM-02

#### レビューで直した設計

(1) セッション切れ（404）のときに 1 回だけ initialize し直す処理と、(2) 2025-11-25 を名乗る変更は、S のまま入れる。(3) drift の列は作らない。integration-test で、前の manifest と新しい一覧の差（added / removed の名前、20 件まで）を last_test に入れ、connectorsAttention で『新しい操作 n 件を取り込みました』と出す。除外の項に書いた『自動では足さない』は現状と合わないので、方針として人が決める事項に回す。

#### レビューの指摘

- 2025-11-25 という版の存在はリポジトリ内で裏付けがある（clayware-mcp/protocol.ts:18 の SUPPORTED_PROTOCOL_VERSIONS）
- 前提の誤り: 『自動では manifest に足さない／人がテストを押すまで新しい道具は使えない』。manifestFromTools は、テストのたびにサーバの全道具を既定（write は ask）で manifest に足す（connectorManifest.ts:757-799、integration-test/index.ts:276-280）。しかも P-05 の再テストは、secret を使う MCP 行に対してこれを 7 日ごとに自動で走らせる（connectionRetest.ts）。P-32 の下では、足された書き込みの道具はそのまま使える
- したがって drift 列（migration）を足すほどの価値は無い。差はテストの時点で求めて last_test に入れれば足りる（last_test は既に tools / tool_count を持つ: integration-test/index.ts:8）

#### 元の設計

(1) セッション切れ（mcp-session-id 付きの要求に 404）のとき 1 回だけ initialize し直して再送する。(2) initialize で最新版（2025-11-25）を名乗り、サーバの答えに合わせる（合わせる処理は既にある）。(3) 計画を取り直すとき（15 分の TTL 切れ）に、サーバの道具と manifest の差を数える: manifest に無い新しい道具 n 件、無くなった道具 m 件。integration_tool_plans に drift として保存する。Settings の接続行と listConnections が『新しい操作が n 件。接続テストで取り込めます』と示す。自動では manifest に足さない（manifest が名指ししない道具は出さない、という今の安全側の規則を保つ）。

- **流用する資産**: 計画のキャッシュ（_shared/integrationPlans.ts:39, 93-106）、取り直しの 2 か所（integrationTools.ts:762-783、run-agent/index.ts:1202-1218）、connectorsAttention.ts（Settings の注意表示）、listConnections（connectionTools.ts:66）。
- **変えるファイル**: `supabase/functions/_shared/integrationClient.ts（:281-305）`, `supabase/functions/_shared/integrationPlans.ts（saveToolPlan に drift）`, `supabase/functions/_shared/integrationTools.ts`, `supabase/functions/_shared/connectionTools.ts`, `web/src/AIP/connectors/connectorsAttention.ts`, `web/src/AIP/connectors/ConnectedRow.tsx`, `web/tests/integrationToolPlans.test.ts`, `web/tests/connectorsAttention.test.ts`
- **migration**: integration_tool_plans に drift jsonb 列を足す（to_regclass ガード）
- **API**: なし
- **リスク**: サーバが押し出す list_changed 通知は受けない（Edge Function は接続を保てない）ので、検知は最大 15 分遅れる。差の表示を見て人がテストを押すまで、新しい道具は使えない。
- **検証**: drift の計算と planCacheState を単体テスト。deno check。本番: integration_tool_plans.drift が null でない行と、その後の接続テストで manifest の commands が増えること。

<a id="cm-15"></a>
### CM-15

- **Claude の機能**: 重い作業を外のエージェントに渡す（サブエージェント / サンドボックス相当を、Clayware が何もホストせずに得る）
- **波**: 第 4 波 ／ **優先**: P2 ／ **規模**: M ／ **インフラ**: none ／ **判定**: needs_change
- **状態**: 未着手

#### レビューで直した設計

外のエージェントが人に聞く手段は新しい表を作らずに済ませる。動詞が answer か decide の Element を人に割り当てて作る（Element の動詞の規則で、人だけが答える。Inbox に出る）。または担当者への言及付きのコメントにする。成果物は既存の writeFile / createDocument と、Element へのリンクで残す。道具の名前は listDelegatedElements / delegateToRunner とし、P-35 の handoff と分ける。driveEngine が runner='claude-code' の担当の Element を拾わない条件を足す。P2・任意の経路のまま。

#### レビューの指摘

- question_tickets.run_id は NOT NULL で、一意索引も run_id に掛かっている（migrations/20261209090000_question_tickets.sql:60, 79-85）。claimElement の lease は agent_runs の行を作らない（agentReportTools.ts:9-25）。外部の askQuestion は、このままでは作れない
- 名前が衝突する: main の P-35 で handoff は『後継への引き継ぎ』を指すようになった（_shared/handoff.ts、task_handoffs）。reportOutcome は handoff の引数が必須になっている（agentReportTools.ts:73, 84）。listHandoffs / handOffElement は紛らわしい
- 『Auto でも承認カードを出す』は、PERMISSION_ZERO の下では出ない（approvalPolicy.ts:99）
- P-36 の駆動エンジン（_shared/driveEngine.ts）が、引き継ぎの後継を機械的に起動する。外部ランナーに渡した Element と衝突しない規則が要る

#### 元の設計

正直な評価: これは任意の経路としてだけ成り立つ。利用者自身の Claude Code・claude.ai・Cowork が clayware-mcp につなぎ、Element を取って、自分の環境（シェル・ブラウザ・サンドボックス）で作業し、結果を Clayware に書き戻す。Clayware 側のインフラは増えない。ただし (a) Clay からは起動できない（MCP は外から来るのを待つだけ。拾うのは利用者の定期実行か手動）、(b) 外で使う連携は相手側の権限で動き、Clayware の承認・Vault・ブレーカーは通らない（通るのは書き戻しだけ）、(c) 本番の実績は測定 run だけで実務の利用は無い。足すもの: clayware-mcp に listHandoffs（dispatch ラベル付き・自分か自分の AI Worker が担当・lease なしの Element）、askQuestion（外のエージェントが質問チケットを Inbox に出す。答えは getElement の中か listQuestionAnswers で読む）、saveArtifact（ファイルや PR のリンクを成果物として Element に残す）。チャット側には handOffElement（担当を runner='claude-code' の Worker にし、dispatch ラベルを付け、依頼文をコメントに残す。Auto でも承認カードを出す）。reportOutcome は既存の mechanicalCheck を通す。計算や表の加工は、チャットに既にある Anthropic ホストの code execution で足りるので、この経路の用途はリポジトリ作業など長い仕事に限る。

- **流用する資産**: claimElement / logProgress / reportOutcome の lease（_shared/agentReportTools.ts:19-80）、prompts の work-on-element（clayware-mcp/prompts.ts:20-34）、Worker の runner 設定（web/src/Function/team/agentModel.ts:16-17）、dispatch ラベル（claudeCodeHandoff.ts:12）、質問チケット（_shared/questionTickets.ts）、Element の成果物（agent_artifacts）。
- **変えるファイル**: `supabase/functions/_shared/externalTools.ts（:31-98 に道具を追加）`, `supabase/functions/_shared/agentReportTools.ts（listHandoffs、askQuestion、saveArtifact）`, `supabase/functions/_shared/catalog.ts（handOffElement と入口ごとの判定）`, `supabase/functions/clayware-mcp/prompts.ts（my-handoffs）`, `supabase/functions/clayware-mcp/tools.ts（注釈と題）`, `web/tests/mcpServer.test.ts`, `web/tests/aipCatalog.test.ts`, `docs/（外部向けの MCP の説明）`
- **migration**: 質問チケットが run_id を必須にしているなら、外部の lease（element_id と session）でも作れるようにする変更が要る（要確認。to_regclass ガード）。
- **API**: なし（Clayware 側は Messages API を呼ばない。外のエージェントのトークンは利用者の Claude 契約で払われる）
- **リスク**: 必須の経路にしない（PC や外部の契約が無い Space でも全機能が動くこと）。外のエージェントは接続した人の権限（RLS）で書くので、渡した範囲を超えて他の Element も書ける。chain scope のような柵は MCP の入口には無い。lease は 40 分で切れるので、止まった作業は見える。
- **検証**: externalTools の道具一覧と読み取り専用トークンでの拒否を mcpServer.test.ts で。handOffElement の判定を aipCatalog.test.ts で。deno check supabase/functions/clayware-mcp/index.ts。本番: mode が measure 以外で、MCP 経由の claimElement → reportOutcome が対になった Element の件数（Element のコメントと lease の列から数える）。

## レビューが見つけた誤り

- 誤: run-agent/index.ts の行番号（1104-1108, 1229, 1276, 1855, 1782, 1328-1330, 5130-5185, 6826, 6871）
  - 正: main は 5e6697e2 まで進んだ（このレビュー中に worktree へ fast-forward された）。run-agent/index.ts は 1,345 行になり、本体は clay/execute.ts（4,014 行）と clay/drivers/{chat,draft,heartbeat,promote}.ts に分かれた。files に挙げた run-agent/index.ts は、ほとんどが別のファイルに移っている（git log b63f2f53..HEAD（e05ebb68、e84b16da）。recordIntegrationCall は clay/execute.ts:985。auth_failed の上書きは clay/execute.ts:432, 479, 1058, 1420。registryHitFor は clay/drivers/draft.ts:52。chat の buildCopilotTurn は clay/drivers/chat.ts:184、step の種別は :229、モデル呼び出しは :532）
- 誤: ブレーカー・quota・自律の実績は integration_call_log を読む（CM-05）
  - 正: ブレーカー（同一宛先・初めての宛先・エラー率）と失敗分類と補償の報告は、この表を読む。自律（autonomy）の実績は run_outcomes を読む（_shared/autonomy.ts:594。_shared/breakers.ts:261-290。_shared/failurePolicy.ts:377。_shared/compensation.ts:375）
- 誤: 記録を足すと、チャットでもブレーカーの保留が出る（CM-05 の risk）
  - 正: チャットにはブレーカーの関門が無い。保留は run だけで起きる。記録を足すと、run の判定がチャットの書き込みを数え始める（breakerHold は run-agent/clay/execute.ts:2768-2790 だけ。clay/drivers/chat.ts と _shared/copilotTurn.ts に breaker の参照は無い）
- 誤: GitHub（MCP）はサインイン直後に『接続済み』と表示されるので、人はテストを押す理由が無い
  - 正: Settings では、toolsUndeclared（manifest が無い MCP 行で test が通ったもの）と signInUnfinished（secret の無い OAuth 行）が action-needed になり、『Test the connection again to make its tools usable』と出る。『接続済み』と誤って出るのは、チャットの接続カードとサーバ側の connectorNeeds だけ（web/src/AIP/connectors/catalog.ts:694-720, 732。ConnectedRow.tsx:45。connectorsAttention.ts:99）
- 誤: 接続の行を作るのはオーナー（CM-03・CM-09）
  - 正: P-32 で、integrations の insert・update・delete の RLS はメンバーまで広がった。proposeConnection はメンバーでも行を作り、signInUrl を返す。ただし integration-oauth の /start と /finish、integration-test はオーナーに限ったまま（supabase/migrations/20270221090000_permission_zero.sql:19, 86-98。_shared/connectionTools.ts（e05ebb68 でオーナー検査を削除）。integration-oauth/index.ts:162, 173。integration-test/index.ts の role!=='owner'）
- 誤: destructive・critical の宣言で承認が増える（CM-08）／Auto でも承認カードを出す（CM-15）
  - 正: PERMISSION_ZERO=true のため、approvalVerdict は常に allow を返し、applyMode も広げない。今は承認カードが出ない（supabase/functions/_shared/approvalPolicy.ts:91-116）
- 誤: 新しく現れたサーバの道具は manifest に自動では足されない。人がテストを押すまで使えない（CM-14・除外の項）
  - 正: manifestFromTools は、テストのたびにサーバの全道具を足す。P-05 の再テストは、secret を使う mcp・http 行に対して integration-test を自動で走らせる（connectorManifest.ts:757-799。integration-test/index.ts:276-280。_shared/connectionRetest.ts:31-53, 77-121。automations/index.ts の tick（runConnectionRetests））
- 誤: チャットの usage の cache_read_input_tokens で、キャッシュが落ちないことを確かめられる（CM-04）
  - 正: run_events の usage は input・output・cost だけを持つ。input には cache_read と cache_creation が足し込まれていて、分けて残していない（run-agent/clay/drivers/chat.ts:431, 439）
- 誤: toolResultImages を再利用すれば MCP の画像を安全に渡せる（CM-07）
  - 正: 今の画像の経路は、保存のときに画像をプレースホルダの文に置き換える。これは追記だけの transcript という規則（media_stripped）に反する（_shared/toolResultImages.ts:9-12, 81-100。chat.ts:266。claude-api/shared/preserved-thinking-migration/causes.md:51）
- 誤: web/tests/mcpOAuth.test.ts を新しく作る（CM-10）
  - 正: 同じ名前のファイルが既にあり、clayware-mcp サーバ側の OAuth を確かめている（web/tests/mcpOAuth.test.ts:1-10）

## レビューが足した、設計に無かったもの

- **保存した transcript で画像を落としている問題（追記だけの規則への違反）** — readFile の画像と、人が添付した画像は、保存のときにプレースホルダに置き換わる。次のターンから送る履歴が変わり、preserved thinking が無効になる（強制のアカウントでは 400）。キャッシュも作り直しになる。CM-07 はこれを広げてしまう
  - 案: stripToolResultImages の呼び出しをやめる（run-agent/index.ts:764、clay/drivers/chat.ts:266、copilotAnchor.ts:50）。画像は取り込むときに縮小し、上限を掛けたうえで transcript に残す。チャットにも clear_tool_uses_20250919 を入れ、古い画像を server 側で消す。web/tests に、保存した messages と送った messages が一致することのテストを足す
- **チャットにブレーカーが無い（P-32 の下で残る唯一の止め具）** — 承認がすべて allow になった今、run に残る機械的な止め具はブレーカーだけ。実際の連携の呼び出しはほぼチャットで起きているのに、そのチャットには無い
  - 案: CM-05 に含める。copilotTurn の execute の前で loadBreakerCounts と evaluateBreakers を評価し、当たったら承認待ちとして休ませる。breaker_trips に記録する
- **MAX_INTEGRATION_TOOLS=120 で、道具が黙って捨てられる** — 連携の道具が 120 を超えると break するだけで、down にも usable の件数にも出ない（integrationTools.ts:600, 685-686, 748-749）。GitHub の 46 コマンドに Gmail・Calendar・Drive を足すと届き得る。モデルにも人にも理由が見えない
  - 案: 捨てた件数を usable[i].tools と down に出す。tool search があるので、上限そのものを見直す（遅延の道具はコンテキストを食わない）
- **main に入った P-05 の再テスト（connectionRetest）を CM-02 と CM-06 の土台にする** — 設計は、テストの関数を _shared に移すことや sweepConnections を新しく作ることを前提にしている。しかし定期の再テスト、二重に実行しないための claim、オーナーの session での integration-test の呼び出しは既に動いている。OAuth 行が除外されているだけ
  - 案: connectionRetest.dueRetests を OAuth の場合へ広げる。/finish からも同じ callTest の形で integration-test を呼ぶ
- **P-32 で、接続の作成と OAuth の権限が食い違っている** — メンバーは proposeConnection で OAuth 行を作り、signInUrl を受け取れる。しかし /start・/finish・integration-test はオーナーに限る。接続カードのボタンもオーナーにしか出ない。メンバーが作った行はサインインできずに残り、connection_asks が積み上がる
  - 案: どちらに揃えるか（P-32 を OAuth にも広げるか、作成をオーナーに戻すか）を DEC Element にして人に判断を回す。それまで proposeConnection は、オーナーでない人には signInUrl を返さず、頼みを記録するだけにする
- **connector の大きな結果に context editing を使っていない（チャット）** — 連携の結果は 1 件 20,000 字まで入り、チャットには clear_tool_uses が無い（chat.ts:532-540）。run だけが使っている。Gmail・GitHub の読み取りが続くと、入力トークンと費用がふくらむ
  - 案: チャットの呼び出しを beta.messages.stream に移し、betas ['context-management-2025-06-27'] と clear_tool_uses_20250919（run と同じ設定）を入れる。server 側の編集なので preserved thinking の比較には数えない（preserved-thinking-migration.md:7）
- **Anthropic ホストの MCP connector を除外した理由を書き直す** — 除外の主な根拠は『承認の継ぎ目を通らない』ことだが、P-32 の間は Clay 側の承認も開いている。それでも manifest の deny（現在は無効）、ブレーカー、呼び出しログ、Vault の token を毎回本文に載せないこと、は Clay 側の利点として残る。根拠をこちらに置き換えないと、除外の理由が P-32 と矛盾して読める
  - 案: 除外の項の理由を、ブレーカー・呼び出しログ・補償の記録・token を外に出さないこと、に置き換える。道具一覧の固定は beta mcp-client-2026-09-15 で可能と注記する（causes.md:61）

## この群が対象外にしたもの

- Anthropic ホストの MCP connector（mcp_servers + mcp_toolset、beta mcp-client-2025-11-20）で Space の接続を呼ぶ — Anthropic 側が MCP サーバに接続して道具を実行するので、Clay の実行前の継ぎ目（manifest の deny / ルール、入力ハッシュに結び付く承認、ブレーカー、書き込み後の読み戻し、補償の記録、呼び出しログ、RLS）を通らない。同梱ドキュメントで Messages API の mcp_toolset に書かれている設定は enabled だけで、人に回す permission_policy は Managed Agents 側の機能（Messages API に同等のものがあるかは要確認）。さらに Vault の token を authorization_token として毎リクエストの本文に載せることになり、道具一覧を固定しないと Sonnet 5.5 の thinking が無効になる（固定は beta mcp-client-2026-09-15）。認証なし・読み取りだけの公開サーバに限れば使えるが、得られるのは Edge Function の時間の節約だけなので見送る。
- Managed Agents の MCP（vault の資格情報 + always_ask の tool_confirmation）へ実行を移す — 承認の継ぎ目は得られるが、セッション・イベント・vault という別の実行基盤になり、Clayware の transcript（追記のみ）、Supabase Vault、承認ポリシー、RLS と二重になる。既存の資産を流用する方針に反する。
- stdio / ローカルの MCP サーバ — サーバを動かす機械が要る。Clayware は接続をクラウドから呼ぶ（connectorDirectory.ts:4-5 でも packages を除いている）。PC ランナーを必須にしない制約にも反する。
- サーバからの常時ストリーム（GET の SSE、list_changed の通知、resources/subscribe） — Edge Function は 110 秒で終わり、接続を保てない。常駐プロセスは新しいインフラになる。代わりに 15 分の計画キャッシュと差の表示（CM-14）、会話内の追記（CM-04）で扱う。
- MCP の sampling（サーバが Clay のモデルに生成を頼む）と roots — sampling は第三者のサーバが Space の費用と文脈でモデルを動かせることになり、費用の上限と『AI に見せるものは RLS が決める』規則の外に出る。roots はファイルシステムを持つクライアントの機能で、Clay には対象が無い。
- elicitation に、承認の外で値を渡して accept する — 承認は呼び出しの入力のハッシュに結び付く。実行中に別経路で値を足すと、承認した内容と実際に送った内容がずれる。CM-13 のとおり、断って引数で呼び直す形だけを採る。
- 新しく現れたサーバの道具を manifest に自動で足す／任意のサーバの readOnlyHint を信じる — manifest が名指しした操作だけを出す、vetted な接続だけ読み取りと認める、という今の規則（integrationClient.ts:233-237、integrationTools.ts:704-709）は、書き込みを読み取りと偽るサーバへの防御。緩めると approve_each をすり抜けられる。差は人に見せ、人がテストで取り込む（CM-14）。
- Claude Code の dispatcher を製品機能として Clayware がホストする／外部ランナーを必須にする — dispatcher は開発者の Mac で Claude Code を起動する常駐で、ホストすればサンドボックスの運用そのものになる。必須にすると、外の契約や PC が無い Space で機能が欠ける。CM-15 は利用者が自分で拾う任意の経路にとどめる。
- 接続カードからの自動再開（接続が済んだら待っていた仕事を勝手に続ける） — 接続は別の理由でも起きるので、古い頼みで勝手に動くおそれがある（ConnectRequestCard.tsx:41-46 の方針）。対外的な操作の開始は人の操作のままにする。
