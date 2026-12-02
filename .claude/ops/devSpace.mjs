//
// The Space the dev loop works in.
//
// It lives in the database (dev_control.activity_space_id) rather than in each
// script, so moving the dev work to another Space is one row, not a hunt
// through the ops folder for a uuid that went stale with the Space it named.
//
// Usage:
//   import { devSpace, devSpaceId } from './devSpace.mjs'
//   const { control, space } = await devSpace((path) => rest(path))
//   const space = await devSpaceId(url, serviceKey)

/** dev_control's row and the Space it names. `get` answers a PostgREST path
 *  with its rows. A row that says no Space yet gives its Domain's. */
export async function devSpace(get) {
  const [control] = await get('dev_control?id=eq.1&select=*')
  if (control?.activity_space_id) return { control, space: control.activity_space_id }
  const [domain] = control?.domain_id
    ? await get(`domains?id=eq.${control.domain_id}&select=activity_space_id`)
    : []
  return { control: control ?? null, space: domain?.activity_space_id ?? null }
}

export async function devSpaceId(url, key) {
  const { space } = await devSpace(async (path) => {
    const res = await fetch(`${url}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
    if (!res.ok) throw new Error(`${path.split('?')[0]}: ${res.status} ${await res.text()}`)
    return res.json()
  })
  if (!space) throw new Error('dev_control.activity_space_id is not set — set it to the dev Space')
  return space
}

const PAGE = 1000

/** Every row of a listing, read page by page in the order of `key` (the API
 *  cuts a listing at its own limit without saying so). */
export async function readAll(get, path, key = 'id') {
  const rows = []
  for (;;) {
    const page = await get(`${path}&order=${key}.asc&limit=${PAGE}&offset=${rows.length}`)
    rows.push(...page)
    if (page.length < PAGE) return rows
  }
}
