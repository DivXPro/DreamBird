import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {expect, test, type Page} from '@playwright/test'
import {captureFailedModel} from '../devEnv/modeling-evidence'

test.afterEach(captureFailedModel)

const origin = process.env.STUDIO_E2E_BRIDGE_HTTP
const token = process.env.STUDIO_E2E_TOKEN
if (!origin || !token)
  throw new Error('Missing STUDIO_E2E bridge configuration')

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

test('P1 observers follow committed UI edits without sharing view state', async ({
  page,
}) => {
  await openBridge(page, '&localSync')
  await page.evaluate(() => {
    const a = window.takeoverHost.openObserver('observer-a')
    const b = window.takeoverHost.openObserver('observer-b')
    window.takeoverObservers = {a, b}
    window.takeoverObserverEvents = []
    a.subscribe((revision) => window.takeoverObserverEvents.push(revision))
    a.view.update({
      camera: {x: 1},
      playhead: 2,
      selection: ['a'],
      tool: 'brush',
      precision: 2,
    })
    b.view.update({
      camera: {x: 3},
      playhead: 4,
      selection: ['b'],
      tool: 'select',
      precision: 3,
    })
  })
  const views = () =>
    page.evaluate(() =>
      Object.values(window.takeoverObservers).map((o) => o.view.getSnapshot()),
    )
  const initialViews = await views()
  expect(initialViews[0]).toMatchObject({
    camera: {x: 1},
    playhead: 2,
    selection: ['a'],
    tool: 'brush',
    precision: 2,
  })
  expect(initialViews[1]).toMatchObject({
    camera: {x: 3},
    playhead: 4,
    selection: ['b'],
    tool: 'select',
    precision: 3,
  })
  const snapshot = () =>
    page.evaluate(() => window.takeoverObservers.a.snapshot())
  const initial = await snapshot()
  await page.locator('[data-tool-menu=add]').click()
  await page.locator('[data-command="add.box"]').click()
  await page.locator('.cs-model-geometry > summary').click()
  const width = page.locator('input[name=width]')
  await expect(width).toHaveValue('1 m')
  await expect
    .poll(async () => (await snapshot()).revision)
    .toBeGreaterThan(initial.revision)
  const created = await snapshot()
  await page.evaluate(() => {
    window.takeoverCapturedSnapshot = window.takeoverObservers.a.snapshot()
  })
  expect(created.state).not.toEqual(initial.state)
  expect(await views()).toEqual(initialViews)

  // Focus switches the unit field to a numeric draft. Replace all digits.
  async function draftWidth() {
    await width.focus()
    await width.selectText()
    await page.keyboard.insertText('2')
    await expect(width).toHaveValue('2')
  }
  await draftWidth()
  expect(await snapshot()).toEqual(created)
  await width.press('Escape')
  expect(await snapshot()).toEqual(created)
  await draftWidth()
  await width.press('Enter')
  await expect(width).toHaveValue('2 m')
  await expect
    .poll(async () => (await snapshot()).revision)
    .toBeGreaterThan(created.revision)
  const edited = await snapshot()
  expect(edited.state).not.toEqual(created.state)
  const flushed = await page.evaluate(async () => {
    const sync = window.takeoverSync!
    const reviewer = sync.openObserver('confirmed')
    const before = reviewer.snapshot().revision
    await window.takeoverHost.flushState()
    const after = reviewer.snapshot()
    const entry = sync.history().at(-1)!
    const {scene, modeling} = window.takeoverHost.api
    const box = (await scene.getSnapshot()).objects.find((o) =>
      o.id.startsWith('model:'),
    )!
    const {placementId} = await modeling.inspect({objectId: box.id})
    const confirmed = reviewer.geometry.resolve(placementId!)
    const local = window.takeoverObservers.b.geometry.resolve(placementId!)
    if (
      confirmed.params.width !== 2 ||
      local.params.width !== 2 ||
      confirmed.resourceId !== local.resourceId
    )
      throw Error('Geometry diverged after a confirmed save')
    reviewer.close()
    return {before, after, receipt: sync.receipt(entry.commitId)}
  })
  expect(flushed.before).toBe(0)
  expect(flushed.after.revision).toBe(1)
  expect(flushed.after.state).toEqual(edited.state)
  expect(flushed.receipt).toMatchObject({status: 'COMMITTED', revision: 1})
  expect(await page.evaluate(() => window.takeoverCapturedSnapshot)).toEqual(
    created,
  )
  expect(
    (await page.evaluate(() => window.takeoverObserverEvents)).length,
  ).toBeGreaterThan(0)
  expect(await views()).toEqual(initialViews)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(async () => (await snapshot()).state).toEqual(created.state)
  expect(await views()).toEqual(initialViews)
  await page.evaluate(() =>
    Object.values(window.takeoverObservers).forEach((o) => o.close()),
  )
})

