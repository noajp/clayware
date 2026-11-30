#!/usr/bin/env node
// S006 の組み立てを、器の入口（CLI --profile sim、area sustainment のコマンドだけ）で流すスクリプト。
// このトークンは Space の持ち主のものだが、台帳には AI（Clay）として記録される。人の操作は流せない（ELE_GAP-024）。
// 使い方: node vessel/simulations/S006/run.mjs <step> [args]
//   setup               Sustainment と機能を作り、公開する（先に define.mjs と data.mjs）
//   redefine            function.json を直したとき、下書きに戻して置き換え、公開し直す
//   readback            定義書を読み戻し、予算の行・Gift Aid の率・按分の版を並べる（C1）
//   base                資金・助成の契約・予算の行・契約の回を登録し、Clay が契約を確定しようとする（C2）
//   bank                助成の入金を 2 回取り込み、Clay が確定して契約の回に対応させる（C2）
//   donations <file>    寄付の CSV を 2 回取り込み、Clay が規範どおりのものを確定する（C2）
//   d1008               Clay が D1008 に資金 KIT を付けて確定しようとする（C2）
//   payroll <file>      給与の CSV を 2 回取り込み、Clay が按分の区分の行を出して確定する（C3）
//   purchases <file>    購入の CSV を 2 回取り込み、Clay が区分の行を出して確定する（C4・C5）
//   p11                 Clay が P11 を KIT 3,180.00 で確定しようとする（C5）
//   decisions           人の判断の中身（P08 → 5400・GEN、P11 → KIT 2,862.50 と GEN 317.50）を主張として入れる（C4・C5）
//   recode              P09 の付け替えを 2027-01-20 の区分の行 2 つとして入れ、Clay が承認しようとする（C7）
//   refresh             定義書を直す前に入った区分の行を同じ中身で言い直し、規範を当て直す
//   budgetfix           予算の行の項目の名前を変えた後、前の 5 行を言い直そうとする（断られる。build.md C6 (3)）
//   view <key> <day>    射影を読む
//   left                契約の回のまだ入っていない額を契約ごとに（C2）
//   totals <by> <day>   区分の行の額を項目ごとに（C6）
//   close <from> <to>   Clay が四半期を締めようとする（C6）
//   list <type> [all]   型の記録を段階ごとに数える
//   history <id>        記録の履歴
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
    const out = execFileSync('node', [join(REPO, 'sdk/cli/clayware.mjs'), '--profile', 'sim', command, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
    return { ok: true, body: JSON.parse(out) }
  } catch (e) {
    return { ok: false, code: e.status, body: (e.stdout || '') + (e.stderr || '') }
  }
}
const one = (s) => s.replace(/\s+/g, ' ')
const show = (label, r, n = 600) => console.log(label, r.ok ? JSON.stringify(r.body.data).slice(0, n) : one(r.body).slice(0, 1500))
const FN = () => ids.functionId
const GBP = (amount) => ({ amount, currency: 'GBP' })
// 契約の版（contract）は器が付けるので、渡す定義書からは外す
const withoutContract = ({ contract, ...rest }) => rest
const ingest = (intake, file) => sim('ingest-sustainment-records', FN(), '--intake', intake, '--note', file, '--csv', `@${join(HERE, file)}`)
const records = (type) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, '--current', '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const ingestSummary = (r) => {
  if (!r.ok) return one(r.body).slice(0, 1200)
  const d = r.body.data
  return JSON.stringify({ inserted: d.inserted, skipped: d.skipped, changed: d.changed?.length, norms: d.norms }).slice(0, 1200)
}
const assert = (type, day, fields, note) => sim('assert-sustainment-record', FN(), '--type-key', type, '--occurred-on', day, '--note', note, '--json', JSON.stringify({ fields }))
const confirm = (id, note) => sim('confirm-sustainment-record', id, '--note', note)
const confirmAll = (type, label = (r) => r.id) => {
  let ok = 0
  for (const r of records(type).filter((x) => x.stage === 'claim')) {
    const c = confirm(r.id, 'S006：規範どおりなら Clay が確定する')
    if (c.ok) ok++
    else console.log('  refused', label(r), one(c.body).slice(0, 700))
  }
  console.log(`  ${type}: confirmed ${ok}`)
}
const twice = (intake, file) => { for (const n of [1, 2]) console.log(`${file} #${n}`, ingestSummary(ingest(intake, file))) }
const flat = (x) => (x && typeof x === 'object' ? x.amount + (x.currency ? ' ' + x.currency : '') : x)

