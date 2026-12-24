import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Edges, Html, Line, OrbitControls, OrthographicCamera, PerspectiveCamera, PointerLockControls, useGLTF } from '@react-three/drei'
import { furnitureParts } from './furnitureModel.js'
import { fmtFtIn, isValidPlacement, obbPoly } from './geometry.js'
import CityBackdrop from './CityBackdrop.jsx'
import { useSettings } from './settings.js'

const footprintPts = (it) => {
  const hw = it.w / 2, hd = it.d / 2, t = it.arm || 36
  const loc = it.shape === 'L'
    ? [[-hw, -hd], [-hw + t, -hd], [-hw + t, hd - t], [hw, hd - t], [hw, hd], [-hw, hd]]
    : [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]]
  return [...loc, loc[0]].map(([x, y]) => [x, 0.3, -y])
}

// plan (x east, y north, z up) -> three (x, y up, z = -north). Scene units are inches.
const P = (x, y, z = 0) => [x, z, -y]
const FLOOR = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
const GLB = `${import.meta.env.BASE_URL}apartment.glb`
const EYE = 64

const GROUPS = [
  ['Furniture_', 'sample'], ['Ceiling', 'ceiling'], ['Floor_', 'floors'], ['Wall_', 'walls'], ['Column_', 'walls'],
  ['Closet_', 'fixtures'], ['Window_', 'windows'], ['Door_', 'doors'], ['Kitchen_', 'fixtures'], ['Bathroom_', 'fixtures'], ['Laundry_', 'fixtures'],
]
const groupOf = (name) => {
  if (name.startsWith('Door_') && name.includes('Swing')) return 'swings'
  for (const [p, g] of GROUPS) if (name.startsWith(p)) return g
  return null
}

function Shell({ vis, cut }) {
  const { scene } = useGLTF(GLB)
  const root = useMemo(() => scene.clone(true), [scene])
  const plane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, -1, 0), 108), [])
  useEffect(() => {
    root.traverse((o) => {
      const g = groupOf(o.name)
      o.userData.group = g
      if (o.isMesh) {
        let p = o
        while (p && !p.userData.group) p = p.parent
        o.userData.group = p ? p.userData.group : null
        o.material = o.material.clone()
        const grp = o.userData.group
        o.material.side = THREE.DoubleSide // tub/inset meshes have inward faces
        if (['walls', 'windows', 'doors'].includes(grp)) { o.material.clippingPlanes = [plane] }
        if (grp === 'walls') { o.material.polygonOffset = true; o.material.polygonOffsetFactor = 1; o.material.polygonOffsetUnits = 1 }
        if (o.material.name === 'Glass') { o.material.transparent = true; o.material.opacity = 0.22; o.material.depthWrite = false }
        if (grp === 'swings') { o.material.transparent = true; o.material.opacity = 0.35; o.material.depthWrite = false }
      }
    })
  }, [root, plane])
  useEffect(() => {
    plane.constant = cut
    root.traverse((o) => { if (o.userData.group) o.visible = !!vis[o.userData.group] })
  }, [root, vis, cut, plane])
  return <primitive object={root} scale={1 / 0.0254} />
}

function FurnitureItem({ item, color, selected, onDown, interactive }) {
  const parts = useMemo(() => furnitureParts(item.kind, item.w, item.d, item.h, item.elev || 0, item.arm || 36, item.parts), [item.kind, item.w, item.d, item.h, item.elev, item.arm, item.parts])
  return (
    <group position={P(item.x, item.y)} rotation={[0, (item.rot * Math.PI) / 180, 0]}
      onPointerDown={interactive ? onDown : undefined}>
      {parts.map((b, i) => (
        <mesh key={i} position={[b.p[0], b.p[2], -b.p[1]]}>
          <boxGeometry args={[b.s[0], b.s[2], b.s[1]]} />
          <meshStandardMaterial color={b.color || color} emissive={selected ? '#2f6fed' : '#000'} emissiveIntensity={selected ? 0.35 : 0} roughness={0.75} />
          {selected && <Edges color="#8ab4ff" />}
        </mesh>
      ))}
      {/* footprint + front marker */}
      <Line points={footprintPts(item)}
        color={selected ? '#8ab4ff' : '#00000044'} lineWidth={selected ? 2 : 1} />
      {selected && (
        <Line points={[[-6, 0.4, -item.d / 2 - 2], [0, 0.4, -item.d / 2 - 9], [6, 0.4, -item.d / 2 - 2]]} color="#8ab4ff" lineWidth={2} />
      )}
    </group>
  )
}

