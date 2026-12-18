import {expect, test, type Page} from '@playwright/test'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {resolve} from 'node:path'
import type {SharedWorkbench} from '../../../packages/workbench/src/scene/collaboration/sharedUi'

declare const window: Window & {__shared: SharedWorkbench}

type Placement = {
  key: string
  parentUid?: string
  procedural?: {uid: string; resourceId?: string}
}

async function ready(page: Page, url: string, actor: string, token: string) {
  await page.setViewportSize({width: 1440, height: 900})
  await page.route('**/collaboration', async (route) => {
    const response = await route.fetch({
      url,
      headers: {...route.request().headers(), authorization: 'Bearer ' + token},
    })
    await route.fulfill({response})
  })
  await page.goto('/?collaboration=' + actor)
  await page.waitForFunction(
    () => window.__shared?.viewport().length >= 4,
    undefined,
    {timeout: 35000},
  )
  await page
    .locator('.cs-first-screen')
    .waitFor({state: 'detached', timeout: 15000})
  await page.getByTestId('shared-structure-toggle').click()
}

function revision(page: Page) {
  return page.evaluate(() => window.__shared.view().revision)
}

function placements(page: Page) {
  return page.evaluate(() => {
    const state =
      window.__shared.studio.getCommittedSceneState() as unknown as {
        sheetsById: {
          Scene: {staticOverrides: {byObject: {Placements: {list: string}}}}
        }
      }
    return JSON.parse(
      state.sheetsById.Scene.staticOverrides.byObject.Placements.list,
    ) as Placement[]
  })
}

function viewport(page: Page, uid: string) {
  return page.evaluate(
    (id) => window.__shared.viewport().find((point) => point.uid === id),
    uid,
  )
}

test('shared structure edits update committed state and rendered objects, and enforce write grants', async ({
  page,
  context,
}) => {
  const host = fork(resolve(__dirname, 'testFixtures/sharedStructureHost.ts'), {
    execArgv: ['--import', 'tsx'],
  })
  const [address] = await Promise.race([
    once(host, 'message'),
    once(host, 'exit').then(([code]) => {
      throw new Error('Collaboration host exited: ' + code)
    }),
  ])
  const url = String(address)
  const other = await context.newPage()
  try {
    await ready(other, url, 'bob', 'agent-a')
    await other.getByTestId('shared-structure-target').selectOption('box-a')
    await expect(other.getByTestId('shared-structure-mesh')).toBeDisabled()
    await expect(other.getByTestId('shared-structure-name')).toBeDisabled()
    await expect(
      other.getByTestId('shared-structure-display_name'),
    ).toBeDisabled()
    expect(
      await other.evaluate(() =>
        window.__shared.submitTarget(
          {
            uid: 'box-a',
            operation: 'name',
            args: ['Forbidden'],
          },
          window.__shared.view().revision,
        ),
      ),
    ).toBe(false)
    expect(await revision(other)).toBe(0)

    await ready(page, url, 'alice', 'alice')
    const target = page.getByTestId('shared-structure-target')
    const value = page.getByTestId('shared-structure-value')
    const confirm = page.getByTestId('shared-structure-confirm')
    const start = (operation: string) =>
      page.getByTestId('shared-structure-' + operation).click()
    let current = await revision(page)
    expect(current).toBe(0)
    const commit = async () => {
      await confirm.click()
      await expect.poll(() => revision(page)).toBe(++current)
    }

    await start('mesh')
    await value.fill('New editable mesh')
    await commit()
    const mesh = (await placements(page)).find(
      ({key}) => key === 'New editable mesh',
    )!
    expect(mesh.procedural?.uid).toBeTruthy()
    await expect
      .poll(() => viewport(page, mesh.procedural!.uid))
      .toMatchObject({key: mesh.key})

    await target.selectOption('box-a')
    await start('name')
    await value.fill('Reference box')
    await value.press('Escape')
    await expect(confirm).toHaveCount(0)
    expect(await revision(page)).toBe(current)
    expect(await viewport(page, 'box-a')).toMatchObject({key: 'Box A'})

    await start('name')
    await value.fill('Reference box')
    await commit()
    await expect
      .poll(() => viewport(page, 'box-a'))
      .toMatchObject({key: 'Reference box'})

    await start('duplicate')
    await value.fill('Copy of the reference box')
    await commit()
    const copy = (await placements(page)).find(
      ({key}) => key === 'Copy of the reference box',
    )!
    const copyUid = copy.procedural!.uid
    await expect
      .poll(() => viewport(page, copyUid))
      .toMatchObject({key: copy.key})
    const beforeParent = (await viewport(page, copyUid))!

    await target.selectOption(copyUid)
    await start('parent')
    await value.selectOption('box-b')
    await commit()
    expect(
      (await placements(page)).find((entry) => entry.key === copy.key)
        ?.parentUid,
    ).toBe('box-b')
    await expect
      .poll(async () => (await viewport(page, copyUid))?.position)
      .not.toEqual(beforeParent.position)
    const afterParent = (await viewport(page, copyUid))!
    expect(afterParent.x).toBeCloseTo(beforeParent.x)
    expect(afterParent.y).toBeCloseTo(beforeParent.y)

    await start('display_name')
    await value.fill('Shared label')
    await commit()
    await expect(target.locator('option:checked')).toHaveText(
      'Shared label (' + copy.key + ')',
    )
    await expect(
      other
        .getByTestId('shared-structure-target')
        .locator('option[value="' + copyUid + '"]'),
    ).toHaveText('Shared label (' + copy.key + ')')
    expect((await viewport(page, copyUid))?.key).toBe(copy.key)
    await start('display_name')
    await expect(value).toHaveValue('Shared label')
    await value.fill('')
    await commit()
    await expect(target.locator('option:checked')).toHaveText(copy.key)
    await start('delete')
    await commit()
    await expect.poll(() => viewport(page, copyUid)).toBeUndefined()
    expect((await placements(page)).some(({key}) => key === copy.key)).toBe(
      false,
    )

    await target.selectOption('panelcopy')
    await start('makeIndependent')
    await commit()
    const final = await placements(page)
    expect(final.find(({key}) => key === 'Panel')?.procedural?.resourceId).toBe(
      'panels',
    )
    expect(
      final.find(({key}) => key === 'PanelCopy')?.procedural?.resourceId,
    ).toBeUndefined()
    await expect
      .poll(() => viewport(page, 'panelcopy'))
      .toMatchObject({key: 'PanelCopy'})
  } finally {
    await Promise.all([page.close(), other.close()])
    if (host.connected) {
      const stopped = once(host, 'exit')
      host.disconnect()
      await stopped
    }
  }
})
