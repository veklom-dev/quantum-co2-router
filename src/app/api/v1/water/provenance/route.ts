import {
  CircuitOpenError,
  fetchWithCircuitBreakerAndTimeout,
  getCircuitBreakerSnapshot,
} from '@/lib/circuit-breaker'
import { env, engineConfigured, getEngineBaseUrl, getEngineTimeoutMs } from '@/lib/env'
import { json } from '@/lib/http'
import {
  buildUnavailableWaterProvenance,
  isValidWaterProvenancePayload,
} from '@/lib/water-provenance'

export const dynamic = 'force-dynamic'

export async function GET() {
  const initialState = getCircuitBreakerSnapshot('water-provenance').state

  if (!engineConfigured()) {
    return json(
      buildUnavailableWaterProvenance({
        degradedReason: 'ECOBE engine broker is not configured.',
        upstreamStatus: null,
      }),
      {
        status: 200,
        headers: {
          'x-ecobe-broker': 'ecobe-mvp',
          'x-ecobe-degraded': 'water-provenance-fallback',
          'x-ecobe-circuit-state': initialState,
        },
      },
    )
  }

  const engineBaseUrl = getEngineBaseUrl()
  if (!engineBaseUrl) {
    return json(
      buildUnavailableWaterProvenance({
        degradedReason: 'ECOBE engine broker is not configured.',
        upstreamStatus: null,
      }),
      {
        status: 200,
        headers: {
          'x-ecobe-broker': 'ecobe-mvp',
          'x-ecobe-degraded': 'water-provenance-fallback',
          'x-ecobe-circuit-state': initialState,
        },
      },
    )
  }

  const headers = new Headers({
    accept: 'application/json',
    authorization: `Bearer ${env.ECOBE_ENGINE_INTERNAL_KEY}`,
    'x-ecobe-internal-key': env.ECOBE_ENGINE_INTERNAL_KEY,
    'x-api-key': env.ECOBE_ENGINE_INTERNAL_KEY,
    'x-ecobe-broker-id': env.ECOBE_BROKER_ID,
  })

  try {
    const response = await fetchWithCircuitBreakerAndTimeout(
      'water-provenance',
      `${engineBaseUrl}/api/v1/water/provenance`,
      {
        headers,
        cache: 'no-store',
        redirect: 'manual',
      },
      { timeoutMs: getEngineTimeoutMs() },
    )

    const circuitState = getCircuitBreakerSnapshot('water-provenance').state
    const rawText = await response.text()
    let parsed: unknown = null
    let jsonValid = false
    if (rawText.trim().length > 0) {
      try {
        parsed = JSON.parse(rawText)
        jsonValid = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      } catch {
        jsonValid = false
      }
    }

    if (response.status === 200) {
      if (jsonValid) {
        return json(parsed, {
          status: 200,
          headers: {
            'x-ecobe-broker': 'ecobe-mvp',
            'x-ecobe-upstream': 'engine-internal',
            'x-ecobe-circuit-state': circuitState,
          },
        })
      }

      return json(
        buildUnavailableWaterProvenance({
          degradedReason: 'Upstream /api/v1/water/provenance returned invalid JSON body',
          upstreamStatus: 200,
        }),
        {
          status: 200,
          headers: {
            'x-ecobe-broker': 'ecobe-mvp',
            'x-ecobe-degraded': 'water-provenance-fallback',
            'x-ecobe-circuit-state': circuitState,
          },
        },
      )
    }

    if (response.status === 404) {
      return json(
        buildUnavailableWaterProvenance({
          degradedReason: 'Upstream /api/v1/water/provenance returned HTTP 404',
          upstreamStatus: 404,
        }),
        {
          status: 200,
          headers: {
            'x-ecobe-broker': 'ecobe-mvp',
            'x-ecobe-degraded': 'water-provenance-fallback',
            'x-ecobe-circuit-state': circuitState,
          },
        },
      )
    }

    if (jsonValid && isValidWaterProvenancePayload(parsed)) {
      return json(
        {
          ...parsed,
          degraded: true,
          upstreamStatus: response.status,
        },
        {
          status: response.status,
          headers: {
            'x-ecobe-broker': 'ecobe-mvp',
            'x-ecobe-upstream': 'engine-internal',
            'x-ecobe-degraded': 'true',
            'x-ecobe-circuit-state': circuitState,
          },
        },
      )
    }

    return json(
      buildUnavailableWaterProvenance({
        degradedReason: jsonValid
          ? `Upstream /api/v1/water/provenance returned HTTP ${response.status} without valid WaterProvenance body`
          : `Upstream /api/v1/water/provenance returned HTTP ${response.status} with non-JSON body`,
        upstreamStatus: response.status,
      }),
      {
        status: 200,
        headers: {
          'x-ecobe-broker': 'ecobe-mvp',
          'x-ecobe-degraded': 'water-provenance-fallback',
          'x-ecobe-circuit-state': circuitState,
        },
      },
    )
  } catch (error) {
    const circuitState =
      error instanceof CircuitOpenError
        ? 'open'
        : getCircuitBreakerSnapshot('water-provenance').state
    return json(
      buildUnavailableWaterProvenance({
        degradedReason:
          error instanceof Error
            ? error.message
            : 'Upstream /api/v1/water/provenance transport failure',
        upstreamStatus: null,
      }),
      {
        status: 200,
        headers: {
          'x-ecobe-broker': 'ecobe-mvp',
          'x-ecobe-degraded': 'water-provenance-fallback',
          'x-ecobe-circuit-state': circuitState,
        },
      },
    )
  }
}
