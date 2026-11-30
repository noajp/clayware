#!/usr/bin/env node
// 前の回（S006）の欠け ELE_GAP-040・041・042 を、器の入口（CLI --profile sim）だけで確かめ直す。
// 041 は S006 の機能の射影に export を足して CSV を読む。040・042 は S006 の Sustainment に小さな機能を足し、
// S006 の CSV（給与・寄付・12 月の購入）を流す。どちらも中身は S006 の会社の側の定義（vessel/simulations/S006/）。
// 使い方: node vessel/simulations/S007/recheck-s006.mjs <step>
//   gap041    S006 の fc_report・al_report に export を足して公開し直し、2026-12-31 の CSV を読む
//   setup     確かめ直しの機能を作って公開する
//   gap042    寄付（10 月）を取り込み、Clay が確定する。空の募金のコードが GEN になるか
//   gap040    給与（10・12 月）と購入（12 月）を取り込み、配分の行を読む。P11 を分け方つきで訂正する
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sim, one, show, flat } from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const S006 = join(HERE, '../S006')
const IDS = join(HERE, 'recheck-ids.json')
const ids = existsSync(IDS) ? JSON.parse(readFileSync(IDS, 'utf8')) : {}
const save = () => writeFileSync(IDS, JSON.stringify(ids, null, 2) + '\n')
const s006 = JSON.parse(readFileSync(join(S006, 'ids.json'), 'utf8'))

const SUPPLIER_FUND = '(supplier == "【架空】Ryburn Wholesale Foods" || supplier == "【架空】Copley Lane Community Hall") ? "FC" : supplier == "【架空】Brightline Telecom" ? "AL" : supplier == "【架空】Oakhurst Catering Equipment" ? "KIT" : supplier == "【架空】Hebble Office Supplies" ? "GEN" : "?"'

