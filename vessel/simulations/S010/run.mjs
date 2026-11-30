#!/usr/bin/env node
// S010 の組み立てを、器の入口（CLI --profile sim、area sustainment のコマンドだけ）で、scenario の日付の順に流す。
// このトークンは Space の持ち主のものだが、台帳には AI（Clay）として記録される。人の操作（Project Manager の出来高、
// Commercial Manager・Director の承認と送付・通知の確定・Variation の承認・PC、Bookkeeper の当てはめ、期首の残高）は
// 人として流せない（ELE_GAP-024）。人の操作は Clay の主張として入れ（確定しない）、人の段階では Clay の確定が断られることを確かめる。
// 使い方: node vessel/simulations/S010/run.mjs <step>   （先に define.mjs）
//   setup / readback / run <from> <to> / day <d> / view <key> <day> [csv] / exceptions / list <type> [all] / history <id>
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
const AUD = (a) => ({ amount: String(a), currency: 'AUD' })

const records = (type, all) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, ...(all ? [] : ['--current']), '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const assert = (type, day, fields, note) => sim('assert-sustainment-record', FN(), '--type-key', type, '--occurred-on', day, '--note', note, '--fields', JSON.stringify(fields))
const put = (label, type, day, fields, note) => {
  const r = assert(type, day, fields, `S010：${note}`)
  show(`  ${label}`, r, 500)
  return r.ok ? r.body.data.ids?.[0] : null
}
const tryConfirm = (label, id, note) => {
  const c = sim('confirm-sustainment-record', id, '--note', note)
  console.log(`  ${label}:`, c.ok ? 'confirmed ' + JSON.stringify(c.body.data).slice(0, 300) : 'refused — ' + one(c.body).slice(0, 700))
  return c.ok
}
const ingest = (file, note) => {
  const r = sim('ingest-sustainment-records', FN(), '--intake', 'bank_csv', '--note', note ?? `S010：${file}`, '--csv', `@${join(HERE, 'data', file)}`)
  if (!r.ok) { console.log('  ingest', file, one(r.body).slice(0, 2500)); return null }
  const d = r.body.data
  console.log('  ingest', file, JSON.stringify({ inserted: d.inserted, skipped: d.skipped, problems: d.problems ?? d.errors, refused: d.refused }).slice(0, 1500))
  for (const x of records('receipt').filter((x) => x.stage === 'claim')) tryConfirm(`${x.fields.txn} を Clay が確定`, x.id, 'S010：明細の取り込み（Clay の規程）')
  return d
}
const byNo = (type, no) => records(type, true).find((x) => x.fields.claim_no === no && x.stage !== 'reversed')

const view = (key, day, csv, filter) => {
  const r = sim('get-sustainment-projection', FN(), '--view', key, '--day', day, ...(csv ? ['--format', 'csv'] : []))
  if (!r.ok) { console.log(key, day, one(r.body).slice(0, 2500)); return null }
  if (csv) { console.log(`== ${key} ${day} csv\n${r.body.data.csv}`); return r.body.data.csv }
  const v = r.body.data.view
  console.log(`== ${key} ${day}`)
  for (const row of (v.rows ?? []).filter((x) => !filter || filter(x.columns))) console.log(' ', Object.entries(row.columns).map(([k, x]) => `${k}=${flat(x)}`).join(' '), row.unevaluated ? 'UNEVALUATED ' + JSON.stringify(row.unevaluated).slice(0, 800) : '')
  if (v.unevaluated?.length) console.log('  view unevaluated', JSON.stringify(v.unevaluated).slice(0, 1500))
  return v
}
const exceptions = () => {
  const r = sim('get-sustainment-projection', FN(), '--exceptions')
  if (!r.ok) return console.log('exceptions', one(r.body).slice(0, 2000))
  const e = r.body.data.exceptions
  console.log(`== exceptions (${e.exceptions.length})`)
  for (const x of e.exceptions) console.log(' ', x.type, x.rule, x.fields.claim_no ?? x.fields.txn ?? '', x.fields.reference ?? '', x.fields.candidate ?? '')
  for (const u of e.unevaluated.slice(0, 10)) console.log('  unevaluated', u.type, u.rule, u.reason)
  return e
}
const claimRow = (no) => {
  const c = byNo('claim', no)
  if (!c) return console.log('  no claim', no)
  const f = c.fields
  console.log(`  ${no} [${c.stage}] gross=${flat(f.gross)} cs=${flat(f.contract_sum)} wb=${flat(f.withheld_before)} rb=${flat(f.released_before)} withheld=${flat(f.withheld)} released=${flat(f.released)} ex=${flat(f.ex_gst)} gst=${flat(f.gst)} total=${flat(f.total)} pc=${f.pc_date} dlp=${f.dlp_end} from=${f.release_from}`)
  if (c.evidence?.norms) console.log('    norms', JSON.stringify({ broken: c.evidence.norms.broken, unevaluated: c.evidence.norms.unevaluated, read: c.evidence.norms.read }).slice(0, 800))
  return c
}

