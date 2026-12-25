/**
 * Tiny HTTP helpers for the TOC routes.
 *
 * The browser reaches these routes as same-origin fetches from the DSH page.
 * Desktop loads the page over a custom scheme, so a missing or non-HTTP
 * Origin counts as same-app rather than untrusted; loopback remains the
 * transport-level guard for everything else.
 */

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message || code)
    this.status = status
    this.code = code
  }
}

export function sendJson(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

export function sendOk(res, value) {
  sendJson(res, 200, { ok: true, value })
}

export function sendFail(res, status, code, message) {
  sendJson(res, status, { ok: false, code, message: message || code })
}

function remoteAddress(req) {
  const socket = req.socket || req.connection
  return String((socket && socket.remoteAddress) || '')
}

function isLoopback(req) {
  const address = remoteAddress(req)
  // An in-process carrier (Desktop's custom scheme) may report no peer at all.
  if (!address) return true
  return address === '::1' || address === '::ffff:127.0.0.1' || address.startsWith('127.')
}

function sameOrigin(req) {
  const origin = req.headers.origin
  if (!origin) return true
  if (origin === 'null') return true
  try {
    const parsed = new URL(origin)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true
    return parsed.host === req.headers.host
  } catch {
    return true
  }
}

function hostIsLoopback(req) {
  const raw = String(req.headers.host || '').trim().toLowerCase()
  if (!raw) return false
  let hostname
  try {
    hostname = new URL('http://' + raw).hostname
  } catch {
    return false
  }
  if (hostname === 'localhost') return true
  if (hostname === '[::1]' || hostname === '[::ffff:7f00:1]') return true
  return hostname.startsWith('127.')
}

/** Gate every reading route: loopback peer, loopback Host literal, same-app Origin. */
export function admitRead(req, res) {
  if (!isLoopback(req)) {
    sendFail(res, 403, 'peer', 'loopback peers only')
    return false
  }
  if (!hostIsLoopback(req)) {
    sendFail(res, 403, 'host', 'loopback host required')
    return false
  }
  if (!sameOrigin(req)) {
    sendFail(res, 403, 'origin', 'untrusted origin')
    return false
  }
  return true
}

/** Gate every mutating route. Returns false when a response was already sent. */
export function admitMutation(req, res) {
  if (req.method !== 'POST') {
    sendFail(res, 405, 'method', 'POST only')
    return false
  }
  const contentType = String(req.headers['content-type'] || '')
  if (!contentType.toLowerCase().startsWith('application/json')) {
    sendFail(res, 415, 'content-type', 'application/json required')
    return false
  }
  if (!isLoopback(req)) {
    sendFail(res, 403, 'peer', 'loopback peers only')
    return false
  }
  if (!sameOrigin(req)) {
    sendFail(res, 403, 'origin', 'untrusted origin')
    return false
  }
  return true
}

export async function readJsonBody(req, limit = 65536) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new HttpError(413, 'body-too-large', 'request body is too large')
    chunks.push(chunk)
  }
  if (size === 0) return {}
  let value
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'bad-json', 'request body must be JSON')
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'bad-json', 'request body must be a JSON object')
  }
  return value
}

export function asHttpError(error) {
  if (error instanceof HttpError) return error
  const message = error && typeof error.message === 'string' ? error.message : String(error)
  const status = Number(error && error.statusCode) || 500
  return new HttpError(status === 500 ? 502 : status, 'upstream', message)
}