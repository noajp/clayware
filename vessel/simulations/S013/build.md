# S013 の組み立て

FDE として、器が出している入口（CLI `--profile sim`、area `sustainment` のコマンドだけ）で [scenario.md](scenario.md) の条件を組み立てた記録。2026-12-01（サーバーの時計では 2026-11-30 UTC）、`origin/main` 7a601a3c の時点。ELE_BLD-012。

## 作ったもの

| もの | id | ファイル |
|---|---|---|
| Sustainment【架空】Atacadista Rio Paranaíba Fiscal | `1726bfc7-5386-473c-a6f2-4664da528a81` | — |
| 機能【架空】NF-e の取り込みと ICMS（公開） | `5bc69ff9-19a2-4e53-9c1d-0463e3c75ddb` | [function.json](function.json)（[define.mjs](define.mjs) が書き出し、[run.mjs](run.mjs) が 2026-12-12 09:00 に `mva_mg_limpeza` の版 2 を足した、公開中の定義書） |
| 届いた XML（全文・要約・承認のない XML・取り消しを、メールは `.eml`、配信は会社の受け取りの道具が書く `distDFe` で包んだ 18 通）と、Clay が全文から読んだ品目の行 | — | `data/`（[data.mjs](data.mjs) が scenario の表から書き出す） |
| 流したスクリプト、たどれることの確かめ、器が返した id | — | [run.mjs](run.mjs)・[trace.mjs](trace.mjs)・[ids.json](ids.json)・[lib.mjs](lib.mjs) |

同じ Sustainment に、作り直す前の機能が 1 つ下書きで残っている（`ids.json` の `retired`。名前に作り直した理由を書いた）。当てる税率の式を `orig in origens_importadas`（文の値に `in`）で書いて計算できず、品目と入庫の行の値が欠けたので、式を `origens_importadas.contains(orig)` に直して始めから流し直した。流し直す前に、定義書の式を器の評価器（`web/src/Function/sustainment/definition.ts` の `evaluateNorms`・`allocate`。読むだけ）で手元で当て、品目ごとの値が scenario と合うことを確かめた。

レビューの後に、宛先の規範 `entrega_dest` を「読んだ宛先 `dest_lido` を規範が埋める値と比べて断る」形に直して公開し直し（`run.mjs amend`）、K の XML だけをもう一度読ませた（`run.mjs again "2026-12-09 10:00"`）。K を断った答えに `36229471000113` が出るようになった。台帳のほかの記録はそのままで、報告 4 つの CSV は直す前と同じ。

定義書の形：型は事業所（place）・人（party）・届いた XML（document）・NF-e の品目・入庫・入庫の行・不一致の判断・受領の通知・月の締め（fact）・納付（commitment）。

