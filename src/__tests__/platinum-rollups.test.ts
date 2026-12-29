import assert from 'node:assert/strict'
import test from 'node:test'

import type { ScopedAccess } from '@/lib/auth'
import {
  aggregateDecisionSloSamples,
  aggregateTenantUsageRows,
  alignBucketStart,
  alignGranularityStart,
  computePercentile,
  deriveDecisionSloScopeKey,
  deriveTenantUsageScopeKey,
  GLOBAL_SCOPE_KEY,
  handleRollupsGet,
  handleRollupsPost,
  queryRollups,
  RollupValidationError,
  upsertDecisionSloRollup,
  upsertTenantUsageRollup,
  type DecisionSloRollupRecord,
  type RollupRouteDeps,
  type RollupStore,
  type TenantUsageRollupRecord,
} from '@/lib/rollups'

class FakeRollupStore implements RollupStore {
  organizations: { id: string; slug: string }[] = []
  projects: { id: string; organizationId: string; slug: string }[] = []
  sloRollups: DecisionSloRollupRecord[] = []
  usageRollups: TenantUsageRollupRecord[] = []
  private seq = 0

  organization = {
    findUnique: async ({ where }: { where: { id?: string; slug?: string } }) => {
      const found = this.organizations.find((o) =>
        where.id ? o.id === where.id : o.slug === where.slug,
      )
      return found ? { id: found.id } : null
    },
  }

  project = {
    findUnique: async ({
      where,
    }: {
      where:
        | { id: string }
        | { organizationId_slug: { organizationId: string; slug: string } }
    }) => {
      const found =
        'id' in where
          ? this.projects.find((p) => p.id === where.id)
          : this.projects.find(
              (p) =>
                p.organizationId === where.organizationId_slug.organizationId &&
                p.slug === where.organizationId_slug.slug,
            )
      return found ? { id: found.id, organizationId: found.organizationId } : null
    },
  }

  decisionSloRollup = {
    upsert: async ({
      where,
      create,
      update,
    }: Parameters<RollupStore['decisionSloRollup']['upsert']>[0]) => {
      const key = where.scopeKey_bucketStart_bucketMinutes_routePath
      const existingIndex = this.sloRollups.findIndex(
        (r) =>
          r.scopeKey === key.scopeKey &&
          r.bucketStart.getTime() === key.bucketStart.getTime() &&
          r.bucketMinutes === key.bucketMinutes &&
          r.routePath === key.routePath,
      )

      if (existingIndex >= 0) {
        const existing = this.sloRollups[existingIndex]
        const updated: DecisionSloRollupRecord = {
          ...existing,
          ...update,
          updatedAt: new Date(existing.updatedAt.getTime() + 1000),
        }
        this.sloRollups[existingIndex] = updated
        return updated
      }

      this.seq += 1
      const now = new Date('2026-12-19T12:00:00.000Z')
      const created: DecisionSloRollupRecord = {
        id: `slo_${this.seq}`,
        ...create,
        createdAt: now,
        updatedAt: now,
      }
      this.sloRollups.push(created)
      return created
    },
    findMany: async ({
      where,
      orderBy,
      take,
    }: Parameters<RollupStore['decisionSloRollup']['findMany']>[0]) => {
      let rows = [...this.sloRollups]
      if (where) {
        if (where.scopeKey !== undefined) {
          rows = rows.filter((r) => r.scopeKey === where.scopeKey)
        }
        if (where.organizationId !== undefined) {
          rows = rows.filter((r) => r.organizationId === where.organizationId)
        }
        if (where.routePath !== undefined) {
          rows = rows.filter((r) => r.routePath === where.routePath)
        }
        if (where.bucketMinutes !== undefined) {
          rows = rows.filter((r) => r.bucketMinutes === where.bucketMinutes)
        }
        if (where.bucketStart?.gte) {
          const gte = where.bucketStart.gte.getTime()
          rows = rows.filter((r) => r.bucketStart.getTime() >= gte)
        }
        if (where.bucketStart?.lte) {
          const lte = where.bucketStart.lte.getTime()
          rows = rows.filter((r) => r.bucketStart.getTime() <= lte)
        }
      }
      rows.sort((a, b) =>
        orderBy?.bucketStart === 'asc'
          ? a.bucketStart.getTime() - b.bucketStart.getTime()
          : b.bucketStart.getTime() - a.bucketStart.getTime(),
      )
      return take !== undefined ? rows.slice(0, take) : rows
    },
  }

