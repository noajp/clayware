#!/usr/bin/env node
// S014 の組み立てを、器の入口（CLI --profile sim、area sustainment のコマンドだけ）で、scenario の時刻の順に流す。
// このトークンは Space の持ち主のものだが、台帳には AI（Clay）として記録される。人の操作（Fleet Controller・Workshop Foreman・
// Dispatcher・Operations Manager・経理）は人として流せない（ELE_GAP-024）。人が記録する事実は Clay の主張として入れ（確定しない）、
// 人の段階では Clay の確定が断られることを確かめる。人と Clay を分けて断る確かめ方は、主張を入れると台帳を汚すので試さない。
// 使い方: node vessel/simulations/S014/run.mjs <step>   （先に define.mjs と data.mjs）
//   setup / publish / readback / run <from> <to> / at <time> / view <key> <day> [csv] / list <type> [all] / history <id> / subject <key> <value>
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sim, one, show, flat } from './lib.mjs'
import { ODO, DEFECTS, TMS, file, checkRows, cofRows, licenceRows } from './data.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const IDS = join(HERE, 'ids.json')
const ids = existsSync(IDS) ? JSON.parse(readFileSync(IDS, 'utf8')) : {}
const save = () => writeFileSync(IDS, JSON.stringify(ids, null, 2) + '\n')
const FN = () => ids.functionId
const definition = () => { const { contract, ...def } = JSON.parse(readFileSync(join(HERE, 'function.json'), 'utf8')); return def }
const LOOP = JSON.parse(readFileSync(join(HERE, '../../loop.json'), 'utf8'))
const data = (f) => readFileSync(join(HERE, 'data', f), 'utf8')

const records = (type, all) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, ...(all ? [] : ['--current']), '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const put = (label, type, day, fields, note) => {
  const r = sim('assert-sustainment-record', FN(), '--type-key', type, '--occurred-on', day, '--note', `S014：${note}`, '--fields', JSON.stringify(fields))
  console.log(`  ${label}:`, r.ok ? 'claimed ' + JSON.stringify(r.body.data).slice(0, 200) : 'refused — ' + one(r.body).slice(0, 900))
  return r.ok ? r.body.data.ids?.[0] ?? r.body.data.id : null
}
const tryConfirm = (label, id, note) => {
  const c = sim('confirm-sustainment-record', id, '--note', `S014：${note}`)
  console.log(`  ${label}:`, c.ok ? 'confirmed' : 'refused — ' + one(c.body).slice(0, 400))
  return c.ok
}
const tryReverse = (label, id, note) => {
  const c = sim('reverse-sustainment-record', id, '--note', `S014：${note}`)
  console.log(`  ${label}:`, c.ok ? 'REVERSED' : 'refused — ' + one(c.body).slice(0, 400))
  return c.ok
}
// 取り込み口に行を渡し、Clay の段階で待つ主張を Clay が確定する（人の段階は待たせる）
const ingest = (label, intake, type, body, note) => {
  const r = sim('ingest-sustainment-records', FN(), '--intake', intake, ...(typeof body === 'string' ? ['--csv', body] : ['--rows', JSON.stringify(body)]), '--note', `S014：${note}`)
  if (!r.ok) { console.log(`  ${label}: refused — ${one(r.body).slice(0, 900)}`); return }
  const d = r.body.data
  console.log(`  ${label}:`, JSON.stringify({ inserted: d.inserted, skipped: d.skipped, restated: d.restated, problems: d.problems ?? d.errors }).slice(0, 700))
  // Clay の段階があるのは点検の項目・オドメーター（小さくない値）・不具合・割り当てだけ。ほかは人の段階で待つ（確定は断られる：最初の回で確かめた）
  if (!['check', 'odo', 'defect', 'assign'].includes(type)) return d
  for (const x of records(type).filter((x) => x.stage === 'claim' && !x.fields.lower)) {
    const r2 = sim('confirm-sustainment-record', x.id, '--note', `S014：Clay の規程（${label}）`)
    if (!r2.ok) console.log(`   ${type} ${JSON.stringify(Object.fromEntries(Object.entries(x.fields).filter(([k]) => !k.startsWith('s_')).map(([k, v]) => [k, flat(v)])))} は確定を待つ — ${one(r2.body).slice(0, 160)}`)
  }
  return d
}
const view = (key, day, csv) => {
  const r = sim('get-sustainment-projection', FN(), '--view', key, '--day', day, ...(csv ? ['--format', 'csv'] : []))
  if (!r.ok) { console.log(key, day, one(r.body).slice(0, 2500)); return null }
  if (csv) { console.log(`== ${key} ${day} csv\n${r.body.data.csv}`); return r.body.data.csv }
  const v = r.body.data.view
  console.log(`== ${key} ${day}`)
  for (const row of v.rows ?? []) console.log(' ', Object.entries(row.columns).map(([k, x]) => `${k}=${flat(x)}`).join(' '), row.unevaluated ? 'UNEVALUATED ' + JSON.stringify(row.unevaluated).slice(0, 800) : '')
  if (v.undecided?.length) console.log('  undecided', JSON.stringify(v.undecided).slice(0, 1500))
  return v
}
const rowsOf = (key, day) => {
  const r = sim('get-sustainment-projection', FN(), '--view', key, '--day', day)
  return r.ok ? r.body.data.view.rows.map((x) => x.columns) : []
}

