// Pure 2D plan geometry (inches). No React / three imports so it is unit-testable in node.
// Plan coordinates: x east, y north (origin = outer SW glass corner), same as spec/apartment_spec.json.

export const EPS = 0.05 // penetration (in) tolerated before two shapes count as colliding

export const rectPoly = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]

export function obbPoly(cx, cy, w, d, rotDeg) {
  const a = (rotDeg * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  const hw = w / 2
  const hd = d / 2
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c])
}

const bboxOf = (p) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [x, y] of p) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
  return [x0, y0, x1, y1]
}

/** SAT between two convex polygons -> minimum penetration depth (0 when separated). */
export function satDepth(A, B) {
  let min = Infinity
  for (const P of [A, B]) {
    for (let i = 0; i < P.length; i++) {
      const [x1, y1] = P[i]
      const [x2, y2] = P[(i + 1) % P.length]
      let nx = y2 - y1
      let ny = x1 - x2
      const len = Math.hypot(nx, ny)
      if (len < 1e-9) continue
      nx /= len; ny /= len
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity
      for (const [x, y] of A) { const p = x * nx + y * ny; a0 = Math.min(a0, p); a1 = Math.max(a1, p) }
      for (const [x, y] of B) { const p = x * nx + y * ny; b0 = Math.min(b0, p); b1 = Math.max(b1, p) }
      const o = Math.min(a1, b1) - Math.max(a0, b0)
      if (o <= 0) return 0
      min = Math.min(min, o)
    }
  }
  return min === Infinity ? 0 : min
}

/** Footprint polygons of an item (an L-shaped sectional is two rectangles). Local +y is the back. */
export function itemPolys(item, x = item.x, y = item.y, rot = item.rot) {
  if (item.shape !== 'L') return [obbPoly(x, y, item.w, item.d, rot)]
  const t = item.arm || 36
  const hw = item.w / 2
  const hd = item.d / 2
  const a = (rot * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  const parts = [[-hw, hd - t, hw, hd], [-hw, -hd, -hw + t, hd - t]] // back run + chaise on the local-left
  return parts.map(([x0, y0, x1, y1]) =>
    [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([px, py]) => [x + px * c - py * s, y + px * s + py * c]))
}

const circlePoly = (cx, cy, r, n = 20) =>
  Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)])

/** Build the collision world from the geometry spec. */
export function buildWorld(spec) {
  const obstacles = []
  const add = (poly, label, kind) => obstacles.push({ poly, bbox: bboxOf(poly), label, kind })
  for (const w of spec.walls) add(rectPoly(...w.rect), `${w.category} wall`, 'wall')
  for (const w of spec.windows) add(rectPoly(...w.rect), `window ${w.id}`, 'window')
  for (const c of spec.columns) add(circlePoly(c.center[0], c.center[1], c.radius), 'column', 'column')
  for (const f of spec.fixtures) if (f.kind !== 'closet_shelf') add(rectPoly(...f.rect), f.note || f.kind, 'fixture')

  // area furniture may occupy (floors) plus wall/window/door rects, so only the *outside* is excluded here;
  // walls themselves are rejected by the obstacle test.
  const walkable = []
  for (const r of spec.rooms) for (const q of r.rects) walkable.push(q)
  for (const w of spec.walls) walkable.push(w.rect)
  for (const w of spec.windows) walkable.push(w.rect)
  for (const d of spec.doors) walkable.push(d.opening)

  const swings = spec.doors.map((d) => {
    const [hx, hy] = d.hinge
    const ux = d.closed_end[0] - hx
    const uy = d.closed_end[1] - hy
    const a0 = Math.atan2(uy, ux)
    const sign = ux * (d.open_end[1] - hy) - uy * (d.open_end[0] - hx) > 0 ? 1 : -1
    const pts = [[hx, hy]]
    for (let i = 0; i <= 12; i++) {
      const a = a0 + (sign * Math.PI / 2 * i) / 12
      pts.push([hx + Math.cos(a) * d.width, hy + Math.sin(a) * d.width])
    }
    return { id: d.id, name: d.name, hinge: d.hinge, width: d.width, poly: pts }
  })
  return { obstacles, walkable, swings, spec }
}

