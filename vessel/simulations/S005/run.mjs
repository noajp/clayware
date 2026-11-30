#!/usr/bin/env node
// S005 の組み立てを、器の入口（CLI --profile sim、area sustainment のコマンドだけ）で流すスクリプト。
// 使い方: node vessel/simulations/S005/run.mjs <step> [args]
//   setup            Sustainment と機能を作り、公開する（function.json。先に define.mjs と data.mjs）
//   redefine         function.json を直したとき、下書きに戻して置き換え、公開し直す
//   readback         定義書を読み戻し、型つきの値と版を並べる（C1）
//   contracts        K1〜K3 の契約一覧を 2 回取り込む（C2）
//   usage <file>     計測の CSV を 2 回取り込む（C3・C7）
//   confirm <型>     Clay（このトークンは AI として記録される）が、その型の主張をすべて確定してみる
//   view <key> <day> 射影を読む
//   close <from> <to> Clay が月を締めようとする（C4）
//   change           K4 を取り込み、M1 を主張して Clay が確定しようとする（C5）
//   fix              計測の訂正の CSV を取り込む（C6）
//   credit           K2 の 10 月の差のクレジットを主張し、Clay が認めようとする（C6）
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
const ingest = (intake, file) => sim('ingest-sustainment-records', FN(), '--intake', intake, '--note', file, '--csv', `@${join(HERE, file)}`)
const records = (type) => {
  const r = sim('list-sustainment-records', FN(), '--type-key', type, '--current', '--limit', '1000')
  if (!r.ok) throw new Error(r.body)
  return r.body.data.records
}
const ingestSummary = (r) => {
  if (!r.ok) return one(r.body).slice(0, 800)
  const d = r.body.data
  return JSON.stringify({ taken: d.taken ?? d.created ?? d.ids?.length, skipped: d.skipped, refused: d.refused ?? d.errors }).slice(0, 800)
}

