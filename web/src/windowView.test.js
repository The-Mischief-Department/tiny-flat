import test from 'node:test'
import assert from 'node:assert/strict'
import { destination, windowCamera, eyeHeight, norm360, shiftLatLng, BUILDING } from './windowView.js'

const dist = (a, b) => {
  const R = 6371008.8, r = (d) => (d * Math.PI) / 180
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

test('destination goes the right way and distance', () => {
  const n = destination(40.7, -74, 0, 1000), e = destination(40.7, -74, 90, 1000)
  assert.ok(n.lat > 40.7 && Math.abs(n.lng + 74) < 1e-9)
  assert.ok(e.lng > -74 && Math.abs(e.lat - 40.7) < 1e-4)
  assert.ok(Math.abs(dist({ lat: 40.7, lng: -74 }, e) - 1000) < 1)
})

test('floor 41 eye height is about 124 m', () => {
  assert.ok(Math.abs(eyeHeight({ floor: 41, floorHeightM: 3.05, eyeM: 1.6 }) - 123.6) < 0.01)
})

test('heading is plan + north offset + yaw, wrapped', () => {
  assert.equal(windowCamera({ ...BUILDING, planHeading: 270, northOffset: 25 }).heading, 295)
  assert.equal(windowCamera({ ...BUILDING, planHeading: 270, northOffset: 25, yaw: 100 }).heading, 35)
  assert.equal(norm360(-10), 350)
})

test('camera sits at the apartment: centre is range away horizontally at tilt, altitude matches the eye', () => {
  const c = windowCamera({ ...BUILDING, planHeading: 180, northOffset: 0, rangeM: 100, tiltDeg: 90, outM: 0 })
  assert.ok(Math.abs(dist(BUILDING, c.center) - 100) < 0.5)
  assert.ok(Math.abs(c.center.altitude - 29.05) < 0.01)
  const t = windowCamera({ ...BUILDING, planHeading: 0, northOffset: 0, rangeM: 100, tiltDeg: 60, outM: 0 })
  assert.ok(Math.abs(dist(BUILDING, t.center) - 100 * Math.sin((60 * Math.PI) / 180)) < 0.5)
  assert.ok(Math.abs(t.center.altitude - Math.max(0, 29.05 - 100 * Math.cos((60 * Math.PI) / 180))) < 0.01) // altitude is clamped at ground level
})

test('outM pushes the camera out of the facade along the facing direction', () => {
  const a = windowCamera({ ...BUILDING, planHeading: 90, northOffset: 0, rangeM: 100, tiltDeg: 90, outM: 0 })
  const b = windowCamera({ ...BUILDING, planHeading: 90, northOffset: 0, rangeM: 100, tiltDeg: 90, outM: 30 })
  assert.ok(Math.abs(dist(a.center, b.center) - 30) < 0.5)
})

test('shiftLatLng moves metres east and north', () => {
  const p = shiftLatLng(BUILDING, 10, 0), q = shiftLatLng(BUILDING, 0, -10)
  assert.ok(Math.abs(dist(BUILDING, p) - 10) < 0.1 && p.lng > BUILDING.lng)
  assert.ok(Math.abs(dist(BUILDING, q) - 10) < 0.1 && q.lat < BUILDING.lat)
})

test('camera shift moves the window-view camera with the apartment', () => {
  const a = windowCamera({ ...BUILDING, planHeading: 180, northOffset: 0, rangeM: 100, tiltDeg: 90, outM: 0 })
  const b = windowCamera({ ...BUILDING, ex: 20, ny: 0, planHeading: 180, northOffset: 0, rangeM: 100, tiltDeg: 90, outM: 0 })
  assert.ok(Math.abs(dist(a.center, b.center) - 20) < 0.5)
})