/** Pieces mounted at least this high (inches) clear the kitchen/bath fixtures and counters beneath them. */
export const FIXTURE_CLEARANCE_IN = 36

export function firstHit(world, poly, elev = 0) {
  const b = bboxOf(poly)
  for (const o of world.obstacles) {
    if (elev >= FIXTURE_CLEARANCE_IN && o.kind === 'fixture') continue
    if (o.bbox[2] < b[0] || o.bbox[0] > b[2] || o.bbox[3] < b[1] || o.bbox[1] > b[3]) continue
    if (satDepth(poly, o.poly) > EPS) return o
  }
  return null
}

const inRect = (x, y, r, t) => x >= r[0] - t && x <= r[2] + t && y >= r[1] - t && y <= r[3] + t

/** Whole footprint must stay on the apartment's floor/wall area (prevents leaving through the entry door). */
export function insideEnvelope(world, poly) {
  const pts = []
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i]
    const [x2, y2] = poly[(i + 1) % poly.length]
    const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 3))
    for (let k = 0; k < n; k++) pts.push([x1 + ((x2 - x1) * k) / n, y1 + ((y2 - y1) * k) / n])
  }
  return pts.every(([x, y]) => world.walkable.some((r) => inRect(x, y, r, 0.3)))
}

export const isValidPlacement = (world, poly, elev = 0) => !firstHit(world, poly, elev) && insideEnvelope(world, poly)
export const isValidItem = (world, item, x = item.x, y = item.y, rot = item.rot) =>
  itemPolys(item, x, y, rot).every((p) => isValidPlacement(world, p, item.elev || 0))

/** Move toward (tx,ty) in <=2in steps, sliding along axes, stopping before any wall. Returns the reached centre. */
export function sweepMove(world, item, tx, ty) {
  let { x, y } = item
  const dist = Math.hypot(tx - x, ty - y)
  const steps = Math.max(1, Math.ceil(dist / 2))
  const dx = (tx - x) / steps
  const dy = (ty - y) / steps
  const ok = (nx, ny) => isValidItem(world, item, nx, ny, item.rot)
  for (let i = 0; i < steps; i++) {
    if (ok(x + dx, y + dy)) { x += dx; y += dy }
    else if (dx !== 0 && ok(x + dx, y)) x += dx
    else if (dy !== 0 && ok(x, y + dy)) y += dy
    else break
  }
  return { x, y }
}

/** Nearest valid centre to the item's current one within `radius`, or null. Used after rotate / resize. */
export function nearestValid(world, item, radius = 8) {
  const test = (x, y) => isValidItem(world, item, x, y, item.rot)
  if (test(item.x, item.y)) return { x: item.x, y: item.y }
  for (let r = 0.5; r <= radius; r += 0.5) {
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * 2 * Math.PI
      const x = item.x + Math.cos(a) * r
      const y = item.y + Math.sin(a) * r
      if (test(x, y)) return { x, y }
    }
  }
  return null
}

const COMPASS = { north: [0, 1], east: [1, 0], south: [0, -1], west: [-1, 0] }

/** Rotation (deg) that makes an item's FRONT face along room-normal n (so its back is against the wall). Rot 0 faces south. */
export const rotFacing = (n) => ((Math.round((Math.atan2(n[0], -n[1]) * 180) / Math.PI) % 360) + 360) % 360

/**
 * Mount an item flush against the nearest wall face that is open on the room side, back to the wall.
 * `near` = [x, y] to measure "nearest" from (defaults to the item's centre); `frontFaces` restricts to one
 * compass direction (the way the piece's front points, e.g. 'south' = on a north wall). Returns {x,y,rot,wall} or null.
 */
