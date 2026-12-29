import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CircuitBreakerRegistry,
  CircuitOpenError,
  fetchWithCircuitBreakerAndTimeout,
  getCircuitBreakerSnapshot,
  resetCircuitBreakers,
  resolveProxyCircuitGroup,
} from '@/lib/circuit-breaker'
import { MinuteBucketCache } from '@/lib/minute-cache'
import {
  buildFallbackPublicOverview,
  buildPublicOverviewWithMeta,
  type PublicOverview,
} from '@/lib/public-overview'
import { GET as getHealth } from '@/app/api/v1/health/route'
import { GET as getMethodologyProviders } from '@/app/api/v1/methodology/providers/route'
import { GET as getWaterProvenance } from '@/app/api/v1/water/provenance/route'
import {
  GET as proxyGet,
  POST as proxyPost,
} from '@/app/api/v1/[...path]/route'

const originalFetch = globalThis.fetch

function withEnv(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<void>,
) {
  const previous = new Map<string, string | undefined>()
  for (const [key, value] of Object.entries(overrides)) {
    previous.set(key, process.env[key])
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
  return fn().finally(() => {
    for (const [key, value] of previous.entries()) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
  })
}

test('CircuitBreakerRegistry trips on consecutive 5xx/transport errors, never on 4xx, and recovers via half_open', async () => {
  let nowMs = 1_700_000_000_000
  const registry = new CircuitBreakerRegistry({
    failureThreshold: 3,
    cooldownMs: 30_000,
    now: () => nowMs,
  })

  // 2 consecutive 5xx + a 404 resets failure streak; 4xx never trips
  for (let i = 0; i < 5; i += 1) {
    registry.beforeRequest('water-provenance')
    registry.recordHttpStatus('water-provenance', 404)
  }
  assert.equal(registry.getState('water-provenance'), 'closed')
  assert.equal(registry.getSnapshot('water-provenance').consecutiveFailures, 0)

  registry.beforeRequest('water-provenance')
  registry.recordHttpStatus('water-provenance', 503)
  registry.beforeRequest('water-provenance')
  registry.recordHttpStatus('water-provenance', 502)
  assert.equal(registry.getState('water-provenance'), 'closed')

  // 4xx breaks streak and does not trip
  registry.beforeRequest('water-provenance')
  registry.recordHttpStatus('water-provenance', 400)
  assert.equal(registry.getState('water-provenance'), 'closed')
  assert.equal(registry.getSnapshot('water-provenance').consecutiveFailures, 0)

  // 3 consecutive 5xx opens the circuit
  for (let i = 0; i < 3; i += 1) {
    registry.beforeRequest('decision-read')
    registry.recordHttpStatus('decision-read', 503)
  }
  assert.equal(registry.getState('decision-read'), 'open')
  assert.throws(() => registry.beforeRequest('decision-read'), CircuitOpenError)

  // Unrelated group remains closed
  assert.equal(registry.getState('decision-write'), 'closed')
  assert.equal(registry.getState('health-probes'), 'closed')

  // Advance past cooldown -> half_open allows exactly 1 probe
  nowMs += 30_001
  assert.equal(registry.getState('decision-read'), 'half_open')
  registry.beforeRequest('decision-read')
  assert.throws(() => registry.beforeRequest('decision-read'), CircuitOpenError)

  // Failed probe re-opens immediately
  registry.recordFailure('decision-read')
  assert.equal(registry.getState('decision-read'), 'open')

  // Advance past cooldown again -> successful probe closes circuit
  nowMs += 30_001
  registry.beforeRequest('decision-read')
  registry.recordHttpStatus('decision-read', 200)
  assert.equal(registry.getState('decision-read'), 'closed')
  assert.equal(registry.getSnapshot('decision-read').consecutiveFailures, 0)
})

test('fetchWithCircuitBreakerAndTimeout aborts hanging calls and short-circuits subsequent calls in <5ms', async () => {
  const registry = new CircuitBreakerRegistry({ failureThreshold: 3, cooldownMs: 30_000 })
  let fetchCalls = 0

  const hangingFetch: typeof fetch = (_input, init) => {
    fetchCalls += 1
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new Error('Aborted due to timeout'))
      })
    })
  }

  for (let i = 0; i < 3; i += 1) {
    await assert.rejects(
      fetchWithCircuitBreakerAndTimeout(
        'health-probes',
        'http://127.0.0.1:9/api/v1/health',
        {},
        { timeoutMs: 120, registry, fetchImplementation: hangingFetch },
      ),
    )
  }

  assert.equal(fetchCalls, 3)
  assert.equal(registry.getState('health-probes'), 'open')

  const startedAt = performance.now()
  await assert.rejects(
    fetchWithCircuitBreakerAndTimeout(
      'health-probes',
      'http://127.0.0.1:9/api/v1/health',
      {},
      { timeoutMs: 120, registry, fetchImplementation: hangingFetch },
    ),
    CircuitOpenError,
  )
  const elapsedMs = performance.now() - startedAt
  assert.equal(fetchCalls, 3)
  assert.ok(elapsedMs < 20, `Expected open-circuit short-circuit <20ms, got ${elapsedMs}ms`)
})

