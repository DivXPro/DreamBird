import {expect, test, type Page, type Locator} from '@playwright/test'
import {captureFailedModel} from '../devEnv/modeling-evidence'

test.afterEach(captureFailedModel)

test('editable mesh creates a point and preserves it through history and reload', async ({
  page,
}) => {
  await open(page)
  await emptyMeshFixture(page)
  await expect.poll(() => saved(page)).toContain('editable')
  await page.locator('[data-tool-menu=modeling]').click()
  await page.locator('[data-command="mesh.editableTopology"]').click()
  const panel = page.locator('[data-editable-topology]')
  await expect(panel).toBeVisible()
  await panel.getByLabel('X', {exact: true}).fill('2')
  await panel.getByRole('button', {name: 'Add point'}).click()
  await expect(panel).toHaveCount(0)
  await expect.poll(() => saved(page)).toContain('\\"position\\":[2,0,0]')
  const edited = await saved(page)
  expect(edited).toContain('vertices')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).not.toEqual(edited)
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect.poll(() => saved(page)).toEqual(edited)
  await page.evaluate(
    (state) => sessionStorage.setItem('takeover-modeling', state),
    edited,
  )
  await open(page)
  expect(await saved(page)).toEqual(edited)
})

test('editable points support transform and duplicate shortcuts', async ({
  page,
}) => {
  await open(page)
  await emptyMeshFixture(page)
  await expect.poll(() => saved(page)).toContain('editable')
  await command(page, 'modeling', 'mesh.editableTopology')
  const panel = page.locator('[data-editable-topology]')
  await panel.getByRole('button', {name: 'Add point'}).click()
  await expect(panel).toHaveCount(0)
  await command(page, 'modeling', 'mesh.editableTopology')
  await panel.getByLabel('X', {exact: true}).fill('1')
  await panel.getByRole('button', {name: 'Add point'}).click()
  await expect(panel).toHaveCount(0)
  await page.keyboard.press('a')
  const count = page.locator('.cs-selection-count')
  await expect(count).toHaveText('2')
  for (const [key, value] of [
    ['g', 'x1'],
    ['r', 'z90'],
    ['s', '2'],
    ['Shift+d', 'y1'],
  ] as const) {
    await page.keyboard.press(key)
    await page.keyboard.type(value)
    const gesture = page.locator('[data-model-panel][data-gesture]')
    await expect(gesture).toHaveAttribute('data-status', 'ready')
    await page.keyboard.press('Enter')
    await expect(gesture).toHaveCount(0)
    await expect(count).toHaveText('2')
  }
  const state = await saved(page)
  expect(state).toContain('editable')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).not.toEqual(state)
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect.poll(() => saved(page)).toEqual(state)
})

const fixture = '/src/testFixtures/takeover.html'
const box = 'Parametric box'
async function open(page: Page, enabled = true) {
  await page.goto(fixture + (enabled ? '?modeling' : ''))
  await page.waitForFunction(() => Boolean(window.takeoverHost))
  await page.evaluate(() => window.takeoverHost.api.ready)
  await expect(page.locator('.cs-first-screen')).toHaveCount(0, {
    timeout: 60_000,
  })
}
async function command(page: Page, menu: string, id: string) {
  await page.locator(`[data-tool-menu="${menu}"]`).click()
  await page
    .locator(`[data-tool-menu-content="${menu}"] [data-command="${id}"]`)
    .click()
}
function add(page: Page) {
  return command(page, 'add', 'add.box')
}
async function expectNoBox(page: Page) {
  await page.locator('[data-tool-menu=add]').click()
  await expect(page.locator('[data-tool-menu-content=add]')).toBeVisible()
  await expect(page.locator('[data-command="add.box"]')).toHaveCount(0)
  await page.keyboard.press('Escape')
}
async function choose(
  control: Locator,
  value: string | {label: string} | {index: number},
  count?: number,
) {
  await control.click()
  const list = control.page().locator('[data-slot=select-content][data-open]')
  const items = list.getByRole('option')
  if (count !== undefined) await expect(items).toHaveCount(count)
  const option =
    typeof value === 'string'
      ? list.locator(`[role=option][data-value="${value}"]`)
      : 'label' in value
        ? list.getByRole('option', {name: value.label, exact: true})
        : items.nth(value.index)
  await option.click()
  await expect(list).toBeHidden()
}
async function checkOptions(control: Locator, expected: number | string) {
  await control.click()
  const page = control.page()
  const options = page
    .locator('[data-slot=select-content][data-open]')
    .getByRole('option')
  if (typeof expected === 'number') await expect(options).toHaveCount(expected)
  else await expect(options.first()).toHaveAttribute('data-value', expected)
  await page.keyboard.press('Escape')
  await expect(options).toHaveCount(0)
}
function select(page: Page) {
  return page
    .locator('[data-header]')
    .filter({has: page.getByText(box, {exact: true})})
    .click()
}
async function expandGeometry(page: Page) {
  const geometry = page.locator('.cs-model-geometry')
  await expect(geometry).toBeVisible()
  if (!(await geometry.evaluate((section) => section.hasAttribute('open'))))
    await geometry.locator('summary').click()
}
function width(page: Page) {
  return page.locator('input[name=width]')
}
function saved(page: Page) {
  return page.evaluate(() =>
    JSON.stringify(window.takeoverHost.getCommittedSceneState()),
  )
}

test('M23 E03 E05 mixed face and attached wire transform and delete in one undo', async ({
  page,
}) => {
  await open(page)
  const {objectId} = await page.evaluate(() =>
    window.takeoverHost.api.modeling.create({base: {kind: 'mesh'}}),
  )
  const inspect = () =>
    page.evaluate(
      (objectId) =>
        window.takeoverHost.api.modeling.inspect({objectId, topology: true}),
      objectId,
    )
  const empty = await inspect()
  await page.evaluate(
    ({objectId, empty}) =>
      window.takeoverHost.api.modeling.apply({
        objectId,
        expectedRevision: empty.revision,
        expectedInputHash: empty.inputHash,
        expectedGeneration: empty.topology!.mesh.generation,
        ops: [
          ...[
            [0, 0, 0],
            [2, 0, 0],
            [2, 1, 0],
            [0, 1, 0],
          ].map((position) => ({op: 'createVertex' as const, position})),
          {op: 'fill', vertices: [1, 2, 3, 4]},
          {op: 'createVertex', position: [0, 0, 1]},
          {op: 'connect', vertices: [1, 10]},
          {
            op: 'transform',
            selection: {vertices: [1], edges: [11], faces: [9]},
            matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1],
          },
        ],
      }),
    {objectId, empty},
  )
  const before = await inspect()
  expect(
    before.topology!.mesh.vertices.find((v) => v.id === 1)?.position,
  ).toEqual([1, 0, 0])
  expect(
    before.topology!.mesh.edges.find((e) => e.id === 11)?.vertices,
  ).toEqual([1, 10])
  await page.evaluate(
    ({objectId, before}) =>
      window.takeoverHost.api.modeling.apply({
        objectId,
        expectedRevision: before.revision,
        expectedInputHash: before.inputHash,
        expectedGeneration: before.topology!.mesh.generation,
        ops: [
          {
            op: 'delete',
            mode: 'vertices',
            selection: {vertices: [1], edges: [11], faces: [9]},
          },
        ],
      }),
    {objectId, before},
  )
  expect((await inspect()).topology!.mesh.vertices).toHaveLength(0)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect
    .poll(async () => (await inspect()).topology!.mesh)
    .toEqual(before.topology!.mesh)
})

test('M23 E10 convert a legacy box, reopen and restore the original stack', async ({
  page,
}) => {
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const original = await saved(page)
  const reopen = async (state: string) => {
    await page.evaluate(
      (data) => sessionStorage.setItem('takeover-modeling', data),
      state,
    )
    await open(page)
    await select(page)
    expect(await saved(page)).toEqual(state)
  }
  await reopen(original)
  await command(page, 'modeling', 'mesh.convert')
  await action(page, 'Convert to editable mesh').click()
  await expect.poll(() => saved(page)).toContain('editableSource')
  const converted = await saved(page)
  await reopen(converted)
  await command(page, 'modeling', 'mesh.convert')
  await action(page, 'Restore original modifier stack').click()
  await expect.poll(() => saved(page)).toEqual(original)
  await expandGeometry(page)
  await width(page).fill('2')
  await width(page).press('Enter')
  await expect(width(page)).toHaveValue('2 m')
})

test('native box edits, history, serialization, reload and read-only rendering', async ({
  page,
}) => {
  let loads = 0
  page.on('request', (request) => {
    if (request.url().endsWith('/kernel.wasm')) loads++
  })
  await open(page)
  expect(loads).toBe(0)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  expect(loads).toBe(1)
  const initial = await saved(page)
  const errors = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const objectId = 'model:Parametric box'
    const results = await Promise.allSettled([
      api.objects.update({objectId, props: {modelingDocument: '{}'}}),
      api.keyframes.set({
        objectId,
        propPath: ['modelingDocument'],
        at: 0,
        value: 10,
      }),
    ])
    return results.map((r) =>
      r.status === 'rejected' ? r.reason.code : 'allowed',
    )
  })
  expect(errors).toEqual(['INVALID_ARGUMENT', 'INVALID_ARGUMENT'])
  expect(initial).toContain('modelingDocument')
  expect(initial).not.toContain('triangleToFace')
  // Sample the region occupied by the wider preview, clear of the
  // animated selection outline and the inspector. Wait for R3F to draw first.
  const frame = async () => {
    const area = (await page.locator('.cs-editor canvas').boundingBox())!
    const pixels = await page.screenshot({
      clip: {
        x: Math.floor(area.x + area.width / 2 + area.height * 0.18),
        y: Math.floor(area.y + area.height * 0.55),
        width: 24,
        height: 24,
      },
    })
    return pixels.toString('base64')
  }
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  )
  const original = await frame()
  await expandGeometry(page)
  await width(page).fill('4')
  await expect.poll(async () => (await frame()) !== original).toBe(true)
  expect(await saved(page)).toEqual(initial)
  await width(page).press('Escape')
  await expect.poll(async () => (await frame()) === original).toBe(true)
  await expect(width(page)).toHaveValue('1 m')
  await expandGeometry(page)
  await width(page).fill('4')
  await width(page).press('Enter')
  await expect.poll(() => saved(page)).not.toEqual(initial)
  const edited = await saved(page)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(width(page)).toHaveValue('1 m')
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect(width(page)).toHaveValue('4 m')
  await page.evaluate(() => window.takeoverHost.setReadOnly(true))
  await expect(width(page)).toHaveJSProperty('readOnly', true)
  await page.evaluate(
    (state) => sessionStorage.setItem('takeover-modeling', state),
    edited,
  )
  await open(page, false)
  await expectNoBox(page)
  await select(page)
  await expect(width(page)).toHaveValue('4 m')
  await expect(width(page)).toHaveJSProperty('readOnly', true)
  await open(page)
  await select(page)
  await expect(width(page)).toHaveValue('4 m')
  await expect(width(page)).toHaveJSProperty('readOnly', false)
  const bounds = (await width(page).boundingBox())!
  const x = bounds.x + 50,
    y = bounds.y + 12
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 70, y, {steps: 10})
  await page.mouse.up()
  await expect(width(page)).not.toHaveValue('4 m')
  await expect(width(page)).toHaveJSProperty('readOnly', false)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(width(page)).toHaveValue('4 m')
})

test('a failed WASM fetch cannot commit a placement and retry starts a fresh worker', async ({
  page,
}) => {
  await page.route('**/kernel.wasm', (route) => route.abort())
  await open(page)
  const before = await saved(page)
  await add(page)
  const failure = page.getByRole('alertdialog')
  await failure.getByRole('button', {name: 'Close'}).click()
  await expect(failure).toBeHidden()
  expect(await saved(page)).toBe(before)
  await page.unroute('**/kernel.wasm')
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(width(page)).toHaveCount(0)
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await select(page)
  await expect(width(page)).toHaveValue('1 m')
})

test('a future solid is preserved as a read-only placeholder', async ({
  page,
}) => {
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const future = (await saved(page)).replace('solid-v1', 'solid-v2')
  await page.evaluate(
    (state) => sessionStorage.setItem('takeover-modeling', state),
    future,
  )
  await open(page)
  await select(page)
  await expect(page.getByText(/Unsupported model format/)).toBeVisible()
  await expect(width(page)).toHaveCount(0)
  expect(await saved(page)).toContain('solid-v2')
})

// Quick tools can have the same name. These tests edit the inspector inputs.
function inspectorAction(page: Page, name: string) {
  return page
    .getByTestId('DetailPanel-Object')
    .getByRole('button', {name, exact: true})
}
function action(page: Page, name: string) {
  return page.getByRole('button', {name, exact: true})
}
function meshMode(page: Page, key: string) {
  return page.locator(`[data-solid-tools] [aria-keyshortcuts="${key}"]`)
}
async function selectMeshMode(page: Page, key: string) {
  const toggle = meshMode(page, 'Tab')
  await expect(toggle).toBeEnabled()
  if ((await toggle.getAttribute('aria-label')) === 'Edit mode')
    await toggle.click()
  const mode = meshMode(page, key)
  await mode.click()
  await expect(mode).toHaveAttribute('aria-pressed', 'true')
}
async function draw(page: Page, points: number[][]) {
  const grid = page.locator('.cs-sketch svg')
  await expect(grid).toBeVisible()
  for (const [x, z] of points) {
    const pixel = await grid.evaluate(
      (svg, [x, z]) => {
        const p = new DOMPoint(300 + x * 60, 180 + z * 60).matrixTransform(
          (svg as SVGSVGElement).getScreenCTM()!,
        )
        return {x: p.x, y: p.y}
      },
      [x, z],
    )
    await page.mouse.click(pixel.x, pixel.y)
  }
}

test('draw a wall, pick its front, edit the opening, undo, reload and disable it', async ({
  page,
}) => {
  await open(page)
  await command(page, 'add', 'add.sketch')
  await draw(page, [
    [-2, 0],
    [2, 0.25],
  ])
  await action(page, 'Extrude').click()
  await expect(width(page)).toHaveValue('4 m')
  await selectMeshMode(page, '3')
  const viewport = (await page.locator('.cs-editor canvas').boundingBox())!
  await page.mouse.click(
    viewport.x + viewport.width * 0.5,
    viewport.y + viewport.height * 0.44,
  )
  await expect(meshMode(page, '3')).toHaveAttribute('aria-pressed', 'true')
  await expandGeometry(page)
  await action(page, 'Add door').click()
  const field = page.locator('input[name=cutWidth]')
  await expect(field).toHaveValue('1 m')
  await expect(field).toHaveJSProperty('readOnly', false)
  const before = await saved(page)
  await field.fill('4')
  await field.press('Enter')
  await expect(page.getByRole('alert')).toContainText('Check the dimensions')
  expect(await saved(page)).toEqual(before)
  // Focus strips the suffix. Select the resulting number before replacing it.
  await field.focus()
  await expect(field).toHaveValue('1')
  await field.selectText()
  await page.keyboard.insertText('1.2')
  await expect(field).toHaveValue('1.2')
  await field.press('Enter')
  await expect.poll(() => saved(page)).not.toEqual(before)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(field).toHaveValue('1 m')
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect(field).toHaveValue('1.2 m')
  await page.evaluate(
    (state) => sessionStorage.setItem('takeover-modeling', state),
    await saved(page),
  )
  await open(page)
  await select(page)
  await expect(field).toHaveValue('1.2 m')
  const handle = page.locator('circle[data-handle=width]')
  await handle.scrollIntoViewIfNeeded()
  const start = (await handle.boundingBox())!
  const x = start.x + start.width / 2,
    y = start.y + start.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 18, y, {steps: 5})
  await page.mouse.up()
  await expect(field).toHaveValue('2.2 m')
  await expect(field).toHaveJSProperty('readOnly', false)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(field).toHaveValue('1.2 m')
  const toggle = page.getByRole('checkbox', {name: 'Opening', exact: true})
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await action(page, 'Remove').click()
  await expandGeometry(page)
  await action(page, 'Add window').click()
  await expect(page.locator('input[name=bottom]')).toHaveValue('0.9 m')
})

test('reject a crossing without writing history and edit a concave footprint', async ({
  page,
}) => {
  await open(page)
  const before = await saved(page)
  await command(page, 'add', 'add.sketch')
  await action(page, 'Polygon').click()
  await draw(page, [
    [-2, -1],
    [0, 1],
    [0, -1],
    [-2, 1],
  ])
  await action(page, 'Extrude').click()
  await expect(page.getByRole('alert')).toContainText('Check the dimensions')
  await expect(page.locator('.cs-sketch [data-crossing]')).toHaveCount(2)
  expect(await saved(page)).toEqual(before)
  await action(page, 'Cancel').click()
  await command(page, 'add', 'add.sketch')
  await action(page, 'Polygon').click()
  await draw(page, [
    [-2, -1],
    [0, -1],
    [0, 0],
    [-1, 0],
    [-1, 1],
    [-2, 1],
  ])
  await action(page, 'Extrude').click()
  await action(page, 'Edit footprint').click()
  await expect(page.locator('.cs-sketch circle')).toHaveCount(6)
  await draw(page, [[-1, -1]])
  await expect(page.locator('.cs-sketch circle')).toHaveCount(7)
  await action(page, 'Extrude').click()
  await expect(page.locator('.cs-sketch')).toHaveCount(0)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await action(page, 'Edit footprint').click()
  await expect(page.locator('.cs-sketch circle')).toHaveCount(6)
})

test('draw on the ground, reorder openings, reject an overlap and restore the wall', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  const initial = await saved(page)
  await command(page, 'add', 'add.sketch')
  await action(page, 'Draw in viewport').click()
  const viewport = page.locator('.cs-sketch[data-viewport] svg')
  await expect(viewport).toBeVisible()
  const area = (await viewport.boundingBox())!
  await page.mouse.click(area.x + area.width * 0.5, area.y + area.height * 0.22)
  await expect(viewport.locator('[data-point]')).toHaveCount(0)
  for (const [x, y] of [
    [165, 215],
    [410, 229],
  ]) {
    await page.mouse.click(
      area.x + (area.width * x) / 600,
      area.y + (area.height * y) / 360,
    )
  }
  await expect(viewport.locator('[data-point]')).toHaveCount(2)
  await expect(viewport.locator('polygon')).toHaveCount(2)
  expect(await saved(page)).toEqual(initial)
  await action(page, 'Extrude').click()
  await expect(width(page)).toHaveValue('5 m')
  const scene = JSON.parse(await saved(page)).sheetsById.Scene.staticOverrides
    .byObject
  expect(JSON.parse(scene.Placements.list)[0].position).toEqual({
    x: -0.5,
    y: 0,
    z: -0.125,
  })
  await expandGeometry(page)
  await action(page, 'Add door').click()
  await expandGeometry(page)
  await action(page, 'Add window').click()
  const list = page.getByRole('combobox', {name: 'Opening'})
  await expect(list).toHaveAttribute('data-value', 'opening02')
  const offset = page.locator('input[name=centerX]')
  await expect(offset).toHaveValue('1.1 m')
  const before = await saved(page)
  await offset.focus()
  await expect(offset).toHaveValue('1.1')
  await offset.selectText()
  await page.keyboard.insertText('0')
  await offset.press('Enter')
  await expect(page.getByRole('alert')).toContainText('1 mm')
  expect(await saved(page)).toEqual(before)
  await action(page, 'Move opening up').click()
  await checkOptions(list, 'opening02')
  await expect(list).toBeEnabled()
  await expect(list).toHaveAttribute('data-value', 'opening02')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await checkOptions(list, 'opening01')
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await checkOptions(list, 'opening02')
  await expect(list).toBeEnabled()
  await choose(list, 'opening01')
  await expect(offset).toHaveValue('0 m')
  const toggle = page.getByRole('checkbox', {name: 'Opening', exact: true})
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect(toggle).toBeEnabled()
  await page.evaluate(
    (state) => sessionStorage.setItem('takeover-modeling', state),
    await saved(page),
  )
  await open(page)
  await select(page)
  await expect(list).toHaveAttribute('data-value', 'opening02')
  await expect(offset).toHaveValue('1.1 m')
  await choose(list, 'opening01')
  await expect(toggle).not.toBeChecked()
  await action(page, 'Remove').click()
  await expect(list).toHaveCount(0)
  await expect(offset).toHaveValue('1.1 m')
  await expect(toggle).toBeChecked()
})

test('push a face, move a door in the viewport, cancel a drag and reopen the chamfered wall', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await command(page, 'add', 'add.sketch')
  await draw(page, [
    [-2, 0],
    [2, 0.25],
  ])
  await action(page, 'Extrude').click()
  const depth = page.locator('input[name=depth]')
  const bevel = page.locator('input[name=bevel]')
  const offset = page.locator('input[name=centerX]')
  await expect(depth).toHaveValue('0.25 m')
  async function push() {
    await selectMeshMode(page, '3')
    await page.mouse.click(720, 395)
    await action(page, 'Push/pull').click()
  }
  await push()
  await page.locator('[name=pushDistance]').fill('0.4')
  await action(page, 'Apply').click()
  await expect(page.locator('.cs-direct')).toHaveCount(0)
  await expect(depth).toHaveValue('0.65 m')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(depth).toHaveValue('0.25 m')
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect(depth).toHaveValue('0.65 m')
  await push()
  const tip = (await page
    .locator('[data-tool=push] circle')
    .last()
    .boundingBox())!
  await page.mouse.move(tip.x + tip.width / 2, tip.y + tip.height / 2)
  await page.mouse.down()
  await page.mouse.move(tip.x + tip.width / 2, tip.y + tip.height / 2 - 35, {
    steps: 4,
  })
  await page.mouse.up()
  await expect(page.locator('.cs-direct')).toHaveCount(0)
  await expect(depth).not.toHaveValue('0.65 m')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(depth).toHaveValue('0.65 m')
  await expandGeometry(page)
  await action(page, 'Add door').click()
  async function drag(cancel: boolean) {
    await action(page, 'Drag opening').click()
    const rect = (await page.locator('[data-tool=move]').boundingBox())!
    const x = rect.x + rect.width / 2,
      y = rect.y + rect.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 65, y, {steps: 6})
    await expect(offset).not.toHaveValue('0 m')
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
    await expect(page.locator('.cs-direct')).toHaveCount(0)
  }
  await expect(offset).toHaveValue('0 m')
  await expect(offset).toHaveJSProperty('readOnly', false)
  const before = await saved(page)
  await drag(true)
  await expect(offset).toHaveValue('0 m')
  expect(await saved(page)).toEqual(before)
  await drag(false)
  await expect(offset).toHaveValue('0.4 m')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(offset).toHaveValue('0 m')
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect(offset).toHaveValue('0.4 m')
  async function setBevel(value: string) {
    await expect(bevel).toHaveJSProperty('readOnly', false)
    await bevel.focus()
    await bevel.selectText()
    await page.keyboard.insertText(value)
    await expect(bevel).toHaveValue(value)
    await bevel.press('Enter')
  }
  await setBevel('0.1')
  await expect(bevel).toHaveValue('0.1 m')
  await expect(bevel).toHaveJSProperty('readOnly', false)
  const state = await saved(page)
  expect(state).toContain('chamfer')
  await setBevel('0.4')
  await expect(page.getByRole('alert')).toBeVisible()
  expect(await saved(page)).toEqual(state)
  await page.evaluate(
    (s) => sessionStorage.setItem('takeover-modeling', s),
    state,
  )
  await open(page)
  await select(page)
  await expect(bevel).toHaveValue('0.1 m')
  await expect(offset).toHaveValue('0.4 m')
  await expect(depth).toHaveValue('0.65 m')
})

