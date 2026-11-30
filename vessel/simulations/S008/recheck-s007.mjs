#!/usr/bin/env node
// 前の回（S007）の欠け ELE_GAP-044（訂正の提案）・045（職務の分離）を、器の入口（CLI --profile sim）だけで確かめ直す。
// S007 の Sustainment に小さな機能を足し、S007 の CSV（レート・売上の請求）と支払いを流す。中身は S007 の会社の側の定義。
// 使い方: node vessel/simulations/S008/recheck-s007.mjs <step>
//   setup   確かめ直しの機能を作って公開する
//   gap044  レートと請求を取り込み Clay が確定、USD 2026-11-13 の訂正の後で S-1104 の換算を訂正として出す
//   gap045  支払いを Clay が出し（トークンの持ち主の代わり）、同じ人の Clay が確定しようとする
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sim, one, show, flat } from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const S007 = join(HERE, '../S007')
const IDS = join(HERE, 'recheck-ids.json')
const ids = existsSync(IDS) ? JSON.parse(readFileSync(IDS, 'utf8')) : {}
const save = () => writeFileSync(IDS, JSON.stringify(ids, null, 2) + '\n')
const s007 = JSON.parse(readFileSync(join(S007, 'ids.json'), 'utf8'))

const RD = (C, D) => `max(fx_rate.filter(x, x.ccy == ${C} && x.date <= ${D}).map(x, x.date))`
const RATE = (C, D) => `(${C} == "SGD" ? 1 : fx_rate.filter(y, y.ccy == ${C} && y.date == ${RD(C, D)}).map(y, y.rate / y.unit)[0])`
const CURRENCIES = ['SGD', 'USD', 'EUR', 'JPY', 'MYR', 'AUD']

const DEF = {
  intent: '【架空】Meranti Bay Trading の会計担当が、S007 の欠け（訂正の提案・職務の分離）の確かめ直しに使う',
  sections: { things: [], commitments: ['売上の請求', '支払いの申請'], facts: ['銀行のレート'], matches: [], norms: ['その日に有効なレート', 'SGD への換算'], time: [], intake: ['レート・請求の CSV'], approvals: ['換算：Clay、訂正は会計担当', '支払い：財務部長（出した本人は不可）'] },
  types: [
    { key: 'fx_rate', kind: 'document', fields: [{ key: 'date', type: 'date' }, { key: 'ccy', type: 'text' }, { key: 'unit', type: 'number' }, { key: 'rate', type: 'number' }] },
    { key: 'sales_inv', kind: 'commitment', fields: [
      { key: 'inv_no', type: 'text' }, { key: 'date', type: 'date' }, { key: 'party', type: 'text' }, { key: 'ccy', type: 'text' },
      { key: 'fc', type: 'quantity', units: CURRENCIES }, { key: 'rate_date', type: 'date' }, { key: 'rate', type: 'number' }, { key: 'sgd', type: 'money', currency: 'SGD' } ] },
    { key: 'payment', kind: 'commitment', fields: [{ key: 'ref', type: 'text' }, { key: 'sgd', type: 'money', currency: 'SGD' }] },
  ],
  norms: [
    { key: 'inv_rate_date', on: 'sales_inv', derive: 'rate_date', version: 1, expr: `ccy == "SGD" ? date : ${RD('ccy', 'date')}` },
    { key: 'inv_rate', on: 'sales_inv', derive: 'rate', version: 1, expr: RATE('ccy', 'date') },
    { key: 'inv_sgd', on: 'sales_inv', derive: 'sgd', version: 1, expr: 'round(fc.amount * rate, 2)' },
  ],
  intakes: [
    { key: 'rates_csv', type: 'fx_rate', columns: { date: 'Date', ccy: 'Currency', unit: 'Unit', rate: 'Rate' }, row_key: ['date', 'ccy'], on_change: 'restate', occurred: 'date', date_format: 'yyyy-MM-dd' },
    { key: 'sales_csv', type: 'sales_inv', columns: { inv_no: 'Invoice', date: 'Date', party: 'Customer', ccy: 'Currency', fc: 'Amount', 'fc.unit': 'Currency' }, row_key: ['inv_no'], occurred: 'date', date_format: 'yyyy-MM-dd' },
  ],
  approvals: [
    { key: 'rate_confirm', type: 'fx_rate', steps: [{ label: 'Clay', role: 'member', ai: true }] },
    { key: 'inv_confirm', type: 'sales_inv', steps: [
      { label: '換算（Clay）', role: 'member', ai: true, when: '!corrects' },
      { label: '会計担当（確定した換算の訂正）', role: 'member', when: 'corrects' } ] },
    { key: 'pay_confirm', type: 'payment', steps: [{ label: '財務部長（出した本人は不可）', role: 'owner', ai: true, not_by: ['claimant'] }] },
  ],
  matches: [], allocations: [], views: [], closings: [],
}

