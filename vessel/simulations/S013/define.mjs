#!/usr/bin/env node
// S013 の機能の定義書（sustainment/v0）を書き出す。中身はすべて会社の側の定義（scenario.md「会社の側の定義」）。
// 品目の計算（群・当てる税率・調整した MVA・ST・控除・Antecipação Parcial・不一致）は、取り込んだ品目（見込み）と
// 入庫の行（入庫の日付の版）の二つの型に同じ式を当てるので、JSON を手で書かずにここで組み立てる。
// 使い方: node vessel/simulations/S013/define.mjs  → function.json
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const BRL = (amount) => ({ amount: String(amount), currency: 'BRL' })
const PCT = (amount) => ({ amount: String(amount) })
const money = (key, label) => ({ key, label, type: 'money', currency: 'BRL' })
const text = (key, label) => ({ key, label, type: 'text' })
const number = (key, label) => ({ key, label, type: 'number' })

// 月（yyyy-MM）と次の月の初日
const MES = (d) => `(string(${d}.getFullYear()) + "-" + (${d}.getMonth() < 10 ? "0" : "") + string(${d}.getMonth()))`
const NEXT = (m) => `string(addMonths(${m} + "-01", 1))`
const ZERO = 'zero_brl'

// ---- 品目の計算（scenario「計算」）。p は式の中で品目を指す名前（自分の型なら ''）
const GRUPO = `ncm.startsWith("2202") ? "BEBIDAS" : ncm.startsWith("3402") ? "LIMPEZA" : ncm.startsWith("1006") ? "CEREAIS" : ncm.startsWith("1509") ? "AZEITE" : "OUTROS"`
const ALIQ = `origens_importadas.contains(orig) ?aliq_importado : (ufs_sul_sudeste.contains(uf_orig) && ufs_destino_7.contains(uf_dest) ? aliq_7 : aliq_12)`
const ALIQ_INT = `uf_dest == "MG" ? aliq_int_mg : aliq_int_ba`
const MVA = `uf_dest == "MG" && grupo == "BEBIDAS" ? mva_mg_bebidas : uf_dest == "MG" && grupo == "LIMPEZA" ? mva_mg_limpeza : uf_dest == "BA" && grupo == "BEBIDAS" ? mva_ba_bebidas : 0`
function calc(on, own) {
  const n = (k, expr) => ({ key: `${on}_${k}`, on, derive: k, version: 1, expr })
  return [
    ...own,
    n('grupo', GRUPO),
    n('aliq', ALIQ),
    n('aliq_int', ALIQ_INT),
    n('st_item', 'st_grupos.contains(uf_dest + "|" + grupo)'),
    n('convenio', 'st_item && convenios.contains(grupo + "|" + uf_orig + "|" + uf_dest)'),
    n('icms_proprio', 'round(base * aliq / 100, 2)'),
    n('mva', `st_item ? (${MVA}) : 0`),
    n('mva_aj', 'st_item ? round(((1 + mva / 100) * (1 - aliq / 100) / (1 - aliq_int / 100) - 1) * 100, 2) : 0'),
    n('base_st', 'st_item ? round(base * (1 + mva_aj / 100), 2) : base * 0'),
    n('st', 'st_item ? round(base_st * aliq_int / 100 - icms_proprio, 2) : base * 0'),
    n('divergente', 'picms != aliq || (convenio && abs((vicmsst - st).amount) > tolerancia_st.amount)'),
    n('motivo_div', 'picms != aliq ? "pICMS " + string(picms) + " ≠ alíquota aplicada " + string(aliq) + " (orig " + orig + ", " + uf_orig + "→" + uf_dest + ")" : divergente ? "vICMSST " + string(vicmsst.amount) + " ≠ ST calculado " + string(st.amount) : "-"'),
    n('credito', '!st_item && !divergente ? icms_proprio : base * 0'),
    n('antecip', 'ufs_antecipacao.contains(uf_dest) && !st_item && uf_orig != uf_dest ? round(base * aliq_int / 100 - icms_proprio, 2) : base * 0'),
    n('st_retido', 'convenio && !divergente ? vicmsst : base * 0'),
    n('st_recolher', 'st_item && !convenio && !divergente ? st : base * 0'),
  ]
}
const CALC_FIELDS = [
  text('grupo', 'Grupo（NCM の先頭 4 桁）'), number('aliq', 'Alíquota aplicada（%）'), number('aliq_int', 'Alíquota interna do destino（%）'),
  { key: 'st_item', label: 'ST の品目', type: 'boolean' }, { key: 'convenio', label: '協定の組（ST Retido）', type: 'boolean' },
  money('icms_proprio', 'ICMS próprio'), number('mva', 'MVA original（%）'), number('mva_aj', 'MVA ajustada（%）'), money('base_st', 'Base ST'), money('st', 'ST calculado'),
  { key: 'divergente', label: '不一致', type: 'boolean' }, text('motivo_div', '不一致の理由'),
  money('credito', 'ICMS Crédito（判断の前）'), money('antecip', 'Antecipação Parcial'), money('st_retido', 'ST Retido'), money('st_recolher', 'ST a Recolher'),
]
const LINE_IN = [
  text('chave', 'Chave'), number('n_item', 'det@nItem'), text('estab', 'Estabelecimento'), { key: 'data', label: 'Data Entrada', type: 'date' },
  text('uf_orig', 'UF Origem'), text('uf_dest', 'UF do estabelecimento'), text('ncm', 'NCM'), text('orig', 'orig'),
  number('picms', 'pICMS'), money('vicms', 'vICMS'), money('vicmsst', 'vICMSST'), money('base', 'Base（vProd+vFrete+vSeg+vOutro−vDesc）'), money('vprod', 'vProd'),
]

