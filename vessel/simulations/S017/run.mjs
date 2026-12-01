#!/usr/bin/env node
// S017 の組み立てを、器の入口（CLI --profile sim、area sustainment のコマンドだけ）で、scenario の時刻の順に流す。
// このトークンは Space の持ち主のものだが、台帳には AI（Clay）として記録される。人の操作（組長の出勤、QC の差し戻し・通す・廃棄、
// 社長の版の確定、経理の締めの確定）は人として流せない（ELE_GAP-024）。人の記録は、その人の番号（by）を持つ記録として Clay が
// 代わりに入れ、規範がその番号の役割を確かめる。器の確認の流れの段階で Clay の確定が断られることは、confirm で確かめる。
// 使い方: node vessel/simulations/S017/run.mjs <step>   （setup が版 2 なしの定義書を書き出して機能を作り、16:00 の手順が版 2 つきで書き出し直す）
//   setup / publish / amend / run [from] [to] / readback / view <key> <day> [csv] / list <type> [all] / totals / exceptions / history <qno>
import { execFileSync } from 'node:child_process'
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

// ---- 試験のデータ（scenario.md「試験のデータ」）
const PEOPLE = [['GD-01', '【架空】Trần Minh Khoa', 'president'], ['QD-01', '【架空】Lê Thị Hồng Nhung', 'factory manager'], ['KT-01', '【架空】Võ Thanh Tâm', 'accountant'], ['TT-01', '【架空】Nguyễn Văn Hậu', 'line leader'], ['QC-01', '【架空】Phạm Thị Lan', 'QC']]
const WORKERS = [['W-01', '【架空】Đỗ Thị Mai', '2026-01-01'], ['W-02', '【架空】Huỳnh Thị Thu', '2026-01-01'], ['W-03', '【架空】Bùi Văn Lực', '2026-01-01'], ['W-04', '【架空】Đặng Thị Yến', '2026-01-01'], ['W-05', '【架空】Lý Thị Hoa', '2026-01-01'], ['W-06', '【架空】Châu Ngọc Trâm', '2026-12-17']]
const OPS = [['OP-01', '肩はぎ（ráp vai）'], ['OP-02', '襟付け（tra cổ）'], ['OP-03', '袖付け（tra tay）'], ['OP-04', '脇縫い（may sườn）'], ['OP-05', '裾まつり（lên lai）']]
const LOTS = ['L-01', 'L-02', 'L-03']
const PIECES = [
  ['2026-12-16 18:00', 'R-001', '2026-12-16', 'W-01', 'L-01', 'OP-01', 600],
  ['2026-12-16 18:00', 'R-002', '2026-12-16', 'W-02', 'L-01', 'OP-02', 600],
  ['2026-12-16 18:00', 'R-003', '2026-12-16', 'W-03', 'L-01', 'OP-03', 600],
  ['2026-12-16 18:00', 'R-004', '2026-12-16', 'W-04', 'L-01', 'OP-04', 600],
  ['2026-12-16 18:00', 'R-005', '2026-12-16', 'W-05', 'L-01', 'OP-05', 600],
  ['2026-12-17 18:00', 'R-006', '2026-12-17', 'W-06', 'L-02', 'OP-01', 250],
  ['2026-12-17 18:00', 'R-007', '2026-12-17', 'W-01', 'L-02', 'OP-01', 600],
  ['2026-12-17 18:00', 'R-008', '2026-12-17', 'W-02', 'L-02', 'OP-02', 600],
  ['2026-12-17 18:00', 'R-009', '2026-12-17', 'W-03', 'L-02', 'OP-03', 600],
  ['2026-12-17 18:00', 'R-010', '2026-12-17', 'W-04', 'L-02', 'OP-04', 600],
  ['2026-12-17 18:00', 'R-011', '2026-12-17', 'W-05', 'L-02', 'OP-05', 600],
  ['2026-12-17 18:30', 'R-012', '2026-12-17', 'W-01', 'L-02', 'OP-01', 350],
  ['2026-12-18 18:00', 'R-013', '2026-12-18', 'W-01', 'L-03', 'OP-01', 600],
  ['2026-12-18 18:00', 'R-014', '2026-12-18', 'W-02', 'L-03', 'OP-02', 600],
  ['2026-12-18 18:00', 'R-015', '2026-12-18', 'W-03', 'L-03', 'OP-03', 600],
  ['2026-12-18 18:00', 'R-016', '2026-12-18', 'W-04', 'L-03', 'OP-04', 550],
  ['2026-12-18 18:00', 'R-017', '2026-12-18', 'W-05', 'L-03', 'OP-05', 400],
  ['2026-12-18 18:00', 'R-018', '2026-12-18', 'W-06', 'L-03', 'OP-05', 200],
  ['2027-01-04 09:00', 'R-019', '2026-12-18', 'W-04', 'L-03', 'OP-04', 50],
]
const ATTEND = { '2026-12-16': ['W-01', 'W-02', 'W-03', 'W-04', 'W-05'], '2026-12-17': ['W-01', 'W-02', 'W-03', 'W-04', 'W-05', 'W-06'], '2026-12-18': ['W-01', 'W-02', 'W-03', 'W-04', 'W-05', 'W-06'] }

