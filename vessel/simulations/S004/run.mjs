#!/usr/bin/env node
// S004 の組み立てを、器の入口（CLI --profile sim、area sustainment のコマンドだけ）で流すスクリプト。
// 使い方: node vessel/simulations/S004/run.mjs <step>
//   setup       Sustainment と機能を作り、公開する（function.json）
//   employees   従業員 8 人を主張する
//   roster      勤務表の CSV を 2 回取り込む（C2）
//   punches     打刻の CSV を 2 回取り込む（C2）
//   attendance  勤務表の行ごとに勤怠を主張する（規範が入り・出・遅刻・手当を埋める）（C2）
//   confirm <型> Clay（このトークンは AI として記録される）が、その型の主張をすべて確定してみる
//   leave       休暇の CSV を取り込む（C3）
//   requests    打刻の修正と残業の申請 Q1〜Q5、委任を主張する（C3・C4）
//   views       勤怠の一覧と委託先に渡す値を読む（C2・C6）
//   after       締めの後の休暇 L2 を取り込み、渡す値を読み直す（C7）
// 作ったものの id は ids.json に足していく（器が返した値だけ）。
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '../../..')
const IDS = join(HERE, 'ids.json')
const ids = existsSync(IDS) ? JSON.parse(readFileSync(IDS, 'utf8')) : {}
const save = () => writeFileSync(IDS, JSON.stringify(ids, null, 2) + '\n')

