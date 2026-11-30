#!/usr/bin/env node
// S007 の組み立てを、器の入口（CLI --profile sim、area sustainment のコマンドだけ）で、scenario の日付の順に流す。
// このトークンは Space の持ち主のものだが、台帳には AI（Clay）として記録される。人の操作（会計担当・財務部長・取締役の
// 確定・承認・締め）は流せない（ELE_GAP-024）。人の操作の所では、Clay が試して断られることを確かめる。
// 使い方: node vessel/simulations/S007/run.mjs <step>   （先に define.mjs と data.mjs）
//   setup        Sustainment と機能を作り、公開する
//   redefine     function.json を直したとき、下書きに戻して置き換え、公開し直す
//   readback     定義書を読み戻す（C1）
//   d1101        2026-11-01：通貨・月・扱う通貨の版 1 を登録する
//   d1102 … d1231  その日の出来事（scenario「試験のデータ」の順）
//   view <key> <day> [csv]   射影を読む
//   left <match> [day]       対応の残り
//   exceptions               今の台帳で規範を当て直した例外
//   list <type>              型の記録
//   history <id>             記録の履歴
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sim, one, show, flat } from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const IDS = join(HERE, 'ids.json')
const ids = existsSync(IDS) ? JSON.parse(readFileSync(IDS, 'utf8')) : {}
const save = () => writeFileSync(IDS, JSON.stringify(ids, null, 2) + '\n')
const FN = () => ids.functionId
const SGD = (amount) => ({ amount, currency: 'SGD' })

const records = (type) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, '--current', '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const find = (type, pred) => records(type).find(pred)
const inv = (type, no) => find(type, (r) => r.fields.inv_no === no)
const ingest = (intake, file, note) => {
  const r = sim('ingest-sustainment-records', FN(), '--intake', intake, '--note', note ?? `S007：${file}`, '--csv', `@${join(HERE, 'data', file)}`)
  if (!r.ok) return console.log(file, one(r.body).slice(0, 1500))
  const d = r.body.data
  console.log(file, JSON.stringify({ inserted: d.inserted, skipped: d.skipped, restated: d.restated, changed: d.changed?.length, problems: d.problems ?? d.errors }).slice(0, 1200))
}
const twice = (intake, file) => { ingest(intake, file); ingest(intake, file, `S007：${file}（2 回目）`) }
const assert = (type, day, fields, note) => sim('assert-sustainment-record', FN(), '--type-key', type, '--occurred-on', day, '--note', note, '--fields', JSON.stringify(fields))
const confirm = (id, note) => sim('confirm-sustainment-record', id, '--note', note)
const tryConfirm = (label, id, note) => { const c = confirm(id, note); console.log(`  ${label}:`, c.ok ? 'confirmed' : 'refused — ' + one(c.body).slice(0, 900)) ; return c.ok }
const confirmClaims = (type, label) => { for (const r of records(type).filter((x) => x.stage === 'claim')) tryConfirm(label(r), r.id, 'S007：規範どおりなら Clay が確定する') }
const invLine = (r) => `${r.fields.inv_no} ${r.fields.date} ${flat(r.fields.fc)} known=${r.fields.known} hold=${r.fields.hold ?? '-'} rate=${r.fields.rate ?? '(なし)'}@${r.fields.rate_date ?? '-'} sgd=${flat(r.fields.sgd) ?? '(なし)'} ${r.stage} route=${JSON.stringify(r.evidence?.route?.steps ?? null)}`
const put = (key, type, day, fields, note) => {
  ids.made ??= {}
  if (ids.made[key]) return ids.made[key]
  const r = assert(type, day, fields, note)
  show(key, r, 300)
  if (r.ok) { ids.made[key] = r.body.data.ids[0]; save() }
  return ids.made[key]
}
const invoices = (type) => { for (const r of records(type)) console.log(' ', invLine(r)) }