test('P2 coediting respects human edits and persists absolute moves', async ({
  page,
}) => {
  await page.goto('/src/testFixtures/takeover.html?modeling&coedit')
  await page.waitForFunction(() => Boolean(window.takeoverAgent))
  await page.evaluate(() => window.takeoverHost.api.ready)
  await expect(page.locator('.cs-first-screen')).toHaveCount(0, {
    timeout: 60_000,
  })
  await page.locator('[data-tool-menu=add]').click()
  await page.locator('[data-command="add.box"]').click()
  await page.locator('.cs-model-geometry > summary').click()
  const width = page.locator('input[name=width]')
  await expect(width).toHaveValue('1 m')
  const observe = () => page.evaluate(() => window.takeoverAgent!.observe())
  const committed = () =>
    page.evaluate(() =>
      JSON.stringify(window.takeoverHost.getCommittedSceneState()),
    )
  async function confirmWidth(before: string, value: string) {
    await expect.poll(committed).not.toBe(before)
    await expect(width).toHaveJSProperty('readOnly', false)
    await expect(width).toHaveValue(value)
  }
  const beforeDraft = await committed()
  const initial = await observe()
  const target = initial.targets.find((t) => t.uid === 'courier-0')!
  const move = (
    commitId: string,
    baseRevision: number,
    position: [number, number, number],
  ) =>
    page.evaluate((args) => window.takeoverAgent!.move(args), {
      commitId,
      baseRevision,
      uid: target.uid,
      position,
    })
  await width.focus()
  await width.selectText()
  await page.keyboard.insertText('2')
  const locked = await move('draft', initial.revision, [3, 0, 0])
  expect(locked.status).toBe('LOCKED')
  await width.press('Enter')
  await confirmWidth(beforeDraft, '2 m')
  await expect
    .poll(async () => (await observe()).revision)
    .toBeGreaterThan(initial.revision)
  const afterHuman = await observe()
  const stale = await move('stale', initial.revision, [3, 0, 0])
  expect(stale.status).toBe('CONFLICT')
  expect((await observe()).targets).toEqual(afterHuman.targets)
  const tools = page.locator('[data-solid-tools] [aria-keyshortcuts="Tab"]')
  await tools.click()
  await expect(tools).toHaveAttribute('aria-label', 'Object mode')
  expect((await move('edit', afterHuman.revision, [3, 0, 0])).status).toBe(
    'LOCKED',
  )
  await tools.click()
  await expect(tools).toHaveAttribute('aria-label', 'Edit mode')
  const bounds = (await page.locator('.cs-editor canvas').boundingBox())!
  await page.mouse.move(bounds.x + 70, bounds.y + bounds.height / 2)
  await page.mouse.down({button: 'middle'})
  await page.mouse.move(bounds.x + 90, bounds.y + bounds.height / 2)
  expect((await move('drag', afterHuman.revision, [3, 0, 0])).status).toBe(
    'LOCKED',
  )
  await page.mouse.up({button: 'middle'})
  await expect
    .poll(() => page.evaluate(() => window.takeoverHost.isUserEditing()))
    .toBe(false)
  const applied = await move('move', afterHuman.revision, [3, 0, 0])
  expect(applied.status).toBe('COMMITTED')
  expect(
    await page.evaluate(
      ({uid, baseRevision}) =>
        window.takeoverAgent!.pipe({
          uid,
          baseRevision,
          commitId: 'move',
          source: 'target | position(3, 0, 0)',
        }),
      {uid: target.uid, baseRevision: afterHuman.revision},
    ),
  ).toEqual(applied)
  await expect
    .poll(() => page.evaluate(() => window.takeoverPlacement('model:Body')))
    .toEqual([3, 0, 0])
  await expect
    .poll(
      async () =>
        (await observe()).targets.find((t) => t.uid === target.uid)?.position,
    )
    .toEqual([3, 0, 0])
  const beforeThird = await committed()
  await width.focus()
  await width.selectText()
  await page.keyboard.insertText('3')
  await width.press('Enter')
  await confirmWidth(beforeThird, '3 m')
  await page.evaluate(() => window.takeoverHost.flushState())
  await page.evaluate(() => window.takeoverAgent!.close())
  expect((await move('closed', afterHuman.revision, [4, 0, 0])).status).toBe(
    'PERMISSION_DENIED',
  )
  const beforeFourth = await committed()
  await width.focus()
  await width.selectText()
  await page.keyboard.insertText('4')
  await width.press('Enter')
  await confirmWidth(beforeFourth, '4 m')
  await page.evaluate(() => window.takeoverHost.flushState())
  expect(
    await page.evaluate(
      () => window.takeoverCoedit!.history().slice(-1)[0]?.actor.actorId,
    ),
  ).toBe('human')
  await page.reload()
  await page.waitForFunction(() => Boolean(window.takeoverAgent))
  await expect
    .poll(
      async () =>
        (await observe()).targets.find((t) => t.uid === target.uid)?.position,
    )
    .toEqual([3, 0, 0])
})

