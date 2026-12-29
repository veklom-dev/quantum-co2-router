import { z } from 'zod'

import {
  assertOrganizationAccess as defaultAssertOrganizationAccess,
  requireScopedAccess as defaultRequireScopedAccess,
  type ScopedAccess,
} from '@/lib/auth'
import { badRequest, forbidden, json } from '@/lib/http'
import { prisma } from '@/lib/prisma'

export const GLOBAL_SCOPE_KEY = '__global__'
export const ALL_PROJECTS_SCOPE = '__all__'
export const BUCKET_GRANULARITIES = ['minute', 'hour', 'day'] as const
export type BucketGranularity = (typeof BUCKET_GRANULARITIES)[number]
export type RollupTypeFilter = 'slo' | 'usage' | 'all'

export const DEFAULT_SLO_BUDGET_MS = 100
export const DEFAULT_ROLLUP_LIMIT = 100
export const MAX_ROLLUP_LIMIT = 500

export class RollupValidationError extends Error {
  statusCode: 400 | 403 | 404
  details?: unknown

  constructor(message: string, statusCode: 400 | 403 | 404 = 400, details?: unknown) {
    super(message)
    this.name = 'RollupValidationError'
    this.statusCode = statusCode
    this.details = details
  }
}

export interface DecisionSloSample {
  totalMs: number
  computeMs?: number
  degraded?: boolean
  error?: boolean
}

export interface AggregatedDecisionSloMetrics {
  sampleCount: number
  degradedCount: number
  errorCount: number
  p50TotalMs: number
  p95TotalMs: number
  p99TotalMs: number
  p95ComputeMs: number
  sloBudgetMs: number
  withinBudget: boolean
}

export interface TenantUsageSample {
  quantity: number
  amountUsd?: number
  blocked?: boolean
  status?: string
  runCount?: number
  blockedCount?: number
}

export interface AggregatedTenantUsageMetrics {
  runCount: number
  blockedCount: number
  totalQuantity: number
  totalAmountUsd: number
}

export interface DecisionSloRollupRecord {
  id: string
  organizationId: string | null
  scopeKey: string
  bucketStart: Date
  bucketMinutes: number
  routePath: string
  sampleCount: number
  degradedCount: number
  errorCount: number
  p50TotalMs: number
  p95TotalMs: number
  p99TotalMs: number
  p95ComputeMs: number
  sloBudgetMs: number
  withinBudget: boolean
  createdAt: Date
  updatedAt: Date
}

export interface TenantUsageRollupRecord {
  id: string
  organizationId: string
  projectId: string | null
  scopeKey: string
  bucketStart: Date
  bucketGranularity: string
  metric: string
  runCount: number
  blockedCount: number
  totalQuantity: number
  totalAmountUsd: number
  createdAt: Date
  updatedAt: Date
}

export interface DecisionSloWhereInput {
  organizationId?: string | null
  scopeKey?: string
  routePath?: string
  bucketMinutes?: number
  bucketStart?: {
    gte?: Date
    lte?: Date
  }
}

export interface TenantUsageWhereInput {
  organizationId?: string
  projectId?: string | null
  scopeKey?: string
  bucketGranularity?: string
  metric?: string
  bucketStart?: {
    gte?: Date
    lte?: Date
  }
}

