import crypto from 'node:crypto'

export const QUANTUM_ADAPTER_ID = 'ecobe.quantum-counterfactual.adapter.v1'
export const QUANTUM_CONTROL_POINT = 'CounterfactualMCPGateway'
export const DEFAULT_MIN_FRINGE_VISIBILITY = 0.98
export const DEFAULT_MIN_ISOLATION_DB = 60
export const DEFAULT_MAX_DF_DISCARD_RATE = 0.02
export const DEFAULT_MAX_PROVENANCE_AGE_MS = 30_000

export type CounterfactualProbeResult = {
  target_qpu_id: string
  execution_zone: string
  interrogation_mode: 'counterfactual_zeno_binary'
  detector_counts: {
    d0_pass: number
    d1_block: number
    df_discard: number
    total_heralded_photons: number
  }
  optical_metrics: {
    fringe_visibility: number
    qber: number
    loss_per_cycle_epsilon: number
    outer_cycles_m: number
    inner_cycles_n: number
    d_vio_zero: number
    df_anomaly_detected: boolean
  }
  cryo_telemetry: {
    readout_modality: 'all_optical_eo_transducer' | 'piezo_optomechanical_linbo3'
    isolation_db: number
    t2_star_us: number
    passive_heat_reduction_factor: number
  }
  provenance: {
    spdc_source_id: string
    observed_at: string
  }
}

export type HybridDagNode = {
  id: string
  durationMin: number
  dependsOn: string[]
}

export const MAX_HYBRID_DAG_NODES = 1_000
export const MAX_HYBRID_DAG_EDGES = 20_000

export type HybridCpmSchedule = {
  makespanMinutes: number
  criticalPath: string[]
  slackNodes: Array<{
    id: string
    totalFloatMinutes: number
    assignedDelayMinutes: number
  }>
}

export type OpticalGuardrailVerdict =
  | {
      admissible: true
      zone: 'green'
      computedDVioZero: number
      dfDiscardRate: number
      optimalZenoCycles: number
      maxInterrogationsPerPhoton: number
      rationale: string
    }
  | {
      admissible: false
      zone: 'red'
      action: 'deny'
      reasonCode:
        | 'OPTICAL_STALE_FRAME'
        | 'OPTICAL_COUNTERFACTUAL_VIOLATION'
        | 'OPTICAL_VISIBILITY_BELOW_THRESHOLD'
        | 'OPTICAL_DF_ANOMALY_TAMPER'
        | 'CRYO_ISOLATION_BELOW_THRESHOLD'
      computedDVioZero: number
      dfDiscardRate: number
      rationale: string
    }

export type QuantumAuthorizeInput = {
  requestId: string
  idempotencyKey: string
  timeoutMs?: number
  caller: {
    source: string
    dataRegion?: string
    scriptId?: string
    traceparent?: string
  }
  probe: CounterfactualProbeResult
  dagNodes?: HybridDagNode[]
  preferredRegions?: string[]
  criticality?: 'standard' | 'critical' | 'batch'
  allowDelay?: boolean
  maxDelayMinutes?: number
  waterPolicyProfile?: string
  signalPolicy?: 'lowest_defensible' | 'marginal_first'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512
}

