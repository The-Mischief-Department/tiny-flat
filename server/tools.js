// MCP tools: let Claude read the apartment, design new furniture from boxes, place / move / mount pieces, and undo.
import { z } from 'zod'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { buildCustom, describe, findFreeSpot, isValidItem, makeItem, MAX_ITEMS, settle, snapToSurface } from './layout.js'

const vec3 = z.tuple([z.number(), z.number(), z.number()])
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'use a #rrggbb colour')
const partSchema = z.object({
  min: vec3.describe('one corner [x, y, z] in inches'),
  max: vec3.describe('opposite corner [x, y, z] in inches'),
  color: hex.optional().describe('per-box colour; defaults to the piece colour'),
})
const compass = z.enum(['north', 'east', 'south', 'west'])
const surfaceEnum = z.enum(['any', 'wall', 'column']).describe("where to mount: 'wall', 'column' (a round support pillar), or 'any' = whichever is nearest")

const ok = (obj) => ({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 1) }] })
const fail = (msg) => ({ isError: true, content: [{ type: 'text', text: msg }] })

const bbox = (rects) => rects.reduce((b, r) => [Math.min(b[0], r[0]), Math.min(b[1], r[1]), Math.max(b[2], r[2]), Math.max(b[3], r[3])], [Infinity, Infinity, -Infinity, -Infinity])
const r1 = (v) => Math.round(v * 10) / 10

