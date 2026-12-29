import { NextResponse } from 'next/server'

import {
  buildFailClosedOpticalDenyResponse,
  evaluateOpticalGuardrail,
  QUANTUM_ADAPTER_ID,
  translateProbeToAuthorizeRequest,
  type QuantumAuthorizeInput,
} from '@/lib/adapters/quantum-counterfactual'
import { env, engineConfigured, getEngineBaseUrl } from '@/lib/env'
import { corsHeaders } from '@/lib/http'

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: corsHeaders() })
}

export async function POST(request: Request) {
  let body: QuantumAuthorizeInput
  try {
    body = (await request.json()) as QuantumAuthorizeInput
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON payload for quantum counterfactual authorization.' },
      { status: 400, headers: corsHeaders() },
    )
  }

  if (!body?.requestId || !body?.idempotencyKey || !body?.probe?.detector_counts || !body?.probe?.optical_metrics || !body?.probe?.cryo_telemetry) {
    return NextResponse.json(
      { error: 'Missing required fields: requestId, idempotencyKey, and probe (detector_counts, optical_metrics, cryo_telemetry).' },
      { status: 400, headers: corsHeaders() },
    )
  }

  // Tier 2 Hard Guardrail: optical tamper / Zeno violation / stale frame fails closed
  const verdict = evaluateOpticalGuardrail(body.probe, {
    maxDiscardRateDf: body.maxDiscardRateDf,
    minFringeVisibility: body.minFringeVisibility,
    nowMs: body.nowMs,
  })

  if (!verdict.admissible) {
    return NextResponse.json(buildFailClosedOpticalDenyResponse(body, verdict), {
      status: 403,
      headers: {
        ...Object.fromEntries(corsHeaders().entries()),
        'x-ecobe-adapter': QUANTUM_ADAPTER_ID,
        'x-ecobe-fail-closed': 'true',
      },
    })
  }

  const canonicalPayload = translateProbeToAuthorizeRequest(body)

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