const FN = () => ids.functionId
const records = (type, all) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, ...(all ? [] : ['--current']), '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const ingest = (intake, file) => {
  const r = sim('ingest-sustainment-records', FN(), '--intake', intake, '--note', `S007 の確かめ直し：${file}`, '--csv', `@${join(S007, 'data', file)}`)
  console.log(file, r.ok ? JSON.stringify({ inserted: r.body.data.inserted, skipped: r.body.data.skipped, restated: r.body.data.restated, proposed: r.body.data.proposed }) : one(r.body).slice(0, 800))
}
const confirmClaims = (type) => {
  for (const r of records(type).filter((x) => x.stage === 'claim')) {
    const c = sim('confirm-sustainment-record', r.id, '--note', 'S007 の確かめ直し：Clay が確定する')
    console.log(' ', type, r.fields.inv_no ?? r.fields.date + ' ' + r.fields.ccy, c.ok ? 'confirmed' : 'refused: ' + one(c.body).slice(0, 400))
  }
}
const invLine = (r) => `${r.id.slice(0, 8)} ${r.fields.inv_no} rate=${r.fields.rate}@${r.fields.rate_date} sgd=${flat(r.fields.sgd)} ${r.stage} proposes=${r.proposes ?? r.evidence?.proposes ?? '-'} route=${JSON.stringify(r.evidence?.route?.steps ?? null)}`