// ---- 規則の値（版つき。1 版目はどれも 2026-12-01 から）
const V = (key, label, value) => ({ key, label, value, valid_from: '2026-12-01', version: 1 })
const RULES = [
  V('aliq_int_mg', 'Alíquota interna MG（%）', PCT('18.00')),
  V('aliq_int_ba', 'Alíquota interna BA（%）', PCT('20.50')),
  V('aliq_importado', 'Alíquota interestadual de importados（%）', PCT('4.00')),
  V('aliq_7', 'Alíquota interestadual Sul/Sudeste → N/NE/CO/ES（%）', PCT('7.00')),
  V('aliq_12', 'Alíquota interestadual nas demais operações（%）', PCT('12.00')),
  V('origens_importadas', 'orig de mercadoria importada', '1,2,3,8'),
  V('ufs_sul_sudeste', 'UFs do Sul e Sudeste (exceto ES)', 'SP,PR,SC,RS,MG,RJ'),
  V('ufs_destino_7', 'UFs de destino com 7% (N, NE, CO e ES)', 'AC,AL,AP,AM,BA,CE,DF,ES,GO,MA,MT,MS,PA,PB,PE,PI,RN,RO,RR,SE,TO'),
  V('st_grupos', 'Grupos com ST por UF de destino（UF|Grupo）', 'MG|BEBIDAS,MG|LIMPEZA,BA|BEBIDAS'),
  V('mva_mg_bebidas', 'MVA original MG BEBIDAS（%）', PCT('50.00')),
  V('mva_mg_limpeza', 'MVA original MG LIMPEZA（%）', PCT('40.00')),
  V('mva_ba_bebidas', 'MVA original BA BEBIDAS（%）', PCT('70.00')),
  V('convenios', 'Protocolos: o fornecedor retém o ST（Grupo|UF origem|UF destino）', 'BEBIDAS|SP|MG'),
  V('ufs_antecipacao', 'UFs com Antecipação Parcial', 'BA'),
  V('tolerancia_st', 'Diferença tolerada entre vICMSST e ST calculado', BRL('1.00')),
  V('venc_mg', 'Vencimento das guias MG（dia do mês seguinte）', { amount: '9', unit: 'day' }),
  V('venc_ba', 'Vencimento das guias BA（dia do mês seguinte）', { amount: '25', unit: 'day' }),
  V('zero_brl', 'Zero（para somas vazias）', BRL('0.00')),
]
const APPROVED_RULES = ['aliq_int_mg', 'aliq_int_ba', 'aliq_importado', 'aliq_7', 'aliq_12', 'ufs_destino_7', 'st_grupos', 'mva_mg_bebidas', 'mva_mg_limpeza', 'mva_ba_bebidas', 'convenios', 'ufs_antecipacao']

// ---- 判断の値（最後の判断）と、判断の後の控除。p は品目・行を指す接頭（'' か 'l.'）
const LASTDEC = (p) => `[decisao.filter(d, d.chave == ${p}chave && d.n_item == ${p}n_item)].map(ds, size(ds) == 0 ? "" : ds[size(ds) - 1].decisao)[0]`
const CRED = (p) => `(${p}divergente ? (${LASTDEC(p)} == "Crédito limitado" ? ${p}icms_proprio : ${p}base * 0) : ${p}credito)`
const IT = (p) => `item.filter(i, i.chave == ${p}chave && i.n_item == ${p}n_item)[0]`
const CANCELADA = (c) => `entrega.exists(x, x.chave == ${c} && x.doc == "procEventoNFe" && x.tpevento == "110111" && x.cstat_evento == "135")`
const DESCONHECIDA = (c) => `manifesto.exists(m, m.chave == ${c} && m.tipo == "Desconhecimento")`
const FECHADO = (e, m) => `fechamento.exists(f, f.estab == ${e} && f.mes == ${m})`

