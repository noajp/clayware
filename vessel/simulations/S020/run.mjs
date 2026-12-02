#!/usr/bin/env node
// S020 の組み立てを、器の入口（CLI --profile sim、area sustainment のコマンドだけ）で、scenario の時刻の順に流す。
// このトークンは Space の持ち主のものだが、台帳には AI（Clay）として記録される。人の操作（検査員の等級、検査主任の直し、
// 買い付け係の前渡し、店主の承認・基準価格の確定・締めの確定、会計の受け取りと明細の確定）は人として流せない
// （ELE_GAP-024）。人の記録は、その人の番号（by）を持つ記録として Clay が代わりに入れ、規範がその番号の役割を確かめる。
// 器の確認の流れの段階で Clay の確定が断られることは、confirm で確かめる。
// 使い方: node vessel/simulations/S020/run.mjs <step>
//   setup / publish / amend / run [from] [to] / readback / view <key> <day> [csv] [params-json] / list <type> [all] / exceptions / history <no>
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
const STAFF = [['OW-01', '【架空】Hendra Wijaksono', 'OW'], ['FB-01', '【架空】Rudi Halomoan', 'FB'], ['FB-02', '【架空】Agus Prayitno', 'FB'], ['GR-00', '【架空】Siti Rahmawanti', 'GR0'], ['GR-01', '【架空】Dedi Kurniawarman', 'GR'], ['GR-02', '【架空】Yanti Lestaryo', 'GR'], ['KS-01', '【架空】Nur Aisyahwati', 'KS']]
const NAME = Object.fromEntries(STAFF.map(([n, name]) => [n, name.replace('【架空】', '')]))
NAME.CLAY = 'Clay'
const HOUSEHOLDS = [['H-01', '【架空】Keluarga Sitepu（Desa Sungai Rengas）', 'TRANSFER'], ['H-02', '【架空】Keluarga Waluyanto（Desa Sungai Rengas）', 'CASH'], ['H-03', '【架空】Keluarga Fauzanri（Desa Muara Pijoan）', 'CASH'], ['H-04', '【架空】Keluarga Suharsih（Desa Muara Pijoan）', 'TRANSFER']]
const SELLERS = [['S-01', '【架空】Darman Sitepu', 'H-01'], ['S-02', '【架空】Ratna Sitepu', 'H-01'], ['S-03', '【架空】Joko Waluyanto', 'H-02'], ['S-04', '【架空】Ahmad Fauzanri', 'H-03'], ['S-05', '【架空】Wati Suharsih', 'H-04']]
const OPENING = [['ADV-001', 'H-01', '2026-11-03', '500000'], ['ADV-002', 'H-02', '2026-10-20', '600000'], ['ADV-003', 'H-03', '2026-11-24', '300000']]
const PRICES = [['2026-12-07', '17900', '2026-12-07 07:00'], ['2026-12-14', '18600', '2026-12-14 07:00'], ['2026-12-21', '18200', '2026-12-22 09:00']]
const SCALE = [
  ['2026-12-08 11:00', 'T-0001', '1', 'S-01', '2026-12-08 08:10', '62.4', '2'],
  ['2026-12-08 11:00', 'T-0002', '1', 'S-03', '2026-12-08 08:25', '85.0', '3'],
  ['2026-12-08 11:00', 'T-0003', '1', 'S-02', '2026-12-08 08:40', '40.8', '1'],
  ['2026-12-10 11:00', 'T-0004', '2', 'S-04', '2026-12-10 08:15', '120.8', '4'],
  ['2026-12-10 11:00', 'T-0005', '2', 'S-05', '2026-12-10 08:30', '74.2', '2'],
  ['2026-12-10 11:00', 'T-0006', '2', 'S-06', '2026-12-10 08:50', '30.0', '1'],
  ['2026-12-15 11:00', 'T-0007', '1', 'S-01', '2026-12-15 08:05', '55.0', '2'],
  ['2026-12-15 11:00', 'T-0008', '1', 'S-03', '2026-12-15 08:20', '90.3', '3'],
  ['2026-12-17 11:00', 'T-0009', '2', 'S-04', '2026-12-17 08:10', '101.5', '3'],
  ['2026-12-17 11:00', 'T-0010', '2', 'S-05', '2026-12-17 08:35', '66.9', '2'],
  ['2026-12-22 08:30', 'T-0011', '1', 'S-02', '2026-12-22 08:05', '48.7', '1'],
  ['2026-12-22 08:30', 'T-0012', '1', 'S-03', '2026-12-22 08:15', '70.5', '2'],
]

