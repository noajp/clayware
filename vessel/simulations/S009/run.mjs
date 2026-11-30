#!/usr/bin/env node
// S009 の組み立てを、器の入口（CLI --profile sim、area sustainment のコマンドだけ）で、scenario の日付の順に流す。
// このトークンは Space の持ち主のものだが、台帳には AI（Clay）として記録される。人の操作（与信の責任者・CEO の承認、
// Finance Manager の当てはめと締め、CEO の利率の版の承認）は流せない（ELE_GAP-024）。人の操作の所では、Clay が試して
// 断られることを確かめる。
// 使い方: node vessel/simulations/S009/run.mjs <step>   （先に define.mjs と data.mjs）
//   setup / readback / run <from> <to>（その間の日の出来事を日付の順に） / day <d>
//   view <key> <day> [csv] / exceptions / list <type> [all] / history <id> / schedule <loan>
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sim, one, show, flat } from './lib.mjs'
import { LOANS } from './data.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const IDS = join(HERE, 'ids.json')
const ids = existsSync(IDS) ? JSON.parse(readFileSync(IDS, 'utf8')) : {}
const save = () => writeFileSync(IDS, JSON.stringify(ids, null, 2) + '\n')
const FN = () => ids.functionId
const definition = () => { const { contract, ...def } = JSON.parse(readFileSync(join(HERE, 'function.json'), 'utf8')); return def }

const records = (type, all) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, ...(all ? [] : ['--current']), '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const ingest = (intake, file, note) => {
  const r = sim('ingest-sustainment-records', FN(), '--intake', intake, '--note', note ?? `S009：${file}`, '--csv', `@${join(HERE, 'data', file)}`)
  if (!r.ok) { console.log('  ingest', file, one(r.body).slice(0, 2500)); return null }
  const d = r.body.data
  console.log('  ingest', intake, file, JSON.stringify({ inserted: d.inserted, skipped: d.skipped, restated: d.restated, problems: d.problems ?? d.errors, refused: d.refused }).slice(0, 2500))
  return d
}
const confirm = (id, note) => sim('confirm-sustainment-record', id, '--note', note)
const tryConfirm = (label, id, note) => { const c = confirm(id, note); console.log(`  ${label}:`, c.ok ? 'confirmed' : 'refused — ' + one(c.body).slice(0, 700)); return c.ok }
const confirmClaims = (type, label) => { for (const r of records(type).filter((x) => x.stage === 'claim')) tryConfirm(label(r), r.id, 'S009：規程どおりなら Clay が確定する') }
const assert = (type, day, fields, note) => sim('assert-sustainment-record', FN(), '--type-key', type, '--occurred-on', day, '--note', note, '--fields', JSON.stringify(fields))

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
  for (const x of e.exceptions) console.log(' ', x.type, x.rule, x.label ?? '', x.fields.receipt ?? x.fields.loan_no ?? '', x.fields.account ?? '', x.fields.candidate ?? '')
  for (const u of e.unevaluated.slice(0, 10)) console.log('  unevaluated', u.type, u.rule, u.reason)
  return e
}
// 予定表の行は配分の行で、一覧（list-sustainment-records）には出ず、規範と射影からだけ読める（build.md C2）
const schedule = (loan, day = '2027-12-31') => view('schedule', day, false, (c) => c.Loan === loan)
const loanRow = (day, loan) => view('arrears', day, false, (c) => c.Loan_No === loan)

// 人の操作（承認・当てはめ・締め）：Clay として試し、断られることを確かめる
const approveApplication = (l, stage, day) => {
  const app = records('application').find((x) => x.fields.loan_no === l.loan)
  if (!app) return console.log('  no application', l.loan)
  tryConfirm(`${day} ${l.loan} 段階 ${stage}（${stage === 1 ? '与信の責任者' : 'CEO'}）を Clay が試す`, app.id, `S009：${stage === 1 ? '与信の責任者' : 'CEO'}の承認（Clay が代わりに試す）`)
}

