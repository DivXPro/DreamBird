import {test, expect} from '@playwright/test'

test.describe('r3f-dynamic-tree', () => {
  test('works', async ({page}) => {
    test.setTimeout(30000)
    await page.goto('./r3f-dynamic-tree/')

    const toolbar = page.locator(
      '[data-testid="theatre-extensionToolbar-global"]',
    )

    const snapshotButton = toolbar.getByRole('button').nth(0)
    const forwardButton = toolbar.getByRole('button', {name: '>'})
    await expect(forwardButton).toBeVisible()
    await snapshotButton.click()

    // Chromium versions rasterize the tiny toolbar icons a few pixels apart.
    const pane = page.getByTestId('theatre-pane-content-snapshot #1')
    await expect(pane).toHaveScreenshot({maxDiffPixels: 10})

    await forwardButton.click()
    await forwardButton.click()
    await forwardButton.click()
    await expect(pane).toHaveScreenshot({maxDiffPixels: 10})
  })
})