test('pick an existing wall as a work plane and persist the normal as object rotation', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await command(page, 'add', 'add.sketch')
  await draw(page, [
    [-2, 0],
    [2, 0.25],
  ])
  await action(page, 'Extrude').click()
  await expect(width(page)).toHaveValue('4 m')
  await command(page, 'add', 'add.sketch')
  await action(page, 'Draw in viewport').click()
  const plane = page.getByRole('combobox', {name: 'Work plane'})
  await choose(plane, 'pick')
  await page.mouse.click(555, 385)
  await expect(action(page, 'Pick surface')).toBeVisible()
  await page.mouse.move(720, 155)
  await expect(page.locator('[data-snap=geometry]')).toHaveCount(1)
  await page.keyboard.down('Alt')
  await page.mouse.move(721, 155)
  await expect(page.locator('[data-snap=geometry]')).toHaveCount(0)
  await page.keyboard.up('Alt')
  await page.mouse.click(517, 310)
  await page.mouse.click(625, 478)
  await page.locator('[data-sketch-settings] [name=sketchHeight]').fill('0.35')
  await action(page, 'Extrude').click()
  await expect(page.locator('.cs-sketch')).toHaveCount(0)
  const state = await saved(page)
  const objects = JSON.parse(state).sheetsById.Scene.staticOverrides.byObject
  const list = JSON.parse(objects.Placements.list)
  expect(list[1].position.z).toBeCloseTo(0.125, 5)
  expect(objects[list[1].key].rotation.x).toBeCloseTo(Math.PI / 2)
  expect(objects[list[1].key].modelingParams.height).toBeCloseTo(0.35)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect
    .poll(
      async () =>
        JSON.parse(
          JSON.parse(await saved(page)).sheetsById.Scene.staticOverrides
            .byObject.Placements.list,
        ).length,
    )
    .toBe(1)
})

test('split a picked edge, displace a welded vertex and restore the stack', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await command(page, 'add', 'add.sketch')
  await draw(page, [
    [-2, 0],
    [2, 0.25],
  ])
  await action(page, 'Extrude').click()
  await expect(width(page)).toHaveValue('4 m')
  await selectMeshMode(page, '2')
  await page.mouse.click(720, 395)
  await action(page, 'Split edge').click()
  const first = page.locator('[data-modifier="op1"]')
  await expect(first).toHaveCount(1)
  await selectMeshMode(page, '1')
  await page.mouse.click(720, 395)
  await page.getByLabel('ΔZ').fill('0.1')
  await inspectorAction(page, 'Move selection').click()
  const second = page.locator('[data-modifier="op2"]')
  await expect(second.getByRole('checkbox')).toBeEnabled()
  const state = await saved(page)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(second).toHaveCount(0)
  await expect(first.getByRole('checkbox')).toBeEnabled()
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect(second).toHaveCount(1)
  await page.evaluate(
    (data) => sessionStorage.setItem('takeover-modeling', data),
    state,
  )
  await open(page)
  await select(page)
  await expect(second.getByRole('checkbox')).toBeEnabled()
  await second.getByRole('checkbox').uncheck()
  await expect(second.getByRole('checkbox')).not.toBeChecked()
  await modifierCommand(page, 'Remove', 'op2')
  await expect(second).toHaveCount(0)
  await expect(first).toHaveCount(1)
})
test('combine two native solids and undo a snapshot boolean', async ({
  page,
}) => {
  await open(page)
  await add(page)
  const gaps = await page
    .locator('.cs-model-inspector')
    .evaluate((inspector) => {
      const rects = [
        inspector.previousElementSibling!,
        ...inspector.children,
      ].map((element) => element.getBoundingClientRect())
      return rects.slice(1).map((rect, index) => rect.top - rects[index].bottom)
    })
  for (const gap of gaps) expect(gap).toBeCloseTo(8, 1)
  await expect(width(page)).toHaveValue('1 m')
  await add(page)
  const stack = page.locator('.cs-modifier-stack')
  await expect(stack.locator('.cs-property-section-title')).toHaveText(
    'Modifiers',
  )
  await expect(stack.locator('.cs-property-section-count')).toHaveText('0')
  await expect(stack.locator('[data-boolean-tools]')).toHaveCount(0)
  await expect(stack).not.toHaveAttribute('open', '')
  await addModifier(page, 'Boolean')
  await expect(stack).toHaveAttribute('open', '')
  await expect(stack.locator('[data-boolean-tools]')).toBeVisible()
  await expect(stack.locator('.cs-property-section-count')).toHaveText('0')
  const tools = page.getByRole('combobox', {name: 'Tool solid'})
  const operations = page.getByRole('radiogroup', {name: 'Boolean'})
  const difference = operations.getByRole('radio', {name: 'Difference'})
  await expect(difference).toBeChecked()
  await difference.click()
  await expect(difference).toBeChecked()
  await difference.press('ArrowRight')
  await expect(operations.getByRole('radio', {name: 'Union'})).toBeChecked()
  await expect(operations.getByRole('radio', {checked: true})).toHaveCount(1)
  await choose(tools, {index: 1}, 2)
  const op = page.locator('[data-modifier="op1"]')
  await expect(op).toContainText('Union')
  await expect(stack.locator('.cs-property-section-count')).toHaveText('1')
  await expect(op).toHaveAttribute('data-property-item', '')
  await expect(page.locator('[data-property-section="geometry"]')).toBeVisible()
  await expect(
    page.locator('[data-property-section="constraints"]'),
  ).toBeVisible()
  await op.getByRole('button', {name: /Edit parameters/}).click()
  await expect(
    op.getByRole('radio', {name: 'Union', exact: true}),
  ).toBeChecked()
  await expect(op.locator('.cs-boolean-buttons svg')).toHaveCount(3)
  await expect(op.getByRole('checkbox')).toBeEnabled()
  expect(await saved(page)).toContain('triangles')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(op).toHaveCount(0)
})

test('multi-pick two corners, bevel a crease and extrude a flat inset', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await command(page, 'add', 'add.sketch')
  await draw(page, [
    [-2, 0],
    [2, 0.25],
  ])
  await action(page, 'Extrude').click()
  await expect(width(page)).toHaveValue('4 m')
  const op = page.locator('[data-modifier=op1] input')
  const undo = async () => {
    await page.evaluate(() => window.takeoverHost.api.history.undo())
    await expect(op).toHaveCount(0)
    await expect(meshMode(page, 'Tab')).toBeEnabled()
  }
  await selectMeshMode(page, '1')
  await page.mouse.click(520, 230)
  await page.keyboard.down('Shift')
  await page.mouse.click(920, 230)
  await page.keyboard.up('Shift')
  await expect(page.locator('.cs-selection-count')).toHaveText('2')
  await page.getByLabel('ΔY').fill('0.2')
  await inspectorAction(page, 'Move selection').click()
  await expect(op).toBeEnabled()
  await undo()
  await selectMeshMode(page, '2')
  await page.mouse.click(720, 215)
  await action(page, 'Bevel edge').click()
  await expect(op).toBeEnabled()
  await undo()
  await selectMeshMode(page, '3')
  await page.mouse.click(720, 395)
  await page.locator('input[name=inset]').fill('0.25')
  await page.locator('input[name=raise]').fill('0')
  await inspectorAction(page, 'Inset / Extrude').click()
  await expect(op).toBeEnabled()
  await selectMeshMode(page, '3')
  await page.mouse.click(720, 395)
  await page.locator('input[name=inset]').fill('0')
  await page.locator('input[name=raise]').fill('0.3')
  await inspectorAction(page, 'Inset / Extrude').click()
  await expect(page.locator('[data-modifier=op2] input')).toBeEnabled()
  const state = await saved(page)
  await page.evaluate(
    (data) => sessionStorage.setItem('takeover-modeling', data),
    state,
  )
  await open(page)
  await select(page)
  await expect(page.locator('[data-modifier=op2] input')).toBeEnabled()
})
test('linked boolean refreshes on tool movement and restores after undo without a second transaction', async ({
  page,
}) => {
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  await add(page)
  await addModifier(page, 'Boolean')
  const tools = page.getByRole('combobox', {name: 'Tool solid'})
  await page.getByRole('checkbox', {name: 'Link tool'}).check()
  await choose(tools, {index: 1}, 2)
  const freeze = action(page, 'Freeze current tool geometry')
  await more(page)
  await expect(freeze).toBeEnabled()
  await page.keyboard.press('Escape')
  const before = await saved(page)
  const entries = JSON.parse(
    JSON.parse(before).sheetsById.Scene.staticOverrides.byObject.Placements
      .list,
  )
  await page.evaluate(
    (data) => sessionStorage.setItem('takeover-modeling', data),
    before,
  )
  await open(page)
  const target = page.locator('[data-header]').filter({
    has: page.getByText(entries[1].key, {exact: true}),
  })
  await target.click()
  await more(page)
  await expect(freeze).toBeEnabled()
  await page.keyboard.press('Escape')
  await page.evaluate(() =>
    window.takeoverHost.api.objects.delete({objectId: 'model:Parametric box'}),
  )
  const missing = page.getByText('Tool missing. Using the saved snapshot.')
  await expect(missing).toBeVisible()
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(
    page
      .locator('[data-header]')
      .filter({has: page.getByText(box, {exact: true})}),
  ).toHaveCount(1)
  await more(page)
  await expect(freeze).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(missing).toHaveCount(0)
  await page.evaluate(
    (position) =>
      window.takeoverHost.api.objects.update({
        objectId: 'model:Parametric box',
        props: {position},
      }),
    entries[1].position,
  )
  await expect(page.getByRole('alert')).toContainText(
    'Linked result unavailable',
  )
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(page.getByRole('alert')).toHaveCount(0)
  await more(page)
  await expect(freeze).toBeEnabled()
  await page.keyboard.press('Escape')
  await modifierCommand(page, 'Freeze current tool geometry')
  await expect(freeze).toHaveCount(0)
  await expect(page.locator('[data-modifier=op1] input')).toBeEnabled()
})

test('weld two corners, bevel adjacent edges and reopen a loop cut', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await command(page, 'add', 'add.sketch')
  await draw(page, [
    [-2, 0],
    [2, 0.25],
  ])
  await action(page, 'Extrude').click()
  await expect(width(page)).toHaveValue('4 m')
  const op = page.locator('[data-modifier=op1]')
  const addPick = async (x: number, y: number) => {
    await page.keyboard.down('Shift')
    await page.mouse.click(x, y)
    await page.keyboard.up('Shift')
  }
  const undo = async () => {
    await expect(op.getByRole('checkbox')).toBeEnabled()
    await page.evaluate(() => window.takeoverHost.api.history.undo())
    await expect(op).toHaveCount(0)
    await expect(meshMode(page, 'Tab')).toBeEnabled()
  }
  await selectMeshMode(page, '1')
  await page.mouse.click(520, 230)
  await addPick(920, 230)
  await inspectorAction(page, 'Weld at midpoint').click()
  await expect(op).toContainText('Weld at midpoint')
  await undo()
  await selectMeshMode(page, '2')
  await page.mouse.click(720, 215)
  await addPick(920, 395)
  await action(page, 'Bevel edges').click()
  await expect(op).toContainText('Bevel edges')
  await undo()
  await selectMeshMode(page, '2')
  await page.mouse.click(720, 215)
  const ratio = page.locator('input[name=cutPosition]')
  await ratio.fill('100')
  await expect(inspectorAction(page, 'Loop cut')).toBeDisabled()
  await ratio.fill('35')
  await inspectorAction(page, 'Loop cut').click()
  await expect(op).toContainText('Loop cut')
  await expect(op.getByRole('checkbox')).toBeEnabled()
  const data = await saved(page)
  await page.evaluate(
    (state) => sessionStorage.setItem('takeover-modeling', state),
    data,
  )
  await open(page)
  await select(page)
  await expect(op.getByRole('checkbox')).toBeChecked()
  await expect(op).toContainText('Loop cut')
  await selectMeshMode(page, '3')
  await page.mouse.click(550, 395)
  await addPick(890, 395)
  await expect(page.locator('.cs-selection-count')).toHaveText('2')
  await inspectorAction(page, 'Inset / Extrude').click()
  await expect(page.locator('[data-modifier=op2] input')).toBeEnabled()
})

test('bridge the front and rear inset of a wall and undo the hole', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await command(page, 'add', 'add.sketch')
  await draw(page, [
    [-2, 0],
    [2, 0.25],
  ])
  await action(page, 'Extrude').click()
  await expect(width(page)).toHaveValue('4 m')
  const turn = async (y: number) => {
    await page.evaluate(async (angle) => {
      await window.takeoverHost.api.objects.update({
        objectId: 'model:Parametric box',
        props: {rotation: {x: 0, y: angle, z: 0}},
      })
      await new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      )
    }, y)
  }
  const inset = async (n: number) => {
    await selectMeshMode(page, '3')
    await page.mouse.click(720, 395)
    await page.locator('input[name=inset]').fill('0.3')
    await page.locator('input[name=raise]').fill('0')
    await inspectorAction(page, 'Inset / Extrude').click()
    await expect(
      page.locator('[data-modifier=op' + n + '] input'),
    ).toBeEnabled()
  }
  await inset(1)
  await turn(Math.PI)
  await inset(2)
  await selectMeshMode(page, '3')
  await page.mouse.click(720, 395)
  await turn(0)
  await page.keyboard.down('Shift')
  await page.mouse.click(720, 395)
  await page.keyboard.up('Shift')
  await expect(page.locator('.cs-selection-count')).toHaveText('2')
  await inspectorAction(page, 'Bridge faces').click()
  const bridge = page.locator('[data-modifier=op3]')
  await expect(bridge.getByRole('checkbox')).toBeEnabled()
  await expect(bridge).toContainText('Bridge faces')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(bridge).toHaveCount(0)
  await expect(page.locator('[data-modifier=op2] input')).toBeEnabled()
})

async function addModifier(page: Page, name: string) {
  await action(page, 'Add modifier').click()
  await page
    .locator('.cs-modifier-menu')
    .getByRole('button', {name, exact: true})
    .click()
}
async function more(page: Page, id = 'op1') {
  const button = page
    .locator('[data-modifier=' + id + ']')
    .getByRole('button', {name: /More actions/})
  if ((await button.getAttribute('aria-expanded')) !== 'true')
    await button.click()
}
async function modifierCommand(page: Page, name: string, id = 'op1') {
  await more(page, id)
  await page
    .locator('.cs-modifier-menu')
    .getByRole('button', {name, exact: true})
    .click()
}
test('modifier search, duplicate, reorder and undo', async ({page}) => {
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  await action(page, 'Add modifier').click()
  await page.getByPlaceholder('Search modifiers').fill('Linear')
  await action(page, 'Linear array').click()
  const stack = page.locator('.cs-modifier-step')
  await expect(stack).toHaveCount(1)
  await modifierCommand(page, 'Duplicate')
  await expect(stack).toHaveCount(2)
  await expect(stack.last().getByRole('checkbox')).not.toBeChecked()
  await stack.first().locator('.cs-step-grip').dragTo(stack.last())
  await expect(stack.first()).toHaveAttribute('data-modifier', 'op2')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(stack.first()).toHaveAttribute('data-modifier', 'op1')
})
async function startModifier(page: Page, kind: string, conflict = false) {
  await addModifier(page, 'Shape modifiers')
  const toolbar = page.locator('[data-operator-form="pattern"] [role=toolbar]')
  await choose(toolbar.getByRole('combobox', {name: 'Shape modifiers'}), kind)
  if (!conflict) await expect(toolbar).toHaveCount(0)
}

async function setParameter(input: Locator, value: string) {
  await input.fill(value)
  await input.press('Enter')
}

test('parametric array edits roll back on failure and persist through history and reload', async ({
  page,
}) => {
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  await startModifier(page, 'linearArray')
  const op = page.locator('[data-modifier=op1]')
  const edit = op.getByRole('button', {name: /Edit parameters Linear array/})
  await expect(edit).toBeEnabled()
  const before = await saved(page)
  await edit.click()
  const spacing = page.locator('input[name=spacing]')
  await expect(action(page, 'Update modifier')).toHaveCount(0)
  await setParameter(spacing, '0.3')
  await expect(page.getByRole('alert')).toContainText('Check modifier #1')
  expect(await saved(page)).toEqual(before)
  await spacing.fill('2')
  expect(await saved(page)).toEqual(before)
  await spacing.press('Enter')
  await expect(spacing).toHaveValue('2')
  await expect(edit).toBeEnabled()
  const after = await saved(page)
  expect(after).not.toEqual(before)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(before)
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect.poll(() => saved(page)).toEqual(after)
  await page.evaluate(
    (data) => sessionStorage.setItem('takeover-modeling', data),
    after,
  )
  await open(page)
  await select(page)
  await edit.click()
  await expect(spacing).toHaveValue('2')
  await spacing.scrollIntoViewIfNeeded()
  const box = (await spacing.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const baseline = await saved(page)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 40, y, {steps: 8})
  await expect(spacing).not.toHaveValue('2')
  expect(await saved(page)).toEqual(baseline)
  await page.mouse.up()
  await expect.poll(() => saved(page)).not.toEqual(baseline)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(baseline)
})

test('sweep and loft consume the footprint before array and topology steps', async ({
  page,
}) => {
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  await startModifier(page, 'sweep')
  const op = page.locator('[data-modifier=op1]')
  await expect(op.getByRole('checkbox')).toBeEnabled()
  await startModifier(page, 'loft', true)
  await expect(page.getByRole('alert')).toContainText(
    'Footprint generators must be first',
  )
  await expect(page.locator('[data-modifier=op2]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await modifierCommand(page, 'Remove')
  await expect(op).toHaveCount(0)
  await startModifier(page, 'loft')
  await action(page, 'Edit parameters Loft #1').click()
  await action(page, 'Add section').click()
  const custom = page
    .getByRole('checkbox', {name: 'Edit section vertices'})
    .last()
  await custom.check()
  await custom.uncheck()
  await custom.check()
  await setParameter(page.locator('input[name="X1-0"]'), '-0.6')
  await expect(
    op.getByRole('checkbox', {name: 'Loft #1', exact: true}),
  ).toBeEnabled()
  await expect(op).toContainText('Loft')
  await startModifier(page, 'radialArray')
  const array = page.locator('[data-modifier=op2]')
  await expect(array.getByRole('checkbox')).toBeEnabled()
  await more(page, 'op2')
  await expect(action(page, 'Move up')).toBeDisabled()
  await page.keyboard.press('Escape')
  await more(page)
  await expect(action(page, 'Move down')).toBeDisabled()
})

async function pullModifier(page: Page, pixels: number, cancel = false) {
  const handle = page.locator('[data-tool=modifier]')
  await expect(handle).toBeVisible()
  const location = (await handle.boundingBox())!
  const [dx, dy] = await handle.evaluate((el) => {
    const arrow = el.parentElement!.querySelector('line')!
    const x =
      Number(arrow.getAttribute('x2')) - Number(arrow.getAttribute('x1'))
    const y =
      Number(arrow.getAttribute('y2')) - Number(arrow.getAttribute('y1'))
    return [x / Math.hypot(x, y), y / Math.hypot(x, y)]
  })
  const x = location.x + location.width / 2
  const y = location.y + location.height / 2
  const previous = await saved(page)
  const value = page.locator('[data-control-value]')
  const text = await value.innerText()
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + pixels * dx, y + pixels * dy, {steps: 5})
  await expect(value).not.toHaveText(text)
  expect(await saved(page)).toEqual(previous)
  if (cancel) await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(page.locator('.cs-direct')).toHaveCount(0)
  if (cancel) expect(await saved(page)).toEqual(previous)
  else await expect.poll(() => saved(page)).not.toEqual(previous)
}

test('modifier handle previews, cancels and commits a single array spacing edit', async ({
  page,
}) => {
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  await startModifier(page, 'linearArray')
  const edit = action(page, 'Drag in viewport')
  await more(page)
  await expect(edit).toBeEnabled()
  const before = await saved(page)
  await modifierCommand(page, 'Drag in viewport')
  await pullModifier(page, 44, true)
  await modifierCommand(page, 'Drag in viewport')
  await pullModifier(page, 44)
  const after = await saved(page)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(before)
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect.poll(() => saved(page)).toEqual(after)
  await action(page, 'Edit parameters Linear array #1').click()
  await expect(page.locator('input[name=spacing]')).not.toHaveValue('1.5')
})

test('section handles move only the selected loft level along the local axis', async ({
  page,
}) => {
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  await startModifier(page, 'loft')
  await action(page, 'Edit parameters Loft #1').click()
  await action(page, 'Add section').click()
  await modifierCommand(page, 'Drag in viewport')
  await choose(page.getByRole('combobox', {name: 'Section'}), '1')
  await action(page, 'X').click()
  await expect(page.locator('[data-control-value]')).toHaveText('X 0 m')
  await pullModifier(page, 32)
  await action(page, 'Edit parameters Loft #1').click()
  await expect(page.locator('[name=levelX0]')).toHaveValue('0')
  await expect(page.locator('[name=levelX1]')).not.toHaveValue('0')
  await expect(page.locator('[name=levelY1]')).toHaveValue('2')
})

test('viewport modifier edits survive reopening mirror, radius and path parameters', async ({
  page,
}) => {
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  for (const [kind, label, field, initial] of [
    ['mirror', 'Mirror', 'mirrorOffset', 1],
    ['radialArray', 'Radial array', 'radius', 2],
    ['sweep', 'Path sweep', 'X1', 2],
  ] as const) {
    await startModifier(page, kind)
    await modifierCommand(page, 'Drag in viewport')
    if (kind === 'sweep')
      await choose(page.getByRole('combobox', {name: 'Local path (m)'}), '1')
    await pullModifier(page, 40)
    await action(page, 'Edit parameters ' + label + ' #1').click()
    const input = page.locator('input[name=' + field + ']')
    await expect(input).toBeVisible()
    expect(Number(await input.inputValue())).toBeGreaterThan(initial)
    await modifierCommand(page, 'Remove')
    await expect(page.locator('[data-modifier=op1]')).toHaveCount(0)
  }
})

test('curved sweeps edit controls in the viewport and reject a collinear arc without a history entry', async ({
  page,
}) => {
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  await startModifier(page, 'bezierSweep')
  await action(page, 'Edit parameters Bézier sweep #1').click()
  const count = page.locator('input[name=segments]')
  await setParameter(count, '65')
  await expect(count).toHaveValue('16')
  await setParameter(count, '24')
  await modifierCommand(page, 'Drag in viewport')
  await checkOptions(page.getByRole('combobox', {name: 'Local path (m)'}), 3)
  await pullModifier(page, 25)
  await action(page, 'Edit parameters Bézier sweep #1').click()
  await expect(count).toHaveValue('24')
  await expect(page.locator('input[name=X0]')).not.toHaveValue('0')
  await modifierCommand(page, 'Remove')
  await expect(page.locator('[data-modifier=op1]')).toHaveCount(0)
  await startModifier(page, 'arcSweep')
  const edit = action(page, 'Edit parameters Arc sweep #1')
  await edit.click()
  // The toolbar can close before the new modifier's exact mesh is ready.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        try {
          const model = await window.takeoverHost.api.modeling.inspect({
            objectId: 'model:Parametric box',
          })
          return model.stats.triangles
        } catch (error) {
          if ((error as {code?: string}).code === 'INVALID_STATE') return 0
          throw error
        }
      }),
    )
    .toBeGreaterThan(0)
  const original = await saved(page)
  const x = page.locator('input[name=X0]')
  await x.focus()
  await expect(x).toBeFocused()
  await x.fill('1')
  await expect(x).toHaveValue('1')
  await x.press('Enter')
  await expect.poll(() => saved(page)).not.toEqual(original)
  await expect(edit).toBeEnabled()
  await expect(page.locator('input[name=X0]')).toHaveValue('1')
  const before = await saved(page)
  const y = page.locator('input[name=Y0]')
  await setParameter(y, '1')
  await expect(page.getByRole('alert')).toContainText('Check modifier #1')
  expect(await saved(page)).toEqual(before)
  await setParameter(y, '1.5')
  await expect(edit).toBeEnabled()
  await expect.poll(() => saved(page)).not.toEqual(before)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(before)
})

