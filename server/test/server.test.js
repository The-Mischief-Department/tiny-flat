import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createApp } from '../index.js'

const webDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'public')
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apt-'))
const listen = (app) => new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)) })

const { app, store } = createApp({ webDir, dataDir })
const srv = await listen(app)
const base = `http://127.0.0.1:${srv.address().port}`
after(() => { store.close(); srv.close(); fs.rmSync(dataDir, { recursive: true, force: true }) })

async function client(url = base, headers = {}) {
  const c = new Client({ name: 'test', version: '0' })
  await c.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers } }))
  return c
}
const call = async (c, name, args = {}) => {
  const r = await c.callTool({ name, arguments: args })
  const text = r.content[0].text
  let json = null
  try { json = JSON.parse(text) } catch { /* plain text */ }
  return { err: !!r.isError, text, json }
}

test('tools are listed', async () => {
  const c = await client()
  const names = (await c.listTools()).tools.map((t) => t.name)
  for (const n of ['get_apartment', 'create_furniture', 'add_item', 'update_item', 'mount_on_wall', 'undo', 'get_layout']) assert.ok(names.includes(n), n)
  await c.close()
})

test('apartment summary documents the coordinate system', async () => {
  const c = await client()
  const r = await call(c, 'get_apartment')
  assert.match(r.json.coordinate_system, /north/)
  assert.ok(r.json.rooms.length >= 5)
  await c.close()
})

test('create custom furniture, place it, hang it high on a wall, move it, undo', async () => {
  const c = await client()
  // a small wall shelf: back board + shelf slab
  const made = await call(c, 'create_furniture', {
    id: 'wall_shelf_test', name: 'Floating shelf', color: '#c9a36b',
    parts: [
      { min: [-24, 5, 0], max: [24, 6, 8] },
      { min: [-24, 0, 0], max: [24, 6, 1.5], color: '#8a6f57' },
    ],
  })
  assert.ok(!made.err, made.text)
  assert.equal(made.json.size_in.w, 48)
  assert.equal(made.json.size_in.d, 6)

  const added = await call(c, 'add_item', { cat: 'wall_shelf_test', x: 120, y: 90, elev: 60, mount_on_wall: true })
  assert.ok(!added.err, added.text)
  const it = added.json.added
  assert.equal(it.elev, 60)
  assert.equal(it.legal, true)

  const moved = await call(c, 'mount_on_wall', { uid: it.uid, front_faces: 'south', elev: 72 })
  if (!moved.err) { assert.equal(moved.json.mounted.elev, 72); assert.equal(moved.json.mounted.rot, 0) }

  const bad = await call(c, 'update_item', { uid: it.uid, x: -500, y: -500 })
  assert.ok(bad.err, 'moving outside the unit must be refused')

  const before = (await call(c, 'get_layout')).json.count
  const lo = await call(c, 'add_item', { cat: 'nightstand' })
  assert.ok(!lo.err, lo.text)
  assert.equal((await call(c, 'get_layout')).json.count, before + 1)
  assert.ok(!(await call(c, 'undo')).err)
  assert.equal((await call(c, 'get_layout')).json.count, before)
  await c.close()
})

test('mount a small piece on a support pillar', async () => {
  const c = await client()
  const apt = (await call(c, 'get_apartment')).json
  assert.ok(apt.columns.length >= 1)
  const col = apt.columns[0]
  const made = await call(c, 'create_furniture', { id: 'pillar_shelf_test', parts: [{ min: [-8, 0, 0], max: [8, 6, 1.5] }, { min: [-8, 5, 0], max: [8, 6, 14] }] })
  assert.ok(!made.err, made.text)
  const r = await call(c, 'add_item', { cat: 'pillar_shelf_test', x: col.center[0] + 40, y: col.center[1] + 20, mount_on_wall: true, surface: 'column', column_id: col.id, elev: 50 })
  assert.ok(!r.err, r.text)
  assert.equal(r.json.added.legal, true)
  assert.equal(r.json.added.elev, 50)
  const d = Math.hypot(r.json.added.x - col.center[0], r.json.added.y - col.center[1])
  assert.ok(Math.abs(d - (col.radius_in - 0.04 + 3)) < 0.05, `distance ${d}`)
  const m = await call(c, 'mount_on_wall', { uid: r.json.added.uid, surface: 'wall', front_faces: 'south' })
  if (!m.err) assert.match(m.json.on, /wall/)
  await c.close()
})

test('rejects unknown ids, built-in id clashes and bad boxes', async () => {
  const c = await client()
  assert.ok((await call(c, 'add_item', { cat: 'nope' })).err)
  assert.ok((await call(c, 'create_furniture', { id: 'bed_full', parts: [{ min: [0, 0, 0], max: [1, 1, 1] }] })).err)
  assert.ok((await call(c, 'create_furniture', { id: 'flat_one', parts: [{ min: [0, 0, 0], max: [10, 10, 0] }] })).err)
  await c.close()
})

