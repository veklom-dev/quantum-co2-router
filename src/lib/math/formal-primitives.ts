/**
 * TypeScript implementations inspired by published mathematical research,
 * supported by reproducible property and adversarial testing; formal verification pending.
 *
 * 1. arXiv:2105.14537 — Stern-Brocot / Farey Float-Free Rational Trees
 * 2. arXiv:2312.17095 — 3-State Constructive Complemented Subsets (A1, A0) + Safety Modulus
 * 3. arXiv:2510.17551 + arXiv:2102.02686 — Hard-Ceiling Frontier Conjugacy & Toric GIT Stability Strata
 * 4. arXiv:2410.09214 + arXiv:2602.10926 — Cauchy Flux Conservation (ΔC ≡ 0) & K-Positivity Barrier Cones
 */

// ─── 1. Stern-Brocot / Farey Float-Free Rational Arithmetic (arXiv:2105.14537) ───

export type ExactRational = {
  readonly num: bigint
  readonly den: bigint
}

function absBigInt(x: bigint): bigint {
  return x < BigInt(0) ? -x : x
}

export function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = absBigInt(a)
  let y = absBigInt(b)
  while (y !== BigInt(0)) {
    const t = x % y
    x = y
    y = t
  }
  return x === BigInt(0) ? BigInt(1) : x
}

export function makeRational(num: bigint, den: bigint): ExactRational {
  if (den === BigInt(0)) throw new Error('Denominator cannot be zero')
  const sign = den < BigInt(0) ? BigInt(-1) : BigInt(1)
  const g = gcdBigInt(num, den)
  return { num: (sign * num) / g, den: absBigInt(den) / g }
}

/** Farey mediant: (a/b) ⊕ (c/d) = (a + c) / (b + d), zero floating-point division */
export function fareyMediant(a: ExactRational, b: ExactRational): ExactRational {
  return makeRational(a.num + b.num, a.den + b.den)
}

export function compareRational(a: ExactRational, b: ExactRational): -1 | 0 | 1 {
  const lhs = a.num * b.den
  const rhs = b.num * a.den
  if (lhs < rhs) return -1
  if (lhs > rhs) return 1
  return 0
}

export function addRational(a: ExactRational, b: ExactRational): ExactRational {
  return makeRational(a.num * b.den + b.num * a.den, a.den * b.den)
}

export function subRational(a: ExactRational, b: ExactRational): ExactRational {
  return makeRational(a.num * b.den - b.num * a.den, a.den * b.den)
}

/** Prefix-free Stern-Brocot path ('L'/'R') for exact rational addressing in (0, +inf) */
export function sternBrocotPath(target: ExactRational, maxDepth = 64): string {
  if (target.num <= BigInt(0)) throw new Error('Stern-Brocot tree requires strictly positive rational')
  let left: ExactRational = { num: BigInt(0), den: BigInt(1) }
  let right: ExactRational = { num: BigInt(1), den: BigInt(0) } // +infinity sentinel
  let path = ''

  for (let i = 0; i < maxDepth; i += 1) {
    const med: ExactRational = { num: left.num + right.num, den: left.den + right.den }
    const cmp = compareRational(target, med)
    if (cmp === 0) return path
    if (cmp < 0) {
      path += 'L'
      right = med
    } else {
      path += 'R'
      left = med
    }
  }
  return path
}

// ─── 2. 3-State Constructive Complemented Subsets (A1, A0) + Safety Modulus (arXiv:2312.17095) ───

export type EpistemicVerdict = 'VERIFIED' | 'DENIED' | 'OUTCOME_UNKNOWN'

export type ConstructiveEpistemicState = {
  readonly verdict: EpistemicVerdict
  readonly allowWitness: boolean
  readonly denyWitness: boolean
  /** Minimum normalized margin to the nearest hard boundary (in basis points, >= 0 when safe) */
  readonly safetyModulusBps: bigint
}

export function evaluateConstructiveEpistemicState(params: {
  allowWitness: boolean
  denyWitness: boolean
  headroomMarginsBps: bigint[]
}): ConstructiveEpistemicState {
  if (params.allowWitness && params.denyWitness) {
    throw new Error('Disjointness violation: A1 (allow) and A0 (deny) witnesses cannot both hold')
  }
  const safetyModulusBps =
    params.headroomMarginsBps.length === 0
      ? BigInt(0)
      : params.headroomMarginsBps.reduce((min, v) => (v < min ? v : min), params.headroomMarginsBps[0])

  if (params.denyWitness || safetyModulusBps < BigInt(0)) {
    return {
      verdict: 'DENIED',
      allowWitness: false,
      denyWitness: true,
      safetyModulusBps,
    }
  }
  if (params.allowWitness) {
    return {
      verdict: 'VERIFIED',
      allowWitness: true,
      denyWitness: false,
      safetyModulusBps,
    }
  }
  return {
    verdict: 'OUTCOME_UNKNOWN',
    allowWitness: false,
    denyWitness: false,
    safetyModulusBps,
  }
}

