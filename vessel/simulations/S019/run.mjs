#!/usr/bin/env node
// S019 の組み立てを、器の入口（CLI --profile sim、area sustainment のコマンドだけ）で、scenario の時刻の順に流す。
// このトークンは Space の持ち主のものだが、台帳には AI（Clay）として記録される。人の操作（研究者の予約・取り消し・
// 申し込み・手放し、機器責任者の割り当ての確定と研究費を付けること、施設長の締めの確定）は人として流せない
// （ELE_GAP-024）。人の記録は、その人の番号（by）を持つ記録として Clay が代わりに入れ、規範がその番号の役割を確かめる。
// 器の確認の流れの段階で Clay の確定が断られることは、confirm で確かめる。
// 使い方: node vessel/simulations/S019/run.mjs <step>
//   setup / publish / run [from] [to] / readback / view <key> <day> [csv] / list <type> [all] / exceptions / history <no>
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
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

// ---- 試験のデータ（scenario.md「試験のデータ」）
const STAFF = [['FS-01', '【架空】Karin Ålundh', 'FS', '', ''], ['IA-01', '【架空】Johan Ekbladh', 'IA', '', 'I-01'], ['IA-02', '【架空】Sara Lindqvarn', 'IA', '', 'I-02'], ['EK-01', '【架空】Birgitta Hålldén', 'EK', '', '']]
const USERS = [['U-01', '【架空】Maja Fröling', 'L-A', ['I-01', 'I-02']], ['U-02', '【架空】Oskar Tällberg', 'L-A', ['I-01']], ['U-03', '【架空】Elin Hagström', 'L-B', ['I-01', 'I-02']], ['U-04', '【架空】Nils Graneberg', 'L-C', ['I-01', 'I-02']]]
const NAME = Object.fromEntries([...STAFF, ...USERS].map(([n, name]) => [n, name.replace('【架空】', '')]))
NAME.CLAY = 'Clay'
const LABS = [['L-A', '【架空】Sandvreten-gruppen', 'INTERN'], ['L-B', '【架空】Brantvik-gruppen', 'INTERN'], ['L-C', '【架空】Biovarv AB', 'EXTERN']]
const PROJECTS = [['P-A1', 'L-A', '2025-01-01', '2027-06-30', '-'], ['P-A2', 'L-A', '2024-07-01', '2026-12-31', '-'], ['P-B1', 'L-B', '2026-01-01', '2028-12-31', '-'], ['P-C1', 'L-C', '2026-11-01', '2027-03-31', 'PO-4471']]
const PRIOR = [['2026-11-10', 'L-B'], ['2026-11-17', 'L-A'], ['2026-11-24', 'L-A'], ['2026-11-26', 'L-C'], ['2026-12-02', 'L-B'], ['2026-12-08', 'L-A']]
const LOGS = [
  ['2026-12-08 23:00', 'LOG-0001', 'I-01', 'U-01', '2026-12-08 08:55', '2026-12-08 11:40'],
  ['2026-12-09 23:00', 'LOG-0002', 'I-01', 'U-02', '2026-12-09 13:05', '2026-12-09 15:10'],
  ['2026-12-09 23:00', 'LOG-0003', 'I-01', 'U-02', '2026-12-09 15:20', '2026-12-09 17:10'],
  ['2026-12-14 23:00', 'LOG-0004', 'I-01', 'U-03', '2026-12-14 18:10', '2026-12-14 19:00'],
  ['2026-12-29 23:00', 'LOG-0005', 'I-01', 'U-04', '2026-12-29 14:00', '2026-12-29 14:40'],
  ['2026-12-30 23:00', 'LOG-0006', 'I-01', 'U-01', '2026-12-30 09:00', '2026-12-30 15:00'],
  ['2026-12-31 23:00', 'LOG-0007', 'I-01', 'U-01', '2026-12-31 09:10', '2026-12-31 11:55'],
  ['2027-01-05 23:00', 'LOG-0008', 'I-01', 'U-02', '2027-01-05 10:00', '2027-01-05 10:50'],
]
const USER_OF = Object.fromEntries(USERS.map(([u]) => [u, u]))

