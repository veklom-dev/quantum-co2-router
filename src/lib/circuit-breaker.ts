export type CircuitState = 'closed' | 'open' | 'half_open'

export type CircuitBreakerOptions = {
  failureThreshold?: number
  cooldownMs?: number
  now?: () => number
}

export type CircuitBreakerSnapshot = {
  group: string
  state: CircuitState
  consecutiveFailures: number
  openedAt: number | null
  retryAfterMs: number
  halfOpenInFlight: boolean
}

type InternalCircuitEntry = {
  state: CircuitState
  consecutiveFailures: number
  openedAt: number | null
  halfOpenInFlight: boolean
}

export class CircuitOpenError extends Error {
  readonly group: string
  readonly state = 'open' as const
  readonly retryAfterMs: number

  constructor(group: string, retryAfterMs: number, message?: string) {
    super(
      message ??
        `Circuit breaker is open for route group "${group}" (retry in ${Math.max(0, Math.ceil(retryAfterMs))}ms)`,
    )
    this.name = 'CircuitOpenError'
    this.group = group
    this.retryAfterMs = Math.max(0, Math.ceil(retryAfterMs))
  }
}

export class CircuitBreakerRegistry {
  private readonly failureThreshold: number
  private readonly cooldownMs: number
  private readonly now: () => number
  private readonly circuits = new Map<string, InternalCircuitEntry>()

  constructor(options: CircuitBreakerOptions = {}) {
    this.failureThreshold = Math.max(1, options.failureThreshold ?? 3)
    this.cooldownMs = Math.max(100, options.cooldownMs ?? 30_000)
    this.now = options.now ?? (() => Date.now())
  }

  private getOrCreate(group: string): InternalCircuitEntry {
    let entry = this.circuits.get(group)
    if (!entry) {
      entry = {
        state: 'closed',
        consecutiveFailures: 0,
        openedAt: null,
        halfOpenInFlight: false,
      }
      this.circuits.set(group, entry)
    }
    return entry
  }

  private evaluateState(entry: InternalCircuitEntry): CircuitState {
    if (entry.state === 'open' && entry.openedAt !== null) {
      const elapsed = this.now() - entry.openedAt
      if (elapsed >= this.cooldownMs) {
        entry.state = 'half_open'
        entry.halfOpenInFlight = false
      }
    }
    return entry.state
  }

  getState(group: string): CircuitState {
    const entry = this.getOrCreate(group)
    return this.evaluateState(entry)
  }

  getSnapshot(group: string): CircuitBreakerSnapshot {
    const entry = this.getOrCreate(group)
    const state = this.evaluateState(entry)
    const retryAfterMs =
      state === 'open' && entry.openedAt !== null
        ? Math.max(0, this.cooldownMs - (this.now() - entry.openedAt))
        : 0
    return {
      group,
      state,
      consecutiveFailures: entry.consecutiveFailures,
      openedAt: entry.openedAt,
      retryAfterMs,
      halfOpenInFlight: entry.halfOpenInFlight,
    }
  }

  beforeRequest(group: string): CircuitState {
    const entry = this.getOrCreate(group)
    const state = this.evaluateState(entry)

    if (state === 'open') {
      const retryAfterMs =
        entry.openedAt !== null
          ? Math.max(0, this.cooldownMs - (this.now() - entry.openedAt))
          : this.cooldownMs
      throw new CircuitOpenError(group, retryAfterMs)
    }

    if (state === 'half_open') {
      if (entry.halfOpenInFlight) {
        throw new CircuitOpenError(
          group,
          250,
          `Circuit breaker is half_open for route group "${group}" with probe already in flight`,
        )
      }
      entry.halfOpenInFlight = true
    }

    return state
  }

  recordSuccess(group: string): CircuitBreakerSnapshot {
    const entry = this.getOrCreate(group)
    entry.state = 'closed'
    entry.consecutiveFailures = 0
    entry.openedAt = null
    entry.halfOpenInFlight = false
    return this.getSnapshot(group)
  }