test('a revolved profile supports an axis contact, partial turn, radius drag and reload', async ({
  page,
}) => {
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  await startModifier(page, 'revolve')
  const edit = action(page, 'Edit parameters Revolve #1')
  await edit.click()
  const radius = page.locator('input[name=radius]')
  const angle = page.locator('input[name=angle]')
  await setParameter(radius, '0.4')
  await expect(radius).toHaveValue('1')
  await setParameter(radius, '0.5')
  await expect(edit).toBeEnabled()
  await setParameter(angle, '361')
  await expect(angle).toHaveValue('360')
  await setParameter(angle, '225')
  await modifierCommand(page, 'Drag in viewport')
  await pullModifier(page, 35)
  await page.evaluate(
    (data) => sessionStorage.setItem('takeover-modeling', data),
    await saved(page),
  )
  await open(page)
  await select(page)
  await edit.click()
  await expect(angle).toHaveValue('225')
  await expect(radius).toBeVisible()
  expect(Number(await radius.inputValue())).toBeGreaterThan(0.5)
  await expect(page.locator('input[name=segments]')).toHaveValue('32')
})

test('shell a wall, reject a collapsed cavity, then fillet a picked edge and reopen it', async ({
  page,
}) => {
  await open(page)
  await command(page, 'add', 'add.sketch')
  await draw(page, [
    [-2, 0],
    [2, 0.25],
  ])
  await action(page, 'Extrude').click()
  await expect(width(page)).toHaveValue('4 m')
  await selectMeshMode(page, '3')
  await page.mouse.click(720, 395)
  await action(page, 'Shell').click()
  await action(page, 'Edit parameters Shell #1').click()
  const before = await saved(page)
  const thickness = page.locator('input[name=thickness]')
  await setParameter(thickness, '0.3')
  await expect(page.getByRole('alert')).toContainText('Check modifier #1')
  expect(await saved(page)).toEqual(before)
  await setParameter(thickness, '0.08')
  await expect(action(page, 'Edit parameters Shell #1')).toBeEnabled()
  await expect.poll(() => saved(page)).not.toEqual(before)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(before)
  await modifierCommand(page, 'Remove')
  await expect(page.locator('[data-modifier=op1]')).toHaveCount(0)
  await selectMeshMode(page, '2')
  await page.mouse.click(720, 215)
  const segments = page.locator('input[name=segments]')
  await segments.fill('17')
  await expect(inspectorAction(page, 'Fillet')).toBeDisabled()
  await segments.fill('8')
  await inspectorAction(page, 'Fillet').click()
  const edit = action(page, 'Edit parameters Fillet #1')
  await expect(edit).toBeEnabled()
  await page.evaluate(
    (data) => sessionStorage.setItem('takeover-modeling', data),
    await saved(page),
  )
  await open(page)
  await select(page)
  await edit.click()
  await expect(segments).toHaveValue('8')
  await setParameter(segments, '1')
  await expect(edit).toBeEnabled()
  await expect(segments).toHaveValue('1')
})

test('edit a weighted NURBS sweep and extend a composite sweep in the viewport', async ({
  page,
}) => {
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  await startModifier(page, 'nurbsSweep')
  await action(page, 'Edit parameters NURBS sweep #1').click()
  const weight = page.locator('input[name=weight1]')
  // Weight and position share a row. Leave room for a decimal value in each cell.
  for (const field of [weight, page.locator('input[name=X0]')]) {
    await expect(field).toBeVisible()
    expect(await field.evaluate((el) => el.clientWidth)).toBeGreaterThanOrEqual(
      40,
    )
  }
  await setParameter(weight, '0')
  await expect(weight).toHaveValue('1')
  await setParameter(weight, '1.1')
  await modifierCommand(page, 'Drag in viewport')
  await pullModifier(page, 25)
  await action(page, 'Edit parameters NURBS sweep #1').click()
  await expect(weight).toHaveValue('1.1')
  await expect(page.locator('input[name=X0]')).not.toHaveValue('0')
  await modifierCommand(page, 'Remove')
  await expect(page.locator('[data-modifier=op1]')).toHaveCount(0)
  await startModifier(page, 'compositeSweep')
  await action(page, 'Edit parameters Composite sweep #1').click()
  await action(page, 'Add piece').click()
  await modifierCommand(page, 'Drag in viewport')
  await checkOptions(page.getByRole('combobox', {name: 'Local path (m)'}), 9)
  await pullModifier(page, 25)
  await action(page, 'Edit parameters Composite sweep #1').click()
  await expect(page.locator('input[name=X0]')).not.toHaveValue('0')
  await expect(page.locator('input[name=Y8]')).toBeVisible()
})

test.describe('sketch interaction isolation', () => {
  test.use({hasTouch: true})
  test('ignore additional touches, release a drag without changing the sketch and isolate numeric input', async ({
    page,
  }) => {
    await open(page)
    const before = await saved(page)
    await command(page, 'add', 'add.sketch')
    await action(page, 'Polygon').click()
    await expect(
      page.locator('[data-model-panel=toolbar][data-sketch-settings]'),
    ).toBeVisible()
    const svg = page.locator('.cs-sketch svg')
    await expect(svg).toBeVisible()
    const p = await svg.boundingBox()
    const x = p!.x + p!.width / 2,
      y = p!.y + p!.height / 2
    const points = svg.locator('circle[data-point]')
    await page.touchscreen.tap(x - 60, y - 60)
    await expect(points).toHaveCount(1)
    await svg.dispatchEvent('pointerdown', {
      pointerId: 82,
      pointerType: 'touch',
      isPrimary: false,
      button: 0,
      clientX: x + 60,
      clientY: y,
    })
    await expect(points).toHaveCount(1)
    await page.touchscreen.tap(x + 60, y - 60)
    await page.touchscreen.tap(x + 60, y + 60)
    await expect(points).toHaveCount(3)
    const height = page.locator('[data-sketch-settings] [name=sketchHeight]')
    await height.focus()
    await height.press('Backspace')
    await height.fill('2.5')
    await expect(points).toHaveCount(3)
    const edge = svg.locator('[data-edge="0"]')
    const b = await edge.boundingBox()
    const px = b!.x + b!.width / 2,
      py = b!.y + b!.height / 2
    await svg.evaluate((el) =>
      el.addEventListener(
        'gotpointercapture',
        (event) => el.releasePointerCapture((event as PointerEvent).pointerId),
        {once: true},
      ),
    )
    await page.mouse.move(px, py)
    await page.mouse.down()
    await expect(points).toHaveCount(4)
    await page.mouse.move(px, py - 30, {steps: 3})
    await page.mouse.up()
    await expect(points).toHaveCount(3)
    await expect(height).toHaveValue('2.5')
    await action(page, 'Cancel').click()
    expect(await saved(page)).toEqual(before)
  })
})

test('modeling API commits a wall batch once, rejects stale edits and bakes an animated frame', async ({
  page,
}) => {
  await page.goto(fixture + '?modeling&bake')
  await page.waitForFunction(() => Boolean(window.takeoverHost))
  await page.evaluate(() => window.takeoverHost.api.ready)
  await expect(page.locator('.cs-first-screen')).toHaveCount(0, {
    timeout: 60_000,
  })
  const wall = await page.evaluate(async () => {
    const {modeling} = window.takeoverHost.api
    return modeling.create({
      name: 'Atrium',
      base: {
        id: 'box',
        kind: 'box',
        size: [4, 3, 0.25],
        anchor: 'bottomCenter',
      },
    })
  })
  const initial = await saved(page)
  const receipt = await page.evaluate(async (w) => {
    return window.takeoverHost.api.modeling.apply({
      objectId: w.objectId,
      expectedRevision: w.revision,
      expectedInputHash: w.inputHash,
      ops: [
        {
          op: 'append',
          modifier: {
            kind: 'rectOpening',
            id: 'opening01',
            enabled: true,
            face: {owner: 'box', role: 'front', cardinality: 'one'},
            centerX: 0,
            bottom: 0,
            height: 2.25,
            width: 1,
          },
        },
        {op: 'setParam', id: 'opening01', field: 'width', value: 1.2},
      ],
    })
  }, wall)
  expect(receipt.inputHash).not.toEqual(wall.inputHash)
  const edited = await saved(page)
  const failures = await page.evaluate(
    async ({w, receipt}) => {
      const {modeling} = window.takeoverHost.api
      const codes = []
      for (const [expectedInputHash, width] of [
        [w.inputHash, 1],
        [receipt.inputHash, 30],
      ] as const) {
        try {
          await modeling.apply({
            objectId: w.objectId,
            expectedRevision: receipt.revision,
            expectedInputHash,
            ops: [
              {op: 'setParam', id: 'box', field: 'height', value: 5},
              {op: 'setParam', id: 'opening01', field: 'width', value: width},
            ],
          })
        } catch (error) {
          codes.push((error as {code: string}).code)
        }
      }
      return codes
    },
    {w: wall, receipt},
  )
  expect(failures).toEqual(['REVISION_CONFLICT', 'INVALID_ARGUMENT'])
  expect(await saved(page)).toEqual(edited)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(initial)
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect.poll(() => saved(page)).toEqual(edited)
  const frames = await page.evaluate(async (objectId) => {
    const {keyframes, sequence, modeling} = window.takeoverHost.api
    const propPath = ['modelingParams', 'height']
    await keyframes.set({objectId, propPath, at: 0, value: 3})
    await keyframes.set({objectId, propPath, at: 2, value: 4})
    const samples = []
    for (const position of [2, 0, 1]) {
      await sequence.seek({position})
      const model = await modeling.inspect({objectId})
      samples.push(model.base.kind === 'box' ? model.base.size[1] : 0)
    }
    const m = await modeling.inspect({objectId})
    const blocked = await modeling
      .apply({
        objectId,
        expectedInputHash: m.inputHash,
        expectedRevision: m.revision,
        ops: [{op: 'setParam', id: 'box', field: 'height', value: 9}],
      })
      .catch((e) => e.code)
    return {samples, blocked, fps: (await sequence.getState()).fps}
  }, wall.objectId)
  expect(frames.samples[0]).toBe(4)
  expect(frames.samples[1]).toBe(3)
  expect(frames.samples[2]).toBeGreaterThan(3)
  expect(frames.samples[2]).toBeLessThan(4)
  expect(frames.blocked).toEqual('INVALID_STATE')
  const source = await saved(page)
  const bake = () =>
    page.evaluate(
      async ({objectId, frame}) => {
        const {modeling, jobs, assets, sequence} = window.takeoverHost.api
        const job = await modeling.bakeAsset({
          objectId,
          name: 'Atrium still',
          frame,
        })
        let status = await jobs.get(job)
        while (status.state === 'running') {
          await new Promise((resolve) => setTimeout(resolve, 50))
          status = await jobs.get(job)
        }
        if (status.state !== 'succeeded') throw Error(JSON.stringify(status))
        const {assetId} = status.result as {assetId: string}
        const entry = await assets.get({assetId})
        return {
          assetId,
          kind: entry.kind,
          position: (await sequence.getState()).position,
        }
      },
      {objectId: wall.objectId, frame: frames.fps * 2},
    )
  const asset = await bake()
  expect(asset).toMatchObject({kind: 'model', position: 1})
  expect(await bake()).toEqual(asset)
  expect(await saved(page)).toEqual(source)
})

test('dimension keys from the inspector animate the evaluated size and honor read-only mode', async ({
  page,
}) => {
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const geometry = page.locator('.cs-model-geometry')
  await expect(geometry).not.toHaveAttribute('open', '')
  await geometry.locator('summary').click()
  const key = action(page, 'Add keyframe for Height')
  await expect(key).toHaveAttribute('data-keyframe-state', 'unsequenced')
  const input = page.locator('input[name=height]')
  expect((await key.boundingBox())!.x).toBeLessThan(
    (await input.boundingBox())!.x,
  )
  await key.click()
  await expect(action(page, 'Remove keyframe for Height')).toHaveAttribute(
    'data-keyframe-state',
    'on',
  )
  await page.evaluate(() =>
    window.takeoverHost.api.sequence.seek({position: 1}),
  )
  const height = page.locator('input[name=height]')
  await height.fill('3')
  await height.press('Enter')
  await expect(action(page, 'Remove keyframe for Height')).toBeEnabled()
  await page.evaluate(() =>
    window.takeoverHost.api.sequence.seek({position: 0}),
  )
  await expect(height).toHaveValue('1 m')
  await page.evaluate(() => window.takeoverHost.setReadOnly(true))
  await expect(action(page, 'Remove keyframe for Height')).toBeDisabled()
  const code = await page.evaluate(() =>
    window.takeoverHost.api.keyframes
      .set({
        objectId: 'model:Parametric box',
        propPath: ['modelingParams', 'height'],
        at: 1,
        value: 8,
      })
      .catch((error) => error.code),
  )
  expect(code).toEqual('FORBIDDEN')
})

test('M4 disabled rollout preserves rendered solids and rejects modeling writes', async ({
  page,
}) => {
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const beforeEdit = await saved(page)
  await expandGeometry(page)
  await width(page).fill('4')
  await width(page).press('Enter')
  await expect(width(page)).toHaveValue('4 m')
  await expect.poll(() => saved(page)).not.toBe(beforeEdit)
  const state = await saved(page)
  await page.evaluate(
    (s) => sessionStorage.setItem('takeover-modeling', s),
    state,
  )

  await open(page, false)
  await expectNoBox(page)
  await select(page)
  await expect(width(page)).toHaveValue('4 m')
  await expect(width(page)).toHaveJSProperty('readOnly', true)
  const result = await page.evaluate(async () => {
    const {modeling} = window.takeoverHost.api
    const capabilities = await modeling.capabilities()
    const create = await modeling
      .create({
        name: 'Blocked',
        base: {id: 'box', kind: 'box', size: [1, 1, 1], anchor: 'bottomCenter'},
      })
      .then(
        () => 'allowed',
        (error) => error.code,
      )
    return {capabilities, create}
  })
  expect(result.capabilities.readOnlyReason).toBe('MODELING_DISABLED')
  expect(result.create).toBe('CAPABILITY_UNAVAILABLE')
  const inspection = await page.evaluate(() =>
    window.takeoverHost.api.modeling.inspect({
      objectId: 'model:Parametric box',
    }),
  )
  expect(inspection.stats.triangles).toBeGreaterThan(0)
  const blocked = await page.evaluate(
    (r) =>
      window.takeoverHost.api.modeling
        .apply({
          objectId: r.objectId,
          expectedRevision: r.revision,
          expectedInputHash: r.inputHash,
          ops: [{op: 'setParam', id: 'box', field: 'width', value: 8}],
        })
        .then(
          () => 'allowed',
          (error) => error.code,
        ),
    inspection,
  )
  expect(blocked).toBe('CAPABILITY_UNAVAILABLE')
  expect(await saved(page)).toBe(state)

  await open(page)
  await select(page)
  await expect(width(page)).toHaveValue('4 m')
  await expect(width(page)).toHaveJSProperty('readOnly', false)
  await expandGeometry(page)
  await width(page).fill('5')
  await width(page).press('Enter')
  await expect.poll(() => saved(page)).not.toBe(state)
  const recovered = await saved(page)
  await page.evaluate(
    (s) => sessionStorage.setItem('takeover-modeling', s),
    recovered,
  )
  await open(page)
  await select(page)
  await expect(width(page)).toHaveValue('5 m')
})

test('M4 failed kernel network request preserves scene and recovers after reconnect', async ({
  page,
}) => {
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const state = await saved(page)
  await page.evaluate(
    (s) => sessionStorage.setItem('takeover-modeling', s),
    state,
  )
  await page.route('**/kernel.wasm', (route) =>
    route.abort('internetdisconnected'),
  )
  await open(page)
  await select(page)
  await expect(
    page.getByRole('button', {name: 'Retry', exact: true}),
  ).toBeVisible()
  expect(await saved(page)).toBe(state)
  await page.unroute('**/kernel.wasm')
  await page.getByRole('button', {name: 'Retry', exact: true}).click()
  await expect(width(page)).toHaveValue('1 m')
  await expandGeometry(page)
  await width(page).fill('2')
  await width(page).press('Enter')
  await expect.poll(() => saved(page)).not.toBe(state)
})

test('M4 copied solid remains independent and editable after reload', async ({
  page,
}) => {
  await open(page)
  const source = await page.evaluate(() =>
    window.takeoverHost.api.modeling.create({
      name: 'Source solid',
      base: {id: 'box', kind: 'box', size: [4, 2, 1], anchor: 'bottomCenter'},
    }),
  )
  const target = await page.evaluate(() =>
    window.takeoverHost.api.modeling.create({
      name: 'Copy solid',
      base: {id: 'box', kind: 'box', size: [1, 1, 1], anchor: 'bottomCenter'},
    }),
  )
  const row = (name: string) =>
    page
      .locator('[data-header]')
      .filter({has: page.getByText(name, {exact: true})})
  await row('Source solid').click({button: 'right'})
  await page.getByText('Copy', {exact: true}).click()
  await row('Copy solid').click({button: 'right'})
  await page.getByText('Paste', {exact: true}).click()
  await row('Copy solid').click()
  await expect(width(page)).toHaveValue('4 m')
  const copied = await saved(page)
  await expandGeometry(page)
  await width(page).fill('6')
  await width(page).press('Enter')
  await expect(width(page)).toHaveValue('6 m')
  await expect.poll(() => saved(page)).not.toBe(copied)
  await row('Source solid').click()
  await expect(width(page)).toHaveValue('4 m')
  const state = await saved(page)
  await page.evaluate(
    (s) => sessionStorage.setItem('takeover-modeling', s),
    state,
  )
  await open(page)
  await row('Source solid').click()
  await expect(width(page)).toHaveValue('4 m')
  await row('Copy solid').click()
  await expect(width(page)).toHaveValue('6 m')
  await expect(width(page)).toHaveJSProperty('readOnly', false)
  expect(source.objectId).not.toEqual(target.objectId)
})

test('Tab keeps focus in the idle workbench', async ({page}) => {
  await open(page)
  for (const key of ['Tab', 'Shift+Tab']) {
    await page.keyboard.press(key)
    await expect(page.locator('body')).toBeFocused()
  }
  const button = page
    .locator('#theatrejs-studio-root button:visible:enabled')
    .first()
  await button.focus()
  await page.keyboard.press('Tab')
  await expect(button).toBeFocused()
})