  tenantUsageRollup = {
    upsert: async ({
      where,
      create,
      update,
    }: Parameters<RollupStore['tenantUsageRollup']['upsert']>[0]) => {
      const key = where.scopeKey_bucketStart_bucketGranularity_metric
      const existingIndex = this.usageRollups.findIndex(
        (r) =>
          r.scopeKey === key.scopeKey &&
          r.bucketStart.getTime() === key.bucketStart.getTime() &&
          r.bucketGranularity === key.bucketGranularity &&
          r.metric === key.metric,
      )

      if (existingIndex >= 0) {
        const existing = this.usageRollups[existingIndex]
        const updated: TenantUsageRollupRecord = {
          ...existing,
          ...update,
          updatedAt: new Date(existing.updatedAt.getTime() + 1000),
        }
        this.usageRollups[existingIndex] = updated
        return updated
      }

      this.seq += 1
      const now = new Date('2026-12-19T12:00:00.000Z')
      const created: TenantUsageRollupRecord = {
        id: `use_${this.seq}`,
        ...create,
        createdAt: now,
        updatedAt: now,
      }
      this.usageRollups.push(created)
      return created
    },
    findMany: async ({
      where,
      orderBy,
      take,
    }: Parameters<RollupStore['tenantUsageRollup']['findMany']>[0]) => {
      let rows = [...this.usageRollups]
      if (where) {
        if (where.organizationId !== undefined) {
          rows = rows.filter((r) => r.organizationId === where.organizationId)
        }
        if (where.projectId !== undefined) {
          rows = rows.filter((r) => r.projectId === where.projectId)
        }
        if (where.scopeKey !== undefined) {
          rows = rows.filter((r) => r.scopeKey === where.scopeKey)
        }
        if (where.bucketGranularity !== undefined) {
          rows = rows.filter((r) => r.bucketGranularity === where.bucketGranularity)
        }
        if (where.metric !== undefined) {
          rows = rows.filter((r) => r.metric === where.metric)
        }
        if (where.bucketStart?.gte) {
          const gte = where.bucketStart.gte.getTime()
          rows = rows.filter((r) => r.bucketStart.getTime() >= gte)
        }
        if (where.bucketStart?.lte) {
          const lte = where.bucketStart.lte.getTime()
          rows = rows.filter((r) => r.bucketStart.getTime() <= lte)
        }
      }
      rows.sort((a, b) =>
        orderBy?.bucketStart === 'asc'
          ? a.bucketStart.getTime() - b.bucketStart.getTime()
          : b.bucketStart.getTime() - a.bucketStart.getTime(),
      )
      return take !== undefined ? rows.slice(0, take) : rows
    },
  }
}

function makeDeps(store: FakeRollupStore, access: ScopedAccess): RollupRouteDeps {
  return {
    store,
    requireScopedAccess: async (_req, requiredScopes) => {
      if (!access.ok) return access
      if (access.isPlatformAdmin) return access
      const hasAll = requiredScopes.every((scope) => access.scopes.includes(scope))
      if (!hasAll) {
        return { ok: false, response: Response.json({ error: 'Forbidden' }, { status: 403 }) }
      }
      return access
    },
    assertOrganizationAccess: (resolved, organizationId) => {
      if (resolved.isPlatformAdmin) return true
      return resolved.organizationId === organizationId
    },
  }
}

function seededStore(): FakeRollupStore {
  const store = new FakeRollupStore()
  store.organizations.push(
    { id: 'org_a', slug: 'acme' },
    { id: 'org_b', slug: 'globex' },
  )
  store.projects.push(
    { id: 'proj_a1', organizationId: 'org_a', slug: 'api' },
    { id: 'proj_b1', organizationId: 'org_b', slug: 'worker' },
  )
  return store
}

const ADMIN_ACCESS: ScopedAccess = {
  ok: true,
  isPlatformAdmin: true,
  organizationId: null,
  scopes: ['*'],
}

function serviceAccess(organizationId: string, scopes: string[]): ScopedAccess {
  return {
    ok: true,
    isPlatformAdmin: false,
    organizationId,
    scopes,
    serviceAccountId: `sa_${organizationId}`,
  }
}

