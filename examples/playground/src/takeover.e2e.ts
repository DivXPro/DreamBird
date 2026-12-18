import {expect, test, type Locator, type Page} from '@playwright/test'
import type {RootState} from '@react-three/fiber'
import type {Group, Line, LineSegments, Mesh, Object3D} from 'three'
import type {WorkbenchExport, WorkbenchHandle} from '@dreamerbird/workbench'

type CaptureCamera = Parameters<
  WorkbenchHandle['api']['exports']['captureFrame']
>[0]['camera']
type CapturedFrame = Omit<Extract<WorkbenchExport, {kind: 'image'}>, 'kind'>

test.use({actionTimeout: 15_000})

const anchorName = 'Anchor 1'
const anchor = {objectId: `anchor:${anchorName}`} as const
const positionX = {...anchor, propPath: ['position', 'x']}

async function openHost(page: Page, captureOnly = false) {
  await page.goto(
    `/src/testFixtures/takeover.html${captureOnly ? '?capture' : ''}`,
  )
  await page.waitForFunction(() => Boolean(window.takeoverHost))
  await page.evaluate(() => window.takeoverHost.api.ready)
  await expect(page.locator('.cs-editor canvas')).toBeVisible()
  await expect(page.locator('.cs-first-screen')).toHaveCount(0)
}

test('camera view switches the viewport and restores the director perspective', async ({
  page,
}) => {
  await openHost(page)
  const toggle = page.getByRole('button', {name: 'Camera view'})
  const frame = page.locator('.cs-camera-frame')
  await expect(toggle).toBeDisabled()
  await page.evaluate(() =>
    window.takeoverHost.api.primitives.create({
      kind: 'box',
      position: {x: 0, y: 0, z: 0},
    }),
  )
  const {objectId} = await page.evaluate(() =>
    window.takeoverHost.api.cameras.create({
      transform: {
        position: {x: 2, y: 2.1, z: 2},
        rotation: {
          x: -Math.atan2(1.6, 2),
          y: Math.atan2(2, Math.hypot(1.6, 2)),
          z: Math.atan2(1.6, Math.hypot(2, 1.6, 2)),
        },
      },
    }),
  )
  await expect(toggle).toBeEnabled()
  await outlineRow(page, 'box').click()
  await page.evaluate(() =>
    window.takeoverHost.api.view.orbit({deltaTheta: 0.5, deltaPhi: 0.1}),
  )
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  )
  const director = await viewportFrame(page)
  await page.keyboard.press('Numpad0')
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(frame).toBeVisible()
  await expect
    .poll(async () => (await viewportFrame(page)) !== director)
    .toBe(true)
  const canvas = (await page.locator('.cs-editor canvas').boundingBox())!
  const bounds = (await frame.boundingBox())!
  expect(bounds.width / bounds.height).toBeCloseTo(16 / 9, 3)
  expect(bounds.width).toBeLessThan(canvas.width * 0.6)
  expect(bounds.width).toBeGreaterThan(canvas.width * 0.4)
  await page.mouse.move(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  )
  await page.mouse.wheel(0, -120)
  await expect
    .poll(async () => (await frame.boundingBox())!.width)
    .toBeGreaterThan(bounds.width)
  await page.mouse.wheel(0, 120)
  await expect
    .poll(async () => (await frame.boundingBox())!.width)
    .toBeCloseTo(bounds.width, 1)
  const shot = await viewportFrame(page)
  const firstKey = (
    await page.evaluate(() => window.takeoverHost.api.view.getState())
  ).activeCameraKey!
  const second = await page.evaluate(() =>
    window.takeoverHost.api.cameras.create({
      transform: {position: {x: 0, y: 0, z: -5}, rotation: {x: 0, y: 0, z: 0}},
    }),
  )
  const selector = page.getByRole('combobox', {name: 'Active camera'})
  await selector.click()
  const options = page
    .locator('[data-slot=select-content][data-open]')
    .getByRole('option')
  await expect(options).toHaveCount(2)
  await options.nth(1).click()
  await expect.poll(async () => (await viewportFrame(page)) !== shot).toBe(true)
  await page.evaluate(
    (objectId) => window.takeoverHost.api.objects.delete({objectId}),
    second.objectId,
  )
  await expect(selector).toHaveAttribute('data-value', firstKey)
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Numpad0')
  await expect(frame).toHaveCount(0)
  await expect
    .poll(async () => (await viewportFrame(page)) === director)
    .toBe(true)
  await toggle.click()
  await expect(frame).toBeVisible()
  await toggle.click()
  await expect(frame).toHaveCount(0)
  await page.evaluate(() =>
    window.takeoverHost.api.view.setPipVisible({visible: true}),
  )
  await expect(frame).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => window.takeoverHost.api.view.getState()))
    .toMatchObject({shotView: true, pipVisible: true})
  await page.evaluate(
    (objectId) => window.takeoverHost.api.objects.delete({objectId}),
    objectId,
  )
  await expect(toggle).toBeDisabled()
  await expect(frame).toHaveCount(0)
  await expect
    .poll(() => page.evaluate(() => window.takeoverHost.api.view.getState()))
    .toMatchObject({activeCameraKey: null, shotView: false, pipVisible: false})
})

test('camera lock edits the active camera with grouped undo, pan and dolly', async ({
  page,
}) => {
  await openHost(page)
  const {objectId} = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    await api.primitives.create({kind: 'box', position: {x: 0, y: 0, z: 0}})
    return api.cameras.create({
      transform: {
        position: {x: 0, y: 0.9, z: 5},
        rotation: {x: 0, y: 0, z: 0},
      },
    })
  })
  const read = () =>
    page.evaluate(async (objectId) => {
      const {props} = await window.takeoverHost.api.objects.get({objectId})
      if (!props) throw new Error('Missing active camera properties')
      return {
        position: props.position,
        rotation: props.rotation,
        focalLength: props.focalLength,
      }
    }, objectId)
  const initial = await read()
  await page.keyboard.press('Numpad0')
  const lock = page.getByRole('button', {name: 'Lock Camera to View'})
  const frame = page.locator('.cs-camera-frame')
  await expect(lock).toHaveAttribute('aria-pressed', 'false')
  await lock.click()
  await expect(frame).toHaveAttribute('data-locked', 'true')
  expect(await read()).toEqual(initial)
  const bounds = (await frame.boundingBox())!
  const {x, y} = await center(frame)
  const drag = async (dx: number, dy: number) => {
    await page.mouse.move(x, y)
    await page.mouse.down({button: 'middle'})
    await page.mouse.move(x + dx, y + dy, {steps: 8})
    await page.mouse.up({button: 'middle'})
  }
  await drag(68, -24)
  const orbited = await read()
  expect(orbited.position).not.toEqual(initial.position)
  expect(orbited.rotation).not.toEqual(initial.rotation)
  expect(orbited.focalLength).toEqual(initial.focalLength)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(read).toEqual(initial)
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect.poll(read).toEqual(orbited)
  await page.keyboard.down('Shift')
  await drag(36, 20)
  await page.keyboard.up('Shift')
  const panned = await read()
  expect(panned.position).not.toEqual(orbited.position)
  expect(panned.rotation).toEqual(orbited.rotation)
  await page.mouse.wheel(0, -120)
  await page.mouse.wheel(0, -120)
  await expect.poll(read).not.toEqual(panned)
  await expect
    .poll(() => page.evaluate(() => window.takeoverHost.hasTemporaryChanges()))
    .toBe(false)
  const closer = await read()
  expect(closer.rotation).toEqual(panned.rotation)
  expect(closer.focalLength).toEqual(initial.focalLength)
  expect((await frame.boundingBox())!.width).toBe(bounds.width)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(read).toEqual(panned)
  await lock.click()
  await page.mouse.move(x, y)
  await page.mouse.wheel(0, -120)
  await expect
    .poll(async () => (await frame.boundingBox())!.width)
    .toBeGreaterThan(bounds.width)
  expect(await read()).toEqual(panned)
  await lock.click()
  await page.keyboard.press('Escape')
  await expect(frame).toHaveCount(0)
  expect(await read()).toEqual(panned)
  await page.keyboard.press('Numpad0')
  await expect(lock).toHaveAttribute('aria-pressed', 'false')
})

test('camera lock respects keyframes, read-only takeover and camera constraints', async ({
  page,
}) => {
  await openHost(page)
  const target = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const {objectId} = await api.cameras.create({fromCurrentView: true})
    const target = {objectId, propPath: ['position', 'x']}
    await api.keyframes.set({...target, at: 0, value: 0})
    await api.sequence.seek({position: 1})
    return target
  })
  const keys = () =>
    page.evaluate(
      (target) => window.takeoverHost.api.keyframes.list(target),
      target,
    )
  await page.keyboard.press('Numpad0')
  const lock = page.getByRole('button', {name: 'Lock Camera to View'})
  await lock.click()
  const {x, y} = await center(page.locator('.cs-camera-frame'))
  const startPan = async () => {
    await page.keyboard.down('Shift')
    await page.mouse.move(x, y)
    await page.mouse.down({button: 'middle'})
    await page.mouse.move(x + 48, y, {steps: 4})
  }
  const endPan = async () => {
    await page.mouse.up({button: 'middle'})
    await page.keyboard.up('Shift')
  }
  await startPan()
  await endPan()
  const edited = await keys()
  expect(edited.map((key) => key.position)).toEqual([0, 1])
  await startPan()
  await page.keyboard.press('Escape')
  await endPan()
  await expect.poll(keys).toEqual(edited)
  await expect(lock).toHaveAttribute('aria-pressed', 'true')
  await startPan()
  await expect.poll(keys).not.toEqual(edited)
  await setReadOnly(page, true)
  await endPan()
  await expect(lock).toBeDisabled()
  await expect.poll(keys).toEqual(edited)
  await page.evaluate(async ({objectId}) => {
    const {api} = window.takeoverHost
    await api.view.setCameraLock({on: true})
    await api.cameras.navigate({objectId, motion: 'pan', deltaX: 1, deltaY: 0})
  }, target)
  await expect(lock).toHaveAttribute('aria-pressed', 'true')
  const agentKeys = await keys()
  expect(agentKeys).not.toEqual(edited)
  await startPan()
  await endPan()
  expect(await keys()).toEqual(agentKeys)
  await setReadOnly(page, false)
  await expect(lock).toHaveAttribute('aria-pressed', 'false')
  await lock.click()
  await page.evaluate(async ({objectId}) => {
    const {api} = window.takeoverHost
    const {pathId} = await api.paths.createPreset({preset: 'circle'})
    await api.cameras.bindPath({objectId, pathId})
  }, target)
  await expect(lock).toBeDisabled()
  await expect(lock).toHaveAttribute('aria-pressed', 'false')
  await page.evaluate(
    ({objectId}) => window.takeoverHost.api.cameras.unbindPath({objectId}),
    target,
  )
  await expect(lock).toBeEnabled()
  await lock.click()
  await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const other = await api.cameras.create({fromCurrentView: true})
    await api.cameras.setActive({objectId: other.objectId})
  })
  await expect(lock).toHaveAttribute('aria-pressed', 'false')
})

test('camera lock follows the aim target and keeps tracked rotation untouched', async ({
  page,
}) => {
  await openHost(page)
  const {objectId, target} = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const {objectId} = await api.cameras.create({
      transform: {position: {x: 0, y: 1, z: 5}, rotation: {x: 0, y: 0, z: 0}},
    })
    const {objectId: target} = await api.anchors.create({
      position: {x: 0, y: 1, z: 0},
    })
    await api.cameras.setAimTarget({objectId, target})
    return {objectId, target}
  })
  const read = () =>
    page.evaluate(
      async (objectId) =>
        (await window.takeoverHost.api.objects.get({objectId})).props,
      objectId,
    )
  const original = await read()
  await page.keyboard.press('Numpad0')
  await page.getByRole('button', {name: 'Lock Camera to View'}).click()
  const {x, y} = await center(page.locator('.cs-camera-frame'))
  await page.mouse.move(x, y)
  await page.mouse.down({button: 'middle'})
  await page.mouse.move(x + 85, y - 25, {steps: 6})
  await page.mouse.up({button: 'middle'})
  const result = await read()
  if (!result || !original) throw new Error('Missing tracked camera properties')
  expect(result.aimTarget).toEqual(target)
  expect(result.rotation).toEqual(original.rotation)
  expect(result.position).not.toEqual(original.position)
  const p = result.position as {x: number; y: number; z: number}
  expect(Math.hypot(p.x, p.y - 1, p.z)).toBeCloseTo(5, 4)
})

