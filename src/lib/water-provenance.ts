export const CANONICAL_WATER_DATASETS = [
  { name: 'aqueduct', label: 'WRI Aqueduct 4.0' },
  { name: 'aware', label: 'WULCA AWARE' },
  { name: 'wwf', label: 'WWF Water Risk Filter' },
  { name: 'nrel', label: 'NREL Water Consumption Factors' },
] as const

export const VALID_WATER_VERIFICATION_STATUSES = new Set([
  'verified',
  'unverified',
  'missing_source',
  'mismatch',
  'unavailable',
])

export type WaterVerificationStatus =
  | 'verified'
  | 'unverified'
  | 'missing_source'
  | 'mismatch'
  | 'unavailable'

export type WaterProvenanceDataset = {
  name: string
  label?: string
  sourceUrl?: string | null
  expectedSha256?: string | null
  actualSha256?: string | null
  verificationStatus: WaterVerificationStatus | string
  [key: string]: unknown
}

export type WaterProvenanceSummary = {
  verified: number
  unverified: number
  missingSource: number
  mismatch: number
  [key: string]: unknown
}

export type WaterProvenanceEnvelope = {
  checkedAt: string
  datasets: WaterProvenanceDataset[]
  summary: WaterProvenanceSummary
  degraded?: boolean
  degradedReason?: string
  upstreamStatus?: number | null
  [key: string]: unknown
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

export function isValidWaterProvenancePayload(
  value: unknown,
): value is { datasets: WaterProvenanceDataset[]; summary: WaterProvenanceSummary } {
  if (!isPlainObject(value)) {
    return false
  }

  if (!Array.isArray(value.datasets) || value.datasets.length === 0) {
    return false
  }

  const datasetsValid = value.datasets.every((dataset) => {
    if (!isPlainObject(dataset)) return false
    if (typeof dataset.name !== 'string' || dataset.name.trim().length === 0) return false
    if (
      typeof dataset.verificationStatus !== 'string' ||
      !VALID_WATER_VERIFICATION_STATUSES.has(dataset.verificationStatus)
    ) {
      return false
    }
    return true
  })
  if (!datasetsValid) {
    return false
  }

  if (!isPlainObject(value.summary)) {
    return false
  }

  const summary = value.summary
  return (
    isFiniteNonNegativeInt(summary.verified) &&
    isFiniteNonNegativeInt(summary.unverified) &&
    isFiniteNonNegativeInt(summary.missingSource) &&
    isFiniteNonNegativeInt(summary.mismatch)
  )
}

export function buildUnavailableWaterProvenance(input: {
  degradedReason: string
  upstreamStatus: number | null
}): WaterProvenanceEnvelope {
  return {
    checkedAt: new Date().toISOString(),
    datasets: CANONICAL_WATER_DATASETS.map((dataset) => ({
      name: dataset.name,
      label: dataset.label,
      sourceUrl: null,
      expectedSha256: null,
      actualSha256: null,
      verificationStatus: 'unavailable',
    })),
    summary: {
      verified: 0,
      unverified: 0,
      missingSource: 0,
      mismatch: 0,
    },
    degraded: true,
    degradedReason: input.degradedReason,
    upstreamStatus: input.upstreamStatus,
  }
}