- **届いた XML** は、道ごとのファイルの取り込み口 `nfe_email`・`nfe_dfe`（`reads: file`）で Clay が 1 通を 1 件の主張に読む。読む項目の呼び名が XML のパス（`protNFe/infProt/chNFe`・`protNFe/infProt/cStat`・`dest/CNPJ`・`resNFe/cSitNFe`・`evento/infEvento/tpEvento`・`retEvento/infEvento/cStat` など）。受け取った時刻はメールの `X-Recebido-Em`（会社のメールの入口が付ける）と `distDFe@recebido`。規範が事業所（`dest_cnpj` から）と「承認された全文か」（`nfeProc` かつ `cStat` 100）を埋める。規範 `entrega_dest` は、読んだ宛先 `dest_lido` に、会社の事業所宛てなら同じ値を、そうでなければ別の値を埋めて断る（`derive`・`refuse`）ので、断った答えに読んだ宛先が出る。読んだ宛先が空だと埋める規範は断らないので、検査だけの規範 `entrega_dest_empresa` も残した。行の鍵は取り込み口ごとのファイルの sha256 なので、同じ中身の全文がメールと配信の両方から届くと、それぞれの道の届いた記録になる
- **NF-e の品目** は、Clay が承認された全文の XML を det ごとに行にして、行の取り込み口 `itens_xml`（列の名前が XML のパス、行の鍵は `chave`・`n_item`）に渡す。行は読んだファイルと道と sha256（`arquivo`）を持つ。ファイルの取り込み口は 1 通を 1 件の主張にするので、品目が複数ある NF-e（B）は 1 通から複数の主張にできない（S011 の週の用紙と同じ回り道。下の「起票しなかったが次に効くもの」）。断る規範 `item_autorizado` が、承認された全文のない NF-e の品目を断る。品目は取り込んだ日（`recebido`）を記録の日にし、その日の版で見込みを計算する
- **計算** は品目と入庫の行の二つの型に同じ式（[define.mjs](define.mjs) の `calc`）を当てる：群（NCM の先頭 4 桁）、当てる税率（`origens_importadas`・`ufs_sul_sudeste`・`ufs_destino_7`・`aliq_importado`・`aliq_7`・`aliq_12`）、州内の税率、ST の品目（`st_grupos`）、協定（`convenios`）、自前の ICMS、MVA と調整した MVA、ST の基礎と ST、不一致（`pICMS` が当てる税率と違う、協定の `vICMSST` が計算と `tolerancia_st` 1.00 BRL を超えて違う）、控除、Antecipação Parcial（`ufs_antecipacao`）、ST Retido と ST a Recolher。規則の値はどれも有効になる日つきの版で持ち、記録の日の版が当たる
- **入庫** は事実の記録で、入庫の日付を記録の日にする。配分 `entrada_linhas` が入庫を品目ごとの行（`linha`）に分け、行に同じ式が入庫の日付の版で当たる（台帳に入るのは行の値）。断る規範：承認された全文がある（`entrada_autorizada`）、取り消されていない（`entrada_cancelada`）、Desconhecimento でない（`entrada_desconhecida`）、締めた月でない（`entrada_fechado`）、一度だけ（`entrada_uma`）
- **不一致の判断** は記録で、属する月（入庫の月、入庫がなければ取り込んだ月）を規範が埋める。理由の文が要る（`decisao_motivo`）、不一致の品目にだけ（`decisao_alvo`）、締めた月の判断は足せず変えられない（`decisao_fechado`）。控除は報告の側で「最後の判断が `Crédito limitado` なら当てる税率で」と数える。不一致の品目は検査の規範 `item_pendente` で例外の一覧に確認待ちとして出る
- **受領の通知** は記録で、確認の流れの段階が通知で分かれる（Ciência は Clay の規程の段階、Desconhecimento は Analista Fiscal の段階）。断る規範 `manifesto_ciencia` が、全文が届いた後の要約への Ciência を断る
- **月の締め** は事業所と月の事実の記録（台帳の締め `close-sustainment-period` は機能の期間を閉じるもので、事業所ごとに閉じられず、サーバーの今日より後の期間も閉じられない：S011・S012 と同じ）。断る規範 `fechamento_notas`（その月の末日までに取り込んだ NF-e のどれもが入庫・Desconhecimento・取り消しのどれかを持つ）・`fechamento_divergencias`（その月に入庫した品目の不一致に判断がある）・`fechamento_uma`。配分 `fechamento_guias` が締めを納付（税目ごと、額が 0 でないものだけ）に分け、納付の規範が期日（翌月の `venc_mg` 9 日・`venc_ba` 25 日、土日なら直前の金曜）ともとになった NF-e の数を埋める
- **報告** は射影 `livro_udi`・`livro_fsa`（入庫の行の上。見る日の月）・`apuracao`（事業所の上）・`guias`（納付の上）・`notas`（届いた XML の上。NF-e ごとに最初に届いた XML の行）で、会社の列名の CSV（`export`、小数 2 桁）。締めの前に片付いていないものは射影 `pendencias`
- **対象** `nfe`（鍵）：届いた XML のすべて（道・ファイル・sha256）、品目、入庫、判断、受領の通知

人の操作の扱い：Almoxarifado の入庫、Analista Fiscal の判断と Desconhecimento、Gerente Fiscal の規則の版の確定と月の締めは、このトークンが AI として記録されるので人として流せない（ELE_GAP-024）。人が記録する事実なので、Clay の主張として入れ（確定はしていない）、規範と射影は確定していない主張を読む形にした。人の段階で Clay の確定が断られることは、どの型でも確かめた。規則の版は、Marcos の提案を Clay が出し、Renata の確定を流せないので 2026-12-12 09:00 に取り下げ、FDE が同じ版（MG の `LIMPEZA` 45.00%、2026-12-15 から）を定義書に入れて公開し直した（S009 と同じ回り道）。

## 条件ごとの結果

組み立て率 **3 / 8**（C1・C2・C7）。値は C1〜C7 のすべてが scenario と一致した：NF-e 9 件と品目 10 件（2027-01-06 の後は 10 件と 11 件）、品目ごとの当てる税率・調整した MVA・ST の基礎・ST・控除・Antecipação Parcial、C の見込み 2,707.78 と入庫の後の 2,881.76、UDI の控除 3,720.00 → 6,120.00、納付 3 件と期日、報告 4 つの CSV。止まったのは、人の操作（ELE_GAP-024・ELE_GAP-033）だけ。

