import assert from 'node:assert/strict'
import test from 'node:test'

import {
  GITHUB_ACTIONS_MCP_TOOL,
  buildGithubActionsEndpoint,
  executeGithubActionsInspect,
} from '@/lib/mcp/github-actions-tool'

test('github_actions_inspect declares read-only MCP annotations', () => {
  assert.equal(GITHUB_ACTIONS_MCP_TOOL.annotations.readOnlyHint, true)
  assert.equal(GITHUB_ACTIONS_MCP_TOOL.annotations.destructiveHint, false)
  assert.equal(GITHUB_ACTIONS_MCP_TOOL.inputSchema.additionalProperties, false)
})

test('github_actions_inspect rejects invalid owner/repo slugs and missing runId fail-closed', async () => {
  const badSlug = await executeGithubActionsInspect({
    owner: '../evil',
    repo: 'ecobe-mvp',
    action: 'list_runs',
  })
  assert.equal(badSlug.ok, false)
  assert.equal(badSlug.status, 400)

  const missingRun = await executeGithubActionsInspect({
    owner: 'reprewindai-dev',
    repo: 'ecobe-mvp',
    action: 'get_run_jobs',
  })
  assert.equal(missingRun.ok, false)
  assert.equal(missingRun.status, 400)
  assert.match(missingRun.error ?? '', /runId/)
})

test('github_actions_inspect builds exact GitHub REST endpoints and returns parsed payload on 200', async () => {
  const endpoint = buildGithubActionsEndpoint({
    owner: 'reprewindai-dev',
    repo: 'ecobe-engineclaude',
    action: 'list_runs',
    perPage: 5,
  })
  assert.equal(
    endpoint,
    'https://api.github.com/repos/reprewindai-dev/ecobe-engineclaude/actions/runs?per_page=5',
  )

  const mockFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ total_count: 240, workflow_runs: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })

  const res = await executeGithubActionsInspect(
    { owner: 'reprewindai-dev', repo: 'ecobe-engineclaude', action: 'list_runs', perPage: 5 },
    { fetchImpl: mockFetch, token: 'test-token' },
  )
  assert.equal(res.ok, true)
  assert.equal(res.status, 200)
  assert.equal((res.data as { total_count: number }).total_count, 240)
})

test('github_actions_inspect fails closed on 403 rate limit / auth errors without leaking tokens', async () => {
  const mockFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
      status: 403,
      headers: { 'content-type': 'application/json' },
    })

  const res = await executeGithubActionsInspect(
    { owner: 'reprewindai-dev', repo: 'ecobe-mvp', action: 'list_workflows', perPage: 10 },
    { fetchImpl: mockFetch, token: 'super-secret-token' },
  )
  assert.equal(res.ok, false)
  assert.equal(res.status, 403)
  assert.equal(res.error, 'API rate limit exceeded')
  assert.equal(JSON.stringify(res).includes('super-secret-token'), false)
})