export interface RollupStore {
  organization: {
    findUnique(args: {
      where: { id: string } | { slug: string }
      select?: { id: true }
    }): Promise<{ id: string } | null>
  }
  project: {
    findUnique(args: {
      where: { id: string } | { organizationId_slug: { organizationId: string; slug: string } }
      select?: { id: true; organizationId: true }
    }): Promise<{ id: string; organizationId: string } | null>
  }
  decisionSloRollup: {
    upsert(args: {
      where: {
        scopeKey_bucketStart_bucketMinutes_routePath: {
          scopeKey: string
          bucketStart: Date
          bucketMinutes: number
          routePath: string
        }
      }
      create: {
        organizationId: string | null
        scopeKey: string
        bucketStart: Date
        bucketMinutes: number
        routePath: string
        sampleCount: number
        degradedCount: number
        errorCount: number
        p50TotalMs: number
        p95TotalMs: number
        p99TotalMs: number
        p95ComputeMs: number
        sloBudgetMs: number
        withinBudget: boolean
      }
      update: {
        organizationId: string | null
        sampleCount: number
        degradedCount: number
        errorCount: number
        p50TotalMs: number
        p95TotalMs: number
        p99TotalMs: number
        p95ComputeMs: number
        sloBudgetMs: number
        withinBudget: boolean
      }
    }): Promise<DecisionSloRollupRecord>
    findMany(args: {
      where?: DecisionSloWhereInput
      orderBy?: { bucketStart: 'asc' | 'desc' }
      take?: number
    }): Promise<DecisionSloRollupRecord[]>
  }
  tenantUsageRollup: {
    upsert(args: {
      where: {
        scopeKey_bucketStart_bucketGranularity_metric: {
          scopeKey: string
          bucketStart: Date
          bucketGranularity: string
          metric: string
        }
      }
      create: {
        organizationId: string
        projectId: string | null
        scopeKey: string
        bucketStart: Date
        bucketGranularity: string
        metric: string
        runCount: number
        blockedCount: number
        totalQuantity: number
        totalAmountUsd: number
      }
      update: {
        organizationId: string
        projectId: string | null
        runCount: number
        blockedCount: number
        totalQuantity: number
        totalAmountUsd: number
      }
    }): Promise<TenantUsageRollupRecord>
    findMany(args: {
      where?: TenantUsageWhereInput
      orderBy?: { bucketStart: 'asc' | 'desc' }
      take?: number
    }): Promise<TenantUsageRollupRecord[]>
  }
}

export interface RollupRouteDeps {
  store: RollupStore
  requireScopedAccess: (request: Request, requiredScopes: string[]) => Promise<ScopedAccess>
  assertOrganizationAccess: typeof defaultAssertOrganizationAccess
}

const ISO_DATE_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2}))?$/

export function parseIsoDateStrict(value: string, fieldName = 'date'): Date {
  const trimmed = value.trim()
  const match = ISO_DATE_RE.exec(trimmed)
  if (!match) {
    throw new RollupValidationError(`Invalid ISO datetime for ${fieldName}: ${value}`, 400)
  }

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hasTime = match[4] !== undefined

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new RollupValidationError(`Invalid calendar date for ${fieldName}: ${value}`, 400)
  }

  if (hasTime) {
    const hour = Number(match[4])
    const minute = Number(match[5])
    const second = Number(match[6])
    if (hour > 23 || minute > 59 || second > 59) {
      throw new RollupValidationError(`Invalid time component for ${fieldName}: ${value}`, 400)
    }
  }

  // Verify no calendar rollover (e.g. Feb 30 -> Mar 2) using UTC interpretation of the date part
  const calendarCheck = new Date(Date.UTC(year, month - 1, day))
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  ) {
    throw new RollupValidationError(`Invalid calendar date for ${fieldName}: ${value}`, 400)
  }

  const parsed = new Date(hasTime ? trimmed : `${trimmed}T00:00:00.000Z`)
  if (Number.isNaN(parsed.getTime())) {
    throw new RollupValidationError(`Invalid ISO datetime for ${fieldName}: ${value}`, 400)
  }

  return parsed
}

function coerceDate(date: Date | string, fieldName = 'bucketStart'): Date {
  if (date instanceof Date) {
    if (Number.isNaN(date.getTime())) {
      throw new RollupValidationError(`Invalid Date for ${fieldName}`, 400)
    }
    return date
  }
  return parseIsoDateStrict(date, fieldName)
}

export function alignBucketStart(date: Date | string, bucketMinutes = 1): Date {
  if (!Number.isInteger(bucketMinutes) || bucketMinutes < 1 || bucketMinutes > 1440) {
    throw new RollupValidationError('bucketMinutes must be an integer between 1 and 1440', 400)
  }
  const parsed = coerceDate(date, 'bucketStart')
  const bucketMs = bucketMinutes * 60_000
  return new Date(Math.floor(parsed.getTime() / bucketMs) * bucketMs)
}

