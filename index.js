/**
 * 会话助手 — Host half.
 *
 * Serves the TOC workbench pages from disk per request (frontend edits need no
 * restart) and keeps a small in-memory diagnostics ring the client shell posts
 * to, so jump/bridge behaviour can be read back over curl after a real run.
 */

import * as fs from 'node:fs'
import {
  admitMutation,
  admitRead,
  asHttpError,
  readJsonBody,
  sendFail,
  sendOk,
} from './lib/http.js'

export const name = 'turn-toc'
export const inject = ['webServer']

const PREFIX = '/toc/api'
const PUBLIC = new URL('./public/', import.meta.url)
const PKG = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const DIAG_LIMIT = 24
const diagRing = []

const STATIC_ROUTES = [
  { path: '/toc/ui', file: 'index.html', type: 'text/html' },
  { path: '/toc/ui/', file: 'index.html', type: 'text/html' },
  { path: '/toc/ui/index.html', file: 'index.html', type: 'text/html' },
  { path: '/toc/ui/dev.html', file: 'dev.html', type: 'text/html' },
  { path: '/toc/ui/assets/app.css', file: 'assets/app.css', type: 'text/css' },
  { path: '/toc/ui/assets/app.js', file: 'assets/app.js', type: 'text/javascript' },
]

function serveStatic(response, file, type) {
  try {
    const data = fs.readFileSync(new URL(file, PUBLIC))
    response.writeHead(200, {
      'content-type': type + '; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': data.length,
    })
    response.end(data)
  } catch {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    response.end('not found')
  }
}

function pushDiag(body) {
  const entry = { at: Date.now() }
  for (const key of ['kind', 'sessionId', 'turn', 'ok', 'reason', 'turns', 'currentTurn', 'chat', 'loaded', 'note']) {
    if (body[key] !== undefined) entry[key] = body[key]
  }
  diagRing.push(entry)
  if (diagRing.length > DIAG_LIMIT) diagRing.splice(0, diagRing.length - DIAG_LIMIT)
  return { stored: diagRing.length }
}

const GET_ROUTES = {
  '/health': () => ({ version: PKG.version, plugin: 'dsh-turn-toc', diag: diagRing.length }),
}

// The host exact-route table keys on path alone, so GET and POST /diag must
// share one registration whose handler branches on method.
const DIAG_PATH = PREFIX + '/diag'

async function runRoute(ctx, route, request, response) {
  if (request.method !== route.method) {
    sendFail(response, 405, 'method', `use ${route.method}`)
    return
  }
  try {
    if (route.method === 'GET') {
      if (!admitRead(request, response)) return
      let url
      try {
        url = new URL(request.url || '/', 'http://localhost')
      } catch {
        sendFail(response, 400, 'bad-url', 'unparsable request url')
        return
      }
      sendOk(response, await route.fn(ctx, url))
      return
    }
    if (!admitMutation(request, response)) return
    const body = await readJsonBody(request)
    sendOk(response, await route.fn(ctx, body))
  } catch (error) {
    const failure = asHttpError(error)
    sendFail(response, failure.status, failure.code, failure.message)
  }
}

export function apply(ctx, config = {}) {
  const routes = [
    ...Object.entries(GET_ROUTES).map(([path, fn]) => ({ method: 'GET', path: PREFIX + path, fn })),
    { method: 'DIAG', path: DIAG_PATH },
    ...STATIC_ROUTES.map((route) => ({ method: 'GET', path: route.path, static: route })),
  ]

  ctx.effect(() => {
    const disposers = routes.map((route) =>
      ctx.webServer.register({
        kind: 'exact',
        path: route.path,
        handler: (request, response) => {
          if (route.static) {
            if (!admitRead(request, response)) return
            if (request.method !== 'GET' && request.method !== 'HEAD') {
              sendFail(response, 405, 'method', 'use GET')
              return
            }
            serveStatic(response, route.static.file, route.static.type)
            return
          }
          if (route.method === 'DIAG') {
            if (request.method === 'GET') {
              if (!admitRead(request, response)) return
              sendOk(response, { entries: diagRing.slice() })
              return
            }
            if (request.method !== 'POST') {
              sendFail(response, 405, 'method', 'use GET or POST')
              return
            }
            void (async () => {
              try {
                if (!admitMutation(request, response)) return
                const body = await readJsonBody(request)
                sendOk(response, pushDiag(body || {}))
              } catch (error) {
                const failure = asHttpError(error)
                sendFail(response, failure.status, failure.code, failure.message)
              }
            })()
            return
          }
          void runRoute(ctx, route, request, response)
        },
      }),
    )
    return () => {
      for (const dispose of disposers) {
        try {
          if (typeof dispose === 'function') dispose()
        } catch {
          /* already gone */
        }
      }
    }
  })
}