const def = {
  contract: 'sustainment/v0',
  intent: '【架空】Atacadista Rio Paranaíba の Fiscal・Almoxarifado・外部の Contador が、仕入先から届く NF-e（メールと SEFAZ の配信）を鍵ごとに一つにして取り込み、事業所の州の規則（州をまたぐ税率・州内の税率・ST の群と MVA・協定・Antecipação Parcial）を入庫の日付の版で当て、控除・ST・Antecipação Parcial を計算し、不一致を Analista の判断に回し、事業所ごと・月ごとに締めて納付の額を出すために使う',
  sections: {
    things: ['事業所（記号・名前・州・CNPJ）', '人（番号・名前・役割・事業所）'],
    commitments: ['納付（事業所・月・税目ごと。締めで決まる）'],
    facts: ['届いた XML（要約・全文・承認のない XML・取り消し。届いた道と時刻つき）', 'NF-e の品目（Clay が全文の XML から読む。鍵と det@nItem ごとに一つ）', '入庫（Almoxarifado）と入庫の行（品目ごと、入庫の日付の版で計算）', '不一致の判断（Analista Fiscal）', '受領の通知（Ciência は Clay、Desconhecimento は Analista Fiscal）', '月の締め（Gerente Fiscal）'],
    matches: [],
    norms: ['群は NCM の先頭 4 桁', '当てる税率：輸入品 4%、南・南東から北・北東・中西部と ES へ 7%、ほか 12%', '州内の税率 MG 18%・BA 20.5%', 'ST の群と MVA（受け手の州ごと）、協定の組は仕入先が預かる', 'BA の Antecipação Parcial', '不一致：pICMS が当てる税率と違う、協定の vICMSST が計算と 1.00 を超えて違う', '金額は 0.01 に、調整した MVA は百分率で小数 2 桁に四捨五入'],
    time: ['日付と時刻は America/Sao_Paulo', '規則は有効になる日つきの版。入庫の後は入庫の日付の版、入庫の前は取り込んだ日の版（見込み）', '月は入庫の日付の月。入庫のない NF-e の判断と Desconhecimento は取り込んだ月', '納付の期日は MG 翌月 9 日・BA 翌月 25 日、土日なら直前の金曜'],
    intake: ['仕入先のメールの XML（Clay が読む）', 'SEFAZ の配信（Distribuição DF-e。会社の受け取りの道具が Webhook で渡す）', '品目の行（Clay が全文の XML から読む。列の名前は XML のパス）'],
    approvals: ['取り込み・Ciência・規則の当てはめ・計算・不一致の検出・納付の額：Clay が規程で', '入庫：その事業所の Almoxarifado', '不一致の判断と Desconhecimento：その事業所の Analista Fiscal（理由つき）', '規則の新しい版：Contador が出し、Gerente Fiscal が確定（出した人と Clay は確定できない）', '月の締め：Gerente Fiscal'],
  },
  types: [
    { key: 'unidade', label: '事業所', kind: 'place', fields: [text('code', '記号'), text('name', '名前'), text('uf', '州'), text('cnpj', 'CNPJ')] },
    { key: 'pessoa', label: '人', kind: 'party', fields: [text('num', '番号'), text('name', '名前'), text('role', '役割'), text('estab', '事業所（記号。両方なら UDI,FSA）')] },
    { key: 'entrega', label: '届いた XML', kind: 'document', fields: [
      { key: 'received_at', label: '受け取った時刻', type: 'datetime' },
      { key: 'doc', label: 'XML の種類', type: 'choice', options: ['resNFe', 'nfeProc', 'NFe', 'procEventoNFe'] },
      text('chave', 'Chave（44 桁）'), text('cstat', 'cStat'), text('nprot', 'nProt'), text('dest_cnpj', 'dest/CNPJ'), text('dest_lido', 'dest/CNPJ（宛先の検査に読んだ値）'),
      money('vnf', 'vNF'), text('csit', 'cSitNFe'), text('tpevento', 'tpEvento'), { key: 'dhevento', label: 'dhEvento', type: 'datetime' }, text('cstat_evento', 'cStat do evento'),
      text('estab', '事業所（記号）'), { key: 'autorizado', label: '承認された全文', type: 'boolean' },
    ] },
    { key: 'item', label: 'NF-e の品目', kind: 'fact', fields: [
      text('chave', 'Chave'), number('n_item', 'det@nItem'), text('nnf', 'nNF'), text('serie', 'série'), { key: 'dhemi', label: 'dhEmi', type: 'datetime' },
      text('emit_cnpj', 'emit/CNPJ'), text('emit_nome', 'emit/xNome'), text('uf_orig', 'emit/enderEmit/UF'), text('dest_cnpj', 'dest/CNPJ'), money('vnf', 'vNF'),
      text('xprod', 'xProd'), text('ncm', 'NCM'), number('qcom', 'qCom'), money('vuncom', 'vUnCom'), money('vprod', 'vProd'),
      money('vfrete', 'vFrete'), money('vseg', 'vSeg'), money('voutro', 'vOutro'), money('vdesc', 'vDesc'),
      text('orig', 'orig'), text('cst', 'CST'), money('vbc', 'vBC'), number('picms', 'pICMS'), money('vicms', 'vICMS'),
      number('pmvast', 'pMVAST'), money('vbcst', 'vBCST'), money('vicmsst', 'vICMSST'),
      { key: 'recebido', label: '取り込んだ日', type: 'date' }, text('arquivo', '読んだファイル（sha256・道）'),
      text('estab', '事業所（記号）'), text('uf_dest', '事業所の州'), money('base', 'Base'),
      ...CALC_FIELDS,
    ] },
    { key: 'entrada', label: '入庫', kind: 'fact', fields: [
      text('chave', 'Chave'), { key: 'data', label: '入庫の日付', type: 'date' }, { key: 'registrado_em', label: '記録した時刻', type: 'datetime' },
      text('estab', '事業所（記号）'), money('total', '品目の vProd の和'),
    ] },
    { key: 'linha', label: '入庫の行（品目ごと、入庫の日付の版で計算）', kind: 'fact', fields: [
      { key: 'entrada', label: '入庫', type: 'ref', ref: 'entrada' }, ...LINE_IN, ...CALC_FIELDS,
    ] },
    { key: 'decisao', label: '不一致の判断', kind: 'fact', fields: [
      text('chave', 'Chave'), number('n_item', 'det@nItem'), { key: 'decisao', label: '判断', type: 'choice', options: ['Crédito limitado', 'Recusar'] },
      text('motivo', '理由'), { key: 'decidido_em', label: '判断した時刻', type: 'datetime' }, text('estab', '事業所（記号）'), text('mes', '属する月'),
    ] },
    { key: 'manifesto', label: '受領の通知', kind: 'fact', fields: [
      text('chave', 'Chave'), { key: 'tipo', label: '通知', type: 'choice', options: ['Ciência', 'Desconhecimento'] }, text('motivo', '理由'),
      { key: 'registrado_em', label: '記録した時刻', type: 'datetime' }, text('estab', '事業所（記号）'), text('mes', '属する月'),
    ] },
    { key: 'fechamento', label: '月の締め', kind: 'fact', fields: [
      text('estab', '事業所（記号）'), text('mes', '月（yyyy-MM）'), { key: 'fechado_em', label: '締めた時刻', type: 'datetime' }, text('por', '締めた人（番号）'),
      money('st_recolher', 'ST a Recolher の和'), money('antecip', 'Antecipação Parcial の和'), money('total', '納付の和'),
    ] },
    { key: 'guia', label: '納付', kind: 'commitment', fields: [
      { key: 'fechamento', label: '締め', type: 'ref', ref: 'fechamento' }, text('estab', '事業所（記号）'), text('mes', '月'), text('tributo', 'Tributo'),
      money('valor', 'Valor'), { key: 'vencimento', label: 'Vencimento', type: 'date' }, number('nfe', 'もとになった NF-e の数'),
    ] },
  ],
  norms: [
    ...RULES,

    // 届いた XML：事業所、承認された全文か。会社の事業所宛てでないものは主張にしない
    { key: 'entrega_estab', on: 'entrega', derive: 'estab', version: 1, expr: 'unidade.exists(u, u.cnpj == dest_cnpj) ? unidade.filter(u, u.cnpj == dest_cnpj)[0].code : "-"' },
    { key: 'entrega_autorizado', on: 'entrega', derive: 'autorizado', version: 1, expr: 'doc == "nfeProc" && has(cstat) && cstat == "100"' },
    // 断るときに読んだ dest/CNPJ を答えに出すため、読んだ値（dest_lido）を規範が埋める値と比べる形にする：
    // 会社の事業所宛てなら同じ値、そうでなければ別の値を埋め、答えに「規範では…、渡された値は 36229471000113」と出る
    { key: 'entrega_dest', label: 'dest/CNPJ は会社の事業所の CNPJ でなければならない（他社宛ての XML は受け取らない）', on: 'entrega', derive: 'dest_lido', refuse: true, version: 1,
      expr: 'unidade.exists(u, u.cnpj == dest_cnpj) ? dest_cnpj : "CNPJ de um estabelecimento da empresa"' },
    // 読んだ宛先が空でも断るように、検査だけの規範も残す
    { key: 'entrega_dest_empresa', label: 'dest/CNPJ が会社の事業所のどれでもない XML は受け取らない', on: 'entrega', refuse: true, version: 1, expr: 'unidade.exists(u, u.cnpj == dest_cnpj)' },

    // 品目：承認された全文からだけ。見込みの計算は取り込んだ日の版
    { key: 'item_autorizado', label: '品目は、承認された全文（nfeProc・cStat 100）が届いた NF-e からだけ', on: 'item', refuse: true, version: 1,
      expr: 'entrega.exists(d, d.chave == chave && d.autorizado)' },
    { key: 'item_dest', label: 'dest/CNPJ が会社の事業所のどれでもない品目は受け取らない', on: 'item', refuse: true, version: 1, expr: 'unidade.exists(u, u.cnpj == dest_cnpj)' },
    ...calc('item', [
      { key: 'item_estab', on: 'item', derive: 'estab', version: 1, expr: 'unidade.filter(u, u.cnpj == dest_cnpj)[0].code' },
      { key: 'item_uf_dest', on: 'item', derive: 'uf_dest', version: 1, expr: 'unidade.filter(u, u.cnpj == dest_cnpj)[0].uf' },
      { key: 'item_base', on: 'item', derive: 'base', version: 1, expr: 'vprod + vfrete + vseg + voutro - vdesc' },
    ]),
    { key: 'item_pendente', label: '確認待ち：不一致（その事業所の Analista Fiscal の判断を待つ。判断が出るまで控除と ST は台帳に入らない）', on: 'item', version: 1,
      expr: `!divergente || decisao.exists(d, d.chave == chave && d.n_item == n_item) || ${CANCELADA('chave')} || ${DESCONHECIDA('chave')}` },

    // 入庫：承認された全文があり、取り消されておらず、Desconhecimento でなく、入庫の月を締めていない NF-e に一度だけ
    { key: 'entrada_estab', on: 'entrada', derive: 'estab', version: 1, expr: 'item.filter(i, i.chave == chave)[0].estab' },
    { key: 'entrada_total', on: 'entrada', derive: 'total', version: 1, expr: `sum([${ZERO}] + item.filter(i, i.chave == chave).map(i, i.vprod))` },
    { key: 'entrada_autorizada', label: '入庫は、承認された全文が届いた NF-e にだけ記録できる', on: 'entrada', refuse: true, version: 1,
      expr: 'entrega.exists(d, d.chave == chave && d.autorizado) && item.exists(i, i.chave == chave)' },
    { key: 'entrada_cancelada', label: '取り消された NF-e（tpEvento 110111・cStat 135）には入庫を記録できない', on: 'entrada', refuse: true, version: 1, expr: `!${CANCELADA('chave')}` },
    { key: 'entrada_desconhecida', label: 'Desconhecimento を記録した NF-e には入庫を記録できない', on: 'entrada', refuse: true, version: 1, expr: `!${DESCONHECIDA('chave')}` },
    { key: 'entrada_fechado', label: '締めた月（事業所・入庫の日付の月）には入庫を記録できない', on: 'entrada', refuse: true, version: 1, expr: `!${FECHADO('estab', MES('data'))}` },
    { key: 'entrada_uma', label: '入庫は NF-e ごとに一度', on: 'entrada', refuse: true, version: 1, expr: 'size(entrada.filter(e, e.chave == chave)) == 0' },

    // 入庫の行：入庫の日付の版で同じ式
    ...calc('linha', []),

    // 不一致の判断：理由つき、不一致の品目にだけ、属する月を締めていないこと
    { key: 'decisao_estab', on: 'decisao', derive: 'estab', version: 1, expr: 'item.filter(i, i.chave == chave)[0].estab' },
    { key: 'decisao_mes', on: 'decisao', derive: 'mes', version: 1,
      expr: `entrada.exists(e, e.chave == chave) ? [entrada.filter(e, e.chave == chave)[0].data].map(d, ${MES('d')})[0] : [item.filter(i, i.chave == chave)[0].recebido].map(d, ${MES('d')})[0]` },
    { key: 'decisao_motivo', label: '判断には理由の文が要る', on: 'decisao', refuse: true, version: 1, expr: 'has(motivo) && size(motivo) > 0' },
    { key: 'decisao_alvo', label: '判断は不一致の品目にだけ', on: 'decisao', refuse: true, version: 1, expr: 'item.exists(i, i.chave == chave && i.n_item == n_item && i.divergente)' },
    { key: 'decisao_fechado', label: '判断が属する月（入庫の月、入庫がなければ取り込んだ月）を締めた後は、判断を足すことも変えることもできない', on: 'decisao', refuse: true, version: 1, expr: `!${FECHADO('estab', 'mes')}` },

    // 受領の通知
    { key: 'manifesto_estab', on: 'manifesto', derive: 'estab', version: 1, expr: 'entrega.filter(d, d.chave == chave)[0].estab' },
    { key: 'manifesto_mes', on: 'manifesto', derive: 'mes', version: 1, expr: `[entrega.filter(d, d.chave == chave)[0].received_at].map(d, ${MES('d')})[0]` },
    { key: 'manifesto_motivo', label: 'Desconhecimento には理由の文が要る', on: 'manifesto', refuse: true, version: 1, expr: 'tipo != "Desconhecimento" || (has(motivo) && size(motivo) > 0)' },
    { key: 'manifesto_ciencia', label: 'Ciência は、全文が届いていない要約にだけ（Clay の規程）', on: 'manifesto', refuse: true, version: 1,
      expr: 'tipo != "Ciência" || (entrega.exists(d, d.chave == chave && d.doc == "resNFe") && !entrega.exists(d, d.chave == chave && d.doc == "nfeProc"))' },
    { key: 'manifesto_entrada', label: '入庫を記録した NF-e には Desconhecimento を記録できない', on: 'manifesto', refuse: true, version: 1, expr: 'tipo != "Desconhecimento" || !entrada.exists(e, e.chave == chave)' },
    { key: 'manifesto_fechado', label: '締めた月（取り込んだ月）には Desconhecimento を記録できない', on: 'manifesto', refuse: true, version: 1, expr: `tipo != "Desconhecimento" || !${FECHADO('estab', 'mes')}` },

    // 月の締め：その月の末日までに取り込んだ NF-e がどれも片付き、その月に入庫した品目の不一致に判断があること
    { key: 'fechamento_notas', label: '締めるには、その月の末日までに取り込んだ NF-e のどれもが、入庫・Desconhecimento・取り消しのどれかを持つこと', on: 'fechamento', refuse: true, version: 1,
      expr: `entrega.filter(d, d.estab == estab && d.doc != "procEventoNFe" && d.received_at < ${NEXT('mes')}).all(d, entrada.exists(e, e.chave == d.chave) || ${DESCONHECIDA('d.chave')} || ${CANCELADA('d.chave')})` },
    { key: 'fechamento_divergencias', label: '締めるには、その月に入庫した品目の不一致のどれにも判断があること', on: 'fechamento', refuse: true, version: 1,
      expr: `linha.filter(l, l.estab == estab && ${MES('l.data')} == mes && l.divergente).all(l, decisao.exists(d, d.chave == l.chave && d.n_item == l.n_item))` },
    { key: 'fechamento_uma', label: '事業所の月は一度だけ締める', on: 'fechamento', refuse: true, version: 1, expr: `size(fechamento.filter(f, f.estab == estab && f.mes == mes)) == 0` },
    { key: 'fechamento_st', on: 'fechamento', derive: 'st_recolher', version: 1, expr: `sum([${ZERO}] + linha.filter(l, l.estab == estab && ${MES('l.data')} == mes).map(l, l.st_recolher))` },
    { key: 'fechamento_ap', on: 'fechamento', derive: 'antecip', version: 1, expr: `sum([${ZERO}] + linha.filter(l, l.estab == estab && ${MES('l.data')} == mes).map(l, l.antecip))` },
    { key: 'fechamento_total', on: 'fechamento', derive: 'total', version: 1, expr: 'st_recolher + antecip' },

    // 納付：期日（翌月の決まった日。土日なら直前の金曜）と、もとになった NF-e の数
    { key: 'guia_vencimento', on: 'guia', derive: 'vencimento', version: 1,
      expr: `[addDays(addMonths(mes + "-01", 1), int((unidade.filter(u, u.code == estab)[0].uf == "MG" ? venc_mg : venc_ba).amount) - 1)].map(v, v.getDayOfWeek() == 6 ? addDays(v, -1) : v.getDayOfWeek() == 0 ? addDays(v, -2) : v)[0]` },
    { key: 'guia_nfe', on: 'guia', derive: 'nfe', version: 1,
      expr: `size(entrada.filter(e, e.estab == estab && ${MES('e.data')} == mes && linha.exists(l, l.chave == e.chave && (tributo == "ICMS-ST" ? l.st_recolher : l.antecip).amount > 0)))` },
  ],
  intakes: [
    { key: 'nfe_email', label: '仕入先のメールで届く XML（Clay が読む）', reads: 'file', type: 'entrega', currency: 'BRL',
      columns: {
        received_at: 'X-Recebido-Em',
        doc: 'XML の根の要素（resNFe / nfeProc / NFe / procEventoNFe）',
        chave: 'protNFe/infProt/chNFe（なければ NFe/infNFe@Id の数字、resNFe/chNFe、evento/infEvento/chNFe）',
        cstat: 'protNFe/infProt/cStat', nprot: 'protNFe/infProt/nProt', dest_cnpj: 'dest/CNPJ', dest_lido: 'dest/CNPJ', vnf: 'total/ICMSTot/vNF',
        csit: 'resNFe/cSitNFe', tpevento: 'evento/infEvento/tpEvento', dhevento: 'evento/infEvento/dhEvento', cstat_evento: 'retEvento/infEvento/cStat',
      } },
    { key: 'nfe_dfe', label: 'SEFAZ の配信（Distribuição DF-e。会社の受け取りの道具が渡す）', reads: 'file', type: 'entrega', currency: 'BRL',
      trigger: { on: 'webhook' },
      columns: {
        received_at: 'distDFe@recebido',
        doc: 'distDFe の中の XML の根の要素（resNFe / nfeProc / NFe / procEventoNFe）',
        chave: 'protNFe/infProt/chNFe（なければ resNFe/chNFe、evento/infEvento/chNFe）',
        cstat: 'protNFe/infProt/cStat', nprot: 'protNFe/infProt/nProt', dest_cnpj: 'dest/CNPJ（なければ distDFe@cnpjConsulta）', dest_lido: 'dest/CNPJ（なければ distDFe@cnpjConsulta）', vnf: 'total/ICMSTot/vNF（要約は resNFe/vNF）',
        csit: 'resNFe/cSitNFe', tpevento: 'evento/infEvento/tpEvento', dhevento: 'evento/infEvento/dhEvento', cstat_evento: 'retEvento/infEvento/cStat',
      } },
    { key: 'itens_xml', label: 'NF-e の品目（Clay が承認された全文の XML から det ごとに読む。同じ鍵と det@nItem は一度だけ）', type: 'item', currency: 'BRL',
      columns: {
        chave: 'protNFe/infProt/chNFe', n_item: 'det@nItem', nnf: 'ide/nNF', serie: 'ide/serie', dhemi: 'ide/dhEmi',
        emit_cnpj: 'emit/CNPJ', emit_nome: 'emit/xNome', uf_orig: 'emit/enderEmit/UF', dest_cnpj: 'dest/CNPJ', vnf: 'total/ICMSTot/vNF',
        xprod: 'prod/xProd', ncm: 'prod/NCM', qcom: 'prod/qCom', vuncom: 'prod/vUnCom', vprod: 'prod/vProd',
        vfrete: 'prod/vFrete', vseg: 'prod/vSeg', voutro: 'prod/vOutro', vdesc: 'prod/vDesc',
        orig: 'ICMS/orig', cst: 'ICMS/CST', vbc: 'ICMS/vBC', picms: 'ICMS/pICMS', vicms: 'ICMS/vICMS',
        pmvast: 'ICMS/pMVAST', vbcst: 'ICMS/vBCST', vicmsst: 'ICMS/vICMSST',
        recebido: 'recebido', arquivo: 'arquivo',
      },
      row_key: ['chave', 'n_item'], occurred: 'recebido' },
  ],
  approvals: [
    { key: 'unidade_confirm', label: '事業所', type: 'unidade', steps: [{ label: 'Diretoria', role: 'owner' }] },
    { key: 'pessoa_confirm', label: '人', type: 'pessoa', steps: [{ label: 'Diretoria', role: 'owner' }] },
    { key: 'entrega_confirm', label: '届いた XML', type: 'entrega', steps: [{ label: '取り込み（Clay の規程）', role: 'member', ai: true }] },
    { key: 'item_confirm', label: 'NF-e の品目と計算', type: 'item', steps: [{ label: '規則の当てはめと計算（Clay の規程）', role: 'member', ai: true }] },
    { key: 'entrada_confirm', label: '入庫', type: 'entrada', steps: [{ label: 'Almoxarifado do estabelecimento', role: 'member' }] },
    { key: 'decisao_confirm', label: '不一致の判断', type: 'decisao', steps: [{ label: 'Analista Fiscal do estabelecimento', role: 'member' }] },
    { key: 'manifesto_confirm', label: '受領の通知', type: 'manifesto', steps: [
      { label: 'Ciência（Clay の規程）', role: 'member', ai: true, when: 'tipo == "Ciência"' },
      { label: 'Analista Fiscal do estabelecimento', role: 'member', when: 'tipo == "Desconhecimento"' },
    ] },
    { key: 'fechamento_confirm', label: '月の締め', type: 'fechamento', steps: [{ label: 'Gerente Fiscal', role: 'owner' }] },
  ],
  norm_approvals: APPROVED_RULES.map((norm) => ({ key: `${norm}_versao`, label: `${norm} の新しい版（Contador が出し、Gerente Fiscal が確定）`, norm, steps: [{ label: 'Gerente Fiscal', role: 'owner', not_by: ['claimant'] }] })),
  matches: [],
  allocations: [
    { key: 'entrada_linhas', label: '入庫を品目ごとの行に（入庫の日付の版で計算）', from: 'entrada', amount: 'total', to: 'linha', into: 'vprod', ref: 'entrada',
      lines: 'item.filter(i, i.chave == chave).map(i, {"chave": i.chave, "n_item": i.n_item, "estab": i.estab, "data": data, "uf_orig": i.uf_orig, "uf_dest": i.uf_dest, "ncm": i.ncm, "orig": i.orig, "picms": i.picms, "vicms": i.vicms, "vicmsst": has(i.vicmsst) ? i.vicmsst : i.vprod * 0, "base": i.base, "vprod": i.vprod})' },
    { key: 'fechamento_guias', label: '締めた月の納付（額が 0 でない税目だけ）', from: 'fechamento', amount: 'total', to: 'guia', into: 'valor', ref: 'fechamento',
      lines: '[{"estab": estab, "mes": mes, "tributo": "ICMS-ST", "valor": st_recolher}, {"estab": estab, "mes": mes, "tributo": "Antecipação Parcial", "valor": antecip}].filter(g, g.valor.amount != 0)' },
  ],
  views: [],
  closings: [],
  subjects: [
    { key: 'nfe', label: 'NF-e（届いた XML・品目・入庫と行・判断・受領の通知）', type: 'entrega', by: ['chave'], related: [
      { type: 'item', on: { chave: 'chave' } },
      { type: 'entrada', on: { chave: 'chave' } },
      { type: 'decisao', on: { chave: 'chave' } },
      { type: 'manifesto', on: { chave: 'chave' } },
    ] },
  ],
}

