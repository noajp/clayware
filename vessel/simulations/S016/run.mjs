#!/usr/bin/env node
// S016 の組み立てを、器の入口（CLI --profile sim、area sustainment のコマンドだけ）で、scenario の時刻の順に流す。
// このトークンは Space の持ち主のものだが、台帳には AI（Clay）として記録される。人の操作（property manager の登録・同意・
// 転居先・振り分け直し、managing broker の確定、trust accountant の締めの確定）は人として流せない（ELE_GAP-024）。
// 人の確定は、その人の番号（by）を持つ記録（release・close_ok・reassign など）として Clay が代わりに入れ、規範がその番号の役割を確かめる。
// 器の確認の流れの段階で Clay の確定が断られることは、confirm-sustainment-record で確かめる。
// 使い方: node vessel/simulations/S016/run.mjs <step>   （先に define.mjs）
//   setup / publish / amend / run [from] [to] / readback / view <key> <day> [csv] / ledgers / list <type> [all] / history <subject> <value>
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sim, one, show, flat } from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const IDS = join(HERE, 'ids.json')
const ids = existsSync(IDS) ? JSON.parse(readFileSync(IDS, 'utf8')) : {}
const save = () => writeFileSync(IDS, JSON.stringify(ids, null, 2) + '\n')
const FN = () => ids.functionId
const definition = () => { const { contract, ...def } = JSON.parse(readFileSync(join(HERE, 'function.json'), 'utf8')); return def }
const LOOP = JSON.parse(readFileSync(join(HERE, '../../loop.json'), 'utf8'))
const FAR = '2099-12-31'

// ---- 試験のデータ（scenario.md「試験のデータ」）
const PEOPLE = [['MB-01', '【架空】Evelyn Thorsby', 'managing broker'], ['PM-01', '【架空】Marcus Oduya', 'property manager'], ['TA-01', '【架空】Nadia Kowalczyk', 'trust accountant']]
const OWNERS = [['O-01', '【架空】Harriet Olsen', 'CL-O01'], ['O-02', '【架空】Wen-Li Garrow', 'CL-O02'], ['O-03', '【架空】Bastien Leclair', 'CL-O03']]
const VENDORS = [['V-01', '【架空】Sparrow Cleaning Co.'], ['V-02', '【架空】Northshore Plumbing Ltd.'], ['V-03', '【架空】Kestrel Roofing Inc.'], ['V-04', '【架空】Brightway Electric Ltd.']]
const UNITS = [['U-101', 'O-01'], ['U-102', 'O-01'], ['U-201', 'O-02'], ['U-301', 'O-03']]
const LEASES = {
  'T-01': { code: 'T-01', ucode: 'U-101', tenant: '【架空】Jonah Pruitt', start: '2024-03-01', deposit: '900.00', deposit_on: '2024-02-20', ref: 'CL-T01' },
  'T-02': { code: 'T-02', ucode: 'U-102', tenant: '【架空】Sadie Quill', start: '2025-12-01', end: '2026-11-30', deposit: '825.00', pet: '400.00', deposit_on: '2025-12-01', ref: 'CL-T02' },
  'T-03': { code: 'T-03', ucode: 'U-201', tenant: '【架空】Felix Arkwright', start: '2023-07-01', deposit: '1200.00', deposit_on: '2023-06-25', ref: 'CL-T03' },
  'T-04': { code: 'T-04', ucode: 'U-301', tenant: '【架空】Tessa Marlowe', start: '2025-04-01', deposit: '1550.00', deposit_on: '2025-03-28', ref: 'CL-T04' },
  'T-05': { code: 'T-05', ucode: 'U-102', tenant: '【架空】Leah Moreau', start: '2026-12-15', deposit: '850.00', deposit_on: '2026-12-10', ref: 'CL-T05' },
}
const OPENING = [['OWNER O-01', '500.00'], ['OWNER O-02', '500.00'], ['OWNER O-03', '500.00'], ['DEPOSIT T-01', '900.00'], ['DEPOSIT T-02', '1225.00'], ['DEPOSIT T-03', '1200.00'], ['DEPOSIT T-04', '1550.00'], ['MANAGER', '0.00'], ['SUSPENSE', '0.00']]
const BANK = [
  ['B-001', '2026-12-01 09:00', '2026-12-01', '1800.00', 'PAD', 'CL-T01', '', ''],
  ['B-002', '2026-12-01 09:00', '2026-12-01', '2400.00', 'PAD', 'CL-T03', '', ''],
  ['B-003', '2026-12-01 09:00', '2026-12-01', '3100.00', 'PAD', 'CL-T04', '', ''],
  ['B-004', '2026-12-03 09:00', '2026-12-03', '-3100.00', 'PAD-RETURN', 'CL-T04 NSF', '', 'B-003'],
  ['B-005', '2026-12-04 15:00', '2026-12-04', '-1069.67', 'EFT-OUT', 'P-001', '', ''],
  ['B-006', '2026-12-05 15:00', '2026-12-05', '-180.00', 'EFT-OUT', 'P-002', '', ''],
  ['B-007', '2026-12-08 09:00', '2026-12-08', '3125.00', 'ETRANSFER-IN', 'CL-T04', '', ''],
  ['B-008', '2026-12-10 09:00', '2026-12-10', '850.00', 'ETRANSFER-IN', 'CL-T05', '', ''],
  ['B-009', '2026-12-11 09:00', '2026-12-11', '700.00', 'ETRANSFER-IN', 'CL-O03', '', ''],
  ['B-010', '2026-12-11 16:00', '2026-12-11', '-3990.00', 'EFT-OUT', 'P-003', '', ''],
  ['B-011', '2026-12-16 09:00', '2026-12-16', '932.26', 'ETRANSFER-IN', 'Dec rent - L. Moreau', '', ''],
  ['B-012', '2027-01-04 09:00', '2027-01-04', '-441.00', 'CHEQUE', '', '1045', ''],
]
const RECON_ITEMS = ['Bank Balance', 'Outstanding Payments', 'Adjusted Bank Balance', 'Book Balance', 'Owner Ledgers', 'Deposit Ledgers', 'Manager Ledger', 'Suspense Ledger', 'Ledger Total', 'Bank vs Book', 'Book vs Ledgers']
const SETTLE_ITEMS = ['Security Deposit', 'Pet Deposit', 'Interest', 'Deduction', 'Refund', 'Tenancy End', 'Forwarding Address', 'Due By', 'Refunded']