| # | 結果 | 器のどの部品で組んだか／どこで止まったか | 会社の側に置いたもの |
|---|---|---|---|
| C1 | 達成 | 2026-12-01 に入れた定義書を読み戻すと、`aliq_int_mg` 18.00・`aliq_int_ba` 20.50、`mva_mg_bebidas` 50.00・`mva_mg_limpeza` 40.00・`mva_ba_bebidas` 70.00、`aliq_importado` 4.00、`convenios` `BEBIDAS\|SP\|MG`（1 組）、`tolerancia_st` 1.00 BRL、`venc_mg` 9 day・`venc_ba` 25 day が値で、取り込み口 `nfe_email`・`nfe_dfe`・`itens_xml` の列に XML のパス（`protNFe/infProt/chNFe`・`dest/CNPJ`・`ICMS/vICMSST` など）が返る。2026-12-12 09:00 の後に読み戻すと、`mva_mg_limpeza` が版 1 40.00（2026-12-01〜2026-12-14）と版 2 45.00（2026-12-15 から）で返る（版 2 は FDE が入れた。提出と確定は C3）。器のコード（`web/src/Function/sustainment/`、`supabase/functions/` 全体、`supabase/migrations/`）を `nfe`・`nf-e`・`icms`・`sefaz`・`cnpj`・`mva`・`danfe`・`cfop`・`ncm` で、大文字と小文字を区別せずに単語として探して 0 件 | 事業所、XML の対応、群、税率、ST の群と MVA、協定、Antecipação Parcial、計算、不一致、入庫、受領の通知、締め、納付、報告の列 |
| C2 | 達成 | 2026-12-31 23:59 に NF-e 9 件（A〜I）・品目の主張 10 件（A 1・B 2・C〜I 各 1）・届いた XML 16 件。A は配信の要約・配信の全文・メールの全文の 3 件、B・C・D は 2 件の届いた記録になり、品目は 2 回目の行を `skipped` で増やさなかった。どの届いた記録も取り込み口（道）とファイル（名前・sha256）を evidence に持ち、どの品目も読んだファイルと道と sha256（`arquivo`）と `det@nItem` を持つ（[trace.mjs](trace.mjs)、対象の履歴 `nfe`）。A の要約（08:00）は品目がなく計算もない。2026-12-13 15:00 の C（`NFe` だけ）は `autorizado` false で、Clay が品目を渡すと `item_autorizado` で断られ、15:30 に入庫を記録しようとすると `entrada_autorizada` で断られた。16:00 の全文の後は `nprot` 14126000050388 を持ち、品目が計算された。2027-01-06 の後は NF-e 10 件。K は主張にならず、答えは「「dest/CNPJ は会社の事業所の CNPJ でなければならない（他社宛ての XML は受け取らない）」（entrega_dest 版 1）：dest_lido は規範では "CNPJ de um estabelecimento da empresa"、渡された値は "36229471000113"」と「「dest/CNPJ が会社の事業所のどれでもない XML は受け取らない」（entrega_dest_empresa 版 1）を満たしません」（最初は規範の名前だけの形で流し、レビューの後に `entrega_dest` を直して K だけを読み直した） | 二つの道、XML の対応、要約と承認のない XML の扱い、受け取った時刻の書き方 |
| C3 | 未達 | 2026-12-11 10:00 に `propose-sustainment-norm-version` で `mva_mg_limpeza` 45.00%（2026-12-15 から）を出すと Gerente Fiscal の段階で待ち、10:05（提出した人）と 10:10（Clay）の確定は「定義書の規範の承認で人が決めることになっています。AI は認められません」で断られた。12:00 に読み戻すと、2026-12-15 に有効な版は 40.00%（提案は使われない）。2026-12-12 09:00 の後は 45.00%。入庫の行の値は 9 行すべて一致（A：12.00・3,000.00、B 1：50.24・54,086.40・ST a Recolher 5,415.55、B 2：720.00、C：55.61・28,009.80・2,881.76、D：60.98・72,441.00・ST Retido 7,639.38（不一致にならない）、F：7.00・98.87・57,672.30・9,792.82、G：2,400.00・Antecipação Parcial 1,700.00）。C の見込みは 2026-12-13 の版で 50.24・27,043.20・2,707.78、入庫の後の行は `mva_mg_limpeza` 版 2 を読む。どの行も、使った規則の版（配分の `read`）と元の品目（鍵と `det@nItem`）をたどれる（[trace.mjs](trace.mjs)）。止まった所：Renata の確定を流せない（ELE_GAP-024）ので、版 2 は提出と確定を通らず FDE が定義書に入れた。版 2 に Marcos の提出と Renata の確定は残っていない。提出の日付も台帳の時計の今日で、scenario の 2026-12-11 では入らない | MVA の版、提出と確定の段階、入庫の日付で版を選ぶこと |
| C4 | 未達 | E は取り込んだときに `divergente` true、`motivo_div`「pICMS 12 ≠ alíquota aplicada 4 (orig 1, SP→MG)」で、検査の規範 `item_pendente` で例外の一覧に確認待ちとして出る。ほかの品目は不一致にならない。2026-12-18 15:10 に理由なしの判断は `decisao_motivo` で断られた。2026-12-31 23:59 の UDI の 2026-12 の Créditos は 3,720.00、2027-01-04 10:00 の判断の後は 6,120.00 で、E の ICMS Crédito は 2,400.00（入庫の帳簿の行）。判断の記録に理由と判断した時刻が残り、Clay の確定は「人が確定することになっています」で断られた。止まった所：(1) Caio（FSA の Analista）を断ることは、段階の人を記録の事業所で選べない（ELE_GAP-033）。(2) Thiago の判断は Clay の主張として入り、判断した人が Thiago として残らない（ELE_GAP-024）。15:05 の Clay の判断は、主張を入れると E の控除が判断の前に数えられるので試さず、Clay の確定が断られることを 01-04 の判断で確かめた | 当てる税率、不一致の決まり、判断の選択肢 |
| C5 | 未達 | Clay の Ciência は A（2026-12-01 08:00）と H（2026-12-18 08:00）の 2 件で、B の要約（全文の後）への Ciência は `manifesto_ciencia` で断られた。2026-12-18 09:00 の I の入庫は `entrada_cancelada`（取り消された NF-e には入庫を記録できない）で断られた。I と H の品目は、どの月の入庫の行にも、控除にも ST にもない（入庫の帳簿・月の集計）。止まった所：(1) Clay が A の入庫を記録すること、Wellington が FSA の G を記録すること、Clay と Wellington が H に Desconhecimento を記録することを断れない。記録した人を分けられず（ELE_GAP-024）、段階の人を事業所で選べない（ELE_GAP-033）。Desconhecimento の主張を入れると H が片付いてしまうので試していない。(2) I を断った答えに取り消しの時刻 2026-12-17 15:45 が出ない（規範の名前だけ。取り消しの記録の `dhevento` では読める。C2 の宛先と違い、入庫の主張は取り消しの時刻を渡さないので、埋める規範と比べる形にできない） | 受領の通知の決まり、Ciência の規程 |
| C6 | 未達 | 2027-01-04 09:00 に UDI の 2026-12 の締めは `fechamento_notas` と `fechamento_divergencias` で断られた。足りないものは射影 `pendencias` で E（判断）と H（入庫・Desconhecimento・取り消しのどれもない）の 2 件だけが出る。11:00・11:10 に締められ、納付は 3 件：UDI `ICMS-ST` 8,297.31（2027-01-08）・FSA `ICMS-ST` 9,792.82（2027-01-25）・FSA `Antecipação Parcial` 1,700.00（2027-01-25）。どの納付も締めの記録と、締めが読んだ入庫の行（規則の版つき）をたどれる。2027-01-05 10:00 に E の判断を `Recusar` に変えると `decisao_fechado` で断られ、2027-01-06 09:00 に J を 2026-12-30 で入庫すると `entrada_fechado` で断られた。09:05 に 2027-01-06 で記録でき、J の控除 1,200.00 は UDI の 2027-01 に入り、2026-12 の数は変わらない。止まった所：(1) Caio の締めを断ること、締めた人を Renata として残すことができない（ELE_GAP-024。締めた人は記録の `por` に書いた）。(2) 断った答えに、足りない E と H、E の判断の月 2026-12、締めた UDI の 2026-12 が出ない（規範の名前だけ。値は射影 `pendencias` と判断の記録の `mes` で読める） | 締めの決まり、属する月、納付の税目と期日 |
| C7 | 達成 | 2027-01-10 12:00 に、入庫の帳簿（UDI・2026-12 の 6 行、FSA・2026-12 の 2 行、UDI・2027-01 の 1 行）、月の集計（2 行）、納付（3 行）、受け取った NF-e（10 行）の CSV が、scenario の「期待する報告」と一字一句一致した。事業所と月を人が指定する報告は、射影が見る日しか受け取らないので、月は見る日の月、事業所は事業所ごとの射影（`livro_udi`・`livro_fsa`）にした | 報告の列、行の並び、状態の名前 |
| C8 | 未達 | 組み立てと確かめはすべて CLI（[run.mjs](run.mjs)・[trace.mjs](trace.mjs)）で、ブラウザは使っていない。だが C3〜C6 の人の操作（入庫・判断・Desconhecimento・規則の版の確定・締め）を無人で流せない | — |