export function snapToWall(world, item, { near, frontFaces } = {}) {
  const [nx0, ny0] = near || [item.x, item.y]
  const want = frontFaces ? [COMPASS[frontFaces]] : Object.values(COMPASS)
  let best = null
  for (const o of world.obstacles) {
    if (o.kind !== 'wall') continue
    const [x0, y0, x1, y1] = o.bbox
    const faces = [
      { n: [0, 1], a: [x0, y1], b: [x1, y1] }, // face toward +y (north) -> piece front faces north
      { n: [0, -1], a: [x0, y0], b: [x1, y0] },
      { n: [1, 0], a: [x1, y0], b: [x1, y1] },
      { n: [-1, 0], a: [x0, y0], b: [x0, y1] },
    ]
    for (const f of faces) {
      if (!want.some((w) => w[0] === f.n[0] && w[1] === f.n[1])) continue
      const rot = rotFacing(f.n)
      const horizontal = f.n[0] === 0
      const half = (horizontal ? item.w : item.w) / 2 // item width runs along the wall
      const lo = horizontal ? f.a[0] : f.a[1]
      const hi = horizontal ? f.b[0] : f.b[1]
      const t0 = horizontal ? nx0 : ny0
      // slide along the wall toward the requested point, keeping the whole width on this face when it fits
      const along = hi - lo >= item.w ? Math.min(Math.max(t0, lo + half), hi - half) : (lo + hi) / 2
      const off = item.d / 2 + 0.02 // flush: depth runs perpendicular to the wall (local +y = back)
      const x = horizontal ? along : f.a[0] + f.n[0] * off
      const y = horizontal ? f.a[1] + f.n[1] * off : along
      if (!isValidItem(world, item, x, y, rot)) continue
      const dist = Math.hypot(x - nx0, y - ny0)
      if (!best || dist < best.dist) best = { x, y, rot, dist, wall: `wall, front faces ${Object.entries(COMPASS).find(([, v]) => v[0] === f.n[0] && v[1] === f.n[1])[0]}` }
    }
  }
  if (!best) return null
  const { dist, ...r } = best
  return { ...r, on: r.wall }
}

const rotFacingExact = (n) => Math.round((((Math.atan2(n[0], -n[1]) * 180) / Math.PI) % 360 + 360) % 360 * 100) / 100 % 360

/**
 * Mount an item against a round support pillar: its flat back sits tangent to the cylinder, front facing away from it.
 * Faces the room point `near` by default (so it hangs on the side you are looking from); `frontFaces` fixes a compass side;
 * `columnId` picks a specific pillar (see spec.columns). Returns {x, y, rot, on} or null.
 */
export function snapToColumn(world, item, { near, frontFaces, columnId } = {}) {
  const [nx0, ny0] = near || [item.x, item.y]
  let best = null
  for (const col of world.spec.columns || []) {
    if (columnId && col.id !== columnId) continue
    const [cx, cy] = col.center
    const toward = Math.atan2(ny0 - cy, nx0 - cx)
    const angles = frontFaces
      ? [Math.atan2(COMPASS[frontFaces][1], COMPASS[frontFaces][0])]
      : [toward, ...Array.from({ length: 36 }, (_, i) => (i * Math.PI) / 18)]
    for (const a of angles) {
      const n = [Math.cos(a), Math.sin(a)]
      const off = col.radius - 0.04 + item.d / 2 // back face tangent to the pillar (0.04 in inside the 20-gon collision shape)
      const x = cx + n[0] * off
      const y = cy + n[1] * off
      const rot = rotFacingExact(n)
      if (!isValidItem(world, item, x, y, rot)) continue
      const dist = Math.hypot(x - nx0, y - ny0)
      if (!best || dist < best.dist) best = { x, y, rot, dist, on: `pillar ${col.id}` }
    }
  }
  if (!best) return null
  const { dist, ...r } = best
  return r
}