test('viewer API: state, optimistic concurrency, undo of viewer edits', async () => {
  const s = await (await fetch(`${base}/api/state`)).json()
  const items = s.items.slice(1)
  const stale = await fetch(`${base}/api/items`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items, baseRev: s.rev - 1 }) })
  assert.equal(stale.status, 409)
  const okRes = await fetch(`${base}/api/items`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items, baseRev: s.rev }) })
  assert.equal(okRes.status, 200)
  const junk = await fetch(`${base}/api/items`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: [{ uid: 1 }], baseRev: (await okRes.json()).rev }) })
  assert.equal(junk.status, 400)
})

test('state survives a restart', async () => {
  store.flush()
  const again = createApp({ webDir, dataDir })
  assert.equal(again.store.state.rev, store.state.rev)
  assert.equal(again.store.state.items.length, store.state.items.length)
  assert.ok(again.store.state.custom.wall_shelf_test)
})

test('Cloudflare Access: requests without a valid assertion are refused, health stays open', async () => {
  const guarded = createApp({ webDir, dataDir: null, verify: async (t) => { if (t !== 'good') throw new Error('bad'); return { sub: 'x' } } })
  const g = await listen(guarded.app)
  const url = `http://127.0.0.1:${g.address().port}`
  assert.equal((await fetch(`${url}/healthz`)).status, 200)
  assert.equal((await fetch(`${url}/api/state`)).status, 401)
  assert.equal((await fetch(`${url}/api/state`, { headers: { 'cf-access-jwt-assertion': 'evil' } })).status, 403)
  assert.equal((await fetch(`${url}/api/state`, { headers: { 'cf-access-jwt-assertion': 'good' } })).status, 200)
  const noAuthMcp = await fetch(`${url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{}' })
  assert.equal(noAuthMcp.status, 401)
  const c = await client(url, { 'cf-access-jwt-assertion': 'good' })
  assert.ok((await c.listTools()).tools.length > 5)
  await c.close()
  g.close()
})

test('locked pieces refuse moves, wall mounting and deletion until unlocked', async () => {
  const c = await client()
  const added = await call(c, 'add_item', { cat: 'nightstand', x: 120, y: 90, locked: true })
  const uid = added.json.added.uid
  assert.equal(added.json.added.locked, true)
  for (const [tool, args] of [['update_item', { uid, x: 130 }], ['mount_on_wall', { uid }], ['remove_item', { uid }]]) {
    const r = await call(c, tool, args)
    assert.ok(r.err, tool)
    assert.match(r.text, /locked/)
  }
  const still = (await call(c, 'get_layout')).json.items.find((i) => i.uid === uid)
  assert.equal(still.x, 120)
  assert.equal(still.locked, true)
  assert.ok(!(await call(c, 'update_item', { uid, locked: false })).err)
  assert.ok(!(await call(c, 'update_item', { uid, x: 130 })).err)
  assert.ok(!(await call(c, 'remove_item', { uid })).err)
  await c.close()
})

test('viewer pushes cannot move or delete a locked piece', async () => {
  const c = await client()
  const uid = (await call(c, 'add_item', { cat: 'nightstand', x: 150, y: 60, locked: true })).json.added.uid
  const st = await (await fetch(`${base}/api/state`)).json()
  const moved = st.items.map((i) => (i.uid === uid ? { ...i, x: 200 } : i))
  let r = await fetch(`${base}/api/items`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: moved, baseRev: st.rev }) })
  assert.equal(r.status, 200)
  let now = await (await fetch(`${base}/api/state`)).json()
  assert.equal(now.items.find((i) => i.uid === uid).x, 150)
  r = await fetch(`${base}/api/items`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: now.items.filter((i) => i.uid !== uid), baseRev: now.rev }) })
  now = await (await fetch(`${base}/api/state`)).json()
  assert.ok(now.items.some((i) => i.uid === uid), 'locked piece restored')
  await call(c, 'update_item', { uid, locked: false })
  await call(c, 'remove_item', { uid })
  await c.close()
})

test('/api/config serves the Maps key only when configured', async () => {
  const none = await (await fetch(`${base}/api/config`)).json()
  assert.equal(none.mapsKey, null)
  const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'apt-cfg-'))
  const { app: app2, store: store2 } = createApp({ webDir, dataDir: d2, mapsKey: 'AIzaTESTKEY' })
  const s2 = await listen(app2)
  const cfg = await (await fetch(`http://127.0.0.1:${s2.address().port}/api/config`)).json()
  assert.equal(cfg.mapsKey, 'AIzaTESTKEY')
  store2.close(); s2.close(); fs.rmSync(d2, { recursive: true, force: true })
})
