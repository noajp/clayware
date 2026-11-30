#!/usr/bin/env node
// S008 の組み立てを、器の入口（CLI --profile sim、area sustainment のコマンドだけ）で、scenario の日付の順に流す。
// このトークンは Space の持ち主のものだが、台帳には AI（Clay）として記録される。人の操作（IDEC・施設長の確定・
// 承認・取り消し・掲示）は流せない（ELE_GAP-024）。人の操作の所では、Clay が試して断られることを確かめる。
// 使い方: node vessel/simulations/S008/run.mjs <step>   （先に define.mjs と data.mjs）
//   setup / redefine / readback
//   d1201 d1211 d1218 d1219 d1220 d1221 d1222 d1223   その日の出来事（scenario「試験のデータ」の順）
//   view <key> <day> [csv] / exceptions / list <type> / history <id>
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sim, one, show } from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const IDS = join(HERE, 'ids.json')
const ids = existsSync(IDS) ? JSON.parse(readFileSync(IDS, 'utf8')) : {}
const save = () => writeFileSync(IDS, JSON.stringify(ids, null, 2) + '\n')
const FN = () => ids.functionId

const records = (type, all) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, ...(all ? [] : ['--current']), '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const ingest = (intake, file, note) => {
  const r = sim('ingest-sustainment-records', FN(), '--intake', intake, '--note', note ?? `S008：${file}`, '--csv', `@${join(HERE, 'data', file)}`)
  if (!r.ok) return console.log(file, one(r.body).slice(0, 2000))
  const d = r.body.data
  console.log(intake, file, JSON.stringify({ inserted: d.inserted, skipped: d.skipped, restated: d.restated, proposed: d.proposed, problems: d.problems ?? d.errors }).slice(0, 1500))
}
const confirm = (id, note) => sim('confirm-sustainment-record', id, '--note', note)
const tryConfirm = (label, id, note) => { const c = confirm(id, note); console.log(`  ${label}:`, c.ok ? 'confirmed' : 'refused — ' + one(c.body).slice(0, 900)); return c.ok }
const confirmClaims = (type, label) => { for (const r of records(type).filter((x) => x.stage === 'claim')) tryConfirm(label(r), r.id, 'S008：規範どおりなら Clay が確定する') }
const certLine = (r) => `${r.fields.matricule} ${r.fields.qual} ${r.fields.obtained} ${r.fields.source} → ${r.fields.valid_until ?? '(期限なし)'} ${r.stage}`
const assert = (type, day, fields, note) => sim('assert-sustainment-record', FN(), '--type-key', type, '--occurred-on', day, '--note', note, '--fields', JSON.stringify(fields))