export function sim(command, ...args) {
  try {
    const out = execFileSync('node', [join(REPO, 'sdk/cli/clayware.mjs'), '--profile', 'sim', command, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return { ok: true, body: JSON.parse(out) }
  } catch (e) {
    return { ok: false, code: e.status, body: (e.stdout || '') + (e.stderr || '') }
  }
}
const show = (label, r, n = 600) => console.log(label, r.ok ? JSON.stringify(r.body.data).slice(0, n) : r.body.slice(0, 1500))
const FN = () => ids.functionId
const ingest = (intake, file) => sim('ingest-sustainment-records', FN(), '--intake', intake, '--note', file, '--csv', `@${join(HERE, file)}`)
const records = (type) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, '--current', '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}

const EMPLOYEES = [
  ['E101', '【架空】Asha Kulkarni', 'オペレーター', 'T01', 'M01'],
  ['E102', '【架空】Rohan Deshpande', 'オペレーター', 'T01', 'M01'],
  ['E103', '【架空】Meera Joshi', 'オペレーター', 'T01', 'M01'],
  ['E104', '【架空】Vikram Patil', 'オペレーター', 'T01', 'M01'],
  ['T01', '【架空】Sunil Gaikwad', 'TL', 'なし', 'M01'],
  ['T02', '【架空】Nisha Pawar', 'TL', 'なし', 'M01'],
  ['M01', '【架空】Farhan Shaikh', 'オペレーションの責任者', 'なし', 'なし'],
  ['H01', '【架空】Kavita Rane', '人事', 'なし', 'なし'],
]

const steps = {
  setup() {
    if (!ids.sustainmentId) {
      const r = sim('create-sustainment', '--name', '【架空】Kesarwadi Voice Services 勤怠', '--description', '【架空】プネーの 200 人の BPO の勤怠（シフト・打刻・残業の承認・月の締め）。S004 のシミュレーション')
      show('sustainment', r, 300)
      if (!r.ok) return
      ids.sustainmentId = r.body.data.id
      save()
    }
    if (!ids.functionId) {
      const def = JSON.parse(readFileSync(join(HERE, 'function.json'), 'utf8'))
      const r = sim('create-sustainment-function', ids.sustainmentId, '--json', JSON.stringify(def))
      show('function', r, 300)
      if (!r.ok) return
      ids.functionId = r.body.data.id
      save()
    }
    show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 300)
  },
  // function.json を直したとき：下書きに戻し、型・規範・取り込み口・確認の流れ・射影を置き換えて公開し直す
  redefine() {
    const def = JSON.parse(readFileSync(join(HERE, 'function.json'), 'utf8'))
    const { types, norms, intakes, approvals, matches, views, sections, intent } = def
    show('draft', sim('set-sustainment-function-status', FN(), '--status', 'draft'), 100)
    show('update', sim('update-sustainment-function', FN(), '--json', JSON.stringify({ types, norms, intakes, approvals, matches, views, sections, intent })), 100)
    show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 300)
  },
  employees() {
    ids.employees ??= {}
    for (const [code, name, role, tl, manager] of EMPLOYEES) {
      if (ids.employees[code]) continue
      const process = role === 'オペレーター' || role === 'TL' ? '米国の医療費の請求の電話' : 'なし'
      const r = sim('assert-sustainment-record', FN(), '--type-key', 'employee', '--json', JSON.stringify({ fields: { code, name, role, process, tl, manager } }))
      show(code, r, 200)
      if (r.ok) ids.employees[code] = r.body.data.ids[0]
    }
    save()
  },
  roster() { for (const n of [1, 2]) show(`roster #${n}`, ingest('roster_csv', 'roster-2026-11-16.csv'), 800) },
  punches() { for (const n of [1, 2]) show(`punches #${n}`, ingest('punches_csv', 'punches-2026-11-16.csv'), 800) },
  attendance() {
    ids.attendance ??= {}
    for (const r of records('roster')) {
      const key = `${r.fields.emp_code} ${r.fields.date}`
      if (ids.attendance[key]) continue
      const a = sim('assert-sustainment-record', FN(), '--type-key', 'attendance', '--occurred-on', r.fields.date, '--note', 'S004：勤務表の行の勤怠を、規範で打刻から出す',
        '--json', JSON.stringify({ fields: { roster: r.id, emp_code: r.fields.emp_code, date: r.fields.date } }))
      if (!a.ok) { show(key, a); continue }
      ids.attendance[key] = a.body.data.ids[0]
      const f = a.body.data.fields
      console.log(key, f.shift, 'punches', f.punches, 'in', f.in_at, 'out', f.out_at, 'late', f.late, 'allowance', f.allowance?.amount, 'unevaluated', JSON.stringify(a.body.data.norms?.unevaluated?.map((u) => u.rule) ?? []))
    }
    save()
  },
  confirm() {
    const type = process.argv[3]
    let ok = 0, refused = 0
    for (const r of records(type).filter((x) => x.stage === 'claim')) {
      const c = sim('confirm-sustainment-record', r.id, '--note', 'S004：規範どおりなら Clay が確定する')
      const label = `${r.fields.emp_code ?? r.fields.code ?? ''} ${r.fields.date ?? ''}`
      if (c.ok) { ok++; console.log('confirmed', label) } else { refused++; console.log('refused', label, c.body.replace(/\s+/g, ' ').slice(0, 300)) }
    }
    console.log(`${type}: confirmed ${ok}, refused ${refused}`)
  },
  leave() { for (const n of [1, 2]) show(`leave #${n}`, ingest('leave_csv', 'leave-2026-11.csv'), 800) },
  requests() {
    ids.requests ??= {}
    const E = ids.employees
    const REQS = {
      Q1: ['punch_fix', { emp: E.E103, emp_code: 'E103', date: '2026-11-17', action: '出を足す', at: '2026-11-18 03:32', filed_on: '2026-11-18' }, '2026-11-18'],
      Q2: ['ot_request', { emp: E.E104, emp_code: 'E104', date: '2026-11-17', hours: { amount: '1.0', unit: 'h' }, filed_on: '2026-11-18' }, '2026-11-18'],
      Q3: ['ot_request', { emp: E.E101, emp_code: 'E101', date: '2026-11-18', hours: { amount: '2.5', unit: 'h' }, filed_on: '2026-11-19' }, '2026-11-19'],
      Q4: ['ot_request', { emp: E.E103, emp_code: 'E103', date: '2026-11-20', hours: { amount: '2.0', unit: 'h' }, filed_on: '2026-11-21' }, '2026-11-21'],
      Q5: ['punch_fix', { emp: E.E102, emp_code: 'E102', date: '2026-11-19', action: '出を直す', at: '2026-11-20 04:30', filed_on: '2026-11-25' }, '2026-11-25'],
      D1: ['delegation', { from_tl: 'T01', to_tl: 'T02', valid_from: '2026-11-19', valid_to: '2026-11-20', set_on: '2026-11-18' }, '2026-11-18'],
    }
    for (const [k, [type, fields, day]] of Object.entries(REQS)) {
      if (ids.requests[k]) continue
      const r = sim('assert-sustainment-record', FN(), '--type-key', type, '--occurred-on', day, '--note', `S004 ${k}`, '--json', JSON.stringify({ fields }))
      if (!r.ok) { show(k, r); continue }
      ids.requests[k] = r.body.data.ids[0]
      const rec = records(type).find((x) => x.id === ids.requests[k])
      console.log(k, type, 'route', JSON.stringify(rec?.evidence?.route ?? null))
    }
    save()
  },
  views() {
    const day = process.argv[3] ?? '2026-11-25'
    show('attendance_status', sim('get-sustainment-projection', FN(), '--view', 'attendance_status', '--day', day), 6000)
    show('payroll_export', sim('get-sustainment-projection', FN(), '--view', 'payroll_export', '--day', day), 4000)
  },
  after() {
    show('leave L2', ingest('leave_csv', 'leave-after-close.csv'), 800)
    for (const day of ['2026-11-25', '2026-12-25']) show(`payroll_export ${day}`, sim('get-sustainment-projection', FN(), '--view', 'payroll_export', '--day', day), 4000)
  },
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const step = process.argv[2]
  if (!steps[step]) { console.error(`step: ${Object.keys(steps).join(' | ')}`); process.exit(1) }
  steps[step]()
}
