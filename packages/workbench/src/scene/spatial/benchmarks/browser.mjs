import {build} from 'esbuild'
import {chromium} from 'playwright'
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {execFile} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {join, resolve, basename} from 'node:path'
const base = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(base, '../../../../../..')
const assets = join(root, 'packages/workbench/assets')
const files = new Map()
for (const [route, entry] of [
  ['/app.js', 'app.mjs'],
  ['/worker.js', '../../staticMeshPicking.worker.ts'],
]) {
  const result = await build({
    entryPoints: [resolve(base, entry)],
    tsconfig: join(root, 'packages/workbench/tsconfig.scene.json'),
    write: false,
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2020',
    sourcemap: 'inline',
  })
  files.set(route, result.outputFiles[0].contents)
}
const server = createServer(async (req, res) => {
  try {
    const route = decodeURIComponent(
      new URL(req.url, 'http://localhost').pathname,
    )
    if (route === '/') {
      res.setHeader('Content-Type', 'text/html')
      res.end(
        '<!doctype html><title>DB-01</title><script type=module src=/app.js></script>',
      )
      return
    }
    res.setHeader(
      'Content-Type',
      route.endsWith('.js')
        ? 'text/javascript'
        : route.endsWith('.wasm')
          ? 'application/wasm'
          : 'application/octet-stream',
    )
    if (files.has(route)) {
      res.end(files.get(route))
      return
    }
    if (!/^\/(models|animations|draco)\/[^/]+\.(glb|wasm|js)$/.test(route)) {
      res.writeHead(404)
      res.end()
      return
    }
    const dir = route.startsWith('/draco/')
      ? join(root, 'examples/playground/public/draco')
      : join(assets, route.split('/')[1])
    res.end(await readFile(join(dir, basename(route))))
  } catch {
    res.writeHead(500)
    res.end()
  }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const hardware = process.env.DB01_GPU === 'hardware'
async function readProcessRssKiB(pids) {
  const rss = new Map()
  if (!pids.length) return rss
  if (process.platform === 'linux') {
    await Promise.all(
      pids.map(async (pid) => {
        try {
          const text = await readFile(`/proc/${pid}/status`, 'utf8')
          const match = /^VmRSS:\s+(\d+)\s+kB$/m.exec(text)
          const value = match ? Number(match[1]) : NaN
          if (Number.isFinite(value)) rss.set(pid, value)
        } catch {
          // 进程可能在采样间隔内退出。
        }
      }),
    )
    return rss
  }
  return await new Promise((resolveRss) => {
    execFile(
      'ps',
      ['-o', 'pid=,rss=', '-p', pids.join(',')],
      (error, stdout) => {
        if (!error || stdout)
          for (const line of stdout.trim().split('\n')) {
            const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(line)
            if (match) {
              const value = Number(match[2])
              if (Number.isFinite(value)) rss.set(Number(match[1]), value)
            }
          }
        resolveRss(rss)
      },
    )
  })
}
const driverFields = [
  ['Alloc system memory', 'allocSystemMemoryBytes'],
  ['In use system memory', 'inUseSystemMemoryBytes'],
  ['In use system memory (driver)', 'inUseSystemMemoryDriverBytes'],
  ['TiledSceneBytes', 'tiledSceneBytes'],
  ['Allocated PB Size', 'allocatedParameterBufferBytes'],
]
const driverFieldNames = new Map(driverFields)
function parseAcceleratorMemory(output) {
  const devices = []
  let current
  for (const line of output.split('\n')) {
    const header = /^\+-o\s+(.+?)\s+<class ([^,>]+)/.exec(line)
    if (header) {
      current = {
        node: header[1],
        ioClass: header[2],
        model: null,
        values: {},
      }
      devices.push(current)
      continue
    }
    if (!current) continue
    const model = /"model"\s*=\s*"([^"]+)"/.exec(line)
    if (model) current.model = model[1]
    const statistics = /^\s*"PerformanceStatistics"\s*=\s*\{([^}]*)\}/.exec(
      line,
    )
    if (!statistics) continue
    for (const entry of statistics[1].matchAll(
      /"([^"]+)"\s*=\s*(-?\d+(?:\.\d+)?)/g,
    )) {
      const key = driverFieldNames.get(entry[1])
      if (key) current.values[key] = Number(entry[2])
    }
  }
  return devices.filter((device) => Object.keys(device.values).length > 0)
}
function readAcceleratorMemory() {
  if (process.platform !== 'darwin')
    return Promise.resolve({
      status: 'unavailable',
      code: 'CAPABILITY_UNAVAILABLE',
      reason: 'platform-unsupported',
    })
  return new Promise((resolve) => {
    execFile(
      'ioreg',
      ['-r', '-d', '1', '-c', 'IOAccelerator', '-w', '0'],
      {timeout: 5000, maxBuffer: 16 * 1024 * 1024},
      (error, stdout) => {
        if (error) {
          resolve({
            status: 'unavailable',
            code: 'CAPABILITY_UNAVAILABLE',
            reason: 'ioreg-failed',
            message: error.message,
          })
          return
        }
        const devices = parseAcceleratorMemory(stdout)
        if (!devices.length) {
          resolve({
            status: 'unavailable',
            code: 'CAPABILITY_UNAVAILABLE',
            reason: 'performance-statistics-missing',
          })
          return
        }
        resolve({status: 'available', devices})
      },
    )
  })
}
function driverSampleView(sample, label) {
  if (sample.status !== 'available')
    return {
      ...sample,
      method: 'macos-ioreg-IOAccelerator-PerformanceStatistics',
    }
  const totals = {}
  for (const [, key] of driverFields) {
    const values = sample.devices
      .map((device) => device.values[key])
      .filter((value) => Number.isFinite(value))
    if (values.length)
      totals[key] = values.reduce((sum, value) => sum + value, 0)
  }
  return {
    status: 'available',
    method: 'macos-ioreg-IOAccelerator-PerformanceStatistics',
    scope: 'system-wide-gpu-driver-statistics',
    platform: process.platform,
    label,
    devices: sample.devices.map((device, index) => ({
      index,
      node: device.node,
      model: device.model,
      ioClass: device.ioClass,
      metrics: device.values,
    })),
    totals,
  }
}
let browser, driverSampler, sampler, heapSampler
try {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    headless: true,
    args: hardware
      ? [
          '--enable-gpu',
          '--disable-software-rasterizer',
          '--use-angle=metal',
          '--enable-precise-memory-info',
        ]
      : [
          '--enable-unsafe-swiftshader',
          '--use-angle=swiftshader',
          '--enable-precise-memory-info',
        ],
  })
  const page = await browser.newPage()
  page.on('pageerror', (e) => console.error(e))
  page.on('console', (msg) => console.error(msg.text()))
  await page.goto('http://127.0.0.1:' + server.address().port)
  const driverProbe = process.env.DB01_DRIVER_PROBE === '1'
  const driverSamplingMs = 250
  const driverTotals = new Map()
  const driverDeviceTotals = new Map()
  let driverSamples = 0
  let driverLastDevices = []
  let driverLastUnavailable = null
  let driverPending = null
  function updateDriverAggregate(map, key, value, meta) {
    let entry = map.get(key)
    if (!entry) {
      entry = {
        ...meta,
        startBytes: value,
        peakBytes: value,
        endBytes: value,
        samples: 0,
      }
      map.set(key, entry)
    }
    entry.peakBytes = Math.max(entry.peakBytes, value)
    entry.endBytes = value
    entry.samples++
  }
  function recordDriverSample(sample) {
    if (sample.status !== 'available') {
      driverLastUnavailable = sample
      return
    }
    driverSamples++
    driverLastDevices = sample.devices
    for (const [, field] of driverFields) {
      let total = 0
      let seen = false
      for (let index = 0; index < sample.devices.length; index++) {
        const device = sample.devices[index]
        const value = device.values[field]
        if (!Number.isFinite(value)) continue
        seen = true
        total += value
        let deviceEntry = driverDeviceTotals.get(index)
        if (!deviceEntry) {
          deviceEntry = {
            index,
            node: device.node,
            model: device.model,
            ioClass: device.ioClass,
            metrics: new Map(),
          }
          driverDeviceTotals.set(index, deviceEntry)
        }
        deviceEntry.model = device.model
        deviceEntry.ioClass = device.ioClass
        updateDriverAggregate(deviceEntry.metrics, field, value, {})
      }
      if (seen) updateDriverAggregate(driverTotals, field, total, {})
    }
  }
  function sampleDriverMemory() {
    if (driverPending) return driverPending
    driverPending = readAcceleratorMemory()
      .then((sample) => {
        recordDriverSample(sample)
        return sample
      })
      .finally(() => {
        driverPending = null
      })
    return driverPending
  }
  function summarizeDriverMemory() {
    if (!driverSamples) {
      return {
        status: 'unavailable',
        code: 'CAPABILITY_UNAVAILABLE',
        method: 'macos-ioreg-IOAccelerator-PerformanceStatistics',
        platform: process.platform,
        scope: 'system-wide-gpu-driver-statistics',
        message:
          driverLastUnavailable?.message ??
          driverLastUnavailable?.reason ??
          '未采集到 IOAccelerator 驱动统计',
      }
    }
    const metrics = (map) =>
      Object.fromEntries(
        [...map].map(([key, entry]) => [
          key,
          {
            startBytes: entry.startBytes,
            peakBytes: entry.peakBytes,
            endBytes: entry.endBytes,
            deltaBytes: entry.peakBytes - entry.startBytes,
            currentDeltaBytes: entry.endBytes - entry.startBytes,
            samples: entry.samples,
          },
        ]),
      )
    return {
      status: 'available',
      method: 'macos-ioreg-IOAccelerator-PerformanceStatistics',
      platform: process.platform,
      scope: 'system-wide-gpu-driver-statistics',
      intervalMs: driverSamplingMs,
      samples: driverSamples,
      samplingMode: driverProbe
        ? 'periodic-plus-probe-phase-snapshots'
        : 'periodic',
      note: 'macOS 系统级 GPU 驱动统计包含其他进程与分配器缓存，不能作为单个 WebGL 上下文的精确显存占用',
      metrics: metrics(driverTotals),
      devices: [...driverDeviceTotals.values()].map((device) => ({
        index: device.index,
        model: device.model,
        ioClass: device.ioClass,
        metrics: metrics(device.metrics),
      })),
    }
  }
  if (driverProbe)
    await page.exposeFunction('__db01DriverSample', async (label) => {
      const sample = await sampleDriverMemory()
      return driverSampleView(sample, label)
    })
  await sampleDriverMemory()
  driverSampler = setInterval(() => void sampleDriverMemory(), driverSamplingMs)
  const browserSession = await browser.newBrowserCDPSession()
  const pageSession = await page.context().newCDPSession(page)
  await pageSession.send('Performance.enable')
  await pageSession.send('HeapProfiler.enable').catch(() => {})
  const beforeMetrics = await pageSession.send('Performance.getMetrics')
  const beforeHeap = await pageSession
    .send('Runtime.getHeapUsage')
    .catch(() => null)
  const heapSamplingMs = 25
  const heapStats = new Map()
  function recordHeap(usage) {
    if (!usage) return
    for (const name of [
      'usedSize',
      'totalSize',
      'embedderHeapUsedSize',
      'backingStorageSize',
    ]) {
      const value = usage[name]
      if (!Number.isFinite(value)) continue
      const entry = heapStats.get(name) ?? {
        start: null,
        peak: null,
        end: null,
        samples: 0,
      }
      if (entry.start === null) entry.start = value
      entry.peak = entry.peak === null ? value : Math.max(entry.peak, value)
      entry.end = value
      entry.samples++
      heapStats.set(name, entry)
    }
  }
  recordHeap(beforeHeap)
  let heapPending = null
  const sampleHeap = () => {
    if (heapPending) return heapPending
    heapPending = pageSession
      .send('Runtime.getHeapUsage')
      .then((usage) => {
        recordHeap(usage)
        heapPending = null
      })
      .catch(() => {
        heapPending = null
      })
    return heapPending
  }
  const processInfo = await browserSession.send('SystemInfo.getProcessInfo')
  const tracked = new Map()
  for (const item of processInfo.processInfo) {
    const type = String(item.type).toUpperCase()
    if (!['GPU', 'RENDERER', 'BROWSER'].includes(type)) continue
    tracked.set(item.id, {
      pid: item.id,
      type,
      startKiB: null,
      peakKiB: null,
      endKiB: null,
      samples: 0,
    })
  }
  const intervalMs = 10
  const aggregates = new Map()
  function accumulate(key, value) {
    const entry = aggregates.get(key) ?? {
      startKiB: null,
      peakKiB: null,
      endKiB: null,
      samples: 0,
    }
    if (entry.startKiB === null) entry.startKiB = value
    entry.peakKiB =
      entry.peakKiB === null ? value : Math.max(entry.peakKiB, value)
    entry.endKiB = value
    entry.samples++
    aggregates.set(key, entry)
  }
  function record(rssByPid) {
    const sums = new Map()
    for (const entry of tracked.values()) {
      const value = rssByPid.get(entry.pid)
      if (value === undefined) continue
      if (entry.startKiB === null) entry.startKiB = value
      entry.peakKiB =
        entry.peakKiB === null ? value : Math.max(entry.peakKiB, value)
      entry.endKiB = value
      entry.samples++
      sums.set(entry.type, (sums.get(entry.type) ?? 0) + value)
    }
    for (const [type, sum] of sums) accumulate(`TYPE:${type}`, sum)
    const expectedTypes = new Set([...tracked.values()].map((e) => e.type))
    if (sums.size === expectedTypes.size)
      accumulate(
        'TOTAL',
        [...sums.values()].reduce((total, value) => total + value, 0),
      )
  }
  let pending = null
  const sampleProcesses = () => {
    if (!tracked.size || pending) return pending
    pending = readProcessRssKiB([...tracked.keys()]).then((rss) => {
      record(rss)
      pending = null
    })
    return pending
  }
  await sampleProcesses()
  sampler = setInterval(() => void sampleProcesses(), intervalMs)
  heapSampler = setInterval(() => void sampleHeap(), heapSamplingMs)
  const data = await page.evaluate(
    ({driverProbe}) => window.runDB01({driverProbe}),
    {driverProbe},
  )
  clearInterval(driverSampler)
  if (driverPending) await driverPending
  await sampleDriverMemory()
  clearInterval(sampler)
  clearInterval(heapSampler)
  if (pending) await pending
  await sampleProcesses()
  if (heapPending) await heapPending
  const afterMetrics = await pageSession.send('Performance.getMetrics')
  const afterHeap = await pageSession
    .send('Runtime.getHeapUsage')
    .catch(() => null)
  recordHeap(afterHeap)
  await pageSession.send('HeapProfiler.collectGarbage').catch(() => {})
  const afterGcMetrics = await pageSession.send('Performance.getMetrics')
  const afterGcHeap = await pageSession
    .send('Runtime.getHeapUsage')
    .catch(() => null)
  const pick = (metrics, names) =>
    Object.fromEntries(
      metrics.metrics
        .filter((metric) => names.includes(metric.name))
        .map((metric) => [metric.name, metric.value]),
    )
  const summarize = (key) => {
    const entry = aggregates.get(key)
    if (!entry) return null
    return {
      status: 'available',
      method: 'os-resident-set',
      samples: entry.samples,
      startKiB: entry.startKiB,
      peakKiB: entry.peakKiB,
      endKiB: entry.endKiB,
      deltaKiB:
        entry.startKiB === null || entry.peakKiB === null
          ? null
          : entry.peakKiB - entry.startKiB,
    }
  }
  const processList = (type) =>
    [...tracked.values()]
      .filter((entry) => entry.type === type)
      .map((entry) => ({
        pid: entry.pid,
        samples: entry.samples,
        startKiB: entry.startKiB,
        peakKiB: entry.peakKiB,
        endKiB: entry.endKiB,
        deltaKiB:
          entry.startKiB === null || entry.peakKiB === null
            ? null
            : entry.peakKiB - entry.startKiB,
      }))
  const unavailableProcess = (label) => ({
    status: 'unavailable',
    code: 'CAPABILITY_UNAVAILABLE',
    message: `CDP 未返回 ${label} 进程`,
  })
  const gpu = summarize('TYPE:GPU')
  const renderer = summarize('TYPE:RENDERER')
  const browserProcess = summarize('TYPE:BROWSER')
  const total = summarize('TOTAL')
  const metricNames = [
    'JSHeapUsedSize',
    'JSHeapTotalSize',
    'Nodes',
    'Documents',
    'LayoutCount',
  ]
  if (
    hardware &&
    (!/Apple M|AMD Radeon|Intel.*Graphics|NVIDIA/i.test(data.gpu) ||
      /swiftshader|llvmpipe|software/i.test(data.gpu))
  )
    throw new Error('未识别到硬件 GPU ' + data.gpu)
  console.log(
    JSON.stringify(
      {
        version: browser.version(),
        ...data,
        resourceSampling: {
          intervalMs,
          granularity:
            '10 ms process RSS sampling; short allocations between samples are covered by kernel maxRSS where reported',
          gpuProcess: gpu
            ? {
                ...gpu,
                processes: processList('GPU'),
              }
            : unavailableProcess('GPU'),
          rendererProcess: renderer
            ? {
                ...renderer,
                processes: processList('RENDERER'),
              }
            : unavailableProcess('renderer'),
          browserProcess: browserProcess
            ? {
                ...browserProcess,
                processes: processList('BROWSER'),
              }
            : unavailableProcess('browser'),
          totalTrackedRss: total
            ? {...total, trackedProcesses: tracked.size}
            : unavailableProcess('浏览器'),
          vram: summarizeDriverMemory(),
          driverProbeRequested: driverProbe,
          cdpPerformance: {
            before: pick(beforeMetrics, metricNames),
            after: pick(afterMetrics, metricNames),
            afterGc: pick(afterGcMetrics, metricNames),
          },
          cdpHeapUsage: {
            before: beforeHeap,
            after: afterHeap,
            afterGc: afterGcHeap,
          },
          sampledHeapUsage: {
            status: heapStats.size ? 'available' : 'unavailable',
            method: 'cdp-runtime-getHeapUsage-periodic',
            samplingMs: heapSamplingMs,
            samples: heapStats.get('usedSize')?.samples ?? 0,
            metrics: Object.fromEntries(
              [...heapStats].map(([name, entry]) => [
                name,
                {
                  startBytes: entry.start,
                  peakBytes: entry.peak,
                  endBytes: entry.end,
                  deltaBytes:
                    entry.start === null || entry.peak === null
                      ? null
                      : entry.peak - entry.start,
                },
              ]),
            ),
          },
        },
      },
      null,
      2,
    ),
  )
} finally {
  clearInterval(driverSampler)
  clearInterval(sampler)
  clearInterval(heapSampler)
  await browser?.close()
  server.close()
}