export function alignGranularityStart(date: Date | string, granularity: BucketGranularity): Date {
  const parsed = coerceDate(date, 'bucketStart')
  if (granularity === 'minute') {
    return alignBucketStart(parsed, 1)
  }
  if (granularity === 'hour') {
    return new Date(
      Date.UTC(
        parsed.getUTCFullYear(),
        parsed.getUTCMonth(),
        parsed.getUTCDate(),
        parsed.getUTCHours(),
        0,
        0,
        0,
      ),
    )
  }
  if (granularity === 'day') {
    return new Date(
      Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate(), 0, 0, 0, 0),
    )
  }
  throw new RollupValidationError(`Unsupported granularity: ${String(granularity)}`, 400)
}

export function computePercentile(values: readonly number[], p: number): number {
  if (!Number.isFinite(p) || p < 0 || p > 100) {
    throw new RollupValidationError(`Percentile must be between 0 and 100, got ${p}`, 400)
  }
  if (values.length === 0) {
    return 0
  }

  for (const value of values) {
    if (!Number.isFinite(value)) {
      throw new RollupValidationError('Percentile input values must be finite numbers', 400)
    }
  }

  const sorted = [...values].sort((a, b) => a - b)
  if (p === 0) {
    return sorted[0]
  }
  const rank = Math.ceil((p / 100) * sorted.length)
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1))
  return sorted[index]
}

export function deriveDecisionSloScopeKey(organizationId?: string | null): string {
  const trimmed = organizationId?.trim()
  return trimmed && trimmed.length > 0 ? trimmed : GLOBAL_SCOPE_KEY
}

export function deriveTenantUsageScopeKey(organizationId: string, projectId?: string | null): string {
  const org = organizationId.trim()
  if (!org) {
    throw new RollupValidationError('organizationId is required for tenant usage scopeKey', 400)
  }
  const project = projectId?.trim()
  return `${org}:${project && project.length > 0 ? project : ALL_PROJECTS_SCOPE}`
}

export function aggregateDecisionSloSamples(
  samples: readonly DecisionSloSample[],
  budgetMs = DEFAULT_SLO_BUDGET_MS,
): AggregatedDecisionSloMetrics {
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new RollupValidationError('samples must be a non-empty array', 400)
  }
  if (!Number.isFinite(budgetMs) || budgetMs <= 0) {
    throw new RollupValidationError('sloBudgetMs must be a positive finite number', 400)
  }

  const totalLatencies: number[] = []
  const computeLatencies: number[] = []
  let degradedCount = 0
  let errorCount = 0

  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i]
    if (!sample || typeof sample !== 'object') {
      throw new RollupValidationError(`Sample at index ${i} must be an object`, 400)
    }
    if (!Number.isFinite(sample.totalMs) || sample.totalMs < 0) {
      throw new RollupValidationError(
        `Sample at index ${i} has invalid totalMs (must be non-negative finite number)`,
        400,
      )
    }
    const computeMs = sample.computeMs ?? 0
    if (!Number.isFinite(computeMs) || computeMs < 0) {
      throw new RollupValidationError(
        `Sample at index ${i} has invalid computeMs (must be non-negative finite number)`,
        400,
      )
    }
    totalLatencies.push(sample.totalMs)
    computeLatencies.push(computeMs)
    if (sample.degraded) degradedCount += 1
    if (sample.error) errorCount += 1
  }

  const p50TotalMs = computePercentile(totalLatencies, 50)
  const p95TotalMs = computePercentile(totalLatencies, 95)
  const p99TotalMs = computePercentile(totalLatencies, 99)
  const p95ComputeMs = computePercentile(computeLatencies, 95)
  const withinBudget = p95TotalMs <= budgetMs

  return {
    sampleCount: samples.length,
    degradedCount,
    errorCount,
    p50TotalMs,
    p95TotalMs,
    p99TotalMs,
    p95ComputeMs,
    sloBudgetMs: budgetMs,
    withinBudget,
  }
}

