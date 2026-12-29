export const GITLAB_CI_ADAPTER_ID = 'ecobe.gitlab-ci.adapter.v1'
export const GITLAB_CI_RUNTIME = 'gitlab_ci'

export const DEFAULT_GITLAB_ALLOWED_REGIONS = ['us-east-1', 'eu-west-1'] as const
export const DEFAULT_GITLAB_ESTIMATED_KWH = 1.0

export const REQUIRED_GITLAB_TEMPLATE_INPUTS = [
  'broker_url',
  'allowed_regions',
  'estimated_kwh',
  'policy_profile',
  'fail_open',
  'stage',
] as const

export type GitLabDecisionRequestInput = {
  allowedRegions: string[] | string
  estimatedEnergyKwh?: number
  policyProfile?: string
  ciProjectPath?: string
  ciPipelineId?: string
  ciJobId?: string
  ciRunnerTags?: string[] | string
  requestId?: string
}

export type GitLabDecisionRequestPayload = {
  requestId: string
  preferredRegions: string[]
  allowedRegions: string[]
  estimatedEnergyKwh: number
  policyProfile?: string
  policy?: { profile: string }
  adapterContext: {
    adapterId: typeof GITLAB_CI_ADAPTER_ID
    runtime: typeof GITLAB_CI_RUNTIME
    ciProjectPath?: string
    ciPipelineId?: string
    ciJobId?: string
    ciRunnerTags: string[]
  }
}

export type GitLabGateOutcomeInput = {
  decision?: string | null
  selectedRegion?: string | null
  proofHash?: string | null
  decisionFrameId?: string | null
  reasonCode?: string | null
  recommendation?: string | null
  failOpen?: boolean
  error?: string | null
}

export type GitLabGateOutcome = {
  allowed: boolean
  exitCode: 0 | 1
  degraded: boolean
  decision: string
  reason: string
  dotenv: {
    CO2ROUTER_DECISION: string
    CO2ROUTER_SELECTED_REGION: string
    CO2ROUTER_PROOF_HASH: string
    CO2ROUTER_DECISION_FRAME_ID: string
  }
  dotenvText: string
}

export type GitLabTemplateValidationResult = {
  valid: boolean
  errors: string[]
  warnings: string[]
  detectedInputs: string[]
}

function normalizeStringList(value: string[] | string | undefined): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => item.trim()).filter(Boolean)
  }
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  }
  return []
}

function sanitizeDotenvValue(value: string | null | undefined): string {
  return (value ?? '').replace(/[\r\n]+/g, ' ').trim()
}

export function buildGitLabDecisionRequest(
  input: GitLabDecisionRequestInput,
): GitLabDecisionRequestPayload {
  const regions = normalizeStringList(input.allowedRegions)
  const allowedRegions = regions.length > 0 ? regions : [...DEFAULT_GITLAB_ALLOWED_REGIONS]
  const estimatedEnergyKwh =
    typeof input.estimatedEnergyKwh === 'number' &&
    Number.isFinite(input.estimatedEnergyKwh) &&
    input.estimatedEnergyKwh > 0
      ? input.estimatedEnergyKwh
      : DEFAULT_GITLAB_ESTIMATED_KWH

  const policyProfile = input.policyProfile?.trim() || undefined
  const ciProjectPath = input.ciProjectPath?.trim() || undefined
  const ciPipelineId = input.ciPipelineId?.trim() || undefined
  const ciJobId = input.ciJobId?.trim() || undefined
  const ciRunnerTags = normalizeStringList(input.ciRunnerTags)

  const requestId =
    input.requestId?.trim() ||
    (ciPipelineId && ciJobId ? `gitlab-${ciPipelineId}-${ciJobId}` : 'gitlab-ci-gate')

  return {
    requestId,
    preferredRegions: allowedRegions,
    allowedRegions,
    estimatedEnergyKwh,
    ...(policyProfile ? { policyProfile, policy: { profile: policyProfile } } : {}),
    adapterContext: {
      adapterId: GITLAB_CI_ADAPTER_ID,
      runtime: GITLAB_CI_RUNTIME,
      ...(ciProjectPath ? { ciProjectPath } : {}),
      ...(ciPipelineId ? { ciPipelineId } : {}),
      ...(ciJobId ? { ciJobId } : {}),
      ciRunnerTags,
    },
  }
}

