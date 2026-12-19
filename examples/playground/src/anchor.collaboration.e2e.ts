import {expect, test, type Page} from '@playwright/test'
import {startBrowserTestHost} from '../devEnv/sharedRenderer'
import type {EditCommand} from '../../../packages/workbench/src/scene/agent/editCommands'
import type {SharedWorkbench} from '../../../packages/workbench/src/scene/collaboration/sharedUi'

declare const window: Window & {__shared: SharedWorkbench}

const target = 'anchor:Animated Child'
const clip = 'seed-animation-c16ee0ef2ad05154'

test('animated anchor parent control preserves the sampled position across collaboration modes', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(360000)
  const results = []
  for (const mode of ['local', 'single', 'multi']) {
    console.log('anchor mode:', mode)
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
    const read = (page: Page) =>
      page.evaluate(() => {
        const state =
          window.__shared.studio.getCommittedSceneState() as unknown as {
            sheetsById: {
              Scene: {staticOverrides: {byObject: Record<string, unknown>}}
            }
          }
        const objects = state.sheetsById.Scene.staticOverrides.byObject
        return {anchor: objects['Animated Child'], actor: objects.Actor}
      })
    try {
      const page = await open(host ? 'alice' : 'local')
      const peer = mode === 'multi' ? await open('bob') : undefined
      const commands: EditCommand[] = [
        {uid: target, operation: 'anchor_create', args: [[2, 3, 4]]},
        {uid: 'actor', operation: 'add_bone_track', args: ['body']},
        {
          uid: 'actor',
          operation: 'insert_strip',
          args: ['body', 'walk', clip, 0, 1000, 1],
        },
      ]
      for (const [i, command] of commands.entries()) {
        console.log('anchor setup:', i)
        expect(
          await page.evaluate(
            (edit) =>
              window.__shared.submitTarget(
                edit,
                window.__shared.view().revision,
              ),
            command,
          ),
        ).toBe(true)
        await expect.poll(() => revision(page)).toBe(i + 1)
      }
      console.log('anchor binding')
      await page.getByTestId('shared-structure-toggle').click()
      await page.getByTestId('shared-structure-target').selectOption(target)
      const panel = page.locator('[data-shared-properties="' + target + '"]')
      await panel.getByLabel('Edit properties').selectOption('Anchor parent')
      await panel.locator('input[name="parent"]').fill('bone:Actor#head')
      await panel.locator('input[name="at"]').fill('0.5')
      await panel.getByRole('button', {name: 'Apply', exact: true}).click()
      await expect.poll(() => revision(page)).toBe(4)
      const result = await read(page)
      expect(result.anchor).toMatchObject({parent: 'bone:Actor#head'})
      expect(result.anchor).not.toMatchObject({position: {x: 2, y: 3, z: 4}})
      if (peer) {
        await expect.poll(() => revision(peer)).toBe(4)
        expect(await read(peer)).toEqual(result)
      }
      await page.reload()
      await page.waitForFunction(
        () => window.__shared?.viewport().length >= 4,
        undefined,
        {timeout: 45000},
      )
      await expect.poll(() => revision(page)).toBe(4)
      expect(await read(page)).toEqual(result)
      results.push(result)
    } finally {
      await Promise.all(pages.map((page) => page.close()))
      await host?.close()
    }
  }
  expect(results[1]).toEqual(results[0])
  expect(results[2]).toEqual(results[0])
})
