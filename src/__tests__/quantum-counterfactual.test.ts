import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildFailClosedOpticalDenyResponse,
  computeCounterfactualViolation,
  computeHybridCpmSchedule,
  computeMaxInterrogationsPerAbsorbedPhoton,
  computeOptimalZenoCycles,
  evaluateOpticalGuardrail,
  isQuantumAuthorizeInput,
  MAX_HYBRID_DAG_NODES,
  parseQuantumAuthorizeInput,
  translateProbeToAuthorizeRequest,
  type CounterfactualProbeResult,
  type HybridDagNode,
} from '../lib/adapters/quantum-counterfactual'

const NOW_MS = Date.parse('2026-12-19T17:20:05.000Z')

function makeHealthyProbe(): CounterfactualProbeResult {
  return {
    target_qpu_id: 'qpu-us-east-transmon-01',
    execution_zone: 'us-east-1',
    interrogation_mode: 'counterfactual_zeno_binary',
    detector_counts: {
      d0_pass: 984,
      d1_block: 12,
      df_discard: 4,
      total_heralded_photons: 1000,
    },
    optical_metrics: {
      fringe_visibility: 0.986,
      qber: 0.012,
      loss_per_cycle_epsilon: 0.001,
      outer_cycles_m: 4,
      inner_cycles_n: 20,
      d_vio_zero: 0.0247,
      df_anomaly_detected: false,
    },
    cryo_telemetry: {
      readout_modality: 'all_optical_eo_transducer',
      isolation_db: 62.5,
      t2_star_us: 1.7,
      passive_heat_reduction_factor: 1000,
    },
    provenance: {
      spdc_source_id: 'spdc-herald-iad-01',
      observed_at: '2026-12-19T17:20:00.000Z',
    },
  }
}

test('computes Wildfeuer parasitic-loss bounds and nested Mach-Zehnder D_vio^0 accurately', () => {
  assert.equal(computeOptimalZenoCycles(1e-2), 159.4)
  assert.equal(computeOptimalZenoCycles(1e-3), 1593.6)
  assert.equal(computeMaxInterrogationsPerAbsorbedPhoton(1e-2, 0), 26.25)
  assert.equal(computeMaxInterrogationsPerAbsorbedPhoton(1e-3, 0), 262.5)

  assert.equal(computeCounterfactualViolation(4, 5), 0.3948)
  assert.equal(computeCounterfactualViolation(20, 5), 1.9739)
  assert.equal(computeCounterfactualViolation(20, 20), 0.1234)
  assert.equal(computeCounterfactualViolation(50, 20), 0.3084)
})

test('Gate 3 admits healthy optical link and cryogenic transducer state', () => {
  const verdict = evaluateOpticalGuardrail(makeHealthyProbe(), { nowMs: NOW_MS })
  assert.equal(verdict.admissible, true)
  if (verdict.admissible) {
    assert.equal(verdict.zone, 'green')
    assert.equal(verdict.computedDVioZero, 0.0247)
    assert.equal(verdict.optimalZenoCycles, 1593.6)
    assert.equal(verdict.maxInterrogationsPerPhoton, 262.5)
  }
})

test('Gate 3 fails closed with deny on simulated D_f eavesdropping spike', () => {
  const tampered = makeHealthyProbe()
  tampered.detector_counts.df_discard = 85
  tampered.optical_metrics.df_anomaly_detected = true

  const verdict = evaluateOpticalGuardrail(tampered, { nowMs: NOW_MS })
  assert.equal(verdict.admissible, false)
  if (!verdict.admissible) {
    assert.equal(verdict.action, 'deny')
    assert.equal(verdict.zone, 'red')
    assert.equal(verdict.reasonCode, 'OPTICAL_DF_ANOMALY_TAMPER')
    const denyEnvelope = buildFailClosedOpticalDenyResponse(
      {
        requestId: 'req_cf_tamper',
        idempotencyKey: 'idem_tamper',
        caller: { source: 'workspace-apps-script-v8', dataRegion: 'US' },
        probe: tampered,
      },
      verdict,
    )
    assert.equal(denyEnvelope.decision, 'deny')
    assert.equal(denyEnvelope.enforcementBundle.failClosed, true)
    assert.match(denyEnvelope.proofEnvelope.proofHash, /^sha256:[a-f0-9]{64}$/)
  }
})

test('Gate 3 rejects post-selected D_vio^0 > 1, low fringe visibility, low cryo isolation, and stale frames', () => {
  const postSelected = makeHealthyProbe()
  postSelected.optical_metrics.outer_cycles_m = 20
  postSelected.optical_metrics.inner_cycles_n = 5
  const v1 = evaluateOpticalGuardrail(postSelected, { nowMs: NOW_MS })
  assert.equal(v1.admissible, false)
  if (!v1.admissible) assert.equal(v1.reasonCode, 'OPTICAL_COUNTERFACTUAL_VIOLATION')

  const lowVis = makeHealthyProbe()
  lowVis.optical_metrics.fringe_visibility = 0.979
  const v2 = evaluateOpticalGuardrail(lowVis, { nowMs: NOW_MS })
  assert.equal(v2.admissible, false)
  if (!v2.admissible) assert.equal(v2.reasonCode, 'OPTICAL_VISIBILITY_BELOW_THRESHOLD')

  const lowIso = makeHealthyProbe()
  lowIso.cryo_telemetry.isolation_db = 54.0
  const v3 = evaluateOpticalGuardrail(lowIso, { nowMs: NOW_MS })
  assert.equal(v3.admissible, false)
  if (!v3.admissible) assert.equal(v3.reasonCode, 'CRYO_ISOLATION_BELOW_THRESHOLD')

  const stale = makeHealthyProbe()
  stale.provenance.observed_at = '2026-12-19T17:10:00.000Z'
  const v4 = evaluateOpticalGuardrail(stale, { nowMs: NOW_MS })
  assert.equal(v4.admissible, false)
  if (!v4.admissible) assert.equal(v4.reasonCode, 'OPTICAL_STALE_FRAME')
})

