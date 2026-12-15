// Run from dreambird-playground. Output contains timings and device properties only.
import {chromium} from '@playwright/test'
import {createServer} from 'vite'
import {cpus, platform, release, totalmem} from 'node:os'
import {mkdir, writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const dir = resolve(process.argv[2] || 'test-results/modeling-bench')
const smoke = process.argv.includes('--smoke')
await mkdir(dir, {recursive: true})
const save = (file, data) =>
  writeFile(resolve(dir, file + '.json'), JSON.stringify(data, null, 2) + '\n')
const server = await createServer({
  server: {host: '127.0.0.1', port: 5264, hmr: false},
  cacheDir: 'node_modules/.vite-bench',
})
let browser
const samples = []
const summarize = (rows) => {
  const result = {
    failures: rows.filter((r) => r.failure).length,
    n: rows.length,
  }
  for (const key of ['drawMs', 'pickMs', 'mainMs', 'workerMs', 'frameMs']) {
    const values = rows
      .filter((r) => !r.failure)
      .map((r) => r[key])
      .filter(Number.isFinite)
      .sort((a, b) => a - b)
    if (!values.length) continue
    const p = (q) => Number(values[Math.ceil(values.length * q) - 1].toFixed(3))
    result[key] = {p50: p(0.5), p95: p(0.95), max: p(1)}
  }
  return result
}
async function record(label, round, rows) {
  const stats = summarize(rows)
  console.log(
    label,
    round,
    stats.failures,
    JSON.stringify(stats.drawMs || stats.frameMs),
  )
  samples.push({label, round, ...stats})
  await save(label + '-' + round, rows)
  await save('summary', samples)
  if (stats.failures) throw Error(JSON.stringify(rows.find((r) => r.failure)))
}
let requests = 0
async function open() {
  const page = await browser.newPage({
    viewport: {width: 1920, height: 1080},
    deviceScaleFactor: 1,
  })
  page.on('pageerror', (error) => console.error(error.message))
  page.on('request', (request) => {
    if (request.url().includes('kernel.wasm')) requests++
  })
  await page.goto(server.resolvedUrls.local[0] + 'devEnv/modeling-bench/')
  await page.waitForFunction(() => !!window.bench)
  return page
}
try {
  await server.listen()
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: [
      '--enable-unsafe-swiftshader',
      '--js-flags=--expose-gc',
      '--enable-precise-memory-info',
      ...(process.env.MODELING_SOFTWARE === '1'
        ? ['--use-angle=swiftshader']
        : []),
    ],
  })
  const cold = []
  for (let i = 0; i < (smoke ? 1 : 20); i++) {
    const page = await open()
    if (!i)
      await save('device', {
        browser: browser.version(),
        cpu: cpus()[0].model,
        threads: cpus().length,
        hostMemory: totalmem(),
        os: [platform(), release()],
        wasmSha256: createHash('sha256')
          .update(
            readFileSync(
              '../../packages/workbench/src/scene/modeling/kernel.wasm',
            ),
          )
          .digest('hex'),
        ...(await page.evaluate(() => window.bench.device)),
      })
    cold.push(...(await page.evaluate(() => window.bench.run('box', 1, 0))))
    await page.close()
  }
  await record('cold', 1, cold)
  const page = await open()
  const before = requests
  for (const label of ['empty', 'static', 'drag', 'busy', 'door', 'stress']) {
    for (let round = 1; round <= (smoke ? 1 : 3); round++) {
      const rows = await page.evaluate(
        ({label, smoke}) =>
          window.bench.run(
            label === 'busy' ? 'drag' : label,
            smoke ? 2 : 100,
            smoke ? 1 : 10,
            label === 'busy',
          ),
        {label, smoke},
      )
      await record(label, round, rows)
    }
    if (label === 'empty') {
      await save('empty', {wasmRequests: requests - before})
      if (requests !== before) throw Error('Unrequested kernel')
    }
  }
  const cycles = await page.evaluate(() => window.bench.memory())
  await save('memory', cycles)
  if (cycles.some((c) => c.workers || c.geometries))
    throw Error('Live resources after cleanup')
} finally {
  await browser?.close()
  await server.close()
}
