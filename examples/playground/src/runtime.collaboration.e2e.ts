import {expect, test, type Page} from '@playwright/test'
import {startBrowserTestHost} from '../devEnv/sharedRenderer'
import type {SharedWorkbench} from '../../../packages/workbench/src/scene/collaboration/sharedUi'

declare const window: Window & {__shared: SharedWorkbench}

test('runtime recordings survive pause, replay, baking and reopening', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(360000)
  for (const mode of ['local', 'multi']) {
    console.log('runtime mode:', mode)
    const host =
      mode === 'local' ? undefined : await startBrowserTestHost('joint')
    const pages: Page[] = []
    const open = async (actor: string) => {
      const page = await browser.newPage({
        baseURL,
        viewport: {width: 1440, height: 900},
      })
      pages.push(page)
      if (host)
        await page.route('**/collaboration', async (route) => {
          const response = await route.fetch({url: host.url})
          await route.fulfill({response})
        })
      await page.addInitScript(() => {
        const apply = () => {
          if (!document.documentElement) return
          document.documentElement.lang = 'en'
          observer.disconnect()
        }
        const observer = new MutationObserver(apply)
        observer.observe(document, {childList: true})
        apply()
      })
      await page.goto('/?collaboration=' + actor)
      await page.waitForFunction(
        () => window.__shared?.viewport().length >= 4,
        undefined,
        {timeout: 45000},
      )
      await page.locator('.cs-first-screen').waitFor({state: 'detached'})
      return page
    }
    const revision = (page: Page) =>
      page.evaluate(() => window.__shared.view().revision)
    try {
      const page = await open(host ? 'alice' : 'local')
      const peer = host ? await open('bob') : undefined
      const panel = page.getByTestId('runtime-panel')
      const show = async () => {
        await page.getByTestId('shared-structure-toggle').click()
        await page.getByTestId('shared-structure-target').selectOption('box-a')
        await panel.locator('summary').click()
      }
      await show()
      await page.getByTestId('runtime-run').click()
      await expect.poll(() => revision(page)).toBe(1)
      const row = page.getByTestId('runtime-instance')
      for (const [i, name] of ['Pause', 'Replay', 'Bake'].entries()) {
        await row.getByRole('button', {name, exact: true}).click()
        await expect.poll(() => revision(page)).toBe(i + 2)
      }
      await expect(row).toContainText('Baked')
      if (peer) await expect.poll(() => revision(peer)).toBe(4)
      await page.reload()
      await page.waitForFunction(
        () => window.__shared?.view().revision === 4,
        undefined,
        {timeout: 45000},
      )
      await show()
      await expect(row).toContainText('Baked')
    } finally {
      await Promise.all(pages.map((p) => p.close()))
      await host?.close()
    }
  }
})