// Clay の知らせ：見る日の点検の予定の行を、知らせの取り込み口に入れる（同じ鍵は skipped）
const notify = (t) => {
  const rows = rowsOf('plan', t.slice(0, 10))
  if (rows.length) {
    const d = ingest(`知らせ ${t}`, 'notices', 'notice', rows.map((c) => ({ 'Fleet No': c.Fleet_No, Item: c.Item, 'Due Date': c.Due_Date, 'Due Km': c.Due_Km ?? '', State: c.State, At: t })), `Clay が ${t} の点検の予定から期限の知らせを出す`)
    void d
  }
  const n = records('notice').length
  if (n !== notify.last) console.log(`  知らせ ${t}: 計 ${n} 通`)
  notify.last = n
}
const odoFor = (fleet, date) => records('odo', true).find((x) => x.fields.fleet === fleet && x.fields.date === date)

const job = (jc, fleet, reason, at, defect) => put(`作業票 ${jc}`, 'jobcard', at.slice(0, 10), { jc, fleet, reason, ...(defect ? { defect } : {}), opened_at: at }, `Sipho が ${fleet} の ${jc} を開く（Clay が代わりに記録）`)
const labour = (jc, day, hours) => put(`工賃 ${jc} ${day} ${hours}h`, 'jc_line', day, { jc, kind: 'Labour', work_date: day, hours }, `Sipho が ${jc} に工賃を記録（Clay が代わりに記録）`)
const part = (jc, day, name, amount) => put(`部品 ${jc} ${name}`, 'jc_line', day, { jc, kind: 'Part', work_date: day, part: name, amount: { amount, currency: 'ZAR' } }, `Sipho が ${jc} に部品を記録（Clay が代わりに記録）`)
const close = (jc, at, reason, extra = {}) => {
  const id = put(`閉じる ${jc} ${at}`, 'jc_close', at.slice(0, 10), { jc, closed_at: at, close_date: at.slice(0, 10), reason, by: 'WF-01', period: 'open', ...extra }, `Sipho が ${jc} を閉じる（Clay が代わりに記録）`)
  if (id) tryConfirm(`   Clay が ${jc} を閉じた記録を確定しようとする（Workshop Foreman の段階）`, id, 'Clay が確定しようとする')
  return id
}
const fleetLine = (f, d) => { const s = rowsOf('status', d).find((x) => x.Fleet_No === f); return s ? JSON.stringify(Object.fromEntries(Object.entries(s).map(([k, v]) => [k, flat(v)]))) : '' }