test('camera lock supports sequential Agent navigation and checks the target and revision', async ({
  page,
}) => {
  await openHost(page)
  const state = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const {objectId} = await api.cameras.create({
      transform: {position: {x: 0, y: 1, z: 5}, rotation: {x: 0, y: 0, z: 0}},
    })
    const other = await api.cameras.create({fromCurrentView: true})
    const code = (promise: Promise<unknown>) =>
      promise.then(
        () => 'success',
        (error) => error.code,
      )
    await api.cameras.setActive({objectId})
    const outside = await code(api.view.setCameraLock({on: true}))
    await api.view.setShotView({on: true})
    const dolly = {objectId, motion: 'dolly' as const, delta: 1}
    const unlocked = await code(api.cameras.navigate(dolly))
    await api.view.setCameraLock({on: true})
    const locked = await api.view.getState()
    const wrongCamera = await code(
      api.cameras.navigate({...dolly, objectId: other.objectId}),
    )
    const {revision} = await api.cameras.navigate(dolly)
    const conflict = await code(
      api.cameras.navigate({...dolly, expectedRevision: revision - 1}),
    )
    const read = async () => (await api.objects.get({objectId})).props
    const pushed = await read()
    await api.cameras.navigate({
      objectId,
      motion: 'pan',
      deltaX: 2,
      deltaY: 1,
      expectedRevision: revision,
    })
    const panned = await read()
    await api.cameras.navigate({
      objectId,
      motion: 'orbit',
      deltaTheta: 0.2,
      deltaPhi: 0.1,
    })
    const rotated = await read()
    await api.history.undo()
    const restored = await read()
    await api.cameras.setActive({objectId: other.objectId})
    const switched = await api.view.getState()
    return {
      outside,
      unlocked,
      wrongCamera,
      conflict,
      locked,
      pushed,
      panned,
      rotated,
      restored,
      switched,
    }
  })
  expect(state).toMatchObject({
    outside: 'INVALID_STATE',
    unlocked: 'INVALID_STATE',
    wrongCamera: 'INVALID_STATE',
    conflict: 'REVISION_CONFLICT',
    locked: {cameraLocked: true, shotView: true},
    pushed: {position: {x: 0, y: 1, z: 4}},
    panned: {position: {x: 2, y: 2, z: 4}},
    switched: {cameraLocked: false, shotView: true},
  })
  if (!state.rotated || !state.panned)
    throw new Error('Missing navigated camera properties')
  expect(state.rotated.rotation).not.toEqual(state.panned.rotation)
  expect(state.restored).toEqual(state.panned)
})

test('export menu groups image and video actions', async ({page}) => {
  // Keep the full ten-second clip. SwiftShader can take several minutes to
  // render all 300 frames, so use the suite timeout on software renderers.
  const hardware = process.env.MODELING_GPU === 'hardware'
  if (hardware) test.setTimeout(120_000)
  await openHost(page)
  await page.evaluate(() =>
    window.takeoverHost.api.cameras.create({fromCurrentView: true}),
  )
  const button = page.getByRole('button', {name: 'Export', exact: true})
  await expect(button).toBeEnabled()
  await button.click()
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('menuitem', {name: 'Export image'})).toBeVisible()
  await expect(
    page.getByRole('menuitem', {name: /Export video/}).first(),
  ).toBeVisible()
  await expect(page.getByRole('menuitem')).toHaveCount(2)
  await expect
    .poll(async () => {
      const menu = await page.getByRole('menu', {name: 'Export'}).boundingBox()
      const trigger = await button.boundingBox()
      return menu && trigger && menu.y >= trigger.y + trigger.height
    })
    .toBe(true)
  const triggerBox = (await button.boundingBox())!
  const menuBox = (await page
    .getByRole('menu', {name: 'Export'})
    .boundingBox())!
  expect(
    Math.abs(menuBox.x + menuBox.width - triggerBox.x - triggerBox.width),
  ).toBeLessThan(1)
  await page.keyboard.press('Escape')
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  await button.click()
  const download = page.waitForEvent('download')
  await page.getByRole('menuitem', {name: 'Export image'}).click()
  expect((await download).suggestedFilename()).toMatch(/\.png$/)
  await expect(button).toBeEnabled()
  await button.click()
  const videoDownload = page.waitForEvent('download', {
    timeout: hardware ? 90_000 : 250_000,
  })
  await page.getByRole('menuitem', {name: 'Export video'}).click()
  expect((await videoDownload).suggestedFilename()).toMatch(/\.(mp4|webm)$/)
})

function outlineRow(page: Page, name: string) {
  return page.locator('[data-header]').filter({
    has: page.getByText(name, {exact: true}),
  })
}

function positionInput(page: Page) {
  return page
    .locator('[data-axis="x"]')
    .first()
    .locator('..')
    .getByRole('textbox')
}

async function addAnchor(page: Page) {
  await page.evaluate(() =>
    window.takeoverHost.api.anchors.create({
      position: {x: 1.234, y: 0, z: 0},
    }),
  )
  await outlineRow(page, anchorName).click()
  await expect(positionInput(page)).toHaveValue('1.234')
}

async function expandTimeline(page: Page) {
  const expand = page.getByTitle('Expand timeline', {exact: true})
  if (await expand.isVisible()) await expand.click()
  await expect(
    page.getByTitle('Collapse timeline', {exact: true}),
  ).toBeVisible()
}

function setReadOnly(page: Page, readOnly: boolean) {
  return page.evaluate(
    (readOnly) => window.takeoverHost.setReadOnly(readOnly),
    readOnly,
  )
}

function readCommitted(page: Page) {
  return page.evaluate(async () => {
    const host = window.takeoverHost
    return {
      content: host.getCommittedSceneState(),
      revision: (await host.api.scene.getSnapshot()).revision,
      saves: host.commits.length,
    }
  })
}

function anchorPosition(page: Page) {
  return page.evaluate(async (target) => {
    const {props} = await window.takeoverHost.api.objects.get(target)
    return props?.position
  }, anchor)
}

function updateAnchor(page: Page, x: number) {
  return page.evaluate(
    ({objectId, x}) =>
      window.takeoverHost.api.objects.update({
        objectId,
        props: {position: {x, y: 0, z: 0}},
      }),
    {...anchor, x},
  )
}

async function center(locator: Locator) {
  await expect(locator).toBeVisible()
  const box = await locator.boundingBox()
  if (!box) throw new Error('Missing pointer target')
  return {x: box.x + box.width / 2, y: box.y + box.height / 2}
}

function viewportFrame(page: Page) {
  return page
    .locator('.cs-editor canvas')
    .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
}

async function captureFrame(page: Page, camera: CaptureCamera, timeMs: number) {
  const {jobId} = await page.evaluate(
    ({camera, timeMs}) =>
      window.takeoverHost.api.exports.captureFrame({
        camera,
        timeMs,
        output: {width: 160, height: 120},
        background: 'transparent',
      }),
    {camera, timeMs},
  )
  await expect
    .poll(() =>
      page.evaluate(
        async (jobId) =>
          (await window.takeoverHost.api.jobs.get({jobId})).state,
        jobId,
      ),
    )
    .toMatch(/^(succeeded|failed|cancelled)$/)

  return page.evaluate(async (jobId) => {
    const job = await window.takeoverHost.api.jobs.get({jobId})
    if (job.state !== 'succeeded') throw new Error(JSON.stringify(job.error))
    const frame = job.result as CapturedFrame
    const image = await createImageBitmap(frame.blob)
    const {width, height} = image
    const context = new OffscreenCanvas(width, height).getContext('2d')!
    context.drawImage(image, 0, 0)
    image.close()
    const centerAlpha = context.getImageData(width / 2, height / 2, 1, 1)
      .data[3]
    return {
      width,
      height,
      centerAlpha,
      timeMs: frame.timeMs,
      mimeType: frame.blob.type,
    }
  }, jobId)
}

async function expectUnselectableLabel(page: Page, label: Locator) {
  await expect(label).toBeVisible()
  const {x, y, width, height} = (await label.boundingBox())!
  await page.mouse.move(x + 2, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + width - 2, y + height / 2, {steps: 6})
  await page.mouse.up()
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('')
}

test('editor labels resist drag selection while editable text stays selectable', async ({
  page,
}) => {
  await openHost(page)
  await page.locator('[data-tool-menu=add]').click()
  const add = page.getByRole('menuitem', {name: 'Add path', exact: true})
  await expect(add).toHaveCSS('user-select', 'none')
  await add.click()
  await expectUnselectableLabel(page, page.locator('.cs-asset-head-title'))
  await page
    .locator('.cs-asset-head')
    .getByTitle('Close', {exact: true})
    .click()
  await addAnchor(page)
  await expect(positionInput(page)).toHaveCSS('user-select', 'text')
  await outlineRow(page, anchorName).click({button: 'right'})
  const rename = page.getByRole('menuitem', {name: 'Rename', exact: true})
  await expect(rename).toHaveCSS('user-select', 'none')
  await rename.click()
  const input = page
    .locator('[data-header][data-renaming]')
    .getByRole('textbox')
  await expect(input).toHaveCSS('user-select', 'text')
  await input.selectText()
  await page.keyboard.type('New name')
  await expect(input).toHaveValue('New name')
})

test('takeover cancels focused property, duration and rename drafts', async ({
  page,
}) => {
  await openHost(page)
  await addAnchor(page)
  const committed = await readCommitted(page)

  await test.step('restore the committed property value without moving focus', async () => {
    const input = positionInput(page)
    await input.fill('999')
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('999')
    await expect.poll(() => anchorPosition(page)).toMatchObject({x: 999})
    expect(await readCommitted(page)).toEqual(committed)

    await setReadOnly(page, true)
    await expect(input).toBeFocused()
    await expect(input).toHaveJSProperty('readOnly', true)
    await expect(input).toHaveValue('1.234')
    expect(await anchorPosition(page)).toMatchObject({x: 1.234})
    await input.press('Enter')
    await input.blur()
    expect(await readCommitted(page)).toEqual({
      ...committed,
      saves: committed.saves + 1,
    })
    expect(
      await page.evaluate(() => window.takeoverHost.commits.at(-1)),
    ).toEqual(committed.content)
  })

  await test.step('discard an unfinished duration edit', async () => {
    await setReadOnly(page, false)
    const duration = page.getByTitle(
      'Click to edit the playback duration (seconds)',
    )
    const {length} = await page.evaluate(() =>
      window.takeoverHost.api.sequence.getState(),
    )
    await duration.click()
    const input = page
      .getByLabel('Timeline', {exact: true})
      .getByRole('textbox')
    await expect(input).toHaveValue(length.toFixed(2))
    await input.fill('19')
    await expect(input).toHaveValue('19')
    await setReadOnly(page, true)
    await expect(input).toBeFocused()
    await expect(input).toHaveJSProperty('readOnly', true)
    await expect(input).toHaveValue(length.toFixed(2))
    await input.press('Enter')
    await input.blur()
  })

  await test.step('discard an unfinished object rename', async () => {
    await setReadOnly(page, false)
    await outlineRow(page, anchorName).click({button: 'right'})
    await page.getByText('Rename', {exact: true}).click()
    const input = page
      .locator('[data-header][data-renaming]')
      .getByRole('textbox')
    await input.fill('Uncommitted name')
    await expect(input).toHaveValue('Uncommitted name')
    await setReadOnly(page, true)
    await expect(input).toBeFocused()
    await expect(input).toHaveJSProperty('readOnly', true)
    await expect(input).toHaveValue(anchorName)
    await input.press('Enter')
    await input.blur()
    await expect(outlineRow(page, anchorName)).toBeVisible()
  })

  expect(await readCommitted(page)).toEqual({
    ...committed,
    saves: committed.saves + 1,
  })
  await setReadOnly(page, false)
  const input = positionInput(page)
  await expect(input).toHaveJSProperty('readOnly', false)
  await input.fill('2.5')
  await input.press('Enter')
  await expect.poll(() => anchorPosition(page)).toMatchObject({x: 2.5})
  expect((await readCommitted(page)).revision).toBeGreaterThan(
    committed.revision,
  )
})