test('M4 UI, JS and HTTP produce equivalent native models and reject stale or read-only writes', async ({
  page,
}) => {
  await openBridge(page)
  const before = await page.evaluate(() =>
    window.takeoverHost.api.scene.getSnapshot(),
  )
  await page.locator('[data-tool-menu=add]').click()
  await page.locator('[data-command="add.box"]').click()
  await page.locator('.cs-model-geometry > summary').click()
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

async function connectBridge(page: Page, extra: string) {
  await page.goto(
    '/src/testFixtures/takeover.html?modeling&bridge&bake' + extra,
  )
  await page.waitForFunction(() => Boolean(window.takeoverHost))
  await page.evaluate(() => window.takeoverHost.api.ready)
  await expect
    .poll(async () => {
      const response = await fetch(`${origin}/v1/health`, {
        headers: {Authorization: `Bearer ${token}`},
      })
      return (await response.json()).result?.scene
    })
    .toBe('connected')
}

async function openBridge(page: Page, extra = '') {
  await connectBridge(page, extra)
  await expect(page.locator('.cs-first-screen')).toHaveCount(0, {
    timeout: 60_000,
  })
}

function importUrl(
  requestId: string,
  format: 'obj' | 'glb' | 'stl',
  {
    objectId,
    revision,
    inputHash,
  }: {
    objectId: string
    revision: number
    inputHash: string
  },
) {
  const url = new URL('/v1/modeling/import', origin)
  url.search = new URLSearchParams({
    requestId,
    format,
    objectId,
    expectedRevision: String(revision),
    expectedInputHash: inputHash,
    modifierId: 'op1',
  }).toString()
  return url
}

test('HTTP binary modeling imports a 4 MiB OBJ and enforces authorization and limits', async ({
  page,
}) => {
  await openBridge(page)
  const created = await command('binary-obj-create', 'modeling.create', {base})
  expect(created.status, JSON.stringify(created.body)).toBe(200)
  const current = created.body.result
  const url = importUrl('binary-obj-apply', 'obj', current)
  const oversized = new Uint8Array(4 * 1024 * 1024 + 1).fill(120)
  const obj = oversized.subarray(0, -1)
  obj.set(
    new TextEncoder().encode(
      'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n#',
    ),
  )
  const headers = new Headers({'Content-Type': 'application/octet-stream'})
  const upload = (body: BodyInit) => fetch(url, {method: 'POST', headers, body})
  expect((await upload(obj.subarray(0, 1))).status).toBe(401)
  headers.set('Authorization', `Bearer ${token}`)
  const refused = await upload(oversized)
  expect(refused.status).toBe(413)
  expect((await refused.json()).error.code).toBe('PAYLOAD_TOO_LARGE')

  expect((await upload(new Uint8Array())).status).toBe(400)
  headers.set('Content-Type', 'application/json')
  expect((await upload('{}')).status).toBe(415)
  headers.set('Content-Type', 'application/octet-stream')
  const imported = await upload(obj)
  const receipt = await imported.json()
  expect(imported.status, JSON.stringify(receipt)).toBe(200)
  expect(receipt.result.stats.triangles).toBe(4)
  const repeated = await upload(obj)
  expect(repeated.status).toBe(200)
  expect(await repeated.json()).toEqual(receipt)
  const inspected = await command('binary-obj-inspect', 'modeling.inspect', {
    objectId: current.objectId,
  })
  expect(inspected.status).toBe(200)
  expect(inspected.body.result.stats.triangles).toBe(4)
  expect(inspected.body.result.modifiers).toHaveLength(1)
})

for (const format of ['glb', 'stl'] as const) {
  test(`HTTP binary modeling imports ${format.toUpperCase()} bytes`, async ({
    page,
  }) => {
    await openBridge(page)
    const created = await command(
      `binary-${format}-create`,
      'modeling.create',
      {base},
    )
    expect(created.status, JSON.stringify(created.body)).toBe(200)
    const current = created.body.result
    let bytes: Uint8Array
    if (format === 'glb') {
      bytes = Uint8Array.from(
        readFileSync(
          resolve(
            __dirname,
            '../../../packages/workbench/scripts/pose-pipeline/models/LowPoly Modular - Block_0_25.glb',
          ),
        ),
      )
    } else {
      const points = [
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ]
      const triangles = [
        [0, 2, 1],
        [0, 1, 3],
        [0, 3, 2],
        [1, 2, 3],
      ]
      bytes = new Uint8Array(84 + 50 * triangles.length)
      const stl = new DataView(bytes.buffer)
      stl.setUint32(80, triangles.length, true)
      for (const [index, triangle] of triangles.entries()) {
        const offset = 84 + 50 * index + 12
        const coordinates = triangle.flatMap((point) => points[point])
        for (const [axis, value] of coordinates.entries())
          stl.setFloat32(offset + 4 * axis, value, true)
      }
    }
    const url = importUrl(`binary-${format}-apply`, format, current)
    const headers = {
      'Content-Type': 'application/octet-stream',
      Authorization: `Bearer ${token}`,
    }
    const imported = await fetch(url, {method: 'POST', headers, body: bytes})
    const receipt = await imported.json()
    expect(imported.status, JSON.stringify(receipt)).toBe(200)
    expect(receipt.result.stats.triangles).toBe(format === 'glb' ? 12 : 4)
    const inspected = await command(
      `binary-${format}-inspect`,
      'modeling.inspect',
      {
        objectId: current.objectId,
      },
    )
    expect(inspected.status).toBe(200)
    expect(inspected.body.result.modifiers[0].asset).toEqual({format})
  })
}

test('HTTP modeling imports a 4 MiB OBJ through the browser bridge', async ({
  page,
}) => {
  await openBridge(page)
  const created = await command('import-4mib-create', 'modeling.create', {base})
  expect(created.status, JSON.stringify(created.body)).toBe(200)
  const {objectId, revision, inputHash} = created.body.result
  const obj = Buffer.alloc(4 * 1024 * 1024, 'x')
  obj.write(
    'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n#',
  )
  const args = {
    objectId,
    expectedRevision: revision,
    expectedInputHash: inputHash,
    ops: [
      {
        op: 'append',
        modifier: {
          id: 'op1',
          enabled: true,
          kind: 'recipe',
          code: 'result = base',
          asset: {format: 'obj', data: obj.toString('base64')},
        },
      },
    ],
  }
  const imported = await command('import-4mib-apply', 'modeling.apply', args)
  expect(imported.status, JSON.stringify(imported.body)).toBe(200)
  expect(imported.body.result.stats.triangles).toBe(4)
  const inspected = await command('import-4mib-inspect', 'modeling.inspect', {
    objectId,
  })
  expect(inspected.status).toBe(200)
  expect(inspected.body.result.stats.triangles).toBe(4)
})

test('M23 E11 UI vertices, JS fill, HTTP extrusion and Geometry Pipe agree', async ({
  page,
}) => {
  await openBridge(page)
  const caps = await page.evaluate(() =>
    window.takeoverHost.api.modeling.capabilities(),
  )
  expect(caps.topologyOperations).toEqual(
    expect.arrayContaining([
      'fill',
      'createVertex',
      'merge',
      'transform',
      'slide',
      'separate',
    ]),
  )
  const before = await page.evaluate(() =>
    window.takeoverHost.api.scene.getSnapshot(),
  )
  await page.evaluate(async () => {
    const {modeling, selection} = window.takeoverHost.api
    const {objectId} = await modeling.create({base: {kind: 'mesh'}})
    await selection.selectObject({objectId})
  })
  const points = [
    [0, 0, 0],
    [2, 0, 0],
    [2, 0, -1],
    [0, 0, -1],
  ]
  for (const position of points) {
    await page.locator('[data-tool-menu=modeling]').click()
    await page.locator('[data-command="mesh.editableTopology"]').click()
    const panel = page.locator('[data-editable-topology]')
    for (const [i, value] of position.entries())
      await panel.getByLabel('XYZ'[i], {exact: true}).fill(String(value))
    await panel.getByRole('button', {name: 'Add point'}).click()
    await expect(panel).toHaveCount(0)
  }
  const after = await page.evaluate(() =>
    window.takeoverHost.api.scene.getSnapshot(),
  )
  const objectId = after.objects.find(
    (o) => !before.objects.some((b) => b.id === o.id),
  )!.id
  const inspect = () =>
    page.evaluate(
      (objectId) =>
        window.takeoverHost.api.modeling.inspect({objectId, topology: true}),
      objectId,
    )
  const ui = await inspect()
  expect(ui.topology!.mesh.vertices.map((v) => v.position)).toEqual(points)
  const filled = await page.evaluate(
    ({ui, objectId}) => {
      const mesh = ui.topology!.mesh
      const vertices = mesh.vertices.map((v) => v.id)
      return window.takeoverHost.api.modeling.apply({
        objectId,
        expectedRevision: ui.revision,
        expectedInputHash: ui.inputHash,
        expectedGeneration: mesh.generation,
        ops: [
          ...vertices.map((v, i) => ({
            op: 'connect' as const,
            vertices: [v, vertices[(i + 1) % vertices.length]],
          })),
          {op: 'fill', vertices},
        ],
      })
    },
    {ui, objectId},
  )
  expect(filled.stats).toEqual({vertices: 4, edges: 4, faces: 1, triangles: 2})
  const face = filled.selection!.faces![0]
  const header = {
    objectId,
    expectedInputHash: filled.inputHash,
    expectedRevision: filled.revision,
    expectedGeneration: filled.generation,
  }
  const extrude = {
    op: 'extrude',
    faces: [face],
    mode: 'region',
    delta: [0, 0.2, 0],
  }
  const invalidBevel = await command('m27-invalid-bevel', 'modeling.apply', {
    ...header,
    ops: [
      {
        op: 'bevel',
        edges: [(await inspect()).topology!.mesh.edges[0].id],
        amount: 0.05,
        segments: 33,
      },
    ],
  })
  expect(invalidBevel.status).toBe(422)
  expect((await inspect()).inputHash).toBe(filled.inputHash)
  const invalidSlide = await command('m23-invalid-slide', 'modeling.apply', {
    ...header,
    ops: [
      {
        op: 'slide',
        selection: {vertices: [ui.topology!.mesh.vertices[0].id]},
        factor: 0,
      },
    ],
  })
  expect(invalidSlide.status).toBe(422)
  const invalidProportional = await command(
    'm23-invalid-proportional',
    'modeling.apply',
    {
      ...header,
      ops: [
        {
          op: 'transform',
          selection: {vertices: [ui.topology!.mesh.vertices[0].id]},
          matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
          proportional: {radius: 0},
        },
      ],
    },
  )
  expect(invalidProportional.status).toBe(422)
  const stale = await command('m23-stale', 'modeling.apply', {
    ...header,
    expectedGeneration: ui.topology!.mesh.generation,
    ops: [extrude],
  })
  expect(stale.status, JSON.stringify(stale.body)).toBe(409)
  const rejected = await command('m23-bad', 'modeling.apply', {
    ...header,
    ops: [extrude, {op: 'connect', vertices: [999, 998]}],
  })
  expect(rejected.body.error).toMatchObject({
    code: 'INVALID_ARGUMENT',
    details: {index: 1},
  })
  expect((await inspect()).inputHash).toBe(filled.inputHash)
  const applied = await command('m23-plate', 'modeling.apply', {
    ...header,
    ops: [extrude],
  })
  expect(applied.status, JSON.stringify(applied.body)).toBe(200)
  expect(applied.body.result.stats).toEqual({
    vertices: 8,
    edges: 12,
    faces: 6,
    triangles: 12,
  })
  const recipe = readFileSync(
    resolve(__dirname, '../../pipe/plate.pipe'),
    'utf8',
  )
  const [agent, pipe] = await page.evaluate(
    async ({recipe, objectId}) => {
      const api = window.takeoverHost.api
      const script = 'plate = solid(' + JSON.stringify(recipe) + ')'
      const plan = await api.pipe.validate({script})
      const result = await api.pipe.execute({
        script,
        expectedRevision: plan.revision,
      })
      return Promise.all(
        [objectId, result.objects.plate].map((objectId) =>
          api.modeling.inspect({objectId, topology: true, sectionHeight: 0.1}),
        ),
      )
    },
    {recipe, objectId},
  )
  for (const model of [agent, pipe]) {
    const {mesh, diagnostics} = model.topology!
    expect(diagnostics.solid).toBe(true)
    expect([
      mesh.vertices.length,
      mesh.edges.length,
      mesh.faces.length,
    ]).toEqual([8, 12, 6])
    expect(mesh.faces.every((f) => f.vertices.length === 4)).toBe(true)
    expect((model.analysis!.metrics as {volume: number}).volume).toBeCloseTo(
      0.4,
    )
    for (const [axis, extent] of [2, 0.2, 1].entries()) {
      const coordinates = mesh.vertices.map((v) => v.position[axis])
      expect(Math.max(...coordinates) - Math.min(...coordinates)).toBeCloseTo(
        extent,
      )
    }
  }
})

test('M23 duplicate, weld and separate return persistent element IDs', async ({
  page,
}) => {
  await openBridge(page)
  const {objectId} = await page.evaluate(() =>
    window.takeoverHost.api.modeling.create({base: {kind: 'mesh'}}),
  )
  let seq = 0
  async function apply(ops: unknown[]) {
    const head = await page.evaluate(
      (objectId) =>
        window.takeoverHost.api.modeling.inspect({objectId, topology: true}),
      objectId,
    )
    const response = await command('m23-part-' + ++seq, 'modeling.apply', {
      objectId,
      expectedRevision: head.revision,
      expectedInputHash: head.inputHash,
      expectedGeneration: head.topology!.mesh.generation,
      ops,
    })
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    return response.body.result
  }
  const point = await apply([{op: 'createVertex', position: [0, 0, 0]}])
  const id = point.selection.vertices[0]
  const dup = await apply([{op: 'duplicate', selection: {vertices: [id]}}])
  const copy = dup.selection.vertices[0]
  expect(dup.remap[id]).toEqual([id, copy])
  const joined = await apply([{op: 'merge', vertices: [id, copy]}])
  expect(joined.remap[copy]).toEqual([id])
  expect(joined.stats.vertices).toBe(1)
  const other = await apply([{op: 'createVertex', position: [2, 1, 0]}])
  await page.evaluate(
    (objectId) => window.takeoverHost.api.selection.selectObject({objectId}),
    objectId,
  )
  const split = await apply([{op: 'separate', selection: other.selection}])
  expect(split.created).toHaveLength(1)
  expect(split.remaps).toHaveLength(2)
  expect(split.stats.vertices).toBe(1)
})

test('M23 E02 keep cube edges, undo and redo, reopen and fill the same boundary', async ({
  page,
}) => {
  await openBridge(page)
  const {objectId} = await page.evaluate(
    (base) =>
      window.takeoverHost.api.modeling.create({
        base: {...base, size: [1, 1, 1]},
      }),
    base,
  )
  const inspect = () =>
    page.evaluate(
      (objectId) =>
        window.takeoverHost.api.modeling.inspect({objectId, topology: true}),
      objectId,
    )
  const original = await inspect()
  const cube = original.topology!.mesh
  expect([cube.vertices.length, cube.edges.length, cube.faces.length]).toEqual([
    8, 12, 6,
  ])
  const high = Math.max(...cube.vertices.map((v) => v.position[1]))
  const upper = new Set(
    cube.vertices.filter((v) => v.position[1] === high).map((v) => v.id),
  )
  const cap = cube.faces.find((f) => f.vertices.every((v) => upper.has(v)))!
  const ring = cube.edges
    .filter((e) => e.vertices.every((v) => upper.has(v)))
    .map((e) => e.id)
  expect(ring).toHaveLength(4)
  const header = (view: typeof original) => ({
    objectId,
    expectedRevision: view.revision,
    expectedInputHash: view.inputHash,
    expectedGeneration: view.topology!.mesh.generation,
  })
  await page.evaluate(
    ({header, face}) =>
      window.takeoverHost.api.modeling.apply({
        ...header,
        ops: [
          {
            op: 'delete',
            mode: 'onlyFaces' as const,
            selection: {faces: [face]},
          },
        ],
      }),
    {header: header(original), face: cap.id},
  )
  const open = await inspect()
  expect(open.topology!.diagnostics.solid).toBe(false)
  expect(open.topology!.mesh.vertices).toEqual(cube.vertices)
  expect(open.topology!.mesh.edges).toEqual(cube.edges)
  expect(open.topology!.mesh.faces).toEqual(
    cube.faces.filter((f) => f.id !== cap.id),
  )
  expect(open.topology!.diagnostics.boundary).toEqual(
    expect.arrayContaining(ring),
  )
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect
    .poll(async () => (await inspect()).inputHash)
    .toBe(original.inputHash)
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect
    .poll(async () => (await inspect()).inputHash)
    .toBe(open.inputHash)
  await page.evaluate(() =>
    sessionStorage.setItem(
      'takeover-modeling',
      JSON.stringify(window.takeoverHost.getCommittedSceneState()),
    ),
  )
  await openBridge(page)
  await expect
    .poll(async () => (await inspect().catch(() => undefined))?.inputHash)
    .toBe(open.inputHash)
  const restored = await inspect()
  expect(restored.topology).toEqual(open.topology)
  const result = await command('m23-refill', 'modeling.apply', {
    ...header(restored),
    ops: [{op: 'fill', edges: ring}],
  })
  expect(result.status, JSON.stringify(result.body)).toBe(200)
  const closed = await inspect()
  expect(closed.topology!.diagnostics.solid).toBe(true)
  expect(closed.topology!.mesh.faces).toHaveLength(6)
  expect(closed.topology!.mesh.edges).toEqual(cube.edges)
  expect(closed.topology!.mesh.vertices).toEqual(cube.vertices)
  expect(closed.topology!.mesh.faces.map((f) => f.id)).not.toContain(cap.id)
})

test('Editable polyline, slide and proportional transform agree across HTTP and named Pipe', async ({
  page,
}) => {
  await openBridge(page)
  const {objectId} = await page.evaluate(() =>
    window.takeoverHost.api.modeling.create({base: {kind: 'mesh'}}),
  )
  const inspect = () =>
    page.evaluate(
      (objectId) =>
        window.takeoverHost.api.modeling.inspect({objectId, topology: true}),
      objectId,
    )
  let seq = 0
  const apply = async (ops: unknown[]) => {
    const head = await inspect()
    const response = await command(
      'editable-chain-' + ++seq,
      'modeling.apply',
      {
        objectId,
        expectedRevision: head.revision,
        expectedInputHash: head.inputHash,
        expectedGeneration: head.topology!.mesh.generation,
        ops,
      },
    )
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    return response.body.result
  }
  const points = [
    [0, 0, 0],
    [2, 0, 0],
    [2, 0, -1],
    [0, 0, -1],
  ]
  const empty = await inspect()
  const refused = await command('editable-short-loop', 'modeling.apply', {
    objectId,
    expectedRevision: empty.revision,
    expectedInputHash: empty.inputHash,
    expectedGeneration: empty.topology!.mesh.generation,
    ops: [{op: 'polyline', points: points.slice(0, 2), closed: true}],
  })
  expect(refused.status).toBe(422)
  expect((await inspect()).inputHash).toBe(empty.inputHash)
  const chain = await apply([{op: 'polyline', points, closed: true}])
  const outline = (await inspect()).topology!.mesh
  expect(outline.edges).toHaveLength(4)
  expect(chain.selection.vertices).toEqual(outline.vertices.map((v) => v.id))
  await apply([{op: 'fill', vertices: chain.selection.vertices}])
  const flat = (await inspect()).topology!.mesh
  const selection = {edges: [outline.edges[0].id]}
  await apply([
    {op: 'slide', selection, factor: 0.25},
    {
      op: 'transform',
      selection,
      matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.4, 0, 0, 1],
      proportional: {radius: 1.5, falloff: 'linear', connected: true},
    },
    {op: 'extrude', face: flat.faces[0].id, delta: [0, 0.2, 0]},
  ])
  const recipe = readFileSync(
    resolve(__dirname, '../../pipe/sliding-plate.pipe'),
    'utf8',
  )
  const views = await page.evaluate(
    async ({recipe, objectId}) => {
      const api = window.takeoverHost.api
      const script = 'panel = solid(' + JSON.stringify(recipe) + ')'
      const plan = await api.pipe.validate({script})
      const result = await api.pipe.execute({
        script,
        expectedRevision: plan.revision,
      })
      return Promise.all(
        [objectId, result.objects.panel].map((objectId) =>
          api.modeling.inspect({objectId, topology: true, sectionHeight: 0.1}),
        ),
      )
    },
    {recipe, objectId},
  )
  for (const view of views) {
    expect(view.topology!.diagnostics.solid).toBe(true)
    expect((view.analysis!.metrics as {volume: number}).volume).toBeCloseTo(
      0.3,
      5,
    )
    const coords = view.topology!.mesh.vertices.map((v) => v.position)
    expect(coords).toHaveLength(8)
    for (const [i, span] of [2.2, 0.2, 0.75].entries()) {
      const axis = coords.map((p) => p[i])
      expect(Math.max(...axis) - Math.min(...axis)).toBeCloseTo(span, 5)
    }
  }
})

test('M25 scene Pipe, atomic HTTP edits, undo and named Geometry Pipe edges', async ({
  page,
}) => {
  await openBridge(page)
  const execute = (script: string) =>
    page.evaluate(async (script) => {
      const {pipe} = window.takeoverHost.api
      const plan = await pipe.validate({script})
      return (await pipe.execute({script, expectedRevision: plan.revision}))
        .objects
    }, script)
  const recipe = (name: string) =>
    readFileSync(resolve(__dirname, '../../pipe/' + name + '.pipe'), 'utf8')
  const {left, right} = await execute(recipe('multi-mesh'))
  const read = () =>
    page.evaluate(
      async (ids) =>
        Promise.all(
          ids.map((objectId) =>
            window.takeoverHost.api.modeling.inspect({
              objectId,
              topology: true,
            }),
          ),
        ),
      [left, right],
    )
  const before = await read()
  const targets = before.map((v, i) => ({
    objectId: [left, right][i],
    expectedInputHash: v.inputHash,
    expectedGeneration: v.topology!.mesh.generation,
    ops: [{op: 'createVertex', position: [2 + i, 2, 2]}],
  }))
  const expectedRevision = before[0].revision
  const invalid = await command('m25-bad', 'modeling.applyMulti', {
    expectedRevision,
    targets: [
      targets[0],
      {...targets[1], ops: [{op: 'bevel', edges: [999999], amount: 0.05}]},
    ],
  })
  expect(invalid.status).toBeGreaterThanOrEqual(400)
  expect((await read()).map((v) => v.inputHash)).toEqual(
    before.map((v) => v.inputHash),
  )
  const response = await command('m25-ok', 'modeling.applyMulti', {
    expectedRevision,
    targets,
  })
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  expect(
    response.body.result.results.map((v: {objectId: string}) => v.objectId),
  ).toEqual([left, right])
  const meshes = async () => (await read()).map((v) => v.topology!.mesh)
  expect((await meshes()).map((m) => m.vertices.length)).toEqual(
    before.map((v) => v.topology!.mesh.vertices.length + 1),
  )
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(meshes).toEqual(before.map((v) => v.topology!.mesh))
  const {plate} = await execute(
    'plate = solid(' + JSON.stringify(recipe('chamfer')) + ')',
  )
  const view = await page.evaluate(
    (objectId) =>
      window.takeoverHost.api.modeling.inspect({objectId, topology: true}),
    plate,
  )
  expect(view.topology!.diagnostics.solid).toBe(true)
})

test('M26 source layers survive Scene Pipe, stale HTTP input, save, reopen and translation', async ({
  page,
}) => {
  await openBridge(page)
  const original = await page.evaluate(async (base) => {
    const {modeling} = window.takeoverHost.api
    const views = []
    for (const [i, name] of ['Wall', 'Door', 'Window'].entries()) {
      const {objectId} = await modeling.create({
        base,
        name,
        position: {x: i * 4, y: 0, z: 0},
      })
      views.push(await modeling.inspect({objectId, topology: true}))
    }
    return views
  }, base)
  const [a, b, c] = original
  const inspect = () =>
    page.evaluate(
      (objectId) =>
        window.takeoverHost.api.modeling.inspect({objectId, topology: true}),
      a.objectId,
    )
  const pipe = (script: string) =>
    page.evaluate(async (script) => {
      const {pipe} = window.takeoverHost.api
      const plan = await pipe.validate({script})
      return pipe.execute({script, expectedRevision: plan.revision})
    }, script)
  await page.evaluate(
    (objectIds) => window.takeoverHost.api.selection.selectObjects({objectIds}),
    [a.objectId, b.objectId],
  )
  const active = 'wall = object(' + JSON.stringify(a.objectId) + ')\n'
  await pipe(
    active +
      'door = object(' +
      JSON.stringify(b.objectId) +
      ')\nmeshJoin([wall,door])',
  )
  const inner = await inspect()
  expect(inner.sources?.depth).toBe(1)
  await page.evaluate(
    (objectIds) => window.takeoverHost.api.selection.selectObjects({objectIds}),
    [a.objectId, c.objectId],
  )
  const guard = (v: typeof a) => ({
    objectId: v.objectId,
    expectedInputHash: v.inputHash,
    expectedGeneration: v.topology!.mesh.generation,
  })
  const second = await inspect()
  const join = (hash: string) =>
    command('m26-join-' + hash, 'modeling.apply', {
      ...guard(second),
      expectedRevision: second.revision,
      ops: [{op: 'join', targets: [{...guard(c), expectedInputHash: hash}]}],
    })
  const plan = await command('m30-join-preview', 'modeling.preflight', {
    ...guard(second),
    expectedRevision: second.revision,
    ops: [{op: 'join', targets: [guard(c)]}],
  })
  expect(plan.status, JSON.stringify(plan.body)).toBe(200)
  expect(plan.body.result.targets).toEqual([second.objectId, c.objectId])
  expect(plan.body.result.writes).toContain('scene:placements')
  expect((await inspect()).revision).toBe(second.revision)
  const stale = await join('stale')
  expect(stale.status).toBeGreaterThanOrEqual(400)
  expect((await inspect()).inputHash).toBe(inner.inputHash)
  const joined = await join(c.inputHash)
  expect(joined.status, JSON.stringify(joined.body)).toBe(200)
  const outer = await inspect()
  expect(outer.sources?.depth).toBe(2)
  expect(outer.sources!.units).toBeGreaterThan(inner.sources!.units)
  await page.evaluate(() =>
    sessionStorage.setItem(
      'takeover-modeling',
      JSON.stringify(window.takeoverHost.getCommittedSceneState()),
    ),
  )
  await openBridge(page)
  await expect
    .poll(async () => (await inspect().catch(() => undefined))?.inputHash)
    .toBe(outer.inputHash)
  await page.evaluate(async (objectId) => {
    const {objects, selection} = window.takeoverHost.api
    await objects.update({objectId, props: {position: {x: 3, y: 1, z: 0}}})
    await selection.selectObject({objectId})
  }, a.objectId)
  const moved = await inspect()
  const split = await command('m26-split', 'modeling.apply', {
    ...guard(moved),
    expectedRevision: moved.revision,
    ops: [{op: 'separate', mode: 'sources'}],
  })
  expect(split.status, JSON.stringify(split.body)).toBe(200)
  expect((await inspect()).inputHash).toBe(inner.inputHash)
  await pipe(active + 'meshSeparate(wall)')
  expect((await inspect()).inputHash).toBe(a.inputHash)
  const restored = await page.evaluate(() => {
    const {sheetsById} = window.takeoverHost.getCommittedSceneState()
    const scene = Object.entries(sheetsById).find(([id]) => id === 'Scene')?.[1]
    if (!scene) throw new Error('Missing committed Scene')
    const entries = Object.entries(scene.staticOverrides.byObject)
    const values = new Map<string, (typeof entries)[number][1]>(entries)
    return JSON.parse(String(values.get('Placements')!.list)).map(
      ({
        key,
        procedural,
      }: {
        key: string
        procedural: {sourceId?: string; uid: string}
      }) => ({
        position: values.get(key)!.position,
        sourceId: procedural.sourceId ?? procedural.uid,
        placementId: procedural.uid,
      }),
    )
  })
  expect(restored).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        sourceId: b.sourceId,
        placementId: expect.not.stringMatching(b.placementId!),
        position: expect.objectContaining({x: 7, y: 1}),
      }),
      expect.objectContaining({
        sourceId: c.sourceId,
        placementId: expect.not.stringMatching(c.placementId!),
        position: expect.objectContaining({x: 11, y: 1}),
      }),
    ]),
  )
})