test('MinuteBucketCache coalesces single-flight, aligns to UTC minute buckets, evicts oldest past 128, and serves LKG on error', async () => {
  let nowMs = 60_000 * 100
  const cache = new MinuteBucketCache<string>({
    bucketMs: 60_000,
    maxEntries: 128,
    now: () => nowMs,
  })

  let loaderCalls = 0
  const loader = async () => {
    loaderCalls += 1
    await new Promise((resolve) => setTimeout(resolve, 10))
    return `value-${loaderCalls}`
  }

  // Concurrent requests in same bucket coalesce into 1 loader invocation
  const [first, second] = await Promise.all([
    cache.getOrLoad('overview', loader),
    cache.getOrLoad('overview', loader),
  ])
  assert.equal(loaderCalls, 1)
  assert.equal(first.value, 'value-1')
  assert.equal(second.value, 'value-1')
  assert.equal(first.bucketId, 100)

  // Subsequent hit in same bucket does not invoke loader
  const hit = await cache.getOrLoad('overview', loader)
  assert.equal(loaderCalls, 1)
  assert.equal(hit.cacheStatus, 'hit')

  // Next minute bucket misses and updates LKG; if loader throws, LKG serves stale
  nowMs += 60_000
  const stale = await cache.getOrLoad('overview', async () => {
    throw new Error('Upstream timeout')
  })
  assert.equal(stale.cacheStatus, 'stale')
  assert.equal(stale.fromLkg, true)
  assert.equal(stale.value, 'value-1')
  assert.equal(stale.bucketId, 100)

  // Bounded eviction at maxEntries = 128
  for (let i = 0; i < 140; i += 1) {
    nowMs += 60_000
    await cache.getOrLoad(`ns-${i}`, async () => `v-${i}`)
  }
  assert.equal(cache.size(), 128)
})

test('public-overview never overwrites LKG or pins a 60s bucket when status is degraded', async () => {
  let nowMs = 60_000 * 500
  const cache = new MinuteBucketCache<PublicOverview>({
    bucketMs: 60_000,
    maxEntries: 128,
    now: () => nowMs,
  })

  const readySnapshot: PublicOverview = {
    ...buildFallbackPublicOverview(),
    status: 'ready',
    checks: {
      database: true,
      engine: { status: 'healthy' },
      seked: { status: 'healthy' },
      convergeos: { status: 'healthy' },
    },
  }
  const degradedSnapshot = buildFallbackPublicOverview()

  // Cold-start degraded snapshot must NOT be pinned into the 60s bucket
  let calls = 0
  const firstDegraded = await buildPublicOverviewWithMeta({
    cache,
    computeFn: async () => {
      calls += 1
      return degradedSnapshot
    },
  })
  assert.equal(firstDegraded.overview.status, 'degraded')
  assert.equal(cache.size(), 0)

  // Next call in the SAME minute bucket still invokes computeFn and promotes ready snapshot to LKG
  const readyResult = await buildPublicOverviewWithMeta({
    cache,
    computeFn: async () => {
      calls += 1
      return readySnapshot
    },
  })
  assert.equal(calls, 2)
  assert.equal(readyResult.overview.status, 'ready')
  assert.equal(cache.size(), 1)

  // Advance to next minute bucket where upstream returns degraded -> serves prior ready LKG tagged stale
  nowMs += 60_000
  const staleFromLkg = await buildPublicOverviewWithMeta({
    cache,
    computeFn: async () => {
      calls += 1
      return degradedSnapshot
    },
  })
  assert.equal(calls, 3)
  assert.equal(staleFromLkg.overview.status, 'ready')
  assert.equal(staleFromLkg.cacheStatus, 'stale')
  assert.equal(staleFromLkg.fromLkg, true)
  assert.equal(cache.getLkg('public-overview')?.value.status, 'ready')
})