export function isQuantumAuthorizeInput(value: unknown): value is QuantumAuthorizeInput {
  if (!isRecord(value) || !isNonEmptyString(value.requestId) || !isNonEmptyString(value.idempotencyKey)) return false
  if ('nowMs' in value || 'maxDiscardRateDf' in value || 'minFringeVisibility' in value) return false

  const caller = value.caller
  const probe = value.probe
  if (!isRecord(caller) || !isNonEmptyString(caller.source)) return false
  for (const field of ['dataRegion', 'scriptId', 'traceparent']) {
    if (caller[field] !== undefined && !isNonEmptyString(caller[field])) return false
  }

  if (!isRecord(probe) || !isNonEmptyString(probe.target_qpu_id) || !isNonEmptyString(probe.execution_zone)) return false
  if (probe.interrogation_mode !== 'counterfactual_zeno_binary') return false
  const counts = probe.detector_counts
  const metrics = probe.optical_metrics
  const cryo = probe.cryo_telemetry
  const provenance = probe.provenance
  if (!isRecord(counts) || !isRecord(metrics) || !isRecord(cryo) || !isRecord(provenance)) return false

  const d0Pass = counts.d0_pass
  const d1Block = counts.d1_block
  const dfDiscard = counts.df_discard
  const totalPhotons = counts.total_heralded_photons
  if (!isNonNegativeSafeInteger(d0Pass) || !isNonNegativeSafeInteger(d1Block) || !isNonNegativeSafeInteger(dfDiscard) || !isNonNegativeSafeInteger(totalPhotons)) return false
  if (totalPhotons < 1 || d0Pass + d1Block + dfDiscard !== totalPhotons) return false

  const visibility = metrics.fringe_visibility
  const qber = metrics.qber
  const loss = metrics.loss_per_cycle_epsilon
  const outerCycles = metrics.outer_cycles_m
  const innerCycles = metrics.inner_cycles_n
  const dVioZero = metrics.d_vio_zero
  if (!isFiniteNumber(visibility) || !isFiniteNumber(qber) || !isFiniteNumber(loss) || !isFiniteNumber(outerCycles) || !isFiniteNumber(innerCycles) || !isFiniteNumber(dVioZero)) return false
  if (visibility < 0 || visibility > 1 || qber < 0 || qber > 1 || loss <= 0 || loss > 1) return false
  if (outerCycles <= 0 || innerCycles <= 0 || dVioZero < 0 || typeof metrics.df_anomaly_detected !== 'boolean') return false

  if (cryo.readout_modality !== 'all_optical_eo_transducer' && cryo.readout_modality !== 'piezo_optomechanical_linbo3') return false
  const isolationDb = cryo.isolation_db
  const t2StarUs = cryo.t2_star_us
  const heatReduction = cryo.passive_heat_reduction_factor
  if (!isFiniteNumber(isolationDb) || !isFiniteNumber(t2StarUs) || !isFiniteNumber(heatReduction)) return false
  if (t2StarUs < 0 || heatReduction <= 0) return false
  if (!isNonEmptyString(provenance.spdc_source_id) || typeof provenance.observed_at !== 'string' || !Number.isFinite(Date.parse(provenance.observed_at))) return false

  if (value.dagNodes !== undefined && (!Array.isArray(value.dagNodes) || value.dagNodes.length > MAX_HYBRID_DAG_NODES)) return false
  if (value.timeoutMs !== undefined && (!isFiniteNumber(value.timeoutMs) || value.timeoutMs <= 0)) return false
  if (value.preferredRegions !== undefined && (!Array.isArray(value.preferredRegions) || value.preferredRegions.length > 32 || value.preferredRegions.some((region) => !isNonEmptyString(region)))) return false
  if (value.criticality !== undefined && value.criticality !== 'standard' && value.criticality !== 'critical' && value.criticality !== 'batch') return false
  if (value.allowDelay !== undefined && typeof value.allowDelay !== 'boolean') return false
  if (value.maxDelayMinutes !== undefined && (!isFiniteNumber(value.maxDelayMinutes) || value.maxDelayMinutes < 0)) return false
  if (value.waterPolicyProfile !== undefined && !isNonEmptyString(value.waterPolicyProfile)) return false
  if (value.signalPolicy !== undefined && value.signalPolicy !== 'lowest_defensible' && value.signalPolicy !== 'marginal_first') return false
  return true
}

export function parseQuantumAuthorizeInput(value: unknown): {
  input: QuantumAuthorizeInput
  cpmSchedule: HybridCpmSchedule | null
} | null {
  if (!isQuantumAuthorizeInput(value)) return null

  try {
    return {
      input: value,
      cpmSchedule: value.dagNodes ? computeHybridCpmSchedule(value.dagNodes) : null,
    }
  } catch {
    return null
  }
}