function Dim({ a, b, label, color = '#e8b04b', z = 0.5, offset = [0, 0] }) {
  const pa = [a[0] + offset[0], z, -(a[1] + offset[1])]
  const pb = [b[0] + offset[0], z, -(b[1] + offset[1])]
  const mid = [(pa[0] + pb[0]) / 2, z, (pa[2] + pb[2]) / 2]
  return (
    <group>
      <Line points={[P(a[0], a[1], z), pa, pb, P(b[0], b[1], z)]} color={color} lineWidth={1.5} />
      <Html position={mid} center zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
        <div className="dimlabel" style={{ borderColor: color }}>{label}</div>
      </Html>
    </group>
  )
}

function Guides({ spec, show }) {
  const rooms = useMemo(() => spec.rooms.map((r) => {
    let sx = 0, sy = 0, sa = 0
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const [a, b, c, d] of r.rects) {
      const ar = (c - a) * (d - b)
      sx += ((a + c) / 2) * ar; sy += ((b + d) / 2) * ar; sa += ar
      x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, c); y1 = Math.max(y1, d)
    }
    return { ...r, cx: sx / sa, cy: sy / sa, bbox: [x0, y0, x1, y1] }
  }), [spec])
  const [W, D] = spec.meta.extent_in
  return (
    <group>
      {show.labels && rooms.map((r) => (
        <Html key={r.id} position={P(r.cx, r.cy, 1)} center zIndexRange={[4, 0]} style={{ pointerEvents: 'none' }}>
          <div className="roomlabel">{r.name}<small>{r.area_sqft} sf</small></div>
        </Html>
      ))}
      {show.dims && (
        <>
          <Dim a={[0, 0]} b={[W, 0]} offset={[0, -30]} label={`${fmtFtIn(W)} overall`} color="#9ad1a0" />
          <Dim a={[0, 0]} b={[0, D]} offset={[-30, 0]} label={`${fmtFtIn(D)} overall`} color="#9ad1a0" />
          {rooms.filter((r) => ['BED1', 'BED2', 'LIVING', 'BATH'].includes(r.id)).map((r) => {
            const [x0, y0, x1, y1] = r.bbox
            return (
              <group key={r.id}>
                <Dim a={[x0, y0 + 6]} b={[x1, y0 + 6]} label={fmtFtIn(x1 - x0)} z={0.6} />
                <Dim a={[x0 + 6, y0]} b={[x0 + 6, y1]} label={fmtFtIn(y1 - y0)} z={0.6} />
              </group>
            )
          })}
        </>
      )}
    </group>
  )
}

function ClearanceLines({ item, cl, minWalk }) {
  if (!item || !cl) return null
  const a = (item.rot * Math.PI) / 180
  const c = Math.cos(a), s = Math.sin(a)
  const half = { front: item.d / 2, back: item.d / 2, right: item.w / 2, left: item.w / 2 }
  return Object.entries(cl).map(([side, v]) => {
    const dist = Math.min(v.dist, 96)
    const [dx, dy] = v.dir
    const sx = item.x + dx * half[side]
    const sy = item.y + dy * half[side]
    void c; void s
    const bad = !v.open && v.dist > 0.5 && v.dist < minWalk
    const col = v.dist <= 0.5 ? '#6b7280' : bad ? '#ef6a5b' : '#4fc08d'
    const label = v.open ? '>8\'' : fmtFtIn(v.dist)
    return v.dist <= 0.5 ? null : (
      <Dim key={side} a={[sx, sy]} b={[sx + dx * dist, sy + dy * dist]} label={label} color={col} z={1} />
    )
  })
}

function SwingFans({ world, show }) {
  if (!show) return null
  return world.swings.map((sw) => (
    <Line key={sw.id} points={[...sw.poly, sw.poly[0]].map(([x, y]) => P(x, y, 0.6))} color="#2ea043" lineWidth={1} dashed dashSize={3} gapSize={2} />
  ))
}