test('M27 Scene Pipe knife cuts front and back in one history entry', async ({
  page,
}) => {
  await openBridge(page)
  const {objectId} = await page.evaluate(() =>
    window.takeoverHost.api.modeling.create({
      base: {id: 'box', kind: 'box', size: [1, 1, 1], anchor: 'bottomCenter'},
    }),
  )
  const inspect = () =>
    page.evaluate(
      (objectId) => window.takeoverHost.api.modeling.inspect({objectId}),
      objectId,
    )
  const before = await inspect()
  const script =
    'part = object(' +
    JSON.stringify(objectId) +
    ')\nmeshKnife(part, [[[-0.5,0.25,0.5],[0.1,0.6,0.5],[0.5,0.65,0.5]],[[-0.5,0.25,-0.5],[0.1,0.6,-0.5],[0.5,0.65,-0.5]]])'
  await page.evaluate(async (script) => {
    const {pipe} = window.takeoverHost.api
    const plan = await pipe.validate({script})
    return pipe.execute({script, expectedRevision: plan.revision})
  }, script)
  const after = await inspect()
  expect(after.modifiers).toHaveLength(before.modifiers.length + 2)
  expect(after.stats.triangles).toBeGreaterThan(before.stats.triangles)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect
    .poll(async () => (await inspect()).inputHash)
    .toBe(before.inputHash)
})

