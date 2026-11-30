#!/usr/bin/env node
// 前の回の欠け（ELE_GAP-031 締め・ELE_GAP-032 日時の計算）を、S004 の台帳で確かめ直す。
// 器の入口（CLI --profile sim、area sustainment のコマンドだけ）で流す。
// 使い方: node vessel/simulations/S005/recheck-s004.mjs <step>
//   redefine  S004 の機能を下書きに戻し、日時の計算の射影と締め（closings）を足して公開し直す
//   time      日時の計算の射影を読む（ELE_GAP-032：C1・C2・C5）
//   close     Clay が 10-26〜11-25 を締めようとする（ELE_GAP-031：C6）
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sim } from '../S004/run.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const S004 = join(HERE, '../S004')
const FN = JSON.parse(readFileSync(join(S004, 'ids.json'), 'utf8')).functionId
const show = (label, r, n = 3000) => console.log(label, r.ok ? JSON.stringify(r.body.data).slice(0, n) : r.body.slice(0, 1500))

// 幅と遅刻の境を、値 window_before・window_after・late_grace と始まりの時刻から式で出す（FDE の書いた幅の端の文字を使わない）
const ZERO = 'minutesBetween(in_at, in_at)'
const timeView = {
  key: 'recheck_time',
  label: '確かめ直し：日時の計算（ELE_GAP-032）',
  type: 'attendance',
  columns: {
    emp: 'emp_code',
    date: 'date',
    worked: `punches >= 2 ? minutesBetween(in_at, out_at) : ${ZERO}`,
    ot: `punches >= 2 ? max(floorTo(minutesBetween(in_at, out_at) - shift_length, ot_step), ${ZERO}) : ${ZERO}`,
    punches_by_expr: 'count(punch.filter(p, p.emp_code == emp_code && p.at >= addMinutes(roster.start_at, -window_before) && p.at <= addMinutes(addMinutes(roster.start_at, shift_length), window_after)))',
    late_by_expr: 'punches >= 1 && in_at > addMinutes(roster.start_at, late_grace)',
  },
}
const closing = {
  key: 'cycle',
  label: 'サイクルの締め（人事）',
  types: ['attendance', 'leave', 'punch_fix', 'ot_request'],
  role: 'owner',
  requires: ['confirmed'],
  views: ['payroll_export'],
}

const steps = {
  redefine() {
    const def = JSON.parse(readFileSync(join(S004, 'function.json'), 'utf8'))
    const views = [...def.views.filter((v) => v.key !== timeView.key), timeView]
    show('draft', sim('set-sustainment-function-status', FN, '--status', 'draft'), 100)
    show('update', sim('update-sustainment-function', FN, '--json', JSON.stringify({ views, closings: [closing] })), 300)
    show('publish', sim('set-sustainment-function-status', FN, '--status', 'published'), 300)
  },
  time() {
    const r = sim('get-sustainment-projection', FN, '--view', 'recheck_time', '--day', '2026-11-25')
    if (!r.ok) return show('recheck_time', r)
    for (const row of r.body.data.view.rows ?? []) {
      const c = row.columns
      console.log(c.emp, c.date, row.stage, 'worked', c.worked?.amount, 'ot', c.ot?.amount, 'punches', c.punches_by_expr, 'late', c.late_by_expr)
    }
    console.log('undecided', JSON.stringify(r.body.data.view.undecided ?? []).slice(0, 1500))
  },
  close() {
    show('close (Clay)', sim('close-sustainment-period', FN, '--closing', 'cycle', '--from', '2026-10-26', '--to', '2026-11-25', '--note', 'S005 の確かめ直し：Clay が締めようとする'))
    show('closings', sim('list-sustainment-closings', FN), 1500)
  },
}
const step = process.argv[2]
if (!steps[step]) { console.error(`step: ${Object.keys(steps).join(' | ')}`); process.exit(1) }
steps[step]()
