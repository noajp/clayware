#!/usr/bin/env node
// S011 の組み立てを、器の入口（CLI --profile sim、area sustainment のコマンドだけ）で、scenario の日付の順に流す。
// このトークンは Space の持ち主のものだが、台帳には AI（Clay）として記録される。人の操作（Planner の稼働と訂正の確定、
// Finance Manager・Director の承認と送付、Payroll の締め・当てはめ・期首の積み立て）は人として流せない（ELE_GAP-024）。
// 人が記録する事実（送付・締め・期首の積み立て）は Clay の主張として入れ（確定しない）、人の段階では Clay の確定が断られることを確かめる。
// 使い方: node vessel/simulations/S011/run.mjs <step>   （先に define.mjs と data.mjs）
//   setup / readback / run <from> <to> / day <d> / view <key> <day> [csv] / exceptions / list <type> [all] / history <id> / subject <key> <value>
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
const EUR = (a) => ({ amount: String(a), currency: 'EUR' })

const records = (type, all) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, ...(all ? [] : ['--current']), '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const assert = (type, day, fields, note) => sim('assert-sustainment-record', FN(), '--type-key', type, '--occurred-on', day, '--note', note, '--fields', JSON.stringify(fields))
const put = (label, type, day, fields, note) => {
  const r = assert(type, day, fields, `S011：${note}`)
  show(`  ${label}`, r, 400)
  return r.ok ? r.body.data.ids?.[0] : null
}
const tryConfirm = (label, id, note) => {
  const c = sim('confirm-sustainment-record', id, '--note', note)
  console.log(`  ${label}:`, c.ok ? 'confirmed ' + JSON.stringify(c.body.data).slice(0, 300) : 'refused — ' + one(c.body).slice(0, 500))
  return c.ok
}
const ingest = (intake, file, note) => {
  const r = sim('ingest-sustainment-records', FN(), '--intake', intake, '--note', note ?? `S011：${file}`, '--csv', `@${join(HERE, 'data', file)}`)
  if (!r.ok) { console.log('  ingest', file, one(r.body).slice(0, 2500)); return null }
  const d = r.body.data
  console.log('  ingest', file, JSON.stringify({ inserted: d.inserted, skipped: d.skipped, restated: d.restated, problems: d.problems ?? d.errors, refused: d.refused, changed: d.changed }).slice(0, 1500))
  return d
}
const ingestBank = (day) => {
  const d = ingest('bank_csv', `bank-${day}.csv`)
  for (const x of records('receipt').filter((x) => x.stage === 'claim')) tryConfirm(`${x.fields.txn} を Clay が確定（明細の取り込みの規程）`, x.id, 'S011：明細の取り込み（Clay の規程）')
  for (const x of records('receipt').filter((x) => x.fields.date === day)) console.log(`   ${x.fields.txn} ${x.fields.account} ${flat(x.fields.amount)} matched=${x.fields.matched} candidate=${x.fields.candidate} [${x.stage}]`)
  return d
}
const byField = (type, key, value) => records(type).find((x) => x.fields[key] === value)