test('pure bucket alignment aligns UTC minute, multi-minute, hour, and day boundaries', () => {
  const ts = '2026-12-19T14:27:43.512Z'
  assert.equal(alignBucketStart(ts, 1).toISOString(), '2026-12-19T14:27:00.000Z')
  assert.equal(alignBucketStart(ts, 5).toISOString(), '2026-12-19T14:25:00.000Z')
  assert.equal(alignBucketStart(ts, 15).toISOString(), '2026-12-19T14:15:00.000Z')

  assert.equal(alignGranularityStart(ts, 'minute').toISOString(), '2026-12-19T14:27:00.000Z')
  assert.equal(alignGranularityStart(ts, 'hour').toISOString(), '2026-12-19T14:00:00.000Z')
  assert.equal(alignGranularityStart(ts, 'day').toISOString(), '2026-12-19T00:00:00.000Z')

  assert.throws(() => alignBucketStart('2026-02-30T00:00:00Z', 1), RollupValidationError)
  assert.throws(() => alignBucketStart(ts, 0), RollupValidationError)
})

test('percentile and SLO sample aggregation validate inputs and compute withinBudget', () => {
  const values = Array.from({ length: 100 }, (_, i) => i + 1)
  assert.equal(computePercentile(values, 50), 50)
  assert.equal(computePercentile(values, 95), 95)
  assert.equal(computePercentile(values, 99), 99)
  assert.equal(computePercentile([], 95), 0)

  const within = aggregateDecisionSloSamples(
    [
      { totalMs: 12, computeMs: 4 },
      { totalMs: 45, computeMs: 10, degraded: true },
      { totalMs: 88, computeMs: 22, error: true },
    ],
    100,
  )
  assert.equal(within.sampleCount, 3)
  assert.equal(within.degradedCount, 1)
  assert.equal(within.errorCount, 1)
  assert.equal(within.p50TotalMs, 45)
  assert.equal(within.p95TotalMs, 88)
  assert.equal(within.p99TotalMs, 88)
  assert.equal(within.p95ComputeMs, 22)
  assert.equal(within.withinBudget, true)

  const breached = aggregateDecisionSloSamples(
    [
      { totalMs: 20, computeMs: 5 },
      { totalMs: 150, computeMs: 30 },
    ],
    100,
  )
  assert.equal(breached.withinBudget, false)

  assert.throws(() => aggregateDecisionSloSamples([], 100), /non-empty/)
  assert.throws(() => aggregateDecisionSloSamples([{ totalMs: -1 }], 100), /invalid totalMs/)
  assert.throws(
    () => aggregateDecisionSloSamples([{ totalMs: 10, computeMs: -0.5 }], 100),
    /invalid computeMs/,
  )
})

test('usage aggregation sums runs, blocked count, quantity, and USD amount', () => {
  const agg = aggregateTenantUsageRows([
    { quantity: 1.5, amountUsd: 0.02, status: 'completed' },
    { quantity: 2.0, amountUsd: 0.05, blocked: true },
    { quantity: 3.5, amountUsd: 0.03, status: 'blocked' },
  ])
  assert.deepEqual(agg, {
    runCount: 3,
    blockedCount: 2,
    totalQuantity: 7,
    totalAmountUsd: 0.1,
  })

  assert.throws(() => aggregateTenantUsageRows([{ quantity: -1 }]), /invalid quantity/)
  assert.throws(
    () => aggregateTenantUsageRows([{ quantity: 1, amountUsd: -0.01 }]),
    /invalid amountUsd/,
  )
})