/** Nearest legal mounting spot on a wall and/or a pillar. surface: 'wall' | 'column' | 'any' (default). */
export function snapToSurface(world, item, { near, frontFaces, surface = 'any', columnId } = {}) {
  const o = { near, frontFaces }
  const at = near || [item.x, item.y]
  const cands = []
  if (surface !== 'column') { const w = snapToWall(world, item, o); if (w) cands.push(w) }
  if (surface !== 'wall') { const c = snapToColumn(world, item, { ...o, columnId }); if (c) cands.push(c) }
  cands.sort((a, b) => Math.hypot(a.x - at[0], a.y - at[1]) - Math.hypot(b.x - at[0], b.y - at[1]))
  return cands[0] || null
}

export const sideDirs = (rotDeg) => {
  const a = (rotDeg * Math.PI) / 180
  const c = Math.cos(a), s = Math.sin(a)
  return { front: [s, -c], back: [-s, c], right: [c, s], left: [-c, -s] }
}

/** Free distance on each side of an item: sweep outward until it would touch a wall/fixture/other furniture.
 *  Scans the whole path (a far-end test alone can jump over a thin wall) and ignores pieces already
 *  tucked into this one (a desk chair), which would otherwise block every direction. */
export function clearances(world, item, others, cap = 168) {
  const base = itemPolys(item)
  const out = {}
  const apart = others
    .map((f) => ({ f, polys: itemPolys(f) }))
    .filter(({ polys }) => !polys.some((q) => base.some((p) => satDepth(p, q) > EPS)))
  const hitAt = (t, [dx, dy]) => {
    for (const poly of base) {
      const p = poly.map(([x, y]) => [x + dx * t, y + dy * t])
      const o = firstHit(world, p)
      if (o) return { label: o.label }
      if (!insideEnvelope(world, p)) return { label: 'outside the unit' }
      for (const { f, polys } of apart) for (const q of polys) if (satDepth(p, q) > EPS) return { label: f.name }
    }
    return null
  }
  const STEP = 1.5
  for (const [side, dir] of Object.entries(sideDirs(item.rot))) {
    let hit = null
    let tHit = cap
    for (let t = STEP; t <= cap; t += STEP) {
      hit = hitAt(t, dir)
      if (hit) { tHit = t; break }
    }
    if (!hit) { out[side] = { dist: cap, open: true, blocker: null, dir }; continue }
    let lo = Math.max(0, tHit - STEP)
    let hi = tHit
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) / 2
      const h = hitAt(mid, dir)
      if (h) { hi = mid; hit = h } else lo = mid
    }
    out[side] = { dist: Math.max(0, lo), open: false, blocker: hit.label, dir }
  }
  return out
}

export function swingConflicts(world, polys) {
  return world.swings.filter((s) => polys.some((p) => satDepth(p, s.poly) > 1.0)).map((s) => s.name)
}

/** Spiral search for a free spot near (px,py). */
export function findFreeSpot(world, item, px, py) {
  for (let r = 0; r <= 240; r += 4) {
    const n = r === 0 ? 1 : Math.ceil((2 * Math.PI * r) / 6)
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 2 * Math.PI
      const x = px + Math.cos(a) * r
      const y = py + Math.sin(a) * r
      if (isValidItem(world, item, x, y, item.rot) && swingConflicts(world, itemPolys(item, x, y, item.rot)).length === 0) return { x, y }
    }
  }
  return null
}

export function fmtFtIn(inches) {
  const sign = inches < 0 ? '-' : ''
  let v = Math.round(Math.abs(inches) * 4) / 4
  const ft = Math.floor(v / 12)
  v -= ft * 12
  const whole = Math.floor(v)
  const frac = v - whole
  const fr = frac === 0.25 ? ' 1/4' : frac === 0.5 ? ' 1/2' : frac === 0.75 ? ' 3/4' : ''
  return `${sign}${ft}'-${whole}${fr}"`
}