// 出来高（Project Manager が入れる。Clay の主張として）
const PROGRESS = {
  '2026-08-25': ['2026-08-25', { '01': 30, '02': 0, '03': 10, '04': 0 }],
  '2026-09-25': ['2026-09-25', { '01': 70, '02': 25, '03': 30, '04': 0, V01: 50 }],
  '2026-10-23': ['2026-10-25', { '01': 100, '02': 60, '03': 60, '04': 50, V01: 100 }],
  '2026-11-25': ['2026-11-25', { '01': 100, '02': 100, '03': 100, '04': 100, V01: 100, V02: 100 }],
}
const enterProgress = (day) => {
  const [ref, pcts] = PROGRESS[day]
  for (const [line, pct] of Object.entries(pcts)) put(`progress ${ref} ${line} ${pct}%`, 'progress', day, { project: 'P-301', ref_date: ref, line, pct }, `Project Manager の出来高（${ref}、${line}）`)
}
const draftClaim = (no, project, kind, ref, day) => {
  if (byNo('claim', no)) return claimRow(no)
  const id = put(`claim ${no}`, 'claim', day, { claim_no: no, project, kind, ref_date: ref }, `Clay が ${ref} の出来高から請求を下書きする`)
  if (id) { ids.claims = { ...(ids.claims ?? {}), [no]: id }; save() }
  claimRow(no)
  return id
}
const serve = (no, day) => {
  if (byNo('serve', no)) return
  put(`serve ${no}`, 'serve', day, { claim_no: no, served_on: day }, `Commercial Manager が ${no} を送付する（Clay が代わりに記録する）`)
  const s = byNo('serve', no)
  console.log(`  ${no} notice_by=${s?.fields.notice_by} due_on=${s?.fields.due_on}`, JSON.stringify(s?.evidence?.norms?.broken ?? null))
}
// 承認：Commercial Manager（段階 1）と Director（段階 2）。人なので流せない。Clay として試し、断られることを確かめる
const approve = (no, who) => {
  const c = byNo('claim', no)
  if (c) tryConfirm(`${no} の承認（${who}、Clay が代わりに試す）`, c.id, `S010：${who}の承認（Clay が代わりに試す）`)
}
const notice = (no, day, amount, reason) => {
  if (byNo('ps', no)) return
  put(`ps ${no}`, 'ps', day, { claim_no: no, received_on: day, amount: AUD(amount), ...(reason ? { reason } : { reason: '' }) }, `Commercial Manager が ${no} の支払いの通知を確定する（Clay が代わりに記録する）`)
  const p = byNo('ps', no)
  if (p) tryConfirm(`${no} の通知の確定（Commercial Manager、Clay が代わりに試す）`, p.id, 'S010：Commercial Manager の確定（Clay が代わりに試す）')
}

