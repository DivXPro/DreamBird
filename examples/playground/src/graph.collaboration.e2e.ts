import {expect, test} from '@playwright/test'
import {openTimelineEditor} from './testFixtures/timelineEditor'
import {startBrowserTestHost} from '../devEnv/sharedRenderer'
import type {SharedWorkbench} from '../../../packages/workbench/src/scene/collaboration/sharedUi'

declare const window: Window & {__shared: SharedWorkbench}

test('shared native easing, numeric graph and handle drags commit atomically and persist', async ({
  browser,
  baseURL,
}) => {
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

    const before = await page.evaluate(() => {
      const {revision, targets} = window.__shared.view()
      return {revision, targets}
    })
    const currentRevision = () =>
      page.evaluate(() => window.__shared.view().revision)
    let revision = before.revision
    const committed = async () => expect.poll(currentRevision).toBe(++revision)
    await page.locator('[data-tool-menu="add"]').click()
    await page.locator('[data-command="add.camera"]').click()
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
    await page.locator('[data-shared-target="' + camera + '"]').click()
    const ids: Record<string, string> = {}
    for (const time of ['1', '3']) {
      const panel = await openTimelineEditor(page, 'keyframe')
      await panel.locator('select[name="property"]').selectOption('position.x')
      ids[time] = await panel.locator('input[name="key"]').inputValue()
      await panel.locator('input[name="time"]').fill(time)
      await panel.locator('input[name="value"]').fill(time)
      await panel.getByRole('button', {name: 'Create', exact: true}).click()
      await committed()
    }

    await page.keyboard.press('Escape')
    const expand = page.getByTitle('Expand timeline', {exact: true})
    if (await expand.isVisible()) await expand.click()
    const dots = page.locator('[data-shared-keyframe]')
    await expect(dots).toHaveCount(2)
    await dots.last().scrollIntoViewIfNeeded()
    await expect(dots.last()).toBeInViewport({ratio: 1})
    await expect(dots.first()).toBeInViewport({ratio: 1})
    const open = () =>
      dots
        .first()
        .locator('..')
        .locator('[data-keyframe-connector]')
        .click({timeout: 12000})
    const editor = page.locator('[data-curve-editor=keyframe]')
    await open()
    await expect(editor).toBeVisible()
    await editor.locator('input').fill('Hold')
    await expect(editor.locator('[data-curve-handle]')).toHaveCount(0)
    await editor.locator('input').press('Escape')
    await expect(editor).toHaveCount(0)
    expect(await currentRevision()).toBe(revision)
    await open()
    await editor.getByRole('button', {name: 'Quad In Out', exact: true}).click()
    await expect(editor).toHaveCount(0)
    await committed()
    const keys = () =>
      page.evaluate((key) => {
        const data = (window.__shared.studio.getCommittedSceneState() as any)
          .sheetsById.Scene.sequence.tracksByObject[key].trackData
        return data['curve-position.x'].keyframes.byId
      }, camera.slice(7))
    expect((await keys())[ids['1']].handles.slice(2)).toEqual([0.455, 0.03])
    expect((await keys())[ids['3']].handles.slice(0, 2)).toEqual([0.515, 0.955])
    const bar = page.getByRole('toolbar', {name: /Timeline/i})
    await bar.getByRole('button', {name: /^(Timeline|Keyframes)$/i}).click()
    await page.getByRole('menuitemradio', {name: /Graph Editor/i}).click()
    const drag = async (selector: string, dx: number, dy: number) => {
      const node = page.locator(selector)
      await expect(node).toBeVisible()
      await node.hover({timeout: 12000})
      const box = (await node.boundingBox())!
      await page.mouse.down()
      await page.mouse.move(
        box.x + box.width / 2 + dx,
        box.y + box.height / 2 + dy,
        {steps: 8},
      )
      expect(await currentRevision()).toBe(revision)
      await page.mouse.up()
      await committed()
    }
    await drag(`[data-graph-keyframe="${ids['1']}"]`, 25, -12)
    const moved = (await keys())[ids['1']]
    expect(moved.position).toBeGreaterThan(1)
    expect(moved.value).toBeGreaterThan(1)
    await drag('[data-graph-handle="left"]', -7, 4)
    const after = await keys()
    expect(after[ids['1']].handles).not.toEqual(moved.handles)
    await page.reload()
    await page.waitForFunction(() => window.__shared?.viewport().length >= 4)
    expect(await keys()).toEqual(after)
  } finally {
    await page.close()
    await host.close()
  }
})
