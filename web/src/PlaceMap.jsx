// Top-down Google satellite map with the apartment's floor plan on it. Drag the plan onto the tower and rotate it to match;
// the result is saved to the shared settings (Shift east/north + North offset) that the 3D city view uses.
import { useEffect, useRef, useState } from 'react'
import { BUILDING } from './windowView.js'
import { setSettings, useSettings } from './settings.js'
import { loadMaps } from './WindowView.jsx'

const M_PER_IN = 0.0254
const M_PER_DEG_LAT = 111320
const rad = (d) => (d * Math.PI) / 180
const mPerDegLng = () => M_PER_DEG_LAT * Math.cos(rad(BUILDING.lat))

// plan inches relative to the plan centre -> lat/lng, for a plan-to-true rotation of `offset` degrees clockwise
function planToLatLng(dx, dy, offset, center) {
  const o = rad(offset)
  const E = (dx * Math.cos(o) + dy * Math.sin(o)) * M_PER_IN
  const N = (-dx * Math.sin(o) + dy * Math.cos(o)) * M_PER_IN
  return { lat: center.lat + N / M_PER_DEG_LAT, lng: center.lng + E / mPerDegLng() }
}
const centreOf = (ex, ny) => ({ lat: BUILDING.lat + ny / M_PER_DEG_LAT, lng: BUILDING.lng + ex / mPerDegLng() })
const r1 = (v) => Math.round(v * 10) / 10

export default function PlaceMap({ spec, onClose }) {
  const host = useRef(null)
  const S = useSettings()
  const mapRef = useRef(null), gm = useRef(null), shapes = useRef({ poly: null, lines: [] })
  const [status, setStatus] = useState('Loading Google Maps…')
  const [W, D] = spec.meta.extent_in
  const cx = W / 2, cy = D / 2
  const live = useRef(S)
  live.current = S

  // build / rebuild the overlay shapes from the current settings
  const draw = () => {
    const g = gm.current, map = mapRef.current
    if (!g || !map) return
    const { ex, ny, northOffset } = live.current
    const c = centreOf(ex, ny)
    const pts = (r) => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]].map(([x, y]) => planToLatLng(x - cx, y - cy, northOffset, c))
    shapes.current.poly?.setMap(null)
    shapes.current.lines.forEach((l) => l.setMap(null))
    const first = pts(spec.rooms[0].rects[0])[0]
    const poly = new g.Polygon({ paths: spec.rooms.flatMap((r) => r.rects.map(pts)), map, draggable: true, strokeColor: '#ffffff', strokeWeight: 1.5, fillColor: '#2f6fed', fillOpacity: 0.35, zIndex: 2 })
    poly.addListener('dragend', () => {
      const p0 = poly.getPaths().getAt(0).getAt(0) // where the first corner ended up, versus where it started
      const dN = (p0.lat() - first.lat) * M_PER_DEG_LAT, dE = (p0.lng() - first.lng) * mPerDegLng()
      setSettings({ ex: r1(live.current.ex + dE), ny: r1(live.current.ny + dN) })
    })
    shapes.current.poly = poly
    const colour = { west: '#ff3b30', south: '#ffd60a', east: '#34c759', north: '#0a84ff' }
    shapes.current.lines = spec.windows.map((w) => {
      const [x0, y0, x1, y1] = w.rect
      const vertical = w.side === 'west' || w.side === 'east'
      const a = vertical ? [(x0 + x1) / 2, y0] : [x0, (y0 + y1) / 2]
      const b = vertical ? [(x0 + x1) / 2, y1] : [x1, (y0 + y1) / 2]
      return new g.Polyline({ path: [a, b].map(([x, y]) => planToLatLng(x - cx, y - cy, northOffset, c)), map, strokeColor: colour[w.side] || '#fff', strokeWeight: 5, zIndex: 3, clickable: false })
    })
  }

  useEffect(() => {
    let dead = false
    ;(async () => {
      try {
        const cfg = await (await fetch('/api/config')).json()
        if (!cfg.mapsKey) { setStatus('No Google Maps key is configured on the server.'); return }
        await loadMaps(cfg.mapsKey)
        const lib = await window.google.maps.importLibrary('maps')
        if (dead) return
        gm.current = lib
        mapRef.current = new lib.Map(host.current, { center: centreOf(live.current.ex, live.current.ny), zoom: 20, mapTypeId: 'satellite', tilt: 0, heading: 0, disableDefaultUI: true, zoomControl: true, gestureHandling: 'greedy', keyboardShortcuts: false, maxZoom: 22 })
        setStatus('')
        draw()
      } catch (e) { if (!dead) setStatus(`Map unavailable: ${e.message}`) }
    })()
    return () => { dead = true; shapes.current.poly?.setMap(null); shapes.current.lines.forEach((l) => l.setMap(null)) }
  }, [])
  useEffect(draw, [S.northOffset, S.ex, S.ny])

  const nudge = (dE, dN) => setSettings({ ex: r1(S.ex + dE), ny: r1(S.ny + dN) })
  const rot = (d) => setSettings({ northOffset: r1(S.northOffset + d) })
  return (
    <div className="placemap">
      <div className="pmbar">
        <b>Place the apartment on the tower</b>
        <span className="pmhelp">Drag the blue plan onto the tower (the south-west part that sticks out west). Windows: <i style={{ color: '#ff3b30' }}>red = west</i>, <i style={{ color: '#ffd60a' }}>yellow = south</i>, <i style={{ color: '#34c759' }}>green = east</i>.</span>
        <span className="grow" />
        <button onClick={onClose}>Done</button>
      </div>
      <div className="pmmap">
        <div className="wvhost" ref={host} />
        {status ? <p className="wvstatus">{status}</p> : null}
      </div>
      <div className="pmctl">
        <span>Rotate (plan to true north):</span>
        <button onClick={() => rot(-5)}>-5°</button><button onClick={() => rot(-1)}>-1°</button>
        <b>{S.northOffset}°</b>
        <button onClick={() => rot(1)}>+1°</button><button onClick={() => rot(5)}>+5°</button>
        <span className="sep" />
        <span>Nudge 1 m:</span>
        <button onClick={() => nudge(-1, 0)}>← W</button><button onClick={() => nudge(1, 0)}>E →</button>
        <button onClick={() => nudge(0, 1)}>↑ N</button><button onClick={() => nudge(0, -1)}>S ↓</button>
        <span className="muted">shift east {S.ex} m · north {S.ny} m</span>
      </div>
    </div>
  )
}