test('outline scrolls long object names with its horizontal scrollbar', async ({
  page,
}) => {
  await openHost(page)
  await addAnchor(page)
  await outlineRow(page, anchorName).click({button: 'right'})
  await page.getByText('Rename', {exact: true}).click()
  const name = 'Long object name for testing horizontal scrolling 123456789'
  const input = page
    .locator('[data-header][data-renaming]')
    .getByRole('textbox')
  await input.fill(name)
  await input.press('Enter')

  const viewport = page.locator('#theatre-outline-tree')
  const scrollbar = page.getByRole('scrollbar', {name: 'Scene objects'})
  await expect(scrollbar).toBeVisible()
  await scrollbar.focus()
  await page.keyboard.press('End')
  await expect
    .poll(() => viewport.evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(0)
  const label = outlineRow(page, name).getByText(name, {exact: true})
  await expect
    .poll(async () => {
      const labelBounds = await label.boundingBox()
      const viewportBounds = await viewport.boundingBox()
      if (!labelBounds || !viewportBounds) return Infinity
      return (
        labelBounds.x +
        labelBounds.width -
        viewportBounds.x -
        viewportBounds.width
      )
    })
    .toBeLessThanOrEqual(1)
  await page.keyboard.press('Home')
  await expect
    .poll(() => viewport.evaluate((element) => element.scrollLeft))
    .toBe(0)
  await expect(scrollbar).toHaveAttribute('aria-valuenow', '0')
  const thumb = await scrollbar.boundingBox()
  expect(thumb).not.toBeNull()
  await page.mouse.move(
    thumb!.x + thumb!.width / 2,
    thumb!.y + thumb!.height / 2,
  )
  await page.mouse.down()
  await page.mouse.move(
    thumb!.x + thumb!.width / 2 + 80,
    thumb!.y + thumb!.height / 2,
  )
  await page.mouse.up()
  await expect
    .poll(() => viewport.evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(0)
})

test('keyframe connectors use the same curve grid and allow overshoot and hold', async ({
  page,
}) => {
  await openHost(page)
  await addAnchor(page)
  await expandTimeline(page)
  await page.evaluate(async (target) => {
    const {api} = window.takeoverHost
    await api.keyframes.set({...target, at: 0, value: 0})
    await api.keyframes.set({...target, at: 1, value: 1.234})
  }, positionX)
  const left = await center(page.locator('[data-pos="0"]').first())
  const right = await center(page.locator('[data-pos="1"]').first())
  const open = () => page.mouse.click((left.x + right.x) / 2, right.y)
  const editor = page.locator('[data-curve-editor=keyframe]')
  await open()
  const input = editor.locator('input')
  await expect(input).toBeVisible()
  const original = await input.inputValue()
  await expect(editor.getByRole('button', {name: 'Quad In Out'})).toBeVisible()
  await input.fill('Back Out')
  await editor.getByRole('button', {name: 'Back Out', exact: true}).click()
  await expect(editor).toHaveCount(0)
  await open()
  await expect(input).toHaveValue('0.175, 0.885, 0.320, 1.275')
  await input.fill('Hold')
  await expect(editor.locator('[data-curve-handle]')).toHaveCount(0)
  await input.press('Escape')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await open()
  await expect(input).toHaveValue(original)
  await input.press('Escape')
})

test('takeover cancels an in-flight keyframe drag before mouseup', async ({
  page,
}) => {
  await openHost(page)
  await addAnchor(page)
  await expandTimeline(page)
  await page.evaluate(async (target) => {
    const host = window.takeoverHost
    await host.api.keyframes.set({...target, at: 1, value: 1.234})
    await host.flushState()
  }, positionX)

  const keyframes = () =>
    page.evaluate(
      (target) => window.takeoverHost.api.keyframes.list(target),
      positionX,
    )
  const committed = await readCommitted(page)
  const initialKeys = await keyframes()
  const keyframe = page.locator('[data-pos="1"]').first()
  const point = await center(keyframe)
  await page.mouse.move(point.x, point.y)
  await page.mouse.down()
  try {
    await page.mouse.move(point.x + 90, point.y, {steps: 8})
    await expect.poll(keyframes).not.toEqual(initialKeys)
    expect(
      await page.evaluate(() => window.takeoverHost.hasTemporaryChanges()),
    ).toBe(true)
    expect(await readCommitted(page)).toEqual(committed)

    await setReadOnly(page, true)
    expect(await keyframes()).toEqual(initialKeys)
    expect(
      await page.evaluate(() => window.takeoverHost.hasTemporaryChanges()),
    ).toBe(false)
    await page.mouse.move(point.x + 140, point.y, {steps: 4})
  } finally {
    await page.mouse.up()
  }
  expect(await readCommitted(page)).toEqual(committed)
  expect(await keyframes()).toEqual(initialKeys)

  await setReadOnly(page, false)
  await page.mouse.move(point.x, point.y)
  await page.mouse.down()
  await page.mouse.move(point.x + 90, point.y, {steps: 8})
  await page.mouse.up()
  await expect.poll(keyframes).not.toEqual(initialKeys)
  expect((await readCommitted(page)).revision).toBeGreaterThan(
    committed.revision,
  )
})

test('Agent commits update the shared viewport while user browsing stays local', async ({
  page,
}) => {
  await openHost(page)
  await addAnchor(page)
  const camera = await page.evaluate(async () => {
    const api = window.takeoverHost.api
    const first = await api.cameras.create({fromCurrentView: true})
    const second = await api.cameras.create({fromCurrentView: true})
    await api.cameras.setActive({objectId: first.objectId})
    return (await api.objects.get({objectId: second.objectId})).key
  })
  await outlineRow(page, anchorName).click({button: 'right'})
  await expect(page.getByText('Rename', {exact: true})).toBeVisible()
  await setReadOnly(page, true)
  await expect(page.getByText('Rename', {exact: true})).toHaveCount(0)

  for (const x of [0.5, -1.5]) {
    const beforeEdit = await viewportFrame(page)
    await updateAnchor(page, x)
    await expect(positionInput(page)).toHaveValue(String(x))
    await expect.poll(() => viewportFrame(page)).not.toBe(beforeEdit)
  }
  await page.evaluate(() => window.takeoverHost.flushState())
  const committed = await readCommitted(page)

  await outlineRow(page, anchorName).click({button: 'right'})
  await expect(page.getByText('Rename', {exact: true})).toHaveCount(0)
  await expect(page.getByText('Delete', {exact: true})).toHaveCount(0)
  await page.keyboard.press('Escape')
  await outlineRow(page, anchorName).click()
  await page.keyboard.press('Delete')
  const modifier = await page.evaluate(() =>
    navigator.platform.toUpperCase().includes('MAC') ? 'Meta' : 'Control',
  )
  await page.keyboard.press(`${modifier}+z`)
  expect(await readCommitted(page)).toEqual(committed)
  await page.keyboard.press(`${modifier}+Shift+z`)
  await expect(positionInput(page)).toHaveValue('-1.5')
  await expect(
    page.locator('button[data-keyframe-state]').first(),
  ).toBeDisabled()

  const beforeOrbit = await viewportFrame(page)
  const viewport = page.locator('.cs-editor canvas')
  const point = await center(viewport)
  await page.mouse.move(point.x, point.y - 80)
  await page.mouse.down({button: 'middle'})
  await page.mouse.move(point.x + 70, point.y - 100, {steps: 8})
  await page.mouse.up({button: 'middle'})
  await expect.poll(() => viewportFrame(page)).not.toBe(beforeOrbit)
  await page.mouse.wheel(0, 120)
  await page.keyboard.down('Shift')
  await page.mouse.wheel(0, 100)
  await page.keyboard.up('Shift')

  const toggle = page.getByRole('button', {name: 'Camera view'})
  const selector = page.getByRole('combobox', {name: 'Active camera'})
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await selector.click()
  const options = page
    .locator('[data-slot=select-content][data-open]')
    .getByRole('option')
  await expect(options).toHaveCount(2)
  await page.locator(`[role=option][data-value="${camera}"]`).click()
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          (await window.takeoverHost.api.view.getState()).activeCameraKey,
      ),
    )
    .toBe(camera)

  await page.keyboard.press('Escape')
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  const sequence = () =>
    page.evaluate(() => window.takeoverHost.api.sequence.getState())
  const start = (await sequence()).position
  await page.getByTitle('Play', {exact: true}).click()
  await expect
    .poll(async () => (await sequence()).position)
    .toBeGreaterThan(start)
  await page.getByTitle('Pause', {exact: true}).click()
  expect((await sequence()).playing).toBe(false)

  await page.evaluate(() => window.takeoverHost.flushState())
  expect(await readCommitted(page)).toEqual(committed)
})

test('explicit capture and external Agent updates coexist with a read-only playhead drag', async ({
  page,
  context,
}) => {
  await openHost(page)
  await addAnchor(page)
  await expandTimeline(page)
  const cameraKey = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const viewerCamera = await api.cameras.create({fromCurrentView: true})
    await api.cameras.setActive({objectId: viewerCamera.objectId})
    const formalCamera = await api.cameras.create({
      transform: {position: {x: 0, y: 0, z: -5}, rotation: {x: 0, y: 0, z: 0}},
    })
    await api.sequence.setLength({length: 4})
    const {objectId} = await api.primitives.create({
      kind: 'box',
      position: {x: 0, y: 0, z: 0},
    })
    const propPath = ['position', 'x']
    await api.keyframes.set({objectId, propPath, at: 0, value: 0})
    await api.keyframes.set({objectId, propPath, at: 3, value: 3})
    await api.sequence.seek({position: 0.5})
    return (await api.objects.get({objectId: formalCamera.objectId})).key
  })
  await setReadOnly(page, true)
  const committed = await readCommitted(page)
  const viewerState = () =>
    page.evaluate(async () => {
      const {api} = window.takeoverHost
      return {
        sequence: await api.sequence.getState(),
        view: await api.view.getState(),
        selection: await api.selection.get(),
      }
    })
  const original = await viewerState()
  const outline = page.locator('[data-header]')
  const originalRows = await outline.allTextContents()
  expect(original.selection.objectIds).toEqual([anchor.objectId])
  expect(original.view.activeCameraKey).toBeTruthy()
  expect(original.view.activeCameraKey).not.toBe(cameraKey)

  const renderer = await context.newPage()
  await openHost(renderer, true)
  await renderer.evaluate(
    (content) => window.takeoverHost.applySceneState(content),
    committed.content,
  )
  await renderer.evaluate(() => window.takeoverHost.flushState())
  const rendererBefore = await readCommitted(renderer)
  const objectIds = (host: Page) =>
    host.evaluate(async () =>
      (await window.takeoverHost.api.scene.getSnapshot()).objects
        .map(({id}) => id)
        .sort(),
    )
  const objects = await objectIds(renderer)
  const {taskId} = await renderer.evaluate(async () => {
    const api = window.takeoverHost.api
    await api.sequence.seek({position: 2.75})
    return api.exports.createCaptureTask({
      camera: {position: {x: 0, y: 1, z: 5}, target: {x: 0, y: 0, z: 0}},
    })
  })
  expect(await readCommitted(renderer)).toEqual(rendererBefore)
  expect(await objectIds(renderer)).toEqual(objects)

  await page.bringToFront()
  const playhead = page
    .locator('[data-theatre-lock-framestamp-to="hide"] > [data-pos]')
    .first()
  const point = await center(playhead)
  await page.mouse.move(point.x, point.y)
  let moved: Awaited<ReturnType<typeof viewerState>>
  let updatedScene: Awaited<ReturnType<typeof readCommitted>>
  await page.mouse.down()
  try {
    await page.mouse.move(point.x + 80, point.y, {steps: 8})
    const dragging = await viewerState()
    expect(dragging.sequence.position).toBeGreaterThan(
      original.sequence.position,
    )
    expect(await readCommitted(page)).toEqual(committed)

    const [firstFrame] = await Promise.all([
      captureFrame(renderer, {taskId}, 0),
      updateAnchor(renderer, 2.5),
    ])
    expect(firstFrame).toEqual({
      width: 160,
      height: 120,
      timeMs: 0,
      mimeType: 'image/png',
      centerAlpha: 255,
    })
    expect(await viewerState()).toEqual(dragging)
    expect(await readCommitted(page)).toEqual(committed)

    await renderer.evaluate(() => window.takeoverHost.flushState())
    const update = await readCommitted(renderer)
    expect(update.revision).toBeGreaterThan(rendererBefore.revision)
    expect(update.saves).toBe(rendererBefore.saves + 1)
    await page.evaluate(
      (content) => window.takeoverHost.applySceneState(content),
      update.content,
    )
    await expect(positionInput(page)).toHaveValue('2.5')
    expect(await viewerState()).toEqual(dragging)

    await page.mouse.move(point.x + 160, point.y, {steps: 8})
    moved = await viewerState()
    expect(moved.sequence.position).toBeGreaterThan(dragging.sequence.position)
    const laterFrame = await captureFrame(renderer, {taskId}, 3000)
    expect(laterFrame).toEqual({...firstFrame, timeMs: 3000, centerAlpha: 0})
    const formalFrame = await captureFrame(renderer, {key: cameraKey}, 0)
    expect(formalFrame).toEqual({...firstFrame, centerAlpha: 0})
    expect(await viewerState()).toEqual(moved)
    expect(
      await renderer.evaluate(
        async () =>
          (await window.takeoverHost.api.sequence.getState()).position,
      ),
    ).toBe(2.75)
    expect(await objectIds(renderer)).toEqual(objects)
    expect(await objectIds(page)).toEqual(objects)
    expect(await outline.allTextContents()).toEqual(originalRows)
    await renderer.evaluate(() => window.takeoverHost.flushState())
    expect(await readCommitted(renderer)).toEqual(update)
    updatedScene = await readCommitted(page)
    expect(updatedScene.content).toEqual(update.content)
    expect(updatedScene.saves).toBe(committed.saves)
  } finally {
    await page.mouse.up()
    await renderer.evaluate(
      (taskId) => window.takeoverHost.api.exports.releaseCaptureTask({taskId}),
      taskId,
    )
  }
  await page.evaluate(() => window.takeoverHost.flushState())
  expect(await readCommitted(page)).toEqual(updatedScene)
  expect(await viewerState()).toEqual(moved)
})