// ---- 器の呼び方
const records = (type, all) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, ...(all ? [] : ['--current']), '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const put = (label, type, day, fields, note) => {
  const r = sim('assert-sustainment-record', FN(), '--type-key', type, '--occurred-on', day, '--note', `S020：${note}`, '--fields', JSON.stringify(fields))
  console.log(`  ${label}:`, r.ok ? 'claimed ' + JSON.stringify(r.body.data.fields).slice(0, 300) : 'refused — ' + one(r.body).slice(0, 900))
  if (r.ok && r.body.data.norms?.unevaluated?.length) console.log('   UNEVALUATED', JSON.stringify(r.body.data.norms.unevaluated).slice(0, 1500))
  return r.ok ? r.body.data.ids?.[0] ?? r.body.data.id : null
}
const ingest = (label, intake, rows, note) => {
  const r = sim('ingest-sustainment-records', FN(), '--intake', intake, '--rows', JSON.stringify(rows), '--note', `S020：${note}`)
  if (!r.ok) { console.log(`  ${label}: refused — ${one(r.body).slice(0, 900)}`); return null }
  const d = r.body.data
  console.log(`  ${label}:`, JSON.stringify({ inserted: d.inserted, skipped: d.skipped }).slice(0, 300))
  if (d.norms?.unevaluated?.length) console.log('   UNEVALUATED', JSON.stringify(d.norms.unevaluated).slice(0, 900))
  return d
}
const projArgs = (key, day, params) => ['get-sustainment-projection', FN(), '--view', key, '--day', day, ...(params ? ['--params', JSON.stringify(params)] : [])]
const viewRows = (key, day, params) => {
  const r = sim(...projArgs(key, day, params))
  if (!r.ok) { console.log(key, one(r.body).slice(0, 2500)); return [] }
  const v = r.body.data.view
  for (const x of v.rows ?? []) if (x.unevaluated) console.log('  UNEVALUATED', key, JSON.stringify(x.unevaluated).slice(0, 800))
  if (v.undecided?.length) console.log('  UNDECIDED', key, JSON.stringify(v.undecided).slice(0, 800))
  return (v.rows ?? []).map((x) => Object.fromEntries(Object.entries(x.columns).map(([k, val]) => [k, flat(val)])))
}
const view = (key, day, params, filter) => {
  const rows = viewRows(key, day, params).filter(filter ?? (() => true))
  console.log(`== ${key} ${day}${params ? ' ' + JSON.stringify(params) : ''}`)
  for (const x of rows) console.log(' ', Object.entries(x).map(([k, v]) => `${k}=${v}`).join(' '))
  return rows
}
const csv = (key, day, params) => {
  const r = sim(...projArgs(key, day, params), '--format', 'csv')
  console.log(r.ok ? `== ${key} ${day} ${JSON.stringify(params ?? {})} csv\n${r.body.data.csv}` : `${key} ${one(r.body).slice(0, 2500)}`)
  return r.ok ? r.body.data.csv : null
}
const tryConfirm = (label, id, note) => {
  if (!id) return console.log(`  ${label}: (no record id)`)
  const c = sim('confirm-sustainment-record', id, '--note', `S020：${note}`)
  console.log(`  ${label}:`, c.ok ? 'confirmed' : 'refused — ' + one(c.body).slice(0, 400))
  return c.ok
}
const day = (t) => t.slice(0, 10)
const pad = (n, w) => String(n).padStart(w, '0')