export function aggregateTenantUsageRows(
  records: readonly TenantUsageSample[],
): AggregatedTenantUsageMetrics {
  if (!Array.isArray(records)) {
    throw new RollupValidationError('records must be an array', 400)
  }

  let runCount = 0
  let blockedCount = 0
  let totalQuantity = 0
  let totalAmountUsd = 0

  for (let i = 0; i < records.length; i += 1) {
    const row = records[i]
    if (!row || typeof row !== 'object') {
      throw new RollupValidationError(`Usage record at index ${i} must be an object`, 400)
    }
    if (!Number.isFinite(row.quantity) || row.quantity < 0) {
      throw new RollupValidationError(
        `Usage record at index ${i} has invalid quantity (must be non-negative finite number)`,
        400,
      )
    }
    const amountUsd = row.amountUsd ?? 0
    if (!Number.isFinite(amountUsd) || amountUsd < 0) {
      throw new RollupValidationError(
        `Usage record at index ${i} has invalid amountUsd (must be non-negative finite number)`,
        400,
      )
    }
    const rowRuns = row.runCount ?? 1
    if (!Number.isInteger(rowRuns) || rowRuns < 0) {
      throw new RollupValidationError(
        `Usage record at index ${i} has invalid runCount (must be non-negative integer)`,
        400,
      )
    }
    const rowBlocked =
      row.blockedCount ?? (row.blocked === true || row.status === 'blocked' ? 1 : 0)
    if (!Number.isInteger(rowBlocked) || rowBlocked < 0) {
      throw new RollupValidationError(
        `Usage record at index ${i} has invalid blockedCount (must be non-negative integer)`,
        400,
      )
    }

    runCount += rowRuns
    blockedCount += rowBlocked
    totalQuantity += row.quantity
    totalAmountUsd += amountUsd
  }

  return {
    runCount,
    blockedCount,
    totalQuantity,
    totalAmountUsd,
  }
}

export interface UpsertDecisionSloRollupInput {
  organizationId?: string | null
  bucketStart: Date | string
  bucketMinutes?: number
  routePath: string
  samples: readonly DecisionSloSample[]
  sloBudgetMs?: number
}

export async function upsertDecisionSloRollup(
  input: UpsertDecisionSloRollupInput,
  store: RollupStore = prisma,
): Promise<DecisionSloRollupRecord> {
  const routePath = input.routePath?.trim()
  if (!routePath) {
    throw new RollupValidationError('routePath is required', 400)
  }

  const bucketMinutes = input.bucketMinutes ?? 1
  const bucketStart = alignBucketStart(input.bucketStart, bucketMinutes)
  const organizationId = input.organizationId?.trim() || null
  const scopeKey = deriveDecisionSloScopeKey(organizationId)
  const metrics = aggregateDecisionSloSamples(
    input.samples,
    input.sloBudgetMs ?? DEFAULT_SLO_BUDGET_MS,
  )

  return store.decisionSloRollup.upsert({
    where: {
      scopeKey_bucketStart_bucketMinutes_routePath: {
        scopeKey,
        bucketStart,
        bucketMinutes,
        routePath,
      },
    },
    create: {
      organizationId,
      scopeKey,
      bucketStart,
      bucketMinutes,
      routePath,
      ...metrics,
    },
    update: {
      organizationId,
      ...metrics,
    },
  })
}

export interface UpsertTenantUsageRollupInput {
  organizationId: string
  projectId?: string | null
  bucketStart: Date | string
  bucketGranularity?: BucketGranularity
  metric: string
  records: readonly TenantUsageSample[]
}

export async function upsertTenantUsageRollup(
  input: UpsertTenantUsageRollupInput,
  store: RollupStore = prisma,
): Promise<TenantUsageRollupRecord> {
  const organizationId = input.organizationId?.trim()
  if (!organizationId) {
    throw new RollupValidationError('organizationId is required for TenantUsageRollup', 400)
  }

  const metric = input.metric?.trim()
  if (!metric) {
    throw new RollupValidationError('metric is required for TenantUsageRollup', 400)
  }

  if (!Array.isArray(input.records) || input.records.length === 0) {
    throw new RollupValidationError('records must be a non-empty array', 400)
  }

  const projectId = input.projectId?.trim() || null
  if (projectId) {
    const project = await store.project.findUnique({
      where: { id: projectId },
      select: { id: true, organizationId: true },
    })
    if (!project) {
      throw new RollupValidationError('Project not found', 400)
    }
    if (project.organizationId !== organizationId) {
      throw new RollupValidationError('Project does not belong to organization', 403)
    }
  }

  const bucketGranularity = input.bucketGranularity ?? 'hour'
  const bucketStart = alignGranularityStart(input.bucketStart, bucketGranularity)
  const scopeKey = deriveTenantUsageScopeKey(organizationId, projectId)
  const aggregated = aggregateTenantUsageRows(input.records)

  return store.tenantUsageRollup.upsert({
    where: {
      scopeKey_bucketStart_bucketGranularity_metric: {
        scopeKey,
        bucketStart,
        bucketGranularity,
        metric,
      },
    },
    create: {
      organizationId,
      projectId,
      scopeKey,
      bucketStart,
      bucketGranularity,
      metric,
      ...aggregated,
    },
    update: {
      organizationId,
      projectId,
      ...aggregated,
    },
  })
}