const EVENTS = {
  '2026-10-22'() {
    if (ids.rateProposal) return
    const r = sim('propose-sustainment-norm-version', FN(), '--norm', JSON.stringify({ key: 'kik_rate', valid_from: '2026-11-01', value: { amount: '0.09' } }), '--note', 'S009：与信の責任者が KIK の利率を 9% に下げる版を出す（Clay が代わりに出す）')
    show('  propose kik_rate v2', r, 1500)
    if (r.ok) { ids.rateProposal = r.body.data.id ?? r.body.data.proposal?.id; save() }
  },
  '2026-10-23'() {
    if (ids.rateProposal) {
      show('  CEO approves kik_rate v2 (Clay tries)', sim('confirm-sustainment-norm-version', ids.rateProposal, '--note', 'S009：CEO の承認（Clay が代わりに試す）'), 1500)
      readback()
      // 版 2 は人の承認を流せないので効かない。2026-11-20 の L-1004 に版 2 が当たるよう、提案を取り下げ、FDE が定義書に直接入れる（build.md C1）
      if (!ids.rateDirect) {
        show('  withdraw proposal', sim('reject-sustainment-norm-version', ids.rateProposal, '--note', 'S009：CEO の承認を無人で流せないため取り下げ、定義書に直接入れる（ELE_GAP-024）'), 600)
        redefine(true)
        ids.rateDirect = true; save()
      }
    }
  },
  '2026-11-30'() {
    // C2：L-1006 の段階 1 を Clay が承認しようとする（上の申込みの日の処理で試す）
  },
  '2026-12-03'() { schedule('L-1006') },
  '2026-12-16'() { checks('2026-12-16') },
  '2026-12-17'() { loanRow('2026-12-17', 'L-1002') },
  '2026-12-18'() {
    // C3：同じ明細を 2 回取り込む。SLK0000021 は確認待ちに残り、Clay は候補を主張する
    ingest('paybill_csv', 'paybill-2026-12-18.csv', 'S009：paybill-2026-12-18.csv（2 回目）')
    const day = records('repayment', true).filter((x) => String(x.fields.time).startsWith('2026-12-18'))
    console.log('  2026-12-18 rows', day.length, day.map((x) => x.fields.receipt).join(' '))
    exceptions()
    const r21 = records('repayment').find((x) => x.fields.receipt === 'SLK0000021')
    console.log('  SLK0000021 candidate', r21?.fields.candidate)
    if (r21 && !ids.candidate) {
      const r = assert('apply', '2026-12-18', { receipt: 'SLK0000021', loan: r21.fields.candidate, reason: `候補（Clay）：MSISDN ${r21.fields.msisdn} は ${r21.fields.candidate} の借り手の電話番号、額 ${flat(r21.fields.paid_in)} は 1 回分` }, 'S009：Clay が合わない返済の候補を主張する')
      show('  candidate apply', r, 600)
      if (r.ok) { ids.candidate = r.body.data.ids[0]; save() }
    }
    if (ids.candidate) tryConfirm('Clay が当てようとする', ids.candidate, 'S009：Clay が SLK0000021 を当てようとする')
  },
  '2026-12-21'() { checks('2026-12-21') },
  '2026-12-22'() {
    // C3：Finance Manager が理由つきで L-1004 に当てる。人の操作なので流せない。Clay の候補を Clay が確定しようとすると断られる
    if (ids.candidate) tryConfirm('Finance Manager の当てはめ（Clay が代わりに試す）', ids.candidate, 'S009：MSISDN matches borrower of L-1004, customer confirmed by phone')
    checks('2026-12-22')
  },
  '2026-12-31'() { checks('2026-12-31'); report('2026-12-31') },
  '2027-01-02'() {
    show('  close 2026-12 (Clay)', sim('close-sustainment-period', FN(), '--closing', 'month', '--from', '2026-12-01', '--to', '2026-12-31', '--note', 'S009：Clay が 12 月を締めようとする'), 1500)
  },
  '2027-01-04'() {
    const before = records('repayment', true).length
    ingest('paybill_csv', 'paybill-2026-12.csv', 'S009：2027-01-04 に取り込む 12 月分の明細')
    confirmClaims('repayment', (r) => r.fields.receipt)
    console.log('  repayment records', before, '→', records('repayment', true).length)
    show('  closings', sim('list-sustainment-closings', FN()), 1500)
    loanRow('2026-12-31', 'L-1005')
    report('2026-12-31')
  },
}

