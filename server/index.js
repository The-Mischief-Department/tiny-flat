// Apartment twin server: serves the viewer, keeps the layout, and exposes it to Claude over MCP (POST /mcp).
import express from 'express'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { buildWorld } from '../web/src/geometry.js'
import { accessMiddleware, accessVerifier } from './access.js'
import { makeItem, protectLocked, sanitizeItems } from './layout.js'
import { Store } from './store.js'
import { buildServer } from './tools.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'))

export function createApp({ webDir, dataDir, verify = null, mapsKey = null } = {}) {
  const spec = readJson(path.join(webDir, 'apartment_spec.json'))
  const builtin = Object.fromEntries(readJson(path.join(webDir, 'furniture_catalog.json')).items.map((c) => [c.id, c]))
  const layout = readJson(path.join(webDir, 'default_layout.json'))
  const world = buildWorld(spec)
  const store = new Store({
    dir: dataDir,
    defaults: { items: layout.items.map((l) => makeItem(builtin[l.cat], { x: l.x, y: l.y, rot: l.rot })) },
  })

  const app = express()
  app.disable('x-powered-by')
  app.get('/healthz', (_req, res) => res.json({ ok: true, rev: store.state.rev }))
  app.use(accessMiddleware(verify))
  app.use(express.json({ limit: '2mb' }))

  // ---- viewer API ----
  // Browser Maps key for the window view. It is not secret in the browser sense (Google requires it in the page), so it is
  // protected by an HTTP-referrer + API restriction on Google's side; it lives in a k8s Secret, never in git.
  app.get('/api/config', (_req, res) => res.json({ mapsKey: mapsKey || null }))
  app.get('/api/state', (_req, res) => res.json(store.snapshot))
  app.put('/api/items', (req, res) => {
    const { items, baseRev } = req.body || {}
    if (baseRev !== store.state.rev) return res.status(409).json({ error: 'stale', ...store.snapshot })
    try {
      const clean = protectLocked(sanitizeItems(items), store.state.items)
      const rev = store.commit({ items: clean }, { coalesceMs: 1500 })
      res.json({ rev })
    } catch (e) { res.status(400).json({ error: e.message }) }
  })
  app.get('/api/events', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
    res.flushHeaders()
    const send = (rev) => res.write(`data: ${JSON.stringify({ rev })}\n\n`)
    send(store.state.rev)
    store.on('change', send)
    const ka = setInterval(() => res.write(': keepalive\n\n'), 25000)
    req.on('close', () => { clearInterval(ka); store.off('change', send) })
  })

  // ---- MCP (stateless streamable HTTP) ----
  app.post('/mcp', async (req, res) => {
    const server = buildServer({ store, world, spec, builtin })
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
    res.on('close', () => { transport.close(); server.close() })
    try {
      await server.connect(transport)
      await transport.handleRequest(req, res, req.body)
    } catch (e) {
      if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: e.message }, id: null })
    }
  })
  const noGet = (_req, res) => res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null })
  app.get('/mcp', noGet)
  app.delete('/mcp', noGet)

  app.use(express.static(webDir))
  return { app, store }
}

// ---- entrypoint ----
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const prod = process.env.NODE_ENV === 'production'
  const webDir = process.env.WEB_DIR || path.join(here, '..', 'web', prod ? 'dist' : 'public')
  const teamDomain = process.env.CF_ACCESS_TEAM_DOMAIN
  const audiences = (process.env.CF_ACCESS_AUD || '').split(',').map((s) => s.trim()).filter(Boolean)
  const verify = accessVerifier({ teamDomain, audiences })
  if (prod && !verify) {
    console.error('Refusing to start in production without CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD (Cloudflare Access verification).')
    process.exit(1)
  }
  const { app, store } = createApp({ webDir, dataDir: process.env.DATA_DIR || path.join(here, '..', 'data'), verify, mapsKey: process.env.GOOGLE_MAPS_API_KEY || null })
  const port = Number(process.env.PORT || 8080)
  const srv = app.listen(port, () => console.log(`apartment-twin on :${port} (access verification ${verify ? 'ON' : 'OFF (dev)'}, rev ${store.state.rev})`))
  const bye = () => { store.flush(); srv.close(() => process.exit(0)) }
  process.on('SIGTERM', bye)
  process.on('SIGINT', bye)
}
