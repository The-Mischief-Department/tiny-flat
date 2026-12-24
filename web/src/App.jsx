import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Scene from './Scene.jsx'
import WindowView from './WindowView.jsx'
import PlaceMap from './PlaceMap.jsx'
import { setSettings, useCityInfo, useSettings } from './settings.js'
import { buildWorld, clearances, findFreeSpot, fmtFtIn, nearestValid, itemPolys, snapToSurface, swingConflicts, sweepMove, isValidItem } from './geometry.js'

const BASE = import.meta.env.BASE_URL
const STORE = 'apt.layout.v4'
const j = (n) => fetch(`${BASE}${n}`).then((r) => r.json())

const round1 = (v) => Math.round(v * 10) / 10
const newUid = () => `f${Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('')}`
const mk = (c, over = {}) => ({ uid: newUid(), cat: c.id, name: c.name, kind: c.kind, color: c.color, w: c.w, d: c.d, h: c.h, elev: c.elev || 0, shape: c.shape, arm: c.arm, ...(c.parts ? { parts: c.parts } : {}), x: 0, y: 0, rot: 0, ...over })

function Num({ label, value, onCommit, step = 1, suffix }) {
  const [d, setD] = useState(String(round1(value)))
  useEffect(() => setD(String(round1(value))), [value])
  const commit = () => { const v = parseFloat(d); if (Number.isFinite(v) && v !== value) onCommit(v); else setD(String(round1(value))) }
  return (
    <label className="num"><span>{label}</span>
      <input value={d} step={step} onChange={(e) => setD(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
      {suffix && <em>{suffix}</em>}
    </label>
  )
}

export default function App() {
  const [data, setData] = useState(null)
  const [items, setItems] = useState([])
  const [windowOpen, setWindowOpen] = useState(false)
  const [placeOpen, setPlaceOpen] = useState(false)
  const city = useSettings().city
  const cityInfo = useCityInfo()
  const [selectedId, setSelected] = useState(null)
  const [mode, setMode] = useState('orbit')
  const [cut, setCut] = useState(108)
  const [vis, setVis] = useState({ walls: true, ceiling: false, windows: true, doors: true, swings: true, floors: true, fixtures: true, furniture: true, sample: false })
  const [show, setShow] = useState({ labels: true, dims: false, clearance: true, swings: true })
  const [minWalk, setMinWalk] = useState(30)
  const [toast, setToast] = useState('')
  const [measureOn, setMeasureOn] = useState(false)
  const [pending, setPending] = useState(null)
  const [measures, setMeasures] = useState([])
  const [catFilter, setCatFilter] = useState('All')
  const [custom, setCustom] = useState({})
  const [online, setOnline] = useState(false)
  const revRef = useRef(0)
  const syncedRef = useRef('')
  const dragRef = useRef(null)
  const itemsRef = useRef(items)
  itemsRef.current = items
  const worldRef = useRef(null)

  useEffect(() => {
    Promise.all([j('apartment_spec.json'), j('furniture_catalog.json'), j('default_layout.json'), j('bedroom1_presets.json'),
      fetch(`${BASE}api/state`).then((r) => (r.ok ? r.json() : null)).catch(() => null)]).then(([spec, cat, lay, pre, server]) => {
      const catalog = Object.fromEntries(cat.items.map((c) => [c.id, c]))
      const world = buildWorld(spec)
      worldRef.current = world
      let start
      if (server) {
        start = server.items
        revRef.current = server.rev
        syncedRef.current = JSON.stringify(server.items)
        setCustom(server.custom || {})
        setOnline(true)
      } else {
        let initial = null
        try { initial = JSON.parse(localStorage.getItem(STORE) || 'null') } catch { /* ignore */ }
        start = initial || lay.items.map((l) => mk(catalog[l.cat], { x: l.x, y: l.y, rot: l.rot }))
      }
      setData({ spec, catalog, world, cats: [...new Set(cat.items.map((c) => c.category))], rawLayout: lay, presets: pre.presets, zone: pre.zone })
      setItems(start)
    })
  }, [])

  // ---- live sync with the server: Claude's edits appear here, and mine are saved for every laptop ----
  const adopt = useCallback((st) => {
    revRef.current = st.rev
    syncedRef.current = JSON.stringify(st.items)
    setItems(st.items)
    setCustom(st.custom || {})
  }, [])
  useEffect(() => {
    if (!online) return
    let closed = false
    const es = new EventSource(`${BASE}api/events`)
    const pull = async () => {
      while (dragRef.current && !closed) await new Promise((r) => setTimeout(r, 200)) // never swap the layout mid-drag
      if (closed) return
      const r = await fetch(`${BASE}api/state`).then((x) => x.json()).catch(() => null)
      if (r && r.rev !== revRef.current) { adopt(r); setToast('Updated from another editor') }
    }
    es.onmessage = (e) => { try { if (JSON.parse(e.data).rev !== revRef.current) pull() } catch { /* ignore */ } }
    return () => { closed = true; es.close() }
  }, [online, adopt])
  useEffect(() => {
    if (!online || !data) return
    const json = JSON.stringify(items)
    if (json === syncedRef.current) return
    const t = setTimeout(async () => {
      const r = await fetch(`${BASE}api/items`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ baseRev: revRef.current, items }) }).catch(() => null)
      if (!r) return
      if (r.ok) { revRef.current = (await r.json()).rev; syncedRef.current = json }
      else if (r.status === 409) { adopt(await r.json()); setToast('Updated from another editor') }
    }, 300)
    return () => clearTimeout(t)
  }, [items, online, data, adopt])

  useEffect(() => { if (!online && (items.length || data)) try { localStorage.setItem(STORE, JSON.stringify(items)) } catch { /* ignore */ } }, [items, data, online])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 2600); return () => clearTimeout(t) }, [toast])

  const world = data?.world
  const selected = items.find((i) => i.uid === selectedId)
  const patch = useCallback((uid, p) => setItems((cur) => cur.map((i) => (i.uid === uid ? { ...i, ...p } : i))), [])

  /** Validated edit: rotation / resize / typed position. Nudges to the nearest legal spot or rejects. */
  const tryUpdate = useCallback((uid, p) => {
    const cur = itemsRef.current.find((i) => i.uid === uid)
    if (!cur || !worldRef.current) return
    if (cur.locked) { setToast(`"${cur.name}" is locked. Unlock it to change it.`); return }
    const cand = { ...cur, ...p }
    const spot = nearestValid(worldRef.current, cand, 10)
    if (!spot) { setToast('Blocked: that change would put the piece through a wall or fixture.'); return }
    patch(uid, { ...p, ...spot })
    if (spot.x !== cand.x || spot.y !== cand.y) setToast('Nudged away from the wall to keep it inside the room.')
  }, [patch])

  const onMove = useCallback((uid, tx, ty) => {
    const cur = itemsRef.current.find((i) => i.uid === uid)
    if (!cur || cur.locked || !worldRef.current) return
    const snap = dragSnap.current
    const sx = snap ? Math.round(tx / snap) * snap : tx
    const sy = snap ? Math.round(ty / snap) * snap : ty
    const r = sweepMove(worldRef.current, cur, sx, sy)
    if (r.x !== cur.x || r.y !== cur.y) patch(uid, r)
  }, [patch])
  const dragSnap = useRef(0)
  const [snapIn, setSnapIn] = useState(0)
  dragSnap.current = snapIn

  const rotate = (deg) => selected && tryUpdate(selected.uid, { rot: (((selected.rot + deg) % 360) + 360) % 360 })
  const lockedGuard = () => selected?.locked && (setToast(`"${selected.name}" is locked. Unlock it to change it.`), true)
  const toggleLock = () => selected && patch(selected.uid, { locked: selected.locked ? undefined : true })
  const remove = () => selected && !lockedGuard() && (setItems((c) => c.filter((i) => i.uid !== selected.uid)), setSelected(null))
  const duplicate = () => {
    if (!selected) return
    const copy = { ...selected, uid: newUid(), locked: undefined }
    const spot = findFreeSpot(world, { ...copy }, selected.x + 12, selected.y + 12)
    if (!spot) return setToast('No free space for a copy.')
    const it = { ...copy, ...spot }
    setItems((c) => [...c, it]); setSelected(it.uid)
  }
  const add = (c) => {
    const base = mk(c)
    const spot = findFreeSpot(world, base, 120, 90)
    if (!spot) return setToast('No free spot found — clear some space first.')
    const it = { ...base, ...spot }
    setItems((cur) => [...cur, it]); setSelected(it.uid)
  }

  useEffect(() => {
    const k = (e) => {
      if (/input|select|textarea/i.test(e.target.tagName) || !selected || mode === 'walk') return
      const big = e.shiftKey
      if (e.key === 'q' || e.key === 'Q') rotate(big ? -90 : -15)
      else if (e.key === 'e' || e.key === 'E') rotate(big ? 90 : 15)
      else if (e.key === 'PageUp') { e.preventDefault(); tryUpdate(selected.uid, { elev: Math.min(100, (selected.elev || 0) + (big ? 12 : 3)) }) }
      else if (e.key === 'PageDown') { e.preventDefault(); tryUpdate(selected.uid, { elev: Math.max(0, (selected.elev || 0) - (big ? 12 : 3)) }) }
      else if (e.key === 'Delete' || e.key === 'Backspace') remove()
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicate() }
      else if (e.key.startsWith('Arrow')) {
        e.preventDefault()
        const st = big ? 6 : 1
        const dx = e.key === 'ArrowRight' ? st : e.key === 'ArrowLeft' ? -st : 0
        const dy = e.key === 'ArrowUp' ? st : e.key === 'ArrowDown' ? -st : 0
        if (lockedGuard()) return
        const r = sweepMove(world, selected, selected.x + dx, selected.y + dy)
        patch(selected.uid, r)
      } else if (e.key === 'Escape') setSelected(null)
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })

  const clearance = useMemo(() => {
    if (!selected || !world) return null
    return clearances(world, selected, items.filter((i) => i.uid !== selected.uid))
  }, [selected, items, world])

  const swingWarn = useMemo(() => (selected && world ? swingConflicts(world, itemPolys(selected)) : []), [selected, world])

  const snapTo = (surface) => {
    if (!selected || lockedGuard()) return
    const s = snapToSurface(world, selected, { surface })
    if (!s) return setToast(`No ${surface === 'column' ? 'pillar' : 'wall'} spot found for this piece.`)
    patch(selected.uid, { x: s.x, y: s.y, rot: s.rot })
    setToast(`Mounted: ${s.on}.`)
  }

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ units: 'inches', items: items.map(({ uid, ...r }) => r) }, null, 1)], { type: 'application/json' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'furniture_layout.json'; a.click()
  }
  const importJson = (file) => file.text().then((t) => {
    const raw = JSON.parse(t).items
    const list = raw.map((r) => mk(data.catalog[r.cat] || { id: r.cat, name: r.name, kind: r.kind, color: r.color, w: r.w, d: r.d, h: r.h }, r))
    const bad = list.filter((i) => !isValidItem(world, i))
    setItems(list.filter((i) => !bad.includes(i)))
    setToast(bad.length ? `Imported ${list.length - bad.length}; skipped ${bad.length} that cross walls.` : `Imported ${list.length} pieces.`)
  })
  const [presetId, setPresetId] = useState('')
  const applyPreset = (id) => {
    setPresetId(id)
    const p = data.presets.find((q) => q.id === id)
    if (!p) return
    const [x0, y0, x1, y1] = data.zone
    const inZone = (i) => i.x >= x0 && i.x <= x1 && i.y >= y0 && i.y <= y1
    const fresh = p.items.map((l) => mk(data.catalog[l.cat], { x: l.x, y: l.y, rot: l.rot }))
    setItems((cur) => [...cur.filter((i) => i.locked || !inZone(i)), ...fresh])
    setSelected(null)
    setToast(`Bedroom #1: ${p.name}`)
  }
  const reset = () => { setItems(data.rawLayout.items.map((l) => mk(data.catalog[l.cat], { x: l.x, y: l.y, rot: l.rot }))); setSelected(null); setPresetId('') }

  const onMeasurePoint = (pt) => {
    if (!pending) setPending(pt)
    else { setMeasures((m) => [...m, { a: pending, b: pt }]); setPending(null) }
  }

  const setView = (m) => {
    setMode(m)
    if (m === 'iso') setCut((c) => (c >= 108 ? 54 : c))
    if (m === 'orbit' || m === 'walk') setCut((c) => (c === 54 ? 108 : c))
    if (m === 'walk') { setVis((v) => ({ ...v, ceiling: true })); setMeasureOn(false) }
    else if (mode === 'walk') setVis((v) => ({ ...v, ceiling: false }))
    if (document.pointerLockElement) document.exitPointerLock()
  }

  if (!data) return <div className="loading">Loading apartment…</div>
  const { spec } = data
  const full = { ...data.catalog, ...custom }
  const cats = ['All', ...new Set([...data.cats, ...Object.values(custom).map((c) => c.category || 'Custom')])]
  const list = Object.values(full).filter((c) => catFilter === 'All' || c.category === catFilter)
  const toggleVis = (k) => setVis((v) => ({ ...v, [k]: !v[k] }))
  const toggleShow = (k) => setShow((v) => ({ ...v, [k]: !v[k] }))
  const Check = ({ on, set, label }) => <label className="chk"><input type="checkbox" checked={!!on} onChange={set} />{label}</label>

  return (
    <div className="app">
      <aside className="left">
        <section className="presets">
          <h2>Bedroom #1 arrangement</h2>
          <select value={presetId} onChange={(e) => applyPreset(e.target.value)}>
            <option value="">— current —</option>
            {data.presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <p className="muted">{data.presets.find((p) => p.id === presetId)?.description || 'Pick one to swap out everything in Bedroom #1.'}</p>
        </section>
        <h1>Furniture <small>inches</small></h1>
        <div className="tabs">{cats.map((c) => <button key={c} className={c === catFilter ? 'on' : ''} onClick={() => setCatFilter(c)}>{c}</button>)}</div>
        <ul className="catalog">
          {list.map((c) => (
            <li key={c.id}>
              <button onClick={() => add(c)} title="Add to the apartment">
                <i style={{ background: c.color }} />
                <span>{c.name}<small>{c.w}″ × {c.d}″ × {c.h}″</small></span>
                <b>+</b>
              </button>
            </li>
          ))}
        </ul>
        <div className="row">
          <button onClick={exportJson}>Export layout</button>
          <label className="btn">Import<input type="file" accept="application/json" hidden onChange={(e) => e.target.files[0] && importJson(e.target.files[0])} /></label>
          <button onClick={reset}>Reset</button>
        </div>
        <p className="hint">{online ? '● Live: saved on the server, shared with Claude' : '○ Local only (this browser)'}</p>
        <p className="hint">Drag to move · <kbd>Q</kbd>/<kbd>E</kbd> rotate 15° (<kbd>Shift</kbd> = 90°) · arrows nudge · <kbd>PgUp</kbd>/<kbd>PgDn</kbd> raise/lower · <kbd>Del</kbd> remove · <kbd>Ctrl+D</kbd> duplicate</p>
      </aside>

      <main className="stage">
        <div className="viewbar">
          {[['orbit', 'Orbit'], ['top', 'Top-down'], ['iso', 'Isometric'], ['walk', 'Walkthrough']].map(([m, l]) =>
            <button key={m} className={mode === m ? 'on' : ''} onClick={() => setView(m)}>{l}</button>)}
          <span className="sep" />
          <button className={measureOn ? 'on' : ''} disabled={mode === 'walk'} onClick={() => { setMeasureOn((v) => !v); setPending(null) }}>Measure</button>
          <button className={windowOpen ? 'on' : ''} onClick={() => setWindowOpen((v) => !v)} title="Real 3D view of the city from this apartment's windows (Google)">Window view</button>
          <button className={city ? 'on' : ''} onClick={() => setSettings({ city: !city })} title="Show the real city through the model's own windows (Google 3D tiles); best in Walkthrough">City outside</button>
        </div>
        {windowOpen && <WindowView onClose={() => setWindowOpen(false)} onPlace={() => setPlaceOpen(true)} onLook={(w) => { setView('walk'); setSettings({ city: true, look: { x: w.stand[0], y: w.stand[1], heading: w.plan } }) }} />}
        {mode === 'walk' && <div className="walkhint">Click the view to look around · W A S D to walk · Shift to run · Esc to release</div>}
        {measureOn && <div className="walkhint">Click two points on the floor (snaps to corners) · {pending ? 'pick the second point' : 'pick the first point'}</div>}
        {placeOpen && <PlaceMap spec={spec} onClose={() => setPlaceOpen(false)} />}
        {toast && <div className="toast">{toast}</div>}
        {city && (
          <div className="cityattr">
            <img src="https://www.gstatic.com/images/branding/googlelogo/svg/googlelogo_light_clr_74x24px.svg" alt="Google" height="16" />
            <span>{cityInfo.msg || cityInfo.attr || 'Imagery © Google'}</span>
          </div>
        )}
        <Scene
          spec={spec} world={world} items={items} selectedId={selectedId} mode={mode} vis={vis} cut={cut} show={show}
          dragRef={dragRef} onSelect={setSelected} onMove={onMove} onDragEnd={() => {}}
          clearance={clearance} minWalk={minWalk}
          measure={{ on: measureOn && mode !== 'walk', pending, list: measures, onPoint: onMeasurePoint }}
        />
      </main>

      <aside className="right">
        <section>
          <h2>Selected</h2>
          {!selected ? <p className="muted">Click a piece to edit its size, position and clearances.</p> : (
            <>
              <div className="selname">{selected.locked ? '🔒 ' : ''}{selected.name}</div>
              <div className="grid3">
                <Num label="Width" value={selected.w} suffix="in" onCommit={(v) => v >= 6 && tryUpdate(selected.uid, { w: v })} />
                <Num label="Depth" value={selected.d} suffix="in" onCommit={(v) => v >= 6 && tryUpdate(selected.uid, { d: v })} />
                <Num label="Height" value={selected.h} suffix="in" onCommit={(v) => v >= 3 && !lockedGuard() && patch(selected.uid, { h: v })} />
                <Num label="X" value={selected.x} suffix="in" onCommit={(v) => tryUpdate(selected.uid, { x: v })} />
                <Num label="Y" value={selected.y} suffix="in" onCommit={(v) => tryUpdate(selected.uid, { y: v })} />
                <Num label="Rot" value={selected.rot} suffix="°" onCommit={(v) => tryUpdate(selected.uid, { rot: ((v % 360) + 360) % 360 })} />
                <Num label="Off floor" value={selected.elev || 0} suffix="in" onCommit={(v) => v >= 0 && v <= 100 && tryUpdate(selected.uid, { elev: v })} />
              </div>
              <div className="row">
                <button onClick={() => rotate(-90)}>⟲ 90°</button><button onClick={() => rotate(-15)}>⟲ 15°</button>
                <button onClick={() => rotate(15)}>15° ⟳</button><button onClick={() => rotate(90)}>90° ⟳</button>
              </div>
              <div className="row">
                <button onClick={() => snapTo('wall')} title="Back flush against the nearest wall, front facing the room">Snap to wall</button>
                <button onClick={() => snapTo('column')} title="Back against the nearest support pillar, front facing away from it">Snap to pillar</button>
              </div>
              <div className="row">
                <button className={selected.locked ? 'on' : ''} onClick={toggleLock} title="Locked pieces cannot be dragged, moved, resized or deleted">{selected.locked ? '🔒 Locked (click to unlock)' : '🔓 Lock in place'}</button>
              </div>
              <div className="row"><button onClick={duplicate}>Duplicate</button><button className="danger" onClick={remove}>Delete</button></div>
              {swingWarn.length > 0 && <p className="warn">⚠ Blocks door swing: {swingWarn.join(', ')}</p>}
              <h3>Clearance <small>front faces the arrow</small></h3>
              <table className="clr"><tbody>
                {clearance && ['front', 'back', 'left', 'right'].map((s) => {
                  const v = clearance[s]
                  const cls = v.dist <= 0.5 ? 'touch' : !v.open && v.dist < minWalk ? 'tight' : 'ok'
                  return <tr key={s} className={cls}><th>{s}</th><td>{v.open ? '> 14\'' : fmtFtIn(v.dist)}</td><td>{v.dist <= 0.5 ? `touching ${v.blocker}` : v.open ? 'open' : `to ${v.blocker}`}</td></tr>
                })}
              </tbody></table>
              <label className="num wide"><span>Flag walkways under</span>
                <input type="number" value={minWalk} min={0} max={60} onChange={(e) => setMinWalk(+e.target.value)} /><em>in</em></label>
            </>
          )}
        </section>

        <section>
          <h2>View</h2>
          <label className="slider">Wall height cut: <b>{cut >= 108 ? 'full' : `${cut}″`}</b>
            <input type="range" min={0} max={108} step={6} value={cut} onChange={(e) => setCut(+e.target.value)} /></label>
          <div className="checks">
            <Check on={vis.walls} set={() => toggleVis('walls')} label="Walls" />
            <Check on={vis.ceiling} set={() => toggleVis('ceiling')} label="Ceiling" />
            <Check on={vis.windows} set={() => toggleVis('windows')} label="Windows" />
            <Check on={vis.doors} set={() => toggleVis('doors')} label="Doors" />
            <Check on={vis.fixtures} set={() => toggleVis('fixtures')} label="Kitchen/bath" />
            <Check on={vis.furniture} set={() => toggleVis('furniture')} label="Furniture" />
            <Check on={show.swings} set={() => toggleShow('swings')} label="Door swings" />
            <Check on={show.labels} set={() => toggleShow('labels')} label="Room labels" />
            <Check on={show.dims} set={() => toggleShow('dims')} label="Dimension guides" />
            <Check on={show.clearance} set={() => toggleShow('clearance')} label="Clearances" />
          </div>
          <label className="num wide"><span>Drag snap</span>
            <select value={snapIn} onChange={(e) => setSnapIn(+e.target.value)}>
              <option value={0}>off</option><option value={1}>1″</option><option value={3}>3″</option><option value={6}>6″</option><option value={12}>12″</option>
            </select></label>
        </section>

        <section>
          <h2>Measurements <button className="mini" onClick={() => { setMeasures([]); setPending(null) }}>clear</button></h2>
          {measures.length === 0 ? <p className="muted">Use <b>Measure</b> in the top bar.</p> :
            <ul className="mlist">{measures.map((m, i) => <li key={i}>{fmtFtIn(Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1]))}</li>)}</ul>}
        </section>

        <section>
          <h2>Model accuracy</h2>
          <p className="muted">{spec.meta.note}</p>
          <table className="val"><tbody>
            {spec.validation.map((v) => <tr key={v.check}><td>{v.check}</td><td>{v.measured_in}″</td><td className={Math.abs(v.error_pct) > 2 ? 'tight' : 'ok'}>{v.error_pct > 0 ? '+' : ''}{v.error_pct}%</td></tr>)}
          </tbody></table>
          <details><summary>Flags &amp; assumptions ({spec.flags.length})</summary>
            <ul className="flags">{spec.flags.map((f, i) => <li key={i}>{f}</li>)}</ul>
            <ul className="flags">{spec.assumptions.map((a) => <li key={a.id}><code>{a.id}</code> = {a.value} — {a.source}</li>)}</ul>
          </details>
        </section>
      </aside>
    </div>
  )
}
