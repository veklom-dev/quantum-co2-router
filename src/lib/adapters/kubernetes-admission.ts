import { timingSafeEqual } from 'node:crypto'

import { authenticateApiKey } from '@/lib/auth'
import { createEngineTransport } from '@/lib/engine/engine-client'
import { corsHeaders } from '@/lib/http'
import type { EngineTransport } from '@/lib/mcp/tool-executor'

export const KUBERNETES_ADAPTER_ID = 'ecobe.kubernetes.adapter.v1'
export const KUBERNETES_RUNTIME = 'kubernetes'
export const KUBERNETES_CONTROL_POINT = 'ValidatingAdmissionWebhook'

export const DEFAULT_ALLOWED_REGIONS = ['us-east-1', 'eu-west-1'] as const
export const DEFAULT_ESTIMATED_KWH = 1.0
export const DEFAULT_K8S_ENGINE_TIMEOUT_MS = 4_000
export const MIN_K8S_ENGINE_TIMEOUT_MS = 500
export const MAX_K8S_ENGINE_TIMEOUT_MS = 5_000

export type KubernetesAdmissionRequestPayload = {
  uid: string
  kind?: { group?: string; version?: string; kind?: string }
  resource?: { group?: string; version?: string; resource?: string }
  namespace?: string
  name?: string
  operation?: string
  userInfo?: { username?: string; groups?: string[] }
  object?: Record<string, unknown>
  oldObject?: Record<string, unknown>
}

export type KubernetesAdmissionReviewRequest = {
  apiVersion?: string
  kind?: string
  request: KubernetesAdmissionRequestPayload
}

export type KubernetesAdmissionReviewResponse = {
  apiVersion: 'admission.k8s.io/v1'
  kind: 'AdmissionReview'
  response: {
    uid: string
    allowed: boolean
    status?: {
      code: number
      reason?: string
      message: string
    }
    warnings?: string[]
    auditAnnotations?: Record<string, string>
  }
}

export type ParsedWorkloadRoutingConfig = {
  allowedRegions: string[]
  estimatedEnergyKwh: number
  policyProfile?: string
  maxCarbonGPerKwh?: number
  failOpen: boolean
  annotations: Record<string, string>
}

export type KubernetesWebhookAuthResult =
  | {
      ok: true
      mode: 'webhook_token' | 'api_key' | 'unauthenticated_dev_bypass'
      organizationId?: string | null
    }
  | {
      ok: false
      status: 401 | 503
      error: string
    }

export type KubernetesWebhookAuthDeps = {
  env?: Record<string, string | undefined>
  authenticateApiKey?: typeof authenticateApiKey
  apiKeyAuthConfigured?: boolean
}

export type KubernetesAdmissionEvaluationDeps = {
  timeoutMs?: number
  engineTransport?: EngineTransport
  createEngineTransport?: typeof createEngineTransport
  env?: Record<string, string | undefined>
}

export type KubernetesAdmissionEvaluationResult = {
  httpStatus: 200 | 503
  review: KubernetesAdmissionReviewResponse
}

