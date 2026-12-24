// Cloudflare Access JWT verification (defence in depth: the pod is only reachable through the tunnel, but any in-cluster
// client could spoof headers, so we check the signed assertion that Access adds to every authenticated request).
import { createRemoteJWKSet, jwtVerify } from 'jose'

export function accessVerifier({ teamDomain, audiences }) {
  if (!teamDomain || !audiences?.length) return null
  const jwks = createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`))
  return async (token) => (await jwtVerify(token, jwks, { issuer: `https://${teamDomain}`, audience: audiences })).payload
}

export const accessMiddleware = (verify) => async (req, res, next) => {
  if (req.path === '/healthz') return next()
  if (!verify) return next() // local development only; index.js refuses to start without it in production
  const token = req.get('cf-access-jwt-assertion')
  if (!token) return res.status(401).json({ error: 'Cloudflare Access assertion missing' })
  try {
    req.access = await verify(token)
    next()
  } catch {
    res.status(403).json({ error: 'invalid Cloudflare Access token' })
  }
}