export interface QueryRollupsInput {
  type?: RollupTypeFilter
  organizationId?: string | null
  scopeKey?: string
  projectId?: string
  routePath?: string
  metric?: string
  granularity?: BucketGranularity
  bucketMinutes?: number
  from?: Date
  to?: Date
  limit?: number
}

export interface QueryRollupsResult {
  type: RollupTypeFilter
  decisionSloRollups: DecisionSloRollupRecord[]
  tenantUsageRollups: TenantUsageRollupRecord[]
  summary: {
    sloCount: number
    usageCount: number
    sloWithinBudgetCount: number
    sloBreachedCount: number
    totalRuns: number
    totalBlocked: number
    totalQuantity: number
    totalAmountUsd: number
  }
}

export function clampRollupLimit(limit?: number): number {
  if (limit === undefined) return DEFAULT_ROLLUP_LIMIT
  if (!Number.isFinite(limit)) {
    throw new RollupValidationError('limit must be a valid number', 400)
  }
  const intLimit = Math.trunc(limit)
  return Math.min(MAX_ROLLUP_LIMIT, Math.max(1, intLimit))
}

export async function queryRollups(
  input: QueryRollupsInput,
  store: RollupStore = prisma,
): Promise<QueryRollupsResult> {
  const type = input.type ?? 'all'
  const limit = clampRollupLimit(input.limit)

  if (input.from && input.to && input.from.getTime() > input.to.getTime()) {
    throw new RollupValidationError('from must be less than or equal to to', 400)
  }

  const bucketStartRange =
    input.from || input.to
      ? {
          ...(input.from ? { gte: input.from } : {}),
          ...(input.to ? { lte: input.to } : {}),
        }
      : undefined

  const includeSlo = type === 'all' || type === 'slo'
  const includeUsage = type === 'all' || type === 'usage'

  const sloWhere: DecisionSloWhereInput = {
    ...(input.scopeKey !== undefined ? { scopeKey: input.scopeKey } : {}),
    ...(input.organizationId !== undefined ? { organizationId: input.organizationId } : {}),
    ...(input.routePath ? { routePath: input.routePath } : {}),
    ...(input.bucketMinutes !== undefined ? { bucketMinutes: input.bucketMinutes } : {}),
    ...(bucketStartRange ? { bucketStart: bucketStartRange } : {}),
  }

  const usageWhere: TenantUsageWhereInput = {
    ...(input.organizationId !== undefined && input.organizationId !== null
      ? { organizationId: input.organizationId }
      : {}),
    ...(input.projectId ? { projectId: input.projectId } : {}),
    ...(input.granularity ? { bucketGranularity: input.granularity } : {}),
    ...(input.metric ? { metric: input.metric } : {}),
    ...(bucketStartRange ? { bucketStart: bucketStartRange } : {}),
  }

  const isGlobalQuery =
    input.scopeKey === GLOBAL_SCOPE_KEY || input.organizationId === null

  const [decisionSloRollups, tenantUsageRollups] = await Promise.all([
    includeSlo
      ? store.decisionSloRollup.findMany({
          where: sloWhere,
          orderBy: { bucketStart: 'desc' },
          take: limit,
        })
      : Promise.resolve([]),
    includeUsage && !isGlobalQuery
      ? store.tenantUsageRollup.findMany({
          where: usageWhere,
          orderBy: { bucketStart: 'desc' },
          take: limit,
        })
      : Promise.resolve([]),
  ])

  const sloWithinBudgetCount = decisionSloRollups.filter((r) => r.withinBudget).length
  const sloBreachedCount = decisionSloRollups.length - sloWithinBudgetCount

  const totalRuns = tenantUsageRollups.reduce((acc, r) => acc + r.runCount, 0)
  const totalBlocked = tenantUsageRollups.reduce((acc, r) => acc + r.blockedCount, 0)
  const totalQuantity = tenantUsageRollups.reduce((acc, r) => acc + r.totalQuantity, 0)
  const totalAmountUsd = tenantUsageRollups.reduce((acc, r) => acc + r.totalAmountUsd, 0)

  return {
    type,
    decisionSloRollups,
    tenantUsageRollups,
    summary: {
      sloCount: decisionSloRollups.length,
      usageCount: tenantUsageRollups.length,
      sloWithinBudgetCount,
      sloBreachedCount,
      totalRuns,
      totalBlocked,
      totalQuantity,
      totalAmountUsd,
    },
  }
}

