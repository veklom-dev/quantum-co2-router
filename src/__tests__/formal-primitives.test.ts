import assert from 'node:assert/strict'
import test from 'node:test'

import {
  addRational,
  compareRational,
  evaluateConstructiveEpistemicState,
  evaluateHardCeilingFrontier,
  fareyMediant,
  makeRational,
  sternBrocotPath,
  subRational,
  verifyCauchyFluxConservation,
  verifyKPositivityBarrier,
} from '../lib/math/formal-primitives'

const B = (n: number | string) => BigInt(n)

// ─── MATH-01: Hard-Ceiling Pareto Optimization & Stability Regions ───

test('MATH-01: conflicting carbon/water/latency/cost, empty feasible region, weight changes, boundary equality', () => {
  const ceilings = { maxCarbonGPerKwh: B(300), maxWaterStressBps: B(7000), maxLatencyMs: B(50) }
  const candidates = [
    { region: 'us-southwest-1', carbonGPerKwh: B(50), waterStressBps: B(8500), latencyMs: B(12), costMicroUsd: B(10) },
    { region: 'us-east-1', carbonGPerKwh: B(210), waterStressBps: B(7000), latencyMs: B(18), costMicroUsd: B(30) },
    { region: 'ca-central-1', carbonGPerKwh: B(25), waterStressBps: B(1200), latencyMs: B(22), costMicroUsd: B(35) },
  ]

  // Even under extreme cost-only weights, inadmissible region us-southwest-1 is NEVER selected
  const extremeCost = evaluateHardCeilingFrontier(candidates, ceilings, {
    carbon: B(0),
    water: B(0),
    latency: B(0),
    cost: B(1000000),
  })
  assert.notEqual(extremeCost.selected?.region, 'us-southwest-1')
  assert.equal(extremeCost.selected?.region, 'us-east-1')
  assert.equal(extremeCost.selected?.stratum, 'CEILING_BOUNDARY')

  // Empty feasible region returns selected = null (must map to DENY)
  const empty = evaluateHardCeilingFrontier(
    [{ region: 'dry-hot-1', carbonGPerKwh: B(500), waterStressBps: B(9000), latencyMs: B(80), costMicroUsd: B(1) }],
    ceilings,
    { carbon: B(1), water: B(1), latency: B(1), cost: B(1) },
  )
  assert.equal(empty.selected, null)
  assert.equal(empty.evaluated[0].admissible, false)
})

// ─── MATH-02: Stern-Brocot Rational Arithmetic & Numerical Determinism ───

test('MATH-02: large BigInts, negatives, zero denominator rejection, equivalent rationals, canonical serialization', () => {
  // Classic IEEE-754 trap: 1/10 + 2/10 === 3/10 exactly
  assert.equal(compareRational(addRational(makeRational(B(1), B(10)), makeRational(B(2), B(10))), makeRational(B(3), B(10))), 0)

  // Very large numerators/denominators beyond Number.MAX_SAFE_INTEGER
  const bigA = makeRational(B('9007199254740993000001'), B('10000000000000000000000'))
  const bigB = makeRational(B('9007199254740993000002'), B('10000000000000000000000'))
  assert.equal(compareRational(bigA, bigB), -1)

  // Equivalent representations canonicalize identically
  const r1 = makeRational(B(-6), B(8))
  const r2 = makeRational(B(3), B(-4))
  assert.deepEqual(r1, r2)
  assert.equal(`${r1.num}/${r1.den}`, '-3/4')

  // Subtraction to exact zero
  assert.deepEqual(subRational(r1, r2), { num: B(0), den: B(1) })

  // Zero denominator throws
  assert.throws(() => makeRational(B(1), B(0)), /Denominator cannot be zero/)

  // Farey mediant & Stern-Brocot path determinism
  const med = fareyMediant(makeRational(B(1), B(2)), makeRational(B(1), B(1)))
  assert.deepEqual(med, { num: B(2), den: B(3) })
  assert.equal(sternBrocotPath(med), 'LR')
})

// ─── MATH-03: Constructive Three-State Authorization ───

test('MATH-03: valid allow, valid deny, missing evidence (UNKNOWN), contradictory witnesses, negative headroom', () => {
  const allow = evaluateConstructiveEpistemicState({
    allowWitness: true,
    denyWitness: false,
    headroomMarginsBps: [B(1500), B(420), B(900)],
  })
  assert.equal(allow.verdict, 'VERIFIED')
  assert.equal(allow.safetyModulusBps, B(420))

  const deny = evaluateConstructiveEpistemicState({
    allowWitness: false,
    denyWitness: true,
    headroomMarginsBps: [B(500)],
  })
  assert.equal(deny.verdict, 'DENIED')

  // Missing evidence -> OUTCOME_UNKNOWN (never silently VERIFIED)
  const missing = evaluateConstructiveEpistemicState({
    allowWitness: false,
    denyWitness: false,
    headroomMarginsBps: [B(500)],
  })
  assert.equal(missing.verdict, 'OUTCOME_UNKNOWN')

  // Negative headroom overrides allowWitness -> DENIED
  const negativeHeadroom = evaluateConstructiveEpistemicState({
    allowWitness: true,
    denyWitness: false,
    headroomMarginsBps: [B(200), B(-1)],
  })
  assert.equal(negativeHeadroom.verdict, 'DENIED')

  // Contradictory witnesses throw (never silently authorized)
  assert.throws(
    () =>
      evaluateConstructiveEpistemicState({
        allowWitness: true,
        denyWitness: true,
        headroomMarginsBps: [B(100)],
      }),
    /Disjointness violation/,
  )
})

// ─── MATH-04: Conservation & K-Positivity Barrier Cones ───

test('MATH-04: exact conservation, leakage detection, rollback symmetry, overflow/underflow safety', () => {
  const exact = verifyCauchyFluxConservation({
    inflowsCents: [B('1000000000000000000'), B('2500')],
    outflowsCents: [B('750000000000000000'), B('250000000000000000')],
    interiorDeltaCents: B('2500'),
  })
  assert.equal(exact.conserved, true)
  assert.equal(exact.netFluxLeakageCents, B(0))

  // 1-cent leakage fails conservation
  const leaky = verifyCauchyFluxConservation({
    inflowsCents: [B(10000)],
    outflowsCents: [B(9999)],
    interiorDeltaCents: B(0),
  })
  assert.equal(leaky.conserved, false)
  assert.equal(leaky.netFluxLeakageCents, B(1))

  // Interrupted commit / rollback symmetry: +delta followed by -delta restores exact headroom
  const step1 = verifyKPositivityBarrier([B(500), B(1000)], [B(-200), B(-300)])
  assert.equal(step1.preserved, true)
  const rollback = verifyKPositivityBarrier(step1.nextHeadroom, [B(200), B(300)])
  assert.equal(rollback.preserved, true)
  assert.deepEqual(rollback.nextHeadroom, [B(500), B(1000)])

  // Underflow breach rejected
  const breach = verifyKPositivityBarrier([B(500), B(100)], [B(-100), B(-101)])
  assert.equal(breach.preserved, false)
  assert.equal(breach.violatedIndex, 1)
})
