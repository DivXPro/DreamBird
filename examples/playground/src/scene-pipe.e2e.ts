import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {expect, test} from '@playwright/test'

async function readmeExample(language: 'pipe' | 'text') {
  const [english, chinese] = await Promise.all(
    ['README.md', 'README.zh-CN.md'].map((file) =>
      readFile(resolve(__dirname, '../../..', file), 'utf8'),
    ),
  )
  const fence = '```' + language + '\n'
  const example = english.split(fence)[1].split('\n```')[0]
  expect(chinese).toContain(fence + example + '\n```')
  return example
}

test.beforeEach(async ({page}) => {
  await page.goto('/src/testFixtures/takeover.html?modeling&bake')
  await page.waitForFunction(() => Boolean(window.takeoverHost))
  await page.evaluate(() => window.takeoverHost.api.ready)
  await expect(page.locator('.cs-first-screen')).toHaveCount(0, {
    timeout: 60000,
  })
})

test('JS context.inspect and Scene Pipe detect selection changes at the same revision', async ({
  page,
}) => {
  const inspect = () =>
    page.evaluate(() => window.takeoverHost.api.context.inspect())
  const script = 'require_context(selectionCount=0); shot = camera()'
  const {revision, objectId} = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const {objectId} = await api.cameras.create({
      transform: {position: {x: 0, y: 0, z: 0}, rotation: {x: 0, y: 0, z: 0}},
    })
    await api.selection.clear()
    return {objectId, revision: (await api.scene.getSnapshot()).revision}
  })
  await expect.poll(inspect).toMatchObject({selectionCount: 0})
  const plan = await page.evaluate(
    async ({script, objectId}) => {
      const {api} = window.takeoverHost
      const plan = await api.pipe.validate({script})
      await api.selection.selectObject({objectId})
      return plan
    },
    {script, objectId},
  )
  expect(plan.revision).toBe(revision)
  await expect.poll(inspect).toMatchObject({selectionCount: 1})
  const result = await page.evaluate(
    async ({script, revision}) => {
      const {api} = window.takeoverHost
      const code = await api.pipe
        .execute({script, expectedRevision: revision})
        .catch((err) => err.code)
      return {code, revision: (await api.scene.getSnapshot()).revision}
    },
    {script, revision},
  )
  expect(result).toEqual({code: 'INVALID_STATE', revision})
})

test('README scene Pipe drives the character and tracking camera and exports stills and video', async ({
  page,
}) => {
  const script = await readmeExample('pipe')
  await page.waitForFunction(async () =>
    (await window.takeoverHost.api.assets.list({kind: 'animation'})).some(
      (item) => item.name === 'Mixamo Locomotion - Walking',
    ),
  )
  const result = await page.evaluate(async (script) => {
    const {api} = window.takeoverHost
    const plan = await api.pipe.validate({script})
    try {
      return await api.pipe.execute({script, expectedRevision: plan.revision})
    } catch (e) {
      throw new Error(
        String(e) + JSON.stringify((e as {details: unknown}).details),
      )
    }
  }, script)
  expect(result.stripIds).toHaveLength(1)
  expect(result.clipIds).toHaveLength(1)
  const {actor, route, shot} = result.objects
  const clip = await page.evaluate(
    async (objectId) =>
      (await window.takeoverHost.api.characterPathClips.list({objectId}))
        .clips[0],
    actor,
  )
  expect(clip).toMatchObject({
    pathId: route,
    orient: true,
    clipId: result.clipIds[0],
  })
  expect(clip.durationMs).toBeCloseTo(2066.67, 1)
  for (const fraction of [0.12, 0.5, 0.88]) {
    await page.evaluate(
      async (time) => window.takeoverHost.api.sequence.seek({position: time}),
      (fraction * clip.durationMs) / 1000,
    )
    const ideal = await page.evaluate(
      async ([pathId, u]) =>
        (await window.takeoverHost.api.paths.sample({pathId, u})).position,
      [route, fraction] as const,
    )
    await expect
      .poll(() =>
        page.evaluate(async (id) => window.takeoverPlacement(id), actor),
      )
      .toEqual([
        expect.closeTo(ideal.x, 1),
        expect.any(Number),
        expect.closeTo(ideal.z, 1),
      ])
    const camera = await page.evaluate(
      async (objectId) =>
        (await window.takeoverHost.api.objects.get({objectId})).props,
      shot,
    )
    expect(camera).toMatchObject({
      position: {x: expect.closeTo(-0.9 + 1.8 * fraction, 1), y: 0.14, z: 1.58},
      fov: 82,
    })
  }
  for (const script of [
    'still(at=1,width=640,height=360)',
    'video(start=0.5,end=0.7,fps=30,width=640,height=360)',
  ]) {
    const jobId = await page.evaluate(
      async (script) =>
        (await window.takeoverHost.api.pipe.execute({script})).jobIds[0],
      script,
    )
    await expect
      .poll(
        () =>
          page.evaluate(async (jobId) => {
            const job = await window.takeoverHost.api.jobs.get({jobId})
            if (job.state === 'failed')
              throw new Error(JSON.stringify(job.error))
            return (job.result as {blob?: Blob} | undefined)?.blob?.size ?? 0
          }, jobId),
        {timeout: 60000},
      )
      .toBeGreaterThan(0)
  }
})

test('scene Pipe reuses native modeling recipes and material slots', async ({
  page,
}) => {
  const geometry = await readmeExample('text')
  const script =
    'part = solid(' +
    JSON.stringify(geometry) +
    ') | material("#2288cc", roughness=0.4)'
  const result = await page.evaluate(async (script) => {
    const {api} = window.takeoverHost
    const {objects} = await api.pipe.execute({script})
    const part = {objectId: objects.part}
    return {
      modifiers: (await api.modeling.inspect(part)).modifiers,
      values: (await api.materials.list(part))[0].values,
    }
  }, script)
  expect(result.modifiers).toMatchObject([{kind: 'recipe', code: geometry}])
  expect(result.values).toMatchObject({color: '#2288cc', roughness: 0.4})
})

test('camera edits keep the playhead and target only the written keyframe segment', async ({
  page,
}) => {
  const state = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const {objects} = await api.pipe.execute({
      script:
        'seek(0.25); shot=camera() | keyframe("rotation.z",0,0) | keyframe("rotation.z",1,90) | curve("rotation.z",0.2,0,0.8,1)',
    })
    const track = {objectId: objects.shot, propPath: ['rotation', 'z']}
    return {
      clock: await api.sequence.getState(),
      keys: await api.keyframes.list(track),
    }
  })
  expect(state.clock.position).toBeCloseTo(0.25)
  expect(state.keys[1].value).toBeCloseTo(Math.PI / 2)
})
