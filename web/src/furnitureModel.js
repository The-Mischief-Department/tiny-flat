// Parametric furniture forms built from boxes. Mirrors scripts/build_blender.py so the .blend/.glb and the web app match.
// Local frame: origin = footprint centre, x = width, y = depth (+y = back), z = up. Inches.

const box = (x0, y0, x1, y1, z0, z1) => ({
  p: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2],
  s: [x1 - x0, y1 - y0, z1 - z0],
})

/**
 * Custom pieces store boxes NORMALISED to the piece's footprint box so resizing w/d/h in the UI scales them:
 *   { c:[cx,cy,cz], s:[sx,sy,sz], color? }  with cx,cy in -0.5..0.5 of w/d, cz in 0..1 of h, sizes as fractions.
 */
export const customBoxes = (parts, w, d, h, elev = 0) =>
  (parts || []).map((q) => ({
    p: [q.c[0] * w, q.c[1] * d, elev + q.c[2] * h],
    s: [q.s[0] * w, q.s[1] * d, q.s[2] * h],
    ...(q.color ? { color: q.color } : {}),
  }))

export function furnitureParts(kind, w, d, h, elev = 0, arm = 36, parts = null) {
  if (kind === 'custom') return customBoxes(parts, w, d, h, elev)
  const hw = w / 2
  const hd = d / 2
  const B = []
  const add = (...a) => B.push(box(...a))
  switch (kind) {
    case 'bed':
      add(-hw, -hd, hw, hd, 6, 14)
      add(-hw + 1, -hd + 1, hw - 1, hd - 5, 14, 22)
      add(-hw, hd - 4, hw, hd, 6, h + 12)
      if (w > 45) {
        add(-hw + 6, hd - 18, -2, hd - 8, 22, 26)
        add(2, hd - 18, hw - 6, hd - 8, 22, 26)
      } else add(-hw + 6, hd - 18, hw - 6, hd - 8, 22, 26)
      break
    case 'sofa':
      add(-hw, -hd, hw, hd, 6, 17)
      add(-hw + 6, -hd + 2, hw - 6, hd - 10, 17, 22)
      add(-hw, hd - 10, hw, hd, 17, h)
      add(-hw, -hd, -hw + 6, hd, 17, 26)
      add(hw - 6, -hd, hw, hd, 17, 26)
      break
    case 'sectional': { // L-shaped: back run along +y, chaise on the local-left running to the front
      const t = arm
      add(-hw, hd - t, hw, hd, 6, 17)
      add(-hw, -hd, -hw + t, hd - t, 6, 17)
      add(-hw + t, hd - t + 2, hw - 6, hd - 10 + 0, 17, 22)
      add(-hw + 2, -hd + 2, -hw + t - 2, hd - t, 17, 22)
      add(-hw, hd - 10, hw, hd, 17, h)
      add(hw - 6, hd - t, hw, hd - 10, 17, 26)
      add(-hw, -hd, -hw + 6, hd - t, 17, 22)
      break
    }
    case 'armchair':
      add(-hw, -hd, hw, hd, 6, 17)
      add(-hw + 5, -hd + 2, hw - 5, hd - 8, 17, 21)
      add(-hw, hd - 8, hw, hd, 17, h)
      add(-hw, -hd, -hw + 5, hd, 17, 26)
      add(hw - 5, -hd, hw, hd, 17, 26)
      break
    case 'table':
    case 'desk':
      add(-hw, -hd, hw, hd, h - 1.5, h)
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        const cx = sx * (hw - 2.5), cy = sy * (hd - 2.5)
        add(cx - 1, cy - 1, cx + 1, cy + 1, 0, h - 1.5)
      }
      if (kind === 'desk') add(-hw + 1, hd - 1.5, hw - 1, hd - 0.5, h - 14, h - 1.5)
      break
    case 'chair':
      add(-hw, -hd, hw, hd, 16, 18)
      add(-hw, hd - 2, hw, hd, 18, h)
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        const cx = sx * (hw - 1.5), cy = sy * (hd - 1.5)
        add(cx - 0.75, cy - 0.75, cx + 0.75, cy + 0.75, 0, 16)
      }
      break
    case 'shelf': {
      add(-hw, -hd, -hw + 1, hd, 0, h)
      add(hw - 1, -hd, hw, hd, 0, h)
      add(-hw, hd - 0.5, hw, hd, 0, h)
      const n = Math.max(2, Math.floor(h / 14))
      for (let i = 0; i <= n; i++) {
        const z = (i * (h - 1)) / n
        add(-hw, -hd, hw, hd, z, z + 1)
      }
      break
    }
    case 'tv': // wall-mounted: panel floats elev inches above the floor, back (+y) against the wall
      add(-hw, -hd, hw, hd, elev, elev + h)
      add(-hw + 1, -hd - 0.3, hw - 1, -hd, elev + 1, elev + h - 1)
      break
    default: // cabinet / storage
      add(-hw, -hd, hw, hd, 3, h)
      add(-hw + 1, -hd - 0.4, hw - 1, -hd, 5, h - 2)
  }
    // The TV already floats by `elev` itself; every other kind is lifted as a whole (wall shelves, mirrors, hung cabinets...).
  if (elev && kind !== 'tv') for (const b of B) b.p[2] += elev
  return B
}