const view = (key, day, csv) => {
  const r = sim('get-sustainment-projection', FN(), '--view', key, '--day', day, ...(csv ? ['--format', 'csv'] : []))
  if (!r.ok) { console.log(key, day, one(r.body).slice(0, 2500)); return null }
  if (csv) { console.log(`== ${key} ${day} csv\n${r.body.data.csv}`); return r.body.data.csv }
  const v = r.body.data.view
  console.log(`== ${key} ${day}`)
  for (const row of v.rows ?? []) console.log(' ', Object.entries(row.columns).map(([k, x]) => `${k}=${typeof x === 'object' ? JSON.stringify(x) : x}`).join(' '), row.unevaluated ? 'UNEVALUATED ' + JSON.stringify(row.unevaluated).slice(0, 800) : '')
  if (v.unevaluated?.length) console.log('  view unevaluated', JSON.stringify(v.unevaluated).slice(0, 1500))
  return v
}
const exceptions = () => {
  const r = sim('get-sustainment-projection', FN(), '--exceptions')
  if (!r.ok) return console.log('exceptions', one(r.body).slice(0, 2000))
  const e = r.body.data.exceptions
  console.log(`== exceptions (${e.exceptions.length}, settled=${e.settled})`)
  for (const x of e.exceptions) console.log(' ', x.type, x.rule, x.label ?? '', x.fields.date ?? '', x.fields.poste ?? '', x.fields.matricule ?? '', x.type === 'shift' ? `IDE ${x.fields.n_ide}/${x.fields.need_ide} AS ${x.fields.n_as}/${x.fields.need_as} AFGSU ${x.fields.n_afgsu} INC ${x.fields.n_inc} pending ${x.fields.n_pending}` : x.type === 'assignment' ? `${x.fields.rest_text} why=${x.fields.why}` : '')
  for (const u of e.unevaluated.slice(0, 10)) console.log('  unevaluated', u.type, u.rule, u.reason)
  return e
}
const shifts = (filter) => {
  for (const s of records('shift').filter((x) => !filter || filter(x))) {
    const f = s.fields
    console.log(' ', f.date, f.poste, f.std, `IDE ${f.n_ide}/${f.need_ide} AS ${f.n_as}/${f.need_as} AFGSU ${f.n_afgsu} INC ${f.n_inc} pending ${f.n_pending} rest ${f.rest} open ${f.rest_open}`, s.stage)
  }
}
const assignments = (filter) => {
  for (const a of records('assignment').filter((x) => !filter || filter(x))) {
    const f = a.fields
    console.log(' ', f.date, f.poste, f.matricule, f.role, `counted=${f.counted} afgsu=${f.afgsu} inc=${f.inc} pending=${f.pending} why=${f.why} rest=${f.rest_text}`, a.stage, f.reason ? `reason=${f.reason}` : '')
  }
}
// Clay が期限の報告から知らせを出す（同じ鍵の知らせは取り込み口が二度入れない）
const notify = (day) => {
  const r = sim('get-sustainment-projection', FN(), '--view', 'expiry', '--day', day)
  if (!r.ok) return console.log('expiry', one(r.body))
  const rows = r.body.data.view.rows.map((x) => ({ Matricule: x.columns.Matricule, Qualification: x.columns.Qualification, 'Fin de validité': x.columns.Fin_de_validite, 'État': x.columns.Etat, Date: day }))
  for (let i = 0; i < 2; i++) {
    const g = sim('ingest-sustainment-records', FN(), '--intake', 'notices_rows', '--note', `S008：Clay が ${day} の期限の報告から知らせを出す${i ? '（もう一度計算）' : ''}`, '--rows', JSON.stringify(rows))
    console.log(`  notices ${day}${i ? ' (again)' : ''}:`, g.ok ? JSON.stringify({ inserted: g.body.data.inserted, skipped: g.body.data.skipped }) : one(g.body).slice(0, 1500))
  }
  console.log('  notices total', records('notice').length)
}
// Clay が勤務表の行から、日付と持ち場ごとに持ち場の記録を一つ出す（すでにあれば出さない）
const shiftsFromRoster = () => {
  const have = new Set(records('shift').map((s) => `${s.fields.date}|${s.fields.poste}`))
  for (const a of records('assignment')) {
    const k = `${a.fields.date}|${a.fields.poste}`
    if (have.has(k)) continue
    have.add(k)
    show(`  shift ${k}`, assert('shift', a.fields.date, { date: a.fields.date, poste: a.fields.poste }, 'S008：Clay が勤務表の持ち場を出す'), 120)
  }
}
const post = (who) => show(`post week 2026-12-28〜2027-01-03 (${who})`, sim('close-sustainment-period', FN(), '--closing', 'week', '--from', '2026-12-28', '--to', '2027-01-03', '--note', `S008：${who} が週を掲示しようとする`), 3000)