export function evaluateGitLabGateOutcome(input: GitLabGateOutcomeInput): GitLabGateOutcome {
  const failOpen = Boolean(input.failOpen)
  const normalizedDecision = (input.decision ?? '').trim().toLowerCase()
  const selectedRegion = sanitizeDotenvValue(input.selectedRegion)
  const proofHash = sanitizeDotenvValue(input.proofHash)
  const decisionFrameId = sanitizeDotenvValue(input.decisionFrameId)

  let allowed = false
  let degraded = false
  let decisionLabel = normalizedDecision || 'unavailable'
  let reason = ''

  if (input.error) {
    degraded = true
    decisionLabel = normalizedDecision || 'unavailable'
    allowed = failOpen
    reason = failOpen
      ? `Engine check failed (${input.error}); gate bypassed via fail_open=true`
      : `Engine check failed (${input.error}); gate failed closed`
  } else if (normalizedDecision === 'run_now' || normalizedDecision === 'reroute') {
    allowed = true
    reason =
      input.recommendation?.trim() ||
      input.reasonCode?.trim() ||
      `Gate passed with decision ${normalizedDecision}`
  } else if (
    normalizedDecision === 'delay' ||
    normalizedDecision === 'throttle' ||
    normalizedDecision === 'deny'
  ) {
    allowed = failOpen
    reason = failOpen
      ? `Engine returned ${normalizedDecision}; gate bypassed via fail_open=true`
      : input.recommendation?.trim() ||
        input.reasonCode?.trim() ||
        `Gate blocked by engine decision ${normalizedDecision}`
  } else {
    degraded = true
    decisionLabel = 'unavailable'
    allowed = failOpen
    reason = failOpen
      ? 'Unsupported or missing engine decision; gate bypassed via fail_open=true'
      : 'Unsupported or missing engine decision; gate failed closed'
  }

  const dotenv = {
    CO2ROUTER_DECISION: sanitizeDotenvValue(decisionLabel),
    CO2ROUTER_SELECTED_REGION: selectedRegion,
    CO2ROUTER_PROOF_HASH: proofHash,
    CO2ROUTER_DECISION_FRAME_ID: decisionFrameId,
  }

  const dotenvText = `${Object.entries(dotenv)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n')}\n`

  return {
    allowed,
    exitCode: allowed ? 0 : 1,
    degraded,
    decision: decisionLabel,
    reason,
    dotenv,
    dotenvText,
  }
}