test('computes hybrid classical-quantum CPM schedule isolating TF=0 QPU critical path and TF=4 slack node', () => {
  const dagNodes: HybridDagNode[] = [
    { id: 'A_Workspace_Trigger', durationMin: 1, dependsOn: [] },
    { id: 'B_CF_MCP_Probe', durationMin: 1, dependsOn: ['A_Workspace_Trigger'] },
    { id: 'C_QPU_Execute', durationMin: 5, dependsOn: ['B_CF_MCP_Probe'] },
    { id: 'D_Classical_Batch', durationMin: 2, dependsOn: ['A_Workspace_Trigger'] },
    { id: 'E_Trace_Seal', durationMin: 1, dependsOn: ['C_QPU_Execute', 'D_Classical_Batch'] },
  ]

  const schedule = computeHybridCpmSchedule(dagNodes)
  assert.equal(schedule.makespanMinutes, 8)
  assert.deepEqual(schedule.criticalPath, [
    'A_Workspace_Trigger',
    'B_CF_MCP_Probe',
    'C_QPU_Execute',
    'E_Trace_Seal',
  ])
  assert.deepEqual(schedule.slackNodes, [
    { id: 'D_Classical_Batch', totalFloatMinutes: 4, assignedDelayMinutes: 0 },
  ])
})

test('rejects invalid and oversized dependency graphs without producing a schedule', () => {
  assert.throws(() => computeHybridCpmSchedule([
    { id: 'duplicate', durationMin: 1, dependsOn: [] },
    { id: 'duplicate', durationMin: 1, dependsOn: [] },
  ]), /unique, valid nodes/)
  assert.throws(() => computeHybridCpmSchedule([
    { id: 'negative', durationMin: -1, dependsOn: [] },
  ]), /unique, valid nodes/)
  assert.throws(() => computeHybridCpmSchedule([
    { id: 'a', durationMin: 1, dependsOn: ['missing'] },
  ]), /Unknown DAG dependency/)
  assert.throws(() => computeHybridCpmSchedule(
    Array.from({ length: MAX_HYBRID_DAG_NODES + 1 }, (_, index) => ({
      id: `node-${index}`,
      durationMin: 1,
      dependsOn: [],
    })),
  ), /at most/)
})

test('validates quantum payload shapes and rejects client-controlled freshness or thresholds', () => {
  const input = {
    requestId: 'request-1',
    idempotencyKey: 'key-1',
    caller: { source: 'test' },
    probe: makeHealthyProbe(),
  }
  assert.equal(isQuantumAuthorizeInput(input), true)
  assert.equal(isQuantumAuthorizeInput({ ...input, nowMs: NOW_MS }), false)
  assert.equal(isQuantumAuthorizeInput({ ...input, maxDiscardRateDf: 1 }), false)
  assert.equal(isQuantumAuthorizeInput({ ...input, minFringeVisibility: 0 }), false)
  assert.equal(isQuantumAuthorizeInput({ ...input, probe: { ...input.probe, detector_counts: { ...input.probe.detector_counts, total_heralded_photons: 1 } } }), false)
  assert.equal(parseQuantumAuthorizeInput({ ...input, dagNodes: [{ id: 'a', durationMin: 1, dependsOn: ['missing'] }] }), null)
  assert.equal(parseQuantumAuthorizeInput({ ...input, dagNodes: [
    { id: 'a', durationMin: 1, dependsOn: ['b'] },
    { id: 'b', durationMin: 1, dependsOn: ['a'] },
  ] }), null)
})

test('translates probe_qpu_coherence into canonical POST /api/v1/ci/authorize payload', () => {
  const payload = translateProbeToAuthorizeRequest({
    requestId: 'req_cf_qpu_9041',
    idempotencyKey: 'idem_9041_qpu_us_east_transmon_01',
    caller: {
      source: 'workspace-apps-script-v8',
      dataRegion: 'US',
      scriptId: '1aBcDeFgHiJkLmNoPqRsTuVwXyZ',
    },
    probe: makeHealthyProbe(),
    preferredRegions: ['us-east-1', 'eu-north-1', 'us-west-2'],
  })

  assert.equal(payload.requestId, 'req_cf_qpu_9041')
  assert.equal(payload.caller.source, 'workspace-apps-script-v8')
  assert.equal(payload.runtimeTarget.type, 'hybrid_qpu_dag')
  assert.equal(payload.telemetryContext.counterfactualProbe.d0Pass, 984)
  assert.equal(payload.telemetryContext.counterfactualProbe.dVioZero, 0.0247)
  assert.equal(payload.telemetryContext.cryoReadout.isolationDb, 62.5)
  assert.equal(payload.signalPolicy, 'lowest_defensible')
})
