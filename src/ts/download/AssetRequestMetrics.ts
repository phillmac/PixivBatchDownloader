/** 只记录主文件请求的计数。没有作品信息、响应头或持久化写入。 */
function counts() {
  return {
    starts: 0,
    retries: 0,
    okHeaders: 0,
    missing: 0,
    repeatMissing: 0,
    okAfterMissing: 0,
    limited: 0,
    unavailable: 0,
    other: 0,
    noResponse: 0,
    headerMs: 0,
    gapCount: 0,
    gapMs: 0,
    gapsBelow5s: 0,
  }
}

/** 按请求开始时间分组，最多保留最近 1440 个分钟桶。 */
class AssetRequestMetrics {
  /** 固定长度的页面内环形缓冲区。 */
  private buckets: { minute: number; values: ReturnType<typeof counts> }[] = []
  /** 上一次开始的单调时间，用于检测实际间隔。 */
  private previous?: number

  /** 从调用 fetch 到收到响应头，响应成功不代表文件已经保存。 */
  public async fetch(
    url: string,
    signal: AbortSignal,
    retry: boolean,
    afterMissing: boolean
  ) {
    const minute = Math.floor(Date.now() / 60000)
    const slot = minute % 1440
    if (this.buckets[slot]?.minute !== minute) {
      this.buckets[slot] = { minute, values: counts() }
    }
    const c = this.buckets[slot].values
    const start = performance.now()
    c.starts++
    if (retry) c.retries++
    if (this.previous !== undefined) {
      const gap = start - this.previous
      c.gapCount++
      c.gapMs += Math.round(gap)
      if (gap < 5000) c.gapsBelow5s++
    }
    this.previous = start
    try {
      const response = await fetch(url, { signal })
      c.headerMs += Math.round(performance.now() - start)
      if (response.ok) {
        c.okHeaders++
        if (afterMissing) c.okAfterMissing++
      } else if (response.status === 404) {
        c.missing++
        if (afterMissing) c.repeatMissing++
      } else if (response.status === 429) c.limited++
      else if (response.status === 503) c.unavailable++
      else c.other++
      return response
    } catch (error) {
      c.noResponse++
      throw error
    }
  }

  /** 包含当前未结束的分钟；不将窗口计数外推为速率。 */
  public snapshot() {
    const now = Math.floor(Date.now() / 60000)
    const windows: Record<string, ReturnType<typeof counts>> = {}
    for (const minutes of [1, 15, 60, 1440]) {
      const sum = counts()
      for (const bucket of this.buckets) {
        if (!bucket || bucket.minute > now || now - bucket.minute >= minutes)
          continue
        for (const key of Object.keys(sum) as (keyof typeof sum)[])
          sum[key] += bucket.values[key]
      }
      windows[minutes + 'm'] = sum
    }
    return windows
  }
}

/** 单个文档共享的主文件请求计数。 */
export const assetRequestMetrics = new AssetRequestMetrics()
