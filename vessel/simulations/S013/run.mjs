#!/usr/bin/env node
// S013 の組み立てを、器の入口（CLI --profile sim、area sustainment のコマンドだけ）で、scenario の時刻の順に流す。
// このトークンは Space の持ち主のものだが、台帳には AI（Clay）として記録される。人の操作（Almoxarifado の入庫、
// Analista Fiscal の判断と Desconhecimento、Gerente Fiscal の規則の版の確定と月の締め）は人として流せない（ELE_GAP-024）。
// 人が記録する事実（入庫・判断・Desconhecimento・締め）は Clay の主張として入れ（確定しない）、人の段階では Clay の確定が断られることを確かめる。
// 使い方: node vessel/simulations/S013/run.mjs <step>   （先に define.mjs と data.mjs）
//   setup / publish / draft / readback / run <from> <to> / at <time> / view <key> <day> [csv] / exceptions / list <type> [all] / history <id> / subject <key> <value>
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sim, one, show, flat } from './lib.mjs'
import { ARRIVALS, NFE, fileName } from './data.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const IDS = join(HERE, 'ids.json')
const ids = existsSync(IDS) ? JSON.parse(readFileSync(IDS, 'utf8')) : {}
const save = () => writeFileSync(IDS, JSON.stringify(ids, null, 2) + '\n')
const FN = () => ids.functionId
const definition = () => { const { contract, ...def } = JSON.parse(readFileSync(join(HERE, 'function.json'), 'utf8')); return def }
const LOOP = JSON.parse(readFileSync(join(HERE, '../../loop.json'), 'utf8'))

const records = (type, all) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, ...(all ? [] : ['--current']), '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const put = (label, type, day, fields, note) => {
  const r = sim('assert-sustainment-record', FN(), '--type-key', type, '--occurred-on', day, '--note', `S013：${note}`, '--fields', JSON.stringify(fields))
  console.log(`  ${label}:`, r.ok ? 'claimed ' + JSON.stringify(r.body.data).slice(0, 300) : 'refused — ' + one(r.body).slice(0, 900))
  return r.ok ? r.body.data.ids?.[0] ?? r.body.data.id : null
}
const tryConfirm = (label, id, note) => {
  const c = sim('confirm-sustainment-record', id, '--note', `S013：${note}`)
  console.log(`  ${label}:`, c.ok ? 'confirmed' : 'refused — ' + one(c.body).slice(0, 600))
  return c.ok
}
const byChave = (type, k) => records(type).filter((x) => x.fields.chave === NFE[k].chave)