test('track names open scoped menus, cancel on takeover and undo deletion', async ({
  page,
}) => {
  await openHost(page)
  await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const {objectId} = await api.primitives.create({
      kind: 'box',
      position: {x: 0, y: 0, z: 0},
    })
    const propPath = ['position', 'x']
    await api.keyframes.set({objectId, propPath, at: 0, value: 0})
    await api.keyframes.set({objectId, propPath, at: 1, value: 2})
    await api.sequence.seek({position: 0})
  })
  await outlineRow(page, 'box').click()
  const field = (axis: string) =>
    page
      .getByTestId('DetailPanel-Object')
      .locator('[data-animation-state]')
      .filter({has: page.locator('[data-axis=' + axis + ']')})
      .first()
  const color = (axis: string) =>
    field(axis).evaluate((el) => getComputedStyle(el).backgroundColor)
  await expect(field('x')).toHaveAttribute('data-animation-state', 'keyed')
  await expect(field('y')).toHaveAttribute('data-animation-state', 'static')
  const vector = page
    .getByTestId('DetailPanel-Object')
    .getByRole('button', {name: 'Position · Insert keyframe', exact: true})
  await vector.click()
  await expect(field('y')).toHaveAttribute('data-animation-state', 'keyed')
  await expect(field('z')).toHaveAttribute('data-animation-state', 'keyed')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(field('y')).toHaveAttribute('data-animation-state', 'static')
  await expect(field('x')).toHaveAttribute('data-animation-state', 'keyed')
  await page.mouse.move(460, 380)
  const keyed = await color('x')
  const neutral = await color('y')
  await page.evaluate(() =>
    window.takeoverHost.api.sequence.seek({position: 0.5}),
  )
  await expect(field('x')).toHaveAttribute('data-animation-state', 'animated')
  expect(new Set([neutral, keyed, await color('x')]).size).toBe(3)
  await expandTimeline(page)
  const tracks = page.locator('[data-sequence-editor-tracks]')
  const actor = tracks
    .locator('[data-track-menu]')
    .filter({hasText: 'box'})
    .first()
  await expect(
    actor.getByRole('button', {name: 'Add', exact: true}),
  ).toHaveCount(0)
  await actor.click({button: 'right'})
  await expect(page.getByRole('menuitem', {name: /Add transform/})).toHaveCount(
    0,
  )
  const addTrack = page.getByRole('menuitem', {
    name: 'Convert transform keys to strip',
  })
  await expect(addTrack).toBeVisible()
  await expect(
    page.getByRole('menuitem', {name: 'Add bone action track'}),
  ).toHaveCount(0)
  await addTrack.click()
  const track = tracks.getByText('Transform track 1', {exact: true})
  await track.click({button: 'right'})
  const remove = page.getByRole('menuitem', {
    name: 'Delete track and its strips',
  })
  await expect(remove).toBeVisible()
  await expect(addTrack).toHaveCount(0)
  await setReadOnly(page, true)
  await expect(remove).toHaveCount(0)
  await setReadOnly(page, false)
  await track.click({button: 'right'})
  await remove.click()
  await expect(track).toHaveCount(0)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(track).toBeVisible()
  await page.locator('.cs-strip-row-span').first().click({button: 'right'})
  await page.getByRole('menuitem', {name: 'Restore keyframes'}).click()
  await expect(track).toHaveCount(0)
  await expect(field('x')).toHaveAttribute('data-animation-state', 'animated')
  await page.evaluate(() =>
    window.takeoverHost.api.sequence.seek({position: 1}),
  )
  await expect(field('x')).toHaveAttribute('data-animation-state', 'keyed')
})

test('timeline creates an action strip at the playhead and edits it in the sidebar', async ({
  page,
}) => {
  await openHost(page)
  const actor = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const models = await api.assets.list({kind: 'model'})
    const model = models.find((entry) => entry.name === 'Male')
    if (!model) throw new Error('Missing catalog character')
    const created = await api.models.create({
      assetId: model.id,
      position: {x: 0, y: 0, z: 0},
    })
    return {...created, name: model.name}
  })
  await outlineRow(page, actor.name).click()
  await page.getByTitle('Expand timeline').click()
  const toolbar = page.getByRole('toolbar', {name: 'Timeline'})
  await toolbar.getByTitle('Next frame').click()
  await toolbar.getByTitle('Next frame').click()
  await toolbar.getByRole('button', {name: 'Add', exact: true}).click()
  await page.getByRole('menuitem', {name: 'Add action strip'}).click()
  const picker = page.getByRole('dialog')
  await picker.locator('input[type=search]').fill('Walking')
  await picker
    .getByRole('button', {name: 'Mixamo Locomotion - Walking', exact: true})
    .click()
  const sidebar = page.locator('[data-studio-strip-properties]')
  const selected = page.locator('.cs-strip-row-span[aria-pressed=true]')
  await expect(selected).toHaveCount(1)
  await expect(sidebar.locator('input[name=start]')).toHaveValue('0.067')
  await expect(sidebar.locator('[type=submit]')).toHaveCount(0)
  const repeat = sidebar.locator('input[name=repeat]')
  const panel = page.locator('[data-sequence-editor-sidebar]')
  await expect
    .poll(async () => {
      const sidebarBox = await panel.boundingBox()
      const repeatBox = await repeat.boundingBox()
      return !!(
        sidebarBox &&
        repeatBox &&
        repeatBox.y + repeatBox.height <= sidebarBox.y + sidebarBox.height
      )
    })
    .toBe(true)
  await repeat.fill('2')
  await expect(selected).toContainText('×2')
  await repeat.fill('3')
  await expect(selected).toContainText('×3')
  await expect(repeat).toBeFocused()
  await repeat.press('Escape')
  await expect(repeat).toHaveValue('1')
  await expect(selected).not.toContainText('×3')
  await repeat.fill('9999')
  await expect(sidebar.getByRole('alert')).toBeVisible()
  await repeat.press('Tab')
  await expect(sidebar.getByRole('alert')).toHaveCount(0)
  await expect(repeat).toHaveValue('1')
  await repeat.fill('2')
  await repeat.fill('3')
  await repeat.press('Enter')
  await expect(selected).toContainText('×3')
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(repeat).toHaveValue('1')
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect(repeat).toHaveValue('3')
  const grip = sidebar.locator('label:has(input[name=repeat]) > span')
  await grip.hover()
  const box = (await grip.boundingBox())!
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 - 10, box.y + box.height / 2, {
    steps: 4,
  })
  await expect(selected).toContainText('×2')
  await page.mouse.up()
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(repeat).toHaveValue('3')
  const readClip = () =>
    page.evaluate(async (objectId) => {
      const {tracks} = await window.takeoverHost.api.animationStrips.list({
        objectId,
      })
      return tracks.flatMap((track) => track.strips)[0]!
    }, actor.objectId)
  const original = await readClip()
  const selector = sidebar.getByRole('button', {
    name: 'Playback curve',
    exact: true,
  })
  const editor = page.locator('[data-curve-editor=playback]')
  const input = editor.locator('input')
  await selector.click()
  const option = editor.getByRole('button', {name: 'Quad In Out', exact: true})
  const preset = [0.455, 0.03, 0.515, 0.955]
  await expect(editor.getByRole('button', {name: /Back|Hold/})).toHaveCount(0)
  await option.hover()
  await expect.poll(readClip).toEqual({...original, playbackCurve: preset})
  await input.hover()
  await expect.poll(readClip).toEqual(original)
  await option.click()
  await expect(editor).toHaveCount(0)
  await expect.poll(readClip).toEqual({...original, playbackCurve: preset})
  await expect(selected.locator('.cs-strip-curve-mark')).toBeVisible()

  await selector.click()
  await input.fill('0.1, 1.2, 0.6, 0.9')
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await expect.poll(readClip).toEqual({...original, playbackCurve: preset})
  await input.fill('0.1, 0.2, 0.6, 0.9')
  await expect
    .poll(readClip)
    .toEqual({...original, playbackCurve: [0.1, 0.2, 0.6, 0.9]})
  await input.press('Escape')
  await expect.poll(readClip).toEqual({...original, playbackCurve: preset})

  const point = editor.locator('[data-curve-handle="1"]')
  const dragPoint = async () => {
    await selector.click()
    await point.hover()
    const pos = (await point.boundingBox())!
    await page.mouse.down()
    await page.mouse.move(pos.x - 12, pos.y - 18, {steps: 6})
    await expect(selector).toContainText('Custom')
  }
  await dragPoint()
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(editor).toHaveCount(0)
  await expect(selector).toContainText('Quad In Out')
  await expect.poll(readClip).toEqual({...original, playbackCurve: preset})
  await dragPoint()
  await page.mouse.up()
  await input.press('Enter')
  await expect(editor).toHaveCount(0)
  await expect.poll(readClip).not.toEqual({...original, playbackCurve: preset})
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(readClip).toEqual({...original, playbackCurve: preset})
  await page.evaluate(
    async ({objectId, strip}) => {
      const {startMs, sourceInMs, sourceOutMs, id: stripId} = strip
      await window.takeoverHost.api.animationStrips.updateTiming({
        objectId,
        stripId,
        startMs,
        sourceInMs,
        sourceOutMs,
        playbackCurve: [0, 0, 1, 1],
      })
    },
    {objectId: actor.objectId, strip: original},
  )
  await expect.poll(readClip).toEqual(original)
  await expect(selected.locator('.cs-strip-curve-mark')).toHaveCount(0)
  await selected.click({button: 'right'})
  await expect(page.getByRole('menuitem', {name: 'Edit action'})).toBeVisible()
  await page.getByRole('menuitem', {name: 'Strip properties'}).click()
  await sidebar.getByRole('button', {name: 'Close strip properties'}).click()
  await expect(sidebar).toHaveCount(0)
  await page.locator('.cs-strip-row-span').click()
  await expect(sidebar.locator('input[name=repeat]')).toHaveValue('3')
})

