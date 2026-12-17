import {test, expect} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import manifest from '../../../tests/scenes/pipe/manifest.json'

const directory = resolve(__dirname, '../../../tests/scenes/pipe')
const ids = new Set<string>()
if (manifest.version !== 1 || !manifest.scenes.length)
  throw Error('Empty or incompatible scene manifest')
for (const scene of manifest.scenes) {
  const {id, name, script, actor, tracks, toleranceMm, samples} = scene
  if (
    !/^[A-Z]{2}\d{2}$/.test(id) ||
    ids.has(id) ||
    !name ||
    !actor ||
    !/^[-a-z0-9]+\.pipe$/.test(script) ||
    !Number.isInteger(tracks) ||
    tracks < 0 ||
    !Number.isFinite(toleranceMm) ||
    toleranceMm < 0 ||
    !samples.length ||
    !samples.every(
      (sample) =>
        sample.length === 3 && sample.every(Number.isFinite) && sample[0] >= 0,
    )
  )
    throw Error('Invalid scene ' + id)
  ids.add(id)
  const source = readFileSync(resolve(directory, script), 'utf8')
  test('T1 ' + id + ' ' + name, async ({page}, info) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('/src/testFixtures/takeover.html?modeling&bake')
    await page.waitForFunction(() => !!window.takeoverHost)
    await page.evaluate(() => window.takeoverHost.api.ready)
    await expect(page.locator('.cs-first-screen')).toHaveCount(0, {
      timeout: 60000,
    })
    const result = await page.evaluate(async (source) => {
      const {api, getCommittedSceneState} = window.takeoverHost
      const before = JSON.stringify(getCommittedSceneState())
      const plan = await api.pipe.validate({script: source})
      if (JSON.stringify(getCommittedSceneState()) !== before)
        throw Error('Validation mutated the scene')
      return api.pipe.execute({script: source, expectedRevision: plan.revision})
    }, source)
    const objectId = result.objects[actor]
    expect(objectId).toMatch(/^model:/)
    expect(result.stripIds).toHaveLength(tracks)
    const measurements = []
    for (const [time, x, z] of samples) {
      await page.evaluate(
        (position) => window.takeoverHost.api.sequence.seek({position}),
        time,
      )
      let actual: number[] | null = null
      const distance = async () => {
        actual = await page.evaluate(
          (id) => window.takeoverPlacement(id),
          objectId,
        )
        return actual?.every(Number.isFinite)
          ? 1000 * Math.hypot(actual[0] - x, actual[2] - z)
          : Infinity
      }
      try {
        await expect
          .poll(distance, {message: id + ' at ' + time + 's', timeout: 4000})
          .toBeLessThanOrEqual(toleranceMm)
        // Allow a stale transform to settle before accepting the frame.
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              ),
            ),
        )
        expect(await distance()).toBeLessThanOrEqual(toleranceMm)
      } finally {
        measurements.push({time, expectedXZ: [x, z], world: actual})
        await info.attach('samples-' + measurements.length, {
          body: JSON.stringify(measurements.at(-1)),
          contentType: 'application/json',
        })
      }
    }
    if (scene.editKey) {
      await expect(page.locator('svg[data-motion-path] circle')).toHaveCount(2)
      const undo = await page.evaluate(async (objectId) => {
        const {api} = window.takeoverHost
        const before = (await api.motion.trajectory({objectId})).data.keys
        const moved = await api.motion.movePoint({
          objectId,
          position: 2,
          value: {x: 3},
        })
        await api.history.undo()
        return {
          before,
          after: moved.data.keys,
          restored: (await api.motion.trajectory({objectId})).data.keys,
        }
      }, objectId)
      expect(undo.after[1].value.x).toBe(3)
      expect(undo.restored).toEqual(undo.before)
    }
    expect(errors).toEqual([])
  })
}