test('upsertDecisionSloRollup and upsertTenantUsageRollup are idempotent and derive scopeKey server-side', async () => {
  const store = seededStore()

  assert.equal(deriveDecisionSloScopeKey(null), GLOBAL_SCOPE_KEY)
  assert.equal(deriveDecisionSloScopeKey('org_a'), 'org_a')
  assert.equal(deriveTenantUsageScopeKey('org_a', null), 'org_a:__all__')
  assert.equal(deriveTenantUsageScopeKey('org_a', 'proj_a1'), 'org_a:proj_a1')

  const firstSlo = await upsertDecisionSloRollup(
    {
      organizationId: null,
      bucketStart: '2026-12-19T14:27:45.000Z',
      bucketMinutes: 5,
      routePath: '/api/v1/ci/route',
      samples: [{ totalMs: 40, computeMs: 12 }],
      sloBudgetMs: 100,
    },
    store,
  )
  const secondSlo = await upsertDecisionSloRollup(
    {
      organizationId: null,
      bucketStart: '2026-12-19T14:29:10.000Z',
      bucketMinutes: 5,
      routePath: '/api/v1/ci/route',
      samples: [
        { totalMs: 40, computeMs: 12 },
        { totalMs: 120, computeMs: 30, degraded: true },
      ],
      sloBudgetMs: 100,
    },
    store,
  )

  assert.equal(store.sloRollups.length, 1)
  assert.equal(secondSlo.id, firstSlo.id)
  assert.equal(secondSlo.scopeKey, GLOBAL_SCOPE_KEY)
  assert.equal(secondSlo.bucketStart.toISOString(), '2026-12-19T14:25:00.000Z')
  assert.equal(secondSlo.withinBudget, false)
  assert.equal(secondSlo.sampleCount, 2)

  const firstUsage = await upsertTenantUsageRollup(
    {
      organizationId: 'org_a',
      projectId: 'proj_a1',
      bucketStart: '2026-12-19T14:27:00.000Z',
      bucketGranularity: 'hour',
      metric: 'carbon_routed_kwh',
      records: [{ quantity: 10, amountUsd: 1.5 }],
    },
    store,
  )
  const secondUsage = await upsertTenantUsageRollup(
    {
      organizationId: 'org_a',
      projectId: 'proj_a1',
      bucketStart: '2026-12-19T14:59:59.000Z',
      bucketGranularity: 'hour',
      metric: 'carbon_routed_kwh',
      records: [
        { quantity: 10, amountUsd: 1.5 },
        { quantity: 5, amountUsd: 0.5, blocked: true },
      ],
    },
    store,
  )

  assert.equal(store.usageRollups.length, 1)
  assert.equal(secondUsage.id, firstUsage.id)
  assert.equal(secondUsage.scopeKey, 'org_a:proj_a1')
  assert.equal(secondUsage.runCount, 2)
  assert.equal(secondUsage.blockedCount, 1)
  assert.equal(secondUsage.totalQuantity, 15)

  // Cross-org projectId must fail closed with 403
  await assert.rejects(
    () =>
      upsertTenantUsageRollup(
        {
          organizationId: 'org_a',
          projectId: 'proj_b1',
          bucketStart: '2026-12-19T14:00:00.000Z',
          metric: 'carbon_routed_kwh',
          records: [{ quantity: 1 }],
        },
        store,
      ),
    (err: unknown) => err instanceof RollupValidationError && err.statusCode === 403,
  )

  const queried = await queryRollups({ type: 'all', organizationId: 'org_a' }, store)
  assert.equal(queried.decisionSloRollups.length, 0)
  assert.equal(queried.tenantUsageRollups.length, 1)
  assert.equal(queried.summary.totalQuantity, 15)
})