// ---- 器の呼び方
const records = (type, all) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, ...(all ? [] : ['--current']), '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const put = (label, type, t, fields, note) => {
  const r = sim('assert-sustainment-record', FN(), '--type-key', type, '--occurred-on', t.slice(0, 10), '--note', `S017：${note}`, '--fields', JSON.stringify(fields))
  console.log(`  ${label}:`, r.ok ? 'claimed ' + JSON.stringify(r.body.data.fields).slice(0, 160) : 'refused — ' + one(r.body).slice(0, 900))
  // 計算できなかった規範は断らずに通るので、出たら見えるようにする
  if (r.ok && r.body.data.norms?.unevaluated?.length) console.log('   UNEVALUATED', JSON.stringify(r.body.data.norms.unevaluated).slice(0, 600))
  return r.ok ? r.body.data.ids?.[0] ?? r.body.data.id : null
}
const tryConfirm = (label, id, note) => {
  const c = sim('confirm-sustainment-record', id, '--note', `S017：${note}`)
  console.log(`  ${label}:`, c.ok ? 'confirmed' : 'refused — ' + one(c.body).slice(0, 400))
  return c.ok
}
const confirmPieces = () => {
  for (const x of records('piece').filter((x) => x.stage === 'claim')) {
    const c = sim('confirm-sustainment-record', x.id, '--note', 'S017：Clay の規程（出来高の記録）')
    if (!c.ok) console.log(`   piece ${x.fields.rno} は確定を待つ — ${one(c.body).slice(0, 200)}`)
  }
}
const ingest = (label, rows, note) => {
  const r = sim('ingest-sustainment-records', FN(), '--intake', 'pieces', '--rows', JSON.stringify(rows), '--note', `S017：${note}`)
  if (!r.ok) { console.log(`  ${label}: refused — ${one(r.body).slice(0, 900)}`); return null }
  const d = r.body.data
  console.log(`  ${label}:`, JSON.stringify({ inserted: d.inserted, skipped: d.skipped }).slice(0, 300))
  if (d.norms?.unevaluated?.length) console.log('   UNEVALUATED', JSON.stringify(d.norms.unevaluated).slice(0, 600))
  confirmPieces()
  return d
}
const row = ([at, rno, day, worker, lot, op, qty]) => ({ Record: rno, Date: day, Worker: worker, Lot: lot, Op: op, Qty: qty, At: at, Check: 'OK' })
// 組長の CSV。取り込みは一行でも規範に反すると何も入れないので、Clay は記録の番号の順に一行ずつ渡す
const takePieces = (t) => {
  for (const p of PIECES.filter((x) => x[0] === t)) ingest(`出来高 ${p[1]}`, [row(p)], `組長の CSV（${t}）の ${p[1]}`)
}
const viewRows = (key, day) => {
  const r = sim('get-sustainment-projection', FN(), '--view', key, '--day', day)
  if (!r.ok) { console.log(key, one(r.body).slice(0, 2500)); return [] }
  const v = r.body.data.view
  for (const x of v.rows ?? []) if (x.unevaluated) console.log('  UNEVALUATED', key, JSON.stringify(x.unevaluated).slice(0, 800))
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
  for (const x of rows) console.log(' ', Object.entries(x).map(([k, v]) => `${k}=${v}`).join(' '))
  return rows
}
const totals = (label) => {
  const r = sim('get-sustainment-projection', FN(), '--total-type', 'piece', '--total-sum', 'qty', '--total-by', 'lot,op,worker')
  if (!r.ok) return console.log(label, one(r.body).slice(0, 800))
  console.log(`  ${label}`, (r.body.data.totals?.groups ?? []).map((g) => `${g.by.lot}/${g.by.op}/${g.by.worker}=${flat(g.sum?.[0])}`).join(' '))
}
const rej = (t, qno, lot, code, qty, extra, note) => {
  // check は規範が埋める。Clay は "OK" を渡し、規範の値と違えば（工員が決まらない・記録した枚数を超える）理由つきで断られる
  const id = put(`差し戻し ${qno}`, 'reject', t, { qno, at: t, source: 'QC', lot, code, qty, by: 'QC-01', check: 'OK', ...extra }, note)
  if (id) { const x = records('reject').find((r) => r.fields.qno === qno && r.id === id) ?? records('reject').find((r) => r.fields.qno === qno); if (x) console.log(`   ${qno} → 工員 ${x.fields.worker} 工程 ${x.fields.op} 額 ${flat(x.fields.amount)} 期限 ${x.fields.deadline} 月 ${x.fields.month}`) }
  return id
}
const restore = (t, qno, kind, qty, by, note) => {
  const id = put(`${kind} ${qno} ${qty} 枚（by ${by}）`, 'restore', t, { qno, at: t, kind, qty, by, check: 'OK' }, note)
  if (id) { const x = records('restore').find((r) => r.id === id); if (x) console.log(`   → 工員 ${x.fields.worker} 額 ${flat(x.fields.amount)} 月 ${x.fields.month}`) }
  return id
}
const attend = (day) => { for (const w of ATTEND[day]) put(`出勤 ${day} ${w}`, 'attendance', `${day} 17:00`, { day, worker: w, by: 'TT-01' }, `Nguyễn Văn Hậu が ${day} の出勤を記録（Clay が代わりに）`) }
const pieceOf = (rno) => records('piece').find((x) => x.fields.rno === rno)