test('M5 solid toolbar and shortcuts share one transient selection', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  const tools = page.locator('[data-solid-tools]')
  await expect(tools).toHaveCount(0)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const initial = await saved(page)
  const mode = (key: string) =>
    tools.locator('[aria-keyshortcuts="' + key + '"]')
  const canvas = page.locator('.cs-editor canvas')
  const bounds = (await canvas.boundingBox())!
  const x = bounds.x + bounds.width / 2
  const y = bounds.y + bounds.height * 0.53
  await expect(mode('Tab')).toHaveAttribute('aria-label', 'Edit mode')
  await page.mouse.click(x, y)
  await page.keyboard.press('Tab')
  await expect(mode('Tab')).toHaveAttribute('aria-label', 'Object mode')
  await expect(mode('3')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('1')
  await expect(meshMode(page, '1')).toHaveAttribute('aria-pressed', 'true')
  await page.mouse.click(x - 30, y)
  await expect(tools.locator('.cs-selection-count')).toHaveText('1')
  await page.keyboard.press('1')
  await expect(tools.locator('.cs-selection-count')).toHaveText('1')
  await page.keyboard.down('Shift')
  await page.mouse.click(x + 30, y)
  await page.keyboard.up('Shift')
  await expect(tools.locator('.cs-selection-count')).toHaveText('2')
  await test.info().attach('vertex-selection', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  await page.keyboard.press('2')
  await expect(mode('2')).toHaveAttribute('aria-pressed', 'true')
  await expect(tools.locator('.cs-selection-count')).toHaveCount(0)
  await page.keyboard.press('3')
  await expect(mode('3')).toHaveAttribute('aria-pressed', 'true')
  await mode('1').click()
  await expect(meshMode(page, '1')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Tab')
  await expect(mode('1')).toHaveAttribute('aria-pressed', 'true')
  await page.mouse.click(x, y)
  await page.keyboard.press('Tab')
  await expect(mode('Tab')).toHaveAttribute('aria-label', 'Edit mode')
  await width(page).focus()
  await page.keyboard.press('Tab')
  await expect(mode('Tab')).toHaveAttribute('aria-label', 'Edit mode')
  await selectMeshMode(page, '2')
  await expect(mode('2')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(mode('Tab')).toHaveAttribute('aria-label', 'Edit mode')
  await mode('Tab').click()
  await expect(mode('3')).toHaveAttribute('aria-pressed', 'true')
  expect(await saved(page)).toEqual(initial)
  await page.evaluate(() => window.takeoverHost.setReadOnly(true))
  await expect(tools).toHaveCount(0)
  await page.evaluate(() => window.takeoverHost.setReadOnly(false))
  await expect(mode('Tab')).toHaveAttribute('aria-label', 'Edit mode')
})

test('M5 box selects visible solid features and keeps the object active', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const initial = await saved(page)
  const count = page.locator('[data-solid-tools] .cs-selection-count')
  const overlay = page.locator('.cs-box-select')
  const drag = async (
    x: number,
    y: number,
    xx: number,
    yy: number,
    cancel = false,
  ) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(xx, yy, {steps: 3})
    await expect(overlay).toBeVisible()
    if (cancel) {
      await test.info().attach('box-selection', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await page.keyboard.press('Escape')
    }
    await page.mouse.up()
    await expect(overlay).toBeHidden()
  }
  await page.mouse.click(720, 490)
  await page.keyboard.press('Tab')
  await page.keyboard.press('1')
  await drag(620, 400, 825, 610)
  await expect(count).toHaveText('6')
  await drag(820, 463, 610, 439)
  await expect(count).toHaveText('2')
  await page.keyboard.down('Shift')
  await drag(630, 435, 680, 605)
  await page.keyboard.up('Shift')
  await expect(count).toHaveText('3')
  await page.keyboard.press('b')
  await page.keyboard.down('Shift')
  await drag(630, 435, 680, 605)
  await page.keyboard.up('Shift')
  await expect(count).toHaveText('1')
  await drag(620, 400, 825, 610, true)
  await expect(count).toHaveText('1')
  await drag(580, 330, 620, 385)
  await expect(count).toHaveCount(0)
  // Just outside the silhouette but within the point's CSS-pixel tolerance.
  await page.mouse.click(643, 448)
  await expect(count).toHaveText('1')
  await page.keyboard.press('2')
  await drag(690, 440, 740, 460)
  await expect(count).toHaveText('1')
  await expect(action(page, 'Split edge')).toBeEnabled()
  await page.keyboard.press('3')
  await drag(680, 470, 750, 520)
  await expect(count).toHaveText('1')
  await expect(
    page
      .getByTestId('DetailPanel-Object')
      .getByRole('button', {name: 'Inset / Extrude', exact: true}),
  ).toBeEnabled()
  await drag(620, 400, 825, 610)
  await expect(count).toHaveText('2')
  expect(await saved(page)).toEqual(initial)
  await page.keyboard.press('Escape')
  await page.evaluate(async () => {
    const {objects} = window.takeoverHost.api
    await objects.update({
      objectId: 'model:Parametric box',
      props: {scale: {x: 2, y: 0.7, z: 0.8}},
    })
  })
  await selectMeshMode(page, '1')
  await drag(540, 390, 900, 650)
  await expect(count).toHaveText('6')
  await drag(540, 390, 630, 650)
  await expect(count).toHaveText('3')
  await page.mouse.move(720, 500)
  await page.mouse.wheel(0, 300)
  await page.waitForTimeout(450)
  await drag(540, 390, 900, 650)
  await expect(count).toHaveText('6')
  await page.keyboard.press('Escape')
  await page.evaluate(async () => {
    const {modeling, objects} = window.takeoverHost.api
    const blocker = await modeling.create({
      name: 'Occluder',
      base: {
        id: 'box',
        kind: 'box',
        size: [4, 3, 0.25],
        anchor: 'bottomCenter',
      },
    })
    await objects.update({
      objectId: blocker.objectId,
      props: {position: {x: 0, y: -0.5, z: 1.5}},
    })
  })
  await select(page)
  await selectMeshMode(page, '3')
  await drag(500, 330, 940, 660)
  await expect(count).toHaveCount(0)
  await expect(meshMode(page, '3')).toHaveAttribute('aria-pressed', 'true')
})

test('M5 gestures preview, cancel, transform, cut and replay with one undo each', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const initial = await saved(page)
  const op = page.locator('[data-modifier=op1]')
  const modal = page.locator('[data-model-panel][data-gesture]')
  const press = (key: string) => page.keyboard.press(key)
  const pick = async () => {
    await page.mouse.click(720, 500)
    await press('Tab')
    await page.mouse.click(720, 500)
    await expect(page.locator('.cs-selection-count')).toHaveText('1')
  }
  const preview = async (key: string, value: string) => {
    await press(key === 'k' ? 'Shift+k' : key)
    await expect(modal).toHaveAttribute('data-gesture', key.toUpperCase())
    for (const ch of value) await press(ch)
    await expect(modal).toHaveAttribute('data-status', 'ready')
    expect(await saved(page)).toEqual(initial)
  }
  const undo = async () => {
    await press('Enter')
    await expect(modal).toHaveCount(0)
    await expect(op.getByRole('checkbox')).toBeEnabled()
    await expect.poll(() => saved(page)).not.toEqual(initial)
    await page.evaluate(() => window.takeoverHost.api.history.undo())
    await expect(op).toHaveCount(0)
    await expect(page.locator('.cs-selection-count')).toHaveText('1')
  }
  await pick()
  await press('g')
  await expect(modal).toBeVisible()
  await page.mouse.move(740, 495, {steps: 3})
  await expect(modal).toHaveAttribute('data-status', 'ready')
  await press('Escape')
  await expect(page.locator('.cs-selection-count')).toHaveText('1')
  expect(await saved(page)).toEqual(initial)
  await preview('g', 'z0.2')
  await undo()
  await preview('r', 'z15')
  await test.info().attach('rotation-preview', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  await undo()
  await preview('s', 'x0.8')
  await undo()
  await preview('k', 'x0.1')
  await press('Enter')
  await expect(op).toContainText('Plane cut')
  await expect(op.getByRole('checkbox')).toBeEnabled()
  // The inspector can display a preview one render before the transaction lands.
  await expect(modal).toHaveCount(0)
  await expect.poll(() => saved(page)).toContain('planeCut')
  const savedCut = await saved(page)
  await page.evaluate(
    (data) => sessionStorage.setItem('takeover-modeling', data),
    savedCut,
  )
  await open(page)
  await select(page)
  await expect(action(page, 'Edit parameters Plane cut #1')).toBeEnabled()
  expect(await saved(page)).toEqual(savedCut)
})

test('M5 direct tools inspect and reselect the correct modifier input without committing the prefix', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const initial = await saved(page)
  const modal = page.locator('[data-model-panel][data-gesture]')
  const op = page.locator('[data-modifier=op1]')
  const press = (key: string) => page.keyboard.press(key)
  const pick = async () => {
    await page.mouse.click(720, 500)
    await press('Tab')
    await page.mouse.click(720, 500)
    await expect(page.locator('.cs-selection-count')).toHaveText('1')
  }
  const tryTool = async (key: string, digits: string) => {
    await press(key)
    await expect(modal).toBeVisible()
    for (const d of digits) await press(d)
    await expect(modal).toHaveAttribute('data-status', 'ready')
    expect(await saved(page)).toEqual(initial)
  }
  await pick()
  await tryTool('Shift+p', '0.2')
  await press('Escape')
  await expect(modal).toHaveCount(0)
  await tryTool('e', '0.1')
  await press('Escape')
  await expect(modal).toHaveCount(0)
  await tryTool('i', '0.12')
  for (let i = 0; i < 4; i++) await press('Backspace')
  await press('9')
  await expect(modal).toHaveAttribute('data-status', 'invalid')
  await expect(modal.locator('[data-primary],[data-tool-cancel]')).toHaveCount(
    0,
  )
  await press('Enter')
  await expect(modal).toHaveAttribute('data-status', 'invalid')
  expect(await saved(page)).toEqual(initial)
  await press('Escape')
  await expect(modal).toHaveCount(0)
  await press('2')
  await page.mouse.click(720, 448)
  await tryTool('Control+r', '60')
  await press('Escape')
  await expect(modal).toHaveCount(0)
  await tryTool('Control+b', '0.04')
  await press('Escape')
  await expect(modal).toHaveCount(0)
  await press('Control+e')
  await page
    .locator('[data-command-menu] [data-operator="mesh.chamfer"]')
    .click()
  await page.keyboard.type('0.04')
  await expect(modal).toHaveAttribute('data-status', 'ready')
  await press('Enter')
  await expect(op).toContainText('Bevel edge')
  await expect(op.getByRole('checkbox')).toBeEnabled()
  // The panel shows the accepted preview before the committed snapshot advances.
  await expect.poll(() => saved(page)).toContain('edgeBevel')
  const beveled = await saved(page)
  await modifierCommand(page, 'Preview step')
  await expect(page.locator('[data-inspection=op1]')).toBeVisible()
  await press('Escape')
  await expect(op).toBeVisible()
  expect(await saved(page)).toEqual(beveled)
  await modifierCommand(page, 'Reselect input')
  const panel = page.locator('[data-inspection=op1]')
  const apply = panel.getByRole('button', {name: 'Apply'})
  await expect(apply).toBeDisabled()
  await page.mouse.click(790, 507)
  await expect(apply).toBeEnabled()
  expect(await saved(page)).toEqual(beveled)
  await apply.click()
  await expect(op.getByRole('checkbox')).toBeEnabled()
  await expect.poll(() => saved(page)).not.toEqual(beveled)
  const repaired = await saved(page)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(beveled)
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect.poll(() => saved(page)).toEqual(repaired)
  await page.evaluate(
    (data) => sessionStorage.setItem('takeover-modeling', data),
    repaired,
  )
  await open(page)
  await select(page)
  await expect(op.getByRole('checkbox')).toBeEnabled()
  expect(await saved(page)).toEqual(repaired)
})

test('M5 narrow toolbar previews a 64-opening wall and cancels under load', async ({
  page,
}) => {
  await page.setViewportSize({width: 1024, height: 720})
  await open(page)
  const renderer = await page
    .locator('.cs-editor canvas')
    .evaluate((canvas) => {
      const gl = (canvas as HTMLCanvasElement).getContext('webgl2')
      const debug = gl?.getExtension('WEBGL_debug_renderer_info')
      return gl && debug
        ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL))
        : 'unknown'
    })
  await test
    .info()
    .attach('webgl-renderer', {body: renderer, contentType: 'text/plain'})
  if (process.env.MODELING_GPU === 'hardware')
    expect(renderer).not.toMatch(
      /unknown|swiftshader|llvmpipe|softpipe|software|lavapipe|basic render/i,
    )

  await page.evaluate(async () => {
    const {modeling, selection} = window.takeoverHost.api
    const wall = await modeling.create({
      name: 'Facade',
      base: {
        id: 'box',
        kind: 'box',
        size: [8.1, 3, 0.25],
        anchor: 'bottomCenter',
      },
    })
    await modeling.apply({
      objectId: wall.objectId,
      expectedRevision: wall.revision,
      expectedInputHash: wall.inputHash,
      ops: Array.from({length: 64}, (_, i) => ({
        op: 'append' as const,
        modifier: {
          kind: 'rectOpening' as const,
          id: 'opening' + String(i + 1).padStart(2, '0'),
          enabled: true,
          face: {
            owner: 'box' as const,
            role: 'front' as const,
            cardinality: 'one' as const,
          },
          centerX: (i - 31.5) * 0.125,
          bottom: 0.2 + i * 0.01,
          height: 1.4,
          width: 0.1,
        },
      })),
    })
    await selection.selectObject({objectId: wall.objectId})
  })
  const tools = page.locator('[data-solid-tools]')
  const mode = tools.locator('[aria-keyshortcuts="Tab"]')
  await expect(mode).toBeEnabled()
  const initial = await saved(page)
  await mode.click({timeout: 10000})
  const menu = tools.locator('[data-tool-menu=edit]')
  await expect(menu).toBeVisible()
  await menu.evaluate((el) =>
    el.parentElement!.style.setProperty('--cs-theme-secondary-text', '#283440'),
  )
  await expect(menu).toHaveCSS('color', 'rgb(40, 52, 64)')
  await menu.click({trial: true, timeout: 10000})
  await command(page, 'edit', 'mesh.plane_cut')
  const dialog = page.locator('[data-model-panel][data-gesture="K"]')
  await expect(dialog).toHaveAttribute('data-status', 'ready')
  const rect = (await dialog.boundingBox())!
  await page.mouse.move(
    rect.x + rect.width / 2 + 50,
    rect.y + rect.height / 2,
    {steps: 12},
  )
  await page.keyboard.press('0')
  await expect(dialog).toHaveAttribute('data-status', 'ready')
  expect(await saved(page)).toEqual(initial)
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2, {
    button: 'right',
  })
  await expect(dialog).toHaveCount(0)
  await expect(mode).toHaveAttribute('aria-label', 'Object mode')
  expect(await saved(page)).toEqual(initial)
})

test('M5 mouse confirmation preserves the constrained move and a resize cancels the next gesture', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  await page.mouse.click(720, 500)
  await page.keyboard.press('Tab')
  await page.mouse.click(720, 500)
  await expect(page.locator('.cs-selection-count')).toHaveText('1')
  const initial = await saved(page)
  const dialog = page.locator('[data-model-panel][data-gesture="G"]')
  await page.keyboard.press('g')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('x')
  await page.keyboard.down('Control')
  await page.mouse.move(746, 501, {steps: 3})
  await expect(dialog).toHaveAttribute('data-status', 'ready')
  await expect(dialog.locator('[data-action=X]')).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(dialog.locator('output')).toHaveText('0.2 / 0 / 0 m')
  await page.mouse.click(746, 501)
  await page.keyboard.up('Control')
  await expect(dialog).toHaveCount(0)
  await expect(
    page.locator('[data-modifier=op1] [role=checkbox]'),
  ).toBeEnabled()
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(initial)
  await expect(page.locator('.cs-selection-count')).toHaveText('1')
  await page.keyboard.press('g')
  await expect(dialog).toBeVisible()
  await page.keyboard.down('Shift')
  await page.mouse.move(745, 501)
  await expect(dialog).toHaveAttribute('data-status', 'ready')
  await page.setViewportSize({width: 1400, height: 880})
  await page.keyboard.up('Shift')
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.cs-selection-count')).toHaveText('1')
  expect(await saved(page)).toEqual(initial)
})

async function exportModel(page: Page, format: 'GLB' | 'OBJ') {
  await page.mouse.click(720, 500, {button: 'right'})
  await page.getByText('Export model', {exact: true}).click({timeout: 8000})
  const dialog = page.getByRole('dialog', {name: 'Export model'})
  await expect(dialog.getByRole('button')).toHaveText(['GLB', 'OBJ', 'Cancel'])
  const next = page.waitForEvent('download', {timeout: 15000})
  await dialog.getByRole('button', {name: format}).click()
  const result = await next
  await expect(dialog).toHaveCount(0)
  expect(result.suggestedFilename()).toBe('studio.' + format.toLowerCase())
  const filePath = await result.path()
  if (!filePath) throw new Error(format + ' download failed')
  return (await import('node:fs/promises')).readFile(filePath)
}

test('object context menu exports GLB and OBJ without changing the solid', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const initial = await saved(page)
  await page.locator('[data-tool-menu=modeling]').click()
  const menu = page.locator('[data-tool-menu-content=modeling]')
  await expect(menu).toBeVisible()
  await expect(menu).not.toContainText(/Geometry report|Export model/)
  await page.keyboard.press('Escape')
  expect((await exportModel(page, 'GLB')).toString('ascii', 0, 4)).toBe('glTF')
  expect((await exportModel(page, 'OBJ')).toString()).toMatch(/^v /m)
  expect(await saved(page)).toEqual(initial)
})

test('M6 advanced modeling saves, rejects invalid scripts, inspects, exports and imports editable geometry', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const initial = await saved(page)
  await addModifier(page, 'Advanced modeling')
  const operator = page.locator('[data-studio-recipe]')
  await expect(operator.locator('textarea')).toHaveCount(0)
  await operator
    .getByRole('button', {name: 'Edit procedural geometry', exact: true})
    .click()
  const dialog = page.getByRole('dialog', {name: 'Edit procedural geometry'})
  await expect(dialog).toBeVisible()
  await expect(
    dialog.getByRole('tab', {name: 'Advanced script', exact: true}),
  ).toHaveAttribute('aria-selected', 'true')
  await dialog
    .getByRole('tab', {name: 'Preset and parameters', exact: true})
    .click()
  await choose(dialog.getByRole('combobox', {name: 'Preset'}), {
    label: 'Custom script',
  })
  await expect(
    dialog.getByRole('tab', {name: 'Advanced script', exact: true}),
  ).toHaveAttribute('aria-selected', 'true')
  await expect(
    page.getByRole('dialog', {name: 'Edit procedural geometry'}),
  ).toHaveCount(1)
  await dialog
    .getByRole('textbox', {name: 'Script', exact: true})
    .fill('result = nonexistent()')
  await dialog.getByRole('button', {name: 'Apply', exact: true}).click()
  await expect(
    page.getByRole('alert').filter({hasText: 'nonexistent'}),
  ).toBeVisible()
  expect(await saved(page)).toBe(initial)
  await dialog
    .getByRole('tab', {name: 'Preset and parameters', exact: true})
    .click()
  await choose(dialog.getByRole('combobox', {name: 'Preset'}), {label: 'cyl'})
  await dialog.getByLabel('Radius', {exact: true}).fill('0.3')
  await dialog.getByRole('button', {name: 'Apply', exact: true}).click()
  await expect(dialog).toHaveCount(0)
  const first = page.locator('[data-modifier=op1]')
  await expect(first.getByRole('checkbox')).toBeEnabled()
  await expect(first).toContainText('Procedural geometry')
  const built = await saved(page)
  const created = await page.evaluate(() =>
    window.takeoverHost.api.modeling.inspect({
      objectId: 'model:Parametric box',
    }),
  )
  expect(created.modifiers[0]).toMatchObject({
    kind: 'operation',
    op: 'cyl',
    params: {radius: 0.3, height: 1},
  })
  expect(created.modifiers[0]).not.toHaveProperty('code')
  expect(created.faces.some((f) => f.tags?.includes('top'))).toBe(true)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(initial)
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect.poll(() => saved(page)).toEqual(built)
  await page.evaluate(
    (data) => sessionStorage.setItem('takeover-modeling', data),
    built,
  )
  await open(page)
  const features = await page.evaluate(() =>
    window.takeoverHost.api.modeling.inspect({
      objectId: 'model:Parametric box',
      sectionHeight: 0.25,
    }),
  )
  expect(features.analysis).toMatchObject({metrics: {watertight: true}})
  await page.mouse.click(720, 500)
  await expect(first.getByRole('checkbox')).toBeEnabled()
  const edit = first.getByRole('button', {name: /Edit parameters/})
  await edit.click()
  const inline = first.locator('[data-studio-recipe]')
  await expect(inline.getByLabel('Radius', {exact: true})).toHaveValue('0.3')
  await expect(inline.locator('textarea')).toHaveCount(0)
  await inline
    .getByRole('button', {name: 'Edit procedural geometry', exact: true})
    .click()
  const reopened = page.getByRole('dialog', {
    name: 'Edit procedural geometry',
  })
  await expect(
    reopened.getByRole('textbox', {name: 'Script', exact: true}),
  ).toHaveValue(/result = cyl/)
  await reopened
    .getByRole('textbox', {name: 'Script', exact: true})
    .fill('result = sphere(0.2)')
  await reopened.getByRole('button', {name: 'Cancel', exact: true}).click()
  await expect(reopened).toHaveCount(0)
  await inline
    .getByRole('button', {name: 'Edit procedural geometry', exact: true})
    .click()
  const restored = page.getByRole('dialog', {
    name: 'Edit procedural geometry',
  })
  await expect(
    restored.getByRole('textbox', {name: 'Script', exact: true}),
  ).toHaveValue(/result = cyl/)
  await restored.getByRole('button', {name: 'Cancel', exact: true}).click()
  await expect(restored).toHaveCount(0)
  await edit.click()
  expect(features.analysis.metrics.volume).toBeGreaterThan(0)
  const buffer = await exportModel(page, 'OBJ')
  await page
    .locator('input[type=file][accept=".glb,.obj,.stl"]')
    .setInputFiles({
      name: 'test.obj',
      mimeType: 'model/obj',
      buffer,
    })
  const importEditor = page.locator('[data-studio-recipe]')
  await expect(importEditor).toHaveCount(1)
  await importEditor.getByRole('button', {name: 'Apply', exact: true}).click()
  await expect(
    page.locator('[data-modifier=op2]').getByRole('checkbox'),
  ).toBeEnabled()
  const inspected = await page.evaluate(() =>
    window.takeoverHost.api.modeling.inspect({
      objectId: 'model:Parametric box',
    }),
  )
  expect(inspected.modifiers[1].asset).toEqual({format: 'obj'})
})

test('M6 compares native solids after an Agent recipe edit in the same viewport', async ({
  page,
}) => {
  await open(page)
  const result = await page.evaluate(async () => {
    const {modeling} = window.takeoverHost.api
    const base = {
      id: 'box',
      kind: 'box',
      size: [1, 1, 1],
      anchor: 'bottomCenter',
    } as const
    const a = await modeling.create({
      name: 'Target',
      position: {x: 0, y: 0, z: 0},
      base: {...base, size: [1, 1, 1]},
    })
    const b = await modeling.create({
      name: 'Peer',
      position: {x: 3, y: 0, z: 0},
      base: {...base, size: [1, 1, 1]},
    })
    const target = await modeling.inspect({objectId: a.objectId})
    await modeling.apply({
      objectId: a.objectId,
      expectedRevision: target.revision,
      expectedInputHash: target.inputHash,
      ops: [
        {
          op: 'append',
          modifier: {
            kind: 'recipe',
            enabled: true,
            id: 'op1',
            code: 'result = base | subsurf(1, crease=45)',
          },
        },
      ],
    })
    return (
      await modeling.inspect({
        objectId: a.objectId,
        compareTo: b.objectId,
        sectionHeight: 0.5,
      })
    ).analysis
  })
  expect(result).toMatchObject({
    metrics: {volume: expect.closeTo(1, 4)},
    clearance: {min_distance: expect.closeTo(2, 4), intersecting: false},
  })
})

test('M13 constraints preserve the gap after resizing the referenced solid', async ({
  page,
}) => {
  await open(page)
  const result = await page.evaluate(async () => {
    const {modeling} = window.takeoverHost.api
    const create = (name: string, x: number) =>
      modeling.create({
        name,
        position: {x, y: 0, z: 0},
        base: {id: 'box', kind: 'box', size: [1, 1, 1], anchor: 'bottomCenter'},
      })
    const a = await create('Target', 0)
    const b = await create('Peer', 3)
    const inspect = () =>
      modeling.inspect({objectId: a.objectId, compareTo: b.objectId})
    const initial = await modeling.inspect({objectId: a.objectId})
    await modeling.apply({
      objectId: a.objectId,
      expectedRevision: initial.revision,
      expectedInputHash: initial.inputHash,
      ops: [
        {
          op: 'append',
          modifier: {
            id: 'op1',
            enabled: true,
            kind: 'constraint',
            relativeTo: b.objectId,
            axis: 'X',
            mode: 'below',
            gap: 0.25,
          },
        },
      ],
    })
    const before = await inspect()
    const peer = await modeling.inspect({objectId: b.objectId})
    await modeling.apply({
      objectId: b.objectId,
      expectedRevision: peer.revision,
      expectedInputHash: peer.inputHash,
      ops: [{op: 'setParam', id: 'box', field: 'width', value: 2}],
    })
    const after = await inspect()
    return [before.analysis, after.analysis]
  })
  for (const analysis of result)
    expect(analysis).toMatchObject({
      clearance: {min_distance: expect.closeTo(0.25, 4), intersecting: false},
    })
  await page
    .locator('[data-header]')
    .filter({has: page.getByText('Target', {exact: true})})
    .click()
  const tools = page.locator('[data-constraint-tools]')
  await expect(tools).not.toHaveAttribute('open', '')
  await tools.locator('.cs-property-section-summary').click()
  await expect(tools).toHaveAttribute('open', '')
  await choose(tools.getByRole('combobox', {name: 'Spatial constraint'}), 'op1')
  await expect(tools.getByRole('combobox', {name: 'Axis'})).toHaveAttribute(
    'data-value',
    'X',
  )
  const gap = tools.getByRole('spinbutton')
  await expect(gap).toHaveValue('0.25')
  await gap.fill('0.5')
  await tools.getByRole('button', {name: 'Apply', exact: true}).click()
  // The form resets only after the exact solve and the scene commit.
  await expect(gap).toHaveValue('0')
  const readGap = () =>
    page.evaluate(
      async () =>
        (
          await window.takeoverHost.api.modeling.inspect({
            objectId: 'model:Target',
          })
        ).modifiers[0].gap,
    )
  await expect.poll(readGap).toBe(0.5)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(readGap).toBe(0.25)
})

