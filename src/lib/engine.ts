import {
  CircuitOpenError,
  fetchWithCircuitBreakerAndTimeout,
  getCircuitBreakerSnapshot,
} from './circuit-breaker'
import {
  env,
  engineConfigured,
  getEngineBaseUrl,
  getEngineTimeoutMs,
  getHealthTimeoutMs,
} from './env'

async function fetchJson(
  group: string,
  url: string,
  init?: RequestInit,
  timeoutMs = getEngineTimeoutMs(),
) {
  const response = await fetchWithCircuitBreakerAndTimeout(
    group,
    url,
    {
      ...init,
      cache: 'no-store',
    },
    { timeoutMs },
  )

  if (!response.ok) {
    const text = await response.text()
    throw new Error(`${response.status} ${text}`)
  }

  return response.json()
}

export async function createRoutingDecision(payload: Record<string, any>) {
  if (!engineConfigured()) {
    throw new Error('ECOBE engine is not configured. Set ECOBE_ENGINE_URL and ECOBE_ENGINE_INTERNAL_KEY.')
  }
  const engineBaseUrl = getEngineBaseUrl()
  if (!engineBaseUrl) {
    throw new Error('ECOBE engine is not configured. Set ECOBE_ENGINE_URL and ECOBE_ENGINE_INTERNAL_KEY.')
  }

  try {
    return await fetchJson(
      'decision-write',
      `${engineBaseUrl}/api/v1/routing-decisions`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${env.ECOBE_ENGINE_INTERNAL_KEY}`,
        },
        body: JSON.stringify(payload),
      },
      getEngineTimeoutMs(),
    )
  } catch (error) {
    throw new Error(
      `Engine routing decision failed against ${engineBaseUrl}/api/v1/routing-decisions: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
  }
}

export async function executeAllocation(decisionId: string) {
  if (!engineConfigured()) {
    throw new Error('ECOBE engine is not configured. Set ECOBE_ENGINE_URL and ECOBE_ENGINE_INTERNAL_KEY.')
  }
  const engineBaseUrl = getEngineBaseUrl()
  if (!engineBaseUrl) {
    throw new Error('ECOBE engine is not configured. Set ECOBE_ENGINE_URL and ECOBE_ENGINE_INTERNAL_KEY.')
  }

  try {
    return await fetchJson(
      'decision-write',
      `${engineBaseUrl}/api/v1/routing-decisions/${decisionId}/execute`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.ECOBE_ENGINE_INTERNAL_KEY}`,
        },
      },
      getEngineTimeoutMs(),
    )
  } catch (error) {
    throw new Error(
      `Engine allocation failed against ${engineBaseUrl}/api/v1/routing-decisions/${decisionId}/execute: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
  }
}

export async function getEngineHealth() {
  const engineBaseUrl = getEngineBaseUrl()
  if (!engineBaseUrl) {
    return {
      status: 'unreachable',
      error: 'ECOBE engine is not configured. Set ECOBE_ENGINE_URL and ECOBE_ENGINE_INTERNAL_KEY.',
      upstream: null,
    }
  }

  try {
    return await fetchJson(
      'health-probes',
      `${engineBaseUrl}/api/v1/health`,
      {
        headers: {
          authorization: `Bearer ${env.ECOBE_ENGINE_INTERNAL_KEY}`,
        },
      },
      getHealthTimeoutMs(),
    )
  } catch (error) {
    const circuitState =
      error instanceof CircuitOpenError
        ? 'open'
        : getCircuitBreakerSnapshot('health-probes').state
    return {
      status: 'unreachable',
      error: error instanceof Error ? error.message : String(error),
      circuitState,
      degraded: true,
      upstream: `${engineBaseUrl}/api/v1/health`,
    }
  }
}
