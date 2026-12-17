import {expect, test} from '@playwright/test'

// Same director camera, scene and paused frame for all comparisons. A tight
// crop keeps overlay defects from disappearing into the full-page tolerance.
const box = {x: 540, y: 340, width: 360, height: 320}
const ui = {threshold: 0.15, maxDiffPixelRatio: 0.002}

test.use({viewport: {width: 1440, height: 900}, deviceScaleFactor: 1})

test('T5 viewport, face overlay and responsive workbench in dark and light themes', async ({
  page,
}) => {
  await page.goto('/src/testFixtures/takeover.html?modeling')
  await page.waitForFunction(() => Boolean(window.takeoverHost))
  await page.evaluate(() => window.takeoverHost.api.ready)
  await expect(page.locator('.cs-first-screen')).toHaveCount(0, {
    timeout: 60_000,
  })
  await page.locator('[data-tool-menu=add]').click()
  await page.locator('[data-command="add.box"]').click()
  await expect(page.locator('input[name=width]')).toHaveValue('1 m')
  await page.mouse.move(0, 0)
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  await expect(page).toHaveScreenshot('viewport-box.png', {
    clip: box,
    threshold: 0.1,
    maxDiffPixels: 80,
  })

  await page.locator('[data-solid-tools] [aria-keyshortcuts="Tab"]').click()
  await expect(
    page.locator('[data-solid-tools] [aria-keyshortcuts="3"]'),
  ).toHaveAttribute('aria-pressed', 'true')
  await page.mouse.click(720, 500)
  await page.mouse.move(0, 0)
  await expect(page.locator('.cs-selection-count')).toHaveText('1')
  await expect(page).toHaveScreenshot('overlay-front-face.png', {
    clip: box,
    threshold: 0.1,
    maxDiffPixels: 80,
  })
  await expect(page).toHaveScreenshot('workbench-dark.png', ui)

  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'light'
  })
  await expect(page.locator('html')).toHaveAttribute(
    'data-studio-color-mode',
    'light',
  )
  await page.setViewportSize({width: 900, height: 640})
  await expect(page.locator('canvas[data-engine]')).toHaveCSS('width', '900px')
  await expect(page).toHaveScreenshot('workbench-light-narrow.png', ui)
})