test('M14 array edits preserve count and tilt across drag, cancel and undo', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  await startModifier(page, 'linearArray')
  const edit = action(page, 'Drag in viewport')
  await more(page)
  await expect(edit).toBeEnabled()
  const before = await saved(page)
  const parameter = page.locator('[data-name=patternParameter]')
  const value = page.locator('input[name=patternValue]')
  await modifierCommand(page, 'Drag in viewport')
  await choose(parameter, 'copies')
  await value.fill('4')
  await value.press('Enter')
  await expect(parameter).toHaveCount(0)
  const counted = await saved(page)
  expect(counted).not.toEqual(before)
  for (const cancel of [true, false]) {
    await modifierCommand(page, 'Drag in viewport')
    await choose(parameter, 'tilt1')
    await pullModifier(page, 30, cancel)
  }
  await action(page, 'Edit parameters Linear array #1').click()
  await expect(page.locator('input[name=copies]')).toHaveValue('4')
  await expect(page.locator('input[name=tiltZ]')).not.toHaveValue('0')
  await expect(page.locator('input[name=tiltY]')).toHaveValue('0')
  await action(page, 'Edit parameters Linear array #1').click()
  await expect(page.locator('input[name=copies]')).toHaveCount(0)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(counted)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(before)
})

test('M14 draw an extrusion with a hole and undo a single committed profile', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const before = await saved(page)
  const editor = page.locator('[data-model-panel=toolbar][data-profile-draw]')
  const drawing = page.locator('[data-creation-canvas]')
  await command(page, 'modeling', 'tools.profile')
  await expect(editor.locator('[data-name=drawTool]')).toHaveAttribute(
    'data-value',
    'extrude2d',
  )
  // The projected line can be horizontal with zero bounding-box height.
  const edge = (await drawing.locator('[data-edge="0"]').boundingBox())!
  await page.mouse.click(edge.x + edge.width / 2, edge.y + edge.height / 2)
  await expect(drawing.locator('[data-draw-point]')).toHaveCount(5)
  await page.keyboard.press('Escape')
  await expect(editor).toHaveCount(0)
  expect(await saved(page)).toEqual(before)

  await command(page, 'modeling', 'tools.profile')
  await expect(drawing.locator('[data-draw-point]')).toHaveCount(4)
  await editor.locator('[name=drawHeight]').fill('2')
  await editor.locator('[data-add-section]').click()
  await expect(editor.locator('[data-primary]')).toBeDisabled()
  for (const [x, z] of [
    [-0.2, -0.2],
    [0, 0.2],
    [0.2, -0.2],
  ]) {
    await editor.locator('[data-add-point]').click()
    await editor.locator('[data-tool-settings]').click()
    await editor.locator('[name=pointX]').fill(String(x))
    await editor.locator('[name=pointZ]').fill(String(z))
    await page.keyboard.press('Escape')
  }
  await expect(drawing.locator('[data-draw-point]')).toHaveCount(3)
  expect(await saved(page)).toEqual(before)
  await editor.locator('[data-primary]').click()
  await expect(editor).toHaveCount(0)
  const model = await page.evaluate(() =>
    window.takeoverHost.api.modeling.inspect({
      objectId: 'model:Parametric box',
      sectionHeight: 1,
    }),
  )
  expect(model.modifiers).toMatchObject([
    {
      kind: 'operation',
      op: 'extrude2d',
      params: {
        height: 2,
        holes: [
          [
            [-0.2, 0.2],
            [0, -0.2],
            [0.2, 0.2],
          ],
        ],
      },
    },
  ])
  expect(model.analysis).toMatchObject({
    metrics: {volume: expect.closeTo(1.84, 4), watertight: true},
  })
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(before)
})

test('M14 primitive placement previews a gear, cancels, then creates an editable solid', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  const before = await saved(page)
  const ids = await page.evaluate(async () =>
    (await window.takeoverHost.api.scene.getSnapshot()).objects.map(
      (o) => o.id,
    ),
  )
  const overlay = page.locator('[data-primitive-overlay]')
  for (const cancel of [true, false]) {
    await command(page, 'add', 'add.primitive')
    const inspector = page.locator(
      '[data-model-panel=toolbar][data-primitive-creation]',
    )
    await expect(inspector).toBeVisible()
    await expect(overlay).toBeVisible()
    await expect(
      page.locator('[data-creation-canvas] :is(input,button,.cs-sketch-head)'),
    ).toHaveCount(0)
    await expect(inspector.getByRole('status')).toContainText('center')
    await expect(page.locator('.cs-model-backdrop')).toHaveCount(0)
    await choose(page.locator('[data-primitive-kind]'), 'gear')
    await inspector.locator('[data-tool-settings]').click()
    await page.locator('[data-primitive-segments]').fill('12')
    await page.keyboard.press('Escape')
    await expect(inspector.locator('.cs-context-options')).toBeHidden()
    await expect(inspector).toBeVisible()
    const rect = (await overlay.boundingBox())!
    const x = Math.round(rect.x + rect.width / 2)
    const y = Math.round(rect.y + rect.height * 0.6)
    await page.mouse.click(x, y)
    await page.mouse.click(x + 40, y)
    await page.mouse.move(x + 40, y - 40)
    await expect(overlay.locator('path')).toHaveAttribute('d', /\S/)
    expect(await saved(page)).toEqual(before)
    if (cancel) await page.keyboard.press('Escape')
    else await page.mouse.click(x + 40, y - 40)
    await expect(overlay).toHaveCount(0)
    if (cancel) expect(await saved(page)).toEqual(before)
  }
  const model = await page.evaluate(async (ids) => {
    const {scene, modeling} = window.takeoverHost.api
    const added = (await scene.getSnapshot()).objects.filter(
      (o) => !ids.includes(o.id),
    )
    if (added.length !== 1) throw new Error('Expected exactly one new solid')
    return modeling.inspect({objectId: added[0].id})
  }, ids)
  expect(model.modifiers).toMatchObject([
    {
      kind: 'operation',
      op: 'gear',
      params: {teeth: 12, height: 1.5},
    },
  ])
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(before)
})

test('M14 oblique plane, deformation cage and direct shell share cancel and single undo', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const before = await saved(page)
  const dialog = page.locator('[data-model-panel][data-operation]')
  await command(page, 'modeling', 'tools.modify')
  await expect(dialog).toHaveAttribute('data-status', 'ready')
  await page.mouse.move(617, 425)
  await page.mouse.down()
  await page.mouse.move(840, 486, {steps: 3})
  await page.mouse.up()
  await expect(dialog).toHaveAttribute('data-status', 'ready')
  expect(await saved(page)).toEqual(before)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await command(page, 'modeling', 'tools.deform')
  await choose(dialog.locator('[data-name=operationTool]'), 'lattice')
  await expect(dialog.locator('[data-handle]')).toHaveCount(8)
  const handle = dialog.locator('[data-handle="7"]')
  const pos = (await handle.boundingBox())!
  await page.mouse.move(pos.x + 6, pos.y + 6)
  await page.mouse.down()
  await page.mouse.move(pos.x + 28, pos.y + 6, {steps: 3})
  await page.mouse.up()
  await expect(dialog).toHaveAttribute('data-status', 'ready')
  expect(await saved(page)).toEqual(before)
  await dialog.locator('[data-primary]').click()
  await expect(dialog).toHaveCount(0)
  const getModel = () =>
    page.evaluate(() =>
      window.takeoverHost.api.modeling.inspect({
        objectId: 'model:Parametric box',
      }),
    )
  expect((await getModel()).modifiers).toMatchObject([
    {kind: 'operation', op: 'lattice'},
  ])
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(before)
  await page.mouse.click(720, 500)
  await page.keyboard.press('Tab')
  await page.mouse.click(720, 500)
  await expect(page.locator('.cs-selection-count')).toHaveText('1')
  await page.keyboard.press('F3')
  await page.locator('[data-command-menu] input').fill('shell')
  await page.keyboard.press('Enter')
  await page.keyboard.type('0.1')
  await expect(page.locator('[data-gesture=H]')).toHaveAttribute(
    'data-status',
    'ready',
  )
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-modifier=op1]')).toContainText('Shell')
  // The preview also shows a modifier row. Undo only after the exact worker
  // result has been written to the document and the gesture has finished.
  await expect(page.locator('[data-gesture=H]')).toHaveCount(0)
  expect((await getModel()).modifiers).toMatchObject([
    {kind: 'shell', thickness: 0.1},
  ])
  expect(await saved(page)).not.toEqual(before)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(before)
})

test('M14 selected face material and UV viewport preview preserve the document until confirmation', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const before = await saved(page)
  await page.mouse.click(720, 500)
  await page.keyboard.press('Tab')
  await page.mouse.click(720, 500)
  await expect(page.locator('.cs-selection-count')).toHaveText('1')
  const tools = page.locator('[data-surface-tools]')
  await command(page, 'modeling', 'tools.surface')
  await choose(tools.locator('[data-slot=select-trigger]'), 'unwrap')
  await expect(tools.locator('[data-uv-preview] path').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tools.locator('.cs-context-options')).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(tools).toHaveCount(0)
  await expect(page.locator('.cs-selection-count')).toHaveText('1')
  await command(page, 'modeling', 'tools.surface')
  await choose(tools.locator('[data-slot=select-trigger]'), 'mat')
  await tools.locator('[data-color-hex]').fill('#ed3010')
  expect(await saved(page)).toEqual(before)
  await tools.getByRole('button', {name: 'Apply'}).click()
  await expect(tools).toHaveCount(0)
  await expect(page.locator('[data-modifier=op1]')).toContainText('Face color')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(before)
})

test('M14 pick boolean operands in the viewport and preview a constraint gap', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  await add(page)
  // The first inspector stays enabled while the second kernel job runs.
  // Capture the baseline only once both solids are in the committed scene.
  await expect
    .poll(async () => (await saved(page)).match(/"modelingDocument":/g)?.length)
    .toBe(2)
  await expect(page.locator('[data-tool-menu=modeling]')).toBeEnabled()
  const before = await saved(page)
  await addModifier(page, 'Boolean')
  const booleans = page.locator('[data-boolean-tools]')
  await booleans.getByRole('radio', {name: 'Union'}).click()
  await booleans.getByRole('button', {name: 'Pick in viewport'}).click()
  await page.mouse.click(720, 500)
  const panel = page.locator('[data-model-panel=toolbar]')
  await expect(page.locator('[data-modifier=op1]')).toContainText('Union')
  await expect(panel).toHaveCount(0)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(before)
  const constraint = page.locator('[data-constraint-tools]')
  await expect(constraint).not.toHaveAttribute('open', '')
  await constraint.getByRole('button', {name: 'Add constraint'}).click()
  await expect(constraint).toHaveAttribute('open', '')
  await choose(constraint.getByRole('combobox', {name: 'Reference solid'}), {
    index: 1,
  })
  await constraint.getByRole('button', {name: 'Preview step'}).click()
  await panel.locator('input[type=number]').fill('0.25')
  expect(await saved(page)).toEqual(before)
  await panel.getByRole('button', {name: 'Apply'}).click()
  await expect(panel).toHaveCount(0)
  await expect(page.locator('[data-modifier=op1]')).toContainText(
    'Spatial constraint',
  )
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(before)
})

test('M15 mode-aware commands, context menu, plane scale, F9 adjustment and undo', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  const press = (key: string) => page.keyboard.press(key)
  const menu = page.locator('[data-command-menu]')
  await press('Shift+a')
  await expect(menu).toHaveAttribute('data-command-menu', 'add')
  await menu.locator('[data-operator="add.box"]').click()
  await expect(width(page)).toHaveValue('1 m')
  const before = await saved(page)
  await page.locator('.cs-toolbar-bar [data-operator="search"]').click()
  await menu.locator('input').fill('mesh.bend')
  await press('Enter')
  await expect(
    page.locator('[data-model-panel][data-operation=bend]'),
  ).toHaveAttribute('data-status', 'ready')
  await page.mouse.click(740, 500, {button: 'right'})
  await expect(
    page.locator('[data-model-panel][data-operation=bend]'),
  ).toHaveCount(0)
  expect(await saved(page)).toEqual(before)
  await width(page).focus()
  await press('F3')
  await expect(menu).toHaveCount(0)
  await press('Escape')
  await page.mouse.click(720, 500)
  await press('Tab')
  await page.mouse.click(720, 500)
  await expect(page.locator('.cs-selection-count')).toHaveText('1')
  await expect(
    page.locator('[data-quick-tool="transform.resize"]'),
  ).toBeEnabled()
  await press('F3')
  await expect(menu).toHaveAttribute('data-command-menu', 'search')
  await press('Escape')
  await page.mouse.click(720, 500, {button: 'right'})
  await expect(menu).toHaveAttribute('data-command-menu', 'context')
  await expect(menu.locator('[data-operator="mesh.shell"]')).toHaveCount(1)
  await press('Escape')
  await expect(page.locator('.cs-selection-count')).toHaveText('1')
  await press('s')
  const dialog = page.locator('[data-gesture=S]')
  await expect(dialog).toBeVisible()
  await press('Shift+z')
  await expect(dialog.locator('[data-plane=Z]')).toBeVisible()
  await page.keyboard.type('0.85')
  await expect(dialog).toHaveAttribute('data-status', 'ready')
  expect(await saved(page)).toEqual(before)
  await press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(
    page.locator('[data-modifier=op1] [role=checkbox]').first(),
  ).toBeEnabled()
  const scaled = await saved(page)
  expect(scaled).not.toEqual(before)
  await press('F9')
  const panel = page.locator('[data-adjust-last=op1]')
  await expect(panel.locator('[data-slot=select-trigger]')).toHaveAttribute(
    'data-value',
    'XY',
  )
  await setParameter(panel.locator('[name=factor]'), '0.75')
  await expect(panel).toHaveCount(0)
  await expect.poll(() => saved(page)).not.toEqual(scaled)
  await expect(page.locator('[data-modifier=op2]')).toHaveCount(0)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(scaled)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(before)
})

test('M15 F9 reopens a committed deformation but never a cancelled draft or an undone step', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const before = await saved(page)
  const editor = page.locator('[data-model-panel][data-operation=bend]')
  await page.mouse.click(720, 500)
  await page.keyboard.press('F3')
  await page.locator('[data-command-menu] input').fill('mesh.bend')
  await page.keyboard.press('Enter')
  await expect(editor).toHaveAttribute('data-status', 'ready')
  await editor.locator('[data-primary]').click()
  await expect(
    page.locator('[data-modifier=op1] [role=checkbox]').first(),
  ).toBeEnabled()
  await expect(editor).toHaveCount(0)
  const bent = await saved(page)
  expect(bent).not.toEqual(before)
  await page.keyboard.press('F9')
  await expect(editor).toBeVisible()
  await expect(editor.locator('[data-tool]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(editor).toHaveCount(0)
  expect(await saved(page)).toEqual(bent)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(before)
  await expect(page.locator('[data-modifier]')).toHaveCount(0)
  await page.keyboard.press('F3')
  await expect(page.locator('[data-command-menu]')).toBeVisible()
  await expect(page.locator('[data-operator="operator.adjust"]')).toHaveCount(0)
})

test('M15 object transforms preview without committing, cancel and undo as single steps', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  await page.mouse.click(720, 500)
  const before = await saved(page)

  // Escape and right-click must both discard the numeric preview.
  await page.keyboard.press('g')
  await page.keyboard.press('x')
  await page.keyboard.type('2')
  const hud = page.locator('.cs-viewport-hud')
  await expect(hud).toBeVisible()
  await expect(hud.getByRole('status')).toContainText('X 2')
  await expect(hud.locator('kbd')).toHaveText(['Ctrl', 'Shift', 'Enter', 'Esc'])
  expect(await saved(page)).toEqual(before)
  await page.keyboard.press('Escape')
  await expect(hud).toBeHidden()
  expect(await saved(page)).toEqual(before)
  await page.keyboard.press('r')
  await page.keyboard.press('z')
  await page.keyboard.type('90')
  await page.mouse.click(720, 500, {button: 'right'})
  expect(await saved(page)).toEqual(before)

  await page.keyboard.press('g')
  await page.keyboard.press('x')
  await page.keyboard.type('2')
  await page.keyboard.press('Enter')
  await expect.poll(() => saved(page)).not.toEqual(before)
  const moved = await saved(page)
  await page.keyboard.press('r')
  await page.keyboard.press('z')
  await page.keyboard.type('90')
  await page.keyboard.press('Enter')
  await expect.poll(() => saved(page)).not.toEqual(moved)
  const rotated = await saved(page)
  await page.keyboard.press('s')
  await page.keyboard.type('2')
  await page.keyboard.press('Enter')
  await expect.poll(() => saved(page)).not.toEqual(rotated)
  for (const state of [rotated, moved, before]) {
    await page.evaluate(() => window.takeoverHost.api.history.undo())
    await expect.poll(() => saved(page)).toEqual(state)
  }
})

test('M15 viewport settings and 3D cursor are accessible without changing the scene', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  const before = await saved(page)
  const panel = page.locator('.cs-viewport-panel')
  const strip = page.locator('.cs-viewport-settings-strip')
  await expect(page.locator('.cs-viewport-status')).toHaveCount(0)
  await expect(page.locator('.cs-viewport-hud')).toBeHidden()
  await expect(panel).toHaveCount(0)
  await expect(strip.getByRole('combobox')).toHaveCount(0)
  const pivot = panel.getByLabel('Pivot')
  const orientation = panel.getByLabel('Orientation')
  await page.keyboard.press('n')
  await expect(panel).toBeVisible()
  await expect(panel).toContainText('Viewport settings')
  await expect(panel).toContainText('Pivot')
  await expect(panel).toContainText('Orientation')
  await expect(panel).toContainText('Snap')
  const snap = panel.getByRole('checkbox')
  await page.keyboard.press('Shift+Tab')
  await expect(snap).toBeChecked()
  await page.keyboard.press('Shift+Tab')
  await expect(snap).not.toBeChecked()
  const target = panel.getByRole('combobox').nth(2)
  await choose(target, 'vertex', 4)
  await expect(panel.locator('[data-value="vertex"]')).toBeVisible()
  await expect(snap).not.toBeChecked()
  await strip.locator('[aria-keyshortcuts="Shift+Tab"]').click()
  await expect(snap).toBeChecked()
  await choose(pivot, 'individual', 4)
  await expect(pivot).toHaveAttribute('data-value', 'individual')
  await expect(panel.getByLabel('Pivot')).toHaveAttribute(
    'data-value',
    'individual',
  )
  await choose(panel.getByLabel('Orientation'), 'local')
  await expect(orientation).toHaveAttribute('aria-description', 'Local')
  await choose(panel.getByLabel('Pivot'), 'cursor')
  await expect(pivot).toHaveAttribute('aria-description', 'Cursor')
  const x = panel.getByLabel('Cursor (world) X')
  const z = panel.getByLabel('Cursor (world) Z')
  await expect(x).toHaveValue('0')
  await expect(z).toHaveValue('0')
  const canvas = (await page.locator('.cs-editor canvas').boundingBox())!
  await page.keyboard.down('Shift')
  await page.mouse.click(
    canvas.x + canvas.width * 0.6,
    canvas.y + canvas.height * 0.65,
    {button: 'right'},
  )
  await page.keyboard.up('Shift')
  await expect
    .poll(async () => `${await x.inputValue()},${await z.inputValue()}`)
    .not.toBe('0,0')
  await expect(page.locator('[data-command-menu]')).toHaveCount(0)
  await panel.getByRole('button', {name: 'Reset cursor'}).click()
  await expect(x).toHaveValue('0')
  await expect(z).toHaveValue('0')
  expect(await saved(page)).toEqual(before)
  await page.keyboard.press('n')
  await expect(panel).toHaveCount(0)
})

test('M15 F9 edits the newly authored base and the command search starts a specific primitive', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await page.keyboard.press('Shift+a')
  await page.locator('[data-command-menu] [data-operator="add.box"]').click()
  await expect(width(page)).toHaveValue('1 m')
  const original = await saved(page)
  await page.keyboard.press('F9')
  const adjust = page.locator('[data-adjust-last=base]')
  await expect(adjust).toHaveAttribute('data-model-panel', 'last')
  await expect(
    page.locator('.cs-model-backdrop,[aria-modal=true]'),
  ).toHaveCount(0)
  const toggle = adjust.locator('.cs-last-operation > .cs-model-heading')
  await toggle.click()
  await expect(adjust.locator('input[name=width]')).toBeHidden()
  await page.keyboard.press('F9')
  await expect(adjust.locator('input[name=width]')).toBeVisible()
  await expect(adjust.locator('input[name=width]')).toHaveValue('1')
  const outside = page.locator('.cs-studio-inspector-toggle')
  await outside.focus()
  await expect(outside).toBeFocused()
  await expect(adjust).toBeVisible()
  expect(await saved(page)).toEqual(original)
  await setParameter(adjust.locator('input[name=width]'), '1.5')
  await expect(adjust).toHaveCount(0)
  await expect(width(page)).toHaveValue('1.5 m')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(original)
  await page.keyboard.press('F3')
  const menu = page.locator('[data-command-menu]')
  await menu.locator('input').fill('add.gear')
  await menu.locator('[data-operator="add.gear"]').click()
  const tool = page.locator('[data-primitive-creation]')
  await expect(tool).toBeVisible()
  await expect(tool.locator('[data-primitive-kind]')).toHaveAttribute(
    'data-value',
    'gear',
  )
  await page.setViewportSize({width: 848, height: 620})
  await expect
    .poll(async () => {
      return tool.evaluate((el) => {
        const bar = el.querySelector('.cs-context-bar')
        return (
          !!bar &&
          bar.clientHeight === 40 &&
          bar.querySelector('[data-primitive-kind]')?.getBoundingClientRect()
            .height === 32 &&
          bar.scrollWidth <= bar.clientWidth &&
          bar.getBoundingClientRect().right <= innerWidth
        )
      })
    })
    .toBe(true)
  await page.keyboard.press('Escape')
  await expect(tool).toHaveCount(0)
  expect(await saved(page)).toEqual(original)
})

