#!/usr/bin/env node
// S015 の組み立てを、器の入口（CLI --profile sim、area sustainment のコマンドだけ）で、scenario の時刻の順に流す。
// このトークンは Space の持ち主のものだが、台帳には AI（Clay）として記録される。人の操作（QC 검사원 の測った値と試験室の結果、
// QC 팀장 の不合格の確定、생산 반장 の訂正）は人として流せない（ELE_GAP-024）。人が記録する事実は Clay の主張として入れ（確定しない）、
// 規範と射影は確定していない主張も読む形にした。人の段階で Clay の確定が断られることは確かめる。
// 使い方: node vessel/simulations/S015/run.mjs <step>   （先に define.mjs）
//   setup / publish / run <from> <to> / at <time> / view <key> [csv] / list <type> [all] / history <id> / subject <key> <value> / readback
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
const DAY = '2026-12-10'

// ---- 試験のデータ（scenario.md「試験のデータ」）
const SUP = { SB: '【架空】Saebyeok Livestock（새벽축산）', HM: '【架空】Haeum Milling（해음제분）', GB: '【架空】Gangbuk Farming Union（강북영농조합법인）', MS: '【架空】Malgeun Soybean Foods（맑은콩식품）' }
const RECEIPTS = [
  ['R01', '2026-12-01 08:00', 'M-PORK', SUP.SB, 'SB-261130-A', 400, '2026-12-07', 'Y'],
  ['R02', '2026-12-01 08:00', 'M-PORK', SUP.SB, 'SB-261130-B', 300, '2026-12-07', 'Y'],
  ['R03', '2026-12-01 08:00', 'M-FLOUR', SUP.HM, 'HM-2611-17', 1000, '2027-05-31', 'Y'],
  ['R04', '2026-12-01 08:00', 'M-CABB', SUP.GB, 'GB-1201', 500, '2026-12-04', 'Y'],
  ['R05', '2026-12-01 08:00', 'M-TOFU', SUP.MS, 'MS-1130-2', 200, '2026-12-05', 'N'],
  ['R06', '2026-12-01 13:00', 'M-TOFU', SUP.MS, 'MS-1130-3', 200, '2026-12-05', 'Y'],
  ['R07', '2026-12-02 07:30', 'M-PORK', SUP.SB, 'SB-261201-A', 400, '2026-12-08', 'Y'],
  ['R08', '2026-12-02 07:30', 'M-PORK', SUP.SB, 'SB-261201-B', 400, '2026-12-08', 'Y'],
  ['R09', '2026-12-03 07:30', 'M-CABB', SUP.GB, 'GB-1203', 500, '2026-12-05', 'Y'],
]
const INSPECTIONS = [
  ['2026-12-01 08:30', 'R01', 2.8], ['2026-12-01 08:30', 'R02', 3.1], ['2026-12-01 08:30', 'R03', null], ['2026-12-01 08:30', 'R04', 7.5], ['2026-12-01 08:30', 'R05', 4.0],
  ['2026-12-01 13:30', 'R06', 3.6], ['2026-12-02 08:30', 'R07', 6.2], ['2026-12-02 08:30', 'R08', 2.5], ['2026-12-03 07:50', 'R09', 6.0],
]
const USES = [
  ['W-001', '2026-12-01 13:10', 'F-1201-1', 'R06', 60], ['W-002', '2026-12-01 14:00', 'F-1201-1', 'R01', 200], ['W-003', '2026-12-01 14:00', 'F-1201-1', 'R04', 150],
  ['W-004', '2026-12-01 14:00', 'F-1201-1', 'R06', 60], ['W-005', '2026-12-01 14:00', 'D-1201-1', 'R03', 300], ['W-006', '2026-12-01 15:00', 'F-1201-2', 'R02', 150],
  ['W-007', '2026-12-01 15:00', 'F-1201-2', 'R04', 120], ['W-008', '2026-12-01 15:00', 'F-1201-2', 'R06', 50], ['W-009', '2026-12-01 16:00', 'P-1201-A', 'F-1201-1', 410],
  ['W-010', '2026-12-01 16:00', 'P-1201-A', 'D-1201-1', 210], ['W-011', '2026-12-01 17:00', 'P-1201-B', 'F-1201-2', 250], ['W-012', '2026-12-01 17:00', 'P-1201-B', 'D-1201-1', 130],
  ['W-013', '2026-12-02 09:50', 'F-1202-1', 'R07', 100], ['W-014', '2026-12-02 10:00', 'F-1202-1', 'R01', 150], ['W-015', '2026-12-02 10:00', 'F-1202-1', 'R08', 100],
  ['W-016', '2026-12-02 10:00', 'F-1202-1', 'R04', 200], ['W-017', '2026-12-02 10:00', 'F-1202-1', 'R06', 60], ['W-018', '2026-12-02 10:00', 'F-1202-1', 'F-1201-2', 70],
  ['W-019', '2026-12-02 10:00', 'D-1202-1', 'R03', 250], ['W-020', '2026-12-02 13:00', 'P-1202-A', 'F-1202-1', 580], ['W-021', '2026-12-02 13:00', 'P-1202-A', 'D-1202-1', 290],
  ['W-022', '2026-12-03 08:50', 'F-1203-1', 'R04', 50], ['W-023', '2026-12-03 09:00', 'F-1203-1', 'R04', 30], ['W-024', '2026-12-03 09:00', 'F-1203-1', 'R09', 100],
  ['W-025', '2026-12-03 09:00', 'F-1203-1', 'R02', 100], ['W-026', '2026-12-03 09:00', 'F-1203-1', 'R08', 150], ['W-027', '2026-12-03 09:00', 'F-1203-1', 'R06', 30],
  ['W-028', '2026-12-03 09:00', 'D-1203-1', 'R03', 200], ['W-029', '2026-12-03 12:00', 'P-1203-A', 'F-1203-1', 410], ['W-030', '2026-12-03 12:00', 'P-1203-A', 'D-1203-1', 240],
]
const OUTPUTS = [
  ['F-1201-1', 'FILL', '2026-12-01 14:40', 410], ['D-1201-1', 'DOUGH', '2026-12-01 14:40', 340], ['F-1201-2', 'FILL', '2026-12-01 15:40', 320],
  ['P-1201-A', 'PRODUCT', '2026-12-01 16:50', 76], ['P-1201-B', 'PRODUCT', '2026-12-01 17:50', 46], ['F-1202-1', 'FILL', '2026-12-02 10:40', 580],
  ['D-1202-1', 'DOUGH', '2026-12-02 10:40', 290], ['P-1202-A', 'PRODUCT', '2026-12-02 13:50', 108], ['F-1203-1', 'FILL', '2026-12-03 09:40', 410],
  ['D-1203-1', 'DOUGH', '2026-12-03 09:40', 240], ['P-1203-A', 'PRODUCT', '2026-12-03 12:50', 80],
]
const SHIPS = [
  ['S-001', '2026-12-02 06:00', 'P-1201-A', 'C-01', 40], ['S-002', '2026-12-02 06:00', 'P-1201-A', 'C-02', 20], ['S-003', '2026-12-02 06:00', 'P-1201-B', 'C-01', 30],
  ['S-004', '2026-12-03 06:00', 'P-1201-B', 'C-03', 16], ['S-005', '2026-12-03 06:00', 'P-1202-A', 'C-02', 60], ['S-006', '2026-12-04 06:00', 'P-1202-A', 'C-03', 30],
  ['S-007', '2026-12-04 06:00', 'P-1203-A', 'C-01', 50], ['S-008', '2026-12-05 06:00', 'P-1202-A', 'C-01', 18], ['S-009', '2026-12-05 06:00', 'P-1203-A', 'C-02', 30],
]
const LABS = [['2026-12-03 10:00', 'R01', 'Negative'], ['2026-12-04 15:00', 'R02', 'Positive'], ['2026-12-04 16:00', 'R08', 'Negative']]

