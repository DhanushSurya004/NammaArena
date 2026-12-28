import { createPublicKey, verify as verifySignature } from 'node:crypto'

let cachedKeys = new Map()
let keysExpireAt = 0

async function googleSigningKeys() {
  if (Date.now() < keysExpireAt && cachedKeys.size) return cachedKeys
  const response = await fetch('https://www.googleapis.com/oauth2/v3/certs')
  if (!response.ok) throw new Error('Could not retrieve Google signing keys.')
  const { keys = [] } = await response.json()
  cachedKeys = new Map(keys.filter((key) => key.kid && key.kty === 'RSA').map((key) => [key.kid, createPublicKey({ key, format: 'jwk' })]))
  const maxAge = Number(response.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1] || 300)
  keysExpireAt = Date.now() + Math.max(60, Math.min(maxAge, 3600)) * 1000
  return cachedKeys
}

export async function verifyGoogleCredential(token, clientId) {
  const parts = token.split('.')
  if (parts.length !== 3 || parts.some((part) => !part)) throw new Error('Invalid Google credential.')
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'))
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error('Invalid Google credential algorithm.')
  const key = (await googleSigningKeys()).get(header.kid)
  if (!key) {
    keysExpireAt = 0
    const refreshedKey = (await googleSigningKeys()).get(header.kid)
    if (!refreshedKey) throw new Error('Google signing key was not found.')
    if (!verifySignature('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), refreshedKey, Buffer.from(parts[2], 'base64url'))) throw new Error('Invalid Google credential signature.')
  } else if (!verifySignature('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'))) {
    throw new Error('Invalid Google credential signature.')
  }
  const issuerValid = payload.iss === 'accounts.google.com' || payload.iss === 'https://accounts.google.com'
  const audienceValid = payload.aud === clientId || (Array.isArray(payload.aud) && payload.aud.includes(clientId))
  if (!issuerValid || !audienceValid || !Number.isFinite(payload.exp) || payload.exp <= Date.now() / 1000) {
    throw new Error('Google credential claims are invalid or expired.')
  }
  return payload
}
