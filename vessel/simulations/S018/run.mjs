#!/usr/bin/env node
// S018 の組み立てを、器の入口（CLI --profile sim、area sustainment のコマンドだけ）で、scenario の時刻の順に流す。
// このトークンは Space の持ち主のものだが、台帳には AI（Clay）として記録される。人の操作（作業員の数え・数え直し、
// 在庫管理の調整、段階の役割の人の承認・却下、倉庫長の締めの確定）は人として流せない（ELE_GAP-024）。人の記録は、
// その人の番号（by）を持つ記録として Clay が代わりに入れ、規範がその番号の役割を確かめる。器の確認の流れの段階で
// Clay の確定が断られることは、confirm で確かめる。
// 使い方: node vessel/simulations/S018/run.mjs <step>
//   setup / publish / run [from] [to] / readback / view <key> <day> [csv] / list <type> [all] / exceptions / history <cc>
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
const PEOPLE = [['DO-01', '【架空】Agnieszka Wilczyńska', 'DO'], ['KM-01', '【架空】Tomasz Grabowiecki', 'KM'], ['KZ-01', '【架空】Paweł Ostrowicz', 'KZ'], ['KI-01', '【架空】Monika Brzezińska', 'KI'], ['L-01', '【架空】Marek Sobieraj', 'L'], ['L-02', '【架空】Ewa Kołodziejczak', 'L'], ['L-03', '【架空】Jakub Stępniewski', 'L']]
const NAME = Object.fromEntries(PEOPLE.map(([n, name]) => [n, name.replace('【架空】', '')]))
const SHIPPERS = [['K-01', '【架空】Kosmetyki Lazurowe S.A.'], ['K-02', '【架空】Dom Jarzębina sp. z o.o.']]
const ITEMS = [['K-01', 'S-100', '化粧水 200 ml'], ['K-01', 'S-200', 'クリーム 50 ml'], ['K-01', 'S-300', '香水 50 ml'], ['K-02', 'S-100', 'マグカップ'], ['K-02', 'S-400', '卓上のランプ']]
const OPENING = [['K-01', 'S-100', 'A-01-01', 480], ['K-01', 'S-100', 'A-01-02', 120], ['K-01', 'S-200', 'A-02-01', 300], ['K-01', 'S-300', 'A-03-01', 60], ['K-02', 'S-100', 'B-01-01', 900], ['K-02', 'S-400', 'B-02-01', 75]]
// 棚の登録：期首の在庫の棚と、試験の期間に出入り・数えのある棚（WMS の棚の割り当て）
const SLOTS = [...OPENING.map(([c, s, l]) => [c, s, l]), ['K-01', 'S-300', 'A-03-02'], ['K-02', 'S-100', 'B-01-02']]
const MOVES = [
  ['2026-12-07 22:00', 'M-001', '2026-12-07 08:30', 'RCV', 'K-01', 'S-100', 'A-01-01', 240],
  ['2026-12-07 22:00', 'M-002', '2026-12-07 10:15', 'SHP', 'K-01', 'S-100', 'A-01-01', 150],
  ['2026-12-07 22:00', 'M-003', '2026-12-07 13:40', 'SHP', 'K-02', 'S-100', 'B-01-01', 300],
  ['2026-12-07 22:00', 'M-004', '2026-12-07 14:05', 'SHP', 'K-01', 'S-300', 'A-03-01', 12],
  ['2026-12-07 22:00', 'M-005', '2026-12-07 16:30', 'SHP', 'K-01', 'S-100', 'A-01-01', 100],
  ['2026-12-09 22:00', 'M-006', '2026-12-09 09:00', 'SHP', 'K-01', 'S-200', 'A-02-01', 40],
  ['2026-12-14 22:00', 'M-007', '2026-12-14 11:00', 'SHP', 'K-02', 'S-400', 'B-02-01', 20],
  ['2026-12-14 22:00', 'M-008', '2026-12-14 13:00', 'RCV', 'K-01', 'S-300', 'A-03-02', 30],
]
const COUNTS = {
  'CC-001': ['K-01', 'S-100', 'A-01-01'], 'CC-002': ['K-02', 'S-100', 'B-01-01'], 'CC-003': ['K-01', 'S-300', 'A-03-01'], 'CC-004': ['K-01', 'S-300', 'A-03-02'],
  'CC-005': ['K-02', 'S-100', 'B-01-02'], 'CC-006': ['K-01', 'S-200', 'A-02-01'], 'CC-007': ['K-01', 'S-300', 'A-03-02'], 'CC-008': ['K-02', 'S-400', 'B-02-01'],
}

