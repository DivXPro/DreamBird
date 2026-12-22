import {test, expect} from '@playwright/test'
import {expandTimeline, openTimelineEditor} from './testFixtures/timelineEditor'
import type {SharedWorkbench} from '../../../packages/workbench/src/scene/collaboration/sharedUi'

declare const window: Window & {__shared: SharedWorkbench}

test('timeline sidebar follows selection from strip to camera keyframe and back', async ({
  page,
}) => {
  page.setDefaultTimeout(10000)
  await page.setViewportSize({width: 1440, height: 990})
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (!document.documentElement) return
      document.documentElement.lang = 'en'
      observer.disconnect()
    })
    observer.observe(document, {childList: true})
  })
  await page.goto('/?collaboration=local')
  await page.waitForFunction(
    () => window.__shared?.viewport().length >= 4,
    undefined,
    {timeout: 40000},
  )
  await page.locator('.cs-first-screen').waitFor({state: 'detached'})
  const select = async (id: string) =>
    page.locator('[data-shared-target="' + id + '"]').click()
  await select('film')
  await expandTimeline(page)
  const clip = page.locator('.cs-strip-row-span').first()
  await clip.click()
  await expect(page.locator('[data-animation-track-properties]')).toBeVisible()
  await expect(clip).toHaveAttribute('aria-pressed', 'true')
  await select('camera:Shot')
  await expect(clip).toHaveAttribute('aria-pressed', 'false')
  const form = await openTimelineEditor(page, 'keyframe')
  await form.locator('input[name=time]').fill('2')
  await form.getByRole('button', {name: 'Create', exact: true}).click()
  const dot = page.locator('[data-shared-keyframe]').first()
  await dot.click()
  await expect(page.locator('[data-selected-keyframes]')).toBeVisible()
  await expect(
    page.locator('[data-selected-keyframes] > strong'),
  ).toContainText('Shot · ')
  await select('film')
  await clip.click()
  await expect(page.locator('[data-studio-strip-properties]')).toBeVisible({
    timeout: 5000,
  })
})
