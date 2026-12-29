import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'

import {
  GITLAB_CI_ADAPTER_ID,
  GITLAB_CI_RUNTIME,
  buildGitLabDecisionRequest,
  evaluateGitLabGateOutcome,
  validateGitLabTemplateContent,
} from '@/lib/adapters/gitlab-ci'

test('buildGitLabDecisionRequest builds canonical ci/route payload with gitlab_ci adapterContext', () => {
  const payload = buildGitLabDecisionRequest({
    allowedRegions: 'ca-central-1, us-east-1',
    estimatedEnergyKwh: 3.5,
    policyProfile: 'prod-strict',
    ciProjectPath: 'veklom/co2router',
    ciPipelineId: '98765',
    ciJobId: '43210',
    ciRunnerTags: 'linux,gpu',
  })

  assert.equal(payload.requestId, 'gitlab-98765-43210')
  assert.deepEqual(payload.allowedRegions, ['ca-central-1', 'us-east-1'])
  assert.deepEqual(payload.preferredRegions, ['ca-central-1', 'us-east-1'])
  assert.equal(payload.estimatedEnergyKwh, 3.5)
  assert.equal(payload.policyProfile, 'prod-strict')
  assert.equal(payload.adapterContext.adapterId, GITLAB_CI_ADAPTER_ID)
  assert.equal(payload.adapterContext.adapterId, 'ecobe.gitlab-ci.adapter.v1')
  assert.equal(payload.adapterContext.runtime, GITLAB_CI_RUNTIME)
  assert.equal(payload.adapterContext.ciProjectPath, 'veklom/co2router')
  assert.equal(payload.adapterContext.ciPipelineId, '98765')
  assert.equal(payload.adapterContext.ciJobId, '43210')
  assert.deepEqual(payload.adapterContext.ciRunnerTags, ['linux', 'gpu'])
})

test('evaluateGitLabGateOutcome enforces fail-closed gate decisions and exports dotenv report variables', () => {
  const runNow = evaluateGitLabGateOutcome({
    decision: 'run_now',
    selectedRegion: 'ca-central-1',
    proofHash: 'sha256:gl1',
    decisionFrameId: 'frame-gl-1',
  })
  assert.equal(runNow.allowed, true)
  assert.equal(runNow.exitCode, 0)
  assert.equal(runNow.dotenv.CO2ROUTER_DECISION, 'run_now')
  assert.equal(runNow.dotenv.CO2ROUTER_SELECTED_REGION, 'ca-central-1')
  assert.equal(runNow.dotenv.CO2ROUTER_PROOF_HASH, 'sha256:gl1')
  assert.match(runNow.dotenvText, /CO2ROUTER_DECISION=run_now/)

  const reroute = evaluateGitLabGateOutcome({
    decision: 'reroute',
    selectedRegion: 'eu-north-1',
    proofHash: 'sha256:gl2',
  })
  assert.equal(reroute.allowed, true)
  assert.equal(reroute.exitCode, 0)

  for (const blocked of ['delay', 'throttle', 'deny']) {
    const failClosed = evaluateGitLabGateOutcome({
      decision: blocked,
      selectedRegion: 'us-east-1',
      proofHash: 'sha256:blocked',
      failOpen: false,
    })
    assert.equal(failClosed.allowed, false)
    assert.equal(failClosed.exitCode, 1)

    const failOpen = evaluateGitLabGateOutcome({
      decision: blocked,
      selectedRegion: 'us-east-1',
      proofHash: 'sha256:blocked',
      failOpen: true,
    })
    assert.equal(failOpen.allowed, true)
    assert.equal(failOpen.exitCode, 0)
  }

  const outageClosed = evaluateGitLabGateOutcome({
    error: 'HTTP 503',
    failOpen: false,
  })
  assert.equal(outageClosed.allowed, false)
  assert.equal(outageClosed.exitCode, 1)
  assert.equal(outageClosed.degraded, true)

  const outageOpen = evaluateGitLabGateOutcome({
    error: 'HTTP 503',
    failOpen: true,
  })
  assert.equal(outageOpen.allowed, true)
  assert.equal(outageOpen.exitCode, 0)
  assert.equal(outageOpen.degraded, true)
})

