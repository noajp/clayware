#!/usr/bin/env node
// S013 のたどれることの確かめ（C2・C3・C6）：入庫の行が使った規則の版と元の品目、納付が使った行、品目が読んだ XML。
// 使い方: node vessel/simulations/S013/trace.mjs
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sim, flat } from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ids = JSON.parse(readFileSync(join(HERE, 'ids.json'), 'utf8'))
const list = (type) => sim('list-sustainment-records', ids.functionId, '--type-key', type, '--current', '--limit', '1000').body.data.records

const items = list('item')
console.log('== 品目 → 読んだ XML（C2）')
for (const i of items) console.log(`  ${i.fields.nnf}/${i.fields.n_item} ← ${i.fields.arquivo}`)

console.log('== 入庫の行 → 規則の版と元の品目（C3）')
for (const e of list('entrada')) {
  for (const a of e.allocations ?? e.evidence?.allocations ?? []) {
    for (const l of a.lines ?? []) {
      const it = items.find((i) => i.fields.chave === l.fields.chave && String(i.fields.n_item) === String(l.fields.n_item))
      const read = [...(a.read ?? []), ...(l.norms?.read ?? [])].filter((r) => /^(mva|aliq|convenios|st_grupos|ufs_antecipacao)/.test(r.rule)).map((r) => `${r.rule} v${r.version}`)
      console.log(`  ${e.fields.data} ${it?.fields.nnf}/${l.fields.n_item} st=${flat(l.fields.st)} credito=${flat(l.fields.credito)} ap=${flat(l.fields.antecip)} ← item ${it?.id} 版 ${read.join(', ')}`)
    }
  }
}

console.log('== 納付 → 締めと、その月の行（C6）')
for (const f of list('fechamento')) {
  for (const a of f.allocations ?? f.evidence?.allocations ?? []) {
    for (const g of a.lines ?? []) console.log(`  ${f.fields.estab} ${f.fields.mes} ${g.fields.tributo} ${flat(g.fields.valor)} 期日 ${g.fields.vencimento} NF-e ${g.fields.nfe} ← 締め ${f.id}（${f.fields.fechado_em}）`)
  }
}
