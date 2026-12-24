// Shared, persisted settings for the window view (the Google 3D Maps panel and the city shown through the model's windows).
import { useSyncExternalStore } from 'react'
import { DEFAULTS } from './windowView.js'

const KEY = 'apartment-window-view-v1'
const BASE = {
  winId: 'living-w', northOffset: DEFAULTS.northOffset, tilt: DEFAULTS.tiltDeg, floor: DEFAULTS.floor, floorH: DEFAULTS.floorHeightM, outM: DEFAULTS.outM,
  // city shown through the 3D model's own windows
  look: null, city: false, ex: DEFAULTS.shiftEastM, ny: DEFAULTS.shiftNorthM, groundM: -25, hAdj: 0, clearM: 30,
}
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {} } catch { return {} } }
let state = { ...BASE, ...read() }
const subs = new Set()
export const getSettings = () => state
export const setSettings = (p) => {
  state = { ...state, ...p }
  try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* ignore */ }
  subs.forEach((f) => f())
}
const subscribe = (f) => { subs.add(f); return () => subs.delete(f) }
export const useSettings = () => useSyncExternalStore(subscribe, getSettings)

// Attribution / status text reported by the city tiles, shown by the page (outside the WebGL canvas).
let info = { msg: '', attr: '' }
const infoSubs = new Set()
export const setCityInfo = (p) => { info = { ...info, ...p }; infoSubs.forEach((f) => f()) }
export const useCityInfo = () => useSyncExternalStore((f) => { infoSubs.add(f); return () => infoSubs.delete(f) }, () => info)