// ERP・MES の CSV（会社の列名）。投入と出荷は、Clay が行ごとに「できる」と主張する列 Check を足して渡す（規範が違えば理由つきで断る）
const csv = (head, rows) => [head.join(','), ...rows.map((r) => r.map((x) => (/[,"]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : x)).join(','))].join('\n') + '\n'
const receiptCsv = (rows) => csv(['입고번호', '입고일시', '자재코드', '공급사', '공급사로트', '수량(kg)', '소비기한', '성적서'], rows)
const useRows = (rows) => rows.map(([w, at, dst, src, q]) => ({ 계량번호: w, 일시: at, 투입처: dst, 투입자재: src, 수량: String(q), Check: 'OK' }))
const outputCsv = (rows) => csv(['배치', '구분', '일시', '산출량'], rows)
const shipRows = (rows) => rows.map(([s, at, p, c, b]) => ({ 출하번호: s, 출하일시: at, 제품로트: p, 거래처: c, 박스: String(b), Check: 'OK' }))
const at = (list, t, col = 1) => list.filter((r) => r[col] === t)

// ---- 器の呼び方
const records = (type, all) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, ...(all ? [] : ['--current']), '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const put = (label, type, t, fields, note) => {
  const r = sim('assert-sustainment-record', FN(), '--type-key', type, '--occurred-on', t.slice(0, 10), '--note', `S015：${note}`, '--fields', JSON.stringify(fields))
  console.log(`  ${label}:`, r.ok ? 'claimed ' + JSON.stringify(r.body.data).slice(0, 160) : 'refused — ' + one(r.body).slice(0, 900))
  return r.ok ? r.body.data.ids?.[0] ?? r.body.data.id : null
}
const tryConfirm = (label, id, note) => {
  const c = sim('confirm-sustainment-record', id, '--note', `S015：${note}`)
  console.log(`  ${label}:`, c.ok ? 'confirmed' : 'refused — ' + one(c.body).slice(0, 300))
  return c.ok
}
// 取り込み口に行を渡し、Clay の段階で待つ主張を Clay が確定する（人の段階は待たせる）
const CLAY_TYPES = ['receipt', 'use', 'output', 'ship']
const ingest = (label, intake, type, body, note) => {
  const r = sim('ingest-sustainment-records', FN(), '--intake', intake, ...(typeof body === 'string' ? ['--csv', body] : ['--rows', JSON.stringify(body)]), '--note', `S015：${note}`)
  if (!r.ok) { console.log(`  ${label}: refused — ${one(r.body).slice(0, 900)}`); return null }
  const d = r.body.data
  console.log(`  ${label}:`, JSON.stringify({ inserted: d.inserted, skipped: d.skipped, problems: d.problems ?? d.errors ?? d.refused }).slice(0, 1200))
  if (CLAY_TYPES.includes(type)) for (const x of records(type).filter((x) => x.stage === 'claim')) {
    const c = sim('confirm-sustainment-record', x.id, '--note', `S015：Clay の規程（${label}）`)
    if (!c.ok) console.log(`   ${type} ${x.id} は確定を待つ — ${one(c.body).slice(0, 200)}`)
  }
  return d
}
const viewRows = (key, day = DAY) => {
  const r = sim('get-sustainment-projection', FN(), '--view', key, '--day', day)
  if (!r.ok) { console.log(key, one(r.body).slice(0, 2500)); return [] }
  const v = r.body.data.view
  for (const row of v.rows ?? []) if (row.unevaluated) console.log('  UNEVALUATED', key, JSON.stringify(row.unevaluated).slice(0, 800))
  return (v.rows ?? []).map((x) => Object.fromEntries(Object.entries(x.columns).map(([k, val]) => [k, flat(val)])))
}
const view = (key, csvOut, day = DAY) => {
  if (csvOut) {
    const r = sim('get-sustainment-projection', FN(), '--view', key, '--day', day, '--format', 'csv')
    console.log(r.ok ? `== ${key} csv\n${r.body.data.csv}` : `${key} ${one(r.body).slice(0, 2500)}`)
    return r.ok ? r.body.data.csv : null
  }
  const rows = viewRows(key, day)
  console.log(`== ${key}`)
  for (const row of rows) console.log(' ', Object.entries(row).map(([k, x]) => `${k}=${x}`).join(' '))
  return rows
}
const lots = (label, which) => console.log(`  ${label}`, viewRows('lots').filter((r) => !which || which.includes(r.Lot)).map((r) => `${r.Lot} ${r.Status} 残り ${r.Remaining_Kg}`).join(' / '))
const batches = (label, which) => console.log(`  ${label}`, viewRows('batches').filter((r) => !which || which.includes(r.Batch)).map((r) => `${r.Batch} ${r.Status}${r.Hold_By ? '(' + r.Hold_By + ')' : ''} 残り ${r.Remaining}`).join(' / '))
const inspect = (t, lot, temp) => {
  const fields = { lot, at: t, sensory: 'Pass', by: 'QI-01', ...(temp == null ? {} : { temp }) }
  const id = put(`検査 ${lot}`, 'inspection', t, fields, `강도윤 が ${lot} の温度と官能を記録（Clay が代わりに記録）`)
  if (!id) return
  const x = records('inspection').find((r) => r.id === id)
  console.log(`   ${lot} 判定 ${x?.fields.result} 理由 ${x?.fields.reason} 段階 ${x?.stage}`)
  if (x?.fields.result === 'Pass') tryConfirm(`   Clay が ${lot} の合格を確定`, id, `${lot} の合格の確定（Clay の規程）`)
}
const lab = (t, lot, result) => {
  const id = put(`試験室 ${lot} ${result}`, 'lab', t, { lot, at: t, item: 'Salmonella spp.', result, by: 'QI-01' }, `강도윤 が ${lot} の試験室の結果を記録（Clay が代わりに記録）`)
  if (id) tryConfirm(`   Clay が ${lot} の試験室の結果を確定しようとする（QC 검사원 の段階）`, id, 'Clay が確定しようとする')
}
// Clay の知らせ：Rejected のロットごとに知らせの取り込み口に行を渡す（使われていなければ規範が断り、同じロットは skipped）
const notify = (t) => {
  const rejected = viewRows('lots').filter((r) => r.Status === 'Rejected').map((r) => r.Lot)
  for (const l of rejected) ingest(`知らせ ${l} ${t}`, 'notices', 'notice', [{ Lot: l, At: t, Check: 'OK' }], `Clay が ${t} に Rejected のロット ${l} の回収の知らせを出す`)
  console.log(`  知らせ ${t}: 計 ${records('notice').length} 通`)
}
const recall = (t, lot) => {
  const id = put(`回収の範囲 ${lot} ${t}`, 'recall_query', t, { lot, at: t, by: 'QM-01' }, `서지안 が ${lot} の回収の範囲を引く（Clay が代わりに記録）`)
  const x = id && records('recall_query').find((r) => r.id === id)
  if (x) console.log(`== Recall scope ${lot} ${t}\n${x.fields.scope}`)
  return x?.fields.scope
}
const trace = (t, product) => {
  put(`逆引き ${product} ${t}`, 'trace_query', t, { product, at: t, by: 'QM-01' }, `서지안 が ${product} の原材料を逆引きする（Clay が代わりに記録）`)
  return view('trace', true)
}
const useOf = (wno) => records('use', true).find((x) => x.fields.wno === wno)

const EVENTS = {
  '2026-12-01 00:00'() { setupRecords() },
  '2026-12-01 08:05'() {
    ingest('C2 08:00 の入荷の CSV をもう一度', 'erp_receipts', 'receipt', receiptCsv(at(RECEIPTS, '2026-12-01 08:00')), '同じ CSV をもう一度')
    console.log(`  C2 08:05 ロット ${records('receipt').length} 件`)
  },
  '2026-12-01 08:40'() { console.log('  （C2 Clay が R01 の官能を記録しようとする：この入口では QC 검사원 の記録も Clay の主張になり、分けて断れない。ELE_GAP-024）') },
  '2026-12-01 09:20'() {
    const x = records('inspection').find((r) => r.fields.lot === 'R05')
    if (x) tryConfirm('C2 Clay が R05 の不合格を確定しようとする（QC 팀장 の段階）', x.id, 'Clay が R05 の不合格を確定しようとする')
  },
  '2026-12-01 09:25'() { console.log('  （C2 강도윤 が R05 の不合格を確定しようとする：강도윤 と 서지안 をこの入口で分けられない。ELE_GAP-024）') },
  '2026-12-01 09:30'() {
    const id = put('서지안 が R05 の不合格を確定', 'reject', '2026-12-01 09:30', { lot: 'R05', at: '2026-12-01 09:30', reason: '성적서 미첨부. 공급사에 재납품 요청', by: 'QM-01' }, '서지안 が R05 の不合格を確定する（Clay が代わりに記録）')
    if (id) tryConfirm('   Clay が不合格の確定の記録を確定しようとする（QC 팀장 の段階）', id, 'Clay が確定しようとする')
  },
  '2026-12-01 17:10'() {
    ingest('C3 W-002〜W-012 をもう一度', 'mes_use', 'use', useRows(USES.filter((u) => u[0] >= 'W-002' && u[0] <= 'W-012')), '同じ MES の行をもう一度')
    console.log(`  C3 2026-12-01 の投入 ${records('use').filter((x) => x.fields.at.startsWith('2026-12-01')).length} 件`)
  },
  '2026-12-02 06:05'() {
    ingest('C3 06:00 の出荷の CSV をもう一度', 'erp_ship', 'ship', shipRows(at(SHIPS, '2026-12-02 06:00')), '同じ CSV をもう一度')
    console.log(`  C3 出荷 ${records('ship').length} 件`)
  },
  '2026-12-02 09:00'() {
    const id = put('서지안 が R07 の不合格を確定', 'reject', '2026-12-02 09:00', { lot: 'R07', at: '2026-12-02 09:00', reason: '입고 온도 6.2°C, 기준 5.0°C 초과. 반품', by: 'QM-01' }, '서지안 が R07 の不合格を確定する（Clay が代わりに記録）')
    if (id) tryConfirm('   Clay が不合格の確定の記録を確定しようとする（QC 팀장 の段階）', id, 'Clay が確定しようとする')
  },
  '2026-12-03 09:55'() { console.log('  （C2 Clay が R01 の試験室の結果を記録しようとする：QC 검사원 の記録も Clay の主張になり、分けて断れない。ELE_GAP-024）') },
  '2026-12-03 16:00'() { recall('2026-12-03 16:00', 'R02') },
  '2026-12-03 16:30'() { console.log('  （C4 Clay が W-025 を打ち消そうとする：確定した記録の打ち消しは、定義書で人を決められず AI でも通るので、試すと台帳が変わる。試さない）') },
  '2026-12-03 16:40'() { console.log('  （C4 강도윤 が W-025 を打ち消そうとする：同上。ELE_GAP-024）') },
  '2026-12-03 16:50'() { console.log('  （C4 문예린 が理由なしで打ち消そうとする：確定した記録の打ち消しに理由は要らないので、試すと台帳が変わる。試さない）') },
  '2026-12-03 17:00'() {
    const w = useOf('W-025')
    show('  문예린 が W-025 を打ち消す（Clay が代わりに）', sim('reverse-sustainment-record', w.id, '--note', 'S015：문예린（PF-01）が W-025 を打ち消す。理由「계량 라벨 오스캔: 실제 투입은 R08」（Clay が代わりに記録）'), 300)
    ingest('문예린 が W-031 を記録し直す', 'mes_use', 'use', useRows([['W-031', '2026-12-03 09:00', 'F-1203-1', 'R08', 100]]), '문예린 が W-031（F-1203-1 に R08 を 100 kg）を記録し直す（Clay が代わりに渡す）')
    lots('C4 17:00', ['R02', 'R08'])
    recall('2026-12-03 17:00', 'R02')
  },
  '2026-12-04 15:00'() { batches('C5 15:00') },
  '2026-12-10 12:00'() {
    view('lots', true)
    batches('C5 12-10')
    recall('2026-12-10 12:00', 'R02')
    trace('2026-12-10 12:00', 'P-1202-A')
    trace('2026-12-10 12:01', 'P-1201-A')
    trace('2026-12-10 12:02', 'P-1203-A')
    console.log(`  C5 知らせ 計 ${records('notice').length} 通`)
    for (const x of records('notice')) console.log('   ', x.fields.lot, x.fields.at, x.stage, '\n' + x.fields.scope)
  },
}
// 取り込み（入荷・投入・産出・出荷）、検査、試験室の結果を時刻に置く（同じ時刻は取り込みが先で、入荷・投入・産出・出荷の順）
const add = (t, fn, first) => { const prev = EVENTS[t]; EVENTS[t] = prev ? (first ? () => { fn(); prev() } : () => { prev(); fn() }) : fn }
const times = (list, col = 1) => [...new Set(list.map((r) => r[col]))]
const intakes = []
for (const t of times(RECEIPTS)) intakes.push([t, 0, () => { ingest(`入荷 ${t}`, 'erp_receipts', 'receipt', receiptCsv(at(RECEIPTS, t)), `ERP の入荷の CSV（${t}）`); lots(`入荷の後 ${t}`) }])
// 取り込みは一つの行でも規範に合わないと何も入れないので、Clay は投入と出荷を行ごとに渡す（断られた行だけが外れ、理由がその答えに残る）
for (const t of times(USES)) intakes.push([t, 1, () => { for (const u of at(USES, t)) ingest(`投入 ${u[0]} ${t}`, 'mes_use', 'use', useRows([u]), `MES の投入の CSV（${t}）の ${u[0]} の行`) }])
for (const t of times(OUTPUTS, 2)) intakes.push([t, 2, () => ingest(`産出 ${t}`, 'mes_output', 'output', outputCsv(at(OUTPUTS, t, 2)), `MES の産出の CSV（${t}）`)])
for (const t of times(SHIPS)) intakes.push([t, 3, () => { for (const x of at(SHIPS, t)) ingest(`出荷 ${x[0]} ${t}`, 'erp_ship', 'ship', shipRows([x]), `ERP の出荷の CSV（${t}）の ${x[0]} の行`) }])
const after = []
for (const t of times(INSPECTIONS, 0)) after.push([t, () => { for (const [, lot, temp] of at(INSPECTIONS, t, 0)) inspect(t, lot, temp); lots(`検査の後 ${t}`) }])
for (const [t, l, r] of LABS) after.push([t, () => { lab(t, l, r); lots(`試験室の後 ${t}`, [l]) }])
// 前に足したものほど後ろになる：検査と試験室の結果を先に足し、取り込みを出荷・産出・投入・入荷の順に足す
for (const [t, fn] of after) add(t, fn, true)
for (const [t, , fn] of intakes.sort((a, b) => b[1] - a[1])) add(t, fn, true)
// 状態が変わりうる時刻の終わりに、Clay が知らせを出す
for (const t of [...new Set([...INSPECTIONS.map((r) => r[0]), ...LABS.map((r) => r[0]), '2026-12-01 09:30', '2026-12-02 09:00'])]) add(t, () => notify(t))

function setupRecords() {
  if (ids.setup) return
  for (const [num, name, role] of [['QM-01', '【架空】서지안（Seo Ji-an）', 'QC 팀장'], ['QI-01', '【架空】강도윤（Kang Do-yun）', 'QC 검사원'], ['PF-01', '【架空】문예린（Moon Ye-rin）', '생산 반장']]) put(`人 ${num}`, 'person', '2026-12-01 00:00', { num, name, role }, '人')
  for (const [code, name] of [['C-01', '【架空】Nuri Retail 이천물류센터'], ['C-02', '【架空】Pureun Foodservice'], ['C-03', '【架空】Dalbit Online Market']]) put(`取引先 ${code}`, 'customer', '2026-12-01 00:00', { code, name }, '取引先')
  for (const name of Object.values(SUP)) put(`仕入先 ${name}`, 'supplier', '2026-12-01 00:00', { name }, '仕入先')
  ids.setup = true
  save()
}

const STEPS = {
  setup() {
    if (!ids.sustainmentId) {
      const r = sim('create-sustainment', '--space-id', LOOP.simSpaceId, '--name', '【架空】Gaon Haneul Foods 품질', '--description', '【架空】韓国の冷凍の肉まんじゅうの工場。原材料のロットの受け入れの検査と、系譜をたどる回収の範囲の特定（vessel S015）')
      show('create-sustainment', r)
      if (!r.ok) return
      ids.sustainmentId = r.body.data.id ?? r.body.data.sustainment?.id
      save()
    }
    if (!ids.functionId) {
      const r = sim('create-sustainment-function', ids.sustainmentId, '--json', JSON.stringify({ name: '【架空】原材料のロットの受け入れ・系譜・回収の範囲', differences: '受け入れの判定、試験室の結果での条件付きの合格、投入の分割と合流、前の日の余りの再使用、保留と回収の範囲', ...definition() }))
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
  readback() {
    const g = sim('get-sustainment-function', FN())
    const def = g.body.data.function?.definition ?? g.body.data.definition
    for (const n of def.norms.filter((x) => x.value !== undefined)) console.log(' ', n.key, 'v' + n.version, JSON.stringify(n.value), n.label)
  },
  run(from, to) { for (const t of Object.keys(EVENTS).sort()) if (t >= from && t <= (to ?? from)) { console.log(`\n### ${t}`); EVENTS[t]() } },
  at(t) { console.log(`\n### ${t}`); EVENTS[t]() },
  times() { console.log(Object.keys(EVENTS).sort().join('\n')) },
  view(key, c) { view(key, c === 'csv') },
  list(type, all) { for (const x of records(type, all === 'all')) console.log(x.id, x.stage, x.reversed ? 'REVERSED' : '', JSON.stringify(Object.fromEntries(Object.entries(x.fields).filter(([k]) => k !== 'scope').map(([k, v]) => [k, flat(v)])))) },
  history(id) { show('history', sim('get-sustainment-record-history', id), 8000) },
  subject(key, value) { show('subject', sim('get-sustainment-subject-history', FN(), '--subject', key, '--value', value), 12000) },
}
const [step, ...rest] = process.argv.slice(2)
if (!STEPS[step]) { console.log('steps:', Object.keys(STEPS).join(' ')); process.exit(1) }
STEPS[step](...rest)