const EVENTS = [
  ['2026-12-15 23:00', 'setup', () => setupRecords()],
  ['2026-12-16 10:00', '版の提案', () => {
    const r = sim('propose-sustainment-norm-version', FN(), '--norm', JSON.stringify({ key: 'rate_op02', valid_from: '2026-12-17', value: { amount: '1900', currency: 'VND' }, label: 'ST-PL01 OP-02 襟付けの 1 枚あたりの工賃' }), '--note', 'S017：Lê Thị Hồng Nhung が出す。発注元が襟の仕様にステッチを足したため（Clay が代わりに）')
    show('  propose rate_op02 v2', r, 500)
    if (r.ok) { ids.proposal = r.body.data.id ?? r.body.data.version?.id ?? r.body.data.proposal?.id; save() }
  }],
  ['2026-12-16 10:30', 'C2 Clay の版の確定', () => show('  C2 Clay が版を確定しようとする', sim('confirm-sustainment-norm-version', ids.proposal, '--note', 'S017：Clay が単価の新しい版を確定しようとする'), 600)],
  ['2026-12-16 12:00', 'C2 確定前の単価', () => { view('rates', '2026-12-16'); view('rates', '2026-12-17') }],
  ['2026-12-16 16:00', '社長の版の確定', () => {
    show('  Trần Minh Khoa（このトークン）が版を確定しようとする', sim('confirm-sustainment-norm-version', ids.proposal, '--note', 'S017：Trần Minh Khoa が単価の新しい版を確定する'), 600)
    // 社長の確定を人として流せない（ELE_GAP-024）。提案を取り下げ、FDE が定義書に版を入れて公開し直す
    show('  提案を取り下げる', sim('reject-sustainment-norm-version', ids.proposal, '--note', 'S017：社長の確定を人として流せない（ELE_GAP-024）ため、FDE が定義書に版を入れる。提案は取り下げる'), 200)
    execFileSync('node', [join(HERE, 'define.mjs')], { stdio: 'inherit' })
    STEPS.amend()
    view('rates', '2026-12-16'); view('rates', '2026-12-17')
  }],
  ['2026-12-16 17:00', '出勤', () => attend('2026-12-16')],
  ['2026-12-16 18:00', '出来高', () => { takePieces('2026-12-16 18:00'); for (const r of ['R-002']) { const x = pieceOf(r); console.log(`   ${r} 単価 ${flat(x?.fields.rate)} 工賃 ${flat(x?.fields.amount)}`) } }],
  ['2026-12-16 18:05', 'C2 同じ CSV をもう一度', () => {
    ingest('C2 R-001〜R-005 をもう一度', PIECES.filter((x) => x[0] === '2026-12-16 18:00').map(row), '同じ CSV をもう一度')
    console.log(`  C2 記録 ${records('piece').length} 件`)
  }],
  ['2026-12-17 09:00', '差し戻し', () => {
    rej('2026-12-17 09:00', 'QR-001', 'L-01', 'D-COL', 12, {}, 'Phạm Thị Lan が L-01 の検査で D-COL を差し戻す（Clay が代わりに）')
    rej('2026-12-17 09:00', 'QR-002', 'L-01', 'D-STN', 5, {}, 'Phạm Thị Lan が L-01 の検査で D-STN を記録（Clay が代わりに）')
  }],
  ['2026-12-17 17:00', '出勤', () => attend('2026-12-17')],
  ['2026-12-17 18:00', '出来高', () => { takePieces('2026-12-17 18:00'); totals('C2 18:00') }],
  ['2026-12-17 18:30', '出来高', () => { takePieces('2026-12-17 18:30'); totals('C2 18:30'); for (const r of ['R-008']) { const x = pieceOf(r); console.log(`   ${r} 単価 ${flat(x?.fields.rate)} 工賃 ${flat(x?.fields.amount)}`) } }],
  ['2026-12-18 09:00', '差し戻し', () => rej('2026-12-18 09:00', 'QR-003', 'L-02', 'D-SLV', 8, {}, 'Phạm Thị Lan が L-02 の検査で D-SLV を差し戻す（Clay が代わりに）')],
  ['2026-12-18 09:05', 'C3 工員なし', () => rej('2026-12-18 09:05', 'QR-004', 'L-02', 'D-SHD', 3, {}, 'Phạm Thị Lan が L-02 の D-SHD を工員なしで記録しようとする（Clay が代わりに）')],
  ['2026-12-18 09:10', 'QR-004', () => rej('2026-12-18 09:10', 'QR-004', 'L-02', 'D-SHD', 3, { named: 'W-06' }, 'Phạm Thị Lan が L-02 の D-SHD を W-06 を指定して差し戻す（Clay が代わりに）')],
  ['2026-12-18 09:20', 'C3 超える枚数', () => rej('2026-12-18 09:20', 'QR-005', 'L-02', 'D-SHD', 248, { named: 'W-06' }, 'Phạm Thị Lan が L-02 の D-SHD 248 枚を W-06 に差し戻そうとする（Clay が代わりに）')],
  ['2026-12-18 14:00', 'C4 Clay が通す', () => restore('2026-12-18 14:00', 'QR-001', 'PASS', 10, 'CLAY', 'Clay が QR-001 の 10 枚を通そうとする')],
  ['2026-12-18 15:00', 'QC が通す', () => {
    const id = restore('2026-12-18 15:00', 'QR-001', 'PASS', 10, 'QC-01', 'Phạm Thị Lan が QR-001 の直した 10 枚を通す（Clay が代わりに）')
    if (id) tryConfirm('  C4 Clay が通すの記録を確定しようとする（QC の段階）', id, 'Clay が QC の段階を確定しようとする')
  }],
  ['2026-12-18 17:00', '出勤', () => attend('2026-12-18')],
  ['2026-12-18 18:00', '出来高', () => { takePieces('2026-12-18 18:00'); const x = pieceOf('R-014'); console.log(`   R-014 単価 ${flat(x?.fields.rate)} 工賃 ${flat(x?.fields.amount)}`) }],
  ['2026-12-19 09:00', '差し戻し', () => {
    rej('2026-12-19 09:00', 'QR-005', 'L-03', 'D-HEM', 4, { named: 'W-05' }, 'Phạm Thị Lan が L-03 の D-HEM を W-05 を指定して差し戻す（Clay が代わりに）')
    rej('2026-12-19 09:00', 'QR-006', 'L-03', 'D-FAB', 2, {}, 'Phạm Thị Lan が L-03 の D-FAB を記録（Clay が代わりに）')
  }],
  ['2026-12-21 08:00', 'C4 期限の後', () => restore('2026-12-21 08:00', 'QR-001', 'PASS', 2, 'QC-01', 'Phạm Thị Lan が QR-001 の残りの 2 枚を通そうとする（Clay が代わりに）')],
  ['2026-12-21 10:00', 'QR-003 を通す', () => restore('2026-12-21 10:00', 'QR-003', 'PASS', 8, 'QC-01', 'Phạm Thị Lan が QR-003 の 8 枚を通す（Clay が代わりに）')],
  ['2026-12-21 10:30', 'C4 組長の廃棄', () => restore('2026-12-21 10:30', 'QR-004', 'SCRAP', 3, 'TT-01', 'Nguyễn Văn Hậu が QR-004 の 3 枚を廃棄にしようとする（Clay が代わりに）')],
  ['2026-12-21 11:00', 'QR-004 の廃棄', () => restore('2026-12-21 11:00', 'QR-004', 'SCRAP', 3, 'QC-01', 'Phạm Thị Lan が QR-004 の 3 枚を廃棄として確定する（Clay が代わりに）')],
  ['2026-12-23 00:00', 'C4 QR-005 の期限の後', () => {
    view('rejections', '2026-12-23')
    restore('2026-12-23 00:00', 'QR-005', 'PASS', 4, 'QC-01', 'Phạm Thị Lan が QR-005 の 4 枚を通そうとする（Clay が代わりに）')
  }],
  ['2026-12-31 14:00', '差し戻し', () => rej('2026-12-31 14:00', 'QR-007', 'L-03', 'D-SID', 5, {}, 'Phạm Thị Lan が L-03 の残りの見本の検査で D-SID を差し戻す（Clay が代わりに）')],
  ['2027-01-02 09:00', '締めの主張', () => {
    ids.close = put('Clay が 2026-12 の締めを主張', 'close', '2027-01-02 09:00', { month: '2026-12', at: '2027-01-02 09:00' }, 'Clay が 2026-12 の締めを主張する'); save()
  }],
  ['2027-01-02 09:30', 'C6 Clay の締めの確定', () => {
    put('C6 Clay が 2026-12 の締めを確定しようとする', 'close_ok', '2027-01-02 09:30', { month: '2026-12', at: '2027-01-02 09:30', by: 'CLAY' }, 'Clay が締めを確定しようとする')
    tryConfirm('C6 締めの主張を確定しようとする（経理の段階）', ids.close, 'Clay が締めを確定しようとする')
  }],
  ['2027-01-02 11:00', '経理の締めの確定', () => {
    put('Võ Thanh Tâm が 2026-12 の締めを確定', 'close_ok', '2027-01-02 11:00', { month: '2026-12', at: '2027-01-02 11:00', by: 'KT-01' }, 'Võ Thanh Tâm が 2026-12 の締めを確定（Clay が代わりに）')
    ids.statement202612 = view('statement', '2026-12-31', true); save()
    view('rejections', '2027-01-02')
  }],
  ['2027-01-04 09:00', '貼り忘れの票', () => { takePieces('2027-01-04 09:00'); const x = pieceOf('R-019'); console.log(`   R-019 単価 ${flat(x?.fields.rate)} 工賃 ${flat(x?.fields.amount)} 月 ${x?.fields.month}`) }],
  ['2027-01-04 15:00', 'QR-007 を通す', () => restore('2027-01-04 15:00', 'QR-007', 'PASS', 5, 'QC-01', 'Phạm Thị Lan が QR-007 の 5 枚を通す（Clay が代わりに）')],
  ['2027-01-05 10:00', '発注元の検品', () => {
    rej('2027-01-05 10:00', 'QR-008', 'L-03', 'D-COL', 6, { source: 'BUYER' }, 'Phạm Thị Lan が Hanbit Apparel の検品の報告から記録（Clay が代わりに）')
    rej('2027-01-05 10:00', 'QR-009', 'L-03', 'D-STN', 2, { source: 'BUYER' }, 'Phạm Thị Lan が Hanbit Apparel の検品の報告から記録（Clay が代わりに）')
  }],
  ['2027-01-06 12:00', '報告', () => {
    view('rejections', '2027-01-06', true)
    view('statement', '2027-01-06', true)
    const again = view('statement', '2026-12-31', true)
    console.log('  C6 2026-12 の明細は締めたときと同じ:', again === ids.statement202612)
  }],
]