const RECHECK_DEF = {
  intent: '【架空】Calderbrook Community Larder の会計担当が、S006 の欠け（配分・空の項目）の確かめ直しに使う',
  sections: { things: ['資金（GEN・FC・AL・KIT）'], commitments: [], facts: ['寄付', '給与', '購入', '区分の行'], matches: [], norms: ['寄付の資金', '給与の按分'], time: [], intake: ['寄付・給与・購入の CSV'], approvals: ['寄付の資金：規範どおりは Clay、決まらないものは会計担当'] },
  types: [
    { key: 'donation', label: '寄付', kind: 'fact', fields: [
      { key: 'donation_no', type: 'text' }, { key: 'date', type: 'date' }, { key: 'donor', type: 'text' },
      { key: 'amount', type: 'money', currency: 'GBP' }, { key: 'appeal', type: 'text' }, { key: 'gift_aid', type: 'choice', options: ['Y', 'N'] }, { key: 'fund', type: 'text' } ] },
    { key: 'payroll', label: '給与', kind: 'fact', fields: [
      { key: 'employee', type: 'text' }, { key: 'month', type: 'text' }, { key: 'paid', type: 'date' }, { key: 'gross', type: 'money', currency: 'GBP' } ] },
    { key: 'purchase', label: '購入', kind: 'fact', fields: [
      { key: 'purchase_no', type: 'text' }, { key: 'date', type: 'date' }, { key: 'supplier', type: 'text' }, { key: 'amount', type: 'money', currency: 'GBP' }, { key: 'memo', type: 'text' } ] },
    { key: 'line', label: '区分の行', kind: 'fact', fields: [
      { key: 'payroll', type: 'ref', ref: 'payroll' }, { key: 'purchase', type: 'ref', ref: 'purchase' },
      { key: 'fund', type: 'text' }, { key: 'budget_line', type: 'text' }, { key: 'share', type: 'number' }, { key: 'amount', type: 'money', currency: 'GBP' } ] },
  ],
  norms: [
    { key: 'share_kemi_fc', value: { amount: '0.60' }, valid_from: '2026-10-01', valid_to: '2026-11-30', version: 1 },
    { key: 'share_kemi_fc', value: { amount: '0.70' }, valid_from: '2026-12-01', version: 2 },
    { key: 'share_kemi_al', value: { amount: '0.40' }, valid_from: '2026-10-01', valid_to: '2026-11-30', version: 1 },
    { key: 'share_kemi_al', value: { amount: '0.30' }, valid_from: '2026-12-01', version: 2 },
    { key: 'share_ruth_al', value: { amount: '1' }, valid_from: '2026-10-01', version: 1 },
    { key: 'donation_fund', on: 'donation', derive: 'fund', version: 1, expr: '!has(appeal) || appeal == "GENERAL" ? "GEN" : appeal == "KITCHEN" ? "KIT" : "?"' },
  ],
  intakes: [
    { key: 'donations_csv', type: 'donation', columns: { donation_no: 'Donation ID', date: 'Date', donor: 'Donor ID', amount: 'Amount', appeal: 'Appeal code', gift_aid: 'Gift Aid' }, row_key: ['donation_no'], occurred: 'date', currency: 'GBP', date_format: 'yyyy-MM-dd' },
    { key: 'payroll_csv', type: 'payroll', columns: { employee: 'Employee', month: 'Pay month', paid: 'Pay date', gross: 'Gross cost' }, row_key: ['employee', 'month'], occurred: 'paid', currency: 'GBP', date_format: 'yyyy-MM-dd' },
    { key: 'purchases_csv', type: 'purchase', columns: { purchase_no: 'Ref', date: 'Date', supplier: 'Supplier', amount: 'Net', memo: 'Description' }, row_key: ['purchase_no'], occurred: 'date', currency: 'GBP', date_format: 'yyyy-MM-dd' },
  ],
  approvals: [
    { key: 'donation_confirm', type: 'donation', steps: [
      { label: '規範どおり（Clay）', role: 'member', ai: true, when: 'fund != "?"' },
      { label: '会計担当', role: 'member', when: 'fund == "?"' } ] },
    { key: 'payroll_confirm', type: 'payroll', steps: [{ label: 'Clay', role: 'member', ai: true }] },
    { key: 'purchase_confirm', type: 'purchase', steps: [
      { label: 'Clay', role: 'member', ai: true, when: 'amount < 3000' },
      { label: '理事の会計担当', role: 'owner', when: 'amount >= 3000' } ] },
  ],
  matches: [],
  allocations: [
    { key: 'payroll_split', from: 'payroll', amount: 'gross', to: 'line', into: 'amount', share: 'share', places: 2, ref: 'payroll',
      lines: 'employee == "Kemi Ashdown" ? [{"fund": "FC", "budget_line": "Staff", "share": share_kemi_fc}, {"fund": "AL", "budget_line": "Salaries", "share": share_kemi_al}] : [{"fund": "AL", "budget_line": "Salaries", "share": share_ruth_al}]' },
    { key: 'purchase_split', from: 'purchase', amount: 'amount', to: 'line', into: 'amount', share: 'share', places: 2, ref: 'purchase',
      lines: `[{"fund": ${SUPPLIER_FUND}, "share": 1}]` },
  ],
  views: [],
  closings: [],
}

