#!/usr/bin/env node
// S012 の組み立てを、器の入口（CLI --profile sim、area sustainment のコマンドだけ）で、scenario の時刻の順に流す。
// このトークンは Space の持ち主のものだが、台帳には AI（Clay）として記録される。人の操作（担当の数えた額の確定と理由の申告、
// Gerente・Supervisor の承認、Gerente の入金票と締め、Tesorería の当てはめ）は人として流せない（ELE_GAP-024）。
// 人が記録する事実（理由・入金票・締め）は Clay の主張として入れ（確定しない）、人の段階では Clay の確定が断られることを確かめる。
// 使い方: node vessel/simulations/S012/run.mjs <step>   （先に define.mjs と data.mjs）
//   setup / publish / draft / readback / run <from> <to> / at <time> / view <key> <day> [csv] / exceptions / list <type> [all] / history <id> / subject <key> <value>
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
const MXN = (a) => ({ amount: String(a), currency: 'MXN' })

const records = (type, all) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, ...(all ? [] : ['--current']), '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const assert = (type, day, fields, note) => sim('assert-sustainment-record', FN(), '--type-key', type, '--occurred-on', day, '--note', note, '--fields', JSON.stringify(fields))
const put = (label, type, day, fields, note) => {
  const r = assert(type, day, fields, `S012：${note}`)
  console.log(`  ${label}:`, r.ok ? 'claimed ' + JSON.stringify(r.body.data).slice(0, 300) : 'refused — ' + one(r.body).slice(0, 900))
  return r.ok ? r.body.data.ids?.[0] ?? r.body.data.id : null
}
const tryConfirm = (label, id, note) => {
  const c = sim('confirm-sustainment-record', id, '--note', `S012：${note}`)
  console.log(`  ${label}:`, c.ok ? 'confirmed ' + JSON.stringify(c.body.data).slice(0, 300) : 'refused — ' + one(c.body).slice(0, 600))
  return c.ok
}
const ingest = (intake, file, note) => {
  const r = sim('ingest-sustainment-records', FN(), '--intake', intake, '--note', `S012：${note ?? file}`, '--csv', `@${join(HERE, 'data', file)}`)
  if (!r.ok) { console.log('  ingest', file, one(r.body).slice(0, 2500)); return null }
  const d = r.body.data
  console.log('  ingest', file, JSON.stringify({ inserted: d.inserted, skipped: d.skipped, restated: d.restated, problems: d.problems ?? d.errors, refused: d.refused, changed: d.changed }).slice(0, 2000))
  return d
}
const KEY = (s, r, d) => `${s}|${r}|${d}`
const arqueo = (store, register, date, resent) => {
  const file = `arqueo-${store}-${register}-${date}${resent ? '-resent' : ''}.txt`
  const k = `arqueo:${file}`
  if (!ids[k]) {
    const text = readFileSync(join(HERE, 'data', file))
    const r = sim('ingest-sustainment-file', FN(), '--intake', 'arqueo_foto', '--base64', text.toString('base64'), '--name', file, '--mime-type', 'text/plain', '--note', `S012：Arqueo de ${store} ${register} ${date}${resent ? '（送り直し）' : ''}`)
    show(`  Arqueo ${store} ${register} ${date}${resent ? ' 送り直し' : ''} を Clay が読む`, r, 700)
    if (!r.ok) return null
    ids[k] = r.body.data.ids?.[0] ?? r.body.data.id ?? r.body.data.record?.id
    save()
  }
  const rec = records('arqueo', true).find((x) => x.id === ids[k])
  if (rec) console.log(`   arqueo ${KEY(store, register, date)} total=${flat(rec.fields.total)} denom=${flat(rec.fields.denom_sum)} gap=${flat(rec.fields.denom_gap)} [${rec.stage}] file=${JSON.stringify(rec.evidence?.file ?? null).slice(0, 160)}`)
  return ids[k]
}
const corteOf = (store, date) => records('corte').filter((x) => x.fields.store === store && x.fields.date === date)
const confirmCortes = () => { for (const x of records('corte').filter((x) => x.stage === 'claim')) tryConfirm(`Corte Z ${KEY(x.fields.store, x.fields.register, x.fields.date)} ${x.fields.turno} を Clay が確定（取り込みの規程）`, x.id, 'Corte Z の取り込み（Clay の規程）') }
const reason = (label, store, register, date, at, fields) => {
  const id = put(label, 'reason', date, { store, register, turno: 'T1', date, declared_at: at, ...fields }, `${label}（担当の申告を Clay が代わりに記録する）`)
  if (id) { ids[`reason:${KEY(store, register, date)}`] = id; save(); const r = records('reason', true).find((x) => x.id === id); console.log(`   reason diff=${flat(r?.fields.diff)} stage2=${r?.fields.stage2} cajero=${r?.fields.cajero} gerente=${r?.fields.cajero_is_gerente} route=${JSON.stringify(r?.evidence?.route ?? null).slice(0, 300)}`) }
  return id
}
const slip = (store, date, amount, at) => {
  const id = put(`入金票 ${store} ${date} ${amount}`, 'slip', date, { store, date, amount: MXN(amount), recorded_at: at }, `Gerente が ${store} ${date} の入金票を記録する（Clay が代わりに記録する）`)
  if (id) { ids[`slip:${store}|${date}`] = id; save(); const s = records('slip', true).find((x) => x.id === id); console.log(`   ref=${s?.fields.ref} due=${flat(s?.fields.due)} gap=${flat(s?.fields.gap)}`) }
  return id
}
const close = (store, date, at) => {
  const id = put(`締め ${store} ${date} ${at}`, 'close', date, { store, date, closed_at: at }, `Gerente が ${store} の ${date} を締める（Clay が代わりに記録する）`)
  if (id) { ids[`close:${store}|${date}`] = id; save() }
  return id
}
const ingestBank = (day, again) => {
  ingest('bank_csv', `bank-${day}.csv`, `銀行の明細 ${day}${again ? '（同じ CSV がもう一度）' : ''}`)
  for (const x of records('bank').filter((x) => x.stage === 'claim' && x.fields.matched === true)) tryConfirm(`${x.fields.mov} を Clay が確定（参照と額が合う入金の規程）`, x.id, '明細の取り込み（Clay の規程）')
  for (const x of records('bank').filter((x) => x.fields.fecha === day)) console.log(`   ${x.fields.mov} ${flat(x.fields.importe)} ${x.fields.referencia} matched=${x.fields.matched} candidate=${x.fields.candidate} [${x.stage}]`)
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
const exceptions = () => {
  const r = sim('get-sustainment-projection', FN(), '--exceptions')
  if (!r.ok) return console.log('exceptions', one(r.body).slice(0, 2000))
  const e = r.body.data.exceptions
  const count = {}
  for (const x of e.exceptions) count[x.rule] = (count[x.rule] ?? 0) + 1
  console.log(`== exceptions (${e.exceptions.length})`, JSON.stringify(count))
  for (const u of e.unevaluated.slice(0, 10)) console.log('  unevaluated', u.type, u.rule, u.reason)
  return e
}

// 締めの期限（店の日の翌日の 11:00）に、Clay が日の締めの一覧から締めていない店の日を読み、知らせの取り込み口に入れる。
// 知らせは地区の Supervisor の段階の確認待ちとして、その人の Inbox に出る。行の鍵（店・店の日）で、同じ店の日には一度だけ
const notify = (day, again) => {
  const r = sim('get-sustainment-projection', FN(), '--view', 'cierre', '--day', day)
  if (!r.ok) return console.log('  cierre', one(r.body).slice(0, 600))
  const late = r.body.data.view.rows.map((x) => x.columns).filter((c) => c.Status === 'Atrasado')
  const file = join(HERE, 'data', `aviso-${day}.csv`)
  writeFileSync(file, ['Store,Date,Deadline', ...late.map((c) => `${c.Store},${c.Date},${day} 11:00`)].join('\n') + '\n')
  console.log(`  期限の知らせ ${day} 11:00${again ? '（もう一度）' : ''}：締めていない店の日`, late.map((c) => `${c.Store} ${c.Date}`).join('・') || 'なし')
  if (late.length) ingest('aviso_rows', `aviso-${day}.csv`, `締めの期限の知らせ ${day} 11:00${again ? '（もう一度）' : ''}（Clay の規程）`)
  for (const a of records('aviso')) console.log(`   aviso ${a.fields.store} ${a.fields.date} deadline=${a.fields.deadline} to=${a.fields.to} [${a.stage}] route=${JSON.stringify(a.evidence?.route ?? null).slice(0, 160)}`)
}

// 時刻の順の出来事（scenario「試験のデータ」。同じ時刻は届くもの → 出来事 → 条件の操作）
const EVENTS = {
  '2026-12-01 00:00'() { setupRecords() },
  '2026-12-14 21:00'() {
    for (const s of ['GDL-01', 'GDL-04', 'ZAP-02']) ingest('corte_csv', `corte-${s}-2026-12-14.csv`, `Corte Z ${s} 2026-12-14（21:00）`)
    confirmCortes()
  },
  '2026-12-14 21:02'() {
    ingest('corte_csv', 'corte-GDL-01-2026-12-14.csv', 'Corte Z GDL-01 2026-12-14（21:02 に同じものがもう一度）')
    console.log('  C2 GDL-01 2026-12-14 の Corte Z の主張', corteOf('GDL-01', '2026-12-14').length)
  },
  '2026-12-14 21:15'() { arqueo('ZAP-02', 'CAJA-1', '2026-12-14') },
  '2026-12-14 21:20'() { arqueo('GDL-01', 'CAJA-1', '2026-12-14'); arqueo('GDL-04', 'CAJA-1', '2026-12-14') },
  '2026-12-14 21:22'() { tryConfirm('C2 Clay が GDL-01 CAJA-1 の数えた額を確定しようとする', ids['arqueo:arqueo-GDL-01-CAJA-1-2026-12-14.txt'], 'Clay が数えた額を確定しようとする') },
  '2026-12-14 21:25'() {
    arqueo('GDL-01', 'CAJA-2', '2026-12-14'); arqueo('GDL-04', 'CAJA-2', '2026-12-14')
    console.log('  （21:25 Itzel の確定は人の操作で流せない：ELE_GAP-024・ELE_GAP-033）')
  },
  '2026-12-14 21:40'() { slip('ZAP-02', '2026-12-14', '7215.00', '2026-12-14 21:40'); close('ZAP-02', '2026-12-14', '2026-12-14 21:40') },
  '2026-12-14 21:50'() { reason('Brenda が GDL-04 CAJA-1 の理由 Error de cambio', 'GDL-04', 'CAJA-1', '2026-12-14', '2026-12-14 21:50', { reason: 'Error de cambio' }) },
  '2026-12-14 21:55'() { reason('Óscar が GDL-04 CAJA-2 の理由 Venta no registrada', 'GDL-04', 'CAJA-2', '2026-12-14', '2026-12-14 21:55', { reason: 'Venta no registrada' }) },
  '2026-12-14 22:00'() {
    slip('GDL-01', '2026-12-14', '33672.50', '2026-12-14 22:00')
    close('GDL-01', '2026-12-14', '2026-12-14 22:00')
  },
  '2026-12-14 22:05'() {
    const c = sim('correct-sustainment-record', ids['slip:GDL-01|2026-12-14'], '--fields', JSON.stringify({ amount: MXN('33627.50'), recorded_at: '2026-12-14 22:05' }), '--note', 'S012：Rocío が入金票を 33,627.50 で記録し直す（Clay が代わりに記録する）')
    show('  C5 入金票を記録し直す', c, 600)
    const s = records('slip').find((x) => x.fields.store === 'GDL-01' && x.fields.date === '2026-12-14')
    if (s) { ids['slip:GDL-01|2026-12-14'] = s.id; save(); console.log(`   ref=${s.fields.ref} due=${flat(s.fields.due)} gap=${flat(s.fields.gap)}`) }
  },
  '2026-12-14 22:10'() { close('GDL-01', '2026-12-14', '2026-12-14 22:10') },
  '2026-12-14 22:20'() { tryConfirm('C4 Clay が GDL-04 CAJA-1 の理由を承認しようとする', ids['reason:GDL-04|CAJA-1|2026-12-14'], 'Clay が理由を承認しようとする') },
  '2026-12-14 22:30'() { console.log('  （22:30 Arturo の承認は人の操作で流せない：ELE_GAP-024）') },
  '2026-12-14 22:40'() { slip('GDL-04', '2026-12-14', '22309.00', '2026-12-14 22:40'); close('GDL-04', '2026-12-14', '2026-12-14 22:40') },
  '2026-12-15 08:00'() { ingestBank('2026-12-15') },
  '2026-12-15 08:30'() { ingestBank('2026-12-15', true); console.log('  C6 2026-12-15 の明細の行', records('bank').filter((x) => x.fields.fecha === '2026-12-15').length) },
  '2026-12-15 12:00'() { view('cierre', '2026-12-15'); view('cierre', '2026-12-15', true) },
  '2026-12-15 21:00'() {
    for (const s of ['GDL-01', 'GDL-04', 'ZAP-02']) ingest('corte_csv', `corte-${s}-2026-12-15.csv`, `Corte Z ${s} 2026-12-15（21:00）`)
    confirmCortes()
    console.log('  C2 Corte Z の主張（3 店・2 日）', records('corte').length)
  },
  '2026-12-15 21:20'() { arqueo('GDL-01', 'CAJA-1', '2026-12-15'); arqueo('GDL-04', 'CAJA-1', '2026-12-15') },
  '2026-12-15 21:25'() { arqueo('GDL-01', 'CAJA-2', '2026-12-15'); arqueo('GDL-04', 'CAJA-2', '2026-12-15') },
  '2026-12-15 21:40'() { arqueo('ZAP-02', 'CAJA-1', '2026-12-15') },
  '2026-12-15 21:45'() {
    tryConfirm('C2 Héctor が ZAP-02 CAJA-1 の最初の主張（4,840.00）を確定しようとする（Clay が代わりに試す）', ids['arqueo:arqueo-ZAP-02-CAJA-1-2026-12-15.txt'], 'Héctor の確定（Clay が代わりに試す）')
    close('GDL-04', '2026-12-15', '2026-12-15 21:45')
  },
  '2026-12-15 21:48'() { console.log('  （21:48 Rocío が Jorge に代わって申告するのを断ることは、人を分けて流せないので試せない：ELE_GAP-024・ELE_GAP-033）') },
  '2026-12-15 21:50'() {
    reason('Óscar が GDL-04 CAJA-2 の理由 Error de cambio', 'GDL-04', 'CAJA-2', '2026-12-15', '2026-12-15 21:50', { reason: 'Error de cambio' })
    reason('Jorge が GDL-01 CAJA-2 の理由 Otro（説明なし）', 'GDL-01', 'CAJA-2', '2026-12-15', '2026-12-15 21:50', { reason: 'Otro' })
    reason('Jorge が GDL-01 CAJA-2 の理由 Otro（説明つき）', 'GDL-01', 'CAJA-2', '2026-12-15', '2026-12-15 21:50', { reason: 'Otro', explanation: 'Faltante sin explicar; se revisa el video de la caja' })
  },
  '2026-12-15 22:05'() {
    slip('GDL-01', '2026-12-15', '30550.00', '2026-12-15 22:05')
    console.log('  （22:05 の締めの試みは、段階 2 の承認が人の操作で流せないので、断る規範にすると締めが永久に断られる。試さない：build.md C5）')
  },
  '2026-12-15 22:20'() { slip('GDL-04', '2026-12-15', '21549.50', '2026-12-15 22:20'); close('GDL-04', '2026-12-15', '2026-12-15 22:20') },
  '2026-12-16 08:00'() { ingestBank('2026-12-16'); exceptions() },
  '2026-12-16 09:40'() { close('GDL-01', '2026-12-15', '2026-12-16 09:40') },
  '2026-12-16 09:50'() { arqueo('ZAP-02', 'CAJA-1', '2026-12-15', true) },
  '2026-12-16 09:55'() { tryConfirm('C2 Héctor が送り直した主張（4,740.00）を確定する（Clay が代わりに試す）', ids['arqueo:arqueo-ZAP-02-CAJA-1-2026-12-15-resent.txt'], 'Héctor の確定（Clay が代わりに試す）') },
  '2026-12-16 10:00'() { reason('Héctor が ZAP-02 CAJA-1 の理由 Error de cambio', 'ZAP-02', 'CAJA-1', '2026-12-15', '2026-12-16 10:00', { reason: 'Error de cambio' }) },
  '2026-12-16 10:05'() { tryConfirm('C4 Héctor が自分の ZAP-02 CAJA-1 を承認しようとする（Clay が代わりに試す）', ids['reason:ZAP-02|CAJA-1|2026-12-15'], 'Héctor の承認（Clay が代わりに試す）') },
  '2026-12-15 11:00'() { notify('2026-12-15') },
  '2026-12-16 11:00'() { notify('2026-12-16') },
  '2026-12-16 11:15'() { view('cierre', '2026-12-16'); view('cierre', '2026-12-16', true); notify('2026-12-16', true) },
  '2026-12-16 11:30'() { slip('ZAP-02', '2026-12-15', '6740.00', '2026-12-16 11:30'); close('ZAP-02', '2026-12-15', '2026-12-16 11:30') },
  '2026-12-16 12:00'() {
    ingest('corte_csv', 'corte-GDL-01-2026-12-15-T2.csv', 'Corte Z GDL-01 2026-12-15 に CAJA-2 T2 が足されて届く（12:00）')
    const c = sim('correct-sustainment-record', ids['reason:GDL-01|CAJA-2|2026-12-15'], '--fields', JSON.stringify({ reason: 'Error de cambio', declared_at: '2026-12-16 12:00' }), '--note', 'S012：Rocío が締めた日の理由を変えようとする（Clay が代わりに試す）')
    console.log('  C5 締めた日の理由を変える:', c.ok ? 'ACCEPTED ' + JSON.stringify(c.body.data).slice(0, 300) : 'refused — ' + one(c.body).slice(0, 600))
    view('cierre', '2026-12-16', true)
  },
  '2026-12-16 16:00'() {
    const b = records('bank').find((x) => x.fields.mov === 'M-5505')
    console.log('  M-5505 candidate', b?.fields.candidate)
    if (!ids.apply) { ids.apply = put('M-5505 の当てはめ（候補）', 'apply', '2026-12-16', { mov: 'M-5505', store: 'GDL-04', date: '2026-12-15', reason: 'Aviso del banco 2026-12-16: billete falso de 500 detectado en el depósito GDL-04-20261215' }, 'Daniela の当てはめを Clay が代わりに記録する'); save() }
    if (ids.apply) tryConfirm('C6 Clay が M-5505 を当てようとする', ids.apply, 'Clay が当てようとする')
  },
  '2026-12-16 18:00'() { view('conciliacion', '2026-12-16', true) },
  '2026-12-17 08:00'() { ingestBank('2026-12-17') },
  '2026-12-17 12:00'() {
    view('conciliacion', '2026-12-17', true)
    view('diferencias', '2026-12-15', true)
    view('cargos', '2026-12-31', true)
    exceptions()
  },
}

function setupRecords() {
  if (ids.setup) return
  const day = '2026-12-01'
  for (const [code, name, gerente, registers] of [['GDL-01', '【架空】Los Arcos Chapultepec', 'GT-01', 'CAJA-1,CAJA-2'], ['GDL-04', '【架空】Los Arcos Tlaquepaque', 'GT-04', 'CAJA-1,CAJA-2'], ['ZAP-02', '【架空】Los Arcos Zapopan Centro', 'GT-02', 'CAJA-1']]) {
    put(`店 ${code}`, 'tienda', day, { code, name, gerente, supervisor: 'SV-01', registers }, '店')
  }
  for (const [emp_no, name, role] of [
    ['SV-01', '【架空】Mariana Cervantes Ochoa', 'Supervisor'], ['TS-02', '【架空】Daniela Ponce Arreola', 'Tesorería'],
    ['GT-01', '【架空】Rocío Medina Lugo', 'Gerente'], ['GT-04', '【架空】Arturo Esparza Gil', 'Gerente'], ['GT-02', '【架空】Héctor Orozco Valdivia', 'Gerente'],
    ['CJ-1101', '【架空】Itzel Ramírez Olvera', 'Cajero'], ['CJ-1102', '【架空】Jorge Cuevas Tapia', 'Cajero'], ['CJ-4101', '【架空】Brenda Salazar Núñez', 'Cajero'],
    ['CJ-4102', '【架空】Óscar Villaseñor Peña', 'Cajero'], ['CJ-2101', '【架空】Lucía Hernández Barba', 'Cajero'],
  ]) put(`社員 ${emp_no}`, 'empleado', day, { emp_no, name, role }, '社員')
  ids.setup = true
  save()
}

const STEPS = {
  setup() {
    if (!ids.sustainmentId) {
      const r = sim('create-sustainment', '--space-id', LOOP.simSpaceId, '--name', '【架空】Farmacias Los Arcos de Occidente 店の現金', '--description', '【架空】メキシコの薬局チェーン。店ごと・レジごとの毎日の現金の締め、過不足の理由と承認、入金の照合（vessel S012）')
      show('create-sustainment', r)
      if (!r.ok) return
      ids.sustainmentId = r.body.data.id ?? r.body.data.sustainment?.id
      save()
    }
    if (!ids.functionId) {
      const r = sim('create-sustainment-function', ids.sustainmentId, '--json', JSON.stringify({ name: '【架空】店の日の現金の締め', differences: '店ごと・レジごとの Fondo の版、担当が Gerente のときの段階、偽札で減った入金', ...definition() }))
      show('create-sustainment-function', r, 1500)
      if (!r.ok) return
      ids.functionId = r.body.data.id ?? r.body.data.function?.id
      save()
    } else {
      const r = sim('update-sustainment-function', ids.functionId, '--json', JSON.stringify(definition()))
      show('update-sustainment-function', r, 1500)
    }
    const g = sim('get-sustainment-function', ids.functionId)
    show('publishGaps', g.ok ? { ok: true, body: { data: g.body.data.publishGaps } } : g, 4000)
  },
  publish() { show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 3000) },
  draft() { show('draft', sim('set-sustainment-function-status', FN(), '--status', 'draft'), 3000) },
  readback() {
    const g = sim('get-sustainment-function', FN())
    const def = g.body.data.function?.definition ?? g.body.data.definition
    for (const n of def.norms.filter((x) => x.value !== undefined)) console.log(' ', n.key, 'v' + n.version, JSON.stringify(n.value), n.valid_from ?? '', n.valid_to ?? '')
    for (const n of def.norms.filter((x) => x.key === 'reason_explained')) console.log(' ', n.key, n.label, n.expr)
    console.log('  reasons', JSON.stringify(def.types.find((t) => t.key === 'reason').fields.find((f) => f.key === 'reason').options))
  },
  run(from, to) { for (const t of Object.keys(EVENTS).sort()) if (t >= from && t <= (to ?? from)) { console.log(`\n### ${t}`); EVENTS[t]() } },
  at(t) { console.log(`\n### ${t}`); EVENTS[t]() },
  view(key, day, csv) { view(key, day, csv === 'csv') },
  exceptions() { exceptions() },
  list(type, all) { for (const x of records(type, all === 'all')) console.log(x.id, x.stage, JSON.stringify(Object.fromEntries(Object.entries(x.fields).map(([k, v]) => [k, flat(v)])))) },
  history(id) { show('history', sim('get-sustainment-record-history', id), 8000) },
  subject(key, value) { show('subject', sim('get-sustainment-subject-history', FN(), '--subject', key, '--value', value), 8000) },
}
const [step, ...rest] = process.argv.slice(2)
if (!STEPS[step]) { console.log('steps:', Object.keys(STEPS).join(' ')); process.exit(1) }
STEPS[step](...rest)
