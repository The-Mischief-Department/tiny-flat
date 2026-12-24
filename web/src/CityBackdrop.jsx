// Google Photorealistic 3D Tiles placed behind the model so the real city shows through its windows.
// Tiles stream straight from Google with the referrer-restricted browser key from /api/config. Attribution is shown (required by Google).
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { TilesRenderer } from '3d-tiles-renderer'
import { GLTFExtensionsPlugin, GoogleCloudAuthPlugin, ReorientationPlugin } from '3d-tiles-renderer/plugins'
import { BUILDING } from './windowView.js'
import { setCityInfo, useSettings } from './settings.js'

const IN_PER_M = 39.3701
const rad = (d) => (d * Math.PI) / 180
const Y = new THREE.Vector3(0, 1, 0)

// Cut a hole in the streamed tiles around the apartment so the tower's own photogrammetry mesh never covers the model.
function patchMaterial(mat, hole) {
  if (mat.userData.__hole) return
  mat.userData.__hole = true
  const prev = mat.onBeforeCompile
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer)
    shader.uniforms.uHole = hole
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHoleWPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHoleWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHoleWPos;\nuniform vec4 uHole;')
      .replace('void main() {', 'void main() {\n  if (distance(vHoleWPos, uHole.xyz) < uHole.w) discard;')
  }
  mat.needsUpdate = true
}

export default function CityBackdrop({ extent }) {
  const { camera, gl } = useThree()
  const S = useSettings()
  const [key, setKey] = useState(null)
  const setMsg = (m) => setCityInfo({ msg: m })
  const setAttr = (a) => setCityInfo({ attr: a })
  const tilesRef = useRef(null), camRef = useRef(null), outer = useRef(null)
  const hole = useRef({ value: new THREE.Vector4(0, 0, 0, 0) }).current
  const [tiles, setTiles] = useState(null)

  useEffect(() => {
    let dead = false
    fetch('/api/config').then((r) => r.json()).then((c) => { if (!dead) { if (c.mapsKey) setKey(c.mapsKey); else setMsg('No Google Maps key configured on the server.') } })
      .catch(() => !dead && setMsg('Could not read the Maps configuration.'))
    return () => { dead = true }
  }, [])

  useEffect(() => {
    if (!key) return
    const t = new TilesRenderer()
    t.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: key, autoRefreshToken: true }))
    t.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: new DRACOLoader().setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/') }))
    t.registerPlugin(new ReorientationPlugin({ lat: rad(BUILDING.lat), lon: rad(BUILDING.lng), height: 0, recenter: true }))
    t.addEventListener('load-model', ({ scene }) => scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => patchMaterial(m, hole)) }))
    t.addEventListener('load-error', () => setMsg('Some city tiles failed to load.'))
    tilesRef.current = t; setTiles(t); setMsg('')
    return () => { tilesRef.current = null; setTiles(null); t.dispose() }
  }, [key, hole])

  // ReorientationPlugin owns tiles.group (it puts the chosen lat/lng at the origin with +Y up, +X WEST, +Z NORTH), so our own
  // transform goes on a parent group. Map tile-local metres to the scene (inches, x east, z = -north) with the apartment centre
  // at its real position, rotated by the plan-to-true north offset.
  useEffect(() => {
    const g = outer.current
    if (!tiles || !g) return
    const P0 = new THREE.Vector3(extent[0] / 2, 0, -extent[1] / 2) // scene point of the apartment centre (inches)
    const H = S.groundM + (S.floor - 1) * S.floorH + 1.6 + S.hAdj // ellipsoid height of eye level, metres
    const A = new THREE.Vector3(-S.ex, H, S.ny) // apartment in plugin-local metres
    const theta = rad(S.northOffset) + Math.PI // plugin frame (west/north) to scene frame (east/-north) is a half turn
    g.scale.setScalar(IN_PER_M)
    g.rotation.set(0, theta, 0)
    g.position.copy(P0).sub(A.multiplyScalar(IN_PER_M).applyAxisAngle(Y, theta))
    g.updateMatrixWorld(true)
    hole.value.set(P0.x, P0.y, P0.z, S.clearM * IN_PER_M)
  }, [tiles, extent, S.northOffset, S.floor, S.floorH, S.groundM, S.hAdj, S.ex, S.ny, S.clearM, hole])

  const tick = useRef(0)
  useFrame(() => {
    const t = tilesRef.current
    if (!t) return
    if (camRef.current !== camera) { if (camRef.current) t.deleteCamera(camRef.current); t.setCamera(camera); camRef.current = camera }
    t.setResolutionFromRenderer(camera, gl)
    camera.updateMatrixWorld()
    t.update()
    if (++tick.current % 45 === 0) {
      const list = t.getAttributions([]).filter((a) => a.type === 'string').map((a) => a.value).filter(Boolean)
      setAttr(list.join(' · '))
    }
  })

  useEffect(() => { setCityInfo({ msg: 'Loading city…', attr: '' }); return () => setCityInfo({ msg: '', attr: '' }) }, [])
  return <group ref={outer}>{tiles && <primitive object={tiles.group} />}</group>
}
