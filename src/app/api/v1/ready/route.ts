import { getCircuitBreakerSnapshot } from '@/lib/circuit-breaker'
import { getConvergeosHealth } from '@/lib/convergeos'
import { getEngineHealth } from '@/lib/engine'
import { getHealthTimeoutMs } from '@/lib/env'
import { json } from '@/lib/http'
import { prisma } from '@/lib/prisma'
import { getSekedHealth } from '@/lib/seked'

export const dynamic = 'force-dynamic'

async function checkDatabaseWithTimeout(timeoutMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Database probe timeout after ${timeoutMs}ms`)), timeoutMs)
      }),
    ])
    return true
  } catch {
    return false
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function GET() {
  const timeoutMs = getHealthTimeoutMs()

  const [database, engine, seked, convergeos] = await Promise.all([
    checkDatabaseWithTimeout(timeoutMs),
    getEngineHealth(),
    getSekedHealth(),
    getConvergeosHealth(),
  ])

  const isOptionalDependencyReady = (status: string) =>
    status === 'healthy' || status === 'not_configured' || status === 'missing_dependency'

  const ready =
    database &&
    ['healthy', 'ok', 'not_configured'].includes(engine.status) &&
    isOptionalDependencyReady(seked.status) &&
    isOptionalDependencyReady(convergeos.status)

  const circuitState = getCircuitBreakerSnapshot('health-probes').state

  if (!ready) {
    const reasons: string[] = []
    if (!database) reasons.push('database unreachable')
    if (!['healthy', 'ok', 'not_configured'].includes(engine.status)) {
      reasons.push(engine.error ? `engine: ${engine.error}` : `engine: ${engine.status}`)
    }
    if (!isOptionalDependencyReady(seked.status)) {
      reasons.push(`seked: ${seked.status}`)
    }
    if (!isOptionalDependencyReady(convergeos.status)) {
      reasons.push(`convergeos: ${convergeos.status}`)
    }

    return json(
      {
        status: 'degraded',
        error: reasons.join('; ') || 'Dependencies not ready',
        circuitState,
        degraded: true,
        checks: {
          database,
          engine,
          seked,
          convergeos,
        },
      },
      {
        status: 503,
        headers: {
          'x-ecobe-broker': 'ecobe-mvp',
          'x-ecobe-degraded': 'true',
          'x-ecobe-circuit-state': circuitState,
        },
      },
    )
  }

  return json(
    {
      status: 'ready',
      checks: {
        database,
        engine,
        seked,
        convergeos,
      },
    },
    {
      status: 200,
      headers: {
        'x-ecobe-broker': 'ecobe-mvp',
        'x-ecobe-circuit-state': circuitState,
      },
    },
  )
}