test('POST /api/v1/rollups enforces write scopes, __global__ admin guard, project ownership, and server-derived fields', async () => {
  const store = seededStore()

  // 1. Unauthenticated -> 401
  const unauthRes = await handleRollupsPost(
    new Request('http://localhost/api/v1/rollups', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    }),
    makeDeps(store, {
      ok: false,
      response: Response.json({ error: 'Unauthorized' }, { status: 401 }),
    }),
  )
  assert.equal(unauthRes.status, 401)

  // 2. dashboard:read alone NEVER permits POST -> 403
  const readOnlyRes = await handleRollupsPost(
    new Request('http://localhost/api/v1/rollups', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'slo',
        organizationSlug: 'acme',
        bucketStart: '2026-12-19T14:00:00Z',
        routePath: '/api/v1/ci/route',
        samples: [{ totalMs: 25 }],
      }),
    }),
    makeDeps(store, serviceAccess('org_a', ['dashboard:read'])),
  )
  assert.equal(readOnlyRes.status, 403)

  // 3. Service account with rollups:write cannot write __global__ -> 403
  const nonAdminGlobalWrite = await handleRollupsPost(
    new Request('http://localhost/api/v1/rollups', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'slo',
        organizationId: null,
        bucketStart: '2026-12-19T14:00:00Z',
        routePath: '/api/v1/ci/route',
        samples: [{ totalMs: 25 }],
      }),
    }),
    makeDeps(store, serviceAccess('org_a', ['rollups:write'])),
  )
  assert.equal(nonAdminGlobalWrite.status, 403)

  // 4. Service account with runs:write can write own org SLO and server overrides spoofed scopeKey & withinBudget
  const orgSloRes = await handleRollupsPost(
    new Request('http://localhost/api/v1/rollups', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'slo',
        organizationSlug: 'acme',
        scopeKey: '__global__',
        withinBudget: true,
        bucketStart: '2026-12-19T14:02:30Z',
        bucketMinutes: 5,
        routePath: '/api/v1/ci/route',
        sloBudgetMs: 50,
        samples: [{ totalMs: 80, computeMs: 20 }],
      }),
    }),
    makeDeps(store, serviceAccess('org_a', ['runs:write'])),
  )
  assert.equal(orgSloRes.status, 201)
  const orgSloBody = (await orgSloRes.json()) as { rollup: DecisionSloRollupRecord }
  assert.equal(orgSloBody.rollup.scopeKey, 'org_a')
  assert.equal(orgSloBody.rollup.withinBudget, false)

  // 5. Idempotent re-upsert returns 200 without duplicating row
  const reUpsertRes = await handleRollupsPost(
    new Request('http://localhost/api/v1/rollups', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'slo',
        organizationSlug: 'acme',
        bucketStart: '2026-12-19T14:04:00Z',
        bucketMinutes: 5,
        routePath: '/api/v1/ci/route',
        sloBudgetMs: 100,
        samples: [{ totalMs: 30, computeMs: 10 }],
      }),
    }),
    makeDeps(store, serviceAccess('org_a', ['rollups:write'])),
  )
  assert.equal(reUpsertRes.status, 200)
  assert.equal(store.sloRollups.length, 1)

  // 6. Service account cannot write usage rollup referencing foreign org's projectId -> 403
  const crossProjRes = await handleRollupsPost(
    new Request('http://localhost/api/v1/rollups', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'usage',
        organizationId: 'org_a',
        projectId: 'proj_b1',
        bucketStart: '2026-12-19T14:00:00Z',
        metric: 'governed_run',
        records: [{ quantity: 1 }],
      }),
    }),
    makeDeps(store, serviceAccess('org_a', ['rollups:write'])),
  )
  assert.equal(crossProjRes.status, 403)

  // 7. Invalid payload (empty samples / negative latency / invalid date) -> 400
  const badEmptyRes = await handleRollupsPost(
    new Request('http://localhost/api/v1/rollups', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'slo',
        bucketStart: '2026-12-19T14:00:00Z',
        routePath: '/api/v1/ci/route',
        samples: [],
      }),
    }),
    makeDeps(store, ADMIN_ACCESS),
  )
  assert.equal(badEmptyRes.status, 400)

  const badDateRes = await handleRollupsPost(
    new Request('http://localhost/api/v1/rollups', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'slo',
        bucketStart: 'not-an-iso-date',
        routePath: '/api/v1/ci/route',
        samples: [{ totalMs: 10 }],
      }),
    }),
    makeDeps(store, ADMIN_ACCESS),
  )
  assert.equal(badDateRes.status, 400)

  // 8. Whitespace-only projectId falls back to projectSlug lookup
  const whitespaceProjectRes = await handleRollupsPost(
    new Request('http://localhost/api/v1/rollups', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'usage',
        organizationId: 'org_a',
        projectId: '   ',
        projectSlug: 'api',
        bucketStart: '2026-12-19T14:00:00Z',
        metric: 'governed_run',
        records: [{ quantity: 3, amountUsd: 0.3 }],
      }),
    }),
    makeDeps(store, serviceAccess('org_a', ['rollups:write'])),
  )
  assert.equal(whitespaceProjectRes.status, 201)
  const whitespaceProjectBody = (await whitespaceProjectRes.json()) as {
    rollup: TenantUsageRollupRecord
  }
  assert.equal(whitespaceProjectBody.rollup.projectId, 'proj_a1')
  assert.equal(whitespaceProjectBody.rollup.scopeKey, 'org_a:proj_a1')
})