test('root motion settings round trip between the Walking strip inspector and API', async ({
  page,
}) => {
  await openHost(page)
  const {objectId, name} = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const model = (await api.assets.list({kind: 'model'})).find(
      (entry) => entry.name === 'Male',
    )
    if (!model) throw new Error('Missing catalog character')
    const platform = await api.primitives.create({
      kind: 'box',
      position: {x: 0, y: -0.9, z: 0},
    })
    for (const [at, value] of [
      [0, 0],
      [1, 0.15],
    ] as const) {
      await api.keyframes.set({
        objectId: platform.objectId,
        propPath: ['position', 'x'],
        at,
        value,
      })
    }
    await api.sequence.seek({position: 0})
    const created = await api.models.create({
      assetId: model.id,
      position: {x: 0, y: 0, z: 0},
    })
    return {...created, name: model.name}
  })
  await outlineRow(page, name).click()
  await expandTimeline(page)
  await page
    .getByRole('toolbar', {name: 'Timeline'})
    .getByRole('button', {name: 'Add', exact: true})
    .click()
  await page.getByRole('menuitem', {name: 'Add action strip'}).click()
  const picker = page.getByRole('dialog')
  await expect(picker.getByRole('combobox')).toHaveCount(2)
  const viewport = page.viewportSize()!
  for (const width of [viewport.width, 540, 375]) {
    await page.setViewportSize({...viewport, width})
    const layout = await picker.evaluate((dialog) => {
      const [motion, pack] = Array.from(
        dialog.querySelectorAll('[role=combobox]'),
        (el) => el.getBoundingClientRect(),
      )
      const search = dialog
        .querySelector('input[type=search]')!
        .getBoundingClientRect()
      const card = dialog.querySelector('.cs-animation-card')!
      return {
        paired: motion.top === pack.top && motion.right < pack.left,
        inline: search.right < motion.left && search.bottom > motion.top,
        fits:
          dialog.scrollWidth <= dialog.clientWidth &&
          pack.right <= dialog.getBoundingClientRect().right,
        clipped: card.scrollHeight > card.clientHeight,
      }
    })
    expect(layout).toEqual({
      paired: true,
      inline: width === viewport.width,
      fits: true,
      clipped: false,
    })
  }
  await page.setViewportSize(viewport)
  await picker.locator('input[type=search]').fill('Walking')
  await picker.getByRole('combobox', {name: 'Has horizontal movement'}).click()
  await page.getByRole('option', {name: 'Has horizontal movement'}).click()
  const card = picker.locator('.cs-asset-card').filter({
    has: page.getByRole('button', {
      name: 'Mixamo Locomotion - Walking',
      exact: true,
    }),
  })
  await expect(card.locator('.cs-asset-motion')).toHaveAttribute(
    'aria-label',
    /Source distance:/,
  )
  await card.locator('.cs-asset-motion').hover()
  await expect(
    picker
      .locator('[data-slot=tooltip-content]')
      .filter({hasText: 'Source distance:'}),
  ).toBeVisible()
  await picker
    .getByRole('button', {name: 'Mixamo Locomotion - Walking', exact: true})
    .click()
  const sidebar = page.locator('[data-studio-strip-properties]')
  const mode = sidebar.getByRole('combobox', {name: 'Mode', exact: true})
  await expect(sidebar.getByText('Root motion', {exact: true})).toBeVisible()
  const strips = () =>
    page.evaluate(async (id) => {
      const {tracks} = await window.takeoverHost.api.animationStrips.list({
        objectId: id,
      })
      return tracks.flatMap((track) => track.strips)
    }, objectId)
  await expect.poll(strips).toHaveLength(1)
  expect((await strips())[0]).toMatchObject({rootMotion: {mode: 'auto'}})
  const quick = sidebar.getByText('Quick actions', {exact: true})
  await quick.click()
  await expect(
    sidebar.getByRole('button', {name: 'Walk along path'}),
  ).toBeDisabled()
  await sidebar.getByRole('button', {name: 'Play in place'}).click()
  await expect.poll(strips).toMatchObject([{rootMotion: {mode: 'inPlace'}}])
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  expect((await strips())[0]).toMatchObject({rootMotion: {mode: 'auto'}})
  await quick.click()
  await mode.click()
  await page.getByRole('option', {name: 'In place', exact: true}).click()
  await expect.poll(strips).toMatchObject([{rootMotion: {mode: 'inPlace'}}])
  await page.evaluate(
    async ({objectId, stripId}) => {
      await window.takeoverHost.api.animationStrips.setRootMotion({
        objectId,
        stripId,
        rootMotion: {mode: 'auto'},
      })
    },
    {objectId, stripId: (await strips())[0]!.id},
  )
  await expect(mode).toContainText('Auto')

  // Seek in a repeated Walking strip: extracted travel accumulates between
  // cycles, and seeking backwards reproduces the same evaluated position.
  await mode.click()
  await page
    .getByRole('option', {name: 'Apply root motion', exact: true})
    .click()
  await sidebar.locator('input[name=repeat]').fill('2')
  await sidebar.locator('input[name=repeat]').press('Tab')
  const strip = (await strips())[0]!
  await expect
    .poll(
      async () =>
        page.evaluate(async (objectId) => {
          const {tracks} = await window.takeoverHost.api.animationStrips.list({
            objectId,
            includeRootMotionInfo: true,
          })
          return (
            tracks.flatMap((track) => track.strips)[0]?.rootMotionInfo
              ?.distance ?? 0
          )
        }, objectId),
      {timeout: 30_000},
    )
    .toBeGreaterThan(0)
  const cycleSeconds = (strip.sourceOutMs - strip.sourceInMs) / 1000
  const inspect = () =>
    page.evaluate(
      async (args) => {
        const {api} = window.takeoverHost
        const before = await api.sequence.getState()
        const result = await api.animationStrips.inspectRootMotion(args)
        const after = await api.sequence.getState()
        return {...result, unchanged: before.position === after.position}
      },
      {objectId, stripId: strip.id, timeMs: Math.round(cycleSeconds * 500)},
    )
  expect(await inspect()).toMatchObject({
    unchanged: true,
    status: 'ready',
    active: true,
    controls: {x: ['root'], z: ['root']},
  })
  const advanced = sidebar.getByText('Advanced extraction', {exact: true})
  await advanced.click()
  const bone = sidebar.getByRole('combobox', {name: 'Root bone override'})
  await bone.fill('Hips')
  await expect(page.getByRole('option', {name: 'mixamorigHips'})).toBeVisible()
  await bone.press('ArrowDown')
  await bone.press('Enter')
  await expect
    .poll(strips)
    .toMatchObject([{rootMotion: {rootBone: 'mixamorigHips'}}])
  await sidebar.getByRole('button', {name: 'Automatic detection'}).click()
  await expect
    .poll(async () => (await strips())[0]?.rootMotion?.rootBone)
    .toBeUndefined()
  await advanced.click()
  const seek = async (position: number) => {
    await page.evaluate(
      async ({position}) => {
        await window.takeoverHost.api.sequence.seek({position})
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        )
      },
      {position},
    )
    return page.evaluate((id) => window.takeoverPlacement(id), objectId)
  }
  await expect
    .poll(() => page.evaluate((id) => window.takeoverPlacement(id), objectId))
    .not.toBeNull()
  const start = (await seek(0))!
  const first = (await seek(cycleSeconds * 0.5))!
  const second = (await seek(cycleSeconds * 1.5))!
  const distance = (a: number[], b: number[]) =>
    Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!)
  expect(distance(first, start)).toBeGreaterThan(0.01)
  expect(distance(second, start)).toBeGreaterThan(distance(first, start))
  const rewound = (await seek(cycleSeconds * 0.5))!
  expect(distance(rewound, first)).toBeLessThan(0.001)
  const end = (await seek(cycleSeconds * 2))!
  const held = (await seek(cycleSeconds * 2 + 0.1))!
  expect(distance(held, end)).toBeLessThan(0.001)

  const setMode = (mode: 'apply' | 'inPlace') =>
    page.evaluate(
      ({objectId, stripId, mode}) =>
        window.takeoverHost.api.animationStrips.setRootMotion({
          objectId,
          stripId,
          rootMotion: {mode},
        }),
      {objectId, stripId: strip.id, mode},
    )
  await setMode('inPlace')
  const stationary = (await seek(cycleSeconds * 0.5))!
  expect(distance(stationary, start)).toBeLessThan(0.001)

  // Foot locking is configured in the inspector and analyzed through the API.
  const footMode = sidebar.getByRole('combobox', {name: 'Foot placement mode'})
  await expect(sidebar.getByText('Foot placement', {exact: true})).toBeVisible()
  const ankles = () =>
    page.evaluate((id) => window.takeoverAnkles(id), objectId)
  await expect.poll(ankles).not.toBeNull()
  const sampleFeet = async () => {
    const frames: number[][][] = []
    for (const fraction of [0.1, 0.25, 0.4, 0.55, 0.7, 0.85]) {
      await seek(cycleSeconds * fraction)
      frames.push((await ankles())!)
    }
    return frames
  }
  const unlocked = await sampleFeet()
  await footMode.click()
  await page.getByRole('option', {name: 'Lock', exact: true}).click()
  const strength = sidebar.locator('input[name=strength]')
  await strength.fill('0.5')
  await expect
    .poll(strips)
    .toMatchObject([{rootMotion: {footPlacement: {strength: 0.5}}}])
  await strength.press('Escape')
  await expect(strength).toHaveValue('1')
  await expect
    .poll(strips)
    .toMatchObject([{rootMotion: {footPlacement: {mode: 'lock'}}}])
  await expect
    .poll(
      async () =>
        page.evaluate(async (objectId) => {
          const {tracks} = await window.takeoverHost.api.animationStrips.list({
            objectId,
            includeRootMotionInfo: true,
          })
          return tracks.flatMap((track) => track.strips)[0]?.rootMotionInfo
            ?.footPlacement
        }, objectId),
      {timeout: 30_000},
    )
    .toEqual({
      leftContacts: expect.any(Number),
      rightContacts: expect.any(Number),
    })
  const contacts = await page.evaluate(async (objectId) => {
    const {tracks} = await window.takeoverHost.api.animationStrips.list({
      objectId,
      includeRootMotionInfo: true,
    })
    return tracks.flatMap((track) => track.strips)[0]!.rootMotionInfo!
      .footPlacement!
  }, objectId)
  expect(contacts.leftContacts + contacts.rightContacts).toBeGreaterThan(0)
  await page.evaluate(
    ({objectId, stripId}) =>
      window.takeoverHost.api.animationStrips.setRootMotion({
        objectId,
        stripId,
        rootMotion: {
          mode: 'inPlace',
          footPlacement: {
            mode: 'lock',
            surface: 'plane',
            groundHeight: 0.3,
            strength: 1,
            maxPelvisOffset: 0.5,
            blendMs: 60,
          },
        },
      }),
    {objectId, stripId: strip.id},
  )
  const locked = await sampleFeet()
  expect(
    Math.max(
      ...locked.flatMap((frame, i) =>
        frame.map((foot, side) => Math.abs(foot[1]! - unlocked[i]![side]![1]!)),
      ),
    ),
  ).toBeGreaterThan(0.001)
  const replay = await sampleFeet()
  for (let i = 0; i < locked.length; i++) {
    for (let side = 0; side < 2; side++) {
      expect(
        Math.hypot(
          ...locked[i]![side]!.map(
            (value, axis) => value - replay[i]![side]![axis]!,
          ),
        ),
      ).toBeLessThan(0.001)
    }
  }
  await sidebar.getByRole('combobox', {name: 'Surface', exact: true}).click()
  await page.getByRole('option', {name: 'Scene', exact: true}).click()
  const lockSpace = sidebar.getByRole('combobox', {name: 'Lock space'})
  await expect(lockSpace).toContainText('World')
  await seek(cycleSeconds * 0.55)
  const worldFeet = (await ankles())!
  await lockSpace.click()
  await page.getByRole('option', {name: 'Follow platform', exact: true}).click()
  await expect.poll(strips).toMatchObject([
    {
      rootMotion: {
        footPlacement: {mode: 'lock', surface: 'scene', lockSpace: 'surface'},
      },
    },
  ])
  await seek(cycleSeconds * 0.55)
  const onPlatform = (await ankles())!
  expect(onPlatform[0]![0]! - worldFeet[0]![0]!).toBeGreaterThan(0.005)
  await seek(cycleSeconds * 1.3)
  await seek(cycleSeconds * 0.55)
  expect(distance((await ankles())![0]!, onPlatform[0]!)).toBeLessThan(0.001)
  await footMode.click()
  await page.getByRole('option', {name: 'Off', exact: true}).click()
  await expect
    .poll(strips)
    .toMatchObject([{rootMotion: {footPlacement: {mode: 'off'}}}])

  // The path owns placement while active, regardless of root-motion mode.
  await page.evaluate(
    async ({objectId, durationMs}) => {
      const api = window.takeoverHost.api
      const {pathId} = await api.paths.createPreset({preset: 'line'})
      await api.characterPathClips.insert({
        objectId,
        pathId,
        startMs: 0,
        durationMs,
      })
    },
    {objectId, durationMs: cycleSeconds * 2000},
  )
  const pathInPlace = (await seek(cycleSeconds * 0.5))!
  await setMode('apply')
  const pathApply = (await seek(cycleSeconds * 0.5))!
  expect(distance(pathApply, pathInPlace)).toBeLessThan(0.001)
  const pathEnd = (await seek(cycleSeconds * 2))!
  expect(distance(pathEnd, pathApply)).toBeGreaterThan(0.01)
  expect(await inspect()).toMatchObject({
    unchanged: true,
    hasPath: true,
    controls: {x: ['path'], z: ['path']},
  })
  await quick.click()
  await sidebar.getByRole('button', {name: 'Walk along path'}).click()
  await expect(
    sidebar.getByRole('button', {name: 'Confirm', exact: true}),
  ).toHaveCount(0)
  await expect
    .poll(inspect)
    .toMatchObject({settings: {mode: 'auto'}, synchronization: 'distance'})
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(inspect).toMatchObject({settings: {mode: 'apply'}})
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect.poll(inspect).toMatchObject({synchronization: 'distance'})
  await page.evaluate(() => window.takeoverHost.flushState())
  const saved = await readCommitted(page)
  const renderer = await page.context().newPage()
  try {
    await openHost(renderer, true)
    await renderer.evaluate(
      (content) => window.takeoverHost.applySceneState(content),
      saved.content,
    )
    await expect
      .poll(
        () =>
          renderer.evaluate(
            async (args) => {
              const {api} = window.takeoverHost
              if (
                !(await api.scene.getSnapshot()).objects.some(
                  (o) => o.id === args.objectId && o.mounted,
                )
              )
                return null
              return api.animationStrips.inspectRootMotion(args)
            },
            {
              objectId,
              stripId: strip.id,
              timeMs: Math.round(cycleSeconds * 500),
            },
          ),
        {timeout: 30000},
      )
      .toMatchObject({
        status: 'ready',
        controls: {z: ['path']},
        synchronization: 'distance',
      })
  } finally {
    await renderer.close()
  }
})