test('M30 centered door, chamfer and resize agree between inspector and HTTP', async ({
  page,
}) => {
  await openBridge(page)
  const wall = {...base, size: [6, 3, 0.35] as [number, number, number]}
  const uiId = await page.evaluate(async (base) => {
    const {modeling, selection} = window.takeoverHost.api
    const {objectId} = await modeling.create({name: 'Viewport wall', base})
    await selection.selectObject({objectId})
    return objectId
  }, wall)
  const inspect = () =>
    page.evaluate(
      (objectId) => window.takeoverHost.api.modeling.inspect({objectId}),
      uiId,
    )
  const saved = () =>
    page.evaluate(() =>
      JSON.stringify(window.takeoverHost.getCommittedSceneState()),
    )
  async function field(name: string, value: string) {
    const input = page.locator('input[name=' + name + ']')
    await expect(input).toHaveJSProperty('readOnly', false)
    const before = await saved()
    await input.focus()
    await input.selectText()
    await page.keyboard.insertText(value)
    await input.press('Enter')
    await expect.poll(saved).not.toBe(before)
    await expect(input).toHaveJSProperty('readOnly', false)
  }
  await page.locator('.cs-model-geometry > summary').click()
  await page
    .getByRole('button', {name: 'Add door', exact: true})
    .first()
    .click()
  const width = page.locator('input[name=cutWidth]')
  await expect(width).toHaveValue('1 m')
  await field('bevel', '0.04')
  const first = await inspect()
  await field('cutWidth', '1.2')
  const ui = await inspect()
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(width).toHaveValue('1 m')
  expect((await inspect()).inputHash).toBe(first.inputHash)
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect(width).toHaveValue('1.2 m')
  expect((await inspect()).inputHash).toBe(ui.inputHash)
  const created = await command('m30-create', 'modeling.create', {
    name: 'HTTP wall',
    base: wall,
  })
  expect(created.status, JSON.stringify(created.body)).toBe(200)
  const {
    objectId,
    revision: expectedRevision,
    inputHash: expectedInputHash,
  } = created.body.result
  const args = {
    objectId,
    expectedRevision,
    expectedInputHash,
    ops: [
      {
        op: 'append',
        modifier: {
          id: 'opening01',
          kind: 'rectOpening',
          enabled: true,
          face: {owner: 'box', role: 'front', cardinality: 'one'},
          width: 1,
          height: 2.25,
          centerX: 0,
          bottom: 0,
        },
      },
      {
        op: 'append',
        modifier: {id: 'bevel', kind: 'chamfer', enabled: true, width: 0.04},
      },
      {op: 'setParam', id: 'opening01', field: 'width', value: 1.2},
    ],
  }
  const before = await saved()
  const plan = await command('m30-plan', 'modeling.preflight', args)
  expect(plan.status, JSON.stringify(plan.body)).toBe(200)
  expect(plan.body.result).toMatchObject({
    scope: 'scene',
    targets: [objectId],
    reads: [objectId],
    writes: [objectId],
    revision: expectedRevision,
    inputHash: expectedInputHash,
    budget: ui.budget,
  })
  expect(await saved()).toBe(before)
  const applied = await command('m30-write', 'modeling.apply', args)
  expect(applied.status, JSON.stringify(applied.body)).toBe(200)
  const http = (await command('m30-view', 'modeling.inspect', {objectId})).body
    .result
  expect(http.modifiers).toEqual(ui.modifiers)
  expect(http.stats).toEqual(ui.stats)
  expect(http.inputHash).toBe(ui.inputHash)
  const query = {
    kind: 'edge' as const,
    owner: 'opening01',
    role: 'jambLeft',
    adjacent: 'front',
  }
  const edge = await command('m30-edge', 'modeling.features', {objectId, query})
  expect(edge.body.result.matches).toHaveLength(1)
  const viewport = await page.evaluate(
    ({objectId, query}) =>
      window.takeoverHost.api.modeling.features({objectId, query}),
    {objectId: uiId, query},
  )
  expect(edge.body.result.matches).toEqual(viewport.matches)
  expect((await command('m30-stale', 'modeling.apply', args)).status).toBe(409)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  expect(
    (await command('m30-original', 'modeling.inspect', {objectId})).body.result
      .inputHash,
  ).toBe(expectedInputHash)
})