/**
 * Optimal inner Zeno cycles under per-cycle parasitic optical loss epsilon:
 * N_opt ≈ 1.5936 / epsilon
 */
export function computeOptimalZenoCycles(epsilon: number): number {
  if (!Number.isFinite(epsilon) || epsilon <= 0) {
    throw new Error('Optical loss per cycle (epsilon) must be > 0')
  }
  return Number((1.5936 / epsilon).toFixed(1))
}

/**
 * Peak conclusive interrogations per absorbed photon under parasitic loss:
 * R_max ≈ (0.2625 / epsilon) * (1 - T) / (1 + T)
 */
export function computeMaxInterrogationsPerAbsorbedPhoton(
  epsilon: number,
  transmissivity = 0,
): number {
  if (!Number.isFinite(epsilon) || epsilon <= 0) {
    throw new Error('Optical loss per cycle (epsilon) must be > 0')
  }
  if (!Number.isFinite(transmissivity) || transmissivity < 0 || transmissivity > 1) {
    throw new Error('Transmissivity T must be in [0, 1]')
  }
  const value = (0.2625 / epsilon) * ((1 - transmissivity) / (1 + transmissivity))
  return Number(value.toFixed(2))
}

/**
 * Nested Mach-Zehnder counterfactual violation bound (without post-selection):
 * D_vio^0 ≈ (pi^2 * M) / (4 * N^2) <= 1
 */
export function computeCounterfactualViolation(outerCyclesM: number, innerCyclesN: number): number {
  if (!Number.isFinite(outerCyclesM) || outerCyclesM <= 0) {
    throw new Error('Outer cycles M must be > 0')
  }
  if (!Number.isFinite(innerCyclesN) || innerCyclesN <= 0) {
    throw new Error('Inner cycles N must be > 0')
  }
  const value = (Math.PI * Math.PI * outerCyclesM) / (4 * innerCyclesN * innerCyclesN)
  return Number(value.toFixed(4))
}

/**
 * Gate 3 (Optical Provenance & Hard Guardrail) evaluator.
 * Tier 2 Hard Guardrail: any optical tamper, D_f spike, D_vio^0 > 1,
 * visibility <= 0.98, isolation < 60 dB, or stale frame fails closed with deny.
 */
