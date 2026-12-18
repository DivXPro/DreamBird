import {expect, test, type Page} from '@playwright/test'
import {startBrowserTestHost} from '../devEnv/sharedRenderer'
import type {SharedWorkbench} from '../../../packages/workbench/src/scene/collaboration/sharedUi'

declare const window: Window & {__shared: SharedWorkbench}

async function openDrawing(page: Page, actor: string, url?: string) {
  await page.setViewportSize({width: 1440, height: 900})
  if (url)
    await page.route('**/collaboration', async (route) => {
      const response = await route.fetch({
        url,
        headers: {
          ...route.request().headers(),
          authorization: 'Bearer ' + actor,
        },
      })
      await route.fulfill({response})
    })
  await page.goto('/?collaboration=' + actor)
  await page.waitForFunction(() => window.__shared?.viewport().length >= 4)
  await page.locator('.cs-first-screen').waitFor({state: 'detached'})
}

const readDrawing = (page: Page) =>
  page.evaluate(() => {
    const api = window.__shared
    const state = api.studio.getCommittedSceneState() as unknown as {
      sheetsById: {
        Scene: {
          staticOverrides: {
            byObject: Record<
              string,
              {modelingDocument: string; position: unknown}
            >
          }
        }
      }
    }
    const mesh = state.sheetsById.Scene.staticOverrides.byObject.Mesh
    return {
      revision: api.view().revision,
      document: mesh?.modelingDocument,
      position: mesh?.position,
    }
  })

test('native free drawing in local, solo and two browser sessions persists one face and cancels cleanly', async ({
  browser,
  baseURL,
}) => {
  // Each mode opens and reloads the full workbench. Keep the same budget per mode.
  test.setTimeout(3 * 240000)
  const results = []
  for (const scenario of ['local', 'solo', 'pair']) {
    const host =
      scenario === 'local' ? undefined : await startBrowserTestHost('joint')
    const page = await browser.newPage({baseURL})
    const other =
      scenario === 'pair' ? await browser.newPage({baseURL}) : undefined
    try {
      const url = host?.url
      await openDrawing(page, host ? 'alice' : 'local', url)
      if (other) await openDrawing(other, 'bob', url)
      const initial = await readDrawing(page)
      const canvas = page.locator('[data-point-canvas]')
      const start = async () => {
        await page.locator('[data-tool-menu="add"]').click()
        await page
          .locator(
            '[data-tool-menu-content="add"] [data-command="add.editableMesh"]',
          )
          .click()
        await expect(canvas).toBeVisible()
      }
      await start()
      await page.keyboard.press('Escape')
      await expect(canvas).toHaveCount(0)
      expect(await readDrawing(page)).toEqual(initial)
      await start()
      const area = (await canvas.boundingBox())!
      const x = area.x + area.width * 0.45,
        y = area.y + area.height * 0.6
      await page.mouse.click(x, y)
      await page.mouse.click(x + 100, y)
      await page.mouse.click(x + 100, y + 85)
      await expect(canvas.locator('[data-pending-vertex]')).toHaveCount(3)
      expect(await readDrawing(page)).toEqual(initial)
      await page.keyboard.press('f')
      await expect(canvas).toHaveCount(0)
      const committed = await readDrawing(page)
      expect(committed.revision).toBe(initial.revision + 1)
      const mesh = JSON.parse(committed.document).base.editable
      expect(mesh.faces).toHaveLength(1)
      expect(mesh.edges).toHaveLength(3)
      expect(mesh.vertices).toHaveLength(3)
      if (other) await expect.poll(() => readDrawing(other)).toEqual(committed)
      await page.reload()
      await page.waitForFunction(() => window.__shared?.viewport().length >= 4)
      await expect.poll(() => readDrawing(page)).toEqual(committed)
      results.push(committed)
    } finally {
      await other?.close()
      await page.close()
      await host?.close()
    }
  }
  expect(results[1]).toEqual(results[0])
  expect(results[2]).toEqual(results[0])
})
