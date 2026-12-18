// Run with node --expose-gc from examples/playground. Uses a private project.
import {chromium} from '@playwright/test'
import {createServer} from 'vite'
import {mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'

const cycles = Number(process.env.LIFECYCLE_CYCLES ?? 12)
assert(Number.isSafeInteger(cycles) && cycles > 0)
const dir = await mkdtemp(join(tmpdir(), 'shared-life-'))
process.env.STUDIO_E2E = '1'
process.env.DREAMBIRD_SHARED_FILE = join(dir, 'project')
let browser, server
try {
  server = await createServer({
    server: {host: '127.0.0.1', port: 5295, strictPort: true, hmr: false},
    cacheDir: 'node_modules/.vite-life',
  })
  await server.listen()
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: [
      '--no-sandbox',
      '--enable-unsafe-swiftshader',
      '--enable-precise-memory-info',
    ],
  })
  const start = performance.now()
  for (let i = 0; i < cycles; i++) {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(
      server.resolvedUrls.local[0] +
        '?collaboration=' +
        (i % 2 ? 'alice' : 'bob'),
      {timeout: 90000},
    )
    await page.waitForFunction(
      () => window.__shared?.viewport().length >= 4,
      undefined,
      {timeout: 90000},
    )
    await page.evaluate(
      async (cancel) => {
        const shared = window.__shared
        if (shared.view().revision !== 0)
          throw Error('Unexpected persistent change')
        const lease = await shared.client.begin(
          [{uid: 'box-a', source: 'target | position(1,0,0)'}],
          0,
        )
        if (!lease.ok) throw Error(JSON.stringify(lease))
        if (cancel && !(await shared.client.cancel()).ok)
          throw Error('Cancel failed')
        await shared.close()
        if (!shared.client.isClosed()) throw Error('Session still open')
      },
      i % 3 !== 0,
    )
    const session = await page.context().newCDPSession(page)
    await session.send('HeapProfiler.collectGarbage')
    const heap = await session.send('Runtime.getHeapUsage')
    await page.close()
    assert.deepEqual(errors, [])
    assert.equal(browser.contexts().length, 0)
    global.gc?.()
    console.log(
      JSON.stringify({
        cycle: i + 1,
        elapsedMs: performance.now() - start,
        rendererAfterClose: heap,
        server: process.memoryUsage(),
      }),
    )
  }
} finally {
  await browser?.close()
  await server?.close()
  await rm(dir, {recursive: true, force: true})
}