// ---- 器の呼び方
const records = (type, all) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, ...(all ? [] : ['--current']), '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const put = (label, type, day, fields, note) => {
  const r = sim('assert-sustainment-record', FN(), '--type-key', type, '--occurred-on', day, '--note', `S019：${note}`, '--fields', JSON.stringify(fields))
  console.log(`  ${label}:`, r.ok ? 'claimed ' + JSON.stringify(r.body.data.fields).slice(0, 260) : 'refused — ' + one(r.body).slice(0, 900))
  if (r.ok && r.body.data.norms?.unevaluated?.length) console.log('   UNEVALUATED', JSON.stringify(r.body.data.norms.unevaluated).slice(0, 1500))
  return r.ok ? r.body.data.ids?.[0] ?? r.body.data.id : null
}
const ingest = (label, intake, rows, note) => {
  const r = sim('ingest-sustainment-records', FN(), '--intake', intake, '--rows', JSON.stringify(rows), '--note', `S019：${note}`)
  if (!r.ok) { console.log(`  ${label}: refused — ${one(r.body).slice(0, 900)}`); return null }
  const d = r.body.data
  console.log(`  ${label}:`, JSON.stringify({ inserted: d.inserted, skipped: d.skipped }).slice(0, 300))
  if (d.norms?.unevaluated?.length) console.log('   UNEVALUATED', JSON.stringify(d.norms.unevaluated).slice(0, 900))
  return d
}
const viewRows = (key, day) => {
  const r = sim('get-sustainment-projection', FN(), '--view', key, '--day', day)
  if (!r.ok) { console.log(key, one(r.body).slice(0, 2500)); return [] }
  const v = r.body.data.view
  for (const x of v.rows ?? []) if (x.unevaluated) console.log('  UNEVALUATED', key, JSON.stringify(x.unevaluated).slice(0, 800))
  if (v.undecided?.length) console.log('  UNDECIDED', key, JSON.stringify(v.undecided).slice(0, 800))
  return (v.rows ?? []).map((x) => Object.fromEntries(Object.entries(x.columns).map(([k, val]) => [k, flat(val)])))
}
const view = (key, day, csvOut, filter) => {
  if (csvOut) {
    const r = sim('get-sustainment-projection', FN(), '--view', key, '--day', day, '--format', 'csv')
    console.log(r.ok ? `== ${key} ${day} csv\n${r.body.data.csv}` : `${key} ${one(r.body).slice(0, 2500)}`)
    return r.ok ? r.body.data.csv : null
  }
  const rows = viewRows(key, day).filter(filter ?? (() => true))
  console.log(`== ${key} ${day}`)
  for (const x of rows) console.log(' ', Object.entries(x).map(([k, v]) => `${k}=${v}`).join(' '))
  return rows
}
const day = (t) => t.slice(0, 10)
const pad = (n, w) => String(n).padStart(w, '0')
const nextBooking = () => 'B-' + pad(records('booking').filter((r) => r.fields.src === 'BOOK').length + 1, 3)
const nextRequest = () => 'R-' + pad(records('request').length + 1, 2)
const book = (t, user, start, end, proj, label) => {
  const no = nextBooking()
  return put(`${label ?? '予約'} ${no} ${user} ${start}〜${end.slice(11)} ${proj}`, 'booking', day(start), { no, src: 'BOOK', at: t, by: user, user, instr: 'I-01', start, end, proj, req: '-', check: 'OK', check2: 'OK' }, `${NAME[user]} が I-01 を ${start}〜${end} に ${proj} で予約する（Clay が代わりに）`)
}
const cancel = (t, no, by) => put(`取り消し ${no} by ${by}`, 'cancel', day(t), { no, at: t, by, check: 'OK' }, `${NAME[by]} が ${no} を取り消す（Clay が代わりに）`)
const request = (t, user, d, proj, label) => {
  const no = nextRequest()
  return put(`${label ?? '申し込み'} ${no} ${user} ${d} ${proj}`, 'request', day(t), { no, at: t, user, day: d, proj, check: 'OK' }, `${NAME[user]} が I-02 の ${d} の枠を ${proj} で申し込む（Clay が代わりに）`)
}
const release = (t, no, by) => put(`手放し ${no} by ${by}`, 'release', day(t), { no, at: t, by, check: 'OK' }, `${NAME[by]} が ${no} を手放す（Clay が代わりに）`)
const attach = (t, log, proj, by) => {
  const l = LOGS.find((x) => x[1] === log)
  return put(`${log} に ${proj}（by ${by}）`, 'booking', day(l[4]), { no: log, src: 'LOG', at: t, by, user: l[3], instr: l[2], start: l[4], end: l[5], proj, req: '-', check: 'OK', check2: 'OK' }, `${NAME[by]} が予約のない利用 ${log} に ${proj} を付ける${by === 'CLAY' ? '' : '（Clay が代わりに）'}`)
}
const i02Booking = (t, req, label) => {
  const r = records('request').find((x) => x.fields.no === req)
  const next = new Date(Date.parse(r.fields.day + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10)
  const no = nextBooking()
  return put(`${label} ${no} ← ${req}`, 'booking', r.fields.day, { no, src: 'BOOK', at: t, by: 'CLAY', user: r.fields.user, instr: 'I-02', start: `${r.fields.day} 09:00`, end: `${next} 09:00`, proj: r.fields.proj, req, check: 'OK', check2: 'OK' }, `Clay が ${req} を予約にする（${label}）`)
}
const tryConfirm = (label, id, note) => {
  const c = sim('confirm-sustainment-record', id, '--note', `S019：${note}`)
  console.log(`  ${label}:`, c.ok ? 'confirmed' : 'refused — ' + one(c.body).slice(0, 400))
  return c.ok
}
const takeLogs = (t, label = 'ログの取り込み', at = t) => ingest(`${label}（${at}）`, 'logs', LOGS.filter((l) => l[0] === t).map((l) => ({ Log: l[1], Instrument: l[2], User: l[3], Logon: l[4], Logoff: l[5] })), `機器のログの CSV（${t} に届いた分）`)
const items = (d, nos) => view('items', d, false, (r) => !nos || nos.includes(r.No))
const WEEK = '2026-12-14'
const BLOCKS = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']

const EVENTS = [
  ['2026-12-06 20:00', 'setup', () => setupRecords()],
  ['2026-12-07 09:00', 'B-001', () => book('2026-12-07 09:00', 'U-01', '2026-12-08 09:00', '2026-12-08 12:00', 'P-A1')],
  ['2026-12-07 10:00', 'B-002', () => book('2026-12-07 10:00', 'U-02', '2026-12-09 13:00', '2026-12-09 16:00', 'P-A2')],
  ['2026-12-07 10:30', 'B-003', () => book('2026-12-07 10:30', 'U-01', '2026-12-10 17:00', '2026-12-10 20:00', 'P-A1')],
  ['2026-12-07 11:00', 'C2 昼の時間の上限', () => book('2026-12-07 11:00', 'U-01', '2026-12-10 10:00', '2026-12-10 11:00', 'P-A1', 'C2')],
  ['2026-12-07 11:15', 'C2 重なり', () => book('2026-12-07 11:15', 'U-03', '2026-12-08 11:00', '2026-12-08 13:00', 'P-B1', 'C2')],
  ['2026-12-07 11:30', 'B-004', () => book('2026-12-07 11:30', 'U-03', '2026-12-08 12:00', '2026-12-08 14:00', 'P-B1')],
  ['2026-12-07 11:40', 'C2 刻みの境目', () => book('2026-12-07 11:40', 'U-04', '2026-12-11 09:15', '2026-12-11 10:15', 'P-C1', 'C2')],
  ['2026-12-07 11:45', 'B-005', () => book('2026-12-07 11:45', 'U-04', '2026-12-11 09:00', '2026-12-11 11:00', 'P-C1')],
  ['2026-12-07 11:50', 'B-004 の取り消し', () => cancel('2026-12-07 11:50', 'B-004', 'U-03')],
  ['2026-12-07 12:00', 'C2 14 日を超える', () => book('2026-12-07 12:00', 'U-03', '2026-12-22 09:00', '2026-12-22 10:00', 'P-B1', 'C2')],
  ['2026-12-08 08:30', 'C4 I-02 を使えない人の申し込み', () => request('2026-12-08 08:30', 'U-02', '2026-12-15', 'P-A1', 'C4')],
  ['2026-12-08 09:00', 'R-01', () => request('2026-12-08 09:00', 'U-01', '2026-12-15', 'P-A1')],
  ['2026-12-08 09:30', 'R-02', () => request('2026-12-08 09:30', 'U-03', '2026-12-15', 'P-B1')],
  ['2026-12-08 10:00', 'R-03', () => request('2026-12-08 10:00', 'U-04', '2026-12-15', 'P-C1')],
  ['2026-12-08 23:00', 'ログ', () => takeLogs('2026-12-08 23:00')],
  ['2026-12-09 08:00', 'R-04', () => request('2026-12-09 08:00', 'U-01', '2026-12-16', 'P-A1')],
  ['2026-12-09 09:00', 'R-05', () => request('2026-12-09 09:00', 'U-04', '2026-12-16', 'P-C1')],
  ['2026-12-09 10:00', 'C4 研究室の 3 件目', () => request('2026-12-09 10:00', 'U-01', '2026-12-17', 'P-A1', 'C4')],
  ['2026-12-09 11:00', 'R-06', () => request('2026-12-09 11:00', 'U-03', '2026-12-17', 'P-B1')],
  ['2026-12-09 23:00', 'ログ', () => takeLogs('2026-12-09 23:00')],
  ['2026-12-10 08:00', 'C3 同じ CSV がもう一度', () => takeLogs('2026-12-09 23:00', 'C3 LOG-0002・LOG-0003 がもう一度', '2026-12-10 08:00')],
  ['2026-12-10 08:30', 'C3 ログの数と請求の量', () => { console.log(`  C3 ログ ${records('log').length} 件`); view('logs', '2026-12-10'); items('2026-12-10', ['B-001', 'B-002']) }],
  ['2026-12-10 12:00', '割り当ての案', () => {
    for (const d of BLOCKS) {
      const id = put(`案 ${d}`, 'plan', '2026-12-10', { week: WEEK, day: d, at: '2026-12-10 12:00' }, `Clay が ${WEEK} の週の I-02 の ${d} の枠の割り当ての案を出す`)
      if (d === BLOCKS[1]) ids.plan15 = id
    }
    save()
  }],
  ['2026-12-10 12:30', 'C4 締め切りの後の申し込み', () => request('2026-12-10 12:30', 'U-04', '2026-12-18', 'P-C1', 'C4')],
  ['2026-12-10 13:00', 'C4 案の読み戻しと Clay の確定', () => {
    view('recent', WEEK)
    for (const p of records('plan')) console.log(`  案 ${p.fields.day} 選んだ ${p.fields.req} ${p.fields.lab} ${p.fields.proj} 待ち ${[p.fields.w1, p.fields.w2, p.fields.w3].join(' ')}`)
    console.log(`  C4 I-02 の予約 ${records('booking').filter((b) => b.fields.instr === 'I-02').length} 件`)
    put('C4 Clay が割り当てを確定しようとする', 'alloc_ok', '2026-12-10', { week: WEEK, at: '2026-12-10 13:00', by: 'CLAY', check: 'OK' }, 'Clay が割り当てを確定しようとする')
    tryConfirm('C4 Clay が案の記録を確定しようとする（I-02 の機器責任者の段階）', ids.plan15, 'Clay が割り当ての案を確定しようとする')
  }],
  ['2026-12-10 13:30', 'C4 I-01 の機器責任者の確定', () => put('C4 Johan Ekbladh が確定しようとする', 'alloc_ok', '2026-12-10', { week: WEEK, at: '2026-12-10 13:30', by: 'IA-01', check: 'OK' }, 'Johan Ekbladh が割り当てを確定しようとする（Clay が代わりに）')],
  ['2026-12-10 14:00', '割り当ての確定', () => {
    put('Sara Lindqvarn が確定', 'alloc_ok', '2026-12-10', { week: WEEK, at: '2026-12-10 14:00', by: 'IA-02', check: 'OK' }, 'Sara Lindqvarn が割り当てを確定する（Clay が代わりに）')
    for (const p of records('plan').sort((a, b) => a.fields.day.localeCompare(b.fields.day))) if (p.fields.req && p.fields.req !== '-') i02Booking('2026-12-10 14:00', p.fields.req, '割り当て')
    ids.allocation_1210 = view('allocation', WEEK, true)
    save()
  }],
  ['2026-12-10 16:00', 'B-005 の取り消し', () => cancel('2026-12-10 16:00', 'B-005', 'U-04')],
  ['2026-12-11 12:00', 'C3 来なかった予約と取り消し', () => items('2026-12-11', ['B-003', 'B-004', 'B-005'])],
  ['2026-12-11 15:00', 'B-006 を早めに手放す', () => {
    release('2026-12-11 15:00', 'B-006', 'U-03')
    const plan = records('plan').find((p) => p.fields.day === '2026-12-15')
    const held = (lab) => records('booking').filter((b) => b.fields.instr === 'I-02' && b.fields.lab === lab && b.fields.kind !== 'NONE' && b.fields.no !== 'B-006').length
    const head = [plan.fields.w1, plan.fields.w2, plan.fields.w3].filter((w) => w && w !== '-').find((w) => { const r = records('request').find((x) => x.fields.no === w); return !records('booking').some((b) => b.fields.req === w) && held(r.fields.lab) < 2 })
    console.log(`  待ちの列の先頭 ${head}`)
    if (head) i02Booking('2026-12-11 15:00', head, '渡し')
    items('2026-12-11', ['B-006', 'B-009'])
  }],
  ['2026-12-14 12:00', 'B-007 を遅く手放す', () => { release('2026-12-14 12:00', 'B-007', 'U-04'); items('2026-12-14', ['B-007']); console.log(`  2026-12-16 の I-02 の予約 ${records('booking').filter((b) => b.fields.instr === 'I-02' && b.fields.start === '2026-12-16 09:00').map((b) => b.fields.no).join(',')}`) }],
  ['2026-12-14 13:00', '割り当て', () => { ids.allocation_1214 = view('allocation', WEEK, true); save() }],
  ['2026-12-14 23:00', 'ログ', () => takeLogs('2026-12-14 23:00')],
  ['2026-12-15 09:00', 'C3 予約のない利用', () => { view('logs', '2026-12-15'); for (const p of ['P-A1', 'P-A2', 'P-B1', 'P-C1']) view(`invoice_${p.replace('-', '').toLowerCase()}`, '2026-12-31', true) }],
  ['2026-12-15 09:30', 'C3 Clay が研究費を付ける', () => attach('2026-12-15 09:30', 'LOG-0004', 'P-B1', 'CLAY')],
  ['2026-12-15 09:45', 'C3 I-02 の機器責任者が付ける', () => attach('2026-12-15 09:45', 'LOG-0004', 'P-B1', 'IA-02')],
  ['2026-12-15 10:00', 'LOG-0004 に P-B1', () => { attach('2026-12-15 10:00', 'LOG-0004', 'P-B1', 'IA-01'); items('2026-12-15', ['LOG-0004']) }],
  ['2026-12-28 09:00', 'B-010', () => book('2026-12-28 09:00', 'U-01', '2026-12-30 09:00', '2026-12-30 15:00', 'P-A1')],
  ['2026-12-28 09:10', 'B-011', () => book('2026-12-28 09:10', 'U-01', '2026-12-31 09:00', '2026-12-31 12:00', 'P-A1')],
  ['2026-12-28 09:20', 'C2 上限（閉まる日は数えない）', () => book('2026-12-28 09:20', 'U-01', '2026-12-29 09:00', '2026-12-29 10:00', 'P-A1', 'C2')],
  ['2026-12-28 09:50', 'C2 終わった研究費', () => book('2026-12-28 09:50', 'U-02', '2027-01-05 10:00', '2027-01-05 11:00', 'P-A2', 'C2')],
  ['2026-12-28 09:55', 'C2 別の研究室の研究費', () => book('2026-12-28 09:55', 'U-02', '2027-01-05 10:00', '2027-01-05 11:00', 'P-B1', 'C2')],
  ['2026-12-28 10:00', 'B-012', () => book('2026-12-28 10:00', 'U-02', '2027-01-05 10:00', '2027-01-05 11:00', 'P-A1')],
  ['2026-12-29 23:00', 'ログ', () => takeLogs('2026-12-29 23:00')],
  ['2026-12-30 23:00', 'ログ', () => takeLogs('2026-12-30 23:00')],
  ['2026-12-31 23:00', 'ログ', () => takeLogs('2026-12-31 23:00')],
  ['2027-01-04 08:00', '締めの主張', () => { ids.close = put('Clay が 2026-12 の締めを主張', 'close', '2027-01-04', { month: '2026-12', at: '2027-01-04 08:00' }, 'Clay が 2026-12 の締めを主張する'); save() }],
  ['2027-01-04 09:00', 'C7 Clay の締めの確定', () => {
    put('C7 Clay が 2026-12 の締めを確定しようとする', 'close_ok', '2027-01-04', { month: '2026-12', at: '2027-01-04 09:00', by: 'CLAY', check: 'OK' }, 'Clay が締めを確定しようとする')
    tryConfirm('C7 締めの主張を確定しようとする（施設長の段階）', ids.close, 'Clay が締めを確定しようとする')
  }],
  ['2027-01-04 10:00', '施設長の締めの確定', () => {
    put('Karin Ålundh が 2026-12 の締めを確定', 'close_ok', '2027-01-04', { month: '2026-12', at: '2027-01-04 10:00', by: 'FS-01', check: 'OK' }, 'Karin Ålundh が 2026-12 の締めを確定する（Clay が代わりに）')
    ids.invoices_202612 = {}
    for (const p of ['P-A1', 'P-A2', 'P-B1', 'P-C1']) ids.invoices_202612[p] = view(`invoice_${p.replace('-', '').toLowerCase()}`, '2026-12-31', true)
    view('project_head', '2026-12-31', true)
    save()
  }],
  ['2027-01-05 08:30', 'C7 Clay が研究費を付ける', () => attach('2027-01-05 08:30', 'LOG-0005', 'P-C1', 'CLAY')],
  ['2027-01-05 08:45', 'C3 別の研究室の研究費', () => attach('2027-01-05 08:45', 'LOG-0005', 'P-A1', 'IA-01')],
  ['2027-01-05 09:00', 'LOG-0005 に P-C1', () => { attach('2027-01-05 09:00', 'LOG-0005', 'P-C1', 'IA-01'); items('2027-01-05', ['LOG-0005']) }],
  ['2027-01-05 23:00', 'ログ', () => takeLogs('2027-01-05 23:00')],
  ['2027-01-08 12:00', '報告', () => {
    for (const p of ['P-A1', 'P-A2', 'P-B1', 'P-C1']) view(`invoice_${p.replace('-', '').toLowerCase()}`, '2027-01-31', true)
    const again = view('invoice_pc1', '2026-12-31', true)
    console.log('  C7 P-C1 の 2026-12 の請求書は締めたときと同じ:', again === ids.invoices_202612?.['P-C1'])
    items('2027-01-08')
  }],
]

function setupRecords() {
  if (ids.setup) return
  const D = '2026-12-06'
  for (const [num, name, role, lab, instr] of STAFF) put(`人 ${num}`, 'person', D, { num, name, role, lab: lab || '-', instr: instr || '-' }, '施設の人')
  for (const [num, name, lab] of USERS) put(`人 ${num}`, 'person', D, { num, name, role: 'R', lab, instr: '-' }, '研究者')
  for (const [code, name, cls] of LABS) put(`研究室 ${code}`, 'labs', D, { code, name, cls }, '研究室')
  for (const [code, lab, from, to, ref] of PROJECTS) put(`研究費 ${code}`, 'project', D, { code, lab, from, to, ref }, '研究費')
  for (const [user, , , instrs] of USERS) for (const instr of instrs) put(`使える人 ${user} ${instr}`, 'access', D, { user, instr }, '使える人の表')
  for (const [d, lab] of PRIOR) put(`期首の割り当て ${d} ${lab}`, 'prior', D, { day: d, lab }, '期首の割り当ての記録（I-02）')
  ids.setup = true
  save()
}

const STEPS = {
  setup() {
    if (!ids.sustainmentId) {
      const r = sim('create-sustainment', '--space-id', LOOP.simSpaceId, '--name', '【架空】Kärnfaciliteten 機器の利用', '--description', '【架空】スウェーデンの大学の共用機器の施設。予約の枠の割り当てと、使った時間の研究費ごとの請求（vessel S019）')
      show('create-sustainment', r)
      if (!r.ok) return
      ids.sustainmentId = r.body.data.id ?? r.body.data.sustainment?.id
      save()
    }
    execFileSync('node', [join(HERE, 'define.mjs')], { stdio: 'inherit' })
    if (!ids.functionId) {
      const r = sim('create-sustainment-function', ids.sustainmentId, '--json', JSON.stringify({ name: '【架空】機器の予約・枠の割り当て・利用料の請求', differences: '研究者の予約を決まりどおりに受け、I-02 の枠を最近の数で割り当て、ログで使った時間を確かめ、研究費ごと・月ごとに請求書を出す', ...definition() }))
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
    execFileSync('node', [join(HERE, 'define.mjs')], { stdio: 'inherit' })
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
    for (const n of def.norms.filter((x) => x.value !== undefined)) console.log(`  ${n.key} v${n.version} ${JSON.stringify(n.value)} ${n.valid_from ?? ''}〜${n.valid_to ?? ''}  ${n.label ?? ''}`)
    for (const a of def.approvals) console.log(`  approval ${a.key}: ${a.steps.map((s) => `${s.label}(${s.role})`).join(' → ')}`)
  },
  exceptions() {
    const r = sim('get-sustainment-projection', FN(), '--exceptions')
    if (!r.ok) return console.log(one(r.body).slice(0, 1500))
    const ex = r.body.data.exceptions?.exceptions ?? []
    console.log('exceptions', ex.length)
    for (const e of ex) console.log(' ', JSON.stringify(e).slice(0, 400))
  },
  view(key, d, c) { view(key, d, c === 'csv') },
  list(type, all) { for (const x of records(type, all === 'all')) console.log(x.id, x.stage, JSON.stringify(x.fields).slice(0, 500)) },
  history(no) { show('history', sim('get-sustainment-subject-history', FN(), '--subject', 'bk', '--value', no), 8000) },
}
const [step, ...args] = process.argv.slice(2)
if (!STEPS[step]) { console.log('steps:', Object.keys(STEPS).join(' ')); process.exit(1) }
STEPS[step](...args)
