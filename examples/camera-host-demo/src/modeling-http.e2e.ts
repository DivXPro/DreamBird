import {expect, test} from '@playwright/test'
import {captureFailedModel} from '../devEnv/modeling-evidence'

test.afterEach(captureFailedModel)

const origin = process.env.CAMERA_STUDIO_E2E_BRIDGE_HTTP
const token = process.env.CAMERA_STUDIO_E2E_TOKEN
if (!origin || !token)
  throw new Error('Missing CAMERA_STUDIO_E2E bridge configuration')

async function command(requestId: string, name: string, args: unknown) {
  const response = await fetch(`${origin}/v1/commands`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({requestId, name, args}),
  })
  return {status: response.status, body: await response.json()}
}

const base: {
  id: 'box'
  kind: 'box'
  size: [number, number, number]
  anchor: 'bottomCenter'
} = {
  id: 'box',
  kind: 'box',
  size: [2, 1, 1],
  anchor: 'bottomCenter',
}

test('M4 UI, JS and HTTP produce equivalent native models and reject stale or read-only writes', async ({
  page,
}) => {
  await page.goto('/src/testFixtures/takeover.html?modeling&bridge&bake')
  await page.waitForFunction(() => Boolean(window.takeoverHost))
  await page.evaluate(() => window.takeoverHost.api.ready)
  await expect(page.locator('.cs-first-screen')).toHaveCount(0, {
    timeout: 60_000,
  })
  await expect
    .poll(async () => {
      const response = await fetch(`${origin}/v1/health`, {
        headers: {Authorization: `Bearer ${token}`},
      })
      return (await response.json()).result?.scene
    })
    .toBe('connected')

  const before = await page.evaluate(() =>
    window.takeoverHost.api.scene.getSnapshot(),
  )
  await page
    .getByRole('button', {name: 'Add parametric box', exact: true})
    .click()
  const width = page.locator('input[name=width]')
  await expect(width).toHaveValue('1 m')
  const beforeEdit = await page.evaluate(() =>
    JSON.stringify(window.takeoverHost.getCommittedSceneState()),
  )
  await width.fill('2')
  await width.press('Enter')
  // The field can display its draft before the worker has committed it.
  // An inspect during that interval must reject the unconfirmed geometry.
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.stringify(window.takeoverHost.getCommittedSceneState()),
      ),
    )
    .not.toBe(beforeEdit)
  await expect(width).toHaveJSProperty('readOnly', false)
  await expect(width).toHaveValue('2 m')
  const after = await page.evaluate(() =>
    window.takeoverHost.api.scene.getSnapshot(),
  )
  const added = after.objects.filter(
    (o) => !before.objects.some((b) => b.id === o.id),
  )
  expect(added).toHaveLength(1)
  const uiId = added[0].id
  const ui = await page.evaluate(
    (objectId) => window.takeoverHost.api.modeling.inspect({objectId}),
    uiId,
  )

  const js = await page.evaluate(
    (base) => window.takeoverHost.api.modeling.create({name: 'JS box', base}),
    base,
  )
  const createArgs = {name: 'HTTP box', base}
  const http = await command('m4-create', 'modeling.create', createArgs)
  expect(http.status, JSON.stringify(http.body)).toBe(200)
  const retry = await command('m4-create', 'modeling.create', createArgs)
  expect(retry.body).toEqual(http.body)
  const snapshot = await page.evaluate(() =>
    window.takeoverHost.api.scene.getSnapshot(),
  )
  expect(
    snapshot.objects.filter((o) => o.id === http.body.result.objectId),
  ).toHaveLength(1)
  const jsView = await page.evaluate(
    (objectId) => window.takeoverHost.api.modeling.inspect({objectId}),
    js.objectId,
  )
  const httpView = await command('m4-inspect', 'modeling.inspect', {
    objectId: http.body.result.objectId,
  })
  expect(httpView.status).toBe(200)
  for (const view of [jsView, httpView.body.result]) {
    expect(view.base).toEqual(ui.base)
    expect(view.stats).toEqual(ui.stats)
    expect(view.inputHash).toEqual(ui.inputHash)
  }
  expect(js.revision).toBeGreaterThan(ui.revision)
  expect(http.body.result.revision).toBeGreaterThan(js.revision)

  const current = httpView.body.result
  const ops = [{op: 'setParam', id: 'box', field: 'width', value: 3}]
  const stale = await command('m4-stale', 'modeling.apply', {
    objectId: current.objectId,
    expectedRevision: current.revision - 1,
    expectedInputHash: current.inputHash,
    ops,
  })
  expect(stale.status).toBe(409)
  expect(stale.body.error.code).toBe('REVISION_CONFLICT')
  const unchanged = await command('m4-unchanged', 'modeling.inspect', {
    objectId: current.objectId,
  })
  expect(unchanged.body.result.inputHash).toBe(current.inputHash)
  const args = {
    objectId: current.objectId,
    expectedRevision: current.revision,
    expectedInputHash: current.inputHash,
    ops,
  }
  const applied = await command('m4-apply', 'modeling.apply', args)
  expect(applied.status, JSON.stringify(applied.body)).toBe(200)
  expect(applied.body.result.revision).toBeGreaterThan(current.revision)
  expect(applied.body.result.inputHash).not.toBe(current.inputHash)
  expect((await command('m4-apply', 'modeling.apply', args)).body).toEqual(
    applied.body,
  )

  await page.evaluate(() => window.takeoverHost.setReadOnly(true))
  await expect(width).toHaveJSProperty('readOnly', true)
  const jsDenied = await page.evaluate(async (base) => {
    try {
      await window.takeoverHost.api.modeling.create({base})
      return 'allowed'
    } catch (error) {
      return (error as {code: string}).code
    }
  }, base)
  expect(jsDenied).toBe('FORBIDDEN')
  const denied = await command('m4-readonly-create', 'modeling.create', {base})
  expect(denied.status).toBe(403)
  expect(denied.body.error.code).toBe('FORBIDDEN')
  const readonlyApply = await command('m4-readonly-apply', 'modeling.apply', {
    objectId: current.objectId,
    expectedRevision: applied.body.result.revision,
    expectedInputHash: applied.body.result.inputHash,
    ops,
  })
  expect(readonlyApply.status).toBe(403)
  expect(readonlyApply.body.error.code).toBe('FORBIDDEN')
  const jsApply = await page.evaluate(
    async (args) => {
      try {
        await window.takeoverHost.api.modeling.apply(args)
        return 'allowed'
      } catch (error) {
        return (error as {code: string}).code
      }
    },
    {
      objectId: current.objectId,
      expectedRevision: applied.body.result.revision,
      expectedInputHash: applied.body.result.inputHash,
      ops: [{op: 'setParam' as const, id: 'box', field: 'width', value: 3}],
    },
  )
  expect(jsApply).toBe('FORBIDDEN')
  const bake = {objectId: current.objectId, name: 'read-only', frame: 0}
  const jsBake = await page.evaluate(async (args) => {
    try {
      await window.takeoverHost.api.modeling.bakeAsset(args)
      return 'allowed'
    } catch (error) {
      return (error as {code: string}).code
    }
  }, bake)
  expect(jsBake).toBe('FORBIDDEN')
  const httpBake = await command('m4-readonly-bake', 'modeling.bakeAsset', bake)
  expect(httpBake.status).toBe(403)
  expect(httpBake.body.error.code).toBe('FORBIDDEN')
})