test('M16 X-ray, selection, delete preview rollback, open surface and undo', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const initial = await saved(page)
  const press = (key: string) => page.keyboard.press(key)
  const count = page.locator('.cs-selection-count')
  await page.mouse.click(720, 500)
  await press('Tab')
  await press('1')
  await press('Alt+z')
  await page.mouse.move(620, 400)
  await page.mouse.down()
  await page.mouse.move(825, 610, {steps: 4})
  await page.mouse.up()
  await expect(count).toHaveText('8')
  await press('Alt+a')
  await expect(count).toHaveCount(0)
  await press('Control+i')
  await expect(count).toHaveText('8')
  await press('Alt+z')
  await press('3')
  await press('a')
  await expect(count).toHaveText('6')
  await press('Alt+a')
  await page.mouse.click(720, 500)
  await expect(count).toHaveText('1')
  const dialog = page.locator('[data-model-panel][data-mesh-edit=deleteFaces]')
  await press('x')
  await expect(dialog).toHaveAttribute('data-status', 'ready')
  expect(await saved(page)).toEqual(initial)
  await press('Escape')
  await expect(count).toHaveText('1')
  await press('Delete')
  await expect(dialog).toHaveAttribute('data-status', 'ready')
  await press('Enter')
  const op = page.locator('[data-modifier=op1]')
  await expect(dialog).toHaveCount(0)
  await expect(op).toContainText('Delete faces')
  await expect(op.getByRole('checkbox')).toBeEnabled()
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(op).toHaveCount(0)
  expect(await saved(page)).toEqual(initial)
})
test('M16 Knife accepts a stroke and undoes just one step', async ({page}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const initial = await saved(page)
  await page.mouse.click(720, 500)
  await page.keyboard.press('Tab')
  await page.keyboard.press('k')
  const knife = page.locator('[data-model-panel][data-operation=knife]')
  await expect(knife).toBeVisible()
  await page.mouse.click(705, 490)
  await page.mouse.click(735, 511)
  await expect(knife).toHaveAttribute('data-status', 'ready')
  await page.keyboard.press('Backspace')
  await expect(knife).toHaveAttribute('data-status', 'idle')
  await page.mouse.click(735, 511)
  await expect(knife).toHaveAttribute('data-status', 'ready')
  expect(await saved(page)).toEqual(initial)
  await page.keyboard.press('Enter')
  const op = page.locator('[data-modifier=op1]')
  await expect(knife).toHaveCount(0)
  await expect(op).toContainText('Knife')
  await expect(op.getByRole('checkbox')).toBeEnabled()
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(op).toHaveCount(0)
  expect(await saved(page)).toEqual(initial)
})

test('camera view preserves modeling toolbar buttons and order', async ({
  page,
}) => {
  await open(page)
  await page.evaluate(() =>
    window.takeoverHost.api.cameras.create({
      transform: {position: {x: 2, y: 2, z: 2}, rotation: {x: 0, y: 0, z: 0}},
    }),
  )
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const camera = page.getByRole('button', {name: 'Camera view'})
  const tools = page.locator('.cs-toolbar-bar button:visible')
  const layout = () =>
    tools.evaluateAll((nodes) =>
      nodes.map((node) => [
        node.getAttribute('aria-label'),
        Math.round(node.getBoundingClientRect().x),
        Math.round(node.getBoundingClientRect().y),
      ]),
    )
  const mode = page.locator('[data-solid-tools] [aria-keyshortcuts=Tab]')
  await expect(mode).toBeEnabled()
  const initial = await layout()
  expect(initial.length).toBeGreaterThan(8)
  await camera.click()
  await expect(camera).toHaveAttribute('aria-pressed', 'true')
  await expect(mode).toBeHidden()
  await expect.poll(layout).toEqual(initial)
  await camera.click()
  await expect(mode).toBeEnabled()
  await expect.poll(layout).toEqual(initial)
})

test('Toolbar mode follows selection and Tab', async ({page}) => {
  await open(page)
  const mode = page.locator('[data-solid-tools] [aria-keyshortcuts=Tab]')
  await expect(page.locator('[data-tool-menu=mode]')).toHaveCount(0)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  await expect(mode).toHaveAttribute('aria-label', 'Edit mode')
  await mode.click()
  await expect(mode).toHaveAttribute('aria-label', 'Object mode')
  await mode.click()
  await expect(mode).toHaveAttribute('aria-label', 'Edit mode')
  await page.keyboard.press('Tab')
  await expect(mode).toHaveAttribute('aria-label', 'Object mode')
})

test('Tab exposes selection transforms for vertices, edges and faces in the top toolbar', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const initial = await saved(page)
  await page.mouse.click(720, 500)
  const select = page
    .locator('.cs-toolbar-bar')
    .getByRole('button', {name: 'Select', exact: true})
  await expect(select).toBeEnabled()
  await page.keyboard.press('Tab')
  await expect(select).toBeVisible()
  await expect(select).toBeEnabled()
  await expect(select).toHaveAttribute('aria-pressed', 'true')
  const selected = () =>
    page.evaluate(
      async () => (await window.takeoverHost.api.selection.get()).objectIds,
    )
  const original = await selected()
  expect(original).toHaveLength(1)
  await select.click()
  await page.mouse.click(450, 270)
  await expect(select).toHaveAttribute('aria-pressed', 'true')
  expect(await selected()).toEqual(original)
  const buttons = page.locator(
    '.cs-toolbar-bar [data-quick-tool^="transform."]',
  )
  await expect(buttons).toHaveCount(3)
  for (const [mode, key] of [
    ['1', 'G'],
    ['2', 'R'],
    ['3', 'S'],
  ]) {
    await page.keyboard.press(mode)
    await page.keyboard.press('Alt+a')
    await expect(buttons.first()).toBeDisabled()
    await page.mouse.click(720, 500)
    await expect(page.locator('.cs-selection-count')).toHaveText('1')
    await page.locator(`.cs-toolbar-bar [aria-keyshortcuts="${key}"]`).click()
    const gesture = page.locator(`[data-model-panel][data-gesture="${key}"]`)
    await expect(gesture).toBeVisible()
    if (key !== 'S') {
      await page.keyboard.press('Escape')
      expect(await saved(page)).toEqual(initial)
    }
  }
  await page.keyboard.type('0.8')
  await expect(page.locator('[data-gesture=S]')).toHaveAttribute(
    'data-status',
    'ready',
  )
  await page.keyboard.press('Enter')
  await expect.poll(() => saved(page)).not.toEqual(initial)
  await page.keyboard.press('Tab')
  await expect(buttons).toHaveCount(0)
  await expect(select).toBeEnabled()
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(initial)
})

test('M16 proportional editing, GG slide and F9 subdivision use the same selection', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const initial = await saved(page)
  const press = (key: string) => page.keyboard.press(key)
  await page.mouse.click(720, 500)
  await press('Tab')
  await press('2')
  await page.mouse.click(720, 500)
  const count = page.locator('.cs-selection-count')
  await expect(count).toHaveText('1')
  await press('o')
  await press('g')
  const gesture = page.locator('[data-model-panel][data-gesture=G]')
  await expect(gesture).toContainText('Proportional editing')
  await press('ArrowUp')
  await expect(gesture).toContainText('1.2 m')
  await press('Escape')
  await expect(count).toHaveText('1')
  await press('o')
  await press('g')
  await expect(gesture).toBeVisible()
  await press('g')
  const dialog = page.locator('[data-model-panel][data-mesh-edit]')
  await expect(dialog).toHaveAttribute('data-mesh-edit', 'edgeSlide')
  await expect(dialog).toHaveAttribute('data-status', 'ready')
  await expect(
    page.locator('[data-model-panel=toolbar][data-mesh-edit]'),
  ).toBeVisible()
  await page.mouse.move(715, 500)
  await page.mouse.move(737, 500)
  await expect(dialog.locator('input')).not.toHaveValue('0.25')
  await press('Escape')
  await expect(count).toHaveText('1')
  expect(await saved(page)).toEqual(initial)
  await press('F3')
  const menu = page.locator('[data-command-menu]')
  await menu.locator('input').fill('mesh.subdivideEdges')
  await press('Enter')
  await expect(dialog).toHaveAttribute('data-status', 'ready')
  await press('2')
  await expect(dialog.locator('input')).toHaveValue('2')
  await press('Enter')
  const op = page.locator('[data-modifier=op1]')
  await expect(dialog).toHaveCount(0)
  await expect(op).toContainText('Subdivide edges')
  await expect(op.getByRole('checkbox')).toBeEnabled()
  await press('F9')
  await expect(dialog).toHaveAttribute('data-adjust-last', 'op1')
  await expect(dialog.locator('input')).toHaveValue('2')
  await press('Escape')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(op).toHaveCount(0)
  expect(await saved(page)).toEqual(initial)
})

async function createTwoSolids(page: Page, mixed = false, editable = false) {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await page.evaluate(async (editable) => {
    const {modeling, objects} = window.takeoverHost.api
    for (const x of [-1, 1]) {
      const {objectId} = await modeling.create({
        name: x < 0 ? 'Left solid' : 'Right solid',
        base: {id: 'box', kind: 'box', size: [1, 1, 1], anchor: 'bottomCenter'},
      })
      await objects.update({objectId, props: {position: {x, y: 0, z: 0}}})
      if (editable) {
        const view = await modeling.inspect({objectId, topology: true})
        const mesh = view.topology!.mesh
        await modeling.apply({
          objectId,
          expectedRevision: view.revision,
          expectedInputHash: view.inputHash,
          expectedGeneration: mesh.generation,
          ops: [
            {
              op: 'transform',
              selection: {vertices: mesh.vertices.map((v) => v.id)},
              matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0.05, 0, 1],
            },
          ],
        })
      }
    }
  }, editable)
  await expect(
    page.getByText('Right solid', {exact: true}).first(),
  ).toBeVisible()
  if (mixed) {
    // Fixture from a saved mesh. The two triangles have different UV values
    // for the shared corners and a wire attached to the first face.
    const state = JSON.parse(await saved(page))
    const right = state.sheetsById.Scene.staticOverrides.byObject['Right solid']
    const document = JSON.parse(right.modelingDocument)
    document.base = {
      id: 'mesh',
      kind: 'mesh',
      editable: {
        version: 1,
        generation: 7,
        nextId: 14,
        vertices: [
          [-0.5, 0, 0],
          [0.5, 0, 0],
          [0.5, 1, 0],
          [-0.5, 1, 0],
          [0.5, 1, 0.4],
        ].map((position, i) => ({id: i + 1, position})),
        edges: [
          [1, 2],
          [2, 3],
          [3, 1],
          [3, 4],
          [4, 1],
          [3, 5],
        ].map((vertices, i) => ({id: 6 + i, vertices, seam: i === 2})),
        faces: [
          {
            id: 12,
            vertices: [1, 2, 3],
            uv: [
              [0, 0],
              [1, 0],
              [1, 1],
            ],
            material: 7,
            tags: ['ink'],
            source: 'wall',
          },
          {
            id: 13,
            vertices: [1, 3, 4],
            uv: [
              [2, 0],
              [3, 1],
              [2, 1],
            ],
            material: 9,
            tags: ['panel'],
          },
        ],
      },
    }
    right.modelingDocument = JSON.stringify(document)
    await page.evaluate(
      (s) => sessionStorage.setItem('takeover-modeling', s),
      JSON.stringify(state),
    )
    await open(page)
    await expect(
      page.getByText('Right solid', {exact: true}).first(),
    ).toBeVisible()
  }
}

test('Shift picks objects in the viewport and the platform modifier toggles nonadjacent tree rows', async ({
  page,
}) => {
  await createTwoSolids(page)
  const selected = () =>
    page.evaluate(
      async () => (await window.takeoverHost.api.selection.get()).objectIds,
    )
  await page.mouse.click(590, 500)
  const left = await selected()
  expect(left).toHaveLength(1)
  await page.keyboard.down('Shift')
  await page.mouse.click(850, 500)
  await expect.poll(selected).toHaveLength(2)
  await page.mouse.click(470, 355)
  await expect.poll(selected).toHaveLength(2)
  await page.mouse.click(850, 500)
  await expect.poll(selected).toEqual(left)
  await page.keyboard.up('Shift')
  await add(page)
  const rows = page
    .locator('[data-header][data-object-key]')
    .filter({hasText: /Left solid|Right solid|Parametric box/i})
  await expect(rows).toHaveCount(3)
  await rows.first().click()
  const first = await selected()
  expect(first).toHaveLength(1)
  await rows
    .last()
    .click({modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control']})
  await expect.poll(selected).toHaveLength(2)
  await rows
    .last()
    .click({modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control']})
  await expect.poll(selected).toEqual(first)
  await rows.last().click()
  await expect.poll(selected).toHaveLength(1)
  expect(await selected()).not.toEqual(first)
})

async function selectTwoSolids(page: Page, mixed = false, editable = false) {
  await createTwoSolids(page, mixed, editable)
  const initial = await saved(page)
  await page.mouse.move(470, 355)
  await page.mouse.down()
  await page.mouse.move(964, 656, {steps: 4})
  await expect(page.locator('.cs-box-select')).toBeVisible()
  await page.mouse.up()
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          (await window.takeoverHost.api.selection.get()).objectIds.length,
      ),
    )
    .toBe(2)
  const press = (key: string) => page.keyboard.press(key)
  await expect(page.locator('[data-solid-tools]')).toBeVisible()
  await press('Tab')
  return {press, initial}
}

test('M16 box-select two solids and translate all vertices in one transaction', async ({
  page,
}) => {
  const {press, initial} = await selectTwoSolids(page)
  await press('1')
  await press('a')
  await expect(page.locator('.cs-selection-count')).toHaveText('16')
  await press('g')
  const gesture = page.locator('[data-model-panel][data-gesture=G]')
  await expect(gesture).toBeVisible()
  for (const key of 'z0.2') await press(key)
  await expect(gesture).toHaveAttribute('data-status', 'ready')
  expect(await saved(page)).toEqual(initial)
  await press('Enter')
  await expect(gesture).toHaveCount(0)
  await expect
    .poll(
      async () =>
        ((await saved(page)).match(/"move"|\\"move\\"/g) ?? []).length,
    )
    .toBe(2)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(initial)
})

function solidModifiers(page: Page) {
  return page.evaluate(() => {
    const state = window.takeoverHost.getCommittedSceneState()
    const objects = state.sheetsById.Scene.staticOverrides.byObject
    return ['Left solid', 'Right solid'].map(
      (name) => JSON.parse(String(objects[name].modelingDocument)).modifiers,
    )
  })
}

test('M17 multi-object subdivision, cancellation and F9 preserve one undo step per commit', async ({
  page,
}) => {
  const {press, initial} = await selectTwoSolids(page)
  const count = page.locator('.cs-selection-count')
  const dialog = page.locator(
    '[data-model-panel][data-mesh-edit=subdivideEdges]',
  )
  const openSubdivision = async () => {
    await press('F3')
    await page.locator('[data-command-menu] input').fill('mesh.subdivideEdges')
    await press('Enter')
    await expect(dialog).toHaveAttribute('data-mesh-targets', '2')
    await expect(dialog).toHaveAttribute('data-status', 'ready')
  }
  await press('2')
  await press('a')
  await expect(count).toHaveText('24')
  await press('g')
  await expect(page.locator('[data-model-panel][data-gesture=G]')).toBeVisible()
  await press('g')
  await expect(
    page.locator('[data-model-panel][data-mesh-edit=edgeSlide]'),
  ).toHaveAttribute('data-mesh-targets', '2')
  await press('Escape')
  await expect(count).toHaveText('24')
  await openSubdivision()
  await press('Escape')
  await expect(count).toHaveText('24')
  expect(await saved(page)).toBe(initial)
  await openSubdivision()
  await press('2')
  await press('Enter')
  await expect(dialog).toHaveCount(0)
  const effects = () => solidModifiers(page)
  const pair = (amount: number) =>
    Array.from({length: 2}, () => [
      expect.objectContaining({id: 'op1', op: 'subdivideEdges', amount}),
    ])
  await expect.poll(effects).toEqual(pair(2))
  const first = await saved(page)
  await press('F9')
  await expect(dialog).toHaveAttribute('data-adjust-last', 'op1')
  await expect(dialog.locator('input')).toHaveValue('2')
  await press('3')
  await expect(dialog).toHaveAttribute('data-status', 'ready')
  expect(await saved(page)).toBe(first)
  await press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect.poll(effects).toEqual(pair(3))
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(first)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(initial)
})

test('M17 rejected grouped deletion leaves both documents and the selection intact', async ({
  page,
}) => {
  const {press, initial} = await selectTwoSolids(page)
  await press('a')
  const count = page.locator('.cs-selection-count')
  await expect(count).toHaveText('12')
  await press('Delete')
  const dialog = page.locator('[data-model-panel][data-mesh-edit=deleteFaces]')
  await expect(dialog).toHaveAttribute('data-mesh-targets', '2')
  await expect(dialog).toHaveAttribute('data-status', 'invalid')
  await press('Enter')
  await expect(dialog).toBeVisible()
  await press('Escape')
  await expect(count).toHaveText('12')
  expect(await saved(page)).toBe(initial)
})

test('M17 extrudes the visible faces of two solids with one depth and one undo', async ({
  page,
}) => {
  const {press, initial} = await selectTwoSolids(page)
  await page.mouse.click(590, 500)
  await page.keyboard.down('Shift')
  await page.mouse.click(850, 500)
  await page.keyboard.up('Shift')
  const count = page.locator('.cs-selection-count')
  await expect(count).toHaveText('2')
  await press('e')
  const dialog = page.locator('[data-model-panel][data-gesture=E]')
  await expect(dialog).toHaveAttribute('data-mesh-targets', '2')
  for (const key of '0.2') await press(key)
  await expect(dialog).toHaveAttribute('data-status', 'ready')
  expect(await saved(page)).toBe(initial)
  await press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect
    .poll(() => solidModifiers(page))
    .toEqual(
      Array.from({length: 2}, () => [
        expect.objectContaining({kind: 'faceDetail', depth: 0.2}),
      ]),
    )
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(initial)
})

async function editFront(page: Page) {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const mode = page.locator('[data-solid-tools] [aria-keyshortcuts="3"]')
  await page.locator('[data-solid-tools] [aria-keyshortcuts="Tab"]').click()
  await expect(mode).toHaveAttribute('aria-pressed', 'true')
  await page.mouse.click(720, 500)
  const count = page.locator('.cs-selection-count')
  await expect(count).toHaveText('1')
  return count
}

test('M18 continue from generated caps through scale, inset, undo and redo', async ({
  page,
}) => {
  const count = await editFront(page)
  const press = (key: string) => page.keyboard.press(key)
  const run = async (key: string, digits: string) => {
    await press(key)
    const dialog = page.locator(
      '[data-model-panel][data-gesture=' + key.toUpperCase() + ']',
    )
    await expect(dialog).toBeVisible()
    await page.keyboard.type(digits)
    await expect(dialog).toHaveAttribute('data-status', 'ready')
    await press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect(count).toHaveText('1')
  }
  await run('e', '0.2')
  await run('s', '0.85')
  await run('i', '0.08')
  const inset = await saved(page)
  await run('e', '0.1')
  const end = await saved(page)
  expect(end).not.toBe(inset)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(inset)
  await expect(count).toHaveText('1')
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect.poll(() => saved(page)).toBe(end)
  await expect(count).toHaveText('1')
  await run('e', '0.05')
  await press('Tab')
  await expect(count).toHaveCount(0)
})

test('M19 join, edit and separate two loose parts with one undo per command', async ({
  page,
}) => {
  const {press, initial} = await selectTwoSolids(page)
  const size = () =>
    page.evaluate(
      () =>
        JSON.parse(
          String(
            window.takeoverHost.getCommittedSceneState().sheetsById.Scene
              .staticOverrides.byObject.Placements.list,
          ),
        ).length,
    )
  await press('Tab')
  await press('Control+j')
  const join = page.locator('[data-model-panel][data-mesh-objects=join]')
  await expect(join).toBeVisible()
  await join.locator('[data-primary]').click()
  await expect(join).toHaveCount(0)
  await expect.poll(size).toBe(1)
  const joined = await saved(page)
  await expect(page.locator('[data-solid-tools]')).toBeVisible()
  await press('Tab')
  await press('a')
  await expect(page.locator('.cs-selection-count')).toHaveText('12')
  await press('p')
  const separate = page.locator('[data-mesh-objects=separate]')
  await separate.getByRole('button', {name: 'By loose parts'}).click()
  await expect(separate).toHaveCount(0)
  await expect.poll(size).toBe(2)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(joined)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(initial)
})

test('M20 linked selection, hide and reveal, repeat extrusion and undo', async ({
  page,
}) => {
  const count = await editFront(page)
  const press = (key: string) => page.keyboard.press(key)
  await press('h')
  await press('a')
  await expect(count).toHaveText('5')
  await press('Alt+h')
  await press('a')
  await expect(count).toHaveText('6')
  await press('Alt+a')
  await page.mouse.move(721, 500)
  await press('l')
  await expect(count).toHaveText('6')
  await press('Alt+a')
  await page.mouse.click(720, 500)
  await press('Control+l')
  await expect(count).toHaveText('6')
  await page.mouse.click(720, 500)
  await expect(count).toHaveText('1')
  await press('e')
  await page.keyboard.type('0.12')
  await press('Enter')
  await expect(page.locator('[data-modifier=op1]')).toBeVisible()
  const once = await saved(page)
  await press('Shift+r')
  await expect(page.locator('[data-modifier=op2]')).toBeVisible()
  await expect(count).toHaveText('1')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(once)
})

test('M19 duplicate a face and separate the selected copy', async ({page}) => {
  const count = await editFront(page)
  const press = (key: string) => page.keyboard.press(key)
  await press('F3')
  const menu = page.locator('[data-command-menu]')
  await menu.locator('input').fill('mesh.duplicate')
  await menu.locator('[data-operator="mesh.duplicate"]').click()
  const dialog = page.locator('[data-mesh-objects=duplicate]')
  await dialog.locator('input').first().fill('2')
  await dialog.locator('[data-primary]').click()
  await expect(dialog).toHaveCount(0)
  await expect(count).toHaveText('1')
  const before = await saved(page)
  await press('p')
  const separate = page.locator('[data-mesh-objects=separate]')
  await separate.getByRole('button', {name: 'By selection'}).click()
  await expect(separate).toHaveCount(0)
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(
            String(
              window.takeoverHost.getCommittedSceneState().sheetsById.Scene
                .staticOverrides.byObject.Placements.list,
            ),
          ).length,
      ),
    )
    .toBe(2)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(before)
})

test('M20 grouped F9 updates both extrusions in place and undoes the adjustment together', async ({
  page,
}) => {
  const {press, initial} = await selectTwoSolids(page)
  await page.mouse.click(590, 500)
  await page.keyboard.down('Shift')
  await page.mouse.click(850, 500)
  await page.keyboard.up('Shift')
  const count = page.locator('.cs-selection-count')
  await expect(count).toHaveText('2')
  await press('e')
  await page.keyboard.type('0.2')
  const dialog = page.locator('[data-model-panel][data-gesture=E]')
  await expect(dialog).toHaveAttribute('data-status', 'ready')
  await press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(count).toHaveText('2')
  const extruded = await saved(page)
  await press('F9')
  const panel = page.locator('[data-adjust-last=op1]')
  await panel.locator('[data-field=depth]').fill('0.35')
  await expect(panel).toHaveAttribute('data-status', 'ready')
  expect(await saved(page)).toBe(extruded)
  await panel.locator('[data-primary]').click()
  await expect(panel).toHaveCount(0)
  await expect
    .poll(() => solidModifiers(page))
    .toEqual(
      Array.from({length: 2}, () => [
        expect.objectContaining({kind: 'faceDetail', depth: 0.35}),
      ]),
    )
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(extruded)
  await expect(count).toHaveText('2')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(initial)
})

