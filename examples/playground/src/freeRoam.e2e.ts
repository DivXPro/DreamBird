import {expect, test} from '@playwright/test'

test('free roam moves the director view, isolates shortcuts and restores editing', async ({
  page,
}) => {
  await page.setViewportSize({width: 1280, height: 800})
  await page.goto('/src/testFixtures/takeover.html?modeling')
  await page.waitForFunction(() => Boolean(window.takeoverHost))
  await page.evaluate(() => window.takeoverHost.api.ready)

  const canvas = page.locator('.cs-editor canvas').first()
  const settingsPanel = page.locator('.cs-viewport-panel')
  const roamToggle = page.locator('.cs-free-roam-toggle')
  const hud = page.locator('.cs-free-roam-hud')
  await expect(canvas).toBeVisible()
  await expect(page.locator('.cs-first-screen')).toHaveCount(0)
  await expect(roamToggle).toHaveAttribute(
    'aria-label',
    'Free roam director view',
  )

  await page.keyboard.press('n')
  await expect(settingsPanel).toBeVisible()
  await page.keyboard.press('n')
  await expect(settingsPanel).toHaveCount(0)

  await roamToggle.click()
  await expect(hud).toBeVisible()
  await expect(roamToggle).toHaveAttribute('aria-pressed', 'true')

  await page.keyboard.press('n')
  await expect(settingsPanel).toHaveCount(0)

  const beforeMove = await canvas.evaluate((element) =>
    (element as HTMLCanvasElement).toDataURL(),
  )
  await page.keyboard.down('w')
  await page.waitForTimeout(350)
  await page.keyboard.up('w')
  await expect
    .poll(() =>
      canvas.evaluate((element) => (element as HTMLCanvasElement).toDataURL()),
    )
    .not.toBe(beforeMove)

  const speed = hud.locator('output')
  await expect(speed).toHaveText('Speed 3.0 u/s')
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('viewport canvas has no bounds')
  await page.mouse.move(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  )
  await page.mouse.wheel(0, -120)
  await expect(speed).not.toHaveText('Speed 3.0 u/s')

  const beforeLook = await canvas.evaluate((element) =>
    (element as HTMLCanvasElement).toDataURL(),
  )
  await page.mouse.move(
    bounds.x + bounds.width / 2 + 70,
    bounds.y + bounds.height / 2 - 30,
    {steps: 4},
  )
  await expect
    .poll(() =>
      canvas.evaluate((element) => (element as HTMLCanvasElement).toDataURL()),
    )
    .not.toBe(beforeLook)

  const cursorBeforeBoxSelect = await canvas.evaluate(
    (element) => (element as HTMLCanvasElement).style.cursor,
  )
  await page.keyboard.press('b')
  await page.waitForTimeout(100)
  expect(
    await canvas.evaluate(
      (element) => (element as HTMLCanvasElement).style.cursor,
    ),
  ).toBe(cursorBeforeBoxSelect)

  const beforeExit = await canvas.evaluate((element) =>
    (element as HTMLCanvasElement).toDataURL(),
  )
  await page.keyboard.press('Escape')
  await expect(hud).toBeHidden()
  await expect(roamToggle).toHaveAttribute('aria-pressed', 'false')
  await expect(roamToggle).toHaveAttribute(
    'aria-label',
    'Free roam director view',
  )
  await expect
    .poll(() =>
      canvas.evaluate((element) => (element as HTMLCanvasElement).toDataURL()),
    )
    .toBe(beforeExit)

  const beforeOrbit = await canvas.evaluate((element) =>
    (element as HTMLCanvasElement).toDataURL(),
  )
  const centerX = bounds.x + bounds.width / 2
  const centerY = bounds.y + bounds.height / 2
  await page.mouse.move(centerX, centerY)
  await page.mouse.down({button: 'middle'})
  await page.mouse.move(centerX + 80, centerY + 20, {steps: 4})
  await page.mouse.up({button: 'middle'})
  await expect
    .poll(() =>
      canvas.evaluate((element) => (element as HTMLCanvasElement).toDataURL()),
    )
    .not.toBe(beforeOrbit)

  await page.keyboard.press('b')
  await expect
    .poll(() =>
      canvas.evaluate((element) => (element as HTMLCanvasElement).style.cursor),
    )
    .toBe('crosshair')
  await page.keyboard.press('Escape')

  await page.keyboard.press('n')
  await expect(settingsPanel).toBeVisible()

  await roamToggle.click()
  await expect(hud).toBeVisible()
  await hud.locator('.cs-free-roam-exit').click()
  await expect(hud).toBeHidden()
  await expect(roamToggle).toHaveAttribute('aria-pressed', 'false')
})
