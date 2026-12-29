import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'

import { POST as admissionPost } from '@/app/api/v1/adapters/kubernetes/admission/route'
import {
  DEFAULT_K8S_ENGINE_TIMEOUT_MS,
  KUBERNETES_ADAPTER_ID,
  KUBERNETES_CONTROL_POINT,
  KUBERNETES_RUNTIME,
  MAX_K8S_ENGINE_TIMEOUT_MS,
  authenticateKubernetesWebhook,
  clampKubernetesTimeoutMs,
  constantTimeTokenEqual,
  evaluateKubernetesAdmission,
  extractWorkloadAnnotations,
  handleKubernetesAdmissionRequest,
  parseAdmissionReview,
  parseWorkloadRoutingConfig,
  type KubernetesAdmissionReviewRequest,
} from '@/lib/adapters/kubernetes-admission'
import type { EngineTransport } from '@/lib/mcp/tool-executor'

function makeReview(
  overrides: Partial<KubernetesAdmissionReviewRequest['request']> = {},
): KubernetesAdmissionReviewRequest {
  return {
    apiVersion: 'admission.k8s.io/v1',
    kind: 'AdmissionReview',
    request: {
      uid: 'uid-1234',
      kind: { group: '', version: 'v1', kind: 'Pod' },
      namespace: 'ml-workloads',
      name: 'batch-trainer',
      operation: 'CREATE',
      object: {
        apiVersion: 'v1',
        kind: 'Pod',
        metadata: {
          name: 'batch-trainer',
          namespace: 'ml-workloads',
          annotations: {
            'co2router.com/allowed-regions': 'ca-central-1, us-east-1',
            'co2router.com/estimated-kwh': '12.5',
            'co2router.com/policy-profile': 'prod-clean',
            'co2router.com/max-carbon-g-per-kwh': '220',
          },
        },
      },
      ...overrides,
    },
  }
}