const EVENTS = {
  '2026-08-03'() { setupRecords() },
  '2026-08-25'() { enterProgress('2026-08-25'); draftClaim('P301-PC01', 'P-301', 'Progress', '2026-08-25', '2026-08-25'); approve('P301-PC01', 'Commercial Manager'); serve('P301-PC01', '2026-08-25') },
  '2026-09-04'() { notice('P301-PC01', '2026-09-04', '67320.00') },
  '2026-09-08'() { put('variation V01', 'variation', '2026-09-08', { project: 'P-301', code: 'V01', name: 'Bulkhead to reception', submitted: AUD(12000), submitted_on: '2026-09-08' }, 'Commercial Manager が V01 を出す') },
  '2026-09-17'() { view('retention', '2026-09-17', false, (c) => c.Project === 'P-301') },
  '2026-09-18'() {
    put('V01 approved CI-104', 'sov_line', '2026-09-18', { project: 'P-301', line: 'V01', name: 'Bulkhead to reception', amount: AUD(12000), from: '2026-09-18', ci: 'CI-104' }, 'Commercial Manager が V01 の承認（指示書 CI-104）を記録する')
    view('retention', '2026-09-18', false, (c) => c.Project === 'P-301')
  },
  '2026-09-25'() { enterProgress('2026-09-25'); draftClaim('P301-PC02', 'P-301', 'Progress', '2026-09-25', '2026-09-25'); approve('P301-PC02', 'Commercial Manager'); serve('P301-PC02', '2026-09-25') },
  '2026-09-30'() { view('retention', '2026-09-30', false, (c) => c.Project === 'P-301') },
  '2026-10-06'() { put('variation V02', 'variation', '2026-10-06', { project: 'P-301', code: 'V02', name: 'Additional glazed partition', submitted: AUD(8000), submitted_on: '2026-10-06' }, 'Commercial Manager が V02 を出す') },
  '2026-10-12'() { view('claims', '2026-10-12') },
  '2026-10-13'() { view('claims', '2026-10-13') },
  '2026-10-14'() { notice('P301-PC02', '2026-10-14', '128700.00', 'Ceilings assessed at 20%'); view('claims', '2026-10-14') },
  '2026-10-23'() {
    enterProgress('2026-10-23')
    // C2：承認待ちの V02 に 50%、V01 に 110% を入れようとする
    put('C2 V02 50%（承認待ち）', 'progress', '2026-10-23', { project: 'P-301', ref_date: '2026-10-25', line: 'V02', pct: 50 }, 'Project Manager が V02 に 50% を入れようとする')
    put('C2 V01 110%', 'progress', '2026-10-23', { project: 'P-301', ref_date: '2026-10-25', line: 'V01', pct: 110 }, 'Project Manager が V01 に 110% を入れようとする')
    // C6：T-9002 は参照欄が合わず確認待ち。Clay は候補を主張し、確定しようとすると断られる
    exceptions()
    const t = records('receipt').find((x) => x.fields.txn === 'T-9002')
    console.log('  T-9002 candidate', t?.fields.candidate)
    if (t && !ids.candidate) {
      ids.candidate = put('candidate apply', 'apply', '2026-10-23', { txn: 'T-9002', claim_no: t.fields.candidate, reason: `候補（Clay）：Description ${t.fields.description} は Corvan の明細に出る名前、額 ${flat(t.fields.amount)} は ${t.fields.candidate} の払う額 − 当たった入金` }, 'Clay が合わない入金の候補を主張する')
      save()
    }
    if (ids.candidate) tryConfirm('Clay が T-9002 を当てようとする', ids.candidate, 'S010：Clay が T-9002 を当てようとする')
  },
  '2026-10-26'() {
    draftClaim('P301-PC03', 'P-301', 'Progress', '2026-10-25', '2026-10-26')
    // C3：Project Manager、Clay、Commercial Manager の後の送付、Director、送付
    approve('P301-PC03', 'Project Manager')
    approve('P301-PC03', 'Clay')
    approve('P301-PC03', 'Commercial Manager')
    serve('P301-PC03', '2026-10-26')
    approve('P301-PC03', 'Director')
    // C6：Bookkeeper が理由つきで T-9002 を PC02 に当てる（Clay の候補を確定する形。人なので流せない）
    if (ids.candidate) tryConfirm('Bookkeeper の当てはめ（Clay が代わりに試す）', ids.candidate, 'S010：Corvan remittance advice confirms payment of P301-PC02')
  },
  '2026-10-31'() { view('retention', '2026-10-31', false, (c) => c.Project === 'P-301') },
  '2026-11-03'() {
    put('V02 approved CI-118', 'sov_line', '2026-11-03', { project: 'P-301', line: 'V02', name: 'Additional glazed partition', amount: AUD(7000), from: '2026-11-03', ci: 'CI-118' }, 'Commercial Manager が V02 の承認（指示書 CI-118）を記録する')
    view('retention', '2026-11-03', false, (c) => c.Project === 'P-301')
    view('variations', '2026-11-03')
  },
  '2026-11-06'() { noticeFromFile(); view('claims', '2026-11-06', false, (c) => c.Claim_No === 'P301-PC03') },
  '2026-11-20'() { put('PC P-301', 'pc', '2026-11-20', { project: 'P-301', pc_date: '2026-11-20', certificate: 'PC-CERT-301' }, 'Commercial Manager が P-301 の PC（PC-CERT-301）を記録する') },
  '2026-11-23'() {
    ingest('bank-2026-11-23.csv', 'S010：bank-2026-11-23.csv（2 回目）')
    const day = records('receipt', true).filter((x) => x.fields.date === '2026-11-23')
    console.log('  2026-11-23 rows', day.length, day.map((x) => x.fields.txn).join(' '))
  },
  '2026-11-25'() {
    enterProgress('2026-11-25'); draftClaim('P301-PC04', 'P-301', 'Progress', '2026-11-25', '2026-11-25')
    approve('P301-PC04', 'Commercial Manager'); approve('P301-PC04', 'Director'); serve('P301-PC04', '2026-11-25')
    // C7：DLP の終わりの前に P-287 の解放の請求を作ろうとする
    put('C7 P287-RR01 before DLP end', 'claim', '2026-11-25', { claim_no: 'P287-RR01', project: 'P-287', kind: 'Release', ref_date: '2026-11-25' }, 'Clay が P-287 の解放の請求を作ろうとする')
  },
  '2026-11-30'() { view('retention', '2026-11-30'); view('retention', '2026-11-30', true) },
  '2026-12-04'() { notice('P301-PC04', '2026-12-04', '157437.50') },
  '2026-12-14'() { draftClaim('P287-RR01', 'P-287', 'Release', '2026-12-14', '2026-12-14'); approve('P287-RR01', 'Commercial Manager'); serve('P287-RR01', '2026-12-14') },
  '2027-01-04'() { notice('P287-RR01', '2027-01-04', '9900.00') },
  '2027-01-15'() { report('2027-01-15') },
}

