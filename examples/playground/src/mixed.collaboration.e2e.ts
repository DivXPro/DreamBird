import {expect, test} from '@playwright/test'
import {startBrowserTestHost} from '../devEnv/sharedRenderer'
import type {SharedWorkbench} from '../../../packages/workbench/src/scene/collaboration/sharedUi'

declare const window: Window & {__shared: SharedWorkbench}

test('marquee drag, paste and deletion each commit both camera tracks once and survive reload', async ({
  browser,
  baseURL,
}, testInfo) => {
  const host = await startBrowserTestHost('joint')
  const page = await browser.newPage({
    baseURL,
    viewport: {width: 1440, height: 1200},
  })
  try {
    await page.route('**/collaboration', async (route) => {
      const response = await route.fetch({
        url: host.url,
        headers: {...route.request().headers(), authorization: 'Bearer alice'},
      })
      await route.fulfill({response})
    })
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        if (!document.documentElement) return
        document.documentElement.lang = 'en'
        observer.disconnect()
      })
      observer.observe(document, {childList: true})
    })
    await page.goto('/?collaboration=alice')
    await page.waitForFunction(() => window.__shared?.viewport().length >= 4)
    await page.locator('.cs-first-screen').waitFor({state: 'detached'})
    await page.getByTestId('shared-structure-toggle').click()
    const before = await page.evaluate(() => {
      const {revision, targets} = window.__shared.view()
      return {revision, targets}
    })
    const currentRevision = () =>
      page.evaluate(() => window.__shared.view().revision)
    let revision = before.revision
    const committed = async () => expect.poll(currentRevision).toBe(++revision)
    await page.getByTestId('shared-structure-camera').click()
    await committed()
    const camera = await page.evaluate(
      (old) =>
        window.__shared
          .view()
          .targets.find(
            ({uid}) => uid.startsWith('camera:') && !old.includes(uid),
          )!.uid,
      before.targets.map(({uid}) => uid),
    )
    await page.getByTestId('shared-structure-target').selectOption(camera)
    const panel = page.locator('[data-shared-properties="' + camera + '"]')
    for (const property of ['position.x', 'position.y']) {
      await panel.getByLabel('Edit properties').selectOption('Camera add key')
      await panel.locator('select[name="property"]').selectOption(property)
      await panel.locator('input[name="key"]').fill('start-' + property)
      await panel.locator('input[name="time"]').fill('1')
      await panel.locator('input[name="value"]').fill('2')
      await panel.getByRole('button', {name: 'Apply', exact: true}).click()
      await committed()
    }
    await page.getByTestId('shared-structure-toggle').click()
    const expand = page.getByTitle('Expand timeline', {exact: true})
    if (await expand.isVisible()) await expand.click()
    const dots = page.locator('[data-shared-keyframe]')
    await expect(dots).toHaveCount(2)
    await dots.last().scrollIntoViewIfNeeded()
    await expect(dots.last()).toBeInViewport({ratio: 1})
    await expect(dots.first()).toBeInViewport({ratio: 1})
    const boxes = await Promise.all([
      dots.nth(0).boundingBox(),
      dots.nth(1).boundingBox(),
    ])
    expect(boxes[0]).toBeTruthy()
    expect(boxes[1]).toBeTruthy()
    const x = Math.min(boxes[0]!.x, boxes[1]!.x)
    const y = Math.min(boxes[0]!.y, boxes[1]!.y)
    const right = Math.max(
      boxes[0]!.x + boxes[0]!.width,
      boxes[1]!.x + boxes[1]!.width,
    )
    const bottom = Math.max(
      boxes[0]!.y + boxes[0]!.height,
      boxes[1]!.y + boxes[1]!.height,
    )
    await page.keyboard.down('Shift')
    await page.mouse.move(x - 10, y - 10)
    await page.mouse.down()
    await page.mouse.move(right + 10, bottom - 2, {steps: 8})
    await page.mouse.up()
    await page.keyboard.up('Shift')
    await dots.first().hover()
    await page.mouse.down()
    await page.mouse.move(x + 120, y + 6, {steps: 8})
    await page.mouse.up()
    await committed()
    const positions = () =>
      page.evaluate((key) => {
        const tracks = (window.__shared.studio.getCommittedSceneState() as any)
          .sheetsById.Scene.sequence.tracksByObject[key]?.trackData
        return Object.values(tracks ?? {}).map((t: any) =>
          Object.values(t.keyframes.byId)
            .map((k: any) => k.position)
            .sort((a, b) => a - b),
        )
      }, camera.slice(7))
    const moved = await positions()
    expect(moved).toHaveLength(2)
    expect(moved[0][0]).toBeGreaterThan(1)
    expect(moved[0]).toEqual(moved[1])
    await page.keyboard.press('Control+c')
    await page.keyboard.press('Control+v')
    await committed()
    expect(await positions()).toEqual([
      [0, ...moved[0]],
      [0, ...moved[1]],
    ])
    await page.keyboard.press('Delete')
    await committed()
    await expect(dots).toHaveCount(2)
    expect(await positions()).toEqual([[0], [0]])
    await page.reload()
    await page.waitForFunction(() => window.__shared?.viewport().length >= 4)
    await expect.poll(currentRevision).toBe(revision)
    expect(await positions()).toEqual([[0], [0]])
  } catch (error) {
    console.log(
      'failure',
      await page.evaluate(() => ({
        issue: window.__shared?.view().issue,
        revision: window.__shared?.view().revision,
      })),
    )
    await page
      .screenshot({path: testInfo.outputPath('mixed-failure.png')})
      .catch(() => {})
    throw error
  } finally {
    await page.close()
    await host.close()
  }
})
