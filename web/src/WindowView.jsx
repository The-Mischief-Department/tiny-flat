// "Window view": Google Photorealistic 3D Maps (Map3DElement) from where the apartment is, looking out the chosen window.
// The Maps key comes from the server (/api/config); it is restricted by HTTP referrer + API on Google's side.
import { useEffect, useRef, useState } from 'react'
import { BUILDING, DEFAULTS, WINDOWS, eyeHeight, windowCamera } from './windowView.js'
import { setSettings, useSettings } from './settings.js'

let loader = null
export function loadMaps(key) {
  if (window.google?.maps?.importLibrary) return Promise.resolve()
  // Wait for Google's own ready callback: the script's onload fires before importLibrary exists.
  loader ||= new Promise((resolve, reject) => {
    window.__aptMapsReady = () => resolve()
    const s = document.createElement('script')
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=beta&loading=async&callback=__aptMapsReady`
    s.async = true; s.onerror = () => { loader = null; reject(new Error('Could not load Google Maps')) }
    document.head.appendChild(s)
    setTimeout(() => { if (!window.google?.maps?.importLibrary) { loader = null; reject(new Error('Google Maps did not start (check the key and its referrer restriction)')) } }, 15000)
  })
  return loader
}

export default function WindowView({ onClose, onLook, onPlace }) {
  const host = useRef(null), el = useRef(null)
  const S = useSettings()
  const { winId, northOffset, tilt, floor, floorH, outM } = S
  const [yaw, setYaw] = useState(0)
  const [big, setBig] = useState(false)
  const [status, setStatus] = useState('Loading Google Maps…')
  const win = WINDOWS.find((w) => w.id === winId)
  const cam = windowCamera({ ...BUILDING, ex: S.ex, ny: S.ny, planHeading: win.plan, northOffset, yaw, tiltDeg: tilt, floor, floorHeightM: floorH, outM })

  // create the map element once
  useEffect(() => {
    let dead = false
    ;(async () => {
      try {
        const cfg = await (await fetch('/api/config')).json()
        if (!cfg.mapsKey) { setStatus('No Google Maps key is configured on the server (secret google-maps-key).'); return }
        await loadMaps(cfg.mapsKey)
        const { Map3DElement } = await window.google.maps.importLibrary('maps3d')
        if (dead) return
        const m = new Map3DElement({ ...camRef.current, mode: 'SATELLITE' })
        m.style.width = '100%'; m.style.height = '100%'
        el.current = m; host.current.appendChild(m); setStatus('')
      } catch (e) { if (!dead) setStatus(`Window view unavailable: ${e.message}`) }
    })()
    return () => { dead = true; if (el.current) { el.current.remove(); el.current = null } }
  }, [])
  const camRef = useRef(cam); camRef.current = cam
  // follow the controls
  useEffect(() => { const m = el.current; if (m) { m.center = cam.center; m.range = cam.range; m.tilt = cam.tilt; m.heading = cam.heading } })

  const num = (key, lo, hi) => (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) setSettings({ [key]: Math.min(hi, Math.max(lo, v)) }) }
  return (
    <div className={`winview ${big ? 'big' : ''}`}>
      <div className="wvbar">
        <b>Window view</b>
        <select value={winId} onChange={(e) => { setSettings({ winId: e.target.value }); setYaw(0) }}>
          {WINDOWS.map((w) => <option key={w.id} value={w.id}>{w.room}: {w.label}</option>)}
        </select>
        <span className="grow" />
        <button onClick={() => setBig((b) => !b)}>{big ? 'Smaller' : 'Larger'}</button>
        <button onClick={onClose}>Close</button>
      </div>
      <div className="wvmap">
        <div className="wvhost" ref={host} />{/* the map element is appended here; React never renders children into it */}
        {status ? <p className="wvstatus">{status}</p> : null}
      </div>
      <div className="wvctl">
        <label>Look left/right <input type="range" min="-45" max="45" value={yaw} onChange={(e) => setYaw(parseFloat(e.target.value))} /> <span>{yaw}°</span></label>
        <label>Look up/down <input type="range" min="70" max="95" value={tilt} onChange={num('tilt', 60, 95)} /> <span>{tilt}°</span></label>
        <label>North offset <input type="number" step="1" value={northOffset} onChange={num('northOffset', -180, 180)} /> <span title="true bearing = plan direction + this">° (plan→true)</span></label>
        <label>Floor <input type="number" min="1" max="60" value={floor} onChange={num('floor', 1, 60)} /> <span>{Math.round(eyeHeight({ floor, floorHeightM: floorH, eyeM: DEFAULTS.eyeM }))} m up</span></label>
        <label>Out from centre <input type="range" min="0" max="80" value={outM} onChange={num('outM', 0, 80)} /> <span>{outM} m</span></label>
        <label>Floor height <input type="number" step="0.05" min="2.5" max="4.5" value={floorH} onChange={num('floorH', 2.5, 4.5)} /> <span>m</span></label>
        <h4>City through the 3D model's windows <small>(button "City outside")</small></h4>
        <button onClick={() => onLook(win)}>Look out this window in the model</button>
        <button onClick={onPlace}>Place the apartment on the tower (top-down map)</button>
        <label>Shift east <input type="range" min="-80" max="80" value={S.ex} onChange={num('ex', -80, 80)} /> <span>{S.ex} m</span></label>
        <label>Shift north <input type="range" min="-80" max="80" value={S.ny} onChange={num('ny', -80, 80)} /> <span>{S.ny} m</span></label>
        <label>Height tweak <input type="range" min="-40" max="40" value={S.hAdj} onChange={num('hAdj', -40, 40)} /> <span>{S.hAdj} m</span></label>
        <label>Ground (ellipsoid) <input type="number" step="1" value={S.groundM} onChange={num('groundM', -60, 20)} /> <span>m</span></label>
        <label>Clear around apartment <input type="range" min="0" max="120" value={S.clearM} onChange={num('clearM', 0, 120)} /> <span>{S.clearM} m</span></label>
        <p className="hint">Facing {Math.round(cam.heading)}° true. If the skyline sits left or right of your photo, adjust North offset. Google imagery © Google; keep the attribution visible.</p>
      </div>
    </div>
  )
}