// 人の操作（Clay が代わりに入れる）
const nextAdv = () => 'ADV-' + pad(records('adv').length + 1, 3)
const advance = (t, by, hh, amount, label = '前渡し') => {
  const no = nextAdv()
  return put(`${label} ${no} ${hh} ${amount} by ${by}`, 'adv', day(t), { no, hh, amount: { amount, currency: 'IDR' }, day: day(t), at: t, by, check: 'OK' }, `${NAME[by]} が ${hh} に ${amount} の前渡しを記録する${by === 'CLAY' ? '' : '（Clay が代わりに）'}`)
}
const decide = (t, by, no, ok) => put(`${no} を${ok === 'Y' ? '承認' : '断る'} by ${by}`, 'adv_ok', day(t), { no, ok, at: t, by, check: 'OK' }, `${NAME[by]} が ${no} を${ok === 'Y' ? '承認する' : '断る'}${by === 'CLAY' ? '' : '（Clay が代わりに）'}`)
const grade = (t, by, no, g, label = '等級') => put(`${label} ${no} ${g} by ${by}`, 'item', day(t), { no, kind: 'BUY', grade: g, at: t, by, check: 'OK' }, `${NAME[by]} が ${no} に ${g} を付ける${by === 'CLAY' ? '' : '（Clay が代わりに）'}`)
const regrade = (t, by, no, from, to) => {
  const a = put(`打ち消し ${no} ${from} by ${by}`, 'item', day(t), { no, kind: 'REVERSAL', grade: from, at: t, by, check: 'OK' }, `${NAME[by]} が ${no} の等級 ${from} を打ち消す（Clay が代わりに）`)
  if (!a) return null
  return put(`記録し直し ${no} ${to} by ${by}`, 'item', day(t), { no, kind: 'CORRECTION', grade: to, at: t, by, check: 'OK' }, `${NAME[by]} が ${no} を ${to} で記録し直す（Clay が代わりに）`)
}
const takeScale = (t, label = '秤の CSV', at = t) => ingest(`${label}（${at}）`, 'scale', SCALE.filter((s) => s[0] === t).map((s) => ({ No: s[1], Site: s[2], Seller: s[3], Time: s[4], Gross: s[5], Bags: s[6] })), `秤の計量の CSV（${t} に届いた分）`)
const price = (week) => {
  const p = PRICES.find((x) => x[0] === week)
  ingest(`工場の価格 ${week}`, 'factory', [{ Week: week, Price: p[1] }], `工場の価格（${week} 06:00 に届いた分）`)
}
const proposeBase = (week) => { ids[`base_${week}`] = put(`基準価格の案 ${week}`, 'base', week, { week, at: `${week} 06:05`, check: 'OK' }, `Clay が週 ${week} の基準価格の案を出す`); save() }
const confirmBase = (t, by, week, label = '基準価格の確定') => put(`${label} ${week} by ${by}`, 'base_ok', day(t), { week, at: t, by, check: 'OK' }, `${NAME[by]} が週 ${week} の基準価格を確定する${by === 'CLAY' ? '' : '（Clay が代わりに）'}`)
const draft = (t, week) => {
  const hhs = [...new Set(viewRows('items', day(t)).filter((r) => r.Week === week).map((r) => r.Hh))].sort()
  ids[`slips_${week}`] = {}
  for (const hh of hhs) ids[`slips_${week}`][hh] = put(`明細の下書き ${hh} ${week}`, 'slip', day(t), { hh, week, at: t, check: 'OK' }, `Clay が ${hh} の週 ${week} の明細を下書きする`)
  save()
  view('slips', day(t), null, (r) => r.Week === week)
  return hhs
}
const confirmSlip = (t, by, hh, week, label = '明細の確定') => put(`${label} ${hh} ${week} by ${by}`, 'pay_ok', day(t), { hh, week, at: t, by, check: 'OK' }, `${NAME[by]} が ${hh} の週 ${week} の明細を確定する${by === 'CLAY' ? '' : '（Clay が代わりに）'}`)
// Clay が返済を古い前渡しから当てる（規範 ap_check が確かめる）
const applyRepayment = (t, hh, kind, ref, total) => {
  const given = (a) => Number(a.fields.amount.amount ?? a.fields.amount) < 1000000 || records('adv_ok').some((o) => o.fields.no === a.fields.no && o.fields.ok === 'Y' && o.fields.at <= t)
  const advs = records('adv').filter((a) => a.fields.hh === hh && given(a)).sort((a, b) => (a.fields.day + a.fields.no).localeCompare(b.fields.day + b.fields.no))
  const applied = records('apply')
  let left = total
  for (const a of advs) {
    if (left <= 0) break
    const amt = Number(a.fields.amount.amount ?? a.fields.amount)
    const repaid = applied.filter((p) => p.fields.adv_no === a.fields.no).reduce((s, p) => s + Number(p.fields.amount.amount ?? p.fields.amount), 0)
    const take = Math.min(amt - repaid, left)
    if (take <= 0) continue
    put(`返済の当て方 ${kind} ${ref} → ${a.fields.no} ${take}`, 'apply', day(t), { hh, kind, ref, adv_no: a.fields.no, amount: { amount: String(take), currency: 'IDR' }, at: t, check: 'OK' }, `Clay が ${hh} の ${kind} ${ref} を ${a.fields.no} に当てる`)
    left -= take
  }
}
const confirmWeek = (t, week) => {
  for (const hh of Object.keys(ids[`slips_${week}`] ?? {})) {
    if (!confirmSlip(t, 'KS-01', hh, week)) continue
    const s = records('slip').find((x) => x.fields.hh === hh && x.fields.week === week)
    const off = Number(s.fields.offset.amount ?? s.fields.offset)
    if (off > 0) applyRepayment(t, hh, 'OFFSET', week, off)
  }
  view('balances', day(t))
}
const closeClaim = (t, week) => { ids[`close_${week}`] = put(`締めの主張 ${week}`, 'close', day(t), { week, at: t }, `Clay が週 ${week} の締めを主張する`); save() }
const closeOk = (t, by, week, label = '締めの確定') => put(`${label} ${week} by ${by}`, 'close_ok', day(t), { week, at: t, by, check: 'OK' }, `${NAME[by]} が週 ${week} の締めを確定する${by === 'CLAY' ? '' : '（Clay が代わりに）'}`)
const advCsv = (hh, at) => [csv('advances', day(at), { p_hh: hh, p_at: at }), csv('repayments', day(at), { p_hh: hh, p_at: at })]
const balanceOf = (t, hh) => view('balances', day(t), null, (r) => r.Hh === hh)

