import {execFile} from 'node:child_process'
import {writeFileSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {cpus, platform, arch} from 'node:os'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import {PlaneGeometry, Mesh, Ray, Vector3} from 'three'
import {
  createGeometryCache,
  createSpatialIndex,
  createSpatialQuery,
  createSpatialSnapshot,
} from '../index'
import {releaseBvhBuffers} from '../cache'

type Memory = {
  heapUsed: number
  heapTotal: number
  external: number
  arrayBuffers: number
  rss: number
}
function usage(): Memory {
  const {heapUsed, heapTotal, external, arrayBuffers, rss} =
    process.memoryUsage()
  return {heapUsed, heapTotal, external, arrayBuffers, rss}
}
function gc() {
  const collect = (globalThis as {gc?: () => void}).gc
  collect?.()
  collect?.()
  collect?.()
}
function requireGc() {
  if (typeof (globalThis as {gc?: () => void}).gc !== 'function')
    throw new Error('内存基准需要启用 --expose-gc')
}
function delta(after: Memory, before: Memory) {
  return {
    heapUsed: after.heapUsed - before.heapUsed,
    heapTotal: after.heapTotal - before.heapTotal,
    external: after.external - before.external,
    arrayBuffers: after.arrayBuffers - before.arrayBuffers,
    rss: after.rss - before.rss,
  }
}
function peak(a: Memory, b: Memory): Memory {
  return {
    heapUsed: Math.max(a.heapUsed, b.heapUsed),
    heapTotal: Math.max(a.heapTotal, b.heapTotal),
    external: Math.max(a.external, b.external),
    arrayBuffers: Math.max(a.arrayBuffers, b.arrayBuffers),
    rss: Math.max(a.rss, b.rss),
  }
}
function phase(
  name: string,
  work: (before: Memory) => Record<string, unknown>,
) {
  gc()
  const before = usage()
  writeFileSync(1, `@@phase ${name} start\n`)
  const started = performance.now()
  const detail = work(before)
  const elapsedMs = performance.now() - started
  const after = usage()
  writeFileSync(1, `@@phase ${name} end\n`)
  gc()
  const afterGc = usage()
  return {
    name,
    elapsedMs,
    before,
    after,
    afterGc,
    afterDelta: delta(after, before),
    retainedDelta: delta(afterGc, before),
    detail,
  }
}
function child(triangles: number) {
  requireGc()
  const widthSegments = 100
  const heightSegments = triangles / (widthSegments * 2)
  if (!Number.isSafeInteger(heightSegments))
    throw new Error('三角形数量须为 200 的整数倍')
  const baseline = phase('baseline', () => ({}))
  function workload() {
    let geometry: PlaneGeometry | undefined
    let mesh: Mesh | undefined
    let cache: ReturnType<typeof createGeometryCache> | undefined
    let snapshot: ReturnType<typeof createSpatialSnapshot> | undefined
    let index: ReturnType<typeof createSpatialIndex> | undefined
    let query: ReturnType<typeof createSpatialQuery> | undefined
    const snapshotPhase = phase('snapshot', () => {
      geometry = new PlaneGeometry(10, 10, widthSegments, heightSegments)
      const count = (geometry.index?.count ?? 0) / 3
      if (count !== triangles)
        throw new Error(`预期 ${triangles} 个三角形，实际 ${count}`)
      mesh = new Mesh(geometry)
      cache = createGeometryCache()
      snapshot = createSpatialSnapshot(mesh, {cache})
      return {
        triangles: count,
        objects: snapshot.objects.length,
        geometryBytes: geometry.attributes.position.array.byteLength,
      }
    })
    const bvhPhase = phase('bvh', () => {
      const object = snapshot!.objects[0]
      const start = performance.now()
      const tree = object.bvh
      return {
        buildMs: performance.now() - start,
        cacheBytes: cache!.stats().bytes,
        hasTree: Boolean(tree),
      }
    })
    const queryPhase = phase('queries', (before) => {
      index = createSpatialIndex(snapshot!)
      query = createSpatialQuery(index)
      const ray = new Ray(new Vector3(0.01, 0.02, 3), new Vector3(0, 0, -1))
      const repeats = 24
      let samples = usage()
      let hits = 0
      for (let i = 0; i < repeats; i++) {
        if (query.raycast(ray)) hits++
        samples = peak(samples, usage())
      }
      return {
        repeats,
        hits,
        sampledPeak: samples,
        sampledPeakDelta: delta(samples, before),
      }
    })
    const releasePhase = phase('release', () => {
      index!.dispose()
      cache!.dispose()
      releaseBvhBuffers()
      query = undefined
      index = undefined
      snapshot = undefined
      mesh?.geometry.dispose()
      mesh = undefined
      geometry = undefined
      return {}
    })
    return {snapshotPhase, bvhPhase, queryPhase, releasePhase}
  }
  const phases = workload()
  gc()
  phases.releasePhase.afterGc = usage()
  phases.releasePhase.retainedDelta = delta(
    phases.releasePhase.afterGc,
    phases.releasePhase.before,
  )
  const retainedAfterGc = {
    snapshot: delta(phases.snapshotPhase.afterGc, baseline.afterGc),
    bvh: delta(phases.bvhPhase.afterGc, baseline.afterGc),
    queries: delta(phases.queryPhase.afterGc, baseline.afterGc),
    release: delta(phases.releasePhase.afterGc, baseline.afterGc),
  }
  writeFileSync(
    1,
    '@@result ' +
      JSON.stringify({
        node: process.version,
        platform: platform(),
        arch: arch(),
        triangles,
        maxRssKiB: process.resourceUsage().maxRSS,
        baseline,
        snapshot: phases.snapshotPhase,
        bvh: phases.bvhPhase,
        queries: phases.queryPhase,
        release: phases.releasePhase,
        retainedAfterGc,
      }) +
      '\n',
  )
}
async function readRssKiB(pid: number) {
  try {
    if (platform() === 'linux') {
      const text = await readFile(`/proc/${pid}/status`, 'utf8')
      const match = /^VmRSS:\s+(\d+)\s+kB$/m.exec(text)
      return match ? Number(match[1]) : undefined
    }
    return await new Promise<number | undefined>((resolve) => {
      execFile('ps', ['-o', 'rss=', '-p', String(pid)], (error, stdout) => {
        if (error) return resolve(undefined)
        const value = Number.parseInt(stdout.trim(), 10)
        resolve(Number.isFinite(value) ? value : undefined)
      })
    })
  } catch {
    return undefined
  }
}
async function runChild(triangles: number) {
  return await new Promise<Record<string, unknown>>((resolve, reject) => {
    const source = fileURLToPath(import.meta.url)
    const execArgs = process.execArgv.includes('--expose-gc')
      ? process.execArgv
      : ['--expose-gc', ...process.execArgv]
    const childProcess = execFile(
      process.execPath,
      [...execArgs, source, '--child', `--triangles=${triangles}`],
      {maxBuffer: 8 * 1024 * 1024, timeout: 180000},
      async (error, _stdout, stderr) => {
        clearInterval(timer)
        await linesClosed
        await Promise.allSettled(inflight)
        if (error) {
          reject(
            new Error(
              `${error.message}${stderr ? `\n${stderr.slice(-1000)}` : ''}`,
            ),
          )
          return
        }
        if (!result) {
          reject(new Error('内存子进程未返回结构化结果'))
          return
        }
        resolve({
          ...result,
          rssSamples,
          rssPeakKiB: maxRss,
          phases: Object.fromEntries(
            Object.entries(phasePeaks).map(([name, value]) => [
              name,
              {...value, rssPeakKiB: value.max},
            ]),
          ),
        })
      },
    )
    let result: Record<string, unknown> | undefined
    let active = 'startup'
    let rssSamples = 0
    let maxRss = 0
    const phasePeaks: Record<
      string,
      {min: number; max: number; samples: number}
    > = {}
    const inflight = new Set<Promise<void>>()
    function sample(phaseName = active) {
      const pid = childProcess.pid
      if (!pid || inflight.size >= 8) return
      const task = readRssKiB(pid).then((rss) => {
        inflight.delete(task)
        if (!rss) return
        rssSamples++
        maxRss = Math.max(maxRss, rss)
        const entry =
          phasePeaks[phaseName] ??
          (phasePeaks[phaseName] = {min: Infinity, max: 0, samples: 0})
        entry.min = Math.min(entry.min, rss)
        entry.max = Math.max(entry.max, rss)
        entry.samples++
      })
      inflight.add(task)
    }
    const timer = setInterval(() => sample(), 5)
    const lines = createInterface({input: childProcess.stdout!})
    const linesClosed = new Promise<void>((resolve) =>
      lines.once('close', () => resolve()),
    )
    lines.on('line', (line) => {
      if (line.startsWith('@@phase ')) {
        const [, name, state] = line.split(' ')
        if (state === 'start') {
          active = name
          sample(name)
        } else {
          sample(name)
          active = 'between'
        }
        return
      }
      if (line.startsWith('@@result ')) {
        try {
          result = JSON.parse(line.slice('@@result '.length))
        } catch (error) {
          reject(error)
        }
      }
    })
  })
}
async function main() {
  const markers = process.argv.filter((x) => x.startsWith('--triangles='))
  if (process.argv.includes('--child')) {
    const value = markers[0]?.slice('--triangles='.length)
    if (!value) throw new Error('缺少 --triangles')
    child(Number(value))
    return
  }
  const sizes = (markers[0]?.slice('--triangles='.length) ?? '100000,1000000')
    .split(',')
    .map(Number)
  const results = []
  for (const triangles of sizes) results.push(await runChild(triangles))
  console.log(
    JSON.stringify(
      {
        node: process.version,
        platform: platform(),
        arch: arch(),
        cpu: cpus()[0].model,
        samplingMs: 5,
        method: {
          jsHeap:
            'process.memoryUsage checkpoints before, immediately after, and after forced GC; synchronous third-party internals sampled by OS RSS',
          external:
            'Node external and arrayBuffers checkpoints capture typed-array copies and retained native buffers',
          rss: 'parent samples child resident set with ps or /proc at 5 ms and at phase markers; kernel maxRSS is reported by child',
        },
        results,
      },
      null,
      2,
    ),
  )
}
void main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