test('timeline shares selection and editable properties between transform and path strips', async ({
  page,
}) => {
  await openHost(page)
  const name = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    await api.paths.createPreset({preset: 'circle'})
    const model = (await api.assets.list({kind: 'model'})).find(
      (entry) => entry.name === 'Male',
    )
    if (!model) throw new Error('Missing catalog character')
    const {objectId} = await api.models.create({
      assetId: model.id,
      position: {x: 0, y: 0, z: 0},
    })
    const propPath = ['scale', 'x']
    await api.keyframes.set({objectId, propPath, at: 0, value: 1})
    await api.keyframes.set({objectId, propPath, at: 1, value: 2})
    await api.sequence.seek({position: 0})
    return model.name
  })
  await outlineRow(page, name).click()
  await expandTimeline(page)
  const toolbar = page.getByRole('toolbar', {name: 'Timeline'})
  const add = toolbar.getByRole('button', {name: 'Add', exact: true})
  const dialog = page.getByRole('dialog')
  const sidebar = page.locator('[data-studio-strip-properties]')
  await add.click()
  await page
    .getByRole('menuitem', {name: 'Convert transform keys to strip'})
    .click()
  const transparent = 'rgba(0, 0, 0, 0)'
  await expect(
    sidebar.getByRole('button', {name: 'Restore keyframes'}),
  ).toBeVisible()
  await expect(sidebar.locator('[name=repeat]')).toHaveValue('1')
  await sidebar.locator('[name=repeat]').hover()
  await expect(sidebar.locator('[name=repeat]')).toHaveCSS(
    'border-top-color',
    transparent,
  )
  await add.click()
  await page.getByRole('menuitem', {name: 'Add path clip'}).click()
  const pathDuration = dialog.getByRole('spinbutton', {name: 'Duration (s)'})
  await pathDuration.hover()
  await expect(pathDuration).toHaveCSS('border-top-color', transparent)
  await dialog.getByRole('button', {name: 'Add path clip'}).click()
  const selection = page.locator('.cs-strip-row-span[aria-pressed=true]')
  await expect(selection).toHaveCount(1)
  const panel = page.locator('[data-sequence-editor-sidebar]')
  await expect(panel).toHaveJSProperty('scrollTop', 0)
  const duration = sidebar.getByRole('spinbutton', {name: 'Duration (s)'})
  await duration.fill('5')
  await setReadOnly(page, true)
  await expect(duration).toBeDisabled()
  await setReadOnly(page, false)
  await expect(duration).toHaveValue('1')
  await duration.fill('2')
  await expect(sidebar.locator('[type=submit]')).toHaveCount(0)
  await expect(selection).toHaveAttribute('title', /2.00s/)
  await expect(
    page
      .getByTestId('DetailPanel-Object')
      .getByText(/^Path progress( offset)? \(%\)$/i),
  ).toHaveCount(0)
  await expect(
    page
      .getByTestId('DetailPanel-Object')
      .getByText('Path influence', {exact: true}),
  ).toBeVisible()
  const expand = page.getByRole('button', {
    name: 'Path Progress (%)',
    exact: true,
  })
  await page
    .locator('.cs-strip-row-track-name')
    .filter({hasText: 'Path track'})
    .click({button: 'right'})
  await expect(
    page.getByRole('menuitem', {name: 'Add path clip'}),
  ).toBeVisible()
  await expect(
    page.getByRole('menuitem', {name: 'Delete track and its strips'}),
  ).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expand.click()
  await expect(page.locator('.cs-path-key')).toHaveCount(2)
  await sidebar.getByRole('button', {name: 'Edit curve'}).click()
  await expect(sidebar.locator('.cs-path-graph')).toBeVisible()
  await sidebar.getByRole('spinbutton', {name: 'End (%)'}).fill('80')
  await sidebar.getByRole('spinbutton', {name: 'End (%)'}).press('Tab')
  await expect(sidebar.locator('.cs-path-graph')).toBeVisible()
  await expect(sidebar.getByRole('spinbutton', {name: 'End (%)'})).toHaveValue(
    '80',
  )
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(sidebar.getByRole('spinbutton', {name: 'End (%)'})).toHaveValue(
    '100',
  )
  await page.evaluate(() => window.takeoverHost.api.history.redo())
  await expect(sidebar.getByRole('spinbutton', {name: 'End (%)'})).toHaveValue(
    '80',
  )
  await expand.click()
  await expect(page.locator('.cs-path-key')).toHaveCount(0)
  await page
    .locator('.cs-strip-row-span')
    .filter({hasText: 'Transform clip'})
    .click()
  await expect(selection).toHaveCount(1)
  await expect(sidebar.locator('[name=repeat]')).toHaveValue('1')
  await expect(panel).toHaveJSProperty('scrollTop', 0)
  await page.setViewportSize({width: 390, height: 780})
  await expect
    .poll(() => panel.evaluate((el) => el.scrollWidth <= el.clientWidth))
    .toBe(true)
})

test('draw, close, subdivide and time a custom path in the viewport', async ({
  page,
}) => {
  await openHost(page)
  await page.locator('[data-tool-menu=add]').click()
  await page.getByRole('menuitem', {name: 'Add path', exact: true}).click()
  const create = page.getByRole('button', {name: 'New path', exact: true})
  await expect(create).toHaveCSS('user-select', 'none')
  await create.click()
  const inspector = page.getByTestId('DetailPanel-Object')
  await expect(
    inspector.getByRole('status').filter({hasText: 'Click in the viewport'}),
  ).toBeVisible()
  const canvas = page.locator('.cs-editor canvas').first()
  const box = (await canvas.boundingBox())!
  for (const [x, y] of [
    [0.4, 0.46],
    [0.5, 0.55],
    [0.6, 0.45],
  ] as const) {
    await canvas.click({position: {x: x * box.width, y: y * box.height}})
  }
  await page.keyboard.press('Enter')
  await expectUnselectableLabel(
    page,
    inspector.getByText('Control point', {exact: true}),
  )
  await expectUnselectableLabel(
    page,
    inspector.getByText('Position', {exact: true}),
  )
  await expect(
    inspector.getByRole('spinbutton', {name: 'X', exact: true}),
  ).toHaveCSS('user-select', 'text')
  const closed = inspector.getByRole('checkbox', {name: 'Closed', exact: true})
  await expect(closed).toBeEnabled()
  await closed.click()
  await expect(closed).toBeChecked()
  const visibleArrows = () =>
    page.evaluate(() => {
      const paths = (
        window as typeof window & {
          __cameraPathLines: Record<string, {pathRoot: Group}>
        }
      ).__cameraPathLines
      const arrows = Object.values(paths)[0]?.pathRoot.children.find(
        (node): node is LineSegments => node.type === 'LineSegments',
      )
      return arrows?.visible ? arrows.geometry.drawRange.count / 4 : 0
    })
  await expect.poll(visibleArrows).toBeGreaterThan(0)
  const handles = inspector.getByRole('combobox', {name: 'Handle type'})
  await handles.selectOption('free')
  await expect(handles).toHaveValue('free')
  const tilt = inspector.getByRole('spinbutton', {name: 'Tilt (°)'})
  await tilt.fill('30')
  await tilt.press('Enter')
  await expect(tilt).toHaveValue('30')
  await inspector.getByRole('button', {name: 'Subdivide segment'}).click()
  await expect(handles).toHaveValue('aligned')
  const timing = inspector.getByRole('spinbutton', {
    name: 'Progress',
    exact: true,
  })
  await timing.fill('0.95')
  await timing.press('Enter')
  await expect(timing).toHaveValue('0.95')
  await page.getByRole('button', {name: 'Pin to playhead'}).click()
  await expect(inspector.getByText(/Pinned:.*0\.00s/)).toBeInViewport()
  const points = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const paths = (await api.scene.getSnapshot()).objects.filter(
      (o) => o.kind === 'path',
    )
    if (paths.length !== 1) throw new Error('Expected exactly one custom path')
    const pathId = paths[0]!.id
    const read = async (u: number) =>
      (await api.paths.sample({pathId, u})).position
    return [await read(0), await read(0.5), await read(1)]
  })
  expect(points[0]).toEqual(points[2])
  expect(points[0]).not.toEqual(points[1])
  await page.getByRole('button', {name: 'Done', exact: true}).click()
  await expect(closed).toBeHidden()
  await expect.poll(visibleArrows).toBe(0)
})

test('independent camera progress, offsets and influence survive path removal', async ({
  page,
}) => {
  await openHost(page)
  const result = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const point = (x: number) => ({x, y: 0, z: 0})
    const {pathId, pointKeys} = await api.paths.create({
      at: point(0),
      points: [point(0), point(5), point(10)],
    })
    await api.paths.setPointTiming({pathId, pointKey: pointKeys[1]!, u: 0.8})
    const make = async () => {
      const {objectId} = await api.cameras.create({
        transform: {position: point(0), rotation: point(0)},
      })
      await api.cameras.bindPath({objectId, pathId})
      return objectId
    }
    const first = await make()
    const second = await make()
    await api.objects.update({objectId: pathId, props: {progress: 0.8}})
    await api.objects.update({
      objectId: second,
      props: {
        pathProgressMode: 'independent',
        pathOffset: 0.1,
        pathInfluence: 0.25,
        pathOrient: true,
        pathRoll: 20,
      },
    })
    await api.keyframes.set({
      objectId: second,
      propPath: ['pathProgress'],
      at: 0,
      value: 0.9,
    })
    await api.objects.delete({objectId: pathId})
    return Promise.all(
      [first, second].map(
        async (objectId) => (await api.objects.get({objectId})).props,
      ),
    )
  })
  expect(result[0]).toMatchObject({pathKey: '', position: {x: 5}})
  expect(result[1]).toMatchObject({pathKey: '', position: {x: 2.5}})
})