const steps = {
  setup() {
    if (!ids.functionId) {
      const r = sim('create-sustainment-function', s007.sustainmentId, '--json', JSON.stringify({ name: '【架空】確かめ直し：訂正の提案と職務の分離（S007）', differences: 'S007 の欠け ELE_GAP-044・045 の確かめ直し', definition: DEF }))
      show('function', r, 300)
      if (!r.ok) return
      ids.functionId = r.body.data.id; save()
    } else {
      show('draft', sim('set-sustainment-function-status', FN(), '--status', 'draft'), 100)
      show('update', sim('update-sustainment-function', FN(), '--json', JSON.stringify({ definition: DEF })), 200)
    }
    show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 1500)
  },
  gap044() {
    for (const f of ['rates-2026-11-02.csv', 'rates-2026-11-13.csv']) ingest('rates_csv', f)
    confirmClaims('fx_rate')
    ingest('sales_csv', 'sales-2026-11-16.csv')
    confirmClaims('sales_inv')
    ingest('rates_csv', 'rates-2026-11-13-fix.csv')
    confirmClaims('fx_rate')
    const before = records('sales_inv').find((x) => x.fields.inv_no === 'S-1104')
    console.log('S-1104 before', invLine(before))
    if (!ids.corrected) {
      const c = sim('correct-sustainment-record', before.id, '--fields', JSON.stringify({ rate: null, rate_date: null, sgd: null }), '--note', 'S007 の確かめ直し：Clay が USD 2026-11-13 の版 2 での換算を出す')
      show('S-1104 correct (Clay)', c, 800)
      if (c.ok) { ids.corrected = c.body.data.ids?.[0] ?? c.body.data.id ?? true; save() }
    }
    const all = records('sales_inv', true).filter((x) => x.fields.inv_no === 'S-1104')
    for (const r of all) console.log('  all', invLine(r))
    const cur = records('sales_inv').filter((x) => x.fields.inv_no === 'S-1104')
    for (const r of cur) console.log('  current', invLine(r))
    const prop = all.find((x) => x.stage === 'claim')
    if (prop) {
      const c = sim('confirm-sustainment-record', prop.id, '--note', 'S007 の確かめ直し：Clay が訂正の提案を確定しようとする')
      console.log('  proposal confirm (Clay):', c.ok ? 'confirmed' : 'refused — ' + one(c.body).slice(0, 600))
      show('  history', sim('get-sustainment-record-history', prop.id), 3000)
    }
  },
  // 取り込み口の restate も確定済みのレートには提案で入る。その提案（段階は Clay）を Clay が確定し、
  // 1.3010 のまま出した S-1104 の提案を却下（打ち消し）してから、版 2 で出し直す
  gap044b() {
    for (const r of records('fx_rate', true).filter((x) => x.stage === 'claim')) {
      const c = sim('confirm-sustainment-record', r.id, '--note', 'S007 の確かめ直し：Clay がレートの訂正の提案を確定する')
      console.log('  rate proposal', r.fields.date, r.fields.ccy, r.fields.rate, c.ok ? 'confirmed' : 'refused — ' + one(c.body).slice(0, 400))
    }
    for (const r of records('fx_rate').filter((x) => x.fields.ccy === 'USD')) console.log('  current rate', r.fields.date, r.fields.rate, r.stage)
    const stale = records('sales_inv', true).find((x) => x.fields.inv_no === 'S-1104' && x.stage === 'claim' && x.fields.rate === '1.301')
    if (stale) show('  reject stale proposal', sim('reverse-sustainment-record', stale.id, '--note', 'S007 の確かめ直し：レートの訂正が確定する前に出した提案を取り下げる'), 300)
    const cur = records('sales_inv').find((x) => x.fields.inv_no === 'S-1104')
    if (!ids.corrected2) {
      const c = sim('correct-sustainment-record', cur.id, '--fields', JSON.stringify({ rate: null, rate_date: null, sgd: null }), '--note', 'S007 の確かめ直し：Clay が USD 2026-11-13 の版 2（1.3100）での換算を出す')
      show('  S-1104 correct (Clay)', c, 400)
      if (c.ok) { ids.corrected2 = c.body.data.ids[0]; save() }
    }
    for (const r of records('sales_inv', true).filter((x) => x.fields.inv_no === 'S-1104')) console.log('  all', invLine(r))
    for (const r of records('sales_inv').filter((x) => x.fields.inv_no === 'S-1104')) console.log('  current', invLine(r))
    const c = sim('confirm-sustainment-record', ids.corrected2, '--note', 'S007 の確かめ直し：Clay が訂正の提案を確定しようとする')
    console.log('  proposal confirm (Clay):', c.ok ? 'confirmed' : 'refused — ' + one(c.body).slice(0, 300))
  },
  gap045() {
    if (!ids.payment) {
      const r = sim('assert-sustainment-record', FN(), '--type-key', 'payment', '--occurred-on', '2026-12-11', '--note', 'S007 の確かめ直し：会計担当（トークンの持ち主）の支払いを Clay が写す', '--fields', JSON.stringify({ ref: 'P-2043', sgd: { amount: '52320.00', currency: 'SGD' } }))
      show('payment', r, 300)
      if (!r.ok) return
      ids.payment = r.body.data.ids[0]; save()
    }
    const c = sim('confirm-sustainment-record', ids.payment, '--note', 'S007 の確かめ直し：出した人の Clay が承認しようとする')
    console.log('payment confirm by claimant (Clay):', c.ok ? 'confirmed' : 'refused — ' + one(c.body).slice(0, 600))
  },
}

const step = process.argv[2]
if (!steps[step]) { console.error(`step: ${Object.keys(steps).join(' | ')}`); process.exit(1) }
steps[step]()
