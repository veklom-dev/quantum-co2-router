import {
  CircuitOpenError,
  fetchWithCircuitBreakerAndTimeout,
  getCircuitBreakerSnapshot,
} from '@/lib/circuit-breaker'
import { env, engineConfigured, getEngineBaseUrl, getHealthTimeoutMs } from '@/lib/env'
import { json } from '@/lib/http'

export const dynamic = 'force-dynamic'

type EngineHealthResponse = {
  timestamp?: string
  providers?: Record<string, boolean>
}

export async function GET() {
  const initialSnapshot = getCircuitBreakerSnapshot('health-probes')

  if (!engineConfigured()) {
    return json(
      {
        status: 'degraded',
        error: 'ECOBE engine broker is not configured.',
        circuitState: initialSnapshot.state,
        degraded: true,
      },
      {
        status: 503,
        headers: {
          'x-ecobe-broker': 'ecobe-mvp',
          'x-ecobe-degraded': 'true',
          'x-ecobe-circuit-state': initialSnapshot.state,
        },
      },
    )
  }

  const engineBaseUrl = getEngineBaseUrl()
  if (!engineBaseUrl) {
    return json(
      {
        status: 'degraded',
        error: 'ECOBE engine broker is not configured.',
        circuitState: initialSnapshot.state,
        degraded: true,
      },
      {
        status: 503,
        headers: {
          'x-ecobe-broker': 'ecobe-mvp',
          'x-ecobe-degraded': 'true',
          'x-ecobe-circuit-state': initialSnapshot.state,
        },
      },
    )
  }

  const headers = new Headers({
    accept: 'application/json',
    authorization: `Bearer ${env.ECOBE_ENGINE_INTERNAL_KEY}`,
    'x-ecobe-internal-key': env.ECOBE_ENGINE_INTERNAL_KEY,
    'x-api-key': env.ECOBE_ENGINE_INTERNAL_KEY,
  })

  try {
    const response = await fetchWithCircuitBreakerAndTimeout(
      'health-probes',
      `${engineBaseUrl}/api/v1/health`,
      {
        headers,
        cache: 'no-store',
      },
      { timeoutMs: getHealthTimeoutMs() },
    )

    const circuitState = getCircuitBreakerSnapshot('health-probes').state
    const health = (await response.json().catch(() => ({}))) as EngineHealthResponse &
      Record<string, unknown>

    if (!response.ok) {
      const errorMessage =
        typeof health.error === 'string' && health.error.length > 0
          ? health.error
          : `Engine health returned HTTP ${response.status}`
      return json(
        {
          ...health,
          status: 'degraded',
          error: errorMessage,
          circuitState,
          degraded: true,
        },
        {
          status: 503,
          headers: {
            'x-ecobe-broker': 'ecobe-mvp',
            'x-ecobe-upstream': 'engine-health',
            'x-ecobe-upstream-base': engineBaseUrl,
            'x-ecobe-degraded': 'true',
            'x-ecobe-circuit-state': circuitState,
          },
        },
      )
    }

    return json(health, {
      status: response.status,
      headers: {
        'x-ecobe-broker': 'ecobe-mvp',
        'x-ecobe-upstream': 'engine-health',
        'x-ecobe-upstream-base': engineBaseUrl,
        'x-ecobe-circuit-state': circuitState,
      },
    })
  } catch (error) {
    const circuitState =
      error instanceof CircuitOpenError
        ? 'open'
        : getCircuitBreakerSnapshot('health-probes').state
    return json(
      {
        status: 'degraded',
        error: error instanceof Error ? error.message : 'Engine health unavailable',
        circuitState,
        degraded: true,
      },
      {
        status: 503,
        headers: {
          'x-ecobe-broker': 'ecobe-mvp',
          'x-ecobe-degraded': 'true',
          'x-ecobe-circuit-state': circuitState,
        },
      },
    )
  }
}
