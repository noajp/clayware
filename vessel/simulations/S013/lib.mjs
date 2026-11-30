// S013 のスクリプトが共有する、器の入口（CLI --profile sim）の呼び方。
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../..')

export function sim(command, ...args) {
  try {
    const out = execFileSync('node', [join(REPO, 'sdk/cli/clayware.mjs'), '--profile', 'sim', command, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
    return { ok: true, body: JSON.parse(out) }
  } catch (e) {
    return { ok: false, code: e.status, body: (e.stdout || '') + (e.stderr || '') }
  }
}
export const one = (s) => String(s).replace(/\s+/g, ' ')
export const show = (label, r, n = 600) => console.log(label, r.ok ? JSON.stringify(r.body.data).slice(0, n) : one(r.body).slice(0, 1500))
export const flat = (x) => (x && typeof x === 'object' ? x.amount + (x.currency ? ' ' + x.currency : x.unit ? ' ' + x.unit : '') : x)
