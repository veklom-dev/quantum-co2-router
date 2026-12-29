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
  maxDiscardRateDf?: number
  minFringeVisibility?: number
  nowMs?: number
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
  if (!Number.isFinite(observedMs) || nowMs - observedMs > maxAgeMs) {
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
  if (dagNodes.length === 0) {
    return { makespanMinutes: 0, criticalPath: [], slackNodes: [] }
  }

  const byId = new Map<string, HybridDagNode>()
  for (const node of dagNodes) {
    byId.set(node.id, node)
  }

  // Topological order (Kahn's algorithm)
  const inDegree = new Map<string, number>()
  const dependents = new Map<string, string[]>()
  for (const node of dagNodes) {
    inDegree.set(node.id, node.dependsOn.length)
    for (const dep of node.dependsOn) {
      if (!byId.has(dep)) {
        throw new Error(`Unknown DAG dependency "${dep}" on node "${node.id}"`)
      }
      const list = dependents.get(dep) ?? []
      list.push(node.id)
      dependents.set(dep, list)
    }
  }

  const queue: string[] = []
  for (const node of dagNodes) {
    if ((inDegree.get(node.id) ?? 0) === 0) queue.push(node.id)
  }

  const topo: string[] = []
  while (queue.length > 0) {
    const id = queue.shift()!
    topo.push(id)
    for (const next of dependents.get(id) ?? []) {
      const deg = (inDegree.get(next) ?? 0) - 1
      inDegree.set(next, deg)
      if (deg === 0) queue.push(next)
    }
  }

  if (topo.length !== dagNodes.length) {
    throw new Error('Cycle detected in hybrid classical-quantum DAG')
  }

  // Forward pass: ES, EF
  const es = new Map<string, number>()
  const ef = new Map<string, number>()
  for (const id of topo) {
    const node = byId.get(id)!
    const earliestStart =
      node.dependsOn.length === 0
        ? 0
        : Math.max(...node.dependsOn.map((d) => ef.get(d) ?? 0))
    es.set(id, earliestStart)
    ef.set(id, earliestStart + node.durationMin)
  }

  const makespanMinutes = Math.max(...Array.from(ef.values()))

  // Backward pass: LF, LS
  const lf = new Map<string, number>()
  const ls = new Map<string, number>()
  for (let i = topo.length - 1; i >= 0; i -= 1) {
    const id = topo[i]
    const node = byId.get(id)!
    const children = dependents.get(id) ?? []
    const latestFinish =
      children.length === 0
        ? makespanMinutes
        : Math.min(...children.map((c) => ls.get(c) ?? makespanMinutes))
    lf.set(id, latestFinish)
    ls.set(id, latestFinish - node.durationMin)
  }

  const criticalPath: string[] = []
  const slackNodes: HybridCpmSchedule['slackNodes'] = []

  for (const id of topo) {
    const totalFloat = (ls.get(id) ?? 0) - (es.get(id) ?? 0)
    if (totalFloat === 0) {
      criticalPath.push(id)
    } else {
      slackNodes.push({
        id,
        totalFloatMinutes: totalFloat,
        assignedDelayMinutes: 0,
      })
    }
  }

  return { makespanMinutes, criticalPath, slackNodes }
}

/**
 * Translates probe_qpu_coherence + Workspace Apps Script V8 metadata into the
 * canonical POST /api/v1/ci/authorize payload (Law 2: Provider Isolation).
 */
export function translateProbeToAuthorizeRequest(input: QuantumAuthorizeInput) {
  const cpmSchedule = input.dagNodes ? computeHybridCpmSchedule(input.dagNodes) : null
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
      cpmSchedule: input.dagNodes ? computeHybridCpmSchedule(input.dagNodes) : undefined,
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
