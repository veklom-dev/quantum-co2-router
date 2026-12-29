import crypto from 'crypto'

import { NextResponse } from 'next/server'

import {
  CircuitOpenError,
  fetchWithCircuitBreakerAndTimeout,
  getCircuitBreakerSnapshot,
  resolveProxyCircuitGroup,
} from '@/lib/circuit-breaker'
import { env, engineConfigured, getEngineBaseUrl, getEngineTimeoutMs } from '@/lib/env'
import { corsHeaders } from '@/lib/http'

const FORWARDED_HEADERS = ['accept', 'content-type', 'x-request-id', 'x-ecobe-signature'] as const
const HOP_BY_HOP_HEADERS = [
  'connection',
  'content-encoding',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
]
const SIGNED_DECISION_PATHS = new Set(['ci/route', 'ci/authorize', 'ci/carbon-route'])
const FORWARDED_PATH_PREFIXES = [
  'health',
  'ready',
  'methodology',
  'dashboard',
  'system',
  'ci',
  'intelligence',
  'integrations/dekes',
  'forecasting',
  'route',
  'energy',
  'patterns',
  'disclosure',
  'water',
  'carbon-ledger',
  'dks',
  'adapters',
]
const BLOCKED_PATH_PREFIXES = [
  'internal',
  'events',
  'integrations/webhooks',
  'integrations/events/outbox',
  'organizations',
  'doctrine',
]

function getDecisionApiSignatureSecret() {
  const raw = process.env.DECISION_API_SIGNATURE_SECRET ?? ''
  const cleaned = raw
    .replace(/\\r\\n|\\n|\\r/g, '')
    .replace(/[\r\n]+/g, '')
    .trim()
  return cleaned.length > 0 ? cleaned : null
}

function signDecisionBody(body: Buffer) {
  const secret = getDecisionApiSignatureSecret()
  if (!secret) return null
  return crypto.createHmac('sha256', secret).update(body).digest('hex')
}

function isSafePathSegment(segment: string) {
  if (!segment || segment === '.' || segment === '..') return false
  if (segment.includes('/') || segment.includes('\\') || segment.includes('\0')) return false

  let decoded: string
  try {
    decoded = decodeURIComponent(segment)
  } catch {
    return false
  }

  if (!decoded || decoded === '.' || decoded === '..') return false
  if (decoded.includes('/') || decoded.includes('\\') || decoded.includes('\0')) return false
  return true
}