export function evaluateOpticalGuardrail(
  probe: CounterfactualProbeResult,
  options: {
    maxDiscardRateDf?: number
    minFringeVisibility?: number
    minIsolationDb?: number
    maxProvenanceAgeMs?: number
    nowMs?: number
  } = {},
): OpticalGuardrailVerdict {
  const maxDf = options.maxDiscardRateDf ?? DEFAULT_MAX_DF_DISCARD_RATE
  const minVis = options.minFringeVisibility ?? DEFAULT_MIN_FRINGE_VISIBILITY
  const minIso = options.minIsolationDb ?? DEFAULT_MIN_ISOLATION_DB
  const maxAgeMs = options.maxProvenanceAgeMs ?? DEFAULT_MAX_PROVENANCE_AGE_MS
  const nowMs = options.nowMs ?? Date.now()

  const totalPhotons = Math.max(1, probe.detector_counts.total_heralded_photons)
  const dfDiscardRate = Number((probe.detector_counts.df_discard / totalPhotons).toFixed(6))
  const computedDVioZero = computeCounterfactualViolation(
    probe.optical_metrics.outer_cycles_m,
    probe.optical_metrics.inner_cycles_n,
  )

  const observedMs = Date.parse(probe.provenance.observed_at)
  if (!Number.isFinite(observedMs) || observedMs > nowMs || nowMs - observedMs > maxAgeMs) {
    return {
      admissible: false,
      zone: 'red',
      action: 'deny',
      reasonCode: 'OPTICAL_STALE_FRAME',
      computedDVioZero,
      dfDiscardRate,
      rationale: `Optical provenance timestamp is stale or invalid (observed_at=${probe.provenance.observed_at}).`,
    }
  }

  if (probe.optical_metrics.df_anomaly_detected || dfDiscardRate > maxDf) {
    return {
      admissible: false,
      zone: 'red',
      action: 'deny',
      reasonCode: 'OPTICAL_DF_ANOMALY_TAMPER',
      computedDVioZero,
      dfDiscardRate,
      rationale: `Discard detector D_f anomaly/spike detected (rate=${dfDiscardRate}, max=${maxDf}); failing closed to drop compromised optical link.`,
    }
  }

  if (computedDVioZero > 1 || probe.optical_metrics.d_vio_zero > 1) {
    return {
      admissible: false,
      zone: 'red',
      action: 'deny',
      reasonCode: 'OPTICAL_COUNTERFACTUAL_VIOLATION',
      computedDVioZero,
      dfDiscardRate,
      rationale: `Counterfactual violation D_vio^0=${computedDVioZero} exceeds 1.0 without post-selection.`,
    }
  }

  if (probe.optical_metrics.fringe_visibility <= minVis) {
    return {
      admissible: false,
      zone: 'red',
      action: 'deny',
      reasonCode: 'OPTICAL_VISIBILITY_BELOW_THRESHOLD',
      computedDVioZero,
      dfDiscardRate,
      rationale: `Fringe visibility V=${probe.optical_metrics.fringe_visibility} is at or below threshold (${minVis}).`,
    }
  }

  if (probe.cryo_telemetry.isolation_db < minIso) {
    return {
      admissible: false,
      zone: 'red',
      action: 'deny',
      reasonCode: 'CRYO_ISOLATION_BELOW_THRESHOLD',
      computedDVioZero,
      dfDiscardRate,
      rationale: `Cryogenic transducer isolation ${probe.cryo_telemetry.isolation_db} dB is below ${minIso} dB.`,
    }
  }

  const optimalZenoCycles = computeOptimalZenoCycles(probe.optical_metrics.loss_per_cycle_epsilon)
  const maxInterrogationsPerPhoton = computeMaxInterrogationsPerAbsorbedPhoton(
    probe.optical_metrics.loss_per_cycle_epsilon,
    0,
  )

  return {
    admissible: true,
    zone: 'green',
    computedDVioZero,
    dfDiscardRate,
    optimalZenoCycles,
    maxInterrogationsPerPhoton,
    rationale: `Optical link verified interaction-free (V=${probe.optical_metrics.fringe_visibility}, D_vio=${computedDVioZero}, isolation=${probe.cryo_telemetry.isolation_db}dB).`,
  }
}

/**
 * Two-pass Critical Path Method (CPM) scheduler for hybrid classical-quantum DAGs.
 * Isolates TF = 0 on QPU critical paths and exposes slack nodes (TF > 0).
 */