const steps = {
  setup() {
    if (!ids.sustainmentId) {
      const r = sim('create-sustainment', '--name', '【架空】EHPAD Résidence Les Charmilles 人員と研修', '--description', '【架空】フランスの 80 床の介護施設の、職員の資格と研修の有効期限と、勤務表の人員配置の基準の検査。S008 のシミュレーション')
      show('sustainment', r, 300)
      if (!r.ok) return
      ids.sustainmentId = r.body.data.id; save()
    }
    const { contract, ...def } = JSON.parse(readFileSync(join(HERE, 'function.json'), 'utf8'))
    if (!ids.functionId) {
      const r = sim('create-sustainment-function', ids.sustainmentId, '--json', JSON.stringify({ name: '【架空】資格・研修の期限と勤務表の基準', differences: '職員の台帳から研修の有効期限を計算して知らせ、勤務表を人員の基準（版つき）・数え方・休息で検査し、休息の例外を施設長が承認して週を掲示する', definition: def }))
      show('function', r, 300)
      if (!r.ok) return
      ids.functionId = r.body.data.id; save()
    }
    show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 4000)
  },
  redefine() {
    const { contract, ...def } = JSON.parse(readFileSync(join(HERE, 'function.json'), 'utf8'))
    show('draft', sim('set-sustainment-function-status', FN(), '--status', 'draft'), 100)
    show('update', sim('update-sustainment-function', FN(), '--json', JSON.stringify({ definition: def })), 300)
    show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 4000)
  },
  readback() {
    const r = sim('get-sustainment-function', FN())
    if (!r.ok) return show('function', r)
    const d = r.body.data.definition
    for (const n of d.norms.filter((x) => x.value !== undefined)) console.log('norm', n.key, 'v' + n.version, JSON.stringify(n.value), n.valid_from ?? '', '〜', n.valid_to ?? '')
    console.log('status', r.body.data.status, 'published', r.body.data.publishedAt)
  },
  d1201() {
    ingest('registre_csv', 'registre-2026-12-01.csv')
    ingest('registre_csv', 'registre-2026-12-01.csv', 'S008：registre-2026-12-01.csv（2 回目）')
    confirmClaims('cert', certLine)
    const all = records('cert')
    console.log('  certs', all.length, 'confirmed', all.filter((x) => x.stage === 'confirmed').length)
    for (const r of all) console.log(' ', certLine(r))
    view('expiry', '2026-12-01')
    view('expiry', '2026-12-01', true)
    notify('2026-12-01')
  },
  d1211() {
    ingest('registre_csv', 'registre-2026-12-11.csv')
    confirmClaims('cert', certLine)
    for (const r of records('cert').filter((x) => x.fields.matricule === 'M102' && x.fields.qual === 'AFGSU 2')) console.log(' ', certLine(r))
    view('expiry', '2026-12-11')
    view('expiry', '2026-12-11', true)
    notify('2026-12-11')
  },
  d1218() {
    ingest('roster_csv', 'roster-2026-12-18.csv')
    shiftsFromRoster()
    ingest('roster_csv', 'roster-2026-12-18.csv', 'S008：roster-2026-12-18.csv（2 回目）')
    shiftsFromRoster()
    confirmClaims('assignment', (r) => `${r.fields.date} ${r.fields.poste} ${r.fields.matricule}`)
    confirmClaims('shift', (r) => `${r.fields.date} ${r.fields.poste}`)
    console.log('  assignments', records('assignment').length, 'shifts', records('shift').length)
    exceptions()
    view('shift_report', '2027-01-01')
    post('IDEC（Clay が代わりに）')
  },
  d1219() {
    ingest('registre_csv', 'agence-2026-12-19.csv')
    for (const r of records('cert').filter((x) => x.fields.source === 'agence')) {
      console.log(' ', certLine(r))
      tryConfirm(`agence ${r.fields.qual} (Clay)`, r.id, 'S008：Clay が派遣会社の証明を確定しようとする')
    }
    // 勤務表の直し（IDEC）：M207 の取り消しを Clay が試す。追加の 2 行は IDEC の申請を Clay が写す（理由つき、IDEC の段階で待つ）
    const m207 = records('assignment').find((x) => x.fields.date === '2026-12-31' && x.fields.poste === 'Nuit' && x.fields.matricule === 'M207')
    if (m207 && !ids.m207reversed) {
      const r = sim('reverse-sustainment-record', m207.id, '--note', 'AFGSU 2 expirée, remplacée par un intérimaire')
      show('  M207 reverse (Clay)', r, 400)
      if (r.ok) { ids.m207reversed = true; save() }
    }
    ids.added ??= {}
    for (const [d, m, reason] of [['2026-12-31', 'T901', 'Remplacement de M207 (AFGSU 2 expirée)'], ['2027-01-01', 'M211', 'Norme v2 : 3 AS de nuit']]) {
      if (ids.added[`${d}|${m}`]) continue
      const r = assert('assignment', d, { date: d, poste: 'Nuit', matricule: m, reason }, `S008：IDEC が ${d} Nuit に ${m} を足す（Clay が IDEC の直しを写す）`)
      show(`  add ${d} Nuit ${m}`, r, 300)
      if (r.ok) { ids.added[`${d}|${m}`] = r.body.data.ids[0]; save() }
    }
    for (const id of Object.values(ids.added)) tryConfirm('  added row (Clay)', id, 'S008：Clay が IDEC の追加を確定しようとする')
    assignments((a) => a.fields.poste === 'Nuit')
    exceptions()
    view('shift_report', '2027-01-01')
  },
  d1220() {
    // 2026-12-31 Nuit の AS の違反（人数）に例外を申請しようとする → 断られる
    const r = assert('derogation', '2026-12-20', { date: '2026-12-31', poste: 'Nuit', matricule: 'T901', violation: 'effectif', reason: 'Certificat de T901 en attente' }, 'S008：IDEC が人数の違反に例外を申請しようとする（Clay が写す）')
    show('derogation effectif', r, 600)
  },
  d1221() {
    for (const r of records('cert').filter((x) => x.fields.source === 'agence' && x.stage === 'claim')) tryConfirm(`agence ${r.fields.qual} (Clay)`, r.id, 'S008：Clay が派遣会社の証明を確定しようとする（IDEC の段階）')
    if (!ids.derogation) {
      const r = assert('derogation', '2026-12-21', { date: '2027-01-01', poste: 'Matin', matricule: 'M204', violation: 'repos', reason: "Accord de l'intéressé, repos compensateur le 2027-01-02" }, 'S008：IDEC が M204 の休息の違反に例外を申請する（Clay が写す）')
      show('derogation repos', r, 600)
      if (r.ok) { ids.derogation = r.body.data.ids[0]; save() }
    }
    if (ids.derogation) tryConfirm('derogation approve (Clay, for the claimant)', ids.derogation, 'S008：Clay が例外を承認しようとする')
    post('IDEC（Clay が代わりに）')
  },
  d1222() { post('Clay'); view('shift_report', '2027-01-01'); view('shift_report', '2027-01-01', true) },
  d1223() {
    const m213 = records('assignment').find((x) => x.fields.date === '2027-01-01' && x.fields.poste === 'Soir' && x.fields.matricule === 'M213')
    show('M213 reverse (Clay)', sim('reverse-sustainment-record', m213.id, '--note', 'S008：掲示した週の行を取り消そうとする'), 600)
    view('shift_report', '2027-01-01', true)
    view('expiry', '2026-12-11', true)
  },
  // 1 回目の組み立てで、持ち場を勤務表の CSV から取り込み口（roster_shifts）で入れたら、同じファイルの中の同じ鍵の行は
  // 別の行として入り（取り込み口は一つのファイルの重複を別の出来事として数える）、28 件になった。FDE の誤りとして
  // 鍵ごとに最初の 1 件を残し、ほかを打ち消す。持ち場はこの後、Clay が勤務表の行から一つずつ出す（定義書から roster_shifts を外した）
  dedupShifts() {
    const seen = new Set()
    for (const s of records('shift')) {
      const k = `${s.fields.date}|${s.fields.poste}`
      if (!seen.has(k)) { seen.add(k); continue }
      const r = sim('reverse-sustainment-record', s.id, '--note', 'S008：FDE の誤り — 同じ持ち場を勤務表の行の数だけ入れた分を打ち消す')
      console.log('  reverse dup', k, r.ok ? 'reversed' : one(r.body).slice(0, 300))
    }
    console.log('  shifts', records('shift').length)
  },
  view() { view(process.argv[3], process.argv[4], process.argv[5] === 'csv') },
  exceptions() { exceptions() },
  shifts() { shifts() },
  assignments() { assignments() },
  list() { for (const r of records(process.argv[3], process.argv[4] === 'all')) console.log(r.id, r.stage, JSON.stringify(r.fields), JSON.stringify(r.evidence?.route ?? null).slice(0, 300)) },
  history() { show('history', sim('get-sustainment-record-history', process.argv[3]), 8000) },
}

const step = process.argv[2]
if (!steps[step]) { console.error(`step: ${Object.keys(steps).join(' | ')}`); process.exit(1) }
steps[step]()