const sloSampleSchema = z.object({
  totalMs: z.number().finite().nonnegative(),
  computeMs: z.number().finite().nonnegative().optional(),
  degraded: z.boolean().optional(),
  error: z.boolean().optional(),
})

const usageSampleSchema = z.object({
  quantity: z.number().finite().nonnegative(),
  amountUsd: z.number().finite().nonnegative().optional(),
  blocked: z.boolean().optional(),
  status: z.string().optional(),
  runCount: z.number().int().nonnegative().optional(),
  blockedCount: z.number().int().nonnegative().optional(),
})

const postSloBodySchema = z.object({
  type: z.literal('slo'),
  organizationId: z.string().min(1).nullable().optional(),
  organizationSlug: z.string().min(1).nullable().optional(),
  bucketStart: z.string().min(1),
  bucketMinutes: z.number().int().min(1).max(1440).optional(),
  routePath: z.string().trim().min(1),
  sloBudgetMs: z.number().finite().positive().optional(),
  samples: z.array(sloSampleSchema).min(1),
})

const postUsageBodySchema = z.object({
  type: z.literal('usage'),
  organizationId: z.string().min(1).nullable().optional(),
  organizationSlug: z.string().min(1).nullable().optional(),
  projectId: z.string().min(1).nullable().optional(),
  projectSlug: z.string().min(1).nullable().optional(),
  bucketStart: z.string().min(1),
  bucketGranularity: z.enum(BUCKET_GRANULARITIES).optional(),
  metric: z.string().trim().min(1),
  records: z.array(usageSampleSchema).min(1),
})

const postRollupBodySchema = z.discriminatedUnion('type', [postSloBodySchema, postUsageBodySchema])

const DEFAULT_DEPS: RollupRouteDeps = {
  store: prisma as unknown as RollupStore,
  requireScopedAccess: defaultRequireScopedAccess,
  assertOrganizationAccess: defaultAssertOrganizationAccess,
}

function handleErrorResponse(error: unknown): Response {
  if (error instanceof RollupValidationError) {
    if (error.statusCode === 403) {
      return forbidden(error.message)
    }
    return json(
      {
        error: error.message,
        ...(error.details !== undefined ? { details: error.details } : {}),
      },
      { status: error.statusCode },
    )
  }
  const message = error instanceof Error ? error.message : 'Rollup operation failed'
  return json({ error: message }, { status: 500 })
}

