#!/usr/bin/env node
// 前の回の欠けの確かめ直し（ELE_GAP-047 射影の並び）。S008 の機能の射影 expiry に、FDE として並び（有効の最後の日の順）を
// 足して公開し直し、S008 C3 の 2 日分の CSV の行の順を見る。S008 のフォルダのファイルは変えない。
// 使い方: node vessel/simulations/S009/recheck-s008.mjs
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sim, show, one } from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const S008 = JSON.parse(readFileSync(join(HERE, '../S008/ids.json'), 'utf8'))
const FN = S008.functionId

const got = sim('get-sustainment-function', FN)
if (!got.ok) { console.log(one(got.body)); process.exit(1) }
const { contract, ...def } = got.body.data.definition
const expiry = def.views.find((v) => v.key === 'expiry')
if (!expiry.order) {
  expiry.order = [{ column: 'Fin_de_validite' }, { column: 'Matricule' }]
  show('draft', sim('set-sustainment-function-status', FN, '--status', 'draft'), 80)
  show('update', sim('update-sustainment-function', FN, '--json', JSON.stringify({ definition: def })), 80)
  show('publish', sim('set-sustainment-function-status', FN, '--status', 'published'), 300)
}
for (const day of ['2026-12-01', '2026-12-11']) {
  const r = sim('get-sustainment-projection', FN, '--view', 'expiry', '--day', day, '--format', 'csv')
  console.log(`== expiry ${day}\n${r.ok ? r.body.data.csv : one(r.body)}`)
}