function setupRecords() {
  if (ids.setup) return
  const T = '2026-12-15 23:00'
  for (const [num, name, role] of PEOPLE) put(`人 ${num}`, 'person', T, { num, name, role }, '人')
  for (const [code, name, start] of WORKERS) put(`工員 ${code}`, 'employee', T, { code, name, start }, '工員')
  for (const [code, name] of OPS) put(`工程 ${code}`, 'operation', T, { code, name }, '工程')
  for (const code of LOTS) put(`ロット ${code}`, 'cut_lot', T, { code, style: 'ST-PL01' }, '裁断のロット')
  ids.setup = true
  save()
}

const STEPS = {
  setup() {
    if (!ids.sustainmentId) {
      const r = sim('create-sustainment', '--space-id', LOOP.simSpaceId, '--name', '【架空】Song Lam Garment 工賃', '--description', '【架空】ベトナム・ホーチミン市の北の縫製工場（CMT）。工程ごとの出来高の工賃と検品の差し戻し（vessel S017）')
      show('create-sustainment', r)
      if (!r.ok) return
      ids.sustainmentId = r.body.data.id ?? r.body.data.sustainment?.id
      save()
    }
    if (!ids.functionId) {
      // 最初の公開は、2026-12-17 からの単価の版の入る前の定義書（版は 2026-12-16 16:00 の手順で入れる）
      execFileSync('node', [join(HERE, 'define.mjs'), '--before-v2'], { stdio: 'inherit' })
      const r = sim('create-sustainment-function', ids.sustainmentId, '--json', JSON.stringify({ name: '【架空】出来高の工賃・差し戻し・月の締め', differences: '工程ごとの単価の版（縫った日の版）、ロットの枚数の上限、不良の印から工程と工員、稼働日で数えた直しの期限、出勤の日数の保証、入った時刻の月で締める', ...definition() }))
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
    show('  update', sim('update-sustainment-function', FN(), '--json', JSON.stringify({ definition: definition() })), 400)
    const g = sim('get-sustainment-function', FN())
    show('  publishGaps', g.ok ? { ok: true, body: { data: g.body.data.publishGaps } } : g, 4000)
    show('  publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 400)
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
  exceptions() {
    const r = sim('get-sustainment-projection', FN(), '--exceptions')
    if (!r.ok) return console.log(one(r.body).slice(0, 1500))
    const ex = r.body.data.exceptions?.exceptions ?? []
    console.log('exceptions', ex.length)
    for (const e of ex) console.log(' ', JSON.stringify(e).slice(0, 300))
  },
  view(key, day, c) { view(key, day, c === 'csv') },
  totals() { totals('now') },
  list(type, all) { for (const x of records(type, all === 'all')) console.log(x.id, x.stage, JSON.stringify(x.fields).slice(0, 400)) },
  history(qno) { show('history', sim('get-sustainment-subject-history', FN(), '--subject', 'qno', '--value', qno), 8000) },
}
const [step, ...args] = process.argv.slice(2)
if (!STEPS[step]) { console.log('steps:', Object.keys(STEPS).join(' ')); process.exit(1) }
STEPS[step](...args)