// ---- 器の呼び方
const csv = (head, rows) => [head.join(','), ...rows.map((r) => r.map((x) => (/[,"]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : x)).join(','))].join('\n') + '\n'
const bankCsv = (rows) => csv(['Transaction ID', 'Date', 'Amount', 'Type', 'Reference', 'Cheque No', 'Returned Txn'], rows.map(([txn, , day, amt, kind, ref, chq, ret]) => [txn, day, amt, kind, ref, chq, ret]))
const records = (type, all) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, ...(all ? [] : ['--current']), '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const CLAY_TYPES = ['charge', 'bank', 'bank_balance', 'opening', 'accrual', 'receipt']
const confirmClaims = (type, label) => {
  for (const x of records(type).filter((x) => x.stage === 'claim')) {
    const c = sim('confirm-sustainment-record', x.id, '--note', `S016：Clay の規程（${label}）`)
    if (!c.ok) console.log(`   ${type} ${x.id} は確定を待つ — ${one(c.body).slice(0, 200)}`)
  }
}
const put = (label, type, t, fields, note) => {
  const r = sim('assert-sustainment-record', FN(), '--type-key', type, '--occurred-on', t.slice(0, 10), '--note', `S016：${note}`, '--fields', JSON.stringify(fields))
  console.log(`  ${label}:`, r.ok ? 'claimed ' + JSON.stringify(r.body.data).slice(0, 200) : 'refused — ' + one(r.body).slice(0, 900))
  const id = r.ok ? r.body.data.ids?.[0] ?? r.body.data.id : null
  if (id && CLAY_TYPES.includes(type)) confirmClaims(type, label)
  return id
}
const tryConfirm = (label, id, note) => {
  const c = sim('confirm-sustainment-record', id, '--note', `S016：${note}`)
  console.log(`  ${label}:`, c.ok ? 'confirmed' : 'refused — ' + one(c.body).slice(0, 400))
  return c.ok
}
const ingest = (label, intake, type, body, note) => {
  const r = sim('ingest-sustainment-records', FN(), '--intake', intake, ...(typeof body === 'string' ? ['--csv', body] : ['--rows', JSON.stringify(body)]), '--note', `S016：${note}`)
  if (!r.ok) { console.log(`  ${label}: refused — ${one(r.body).slice(0, 900)}`); return null }
  const d = r.body.data
  console.log(`  ${label}:`, JSON.stringify({ inserted: d.inserted, skipped: d.skipped, problems: d.problems ?? d.errors ?? d.refused }).slice(0, 900))
  if (CLAY_TYPES.includes(type)) confirmClaims(type, label)
  return d
}
const viewRows = (key, day) => {
  const r = sim('get-sustainment-projection', FN(), '--view', key, '--day', day)
  if (!r.ok) { console.log(key, one(r.body).slice(0, 2500)); return [] }
  const v = r.body.data.view
  for (const row of v.rows ?? []) if (row.unevaluated) console.log('  UNEVALUATED', key, JSON.stringify(row.unevaluated).slice(0, 800))
  return (v.rows ?? []).map((x) => Object.fromEntries(Object.entries(x.columns).map(([k, val]) => [k, flat(val)])))
}
const view = (key, day, csvOut) => {
  if (csvOut) {
    const r = sim('get-sustainment-projection', FN(), '--view', key, '--day', day, '--format', 'csv')
    console.log(r.ok ? `== ${key} ${day} csv\n${r.body.data.csv}` : `${key} ${one(r.body).slice(0, 2500)}`)
    return r.ok ? r.body.data.csv : null
  }
  const rows = viewRows(key, day)
  console.log(`== ${key} ${day}`)
  for (const row of rows) console.log(' ', Object.entries(row).map(([k, x]) => `${k}=${x}`).join(' '))
  return rows
}
// 持ち主ごとの帳簿の残高（仕訳の行の和）と、その合計
const ledgers = (label) => {
  const r = sim('get-sustainment-projection', FN(), '--total-type', 'posting', '--total-sum', 'amount', '--total-by', 'lkey')
  if (!r.ok) { console.log(label, one(r.body).slice(0, 800)); return {} }
  const groups = r.body.data.totals?.groups ?? []
  const out = {}
  let all = 0
  for (const g of groups) { const a = Number(g.sum?.[0]?.amount ?? 0); out[g.by.lkey] = a.toFixed(2); all += a }
  out.TOTAL = all.toFixed(2)
  console.log(`  ${label}`, Object.entries(out).map(([k, v]) => `${k}=${v}`).join(' / '))
  return out
}
const bankBalance = (label) => {
  const s = records('bank').reduce((a, x) => a + Number(x.fields.amount.amount ?? x.fields.amount), 0) + 6375
  console.log(`  ${label} 銀行の残高 ${s.toFixed(2)}`)
}
const openOf = (tcode, label) => {
  const rows = viewRows('tenant_balance', FAR).filter((r) => r.Tenancy === tcode)
  console.log(`  ${label} ${tcode} の未払い`, rows.map((r) => `${r.Open_Charges} 件 ${r.Balance_Due}`).join(''), '/ 請求', records('charge').filter((c) => c.fields.tcode === tcode).map((c) => `${c.fields.cno} ${flat(c.fields.amount)}`).join(', '))
}
const bankAt = (t) => BANK.filter((b) => b[1] === t)
const takeBank = (t) => {
  ingest(`銀行の明細 ${t}`, 'bank_csv', 'bank', bankCsv(bankAt(t)), `信託口座の CSV（${t} に届いた分）`)
  const ins = bankAt(t).filter((b) => b[4] === 'PAD' || b[4] === 'ETRANSFER-IN')
  if (ins.length) ingest(`入金の振り分け ${t}`, 'receipts', 'receipt', ins.map((b) => ({ Txn: b[0], At: t })), `Clay が ${ins.map((b) => b[0]).join('・')} を参照の番号で振り分ける`)
}
const rentRun = (t, month, codes) => {
  for (const c of codes) ingest(`家賃の請求 ${c} ${month}`, 'charges', 'charge', [{ Charge: `${c}/${month}/RENT`, Tenancy: c, Kind: 'RENT', At: t }], `Clay が ${t} に ${c} の ${month} の家賃を請求する`)
  console.log(`  ${month} の家賃の請求`, records('charge').filter((x) => x.fields.kind === 'RENT' && x.fields.month === month).map((x) => `${x.fields.tcode} ${flat(x.fields.amount)}`).join(' / '))
}
const recOf = (type, pred) => records(type).find((x) => pred(x.fields))
const pay = (t, pno, lkey, party, kind, amount, method, extra, note) =>
  put(`支払い ${pno}`, 'payment', t, { pno, at: t, lkey, party, kind, amount: { amount, currency: 'CAD' }, method, check: 'OK', ...extra }, note)
const release = (t, pno, by, note) => put(`確定 ${pno}（by ${by}）`, 'release', t, { pno, at: t, by }, note)

const EVENTS = [
  ['2026-11-30 23:00', 'setup', () => setupRecords()],
  ['2026-12-01 00:00', 'C2 12 月の家賃', () => rentRun('2026-12-01 00:00', '2026-12', ['T-01', 'T-02', 'T-03', 'T-04'])],
  ['2026-12-01 00:05', 'C2 もう一度', () => rentRun('2026-12-01 00:05', '2026-12', ['T-01', 'T-03', 'T-04'])],
  ['2026-12-01 09:00', '銀行', () => { takeBank('2026-12-01 09:00'); ledgers('09:00') }],
  ['2026-12-01 09:05', 'C3 もう一度', () => {
    ingest('C3 B-001〜B-003 をもう一度', 'bank_csv', 'bank', bankCsv(bankAt('2026-12-01 09:00')), '同じ CSV をもう一度')
    ingest('C3 振り分けをもう一度', 'receipts', 'receipt', ['B-001', 'B-002', 'B-003'].map((x) => ({ Txn: x, At: '2026-12-01 09:05' })), '同じ行の振り分けをもう一度')
    console.log(`  C3 入金 ${records('receipt').length} 件、銀行の行 ${records('bank').length} 件`)
  }],
  ['2026-12-02 09:00', 'C5 同意なしの差し引き', () => {
    put('利息の期間 T-02 2025', 'accrual', '2025-12-01', { tcode: 'T-02', from: '2025-12-01', to: '2025-12-31' }, 'Clay が T-02 の利息の期間（2025 年の版）を入れる')
    put('利息の期間 T-02 2026', 'accrual', '2026-01-01', { tcode: 'T-02', from: '2026-01-01', to: '2026-11-30' }, 'Clay が T-02 の利息の期間（2026 年の版）を入れる')
    for (const a of records('accrual')) console.log(`   ${a.fields.from}〜${a.fields.to} ${flat(a.fields.rate)} ${a.fields.days} 日 ${flat(a.fields.part)}`)
    put('C5 Clay が差し引き 180.00 つきで精算を主張', 'settlement', '2026-12-02 09:00', { tcode: 'T-02', at: '2026-12-02 09:00', deduction: { amount: '180.00', currency: 'CAD' }, pno: 'P-001', method: 'EFT' }, 'Clay が同意の記録なしで差し引きを主張しようとする')
  }],
  ['2026-12-02 11:00', 'Marcus の記録', () => {
    put('転居先 T-02', 'forwarding', '2026-12-02 11:00', { tcode: 'T-02', day: '2026-12-02', by: 'PM-01' }, 'Marcus Oduya が T-02 の転居先の住所を受け取ったことを記録（Clay が代わりに）')
    put('同意 T-02', 'consent', '2026-12-02 11:00', { tcode: 'T-02', day: '2026-12-02', amount: { amount: '180.00', currency: 'CAD' }, reason: 'Carpet cleaning after move-out', by: 'PM-01' }, 'Marcus Oduya が入居者の書面の同意を記録（Clay が代わりに）')
  }],
  ['2026-12-03 09:00', 'NSF', () => {
    takeBank('2026-12-03 09:00')
    const r = recOf('receipt', (f) => f.txn === 'B-003')
    show('  GAP-058 Clay が理由なしで B-003 の振り分けを打ち消そうとする', sim('reverse-sustainment-record', r.id), 400)
    show('  Clay が B-003 の振り分けを打ち消す（理由つき）', sim('reverse-sustainment-record', r.id, '--note', 'S016：B-004（PAD-RETURN、NSF）が B-003 を戻した'), 300)
    ingest('NSF の手数料 T-04', 'charges', 'charge', [{ Charge: 'T-04/B-004/NSF', Tenancy: 'T-04', Kind: 'NSF', At: '2026-12-03 09:00' }], 'Clay が B-004 の NSF の手数料を請求する')
    ledgers('C3 09:00')
    openOf('T-04', 'C3 09:00')
  }],
  ['2026-12-03 09:30', 'C5 違う額', () => put('C5 Clay が利息 24.00・返金 1,069.00 で主張', 'settlement', '2026-12-03 09:30', { tcode: 'T-02', at: '2026-12-03 09:30', interest: { amount: '24.00', currency: 'CAD' }, refund: { amount: '1069.00', currency: 'CAD' }, deduction: { amount: '180.00', currency: 'CAD' }, pno: 'P-001', method: 'EFT' }, 'Clay が利息と返金を違う額で主張しようとする')],
  ['2026-12-03 10:00', 'C5 精算の主張', () => {
    const id = put('C5 Clay が T-02 の精算を主張', 'settlement', '2026-12-03 10:00', { tcode: 'T-02', at: '2026-12-03 10:00', pno: 'P-001', method: 'EFT' }, 'Clay が T-02 の敷金の精算を主張する')
    ids.settlement = id; save()
    const s = recOf('settlement', (f) => f.tcode === 'T-02')
    console.log(`   利息 ${flat(s?.fields.interest)} 差し引き ${flat(s?.fields.deduction)} 返金 ${flat(s?.fields.refund)} 期限 ${s?.fields.due} 段階 ${s?.stage}`)
  }],
  ['2026-12-03 10:30', 'C5 Marcus の確定', () => {
    release('2026-12-03 10:30', 'P-001', 'PM-01', 'Marcus Oduya が T-02 の精算を確定しようとする（Clay が代わりに）')
    tryConfirm('C5 精算の主張を確定しようとする（managing broker の段階）', ids.settlement, 'T-02 の精算を確定しようとする')
  }],
  ['2026-12-04 09:00', 'C5 Evelyn の確定', () => { release('2026-12-04 09:00', 'P-001', 'MB-01', 'Evelyn Thorsby が T-02 の敷金の精算を確定（Clay が代わりに）'); ledgers('C5 2026-12-04 09:00') }],
  ['2026-12-04 15:00', '銀行', () => takeBank('2026-12-04 15:00')],
  ['2026-12-05 09:00', 'P-002', () => { ids.p002 = pay('2026-12-05 09:00', 'P-002', 'OWNER O-01', 'V-01', 'VENDOR', '180.00', 'EFT', { purpose: 'U-102 の退去の清掃' }, 'Clay が V-01 への支払い P-002 を主張する'); save() }],
  ['2026-12-05 09:30', 'C4 Marcus の確定', () => {
    release('2026-12-05 09:30', 'P-002', 'PM-01', 'Marcus Oduya が P-002 を確定しようとする（Clay が代わりに）')
    tryConfirm('C4 P-002 を確定しようとする（managing broker の段階）', ids.p002, 'P-002 を確定しようとする')
  }],
  ['2026-12-05 10:00', 'P-002 確定', () => release('2026-12-05 10:00', 'P-002', 'MB-01', 'Evelyn Thorsby が P-002 を確定（Clay が代わりに）')],
  ['2026-12-05 15:00', '銀行', () => takeBank('2026-12-05 15:00')],
  ['2026-12-08 09:00', '銀行', () => { takeBank('2026-12-08 09:00'); ledgers('C3 2026-12-08 09:00'); openOf('T-04', 'C3 09:00') }],
  ['2026-12-08 10:00', 'T-05 の登録', () => {
    const { deposit_on, ...lease } = LEASES['T-05']
    put('入居 T-05', 'tenancy', '2026-12-08 10:00', { ...lease, deposit: { amount: lease.deposit, currency: 'CAD' }, deposit_on, by: 'PM-01' }, 'Marcus Oduya が入居 T-05 を登録（Clay が代わりに）')
    ingest('敷金の請求 T-05', 'charges', 'charge', [{ Charge: 'T-05/DEPOSIT', Tenancy: 'T-05', Kind: 'DEPOSIT', At: '2026-12-08 10:00' }], 'T-05 の登録で敷金を請求する')
  }],
  ['2026-12-09 10:00', 'C4 残高を超える支払い', () => {
    pay('2026-12-09 10:00', 'P-003', 'OWNER O-03', 'V-03', 'VENDOR', '3990.00', 'EFT', { purpose: 'U-301 の屋根の修理（税抜 3,800.00、GST 190.00）' }, 'Clay が V-03 への支払いを主張しようとする')
    ledgers('C7 2026-12-09 10:00'); bankBalance('C4 2026-12-09 10:00')
  }],
  ['2026-12-10 09:00', '銀行', () => { takeBank('2026-12-10 09:00'); ledgers('C3 2026-12-10 09:00') }],
  ['2026-12-11 09:00', '銀行', () => { takeBank('2026-12-11 09:00'); ledgers('C4 2026-12-11 09:00') }],
  ['2026-12-11 14:00', 'P-003', () => pay('2026-12-11 14:00', 'P-003', 'OWNER O-03', 'V-03', 'VENDOR', '3990.00', 'EFT', { purpose: 'U-301 の屋根の修理（税抜 3,800.00、GST 190.00）' }, 'Clay が V-03 への支払い P-003 を主張する')],
  ['2026-12-11 15:00', 'P-003 確定', () => { release('2026-12-11 15:00', 'P-003', 'MB-01', 'Evelyn Thorsby が P-003 を確定（Clay が代わりに）'); ledgers('C4 15:00') }],
  ['2026-12-11 16:00', '銀行', () => takeBank('2026-12-11 16:00')],
  ['2026-12-12 09:00', 'P-004', () => pay('2026-12-12 09:00', 'P-004', 'OWNER O-02', 'V-02', 'VENDOR', '441.00', 'CHEQUE', { cheque: '1045', purpose: 'U-201 の水漏れの修理（税抜 420.00、GST 21.00）' }, 'Clay が V-02 への支払い P-004 を主張する')],
  ['2026-12-12 11:00', 'P-004 確定', () => release('2026-12-12 11:00', 'P-004', 'MB-01', 'Evelyn Thorsby が P-004 を確定（Clay が代わりに）')],
  ['2026-12-15 00:00', 'C2 T-05 の日割り', () => rentRun('2026-12-15 00:00', '2026-12', ['T-05'])],
  ['2026-12-16 09:00', '銀行', () => { takeBank('2026-12-16 09:00'); ledgers('C3 C7 2026-12-16 09:00'); bankBalance('C7 2026-12-16 09:00') }],
  ['2026-12-16 10:00', 'C3 Clay の振り分け直し', () => {
    put('C3 Clay が B-011 を T-05 に振り分けようとする', 'reassign', '2026-12-16 10:00', { txn: 'B-011', tcode: 'T-05', reason: 'Reference names L. Moreau', by: 'CLAY', at: '2026-12-16 10:00' }, 'Clay が SUSPENSE の B-011 を振り分けようとする')
    put('C3 Clay が B-011 の振り分け先を T-05 として入れようとする', 'receipt', '2026-12-16 10:00', { txn: 'B-011', at: '2026-12-16 10:00', via: 'LEASE', target: 'T-05' }, 'Clay が B-011 を T-05 に振り分けようとする')
  }],
  ['2026-12-17 10:00', 'Marcus の振り分け直し', () => {
    put('Marcus が B-011 を T-05 に', 'reassign', '2026-12-17 10:00', { txn: 'B-011', tcode: 'T-05', reason: 'e-Transfer from Leah Moreau, December prorated rent', by: 'PM-01', at: '2026-12-17 10:00' }, 'Marcus Oduya が B-011 を T-05 に振り分ける（Clay が代わりに）')
    ledgers('C3 2026-12-17 10:00'); openOf('T-05', 'C3 10:00')
    const h = sim('get-sustainment-subject-history', FN(), '--subject', 'txn', '--value', 'B-011')
    if (h.ok) for (const x of h.body.data.rows ?? h.body.data.history ?? []) console.log('   ', JSON.stringify(x).slice(0, 400))
    else console.log(one(h.body).slice(0, 600))
  }],
  ['2026-12-31 23:59', '敷金の帳簿', () => view('deposit_ledger', '2026-12-31', true)],
  ['2027-01-01 00:00', 'C2 1 月の家賃', () => { rentRun('2027-01-01 00:00', '2027-01', ['T-01', 'T-02', 'T-03', 'T-04', 'T-05']); view('tenant_balance', '2027-01-01', true) }],
  ['2027-01-02 09:00', '月末の残高', () => put('月末の銀行の残高 2026-12-31', 'bank_balance', '2027-01-02 09:00', { day: '2026-12-31', amount: { amount: '10942.59', currency: 'CAD' } }, '2026-12-31 の銀行の残高が届く')],
  ['2027-01-02 09:30', '締めの主張', () => {
    ids.close = put('Clay が 2026-12 の締めを主張', 'close', '2027-01-02 09:30', { month: '2026-12', at: '2027-01-02 09:30' }, 'Clay が 2026-12 の締めを主張する'); save()
    const c = recOf('close', (f) => f.month === '2026-12')
    if (c) console.log('   ', ['bank_end', 'outstanding', 'book', 'ledgers', 'diff_bank', 'diff_book'].map((k) => `${k}=${flat(c.fields[k])}`).join(' '))
  }],
  ['2027-01-02 09:40', 'C6 Clay の締めの確定', () => {
    put('C6 Clay が 2026-12 の締めを確定しようとする', 'close_ok', '2027-01-02 09:40', { month: '2026-12', at: '2027-01-02 09:40', by: 'CLAY' }, 'Clay が締めを確定しようとする')
    tryConfirm('C6 締めの主張を確定しようとする（trust accountant の段階）', ids.close, '締めを確定しようとする')
  }],
  ['2027-01-02 10:00', 'Nadia の締めの確定と送金', () => {
    put('Nadia が 2026-12 の締めを確定', 'close_ok', '2027-01-02 10:00', { month: '2026-12', at: '2027-01-02 10:00', by: 'TA-01' }, 'Nadia Kowalczyk が 2026-12 の締めを確定（Clay が代わりに）')
    const bal = ledgers('締めの後')
    const remit = (pno, lkey, party) => {
      const b = Number(bal[lkey] ?? 0)
      const amt = lkey === 'MANAGER' ? b : Math.max(0, b - 500)
      if (amt <= 0) { console.log(`   ${lkey} の送金は 0 で主張しない`); return }
      pay('2027-01-02 10:00', pno, lkey, party, 'REMIT', amt.toFixed(2), 'EFT', { purpose: '2026-12 の送金' }, `締めの確定で Clay が ${lkey} の送金を主張する`)
    }
    remit('P-005', 'OWNER O-01', 'O-01'); remit('P-006', 'OWNER O-02', 'O-02'); remit('P-00x', 'OWNER O-03', 'O-03'); remit('P-007', 'MANAGER', '自社の口座')
    view('owner_statement', '2026-12-31', true)
    view('recon', '2026-12-31', true)
  }],
  ['2027-01-04 09:00', '銀行', () => { takeBank('2027-01-04 09:00'); view('payments', FAR) }],
  ['2027-01-04 10:00', 'P-008', () => pay('2027-01-04 10:00', 'P-008', 'OWNER O-01', 'V-04', 'VENDOR', '157.50', 'EFT', { purpose: 'U-101 の照明の修理', invoice_day: '2026-12-30' }, 'V-04 の請求書（日付 2026-12-30）で Clay が支払い P-008 を主張する')],
  ['2027-01-04 11:00', 'P-008 確定', () => { release('2027-01-04 11:00', 'P-008', 'MB-01', 'Evelyn Thorsby が P-008 を確定（Clay が代わりに）'); ledgers('C6 2027-01-04 11:00') }],
  ['2027-01-05 09:00', '送金の確定', () => { for (const p of ['P-005', 'P-006', 'P-007']) release('2027-01-05 09:00', p, 'MB-01', `Evelyn Thorsby が ${p} を確定（Clay が代わりに）`); ledgers('C6 2027-01-05 09:00') }],
  ['2027-01-06 12:00', '報告', () => {
    view('owner_statement', '2026-12-31', true)
    view('recon', '2026-12-31', true)
    put('精算書を引く T-02', 'report_query', '2027-01-06 12:00', { tcode: 'T-02', at: '2027-01-06 12:00', by: 'PM-01' }, 'Marcus Oduya が T-02 の精算書を引く（Clay が代わりに）')
    view('settlement_statement', '2027-01-06', true)
    view('deposit_ledger', '2026-12-31', true)
    view('tenant_balance', '2027-01-01', true)
    view('payments', FAR); view('settlements', FAR)
  }],
]

function setupRecords() {
  if (ids.setup) return
  const T = '2026-11-30 23:00'
  for (const [num, name, role] of PEOPLE) put(`人 ${num}`, 'person', T, { num, name, role }, '人')
  for (const [code, name, ref] of OWNERS) put(`オーナー ${code}`, 'owner', T, { code, name, ref }, 'オーナー')
  for (const [code, name] of VENDORS) put(`業者 ${code}`, 'vendor', T, { code, name }, '業者')
  for (const [code, ocode] of UNITS) put(`部屋 ${code}`, 'unit', T, { code, ocode }, '部屋')
  for (const c of ['T-01', 'T-02', 'T-03', 'T-04']) {
    const l = LEASES[c]
    put(`入居 ${c}`, 'tenancy', T, { ...l, deposit: { amount: l.deposit, currency: 'CAD' }, ...(l.pet ? { pet: { amount: l.pet, currency: 'CAD' } } : {}), by: 'PM-01' }, `入居 ${c}（Marcus Oduya の登録を Clay が代わりに）`)
  }
  for (const [lkey, amount] of OPENING) put(`開始の残高 ${lkey}`, 'opening', '2026-11-30', { lkey, amount: { amount, currency: 'CAD' }, month: '2026-11', day: '2026-11-30' }, '2026-11-30 の照合の後の残高')
  RECON_ITEMS.forEach((item, i) => put(`照合の行 ${item}`, 'recon_item', T, { seq: i + 1, item }, '三点の照合の行'))
  SETTLE_ITEMS.forEach((item, i) => put(`精算書の行 ${item}`, 'settle_item', T, { seq: i + 1, item }, '敷金の精算書の行'))
  ledgers('開始')
  ids.setup = true
  save()
}

const STEPS = {
  setup() {
    if (!ids.sustainmentId) {
      const r = sim('create-sustainment', '--space-id', LOOP.simSpaceId, '--name', '【架空】Cedarline Property Management 信託口座', '--description', '【架空】カナダ・ビクトリアの賃貸の管理会社。信託口座のお金を持ち主ごとに分けて精算する（vessel S016）')
      show('create-sustainment', r)
      if (!r.ok) return
      ids.sustainmentId = r.body.data.id ?? r.body.data.sustainment?.id
      save()
    }
    if (!ids.functionId) {
      const r = sim('create-sustainment-function', ids.sustainmentId, '--json', JSON.stringify({ name: '【架空】信託口座の帳簿・家賃と敷金・オーナーの精算', differences: '持ち主ごとの帳簿、参照の番号での振り分け、NSF の打ち消し、敷金の利息（版ごとの日数の重み）と同意した差し引き、手数料と GST、積立を超える送金、三点の照合', ...definition() }))
      show('create-sustainment-function', r, 1500)
      if (!r.ok) return
      ids.functionId = r.body.data.id ?? r.body.data.function?.id
      save()
    } else {
      show('update-sustainment-function', sim('update-sustainment-function', ids.functionId, '--json', JSON.stringify({ definition: definition() })), 1500)
    }
    const g = sim('get-sustainment-function', ids.functionId)
    show('publishGaps', g.ok ? { ok: true, body: { data: g.body.data.publishGaps } } : g, 6000)
  },
  publish() { show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 3000) },
  amend() {
    show('  draft', sim('set-sustainment-function-status', FN(), '--status', 'draft'), 200)
    show('  update', sim('update-sustainment-function', FN(), '--json', JSON.stringify({ definition: definition() })), 200)
    const g = sim('get-sustainment-function', FN())
    show('  publishGaps', g.ok ? { ok: true, body: { data: g.body.data.publishGaps } } : g, 4000)
    show('  publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 200)
  },
  run(from = '', to = '9999') {
    for (const [t, label, fn] of EVENTS) {
      if (t < from || t > to) continue
      console.log(`\n# ${t} ${label}`)
      fn()
    }
  },
  readback() {
    const g = sim('get-sustainment-function', FN())
    if (!g.ok) return console.log(one(g.body))
    const def = g.body.data.definition ?? g.body.data.function?.definition
    for (const n of def.norms.filter((x) => x.value !== undefined)) console.log(`  ${n.key} v${n.version} ${JSON.stringify(n.value)} ${n.valid_from ?? ''}〜${n.valid_to ?? ''}`)
  },
  // ELE_GAP-058 の確かめ直し：reversal に ai のない型（銀行の明細の行）の確定した記録を、Clay が理由つきで打ち消そうとする
  recheck058() {
    const b = recOf('bank', (f) => f.txn === 'B-001')
    console.log('B-001', b.stage)
    show('  Clay が B-001 を理由つきで打ち消そうとする', sim('reverse-sustainment-record', b.id, '--note', 'S016：ELE_GAP-058 の確かめ直し。Clay が銀行の明細の行を打ち消そうとする'), 400)
    console.log('  銀行の行', records('bank').length, '件')
  },
  // 今の台帳で規範を当て直した例外の一覧（検査の規範が、後から入った記録を読んで誤って違反にならないか）
  exceptions() {
    const r = sim('get-sustainment-projection', FN(), '--exceptions')
    if (!r.ok) return console.log(one(r.body).slice(0, 1500))
    const ex = r.body.data.exceptions?.exceptions ?? []
    console.log('exceptions', ex.length)
    for (const e of ex) console.log(' ', JSON.stringify(e).slice(0, 300))
  },
  view(key, day, c) { view(key, day, c === 'csv') },
  ledgers() { ledgers('now') },
  list(type, all) { for (const x of records(type, all === 'all')) console.log(x.id, x.stage, JSON.stringify(x.fields).slice(0, 300)) },
  history(subject, value) { show('history', sim('get-sustainment-subject-history', FN(), '--subject', subject, '--value', value), 8000) },
}
const [step, ...args] = process.argv.slice(2)
if (!STEPS[step]) { console.log('steps:', Object.keys(STEPS).join(' ')); process.exit(1) }
STEPS[step](...args)