// ─── 3. Hard-Ceiling Frontier Conjugacy & Toric GIT Stability Strata (arXiv:2510.17551 & 2102.02686) ───

export type FourPillarCandidate = {
  region: string
  carbonGPerKwh: bigint
  waterStressBps: bigint // 0..10000
  latencyMs: bigint
  costMicroUsd: bigint
}

export type HardCeilings = {
  maxCarbonGPerKwh: bigint
  maxWaterStressBps: bigint
  maxLatencyMs: bigint
}

export type FourPillarWeights = {
  carbon: bigint
  water: bigint
  latency: bigint
  cost: bigint
}

export type StabilityStratum = 'STABLE_INTERIOR' | 'CEILING_BOUNDARY' | 'UNSTABLE_VIOLATION'

export type FrontierEvaluation = {
  region: string
  admissible: boolean
  stratum: StabilityStratum
  scalarScore: bigint
  minCeilingHeadroom: bigint
}

/**
 * Enforces hard affine ceilings BEFORE linear scalarization so weight tuning
 * cannot smuggle an inadmissible region past a carbon/water/latency guardrail.
 */
export function evaluateHardCeilingFrontier(
  candidates: FourPillarCandidate[],
  ceilings: HardCeilings,
  weights: FourPillarWeights,
): {
  selected: FrontierEvaluation | null
  evaluated: FrontierEvaluation[]
} {
  const evaluated: FrontierEvaluation[] = candidates.map((c) => {
    const carbonHeadroom = ceilings.maxCarbonGPerKwh - c.carbonGPerKwh
    const waterHeadroom = ceilings.maxWaterStressBps - c.waterStressBps
    const latencyHeadroom = ceilings.maxLatencyMs - c.latencyMs
    const minCeilingHeadroom = [carbonHeadroom, waterHeadroom, latencyHeadroom].reduce((a, b) =>
      a < b ? a : b,
    )

    const admissible = minCeilingHeadroom >= BigInt(0)
    const stratum: StabilityStratum = !admissible
      ? 'UNSTABLE_VIOLATION'
      : minCeilingHeadroom === BigInt(0)
        ? 'CEILING_BOUNDARY'
        : 'STABLE_INTERIOR'

    const scalarScore =
      weights.carbon * c.carbonGPerKwh +
      weights.water * c.waterStressBps +
      weights.latency * c.latencyMs +
      weights.cost * c.costMicroUsd

    return {
      region: c.region,
      admissible,
      stratum,
      scalarScore,
      minCeilingHeadroom,
    }
  })

  const admissibleList = evaluated
    .filter((e) => e.admissible)
    .sort((a, b) => (a.scalarScore < b.scalarScore ? -1 : a.scalarScore > b.scalarScore ? 1 : 0))

  return {
    selected: admissibleList[0] ?? null,
    evaluated,
  }
}

// ─── 4. Cauchy Flux Conservation (arXiv:2410.09214) & K-Positivity Barrier Cones (arXiv:2602.10926) ───

export type FluxLedgerCut = {
  inflowsCents: bigint[]
  outflowsCents: bigint[]
  interiorDeltaCents: bigint
}

/** Proves exact conservation across discontinuous boundary cuts: sum(in) - sum(out) - interiorDelta === 0 */
export function verifyCauchyFluxConservation(cut: FluxLedgerCut): {
  conserved: boolean
  netFluxLeakageCents: bigint
} {
  const totalIn = cut.inflowsCents.reduce((acc, v) => acc + v, BigInt(0))
  const totalOut = cut.outflowsCents.reduce((acc, v) => acc + v, BigInt(0))
  const netFluxLeakageCents = totalIn - totalOut - cut.interiorDeltaCents
  return {
    conserved: netFluxLeakageCents === BigInt(0),
    netFluxLeakageCents,
  }
}

/**
 * K-Positivity Barrier Cone check: certifies every state transition preserves
 * non-negative headroom p(x) >= 0 across all safety dimensions (solvency, energy, spend).
 */
export function verifyKPositivityBarrier(
  currentHeadroom: bigint[],
  deltas: bigint[],
): {
  preserved: boolean
  nextHeadroom: bigint[]
  violatedIndex: number | null
} {
  if (currentHeadroom.length !== deltas.length) {
    throw new Error('Headroom and delta vectors must have equal length')
  }
  const nextHeadroom = currentHeadroom.map((h, i) => h + deltas[i])
  const violatedIndex = nextHeadroom.findIndex((v) => v < BigInt(0))
  return {
    preserved: violatedIndex === -1,
    nextHeadroom,
    violatedIndex: violatedIndex === -1 ? null : violatedIndex,
  }
}