## 起票した欠け

なし。一度 ELE_GAP-057（断った理由に値を出す。取り下げた ELE_GAP-053・ELE_GAP-056 の起票し直し）として起票したが、レビューで取り下げた。項目を埋める規範に `refuse` を付けると、答えに「<項目> は規範では <値>、渡された値は <値>」が出る（`supabase/functions/_shared/sustainmentLedger.ts` の `brokenText`。ファイルの取り込みも同じ文を返す）。S013 C2 はこの形で組め、残る根拠は S010 C7 だけになり、README「欠け」の条件 2 を満たさない。

既にある欠けと判断へのコメント：ELE_GAP-024（人の操作を無人で流せない。C3〜C6・C8）、ELE_GAP-033（段階の人を記録の事業所で選ぶ。C4 の Caio、C5 の Wellington）。

起票しなかったが次に効くもの：

- **1 通のファイルから複数の記録。** ファイルの取り込み口は 1 通を 1 件の主張にするので、NF-e の品目（det）は Clay が XML を読んで行にし、行の取り込み口に渡した（S011 の週の用紙と同じ回り道）。品目の値はすべて条件どおりに入り、条件は止まらなかったので起票しない。ファイルの取り込みが繰り返しの項目（明細）を読めれば、届いた XML の記録と品目が同じ取り込みの来歴でつながる
- **射影に事業所や期間を渡す。** 射影は見る日しか受け取らないので、事業所を人が指定する入庫の帳簿は事業所ごとの射影にした（S012 の「射影を時刻で読む」と同じ根）。事業所が増えるたびに射影を足すことになる。値は合ったので起票しない
- **断る規範が例外の一覧に出る。** 締めた後の例外の一覧に、締める前に入った入庫の行の `entrada_fechado` 7 件、`decisao_fechado` 1 件、`manifesto_fechado` 1 件と、全文が届いた後の Ciência の `manifesto_ciencia` 2 件が並ぶ。受け付けるときに一度だけ当てる規範を、今の台帳で当て直すため（S012 と同じ。判断 ELE_GAP-029 に関わる観察）
- **締めを鍵ごとに。** 台帳の締めは機能の期間を閉じるので、事業所ごと・月ごとの締めは事実の記録と断る規範で組んだ（S011・S012 と同じ）

