import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildWorld, obbPoly, isValidPlacement, isValidItem, itemPolys, swingConflicts, sweepMove, clearances, satDepth, rectPoly, fmtFtIn } from './geometry.js'

const load = (n) => JSON.parse(readFileSync(new URL(`../public/${n}`, import.meta.url)))
const spec = load('apartment_spec.json')
const catalog = Object.fromEntries(load('furniture_catalog.json').items.map((c) => [c.id, c]))
const layout = load('default_layout.json').items
const world = buildWorld(spec)

test('SAT basics', () => {
  assert.equal(satDepth(rectPoly(0, 0, 10, 10), rectPoly(20, 0, 30, 10)), 0)
  assert.ok(satDepth(rectPoly(0, 0, 10, 10), rectPoly(5, 0, 15, 10)) > 4.9)
})

test('every default-layout item is legal (inside envelope, clear of walls/fixtures/columns)', () => {
  layout.forEach((it, i) => {
    const c = catalog[it.cat]
    assert.ok(isValidItem(world, { ...c, ...it }), `#${i} ${it.cat} at ${it.x},${it.y} is illegal`)
  })
})

test('furniture cannot be dragged through an exterior wall or out the entry', () => {
  const item = { x: 100, y: 128, w: 84, d: 36, rot: 0 }
  const r = sweepMove(world, item, -500, 128) // push far past the west glass
  assert.ok(r.x >= 40, `stopped at x=${r.x}`)
  assert.ok(isValidPlacement(world, obbPoly(r.x, r.y, item.w, item.d, item.rot)))
  const g = { x: 300, y: 130, w: 30, d: 30, rot: 0 }
  const out = sweepMove(world, g, 900, 130) // toward the entry door and beyond
  assert.ok(out.x < 365, `escaped the unit: x=${out.x}`)
})

test('a fast drag cannot tunnel through a thin partition', () => {
  const item = { x: 120, y: 230, w: 20, d: 20, rot: 0 } // Bedroom #1, bathroom wall to the east
  const r = sweepMove(world, item, 330, 230)
  assert.ok(isValidPlacement(world, obbPoly(r.x, r.y, 20, 20, 0)))
  assert.ok(r.x < 150, `crossed into the bathroom: x=${r.x}`)
})

test('clearance reports wall distance', () => {
  const item = { x: 18.6, y: 222, w: 48, d: 24, rot: 90 }
  const c = clearances(world, item, [])
  assert.ok(c.back.dist < 1.5, `back should touch the window wall, got ${c.back.dist}`)
  assert.ok(c.front.dist > 20)
})

test('ft-in formatting', () => {
  assert.equal(fmtFtIn(142), '11\'-10"')
})

test('L-shaped sectional: two rectangles, concave corner stays usable, still cannot cross walls', () => {
  const L = { shape: 'L', arm: 36, w: 104, d: 84, rot: 0, x: 100, y: 100 }
  assert.equal(itemPolys(L).length, 2)
  // a point inside the L's empty corner (front-right) must not count as occupied
  const corner = obbPoly(100 + 40, 100 - 30, 10, 10, 0)
  assert.equal(itemPolys(L).some((p) => satDepth(p, corner) > 0.05), false)
  const r = sweepMove(world, { ...L, x: 120, y: 100 }, -400, 100)
  assert.ok(isValidItem(world, { ...L, x: r.x, y: r.y }) && r.x > 40, `L went through the wall: x=${r.x}`)
})

test('clearance sees a wall behind the item instead of jumping over it into the next room', () => {
  // Bedroom #1 bed, headboard against the north wall
  const bed = { ...catalog.bed_full, x: 88, y: 256, rot: 0 }
  const c = clearances(world, bed, [])
  assert.ok(c.back.dist < 1, `back should touch the wall, got ${c.back.dist} (${c.back.blocker})`)
})

test('bedroom #1 presets are all legal and keep clear of the door swing', () => {
  const { presets } = load('bedroom1_presets.json')
  assert.ok(presets.length > 0)
  for (const p of presets) for (const it of p.items) {
    const item = { ...catalog[it.cat], ...it }
    assert.ok(isValidItem(world, item), `${p.id}: ${it.cat} at ${it.x},${it.y} is illegal`)
    assert.deepEqual(swingConflicts(world, itemPolys(item)), [], `${p.id}: ${it.cat} blocks a door swing`)
  }
})

test('wall mounting: flush back to a wall, rotated to face the room, legal', async () => {
  const { snapToWall, rotFacing } = await import('./geometry.js')
  assert.equal(rotFacing([0, -1]), 0)
  assert.equal(rotFacing([1, 0]), 90)
  assert.equal(rotFacing([0, 1]), 180)
  assert.equal(rotFacing([-1, 0]), 270)
  const shelf = { ...catalog.shelf_tall, x: 120, y: 90, rot: 0, elev: 48 }
  const r = snapToWall(world, shelf, { near: [120, 90] })
  assert.ok(r, 'found a wall')
  assert.ok(isValidItem(world, { ...shelf, ...r }), 'snapped spot is legal')
  const c = clearances(world, { ...shelf, ...r }, [])
  assert.ok(c.back.dist < 0.5, `back should touch the wall, got ${c.back.dist}`)
})

test('items mounted high clear fixtures below them', async () => {
  const { FIXTURE_CLEARANCE_IN } = await import('./geometry.js')
  const fx = world.obstacles.find((o) => o.kind === 'fixture')
  assert.ok(fx)
  const cx = (fx.bbox[0] + fx.bbox[2]) / 2, cy = (fx.bbox[1] + fx.bbox[3]) / 2
  const low = { w: 8, d: 8, h: 8, x: cx, y: cy, rot: 0, elev: 0 }
  const high = { ...low, elev: FIXTURE_CLEARANCE_IN }
  assert.ok(!isValidItem(world, low), 'floor item cannot sit inside a fixture')
  assert.ok(isValidItem(world, high), 'a high item can hang over it')
})

test('pillar mounting: back tangent to the round column, front facing away, legal', async () => {
  const { snapToColumn, snapToSurface } = await import('./geometry.js')
  const col = spec.columns[0]
  const piece = { w: 12, d: 6, h: 20, x: 0, y: 0, rot: 0, elev: 48, kind: 'cabinet' }
  const near = [col.center[0] + 60, col.center[1] + 30]
  const r = snapToColumn(world, piece, { near, columnId: col.id })
  assert.ok(r, 'found a spot on the pillar')
  assert.ok(isValidItem(world, { ...piece, ...r }), 'spot is legal')
  const dist = Math.hypot(r.x - col.center[0], r.y - col.center[1])
  assert.ok(Math.abs(dist - (col.radius - 0.04 + 3)) < 0.01, `tangent distance, got ${dist}`)
  // the piece's back direction must point at the pillar centre
  const a = (r.rot * Math.PI) / 180
  const back = [-Math.sin(a), Math.cos(a)]
  const toCol = [(col.center[0] - r.x) / dist, (col.center[1] - r.y) / dist]
  assert.ok(back[0] * toCol[0] + back[1] * toCol[1] > 0.999, 'back faces the pillar')
  const any = snapToSurface(world, piece, { near, surface: 'column', columnId: col.id })
  assert.equal(any.on, `pillar ${col.id}`)
})