const FN = () => ids.functionId
const records = (fn, type) => {
  const r = sim('list-sustainment-records', fn, '--type-key', type, '--current', '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const ingest = (intake, file) => {
  const r = sim('ingest-sustainment-records', FN(), '--intake', intake, '--note', `S006 の確かめ直し：${file}`, '--csv', `@${join(S006, file)}`)
  console.log(file, r.ok ? JSON.stringify({ inserted: r.body.data.inserted, skipped: r.body.data.skipped }) : one(r.body).slice(0, 800))
}
const confirmClaims = (type, label) => {
  for (const r of records(FN(), type).filter((x) => x.stage === 'claim')) {
    const c = sim('confirm-sustainment-record', r.id, '--note', 'S006 の確かめ直し：Clay が確定する')
    console.log(' ', label(r), c.ok ? 'confirmed' : 'refused: ' + one(c.body).slice(0, 300))
  }
}

const steps = {
  gap041() {
    const fn = s006.functionId
    const def = JSON.parse(readFileSync(join(S006, 'function.json'), 'utf8'))
    const cur = sim('get-sustainment-function', fn)
    if (!cur.ok) return show('function', cur)
    const d = cur.body.data.definition
    // 名前を変える前の予算の行（項目 line、S006 build.md C6 (3)）は訂正も打ち消しもできないので、has(line_name) で外す
    const views = d.views.map((v) => (v.key === 'fc_report' || v.key === 'al_report') && !v.where.startsWith('has(') ? { ...v, where: `has(line_name) && ${v.where}` } : v).map((v) => v.key === 'fc_report'
      ? { ...v, export: { columns: [{ column: 'Budget_line', name: 'Budget line' }, { column: 'Budget' }, { column: 'Spent_this_quarter', name: 'Spent this quarter' }, { column: 'Spent_to_date', name: 'Spent to date' }, { column: 'Remaining' }], places: 2, total: { label: 'Total', column: 'Budget_line' } } }
      : v.key === 'al_report'
        ? { ...v, export: { columns: [{ column: 'Category' }, { column: 'Grant_budget', name: 'Grant budget' }, { column: 'Actual_to_date', name: 'Actual to date' }, { column: 'Variance' }], places: 2, total: { label: 'Total', column: 'Category' } } }
        : v)
    if (JSON.stringify(views) !== JSON.stringify(d.views)) {
      show('draft', sim('set-sustainment-function-status', fn, '--status', 'draft'), 100)
      const { contract, ...rest } = d
      show('update', sim('update-sustainment-function', fn, '--json', JSON.stringify({ definition: { ...rest, views } })), 200)
      show('publish', sim('set-sustainment-function-status', fn, '--status', 'published'), 800)
    }
    void def
    for (const key of ['fc_report', 'al_report']) {
      const r = sim('get-sustainment-projection', fn, '--view', key, '--day', '2026-12-31', '--format', 'csv')
      console.log(`== ${key} 2026-12-31 csv`)
      console.log(r.ok ? r.body.data.csv : one(r.body).slice(0, 1200))
    }
  },
  setup() {
    if (!ids.functionId) {
      const r = sim('create-sustainment-function', s006.sustainmentId, '--json', JSON.stringify({ name: '【架空】確かめ直し：配分と空の項目（S006）', differences: 'S006 の欠け ELE_GAP-040・042 の確かめ直し', definition: RECHECK_DEF }))
      show('function', r, 300)
      if (!r.ok) return
      ids.functionId = r.body.data.id
      save()
    } else {
      show('update', sim('update-sustainment-function', FN(), '--json', JSON.stringify({ definition: RECHECK_DEF })), 200)
    }
    show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 1500)
  },
  gap042() {
    for (const f of ['donations-2026-10.csv', 'donations-2026-11.csv', 'donations-2026-12.csv']) ingest('donations_csv', f)
    confirmClaims('donation', (r) => `${r.fields.donation_no} appeal=${r.fields.appeal ?? '(空)'} fund=${r.fields.fund ?? '(なし)'}`)
    for (const r of records(FN(), 'donation')) console.log(r.fields.donation_no, r.fields.appeal ?? '(空)', r.fields.fund ?? '(なし)', r.stage)
  },
  gap040() {
    for (const f of ['payroll-2026-10.csv', 'payroll-2026-12.csv']) ingest('payroll_csv', f)
    ingest('purchases_csv', 'purchases-2026-12.csv')
    confirmClaims('payroll', (r) => `${r.fields.employee} ${r.fields.month}`)
    confirmClaims('purchase', (r) => `${r.fields.purchase_no} ${flat(r.fields.amount)}`)
    const p11 = records(FN(), 'purchase').find((x) => x.fields.purchase_no === 'P11')
    if (p11 && !ids.p11corrected) {
      const c = sim('correct-sustainment-record', p11.id, '--allocations', JSON.stringify({ purchase_split: [{ fund: 'KIT', amount: { amount: '2862.50', currency: 'GBP' } }, { fund: 'GEN', amount: { amount: '317.50', currency: 'GBP' } }] }), '--note', 'S006 の確かめ直し：理事の会計担当の分け方（KIT の残高まで、残りを GEN）')
      show('P11 correct with allocations', c, 800)
      if (c.ok) { ids.p11corrected = true; save() }
    }
    for (const l of records(FN(), 'line')) {
      const src = l.fields.payroll ? 'payroll' : 'purchase'
      console.log(src, l.fields.fund, l.fields.budget_line ?? '', 'share', l.fields.share, flat(l.fields.amount), l.stage, JSON.stringify(l.evidence?.allocation ?? l.evidence?.norms?.rules ?? null).slice(0, 300))
    }
    const p = records(FN(), 'purchase').find((x) => x.fields.purchase_no === 'P11')
    show('P11 history', sim('get-sustainment-record-history', p.id), 3000)
  },
}

const step = process.argv[2]
if (!steps[step]) { console.error(`step: ${Object.keys(steps).join(' | ')}`); process.exit(1) }
steps[step]()