function cleanEnvValue(value: string | undefined): string {
  return (value ?? '')
    .replace(/\\r\\n|\\n|\\r/g, '')
    .replace(/[\r\n]+/g, '')
    .trim()
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function toStringRecord(value: unknown): Record<string, string> {
  if (!isPlainRecord(value)) return {}
  const result: Record<string, string> = {}
  for (const [key, val] of Object.entries(value)) {
    if (typeof val === 'string') {
      result[key] = val
    }
  }
  return result
}

function getNestedRecord(root: unknown, path: readonly string[]): Record<string, unknown> | undefined {
  let cursor: unknown = root
  for (const segment of path) {
    if (!isPlainRecord(cursor)) return undefined
    cursor = cursor[segment]
  }
  return isPlainRecord(cursor) ? cursor : undefined
}

export function constantTimeTokenEqual(expected: string, actual: string): boolean {
  const expectedBuf = Buffer.from(expected, 'utf8')
  const actualBuf = Buffer.from(actual, 'utf8')
  if (expectedBuf.length !== actualBuf.length) {
    return false
  }
  return timingSafeEqual(expectedBuf, actualBuf)
}

export function clampKubernetesTimeoutMs(timeoutMs?: number): number {
  if (timeoutMs === undefined || !Number.isFinite(timeoutMs)) {
    return DEFAULT_K8S_ENGINE_TIMEOUT_MS
  }
  return Math.min(Math.max(Math.trunc(timeoutMs), MIN_K8S_ENGINE_TIMEOUT_MS), MAX_K8S_ENGINE_TIMEOUT_MS)
}

export function parseAdmissionReview(
  input: unknown,
): { ok: true; review: KubernetesAdmissionReviewRequest } | { ok: false; error: string } {
  if (!isPlainRecord(input)) {
    return { ok: false, error: 'AdmissionReview payload must be a JSON object.' }
  }

  if (input.kind !== undefined && input.kind !== 'AdmissionReview') {
    return { ok: false, error: 'AdmissionReview.kind must be "AdmissionReview".' }
  }

  if (
    input.apiVersion !== undefined &&
    (typeof input.apiVersion !== 'string' || !input.apiVersion.startsWith('admission.k8s.io/'))
  ) {
    return { ok: false, error: 'AdmissionReview.apiVersion must use admission.k8s.io/v1.' }
  }

  if (!isPlainRecord(input.request)) {
    return { ok: false, error: 'AdmissionReview.request is required.' }
  }

  const uid = typeof input.request.uid === 'string' ? input.request.uid.trim() : ''
  if (!uid) {
    return { ok: false, error: 'AdmissionReview.request.uid is required.' }
  }

  return {
    ok: true,
    review: {
      apiVersion: typeof input.apiVersion === 'string' ? input.apiVersion : 'admission.k8s.io/v1',
      kind: 'AdmissionReview',
      request: {
        ...(input.request as Omit<KubernetesAdmissionRequestPayload, 'uid'>),
        uid,
      },
    },
  }
}

export function extractWorkloadAnnotations(
  request: KubernetesAdmissionRequestPayload,
): Record<string, string> {
  const obj = request.object
  const topLevel = toStringRecord(getNestedRecord(obj, ['metadata', 'annotations']))
  const podTemplate = toStringRecord(
    getNestedRecord(obj, ['spec', 'template', 'metadata', 'annotations']),
  )
  const cronPodTemplate = toStringRecord(
    getNestedRecord(obj, ['spec', 'jobTemplate', 'spec', 'template', 'metadata', 'annotations']),
  )

  return {
    ...topLevel,
    ...podTemplate,
    ...cronPodTemplate,
  }
}

export function parseWorkloadRoutingConfig(
  annotations: Record<string, string>,
): ParsedWorkloadRoutingConfig {
  const rawRegions = annotations['co2router.com/allowed-regions']
  const parsedRegions = rawRegions
    ? rawRegions
        .split(',')
        .map((region) => region.trim())
        .filter(Boolean)
    : []

  const rawKwh = annotations['co2router.com/estimated-kwh']
  const parsedKwh = rawKwh !== undefined ? Number(rawKwh.trim()) : NaN
  const estimatedEnergyKwh =
    Number.isFinite(parsedKwh) && parsedKwh > 0 ? parsedKwh : DEFAULT_ESTIMATED_KWH

  const rawProfile = annotations['co2router.com/policy-profile']?.trim()
  const policyProfile = rawProfile ? rawProfile : undefined

  const rawMaxCarbon = annotations['co2router.com/max-carbon-g-per-kwh']
  const parsedMaxCarbon =
    rawMaxCarbon !== undefined && rawMaxCarbon.trim() !== '' ? Number(rawMaxCarbon.trim()) : NaN
  const maxCarbonGPerKwh =
    Number.isFinite(parsedMaxCarbon) && parsedMaxCarbon >= 0 ? parsedMaxCarbon : undefined

  const failOpen = annotations['co2router.com/fail-open']?.trim().toLowerCase() === 'true'

  return {
    allowedRegions: parsedRegions.length > 0 ? parsedRegions : [...DEFAULT_ALLOWED_REGIONS],
    estimatedEnergyKwh,
    policyProfile,
    maxCarbonGPerKwh,
    failOpen,
    annotations,
  }
}

function extractBearerToken(request: Request): string | null {
  const authorization = request.headers.get('authorization')
  if (!authorization) return null
  const match = authorization.match(/^Bearer\s+(.+)$/i)
  return match ? match[1].trim() : null
}

export async function authenticateKubernetesWebhook(
  request: Request,
  deps: KubernetesWebhookAuthDeps = {},
): Promise<KubernetesWebhookAuthResult> {
  const envSource = deps.env ?? process.env
  const nodeEnv = cleanEnvValue(envSource.NODE_ENV) || 'development'
  const isProduction = nodeEnv === 'production'
  const webhookToken = cleanEnvValue(envSource.CO2ROUTER_K8S_WEBHOOK_TOKEN)
  const allowUnauth = cleanEnvValue(envSource.CO2ROUTER_K8S_WEBHOOK_ALLOW_UNAUTH) === 'true'
  const databaseUrl = cleanEnvValue(envSource.DATABASE_URL)

  const hasTokenAuth = webhookToken.length > 0
  const hasApiKeyAuth =
    deps.apiKeyAuthConfigured ?? (Boolean(deps.authenticateApiKey) || databaseUrl.length > 0)

  if (!isProduction && allowUnauth) {
    return { ok: true, mode: 'unauthenticated_dev_bypass' }
  }

  if (!hasTokenAuth && !hasApiKeyAuth) {
    return {
      ok: false,
      status: 503,
      error:
        'Kubernetes admission webhook authentication is not configured (set CO2ROUTER_K8S_WEBHOOK_TOKEN or configure API key auth).',
    }
  }

  const bearerToken = extractBearerToken(request)
  if (hasTokenAuth && bearerToken && constantTimeTokenEqual(webhookToken, bearerToken)) {
    return { ok: true, mode: 'webhook_token' }
  }

  const hasApiKeyCandidate =
    Boolean(request.headers.get('x-api-key')) || Boolean(bearerToken && bearerToken.startsWith('ecobe_'))

  if (hasApiKeyAuth && hasApiKeyCandidate) {
    try {
      const apiKeyAuthFn = deps.authenticateApiKey ?? authenticateApiKey
      const apiKey = await apiKeyAuthFn(request)
      if (apiKey) {
        return {
          ok: true,
          mode: 'api_key',
          organizationId: apiKey.organizationId ?? null,
        }
      }
    } catch {
      if (!hasTokenAuth) {
        return {
          ok: false,
          status: 503,
          error: 'API key authentication store is unavailable.',
        }
      }
    }
  }

  return {
    ok: false,
    status: 401,
    error: 'Unauthorized: valid webhook bearer token or API key is required.',
  }
}

async function runWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Engine routing request timed out after ${timeoutMs}ms`))
        }, timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function buildAuditAnnotations(params: {
  decision?: string
  decisionFrameId?: string
  selectedRegion?: string
  proofHash?: string
  degraded?: boolean
}): Record<string, string> {
  const annotations: Record<string, string> = {
    'co2router.com/adapter-id': KUBERNETES_ADAPTER_ID,
  }
  if (params.decision) annotations['co2router.com/decision'] = params.decision
  if (params.decisionFrameId) annotations['co2router.com/decision-frame-id'] = params.decisionFrameId
  if (params.selectedRegion) annotations['co2router.com/selected-region'] = params.selectedRegion
  if (params.proofHash) annotations['co2router.com/proof-hash'] = params.proofHash
  if (params.degraded) annotations['co2router.com/degraded'] = 'true'
  return annotations
}

export async function evaluateKubernetesAdmission(
  review: KubernetesAdmissionReviewRequest,
  deps: KubernetesAdmissionEvaluationDeps = {},
): Promise<KubernetesAdmissionEvaluationResult> {
  const uid = review.request.uid.trim()
  const annotations = extractWorkloadAnnotations(review.request)
  const config = parseWorkloadRoutingConfig(annotations)

  const envSource = deps.env ?? process.env
  const rawTimeout = cleanEnvValue(envSource.CO2ROUTER_K8S_TIMEOUT_MS)
  const configuredTimeout = rawTimeout ? Number(rawTimeout) : undefined
  const timeoutMs = clampKubernetesTimeoutMs(deps.timeoutMs ?? configuredTimeout)

  const metadataRecord = getNestedRecord(review.request.object, ['metadata'])
  const workloadName =
    review.request.name?.trim() ||
    (typeof metadataRecord?.name === 'string' && metadataRecord.name.trim()) ||
    (typeof metadataRecord?.generateName === 'string' && metadataRecord.generateName.trim()) ||
    uid
  const workloadKind =
    review.request.kind?.kind?.trim() ||
    (typeof review.request.object?.kind === 'string' && review.request.object.kind.trim()) ||
    'Workload'
  const namespace =
    review.request.namespace?.trim() ||
    (typeof metadataRecord?.namespace === 'string' && metadataRecord.namespace.trim()) ||
    'default'

  const enginePayload = {
    requestId: uid,
    workloadId: `${namespace}/${workloadKind}/${workloadName}`,
    preferredRegions: config.allowedRegions,
    allowedRegions: config.allowedRegions,
    estimatedEnergyKwh: config.estimatedEnergyKwh,
    ...(config.policyProfile
      ? { policyProfile: config.policyProfile, policy: { profile: config.policyProfile } }
      : {}),
    ...(config.maxCarbonGPerKwh !== undefined
      ? { maxCarbonGPerKwh: config.maxCarbonGPerKwh }
      : {}),
    adapterContext: {
      adapterId: KUBERNETES_ADAPTER_ID,
      runtime: KUBERNETES_RUNTIME,
      controlPoint: KUBERNETES_CONTROL_POINT,
      uid,
      namespace,
      name: workloadName,
      kind: workloadKind,
      operation: review.request.operation ?? 'CREATE',
      failOpen: config.failOpen,
    },
  }

  try {
    const transport =
      deps.engineTransport ??
      (deps.createEngineTransport ?? createEngineTransport)({ timeoutMs })

    const response = await runWithTimeout(
      transport.request({
        method: 'POST',
        path: 'ci/route',
        body: enginePayload,
        requestId: uid,
      }),
      timeoutMs,
    )

    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Engine returned HTTP ${response.status}`)
    }

    if (!isPlainRecord(response.body)) {
      throw new Error('Engine returned a non-object decision response')
    }

    const decision =
      typeof response.body.decision === 'string'
        ? response.body.decision.trim().toLowerCase()
        : ''
    const selectedRegion =
      typeof response.body.selectedRegion === 'string' && response.body.selectedRegion.trim()
        ? response.body.selectedRegion.trim()
        : undefined
    const decisionFrameId =
      typeof response.body.decisionFrameId === 'string' && response.body.decisionFrameId.trim()
        ? response.body.decisionFrameId.trim()
        : undefined
    const proofHash =
      typeof response.body.proofHash === 'string' && response.body.proofHash.trim()
        ? response.body.proofHash.trim()
        : undefined
    const reasonMessage =
      (typeof response.body.recommendation === 'string' && response.body.recommendation.trim()) ||
      (typeof response.body.message === 'string' && response.body.message.trim()) ||
      (typeof response.body.reasonCode === 'string' && response.body.reasonCode.trim()) ||
      undefined

    const auditAnnotations = buildAuditAnnotations({
      decision,
      decisionFrameId,
      selectedRegion,
      proofHash,
    })

    if (decision === 'run_now') {
      return {
        httpStatus: 200,
        review: {
          apiVersion: 'admission.k8s.io/v1',
          kind: 'AdmissionReview',
          response: {
            uid,
            allowed: true,
            auditAnnotations,
          },
        },
      }
    }

    if (decision === 'reroute') {
      const regionTarget = selectedRegion ?? 'alternate clean region'
      const warning = reasonMessage
        ? `CO2 Router rerouted workload preference to ${regionTarget}: ${reasonMessage}`
        : `CO2 Router rerouted workload preference from [${config.allowedRegions.join(', ')}] to ${regionTarget}`
      return {
        httpStatus: 200,
        review: {
          apiVersion: 'admission.k8s.io/v1',
          kind: 'AdmissionReview',
          response: {
            uid,
            allowed: true,
            warnings: [warning],
            auditAnnotations,
          },
        },
      }
    }

    if (decision === 'delay' || decision === 'throttle') {
      return {
        httpStatus: 200,
        review: {
          apiVersion: 'admission.k8s.io/v1',
          kind: 'AdmissionReview',
          response: {
            uid,
            allowed: false,
            status: {
              code: 429,
              reason: 'TooManyRequests',
              message:
                reasonMessage ??
                `Workload admission blocked by CO2 Router (${decision}).`,
            },
            auditAnnotations,
          },
        },
      }
    }

    if (decision === 'deny') {
      return {
        httpStatus: 200,
        review: {
          apiVersion: 'admission.k8s.io/v1',
          kind: 'AdmissionReview',
          response: {
            uid,
            allowed: false,
            status: {
              code: 403,
              reason: 'Forbidden',
              message:
                reasonMessage ??
                'Workload admission denied by CO2 Router carbon/water policy.',
            },
            auditAnnotations,
          },
        },
      }
    }

    throw new Error(`Unsupported engine decision: ${decision || 'missing'}`)
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'CO2 Router engine unavailable'
    const auditAnnotations = buildAuditAnnotations({ degraded: true })

    if (config.failOpen) {
      return {
        httpStatus: 200,
        review: {
          apiVersion: 'admission.k8s.io/v1',
          kind: 'AdmissionReview',
          response: {
            uid,
            allowed: true,
            warnings: [
              `CO2 Router admission check degraded (${detail}); workload admitted due to co2router.com/fail-open=true.`,
            ],
            auditAnnotations,
          },
        },
      }
    }

    return {
      httpStatus: 503,
      review: {
        apiVersion: 'admission.k8s.io/v1',
        kind: 'AdmissionReview',
        response: {
          uid,
          allowed: false,
          status: {
            code: 503,
            reason: 'ServiceUnavailable',
            message: `CO2 Router admission check failed closed: ${detail}`,
          },
          auditAnnotations,
        },
      },
    }
  }
}