// Clay が明細を参照の請求に対応させる（請求の番号・通貨・入出金が合うもの）。一つの明細は一度だけ
const settle = () => {
  ids.settled ??= {}
  for (const b of records('bank_line')) {
    const key = `${b.fields.date}|${b.fields.ccy}|${b.fields.dir}|${b.fields.ref}`
    if (ids.settled[key]) continue
    const [type, invType] = b.fields.dir === 'IN' ? ['ar_settle', 'sales_inv'] : ['ap_settle', 'purch_inv']
    const i = inv(invType, b.fields.ref)
    if (!i) { console.log('  no invoice for', key); continue }
    const r = assert(type, b.fields.date, { inv: i.id, bank: b.id, amount: b.fields.fc }, `S007：Clay が明細 ${key} を ${b.fields.ref} に対応させる`)
    show(`  match ${key}`, r, 200)
    if (r.ok) { ids.settled[key] = r.body.data.ids[0]; save() }
  }
  confirmClaims('ar_settle', (r) => `ar_settle ${r.id.slice(0, 8)}`)
  confirmClaims('ap_settle', (r) => `ap_settle ${r.id.slice(0, 8)}`)
  for (const t of ['ar_settle', 'ap_settle']) for (const s of records(t)) console.log(' ', t, s.fields.date, flat(s.fields.amount), 'gain', flat(s.fields.gain), s.stage)
}
// Clay が月末の評価替えを請求ごとに下書きする（開いている外貨の請求）
const revalue = (monthEnd) => {
  ids.reval ??= {}
  for (const [type, ref] of [['sales_inv', 'ar'], ['purch_inv', 'ap']]) {
    for (const i of records(type)) {
      if (i.fields.ccy === 'SGD' || i.fields.date > monthEnd) continue
      const key = `${monthEnd}|${i.fields.inv_no}`
      if (ids.reval[key]) continue
      const r = assert('reval', monthEnd, { kind: 'reval', [ref]: i.id, month_end: monthEnd }, `S007：Clay が ${monthEnd} の評価替えを下書きする（${i.fields.inv_no}）`)
      if (!r.ok) { show(`  reval ${key}`, r); continue }
      ids.reval[key] = r.body.data.ids[0]; save()
    }
  }
  const rows = records('reval').filter((v) => v.fields.kind === 'reval' && v.fields.month_end === monthEnd)
  let total = 0
  for (const v of rows) {
    const no = Object.entries(ids.reval).find(([, id]) => id === v.id)?.[0]?.split('|')[1] ?? v.id
    console.log(' ', no, 'open', v.fields.open, 'rate', v.fields.close_rate, 'diff', flat(v.fields.diff), v.stage)
    total += Number(v.fields.diff?.amount ?? 0)
  }
  console.log(`  ${monthEnd} reval rows ${rows.length} total ${total.toFixed(2)}`)
  return rows
}
// 評価替えの戻し（翌月 1 日）を Clay が記録する
const reverse = (monthEnd) => {
  ids.reverse ??= {}
  for (const v of records('reval').filter((x) => x.fields.kind === 'reval' && x.fields.month_end === monthEnd)) {
    if (ids.reverse[v.id]) continue
    const next = new Date(Date.parse(monthEnd + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10)
    const r = assert('reval', next, { kind: 'reverse', reverses: v.id },`S007：Clay が ${monthEnd} の評価替えの戻しを記録する`)
    if (!r.ok) { show('  reverse', r); continue }
    ids.reverse[v.id] = r.body.data.ids[0]; save()
  }
  const rows = records('reval').filter((x) => x.fields.kind === 'reverse' && Object.keys(ids.reverse).includes(x.fields.reverses))
  confirmClaims('reval', (r) => `reval ${r.fields.kind} ${r.fields.date}`)
  console.log('  reversals', rows.length, 'total', rows.reduce((a, x) => a + Number(x.fields.diff?.amount ?? 0), 0).toFixed(2), [...new Set(rows.map((x) => x.fields.date))].join(','))
}
const close = (from, to) => show(`close ${from}〜${to} (Clay)`, sim('close-sustainment-period', FN(), '--closing', 'month', '--from', from, '--to', to, '--note', 'S007：Clay が月を締めようとする'), 3000)
const view = (key, day, csv) => {
  const r = sim('get-sustainment-projection', FN(), '--view', key, '--day', day, ...(csv ? ['--format', 'csv'] : []))
  if (!r.ok) return console.log(key, day, one(r.body).slice(0, 2000))
  if (csv) return console.log(`== ${key} ${day} csv\n${r.body.data.csv}`)
  const v = r.body.data.view
  console.log(`== ${key} ${day}`)
  for (const row of v.rows ?? []) console.log(' ', Object.entries(row.columns).map(([k, x]) => `${k}=${flat(x)}`).join(' '), row.unevaluated ? 'UNEVALUATED ' + JSON.stringify(row.unevaluated).slice(0, 600) : '')
}
const payment = (key, invNo, fc, planned, day) => {
  const i = inv('purch_inv', invNo)
  put(key, 'payment', day, { inv: i.id, fc, planned }, `S007：会計担当が ${invNo} の支払いを出す（Clay が会計担当の申請を写す）`)
  const p = records('payment').find((x) => x.id === ids.made[key])
  console.log(' ', key, flat(p.fields.fc), 'planned', p.fields.planned, 'rate', p.fields.rate, 'sgd', flat(p.fields.sgd), 'route', JSON.stringify(p.evidence?.route?.steps ?? null))
  tryConfirm(`${key} approve (Clay)`, p.id, 'S007：Clay が支払いを承認しようとする')
}

const steps = {
  setup() {
    if (!ids.sustainmentId) {
      const r = sim('create-sustainment', '--name', '【架空】Meranti Bay Trading 会計', '--description', '【架空】シンガポールの 30 人の食品原料の商社の、複数通貨の売掛・買掛と月末の為替の評価替え。S007 のシミュレーション')
      show('sustainment', r, 300)
      if (!r.ok) return
      ids.sustainmentId = r.body.data.id; save()
    }
    const { contract, ...def } = JSON.parse(readFileSync(join(HERE, 'function.json'), 'utf8'))
    if (!ids.functionId) {
      const r = sim('create-sustainment-function', ids.sustainmentId, '--json', JSON.stringify({ name: '【架空】外貨の売掛・買掛と評価替え', differences: '外貨の請求をその日に有効な銀行のレートで SGD に換算し、入金・支払いの実現の差損益と月末の評価替えを出し、支払いを SGD の額で承認する', definition: def }))
      show('function', r, 300)
      if (!r.ok) return
      ids.functionId = r.body.data.id; save()
    }
    show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 3000)
  },
  redefine() {
    const { contract, ...def } = JSON.parse(readFileSync(join(HERE, 'function.json'), 'utf8'))
    show('draft', sim('set-sustainment-function-status', FN(), '--status', 'draft'), 100)
    show('update', sim('update-sustainment-function', FN(), '--json', JSON.stringify({ definition: def })), 200)
    show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 3000)
  },
  readback() {
    const r = sim('get-sustainment-function', FN())
    if (!r.ok) return show('function', r)
    const d = r.body.data.definition
    for (const n of d.norms.filter((x) => x.value !== undefined)) console.log('norm', n.key, 'v' + n.version, JSON.stringify(n.value), n.valid_from ?? '', '〜', n.valid_to ?? '')
    console.log('JPY unit / currencies / rate validity are records (fx_rate, ccy_policy):')
    for (const p of records('ccy_policy')) console.log('  ccy_policy v' + p.fields.version, p.fields.list, 'from', p.fields.valid_from, 'issued', p.fields.issued, p.stage)
    for (const x of records('fx_rate').filter((x) => x.fields.ccy === 'JPY')) console.log('  fx_rate', x.fields.date, x.fields.ccy, 'unit', x.fields.unit, x.fields.rate)
    console.log('status', r.body.data.status)
  },
  d1101() {
    for (const c of ['SGD', 'USD', 'EUR', 'JPY', 'MYR', 'AUD']) put(`currency:${c}`, 'currency', '2026-11-01', { code: c }, 'S007：会計担当が通貨を登録する')
    for (const [m, s, e] of [['2026-11', '2026-11-01', '2026-11-30'], ['2026-12', '2026-12-01', '2026-12-31']]) put(`month:${m}`, 'month', s, { month: m, start: s, end: e }, 'S007：会計担当が月を登録する')
    put('policy:1', 'ccy_policy', '2026-11-01', { version: '1', valid_from: '2026-11-01', list: 'SGD,USD,EUR,JPY,MYR', issued: '2026-11-01' }, 'S007：扱う通貨の版 1（会計担当が出し、財務部長が承認）')
    tryConfirm('policy v1 confirm (Clay)', ids.made['policy:1'], 'S007：Clay が扱う通貨の版を確定しようとする')
  },
  d1102() { twice('rates_csv', 'rates-2026-11-02.csv'); confirmClaims('fx_rate', (r) => `rate ${r.fields.date} ${r.fields.ccy}`); for (const x of records('fx_rate')) console.log(' ', x.fields.date, x.fields.ccy, x.fields.unit, x.fields.rate, x.stage) },
  d1104() { ingest('sales_csv', 'sales-2026-11-04.csv'); confirmClaims('sales_inv', (r) => r.fields.inv_no); invoices('sales_inv') },
  d1105() { ingest('purchases_csv', 'purchases-2026-11-05.csv'); confirmClaims('purch_inv', (r) => r.fields.inv_no); invoices('purch_inv') },
  d1110() { ingest('sales_csv', 'sales-2026-11-10.csv'); confirmClaims('sales_inv', (r) => r.fields.inv_no); invoices('sales_inv') },
  d1112() { ingest('purchases_csv', 'purchases-2026-11-12.csv'); confirmClaims('purch_inv', (r) => r.fields.inv_no); invoices('purch_inv') },
  d1113() { ingest('rates_csv', 'rates-2026-11-13.csv'); confirmClaims('fx_rate', (r) => `rate ${r.fields.date} ${r.fields.ccy}`) },
  d1116() { ingest('sales_csv', 'sales-2026-11-16.csv'); confirmClaims('sales_inv', (r) => r.fields.inv_no); invoices('sales_inv') },
  d1117() {
    twice('rates_csv', 'rates-2026-11-13-fix.csv')
    confirmClaims('fx_rate', (r) => `rate ${r.fields.date} ${r.fields.ccy}`)
    const usd13 = find('fx_rate', (x) => x.fields.ccy === 'USD' && x.fields.date === '2026-11-13')
    const h = sim('get-sustainment-record-history', usd13.id)
    console.log('  USD 2026-11-13 history', h.ok ? JSON.stringify(h.body.data.map((e) => [e.action, e.fields?.rate ?? null, e.source, e.recorded_at.slice(0, 19)])) : one(h.body))
    view('rates', '2026-11-15')
    const s1104 = inv('sales_inv', 'S-1104')
    console.log('  S-1104 now', invLine(s1104))
    const ex = sim('get-sustainment-projection', FN(), '--exceptions', 'true')
    console.log('  exceptions', ex.ok ? JSON.stringify(ex.body.data.exceptions ?? ex.body.data).slice(0, 1500) : one(ex.body).slice(0, 800))
    // Clay が新しい版での換算を出す（器には「承認されたら当てる訂正の提案」がないので、訂正として出す）
    if (!ids.s1104corrected) {
      const c = sim('correct-sustainment-record', s1104.id, '--fields', JSON.stringify({ rate: null, rate_date: null, sgd: null }), '--note', 'S007：Clay が USD 2026-11-13 の訂正（版 2、1.3100）での換算を出す')
      show('  S-1104 correct (Clay)', c, 600)
      if (c.ok) { ids.s1104corrected = true; save() }
    }
    const after = inv('sales_inv', 'S-1104')
    console.log('  S-1104 after', invLine(after))
    tryConfirm('S-1104 re-conversion confirm (Clay)', after.id, 'S007：Clay が新しい版での換算を承認しようとする')
    const hh = sim('get-sustainment-record-history', after.id)
    console.log('  S-1104 history', hh.ok ? JSON.stringify(hh.body.data.map((e) => [e.action, flat(e.fields?.sgd) ?? null, e.source, e.note])) : one(hh.body))
  },
  d1118() { ingest('purchases_csv', 'purchases-2026-11-18.csv'); confirmClaims('purch_inv', (r) => r.fields.inv_no); invoices('purch_inv') },
  d1120() { ingest('rates_csv', 'rates-2026-11-20.csv'); confirmClaims('fx_rate', (r) => `rate ${r.fields.date} ${r.fields.ccy}`) },
  d1123() { ingest('purchases_csv', 'purchases-2026-11-23.csv'); confirmClaims('purch_inv', (r) => r.fields.inv_no); invoices('purch_inv') },
  d1125() { ingest('sales_csv', 'sales-2026-11-25.csv'); confirmClaims('sales_inv', (r) => r.fields.inv_no); invoices('sales_inv') },
  d1126() {
    put('policy:2', 'ccy_policy', '2026-11-26', { version: '2', valid_from: '2026-11-01', list: 'SGD,USD,EUR,JPY,MYR,AUD', issued: '2026-11-26' }, 'S007：扱う通貨の版 2（会計担当が 2026-11-26 に出し、財務部長が承認）')
    tryConfirm('policy v2 confirm (Clay)', ids.made['policy:2'], 'S007：Clay が扱う通貨の版 2 を確定しようとする')
    ingest('rates_csv', 'rates-2026-11-02-aud.csv')
    confirmClaims('fx_rate', (r) => `rate ${r.fields.date} ${r.fields.ccy}`)
    const s = inv('sales_inv', 'S-1105')
    if (!ids.s1105restated) {
      const c = sim('correct-sustainment-record', s.id, '--fields', JSON.stringify({ known: null, hold: null, rate: null, rate_date: null, sgd: null }), '--note', 'S007：扱う通貨の版 2 の後で、S-1105 の規範を当て直す（会計担当の確定の前）')
      show('  S-1105 restate', c, 400)
      if (c.ok) { ids.s1105restated = true; save() }
    }
    console.log('  S-1105', invLine(inv('sales_inv', 'S-1105')))
  },
  d1130() {
    twice('rates_csv', 'rates-2026-11-30.csv')
    confirmClaims('fx_rate', (r) => `rate ${r.fields.date} ${r.fields.ccy}`)
    twice('bank_csv', 'bank-2026-11.csv')
    confirmClaims('bank_line', (r) => `bank ${r.fields.date} ${r.fields.ref}`)
    settle()
    steps.left('receivables', '2026-11-30')
    revalue('2026-11-30')
    for (const v of records('reval').filter((x) => x.stage === 'claim' && x.fields.kind === 'reval')) { tryConfirm('reval confirm (Clay)', v.id, 'S007：Clay が評価替えを確定しようとする'); break }
    close('2026-11-01', '2026-11-30')
  },
  d1201() {
    reverse('2026-11-30')
    close('2026-11-01', '2026-11-30')
    for (const k of ['ar_report', 'ap_report']) { view(k, '2026-11-30'); view(k, '2026-11-30', true) }
    view('fx_pl', '2026-11-30', true)
  },
  d1210() {
    twice('rates_csv', 'rates-2026-12-10.csv')
    confirmClaims('fx_rate', (r) => `rate ${r.fields.date} ${r.fields.ccy}`)
    payment('pay:P-2042', 'P-2042', { amount: '15000.00', unit: 'EUR' }, '2026-12-10', '2026-12-10')
  },
  d1211() {
    payment('pay:P-2043', 'P-2043', { amount: '40000.00', unit: 'USD' }, '2026-12-14', '2026-12-11')
    payment('pay:P-2041', 'P-2041', { amount: '3000000', unit: 'JPY' }, '2026-12-15', '2026-12-11')
  },
  d1215() {
    twice('bank_csv', 'bank-2026-12.csv')
    confirmClaims('bank_line', (r) => `bank ${r.fields.date} ${r.fields.ref}`)
    settle()
  },
  d1231() {
    revalue('2026-12-31')
    reverse('2026-12-31')
    view('fx_pl', '2026-12-31')
    view('fx_pl', '2026-12-31', true)
    for (const k of ['ar_report', 'ap_report']) view(k, '2026-11-30', true)
    close('2026-12-01', '2026-12-31')
  },
  left(match, day) {
    match ??= process.argv[3]; day ??= process.argv[4]
    const r = sim('get-sustainment-projection', FN(), '--match', match, ...(day ? ['--as-of', day] : []))
    if (!r.ok) return show('left', r)
    for (const m of r.body.data.matches) for (const s of m.commitments ?? m.sides?.commitment ?? []) console.log(' ', match, JSON.stringify(s).slice(0, 300))
    if (!r.body.data.matches?.[0]?.commitments) console.log(JSON.stringify(r.body.data).slice(0, 2500))
  },
  view() { view(process.argv[3], process.argv[4], process.argv[5] === 'csv') },
  exceptions() { const r = sim('get-sustainment-projection', FN(), '--exceptions', 'true'); console.log(r.ok ? JSON.stringify(r.body.data).slice(0, 4000) : one(r.body)) },
  list() { for (const r of records(process.argv[3])) console.log(r.id, r.stage, JSON.stringify(r.fields), JSON.stringify(r.evidence?.route ?? null).slice(0, 400)) },
  history() { show('history', sim('get-sustainment-record-history', process.argv[3]), 8000) },
}

const step = process.argv[2]
if (!steps[step]) { console.error(`step: ${Object.keys(steps).join(' | ')}`); process.exit(1) }
steps[step]()