function Cameras({ mode, spec, far3d }) {
  const size = useThree((s) => s.size)
  const [W, D] = spec.meta.extent_in
  const cx = W / 2, cy = D / 2
  const zTop = Math.min(size.width / (W * 1.3), size.height / (D * 1.3))
  const zIso = Math.min(size.width / 560, size.height / 440)
  if (mode === 'top') {
    return (
      <>
        <OrthographicCamera key="top" makeDefault position={[cx, 900, -cy + 0.01]} up={[0, 0, -1]} zoom={zTop} near={1} far={3000} />
        <OrbitControls key="top-c" makeDefault target={[cx, 0, -cy]} enableRotate={false} screenSpacePanning />
      </>
    )
  }
  if (mode === 'iso') {
    const h = 900 * Math.cos(0.6155)
    const p = [cx - h / Math.SQRT2, 900 * Math.sin(0.6155), -cy + h / Math.SQRT2]
    return (
      <>
        <OrthographicCamera key="iso" makeDefault position={p} zoom={zIso} near={-3000} far={4000} />
        <OrbitControls key="iso-c" makeDefault target={[cx, 0, -cy]} />
      </>
    )
  }
  if (mode === 'walk') return <PerspectiveCamera key="walk" makeDefault position={[110, EYE, -50]} fov={70} near={1} far={far3d} />
  return (
    <>
      <PerspectiveCamera key="orbit" makeDefault position={[cx - 260, 330, -cy + 420]} fov={42} near={1} far={far3d} />
      <OrbitControls key="orbit-c" makeDefault target={[cx, 20, -cy]} maxPolarAngle={Math.PI / 2 - 0.02} />
    </>
  )
}

function Walker({ world }) {
  const { camera, gl } = useThree()
  const ref = useRef()
  const keys = useRef({})
  const look = useSettings().look
  useEffect(() => {
    // "Look out this window" request from the Window view panel: stand at a spot facing a plan heading (0 = north, clockwise)
    if (look) {
      const h = (look.heading * Math.PI) / 180
      camera.position.set(look.x, EYE, -look.y)
      camera.lookAt(look.x + Math.sin(h) * 200, EYE - 3, -look.y - Math.cos(h) * 200)
    } else camera.lookAt(230, EYE, -200)
  }, [look, camera])
  useEffect(() => {
    const dn = (e) => { keys.current[e.code] = true }
    const up = (e) => { keys.current[e.code] = false }
    const click = () => { try { ref.current && ref.current.lock() } catch { /* pointer lock unavailable (embedded browsers) */ } }
    window.addEventListener('keydown', dn)
    window.addEventListener('keyup', up)
    gl.domElement.addEventListener('click', click)
    return () => {
      window.removeEventListener('keydown', dn); window.removeEventListener('keyup', up)
      gl.domElement.removeEventListener('click', click)
    }
  }, [camera, gl])
  useFrame((_, dt) => {
    const k = keys.current
    const f = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0)
    const r = (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0)
    if (!f && !r) { camera.position.y = EYE; return }
    const speed = (k.ShiftLeft || k.ShiftRight ? 130 : 66) * Math.min(dt, 0.05)
    const dir = new THREE.Vector3()
    camera.getWorldDirection(dir)
    dir.y = 0; dir.normalize()
    const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0))
    const mv = dir.multiplyScalar(f).add(right.multiplyScalar(r)).normalize().multiplyScalar(speed)
    const ok = (x, z) => isValidPlacement(world, obbPoly(x, -z, 14, 14, 0))
    const { x, z } = camera.position
    if (ok(x + mv.x, z + mv.z)) { camera.position.x += mv.x; camera.position.z += mv.z }
    else if (ok(x + mv.x, z)) camera.position.x += mv.x
    else if (ok(x, z + mv.z)) camera.position.z += mv.z
    camera.position.y = EYE
  })
  return <PointerLockControls ref={ref} />
}

function DragController({ dragRef, onMove, onEnd }) {
  const { gl, camera, raycaster, get } = useThree()
  useEffect(() => {
    const el = gl.domElement
    const hit = new THREE.Vector3()
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
    // OrbitControls listens on the canvas itself, so R3F's stopPropagation() does not stop it: the camera would orbit/pan
    // while a piece is being dragged. Switch the controls off for the duration of a drag.
    let locked = null
    const lock = () => {
      if (locked) return
      const c = get().controls
      if (c) { locked = c; c.enabled = false }
    }
    const unlock = () => { if (locked) { locked.enabled = true; locked = null } }
    const move = (e) => {
      const d = dragRef.current
      if (!d) return
      lock()
      e.preventDefault()
      const r = el.getBoundingClientRect()
      raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera)
      plane.constant = -(d.planeY || 0)
      if (raycaster.ray.intersectPlane(plane, hit)) onMove(d.id, hit.x + d.offX, -hit.z + d.offY)
    }
    const up = () => { if (dragRef.current) { dragRef.current = null; onEnd() } unlock() }
    // Capture phase on the document runs before OrbitControls' own move handler, so it never sees the first drag move.
    document.addEventListener('pointermove', move, { capture: true, passive: false })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('blur', up)
    return () => {
      document.removeEventListener('pointermove', move, { capture: true })
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('blur', up)
      unlock()
    }
  }, [gl, camera, raycaster, get, dragRef, onMove, onEnd])
  return null
}