const EVENTS = [
  ['2026-12-06 20:00', 'setup', () => setupRecords()],
  ['2026-12-07 06:00', '工場の価格 12-07', () => { price('2026-12-07'); proposeBase('2026-12-07') }],
  ['2026-12-07 07:00', '基準価格の確定 12-07', () => confirmBase('2026-12-07 07:00', 'OW-01', '2026-12-07')],
  ['2026-12-08 09:00', 'ADV-004', () => advance('2026-12-08 09:00', 'FB-01', 'H-02', '900000')],
  ['2026-12-08 09:10', 'C3 上限を超える前渡し', () => advance('2026-12-08 09:10', 'FB-01', 'H-02', '600000', 'C3')],
  ['2026-12-08 11:00', '秤 T-0001〜T-0003', () => takeScale('2026-12-08 11:00')],
  ['2026-12-08 11:10', 'C2 Clay が等級を付ける', () => grade('2026-12-08 11:10', 'CLAY', 'T-0002', 'B', 'C2')],
  ['2026-12-08 11:15', '等級 T-0001〜T-0003', () => { grade('2026-12-08 11:15', 'GR-01', 'T-0001', 'A'); grade('2026-12-08 11:15', 'GR-01', 'T-0002', 'B'); grade('2026-12-08 11:15', 'GR-01', 'T-0003', 'C') }],
  ['2026-12-08 15:00', 'C2 同じ CSV がもう一度', () => takeScale('2026-12-08 11:00', 'C2 T-0001〜T-0003 がもう一度', '2026-12-08 15:00')],
  ['2026-12-08 15:30', 'C2 集荷場 1 の 12-08 の計量', () => { const w = view('weighs', '2026-12-08', null, (r) => r.Site === '1' && r.Day === '2026-12-08'); console.log(`  C2 集荷場 1 の 2026-12-08 の計量 ${w.length} 件`) }],
  ['2026-12-10 09:00', 'ADV-005（承認待ち）', () => { ids.adv005 = advance('2026-12-10 09:00', 'FB-02', 'H-04', '1200000'); save() }],
  ['2026-12-10 09:30', 'C3 Clay が ADV-005 を承認しようとする', () => {
    decide('2026-12-10 09:30', 'CLAY', 'ADV-005', 'Y')
    tryConfirm('C3 前渡しの記録を Clay が確定しようとする（店主の段階）', ids.adv005, 'Clay が ADV-005 を承認しようとする')
    balanceOf('2026-12-10 09:30', 'H-04')
  }],
  ['2026-12-10 10:00', 'ADV-005 の承認', () => decide('2026-12-10 10:00', 'OW-01', 'ADV-005', 'Y')],
  ['2026-12-10 11:00', '秤 T-0004〜T-0006', () => takeScale('2026-12-10 11:00')],
  ['2026-12-10 11:15', '等級 T-0004・T-0005', () => { grade('2026-12-10 11:15', 'GR-02', 'T-0004', 'B'); grade('2026-12-10 11:15', 'GR-02', 'T-0005', 'A') }],
  ['2026-12-10 11:20', 'C2 登録していない売り手', () => grade('2026-12-10 11:20', 'GR-02', 'T-0006', 'B', 'C2')],
  ['2026-12-12 09:00', '明細の下書き 12-07', () => draft('2026-12-12 09:00', '2026-12-07')],
  ['2026-12-12 09:30', 'C5 Clay が明細を確定しようとする', () => {
    confirmSlip('2026-12-12 09:30', 'CLAY', 'H-01', '2026-12-07', 'C5')
    tryConfirm('C5 明細の下書きを Clay が確定しようとする（会計の段階）', ids['slips_2026-12-07']?.['H-01'], 'Clay が H-01 の明細を確定しようとする')
    view('advances', '2026-12-12', { p_hh: 'H-01', p_at: '2026-12-12 09:30' })
  }],
  ['2026-12-12 10:00', '明細の確定 12-07', () => {
    confirmWeek('2026-12-12 10:00', '2026-12-07')
    ids.slip_h01_1207 = csv('slip', '2026-12-12', { p_hh: 'H-01', p_week: '2026-12-07' })
    ids.slip_h04_1207 = csv('slip', '2026-12-12', { p_hh: 'H-04', p_week: '2026-12-07' })
    save()
    view('advances', '2026-12-12', { p_hh: 'H-01', p_at: '2026-12-12 10:00' })
  }],
  ['2026-12-14 06:00', '工場の価格 12-14', () => { price('2026-12-14'); proposeBase('2026-12-14') }],
  ['2026-12-14 07:00', '基準価格の確定 12-14', () => confirmBase('2026-12-14 07:00', 'OW-01', '2026-12-14')],
  ['2026-12-14 07:30', '締めの主張 12-07', () => closeClaim('2026-12-14 07:30', '2026-12-07')],
  ['2026-12-14 07:45', 'C7 Clay が締めを確定しようとする', () => {
    closeOk('2026-12-14 07:45', 'CLAY', '2026-12-07', 'C7')
    tryConfirm('C7 締めの主張を Clay が確定しようとする（店主の段階）', ids['close_2026-12-07'], 'Clay が週 2026-12-07 の締めを確定しようとする')
  }],
  ['2026-12-14 08:00', '締めの確定 12-07', () => closeOk('2026-12-14 08:00', 'OW-01', '2026-12-07')],
  ['2026-12-15 09:00', 'ADV-006（承認待ち）', () => advance('2026-12-15 09:00', 'FB-01', 'H-01', '1000000')],
  ['2026-12-15 10:00', 'C3 承認待ちを含めて上限を超える', () => advance('2026-12-15 10:00', 'FB-01', 'H-01', '800000', 'C3')],
  ['2026-12-15 11:00', '秤 T-0007・T-0008', () => takeScale('2026-12-15 11:00')],
  ['2026-12-15 11:15', '等級 T-0007・T-0008', () => { grade('2026-12-15 11:15', 'GR-01', 'T-0007', 'A'); grade('2026-12-15 11:15', 'GR-01', 'T-0008', 'B') }],
  ['2026-12-15 13:00', 'ADV-006 の承認', () => decide('2026-12-15 13:00', 'OW-01', 'ADV-006', 'Y')],
  ['2026-12-16 09:30', 'C6 検査員が直そうとする', () => regrade('2026-12-16 09:30', 'GR-02', 'T-0005', 'A', 'B')],
  ['2026-12-16 10:00', '等級の直し T-0005', () => { regrade('2026-12-16 10:00', 'GR-00', 'T-0005', 'A', 'B'); view('items', '2026-12-16', null, (r) => r.No === 'T-0005') }],
  ['2026-12-17 09:00', 'ADV-007（承認待ち）', () => advance('2026-12-17 09:00', 'FB-02', 'H-03', '1500000')],
  ['2026-12-17 11:00', '秤 T-0009・T-0010', () => takeScale('2026-12-17 11:00')],
  ['2026-12-17 11:15', '等級 T-0009・T-0010', () => { grade('2026-12-17 11:15', 'GR-02', 'T-0009', 'A'); grade('2026-12-17 11:15', 'GR-02', 'T-0010', 'C') }],
  ['2026-12-17 12:00', 'ADV-007 を断る', () => decide('2026-12-17 12:00', 'OW-01', 'ADV-007', 'N')],
  ['2026-12-18 15:00', 'RC-001', () => {
    if (put('現金の返済 RC-001 H-02 200000 by KS-01', 'cash', '2026-12-18', { no: 'RC-001', hh: 'H-02', amount: { amount: '200000', currency: 'IDR' }, at: '2026-12-18 15:00', by: 'KS-01', check: 'OK' }, 'Nur Aisyahwati が H-02 から 200,000 の現金の返済を受け取る（Clay が代わりに）')) applyRepayment('2026-12-18 15:00', 'H-02', 'CASH', 'RC-001', 200000)
  }],
  ['2026-12-19 09:00', '明細の下書き 12-14', () => draft('2026-12-19 09:00', '2026-12-14')],
  ['2026-12-19 10:00', '明細の確定 12-14', () => { confirmWeek('2026-12-19 10:00', '2026-12-14'); ids.slip_h04_1214 = csv('slip', '2026-12-19', { p_hh: 'H-04', p_week: '2026-12-14' }); save() }],
  ['2026-12-21 06:00', '工場の価格 12-21', () => { price('2026-12-21'); proposeBase('2026-12-21') }],
  ['2026-12-21 07:00', 'C2 Clay が基準価格を確定しようとする', () => {
    confirmBase('2026-12-21 07:00', 'CLAY', '2026-12-21', 'C2')
    tryConfirm('C2 基準価格の案を Clay が確定しようとする（店主の段階）', ids['base_2026-12-21'], 'Clay が週 2026-12-21 の基準価格を確定しようとする')
  }],
  ['2026-12-21 07:30', '締めの主張 12-14', () => closeClaim('2026-12-21 07:30', '2026-12-14')],
  ['2026-12-21 08:00', '締めの確定 12-14', () => closeOk('2026-12-21 08:00', 'OW-01', '2026-12-14')],
  ['2026-12-22 08:30', '秤 T-0011・T-0012', () => takeScale('2026-12-22 08:30')],
  ['2026-12-22 08:45', 'C2 基準価格のない週', () => grade('2026-12-22 08:45', 'GR-01', 'T-0011', 'B', 'C2')],
  ['2026-12-22 09:00', '基準価格の確定 12-21', () => confirmBase('2026-12-22 09:00', 'OW-01', '2026-12-21')],
  ['2026-12-22 09:15', '等級 T-0011・T-0012', () => { grade('2026-12-22 09:15', 'GR-01', 'T-0011', 'B'); grade('2026-12-22 09:15', 'GR-01', 'T-0012', 'A'); view('items', '2026-12-22', null, (r) => r.No === 'T-0011') }],
  ['2026-12-26 09:00', '明細の下書き 12-21', () => draft('2026-12-26 09:00', '2026-12-21')],
  ['2026-12-26 10:00', '明細の確定 12-21', () => confirmWeek('2026-12-26 10:00', '2026-12-21')],
  ['2026-12-28 07:30', '締めの主張 12-21', () => closeClaim('2026-12-28 07:30', '2026-12-21')],
  ['2026-12-28 08:00', '締めの確定 12-21', () => closeOk('2026-12-28 08:00', 'OW-01', '2026-12-21')],
  ['2026-12-28 12:00', '報告', () => report()],
]