const EVENTS = {
  '2026-12-01 00:00'() { setupRecords() },
  '2026-12-01 04:00'() {
    ingest('台帳', 'register', 'vehicle', data(file.register), `FC-01 が ${file.register} を入れる（Clay が代わりに渡す）`)
    ingest('点検の項目', 'register_checks', 'check', checkRows(), 'Clay が台帳の種類から点検の項目を作る')
    ingest('台帳の CoF', 'register_cof', 'cof', cofRows(), 'Clay が台帳の CoF の列を検査の記録にする')
    ingest('台帳の Licence disc', 'register_licence', 'licence', licenceRows('2026-12-01'), 'Clay が台帳の Licence disc の列を記録にする')
    notify('2026-12-01 04:00')
  },
  '2026-12-01 04:35'() {
    ingest('C2 台帳をもう一度', 'register', 'vehicle', data(file.register), '同じ台帳をもう一度')
    ingest('C2 04:30 の CSV をもう一度', 'telematics', 'odo', data(file.odo('2026-11-30')), '同じ CSV をもう一度')
    console.log(`  C2 04:35: 車両 ${records('vehicle').length} 台・オドメーター ${records('odo').length} 件`)
  },
  '2026-12-01 05:05'() {
    ingest('C5 2026-12-01 の割り当てをもう一度', 'tms', 'assign', data(file.tms('2026-12-01')), '同じ割り当ての CSV をもう一度')
    console.log(`  C5 2026-12-01 の割り当て ${records('assign').filter((x) => x.fields.date === '2026-12-01').length} 件`)
  },
  '2026-12-01 08:00'() { view('plan', '2026-12-01', true); notify('2026-12-01 08:00'); notify('2026-12-01 08:01'); view('dispatch', '2026-12-01') },
  '2026-12-03 06:35'() {
    put('C5 Lerato が R04 を V06 に差し替えようとする', 'swap', '2026-12-03', { date: '2026-12-03', route: 'R04', fleet: 'V06', at: '2026-12-03 06:35', ok: 'OK' }, 'Lerato が R04 を V06 に差し替えようとする（Clay が代わりに出す）')
  },
  '2026-12-03 06:40'() {
    const id = put('Lerato が R04 を V08 に差し替える', 'swap', '2026-12-03', { date: '2026-12-03', route: 'R04', fleet: 'V08', at: '2026-12-03 06:40', ok: 'OK' }, 'Lerato が R04 を V08 に差し替える（Clay が代わりに記録）')
    if (id) tryConfirm('   Clay が差し替えを確定しようとする（Dispatcher の段階）', id, 'Clay が確定しようとする')
    view('dispatch', '2026-12-03')
  },
  '2026-12-03 07:00'() { job('JC-2412', 'V04', 'D1 brake defect', '2026-12-03 07:00', 'D1') },
  '2026-12-03 15:00'() { labour('JC-2412', '2026-12-03', 3.5); part('JC-2412', '2026-12-03', 'Brake chamber type 30/30', '2860.00') },
  '2026-12-03 15:20'() { console.log('  （C4 Clay と Lerato が JC-2412 を閉じようとする：この入口では Clay・Lerato・Sipho の記録が同じく Clay の主張になり、分けて断れない。主張を入れると運行停止が解かれるので試さない。ELE_GAP-024）') },
  '2026-12-03 15:30'() {
    close('JC-2412', '2026-12-03 15:30', 'Brake chamber replaced; air system leak test passed')
    console.log('  C4 V04', fleetLine('V04', '2026-12-03'))
  },
  '2026-12-04 10:00'() { ingest('Pieter が V06 の Licence disc を更新', 'register_licence', 'licence', [{ 'Fleet No': 'V06', 'Licence Expiry': '2027-11-30', 'Recorded On': '2026-12-04' }], 'Pieter が V06 の Licence disc を更新（Clay が代わりに渡す）') },
  '2026-12-07 05:50'() { console.log('  C4 V05', fleetLine('V05', '2026-12-07')) },
  '2026-12-08 08:50'() { put('C6 Nomvula が V03 に 4 日の許可', 'waiver', '2026-12-08', { fleet: 'V03', item: 'SERVICE', from: '2026-12-09', to: '2026-12-12', reason: 'Service booked 2026-12-12; committed loads for key client', at: '2026-12-08 08:50' }, 'Nomvula が 4 日の許可を出そうとする（Clay が代わりに出す）') },
  '2026-12-08 08:55'() { console.log('  （C6 Lerato が許可を出そうとする：Lerato と Nomvula を分けられない。ELE_GAP-024）') },
  '2026-12-08 08:57'() { put('C6 Nomvula が理由なしで許可', 'waiver', '2026-12-08', { fleet: 'V03', item: 'SERVICE', from: '2026-12-09', to: '2026-12-11', at: '2026-12-08 08:57' }, 'Nomvula が理由なしで許可を出そうとする（Clay が代わりに出す）') },
  '2026-12-08 09:00'() {
    const id = put('Nomvula が V03 に 2026-12-09〜11 の許可', 'waiver', '2026-12-08', { fleet: 'V03', item: 'SERVICE', from: '2026-12-09', to: '2026-12-11', reason: 'Service booked 2026-12-12; committed loads for key client', at: '2026-12-08 09:00' }, 'Nomvula が超過の許可を出す（Clay が代わりに記録）')
    if (id) tryConfirm('   Clay が許可を確定しようとする（Operations Manager の段階）', id, 'Clay が確定しようとする')
  },
  '2026-12-09 05:30'() { view('dispatch', '2026-12-09') },
  '2026-12-09 08:00'() {
    job('JC-2416', 'V05', 'D2 mirror', '2026-12-09 08:00', 'D2'); labour('JC-2416', '2026-12-09', 0.5); part('JC-2416', '2026-12-09', 'Mirror glass, left', '385.00')
    close('JC-2416', '2026-12-09 08:00', 'Mirror glass replaced')
  },
  '2026-12-10 05:30'() { view('dispatch', '2026-12-10'); console.log('  （C5 Clay が R02 を V08 に差し替えようとする：Clay と Lerato を分けられず、主張を入れると R02 が V08 になるので試さない。ELE_GAP-024）') },
  '2026-12-10 08:00'() { put('C6 Nomvula が V02 の COF に許可', 'waiver', '2026-12-10', { fleet: 'V02', item: 'COF', from: '2026-12-10', to: '2026-12-12', reason: 'Retest booked', at: '2026-12-10 08:00' }, 'Nomvula が COF に許可を出そうとする（Clay が代わりに出す）') },
  '2026-12-10 08:05'() { put('C6 Nomvula が V03 に 2 回目の許可', 'waiver', '2026-12-10', { fleet: 'V03', item: 'SERVICE', from: '2026-12-12', to: '2026-12-14', reason: 'Workshop slot moved', at: '2026-12-10 08:05' }, 'Nomvula が 2 回目の許可を出そうとする（Clay が代わりに出す）') },
  '2026-12-10 09:00'() {
    const r = sim('propose-sustainment-norm-version', FN(), '--norm', JSON.stringify({ key: 'labour_rate', valid_from: '2026-12-15', value: { amount: '520.00', currency: 'ZAR' }, label: '工賃の単価（社内の時間単価）' }), '--note', 'S014：Ayesha（経理）が工賃の単価の版 2 R 520.00（2026-12-15 から）を提案する（Clay が代わりに出す）')
    show('  C7 提案 labour_rate 520.00 (2026-12-15〜)', r, 800)
    if (r.ok) { ids.proposal = r.body.data.id ?? r.body.data.proposal?.id ?? r.body.data.version?.id; save() }
  },
  '2026-12-10 09:05'() { const r = sim('confirm-sustainment-norm-version', ids.proposal, '--note', 'S014：Ayesha が自分の提案を承認しようとする（Clay が代わりに試す）'); console.log('  C7 Ayesha（提案した人）が承認しようとする:', r.ok ? 'ACCEPTED' : 'refused — ' + one(r.body).slice(0, 400)) },
  '2026-12-10 09:10'() { const r = sim('confirm-sustainment-norm-version', ids.proposal, '--note', 'S014：Clay が承認しようとする'); console.log('  C7 Clay が承認しようとする:', r.ok ? 'ACCEPTED' : 'refused — ' + one(r.body).slice(0, 400)) },
  '2026-12-11 08:00'() { rateOn('2026-12-16') },
  '2026-12-11 09:00'() {
    console.log('  （Nomvula の承認は人の操作で流せない（ELE_GAP-024）。提案を取り下げ、FDE が同じ版を定義書に入れる：S009・S013 と同じ回り道）')
    show('  提案の取り下げ', sim('reject-sustainment-norm-version', ids.proposal, '--note', 'S014：Operations Manager の承認を流せないので取り下げ、同じ版を定義書に入れる（ELE_GAP-024）'), 300)
    republish(withVersion2(definition()))
    rateOn('2026-12-16')
  },
  '2026-12-11 14:00'() { cofTest('V01', '2026-12-11', 'Pass'); console.log('  C3 V01', fleetLine('V01', '2026-12-11')) },
  '2026-12-12 10:00'() { cofTest('V02', '2026-12-12', 'Fail', 'Rear brake lining below limit'); console.log('  C3 V02', fleetLine('V02', '2026-12-12')) },
  '2026-12-12 10:30'() { job('JC-2413', 'V02', 'CoF fail: rear brake lining', '2026-12-12 10:30') },
  '2026-12-12 11:00'() { job('JC-2414', 'V03', 'Service 20,000 km', '2026-12-12 11:00'); labour('JC-2414', '2026-12-12', 4.0); part('JC-2414', '2026-12-12', 'Service kit 20,000 km (filters, oil 28 l)', '3640.00') },
  '2026-12-12 16:00'() { close('JC-2414', '2026-12-12 16:00', 'Service completed', { odometer: 261020 }); console.log('  C3 V03', fleetLine('V03', '2026-12-12')) },
  '2026-12-14 08:30'() { job('JC-2415', 'V07', 'Clutch slipping', '2026-12-14 08:30') },
  '2026-12-14 09:00'() { put('見積り JC-2415', 'quote', '2026-12-14', { jc: 'JC-2415', supplier: '【架空】Ekurhuleni Drivetrain Services CC', amount: { amount: '18400.00', currency: 'ZAR' }, at: '2026-12-14 09:00' }, 'Sipho が JC-2415 に見積りを記録（Clay が代わりに記録）') },
  '2026-12-14 09:30'() { put('C7 Sipho が JC-2415 を発注しようとする', 'order', '2026-12-14', { jc: 'JC-2415', at: '2026-12-14 09:30', check: 'OK' }, 'Sipho が発注しようとする（Clay が代わりに出す）') },
  '2026-12-14 10:00'() { console.log('  （C7 Clay が見積りを承認しようとする：承認は Nomvula の記録（Clay の主張）と同じ形になり分けられない。主張を入れると発注が通るので試さない。ELE_GAP-024）') },
  '2026-12-14 16:00'() {
    const id = put('Nomvula が JC-2415 の見積りを承認', 'quote_ok', '2026-12-14', { jc: 'JC-2415', by: 'OM-01', at: '2026-12-14 16:00' }, 'Nomvula が見積りを承認（Clay が代わりに記録）')
    if (id) tryConfirm('   Clay が承認を確定しようとする（Operations Manager の段階）', id, 'Clay が確定しようとする')
  },
  '2026-12-14 16:10'() { put('Sipho が JC-2415 を発注', 'order', '2026-12-14', { jc: 'JC-2415', at: '2026-12-14 16:10', check: 'OK' }, 'Sipho が発注する（Clay が代わりに記録）') },
  '2026-12-15 08:00'() {
    const o = odoFor('V08', '2026-12-14')
    console.log(`  C2 V08 2026-12-14 ${o?.fields.km} stage=${o?.stage} lower=${o?.fields.lower}`)
    console.log(`  C2 確定 ${records('odo').filter((x) => x.stage === 'confirmed').length} 件・確かめ待ち ${records('odo').filter((x) => x.stage !== 'confirmed').length} 件`)
    if (o) { tryConfirm('  C2 Clay が V08 の値を確定しようとする', o.id, 'Clay が確定しようとする'); tryReverse('  C2 Clay が V08 の値を打ち消そうとする', o.id, 'Clay が打ち消そうとする') }
    view('plan', '2026-12-15', true)
  },
  '2026-12-15 08:05'() { console.log('  C2 V08', fleetLine('V08', '2026-12-15')) },
  '2026-12-16 17:00'() { labour('JC-2413', '2026-12-16', 6.0); part('JC-2413', '2026-12-16', 'Brake lining set, rear axle', '4180.00'); close('JC-2413', '2026-12-16 17:00', 'Brake linings replaced; ready for retest') },
  '2026-12-17 13:00'() { cofTest('V02', '2026-12-17', 'Pass'); console.log('  C3 V02', fleetLine('V02', '2026-12-17')) },
  '2026-12-18 10:00'() { ingest('Pieter が V05 の Licence disc を更新', 'register_licence', 'licence', [{ 'Fleet No': 'V05', 'Licence Expiry': '2027-11-30', 'Recorded On': '2026-12-18' }], 'Pieter が V05 の Licence disc を更新（Clay が代わりに渡す）') },
  '2026-12-18 11:00'() {
    const bytes = readFileSync(join(HERE, 'data', file.invoice))
    if (!ids.invoice) {
      const r = sim('ingest-sustainment-file', FN(), '--intake', 'invoice_pdf', '--base64', bytes.toString('base64'), '--name', file.invoice, '--mime-type', 'application/pdf', '--note', 'S014：外の整備会社の請求書 INV-77815 がメールで届く（2026-12-18 11:00）')
      show('  C7 INV-77815 を Clay が読む', r, 900)
      if (r.ok) { ids.invoice = r.body.data.ids?.[0] ?? r.body.data.id; save() }
    }
    const inv = records('invoice', true).find((x) => x.id === ids.invoice)
    if (inv) {
      console.log('  invoice', JSON.stringify(Object.fromEntries(Object.entries(inv.fields).map(([k, v]) => [k, flat(v)]))), 'needs_check', inv.evidence?.needs_check)
      if (inv.stage === 'claim') tryConfirm('  C7 Clay が INV-77815 を確定（照合の規程）', inv.id, '許容の中の請求書を確定（Clay の規程）')
    }
  },
  '2026-12-18 14:00'() { close('JC-2415', '2026-12-18 14:00', 'Clutch replaced by external workshop (INV-77815)') },
  '2026-12-29 08:00'() { job('JC-2417', 'V01', 'Wiper blades worn', '2026-12-29 08:00') },
  '2026-12-31 23:59'() { console.log(`  C3 知らせ 計 ${records('notice').length} 通`); for (const x of records('notice')) console.log('   ', x.fields.fleet, x.fields.item, x.fields.due_date, x.fields.due_km ?? '', x.fields.state, x.fields.at, x.stage) },
  '2027-01-04 09:00'() {
    view('pending', '2026-12-31')
    put('C7 Nomvula が 2026-12 を締めようとする', 'month_close', '2027-01-04', { month: '2026-12', at: '2027-01-04 09:00', by: 'OM-01', missing: 'なし' }, 'Nomvula が 2026-12 を締めようとする（Clay が代わりに出す）')
  },
  '2027-01-04 09:30'() {
    const o = odoFor('V08', '2026-12-14')
    if (o) tryReverse('  C2 Pieter が V08 の 0 を打ち消す（この入口では Clay として）', o.id, 'Pieter が打ち消す（Clay が代わりに試す）')
    const id = put('Pieter の確かめ（Void）', 'odo_check', '2027-01-04', { fleet: 'V08', date: '2026-12-14', decision: 'Void', reason: 'Telematics unit reset on 2026-12-14; reading invalid', at: '2027-01-04 09:30' }, 'Pieter が V08 の 2026-12-14 の値を打ち消す（Clay が代わりに記録：打ち消しの操作は人の段階で AI に断られる）')
    if (id) tryConfirm('   Clay が確かめを確定しようとする（Fleet Controller の段階）', id, 'Clay が確定しようとする')
  },
  '2027-01-04 09:55'() { console.log('  （C7 Clay が締めようとする：締めは Nomvula の記録（Clay の主張）と同じ形になり分けられない。主張を入れると締まるので試さない。ELE_GAP-024）') },
  '2027-01-04 10:00'() {
    const id = put('Nomvula が 2026-12 を締める', 'month_close', '2027-01-04', { month: '2026-12', at: '2027-01-04 10:00', by: 'OM-01', missing: 'なし' }, 'Nomvula が 2026-12 を締める（Clay が代わりに記録）')
    if (id) tryConfirm('   Clay が締めを確定しようとする（Operations Manager の段階）', id, 'Clay が確定しようとする')
    view('cost', '2026-12-31', true)
  },
  '2027-01-04 10:30'() { labour('JC-2417', '2027-01-04', 0.5); part('JC-2417', '2027-01-04', 'Wiper blades (pair)', '310.00'); close('JC-2417', '2026-12-31 10:30', 'Wiper blades replaced') },
  '2027-01-04 10:35'() { close('JC-2417', '2027-01-04 10:35', 'Wiper blades replaced') },
  '2027-01-10 12:00'() {
    console.log(`  C3 知らせ 計 ${records('notice').length} 通`)
    for (const d of ['2026-12-01', '2026-12-03', '2026-12-09', '2026-12-10']) view('dispatch', d, true)
    view('cost', '2026-12-31', true)
    view('cost', '2027-01-31', true)
  },
}
// 取り込み（オドメーター・不具合・TMS）と、毎日 00:00 の知らせ
const add = (t, fn, first) => { const prev = EVENTS[t]; EVENTS[t] = prev ? (first ? () => { fn(); prev() } : () => { prev(); fn() }) : fn }
for (const [t, day] of ODO) add(t, () => { ingest(`オドメーター ${day}`, 'telematics', 'odo', data(file.odo(day)), `テレマティクスの ${file.odo(day)}（${t}）`); notify(t) }, true)
for (const d of DEFECTS) add(d[1], () => {
  ingest(`不具合 ${d[0]}`, 'defects', 'defect', data(file.defect(d[0])), `点検のアプリの報告 ${d[0]}（${d[1]}）`)
  const x = records('defect').find((r) => r.fields.no === d[0]); console.log(`  C4 ${d[0]} severity=${x?.fields.severity}`)
  view('dispatch', d[1].slice(0, 10))
}, true)
for (const [t, day] of TMS) add(t, () => { ingest(`割り当て ${day}`, 'tms', 'assign', data(file.tms(day)), `TMS の ${file.tms(day)}（${t}）`); view('dispatch', day) }, true)
for (let d = new Date('2026-12-02T00:00:00Z'); d <= new Date('2027-01-10T00:00:00Z'); d = new Date(+d + 864e5)) {
  const t = d.toISOString().slice(0, 10) + ' 00:00'
  add(t, () => notify(t), true)
}
// 取り込みや記録のたびに計算し直す：記録のある時刻の終わりにも知らせを出す
for (const t of Object.keys(EVENTS)) if (!t.endsWith('00:00') && t > '2026-12-01 04:00') add(t, () => notify(t))