function MeasureLayer({ on, world, pending, measures, onPoint }) {
  const snap = (x, y) => {
    let best = null, bd = 7
    for (const o of world.obstacles) for (const [vx, vy] of o.poly) {
      const d = Math.hypot(vx - x, vy - y)
      if (d < bd) { bd = d; best = [vx, vy] }
    }
    return best || [x, y]
  }
  return (
    <group>
      {on && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[182, 0.2, -164]}
          onPointerDown={(e) => { e.stopPropagation(); onPoint(snap(e.point.x, -e.point.z)) }}>
          <planeGeometry args={[600, 600]} />
          <meshBasicMaterial visible={false} />
        </mesh>
      )}
      {pending && <mesh position={P(pending[0], pending[1], 1)}><sphereGeometry args={[2.2, 12, 12]} /><meshBasicMaterial color="#ff4d9d" /></mesh>}
      {measures.map((m, i) => {
        const dx = m.b[0] - m.a[0], dy = m.b[1] - m.a[1]
        return <Dim key={i} a={m.a} b={m.b} z={1.2} color="#ff4d9d" label={`${fmtFtIn(Math.hypot(dx, dy))}  (Δx ${fmtFtIn(Math.abs(dx))}, Δy ${fmtFtIn(Math.abs(dy))})`} />
      })}
    </group>
  )
}

export default function Scene(props) {
  const { spec, world, items, selectedId, mode, vis, cut, show, dragRef, onSelect, onMove, onDragEnd, clearance, minWalk, measure } = props
  const selected = items.find((i) => i.uid === selectedId)
  const [W, D] = spec.meta.extent_in
  const city = useSettings().city
  return (
    <Canvas gl={{ antialias: true, localClippingEnabled: true }} onPointerMissed={() => !measure.on && onSelect(null)} dpr={[1, 2]}
      style={{ background: city ? 'linear-gradient(#5f9be0,#bcd8f2)' : 'linear-gradient(#cfd8e3,#f1f4f8)', touchAction: 'none' }}>
      <Cameras mode={mode} spec={spec} far3d={city ? 1500000 : mode === 'walk' ? 4000 : 5000} />
      {city && <CityBackdrop extent={spec.meta.extent_in} />}
      <hemisphereLight args={['#ffffff', '#9a9488', 1.1]} />
      <directionalLight position={[W * 0.2, 500, 200]} intensity={1.6} />
      <directionalLight position={[-300, 200, -500]} intensity={0.5} />
      <Shell vis={vis} cut={cut} />
      {!city && <mesh rotation={[-Math.PI / 2, 0, 0]} position={[W / 2, -2.6, -D / 2]}><planeGeometry args={[3000, 3000]} /><meshBasicMaterial color="#e6e9ee" /></mesh>}
      {vis.furniture && items.map((it) => (
        <FurnitureItem key={it.uid} item={it} color={it.color} selected={it.uid === selectedId} interactive={!measure.on && mode !== 'walk'}
          onDown={(e) => {
            e.stopPropagation()
            onSelect(it.uid)
            if (it.locked) return // locked pieces can be selected but never dragged
            const h = new THREE.Vector3()
            const planeY = e.point.y // drag on the horizontal plane through the grabbed point, so high pieces follow the cursor
            const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeY)
            if (e.ray.intersectPlane(dragPlane, h)) dragRef.current = { id: it.uid, offX: it.x - h.x, offY: it.y + h.z, planeY }
          }} />
      ))}
      <Guides spec={spec} show={show} />
      <SwingFans world={world} show={show.swings} />
      {show.clearance && selected && <ClearanceLines item={selected} cl={clearance} minWalk={minWalk} />}
      <MeasureLayer on={measure.on} world={world} pending={measure.pending} measures={measure.list} onPoint={measure.onPoint} />
      <DragController dragRef={dragRef} onMove={onMove} onEnd={onDragEnd} />
      {mode === 'walk' && <Walker world={world} />}
    </Canvas>
  )
}

useGLTF.preload(GLB)