test('M19 cut across two solids by stroke and by plane with atomic undo', async ({
  page,
}) => {
  const {press, initial} = await selectTwoSolids(page)
  const check = async (
    dialog: ReturnType<Page['locator']>,
    expected: Record<string, string>,
  ) => {
    await expect(dialog).toHaveAttribute('data-status', 'ready')
    expect(await saved(page)).toBe(initial)
    await press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect
      .poll(() => solidModifiers(page))
      .toEqual(
        Array.from({length: 2}, () => [expect.objectContaining(expected)]),
      )
    await page.evaluate(() => window.takeoverHost.api.history.undo())
    await expect.poll(() => saved(page)).toBe(initial)
    await expect(
      page.locator('[data-solid-tools] [aria-keyshortcuts="3"]'),
    ).toHaveAttribute('aria-pressed', 'true')
  }
  await press('k')
  const knife = page.locator('[data-model-panel][data-operation=knife]')
  await expect(knife).toBeVisible()
  await page.mouse.click(590, 490)
  await page.mouse.click(850, 511)
  await check(knife, {kind: 'meshEdit', op: 'knife'})
  await press('Shift+k')
  const plane = page.locator('[data-model-panel][data-gesture=K]')
  await expect(plane).toHaveAttribute('data-mesh-targets', '2')
  await page.keyboard.type('y0.3')
  await check(plane, {kind: 'planeCut', axis: 'Y'})
})

test('M20 frame selected face changes the working view without changing the scene', async ({
  page,
}) => {
  const count = await editFront(page)
  const before = await saved(page)
  // This pixel lies outside the original box and inside the framed face.
  await page.keyboard.press('Period')
  await page.keyboard.press('Alt+a')
  await expect(count).toHaveCount(0)
  await page.mouse.click(860, 450)
  await expect(count).toHaveText('1')
  expect(await saved(page)).toBe(before)
})

test('M21 Shift+D drags a face, cancels, then keeps a movable copy and its modifier history', async ({
  page,
}) => {
  const count = await editFront(page)
  const press = (key: string) => page.keyboard.press(key)
  const before = await saved(page)
  const duplicate = page.locator('[data-model-panel][data-duplicate]')
  await press('Shift+d')
  await expect(duplicate).toBeVisible()
  await page.mouse.move(898, 480, {steps: 3})
  await expect(duplicate).toHaveAttribute('data-status', 'ready')
  expect(await saved(page)).toBe(before)
  await press('Escape')
  await expect(duplicate).toHaveCount(0)
  await expect(count).toHaveText('1')
  expect(await saved(page)).toBe(before)
  await press('Shift+d')
  await expect(duplicate).toBeVisible()
  await press('x')
  await press('2')
  await expect(duplicate).toHaveAttribute('data-status', 'ready')
  await page.mouse.click(898, 480)
  await expect(duplicate).toHaveCount(0)
  await expect(count).toHaveText('1')
  const copied = await saved(page)
  expect(copied).toContain('duplicateFaces')
  await press('F9')
  const panel = page.locator('[data-adjust-last=op1]')
  await expect(panel).toBeVisible()
  await setParameter(panel.locator('input[name=X0]'), '2.5')
  await expect(panel).toHaveCount(0)
  await expect.poll(() => saved(page)).not.toBe(copied)
  await expect(count).toHaveText('1')
  const adjusted = await saved(page)
  await press('Shift+r')
  await expect(page.locator('[data-modifier=op2]')).toBeVisible()
  await expect(count).toHaveText('1')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(adjusted)
  await expect(count).toHaveText('1')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(copied)
  await expect(count).toHaveText('1')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(before)
  await expect(count).toHaveText('1')
})

for (const [mode, amount] of [
  ['1', 8],
  ['2', 12],
] as const) {
  test(
    'M21 duplicate, move and delete loose ' +
      (mode === '1' ? 'vertices' : 'edges'),
    async ({page}) => {
      const count = await editFront(page)
      const press = (key: string) => page.keyboard.press(key)
      await press(mode)
      await press('a')
      await expect(count).toHaveText(String(amount))
      const gesture = page.locator('[data-model-panel][data-gesture=G]')
      for (const [key, value] of [
        ['Shift+d', 'x2'],
        ['g', 'z1'],
      ]) {
        await press(key)
        await expect(gesture).toBeVisible()
        await page.keyboard.type(value)
        await expect(gesture).toHaveAttribute('data-status', 'ready')
        await press('Enter')
        await expect(gesture).toHaveCount(0)
        await expect(count).toHaveText(String(amount))
      }
      const moved = await saved(page)
      expect(moved).toContain('wires')
      await press('p')
      const split = page.locator('[data-mesh-objects=separate]')
      await expect(
        split.getByRole('button', {name: 'By selection'}),
      ).toBeEnabled()
      await expect(
        split.getByRole('button', {name: 'By loose parts'}),
      ).toBeEnabled()
      await press('Escape')
      await expect(split).toHaveCount(0)
      expect(await saved(page)).toBe(moved)
      await press('x')
      const remove = page.locator('[data-model-panel][data-mesh-edit]')
      await expect(remove).toHaveAttribute('data-status', 'ready')
      await press('Enter')
      await expect(remove).toHaveCount(0)
      await press('a')
      await expect(count).toHaveText(String(amount))
      await page.evaluate(() => window.takeoverHost.api.history.undo())
      await expect.poll(() => saved(page)).toBe(moved)
      await expect(count).toHaveText(String(amount))
      await press('a')
      await expect(count).toHaveText(String(2 * amount))
    },
  )
}

test('M23 E08 E09 join and separate a connected wire with UV and material seams', async ({
  page,
}) => {
  const {press} = await selectTwoSolids(page, true)
  const documents = () =>
    page.evaluate(() => {
      const objects =
        window.takeoverHost.getCommittedSceneState().sheetsById.Scene
          .staticOverrides.byObject
      return JSON.parse(String(objects.Placements.list)).map(
        ({key}: {key: string}) =>
          JSON.parse(String(objects[key].modelingDocument)).base,
      )
    })
  const before = await documents()
  await press('Tab')
  await press('Control+j')
  const join = page.locator('[data-model-panel][data-mesh-objects=join]')
  await join.locator('[data-primary]').click()
  await expect(join).toHaveCount(0)
  const [joined] = await documents()
  expect(joined.sources.parts).toHaveLength(2)
  expect(joined.editable.vertices).toHaveLength(13)
  expect(joined.editable.edges).toHaveLength(18)
  expect(joined.editable.faces).toHaveLength(8)
  const faces = joined.editable.faces as {
    tags?: string[]
    uv?: number[][]
    vertices: number[]
  }[]
  const a = faces.find((f) => f.tags?.includes('ink'))!
  const b = faces.find((f) => f.tags?.includes('panel'))!
  expect(a).toMatchObject({source: 'wall', material: 7})
  expect(b).toMatchObject({material: 9})
  expect(a.vertices[0]).toEqual(b.vertices[0])
  expect(a.uv?.[0]).toEqual([0, 0])
  expect(b.uv?.[0]).toEqual([2, 0])
  expect(
    joined.editable.edges.filter((e: {seam?: boolean}) => e.seam),
  ).toHaveLength(1)
  const savedJoin = await saved(page)
  // Re-enter through the viewport after the join panel releases focus.
  await page.mouse.click(590, 500)
  await expect(meshMode(page, 'Tab')).toBeEnabled()
  await press('Tab')
  await press('p')
  const separate = page.locator('[data-mesh-objects=separate]')
  await separate.getByRole('button', {name: 'By loose parts'}).click()
  await expect(separate).toHaveCount(0)
  await expect.poll(documents).toEqual(expect.arrayContaining(before))
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(savedJoin)
})

test('M22 join, reload and separate restore both original editable modifier stacks', async ({
  page,
}) => {
  const {press} = await selectTwoSolids(page)
  await page.mouse.click(590, 500)
  await page.keyboard.down('Shift')
  await page.mouse.click(850, 500)
  await page.keyboard.up('Shift')
  await expect(page.locator('.cs-selection-count')).toHaveText('2')
  await press('e')
  await page.keyboard.type('0.15')
  const extrude = page.locator('[data-model-panel][data-gesture=E]')
  await expect(extrude).toHaveAttribute('data-status', 'ready')
  await press('Enter')
  await expect(extrude).toHaveCount(0)
  await expect(page.locator('.cs-selection-count')).toHaveText('2')
  const documents = () =>
    page.evaluate(() => {
      const objects =
        window.takeoverHost.getCommittedSceneState().sheetsById.Scene
          .staticOverrides.byObject
      return JSON.parse(String(objects.Placements.list))
        .map(({key}: {key: string}) => String(objects[key].modelingDocument))
        .sort()
    })
  const before = await documents()
  expect(before).toHaveLength(2)
  expect(
    before.every(
      (d: string) => JSON.parse(d).modifiers[0].kind === 'faceDetail',
    ),
  ).toBe(true)
  await press('Tab')
  await press('Control+j')
  const join = page.locator('[data-model-panel][data-mesh-objects=join]')
  await join.locator('[data-primary]').click()
  await expect(join).toHaveCount(0)
  await expect.poll(documents).toHaveLength(1)
  const joined = await documents()
  expect(JSON.parse(joined[0]).base.sources.parts).toHaveLength(2)
  await page.evaluate(
    (state) => sessionStorage.setItem('takeover-modeling', state),
    await saved(page),
  )
  await open(page)
  await page.mouse.click(590, 500)
  await page.locator('[data-solid-tools] [aria-keyshortcuts="Tab"]').click()
  await expect(
    page.locator('[data-solid-tools] [aria-keyshortcuts="3"]'),
  ).toHaveAttribute('aria-pressed', 'true')
  await press('a')
  await press('p')
  const separate = page.locator(
    '[data-model-panel][data-mesh-objects=separate]',
  )
  await separate.getByRole('button', {name: 'By loose parts'}).click()
  await expect(separate).toHaveCount(0)
  await expect.poll(documents).toEqual(before)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(documents).toEqual(joined)
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect.poll(documents).toEqual(before)
})

test('modeling controls follow the Workbench theme and fit the narrow inspector', async ({
  page,
}) => {
  await page.setViewportSize({width: 980, height: 740})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const before = await saved(page)
  await selectMeshMode(page, '3')
  await page.mouse.click(490, 410)
  const inspector = page.locator('.cs-model-inspector')
  const thickness = inspector.locator('input[name=thickness]')
  await expect(thickness).toHaveValue('0.1')
  expect((await thickness.boundingBox())!.width).toBeGreaterThanOrEqual(60)
  expect(
    await inspector.evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true)
  await expect(inspector.locator('.cs-model-modes')).toHaveCount(0)
  await expect(
    inspector.getByText(/Shift-click to toggle selection/),
  ).toHaveCount(0)
  const toolbar = page.locator('[data-solid-tools] [aria-keyshortcuts="3"]')
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme
    }, theme)
    await expect(inspector).toHaveCSS('color-scheme', theme)
    await expect(toolbar).toHaveAttribute('aria-pressed', 'true')
  }
  await page.keyboard.press('F3')
  const search = page.locator('[data-command-menu=search]')
  await expect(search.getByRole('combobox')).toBeFocused()
  await expect(search.locator('[aria-selected=true]')).toHaveCSS(
    'color',
    await toolbar.evaluate((el) => getComputedStyle(el).color),
  )
  await page.keyboard.press('Escape')
  await expect(search).toHaveCount(0)
  expect(await saved(page)).toEqual(before)
})

test('the top add menu owns mesh creation and search opens primitive presets', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await expect(page.locator('.cs-operator-shelf')).toHaveCount(0)
  await expect(
    page.locator('.cs-toolbar-bar [aria-keyshortcuts="F3"]'),
  ).toBeVisible()
  await page.keyboard.press('Shift+a')
  const palette = page.locator('[data-command-menu=add]')
  await expect(palette.getByRole('option')).toHaveCount(3)
  await palette.getByRole('combobox').fill('gear')
  await page.keyboard.press('Enter')
  const tool = page.locator('[data-primitive-creation]')
  await expect(tool.locator('[data-primitive-kind]')).toHaveAttribute(
    'data-value',
    'gear',
  )
  await page.keyboard.press('Escape')
  await expect(tool).toHaveCount(0)
  await page.locator('[data-tool-menu=add]').click()
  const mesh = page
    .locator('[data-tool-menu-content=add]')
    .getByRole('group', {name: 'Add mesh'})
  await expect(mesh.getByRole('menuitem')).toHaveCount(4)
  await expect(mesh.locator('[data-command="add.editableMesh"]')).toBeEnabled()
  await mesh.locator('[data-command="add.primitive"]').click()
  await expect(tool.locator('[data-primitive-kind]')).toHaveAttribute(
    'data-value',
    'cyl',
  )
})

test('grouped creation, nested Escape and the contextual face tools preserve the draft boundary', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  const initial = await saved(page)
  const addMenu = page.locator('[data-tool-menu=add]')
  await addMenu.press('ArrowDown')
  const menu = page.locator('[data-tool-menu-content=add]')
  await expect(
    menu.getByRole('group', {name: 'Scene objects'}).getByRole('menuitem'),
  ).toHaveCount(4)
  await expect(
    menu.getByRole('group', {name: 'Add mesh'}).getByRole('menuitem'),
  ).toHaveCount(4)
  await menu.getByRole('menuitem', {name: 'Create primitive'}).click()
  const draft = page.locator(
    '[data-model-panel=toolbar][data-primitive-creation]',
  )
  await draft.locator('[data-primitive-kind]').click()
  await expect(page.getByRole('listbox')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox')).toBeHidden()
  await expect(draft).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(draft).toHaveCount(0)
  expect(await saved(page)).toEqual(initial)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  await addMenu.click()
  await expect(menu.locator('[data-command="opening.door"]')).toBeVisible()
  await expect(menu.locator('[data-command="tools.import"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.locator('[data-tool-menu=modeling]').click()
  await page.locator('[data-submenu=pattern]').hover()
  await page.locator('[data-command="pattern.linearArray"]').click()
  await action(page, 'Edit parameters Linear array #1').click()
  const pattern = page.locator(
    '.cs-model-inspector fieldset.cs-modifier-fields',
  )
  const axes = pattern.getByRole('radiogroup', {name: 'Axis'})
  await expect(axes.getByRole('radio', {name: 'X'})).toBeChecked()
  await axes.getByRole('radio', {name: 'Y'}).click()
  await expect(pattern.locator('input[name=tiltX]')).toBeVisible()
  await expect(pattern.locator('input[name=tiltY]')).toHaveCount(0)
  await expect(axes.getByRole('radio', {name: 'Y'})).toBeEnabled()
  await axes.getByRole('radio', {name: 'Y'}).focus()
  await page.keyboard.press('ArrowRight')
  await expect(axes.getByRole('radio', {name: 'Z'})).toBeChecked()
  await expect(pattern.locator('input[name=tiltZ]')).toHaveCount(0)
  const count = pattern.locator('input[name=copies]')
  const decrease = pattern.getByRole('button', {name: 'Total count −1'})
  const increase = pattern.getByRole('button', {name: 'Total count +1'})
  await decrease.click()
  await expect(count).toHaveValue('2')
  await expect(decrease).toBeDisabled()
  await increase.click()
  await expect(count).toHaveValue('3')
  await expect(increase).toBeEnabled()
  await setParameter(count, '128')
  await expect(increase).toBeDisabled()
  expect(await pattern.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  )
  await modifierCommand(page, 'Remove')
  await expect(pattern).toHaveCount(0)
  await expect.poll(() => saved(page)).not.toContain('linearArray')
  const before = await saved(page)
  await page.locator('[data-solid-tools] [aria-keyshortcuts="Tab"]').click()
  await page.mouse.click(720, 500)
  const extrude = page.locator('[data-quick-tool="mesh.extrude"]')
  const main = page.locator('.cs-toolbar-bar')
  const row = page.locator('.cs-context-bar:visible')
  const hud = page.locator('.cs-viewport-hud')
  const beforeRow = (await row.boundingBox())!
  const beforeMain = await main.boundingBox()
  await extrude.click()
  await expect(page.locator('[data-gesture=E]')).toBeVisible()
  await expect(row).toHaveCount(1)
  await expect(main).toBeVisible()
  await expect(main.locator('[data-operator="search"]')).toBeDisabled()
  expect(await main.boundingBox()).toEqual(beforeMain)
  const live = (await row.boundingBox())!
  expect(live.y).toBe(beforeRow.y)
  expect(live.height).toBe(beforeRow.height)
  expect(live.x + live.width / 2).toBeCloseTo(
    beforeRow.x + beforeRow.width / 2,
    0,
  )
  await expect(hud).toBeVisible()
  await expect(hud.locator('kbd')).toHaveText(['Ctrl', 'Shift', 'Enter', 'Esc'])
  await page.keyboard.type('0.25')
  await expect(page.locator('.cs-gesture-measure')).toContainText('0.25 m')
  await page.keyboard.press('Escape')
  await expect(hud).toBeHidden()
  await expect(page.locator('.cs-gesture-measure')).toHaveCount(0)
  await expect(extrude).toBeVisible()
  await page.locator('[data-tool-menu=edit]').click()
  await expect(page.locator('[data-tool-menu-content=edit]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-tool-menu-content=edit]')).toHaveCount(0)
  await expect(extrude).toBeVisible()
  expect(await saved(page)).toEqual(before)
})

test('context toolbar scrubs in place, keeps settings across collapse and cancels without history', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  const before = await saved(page)
  const visibleBar = page.locator('.cs-context-bar:visible')
  await expect(visibleBar).toHaveCount(1)
  await command(page, 'add', 'add.primitive')
  await expect(visibleBar).toHaveCount(1)
  await expect(visibleBar).toHaveCSS('height', '40px')
  const size = visibleBar.getByRole('spinbutton').first()
  const box = (await size.boundingBox())!
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 20, y, {steps: 4})
  await page.mouse.up()
  await expect(size).toHaveValue('1.5')
  await size.click()
  await page.keyboard.type('1.75')
  await expect(size).toHaveValue('1.75')
  const options = visibleBar.locator('[data-tool-settings]')
  await options.click()
  const segments = page.locator(
    '[data-primitive-creation] [data-primitive-segments]',
  )
  await segments.fill('28')
  await page.keyboard.press('Escape')
  await expect(segments).toBeHidden()
  await options.click()
  await expect(segments).toHaveValue('28')
  await page.keyboard.press('Escape')
  await page.setViewportSize({width: 390, height: 720})
  await expect
    .poll(() => visibleBar.evaluate((el) => el.scrollWidth <= el.clientWidth))
    .toBe(true)
  await expect(size).toHaveValue('1.75')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-primitive-creation]')).toHaveCount(0)
  expect(await saved(page)).toEqual(before)
})

test('viewport toolbars share one center, control size and settings group across widths', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  const stack = page.locator('.cs-toolbar-stack')
  const main = stack.locator('.cs-toolbar-bar')
  const selection = stack.locator('[data-selection-bar]')
  const settings = stack.locator('.cs-viewport-settings-strip')
  await expect(main.locator('.cs-viewport-panel-toggle')).toBeVisible()
  await expect(stack.getByRole('toolbar')).toHaveCount(1)
  await add(page)
  await expect(width(page)).toHaveValue('1 m')
  await selection.locator('[aria-keyshortcuts="Tab"]').click()
  await page.mouse.click(720, 500)
  await expect(
    selection.locator('[data-quick-tool="mesh.extrude"]'),
  ).toBeVisible()
  await expect(stack.getByRole('toolbar')).toHaveCount(2)
  await expect(main.locator('.cs-viewport-panel-toggle')).toBeVisible()
  await expect(settings).toHaveCount(1)
  for (const w of [1440, 960, 320, 390, 1440]) {
    await page.setViewportSize({width: w, height: 800})
    await expect(settings.getByRole('combobox')).toHaveCount(0)
    await expect
      .poll(() =>
        stack.evaluate((el) => {
          const [a, b] = Array.from(el.querySelectorAll('[role=toolbar]'))
          const top = a.getBoundingClientRect()
          const bottom = b.getBoundingClientRect()
          const buttons = Array.from(
            el.querySelectorAll('[role=toolbar] button'),
          ).filter((item) => item.getClientRects().length)
          return {
            centered:
              Math.abs(
                top.left + top.width / 2 - bottom.left - bottom.width / 2,
              ) < 1,
            heights: [top.height, bottom.height],
            gap: bottom.top - top.bottom,
            fits: [a, b].every((row) => row.scrollWidth <= row.clientWidth),
            squareButtons: buttons.every((item) => {
              const rect = item.getBoundingClientRect()
              return rect.width === 32 && rect.height === 32
            }),
          }
        }),
      )
      .toEqual({
        centered: true,
        heights: [40, 40],
        gap: 6,
        fits: true,
        squareButtons: true,
      })
    if (w <= 960) {
      await expect
        .poll(async () => {
          const inspector = await page
            .locator('.cs-studio-inspector')
            .boundingBox()
          const header = await stack.boundingBox()
          return inspector && header
            ? inspector.y - header.y - header.height
            : -1
        })
        .toBeGreaterThanOrEqual(10)
    }
    if (w === 390) {
      await expect(page.locator('.cs-viewport-hud')).toBeHidden()
      const toggle = settings.locator('.cs-viewport-panel-toggle')
      await expect(toggle).not.toHaveAttribute('data-custom-transform', 'true')
      await toggle.click()
      const panel = stack.locator('.cs-viewport-panel')
      await expect(panel.getByLabel('Pivot')).toBeVisible()
      await choose(panel.getByLabel('Orientation'), 'local')
      await toggle.click()
      await expect(toggle).toHaveAttribute('data-custom-transform', 'true')
      await expect(toggle).toHaveAttribute('aria-description', 'Median · Local')
      // Re-enter after clicking the trigger. Base UI dismisses on press.
      await page.mouse.move(200, 420)
      await toggle.hover()
      await expect(page.locator('[data-slot=tooltip-content]')).toContainText(
        'Median · Local',
      )
    }
  }
  await expect(settings.locator('.cs-viewport-panel-toggle')).toHaveAttribute(
    'aria-description',
    'Median · Local',
  )
})

