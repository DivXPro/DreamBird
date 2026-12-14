import {expect, test, type Page} from '@playwright/test'

const fixture = '/src/testFixtures/takeover.html'
const box = 'Parametric box'
async function open(page: Page, enabled = true) {
  await page.goto(fixture + (enabled ? '?modeling' : ''))
  await page.waitForFunction(() => Boolean(window.takeoverHost))
  await page.evaluate(() => window.takeoverHost.api.ready)
  await expect(page.locator('.cs-first-screen')).toHaveCount(0)
}
function add(page: Page) {
  return page.getByRole('button', {name: 'Add parametric box', exact: true})
}
function select(page: Page) {
  return page
    .locator('[data-header]')
    .filter({has: page.getByText(box, {exact: true})})
    .click()
}
function width(page: Page) {
  return page.locator('input[name=width]')
}
function saved(page: Page) {
  return page.evaluate(() =>
    JSON.stringify(window.takeoverHost.getCommittedSceneState()),
  )
}

test('native box edits, history, serialization, reload and read-only rendering', async ({
  page,
}) => {
  let loads = 0
  page.on('request', (request) => {
    if (request.url().endsWith('/kernel.wasm')) loads++
  })
  await open(page)
  expect(loads).toBe(0)
  await add(page).click()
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
        propPath: ['modelingParams', 'width'],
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
  await width(page).fill('4')
  await expect.poll(async () => (await frame()) !== original).toBe(true)
  expect(await saved(page)).toEqual(initial)
  await width(page).press('Escape')
  await expect.poll(async () => (await frame()) === original).toBe(true)
  await expect(width(page)).toHaveValue('1 m')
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
  await expect(add(page)).toHaveCount(0)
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
  const failure = page.waitForEvent('dialog')
  await add(page).click({noWaitAfter: true})
  await (await failure).dismiss()
  expect(await saved(page)).toBe(before)
  await page.unroute('**/kernel.wasm')
  await add(page).click()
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
  await add(page).click()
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