const steps = {
  setup() {
    if (!ids.sustainmentId) {
      const r = sim('create-sustainment', '--name', '【架空】Larkspur Signal 経理', '--description', '【架空】オースティンの 25 人の SaaS の契約・使用量の請求・前受けの配分・月の締め。S005 のシミュレーション')
      show('sustainment', r, 300)
      if (!r.ok) return
      ids.sustainmentId = r.body.data.id
      save()
    }
    if (!ids.functionId) {
      const def = JSON.parse(readFileSync(join(HERE, 'function.json'), 'utf8'))
      const r = sim('create-sustainment-function', ids.sustainmentId, '--json', JSON.stringify(def))
      show('function', r, 300)
      if (!r.ok) return
      ids.functionId = r.body.data.id
      save()
    }
    show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 300)
  },
  redefine() {
    const def = JSON.parse(readFileSync(join(HERE, 'function.json'), 'utf8'))
    const { types, norms, intakes, approvals, matches, views, closings, sections, intent } = def
    show('draft', sim('set-sustainment-function-status', FN(), '--status', 'draft'), 100)
    show('update', sim('update-sustainment-function', FN(), '--json', JSON.stringify({ types, norms, intakes, approvals, matches, views, closings, sections, intent })), 300)
    show('publish', sim('set-sustainment-function-status', FN(), '--status', 'published'), 300)
  },
  readback() {
    const r = sim('get-sustainment-function', FN())
    if (!r.ok) return show('function', r)
    const d = r.body.data.definition
    const pick = ['plan_growth_annual', 'plan_scale_annual', 'quota_growth', 'quota_scale', 'overage_rate', 'credit_ceo_threshold']
    for (const n of d.norms.filter((x) => pick.includes(x.key))) console.log(n.key, 'v' + n.version, JSON.stringify(n.value), n.valid_from ?? '', '〜', n.valid_to ?? '')
    console.log('status', r.body.data.status, 'closings', JSON.stringify(d.closings))
  },
  contracts() { for (const n of [1, 2]) console.log(`contracts #${n}`, ingestSummary(ingest('contracts_csv', 'contracts-2026-10-01.csv'))) },
  usage() {
    const file = process.argv[3]
    for (const n of [1, 2]) console.log(`usage ${file} #${n}`, ingestSummary(ingest('usage_csv', file)))
  },
  list() {
    const type = process.argv[3]
    const rs = records(type)
    const by = {}
    for (const r of rs) by[r.stage] = (by[r.stage] ?? 0) + 1
    console.log(type, rs.length, JSON.stringify(by))
    if (process.argv[4] === 'all') for (const r of rs) console.log(r.id, r.stage, JSON.stringify(r.fields), JSON.stringify(r.evidence?.route ?? null).slice(0, 300))
  },
  confirm() {
    const type = process.argv[3]
    let ok = 0, refused = 0
    for (const r of records(type).filter((x) => x.stage === 'claim')) {
      const c = sim('confirm-sustainment-record', r.id, '--note', 'S005：規範どおりなら Clay が確定する')
      const label = `${r.fields.customer_id ?? ''} ${r.fields.date ?? r.fields.contract_no ?? r.fields.change_no ?? ''}`
      if (c.ok) ok++
      else { refused++; console.log('refused', label, one(c.body).slice(0, 400)) }
    }
    console.log(`${type}: confirmed ${ok}, refused ${refused}`)
  },
  view() {
    const [key, day] = process.argv.slice(3)
    const r = sim('get-sustainment-projection', FN(), '--view', key, '--day', day)
    if (!r.ok) return show(key, r)
    const v = r.body.data.view
    const flat = (x) => (x && typeof x === 'object' ? x.amount + (x.currency ? ' ' + x.currency : x.unit ? ' ' + x.unit : '') : x)
    for (const row of v.rows ?? []) console.log(row.stage, Object.entries(row.columns).map(([k, x]) => `${k}=${flat(x)}`).join(' '), row.unevaluated ? 'UNEVALUATED ' + JSON.stringify(row.unevaluated).slice(0, 400) : '')
    if (v.sums) console.log('sums', JSON.stringify(v.sums))
    if (v.undecided?.length) console.log('undecided', JSON.stringify(v.undecided).slice(0, 2000))
  },
  close() {
    const [from, to] = process.argv.slice(3)
    show('close (Clay)', sim('close-sustainment-period', FN(), '--closing', 'month', '--from', from, '--to', to, '--note', 'S005：Clay が月を締めようとする'), 3000)
  },
  change() {
    console.log('K4', ingestSummary(ingest('contracts_csv', 'contracts-2026-11-10.csv')))
    ids.changes ??= {}
    const k1 = records('contract').find((r) => r.fields.contract_no === 'K1')
    if (!ids.changes.M1) {
      const r = sim('assert-sustainment-record', FN(), '--type-key', 'change', '--occurred-on', '2026-11-16', '--note', 'S005 M1：K1 を Growth から Scale に上げる（経理が登録）',
        '--json', JSON.stringify({ fields: { change_no: 'M1', base: k1.id, base_no: 'K1', from_plan: 'Growth', to_plan: 'Scale', on: '2026-11-16' } }))
      show('M1', r, 1500)
      if (r.ok) { ids.changes.M1 = r.body.data.ids[0]; save() }
    }
    show('M1 confirm (Clay)', sim('confirm-sustainment-record', ids.changes.M1, '--note', 'S005：Clay が M1 を確定しようとする'), 1500)
    const after = records('contract').find((r) => r.fields.contract_no === 'K1')
    console.log('K1 after', JSON.stringify(after.fields))
  },
  fix() { for (const n of [1, 2]) console.log(`fix #${n}`, ingestSummary(ingest('usage_csv', 'usage-fix-2026-11-20.csv'))) },
  // 取り込み口が訂正の CSV を同じ行の鍵として捨てるので、3 行を手で訂正する（回り道。C6 の残りを見るため）
  correct() {
    ids.corrected ??= {}
    for (const r of records('usage').filter((x) => x.fields.customer_id === 'acct_1002' && ['2026-10-13', '2026-10-14', '2026-10-15'].includes(x.fields.date))) {
      if (ids.corrected[r.fields.date]) continue
      const c = sim('correct-sustainment-record', r.id, '--fields', JSON.stringify({ calls: { amount: '50000', unit: 'calls' } }), '--note', 'S005：計測の重複の訂正（2026-11-20 の書き出し直し）')
      show(`correct ${r.fields.date}`, c, 800)
      if (c.ok) ids.corrected[r.fields.date] = c.body.data.ids?.at(-1) ?? c.body.data.ids?.[0]
    }
    save()
  },
  credit() {
    ids.credits ??= {}
    if (!ids.credits.C1) {
      const r = sim('assert-sustainment-record', FN(), '--type-key', 'credit', '--occurred-on', '2026-11-20', '--note', 'S005：K2 の 10 月の計測の重複の差を戻す',
        '--json', JSON.stringify({ fields: { credit_no: 'CR1', customer_id: 'acct_1002', contract_no: 'K2', period: '2026-11', amount: { amount: '300.00', currency: 'USD' }, reason: '10 月の計測の重複（10-13〜10-15）で請求しすぎた差' } }))
      show('CR1', r, 1500)
      if (r.ok) { ids.credits.C1 = r.body.data.ids[0]; save() }
    }
    const rec = records('credit').find((x) => x.id === ids.credits.C1)
    console.log('CR1 route', JSON.stringify(rec?.evidence?.route ?? null))
    show('CR1 confirm (Clay)', sim('confirm-sustainment-record', ids.credits.C1, '--note', 'S005：Clay がクレジットを認めようとする'), 1500)
  },
  // 契約（allocation）か変更（change_allocation）の月ごとの配分を、月末の日ごとに読んで足す（C2・C7）
  allocsum() {
    const [view, no, ...ends] = process.argv.slice(3)
    let cents = 0
    for (const d of ends) {
      const r = sim('get-sustainment-projection', FN(), '--view', view, '--day', d)
      if (!r.ok) return show(d, r)
      const row = r.body.data.view.rows.find((x) => x.columns.contract === no || x.columns.change === no)
      console.log(d, row?.columns.month, row?.columns.revenue?.amount)
      cents += Math.round(Number(row?.columns.revenue?.amount ?? 0) * 100)
    }
    console.log(no, 'total', (cents / 100).toFixed(2))
  },
  history() { show('history', sim('get-sustainment-record-history', process.argv[3]), 6000) },
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const step = process.argv[2]
  if (!steps[step]) { console.error(`step: ${Object.keys(steps).join(' | ')}`); process.exit(1) }
  steps[step]()
}
