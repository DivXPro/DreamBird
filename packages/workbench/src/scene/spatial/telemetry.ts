export type MemorySource = 'node-process' | 'chromium-performance'

export type MemoryObservation =
  | {
      status: 'available'
      source: MemorySource
      heapUsed: number
      heapTotal: number
      external: number | null
      arrayBuffers: number | null
      rss: number | null
    }
  | {
      status: 'unavailable'
      code: 'CAPABILITY_UNAVAILABLE'
      message: string
    }

export type MemoryTrackerSnapshot =
  | {
      status: 'available'
      source: MemorySource
      samples: number
      baseline: MemoryObservation & {status: 'available'}
      current: MemoryObservation & {status: 'available'}
      peak: MemoryObservation & {status: 'available'}
      delta: {
        heapUsed: number
        heapTotal: number
        external: number | null
        arrayBuffers: number | null
        rss: number | null
      }
    }
  | Extract<MemoryObservation, {status: 'unavailable'}>

type NodeMemory = {
  heapUsed?: number
  heapTotal?: number
  external?: number
  arrayBuffers?: number
  rss?: number
}
type ChromeMemory = {
  usedJSHeapSize?: number
  totalJSHeapSize?: number
}
function finite(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value)
}
export function observeMemory(): MemoryObservation {
  try {
    const node = (
      globalThis as {
        process?: {memoryUsage?: () => NodeMemory}
      }
    ).process
    if (node?.memoryUsage) {
      const usage = node.memoryUsage()
      if (
        finite(usage.heapUsed) &&
        finite(usage.heapTotal) &&
        finite(usage.external) &&
        finite(usage.arrayBuffers) &&
        finite(usage.rss)
      )
        return {
          status: 'available',
          source: 'node-process',
          heapUsed: usage.heapUsed!,
          heapTotal: usage.heapTotal!,
          external: usage.external!,
          arrayBuffers: usage.arrayBuffers!,
          rss: usage.rss!,
        }
    }
    const memory =
      typeof performance !== 'undefined'
        ? (performance as Performance & {memory?: ChromeMemory}).memory
        : undefined
    if (
      memory &&
      finite(memory.usedJSHeapSize) &&
      finite(memory.totalJSHeapSize)
    )
      return {
        status: 'available',
        source: 'chromium-performance',
        heapUsed: memory.usedJSHeapSize!,
        heapTotal: memory.totalJSHeapSize!,
        external: null,
        arrayBuffers: null,
        rss: null,
      }
  } catch {
    // 不可用平台返回结构化能力错误。
  }
  return {
    status: 'unavailable',
    code: 'CAPABILITY_UNAVAILABLE',
    message: '当前运行时不提供进程内存统计',
  }
}
export function createMemoryTracker() {
  let baseline = observeMemory()
  let peak = baseline
  let current = baseline
  let samples = 1
  function reset() {
    baseline = observeMemory()
    peak = baseline
    current = baseline
    samples = 1
    return baseline
  }
  function sample() {
    current = observeMemory()
    if (current.status === 'available') {
      samples++
      if (peak.status !== 'available') {
        peak = current
        baseline = current
      } else {
        const maximum = (a: number | null, b: number | null) =>
          a === null ? b : b === null ? a : Math.max(a, b)
        peak = {
          ...current,
          heapUsed: Math.max(peak.heapUsed, current.heapUsed),
          heapTotal: Math.max(peak.heapTotal, current.heapTotal),
          external: maximum(peak.external, current.external),
          arrayBuffers: maximum(peak.arrayBuffers, current.arrayBuffers),
          rss: maximum(peak.rss, current.rss),
        }
      }
    }
    return current
  }
  function snapshot(): MemoryTrackerSnapshot {
    if (
      baseline.status !== 'available' ||
      current.status !== 'available' ||
      peak.status !== 'available'
    )
      return {
        status: 'unavailable',
        code: 'CAPABILITY_UNAVAILABLE',
        message:
          baseline.status === 'unavailable'
            ? baseline.message
            : current.status === 'unavailable'
              ? current.message
              : '没有可用的内存样本',
      }
    const difference = (a: number | null, b: number | null) =>
      a === null || b === null ? null : a - b
    return {
      status: 'available',
      source: baseline.source,
      samples,
      baseline,
      current,
      peak,
      delta: {
        heapUsed: peak.heapUsed - baseline.heapUsed,
        heapTotal: peak.heapTotal - baseline.heapTotal,
        external: difference(peak.external, baseline.external),
        arrayBuffers: difference(peak.arrayBuffers, baseline.arrayBuffers),
        rss: difference(peak.rss, baseline.rss),
      },
    }
  }
  return {reset, sample, snapshot}
}