// 届いた XML：取り込み口（道ごと）で Clay が読み、主張にする。承認された全文なら、Clay が品目を行にして取り込む
function arrive(t, route, k, kind) {
  const file = fileName(t, route, k, kind)
  const bytes = readFileSync(join(HERE, 'data', file))
  const intake = route === 'mail' ? 'nfe_email' : 'nfe_dfe'
  const key = `entrega:${file}`
  if (!ids[key]) {
    const r = sim('ingest-sustainment-file', FN(), '--intake', intake, '--base64', bytes.toString('base64'), '--name', file, '--mime-type', route === 'mail' ? 'message/rfc822' : 'text/xml', '--note', `S013：${route === 'mail' ? 'メール' : '配信'}で ${k} の ${kind} が届く（${t}）`)
    show(`  ${t} ${route} ${k} ${kind} を Clay が読む`, r, 900)
    if (!r.ok) { ids[key] = 'refused'; save(); return }
    ids[key] = r.body.data.ids?.[0] ?? r.body.data.id
    save()
  }
  if (ids[key] === 'refused') return
  const rec = records('entrega', true).find((x) => x.id === ids[key])
  if (rec) {
    console.log(`   entrega doc=${rec.fields.doc} chave=${rec.fields.chave} cstat=${rec.fields.cstat ?? ''} nprot=${rec.fields.nprot ?? ''} estab=${rec.fields.estab} autorizado=${rec.fields.autorizado} received=${rec.fields.received_at} needs_check=${rec.evidence?.needs_check ?? false} unsure=${JSON.stringify(rec.evidence?.unsure ?? [])}`)
    if (rec.stage === 'claim') tryConfirm(`   Clay が届いた XML を確定（取り込みの規程）`, rec.id, '取り込み（Clay の規程）')
  }
  if (kind === 'res') {
    // 全文が届いていない要約には、Clay が規程で Ciência を記録する（規範 manifesto_ciencia が、全文の後の要約を断る）
    const id = put(`Ciência ${k}（Clay の規程）`, 'manifesto', t.slice(0, 10), { chave: NFE[k].chave, tipo: 'Ciência', registrado_em: t }, `${k} の要約に Ciência（Clay の規程）`)
    if (id) tryConfirm(`   Clay が Ciência ${k} を確定`, id, 'Ciência（Clay の規程）')
  }
  if (kind === 'full' || kind === 'raw') items(t, route, k, file, sha(bytes))
}
const sha = (b) => createHash('sha256').update(b).digest('hex')
function items(t, route, k, file, digest) {
  const rows = JSON.parse(readFileSync(join(HERE, 'data', `items-${k}.json`), 'utf8')).map((r) => ({ ...r, recebido: t.slice(0, 10), arquivo: `${route} ${file} sha256:${digest}` }))
  const r = sim('ingest-sustainment-records', FN(), '--intake', 'itens_xml', '--rows', JSON.stringify(rows), '--note', `S013：Clay が ${k} の XML（${file}）の det を行にする`)
  if (!r.ok) { console.log(`  品目 ${k}（${route}）:`, 'refused — ' + one(r.body).slice(0, 900)); return }
  const d = r.body.data
  console.log(`  品目 ${k}（${route}）:`, JSON.stringify({ inserted: d.inserted, skipped: d.skipped, restated: d.restated, problems: d.problems ?? d.errors }).slice(0, 900))
  for (const x of byChave('item', k).filter((x) => x.stage === 'claim')) tryConfirm(`   Clay が品目 ${k} ${x.fields.n_item} の計算を確定（規程）`, x.id, '規則の当てはめと計算（Clay の規程）')
  for (const x of byChave('item', k)) console.log(`   item ${k}/${x.fields.n_item} ${x.fields.estab} ${x.fields.grupo} aliq=${x.fields.aliq} mva_aj=${x.fields.mva_aj} base_st=${flat(x.fields.base_st)} st=${flat(x.fields.st)} cred=${flat(x.fields.credito)} ap=${flat(x.fields.antecip)} div=${x.fields.divergente} ${x.fields.motivo_div} read=${JSON.stringify(x.evidence?.norms?.read ?? null).slice(0, 200)}`)
}
const entrada = (who, k, data, at, label) => {
  const id = put(`${label ?? 'Entrada'} ${k} ${data}（${who}、Clay が代わりに記録）`, 'entrada', data, { chave: NFE[k].chave, data, registrado_em: at }, `${who} が ${k} の入庫を ${data} で記録する（Clay が代わりに記録する）`)
  if (id) {
    ids[`entrada:${k}`] = id; save()
    const e = records('entrada').find((x) => x.id === id)
    console.log(`   entrada ${k} estab=${e?.fields.estab} total=${flat(e?.fields.total)}`)
    for (const a of e?.allocations ?? e?.evidence?.allocations ?? []) for (const l of a.lines ?? []) console.log(`    line ${l.fields?.n_item} ${l.fields?.grupo} aliq=${l.fields?.aliq} mva_aj=${l.fields?.mva_aj} base_st=${flat(l.fields?.base_st)} st=${flat(l.fields?.st)} ret=${flat(l.fields?.st_retido)} rec=${flat(l.fields?.st_recolher)} cred=${flat(l.fields?.credito)} ap=${flat(l.fields?.antecip)} div=${l.fields?.divergente} read=${JSON.stringify(l.norms?.read ?? null)}`)
    tryConfirm(`   Clay が ${k} の入庫を確定しようとする（Almoxarifado の段階）`, id, 'Clay が入庫を確定しようとする')
  }
  return id
}
const view = (key, day, csv) => {
  const r = sim('get-sustainment-projection', FN(), '--view', key, '--day', day, ...(csv ? ['--format', 'csv'] : []))
  if (!r.ok) { console.log(key, day, one(r.body).slice(0, 2500)); return null }
  if (csv) { console.log(`== ${key} ${day} csv\n${r.body.data.csv}`); return r.body.data.csv }
  const v = r.body.data.view
  console.log(`== ${key} ${day}`)
  for (const row of v.rows ?? []) console.log(' ', Object.entries(row.columns).map(([k, x]) => `${k}=${flat(x)}`).join(' '), row.unevaluated ? 'UNEVALUATED ' + JSON.stringify(row.unevaluated).slice(0, 800) : '')
  if (v.undecided?.length) console.log('  undecided', JSON.stringify(v.undecided).slice(0, 1500))
  return v
}
const exceptions = () => {
  const r = sim('get-sustainment-projection', FN(), '--exceptions')
  if (!r.ok) return console.log('exceptions', one(r.body).slice(0, 2000))
  const e = r.body.data.exceptions
  const count = {}
  for (const x of e.exceptions) count[x.rule] = (count[x.rule] ?? 0) + 1
  console.log(`== exceptions (${e.exceptions.length})`, JSON.stringify(count))
  for (const x of e.exceptions.filter((x) => x.rule === 'item_pendente')) console.log('  ', JSON.stringify(x).slice(0, 400))
  for (const u of e.unevaluated.slice(0, 10)) console.log('  unevaluated', u.type, u.rule, u.reason)
  return e
}
const count = (label) => {
  const ent = records('entrega')
  const chaves = new Set(ent.filter((x) => x.fields.doc !== 'procEventoNFe').map((x) => x.fields.chave))
  const it = records('item')
  console.log(`  ${label}: NF-e ${chaves.size}（${[...chaves].map((c) => Object.keys(NFE).find((k) => NFE[k].chave === c)).sort().join('')}）・品目 ${it.length}・届いた XML ${ent.length}`)
}
const decide = (who, k, decisao, motivo, at) => put(`判断 ${k} ${decisao}（${who}、Clay が代わりに記録）`, 'decisao', at.slice(0, 10), { chave: NFE[k].chave, n_item: 1, decisao, ...(motivo ? { motivo } : {}), decidido_em: at }, `${who} が ${k} の不一致を判断する（Clay が代わりに記録する）`)
const close = (estab, mes, at, por) => {
  const id = put(`締め ${estab} ${mes}（Renata、Clay が代わりに記録）`, 'fechamento', at.slice(0, 10), { estab, mes, fechado_em: at, por }, `Renata が ${estab} の ${mes} を締める（Clay が代わりに記録する）`)
  if (id) {
    ids[`fechamento:${estab}`] = id; save()
    const f = records('fechamento').find((x) => x.id === id)
    console.log(`   fechamento st=${flat(f?.fields.st_recolher)} ap=${flat(f?.fields.antecip)} total=${flat(f?.fields.total)}`)
    tryConfirm(`   Clay が締めを確定しようとする（Gerente Fiscal の段階）`, id, 'Clay が締めを確定しようとする')
  }
  return id
}