function isProxyPathAllowed(joinedPath: string) {
  const normalized = joinedPath.replace(/^\/+/, '')
  if (!normalized) return false

  const segments = normalized.split('/')
  if (!segments.every(isSafePathSegment)) {
    return false
  }

  if (normalized === 'decisions/recent') return true

  if (BLOCKED_PATH_PREFIXES.some((prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`))) {
    return false
  }

  return FORWARDED_PATH_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  )
}

function resolveBrokerTargetPath(joinedPathRaw: string) {
  if (joinedPathRaw === 'decisions/recent') {
    return 'ci/decisions'
  }
  return joinedPathRaw
}

async function proxy(request: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  if (!engineConfigured()) {
    return NextResponse.json(
      {
        error: 'Broker target is not configured. Set ECOBE_ENGINE_URL.',
        degraded: true,
      },
      {
        status: 503,
        headers: corsHeaders({
          'x-ecobe-broker': 'ecobe-mvp',
          'x-ecobe-degraded': 'true',
        }),
      },
    )
  }

  const engineBaseUrl = getEngineBaseUrl()
  if (!engineBaseUrl) {
    return NextResponse.json(
      {
        error: 'Broker target is not configured. Set ECOBE_ENGINE_URL.',
        degraded: true,
      },
      {
        status: 503,
        headers: corsHeaders({
          'x-ecobe-broker': 'ecobe-mvp',
          'x-ecobe-degraded': 'true',
        }),
      },
    )
  }

  const { path = [] } = await ctx.params
  if (path.length === 0 || !path.every(isSafePathSegment)) {
    return NextResponse.json(
      {
        error: `Path is not exposed by the ecobe-mvp broker: /api/v1/${path.join('/')}`,
      },
      { status: 404, headers: corsHeaders() },
    )
  }

  const joinedPathRaw = path.map((part) => decodeURIComponent(part)).join('/')
  if (!isProxyPathAllowed(joinedPathRaw)) {
    return NextResponse.json(
      {
        error: `Path is not exposed by the ecobe-mvp broker: /api/v1/${joinedPathRaw}`,
      },
      { status: 404, headers: corsHeaders() },
    )
  }

  const targetPathRaw = resolveBrokerTargetPath(joinedPathRaw)
  const joinedPath = targetPathRaw.split('/').map((part) => encodeURIComponent(part)).join('/')
  const baseUrl = new URL(engineBaseUrl)
  const basePath = baseUrl.pathname.replace(/\/+$/, '')
  const expectedPrefix = `${basePath}/api/v1/`
  const targetUrl = new URL(`${engineBaseUrl}/api/v1/${joinedPath}${new URL(request.url).search}`)

  if (
    targetUrl.origin !== baseUrl.origin ||
    !targetUrl.pathname.startsWith(expectedPrefix) ||
    !isProxyPathAllowed(targetUrl.pathname.slice(expectedPrefix.length))
  ) {
    return NextResponse.json(
      {
        error: `Path is not exposed by the ecobe-mvp broker: /api/v1/${joinedPathRaw}`,
      },
      { status: 404, headers: corsHeaders() },
    )
  }
  const headers = new Headers()

  for (const header of FORWARDED_HEADERS) {
    const value = request.headers.get(header)
    if (value) headers.set(header, value)
  }

  if (!env.ECOBE_ENGINE_INTERNAL_KEY) {
    return NextResponse.json(
      {
        error: 'Engine internal auth key is not configured on ecobe-mvp.',
        degraded: true,
      },
      {
        status: 503,
        headers: corsHeaders({
          'x-ecobe-broker': 'ecobe-mvp',
          'x-ecobe-degraded': 'true',
        }),
      },
    )
  }

  headers.set('authorization', `Bearer ${env.ECOBE_ENGINE_INTERNAL_KEY}`)
  headers.set('x-ecobe-internal-key', env.ECOBE_ENGINE_INTERNAL_KEY)
  headers.set('x-api-key', env.ECOBE_ENGINE_INTERNAL_KEY)
  headers.set('x-ecobe-broker-id', env.ECOBE_BROKER_ID)

  const bodyBuffer =
    request.method === 'GET' || request.method === 'HEAD'
      ? undefined
      : Buffer.from(await request.arrayBuffer())

  if (
    bodyBuffer &&
    SIGNED_DECISION_PATHS.has(joinedPathRaw) &&
    !headers.has('x-ecobe-signature')
  ) {
    const signature = signDecisionBody(bodyBuffer)
    if (signature) {
      headers.set('x-ecobe-signature', `v1=${signature}`)
    }
  }

  const circuitGroup = resolveProxyCircuitGroup(joinedPathRaw, request.method)

  let upstream: Response
  try {
    upstream = await fetchWithCircuitBreakerAndTimeout(
      circuitGroup,
      targetUrl,
      {
        method: request.method,
        headers,
        body: bodyBuffer,
        cache: 'no-store',
        redirect: 'manual',
      },
      { timeoutMs: getEngineTimeoutMs() },
    )
  } catch (error) {
    if (error instanceof CircuitOpenError) {
      return NextResponse.json(
        {
          error: error.message,
          degraded: true,
          circuitState: 'open',
          circuitGroup,
        },
        {
          status: 503,
          headers: corsHeaders({
            'x-ecobe-broker': 'ecobe-mvp',
            'x-ecobe-degraded': 'true',
            'x-ecobe-circuit-state': 'open',
          }),
        },
      )
    }

    const circuitState = getCircuitBreakerSnapshot(circuitGroup).state
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Upstream broker request failed',
        degraded: true,
        circuitState,
        circuitGroup,
      },
      {
        status: 502,
        headers: corsHeaders({
          'x-ecobe-broker': 'ecobe-mvp',
          'x-ecobe-degraded': 'true',
          'x-ecobe-circuit-state': circuitState,
        }),
      },
    )
  }

  const circuitState = getCircuitBreakerSnapshot(circuitGroup).state
  const responseHeaders = corsHeaders(upstream.headers)
  for (const header of HOP_BY_HOP_HEADERS) {
    responseHeaders.delete(header)
  }
  responseHeaders.set('x-ecobe-broker', 'ecobe-mvp')
  responseHeaders.set('x-ecobe-upstream', 'engine-internal')
  responseHeaders.set('x-ecobe-circuit-state', circuitState)
  if (upstream.status >= 500) {
    responseHeaders.set('x-ecobe-degraded', 'true')
  }

  const responseBody = await upstream.arrayBuffer()
  return new NextResponse(responseBody, {
    status: upstream.status,
    headers: responseHeaders,
  })
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: corsHeaders(),
  })
}

export async function GET(request: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  return proxy(request, ctx)
}

export async function POST(request: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  return proxy(request, ctx)
}

export async function PUT(request: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  return proxy(request, ctx)
}

export async function PATCH(request: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  return proxy(request, ctx)
}

export async function DELETE(request: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  return proxy(request, ctx)
}