const view = (key, day, csv, filter) => {
  const r = sim('get-sustainment-projection', FN(), '--view', key, '--day', day, ...(csv ? ['--format', 'csv'] : []))
  if (!r.ok) { console.log(key, day, one(r.body).slice(0, 2500)); return null }
  if (csv) { console.log(`== ${key} ${day} csv\n${r.body.data.csv}`); return r.body.data.csv }
  const v = r.body.data.view
  console.log(`== ${key} ${day}`)
  for (const row of (v.rows ?? []).filter((x) => !filter || filter(x.columns))) console.log(' ', Object.entries(row.columns).map(([k, x]) => `${k}=${Array.isArray(x) ? JSON.stringify(x) : flat(x)}`).join(' '), row.unevaluated ? 'UNEVALUATED ' + JSON.stringify(row.unevaluated).slice(0, 800) : '')
  if (v.unevaluated?.length) console.log('  view unevaluated', JSON.stringify(v.unevaluated).slice(0, 1500))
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

// 稼働：Koelvers は CSV の取り込み口、Hazelaar は用紙の PDF（ファイルの取り込み口）を Clay が読み、その 1 日ずつを主張にする
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
const hazelaar = (week) => {
  const key = `sheet_${week}`
  if (!ids[key]) {
    const text = readFileSync(join(HERE, 'data', `hazelaar-${week}.txt`))
    const r = sim('ingest-sustainment-file', FN(), '--intake', 'hazelaar_pdf', '--base64', text.toString('base64'), '--name', `hazelaar-${week}.txt`, '--mime-type', 'text/plain', '--note', `S011：Hazelaar の 2026-${week} の稼働の用紙（署名つき）`)
    show(`  Hazelaar ${week} の用紙を読む`, r, 1500)
    if (!r.ok) return
    ids[key] = r.body.data.ids?.[0] ?? r.body.data.id ?? r.body.data.record?.id
    save()
  }
  const sheet = records('timesheet', true).find((x) => x.id === ids[key])
  console.log('  sheet', JSON.stringify(sheet?.fields), sheet?.evidence?.file ? 'file ' + JSON.stringify(sheet.evidence.file).slice(0, 200) : '')
  if (!sheet) return
  const have = records('hours').filter((x) => x.fields.sheet === sheet.id).map((x) => x.fields.date)
  DAYS.forEach((d, i) => {
    const h = sheet.fields[d]
    const date = addDays(sheet.fields.monday, i)
    if (h == null || h === '' || Number(h) === 0 || have.includes(date)) return
    put(`hours ${sheet.fields.pl} ${date} ${h}`, 'hours', date, { pl: sheet.fields.pl, date, hours: Number(h), sheet: sheet.id }, `Clay が Hazelaar の用紙から ${date} の稼働を主張する`)
  })
}
const hoursOf = (pl, from, to) => records('hours').filter((x) => x.fields.pl === pl && x.fields.date >= from && x.fields.date <= to)
const confirmWeek = (pls, monday, who = 'Planner') => {
  const out = { confirmed: 0, refused: 0 }
  for (const pl of pls) for (const h of hoursOf(pl, monday, addDays(monday, 6))) if (h.stage === 'claim') {
    const c = sim('confirm-sustainment-record', h.id, '--note', `S011：${who}の確定（Clay が代わりに試す）`)
    out[c.ok ? 'confirmed' : 'refused']++
    if (!c.ok && !out.reason) out.reason = one(c.body).slice(0, 160)
  }
  console.log(`  ${pls.join('・')} の ${monday} の週の稼働の確定（${who}、Clay が代わりに試す）`, JSON.stringify(out))
}

// 請求：Clay が下書きし、番号を下書きした順に付ける。規範（inv_number）は形と重なりを確かめる
const draftInvoice = (kind, client, week, monday, day) => {
  const have = records('inv').find((x) => x.fields.kind === kind && x.fields.client === client && x.fields.monday === monday && (kind === 'Invoice' || x.fields.drafted_on === day))
  if (have) return invRow(have.fields.inv_no)
  // 番号は下書きした順（連番の始まりは会社の側の値：F26-0101・C26-0001）
  const n = (kind === 'Invoice' ? 101 : 1) + records('inv').filter((x) => x.fields.kind === kind).length
  const inv_no = `${kind === 'Invoice' ? 'F26-' : 'C26-'}${String(n).padStart(4, '0')}`
  const id = put(`${kind} ${inv_no} ${client} ${week}`, 'inv', day, { inv_no, kind, client, week, monday, drafted_on: day }, `Clay が ${client} の ${week} の${kind === 'Invoice' ? '請求' : 'クレジットノート'} ${inv_no} を下書きする`)
  const rec = id && records('inv', true).find((x) => x.id === id)
  if (rec) { ids.inv = { ...(ids.inv ?? {}), [rec.fields.inv_no]: id }; save(); invRow(rec.fields.inv_no) }
  return rec
}
const invRow = (no) => {
  const c = byField('inv', 'inv_no', no)
  if (!c) return console.log('  no invoice', no)
  const f = c.fields
  console.log(`  ${no} [${c.stage}] ${f.kind} ${f.client} ${f.week} excl=${flat(f.excl)} vat=${flat(f.vat)} total=${flat(f.total)} g=${flat(f.g_part)} regular=${flat(f.regular_part)}`)
  if (c.evidence?.norms) console.log('    norms', JSON.stringify({ broken: c.evidence.norms.broken, unevaluated: c.evidence.norms.unevaluated }).slice(0, 600))
  if (c.evidence?.route) console.log('    route', JSON.stringify(c.evidence.route).slice(0, 400))
  return c
}
const approve = (no, who) => {
  const c = byField('inv', 'inv_no', no)
  if (c) tryConfirm(`${no} の承認（${who}、Clay が代わりに試す）`, c.id, `S011：${who}の承認（Clay が代わりに試す）`)
}
const send = (no, day) => {
  if (byField('send', 'inv_no', no)) return
  put(`send ${no}`, 'send', day, { inv_no: no, sent_on: day }, `Finance Manager が ${no} を送付する（Clay が代わりに記録する）`)
  const s = byField('send', 'inv_no', no)
  console.log(`  ${no} sent=${s?.fields.sent_on} due=${s?.fields.due_on}`, JSON.stringify(s?.evidence?.norms?.broken ?? null))
}

// 給与：Clay が週の行を下書きし、Payroll が締める（締めは人なので、Clay の主張として記録し、台帳の締めは Clay として試す）
const STAFF = ['E-2041', 'E-2042', 'E-2057']
const WEEK = { '2026-11-30': '2026-W49', '2026-12-07': '2026-W50', '2026-12-14': '2026-W51' }
const draftPay = (emp, monday, kind, refMonday, day) => {
  const pay_no = `${WEEK[monday]}/${emp}/${kind}${kind === 'Correction' ? '/' + WEEK[refMonday] : ''}`
  if (byField('pay', 'pay_no', pay_no)) return
  put(`pay ${pay_no}`, 'pay', day, { pay_no, emp, week: WEEK[monday], monday, kind, ref_week: WEEK[refMonday], ref_monday: refMonday, drafted_on: day }, `Clay が ${pay_no} の支払いの行を下書きする`)
  const p = byField('pay', 'pay_no', pay_no)
  if (p) console.log(`   ${pay_no} gross=${flat(p.fields.gross)} reserve=${flat(p.fields.reserve)}`)
}
const closePay = (monday, day) => {
  for (const emp of STAFF) draftPay(emp, monday, 'Regular', monday, day)
  // 締めた前の週の稼働が変わっていれば、訂正の行
  for (const ref of Object.keys(WEEK).filter((m) => m < monday && records('pay_close').some((c) => c.fields.monday === m))) for (const emp of STAFF) {
    const r = assert('pay', day, { pay_no: `${WEEK[monday]}/${emp}/Correction/${WEEK[ref]}`, emp, week: WEEK[monday], monday, kind: 'Correction', ref_week: WEEK[ref], ref_monday: ref, drafted_on: day },`S011：Clay が ${emp} の ${WEEK[ref]} の訂正の行を ${WEEK[monday]} に下書きする`)
    console.log(`  correction ${emp} ${WEEK[ref]} → ${WEEK[monday]}:`, r.ok ? 'drafted ' + JSON.stringify(r.body.data).slice(0, 200) : 'none — ' + one(r.body).slice(0, 300))
  }
  const c = sim('close-sustainment-period', FN(), '--closing', 'pay_week', '--from', monday, '--to', addDays(monday, 6), '--note', `S011：Payroll が ${WEEK[monday]} を締める（Clay が代わりに試す）`)
  console.log(`  台帳の締め ${WEEK[monday]}（Clay が代わりに試す）:`, c.ok ? 'closed ' + JSON.stringify(c.body.data).slice(0, 300) : 'refused — ' + one(c.body).slice(0, 400))
  if (!byField('pay_close', 'monday', monday)) put(`pay_close ${WEEK[monday]}`, 'pay_close', day, { week: WEEK[monday], monday, closed_on: day }, `Payroll が給与の週 ${WEEK[monday]} を締める（Clay が代わりに記録する）`)
  view('payroll', monday, true)
}

const EVENTS = {
  '2026-11-30'() { setupRecords() },
  '2026-12-07'() {
    ingest('koelvers_csv', 'koelvers-W49.csv', 'S011：Koelvers の 2026-W49 の CSV（メール 1 通目）')
    ingest('koelvers_csv', 'koelvers-W49.csv', 'S011：Koelvers の 2026-W49 の CSV（同じファイルが 2 通目）')
    hazelaar('W49')
    console.log('  W49 の稼働の主張', ['PL-101', 'PL-102', 'PL-201'].map((pl) => `${pl}=${hoursOf(pl, '2026-11-30', '2026-12-06').length}`).join(' '))
    // C3：Clay が PL-201 の 2026-12-01 を確定しようとする → Planner だけ
    const h = hoursOf('PL-201', '2026-12-01', '2026-12-01')[0]
    if (h) tryConfirm('C3 Clay が PL-201 2026-12-01 を確定しようとする', h.id, 'S011：Clay が稼働を確定しようとする')
    confirmWeek(['PL-101', 'PL-102'], '2026-11-30')
  },
  '2026-12-08'() {
    draftInvoice('Invoice', 'Koelvers', '2026-W49', '2026-11-30', '2026-12-08')
    draftInvoice('Invoice', 'Hazelaar', '2026-W49', '2026-11-30', '2026-12-08')
    approve('F26-0102', 'Finance Manager'); send('F26-0102', '2026-12-08')
    // C5：Clay と Planner が F26-0101 を承認しようとする、承認前に Finance Manager が送付しようとする
    approve('F26-0101', 'Clay'); approve('F26-0101', 'Planner')
    approve('F26-0101', 'Finance Manager'); send('F26-0101', '2026-12-08')
  },
  '2026-12-09'() { closePay('2026-11-30', '2026-12-09') },
  '2026-12-14'() {
    ingest('koelvers_csv', 'koelvers-W50.csv', 'S011：Koelvers の 2026-W50 の CSV')
    hazelaar('W50')
    confirmWeek(['PL-101', 'PL-102', 'PL-201'], '2026-12-07')
  },
  '2026-12-15'() {
    draftInvoice('Invoice', 'Koelvers', '2026-W50', '2026-12-07', '2026-12-15')
    draftInvoice('Invoice', 'Hazelaar', '2026-W50', '2026-12-07', '2026-12-15')
    for (const no of ['F26-0103', 'F26-0104']) { approve(no, 'Finance Manager'); send(no, '2026-12-15') }
    // 送り直された CSV：同じ鍵で時間が違う行は訂正の主張になる
    ingest('koelvers_csv', 'koelvers-W49-corrected.csv', 'S011：Koelvers が送り直した 2026-W49 の CSV（2026-12-15。Koelvers corrected badge record, e-mail 2026-12-15）')
    const h = hoursOf('PL-102', '2026-12-03', '2026-12-03')[0]
    console.log('  PL-102 2026-12-03 now', h?.fields.hours, h?.stage, h?.id)
    if (h && h.stage === 'claim') tryConfirm('C6 訂正の確定（Planner、Clay が代わりに試す）', h.id, 'S011：Koelvers corrected badge record, e-mail 2026-12-15（Planner の確定を Clay が代わりに試す）')
    draftInvoice('Credit', 'Koelvers', '2026-W49', '2026-11-30', '2026-12-15')
    const cn = records('inv').find((x) => x.fields.kind === 'Credit')
    if (cn) {
      approve(cn.fields.inv_no, 'Finance Manager')
      approve(cn.fields.inv_no, 'Director')
      send(cn.fields.inv_no, '2026-12-15')
    }
  },
  '2026-12-16'() {
    // C6：締めた 2026-W49 に行を足そうとする
    const r = assert('pay', '2026-12-16', { pay_no: '2026-W49/E-2042/Regular/2', emp: 'E-2042', week: '2026-W49', monday: '2026-11-30', kind: 'Regular', ref_week: '2026-W49', ref_monday: '2026-11-30', drafted_on: '2026-12-16' }, 'S011：Payroll が締めた 2026-W49 に行を足そうとする')
    console.log('  C6 締めた W49 に行を足す:', r.ok ? 'ACCEPTED ' + JSON.stringify(r.body.data).slice(0, 300) : 'refused — ' + one(r.body).slice(0, 400))
    closePay('2026-12-07', '2026-12-16')
  },
  '2026-12-18'() { ingestBank('2026-12-18'); ingestBank('2026-12-18') },
  '2026-12-21'() {
    ingest('koelvers_csv', 'koelvers-W51.csv', 'S011：Koelvers の 2026-W51 の CSV')
    hazelaar('W51')
    confirmWeek(['PL-101', 'PL-102'], '2026-12-14')
    console.log('  2026-12-21 の E-2057 の 2026-W51 の支払いの行', records('pay_line').filter((x) => x.fields.emp === 'E-2057' && x.fields.date >= '2026-12-14').length)
    ingestBank('2026-12-21')
  },
  '2026-12-22'() {
    confirmWeek(['PL-201'], '2026-12-14')
    draftInvoice('Invoice', 'Koelvers', '2026-W51', '2026-12-14', '2026-12-22')
    draftInvoice('Invoice', 'Hazelaar', '2026-W51', '2026-12-14', '2026-12-22')
    for (const no of ['F26-0105', 'F26-0106']) { approve(no, 'Finance Manager'); send(no, '2026-12-22') }
  },
  '2026-12-23'() { closePay('2026-12-14', '2026-12-23'); view('reserve', '2026-12-23', true) },
  '2026-12-29'() { ingestBank('2026-12-29') },
  '2026-12-30'() {
    ingestBank('2026-12-30')
    exceptions()
    const t = byField('receipt', 'txn', 'B-0106')
    console.log('  B-0106 candidate', t?.fields.candidate)
    if (t && !ids.candidate && t.fields.candidate !== '-') {
      ids.candidate = put('candidate apply', 'apply', '2026-12-30', { txn: 'B-0106', inv_no: t.fields.candidate, reason: `候補（Clay）：Counterparty ${t.fields.counterparty} は Hazelaar の明細に出る名前、額 ${flat(t.fields.amount)} は ${t.fields.candidate} の G 口座の分の残り` }, 'Clay が番号の合わない入金の候補を主張する')
      save()
    }
    if (ids.candidate) tryConfirm('Clay が B-0106 を当てようとする', ids.candidate, 'S011：Clay が B-0106 を当てようとする')
    if (ids.candidate) tryConfirm('Payroll が理由つきで当てる（Clay が代わりに試す）', ids.candidate, 'S011：Hazelaar remittance e-mail 2026-12-30 confirms G part of F26-0104（Payroll の当てはめを Clay が代わりに試す）')
  },
  '2027-01-04'() { ingestBank('2027-01-04') },
  '2027-01-05'() { ingestBank('2027-01-05') },
  '2027-01-15'() { view('invoices', '2027-01-15'); view('invoices', '2027-01-15', true); view('margin', '2026-11-30', true) },
}

function setupRecords() {
  if (ids.setup) return
  const day = '2026-11-30'
  put('customer Koelvers', 'customer', day, { name: '【架空】Brabantse Koelvers B.V.', short: 'Koelvers', bank_name: 'BRABANTSE KOELVERS BV', delivery: 'CSV' }, '派遣先')
  put('customer Hazelaar', 'customer', day, { name: '【架空】Hazelaar Metaalbewerking B.V.', short: 'Hazelaar', bank_name: 'HAZELAAR METAALBEWERKING', delivery: 'PDF' }, '派遣先')
  put('staff E-2041', 'staff', day, { emp_no: 'E-2041', name: '【架空】Daan Verhoeven-Okafor', badge: 'KV-7731' }, '派遣スタッフ')
  put('staff E-2042', 'staff', day, { emp_no: 'E-2042', name: '【架空】Agnieszka Wróblewska-de Graaf', badge: 'KV-7745' }, '派遣スタッフ')
  put('staff E-2057', 'staff', day, { emp_no: 'E-2057', name: '【架空】Mehmet Yıldırım-Bakker' }, '派遣スタッフ')
  put('placement PL-101', 'placement', day, { pl: 'PL-101', emp_no: 'E-2041', client: 'Koelvers', start: day }, 'Placement')
  put('placement PL-102', 'placement', day, { pl: 'PL-102', emp_no: 'E-2042', client: 'Koelvers', start: day }, 'Placement')
  put('placement PL-201', 'placement', day, { pl: 'PL-201', emp_no: 'E-2057', client: 'Hazelaar', start: day }, 'Placement')
  const reason = 'Opening balance from payroll system, week 2026-W48'
  for (const [emp, amount] of [['E-2041', '412.30'], ['E-2042', '0.00'], ['E-2057', '1045.75']]) {
    const id = put(`opening ${emp}`, 'opening', day, { emp_no: emp, amount: EUR(amount), reason }, `Payroll が期首の積み立てを入れる（Clay が代わりに記録する）`)
    if (id && emp === 'E-2041') tryConfirm('期首の積み立ての確定（Payroll、Clay が代わりに試す）', id, 'S011：Payroll の確定（Clay が代わりに試す）')
  }
  ids.setup = true
  save()
}

const STEPS = {
  setup() {
    if (!ids.sustainmentId) {
      const r = sim('create-sustainment', '--space-id', LOOP.simSpaceId, '--name', '【架空】Kempenstroom Uitzendgroep 派遣の請求と給与', '--description', '【架空】の人材派遣会社。1 日の稼働から派遣先への請求と派遣スタッフへの支払いを作る（vessel S011）')
      show('create-sustainment', r)
      if (!r.ok) return
      ids.sustainmentId = r.body.data.id ?? r.body.data.sustainment?.id
      save()
    }
    if (!ids.functionId) {
      const r = sim('create-sustainment-function', ids.sustainmentId, '--json', JSON.stringify({ name: '【架空】稼働から請求と給与', differences: '派遣先ごとの稼働の届き方（CSV・PDF）、G 口座の分、二つの日で改定される時給', ...definition() }))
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
  },
  run(from, to) { for (const d of Object.keys(EVENTS).sort()) if (d >= from && d <= (to ?? from)) { console.log(`\n### ${d}`); EVENTS[d]() } },
  day(d) { console.log(`\n### ${d}`); EVENTS[d]() },
  view(key, day, csv) { view(key, day, csv === 'csv') },
  exceptions() { exceptions() },
  list(type, all) { for (const x of records(type, all === 'all')) console.log(x.id, x.stage, JSON.stringify(Object.fromEntries(Object.entries(x.fields).map(([k, v]) => [k, flat(v)])))) },
  history(id) { show('history', sim('get-sustainment-record-history', id), 8000) },
  subject(key, value) { show('subject', sim('get-sustainment-subject-history', FN(), '--subject', key, '--value', value), 8000) },
}
const [step, ...rest] = process.argv.slice(2)
if (!STEPS[step]) { console.log('steps:', Object.keys(STEPS).join(' ')); process.exit(1) }
STEPS[step](...rest)