export function computeHybridCpmSchedule(dagNodes: HybridDagNode[]): HybridCpmSchedule {
  const invalidDagMessage = `Hybrid DAG must contain at most ${MAX_HYBRID_DAG_NODES} unique, valid nodes and ${MAX_HYBRID_DAG_EDGES} edges`
  if (!Array.isArray(dagNodes) || dagNodes.length > MAX_HYBRID_DAG_NODES) {
    throw new Error(invalidDagMessage)
  }
  if (dagNodes.length === 0) {
    return { makespanMinutes: 0, criticalPath: [], slackNodes: [] }
  }

  const byId = new Map<string, HybridDagNode>()
  for (const node of dagNodes) {
    if (!isRecord(node) || !isNonEmptyString(node.id) || !isFiniteNumber(node.durationMin) || node.durationMin < 0 || !Array.isArray(node.dependsOn)) {
      throw new Error(invalidDagMessage)
    }
    if (byId.has(node.id)) throw new Error(invalidDagMessage)
    byId.set(node.id, node)
  }

  const inDegree = new Map<string, number>()
  const dependents = new Map<string, string[]>()
  let edgeCount = 0
  for (const node of dagNodes) {
    const dependencyIds = node.dependsOn.length > 1 ? new Set<string>() : null
    inDegree.set(node.id, node.dependsOn.length)
    for (const dep of node.dependsOn) {
      if (!isNonEmptyString(dep) || dependencyIds?.has(dep)) throw new Error(invalidDagMessage)
      dependencyIds?.add(dep)
      edgeCount += 1
      if (edgeCount > MAX_HYBRID_DAG_EDGES) throw new Error(invalidDagMessage)
      if (!byId.has(dep)) {
        throw new Error(`Unknown DAG dependency "${dep}" on node "${node.id}"`)
      }
      const children = dependents.get(dep) ?? []
      children.push(node.id)
      dependents.set(dep, children)
    }
  }

  const queue: string[] = []
  for (const node of dagNodes) {
    if (inDegree.get(node.id) === 0) queue.push(node.id)
  }

  const topo: string[] = []
  for (let head = 0; head < queue.length; head += 1) {
    const id = queue[head]
    topo.push(id)
    for (const next of dependents.get(id) ?? []) {
      const degree = (inDegree.get(next) ?? 0) - 1
      inDegree.set(next, degree)
      if (degree === 0) queue.push(next)
    }
  }

  if (topo.length !== dagNodes.length) {
    throw new Error('Cycle detected in hybrid classical-quantum DAG')
  }

  const earliestStart = new Map<string, number>()
  const earliestFinish = new Map<string, number>()
  let makespanMinutes = 0
  for (const id of topo) {
    const node = byId.get(id)!
    let start = 0
    for (const dep of node.dependsOn) start = Math.max(start, earliestFinish.get(dep) ?? 0)
    const finish = start + node.durationMin
    if (!Number.isFinite(finish)) {
      throw new Error('Hybrid DAG schedule duration exceeds the supported numeric range')
    }
    earliestStart.set(id, start)
    earliestFinish.set(id, finish)
    makespanMinutes = Math.max(makespanMinutes, finish)
  }

  const latestStart = new Map<string, number>()
  for (let i = topo.length - 1; i >= 0; i -= 1) {
    const id = topo[i]
    const node = byId.get(id)!
    const children = dependents.get(id) ?? []
    let latestFinish = makespanMinutes
    if (children.length > 0) {
      latestFinish = Number.POSITIVE_INFINITY
      for (const child of children) latestFinish = Math.min(latestFinish, latestStart.get(child) ?? makespanMinutes)
    }
    latestStart.set(id, latestFinish - node.durationMin)
  }

  const totalFloat = new Map<string, number>()
  const slackNodes: HybridCpmSchedule['slackNodes'] = []
  let criticalSink: string | undefined
  for (const id of topo) {
    const float = (latestStart.get(id) ?? 0) - (earliestStart.get(id) ?? 0)
    totalFloat.set(id, float)
    if (float === 0) {
      if (!(dependents.get(id)?.length) && earliestFinish.get(id) === makespanMinutes) criticalSink = id
    } else {
      slackNodes.push({ id, totalFloatMinutes: float, assignedDelayMinutes: 0 })
    }
  }

  const criticalPath: string[] = []
  while (criticalSink !== undefined) {
    criticalPath.push(criticalSink)
    const node = byId.get(criticalSink)!
    criticalSink = node.dependsOn.find((dep) =>
      totalFloat.get(dep) === 0 && earliestFinish.get(dep) === earliestStart.get(node.id),
    )
  }
  criticalPath.reverse()

  return { makespanMinutes, criticalPath, slackNodes }
}

/**
 * Translates probe_qpu_coherence + Workspace Apps Script V8 metadata into the
 * canonical POST /api/v1/ci/authorize payload (Law 2: Provider Isolation).
 */