function report() {
  const T = '2026-12-28 12:00'
  view('weighs', '2026-12-28')
  view('slips', '2026-12-28')
  csv('slip', '2026-12-28', { p_hh: 'H-01', p_week: '2026-12-07' })
  const again = csv('slip', '2026-12-28', { p_hh: 'H-04', p_week: '2026-12-07' })
  console.log('  C7 H-04 の週 2026-12-07 の明細は 2026-12-12 10:00 に確定したものと同じ:', again === ids.slip_h04_1207)
  const h04 = csv('slip', '2026-12-28', { p_hh: 'H-04', p_week: '2026-12-14' })
  console.log('  H-04 の週 2026-12-14 の明細は 2026-12-19 10:00 のものと同じ:', h04 === ids.slip_h04_1214)
  for (const hh of ['H-01', 'H-02', 'H-03', 'H-04']) advCsv(hh, T)
  view('balances', '2026-12-28')
}

function setupRecords() {
  if (ids.setup) return
  const D = '2026-12-06'
  for (const [num, name, role] of STAFF) put(`人 ${num}`, 'person', D, { num, name, role }, '店の人')
  for (const [code, name, pay] of HOUSEHOLDS) put(`世帯 ${code}`, 'household', D, { code, name, pay }, '世帯')
  for (const [code, name, hh] of SELLERS) put(`売り手 ${code}`, 'seller', D, { code, name, hh }, '売り手')
  for (const [no, hh, d, amount] of OPENING) put(`期首の前渡し ${no}`, 'adv', d, { no, hh, amount: { amount, currency: 'IDR' }, day: d, at: '2026-12-06 20:00', by: 'FB-01', check: 'OK' }, `期首の前渡し（${d} に渡し、まだ返していない額）`)
  ids.setup = true
  save()
}