function checks(day) {
  for (const loan of ['L-1002', 'L-1003', 'L-1004', 'L-1005']) loanRow(day, loan)
}
function report(day) {
  view('arrears', day)
  view('arrears', day, true)
  view('par', day)
  view('par', day, true)
}
function readback() {
  const r = sim('get-sustainment-function', FN())
  if (!r.ok) return show('function', r)
  const d = r.body.data.definition
  for (const n of d.norms.filter((x) => x.value !== undefined)) console.log('  norm', n.key, 'v' + n.version, JSON.stringify(n.value), n.valid_from ?? '', '〜', n.valid_to ?? '', n.proposal ? `proposal ${n.proposal}` : '')
  if (r.body.data.normProposals) console.log('  normProposals', JSON.stringify(r.body.data.normProposals).slice(0, 2500))
  console.log('  status', r.body.data.status, 'published', r.body.data.publishedAt)
}
function redefine(withV2) {
  const def = definition()
  if (withV2) {
    const v1 = def.norms.find((n) => n.key === 'kik_rate')
    v1.valid_to = '2026-10-31'
    def.norms.splice(def.norms.indexOf(v1) + 1, 0, { ...v1, value: { amount: '0.09' }, valid_from: '2026-11-01', valid_to: undefined, version: 2 })
    delete def.norms[def.norms.indexOf(v1) + 1].valid_to
  }
  show('  draft', sim('set-sustainment-function-status', FN(), '--status', 'draft'), 100)
  show('  update', sim('update-sustainment-function', FN(), '--json', JSON.stringify({ definition: def })), 300)
  show('  publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 2000)
}

function runDay(d) {
  const has = (f) => existsSync(join(HERE, 'data', f))
  const todo = []
  if (has(`b2c-${d}.csv`)) todo.push(() => { ingest('b2c_csv', `b2c-${d}.csv`); confirmClaims('disbursement', (r) => `${r.fields.loan_no} 貸し出しを確定`) })
  if (has(`paybill-${d}.csv`)) todo.push(() => { ingest('paybill_csv', `paybill-${d}.csv`); confirmClaims('repayment', (r) => `${r.fields.receipt}`) })
  for (const l of LOANS) {
    if (l.applied === d) todo.push(() => {
      if (records('application', true).some((x) => x.fields.loan_no === l.loan)) return
      show(`  application ${l.loan}`, assert('application', d, { loan_no: l.loan, product: l.product, borrower: l.borrower, msisdn: l.msisdn, officer: l.officer, principal: { amount: String(l.principal), currency: 'KES' } }, `S009：${l.officer} の申込み（Clay が用紙を写す）`), 400)
      // 出した本人（融資担当）の承認：トークンの持ち主と融資担当を分けられないので、Clay として試す
      if (l.loan === 'L-1006') approveApplication(l, 1, `${d}（Clay）`)
    })
    if (l.step1 === d) todo.push(() => approveApplication(l, 1, d))
    if (l.step2 === d) todo.push(() => approveApplication(l, 2, d))
  }
  if (EVENTS[d]) todo.push(EVENTS[d])
  if (!todo.length) return
  console.log(`# ${d}`)
  for (const f of todo) f()
}

const steps = {
  setup() {
    if (!ids.sustainmentId) {
      const r = sim('create-sustainment', '--name', '【架空】Tumaini Mashinani Microfinance 貸付', '--description', '【架空】ケニアの 50 人のマイクロファイナンスの、貸付の実行・返済の予定表・延滞の段階分けと月末の報告。S009 のシミュレーション')
      show('sustainment', r, 300)
      if (!r.ok) return
      ids.sustainmentId = r.body.data.id; save()
    }
    if (!ids.functionId) {
      const r = sim('create-sustainment-function', ids.sustainmentId, '--json', JSON.stringify({ name: '【架空】貸付・返済の予定表・延滞', differences: '申込みの段階の承認から貸し出しを確定し、予定表を規程（版つきの利息・期日・祝日）で作り、M-Pesa の返済を当て、延滞・段階・引当と月末の報告を出す', definition: definition() }))
      show('function', r, 300)
      if (!r.ok) return
      ids.functionId = r.body.data.id; save()
    }
    show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 4000)
    // 延滞の段階（会社の与信の規程の表）を 2026-07-01 に入れる
    if (!ids.bands) {
      ['Normal', 'Watch', 'Substandard', 'Doubtful', 'Loss', 'Total'].forEach((name, i) => show(`band ${name}`, assert('band', '2026-07-01', { name, seq: i + 1 }, 'S009：与信の規程の段階'), 200))
      confirmClaims('band', (r) => r.fields.name)
      ids.bands = true; save()
    }
  },
  readback() { readback() },
  // 定義書を直して公開し直す（射影を足したとき）。版 2 を直接入れた後なら、それも入れたまま
  redefine() { redefine(Boolean(ids.rateDirect)) },
  run() {
    const from = process.argv[3], to = process.argv[4]
    for (let d = from; d <= to; d = new Date(Date.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10)) runDay(d)
  },
  day() { runDay(process.argv[3]) },
  view() { view(process.argv[3], process.argv[4], process.argv[5] === 'csv') },
  exceptions() { exceptions() },
  schedule() { schedule(process.argv[3]) },
  list() { for (const r of records(process.argv[3], process.argv[4] === 'all')) console.log(r.id, r.stage, JSON.stringify(r.fields).slice(0, 600)) },
  record() { const r = records(process.argv[3], true).find((x) => x.id === process.argv[4]); console.log(JSON.stringify(r, null, 1).slice(0, 6000)) },
  history() { show('history', sim('get-sustainment-record-history', process.argv[3]), 8000) },
}

const step = process.argv[2]
if (!steps[step]) { console.error(`step: ${Object.keys(steps).join(' | ')}`); process.exit(1) }
steps[step]()
