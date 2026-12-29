export type CacheStatus = 'hit' | 'miss' | 'stale'

export type MinuteCacheResult<T> = {
  value: T
  bucketId: number
  requestedBucketId: number
  cacheStatus: CacheStatus
  fromLkg: boolean
}

export type MinuteBucketCacheOptions = {
  bucketMs?: number
  maxEntries?: number
  now?: () => number
}

export type MinuteCacheLoadOptions<T> = {
  forceRefresh?: boolean
  shouldCache?: (value: T) => boolean
  shouldPromoteLkg?: (value: T) => boolean
  preferLkgOnUncached?: boolean
}

type CacheEntry<T> = {
  namespace: string
  bucketId: number
  value: T
  storedAt: number
}

export class MinuteBucketCache<T = unknown> {
  readonly bucketMs: number
  readonly maxEntries: number
  private readonly now: () => number
  private readonly entries = new Map<string, CacheEntry<T>>()
  private readonly lkg = new Map<string, CacheEntry<T>>()
  private readonly inFlight = new Map<string, Promise<T>>()

  constructor(options: MinuteBucketCacheOptions = {}) {
    this.bucketMs = Math.max(100, options.bucketMs ?? 60_000)
    this.maxEntries = Math.max(1, options.maxEntries ?? 128)
    this.now = options.now ?? (() => Date.now())
  }

  getBucketId(nowMs = this.now()): number {
    return Math.floor(nowMs / this.bucketMs)
  }

  private buildKey(namespace: string, bucketId: number): string {
    return `${namespace}:${bucketId}`
  }

  private setBounded(key: string, entry: CacheEntry<T>) {
    if (this.entries.has(key)) {
      this.entries.delete(key)
    }
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value
      if (oldestKey === undefined) break
      this.entries.delete(oldestKey)
    }
    this.entries.set(key, entry)
  }

  getLkg(namespace: string): CacheEntry<T> | undefined {
    return this.lkg.get(namespace)
  }

  size(): number {
    return this.entries.size
  }

  clear(namespace?: string) {
    if (!namespace) {
      this.entries.clear()
      this.lkg.clear()
      this.inFlight.clear()
      return
    }

    const prefix = `${namespace}:`
    for (const key of Array.from(this.entries.keys())) {
      if (key.startsWith(prefix)) this.entries.delete(key)
    }
    for (const key of Array.from(this.inFlight.keys())) {
      if (key.startsWith(prefix)) this.inFlight.delete(key)
    }
    this.lkg.delete(namespace)
  }

  async getOrLoad(
    namespace: string,
    loader: () => Promise<T>,
    options: MinuteCacheLoadOptions<T> = {},
  ): Promise<MinuteCacheResult<T>> {
    const requestedBucketId = this.getBucketId()
    const key = this.buildKey(namespace, requestedBucketId)
    const forceRefresh = options.forceRefresh ?? false

    if (!forceRefresh) {
      const existing = this.entries.get(key)
      if (existing) {
        return {
          value: existing.value,
          bucketId: existing.bucketId,
          requestedBucketId,
          cacheStatus: 'hit',
          fromLkg: false,
        }
      }
    }

    let pending = !forceRefresh ? this.inFlight.get(key) : undefined
    if (!pending) {
      pending = Promise.resolve()
        .then(loader)
        .finally(() => {
          if (this.inFlight.get(key) === pending) {
            this.inFlight.delete(key)
          }
        })
      this.inFlight.set(key, pending)
    }

    try {
      const value = await pending
      const canCache = options.shouldCache ? options.shouldCache(value) : true
      const canPromoteLkg = options.shouldPromoteLkg ? options.shouldPromoteLkg(value) : canCache
      const storedAt = this.now()

      if (canPromoteLkg) {
        this.lkg.set(namespace, {
          namespace,
          bucketId: requestedBucketId,
          value,
          storedAt,
        })
      }

      if (canCache) {
        this.setBounded(key, {
          namespace,
          bucketId: requestedBucketId,
          value,
          storedAt,
        })
        return {
          value,
          bucketId: requestedBucketId,
          requestedBucketId,
          cacheStatus: 'miss',
          fromLkg: false,
        }
      }

      if (options.preferLkgOnUncached ?? true) {
        const lkgEntry = this.lkg.get(namespace)
        if (lkgEntry) {
          return {
            value: lkgEntry.value,
            bucketId: lkgEntry.bucketId,
            requestedBucketId,
            cacheStatus: 'stale',
            fromLkg: true,
          }
        }
      }

      return {
        value,
        bucketId: requestedBucketId,
        requestedBucketId,
        cacheStatus: 'miss',
        fromLkg: false,
      }
    } catch (error) {
      const lkgEntry = this.lkg.get(namespace)
      if (lkgEntry) {
        return {
          value: lkgEntry.value,
          bucketId: lkgEntry.bucketId,
          requestedBucketId,
          cacheStatus: 'stale',
          fromLkg: true,
        }
      }
      throw error
    }
  }
}