export async function handleRollupsGet(
  request: Request,
  deps: RollupRouteDeps = DEFAULT_DEPS,
): Promise<Response> {
  const access = await deps.requireScopedAccess(request, ['dashboard:read'])
  if (!access.ok) {
    return access.response
  }

  try {
    const url = new URL(request.url)
    const rawType = url.searchParams.get('type') ?? 'all'
    if (rawType !== 'all' && rawType !== 'slo' && rawType !== 'usage') {
      return badRequest('type must be one of: slo, usage, all')
    }
    const type: RollupTypeFilter = rawType

    const rawGranularity = url.searchParams.get('granularity')
    let granularity: BucketGranularity | undefined
    if (rawGranularity !== null) {
      if (rawGranularity !== 'minute' && rawGranularity !== 'hour' && rawGranularity !== 'day') {
        return badRequest('granularity must be one of: minute, hour, day')
      }
      granularity = rawGranularity
    }

    const rawBucketMinutes = url.searchParams.get('bucketMinutes')
    let bucketMinutes: number | undefined
    if (rawBucketMinutes !== null) {
      const parsedMinutes = Number(rawBucketMinutes)
      if (!Number.isInteger(parsedMinutes) || parsedMinutes < 1 || parsedMinutes > 1440) {
        return badRequest('bucketMinutes must be an integer between 1 and 1440')
      }
      bucketMinutes = parsedMinutes
    }

    const rawFrom = url.searchParams.get('from')
    const rawTo = url.searchParams.get('to')
    const from = rawFrom !== null ? parseIsoDateStrict(rawFrom, 'from') : undefined
    const to = rawTo !== null ? parseIsoDateStrict(rawTo, 'to') : undefined

    if (from && to && from.getTime() > to.getTime()) {
      return badRequest('from must be less than or equal to to')
    }

    const rawLimit = url.searchParams.get('limit')
    let limit: number | undefined
    if (rawLimit !== null) {
      if (rawLimit.trim() === '' || Number.isNaN(Number(rawLimit))) {
        return badRequest('limit must be a valid number')
      }
      limit = clampRollupLimit(Number(rawLimit))
    }

    const organizationSlug = url.searchParams.get('organizationSlug')
    const scopeParam = url.searchParams.get('scope')
    const routePath = url.searchParams.get('routePath') ?? undefined
    const metric = url.searchParams.get('metric') ?? undefined
    const projectId = url.searchParams.get('projectId') ?? undefined

    const wantsGlobal = organizationSlug === GLOBAL_SCOPE_KEY || scopeParam === 'global'

    let organizationId: string | null | undefined
    let scopeKey: string | undefined

    if (wantsGlobal) {
      if (!access.isPlatformAdmin) {
        return forbidden('Platform admin access is required to query __global__ rollups')
      }
      organizationId = null
      scopeKey = GLOBAL_SCOPE_KEY
    } else if (organizationSlug) {
      const organization = await deps.store.organization.findUnique({
        where: { slug: organizationSlug },
        select: { id: true },
      })
      if (!organization) {
        if (!access.isPlatformAdmin) {
          return forbidden('Forbidden')
        }
        return badRequest('Organization not found')
      }
      if (!deps.assertOrganizationAccess(access, organization.id)) {
        return forbidden('Forbidden')
      }
      organizationId = organization.id
      scopeKey = organization.id
    } else if (!access.isPlatformAdmin) {
      organizationId = access.organizationId
    }

    const result = await queryRollups(
      {
        type,
        organizationId,
        scopeKey,
        projectId,
        routePath,
        metric,
        granularity,
        bucketMinutes,
        from,
        to,
        limit,
      },
      deps.store,
    )

    return json({
      ...result,
      scope: wantsGlobal ? GLOBAL_SCOPE_KEY : (organizationId ?? 'all'),
    })
  } catch (error) {
    return handleErrorResponse(error)
  }
}