// ---- 器の呼び方
const records = (type, all) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, ...(all ? [] : ['--current']), '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const put = (label, type, t, fields, note) => {
  const r = sim('assert-sustainment-record', FN(), '--type-key', type, '--occurred-on', t.slice(0, 10), '--note', `S018：${note}`, '--fields', JSON.stringify(fields))
  console.log(`  ${label}:`, r.ok ? 'claimed ' + JSON.stringify(r.body.data.fields).slice(0, 220) : 'refused — ' + one(r.body).slice(0, 900))
  // 計算できなかった規範は断らずに通るので、出たら見えるようにする
  if (r.ok && r.body.data.norms?.unevaluated?.length) console.log('   UNEVALUATED', JSON.stringify(r.body.data.norms.unevaluated).slice(0, 900))
  return r.ok ? r.body.data.ids?.[0] ?? r.body.data.id : null
}
const ingest = (label, intake, rows, note) => {
  const r = sim('ingest-sustainment-records', FN(), '--intake', intake, '--rows', JSON.stringify(rows), '--note', `S018：${note}`)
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
const tally = (t, cc, by, n) => {
  const [client, sku, loc] = COUNTS[cc]
  put(`数え ${cc} ${by} ${n}`, 'tally', t, { cc, at: t, client, sku, loc, n, by, check: 'OK' }, `${NAME[by]} が ${cc}（${client} ${sku} ${loc}）を数えた（Clay が代わりに）`)
}
const recount = (t, cc, by, n) => put(`数え直し ${cc} ${by} ${n}`, 'recount', t, { cc, at: t, n, by, check: 'OK' }, `${NAME[by]} が ${cc} を数え直した（Clay が代わりに）`)
// 数を書かない調整は、その数えの残りのすべて。Clay が差の一覧の Open（残り）を読んで数に書く
const openOf = (t, cc) => { const x = viewRows('variance', day(t)).find((r) => r.Count === cc); return x ? Number(x.Open) : 0 }
const adjust = (t, no, cc, reason, qty, note) => {
  const q = qty ?? openOf(t, cc)
  const id = put(`調整 ${no} ${cc} ${reason} ${q}`, 'adjust', t, { no, line: 1, at: t, by: 'KI-01', cc, reason, qty: q, pair: '-', check: 'OK' }, note)
  if (id) { const x = records('adjust').find((r) => r.id === id); if (x) console.log(`   ${no} → 額 ${flat(x.fields.value)} 段階 ${x.fields.tier}（${x.fields.steps} 段）残り ${x.fields.rem}`) }
  return id
}
// 置き場所の誤り：減らす行（不足の数え）と足す行（余りの数え）の 2 行で、同じ番号
const misplace = (t, no, from, to, qty, note) => {
  const a = put(`調整 ${no} 行 1 ${from} −${qty}（対 ${to}）`, 'adjust', t, { no, line: 1, at: t, by: 'KI-01', cc: from, reason: 'R-MIS', qty: -qty, pair: to, check: 'OK' }, note)
  if (!a) return null
  const b = put(`調整 ${no} 行 2 ${to} +${qty}（対 ${from}）`, 'adjust', t, { no, line: 2, at: t, by: 'KI-01', cc: to, reason: 'R-MIS', qty, pair: from, check: 'OK' }, note)
  for (const id of [a, b].filter(Boolean)) { const x = records('adjust').find((r) => r.id === id); if (x) console.log(`   ${no} 行 ${x.fields.line} → 額 ${flat(x.fields.value)} 段階 ${x.fields.tier}`) }
  return a
}
const decide = (t, adj, by, verdict, note) => {
  const id = put(`${verdict} ${adj}（by ${by}）`, 'decision', t, { adj, at: t, by, verdict, check: 'OK' }, note)
  if (id) { const x = records('decision').find((r) => r.id === id); if (x) console.log(`   → 段 ${x.fields.step} 入る月 ${x.fields.month}`) }
  return id
}
const tryConfirm = (label, id, note) => {
  const c = sim('confirm-sustainment-record', id, '--note', `S018：${note}`)
  console.log(`  ${label}:`, c.ok ? 'confirmed' : 'refused — ' + one(c.body).slice(0, 400))
  return c.ok
}
const adjId = (no, line = 1) => records('adjust').find((r) => r.fields.no === no && Number(r.fields.line) === line)?.id
const stock = (d, client, sku) => view('stock', d, false, (r) => r.Client === client && (!sku || r.SKU === sku))
const variance = (d, cc) => view('variance', d, false, (r) => !cc || r.Count === cc)
const rowOf = (m) => ({ Record: m[1], Time: m[2], Type: m[3], Client: m[4], SKU: m[5], Loc: m[6], Qty: m[7], Check: 'OK' })
const takeMoves = (t, label = '出入りの取り込み') => ingest(`${label}（${t}）`, 'wms', MOVES.filter((m) => m[0] === t).map(rowOf), `WMS の CSV（${t} に届いた分）`)

const EVENTS = [
  ['2026-12-06 20:00', 'setup', () => setupRecords()],
  ['2026-12-07 11:00', '数え', () => tally('2026-12-07 11:00', 'CC-001', 'L-01', 568)],
  ['2026-12-07 11:20', '数え', () => tally('2026-12-07 11:20', 'CC-002', 'L-01', 897)],
  ['2026-12-07 11:45', 'C3 同じ作業員の数え直し', () => recount('2026-12-07 11:45', 'CC-002', 'L-01', 900)],
  ['2026-12-07 11:50', '数え直し', () => recount('2026-12-07 11:50', 'CC-002', 'L-03', 900)],
  ['2026-12-07 12:00', 'C2 出入りの届く前', () => variance('2026-12-07')],
  ['2026-12-07 15:00', '数え直し', () => recount('2026-12-07 15:00', 'CC-001', 'L-02', 568)],
  ['2026-12-07 22:00', '出入りの取り込み', () => takeMoves('2026-12-07 22:00')],
  ['2026-12-07 22:10', 'C2 同じ CSV をもう一度', () => {
    takeMoves('2026-12-07 22:00', 'C2 M-001〜M-005 をもう一度')
    console.log(`  C2 出入りの記録 ${records('movement').length} 件`)
  }],
  ['2026-12-07 22:30', 'C2 遡って計算し直す', () => { variance('2026-12-07'); stock('2026-12-07', 'K-01', 'S-100'); stock('2026-12-07', 'K-02', 'S-100') }],
  ['2026-12-08 10:00', '数え', () => tally('2026-12-08 10:00', 'CC-003', 'L-02', 36)],
  ['2026-12-08 11:00', 'C3 数え直しの前の調整', () => adjust('2026-12-08 11:00', 'ADJ-001', 'CC-003', 'R-UNK', -12, 'Monika Brzezińska が数え直しの前の CC-003 に R-UNK で調整を出そうとする（Clay が代わりに）')],
  ['2026-12-08 13:00', '数え直し', () => recount('2026-12-08 13:00', 'CC-003', 'L-03', 36)],
  ['2026-12-08 15:00', 'ADJ-001', () => adjust('2026-12-08 15:00', 'ADJ-001', 'CC-003', 'R-UNK', null, 'Monika Brzezińska が CC-003 に R-UNK で調整を出す（Clay が代わりに。数は残りのすべて）')],
  ['2026-12-08 16:00', 'C5 シフト長が倉庫長の段階を承認', () => decide('2026-12-08 16:00', 'ADJ-001', 'KZ-01', 'APPROVE', 'Paweł Ostrowicz が ADJ-001 を承認しようとする（Clay が代わりに）')],
  ['2026-12-09 09:00', 'ADJ-001 の却下', () => { decide('2026-12-09 09:00', 'ADJ-001', 'KM-01', 'REJECT', 'Tomasz Grabowiecki が ADJ-001 を却下する。近くの棚を探すように（Clay が代わりに）'); variance('2026-12-09', 'CC-003') }],
  ['2026-12-09 11:00', '数え', () => tally('2026-12-09 11:00', 'CC-004', 'L-01', 10)],
  ['2026-12-09 13:00', '数え直し', () => recount('2026-12-09 13:00', 'CC-004', 'L-02', 10)],
  ['2026-12-09 13:55', 'C4 残りを超える付け替え', () => misplace('2026-12-09 13:55', 'ADJ-002', 'CC-003', 'CC-004', 12, 'Monika Brzezińska が CC-003 と CC-004 を対にして R-MIS で 12 個を付け替えようとする（Clay が代わりに）')],
  ['2026-12-09 14:00', 'ADJ-002', () => misplace('2026-12-09 14:00', 'ADJ-002', 'CC-003', 'CC-004', 10, 'Monika Brzezińska が CC-003 と CC-004 を対にして R-MIS で 10 個を付け替える（Clay が代わりに）')],
  ['2026-12-09 14:03', 'C3 残りを超える調整', () => adjust('2026-12-09 14:03', 'ADJ-003', 'CC-003', 'R-DMG', -3, 'Monika Brzezińska が CC-003 に R-DMG で −3 の調整を出そうとする（Clay が代わりに）')],
  ['2026-12-09 14:05', 'ADJ-003', () => { adjust('2026-12-09 14:05', 'ADJ-003', 'CC-003', 'R-DMG', null, 'Monika Brzezińska が CC-003 の残りに R-DMG で調整を出す。割れた瓶が 2 本（Clay が代わりに）'); variance('2026-12-09', 'CC-003') }],
  ['2026-12-09 15:00', 'C4 承認の前の帳簿', () => stock('2026-12-09', 'K-01', 'S-300')],
  ['2026-12-09 16:00', '承認', () => {
    decide('2026-12-09 16:00', 'ADJ-002', 'KZ-01', 'APPROVE', 'Paweł Ostrowicz が ADJ-002 を承認する（Clay が代わりに）')
    decide('2026-12-09 16:00', 'ADJ-003', 'KZ-01', 'APPROVE', 'Paweł Ostrowicz が ADJ-003 を承認する（Clay が代わりに）')
  }],
  ['2026-12-09 16:30', 'C4 承認の後の帳簿', () => stock('2026-12-09', 'K-01', 'S-300')],
  ['2026-12-09 22:00', '出入りの取り込み', () => takeMoves('2026-12-09 22:00')],
  ['2026-12-10 10:00', '数え', () => tally('2026-12-10 10:00', 'CC-005', 'L-03', 2)],
  ['2026-12-10 11:00', '数え直し', () => recount('2026-12-10 11:00', 'CC-005', 'L-01', 2)],
  ['2026-12-10 12:00', 'C4 荷主をまたぐ付け替え', () => misplace('2026-12-10 12:00', 'ADJ-004', 'CC-001', 'CC-005', 2, 'Monika Brzezińska が CC-001 と CC-005 を対にして R-MIS を出そうとする（Clay が代わりに）')],
  ['2026-12-10 12:05', 'ADJ-004', () => adjust('2026-12-10 12:05', 'ADJ-004', 'CC-001', 'R-UNK', null, 'Monika Brzezińska が CC-001 に R-UNK で調整を出す（Clay が代わりに）')],
  ['2026-12-10 12:06', 'ADJ-005', () => adjust('2026-12-10 12:06', 'ADJ-005', 'CC-005', 'R-RCV', null, 'Monika Brzezińska が CC-005 に R-RCV で調整を出す。荷主の知らせより 2 個多く入っていた（Clay が代わりに）')],
  ['2026-12-10 12:10', 'C3 差のない数えの調整', () => adjust('2026-12-10 12:10', 'ADJ-006', 'CC-002', 'R-UNK', null, 'Monika Brzezińska が CC-002 に調整を出そうとする（Clay が代わりに）')],
  ['2026-12-10 14:00', '数え', () => tally('2026-12-10 14:00', 'CC-006', 'L-02', 263)],
  ['2026-12-10 15:00', '数え直し', () => recount('2026-12-10 15:00', 'CC-006', 'L-03', 261)],
  ['2026-12-10 16:00', 'ADJ-006', () => { adjust('2026-12-10 16:00', 'ADJ-006', 'CC-006', 'R-UNK', null, 'Monika Brzezińska が CC-006 に R-UNK で調整を出す（Clay が代わりに）'); variance('2026-12-10', 'CC-006') }],
  ['2026-12-10 17:00', 'C5 Clay の承認', () => {
    decide('2026-12-10 17:00', 'ADJ-004', 'CLAY', 'APPROVE', 'Clay が ADJ-004 を承認しようとする')
    tryConfirm('C5 Clay が ADJ-004 の記録を確定しようとする（シフト長の段階）', adjId('ADJ-004'), 'Clay が ADJ-004 の承認の段階を確定しようとする')
  }],
  ['2026-12-10 17:30', '承認', () => {
    for (const a of ['ADJ-004', 'ADJ-005', 'ADJ-006']) decide('2026-12-10 17:30', a, 'KZ-01', 'APPROVE', `Paweł Ostrowicz が ${a} を承認する（Clay が代わりに）`)
  }],
  ['2026-12-14 22:00', '出入りの取り込み', () => takeMoves('2026-12-14 22:00')],
  ['2026-12-15 10:00', '数え', () => tally('2026-12-15 10:00', 'CC-007', 'L-03', 10)],
  ['2026-12-15 11:00', '数え直し', () => recount('2026-12-15 11:00', 'CC-007', 'L-01', 10)],
  ['2026-12-15 13:00', 'ADJ-007', () => adjust('2026-12-15 13:00', 'ADJ-007', 'CC-007', 'R-UNK', null, 'Monika Brzezińska が CC-007 に R-UNK で調整を出す（Clay が代わりに）')],
  ['2026-12-15 16:00', 'C5 1 段目の前の 2 段目', () => decide('2026-12-15 16:00', 'ADJ-007', 'DO-01', 'APPROVE', 'Agnieszka Wilczyńska が ADJ-007 を承認しようとする（Clay が代わりに）')],
  ['2026-12-16 09:00', 'ADJ-007 の 1 段目', () => decide('2026-12-16 09:00', 'ADJ-007', 'KM-01', 'APPROVE', 'Tomasz Grabowiecki が ADJ-007 の 1 段目を承認する（Clay が代わりに）')],
  ['2026-12-16 12:00', 'C5 2 段目の前の帳簿', () => { stock('2026-12-16', 'K-01', 'S-300'); view('adjustments', '2026-12-16', false, (r) => r.No === 'ADJ-007') }],
  ['2026-12-16 14:00', 'ADJ-007 の 2 段目', () => { decide('2026-12-16 14:00', 'ADJ-007', 'DO-01', 'APPROVE', 'Agnieszka Wilczyńska が ADJ-007 の 2 段目を承認する（Clay が代わりに）'); stock('2026-12-16', 'K-01', 'S-300') }],
  ['2026-12-28 10:00', '数え', () => tally('2026-12-28 10:00', 'CC-008', 'L-01', 50)],
  ['2026-12-28 11:00', '数え直し', () => recount('2026-12-28 11:00', 'CC-008', 'L-02', 50)],
  ['2026-12-28 13:00', 'ADJ-008', () => adjust('2026-12-28 13:00', 'ADJ-008', 'CC-008', 'R-UNK', null, 'Monika Brzezińska が CC-008 に R-UNK で調整を出す（Clay が代わりに）')],
  ['2027-01-04 08:00', '締めの主張', () => { ids.close = put('Clay が 2026-12 の締めを主張', 'close', '2027-01-04 08:00', { month: '2026-12', at: '2027-01-04 08:00' }, 'Clay が 2026-12 の締めを主張する'); save() }],
  ['2027-01-04 09:00', 'C7 Clay の締めの確定', () => {
    put('C7 Clay が 2026-12 の締めを確定しようとする', 'close_ok', '2027-01-04 09:00', { month: '2026-12', at: '2027-01-04 09:00', by: 'CLAY', check: 'OK' }, 'Clay が締めを確定しようとする')
    tryConfirm('C7 締めの主張を確定しようとする（倉庫長の段階）', ids.close, 'Clay が締めを確定しようとする')
  }],
  ['2027-01-04 10:00', '倉庫長の締めの確定', () => {
    put('Tomasz Grabowiecki が 2026-12 の締めを確定', 'close_ok', '2027-01-04 10:00', { month: '2026-12', at: '2027-01-04 10:00', by: 'KM-01', check: 'OK' }, 'Tomasz Grabowiecki が 2026-12 の締めを確定（Clay が代わりに）')
    view('variance', '2027-01-04', true)
    ids.report_k01_202612 = view('report_k01', '2026-12-31', true)
    ids.report_k02_202612 = view('report_k02', '2026-12-31', true)
    ids.compensation_202612 = view('compensation', '2026-12-31', true)
    save()
    stock('2026-12-31', 'K-02', 'S-400')
  }],
  ['2027-01-05 09:00', 'ADJ-008 の承認', () => decide('2027-01-05 09:00', 'ADJ-008', 'KM-01', 'APPROVE', 'Tomasz Grabowiecki が ADJ-008 を承認する（Clay が代わりに）')],
  ['2027-01-06 12:00', '報告', () => {
    view('report_k02', '2027-01-06', true)
    view('compensation', '2027-01-06', true)
    const again = view('report_k02', '2026-12-31', true)
    console.log('  C7 K-02 の 2026-12 の報告は締めたときと同じ:', again === ids.report_k02_202612)
    stock('2026-12-31', 'K-02', 'S-400')
    variance('2027-01-06', 'CC-008')
    view('variance', '2027-01-06', true)
  }],
]

function setupRecords() {
  if (ids.setup) return
  const T = '2026-12-06 20:00'
  for (const [num, name, role] of PEOPLE) put(`人 ${num}`, 'person', T, { num, name, role }, '人')
  for (const [code, name] of SHIPPERS) put(`荷主 ${code}`, 'shipper', T, { code, name }, '荷主')
  for (const [client, sku, name] of ITEMS) put(`商品 ${client} ${sku}`, 'item', T, { client, sku, name }, '荷主ごとの商品')
  for (const [client, sku, loc] of SLOTS) put(`棚 ${client} ${sku} ${loc}`, 'slot', T, { client, sku, loc }, 'WMS の棚の割り当て')
  ingest('期首の在庫', 'opening', OPENING.map(([c, s, l, q]) => ({ Client: c, SKU: s, Loc: l, Qty: q })), '期首の在庫の CSV（2026-12-07 00:00 の数）')
  ids.setup = true
  save()
}

const STEPS = {
  setup() {
    if (!ids.sustainmentId) {
      const r = sim('create-sustainment', '--space-id', LOOP.simSpaceId, '--name', '【架空】Logistyka Brzezina 在庫', '--description', '【架空】ポーランド・ウッチの近くの物流倉庫（3PL）。荷主ごとの在庫の帳簿と循環の棚卸の差の調整（vessel S018）')
      show('create-sustainment', r)
      if (!r.ok) return
      ids.sustainmentId = r.body.data.id ?? r.body.data.sustainment?.id
      save()
    }
    execFileSync('node', [join(HERE, 'define.mjs')], { stdio: 'inherit' })
    if (!ids.functionId) {
      const r = sim('create-sustainment-function', ids.sustainmentId, '--json', JSON.stringify({ name: '【架空】在庫の帳簿・循環の棚卸の調整・荷主への報告', differences: '荷主 × 商品 × 棚の帳簿を起きた時刻で数え、数え直しを経た差を理由つきの調整にし、出した時点の理由と額で承認の段階を決め、荷主ごとに月の調整と補償を出す', ...definition() }))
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
  // 定義書を書き出し直して、下書きに戻し、入れ替えて、公開し直す（流した後に報告の書式だけを直したとき）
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
    for (const a of def.approvals) console.log(`  approval ${a.key}: ${a.steps.map((s) => `${s.label}(${s.role}${s.when ? ' when ' + s.when : ''})`).join(' → ')}`)
  },
  exceptions() {
    const r = sim('get-sustainment-projection', FN(), '--exceptions')
    if (!r.ok) return console.log(one(r.body).slice(0, 1500))
    const ex = r.body.data.exceptions?.exceptions ?? []
    console.log('exceptions', ex.length)
    for (const e of ex) console.log(' ', JSON.stringify(e).slice(0, 400))
  },
  view(key, d, c) { view(key, d, c === 'csv') },
  list(type, all) { for (const x of records(type, all === 'all')) console.log(x.id, x.stage, JSON.stringify(x.fields).slice(0, 400)) },
  history(cc) { show('history', sim('get-sustainment-subject-history', FN(), '--subject', 'cc', '--value', cc), 8000) },
}
const [step, ...args] = process.argv.slice(2)
if (!STEPS[step]) { console.log('steps:', Object.keys(STEPS).join(' ')); process.exit(1) }
STEPS[step](...args)
