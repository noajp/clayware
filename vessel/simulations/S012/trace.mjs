#!/usr/bin/env node
// S012 の「たどれる」ことの確かめ（C3・C4）：過不足のもとになる Corte Z の行が読んだ Fondo の版、
// そのレジの日の対象の履歴（Corte Z・Arqueo とその写真・理由・入金票・締め）。
// 使い方: node vessel/simulations/S012/trace.mjs <store> <register> <date>
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sim, one } from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ids = JSON.parse(readFileSync(join(HERE, 'ids.json'), 'utf8'))
const [store = 'GDL-01', register = 'CAJA-1', date = '2026-12-15'] = process.argv.slice(2)
const r = sim('list-sustainment-records', ids.functionId, '--type-key', 'corte', '--current', '--limit', '100')
const c = r.body.data.records.find((x) => x.fields.store === store && x.fields.register === register && x.fields.date === date)
if (!c) { console.log('no corte'); process.exit(1) }
console.log('corte', c.id, `fondo=${c.fields.fondo.amount} expected=${c.fields.expected.amount}`)
console.log('  Fondo の版', JSON.stringify((c.evidence?.norms?.read ?? []).filter((n) => String(n.rule).startsWith('fondo_'))))
const s = sim('get-sustainment-subject-history', ids.functionId, '--subject', 'caja_dia', '--value', JSON.stringify({ store, register, date }))
if (!s.ok) { console.log('subject', one(s.body).slice(0, 800)); process.exit(1) }
for (const row of s.body.data.history ?? s.body.data.rows ?? []) {
  console.log(' ', row.recordedAt ?? row.recorded_at, row.type ?? row.typeKey, row.action, row.stage ?? '', JSON.stringify(row.fields ?? {}).slice(0, 160), row.source ?? '', row.intake ?? '', JSON.stringify(row.evidence?.file?.name ?? row.file ?? '').slice(0, 80))
}
if (!(s.body.data.history ?? s.body.data.rows)) console.log(JSON.stringify(s.body.data).slice(0, 2500))