export async function handleRollupsPost(
  request: Request,
  deps: RollupRouteDeps = DEFAULT_DEPS,
): Promise<Response> {
  const access = await deps.requireScopedAccess(request, [])
  if (!access.ok) {
    return access.response
  }

  const hasWriteScope =
    access.isPlatformAdmin ||
    access.scopes.includes('rollups:write') ||
    access.scopes.includes('runs:write')

  if (!hasWriteScope) {
    return forbidden('Forbidden: rollups:write or runs:write scope required')
  }

  let rawBody: unknown
  try {
    rawBody = await request.json()
  } catch {
    return badRequest('Invalid JSON body')
  }

  const parsed = postRollupBodySchema.safeParse(rawBody)
  if (!parsed.success) {
    return badRequest('Invalid rollup payload', parsed.error.flatten())
  }

  try {
    const payload = parsed.data

    if (payload.type === 'slo') {
      const trimmedOrgId = payload.organizationId?.trim() || null
      const trimmedOrgSlug = payload.organizationSlug?.trim() || null
      const wantsGlobal =
        trimmedOrgSlug === GLOBAL_SCOPE_KEY ||
        (trimmedOrgId === null && trimmedOrgSlug === null)

      let targetOrgId: string | null = null

      if (wantsGlobal) {
        if (!access.isPlatformAdmin) {
          return forbidden('Platform admin access is required to write __global__ rollups')
        }
        targetOrgId = null
      } else if (trimmedOrgSlug) {
        const org = await deps.store.organization.findUnique({
          where: { slug: trimmedOrgSlug },
          select: { id: true },
        })
        if (!org) {
          if (!access.isPlatformAdmin) {
            return forbidden('Forbidden')
          }
          return badRequest('Organization not found')
        }
        if (!deps.assertOrganizationAccess(access, org.id)) {
          return forbidden('Forbidden')
        }
        targetOrgId = org.id
      } else if (trimmedOrgId) {
        const org = await deps.store.organization.findUnique({
          where: { id: trimmedOrgId },
          select: { id: true },
        })
        if (!org) {
          if (!access.isPlatformAdmin) {
            return forbidden('Forbidden')
          }
          return badRequest('Organization not found')
        }
        if (!deps.assertOrganizationAccess(access, org.id)) {
          return forbidden('Forbidden')
        }
        targetOrgId = org.id
      }

      const rollup = await upsertDecisionSloRollup(
        {
          organizationId: targetOrgId,
          bucketStart: payload.bucketStart,
          bucketMinutes: payload.bucketMinutes,
          routePath: payload.routePath,
          samples: payload.samples,
          sloBudgetMs: payload.sloBudgetMs,
        },
        deps.store,
      )

      const isCreated = rollup.createdAt.getTime() === rollup.updatedAt.getTime()
      return json(
        {
          type: 'slo',
          rollup,
        },
        { status: isCreated ? 201 : 200 },
      )
    }

    // payload.type === 'usage'
    const trimmedUsageOrgId = payload.organizationId?.trim() || null
    const trimmedUsageOrgSlug = payload.organizationSlug?.trim() || null

    if (trimmedUsageOrgSlug === GLOBAL_SCOPE_KEY || payload.organizationId === null) {
      if (!access.isPlatformAdmin) {
        return forbidden('Platform admin access is required for __global__ scope')
      }
      return badRequest('Tenant usage rollups require a concrete organizationId')
    }

    let targetOrgId: string
    if (trimmedUsageOrgSlug) {
      const org = await deps.store.organization.findUnique({
        where: { slug: trimmedUsageOrgSlug },
        select: { id: true },
      })
      if (!org) {
        if (!access.isPlatformAdmin) {
          return forbidden('Forbidden')
        }
        return badRequest('Organization not found')
      }
      if (!deps.assertOrganizationAccess(access, org.id)) {
        return forbidden('Forbidden')
      }
      targetOrgId = org.id
    } else if (trimmedUsageOrgId) {
      const org = await deps.store.organization.findUnique({
        where: { id: trimmedUsageOrgId },
        select: { id: true },
      })
      if (!org) {
        if (!access.isPlatformAdmin) {
          return forbidden('Forbidden')
        }
        return badRequest('Organization not found')
      }
      if (!deps.assertOrganizationAccess(access, org.id)) {
        return forbidden('Forbidden')
      }
      targetOrgId = org.id
    } else if (!access.isPlatformAdmin) {
      targetOrgId = access.organizationId
    } else {
      return badRequest('organizationId or organizationSlug is required for tenant usage rollups')
    }

    const trimmedProjectId = payload.projectId?.trim() || null
    const trimmedProjectSlug = payload.projectSlug?.trim() || null
    let resolvedProjectId: string | null = trimmedProjectId
    if (!resolvedProjectId && trimmedProjectSlug) {
      const project = await deps.store.project.findUnique({
        where: {
          organizationId_slug: {
            organizationId: targetOrgId,
            slug: trimmedProjectSlug,
          },
        },
        select: { id: true, organizationId: true },
      })
      if (!project) {
        return badRequest('Project not found')
      }
      resolvedProjectId = project.id
    }

    const rollup = await upsertTenantUsageRollup(
      {
        organizationId: targetOrgId,
        projectId: resolvedProjectId,
        bucketStart: payload.bucketStart,
        bucketGranularity: payload.bucketGranularity,
        metric: payload.metric,
        records: payload.records,
      },
      deps.store,
    )

    const isCreated = rollup.createdAt.getTime() === rollup.updatedAt.getTime()
    return json(
      {
        type: 'usage',
        rollup,
      },
      { status: isCreated ? 201 : 200 },
    )
  } catch (error) {
    return handleErrorResponse(error)
  }
}
