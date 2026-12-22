import {expect, type Page} from '@playwright/test'
export async function expandTimeline(page: Page) {
  const expand = page.getByTitle('Expand timeline', {exact: true})
  if (await expand.isVisible()) await expand.click()
}
export async function openTimelineEditor(
  page: Page,
  kind: 'keyframe' | 'action_create' | 'action_key',
) {
  const title = {
    keyframe: 'Create keyframe',
    action_create: 'Create action strip',
    action_key: 'Create action keyframe',
  }[kind]
  await expandTimeline(page)
  await page.locator('[data-timeline-add-menu]').click({timeout: 12000})
  await page
    .getByRole('menuitem', {name: title, exact: true})
    .click({timeout: 10000})
  const editor = page.locator(
    '[data-sequence-editor-sidebar] [data-timeline-create="' + kind + '"]',
  )
  await expect(editor).toBeVisible()
  return editor
}
