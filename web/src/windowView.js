// Camera maths for the "window view": put a Google Photorealistic 3D Maps camera where the apartment is, looking out a window.
// Pure functions (no Google or DOM code) so they can be unit-tested.

// Where the building is, for the Google Photorealistic 3D Maps window view. The default is a well-known public landmark so the
// panel shows something; set VITE_BUILDING_LAT / VITE_BUILDING_LNG (at build or dev time) to your own location.
const ENV = (typeof import.meta !== 'undefined' && import.meta.env) || {}
export const BUILDING = { lat: Number(ENV.VITE_BUILDING_LAT ?? 48.858370), lng: Number(ENV.VITE_BUILDING_LNG ?? 2.294481) }
// Placement of the plan relative to true north and to the building point; adjust on the top-down map in the app.
export const DEFAULTS = { floor: 10, floorHeightM: 3.05, eyeM: 1.6, northOffset: 0, shiftEastM: 0, shiftNorthM: 0, rangeM: 120, tiltDeg: 87, outM: 4 }

/** Plan facing (0 = plan-up, clockwise) of each window. Plan-up is NOT true north: see `northOffset`. */
export const WINDOWS = [
  { id: 'living-w', room: 'Living / Dining', label: 'West window', plan: 270, stand: [45, 80] },
  { id: 'living-s', room: 'Living / Dining', label: 'South window', plan: 180, stand: [110, 40] },
  { id: 'bed1-w', room: 'Bedroom #1', label: 'West window', plan: 270, stand: [45, 235] },
  { id: 'bed2-n', room: 'Bedroom #2', label: 'North window', plan: 0, stand: [295, 255] },
  { id: 'bed2-e', room: 'Bedroom #2', label: 'East window', plan: 90, stand: [330, 235] },
]

const R = 6371008.8
const rad = (d) => (d * Math.PI) / 180
const deg = (r) => (r * 180) / Math.PI
export const norm360 = (d) => ((d % 360) + 360) % 360

/** Point reached from (lat, lng) after `distM` metres on true bearing `bearingDeg` (spherical earth, fine at these distances). */
export function destination(lat, lng, bearingDeg, distM) {
  const dr = distM / R, b = rad(bearingDeg), p1 = rad(lat), l1 = rad(lng)
  const p2 = Math.asin(Math.sin(p1) * Math.cos(dr) + Math.cos(p1) * Math.sin(dr) * Math.cos(b))
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(dr) * Math.cos(p1), Math.cos(dr) - Math.sin(p1) * Math.sin(p2))
  return { lat: deg(p2), lng: ((deg(l2) + 540) % 360) - 180 }
}

/** Move a lat/lng by metres east / north. */
export function shiftLatLng({ lat, lng }, eastM, northM) {
  const mLat = 111320
  return { lat: lat + northM / mLat, lng: lng + eastM / (mLat * Math.cos(rad(lat))) }
}

/** Eye height above the street in metres for a floor number (floor 1 = ground floor). */
export const eyeHeight = ({ floor, floorHeightM, eyeM }) => (floor - 1) * floorHeightM + eyeM

/**
 * Map3DElement looks at `center` from `range` metres away at `tilt` (0 = straight down, 90 = level) and `heading` (true bearing it faces).
 * Solve for the centre that puts the camera exactly at the apartment.
 */
export function windowCamera({ lat, lng, planHeading, northOffset, yaw = 0, ex = 0, ny = 0, ...h }) {
  const o = { ...DEFAULTS, ...h }
  ;({ lat, lng } = shiftLatLng({ lat, lng }, ex, ny)) // the apartment sits (ex m east, ny m north) of the building point
  const heading = norm360(planHeading + northOffset + yaw)
  const t = rad(o.tiltDeg)
  const camAlt = eyeHeight(o)
  const horiz = o.rangeM * Math.sin(t)
  // The lat/lng is the building's centre; the window is on the facade, outM metres out along the facing direction.
  const cam = destination(lat, lng, heading, o.outM)
  const ctr = destination(cam.lat, cam.lng, heading, horiz)
  return { center: { lat: ctr.lat, lng: ctr.lng, altitude: Math.max(0, camAlt - o.rangeM * Math.cos(t)) }, range: o.rangeM, tilt: o.tiltDeg, heading }
}