function cofTest(fleet, day, result, reason) {
  const id = put(`CoF ${fleet} ${day} ${result}`, 'cof', day, { fleet, test_date: day, result, ...(reason ? { reason } : {}) }, `Pieter が ${fleet} の CoF の検査を記録（Clay が代わりに記録）`)
  if (id) tryConfirm('   Clay が CoF を確定しようとする（Fleet Controller の段階）', id, 'Clay が確定しようとする')
}
function withVersion2(def) {
  if (def.norms.some((n) => n.key === 'labour_rate' && n.version === 2)) return def
  return { ...def, norms: def.norms.flatMap((n) => (n.key === 'labour_rate' ? [{ ...n, valid_to: '2026-12-14' }, { key: n.key, label: n.label, value: { amount: '520.00', currency: 'ZAR' }, valid_from: '2026-12-15', version: 2 }] : [n])) }
}
function republish(def) {
  writeFileSync(join(HERE, 'function.json'), JSON.stringify({ contract: 'sustainment/v0', ...def }, null, 2) + '\n')
  show('  draft', sim('set-sustainment-function-status', FN(), '--status', 'draft'), 200)
  show('  update', sim('update-sustainment-function', FN(), '--json', JSON.stringify({ definition: def })), 200)
  show('  publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 200)
}
function rateOn(day) {
  const g = sim('get-sustainment-function', FN())
  const def = g.body.data.function?.definition ?? g.body.data.definition
  const vs = def.norms.filter((n) => n.key === 'labour_rate')
  const on = vs.find((n) => (!n.valid_from || n.valid_from <= day) && (!n.valid_to || day <= n.valid_to))
  console.log(`  C7 labour_rate の版: ${vs.map((n) => `v${n.version} ${n.value.amount} ${n.valid_from}〜${n.valid_to ?? ''}`).join(' / ')} → ${day} に有効 ${on?.value.amount}`)
}
function setupRecords() {
  if (ids.setup) return
  for (const [num, name, role] of [
    ['OM-01', '【架空】Nomvula Dlamini-Pretorius', 'Operations Manager'], ['FC-01', '【架空】Pieter van der Merwe-Khumalo', 'Fleet Controller'],
    ['WF-01', '【架空】Sipho Mthembu-Botha', 'Workshop Foreman'], ['DS-01', '【架空】Lerato Mokoena-Fourie', 'Dispatcher'], ['FN-01', '【架空】Ayesha Patel-Naidoo', '経理'],
    ['DR-07', '【架空】Thabo Nkosi-Jacobs', '運転手'], ['DR-12', '【架空】Zanele Sithole-Adams', '運転手'],
  ]) put(`人 ${num}`, 'person', '2026-12-01', { num, name, role }, '人')
  ids.setup = true
  save()
}

const STEPS = {
  setup() {
    if (!ids.sustainmentId) {
      const r = sim('create-sustainment', '--space-id', LOOP.simSpaceId, '--name', '【架空】Highveld Route Logistics Fleet', '--description', '【架空】南アフリカの配送会社。車両の点検の予定、整備の記録と費用、点検切れの車の配車の停止（vessel S014）')
      show('create-sustainment', r)
      if (!r.ok) return
      ids.sustainmentId = r.body.data.id ?? r.body.data.sustainment?.id
      save()
    }
    if (!ids.functionId) {
      const r = sim('create-sustainment-function', ids.sustainmentId, '--json', JSON.stringify({ name: '【架空】車両の状態・配車の検査・整備の費用', differences: 'CoF と Licence disc の期限、距離か月の整備、Critical の不具合での運行停止、配車の検査、版つきの工賃', ...definition() }))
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
  // 流している途中に定義書を直して公開し直す（台帳はそのまま。define.mjs を先に流す。版 2 があれば残す）
  amend() { const live = sim('get-sustainment-function', FN()).body.data; const had = (live.function?.definition ?? live.definition).norms.some((n) => n.key === 'labour_rate' && n.version === 2); republish(had ? withVersion2(definition()) : definition()) },
  publish() { show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 3000) },
  readback() {
    const g = sim('get-sustainment-function', FN())
    const def = g.body.data.function?.definition ?? g.body.data.definition
    for (const n of def.norms.filter((x) => x.value !== undefined)) console.log(' ', n.key, 'v' + n.version, JSON.stringify(n.value), n.valid_from ?? '', n.valid_to ?? '', n.proposal ?? '')
    if (g.body.data.normProposals) console.log('  proposals', JSON.stringify(g.body.data.normProposals).slice(0, 1500))
  },
  run(from, to) { for (const t of Object.keys(EVENTS).sort()) if (t >= from && t <= (to ?? from)) { console.log(`\n### ${t}`); EVENTS[t]() } },
  at(t) { console.log(`\n### ${t}`); EVENTS[t]() },
  view(key, day, csv) { view(key, day, csv === 'csv') },
  list(type, all) { for (const x of records(type, all === 'all')) console.log(x.id, x.stage, JSON.stringify(Object.fromEntries(Object.entries(x.fields).map(([k, v]) => [k, flat(v)])))) },
  history(id) { show('history', sim('get-sustainment-record-history', id), 8000) },
  subject(key, value) { show('subject', sim('get-sustainment-subject-history', FN(), '--subject', key, '--value', value), 8000) },
}
const [step, ...rest] = process.argv.slice(2)
if (!STEPS[step]) { console.log('steps:', Object.keys(STEPS).join(' ')); process.exit(1) }
STEPS[step](...rest)
