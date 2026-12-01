#!/usr/bin/env node
// S014 のたどれることの確かめ：対象の履歴（車両・作業票・日付とルート）と、V08 の 2026-12-14 の値の記録の履歴。
// 使い方: node vessel/simulations/S014/trace.mjs
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sim, one } from './lib.mjs'

const ids = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'ids.json'), 'utf8'))
const FN = ids.functionId
const brief = (f) => JSON.stringify(Object.fromEntries(Object.entries(f ?? {}).filter(([k]) => !k.startsWith('s_')).map(([k, v]) => [k, v && typeof v === 'object' ? `${v.amount} ${v.currency ?? v.unit ?? ''}`.trim() : v]))).slice(0, 220)
function subject(key, value) {
  const r = sim('get-sustainment-subject-history', FN, '--subject', key, '--value', typeof value === 'string' ? value : JSON.stringify(value))
  if (!r.ok) return console.log(`== ${key} ${JSON.stringify(value)}:`, one(r.body).slice(0, 400))
  const rows = r.body.data.history ?? []
  console.log(`== ${key} ${JSON.stringify(value)}（${rows.length} 行）`)
  for (const x of rows) console.log(`  ${x.type} ${x.kind} by=${x.by ?? x.source ?? ''} ${brief(x.fields)}${x.note ? ' note=' + one(x.note).slice(0, 120) : ''}`)
}
subject('fleet', 'V01')
subject('fleet', 'V02')
subject('fleet', 'V04')
subject('fleet', 'V08')
subject('job', 'JC-2415')
subject('route_day', { date: '2026-12-03', route: 'R04' })
const odo = sim('list-sustainment-records', FN, '--type-key', 'odo', '--limit', '1000').body.data.records.find((x) => x.fields.fleet === 'V08' && x.fields.date === '2026-12-14')
const h = sim('get-sustainment-record-history', odo.id)
console.log('== V08 2026-12-14 の値の記録の履歴', odo.stage)
console.log(' ', JSON.stringify(h.ok ? h.body.data : h.body).slice(0, 1500))