test('closed presets expose follow settings and zero influence preserves manual edits', async ({
  page,
}) => {
  await openHost(page)
  const {objectId, ends} = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const {pathId} = await api.paths.createPreset({preset: 'circle'})
    const {objectId} = await api.cameras.create({fromCurrentView: true})
    await api.cameras.bindPath({objectId, pathId})
    await api.selection.selectObject({objectId})
    const ends = await Promise.all(
      [0, 1].map((u) => api.paths.sample({pathId, u})),
    )
    return {objectId, ends}
  })
  expect(ends[0]).toEqual(ends[1])
  const inspector = page.getByTestId('DetailPanel-Object')
  await expect(
    inspector.getByText('Path influence', {exact: true}),
  ).toBeVisible()
  const progress = inspector.getByText('Path progress', {exact: true})
  await expect(progress).toHaveCount(0)
  await page.evaluate(async (objectId) => {
    const {api} = window.takeoverHost
    await api.objects.update({
      objectId,
      props: {
        pathProgressMode: 'independent',
        pathOrient: true,
        pathInfluence: 0,
      },
    })
  }, objectId)
  await expect(progress).toBeVisible()
  await expect(
    inspector.getByText('Follow path tilt', {exact: true}),
  ).toBeVisible()
  const position = {x: 12, y: 3, z: 4}
  await page.evaluate(
    async ({objectId, position}) => {
      const {api} = window.takeoverHost
      await api.objects.update({objectId, props: {position}})
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      )
      await api.cameras.unbindPath({objectId})
    },
    {objectId, position},
  )
  await expect(progress).toHaveCount(0)
  const camera = await page.evaluate(
    (objectId) => window.takeoverHost.api.objects.get({objectId}),
    objectId,
  )
  expect(camera.props?.position).toEqual(position)
})

test('a blank path can be populated, saved and sampled after reopening', async ({
  page,
  context,
}) => {
  await openHost(page)
  const pathId = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const {pathId, pointKeys} = await api.paths.create({at: {x: 1, y: 2, z: 3}})
    if (pointKeys.length)
      throw new Error('Blank paths should start without control points')
    for (const x of [0, 5, 10])
      await api.paths.addPoint({pathId, position: {x, y: 0, z: 0}})
    await window.takeoverHost.flushState()
    return pathId
  })
  const snapshot = await readCommitted(page)
  const renderer = await context.newPage()
  await openHost(renderer, true)
  await renderer.evaluate(
    (content) => window.takeoverHost.applySceneState(content),
    snapshot.content,
  )
  await expect
    .poll(() =>
      renderer.evaluate(async (pathId) => {
        const {api} = window.takeoverHost
        const path = (await api.scene.getSnapshot()).objects.find(
          (entry) => entry.id === pathId,
        )
        if (!path?.mounted) return null
        return (await api.paths.sample({pathId, u: 0.5})).position
      }, pathId),
    )
    .toEqual({x: 6, y: 2, z: 3})
  await renderer.close()
})

async function waitForPathMount(page: Page, pathId: string) {
  // waitForFunction in Playwright 1.36 treats an unresolved Promise as truthy.
  await expect
    .poll(() =>
      page.evaluate(
        async (id) =>
          (await window.takeoverHost.api.scene.getSnapshot()).objects.some(
            (object) => object.id === id && object.mounted,
          ),
        pathId,
      ),
    )
    .toBe(true)
}

test('path origin and progress stay eight CSS pixels across zoom and path scaling', async ({
  page,
}) => {
  await openHost(page)
  const {pathId} = await page.evaluate(() =>
    window.takeoverHost.api.paths.create({
      at: {x: 0, y: 0, z: 0},
      points: [
        {x: 1, y: 0, z: 0},
        {x: 2, y: 1, z: 0},
      ],
    }),
  )
  await waitForPathMount(page, pathId)
  await page.evaluate(async (pathId) => {
    const {api} = window.takeoverHost
    await api.objects.update({
      objectId: pathId,
      props: {scale: {x: 2, y: 0.5, z: 1.5}},
    })
    await api.selection.selectObject({objectId: pathId})
  }, pathId)
  const measure = () =>
    page.evaluate((pathId) => {
      type PathRoot = Group & {
        __r3f: {root: {getState(): RootState}}
      }
      const paths = (
        window as typeof window & {
          __cameraPathLines?: Record<string, {pathRoot: PathRoot}>
        }
      ).__cameraPathLines
      const root = paths?.[pathId.slice('path:'.length)]?.pathRoot
      if (!root) return null
      const {camera, size} = root.__r3f.root.getState()
      const markers = root.children.filter(
        (child): child is Mesh => child.visible && child.type === 'Mesh',
      )
      const sizes = markers.map((marker) => {
        const attr = marker.geometry.getAttribute('position')
        const points = Array.from({length: attr.count}, (_, i) =>
          marker.position
            .clone()
            .fromBufferAttribute(attr, i)
            .applyMatrix4(marker.matrixWorld)
            .project(camera),
        )
        const extent = (axis: 'x' | 'y') => {
          const values = points.map((p) => p[axis])
          return Math.max(...values) - Math.min(...values)
        }
        return [
          (extent('x') * size.width) / 2,
          (extent('y') * size.height) / 2,
        ].map((v) => Math.round(v * 10) / 10)
      })
      return {sizes, distance: camera.position.distanceTo(root.position)}
    }, pathId)
  const expected = [
    [8, 8],
    [8, 8],
  ]
  await expect.poll(async () => (await measure())?.sizes).toEqual(expected)
  const initial = (await measure())!.distance
  await page.evaluate(() => window.takeoverHost.api.view.dolly({delta: -20}))
  await expect
    .poll(async () => (await measure())!.distance)
    .toBeGreaterThan(initial + 10)
  await expect.poll(async () => (await measure())?.sizes).toEqual(expected)
  await page.evaluate(
    (delta) => window.takeoverHost.api.view.dolly({delta}),
    20 + initial / 3,
  )
  await expect
    .poll(async () => (await measure())!.distance)
    .toBeLessThan(initial * 0.9)
  await expect.poll(async () => (await measure())?.sizes).toEqual(expected)
})

async function drawStraightPath(page: Page) {
  await openHost(page)
  await page.locator('[data-tool-menu=add]').click()
  await page.getByRole('menuitem', {name: 'Add path', exact: true}).click()
  await page.getByRole('button', {name: 'New path', exact: true}).click()
  await expect(
    page.getByRole('status').filter({hasText: 'Click in the viewport'}),
  ).toBeVisible()
  const canvas = page.locator('.cs-editor canvas').first()
  const box = (await canvas.boundingBox())!
  const y = Math.round(box.y + box.height * 0.56)
  const xs = [0.38, 0.5, 0.62].map((f) => Math.round(box.x + box.width * f))
  for (const x of xs) await page.mouse.click(x, y)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('combobox', {name: 'Handle type'})).toBeVisible()
  const pathId = await page.evaluate(
    async () =>
      (await window.takeoverHost.api.scene.getSnapshot()).objects.find(
        (o) => o.kind === 'path',
      )!.id,
  )
  const start = () =>
    page.evaluate(
      async (id) =>
        (await window.takeoverHost.api.paths.sample({pathId: id, u: 0}))
          .position,
      pathId,
    )
  return {first: xs[0]!, middle: xs[1]!, last: xs[2]!, y, start}
}

test('object picking passes through a camera and starts a box on a surface', async ({
  page,
}) => {
  await openHost(page)
  const {box, shot} = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const box = await api.primitives.create({
      kind: 'box',
      position: {x: 0, y: 0.7, z: 0},
    })
    // Put the camera origin directly on the director's center ray, in front of the box.
    const shot = await api.cameras.create({
      transform: {
        position: {x: 0, y: 0.9 + (2 * 0.8) / 4.5, z: 2},
        rotation: {x: 0, y: 0, z: 0},
      },
    })
    await api.selection.clear()
    return {box: box.objectId, shot: shot.objectId}
  })
  const selection = () =>
    page.evaluate(
      async () => (await window.takeoverHost.api.selection.get()).objectIds,
    )
  const {x, y} = await center(page.locator('.cs-editor canvas'))
  await page.mouse.click(x, y)
  await expect.poll(selection).toEqual([box])
  await page.evaluate(() => window.takeoverHost.api.selection.clear())
  await page.mouse.move(x + 20, y - 6)
  await page.mouse.down()
  await page.mouse.move(x + 35, y - 22, {steps: 3})
  await expect(page.locator('.cs-box-select')).toBeVisible()
  await page.mouse.up()
  await expect.poll(selection).toContain(box)
  await page.evaluate(
    (objectId) => window.takeoverHost.api.objects.delete({objectId}),
    box,
  )
  await page.mouse.click(x, y)
  await expect.poll(selection).toEqual([shot])
  // The unpainted interior of the shot frame must not catch clicks.
  await page.mouse.click(x + 38, y)
  await expect.poll(selection).toEqual([])
})

test('path picking follows the visible stroke for clicks and box selection', async ({
  page,
}) => {
  const {first, middle, y} = await drawStraightPath(page)
  await page.keyboard.press('Tab')
  const selection = () =>
    page.evaluate(
      async () => (await window.takeoverHost.api.selection.get()).objectIds,
    )
  const selected = await selection()
  expect(selected[0]).toMatch(/^path:/)
  const x = Math.round((first + middle) / 2)
  await page.mouse.click(x, y + 14)
  await expect.poll(selection).toEqual([])
  await page.mouse.click(x, y + 4)
  await expect.poll(selection).toEqual(selected)
  await page.evaluate(() => window.takeoverHost.api.selection.clear())
  const drag = async (cx: number, cy: number) => {
    await page.mouse.move(cx - 12, cy - 8)
    await page.mouse.down()
    await page.mouse.move(cx + 12, cy + 8, {steps: 3})
    await expect(page.locator('.cs-box-select')).toBeVisible()
    await page.mouse.up()
  }
  await drag(first + 20, y - 36)
  await expect.poll(selection).toEqual([])
  await drag(middle + 50, y)
  await expect.poll(selection).toEqual(selected)
})

test.describe('path stroke on a high density display', () => {
  test.use({deviceScaleFactor: 2})

  test('path width follows edit, selected and normal states', async ({
    page,
  }) => {
    await openHost(page)
    const {pathId} = await page.evaluate(() =>
      window.takeoverHost.api.paths.createPreset({
        preset: 'line',
        at: {x: 0, y: 1.5, z: 0},
      }),
    )
    await waitForPathMount(page, pathId)
    await page.evaluate(
      (pathId) => window.takeoverHost.api.paths.session.startEditing({pathId}),
      pathId,
    )
    const canvas = page.locator('.cs-editor canvas').first()
    const measure = () =>
      canvas.evaluate((element: HTMLCanvasElement, pathId) => {
        type PathLine = Line & {
          __r3f: {root: {getState(): RootState}}
        }
        const paths = (
          window as typeof window & {
            __cameraPathLines: Record<string, {line: PathLine}>
          }
        ).__cameraPathLines
        const line = paths[pathId.slice('path:'.length)]!.line
        const {camera} = line.__r3f.root.getState()
        const point = line.position
          .clone()
          .fromBufferAttribute(
            line.geometry.getAttribute('position'),
            Math.floor(line.geometry.drawRange.count * 0.37),
          )
          .applyMatrix4(line.matrixWorld)
          .project(camera)
        const rect = element.getBoundingClientRect()
        const ratio = element.width / rect.width
        const column = document.createElement('canvas')
        column.width = 1
        column.height = 12
        const ctx = column.getContext('2d')!
        ctx.drawImage(
          element,
          -Math.round(((1 + point.x) * element.width) / 2),
          6 - Math.round(((1 - point.y) * element.height) / 2),
        )
        const {data} = ctx.getImageData(0, 0, 1, 12)
        // 灰色网格的红蓝通道相等，差值可计入抗锯齿边缘的部分覆盖。
        let peak = 0
        let blue = false
        let total = 0
        for (let i = 0; i < data.length; i += 4) {
          const contrast = data[i + 2]! - data[i]!
          total += contrast
          if (Math.abs(contrast) <= Math.abs(peak)) continue
          peak = contrast
          blue = data[i + 2]! > data[i + 1]! && data[i + 1]! > data[i]!
        }
        return {width: Math.round(total / peak) / ratio, blue}
      }, pathId)
    await expect.poll(measure).toEqual({width: 2, blue: false})
    await page.keyboard.press('Tab')
    await expect.poll(measure).toEqual({width: 2, blue: false})
    await page.evaluate(() => window.takeoverHost.api.selection.clear())
    await expect.poll(measure).toEqual({width: 1.5, blue: true})
  })
})