## 確かめ直し（前の回の欠け）

なし（`vessel.mjs recheck` は空）。

## 気づいたこと

- 断った答えに値を出すには、断る規範を「項目を埋める規範に `refuse` を付ける」形にする。主張が渡した値と規範が埋める値が違うと、答えに両方の値が出る。検査だけの規範（`derive` なし）の答えは規範の名前だけ。S010 C7 の DLP の終わりと作れる日も、主張に渡す項目を一つ足せば同じ形で出せるはず（確かめていない）
- 配分の行には、配分のもとの記録の日の版が当たる。入庫を品目ごとの行に分けると、品目（取り込んだ日の版、見込み）と入庫の行（入庫の日付の版）で同じ式が別の版を読み、C の 2,707.78 と 2,881.76 が両方残る。行が読んだ版は配分の `read` にまとめて残る
- 締めの記録を納付に分ける配分は、行のリストを `filter` で絞れる（額が 0 の税目を出さない）
- 行の取り込み口は、列がすべてそろっていない行を断る（「列 … が取り込むデータにありません」）。XML にない ST の欄は空の値で渡した
- 文の値に `in` は使えない（リストが要る）。会社の値の一覧は「,」でつないだ文にして `contains` で読んだ
- ファイルの取り込みの AI は、XML のパスを呼び名にすると、要約・全文・承認のない XML・取り消しのどれでも項目を取り違えなかった（`needs_check` は 17 通すべて false）
- 規範の式を、公開の前に器の評価器（`evaluateNorms`・`allocate`）で手元で当てると、台帳に入れずに値を確かめられる。CLI には定義書の式を試しに当てる入口がない
