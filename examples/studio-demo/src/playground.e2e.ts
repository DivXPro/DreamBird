import {readFile} from 'node:fs/promises'
import {expect, test, type Page} from '@playwright/test'
import messages from './hostMessages.json'

const t = messages['zh-CN']
test.use({actionTimeout: 60_000, navigationTimeout: 90_000})
const expectScene = expect.configure({timeout: 60_000})
const project = (page: Page) => page.getByTestId('playground-project')

async function openMenu(page: Page) {
  await project(page).click()
  const panel = page.getByRole('region', {name: t.project})
  await expect(panel).toBeVisible()
  return panel
}

test('Playground opens one editable project, saves, replaces and restores it', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/')
  await expect(page).toHaveTitle(t.webTitle)
  const camera = page
    .locator('.cs-studio-outline')
    .getByText('Shot Camera', {exact: true})
  await expect(camera).toBeVisible({timeout: 90000})
  const menu = await openMenu(page)
  await expect(menu.getByRole('status')).toHaveText(t.saved)
  await menu.getByText(t.stats).click()
  await expect(menu.getByText('建模内核')).toBeVisible()
  const downloaded = page.waitForEvent('download')
  await menu.getByText(t.download).click()
  const file = await downloaded
  expect(file.suggestedFilename()).toMatch(/\.theatre\.json$/)
  const path = (await file.path())!
  const state = JSON.parse(await readFile(path, 'utf8'))
  const scene = state.sheetsById.Scene
  expect(scene.sequence.length).toBe(6)
  expect(
    JSON.parse(scene.staticOverrides.byObject.Placements.list).length,
  ).toBeGreaterThan(10)
  expect(scene.staticOverrides.byObject['Shot Camera'].pathKey).toBe(
    'Dolly Arc',
  )

  await openMenu(page)
  page.once('dialog', (dialog) => dialog.dismiss())
  await menu.getByText(t.newProject).click()
  await expectScene(camera).toBeVisible()
  page.once('dialog', (dialog) => dialog.accept())
  await menu.getByText(t.newProject).click()
  await expect(menu).toBeHidden()
  await expectScene(project(page)).toBeVisible()
  await expect(camera).toHaveCount(0)
  await page.reload()
  await expect(project(page)).toBeVisible({timeout: 90000})
  await expect(camera).toHaveCount(0)

  await openMenu(page)
  async function load(
    input: string | {name: string; mimeType: string; buffer: Buffer},
  ) {
    const chooser = page.waitForEvent('filechooser')
    await menu.getByText(t.openLocal).click()
    await (await chooser).setFiles(input)
  }
  await load({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{}'),
  })
  await expect(menu.getByRole('alert')).toHaveText(t.invalid)
  await expect(camera).toHaveCount(0)
  page.once('dialog', (dialog) => dialog.accept())
  await load(path)
  await expectScene(camera).toBeVisible()
  await openMenu(page)
  page.once('dialog', (dialog) => dialog.accept())
  await menu.getByText(t.reset).click()
  await expect(menu).toBeHidden()
  await expectScene(camera).toBeVisible()
  expect(errors).toEqual([])
})

test('Playground persists a native solid edit across a reload', async ({
  page,
}) => {
  await page.goto('/')
  const body = page
    .locator('.cs-studio-outline')
    .getByText('Body', {exact: true})
  await expectScene(body).toBeVisible()
  await body.click()
  const width = page.locator('input[name=width]')
  await expectScene(width).toHaveValue('3.22 m')
  await width.fill('3.5')
  await width.press('Enter')
  // The input displays the draft before the worker commits the edit.
  await expectScene
    .poll(() =>
      page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('theatre-studio-playground')
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
        try {
          return await new Promise<number>((resolve, reject) => {
            const request = db
              .transaction('scene')
              .objectStore('scene')
              .get('content')
            request.onsuccess = () =>
              resolve(
                request.result.sheetsById.Scene.staticOverrides.byObject.Body
                  .modelingParams.width,
              )
            request.onerror = () => reject(request.error)
          })
        } finally {
          db.close()
        }
      }),
    )
    .toBe(3.5)
  await page.reload()
  await expectScene(body).toBeVisible()
  await body.click()
  await expectScene(width).toHaveValue('3.5 m')
  const panel = await openMenu(page)
  await panel.getByText(t.stats).click()
  await expectScene(panel.getByText('顶点', {exact: true})).toBeVisible()
})
