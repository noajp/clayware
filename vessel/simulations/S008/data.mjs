#!/usr/bin/env node
// S008 の試験のデータ（scenario.md「試験のデータ」）を、届く形の CSV に書き出す。
// 使い方: node vessel/simulations/S008/data.mjs  → data/*.csv
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const DATA = join(HERE, 'data')
mkdirSync(DATA, { recursive: true })

// 職員番号・資格（取得の日）・AFGSU 2・Incendie（null は記録がない）
const STAFF = [
  ['M101', 'Diplôme IDE', '2009-07-03', '2024-03-12', '2026-05-20'],
  ['M102', 'Diplôme IDE', '2016-07-08', '2022-12-20', '2026-06-03'],
  ['M103', 'Diplôme IDE', '2019-07-05', '2025-02-04', '2026-09-15'],
  ['M104', 'Diplôme IDE', '2012-07-06', '2023-06-26', '2026-04-08'],
  ['M201', 'Diplôme AS', '2011-06-24', '2024-09-30', '2026-03-25'],
  ['M202', 'Diplôme AS', '2018-06-29', '2025-11-17', '2026-07-07'],
  ['M203', 'Diplôme AS', '2020-07-03', '2025-06-02', '2025-12-31'],
  ['M204', 'Diplôme AS', '2014-06-27', '2024-01-22', '2026-10-14'],
  ['M205', 'Diplôme AS', '2021-07-02', '2023-10-09', '2026-01-29'],
  ['M206', 'Diplôme AS', '2008-06-27', '2025-03-17', '2026-02-05'],
  ['M207', 'Diplôme AS', '2017-06-30', '2022-10-03', null],
  ['M208', 'Diplôme AS', '2015-07-03', '2024-05-06', '2026-01-31'],
  ['M209', 'Diplôme AS', '2022-07-01', '2025-09-08', '2026-08-19'],
  ['M210', 'Diplôme AS', '2013-06-28', '2024-11-25', '2026-11-04'],
  ['M211', 'Diplôme AS', '2019-06-28', '2023-12-11', '2026-05-06'],
  ['M212', 'Diplôme AS', '2010-07-02', '2025-04-14', '2026-09-29'],
  ['M213', 'Diplôme AS', '2023-06-30', '2024-07-01', '2026-03-18'],
]

const certRows = (list, source) => list.flatMap(([m, dip, dipOn, afgsu, inc]) => [
  [m, dip, dipOn, source], ...(afgsu ? [[m, 'AFGSU 2', afgsu, source]] : []), ...(inc ? [[m, 'Incendie', inc, source]] : []),
])
const csv = (head, rows) => [head.join(','), ...rows.map((r) => r.join(','))].join('\n') + '\n'
const CERT_HEAD = ['Matricule', 'Qualification', "Date d'obtention", 'Source']

const files = {
  'registre-2026-12-01.csv': csv(CERT_HEAD, certRows(STAFF, 'registre')),
  'registre-2026-12-11.csv': csv(CERT_HEAD, [['M102', 'AFGSU 2', '2026-12-10', 'registre']]),
  'agence-2026-12-19.csv': csv(CERT_HEAD, certRows([['T901', 'Diplôme AS', '2015-07-03', '2025-05-12', '2026-10-01']], 'agence')),
  'roster-2026-12-18.csv': csv(['Date', 'Poste', 'Matricule'], [
    ['2026-12-31', 'Matin', 'M101 M102 M201 M202 M205 M206 M209'],
    ['2026-12-31', 'Soir', 'M103 M204 M210 M211 M212'],
    ['2026-12-31', 'Nuit', 'M203 M207'],
    ['2027-01-01', 'Matin', 'M101 M104 M201 M202 M204 M205 M206'],
    ['2027-01-01', 'Soir', 'M102 M209 M210 M212 M213'],
    ['2027-01-01', 'Nuit', 'M203 M208'],
  ].flatMap(([d, p, ms]) => ms.split(' ').map((m) => [d, p, m]))),
}
for (const [name, text] of Object.entries(files)) {
  writeFileSync(join(DATA, name), text)
  console.log(name, text.trim().split('\n').length - 1, 'rows')
}