test('path tools allow direct drag, undo, shared gizmos and modal G/R/S', async ({
  page,
}) => {
  const {first, y, start} = await drawStraightPath(page)
  const hasGizmo = () =>
    page.evaluate(() => {
      type Node = Object3D
      const paths = (
        window as typeof window & {
          __cameraPathLines: Record<string, {pathRoot: Node}>
        }
      ).__cameraPathLines
      const root = Object.values(paths)[0]!.pathRoot
      let scene = root
      while (scene.parent) scene = scene.parent
      let attached = false
      scene.traverse((node) => {
        const controls = node as Node & {
          object?: Node
          mode?: string
          controls?: {object?: Node; mode?: string}
        }
        // The active path point now uses a world-space pivot proxy.
        const tool = controls.controls ?? controls
        if (tool.object?.parent && tool.mode) attached = true
      })
      return attached
    })
  const before = await start()
  await page.mouse.click(first, y)
  expect(await start()).toEqual(before)
  await page.mouse.down()
  await page.mouse.move(first + 29, y - 18, {steps: 3})
  await expect.poll(start).not.toEqual(before)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect.poll(start).toEqual(before)
  await page.mouse.move(first, y)
  await page.mouse.down()
  await page.mouse.move(first + 35, y - 33, {steps: 6})
  await page.mouse.up()
  await expect.poll(start).not.toEqual(before)
  expect(await hasGizmo()).toBe(false)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(start).toEqual(before)
  await page.getByRole('button', {name: 'Move', exact: true}).click()
  await expect.poll(hasGizmo).toBe(true)
  await page.mouse.move(first + 66, y)
  await page.mouse.down()
  await page.mouse.move(first + 100, y, {steps: 5})
  await page.mouse.up()
  await expect.poll(start).not.toEqual(before)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(start).toEqual(before)
  await page.getByRole('button', {name: 'Add point', exact: true}).click()
  await expect.poll(hasGizmo).toBe(true)
  await page.mouse.click(first, y, {button: 'right'})
  await page.getByRole('menuitem', {name: 'Move (G)'}).click()
  await page.mouse.move(first - 40, y - 40, {steps: 3})
  await expect.poll(start).not.toEqual(before)
  await page.keyboard.press('Escape')
  await expect.poll(start).toEqual(before)
  await expect.poll(hasGizmo).toBe(true)
  await page.mouse.click(first, y, {button: 'right'})
  await page.getByRole('menuitem', {name: 'Subdivide segment'}).click()
  await expect.poll(hasGizmo).toBe(true)
  await page.mouse.click(first, y)
  await expect(
    page.getByRole('spinbutton', {name: 'Progress', exact: true}),
  ).toHaveCount(0)
  for (const name of ['Rotate', 'Scale', 'Select']) {
    await page.getByRole('button', {name, exact: true}).click()
    await expect.poll(hasGizmo).toBe(name !== 'Select')
  }
  const savedPath = () =>
    page.evaluate(() =>
      JSON.stringify(window.takeoverHost.getCommittedSceneState()),
    )
  const snapshot = await savedPath()
  for (const [key, amount] of [
    ['r', '45'],
    ['s', '1.25'],
  ] as const) {
    await page.mouse.move(first, y)
    await page.keyboard.press(key)
    if (key === 'r') await page.keyboard.press('z')
    await page.keyboard.type(amount)
    await page.keyboard.press('Enter')
    await expect.poll(savedPath).not.toEqual(snapshot)
    await page.evaluate(() => window.takeoverHost.api.history.undo())
    await expect.poll(savedPath).toEqual(snapshot)
  }
  await page.mouse.move(first, y)
  await page.keyboard.press('g')
  await page.mouse.move(first + 48, y - 28, {steps: 3})
  await expect.poll(start).not.toEqual(before)
  await page.mouse.click(first + 48, y - 28, {button: 'right'})
  await expect.poll(start).toEqual(before)
  await expect(page.getByRole('menu')).toHaveCount(0)
  await page.mouse.move(first, y)
  await page.keyboard.press('g')
  await page.keyboard.press('x')
  await page.mouse.move(first + 60, y + 30, {steps: 3})
  await page.keyboard.press('Enter')
  await expect.poll(start).not.toEqual(before)
  const moved = await start()
  expect(moved.y).toBeCloseTo(before.y, 5)
  expect(moved.z).toBeCloseTo(before.z, 5)
})

test('path context menu targets the clicked point or segment', async ({
  page,
}) => {
  const {first, middle, last, y} = await drawStraightPath(page)
  const item = (name: RegExp) => page.getByRole('menuitem', {name})
  const free = page.getByRole('menuitemradio', {
    name: 'Handle type · Free',
    exact: true,
  })
  const closed = page.getByRole('menuitemcheckbox', {
    name: 'Closed',
    exact: true,
  })
  const expectRightCheck = async (row: Locator) => {
    await expect(row).toBeChecked()
    const check = row.getByText('✓', {exact: true})
    await expect(check).toBeVisible()
    const bounds = (await row.boundingBox())!
    const mark = (await check.boundingBox())!
    expect(mark.x).toBeGreaterThan(bounds.x + bounds.width / 2)
    expect(bounds.x + bounds.width - mark.x - mark.width).toBeLessThanOrEqual(
      12,
    )
  }
  const rightClick = (x: number) => page.mouse.click(x, y, {button: 'right'})
  await rightClick(middle)
  await expect(
    page.locator('.cs-path-inspector').getByText('P2', {exact: true}),
  ).toBeVisible()
  await expect(item(/Delete path/)).toHaveCount(0)
  await expect(free).not.toBeChecked()
  await free.click()
  await expect(page.getByRole('combobox', {name: 'Handle type'})).toHaveValue(
    'free',
  )
  await expect(
    page.getByRole('spinbutton', {name: 'Progress', exact: true}),
  ).toBeVisible()
  await rightClick(middle)
  await expectRightCheck(free)
  await expect(page.getByRole('menuitemradio', {checked: true})).toHaveCount(1)
  await item(/Pin to playhead/).click()
  await expect(page.getByText(/Pinned:.*0\.00s/)).toBeVisible()
  await rightClick(last)
  await expect(item(/Delete selected point/)).toBeVisible()
  await expect(item(/Subdivide segment/)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await rightClick((first + middle) / 2)
  await expect(closed).not.toBeChecked()
  await item(/Subdivide segment/).click()
  const progress = page.getByRole('spinbutton', {name: 'Progress', exact: true})
  await expect(progress).toBeVisible()
  expect(Number(await progress.inputValue())).toBeLessThan(0.5)
  await rightClick(middle)
  await item(/Delete selected point/).click()
  await expect(page.getByRole('combobox', {name: 'Handle type'})).toHaveCount(0)
  await rightClick((first + middle) / 2 + 36)
  await closed.click()
  await expect(
    page.getByRole('checkbox', {name: 'Closed', exact: true}),
  ).toBeChecked()
  await rightClick((first + middle) / 2 + 36)
  await expectRightCheck(closed)
})

test('path inspector follows point selection, collapses and restores object properties', async ({
  page,
}) => {
  const {first, middle, y, start} = await drawStraightPath(page)
  const panel = page.getByTestId('DetailPanel-Object')
  const editor = panel.locator('.cs-path-inspector')
  await expect(editor).toHaveCount(1)
  await expect(page.locator('.cs-editor .cs-path-inspector')).toHaveCount(0)
  await page.mouse.click(first, y)
  await expect(editor.getByText('P1', {exact: true})).toBeVisible()
  const x = editor.getByRole('spinbutton', {name: 'X', exact: true})
  const before = await start()
  await x.fill('2')
  await x.press('Escape')
  expect(await start()).toEqual(before)
  await x.fill('1.5')
  await x.press('Enter')
  await expect
    .poll(async () => (await start()).x)
    .toBeCloseTo(before.x + 1.5, 3)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(start).toEqual(before)
  await page.mouse.click(middle, y)
  await expect(editor.getByText('P2', {exact: true})).toBeVisible()
  await panel.getByRole('button', {name: 'Collapse properties'}).click()
  await expect(editor).toBeHidden()
  await panel.getByRole('button', {name: 'Expand properties'}).click()
  await expect(
    editor.getByRole('spinbutton', {name: 'Progress', exact: true}),
  ).toBeVisible()
  await page.setViewportSize({width: 820, height: 610})
  await expect
    .poll(() => editor.evaluate((node) => node.scrollWidth <= node.clientWidth))
    .toBe(true)
  await expect(
    editor.getByRole('button', {name: 'Pin to playhead'}),
  ).toBeInViewport()
  await editor.getByRole('button', {name: 'Done', exact: true}).click()
  await expect(editor).toHaveCount(0)
  await expect(panel.getByText('Travel Progress', {exact: true})).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(editor.getByRole('button', {name: 'Draw points'})).toBeVisible()
  await expect(
    editor.getByRole('spinbutton', {name: 'X', exact: true}),
  ).toHaveCount(0)
})

test('camera controls and shot frame stay clear of narrow panels', async ({
  page,
}) => {
  await page.setViewportSize({width: 390, height: 800})
  await openHost(page)
  await page.evaluate(() =>
    window.takeoverHost.api.cameras.create({
      transform: {position: {x: 0, y: 0, z: 5}, rotation: {x: 0, y: 0, z: 0}},
    }),
  )
  await page.keyboard.press('Numpad0')
  const frame = page.locator('.cs-camera-frame')
  await expect(frame).toBeVisible()
  const dock = (await page
    .locator('.cs-stacked-panels .cs-side-panels')
    .boundingBox())!
  const controls = (await page.locator('.cs-camera-controls').boundingBox())!
  expect(controls.y).toBeGreaterThan(dock.y + dock.height)
  expect((await frame.boundingBox())!.y).toBeGreaterThan(
    controls.y + controls.height,
  )
  await page.getByRole('button', {name: 'Lock Camera to View'}).click()
  await expect(frame).toHaveAttribute('data-locked', 'true')
})

test('live pose gestures undo individually and keying stays explicit', async ({
  page,
}) => {
  await openHost(page)
  const {objectId} = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const model = (await api.assets.list({kind: 'model'})).find(
      (entry) => entry.name === 'Male',
    )
    if (!model) throw new Error('Missing catalog character')
    return api.models.create({
      assetId: model.id,
      position: {x: 0, y: 0, z: 0},
    })
  })
  await outlineRow(page, 'Male').click()
  const pose = () =>
    page.evaluate(async (objectId) => {
      const {props} = await window.takeoverHost.api.objects.get({objectId})
      return props?.pose ?? ''
    }, objectId)
  const keys = () =>
    page.evaluate(
      (objectId) =>
        window.takeoverHost.api.keyframes.list({objectId, propPath: ['pose']}),
      objectId,
    )
  const before = await pose()
  await page.getByRole('button', {name: 'Forward kinematics (FK)'}).click()
  const exit = page.getByRole('button', {name: 'Exit pose mode'})
  await expect(exit).toBeVisible()
  await page.waitForFunction(() => !!(window as any).__poseDebug?.ctl)
  // Select the joint independent of projection, then exercise real keyboard
  // grabs through the viewport's interaction manager.
  await page.evaluate(() => (window as any).__poseDebug.ctl.select('head'))
  const rotate = async (end: 'Enter' | 'Escape') => {
    for (const key of ['r', 'x', '2', '0', end]) await page.keyboard.press(key)
  }
  await rotate('Enter')
  await expect.poll(pose).not.toEqual(before)
  const first = await pose()
  await rotate('Escape')
  expect(await pose()).toEqual(first)
  await expect(exit).toBeVisible()
  await rotate('Enter')
  await expect.poll(pose).not.toEqual(first)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(pose).toEqual(first)
  await exit.click()
  await expect(exit).toHaveCount(0)
  expect(await pose()).toEqual(first)
  expect(await keys()).toHaveLength(0)
  await page.getByRole('button', {name: 'Forward kinematics (FK)'}).click()
  const key = page
    .locator('.cs-toolbar-pose-modes')
    .getByRole('button', {name: 'Insert keyframe', exact: true})
  await expect(key).toBeVisible()
  await key.click()
  await expect.poll(keys).toHaveLength(1)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(keys).toHaveLength(0)
  expect(await pose()).toEqual(first)
})
