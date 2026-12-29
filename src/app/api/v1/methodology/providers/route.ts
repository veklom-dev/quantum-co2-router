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

function formatProviderName(key: string) {
  const aliases: Record<string, string> = {
    watttime: 'WattTime',
    gridstatus: 'GridStatus',
    eia930: 'EIA-930',
    ember: 'Ember',
    gbCarbon: 'GB Carbon',
    dkCarbon: 'DK Carbon',
    fiCarbon: 'FI Carbon',
    static: 'Static Baseline',
    fingrid: 'Fingrid',
  }

  return aliases[key] ?? key
}

export async function GET() {
  const initialState = getCircuitBreakerSnapshot('health-probes').state

  if (!engineConfigured()) {
    return json(
      {
        error: 'ECOBE engine broker is not configured.',
        degraded: true,
        circuitState: initialState,
      },
      {
        status: 503,
        headers: {
          'x-ecobe-broker': 'ecobe-mvp',
          'x-ecobe-degraded': 'true',
          'x-ecobe-circuit-state': initialState,
        },
      },
    )
  }

  const engineBaseUrl = getEngineBaseUrl()
  if (!engineBaseUrl) {
    return json(
      {
        error: 'ECOBE engine broker is not configured.',
        degraded: true,
        circuitState: initialState,
      },
      {
        status: 503,
        headers: {
          'x-ecobe-broker': 'ecobe-mvp',
          'x-ecobe-degraded': 'true',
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

    if (!response.ok) {
      return json(
        {
          error: `Engine health unavailable (${response.status})`,
          degraded: true,
          circuitState,
        },
        {
          status: response.status >= 500 ? 503 : response.status,
          headers: {
            'x-ecobe-broker': 'ecobe-mvp',
            'x-ecobe-degraded': 'true',
            'x-ecobe-circuit-state': circuitState,
          },
        },
      )
    }

    const health = (await response.json()) as EngineHealthResponse
    const providers = Object.entries(health.providers ?? {}).map(([key, ready]) => ({
      name: formatProviderName(key),
      status: ready ? 'healthy' : 'offline',
      latencyMs: null,
      lastSuccessAt: ready ? health.timestamp ?? null : null,
      disagreementPct: null,
      computed: key === 'static',
    }))

    return json(
      {
        providers,
      },
      {
        headers: {
          'x-ecobe-broker': 'ecobe-mvp',
          'x-ecobe-upstream': 'engine-health-derived',
          'x-ecobe-upstream-base': engineBaseUrl,
          'x-ecobe-circuit-state': circuitState,
        },
      },
    )
  } catch (error) {
    const circuitState =
      error instanceof CircuitOpenError
        ? 'open'
        : getCircuitBreakerSnapshot('health-probes').state
    return json(
      {
        error: error instanceof Error ? error.message : 'Provider methodology unavailable',
        degraded: true,
        circuitState,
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
