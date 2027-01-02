import { NextResponse } from 'next/server'

import {
  buildFailClosedOpticalDenyResponse,
  evaluateOpticalGuardrail,
  parseQuantumAuthorizeInput,
  QUANTUM_ADAPTER_ID,
  translateProbeToAuthorizeRequest,
} from '@/lib/adapters/quantum-counterfactual'
import { env, engineConfigured, getEngineBaseUrl } from '@/lib/env'
import { corsHeaders } from '@/lib/http'

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: corsHeaders() })
}

export async function POST(request: Request) {
  let payload: unknown
  try {
    payload = await request.json()
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON payload for quantum counterfactual authorization.' },
      { status: 400, headers: corsHeaders() },
    )
  }

  const parsed = parseQuantumAuthorizeInput(payload)
  if (!parsed) {
    return NextResponse.json(
      { error: 'Invalid quantum authorization payload, dependency graph, or client-supplied guardrail override.' },
      { status: 400, headers: corsHeaders() },
    )
  }
  const { input: body, cpmSchedule } = parsed

  // Guardrail thresholds and freshness time are server-owned, never caller supplied.
  const verdict = evaluateOpticalGuardrail(body.probe)

  if (!verdict.admissible) {
    return NextResponse.json(buildFailClosedOpticalDenyResponse(body, verdict, cpmSchedule), {
      status: 403,
      headers: {
        ...Object.fromEntries(corsHeaders().entries()),
        'x-ecobe-adapter': QUANTUM_ADAPTER_ID,
        'x-ecobe-fail-closed': 'true',
      },
    })
  }

  const canonicalPayload = translateProbeToAuthorizeRequest(body, cpmSchedule)

  if (!engineConfigured()) {
    return NextResponse.json(
      {
        error: 'Broker target is not configured. Set ECOBE_ENGINE_URL and ECOBE_INTERNAL_API_KEY.',
        opticalGuardrail: verdict,
        canonicalRequestPreview: canonicalPayload,
      },
      { status: 503, headers: corsHeaders() },
    )
  }

  const engineBaseUrl = getEngineBaseUrl()
  const headers = new Headers({
    'content-type': 'application/json',
    authorization: `Bearer ${env.ECOBE_ENGINE_INTERNAL_KEY}`,
    'x-ecobe-internal-key': env.ECOBE_ENGINE_INTERNAL_KEY,
    'x-api-key': env.ECOBE_ENGINE_INTERNAL_KEY,
    'x-ecobe-broker-id': env.ECOBE_BROKER_ID,
    'x-ecobe-adapter': QUANTUM_ADAPTER_ID,
  })

  try {
    const upstream = await fetch(`${engineBaseUrl}/api/v1/ci/authorize`, {
      method: 'POST',
      headers,
      body: JSON.stringify(canonicalPayload),
      cache: 'no-store',
    })
    const responseBody = await upstream.arrayBuffer()
    const responseHeaders = corsHeaders(upstream.headers)
    responseHeaders.set('x-ecobe-broker', 'ecobe-mvp')
    responseHeaders.set('x-ecobe-adapter', QUANTUM_ADAPTER_ID)
    return new NextResponse(responseBody, {
      status: upstream.status,
      headers: responseHeaders,
    })
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Upstream engine authorization failed',
      },
      { status: 502, headers: corsHeaders() },
    )
  }
}
