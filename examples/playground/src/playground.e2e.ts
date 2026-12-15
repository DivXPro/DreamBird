import {readFile} from 'node:fs/promises'
import {expect, test, type Page} from '@playwright/test'
import messages from './hostMessages.json'

const t = messages['zh-CN']
test.use({actionTimeout: 60_000, navigationTimeout: 90_000})
const expectScene = expect.configure({timeout: 60_000})
const project = (page: Page) => page.getByTestId('playground-project')

async function answerReplace(page: Page, accept: boolean) {
  const popup = page.getByRole('alertdialog')
  const cancel = popup.getByRole('button', {name: t.cancel})
  await expect(cancel).toBeFocused()
  if (accept) await popup.getByRole('button', {name: t.replace}).click()
  else await page.keyboard.press('Escape')
  await expect(popup).toBeHidden()
}

async function openMenu(page: Page) {
  await project(page).click()
  const panel = page.getByRole('dialog', {name: t.project})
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
  expect(file.suggestedFilename()).toMatch(/\.dreambird\.json$/)
  const path = (await file.path())!
  const state = JSON.parse(await readFile(path, 'utf8'))
  const scene = state.sheetsById.Scene
  expect(scene.sequence.length).toBe(6)
  const spin =
    scene.sequence.tracksByObject.Propeller.trackData.spin.keyframes.byId
  expect(spin.spin1.value - spin.spin0.value).toBeCloseTo(24 * Math.PI)
  expect(spin.spin1.position).toBe(6)
  expect(
    JSON.parse(scene.staticOverrides.byObject.Placements.list).length,
  ).toBeGreaterThan(10)
  expect(scene.staticOverrides.byObject['Shot Camera'].pathKey).toBe(
    'Dolly Arc',
  )

  await openMenu(page)
  await menu.getByText(t.newProject).click()
  await answerReplace(page, false)
  await expectScene(camera).toBeVisible()
  await menu.getByText(t.newProject).click()
  await answerReplace(page, true)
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
  // Legacy filenames remain valid after the brand change.
  await load({
    name: 'Playground.theatre.json',
    mimeType: 'application/json',
    buffer: await readFile(path),
  })
  await answerReplace(page, true)
  await expectScene(camera).toBeVisible()
  await openMenu(page)
  await menu.getByText(t.reset).click()
  await answerReplace(page, true)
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

test('display options toggle independently and export and exit stay at the end', async ({
  page,
}) => {
  await page.goto('/')
  const row = page.locator('.cs-toolbar-bar')
  const display = row.getByRole('button', {name: '显示', exact: true})
  await expectScene(display).toBeVisible()
  await display.click()
  const menu = page.getByRole('menu', {name: '显示'})
  const manga = menu.getByRole('menuitemcheckbox', {name: '漫画模式'})
  const names = menu.getByRole('menuitemcheckbox', {name: '显示人物名称'})
  await expect(manga).not.toBeChecked()
  await expect(names).not.toBeChecked()
  await names.click()
  await expect(names).toBeChecked()
  await expect(manga).not.toBeChecked()
  await manga.click()
  await expect(manga).toBeChecked()
  await expect(names).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await display.click()
  await expect(manga).toBeChecked()
  await manga.click()
  await expect(manga).not.toBeChecked()
  await expect(names).toBeChecked()
  await page.keyboard.press('Escape')

  const tools = row.locator('.cs-toolbar-tools')
  const output = row.locator('.cs-toolbar-output')
  const exportMenu = output.getByRole('button', {name: '导出', exact: true})
  const exit = output.getByRole('button', {name: '退出场景'})
  for (const width of [1440, 390, 320, 280]) {
    await page.setViewportSize({width, height: 800})
    await expect(exportMenu).toBeInViewport({ratio: 1})
    await expect(exit).toBeInViewport({ratio: 1})
    if (width >= 320) {
      await expect(project(page)).toBeInViewport({ratio: 1})
      await expect
        .poll(() => tools.evaluate((el) => el.scrollWidth <= el.clientWidth))
        .toBe(true)
    }
    await expect
      .poll(() =>
        row.evaluate((el) => {
          const buttons = Array.from(el.querySelectorAll('button')).filter(
            (button) => button.clientWidth,
          )
          return buttons
            .slice(-2)
            .map((button) => button.getAttribute('aria-label'))
        }),
      )
      .toEqual(['导出', '退出场景'])
  }
  const before = await output.boundingBox()
  await tools.evaluate((el) => {
    el.scrollLeft = el.scrollWidth
  })
  await expect
    .poll(() => tools.evaluate((el) => el.scrollLeft))
    .toBeGreaterThan(0)
  expect(await output.boundingBox()).toEqual(before)
  await exportMenu.click()
  await expect(page.locator('[data-tool-menu-content=export]')).toBeVisible()
})

test('Playground keeps a continuous modeling session editable after reload', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await page.goto('/')
  const menu = await openMenu(page)
  await menu.getByText(t.newProject).click()
  await answerReplace(page, true)
  await expectScene(menu).toBeHidden()
  await expectScene(page.locator('.cs-first-screen')).toHaveCount(0)
  // Include the host's project and exit actions in the compact row budget.
  await page.setViewportSize({width: 390, height: 800})
  const row = page.locator('.cs-toolbar-bar')
  await expect(row.getByTestId('playground-project')).toBeInViewport()
  await expect(row.locator('.cs-viewport-panel-toggle')).toBeInViewport()
  await expect
    .poll(() => row.evaluate((el) => el.scrollWidth <= el.clientWidth))
    .toBe(true)
  await page.setViewportSize({width: 1440, height: 900})
  await page.locator('[data-tool-menu=add]').click()
  await page.locator('[data-command="add.box"]').click()
  await expectScene(page.locator('input[name=width]')).toHaveValue('1 m')
  const mode = page.locator('[data-solid-tools] [aria-keyshortcuts="3"]')
  await page.locator('[data-solid-tools] [aria-keyshortcuts="Tab"]').click()
  await expect(mode).toHaveAttribute('aria-pressed', 'true')
  await page.mouse.click(720, 500)
  const count = page.locator('.cs-selection-count')
  await expect(count).toHaveText('1')
  for (const [key, digits] of [
    ['e', '0.2'],
    ['s', '0.8'],
    ['i', '0.06'],
  ]) {
    await page.keyboard.press(key)
    const dialog = page.locator('[data-model-panel][data-gesture]')
    await expect(dialog).toBeVisible()
    await page.keyboard.type(digits)
    await expectScene(dialog).toHaveAttribute('data-status', 'ready')
    await page.keyboard.press('Enter')
    await expectScene(dialog).toHaveCount(0)
    await expect(count).toHaveText('1')
  }
  // Six base faces, four extrusion walls and one connected inset rim.
  await page.keyboard.press('a')
  await expect(count).toHaveText('11')
  await page.keyboard.press('Tab')
  await expectScene(page.locator('[data-modifier=op3]')).toBeVisible()
  await openMenu(page)
  await expectScene(menu.getByRole('status')).toHaveText(t.saved)
  await page.reload()
  await expectScene(project(page)).toBeVisible()
  await expectScene(page.locator('.cs-first-screen')).toHaveCount(0)
  // The scene can be visible before the worker restores the pickable mesh.
  await expect(async () => {
    await page.mouse.click(720, 500)
    await expect(page.locator('[data-modifier=op3]')).toBeVisible({
      timeout: 2000,
    })
  }).toPass({timeout: 60_000})
  await page.keyboard.press('Tab')
  await page.keyboard.press('a')
  await expect(page.locator('.cs-selection-count')).toHaveText('11')
})
