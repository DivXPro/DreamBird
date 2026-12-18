import {expect, test} from '@playwright/test'
import type {SharedWorkbench} from '../../../packages/workbench/src/scene/collaboration/sharedUi'

declare const window: Window & {__shared: SharedWorkbench}

test('native modeling commits a generator and cancels then commits an extrusion', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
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
  const results = []
  for (const actor of ['local', 'alice']) {
    await page.goto('/?collaboration=' + actor)
    await page.waitForFunction(() => window.__shared?.viewport().length >= 4)
    await page.locator('.cs-first-screen').waitFor({state: 'detached'})

    const read = () =>
      page.evaluate(() => {
        const studio = window.__shared
        const state = studio.studio.getCommittedSceneState() as unknown as {
          sheetsById: {
            Scene: {
              staticOverrides: {
                byObject: Record<string, {modelingDocument: string}>
              }
            }
          }
        }
        const document = JSON.parse(
          state.sheetsById.Scene.staticOverrides.byObject['Box A']
            .modelingDocument,
        )
        return {revision: studio.view().revision, document}
      })
    const chooseSolid = async () => {
      expect(await page.evaluate(() => window.__shared.select('box-a'))).toBe(
        true,
      )
    }
    const search = async (id: string) => {
      await page.locator('[data-operator="search"]').click()
      const menu = page.locator('[data-command-menu="search"]')
      await menu.getByRole('combobox').fill(id)
      await menu.locator('[data-operator="' + id + '"]').click()
    }
    const before = await read()
    await chooseSolid()
    await search('pattern.linearArray')
    await expect
      .poll(async () => (await read()).revision)
      .toBe(before.revision + 1)
    expect((await read()).document.modifiers).toEqual([
      expect.objectContaining({kind: 'linearArray'}),
    ])
    await chooseSolid()
    await page.locator('[data-tool-menu="modeling"]').click()
    await page
      .locator(
        '[data-tool-menu-content="modeling"] [data-command="mesh.convert"]',
      )
      .click()
    const conversion = page.locator(
      '[data-model-panel][aria-label="Convert to editable mesh"]',
    )
    await expect(conversion).toBeVisible()
    await conversion
      .getByRole('button', {name: 'Convert to editable mesh', exact: true})
      .click()
    await expect
      .poll(async () => (await read()).revision)
      .toBe(before.revision + 2)
    const converted = await read()

    await chooseSolid()
    const edit = page.locator('[data-solid-tools] [aria-keyshortcuts="Tab"]')
    await expect(edit).toBeEnabled()
    await edit.click()
    await page.keyboard.press('a')
    await expect(page.locator('.cs-selection-count')).toBeVisible()
    await search('mesh.extrudeIndividual')
    const extrusion = page.locator('[data-mesh-edit="extrudeIndividual"]')
    await expect(extrusion).toHaveAttribute('data-status', 'ready')
    await page.keyboard.press('Escape')
    await expect(extrusion).toHaveCount(0)
    expect(await read()).toEqual(converted)
    await search('mesh.extrudeIndividual')
    await expect(extrusion).toHaveAttribute('data-status', 'ready')
    await extrusion.getByRole('button', {name: 'Apply', exact: true}).click()
    await expect
      .poll(async () => (await read()).document.base.editable.generation)
      .toBe(converted.document.base.editable.generation + 1)
    expect((await read()).revision).toBe(converted.revision + 1)
    const final = await read()
    await page.reload()
    await page.waitForFunction(() => window.__shared?.viewport().length >= 4)
    expect(await read()).toEqual(final)
    results.push(final.document)
  }
  expect(results[1]).toEqual(results[0])
})
