#!/usr/bin/env node
// S014 の届くもの（scenario「試験のデータ」）を data/ に書き出す：台帳の CSV、オドメーターの CSV、
// 不具合の報告、TMS の割り当て、外の整備会社の請求書の PDF。台帳から Clay が作る行（点検の項目・CoF・Licence disc）もここで組む。
// 使い方: node vessel/simulations/S014/data.mjs
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const DATA = join(HERE, 'data')

export const REGISTER = [
  ['V01', 'KT 41 MW GP', 'HEAVY', 8500, '2026-10-02', 196300, '2025-12-15', '2027-05-31'],
  ['V02', 'KT 58 NB GP', 'HEAVY', 8500, '2026-09-15', 141200, '2025-12-10', '2027-04-30'],
  ['V03', 'LC 07 RZ GP', 'HEAVY', 8500, '2026-08-20', 240100, '2026-04-08', '2027-02-28'],
  ['V04', 'LD 63 PX GP', 'HEAVY', 8500, '2026-11-02', 87500, '2026-06-18', '2027-08-31'],
  ['V05', 'JX 29 HS GP', 'LIGHT', 3000, '2026-03-05', 62000, '', '2026-11-30'],
  ['V06', 'JY 84 FD GP', 'LIGHT', 3000, '2026-06-22', 33800, '', '2026-11-05'],
  ['V07', 'KR 16 VT GP', 'LIGHT', 3000, '2026-01-12', 104500, '', '2027-06-30'],
  ['V08', 'LB 92 GC GP', 'LIGHT', 3000, '2026-09-01', 80200, '', '2027-10-31'],
]
const FLEET = REGISTER.map((r) => r[0])
export const ODO = [
  ['2026-12-01 04:30', '2026-11-30', [199950, 152300, 258900, 90120, 70350, 41200, 112800, 86900]],
  ['2026-12-08 07:00', '2026-12-07', [201780, 153900, 260350, 91950, 71420, 41890, 114100, 88410]],
  ['2026-12-15 07:00', '2026-12-14', [203410, 154620, 261480, 93700, 72310, 43050, 115000, 0]],
  ['2027-01-01 07:00', '2026-12-31', [207020, 158450, 265310, 97480, 74100, 46020, 117300, 91630]],
]
export const DEFECTS = [
  ['D1', '2026-12-03 06:10', 'V04', 'DR-07', 'Brakes', 'Air leak at rear brake chamber'],
  ['D2', '2026-12-07 05:50', 'V05', 'DR-12', 'Mirrors', 'Left mirror glass cracked'],
]
export const TMS = [
  ['2026-12-01 05:00', '2026-12-01', 'R01 V01 DR-01、R02 V02 DR-02、R03 V03 DR-03、R04 V04 DR-07、R05 V05 DR-12、R06 V06 DR-06、R07 V07 DR-05、R08 V08 DR-08'],
  ['2026-12-03 05:00', '2026-12-03', 'R04 V04 DR-07、R07 V07 DR-05'],
  ['2026-12-09 05:00', '2026-12-09', 'R02 V02 DR-02、R03 V03 DR-03'],
  ['2026-12-10 05:00', '2026-12-10', 'R02 V02 DR-02、R03 V03 DR-03'],
]
const csv = (rows) => rows.map((r) => r.join(',')).join('\n') + '\n'
export const file = {
  register: 'Fleet_Register_2026-12-01.csv',
  odo: (day) => `telematics_odometer_${day}.csv`,
  defect: (no) => `prestart_defect_${no}.csv`,
  tms: (day) => `tms_assignments_${day}.csv`,
  invoice: 'INV-77815.pdf',
}
// Clay が台帳から作る行
export const checkRows = () => REGISTER.flatMap((r) => (r[2] === 'HEAVY' ? ['SERVICE', 'COF', 'LICENCE'] : ['SERVICE', 'LICENCE']).map((item) => ({ 'Fleet No': r[0], Item: item })))
export const cofRows = () => REGISTER.filter((r) => r[6]).map((r) => ({ 'Fleet No': r[0], 'CoF Test Date': r[6], Result: 'Pass' }))
export const licenceRows = (day) => REGISTER.map((r) => ({ 'Fleet No': r[0], 'Licence Expiry': r[7], 'Recorded On': day }))

// 最小の PDF（テキストだけ）
function pdf(lines) {
  const content = ['BT', '/F1 11 Tf', '50 780 Td', '14 TL', ...lines.map((l) => `(${l.replace(/([()\\])/g, '\\$1')}) '`), 'ET'].join('\n')
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
  ]
  let out = '%PDF-1.4\n'
  const offs = []
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const x = Buffer.byteLength(out)
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(DATA, { recursive: true })
  writeFileSync(join(DATA, file.register), csv([['Fleet No', 'Registration', 'Class', 'GVM', 'Last Service Date', 'Last Service Odometer', 'CoF Test Date', 'Licence Expiry'], ...REGISTER]))
  for (const [, day, vals] of ODO) writeFileSync(join(DATA, file.odo(day)), csv([['Date', 'Fleet No', 'Odometer'], ...vals.map((v, i) => [day, FLEET[i], v])]))
  for (const d of DEFECTS) writeFileSync(join(DATA, file.defect(d[0])), csv([['Report No', 'Reported At', 'Fleet No', 'Driver No', 'Item', 'Description'], d]))
  for (const [, day, list] of TMS) writeFileSync(join(DATA, file.tms(day)), csv([['Date', 'Route', 'Fleet No', 'Driver No'], ...list.split('、').map((x) => [day, ...x.split(' ')])]))
  writeFileSync(join(DATA, file.invoice), pdf([
    '[FICTITIOUS] Ekurhuleni Drivetrain Services CC', 'VAT Reg No 4999999999 (fictitious)', 'TAX INVOICE', '',
    'Invoice No: INV-77815', 'Invoice Date: 2026-12-18', 'Received: 2026-12-18',
    'To: [FICTITIOUS] Highveld Route Logistics (Pty) Ltd, Germiston', 'Your Ref / Job Card: JC-2415', '',
    'Description: Clutch kit replacement, KR 16 VT GP', '',
    'Subtotal (excl. VAT): R 18,950.00', 'VAT 15%: R 2,842.50', 'Total (incl. VAT): R 21,792.50',
  ]))
  console.log('data/ written')
}