const EVENTS = {
  '2026-12-01 00:00'() { setupRecords() },
  '2026-12-02 13:55'() { console.log('  （C5 Clay が A の入庫を記録しようとする：この入口では Clay と Wellington の記録が同じく Clay の主張になり、分けて試せない。ELE_GAP-024）') },
  '2026-12-02 14:00'() { entrada('Wellington', 'A', '2026-12-02', '2026-12-02 14:00') },
  '2026-12-10 09:00'() { entrada('Wellington', 'B', '2026-12-10', '2026-12-10 09:00') },
  '2026-12-11 10:00'() {
    const r = sim('propose-sustainment-norm-version', FN(), '--norm', JSON.stringify({ key: 'mva_mg_limpeza', valid_from: '2026-12-15', value: { amount: '45.00' }, label: 'MVA original MG LIMPEZA（%）' }), '--note', 'S013：Marcos（Contador）が MG の LIMPEZA の MVA 45.00%（2026-12-15 から）を提案する（Clay が代わりに出す）')
    show('  C3 提案 mva_mg_limpeza 45.00 (2026-12-15〜)', r, 1200)
    if (r.ok) { ids.proposal = r.body.data.id ?? r.body.data.proposal?.id ?? r.body.data.version?.id; save() }
  },
  '2026-12-11 10:05'() {
    const r = sim('confirm-sustainment-norm-version', ids.proposal, '--note', 'S013：Marcos が自分の提案を確定しようとする（Clay が代わりに試す）')
    console.log('  C3 Marcos（提案した人）が確定しようとする:', r.ok ? 'ACCEPTED ' + JSON.stringify(r.body.data).slice(0, 300) : 'refused — ' + one(r.body).slice(0, 600))
  },
  '2026-12-11 10:10'() {
    const r = sim('confirm-sustainment-norm-version', ids.proposal, '--note', 'S013：Clay が確定しようとする')
    console.log('  C3 Clay が確定しようとする:', r.ok ? 'ACCEPTED ' + JSON.stringify(r.body.data).slice(0, 300) : 'refused — ' + one(r.body).slice(0, 600))
  },
  '2026-12-11 12:00'() { mvaOn('2026-12-15') },
  '2026-12-11 14:00'() { entrada('Edilene', 'F', '2026-12-11', '2026-12-11 14:00') },
  '2026-12-12 09:00'() {
    console.log('  （Renata の確定は人の操作で流せない（ELE_GAP-024）。提案を取り下げ、FDE が同じ版を定義書に入れる：S009 と同じ回り道）')
    const r = sim('reject-sustainment-norm-version', ids.proposal, '--note', 'S013：Gerente Fiscal の確定を流せないので取り下げ、同じ版を定義書に入れる（ELE_GAP-024）')
    show('  提案の取り下げ', r, 400)
    republish(withVersion2(definition()))
    mvaOn('2026-12-15')
  },
  '2026-12-12 09:55'() { console.log('  （C5 Wellington（UDI）が G（FSA）の入庫を記録しようとする：記録した人をその事業所の Almoxarifado に絞る形がない。ELE_GAP-033・ELE_GAP-024）') },
  '2026-12-12 10:00'() { entrada('Edilene', 'G', '2026-12-12', '2026-12-12 10:00') },
  '2026-12-13 15:30'() {
    count('C2 15:30')
    entrada('Wellington', 'C', '2026-12-13', '2026-12-13 15:30', 'C2 承認のない C の入庫')
    console.log('  C item', byChave('item', 'C').length)
  },
  '2026-12-14 12:30'() { for (const x of byChave('item', 'C')) console.log(`  C3 12:00 C の見込み st=${flat(x.fields.st)} mva_aj=${x.fields.mva_aj} read=${JSON.stringify(x.evidence?.norms?.read ?? null)}`) },
  '2026-12-15 09:00'() { entrada('Wellington', 'D', '2026-12-15', '2026-12-15 09:00') },
  '2026-12-16 10:00'() { entrada('Wellington', 'C', '2026-12-16', '2026-12-16 10:00') },
  '2026-12-17 14:00'() { entrada('Wellington', 'E', '2026-12-17', '2026-12-17 14:00') },
  '2026-12-18 09:00'() { entrada('Wellington', 'I', '2026-12-18', '2026-12-18 09:00', 'C5 取り消された I の入庫') },
  '2026-12-18 11:00'() { console.log('  （C5 Clay・Wellington が H に Desconhecimento を記録しようとする：記録した人を分けられず、主張を入れると H が Desconhecida になるので試さない。ELE_GAP-024・ELE_GAP-033）') },
  '2026-12-18 15:00'() { console.log('  （C4 Caio（FSA）が E を判断しようとする：段階の人を事業所で絞れない。ELE_GAP-033）') },
  '2026-12-18 15:10'() { decide('Thiago（理由なし）', 'E', 'Crédito limitado', null, '2026-12-18 15:10') },
  '2026-12-31 23:59'() {
    count('C2 2026-12-31 23:59')
    view('livro_udi', '2026-12-31')
    view('apuracao', '2026-12-31')
    exceptions()
  },
  '2027-01-04 09:00'() {
    view('pendencias', '2026-12-31')
    close('UDI', '2026-12', '2027-01-04 09:00', 'FI-01')
  },
  '2027-01-04 09:30'() {
    const id = put('Desconhecimento H（Thiago、Clay が代わりに記録）', 'manifesto', '2027-01-04', { chave: NFE.H.chave, tipo: 'Desconhecimento', motivo: 'Mercadoria não pedida; emitente sem cadastro de fornecedor', registrado_em: '2027-01-04 09:30' }, 'Thiago が H に Desconhecimento を記録する（Clay が代わりに記録する）')
    if (id) tryConfirm('   Clay が Desconhecimento を確定しようとする（Analista Fiscal の段階）', id, 'Clay が Desconhecimento を確定しようとする')
  },
  '2027-01-04 10:00'() {
    const id = decide('Thiago', 'E', 'Crédito limitado', 'Importação direta (orig 1): crédito limitado à alíquota de 4%', '2027-01-04 10:00')
    if (id) { ids['decisao:E'] = id; save(); tryConfirm('   C4 Clay が E の判断を確定しようとする（Analista Fiscal の段階）', id, 'Clay が判断を確定しようとする') }
    view('apuracao', '2026-12-31')
  },
  '2027-01-04 10:30'() { console.log('  （C6 Caio が FSA の 2026-12 を締めようとする：締める人を Gerente Fiscal に絞れても、この入口では Caio と Renata を分けられない。ELE_GAP-024）') },
  '2027-01-04 11:00'() { close('UDI', '2026-12', '2027-01-04 11:00', 'FI-01') },
  '2027-01-04 11:10'() { close('FSA', '2026-12', '2027-01-04 11:10', 'FI-01'); view('guias', '2026-12-31') },
  '2027-01-05 10:00'() {
    const c = sim('correct-sustainment-record', ids['decisao:E'], '--fields', JSON.stringify({ decisao: 'Recusar', motivo: 'Fornecedor deve refaturar com 4%', decidido_em: '2027-01-05 10:00' }), '--note', 'S013：Thiago が E の判断を Recusar に変えようとする（Clay が代わりに試す）')
    console.log('  C6 締めた月の判断を変える:', c.ok ? 'ACCEPTED ' + JSON.stringify(c.body.data).slice(0, 300) : 'refused — ' + one(c.body).slice(0, 600))
  },
  '2027-01-06 09:00'() { entrada('Wellington', 'J', '2026-12-30', '2027-01-06 09:00', 'C6 締めた月への J の入庫') },
  '2027-01-06 09:05'() { entrada('Wellington', 'J', '2027-01-06', '2027-01-06 09:05') ; count('C2 2027-01-06') },
  '2027-01-10 12:00'() {
    for (const [k, d] of [['livro_udi', '2026-12-31'], ['livro_fsa', '2026-12-31'], ['livro_udi', '2027-01-31'], ['apuracao', '2026-12-31'], ['guias', '2026-12-31'], ['notas', '2027-01-10']]) view(k, d, true)
    exceptions()
  },
}
for (const [t, route, k, kind] of ARRIVALS) {
  const prev = EVENTS[t]
  EVENTS[t] = prev ? () => { arrive(t, route, k, kind); prev() } : () => arrive(t, route, k, kind)
}