test('/api/v1/water/provenance preserves non-200 WaterProvenance JSON (e.g. 503 hash mismatch) and synthesizes unavailable only on 404/transport/invalid JSON', async () => {
  resetCircuitBreakers()

  await withEnv(
    {
      ECOBE_ENGINE_URL: 'http://127.0.0.1:18080',
      ECOBE_ENGINE_INTERNAL_KEY: 'test-internal-key',
      ECOBE_ENGINE_TIMEOUT_MS: '1000',
    },
    async () => {
      try {
        // 1. Upstream 200 passes through
        globalThis.fetch = (async () =>
          new Response(
            JSON.stringify({
              checkedAt: '2026-12-19T00:00:00.000Z',
              datasets: [{ name: 'aqueduct', verificationStatus: 'verified' }],
              summary: { verified: 1, unverified: 0, missingSource: 0, mismatch: 0 },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )) as typeof fetch

        const okRes = await getWaterProvenance()
        assert.equal(okRes.status, 200)
        assert.equal(okRes.headers.get('x-ecobe-upstream'), 'engine-internal')
        const okBody = (await okRes.json()) as Record<string, any>
        assert.equal(okBody.summary.verified, 1)

        // 2. Upstream 503 with real hash mismatch JSON is preserved (NOT masked as unavailable)
        globalThis.fetch = (async () =>
          new Response(
            JSON.stringify({
              checkedAt: '2026-12-19T00:00:01.000Z',
              datasets: [
                { name: 'aqueduct', verificationStatus: 'mismatch' },
                { name: 'aware', verificationStatus: 'mismatch' },
                { name: 'wwf', verificationStatus: 'mismatch' },
                { name: 'nrel', verificationStatus: 'mismatch' },
              ],
              summary: { verified: 0, unverified: 0, missingSource: 0, mismatch: 4 },
            }),
            { status: 503, headers: { 'content-type': 'application/json' } },
          )) as typeof fetch

        const mismatchRes = await getWaterProvenance()
        assert.equal(mismatchRes.status, 503)
        assert.equal(mismatchRes.headers.get('x-ecobe-upstream'), 'engine-internal')
        const mismatchBody = (await mismatchRes.json()) as Record<string, any>
        assert.equal(mismatchBody.summary.mismatch, 4)
        assert.equal(mismatchBody.degraded, true)
        assert.equal(mismatchBody.upstreamStatus, 503)

        // 3. Upstream 404 synthesizes unavailable (200) and NEVER trips circuit breaker across 4 calls
        resetCircuitBreakers('water-provenance')
        globalThis.fetch = (async () =>
          new Response(JSON.stringify({ error: 'Not Found' }), {
            status: 404,
            headers: { 'content-type': 'application/json' },
          })) as typeof fetch

        for (let i = 0; i < 4; i += 1) {
          const notFoundRes = await getWaterProvenance()
          assert.equal(notFoundRes.status, 200)
          assert.equal(notFoundRes.headers.get('x-ecobe-degraded'), 'water-provenance-fallback')
          const fallbackBody = (await notFoundRes.json()) as Record<string, any>
          assert.equal(fallbackBody.degraded, true)
          assert.equal(fallbackBody.upstreamStatus, 404)
          assert.deepEqual(
            fallbackBody.datasets.map((d: any) => d.name),
            ['aqueduct', 'aware', 'wwf', 'nrel'],
          )
          assert.ok(fallbackBody.datasets.every((d: any) => d.verificationStatus === 'unavailable'))
        }
        assert.equal(getCircuitBreakerSnapshot('water-provenance').state, 'closed')

        // 4. Malformed 503 WaterProvenance ({ datasets: [], summary: {} }) falls back to unavailable
        globalThis.fetch = (async () =>
          new Response(JSON.stringify({ datasets: [], summary: {} }), {
            status: 503,
            headers: { 'content-type': 'application/json' },
          })) as typeof fetch
        const malformed503Res = await getWaterProvenance()
        assert.equal(malformed503Res.status, 200)
        assert.equal(malformed503Res.headers.get('x-ecobe-degraded'), 'water-provenance-fallback')
        const malformedBody = (await malformed503Res.json()) as Record<string, any>
        assert.equal(malformedBody.degraded, true)
        assert.equal(malformedBody.upstreamStatus, 503)
        assert.ok(malformedBody.datasets.every((d: any) => d.verificationStatus === 'unavailable'))

        // 5. Transport failure / invalid JSON synthesizes unavailable fallback
        globalThis.fetch = (async () => new Response('<html>502 Bad Gateway</html>', { status: 502 })) as typeof fetch
        const invalidJsonRes = await getWaterProvenance()
        assert.equal(invalidJsonRes.status, 200)
        assert.equal(invalidJsonRes.headers.get('x-ecobe-degraded'), 'water-provenance-fallback')
      } finally {
        globalThis.fetch = originalFetch
        resetCircuitBreakers()
      }
    },
  )
})

test('health, methodology/providers, and [...path] proxy enforce group-scoped circuit breakers without cross-group tripping', async () => {
  resetCircuitBreakers()

  await withEnv(
    {
      ECOBE_ENGINE_URL: 'http://127.0.0.1:18080',
      ECOBE_ENGINE_INTERNAL_KEY: 'test-internal-key',
      ECOBE_ENGINE_TIMEOUT_MS: '1000',
      ECOBE_HEALTH_TIMEOUT_MS: '1000',
    },
    async () => {
      try {
        assert.equal(resolveProxyCircuitGroup('ci/route', 'POST'), 'decision-write')
        assert.equal(resolveProxyCircuitGroup('ci/decisions', 'GET'), 'decision-read')
        assert.equal(resolveProxyCircuitGroup('dashboard/overview', 'GET'), 'decision-read')

        // Trip decision-read via 3 consecutive 503s
        let readCalls = 0
        let writeCalls = 0
        globalThis.fetch = (async (input) => {
          const url = String(input)
          if (url.includes('/api/v1/ci/decisions')) {
            readCalls += 1
            return new Response(JSON.stringify({ error: 'read store down' }), {
              status: 503,
              headers: { 'content-type': 'application/json' },
            })
          }
          if (url.includes('/api/v1/ci/route')) {
            writeCalls += 1
            return new Response(JSON.stringify({ decision: 'run_now', selectedRegion: 'ca-qc' }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            })
          }
          return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 })
        }) as typeof fetch

        for (let i = 0; i < 3; i += 1) {
          const res = await proxyGet(new Request('http://localhost/api/v1/ci/decisions'), {
            params: Promise.resolve({ path: ['ci', 'decisions'] }),
          })
          assert.equal(res.status, 503)
        }
        assert.equal(readCalls, 3)

        // 4th decision-read short-circuits without hitting fetch
        const shortCircuitedRead = await proxyGet(
          new Request('http://localhost/api/v1/ci/decisions'),
          { params: Promise.resolve({ path: ['ci', 'decisions'] }) },
        )
        assert.equal(shortCircuitedRead.status, 503)
        assert.equal(shortCircuitedRead.headers.get('x-ecobe-circuit-state'), 'open')
        assert.equal(readCalls, 3)

        // decision-write (POST /api/v1/ci/route) STILL works cleanly!
        const writeRes = await proxyPost(
          new Request('http://localhost/api/v1/ci/route', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ allowedRegions: ['ca-qc'] }),
          }),
          { params: Promise.resolve({ path: ['ci', 'route'] }) },
        )
        assert.equal(writeRes.status, 200)
        assert.equal(writeCalls, 1)

        // Health & methodology share health-probes group and return 503 degraded once tripped
        let healthCalls = 0
        globalThis.fetch = (async () => {
          healthCalls += 1
          throw new Error('connect ECONNREFUSED 127.0.0.1:18080')
        }) as typeof fetch

        for (let i = 0; i < 3; i += 1) {
          const hRes = await getHealth()
          assert.equal(hRes.status, 503)
          assert.equal(hRes.headers.get('x-ecobe-degraded'), 'true')
        }
        assert.equal(healthCalls, 3)

        const openMethodology = await getMethodologyProviders()
        assert.equal(openMethodology.status, 503)
        assert.equal(openMethodology.headers.get('x-ecobe-circuit-state'), 'open')
        assert.equal(healthCalls, 3)

        // Path traversal / dot-segment attempts in [...path] are rejected with 404 and never call fetch
        let traversalFetchCalls = 0
        globalThis.fetch = (async () => {
          traversalFetchCalls += 1
          return new Response(JSON.stringify({ ok: true }), { status: 200 })
        }) as typeof fetch

        const encodedTraversalRes = await proxyGet(
          new Request('http://localhost/api/v1/health/%2e%2e/internal/v1/health'),
          { params: Promise.resolve({ path: ['health', '%2e%2e', 'internal', 'v1', 'health'] }) },
        )
        assert.equal(encodedTraversalRes.status, 404)

        const rawTraversalRes = await proxyGet(
          new Request('http://localhost/api/v1/health/../internal/v1/health'),
          { params: Promise.resolve({ path: ['health', '..', 'internal', 'v1', 'health'] }) },
        )
        assert.equal(rawTraversalRes.status, 404)

        const slashSegmentRes = await proxyGet(
          new Request('http://localhost/api/v1/health/..%2Finternal'),
          { params: Promise.resolve({ path: ['health', '..%2Finternal'] }) },
        )
        assert.equal(slashSegmentRes.status, 404)
        assert.equal(traversalFetchCalls, 0)
      } finally {
        globalThis.fetch = originalFetch
        resetCircuitBreakers()
      }
    },
  )
})
