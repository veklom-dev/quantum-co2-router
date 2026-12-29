import { json } from '@/lib/http'
import {
  buildFallbackPublicOverview,
  buildPublicOverviewWithMeta,
} from '@/lib/public-overview'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET() {
  const result = await buildPublicOverviewWithMeta().catch(() => {
    const bucketId = Math.floor(Date.now() / 60_000)
    return {
      overview: buildFallbackPublicOverview(),
      bucketId,
      requestedBucketId: bucketId,
      cacheStatus: 'miss' as const,
      fromLkg: false,
    }
  })

  const snapshot = result.overview
  const isReady = snapshot.status === 'ready'

  return json(snapshot, {
    status: isReady ? 200 : 503,
    headers: {
      'cache-control': isReady
        ? 'public, max-age=0, s-maxage=60, stale-while-revalidate=60'
        : 'no-store',
      'x-ecobe-cache-bucket': String(result.bucketId),
      'x-ecobe-cache-status': result.cacheStatus,
      ...(isReady ? {} : { 'x-ecobe-degraded': 'true' }),
    },
  })
}