test('GET /api/v1/rollups enforces tenant isolation, __global__ admin guard, and ISO date range validation', async () => {
  const store = seededStore()

  // Seed __global__, org_a, and org_b rollups
  await upsertDecisionSloRollup(
    {
      organizationId: null,
      bucketStart: '2026-12-19T10:00:00Z',
      routePath: '/api/v1/ci/route',
      samples: [{ totalMs: 35 }],
    },
    store,
  )
  await upsertDecisionSloRollup(
    {
      organizationId: 'org_a',
      bucketStart: '2026-12-19T11:00:00Z',
      routePath: '/api/v1/ci/route',
      samples: [{ totalMs: 42 }],
    },
    store,
  )
  await upsertTenantUsageRollup(
    {
      organizationId: 'org_a',
      projectId: 'proj_a1',
      bucketStart: '2026-12-19T11:00:00Z',
      metric: 'governed_run',
      records: [{ quantity: 4, amountUsd: 0.4 }],
    },
    store,
  )
  await upsertTenantUsageRollup(
    {
      organizationId: 'org_b',
      projectId: 'proj_b1',
      bucketStart: '2026-12-19T11:00:00Z',
      metric: 'governed_run',
      records: [{ quantity: 9, amountUsd: 0.9 }],
    },
    store,
  )

  // Service account cannot query __global__ -> 403
  const saGlobalRes = await handleRollupsGet(
    new Request('http://localhost/api/v1/rollups?organizationSlug=__global__'),
    makeDeps(store, serviceAccess('org_a', ['dashboard:read'])),
  )
  assert.equal(saGlobalRes.status, 403)

  // Service account cannot query foreign org -> 403
  const saForeignRes = await handleRollupsGet(
    new Request('http://localhost/api/v1/rollups?organizationSlug=globex'),
    makeDeps(store, serviceAccess('org_a', ['dashboard:read'])),
  )
  assert.equal(saForeignRes.status, 403)

  // Service account default query sees only its own org
  const saOwnRes = await handleRollupsGet(
    new Request('http://localhost/api/v1/rollups'),
    makeDeps(store, serviceAccess('org_a', ['dashboard:read'])),
  )
  assert.equal(saOwnRes.status, 200)
  const saOwnBody = (await saOwnRes.json()) as {
    decisionSloRollups: DecisionSloRollupRecord[]
    tenantUsageRollups: TenantUsageRollupRecord[]
  }
  assert.equal(saOwnBody.decisionSloRollups.length, 1)
  assert.equal(saOwnBody.decisionSloRollups[0].organizationId, 'org_a')
  assert.equal(saOwnBody.tenantUsageRollups.length, 1)
  assert.equal(saOwnBody.tenantUsageRollups[0].organizationId, 'org_a')

  // Platform admin CAN query __global__
  const adminGlobalRes = await handleRollupsGet(
    new Request('http://localhost/api/v1/rollups?organizationSlug=__global__&type=slo'),
    makeDeps(store, ADMIN_ACCESS),
  )
  assert.equal(adminGlobalRes.status, 200)
  const adminGlobalBody = (await adminGlobalRes.json()) as {
    decisionSloRollups: DecisionSloRollupRecord[]
    tenantUsageRollups: TenantUsageRollupRecord[]
  }
  assert.equal(adminGlobalBody.decisionSloRollups.length, 1)
  assert.equal(adminGlobalBody.decisionSloRollups[0].scopeKey, GLOBAL_SCOPE_KEY)
  assert.equal(adminGlobalBody.tenantUsageRollups.length, 0)

  // Invalid ISO dates or from > to -> 400
  const invalidDateRes = await handleRollupsGet(
    new Request('http://localhost/api/v1/rollups?from=2026-02-30T00:00:00Z'),
    makeDeps(store, ADMIN_ACCESS),
  )
  assert.equal(invalidDateRes.status, 400)

  const invertedRangeRes = await handleRollupsGet(
    new Request(
      'http://localhost/api/v1/rollups?from=2026-12-20T00:00:00Z&to=2026-12-19T00:00:00Z',
    ),
    makeDeps(store, ADMIN_ACCESS),
  )
  assert.equal(invertedRangeRes.status, 400)
})