function noticeFromFile() {
  // C5：Clay が届いた PDF（ここでは通知の文面）から通知を下書きし、確定しようとすると断られる
  const before = byNo('ps', 'P301-PC03')
  if (before && before.evidence?.file) return
  if (before) show('  reverse the earlier Clay draft (typed in)', sim('reverse-sustainment-record', before.id, '--note', 'S010：ファイルの取り込み口から下書きし直すため、手で写した下書きを打ち消す'), 300)
  const r = sim('ingest-sustainment-file', FN(), '--intake', 'ps_pdf', '--note', 'S010：Corvan の支払いの通知（P301-PC03）', '--name', 'payment-schedule-P301-PC03.txt', '--text', readFileSync(join(HERE, 'data', 'ps-P301-PC03.txt'), 'utf8'))
  show('  ingest ps file', r, 1500)
  let p = byNo('ps', 'P301-PC03')
  if (!p) {
    // ファイルの取り込みが使えないときは、Clay の主張として入れる（build.md C5）
    put('ps P301-PC03 (Clay draft)', 'ps', '2026-11-06', { claim_no: 'P301-PC03', received_on: '2026-11-06', amount: AUD('160380.00'), reason: 'Joinery assessed at 50% — reception desk not installed' }, 'Clay が PDF から通知を下書きする')
    p = byNo('ps', 'P301-PC03')
  }
  if (p) {
    console.log('  ps P301-PC03', JSON.stringify(p.fields))
    tryConfirm('Clay が通知を確定しようとする', p.id, 'S010：Clay が通知を確定しようとする')
    tryConfirm('Commercial Manager の確定（Clay が代わりに試す）', p.id, 'S010：Commercial Manager の確定（Clay が代わりに試す）')
  }
}