// ---- 報告
const M = MES('as_of')
const livro = (estab) => ({
  key: `livro_${estab.toLowerCase()}`, label: `入庫の帳簿 ${estab}（見る日の月に入庫した品目。事業所は渡せないので事業所ごとの射影）`, type: 'linha',
  where: `estab == "${estab}" && ${MES('data')} == ${M}`,
  columns: {
    Estabelecimento: 'estab', Data_Entrada: 'data', Numero: `${IT('')}.nnf`, Item: 'string(n_item)', UF_Origem: 'uf_orig', NCM: 'ncm', Grupo: 'grupo',
    Valor_Produto: 'vprod', Aliquota_XML: 'picms', Aliquota_Aplicada: 'aliq', ICMS_Destacado: 'vicms', ICMS_Credito: CRED(''),
    MVA_Ajustada: 'st_item ? mva_aj : ""', Base_ST: 'st_item ? base_st : ""', ST_Retido: 'st_retido', ST_a_Recolher: 'st_recolher', Antecipacao_Parcial: 'antecip',
    Decisao: `divergente ? ${LASTDEC('')} : ""`,
  },
  order: [{ column: 'Data_Entrada' }, { column: 'Numero' }, { column: 'Item' }],
  export: { places: 2, columns: [
    { column: 'Estabelecimento' }, { column: 'Data_Entrada', name: 'Data Entrada' }, { column: 'Numero', name: 'Número' }, { column: 'Item' }, { column: 'UF_Origem', name: 'UF Origem' },
    { column: 'NCM' }, { column: 'Grupo' }, { column: 'Valor_Produto', name: 'Valor Produto' }, { column: 'Aliquota_XML', name: 'Alíquota XML' }, { column: 'Aliquota_Aplicada', name: 'Alíquota Aplicada' },
    { column: 'ICMS_Destacado', name: 'ICMS Destacado' }, { column: 'ICMS_Credito', name: 'ICMS Crédito' }, { column: 'MVA_Ajustada', name: 'MVA Ajustada' }, { column: 'Base_ST', name: 'Base ST' },
    { column: 'ST_Retido', name: 'ST Retido' }, { column: 'ST_a_Recolher', name: 'ST a Recolher' }, { column: 'Antecipacao_Parcial', name: 'Antecipação Parcial' }, { column: 'Decisao', name: 'Decisão' },
  ] },
})
const L = `linha.filter(l, l.estab == code && ${MES('l.data')} == ${M})`
const F = `fechamento.filter(f, f.estab == code && f.mes == ${M})`
const LAST_MAN = `[manifesto.filter(m, m.chave == chave)].map(ms, size(ms) == 0 ? "" : ms[size(ms) - 1].tipo)[0]`
const IT0 = 'item.filter(i, i.chave == chave)[0]'
def.views = [
  livro('UDI'), livro('FSA'),
  { key: 'apuracao', label: '月の集計（見る日の月）', type: 'unidade',
    where: `entrada.exists(e, e.estab == code && ${MES('e.data')} == ${M})`,
    columns: {
      Estabelecimento: 'code', Mes: M,
      NFe: `string(size(entrada.filter(e, e.estab == code && ${MES('e.data')} == ${M})))`,
      Creditos: `sum([${ZERO}] + ${L}.map(l, ${CRED('l.')} + l.antecip))`,
      ST_Retido: `sum([${ZERO}] + ${L}.map(l, l.st_retido))`,
      ST_a_Recolher: `sum([${ZERO}] + ${L}.map(l, l.st_recolher))`,
      Antecipacao_Parcial: `sum([${ZERO}] + ${L}.map(l, l.antecip))`,
      Fechado_Em: `[${F}].map(fs, size(fs) == 0 ? "" : fs[0].fechado_em)[0]`,
      Fechado_Por: `[${F}].map(fs, size(fs) == 0 ? "" : pessoa.filter(p, p.num == fs[0].por)[0].name)[0]`,
    },
    order: [{ column: 'Estabelecimento' }],
    export: { places: 2, columns: [
      { column: 'Estabelecimento' }, { column: 'Mes', name: 'Mês' }, { column: 'NFe', name: 'NF-e' }, { column: 'Creditos', name: 'Créditos' }, { column: 'ST_Retido', name: 'ST Retido' },
      { column: 'ST_a_Recolher', name: 'ST a Recolher' }, { column: 'Antecipacao_Parcial', name: 'Antecipação Parcial' }, { column: 'Fechado_Em', name: 'Fechado Em' }, { column: 'Fechado_Por', name: 'Fechado Por' },
    ] } },
  { key: 'guias', label: '納付（見る日の月）', type: 'guia', where: `mes == ${M}`,
    columns: { Estabelecimento: 'estab', Mes: 'mes', Tributo: 'tributo', Valor: 'valor', Vencimento: 'vencimento', NFe: 'string(nfe)' },
    order: [{ column: 'Estabelecimento' }, { column: 'Tributo' }],
    export: { places: 2, columns: [{ column: 'Estabelecimento' }, { column: 'Mes', name: 'Mês' }, { column: 'Tributo' }, { column: 'Valor' }, { column: 'Vencimento' }, { column: 'NFe', name: 'NF-e' }] } },
  { key: 'notas', label: '受け取った NF-e（取り込んだすべて。NF-e ごとに最初に届いた XML の行）', type: 'entrega',
    where: 'doc != "procEventoNFe" && !entrega.exists(x, x.chave == chave && x.doc != "procEventoNFe" && x.received_at < received_at)',
    columns: {
      Estabelecimento: 'estab', Chave: 'chave', Numero: `${IT0}.nnf`, Emitente: `${IT0}.emit_nome`, Emissao: `${IT0}.dhemi`, Valor_NF: `${IT0}.vnf`,
      Entregas: 'string(size(entrega.filter(x, x.chave == chave && x.doc != "procEventoNFe")))',
      Manifestacao: LAST_MAN,
      Situacao: `${CANCELADA('chave')} ? "Cancelada" : ${DESCONHECIDA('chave')} ? "Desconhecida" : entrada.exists(e, e.chave == chave) ? "Escriturada" : "Aguardando"`,
      Data_Entrada: '[entrada.filter(e, e.chave == chave)].map(es, size(es) == 0 ? "" : es[0].data)[0]',
    },
    order: [{ column: 'Estabelecimento' }, { column: 'Emissao' }],
    export: { places: 2, columns: [
      { column: 'Estabelecimento' }, { column: 'Chave' }, { column: 'Numero', name: 'Número' }, { column: 'Emitente' }, { column: 'Emissao', name: 'Emissão' }, { column: 'Valor_NF', name: 'Valor NF' },
      { column: 'Entregas' }, { column: 'Manifestacao', name: 'Manifestação' }, { column: 'Situacao', name: 'Situação' }, { column: 'Data_Entrada', name: 'Data Entrada' },
    ] } },
  { key: 'pendencias', label: '締めの前に片付いていないもの（見る日の月、事業所ごと）', type: 'entrega',
    where: `doc != "procEventoNFe" && received_at < ${NEXT(M)} && !entrega.exists(x, x.chave == chave && x.doc != "procEventoNFe" && x.received_at < received_at) && !(entrada.exists(e, e.chave == chave) && !linha.exists(l, l.chave == chave && l.divergente && !decisao.exists(d, d.chave == l.chave && d.n_item == l.n_item))) && !${DESCONHECIDA('chave')} && !${CANCELADA('chave')}`,
    columns: {
      Estabelecimento: 'estab', Chave: 'chave', Numero: `${IT0}.nnf`,
      Falta: 'entrada.exists(e, e.chave == chave) ? "Decisão de divergência" : "Entrada, Desconhecimento ou cancelamento"',
    },
    order: [{ column: 'Estabelecimento' }, { column: 'Numero' }] },
]

writeFileSync(join(HERE, 'function.json'), JSON.stringify(def, null, 2) + '\n')
console.log('function.json', def.types.length, 'types', def.norms.length, 'norms', def.views.length, 'views')
