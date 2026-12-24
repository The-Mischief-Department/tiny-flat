// Furniture / layout logic shared by the MCP tools and the HTTP API. Geometry comes from the viewer's own module so the
// server enforces exactly the rules the UI does (walls, columns, fixtures, door swings).
import crypto from 'node:crypto'
import { isValidItem, nearestValid, findFreeSpot, itemPolys, swingConflicts, snapToWall, snapToColumn, snapToSurface } from '../web/src/geometry.js'

export const uid = () => `f${crypto.randomBytes(4).toString('hex')}`
export const MAX_ITEMS = 400
export const MAX_PARTS = 80
const round = (v) => Math.round(v * 100) / 100
const round4 = (v) => Math.round(v * 1e4) / 1e4

export function makeItem(c, over = {}) {
  return {
    uid: uid(), cat: c.id, name: c.name, kind: c.kind, color: c.color, w: c.w, d: c.d, h: c.h, elev: c.elev || 0,
    ...(c.shape ? { shape: c.shape } : {}), ...(c.arm ? { arm: c.arm } : {}), ...(c.parts ? { parts: c.parts } : {}),
    x: 0, y: 0, rot: 0, ...over,
  }
}

/**
 * Turn Claude's boxes (inches, piece frame: x = width, y = depth with +y the BACK, z = up) into a custom catalog entry.
 * Boxes are stored normalised to the overall footprint box so the viewer can resize the piece.
 */
export function buildCustom({ id, name, category = 'Custom', color = '#9aa4b2', parts, elev = 0 }) {
  if (!/^[a-z0-9_]{2,40}$/.test(id)) throw new Error('id must be 2-40 chars of a-z, 0-9, _')
  if (!Array.isArray(parts) || parts.length < 1 || parts.length > MAX_PARTS) throw new Error(`parts must have 1-${MAX_PARTS} boxes`)
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity
  const boxes = parts.map((q, i) => {
    const lo = q.min.map((v, k) => Math.min(v, q.max[k]))
    const hi = q.min.map((v, k) => Math.max(v, q.max[k]))
    if ([...lo, ...hi].some((v) => !Number.isFinite(v) || Math.abs(v) > 600)) throw new Error(`part ${i}: coordinates must be finite and within +-600 in`)
    if (hi.some((v, k) => v - lo[k] < 0.05)) throw new Error(`part ${i}: a box needs thickness > 0.05 in in every direction`)
    x0 = Math.min(x0, lo[0]); y0 = Math.min(y0, lo[1]); z0 = Math.min(z0, lo[2])
    x1 = Math.max(x1, hi[0]); y1 = Math.max(y1, hi[1]); z1 = Math.max(z1, hi[2])
    return { lo, hi, color: q.color }
  })
  const w = x1 - x0, d = y1 - y0, h = z1 - z0
  if (w < 1 || d < 1 || h < 1) throw new Error('overall size must be at least 1 in in every direction')
  if (w > 400 || d > 400 || h > 200) throw new Error('overall size too large (max 400 x 400 x 200 in)')
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
  return {
    id, name: name || id, category, kind: 'custom', color, elev, w: round(w), d: round(d), h: round(h),
    parts: boxes.map((b) => ({
      c: [round4(((b.lo[0] + b.hi[0]) / 2 - cx) / w), round4(((b.lo[1] + b.hi[1]) / 2 - cy) / d), round4(((b.lo[2] + b.hi[2]) / 2 - z0) / h)],
      s: [round4((b.hi[0] - b.lo[0]) / w), round4((b.hi[1] - b.lo[1]) / d), round4((b.hi[2] - b.lo[2]) / h)],
      ...(b.color ? { color: b.color } : {}),
    })),
  }
}

export const describe = (world, it) => {
  const swing = swingConflicts(world, itemPolys(it))
  return {
    uid: it.uid, name: it.name, cat: it.cat, kind: it.kind, x: round(it.x), y: round(it.y), rot: round(it.rot), elev: round(it.elev || 0),
    w: round(it.w), d: round(it.d), h: round(it.h), color: it.color, ...(it.locked ? { locked: true } : {}),
    legal: isValidItem(world, it), ...(swing.length ? { blocks_door_swing: swing } : {}),
  }
}

/** Validated placement: exact spot if legal, else nudged <=10 in, else null. */
export function settle(world, item) {
  if (isValidItem(world, item)) return { x: item.x, y: item.y }
  return nearestValid(world, item, 10)
}

export { isValidItem, findFreeSpot, snapToWall, snapToColumn, snapToSurface }

/** Geometry a lock protects. */
const LOCKED_KEYS = ['x', 'y', 'rot', 'elev', 'w', 'd', 'h']

/**
 * Locked pieces stored on the server cannot be moved, resized or deleted by a layout pushed from the viewer:
 * their stored geometry wins, and a missing locked piece is put back. A viewer may still toggle `locked` itself.
 */
export function protectLocked(incoming, stored) {
  const out = incoming.map((i) => {
    const cur = stored.find((s) => s.uid === i.uid)
    if (!cur?.locked) return i
    const fixed = { ...i, ...Object.fromEntries(LOCKED_KEYS.map((k) => [k, cur[k]])) }
    return i.locked === false ? { ...fixed, locked: false } : { ...fixed, locked: true }
  })
  for (const s of stored) if (s.locked && !out.some((i) => i.uid === s.uid)) out.push(s)
  return out
}

/** Light sanity check for layouts pushed by the viewer. */
export function sanitizeItems(items) {
  if (!Array.isArray(items) || items.length > MAX_ITEMS) throw new Error('items must be an array (max 400)')
  const num = (v) => typeof v === 'number' && Number.isFinite(v)
  return items.map((i) => {
    if (typeof i?.uid !== 'string' || typeof i.cat !== 'string' || typeof i.kind !== 'string') throw new Error('bad item')
    for (const k of ['x', 'y', 'rot', 'w', 'd', 'h']) if (!num(i[k])) throw new Error(`bad item ${i.uid}: ${k}`)
    if (i.parts && (!Array.isArray(i.parts) || i.parts.length > MAX_PARTS)) throw new Error(`bad parts on ${i.uid}`)
    return i
  })
}