export function translateProbeToAuthorizeRequest(
  input: QuantumAuthorizeInput,
  cpmSchedule = input.dagNodes ? computeHybridCpmSchedule(input.dagNodes) : null,
) {
  const computedDVioZero = computeCounterfactualViolation(
    input.probe.optical_metrics.outer_cycles_m,
    input.probe.optical_metrics.inner_cycles_n,
  )

  return {
    requestId: input.requestId,
    idempotencyKey: input.idempotencyKey,
    timeoutMs: input.timeoutMs ?? 95,
    caller: {
      source: input.caller.source,
      dataRegion: input.caller.dataRegion ?? 'US',
      ...(input.caller.scriptId ? { scriptId: input.caller.scriptId } : {}),
      ...(input.caller.traceparent ? { traceparent: input.caller.traceparent } : {}),
    },
    runtimeTarget: {
      type: 'hybrid_qpu_dag' as const,
      primaryZone: input.probe.target_qpu_id,
      dagNodes: input.dagNodes ?? [],
      ...(cpmSchedule ? { cpmSchedule } : {}),
    },
    transport: {
      protocol: 'mcp_streamable_http' as const,
      upgradedFrom: 'stdio' as const,
      tlsPinnedBypass: true,
    },
    telemetryContext: {
      counterfactualProbe: {
        d0Pass: input.probe.detector_counts.d0_pass,
        d1Block: input.probe.detector_counts.d1_block,
        dfDiscard: input.probe.detector_counts.df_discard,
        dfAnomalyDetected: input.probe.optical_metrics.df_anomaly_detected,
        fringeVisibility: input.probe.optical_metrics.fringe_visibility,
        dVioZero: computedDVioZero,
        lossPerCycleEpsilon: input.probe.optical_metrics.loss_per_cycle_epsilon,
      },
      cryoReadout: {
        modality: input.probe.cryo_telemetry.readout_modality,
        isolationDb: input.probe.cryo_telemetry.isolation_db,
        t2StarUs: input.probe.cryo_telemetry.t2_star_us,
      },
    },
    preferredRegions: input.preferredRegions ?? [input.probe.execution_zone],
    criticality: input.criticality ?? 'standard',
    allowDelay: input.allowDelay ?? true,
    maxDelayMinutes: input.maxDelayMinutes ?? 15,
    ...(input.waterPolicyProfile ? { waterPolicyProfile: input.waterPolicyProfile } : {}),
    signalPolicy: input.signalPolicy ?? 'lowest_defensible',
  }
}

export function buildFailClosedOpticalDenyResponse(
  input: QuantumAuthorizeInput,
  verdict: Extract<OpticalGuardrailVerdict, { admissible: false }>,
  cpmSchedule = input.dagNodes ? computeHybridCpmSchedule(input.dagNodes) : null,
) {
  const decisionFrameId = `df_opt_deny_${crypto.randomBytes(8).toString('hex')}`
  const proofHash = `sha256:${crypto
    .createHash('sha256')
    .update(JSON.stringify({ requestId: input.requestId, probe: input.probe, reasonCode: verdict.reasonCode }))
    .digest('hex')}`

  return {
    decisionFrameId,
    decision: 'deny' as const,
    reasonCode: verdict.reasonCode,
    selectedRegion: input.probe.execution_zone,
    baselineRegion: input.probe.execution_zone,
    decisionEnvelope: {
      action: 'deny' as const,
      selectedZone: input.probe.target_qpu_id,
      cpmSchedule: cpmSchedule ?? undefined,
    },
    policyTrace: {
      governanceSource: 'SEKED_INTERNAL_V1',
      zone: 'red' as const,
      rationale: verdict.rationale,
    },
    adapterContext: {
      adapterId: QUANTUM_ADAPTER_ID,
      controlPoint: QUANTUM_CONTROL_POINT,
      transport: 'mcp_streamable_http',
      dataRegion: input.caller.dataRegion ?? 'US',
    },
    proofEnvelope: {
      proofHash,
      replayAvailable: true,
    },
    enforcementBundle: {
      failClosed: true,
      validForSeconds: 60,
    },
  }
}