export async function handleKubernetesAdmissionRequest(
  request: Request,
  deps: KubernetesWebhookAuthDeps & KubernetesAdmissionEvaluationDeps = {},
): Promise<Response> {
  const auth = await authenticateKubernetesWebhook(request, deps)
  if (!auth.ok) {
    return new Response(JSON.stringify({ error: auth.error }), {
      status: auth.status,
      headers: corsHeaders({ 'content-type': 'application/json; charset=utf-8' }),
    })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return new Response(
      JSON.stringify({ error: 'Malformed JSON in AdmissionReview request body.' }),
      {
        status: 400,
        headers: corsHeaders({ 'content-type': 'application/json; charset=utf-8' }),
      },
    )
  }

  const parsed = parseAdmissionReview(body)
  if (!parsed.ok) {
    return new Response(JSON.stringify({ error: parsed.error }), {
      status: 400,
      headers: corsHeaders({ 'content-type': 'application/json; charset=utf-8' }),
    })
  }

  const evaluation = await evaluateKubernetesAdmission(parsed.review, deps)
  const headers = corsHeaders({
    'content-type': 'application/json; charset=utf-8',
    'x-ecobe-adapter': KUBERNETES_ADAPTER_ID,
  })
  if (evaluation.review.response.auditAnnotations?.['co2router.com/degraded'] === 'true') {
    headers.set('x-ecobe-degraded', 'true')
  }

  return new Response(JSON.stringify(evaluation.review), {
    status: evaluation.httpStatus,
    headers,
  })
}