test('M30 preview a linked opening in Workbench, reload it and change the source', async ({
  page,
}) => {
  await openBridge(page)
  const objectId = await page.evaluate(
    async (base) => {
      const {modeling, selection} = window.takeoverHost.api
      const {objectId} = await modeling.create({base})
      await selection.selectObject({objectId})
      return objectId
    },
    {...base, size: [6, 3, 0.35] as [number, number, number]},
  )
  const button = (name: string) =>
    page.getByRole('button', {name, exact: true}).first()
  await page.locator('.cs-model-geometry > summary').click()
  await button('Add door').click()
  const width = page.locator('input[name=cutWidth]')
  await expect(width).toHaveValue('1 m')
  await button('Geometry filters and expressions').click()
  await page.getByLabel('Target ID', {exact: true}).first().click()
  await page.getByRole('option', {name: 'opening01'}).click()
  await page.getByPlaceholder('box.width / 2').fill('box.width / 5')
  await button('Preview value').click()
  await expect(page.locator('.cs-semantic [aria-live]')).toContainText('1.2 m')
  await expect(width).toHaveValue('1 m')
  await button('Apply expression').click()
  await expect(width).toHaveValue('1.2 m')
  await expect(width).toHaveJSProperty('readOnly', true)
  await page.evaluate(() =>
    sessionStorage.setItem(
      'takeover-modeling',
      JSON.stringify(window.takeoverHost.getCommittedSceneState()),
    ),
  )
  await openBridge(page)
  const inspect = () =>
    page.evaluate(
      (objectId) => window.takeoverHost.api.modeling.inspect({objectId}),
      objectId,
    )
  await expect
    .poll(
      async () => (await inspect().catch(() => undefined))?.bindings?.length,
    )
    .toBe(1)
  const wall = await inspect()
  const args = {
    objectId,
    expectedRevision: wall.revision,
    expectedInputHash: wall.inputHash,
    ops: [{op: 'setParam', id: 'box', field: 'width', value: 7}],
  }
  const plan = await command('m30-linked-plan', 'modeling.preflight', args)
  expect(plan.body.result.reads).toContain(objectId + '/box.width')
  const changed = await command('m30-linked-edit', 'modeling.apply', args)
  expect(changed.status, JSON.stringify(changed.body)).toBe(200)
  expect((await inspect()).modifiers).toEqual(
    expect.arrayContaining([
      expect.objectContaining({id: 'opening01', width: 1.4}),
    ]),
  )
})