const STEPS = {
  setup() {
    if (!ids.sustainmentId) {
      const r = sim('create-sustainment', '--space-id', LOOP.simSpaceId, '--name', '【架空】UD Rengas Lestari Pijoan 買い取りと前渡し', '--description', '【架空】インドネシアの集荷業者。小農の世帯からの買い取りと、前渡し金の週の支払いでの相殺（vessel S020）')
      show('create-sustainment', r)
      if (!r.ok) return
      ids.sustainmentId = r.body.data.id ?? r.body.data.sustainment?.id
      save()
    }
    execFileSync('node', [join(HERE, 'define.mjs')], { stdio: 'inherit' })
    if (!ids.functionId) {
      const r = sim('create-sustainment-function', ids.sustainmentId, '--json', JSON.stringify({ name: '【架空】買い取り・前渡し・週の支払い', differences: '計量を等級と週の基準価格で値付けし、世帯の前渡しを週の支払いから決まりどおりに差し引いて、世帯ごと・週ごとの明細を出し、週で締める', ...definition() }))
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
  // 初回の setup で額の形を誤って断られた期首の前渡しだけを入れ直す（2026-12-02 の組み立てで一度使った）
  opening() { for (const [no, hh, d, amount] of OPENING) put(`期首の前渡し ${no}`, 'adv', d, { no, hh, amount: { amount, currency: 'IDR' }, day: d, at: '2026-12-06 20:00', by: 'FB-01', check: 'OK' }, `期首の前渡し（${d} に渡し、まだ返していない額）`) },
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
  view(key, d, c, p) { const params = p ? JSON.parse(p) : undefined; c === 'csv' ? csv(key, d, params) : view(key, d, params) },
  list(type, all) { for (const x of records(type, all === 'all')) console.log(x.id, x.stage, JSON.stringify(x.fields).slice(0, 500)) },
  history(no) { show('history', sim('get-sustainment-subject-history', FN(), '--subject', 'tw', '--value', no), 8000) },
}
const [step, ...args] = process.argv.slice(2)
if (!STEPS[step]) { console.log('steps:', Object.keys(STEPS).join(' ')); process.exit(1) }
STEPS[step](...args)
