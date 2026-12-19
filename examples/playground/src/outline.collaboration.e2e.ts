import {expect, test, type Page} from '@playwright/test'
import {startBrowserTestHost} from '../devEnv/sharedRenderer'
import type {SharedWorkbench} from '../../../packages/workbench/src/scene/collaboration/sharedUi'

declare const window: Window & {__shared: SharedWorkbench}

const revision = (page: Page) =>
  page.evaluate(() => window.__shared.view().revision)
const row = (page: Page, label: string) =>
  page
    .locator('#theatre-outline-tree [data-header]')
    .filter({has: page.getByText(label, {exact: true})})
async function menu(page: Page, label: string, action: string) {
  await row(page, label).click({button: 'right'})
  await page
    .getByRole('menuitem', {name: action, exact: true})
    .click({timeout: 15000})
}
async function nameDraft(page: Page, name: string) {
  const box = page.locator('[data-header][data-renaming]').getByRole('textbox')
  await expect(box).toBeEditable()
  await box.fill(name)
  await box.press('Enter')
}

test('Studio outline actions persist through the authority without opening the shared structure panel', async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const host = await startBrowserTestHost('boxes')
  const peer = await browser.newPage({baseURL})
  try {
    async function ready(client: Page, count = 4) {
      await client.waitForFunction(
        (minimum) => window.__shared?.viewport().length >= minimum,
        count,
        {timeout: 180000},
      )
      await client.locator('.cs-first-screen').waitFor({state: 'detached'})
    }
    async function open(client: Page, actor: string) {
      client.on('pageerror', (error) => console.error(actor, error.message))
      await client.setViewportSize({width: 1440, height: 900})
      await client.route('**/collaboration', async (route) => {
        const response = await route.fetch({
          url: host.url,
          headers: {
            ...route.request().headers(),
            authorization: 'Bearer ' + actor,
          },
        })
        await route.fulfill({response})
      })
      await client.addInitScript(() => {
        const observer = new MutationObserver(() => {
          if (!document.documentElement) return
          document.documentElement.lang = 'en'
          observer.disconnect()
        })
        observer.observe(document, {childList: true})
      })
      await client.goto('/?collaboration=' + actor)
      await ready(client)
    }
    await open(page, 'alice')
    let expected = await revision(page)
    const committed = async () =>
      expect.poll(() => revision(page)).toBe(++expected)
    await expect(row(page, 'Box A')).toBeVisible()
    await menu(page, 'Box A', 'Rename')
    await nameDraft(page, 'North side')
    await committed()
    await expect(row(page, 'North side')).toBeVisible()
    await open(peer, 'bob')
    await expect(row(peer, 'North side')).toBeVisible()
    const boxC = row(page, 'Box C')
    await boxC.hover()
    await boxC.getByRole('button', {name: 'Hide'}).click()
    await committed()
    await expect(row(peer, 'Box C')).toHaveAttribute(
      'data-object-hidden',
      'true',
    )
    await boxC.hover()
    await boxC.getByRole('button', {name: 'Show'}).click()
    await committed()
    await expect(row(peer, 'Box C')).not.toHaveAttribute(
      'data-object-hidden',
      'true',
    )
    await menu(page, 'North side', 'New collection')
    await committed()
    await nameDraft(page, 'Walls')
    await committed()
    await expect(row(page, 'Walls')).toBeVisible()
    await menu(page, 'Box B', 'Move to collection: Walls')
    await committed()
    await expect(row(peer, 'Walls')).toBeVisible()
    await page.reload()
    await ready(page)
    await expect.poll(() => revision(page)).toBe(expected)
    await expect(row(page, 'Walls')).toBeVisible()
    await expect(row(page, 'North side')).toBeVisible()
    await menu(page, 'Box B', 'Remove from collection')
    await committed()
    await menu(page, 'Walls', 'Delete collection')
    await committed()
    await expect(row(page, 'Walls')).toHaveCount(0)
    await menu(page, 'North side', 'Copy')
    await menu(page, 'Box B', 'Paste')
    await committed()
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.__shared.viewport().find((t) => t.uid === 'box-b')?.position,
        ),
      )
      .toEqual(
        await page.evaluate(
          () =>
            window.__shared.viewport().find((t) => t.uid === 'box-a')!.position,
        ),
      )
    await menu(page, 'Box D', 'Delete')
    await committed()
    await expect(row(page, 'Box D')).toHaveCount(0)
    await expect.poll(() => revision(peer)).toBe(expected)
    await expect(row(peer, 'Box D')).toHaveCount(0)
    await expect(row(peer, 'Walls')).toHaveCount(0)
    await expect(row(peer, 'North side')).toBeVisible()
    await page.addScriptTag({
      type: 'module',
      url: '/devEnv/extensionFixture.ts',
    })
    await menu(page, 'Key Light', 'Change key light')
    await committed()
    await expect.poll(() => revision(peer)).toBe(expected)
    const readLight = (client: Page) =>
      client.evaluate(
        () =>
          (window.__shared.studio.getCommittedSceneState() as any).sheetsById
            .Scene.staticOverrides.byObject['Key Light'],
      )
    await expect
      .poll(() => readLight(peer))
      .toMatchObject({intensity: 2.125, position: {x: 6}})
    await page.reload()
    await ready(page, 3)
    await expect(row(page, 'Box D')).toHaveCount(0)
    expect(await readLight(page)).toEqual(await readLight(peer))
  } catch (error) {
    console.log(
      await page
        .locator('#theatre-outline-tree [data-header]')
        .allTextContents()
        .catch(() => []),
      await page
        .evaluate(() => ({
          issue: window.__shared?.view().issue,
          revision: window.__shared?.view().revision,
        }))
        .catch(() => null),
    )
    await page
      .screenshot({path: testInfo.outputPath('outline.png')})
      .catch(() => {})
    throw error
  } finally {
    await peer.close()
    await page.close()
    await host.close()
  }
})
