import {expect, test} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'

test('T7 reload a character, path, contact and modeled target in a fresh runtime', async ({
  page,
}) => {
  const source = readFileSync(
    resolve(__dirname, '../../pipe/contact-walk.pipe'),
    'utf8',
  )
  const open = async () => {
    await page.goto('/src/testFixtures/takeover.html?modeling&bake')
    await page.waitForFunction(() => Boolean(window.takeoverHost))
    await page.evaluate(() => window.takeoverHost.api.ready)
    await expect(page.locator('.cs-first-screen')).toHaveCount(0, {
      timeout: 60000,
    })
  }
  await open()
  const {objects} = await page.evaluate(
    async (script) => await window.takeoverHost.api.pipe.execute({script}),
    source,
  )
  const inspect = () =>
    page.evaluate(async ({actor, platform}) => {
      const {api} = window.takeoverHost
      const model = await api.modeling.inspect({objectId: platform})
      const {tracks} = await api.animationStrips.list({objectId: actor})
      return {
        inputHash: model.inputHash,
        modifiers: model.modifiers,
        contacts: (await api.motion.contacts({objectId: actor})).data.contacts,
        clips: (await api.characterPathClips.list({objectId: actor})).clips,
        strips: tracks.flatMap((track) =>
          track.strips.map(({id, assetId, mask, startMs}) => ({
            id,
            assetId,
            mask,
            startMs,
          })),
        ),
      }
    }, objects)
  const before = await inspect()
  expect(before.contacts[0].targetId).toBe(objects.platform)
  expect(before.strips).toHaveLength(2)
  expect(before.clips[0].pathId).toBe(objects.route)
  expect(before.modifiers[0].kind).toBe('recipe')
  await page.evaluate(() =>
    sessionStorage.setItem(
      'takeover-modeling',
      JSON.stringify(window.takeoverHost.getCommittedSceneState()),
    ),
  )
  await page.goto('about:blank')
  await open()
  await expect.poll(inspect, {timeout: 30000}).toEqual(before)
  await page.evaluate(
    async ({id, contactId}) => {
      const {api} = window.takeoverHost
      await api.motion.contact({objectId: id, action: 'remove', contactId})
    },
    {id: objects.actor, contactId: before.contacts[0].contactId},
  )
  expect((await inspect()).contacts).toEqual([])
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  expect(await inspect()).toEqual(before)
})
