import {test, expect} from '@playwright/test'

/**
 * Real-browser verification that a persistence (IndexedDB) failure degrades to
 * in-memory editing instead of white-screening. fake-indexeddb does not
 * simulate open failure, so this path can only be covered in a real browser.
 */
test('degrades to in-memory editing when IndexedDB is unavailable', async ({
  page,
}) => {
  // Simulate IndexedDB being unavailable (private mode / quota-exceeded)
  // before the app loads.
  await page.addInitScript(() => {
    const idb = window.indexedDB
    if (idb) {
      idb.open = () => {
        throw new Error('IndexedDB disabled')
      }
    }
  })

  await page.goto('./idb-failure/')

  // the scene mounted (its boxes render) — no white screen
  await expect(page.locator('text=Top Left').first()).toBeVisible()

  await expect(page.locator('[data-testid="persistence-banner"]')).toBeVisible()
})