  recordFailure(group: string): CircuitBreakerSnapshot {
    const entry = this.getOrCreate(group)
    const state = this.evaluateState(entry)
    entry.halfOpenInFlight = false

    if (state === 'half_open') {
      entry.state = 'open'
      entry.openedAt = this.now()
      entry.consecutiveFailures = this.failureThreshold
      return this.getSnapshot(group)
    }

    entry.consecutiveFailures += 1
    if (entry.consecutiveFailures >= this.failureThreshold) {
      entry.state = 'open'
      entry.openedAt = this.now()
    }
    return this.getSnapshot(group)
  }

  /**
   * 4xx HTTP responses MUST NEVER trip the circuit breaker.
   * Only transport/timeout errors and 5xx responses increment failures.
   */
  recordHttpStatus(group: string, status: number): CircuitBreakerSnapshot {
    if (status >= 500) {
      return this.recordFailure(group)
    }
    return this.recordSuccess(group)
  }

  reset(group?: string) {
    if (group) {
      this.circuits.delete(group)
      return
    }
    this.circuits.clear()
  }
}

export const defaultCircuitBreakerRegistry = new CircuitBreakerRegistry()

export function getCircuitState(group: string) {
  return defaultCircuitBreakerRegistry.getState(group)
}

export function getCircuitBreakerSnapshot(group: string) {
  return defaultCircuitBreakerRegistry.getSnapshot(group)
}

export function resetCircuitBreakers(group?: string) {
  defaultCircuitBreakerRegistry.reset(group)
}

export function resolveProxyCircuitGroup(joinedPathRaw: string, method = 'GET'): string {
  const normalized = joinedPathRaw.replace(/^\/+/, '')
  const upperMethod = method.toUpperCase()

  if (
    normalized === 'health' ||
    normalized === 'ready' ||
    normalized === 'methodology' ||
    normalized.startsWith('methodology/')
  ) {
    return 'health-probes'
  }

  if (normalized === 'water' || normalized.startsWith('water/')) {
    return 'water-provenance'
  }

  if (
    upperMethod === 'POST' &&
    (normalized === 'ci/route' ||
      normalized === 'ci/authorize' ||
      normalized === 'ci/carbon-route')
  ) {
    return 'decision-write'
  }

  if (
    normalized === 'ci/decisions' ||
    normalized.startsWith('ci/decisions/') ||
    normalized === 'decisions/recent' ||
    normalized === 'dashboard' ||
    normalized.startsWith('dashboard/') ||
    normalized === 'carbon-ledger' ||
    normalized.startsWith('carbon-ledger/') ||
    normalized === 'system' ||
    normalized.startsWith('system/')
  ) {
    return 'decision-read'
  }

  const prefix = normalized.split('/')[0] || 'default'
  return `proxy:${prefix}`
}

export type FetchWithCircuitBreakerOptions = {
  timeoutMs?: number
  registry?: CircuitBreakerRegistry
  fetchImplementation?: typeof fetch
}

export async function fetchWithCircuitBreakerAndTimeout(
  group: string,
  input: RequestInfo | URL,
  init: RequestInit = {},
  options: FetchWithCircuitBreakerOptions = {},
): Promise<Response> {
  const registry = options.registry ?? defaultCircuitBreakerRegistry
  const fetchImpl = options.fetchImplementation ?? globalThis.fetch
  const timeoutMs = Math.max(100, options.timeoutMs ?? 8_000)

  registry.beforeRequest(group)

  const timeoutController = new AbortController()
  const timeoutHandle = setTimeout(() => {
    timeoutController.abort(new Error(`Upstream timeout after ${timeoutMs}ms (${group})`))
  }, timeoutMs)

  const externalSignal = init.signal
  const onExternalAbort = () => {
    timeoutController.abort(externalSignal?.reason)
  }
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timeoutHandle)
      timeoutController.abort(externalSignal.reason)
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }

  try {
    const response = await fetchImpl(input, {
      ...init,
      signal: timeoutController.signal,
    })
    registry.recordHttpStatus(group, response.status)
    return response
  } catch (error) {
    registry.recordFailure(group)
    throw error
  } finally {
    clearTimeout(timeoutHandle)
    externalSignal?.removeEventListener('abort', onExternalAbort)
  }
}
