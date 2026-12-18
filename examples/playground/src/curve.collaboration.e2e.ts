import {expect, test, type Page} from '@playwright/test'
import {startBrowserTestHost} from '../devEnv/sharedRenderer'
import type {SharedWorkbench} from '../../../packages/workbench/src/scene/collaboration/sharedUi'

declare const window: Window & {__shared: SharedWorkbench}

const snapshot = (page: Page) =>
  page.evaluate(() => ({
    revision: window.__shared.view().revision,
    targets: window.__shared
      .view()
      .targets.map(({uid}) => uid)
      .sort(),
  }))

test('native path and camera creation and deletion propagate in all modes', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(720000)
  for (const mode of ['local', 'solo', 'pair']) {
    const host =
      mode === 'local' ? undefined : await startBrowserTestHost('joint')
    const pages: Page[] = []
    const open = async (actor: string) => {
      const page = await browser.newPage({
        baseURL,
        viewport: {width: 1440, height: 900},
      })
      pages.push(page)
      await page.addInitScript(() => {
        const observer = new MutationObserver(() => {
          if (!document.documentElement) return
          document.documentElement.lang = 'en'
          observer.disconnect()
        })
        observer.observe(document, {childList: true})
      })
      if (host)
        await page.route('**/collaboration', async (route) => {
          const response = await route.fetch({
            url: host.url,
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
      return page
    }
    try {
      const page = await open(host ? 'alice' : 'local')
      const peer = mode === 'pair' ? await open('bob') : undefined
      await page.getByTestId('shared-structure-toggle').click()
      const target = page.getByTestId('shared-structure-target')
      const before = await snapshot(page)
      await page.getByTestId('shared-structure-camera').click()
      await expect
        .poll(async () => (await snapshot(page)).revision)
        .toBe(before.revision + 1)
      const camera = (await snapshot(page)).targets.find(
        (uid) => uid.startsWith('camera:') && !before.targets.includes(uid),
      )!
      expect(camera).toBeTruthy()
      await page.getByTestId('shared-structure-path').click()
      await page.waitForFunction(() => !!window.__shared.view().drawingPath)
      const canvas = page.locator('.cs-editor canvas').first()
      const area = (await canvas.boundingBox())!
      await page.mouse.click(
        area.x + area.width * 0.45,
        area.y + area.height * 0.55,
      )
      await page.mouse.click(
        area.x + area.width * 0.55,
        area.y + area.height * 0.55,
      )
      await page.keyboard.press('Enter')
      await expect
        .poll(async () => (await snapshot(page)).revision)
        .toBe(before.revision + 2)
      const created = await snapshot(page)
      const path = created.targets.find(
        (uid) => uid.startsWith('path:') && !before.targets.includes(uid),
      )!
      expect(path).toBeTruthy()
      if (peer) await expect.poll(() => snapshot(peer)).toEqual(created)
      await target.selectOption(camera)
      const panel = page.locator('[data-shared-properties="' + camera + '"]')
      let rev = created.revision
      const change = async (
        action: string,
        key: string,
        fields: Record<string, string>,
      ) => {
        await panel
          .getByLabel('Edit properties')
          .selectOption('Camera ' + action)
        await panel
          .locator('select[name="property"]')
          .selectOption('position.x')
        await panel.locator('input[name="key"]').fill(key)
        for (const [name, value] of Object.entries(fields)) {
          if (name === 'type')
            await panel.locator('select[name="type"]').selectOption(value)
          else await panel.locator('input[name="' + name + '"]').fill(value)
        }
        await panel.getByRole('button', {name: 'Apply', exact: true}).click()
        await expect
          .poll(async () => (await snapshot(page)).revision)
          .toBe(++rev)
      }
      await change('add key', 'start', {time: '0', value: '1'})
      await change('add key', 'end', {time: '2', value: '5'})
      await change('curve', 'start', {type: 'hold', handles: '0.2,0.3,0.7,0.8'})
      for (const actor of [page, ...(peer ? [peer] : [])]) {
        await expect
          .poll(() =>
            actor.evaluate((key) => {
              const state =
                window.__shared.studio.getCommittedSceneState() as any
              return state.sheetsById.Scene.sequence?.tracksByObject?.[key]
                ?.trackData?.['curve-position.x']?.keyframes.byId
            }, camera.slice(7)),
          )
          .toMatchObject({
            start: {type: 'hold', handles: [0.2, 0.3, 0.7, 0.8], value: 1},
            end: {position: 2, value: 5},
          })
      }
      await change('delete key', 'end', {})
      await change('delete key', 'start', {})
      await page.getByTestId('shared-structure-camera_delete').click()
      await page.getByTestId('shared-structure-confirm').click()
      await expect
        .poll(async () => (await snapshot(page)).revision)
        .toBe(rev + 1)
      await target.selectOption(path)
      await page.getByTestId('shared-structure-path_delete').click()
      await page.getByTestId('shared-structure-confirm').click()
      await expect
        .poll(async () => (await snapshot(page)).revision)
        .toBe(rev + 2)
      const final = await snapshot(page)
      expect(final.targets).toEqual(before.targets)
      if (peer) await expect.poll(() => snapshot(peer)).toEqual(final)
      await page.reload()
      await page.waitForFunction(() => window.__shared?.viewport().length >= 4)
      await expect.poll(() => snapshot(page)).toEqual(final)
    } finally {
      await Promise.all(pages.map((page) => page.close()))
      await host?.close()
    }
  }
})