function makeRequest(
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request('https://ecobe-mvp.test/api/v1/adapters/kubernetes/admission', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

function mockTransport(
  impl: EngineTransport['request'],
): { transport: EngineTransport; calls: Parameters<EngineTransport['request']>[0][] } {
  const calls: Parameters<EngineTransport['request']>[0][] = []
  return {
    calls,
    transport: {
      async request(input) {
        calls.push(input)
        return impl(input)
      },
    },
  }
}

test('constantTimeTokenEqual checks lengths before timingSafeEqual', () => {
  assert.equal(constantTimeTokenEqual('secret-token-123', 'secret-token-123'), true)
  assert.equal(constantTimeTokenEqual('secret-token-123', 'secret-token-124'), false)
  assert.equal(constantTimeTokenEqual('short', 'much-longer-token'), false)
  assert.equal(constantTimeTokenEqual('', 'non-empty'), false)
})

test('production auth fails closed with 503 when neither token nor API-key auth is configured', async () => {
  const prodRes = await authenticateKubernetesWebhook(makeRequest(makeReview()), {
    env: {
      NODE_ENV: 'production',
      CO2ROUTER_K8S_WEBHOOK_TOKEN: '',
      CO2ROUTER_K8S_WEBHOOK_ALLOW_UNAUTH: 'true',
      DATABASE_URL: '',
    },
    apiKeyAuthConfigured: false,
  })

  assert.equal(prodRes.ok, false)
  if (!prodRes.ok) {
    assert.equal(prodRes.status, 503)
  }

  const routeRes = await handleKubernetesAdmissionRequest(makeRequest(makeReview()), {
    env: {
      NODE_ENV: 'production',
      CO2ROUTER_K8S_WEBHOOK_TOKEN: '',
      CO2ROUTER_K8S_WEBHOOK_ALLOW_UNAUTH: 'true',
      DATABASE_URL: '',
    },
    apiKeyAuthConfigured: false,
  })
  assert.equal(routeRes.status, 503)
})

test('auth enforces 401 on missing/wrong bearer token, accepts matching token and API key fallback, and allows explicit non-prod bypass', async () => {
  const authEnv = {
    NODE_ENV: 'production',
    CO2ROUTER_K8S_WEBHOOK_TOKEN: 'k8s-secret-token',
    DATABASE_URL: '',
  }

  const missing = await authenticateKubernetesWebhook(makeRequest(makeReview()), {
    env: authEnv,
    apiKeyAuthConfigured: false,
  })
  assert.equal(missing.ok, false)
  if (!missing.ok) assert.equal(missing.status, 401)

  const wrong = await authenticateKubernetesWebhook(
    makeRequest(makeReview(), { authorization: 'Bearer wrong' }),
    { env: authEnv, apiKeyAuthConfigured: false },
  )
  assert.equal(wrong.ok, false)
  if (!wrong.ok) assert.equal(wrong.status, 401)

  const valid = await authenticateKubernetesWebhook(
    makeRequest(makeReview(), { authorization: 'Bearer k8s-secret-token' }),
    { env: authEnv, apiKeyAuthConfigured: false },
  )
  assert.deepEqual(valid, { ok: true, mode: 'webhook_token' })

  const apiKeyFallback = await authenticateKubernetesWebhook(
    makeRequest(makeReview(), { 'x-api-key': 'ecobe_1234.secret' }),
    {
      env: { NODE_ENV: 'production', CO2ROUTER_K8S_WEBHOOK_TOKEN: '' },
      apiKeyAuthConfigured: true,
      authenticateApiKey: async () => ({ id: 'k1', organizationId: 'org-1' }) as never,
    },
  )
  assert.deepEqual(apiKeyFallback, { ok: true, mode: 'api_key', organizationId: 'org-1' })

  const devBypass = await authenticateKubernetesWebhook(makeRequest(makeReview()), {
    env: {
      NODE_ENV: 'development',
      CO2ROUTER_K8S_WEBHOOK_ALLOW_UNAUTH: 'true',
      CO2ROUTER_K8S_WEBHOOK_TOKEN: '',
    },
    apiKeyAuthConfigured: false,
  })
  assert.deepEqual(devBypass, { ok: true, mode: 'unauthenticated_dev_bypass' })
})

test('returns 400 on malformed JSON or missing request.uid', async () => {
  const deps = {
    env: { NODE_ENV: 'production', CO2ROUTER_K8S_WEBHOOK_TOKEN: 'tok' },
    apiKeyAuthConfigured: false,
  }
  const authHeader = { authorization: 'Bearer tok' }

  const malformed = await handleKubernetesAdmissionRequest(
    makeRequest('{bad json', authHeader),
    deps,
  )
  assert.equal(malformed.status, 400)

  const missingUid = await handleKubernetesAdmissionRequest(
    makeRequest({ apiVersion: 'admission.k8s.io/v1', kind: 'AdmissionReview', request: { uid: '' } }, authHeader),
    deps,
  )
  assert.equal(missingUid.status, 400)

  assert.equal(parseAdmissionReview({ kind: 'Pod', request: { uid: 'u1' } }).ok, false)
})

test('extracts annotations from Pod, Deployment/Job template, and CronJob jobTemplate', () => {
  const deploymentAnnotations = extractWorkloadAnnotations({
    uid: 'dep-1',
    object: {
      kind: 'Deployment',
      metadata: {
        annotations: {
          'co2router.com/policy-profile': 'org-default',
        },
      },
      spec: {
        template: {
          metadata: {
            annotations: {
              'co2router.com/allowed-regions': 'eu-north-1,ca-central-1',
              'co2router.com/estimated-kwh': '4.5',
            },
          },
        },
      },
    },
  })

  const depConfig = parseWorkloadRoutingConfig(deploymentAnnotations)
  assert.deepEqual(depConfig.allowedRegions, ['eu-north-1', 'ca-central-1'])
  assert.equal(depConfig.estimatedEnergyKwh, 4.5)
  assert.equal(depConfig.policyProfile, 'org-default')
  assert.equal(depConfig.failOpen, false)

  const cronJobAnnotations = extractWorkloadAnnotations({
    uid: 'cron-1',
    object: {
      kind: 'CronJob',
      spec: {
        jobTemplate: {
          spec: {
            template: {
              metadata: {
                annotations: {
                  'co2router.com/allowed-regions': 'us-west-2',
                  'co2router.com/fail-open': 'true',
                },
              },
            },
          },
        },
      },
    },
  })

  const cronConfig = parseWorkloadRoutingConfig(cronJobAnnotations)
  assert.deepEqual(cronConfig.allowedRegions, ['us-west-2'])
  assert.equal(cronConfig.estimatedEnergyKwh, 1.0)
  assert.equal(cronConfig.failOpen, true)

  const defaults = parseWorkloadRoutingConfig({})
  assert.deepEqual(defaults.allowedRegions, ['us-east-1', 'eu-west-1'])
  assert.equal(defaults.estimatedEnergyKwh, 1.0)
  assert.equal(defaults.failOpen, false)
})

test('maps engine run_now, reroute, delay, throttle, and deny decisions into AdmissionReview responses', async () => {
  const { transport: runNowTransport, calls } = mockTransport(async () => ({
    status: 200,
    body: {
      decision: 'run_now',
      decisionFrameId: 'frame-run-1',
      selectedRegion: 'ca-central-1',
      proofHash: 'sha256:run1',
    },
  }))

  const runNowRes = await evaluateKubernetesAdmission(makeReview(), {
    engineTransport: runNowTransport,
  })
  assert.equal(runNowRes.httpStatus, 200)
  assert.equal(runNowRes.review.response.allowed, true)
  assert.equal(runNowRes.review.response.uid, 'uid-1234')
  assert.equal(runNowRes.review.response.auditAnnotations?.['co2router.com/decision-frame-id'], 'frame-run-1')
  assert.equal(runNowRes.review.response.auditAnnotations?.['co2router.com/selected-region'], 'ca-central-1')
  assert.equal(runNowRes.review.response.auditAnnotations?.['co2router.com/proof-hash'], 'sha256:run1')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, 'ci/route')
  assert.equal((calls[0].body as { adapterContext: { adapterId: string; runtime: string; controlPoint: string } }).adapterContext.adapterId, KUBERNETES_ADAPTER_ID)
  assert.equal((calls[0].body as { adapterContext: { runtime: string } }).adapterContext.runtime, KUBERNETES_RUNTIME)
  assert.equal((calls[0].body as { adapterContext: { controlPoint: string } }).adapterContext.controlPoint, KUBERNETES_CONTROL_POINT)

  const rerouteRes = await evaluateKubernetesAdmission(makeReview(), {
    engineTransport: mockTransport(async () => ({
      status: 200,
      body: {
        decision: 'reroute',
        decisionFrameId: 'frame-reroute-1',
        selectedRegion: 'ca-central-1',
        proofHash: 'sha256:reroute1',
        recommendation: 'Shifted to hydro-backed grid',
      },
    })).transport,
  })
  assert.equal(rerouteRes.httpStatus, 200)
  assert.equal(rerouteRes.review.response.allowed, true)
  assert.ok((rerouteRes.review.response.warnings?.length ?? 0) > 0)
  assert.match(rerouteRes.review.response.warnings![0], /ca-central-1/)

  const delayRes = await evaluateKubernetesAdmission(makeReview(), {
    engineTransport: mockTransport(async () => ({
      status: 200,
      body: { decision: 'delay', decisionFrameId: 'frame-delay-1', reasonCode: 'HIGH_CARBON' },
    })).transport,
  })
  assert.equal(delayRes.httpStatus, 200)
  assert.equal(delayRes.review.response.allowed, false)
  assert.equal(delayRes.review.response.status?.code, 429)

  const throttleRes = await evaluateKubernetesAdmission(makeReview(), {
    engineTransport: mockTransport(async () => ({
      status: 200,
      body: { decision: 'throttle', decisionFrameId: 'frame-thr-1' },
    })).transport,
  })
  assert.equal(throttleRes.httpStatus, 200)
  assert.equal(throttleRes.review.response.allowed, false)
  assert.equal(throttleRes.review.response.status?.code, 429)

  const denyRes = await evaluateKubernetesAdmission(makeReview(), {
    engineTransport: mockTransport(async () => ({
      status: 200,
      body: { decision: 'deny', decisionFrameId: 'frame-deny-1', recommendation: 'Water scarcity cap exceeded' },
    })).transport,
  })
  assert.equal(denyRes.httpStatus, 200)
  assert.equal(denyRes.review.response.allowed, false)
  assert.equal(denyRes.review.response.status?.code, 403)
})

test('catches createEngineTransport init/env throws and engine timeouts fail-closed 503 unless fail-open is true', async () => {
  assert.equal(clampKubernetesTimeoutMs(undefined), DEFAULT_K8S_ENGINE_TIMEOUT_MS)
  assert.equal(clampKubernetesTimeoutMs(20_000), MAX_K8S_ENGINE_TIMEOUT_MS)

  let observedTimeout = 0
  const throwingFactory = (opts: { timeoutMs?: number } = {}) => {
    observedTimeout = opts.timeoutMs ?? 0
    throw new Error('ECOBE_ENGINE_URL is required for portable MCP execution')
  }

  const closedRes = await evaluateKubernetesAdmission(makeReview(), {
    createEngineTransport: throwingFactory as never,
  })
  assert.equal(observedTimeout, DEFAULT_K8S_ENGINE_TIMEOUT_MS)
  assert.equal(closedRes.httpStatus, 503)
  assert.equal(closedRes.review.response.allowed, false)
  assert.equal(closedRes.review.response.status?.code, 503)
  assert.equal(closedRes.review.response.auditAnnotations?.['co2router.com/degraded'], 'true')

  const failOpenReview = makeReview({
    object: {
      metadata: {
        annotations: {
          'co2router.com/fail-open': 'true',
        },
      },
    },
  })

  const openRes = await evaluateKubernetesAdmission(failOpenReview, {
    createEngineTransport: throwingFactory as never,
  })
  assert.equal(openRes.httpStatus, 200)
  assert.equal(openRes.review.response.allowed, true)
  assert.equal(openRes.review.response.auditAnnotations?.['co2router.com/degraded'], 'true')
  assert.ok((openRes.review.response.warnings?.length ?? 0) > 0)

  const slowTimeoutRes = await evaluateKubernetesAdmission(makeReview(), {
    timeoutMs: 500,
    engineTransport: {
      async request() {
        await new Promise((resolve) => setTimeout(resolve, 1_200))
        return { status: 200, body: { decision: 'run_now' } }
      },
    },
  })
  assert.equal(slowTimeoutRes.httpStatus, 503)
  assert.equal(slowTimeoutRes.review.response.allowed, false)
  assert.equal(slowTimeoutRes.review.response.status?.code, 503)
})

test('Next.js POST route handler fails closed in production when auth is unconfigured', async () => {
  const prevEnv = {
    NODE_ENV: process.env.NODE_ENV,
    CO2ROUTER_K8S_WEBHOOK_TOKEN: process.env.CO2ROUTER_K8S_WEBHOOK_TOKEN,
    DATABASE_URL: process.env.DATABASE_URL,
  }

  try {
    ;(process.env as Record<string, string | undefined>).NODE_ENV = 'production'
    delete process.env.CO2ROUTER_K8S_WEBHOOK_TOKEN
    delete process.env.DATABASE_URL

    const response = await admissionPost(makeRequest(makeReview()))
    assert.equal(response.status, 503)
  } finally {
    for (const [key, val] of Object.entries(prevEnv)) {
      if (val === undefined) {
        delete (process.env as Record<string, string | undefined>)[key]
      } else {
        ;(process.env as Record<string, string | undefined>)[key] = val
      }
    }
  }
})

test('validating-webhook.yaml manifest declares required Kubernetes contract fields', async () => {
  const manifestPath = path.resolve(
    process.cwd(),
    'adapters',
    'kubernetes',
    'validating-webhook.yaml',
  )
  const yaml = await readFile(manifestPath, 'utf8')
  assert.match(yaml, /kind:\s*ValidatingWebhookConfiguration/)
  assert.match(yaml, /apiVersion:\s*admissionregistration\.k8s\.io\/v1/)
  assert.match(yaml, /failurePolicy:\s*Fail/)
  assert.match(yaml, /timeoutSeconds:\s*10/)
  assert.match(yaml, /sideEffects:\s*None/)
  assert.match(yaml, /- v1/)
  assert.match(yaml, /kube-system/)
  assert.match(yaml, /kube-public/)
  assert.match(yaml, /- pods/)
  assert.match(yaml, /- jobs/)
  assert.match(yaml, /- cronjobs/)
  assert.match(yaml, /- CREATE/)
})