const EMBEDDED_SECRET_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'ECOBE API key literal', regex: /\becobe_[a-zA-Z0-9]{6,}(?:\.[a-zA-Z0-9]{6,})?\b/ },
  { label: 'Service account key literal', regex: /\bsvc_[a-zA-Z0-9]{6,}(?:\.[a-zA-Z0-9]{6,})?\b/ },
  { label: 'GitLab personal access token literal', regex: /\bglpat-[a-zA-Z0-9_-]{8,}\b/ },
  { label: 'GitHub token literal', regex: /\bgh[pousr]_[a-zA-Z0-9]{10,}\b/ },
  { label: 'Stripe secret key literal', regex: /\bsk_(?:live|test)_[a-zA-Z0-9]{8,}\b/ },
  {
    label: 'Hardcoded X-API-Key header value',
    regex: /X-API-Key\s*:\s*["']?(?!\$)[a-zA-Z0-9._-]{8,}/i,
  },
  {
    label: 'Hardcoded Bearer token header value',
    regex: /Authorization\s*:\s*["']?Bearer\s+(?!\$)[a-zA-Z0-9._-]{8,}/i,
  },
]

export function validateGitLabTemplateContent(yamlText: string): GitLabTemplateValidationResult {
  const errors: string[] = []
  const warnings: string[] = []
  const detectedInputs: string[] = []

  if (typeof yamlText !== 'string' || yamlText.trim().length === 0) {
    return {
      valid: false,
      errors: ['Template content is empty.'],
      warnings,
      detectedInputs,
    }
  }

  const lines = yamlText.split(/\r?\n/)

  let specLineIdx = -1
  let inputsLineIdx = -1
  let inputsIndent = -1
  let docSeparatorIdx = -1
  let jobLineIdx = -1
  let artifactsLineIdx = -1
  let artifactsIndent = -1
  let reportsLineIdx = -1
  let reportsIndent = -1
  let dotenvFound = false

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const lineNumber = i + 1

    if (line.includes('\t')) {
      errors.push(`Line ${lineNumber}: tab character detected; YAML requires spaces.`)
    }

    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      continue
    }

    for (const pattern of EMBEDDED_SECRET_PATTERNS) {
      if (pattern.regex.test(line)) {
        errors.push(`Line ${lineNumber}: potential embedded secret detected (${pattern.label}).`)
      }
    }

    const indent = line.length - line.trimStart().length

    if (trimmed === '---' && specLineIdx !== -1 && docSeparatorIdx === -1) {
      docSeparatorIdx = i
      continue
    }

    if (indent === 0 && /^spec\s*:/.test(trimmed) && specLineIdx === -1) {
      specLineIdx = i
      continue
    }

    if (specLineIdx !== -1 && docSeparatorIdx === -1) {
      if (/^inputs\s*:/.test(trimmed) && inputsLineIdx === -1) {
        inputsLineIdx = i
        inputsIndent = indent
        continue
      }

      if (inputsLineIdx !== -1 && indent > inputsIndent) {
        const inputKeyMatch = trimmed.match(/^([a-zA-Z0-9_-]+)\s*:/)
        if (inputKeyMatch && indent === inputsIndent + 2) {
          detectedInputs.push(inputKeyMatch[1])
        }
      }
    }

    if (indent === 0 && /^\.co2router_gate\s*:/.test(trimmed)) {
      jobLineIdx = i
      continue
    }

    if (jobLineIdx !== -1) {
      if (indent === 0 && !/^\.co2router_gate\s*:/.test(trimmed) && !trimmed.startsWith('---')) {
        // Moved into another top-level section after .co2router_gate
        artifactsIndent = -1
        reportsIndent = -1
      } else {
        if (/^artifacts\s*:/.test(trimmed) && indent > 0) {
          artifactsLineIdx = i
          artifactsIndent = indent
          continue
        }
        if (
          artifactsLineIdx !== -1 &&
          artifactsIndent !== -1 &&
          indent > artifactsIndent &&
          /^reports\s*:/.test(trimmed)
        ) {
          reportsLineIdx = i
          reportsIndent = indent
          continue
        }
        if (
          reportsLineIdx !== -1 &&
          reportsIndent !== -1 &&
          indent > reportsIndent &&
          /^dotenv\s*:/.test(trimmed)
        ) {
          dotenvFound = true
        }
      }
    }
  }

  if (specLineIdx === -1) {
    errors.push('Missing top-level "spec:" header for GitLab CI/CD inputs.')
  }
  if (inputsLineIdx === -1) {
    errors.push('Missing "inputs:" section under "spec:".')
  }
  if (specLineIdx !== -1 && docSeparatorIdx === -1) {
    errors.push('Missing "---" document separator between spec:inputs header and job template.')
  }

  for (const requiredInput of REQUIRED_GITLAB_TEMPLATE_INPUTS) {
    if (!detectedInputs.includes(requiredInput)) {
      errors.push(`Missing required spec:inputs key "${requiredInput}".`)
    }
  }

  if (jobLineIdx === -1) {
    errors.push('Missing ".co2router_gate:" hidden job template.')
  }
  if (artifactsLineIdx === -1 || reportsLineIdx === -1 || !dotenvFound) {
    errors.push('Missing "artifacts: reports: dotenv:" declaration on ".co2router_gate".')
  }

  if (!yamlText.includes(GITLAB_CI_ADAPTER_ID)) {
    errors.push(`Template must include adapterId "${GITLAB_CI_ADAPTER_ID}".`)
  }
  if (!yamlText.includes('/api/v1/ci/route')) {
    errors.push('Template must invoke POST "/api/v1/ci/route".')
  }
  if (/curl[\s\S]*?-w\s+["']?%\{http_code\}["']?[\s\S]*?\|\|\s*echo\s+["']?000["']?/.test(yamlText)) {
    errors.push(
      'Template must use "|| true" with HTTP_CODE normalization instead of "|| echo \\"000\\"" after curl -w "%{http_code}".',
    )
  }
  if (!yamlText.includes('CO2ROUTER_API_KEY')) {
    warnings.push('Template should reference $CO2ROUTER_API_KEY via GitLab CI/CD variables.')
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    detectedInputs,
  }
}