export function buildServer({ store, world, spec, builtin }) {
  const server = new McpServer({ name: 'apartment-twin', version: '1.0.0' })
  const catalog = () => ({ ...builtin, ...store.state.custom })
  const findItem = (uid) => store.state.items.find((i) => i.uid === uid)
  const lockedMsg = (it) => `'${it.name}' (${it.uid}) is locked; unlock it first with update_item { uid, locked: false }`
  const replace = (uid, next, opts) => store.commit({ items: store.state.items.map((i) => (i.uid === uid ? next : i)) }, opts)

  server.registerTool('get_apartment', {
    description: 'Read the apartment: coordinate system, room boxes, doors, windows, fixtures. Call this first so you can reason about where things go.',
    inputSchema: {},
  }, async () => ok({
    coordinate_system: 'inches; origin = outer south-west corner; +x east (plan right), +y north (plan up); z = up from the floor',
    piece_frame: 'a piece\'s x = width, y = depth, +y is its BACK (headboard / wall side); front faces local -y. rot 0 = front faces south; rot is degrees counter-clockwise (90 = front faces east, 180 = north, 270 = west)',
    extent_in: spec.meta.extent_in,
    ceiling_in: 108,
    rooms: spec.rooms.map((r) => ({ id: r.id, name: r.name, area_sqft: r.area_sqft, bbox: bbox(r.rects).map(r1) })),
    doors: spec.doors.map((d) => ({ id: d.id, name: d.name, opening: d.opening, width_in: d.width, swings_into: 'see swing arcs; keep clear' })),
    windows: spec.windows.map((w) => ({ id: w.id, side: w.side, rect: w.rect })),
    fixtures: spec.fixtures.filter((f) => f.kind !== 'closet_shelf').map((f) => ({ id: f.id, kind: f.kind, room: f.room, rect: f.rect, height_in: f.height, note: f.note })),
    columns: spec.columns.map((c) => ({ id: c.id, center: c.center, radius_in: c.radius, note: 'round support pillar; mountable (surface: column)' })),
    notes: 'Pieces cannot overlap walls, windows, columns or fixtures, or leave the unit. Pieces mounted 36 in or higher may hang over kitchen/bath fixtures.',
  }))

  server.registerTool('list_furniture_catalog', {
    description: 'List built-in and custom furniture types you can add (id, size, category, default mounting height).',
    inputSchema: {},
  }, async () => ok(Object.values(catalog()).map((c) => ({ id: c.id, name: c.name, category: c.category, kind: c.kind, w: c.w, d: c.d, h: c.h, elev: c.elev || 0, custom: c.kind === 'custom' }))))

  server.registerTool('create_furniture', {
    description: 'Design a NEW furniture type from boxes and save it to the catalog (then use add_item to place it). Boxes are in inches in the piece\'s own frame: x = width (left/right), y = depth (+y is the BACK, the side against a wall), z = up from the base. '
      + 'Compose real shapes from several boxes (e.g. a table = one top slab + four legs). Overall size is taken from the boxes. Re-using an id replaces that custom type for future placements.',
    inputSchema: {
      id: z.string().describe('a-z, 0-9, underscore; 2-40 chars'),
      name: z.string().max(80).optional(),
      category: z.string().max(30).optional().describe('catalog tab, default "Custom"'),
      color: hex.optional(),
      elev: z.number().min(0).max(100).optional().describe('default height of the piece\'s bottom above the floor (e.g. 48 for a wall shelf)'),
      parts: z.array(partSchema).min(1).max(80),
    },
  }, async (a) => {
    try {
      if (builtin[a.id]) return fail(`'${a.id}' is a built-in type; choose another id`)
      const c = buildCustom(a)
      store.commit({ custom: { ...store.state.custom, [c.id]: c } })
      return ok({ created: c.id, name: c.name, size_in: { w: c.w, d: c.d, h: c.h }, parts: c.parts.length, next: 'call add_item with cat=' + c.id })
    } catch (e) { return fail(e.message) }
  })

  server.registerTool('delete_furniture', {
    description: 'Remove a custom furniture type from the catalog. Pieces already placed keep their shape.',
    inputSchema: { id: z.string() },
  }, async ({ id }) => {
    if (!store.state.custom[id]) return fail(`no custom type '${id}'`)
    const { [id]: _gone, ...rest } = store.state.custom
    store.commit({ custom: rest })
    return ok({ deleted: id })
  })

  server.registerTool('get_layout', {
    description: 'List every piece currently in the apartment with position, rotation, elevation, size and whether its placement is legal.',
    inputSchema: {},
  }, async () => ok({ rev: store.state.rev, count: store.state.items.length, items: store.state.items.map((i) => describe(world, i)) }))

  server.registerTool('add_item', {
    description: 'Place a piece (built-in or custom type) in the apartment. Give x,y (inches) to place it there, or omit to find a free spot near the living room. '
      + 'Set mount_on_wall to put its back flush on the nearest wall or support pillar (surface picks which; front_faces chooses the direction it faces) and elev to hang it high. Illegal spots are nudged or refused.',
    inputSchema: {
      cat: z.string().describe('catalog id from list_furniture_catalog'),
      x: z.number().optional(), y: z.number().optional(),
      rot: z.number().optional().describe('degrees CCW; 0 = front faces south'),
      elev: z.number().min(0).max(100).optional().describe('inches from the floor to the piece\'s underside'),
      name: z.string().max(80).optional(), color: hex.optional(),
      w: z.number().min(1).max(400).optional(), d: z.number().min(1).max(400).optional(), h: z.number().min(1).max(200).optional(),
      mount_on_wall: z.boolean().optional().describe('mount flat against a wall or pillar instead of free-standing'),
      surface: surfaceEnum.optional(),
      column_id: z.string().optional().describe('with surface column: a specific pillar id from get_apartment'),
      front_faces: compass.optional().describe('with mount_on_wall: the direction the piece faces (it hangs on the opposite side)'),
      locked: z.boolean().optional().describe('lock the piece in place so it cannot be dragged, moved, resized or deleted until unlocked'),
    },
  }, async (a) => {
    const c = catalog()[a.cat]
    if (!c) return fail(`unknown cat '${a.cat}'. Use list_furniture_catalog.`)
    if (store.state.items.length >= MAX_ITEMS) return fail('too many pieces in the apartment')
    let item = makeItem(c, {
      ...(a.rot !== undefined ? { rot: a.rot } : {}), ...(a.elev !== undefined ? { elev: a.elev } : {}),
      ...(a.name ? { name: a.name } : {}), ...(a.color ? { color: a.color } : {}),
      ...(a.w ? { w: a.w } : {}), ...(a.d ? { d: a.d } : {}), ...(a.h ? { h: a.h } : {}),
      ...(a.locked ? { locked: true } : {}),
    })
    const wantX = a.x ?? 120, wantY = a.y ?? 90
    if (a.mount_on_wall) {
      const s = snapToSurface(world, { ...item, x: wantX, y: wantY }, { near: [wantX, wantY], frontFaces: a.front_faces, surface: a.surface, columnId: a.column_id })
      if (!s) return fail('no legal wall or pillar spot for that piece' + (a.front_faces ? ` facing ${a.front_faces}` : ''))
      item = { ...item, x: s.x, y: s.y, rot: s.rot }
    } else if (a.x !== undefined && a.y !== undefined) {
      const spot = settle(world, { ...item, x: a.x, y: a.y })
      if (!spot) return fail(`(${a.x}, ${a.y}) is blocked by a wall, fixture or column and there is no room nearby`)
      item = { ...item, ...spot }
    } else {
      const spot = findFreeSpot(world, item, wantX, wantY)
      if (!spot) return fail('no free spot found; remove something or give x,y')
      item = { ...item, ...spot }
    }
    store.commit({ items: [...store.state.items, item] })
    return ok({ added: describe(world, item) })
  })

  server.registerTool('update_item', {
    description: 'Move / rotate / resize / recolour / re-elevate an existing piece (by uid from get_layout). Changes that would put it through a wall are nudged or refused and nothing is changed. Set locked: true to pin a piece (it then refuses every edit and deletion, here and in the viewer) and locked: false to release it.',
    inputSchema: {
      uid: z.string(),
      x: z.number().optional(), y: z.number().optional(), rot: z.number().optional(),
      elev: z.number().min(0).max(100).optional(),
      w: z.number().min(1).max(400).optional(), d: z.number().min(1).max(400).optional(), h: z.number().min(1).max(200).optional(),
      name: z.string().max(80).optional(), color: hex.optional(),
      locked: z.boolean().optional().describe('true = pin in place; false = release'),
    },
  }, async ({ uid, ...p }) => {
    const cur = findItem(uid)
    if (!cur) return fail(`no piece '${uid}'`)
    const edits = Object.keys(p).filter((k) => k !== 'locked' && p[k] !== undefined)
    if (cur.locked && edits.length && p.locked !== false) return fail(lockedMsg(cur))
    if (p.locked !== undefined && !edits.length) {
      const done = { ...cur, locked: p.locked }
      if (!p.locked) delete done.locked
      replace(uid, done)
      return ok({ updated: describe(world, done), nudged: false })
    }
    const next = { ...cur, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) }
    if (p.rot !== undefined) next.rot = ((p.rot % 360) + 360) % 360
    const spot = settle(world, next)
    if (!spot) return fail('that change would put the piece through a wall, fixture or column; nothing changed')
    const done = { ...next, ...spot }
    if (done.locked === false) delete done.locked
    replace(uid, done)
    return ok({ updated: describe(world, done), nudged: spot.x !== next.x || spot.y !== next.y })
  })

  server.registerTool('mount_on_wall', {
    description: 'Snap an existing piece against the nearest wall OR round support pillar (back to the surface, front facing out) and optionally set its height. near_x/near_y choose where to look; surface limits it to walls or pillars; front_faces fixes the direction it faces; column_id picks a pillar (ids in get_apartment).',
    inputSchema: {
      uid: z.string(), elev: z.number().min(0).max(100).optional(),
      near_x: z.number().optional(), near_y: z.number().optional(), front_faces: compass.optional(),
      surface: surfaceEnum.optional(), column_id: z.string().optional(),
    },
  }, async (a) => {
    const cur = findItem(a.uid)
    if (!cur) return fail(`no piece '${a.uid}'`)
    if (cur.locked) return fail(lockedMsg(cur))
    const next = { ...cur, ...(a.elev !== undefined ? { elev: a.elev } : {}) }
    const near = a.near_x !== undefined && a.near_y !== undefined ? [a.near_x, a.near_y] : [cur.x, cur.y]
    const s = snapToSurface(world, next, { near, frontFaces: a.front_faces, surface: a.surface, columnId: a.column_id })
    if (!s) return fail('no legal wall or pillar spot for that piece there')
    const done = { ...next, x: s.x, y: s.y, rot: s.rot }
    replace(a.uid, done)
    return ok({ mounted: describe(world, done), on: s.on })
  })

  server.registerTool('remove_item', { description: 'Delete a piece by uid. Locked pieces refuse; unlock them first.', inputSchema: { uid: z.string() } }, async ({ uid }) => {
    const cur = findItem(uid)
    if (!cur) return fail(`no piece '${uid}'`)
    if (cur.locked) return fail(lockedMsg(cur))
    store.commit({ items: store.state.items.filter((i) => i.uid !== uid) })
    return ok({ removed: uid })
  })

  server.registerTool('undo', { description: 'Undo the last change(s), whether made here or in the viewer.', inputSchema: { steps: z.number().int().min(1).max(20).optional() } }, async ({ steps }) => {
    const n = store.undo(steps || 1)
    return n ? ok({ undone: n, count: store.state.items.length }) : fail('nothing to undo')
  })

  server.registerTool('check_layout', {
    description: 'Report any pieces whose placement is illegal or that block a door swing.',
    inputSchema: {},
  }, async () => {
    const problems = store.state.items.map((i) => describe(world, i)).filter((d) => !d.legal || d.blocks_door_swing)
    return ok(problems.length ? { problems } : 'All pieces are legal and clear of door swings.')
  })

  return server
}

export { isValidItem }