test('validateGitLabTemplateContent passes on adapters/gitlab-ci/co2router-gate.gitlab-ci.yml', async () => {
  const templatePath = path.resolve(
    process.cwd(),
    'adapters',
    'gitlab-ci',
    'co2router-gate.gitlab-ci.yml',
  )
  const templateContent = await readFile(templatePath, 'utf8')
  const result = validateGitLabTemplateContent(templateContent)

  assert.equal(result.valid, true, `Expected valid template, got errors: ${result.errors.join('; ')}`)
  assert.deepEqual(result.errors, [])
  assert.doesNotMatch(templateContent, /\|\|\s*echo\s+["']?000["']?/)
  assert.match(templateContent, /\|\|\s*true\)/)
  assert.match(templateContent, /case\s+"\$\{HTTP_CODE\}"\s+in/)
  assert.ok(result.detectedInputs.includes('broker_url'))
  assert.ok(result.detectedInputs.includes('allowed_regions'))
  assert.ok(result.detectedInputs.includes('estimated_kwh'))
  assert.ok(result.detectedInputs.includes('policy_profile'))
  assert.ok(result.detectedInputs.includes('fail_open'))
  assert.ok(result.detectedInputs.includes('stage'))
})

test('validateGitLabTemplateContent rejects tabs, missing sections, embedded secrets, and unsafe curl || echo 000', () => {
  const withUnsafeCurl = `spec:\n  inputs:\n    broker_url:\n      default: "https://ecobe-mvp.vercel.app"\n    allowed_regions:\n      default: "us-east-1"\n    estimated_kwh:\n      default: 1\n    policy_profile:\n      default: "default"\n    fail_open:\n      default: false\n    stage:\n      default: ".pre"\n---\n.co2router_gate:\n  script:\n    - HTTP_CODE=$(curl -sS -w "%{http_code}" https://ecobe-mvp.vercel.app/api/v1/ci/route || echo "000")\n    - echo "ecobe.gitlab-ci.adapter.v1"\n  artifacts:\n    reports:\n      dotenv: co2router.env\n`
  const unsafeCurlResult = validateGitLabTemplateContent(withUnsafeCurl)
  assert.equal(unsafeCurlResult.valid, false)
  assert.ok(unsafeCurlResult.errors.some((err) => err.includes('|| true')))
  const withTabs = `spec:\n\tinputs:\n    broker_url:\n      default: "https://ecobe-mvp.vercel.app"\n---\n.co2router_gate:\n  script:\n    - echo "ecobe.gitlab-ci.adapter.v1 /api/v1/ci/route"\n  artifacts:\n    reports:\n      dotenv: co2router.env\n`
  const tabResult = validateGitLabTemplateContent(withTabs)
  assert.equal(tabResult.valid, false)
  assert.ok(tabResult.errors.some((err) => err.includes('tab character')))

  const withSecret = `spec:\n  inputs:\n    broker_url:\n      default: "https://ecobe-mvp.vercel.app"\n    allowed_regions:\n      default: "us-east-1"\n    estimated_kwh:\n      default: 1\n    policy_profile:\n      default: "default"\n    fail_open:\n      default: false\n    stage:\n      default: ".pre"\n---\n.co2router_gate:\n  script:\n    - curl -H "X-API-Key: ecobe_12345678.secretliteralvalue" https://ecobe-mvp.vercel.app/api/v1/ci/route\n    - echo "ecobe.gitlab-ci.adapter.v1"\n  artifacts:\n    reports:\n      dotenv: co2router.env\n`
  const secretResult = validateGitLabTemplateContent(withSecret)
  assert.equal(secretResult.valid, false)
  assert.ok(secretResult.errors.some((err) => err.includes('embedded secret')))

  const missingArtifacts = `spec:\n  inputs:\n    broker_url:\n      default: "https://ecobe-mvp.vercel.app"\n    allowed_regions:\n      default: "us-east-1"\n    estimated_kwh:\n      default: 1\n    policy_profile:\n      default: "default"\n    fail_open:\n      default: false\n    stage:\n      default: ".pre"\n---\n.co2router_gate:\n  script:\n    - echo "ecobe.gitlab-ci.adapter.v1 /api/v1/ci/route"\n`
  const artifactResult = validateGitLabTemplateContent(missingArtifacts)
  assert.equal(artifactResult.valid, false)
  assert.ok(artifactResult.errors.some((err) => err.includes('dotenv')))
})