test('editable plate is built, extruded and its top restored through the viewport', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await emptyMeshFixture(page)
  await expect.poll(() => saved(page)).toContain('editable')
  const panel = page.locator('[data-editable-topology]')
  for (const [x, y, z] of [
    [0, 0, 0],
    [2, 0, 0],
    [2, 0, 1],
    [0, 0, 1],
  ]) {
    await command(page, 'modeling', 'mesh.editableTopology')
    for (const [axis, value] of [
      ['X', x],
      ['Y', y],
      ['Z', z],
    ] as const)
      await panel.getByLabel(axis, {exact: true}).fill(String(value))
    await panel.getByRole('button', {name: 'Add point'}).click()
    await expect(panel).toHaveCount(0)
  }
  const before = await saved(page)
  await command(page, 'modeling', 'mesh.editableTopology')
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  expect(await saved(page)).toBe(before)
  await page.keyboard.press('a')
  await expect(page.locator('.cs-selection-count')).toHaveText('4')
  await page.keyboard.press('f')
  await panel.getByRole('button', {name: 'Fill', exact: true}).click()
  await expect(panel).toHaveCount(0)
  const flat = await saved(page)
  await page.mouse.move(720, 500)
  await page.keyboard.press('g')
  const preview = page.locator('[data-model-panel][data-gesture="G"]')
  await expect(preview).toBeVisible()
  await page.keyboard.press('x')
  await page.keyboard.down('Control')
  await page.mouse.move(746, 501, {steps: 3})
  await expect(preview).toHaveAttribute('data-status', 'ready')
  await expect(preview.locator('output')).toHaveText('0.2 / 0 / 0 m')
  await page.keyboard.press('Escape')
  await page.keyboard.up('Control')
  await expect(preview).toHaveCount(0)
  expect(await saved(page)).toBe(flat)
  await expect(page.locator('.cs-selection-count')).toHaveText('1')
  await command(page, 'modeling', 'mesh.editableTopology')
  await panel.getByLabel('Y', {exact: true}).fill('0.2')
  await panel.getByRole('button', {name: 'Extrude by vector'}).click()
  await expect(panel).toHaveCount(0)
  const topology = () =>
    page.evaluate(() => {
      const objects =
        window.takeoverHost.getCommittedSceneState().sheetsById.Scene
          .staticOverrides.byObject
      const key = JSON.parse(String(objects.Placements.list))[0].key
      return JSON.parse(String(objects[key].modelingDocument)).base.editable
    })
  await expect.poll(async () => (await topology()).faces.length).toBe(6)
  expect((await topology()).vertices).toHaveLength(8)
  expect((await topology()).edges).toHaveLength(12)
  await expect(page.locator('.cs-selection-count')).toHaveText('1')
  await page.keyboard.press('x')
  await panel.getByRole('button', {name: 'Delete faces, keep edges'}).click()
  await expect(panel).toHaveCount(0)
  await expect.poll(async () => (await topology()).faces.length).toBe(5)
  expect((await topology()).edges).toHaveLength(12)
  await page.keyboard.press('2')
  await page.mouse.click(845, 536)
  await page.keyboard.down('Shift')
  await page.mouse.click(1001, 561)
  await page.mouse.click(875, 586)
  await page.mouse.click(720, 561)
  await page.keyboard.up('Shift')
  await expect(page.locator('.cs-selection-count')).toHaveText('4')
  await page.keyboard.press('f')
  await panel.getByRole('button', {name: 'Fill', exact: true}).click()
  await expect(panel).toHaveCount(0)
  await expect.poll(async () => (await topology()).faces.length).toBe(6)
  expect((await topology()).vertices).toHaveLength(8)
  expect((await topology()).edges).toHaveLength(12)
  const restored = await topology()
  const positions = new Map<number, number[]>(
    restored.vertices.map((v: {id: number; position: number[]}) => [
      v.id,
      v.position,
    ]),
  )
  const bounds = [0, 1, 2].map((axis) => {
    const values = Array.from(positions.values(), (p) => p[axis])
    return Math.max(...values) - Math.min(...values)
  })
  expect(bounds[0]).toBeCloseTo(2)
  expect(bounds[1]).toBeCloseTo(0.2)
  expect(bounds[2]).toBeCloseTo(1)
  let volume = 0
  for (const face of restored.faces as {vertices: number[]}[]) {
    const a = positions.get(face.vertices[0])!
    for (let i = 1; i + 1 < face.vertices.length; i++) {
      const b = positions.get(face.vertices[i])!,
        c = positions.get(face.vertices[i + 1])!
      volume +=
        (a[0] * (b[1] * c[2] - b[2] * c[1]) +
          a[1] * (b[2] * c[0] - b[0] * c[2]) +
          a[2] * (b[0] * c[1] - b[1] * c[0])) /
        6
    }
  }
  expect(Math.abs(volume)).toBeCloseTo(0.4)
  for (const edge of restored.edges) {
    const [a, b] = edge.vertices
    expect(
      restored.faces.filter((face: {vertices: number[]}) =>
        face.vertices.some(
          (v, i) =>
            (v === a && face.vertices[(i + 1) % face.vertices.length] === b) ||
            (v === b && face.vertices[(i + 1) % face.vertices.length] === a),
        ),
      ),
    ).toHaveLength(2)
  }
})

test('editable viewport drawing and gestures commit once and cancel cleanly', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await open(page)
  await emptyMeshFixture(page)
  await command(page, 'modeling', 'mesh.editableTopology')
  const panel = page.locator('[data-editable-topology]')
  await panel.locator('[data-draw-points]').click()
  const canvas = page.locator('[data-point-canvas]')
  await expect(canvas).toBeVisible()
  const before = await saved(page)
  const area = (await canvas.boundingBox())!
  for (const [x, y] of [
    [0.4, 0.55],
    [0.55, 0.55],
    [0.55, 0.7],
    [0.4, 0.7],
  ])
    await page.mouse.click(area.x + area.width * x, area.y + area.height * y)
  await expect(canvas.locator('[data-pending-vertex]')).toHaveCount(4)
  expect(await saved(page)).toBe(before)
  await page.keyboard.press('Backspace')
  await expect(canvas.locator('[data-pending-vertex]')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await expect(canvas).toHaveCount(0)
  expect(await saved(page)).toBe(before)
  await command(page, 'modeling', 'mesh.editableTopology')
  await panel.locator('[data-draw-points]').click()
  for (const [x, y] of [
    [0.4, 0.55],
    [0.55, 0.55],
    [0.55, 0.7],
    [0.4, 0.7],
  ])
    await page.mouse.click(area.x + area.width * x, area.y + area.height * y)
  await expect(canvas.locator('[data-pending-vertex]')).toHaveCount(4)
  await page.keyboard.press('Enter')
  await expect(canvas).toHaveCount(0)
  await expect.poll(() => saved(page)).not.toBe(before)
  const points = await saved(page)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(before)
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect.poll(() => saved(page)).toBe(points)
  await page.keyboard.press('f')
  await panel.getByRole('button', {name: 'Fill', exact: true}).click()
  await expect.poll(() => saved(page)).not.toBe(points)
  const flat = await saved(page)
  await page.mouse.move(720, 500)
  await page.keyboard.press('e')
  const extrude = page.locator('[data-gesture=E]')
  await expect(extrude).toBeVisible()
  await page.mouse.move(720, 460, {steps: 5})
  await expect(extrude).toHaveAttribute('data-status', 'ready')
  await page.keyboard.press('Escape')
  await expect(extrude).toHaveCount(0)
  expect(await saved(page)).toBe(flat)
  await page.keyboard.press('e')
  await page.mouse.move(720, 420, {steps: 5})
  await expect(extrude).toHaveAttribute('data-status', 'ready')
  await page.keyboard.press('Enter')
  await expect.poll(() => saved(page)).not.toBe(flat)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(flat)
  await page.keyboard.press('1')
  await page.mouse.click(area.x + area.width * 0.4, area.y + area.height * 0.55)
  await expect(page.locator('.cs-selection-count')).toHaveText('1')
  await page.keyboard.press('o')
  await page.keyboard.press('g')
  const move = page.locator('[data-gesture=G]')
  await expect(move).toContainText('Proportional editing')
  await page.keyboard.type('x0.2')
  await expect(move).toHaveAttribute('data-status', 'ready')
  await page.keyboard.press('Enter')
  await expect.poll(() => saved(page)).not.toBe(flat)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(flat)
  await page.keyboard.press('o')
  await page.keyboard.press('g')
  await page.keyboard.press('g')
  const slide = page.locator('[data-mesh-edit=vertexSlide]')
  await expect(slide).toHaveAttribute('data-status', 'ready')
  await page.keyboard.press('Escape')
  expect(await saved(page)).toBe(flat)
  await page.keyboard.press('g')
  await page.keyboard.press('g')
  await expect(slide).toHaveAttribute('data-status', 'ready')
  await page.keyboard.press('Enter')
  await expect.poll(() => saved(page)).not.toBe(flat)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toBe(flat)
})

test('M24 context inspection tracks viewport selection and draft ownership', async ({
  page,
}) => {
  await open(page)
  const inspect = () =>
    page.evaluate(() => window.takeoverHost.api.context.inspect())
  await expect.poll(inspect).toMatchObject({
    mode: 'object',
    region: 'viewport',
    busy: false,
    tool: null,
    selectionCount: 0,
  })
  await add(page)
  await expect
    .poll(inspect)
    .toMatchObject({mode: 'object', busy: false, selectionCount: 1})
  await page.evaluate(() => window.takeoverHost.api.selection.clear())
  await expect.poll(inspect).toMatchObject({selectionCount: 0})
  await select(page)
  await expect.poll(inspect).toMatchObject({selectionCount: 1})
  await page.locator('[data-tool-menu=add]').click()
  await page
    .locator('[data-tool-menu-content=add]')
    .getByRole('menuitem', {name: 'Create primitive'})
    .click()
  const draft = page.locator(
    '[data-model-panel=toolbar][data-primitive-creation]',
  )
  await expect(draft).toBeVisible()
  await expect.poll(inspect).toMatchObject({busy: true})
  const rejected = await page.evaluate(async () => {
    try {
      await window.takeoverHost.api.selection.clear()
      return null
    } catch (error) {
      return {code: (error as {code?: string}).code}
    }
  })
  expect(rejected).toEqual({code: 'INVALID_STATE'})
  await page.keyboard.press('g')
  await expect(draft).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(draft).toHaveCount(0)
  await expect.poll(inspect).toMatchObject({busy: false, tool: null})
  const canvas = page.locator('.cs-editor canvas')
  const bounds = (await canvas.boundingBox())!
  await page.mouse.click(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height * 0.53,
  )
  await page.keyboard.press('Tab')
  await expect.poll(inspect).toMatchObject({mode: 'mesh', busy: false})
  await expect(
    page.locator('[data-selection-bar][data-context=mesh]'),
  ).toBeVisible()
  await page.keyboard.press('Tab')
  await expect.poll(inspect).toMatchObject({mode: 'object', busy: false})
  const {pathId} = await page.evaluate(() =>
    window.takeoverHost.api.paths.createPreset({preset: 'line'}),
  )
  await expect
    .poll(async () =>
      page.evaluate(
        (pathId) =>
          Boolean((window as any).__cameraPathLines?.[pathId.slice(5)]),
        pathId,
      ),
    )
    .toBe(true)
  await page.evaluate(
    (objectId) => window.takeoverHost.api.selection.selectObject({objectId}),
    pathId,
  )
  await expect.poll(inspect).toMatchObject({mode: 'object', selectionCount: 1})
  await expect
    .poll(() =>
      page.evaluate(
        async () => (await window.takeoverHost.api.selection.get()).objectIds,
      ),
    )
    .toEqual([pathId])
  await command(page, 'mode', 'mode.edit')
  await expect.poll(inspect).toMatchObject({mode: 'path', busy: false})
  await command(page, 'mode', 'mode.object')
  await expect.poll(inspect).toMatchObject({mode: 'object', busy: false})
  await page.keyboard.press('Tab')
  await expect.poll(inspect).toMatchObject({mode: 'path', busy: false})
  await page.keyboard.press('Tab')
  await expect.poll(inspect).toMatchObject({mode: 'object', busy: false})
})

async function emptyMeshFixture(page: Page) {
  await page.evaluate(async () => {
    const {modeling, selection} = window.takeoverHost.api
    const {objectId} = await modeling.create({base: {kind: 'mesh'}})
    await selection.selectObject({objectId})
  })
}

for (const finish of ['start', 'f', 'Enter'])
  test('free modeling via ' + finish, async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900})
    await open(page)
    const before = await saved(page)
    const canvas = page.locator('[data-point-canvas]')
    await command(page, 'add', 'add.editableMesh')
    await expect(canvas).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(canvas).toHaveCount(0)
    expect(await saved(page)).toBe(before)
    await command(page, 'add', 'add.editableMesh')
    await expect(canvas).toBeVisible()
    const area = (await canvas.boundingBox())!
    const x = area.x + area.width * 0.45,
      y = area.y + area.height * 0.6
    await page.mouse.move(x, y)
    await expect(canvas.locator('[data-point-cursor]')).toBeVisible()
    await page.mouse.click(x, y)
    await page.mouse.click(x + 100, y)
    await page.mouse.click(x + 100, y + 85)
    await expect(canvas.locator('[data-pending-vertex]')).toHaveCount(3)
    expect(await saved(page)).toBe(before)
    if (finish === 'start') {
      await page.mouse.move(x, y)
      await expect(canvas.locator('[data-free-face-preview]')).toBeVisible()
      await page.mouse.click(x, y)
    } else await page.keyboard.press(finish)
    await expect(canvas).toHaveCount(0)
    await expect.poll(() => saved(page)).toContain('editable')
    await expect
      .poll(() =>
        page.evaluate(() => window.takeoverHost.api.context.inspect()),
      )
      .toMatchObject({mode: 'mesh', busy: false})
    const stats = await page.evaluate(async () => {
      const {modeling, selection} = window.takeoverHost.api
      const {objectIds} = await selection.get()
      return (await modeling.inspect({objectId: objectIds[0], topology: true}))
        .topology!.mesh
    })
    expect(stats.vertices).toHaveLength(3)
    expect(stats.edges).toHaveLength(finish === 'Enter' ? 2 : 3)
    expect(stats.faces).toHaveLength(finish === 'Enter' ? 0 : 1)
    if (finish !== 'Enter') {
      await page.keyboard.press('e')
      await expect(page.locator('[data-gesture=E]')).toBeVisible()
      await page.keyboard.press('Escape')
    }
    await page.evaluate(() => window.takeoverHost.api.history.undo())
    await expect.poll(() => saved(page)).toBe(before)
  })

test('mesh selection stays on the edited object until Tab exits', async ({
  page,
}) => {
  await createTwoSolids(page)
  const press = (key: string) => page.keyboard.press(key)
  await page.mouse.click(590, 500)
  const selected = () =>
    page.evaluate(
      async () => (await window.takeoverHost.api.selection.get()).objectIds,
    )
  const left = await selected()
  expect(left).toHaveLength(1)
  await expect(width(page)).toHaveValue('1 m')
  await press('Tab')
  await expect(
    page.locator('[data-quick-tool="transform.resize"]'),
  ).toBeVisible()
  const select = page
    .locator('.cs-toolbar-bar')
    .getByRole('button', {name: 'Select', exact: true})
  for (const mode of ['1', '2', '3']) {
    await press(mode)
    await select.click()
    await page.mouse.click(590, 500)
    await expect(page.locator('.cs-selection-count')).toHaveText('1')
    await page.mouse.click(850, 500)
    expect(await selected()).toEqual(left)
    await expect(
      page.locator('[data-quick-tool="transform.resize"]'),
    ).toBeDisabled()
  }
  await press('Tab')
  await page.mouse.click(850, 500)
  expect(await selected()).toHaveLength(1)
  expect(await selected()).not.toEqual(left)
})

test('M25 bevel previews, cancels and commits both editable boxes in one step', async ({
  page,
}) => {
  const {press, initial} = await selectTwoSolids(page, false, true)
  await expect(
    page.locator('[data-solid-tools] [aria-keyshortcuts="Tab"]'),
  ).toHaveAttribute('aria-label', 'Object mode')
  await press('2')
  await press('a')
  const count = page.locator('.cs-selection-count')
  await expect(count).toHaveText('24')
  const panel = page.locator('[data-mesh-edit=bevel]')
  for (const key of ['Escape', 'Enter']) {
    await press('Control+b')
    await expect(panel).toHaveAttribute('data-mesh-targets', '2')
    await expect(panel).toHaveAttribute('data-status', 'ready')
    await expect(panel.getByLabel('Segments', {exact: true})).toBeVisible()
    await expect(panel.getByLabel('Bevel profile', {exact: true})).toBeVisible()
    expect(await saved(page)).toEqual(initial)
    await press(key)
    await expect(panel).toHaveCount(0)
    if (key === 'Escape') await expect(count).toHaveText('24')
  }
  await expect(count).toHaveText('40')
  expect(await saved(page)).not.toEqual(initial)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(() => saved(page)).toEqual(initial)
  await expect(count).toHaveText('24')
})

test('M25 cross-object face picks transform and extrude both meshes with one undo', async ({
  page,
}) => {
  const {press, initial} = await selectTwoSolids(page, false, true)
  const count = page.locator('.cs-selection-count')
  const context = () =>
    page.evaluate(() => window.takeoverHost.api.context.inspect())
  await expect.poll(context).toMatchObject({mode: 'mesh'})
  await expect(
    page.locator('[data-solid-tools] [aria-keyshortcuts="3"]'),
  ).toHaveAttribute('aria-pressed', 'true')
  await page.mouse.click(590, 500)
  await expect(count).toHaveText('1')
  await page.keyboard.down('Shift')
  await page.mouse.click(850, 500)
  await page.keyboard.up('Shift')
  await expect(count).toHaveText('2')
  const documents = () =>
    page.evaluate(() => {
      const objects =
        window.takeoverHost.getCommittedSceneState().sheetsById.Scene
          .staticOverrides.byObject
      return ['Left solid', 'Right solid'].map((name) =>
        String(objects[name].modelingDocument),
      )
    })
  const originals = await documents()
  for (const [tool, value] of [
    ['G', 'z0.1'],
    ['E', '0.2'],
  ]) {
    await press(tool.toLowerCase())
    const dialog = page.locator('[data-gesture=' + tool + ']')
    await expect(dialog).toHaveAttribute('data-mesh-targets', '2')
    for (const key of value) await press(key)
    await expect(dialog).toHaveAttribute('data-status', 'ready')
    await press('Enter')
    await expect(dialog).toHaveCount(0)
    const edited = await documents()
    for (const [index, document] of edited.entries())
      expect(document).not.toEqual(originals[index])
    await page.evaluate(() => window.takeoverHost.api.history.undo())
    await expect.poll(() => saved(page)).toEqual(initial)
    await expect(count).toHaveText('2')
  }
  await press('Tab')
  await expect.poll(context).toMatchObject({mode: 'object'})
  expect(
    await page.evaluate(
      async () => (await window.takeoverHost.api.selection.get()).objectIds,
    ),
  ).toHaveLength(2)
})

test('M26 source split panel can cancel and restore the last join', async ({
  page,
}) => {
  const {press} = await selectTwoSolids(page, true)
  const documents = () =>
    page.evaluate(() => {
      const objects =
        window.takeoverHost.getCommittedSceneState().sheetsById.Scene
          .staticOverrides.byObject
      return JSON.parse(String(objects.Placements.list)).map(
        ({key}: {key: string}) =>
          JSON.parse(String(objects[key].modelingDocument)),
      )
    })
  const original = await documents()
  await press('Tab')
  await press('Control+j')
  const join = page.locator('[data-model-panel][data-mesh-objects=join]')
  await join.locator('[data-primary]').click()
  await expect(join).toHaveCount(0)
  const joined = await documents()
  expect(joined).toHaveLength(1)
  await page.mouse.click(590, 500)
  await expect(meshMode(page, 'Tab')).toBeEnabled()
  await press('Tab')
  await press('p')
  const button = page.locator('[data-mesh-sources]')
  await expect(button).toHaveText('Separate last join')
  await expect(button).toBeEnabled()
  await press('Escape')
  await expect(button).toHaveCount(0)
  expect(await documents()).toEqual(joined)
  await press('p')
  await button.click()
  await expect(button).toHaveCount(0)
  await expect.poll(documents).toEqual(original)
})

test('M27 check mesh previews one hole, cancels, repairs and undoes', async ({
  page,
}) => {
  await open(page)
  const objectId = await page.evaluate(async () => {
    const {modeling, selection} = window.takeoverHost.api
    const {objectId} = await modeling.create({
      base: {id: 'box', kind: 'box', size: [1, 1, 1], anchor: 'bottomCenter'},
    })
    const view = await modeling.inspect({objectId, topology: true})
    const mesh = view.topology!.mesh
    await modeling.apply({
      objectId,
      expectedInputHash: view.inputHash,
      expectedRevision: view.revision,
      expectedGeneration: mesh.generation,
      ops: [
        {
          op: 'delete',
          mode: 'onlyFaces',
          selection: {faces: [mesh.faces[0].id]},
        },
      ],
    })
    await selection.selectObject({objectId})
    return objectId
  })
  const inspect = () =>
    page.evaluate(
      async (objectId) =>
        (
          await window.takeoverHost.api.modeling.inspect({
            objectId,
            topology: true,
          })
        ).topology!,
      objectId,
    )
  const before = await inspect()
  expect(before.diagnostics.boundary).toHaveLength(4)
  const panel = page.locator('[data-editable-topology]')
  for (const accept of [false, true]) {
    await command(page, 'modeling', 'mesh.editableTopology')
    await panel.getByRole('button', {name: 'Check mesh'}).click()
    await panel.getByRole('button', {name: 'Preview hole fill'}).click()
    const apply = panel.locator('[data-primary]')
    await expect(apply).toBeEnabled()
    if (accept) await apply.click()
    else await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    if (!accept) expect(await inspect()).toEqual(before)
  }
  expect((await inspect()).diagnostics.solid).toBe(true)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(inspect).toEqual(before)
})

test('Agent Boolean operand replacement, freeze and disabled duplication are atomic', async ({
  page,
}) => {
  await open(page)
  const result = await page.evaluate(async () => {
    const {modeling, history} = window.takeoverHost.api
    const create = async (name: string, x: number) =>
      (
        await modeling.create({
          name,
          position: {x, y: 0, z: 0},
          base: {
            id: 'box',
            kind: 'box',
            size: [1, 1, 1],
            anchor: 'bottomCenter',
          },
        })
      ).objectId
    const objectId = await create('Block', 0),
      operand = await create('First', 0.5),
      second = await create('Second', 0.75)
    const inspect = () => modeling.inspect({objectId, sectionHeight: 0.4})
    const before = await inspect()
    const request = {
      objectId,
      expectedRevision: before.revision,
      expectedInputHash: before.inputHash,
      ops: [
        {
          op: 'boolean' as const,
          operation: 'difference' as const,
          id: 'op1',
          operand,
          linked: true,
        },
      ],
    }
    const plan = await modeling.preflight(request)
    const invalid = await modeling
      .preflight({...request, ops: [{...request.ops[0], operand: objectId}]})
      .then(
        () => false,
        () => true,
      )
    const draft = await inspect()
    await modeling.apply(request)
    const cut = await inspect()
    await modeling.apply({
      objectId,
      expectedRevision: cut.revision,
      expectedInputHash: cut.inputHash,
      ops: [
        {op: 'setBooleanOperand', id: 'op1', operand: second, linked: true},
        {op: 'freeze', id: 'op1'},
        {op: 'duplicateModifier', id: 'op1', newId: 'op2'},
      ],
    })
    const after = await inspect()
    await history.undo()
    const undo = await inspect()
    return {
      operations: (await modeling.capabilities()).operations,
      reads: plan.reads,
      operand,
      invalid,
      draft: draft.modifiers,
      cut: cut.analysis,
      after: after.analysis,
      stack: after.modifiers,
      undo: undo.modifiers,
    }
  })
  expect(result.operations).toEqual(
    expect.arrayContaining([
      'boolean',
      'setBooleanOperand',
      'duplicateModifier',
      'freeze',
    ]),
  )
  expect(result.reads).toContain(result.operand)
  expect(result.invalid).toBe(true)
  expect(result.draft).toHaveLength(0)
  expect(result.cut).toMatchObject({metrics: {volume: expect.closeTo(0.5, 5)}})
  expect(result.after).toMatchObject({
    metrics: {volume: expect.closeTo(0.75, 5)},
  })
  expect(result.stack).toMatchObject([
    {id: 'op1', enabled: true},
    {id: 'op2', enabled: false},
  ])
  for (const item of result.stack) {
    expect(item).not.toHaveProperty('source')
    expect(item).not.toHaveProperty('triangles')
  }
  expect(result.undo).toHaveLength(1)
  expect(result.undo[0]).toHaveProperty('source')
})
