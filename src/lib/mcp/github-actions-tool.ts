import { z } from 'zod'

const slugRe = /^[A-Za-z0-9_.-]+$/

export const githubActionsInputSchema = z
  .object({
    owner: z.string().min(1).max(100).regex(slugRe, 'Invalid GitHub owner'),
    repo: z.string().min(1).max(100).regex(slugRe, 'Invalid GitHub repo'),
    action: z.enum(['list_workflows', 'list_runs', 'get_run_jobs', 'list_artifacts']),
    runId: z.number().int().positive().optional(),
    perPage: z.number().int().min(1).max(50).optional().default(10),
  })
  .strict()
  .superRefine((val, ctx) => {
    if ((val.action === 'get_run_jobs' || val.action === 'list_artifacts') && !val.runId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['runId'],
        message: `runId is required for action "${val.action}"`,
      })
    }
  })

export type GithubActionsInput = z.infer<typeof githubActionsInputSchema>

export const GITHUB_ACTIONS_MCP_TOOL = Object.freeze({
  name: 'github_actions_inspect',
  title: 'Inspect GitHub Actions workflows, runs, jobs, and artifacts',
  description:
    'Read-only GitHub Actions inspector. Lists workflows, recent runs, job steps, or run artifacts for a GitHub repository.',
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  inputSchema: {
    type: 'object',
    properties: {
      owner: { type: 'string', minLength: 1, maxLength: 100 },
      repo: { type: 'string', minLength: 1, maxLength: 100 },
      action: {
        type: 'string',
        enum: ['list_workflows', 'list_runs', 'get_run_jobs', 'list_artifacts'],
      },
      runId: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
    },
    required: ['owner', 'repo', 'action'],
    additionalProperties: false,
  },
})

export type GithubActionsResult = {
  ok: boolean
  status: number
  endpoint: string
  data?: unknown
  error?: string
}

export function buildGithubActionsEndpoint(input: GithubActionsInput): string {
  const base = `https://api.github.com/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/actions`
  switch (input.action) {
    case 'list_workflows':
      return `${base}/workflows?per_page=${input.perPage}`
    case 'list_runs':
      return `${base}/runs?per_page=${input.perPage}`
    case 'get_run_jobs':
      return `${base}/runs/${input.runId}/jobs?per_page=${input.perPage}`
    case 'list_artifacts':
      return `${base}/runs/${input.runId}/artifacts?per_page=${input.perPage}`
  }
}

export async function executeGithubActionsInspect(
  rawInput: unknown,
  opts?: { token?: string; fetchImpl?: typeof fetch },
): Promise<GithubActionsResult> {
  const parsed = githubActionsInputSchema.safeParse(rawInput)
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      endpoint: '',
      error: parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '),
    }
  }

  const endpoint = buildGithubActionsEndpoint(parsed.data)
  const token = opts?.token ?? process.env.GITHUB_TOKEN
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'veklom-co2router-mcp',
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }

  const fetchFn = opts?.fetchImpl ?? fetch
  try {
    const res = await fetchFn(endpoint, { method: 'GET', headers })
    const text = await res.text()
    let body: unknown = text
    try {
      body = text ? JSON.parse(text) : {}
    } catch {
      // keep raw text
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        endpoint,
        error:
          typeof body === 'object' && body !== null && 'message' in body
            ? String((body as { message: unknown }).message)
            : `GitHub API returned HTTP ${res.status}`,
      }
    }

    return { ok: true, status: res.status, endpoint, data: body }
  } catch (err) {
    return {
      ok: false,
      status: 502,
      endpoint,
      error: err instanceof Error ? err.message : 'GitHub API request failed',
    }
  }
}
