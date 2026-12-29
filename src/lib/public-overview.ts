import { prisma } from '@/lib/prisma'
import { getEngineHealth } from '@/lib/engine'
import { getSekedHealth } from '@/lib/seked'
import { getConvergeosHealth } from '@/lib/convergeos'
import { governanceFallbackAllowed } from '@/lib/env'
import { MinuteBucketCache, type CacheStatus } from '@/lib/minute-cache'

export type PublicOverview = {
  status: 'ready' | 'degraded'
  checks: {
    database: boolean
    engine: { status: string; error?: string }
    seked: { status: string; error?: string }
    convergeos: { status: string; error?: string }
  }
  metrics: {
    organizations: number
    runs: number
    activePolicies: number
    pendingApprovals: number
    openAlerts: number
    auditExports: number
    complianceReports: number
    billingAccounts: number
    activeBillingAccounts: number
    estimatedRevenue: number
  }
  signals: {
    replayAvailable: boolean
    auditTrailAvailable: boolean
    billingLive: boolean
  }
}

export type PublicOverviewWithMeta = {
  overview: PublicOverview
  bucketId: number
  requestedBucketId: number
  cacheStatus: CacheStatus
  fromLkg: boolean
}

export function buildFallbackPublicOverview(): PublicOverview {
  const configStatus = governanceFallbackAllowed() ? 'not_configured' : 'missing_dependency'

  return {
    status: 'degraded',
    checks: {
      database: false,
      engine: { status: configStatus },
      seked: { status: configStatus },
      convergeos: { status: configStatus },
    },
    metrics: {
      organizations: 0,
      runs: 0,
      activePolicies: 0,
      pendingApprovals: 0,
      openAlerts: 0,
      auditExports: 0,
      complianceReports: 0,
      billingAccounts: 0,
      activeBillingAccounts: 0,
      estimatedRevenue: 0,
    },
    signals: {
      replayAvailable: false,
      auditTrailAvailable: false,
      billingLive: false,
    },
  }
}

type RevenueResult = { _sum: { amountUsd: number | null } }

const OVERVIEW_BUCKET_MS = 60_000
const OVERVIEW_MAX_ENTRIES = 128

export const publicOverviewCache = new MinuteBucketCache<PublicOverview>({
  bucketMs: OVERVIEW_BUCKET_MS,
  maxEntries: OVERVIEW_MAX_ENTRIES,
})

function toCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function settledValue<T>(result: PromiseSettledResult<T>, fallback: T): T {
  return result.status === 'fulfilled' ? result.value : fallback
}

async function computePublicOverview(): Promise<PublicOverview> {
  const [
    databaseResult,
    engineResult,
    sekedResult,
    convergeosResult,
    organizationsResult,
    runsResult,
    policiesResult,
    usageResult,
    pendingApprovalsResult,
    openAlertsResult,
    auditExportsResult,
    complianceReportsResult,
    billingAccountsResult,
    activeBillingAccountsResult,
  ] = await Promise.allSettled([
    prisma.$queryRaw`SELECT 1`,
    getEngineHealth(),
    getSekedHealth(),
    getConvergeosHealth(),
    prisma.organization.count(),
    prisma.run.count(),
    prisma.policyVersion.count({ where: { isActive: true } }),
    prisma.usageRecord.aggregate({ _sum: { amountUsd: true } }),
    prisma.approvalRequest.count({ where: { status: 'pending' } }),
    prisma.alert.count(),
    prisma.auditExport.count(),
    prisma.complianceReport.count(),
    prisma.billingAccount.count(),
    prisma.billingAccount.count({ where: { status: 'active' } }),
  ])

  const database = databaseResult.status === 'fulfilled'

  const organizations = toCount(settledValue(organizationsResult, 0))
  const runs = toCount(settledValue(runsResult, 0))
  const activePolicies = toCount(settledValue(policiesResult, 0))
  const pendingApprovals = toCount(settledValue(pendingApprovalsResult, 0))
  const openAlerts = toCount(settledValue(openAlertsResult, 0))
  const auditExports = toCount(settledValue(auditExportsResult, 0))
  const complianceReports = toCount(settledValue(complianceReportsResult, 0))
  const billingAccounts = toCount(settledValue(billingAccountsResult, 0))
  const activeBillingAccounts = toCount(settledValue(activeBillingAccountsResult, 0))
  const usage = settledValue<RevenueResult>(usageResult, { _sum: { amountUsd: null } })

  const engine: { status: string; error?: string } = settledValue(engineResult, {
    status: 'unreachable',
    error: 'engine probe unavailable',
  })
  const seked: { status: string; error?: string } = settledValue(sekedResult, {
    status: 'unreachable',
    error: 'seked probe unavailable',
  })
  const convergeos: { status: string; error?: string } = settledValue(convergeosResult, {
    status: 'unreachable',
    error: 'convergeos probe unavailable',
  })

  const ready =
    database &&
    ['healthy', 'not_configured'].includes(engine.status) &&
    (seked.status === 'healthy' ||
      (seked.status === 'not_configured' && governanceFallbackAllowed())) &&
    (convergeos.status === 'healthy' ||
      (convergeos.status === 'not_configured' && governanceFallbackAllowed()))

  return {
    status: ready ? 'ready' : 'degraded',
    checks: {
      database,
      engine,
      seked,
      convergeos,
    },
    metrics: {
      organizations,
      runs,
      activePolicies,
      pendingApprovals,
      openAlerts,
      auditExports,
      complianceReports,
      billingAccounts,
      activeBillingAccounts,
      estimatedRevenue: usage._sum.amountUsd ?? 0,
    },
    signals: {
      replayAvailable: runs > 0,
      auditTrailAvailable: auditExports > 0,
      billingLive: activeBillingAccounts > 0,
    },
  }
}

export async function buildPublicOverviewWithMeta(options?: {
  forceRefresh?: boolean
  cache?: MinuteBucketCache<PublicOverview>
  computeFn?: () => Promise<PublicOverview>
}): Promise<PublicOverviewWithMeta> {
  const cache = options?.cache ?? publicOverviewCache
  const loader = options?.computeFn ?? computePublicOverview

  try {
    const result = await cache.getOrLoad('public-overview', loader, {
      forceRefresh: options?.forceRefresh,
      shouldCache: (snapshot) => snapshot.status === 'ready',
      shouldPromoteLkg: (snapshot) => snapshot.status === 'ready',
      preferLkgOnUncached: true,
    })

    return {
      overview: result.value,
      bucketId: result.bucketId,
      requestedBucketId: result.requestedBucketId,
      cacheStatus: result.cacheStatus,
      fromLkg: result.fromLkg,
    }
  } catch {
    const bucketId = cache.getBucketId()
    return {
      overview: buildFallbackPublicOverview(),
      bucketId,
      requestedBucketId: bucketId,
      cacheStatus: 'miss',
      fromLkg: false,
    }
  }
}

export async function buildPublicOverview(options?: { forceRefresh?: boolean }): Promise<PublicOverview> {
  const { overview } = await buildPublicOverviewWithMeta(options)
  return overview
}