const steps = {
  setup() {
    if (!ids.sustainmentId) {
      const r = sim('create-sustainment', '--name', '【架空】Calderbrook Community Larder 会計', '--description', '【架空】ハリファックスの 15 人の慈善団体の寄付・助成・支出を、使途の制限ごとの資金に分けて持ち、助成元に報告する。S006 のシミュレーション')
      show('sustainment', r, 300)
      if (!r.ok) return
      ids.sustainmentId = r.body.data.id
      save()
    }
    if (!ids.functionId) {
      const def = JSON.parse(readFileSync(join(HERE, 'function.json'), 'utf8'))
      const r = sim('create-sustainment-function', ids.sustainmentId, '--json', JSON.stringify({ name: '【架空】資金の区分と助成元への報告', differences: '寄付・助成・支出を資金（使途の制限）と科目と予算の行に分け、制限つきの資金を残高の中で使う', definition: withoutContract(def) }))
      show('function', r, 300)
      if (!r.ok) return
      ids.functionId = r.body.data.id
      save()
    }
    show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 1500)
  },
  redefine() {
    const def = JSON.parse(readFileSync(join(HERE, 'function.json'), 'utf8'))
    const { types, norms, intakes, approvals, matches, views, closings, sections, intent } = def
    show('draft', sim('set-sustainment-function-status', FN(), '--status', 'draft'), 100)
    show('update', sim('update-sustainment-function', FN(), '--json', JSON.stringify({ definition: { types, norms, intakes, approvals, matches, views, closings, sections, intent } })), 300)
    show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 1500)
  },
  readback() {
    const r = sim('get-sustainment-function', FN())
    if (!r.ok) return show('function', r)
    const d = r.body.data.definition
    for (const n of d.norms.filter((x) => x.value !== undefined)) console.log(n.key, 'v' + n.version, JSON.stringify(n.value), n.valid_from ?? '', '〜', n.valid_to ?? '')
    console.log('status', r.body.data.status)
  },
  base() {
    ids.base ??= {}
    const put = (key, type, day, fields, note) => {
      if (ids.base[key]) return
      const r = assert(type, day, fields, note)
      show(key, r, 400)
      if (r.ok) { ids.base[key] = r.body.data.ids[0]; save() }
    }
    const NOTE = 'S006：会計担当が登録する（2026-10-01）'
    put('funds:GEN', 'funds', '2026-10-01', { code: 'GEN', name: '一般の資金', restricted: false, opening: GBP('18000.00') }, 'S006：期首の残高（前の会計ソフトからの繰り越し）')
    put('funds:FC', 'funds', '2026-10-01', { code: 'FC', name: '【架空】Aldermoor Foundation の Food Club の助成', restricted: true, opening: GBP('0.00') }, NOTE)
    put('funds:AL', 'funds', '2026-10-01', { code: 'AL', name: '【架空】Northcote Community Fund の相談の電話の助成', restricted: true, opening: GBP('0.00') }, NOTE)
    put('funds:KIT', 'funds', '2026-10-01', { code: 'KIT', name: 'キッチンの設備の募金', restricted: true, opening: GBP('0.00') }, NOTE)
    put('grant:FC', 'grant', '2026-10-01', { grant_no: 'FC', fund: 'FC', funder: '【架空】Aldermoor Foundation', total: GBP('36000.00'), start: '2026-10-01', end: '2027-09-30' }, NOTE)
    put('grant:AL', 'grant', '2026-10-01', { grant_no: 'AL', fund: 'AL', funder: '【架空】Northcote Community Fund', total: GBP('18000.00'), start: '2026-10-01', end: '2027-09-30' }, NOTE)
    for (const [fund, line] of [['FC', 'Staff'], ['FC', 'Food'], ['FC', 'Venue'], ['AL', 'Salaries'], ['AL', 'Telephony & IT']]) put(`budget:${fund}:${line}`, 'budget', '2026-10-01', { fund, line_name: line }, NOTE)
    const inst = [['FC', 1, '2026-10-05', 'ALDERMOOR FC 1/4'], ['FC', 2, '2027-01-05', 'ALDERMOOR FC 2/4'], ['FC', 3, '2027-04-05', 'ALDERMOOR FC 3/4'], ['FC', 4, '2027-07-05', 'ALDERMOOR FC 4/4'], ['AL', 1, '2026-10-08', 'NORTHCOTE AL 1/2'], ['AL', 2, '2027-04-08', 'NORTHCOTE AL 2/2']]
    for (const [g, n, due, ref] of inst) put(`inst:${g}:${n}`, 'instalment', '2026-10-01', { grant_no: g, fund: g, n: String(n), due, amount: GBP('9000.00'), bank_ref: ref }, NOTE)
    show('grant FC confirm (Clay)', confirm(ids.base['grant:FC'], 'S006：Clay が FC の契約を確定しようとする'), 1200)
    const budgets = records('budget')
    for (const b of budgets) console.log('budget', b.fields.fund, b.fields.line_name, flat(b.fields.budget), b.stage)
  },
  // 予算の行の項目の名前を line から line_name に変えたので、前に入れた 5 行を言い直す（訂正）
  budgetfix() {
    for (const b of records('budget').filter((x) => x.fields.line !== undefined)) {
      show(`budget ${b.fields.fund} ${b.fields.line}`, sim('correct-sustainment-record', b.id, '--fields', JSON.stringify({ line_name: b.fields.line }), '--note', 'S006：定義書の直し（予算の行の項目の名前）'), 300)
    }
  },
  bank() {
    twice('bank_csv', 'bank-2026-10.csv')
    confirmAll('receipt')
    ids.matches ??= {}
    const inst = records('instalment')
    for (const rc of records('receipt')) {
      if (ids.matches[rc.fields.ref]) continue
      const i = inst.find((x) => x.fields.bank_ref === rc.fields.ref)
      if (!i) { console.log('no instalment for', rc.fields.ref); continue }
      const r = assert('grant_match', rc.fields.date, { instalment: i.id, receipt: rc.id, amount: rc.fields.amount }, `S006：Clay が入金 ${rc.fields.ref} を契約の回に対応させる`)
      show(`match ${rc.fields.ref}`, r, 600)
      if (r.ok) { ids.matches[rc.fields.ref] = r.body.data.ids[0]; save() }
    }
    confirmAll('grant_match')
    steps.left()
  },
  left() {
    const r = sim('get-sustainment-projection', FN(), '--match', 'grant_receipts', '--total-type', 'instalment', '--total-sum', '$left', '--total-by', 'grant_no')
    if (!r.ok) return show('left', r)
    const { matches, ...rest } = r.body.data
    console.log('left by grant', JSON.stringify(rest).slice(0, 1500))
  },
  donations() {
    const file = process.argv[3]
    twice('donations_csv', file)
    confirmAll('donation', (r) => `${r.fields.donation_no} appeal=${r.fields.appeal ?? '(空)'} fund=${r.fields.fund ?? '(なし)'}`)
    for (const r of records('donation')) console.log(r.fields.donation_no, r.fields.appeal ?? '(空)', r.fields.fund ?? '(なし)', r.stage, JSON.stringify(r.evidence?.route?.steps ?? null))
  },
  d1008() {
    const d = records('donation').find((r) => r.fields.donation_no === 'D1008')
    show('D1008 confirm (Clay, as is)', confirm(d.id, 'S006：Clay が D1008 を確定しようとする'), 1200)
    const c = sim('correct-sustainment-record', d.id, '--fields', JSON.stringify({ fund: 'KIT' }), '--note', 'S006：Clay が D1008 に資金 KIT を付けようとする（募金のコードの打ち間違い）')
    show('D1008 correct fund=KIT (Clay)', c, 1500)
    const after = records('donation').find((r) => r.fields.donation_no === 'D1008')
    show('D1008 confirm after (Clay)', confirm(after.id, 'S006：Clay が資金を付けた D1008 を確定しようとする'), 1500)
  },
  payroll() {
    const file = process.argv[3]
    twice('payroll_csv', file)
    confirmAll('payroll')
    ids.lines ??= {}
    const plan = { 'Kemi Ashdown': [['FC', 'Staff'], ['AL', 'Salaries']], 'Ruth Penhallow': [['AL', 'Salaries']] }
    for (const p of records('payroll')) {
      const source = `${p.fields.employee}|${p.fields.month}`
      plan[p.fields.employee].forEach(([fund, line], i) => {
        const key = `${source}#${i + 1}`
        if (ids.lines[key]) return
        const r = assert('line', `${p.fields.month}-01`, { kind: 'payroll', source, payroll: p.id, seq: String(i + 1), fund, budget_line: line }, `S006：Clay が ${p.fields.employee} の ${p.fields.month} の給与を按分の行に分ける`)
        if (!r.ok) { show(key, r); return }
        ids.lines[key] = r.body.data.ids[0]
        save()
      })
    }
    confirmAll('line', (r) => `${r.fields.source}#${r.fields.seq}`)
    for (const l of records('line').filter((x) => x.fields.kind === 'payroll')) {
      const v = (l.evidence?.norms?.derived ?? []).concat(l.evidence?.norms?.kept ?? []).filter((n) => n.rule === 'line_share' || n.rule?.startsWith('share')).map((n) => `${n.rule}@v${n.version}`)
      console.log(l.fields.source, l.fields.seq, l.fields.fund, l.fields.budget_line, 'share', l.fields.share, flat(l.fields.amount), l.stage, 'day', l.evidence?.norms?.day, v.join(','))
    }
  },
  purchases() {
    const file = process.argv[3]
    twice('purchases_csv', file)
    confirmAll('purchase')
    ids.lines ??= {}
    for (const p of records('purchase')) {
      const key = `${p.fields.purchase_no}#1`
      if (ids.lines[key]) continue
      const r = assert('line', p.fields.date, { kind: 'purchase', source: p.fields.purchase_no, purchase: p.id, seq: '1' }, `S006：Clay が購入 ${p.fields.purchase_no} を区分の行にする`)
      if (!r.ok) { show(key, r); continue }
      ids.lines[key] = r.body.data.ids[0]
      save()
    }
    confirmAll('line', (r) => `${r.fields.source}#${r.fields.seq} fund=${r.fields.fund} available=${flat(r.fields.available)} over=${flat(r.fields.over)}`)
    for (const l of records('line').filter((x) => x.fields.kind === 'purchase')) {
      console.log(l.fields.source, l.fields.account, l.fields.fund, l.fields.budget_line, flat(l.fields.amount), 'available', flat(l.fields.available), 'over', flat(l.fields.over), l.stage, JSON.stringify(l.evidence?.route?.steps ?? null))
    }
  },
  // 定義書を直す前に入った区分の行を、同じ中身で言い直して規範を当て直す（訂正。打ち消しと記録し直し）
  refresh() {
    for (const l of records('line').filter((x) => x.stage === 'claim')) {
      const c = sim('correct-sustainment-record', l.id, '--fields', JSON.stringify({ available: null, over: null }), '--note', 'S006：定義書の直し（資金の型の名前）の後で規範を当て直す')
      show(`refresh ${l.fields.source}#${l.fields.seq}`, c, 300)
    }
    confirmAll('line', (r) => `${r.fields.source}#${r.fields.seq}`)
  },
  // 人（会計担当・理事の会計担当）の判断の中身を、主張として入れる。確定は人の段階なので、このトークン（AI）では断られる。
  // 射影の値を scenario の状態で確かめるための回り道（ELE_GAP-024：人の操作を無人で流せない）
  decisions() {
    const lines = records('line')
    const p08 = lines.find((x) => x.fields.source === 'P08')
    if (p08.fields.fund === '?') show('P08 → 5400・GEN（会計担当の判断の中身）', sim('correct-sustainment-record', p08.id, '--fields', JSON.stringify({ account: '5400', fund: 'GEN', budget_line: '-', available: null, over: null }), '--note', 'S006：会計担当の判断の中身 — 一般の募金のちらし'), 600)
    const p11 = lines.find((x) => x.fields.source === 'P11' && x.fields.seq === '1')
    if (p11.fields.amount.amount !== '2862.50' && p11.fields.amount.amount !== '2862.5') {
      show('P11#1 → KIT 2,862.50（理事の会計担当の判断の中身）', sim('correct-sustainment-record', p11.id, '--fields', JSON.stringify({ amount: GBP('2862.50'), available: null, over: null }), '--note', 'S006：理事の会計担当の判断の中身 — KIT の残高まで'), 800)
    }
    ids.lines ??= {}
    if (!ids.lines['P11#2']) {
      const purchase = records('purchase').find((x) => x.fields.purchase_no === 'P11')
      const r = assert('line', '2026-12-09', { kind: 'purchase', source: 'P11', purchase: purchase.id, seq: '2', fund: 'GEN', budget_line: '-' }, 'S006：理事の会計担当の判断の中身 — 残りを GEN に回す')
      show('P11#2 → GEN 317.50（理事の会計担当の判断の中身）', r, 1200)
      if (r.ok) { ids.lines['P11#2'] = r.body.data.ids[0]; save() }
    }
    confirmAll('line', (r) => `${r.fields.source}#${r.fields.seq} ${r.fields.fund} ${flat(r.fields.amount)}`)
    for (const l of records('line').filter((x) => ['P08', 'P11'].includes(x.fields.source))) console.log(l.fields.source, l.fields.seq, l.fields.account, l.fields.fund, flat(l.fields.amount), l.stage, JSON.stringify(l.evidence?.route?.steps ?? null), JSON.stringify(l.evidence?.norms?.broken ?? []))
  },
  // P09 の付け替え（2027-01-20）。締めた四半期の行は変えず、開いている四半期の日付で、FC・Food の打ち消し −213.40 と
  // GEN・5600 の記録し直し +213.40 を区分の行として出す（会計担当が出す中身）。承認は事務局長の段階なので、Clay の確定は断られるはず
  recode() {
    ids.lines ??= {}
    const purchase = records('purchase').find((x) => x.fields.purchase_no === 'P09')
    const put = (key, fields, note) => {
      if (ids.lines[key]) return
      const r = assert('line', '2027-01-20', { kind: 'purchase', source: 'P09', purchase: purchase.id, date: '2027-01-20', ...fields }, note)
      show(key, r, 1200)
      if (r.ok) { ids.lines[key] = r.body.data.ids[0]; save() }
    }
    put('P09#2', { seq: '2', account: '5100', fund: 'FC', budget_line: 'Food', amount: GBP('-213.40') }, 'S006：P09 の付け替え — 職員のクリスマスの昼食の分を FC・Food から外す')
    put('P09#3', { seq: '3', account: '5600', fund: 'GEN', budget_line: '-', amount: GBP('213.40') }, 'S006：P09 の付け替え — 職員のクリスマスの昼食の分を GEN・5600 に付ける')
    for (const key of ['P09#2', 'P09#3']) show(`${key} confirm (Clay)`, confirm(ids.lines[key], 'S006：Clay が付け替えを承認しようとする'), 1500)
  },
  p11() {
    const l = records('line').find((x) => x.fields.source === 'P11')
    show('P11 confirm (Clay)', confirm(l.id, 'S006：Clay が P11 を KIT 3,180.00 で確定しようとする'), 2000)
  },
  view() {
    const [key, day] = process.argv.slice(3)
    const r = sim('get-sustainment-projection', FN(), '--view', key, '--day', day)
    if (!r.ok) return show(key, r)
    const v = r.body.data.view
    for (const row of v.rows ?? []) console.log(row.stage, Object.entries(row.columns).map(([k, x]) => `${k}=${flat(x)}`).join(' '), row.unevaluated ? 'UNEVALUATED ' + JSON.stringify(row.unevaluated).slice(0, 600) : '')
    if (v.sums) console.log('sums', JSON.stringify(v.sums))
  },
  totals() {
    const [by, day] = process.argv.slice(3)
    const r = sim('get-sustainment-projection', FN(), '--total-type', 'line', '--total-sum', 'amount', '--total-by', by, ...(day ? ['--as-of', day] : []))
    if (!r.ok) return show('totals', r)
    for (const g of r.body.data.totals.groups) console.log(`line by ${by}`, JSON.stringify(g.by), g.count, g.sum.map(flat).join(' + '))
  },
  close() {
    const [from, to] = process.argv.slice(3)
    show('close (Clay)', sim('close-sustainment-period', FN(), '--closing', 'quarter', '--from', from, '--to', to, '--note', 'S006：Clay が四半期を締めようとする'), 3000)
  },
  list() {
    const type = process.argv[3]
    const rs = records(type)
    const by = {}
    for (const r of rs) by[r.stage] = (by[r.stage] ?? 0) + 1
    console.log(type, rs.length, JSON.stringify(by))
    if (process.argv[4] === 'all') for (const r of rs) console.log(r.id, r.stage, JSON.stringify(r.fields), JSON.stringify(r.evidence ?? null).slice(0, 500))
  },
  history() { show('history', sim('get-sustainment-record-history', process.argv[3]), 6000) },
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const step = process.argv[2]
  if (!steps[step]) { console.error(`step: ${Object.keys(steps).join(' | ')}`); process.exit(1) }
  steps[step]()
}
