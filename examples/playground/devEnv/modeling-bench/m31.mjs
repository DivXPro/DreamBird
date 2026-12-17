// Run from dreambird-playground. No shared test server or persistent storage.
import {chromium} from '@playwright/test'
import {createServer} from 'vite'
import {cpus, platform, release, totalmem} from 'node:os'
import {mkdir, readFile, writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'

const dir = resolve('../../scene-results/m31-browser')
await mkdir(dir, {recursive: true})
const state = JSON.stringify(
  JSON.parse(
    await readFile('../../docs/verification/samples/m31/prism.json', 'utf8'),
  ),
)
const documentText =
  JSON.parse(state).sheetsById.Scene.staticOverrides.byObject['Editable mesh']
    .modelingDocument
const server = await createServer({
  server: {host: '127.0.0.1', port: 5294, strictPort: true, hmr: false},
  cacheDir: 'node_modules/.vite-m31',
})
const warm = 5
const count = 30
const summary = {
  device: {
    os: platform(),
    kernel: release(),
    cpu: cpus()[0].model,
    memoryBytes: totalmem(),
  },
  warm,
  count,
}
async function record(name, {rows, ...metadata}) {
  const p95 = {}
  for (const key of Object.keys(rows[0])) {
    const values = rows.map((r) => r[key]).sort((a, b) => a - b)
    assert.ok(values.every(Number.isFinite))
    p95[key] = Number(values[Math.ceil(values.length * 0.95) - 1].toFixed(3))
  }
  summary[name] = {...metadata, p95}
  console.log(name, summary[name])
  await writeFile(
    resolve(dir, name + '.json'),
    JSON.stringify(rows, null, 2) + '\n',
  )
  await writeFile(
    resolve(dir, 'summary.json'),
    JSON.stringify(summary, null, 2) + '\n',
  )
}
async function archive(page) {
  await page.evaluate(
    (data) => sessionStorage.setItem('takeover-modeling', data),
    state,
  )
  await page.goto(
    server.resolvedUrls.local[0] + 'src/testFixtures/takeover.html?modeling',
    {timeout: 90000},
  )
  await page.waitForFunction(() => Boolean(window.takeoverHost))
  await page.evaluate(() => window.takeoverHost.api.ready)
  await page.locator('.cs-first-screen').waitFor({state: 'detached'})
  const loaded = await page.evaluate(() => ({
    saved: JSON.stringify(window.takeoverHost.getCommittedSceneState()),
    hostOpenMs: performance.now(),
  }))
  assert.equal(loaded.saved, state)
  const exact = await page.evaluate(async () => {
    const model = await window.takeoverHost.api.modeling.inspect({
      objectId: 'model:Editable mesh',
    })
    return {triangles: model.stats.triangles, hostExactMs: performance.now()}
  })
  assert.equal(exact.triangles, 12)
  const measured = await page.evaluate(
    async (options) => {
      const {measureArchive} = await import(
        '/devEnv/modeling-bench/m31-browser.js'
      )
      return measureArchive(options)
    },
    {warm, count, state},
  )
  return {
    ...measured,
    hostOpenMs: loaded.hostOpenMs,
    hostExactMs: exact.hostExactMs,
    projectBytes: Buffer.byteLength(state),
  }
}

let browser
try {
  await server.listen()
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: [
      '--no-sandbox',
      '--enable-unsafe-swiftshader',
      '--enable-precise-memory-info',
    ],
  })
  summary.device.chromium = browser.version()
  for (const name of ['archive', 'prism', 'grid']) {
    const page = await browser.newPage({viewport: {width: 400, height: 400}})
    page.on('pageerror', (e) => console.error(e))
    await page.route('**/m31-check', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>M31</title>',
      }),
    )
    await page.goto(server.resolvedUrls.local[0] + 'm31-check')
    await page.unroute('**/m31-check')
    if (name === 'archive') await record(name, await archive(page))
    else
      await record(
        name,
        await page.evaluate(
          async (options) => {
            const {measure} = await import(
              '/devEnv/modeling-bench/m31-browser.js'
            )
            return measure(options)
          },
          {documentText: name === 'prism' ? documentText : null, warm, count},
        ),
      )
    await page.close()
  }
} finally {
  await browser?.close()
  await server.close()
}