function setupRecords() {
  if (ids.setup) return
  put('Corvan', 'contractor', '2026-08-03', { name: '【架空】Corvan Constructions Pty Ltd', short: 'Corvan', bank_name: 'CORVAN CONSTRUCTIONS' }, '元請け')
  put('Meridian', 'contractor', '2026-08-03', { name: '【架空】Meridian Build Group Pty Ltd', short: 'Meridian', bank_name: 'MERIDIAN BUILD GROUP' }, '元請け')
  put('contract P-301', 'contract', '2026-08-03', { project: 'P-301', site: '【架空】Harbourline House 12 階', contractor: 'Corvan', original_sum: AUD(480000) }, '契約')
  put('contract P-287', 'contract', '2026-08-03', { project: 'P-287', site: '【架空】Parramatta Medical Suites', contractor: 'Meridian', original_sum: AUD(360000) }, '契約')
  for (const [line, name, amount] of [['01', 'Partitions', 180000], ['02', 'Ceilings', 120000], ['03', 'Joinery', 140000], ['04', 'Doors & Hardware', 40000]])
    put(`sov ${line}`, 'sov_line', '2026-08-03', { project: 'P-301', line, name, amount: AUD(amount), from: '2026-08-03', ci: '' }, '契約の内訳')
  put('opening P-287', 'opening', '2026-08-03', { project: 'P-287', contract_sum: AUD(360000), withheld: AUD(18000), released: AUD(9000), pc_date: '2025-12-11', reason: 'Opening balance from Retentions.xlsx, agreed with Meridian statement 2026-07-31' }, 'Commercial Manager の期首の残高（Clay が代わりに記録する）')
  ids.setup = true; save()
}

function report(day) {
  view('claims', day); view('claims', day, true)
  view('retention', day); view('retention', day, true)
}
function readback() {
  const r = sim('get-sustainment-function', FN())
  if (!r.ok) return show('function', r)
  const d = r.body.data.definition
  for (const n of d.norms.filter((x) => x.value !== undefined)) console.log('  norm', n.key, 'v' + n.version, JSON.stringify(n.value))
  console.log('  status', r.body.data.status, 'published', r.body.data.publishedAt)
}
function redefine() {
  show('  draft', sim('set-sustainment-function-status', FN(), '--status', 'draft'), 100)
  show('  update', sim('update-sustainment-function', FN(), '--json', JSON.stringify({ definition: definition() })), 300)
  show('  publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 3000)
}
function runDay(d) {
  const todo = []
  if (existsSync(join(HERE, 'data', `bank-${d}.csv`))) todo.push(() => ingest(`bank-${d}.csv`))
  if (EVENTS[d]) todo.push(EVENTS[d])
  if (!todo.length) return
  console.log(`# ${d}`)
  for (const f of todo) f()
}

const steps = {
  setup() {
    if (!ids.sustainmentId) {
      const r = sim('create-sustainment', '--name', '【架空】Wattlegrove Interiors 出来高の請求', '--description', '【架空】オーストラリアの 20 人の内装の下請けの、契約に対する出来高の請求と保留金の積み立てと解放。S010 のシミュレーション')
      show('sustainment', r, 300)
      if (!r.ok) return
      ids.sustainmentId = r.body.data.id; save()
    }
    if (!ids.functionId) {
      const r = sim('create-sustainment-function', ids.sustainmentId, '--json', JSON.stringify({ name: '【架空】出来高の請求・保留金・入金', differences: '契約の内訳と出来高の累計から毎月の請求を作り、保留金を上限まで差し引いて PC と DLP の後に解放し、支払いの通知と期日を営業日で追い、入金を当てる', definition: definition() }))
      show('function', r, 300)
      if (!r.ok) return
      ids.functionId = r.body.data.id; save()
    }
    show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 4000)
  },
  readback() { readback() },
  redefine() { redefine() },
  // 定義書を直した後に、その日の出来事の一部だけを流し直す（出来高は二重に入れない）
  c7() { put('C7 P287-RR01 before DLP end', 'claim', '2026-11-25', { claim_no: 'P287-RR01', project: 'P-287', kind: 'Release', ref_date: '2026-11-25' }, 'Clay が P-287 の解放の請求を作ろうとする') },
  file() { noticeFromFile(); view('claims', '2026-11-06', false, (c) => c.Claim_No === 'P301-PC03') },
  run() {
    const from = process.argv[3], to = process.argv[4]
    for (let d = from; d <= to; d = new Date(Date.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10)) runDay(d)
  },
  day() { runDay(process.argv[3]) },
  view() { view(process.argv[3], process.argv[4], process.argv[5] === 'csv') },
  exceptions() { exceptions() },
  claim() { claimRow(process.argv[3]) },
  list() { for (const r of records(process.argv[3], process.argv[4] === 'all')) console.log(r.id, r.stage, JSON.stringify(r.fields).slice(0, 600)) },
  history() { show('history', sim('get-sustainment-record-history', process.argv[3]), 8000) },
}

const step = process.argv[2]
if (!steps[step]) { console.error(`step: ${Object.keys(steps).join(' | ')}`); process.exit(1) }
steps[step]()