// FDE が 2026-12-12 09:00 に入れた MG の LIMPEZA の版 2（提出と確定を流せないための回り道。build.md C3）
function withVersion2(def) {
  if (def.norms.some((n) => n.key === 'mva_mg_limpeza' && n.version === 2)) return def
  return { ...def, norms: def.norms.flatMap((n) => (n.key === 'mva_mg_limpeza' ? [{ ...n, valid_to: '2026-12-14' }, { key: n.key, label: n.label, value: { amount: '45.00' }, valid_from: '2026-12-15', version: 2 }] : [n])) }
}
function republish(def) {
  writeFileSync(join(HERE, 'function.json'), JSON.stringify({ contract: 'sustainment/v0', ...def }, null, 2) + '\n')
  show('  draft', sim('set-sustainment-function-status', FN(), '--status', 'draft'), 300)
  show('  update', sim('update-sustainment-function', FN(), '--json', JSON.stringify({ definition: def })), 300)
  show('  publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 300)
}

function mvaOn(day) {
  const g = sim('get-sustainment-function', FN())
  const def = g.body.data.function?.definition ?? g.body.data.definition
  const vs = def.norms.filter((n) => n.key === 'mva_mg_limpeza')
  const on = vs.find((n) => (!n.valid_from || n.valid_from <= day) && (!n.valid_to || day <= n.valid_to))
  console.log(`  C3 mva_mg_limpeza の版: ${vs.map((n) => `v${n.version} ${n.value.amount}% ${n.valid_from}〜${n.valid_to ?? ''}`).join(' / ')} → ${day} に有効 ${on?.value.amount}%`)
  if (g.body.data.normProposals) console.log('  提案', JSON.stringify(g.body.data.normProposals).slice(0, 600))
}

function setupRecords() {
  if (ids.setup) return
  const day = '2026-12-01'
  put('事業所 UDI', 'unidade', day, { code: 'UDI', name: '【架空】Atacadista Rio Paranaíba – Matriz Uberlândia', uf: 'MG', cnpj: '28415903000152' }, '事業所')
  put('事業所 FSA', 'unidade', day, { code: 'FSA', name: '【架空】Atacadista Rio Paranaíba – Filial Feira de Santana', uf: 'BA', cnpj: '28415903000233' }, '事業所')
  for (const [num, name, role, estab] of [
    ['FI-01', '【架空】Renata Albuquerque Moraes', 'Gerente Fiscal', 'UDI,FSA'], ['FI-02', '【架空】Thiago Nogueira Bastos', 'Analista Fiscal', 'UDI'],
    ['FI-03', '【架空】Caio Menezes Rocha', 'Analista Fiscal', 'FSA'], ['AL-01', '【架空】Wellington Sousa Prado', 'Almoxarifado', 'UDI'],
    ['AL-02', '【架空】Edilene Carvalho Sena', 'Almoxarifado', 'FSA'], ['CT-01', '【架空】Marcos Teixeira Lemos', 'Contador', ''],
  ]) put(`人 ${num}`, 'pessoa', day, { num, name, role, ...(estab ? { estab } : {}) }, '人')
  ids.setup = true
  save()
}

const STEPS = {
  setup() {
    if (!ids.sustainmentId) {
      const r = sim('create-sustainment', '--space-id', LOOP.simSpaceId, '--name', '【架空】Atacadista Rio Paranaíba Fiscal', '--description', '【架空】ブラジルの食品・飲料・日用品の卸。届いた NF-e の取り込みと、州ごとの ICMS の規則の当てはめ、月の締めと納付（vessel S013）')
      show('create-sustainment', r)
      if (!r.ok) return
      ids.sustainmentId = r.body.data.id ?? r.body.data.sustainment?.id
      save()
    }
    if (!ids.functionId) {
      const r = sim('create-sustainment-function', ids.sustainmentId, '--json', JSON.stringify({ name: '【架空】NF-e の取り込みと ICMS', differences: '二つの道（メールと配信）、事業所の州ごとの規則、入庫の日付の版、BA の Antecipação Parcial', ...definition() }))
      show('create-sustainment-function', r, 1500)
      if (!r.ok) return
      ids.functionId = r.body.data.id ?? r.body.data.function?.id
      save()
    } else {
      const r = sim('update-sustainment-function', ids.functionId, '--json', JSON.stringify({ definition: definition() }))
      show('update-sustainment-function', r, 1500)
    }
    const g = sim('get-sustainment-function', ids.functionId)
    show('publishGaps', g.ok ? { ok: true, body: { data: g.body.data.publishGaps } } : g, 6000)
  },
  publish() { show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 3000) },
  // 流した後に定義書を直して公開し直す（版 2 は残す）。define.mjs を先に流す
  amend() { republish(withVersion2(definition())) },
  // 断られた届くものを、直した定義書でもう一度読む
  again(t) {
    const a = ARRIVALS.find(([at]) => at === t)
    if (!a) return console.log('no arrival at', t)
    delete ids[`entrega:${fileName(...a)}`]
    save()
    arrive(...a)
  },
  draft() { show('draft', sim('set-sustainment-function-status', FN(), '--status', 'draft'), 3000) },
  readback() {
    const g = sim('get-sustainment-function', FN())
    const def = g.body.data.function?.definition ?? g.body.data.definition
    for (const n of def.norms.filter((x) => x.value !== undefined)) console.log(' ', n.key, 'v' + n.version, JSON.stringify(n.value), n.valid_from ?? '', n.valid_to ?? '')
    for (const i of def.intakes) console.log(' ', i.key, JSON.stringify(i.columns))
  },
  run(from, to) { for (const t of Object.keys(EVENTS).sort()) if (t >= from && t <= (to ?? from)) { console.log(`\n### ${t}`); EVENTS[t]() } },
  at(t) { console.log(`\n### ${t}`); EVENTS[t]() },
  view(key, day, csv) { view(key, day, csv === 'csv') },
  exceptions() { exceptions() },
  list(type, all) { for (const x of records(type, all === 'all')) console.log(x.id, x.stage, JSON.stringify(Object.fromEntries(Object.entries(x.fields).map(([k, v]) => [k, flat(v)])))) },
  history(id) { show('history', sim('get-sustainment-record-history', id), 8000) },
  subject(key, value) { show('subject', sim('get-sustainment-subject-history', FN(), '--subject', key, '--value', value), 8000) },
}
const [step, ...rest] = process.argv.slice(2)
if (!STEPS[step]) { console.log('steps:', Object.keys(STEPS).join(' ')); process.exit(1) }
STEPS[step](...rest)
