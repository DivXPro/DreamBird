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

test('A123 layered motion preserves the action curve, exposes fades and supports mute undo', async ({
  page,
}) => {
  await page.waitForFunction(async () =>
    (await window.takeoverHost.api.assets.list({kind: 'animation'})).some(
      (e) => e.name === 'Mixamo Locomotion - Running',
    ),
  )
  const script = await readFile(
    resolve(__dirname, '../../pipe/layered-motion.pipe'),
    'utf8',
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
  const objectId = result.objects.actor
  const stripId = result.stripIds[1]
  const tracks = () =>
    page.evaluate(
      async (objectId) =>
        (await window.takeoverHost.api.animationStrips.list({objectId})).tracks,
      objectId,
    )
  const layers = await tracks()
  expect(layers).toHaveLength(2)
  expect(layers[1]).toMatchObject({
    blend: 'additive',
    influence: 0.45,
    strips: [{influence: 0.8, blendInMs: 250, blendOutMs: 300}],
  })
  const keys = await page.evaluate(
    async ({objectId, stripId}) =>
      (
        await window.takeoverHost.api.actions.get({
          objectId,
          stripId,
          channel: {kind: 'bone', boneName: 'mixamorigHips'},
        })
      ).channels[0].keys,
    {objectId, stripId},
  )
  expect(keys[0]).toMatchObject({
    interpolation: 'bezier',
    handles: [0.3, 0, 0.7, 1],
  })
  await page.evaluate(
    (objectId) => window.takeoverHost.api.selection.selectObject({objectId}),
    objectId,
  )
  const expand = page.getByTitle('Expand timeline', {exact: true})
  if (await expand.isVisible()) await expand.click()
  const spans = page.locator('.cs-strip-row-span')
  await expect(spans).toHaveCount(2)
  const overlay = spans.filter({has: page.locator('[data-strip-fades]')})
  await overlay.click()
  const sidebar = page.locator('[data-studio-strip-properties]')
  await sidebar.getByRole('button', {name: 'Mute', exact: true}).click()
  await expect.poll(async () => (await tracks())[1].mute).toBe(true)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(tracks).toEqual(layers)
  await overlay.click({button: 'right'})
  await page.getByRole('menuitem', {name: 'Edit action'}).click()
  await expect(page.locator('.cs-action-timeline')).toBeVisible()
  await expect(
    page.getByRole('button', {name: 'Next keyframe', exact: true}),
  ).toBeVisible()
})

test('A123 pose sessions support constrained FK, mirrored preview, cancellation and Pipe commit', async ({
  page,
}) => {
  const objectId = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const {objects} = await api.pipe.execute({script: 'actor=model("Male")'})
    return objects.actor
  })
  const state = () =>
    page.evaluate(() =>
      JSON.stringify(window.takeoverHost.getCommittedSceneState()),
    )
  const previous = await state()
  await page.evaluate(
    (objectId) => window.takeoverHost.api.poses.session.start({objectId}),
    objectId,
  )
  await page
    .getByRole('button', {name: 'Forward kinematics (FK)'})
    .click({timeout: 15000})
  const edited = await page.evaluate(async () => {
    const rig = window.takeoverHost.api.poses.session
    const settings = await rig.getSettings()
    const {joints} = await rig.listFkJoints()
    const joint = joints.find((j) => j.jointId === 'armL')!
    await rig.setSettings({limits: true})
    await rig.setFkRotation({
      jointId: joint.jointId,
      quaternion: {x: 0, y: 0, z: 0.2, w: Math.sqrt(0.96)},
    })
    await rig.mirror({direction: 'leftToRight'})
    const after = await rig.listFkJoints()
    await rig.cancel()
    return {settings: settings.settings, joints, after: after.joints}
  })
  expect(edited.settings.mode).toBe('fk')
  for (const side of ['armL', 'armR']) {
    expect(
      edited.after.find((j) => j.jointId === side)?.quaternion,
    ).not.toEqual(edited.joints.find((j) => j.jointId === side)?.quaternion)
  }
  await expect.poll(state).toBe(previous)
  await page.evaluate(async (objectId) => {
    const api = window.takeoverHost.api
    const script =
      'actor=object(' +
      JSON.stringify(objectId) +
      ') | fk("armL",[0,0,.2,.98],limits=true) | mirror_pose("leftToRight")'
    try {
      await api.pipe.execute({script})
    } catch (e) {
      throw new Error(
        String(e) + JSON.stringify((e as {details: unknown}).details),
      )
    }
  }, objectId)
  await expect.poll(state).not.toBe(previous)
})

test('A456 mask presets isolate the legs, custom picking and lane dragging are undoable', async ({
  page,
}) => {
  const script = await readFile(
    resolve(__dirname, '../../pipe/masked-motion.pipe'),
    'utf8',
  )
  await page.waitForFunction(
    async () =>
      (await window.takeoverHost.api.assets.list({kind: 'animation'})).some(
        (a) => a.name === 'Mixamo Male Injured - Injured Wave Idle',
      ),
    undefined,
    {timeout: 30000},
  )
  const {actor, stripId} = await page.evaluate(async (script) => {
    const {api} = window.takeoverHost
    const {objects, stripIds} = await api.pipe.execute({script})
    await api.selection.selectObject({objectId: objects.actor})
    return {actor: objects.actor, stripId: stripIds[1]}
  }, script)
  const tracks = () =>
    page.evaluate(
      async (objectId) =>
        (await window.takeoverHost.api.animationStrips.list({objectId})).tracks,
      actor,
    )
  const original = await tracks()
  expect(original[1].strips[0].mask).toBe('right_arm')
  const ankles = () => page.evaluate((id) => window.takeoverAnkles(id), actor)
  const masked = await ankles()
  expect(masked).toHaveLength(2)
  await page.evaluate(
    async ({objectId, stripId}) => {
      const {api} = window.takeoverHost
      await api.animationStrips.setStripBlend({objectId, stripId, influence: 0})
      await api.sequence.seek({position: 1.6})
    },
    {objectId: actor, stripId},
  )
  await expect
    .poll(ankles)
    .toEqual(masked!.map((p) => p.map((x) => expect.closeTo(x, 4))))
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(tracks).toEqual(original)
  const expand = page.getByTitle('Expand timeline', {exact: true})
  if (await expand.isVisible()) await expand.click()
  const layer = page.locator(
    '[data-strip-track-id="' + original[1].id + '"] .cs-strip-row-span',
  )
  await layer.click()
  const side = page.locator('[data-studio-strip-properties]')
  const choose = side.locator('[data-name="boneMask"]')
  await expect(choose).toHaveAttribute('data-value', 'right_arm')
  const fade = side.getByRole('switch', {name: 'Auto crossfade'})
  await fade.click()
  await expect(fade).toBeChecked()
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect(fade).not.toBeChecked()
  await choose.click()
  await page.getByRole('option', {name: 'Custom', exact: true}).click()
  await side.locator('[data-mask-picker]').click()
  const joint = page.locator('[data-mask-bone="mixamorigRightArm"]')
  await expect(joint).toBeVisible()
  await expect(page.locator('.cs-context-status')).toContainText(
    'Pick bones in viewport',
  )
  expect(
    await page.evaluate(
      async () =>
        (
          await window.takeoverHost.api.pipe.validate({
            script: 'inspect_context()',
          })
        ).context,
    ),
  ).toMatchObject({busy: true, tool: 'animation.mask.pick'})
  await joint.click({timeout: 5000})
  await expect
    .poll(async () => (await tracks())[1].strips[0].mask)
    .toEqual({weights: {mixamorigRightArm: 1}})
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-bone-mask-overlay]')).toHaveCount(0)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(tracks).toEqual(original)
  const dest = await page.evaluate(
    async (objectId) =>
      (
        await window.takeoverHost.api.animationStrips.createTrack({
          objectId,
          kind: 'bone',
        })
      ).trackId,
    actor,
  )
  const destination = page.locator('[data-strip-track-id="' + dest + '"]')
  await expect(destination).toBeVisible()
  const sourceBox = (await layer.boundingBox())!
  const destBox = (await destination.boundingBox())!
  const x = sourceBox.x + sourceBox.width * 0.33
  await page.mouse.move(x, sourceBox.y + sourceBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(x + 12, destBox.y + destBox.height / 2, {steps: 8})
  await page.mouse.up()
  await expect.poll(async () => (await tracks())[2].strips[0]?.id).toBe(stripId)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  await expect.poll(async () => (await tracks()).slice(0, 2)).toEqual(original)
})

test('A456 batch editing and F-curves share a live object strip', async ({
  page,
}) => {
  const {objectId, stripId} = await page.evaluate(async () => {
    const {api} = window.takeoverHost
    const {objects} = await api.pipe.execute({script: 'actor=model("Male")'})
    const objectId = objects.actor
    const {stripId} = await api.animationStrips.insert({
      objectId,
      startMs: 0,
      sourceOutMs: 2000,
      objectChannels: ['scale'],
    })
    const script =
      'actor=object(' +
      JSON.stringify(objectId) +
      ')' +
      ' | action_key("scale",0,[1,1,1],strip="' +
      stripId +
      '")' +
      ' | action_key("scale",1,[2,3,4],strip="' +
      stripId +
      '")' +
      ' | action_copy_keys([["scale",0],["scale",1]],.5,strip="' +
      stripId +
      '")' +
      ' | action_component("scale",.5,"scale.x",1.5,strip="' +
      stripId +
      '")' +
      ' | action_component_curve("scale",0,"scale.x","hold",strip="' +
      stripId +
      '")'
    await api.pipe.execute({script})
    await api.selection.selectObject({objectId})
    return {objectId, stripId}
  })
  const details = () =>
    page.evaluate(
      async ({objectId, stripId}) =>
        window.takeoverHost.api.actions.get({
          objectId,
          stripId,
          channel: {kind: 'scale'},
          timeMs: 250,
        }),
      {objectId, stripId},
    )
  expect((await details()).sample.x).toBeCloseTo(1)
  const expand = page.getByTitle('Expand timeline', {exact: true})
  if (await expand.isVisible()) await expand.click()
  await page.locator('.cs-strip-row-span').click({button: 'right'})
  await page.getByRole('menuitem', {name: 'Edit action'}).click()
  const action = page.locator('.cs-action-timeline')
  const keys = action.locator('.ae-lane .ae-key')
  await expect(keys).toHaveCount(4)
  await keys.nth(1).click()
  await keys.nth(2).click({modifiers: ['Shift']})
  await expect(action.getByRole('status')).toContainText('2 selected')
  await page.keyboard.press('Delete')
  await expect(keys).toHaveCount(2)
  await action.getByRole('button', {name: /undo/i}).click()
  await expect(keys).toHaveCount(4)
  await keys.nth(1).click()
  const frame = page.getByRole('spinbutton', {name: 'Keyframe number'})
  await expect(frame).toHaveCSS('height', '26px')
  await expect(frame).toHaveValue('15')
  await frame.fill('12')
  await frame.press('Escape')
  await expect(frame).toHaveValue('15')
  await frame.fill('12')
  await frame.press('Enter')
  await expect
    .poll(async () => (await details()).channels[0].keys[1].timeMs)
    .toBeCloseTo(400)
  await action.getByRole('button', {name: /undo/i}).click()
  await expect
    .poll(async () => (await details()).channels[0].keys[1].timeMs)
    .toBeCloseTo(500)
  await keys.first().click()
  await action.getByRole('button', {name: 'Graph editor'}).click()
  const graph = action.locator('.db-action-graph')
  await expect(graph.locator('[data-curve]').first()).toBeVisible()
  await graph.getByRole('button', {name: 'Bézier', exact: true}).click()
  const out = graph.locator('[data-graph-handle="out"]').first()
  await expect(out).toBeVisible()
  await out.scrollIntoViewIfNeeded()
  const beforeDrag = await out.getAttribute('cx')
  const b = (await out.boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + 12, b.y - 10, {steps: 4})
  await page.mouse.up()
  await expect(out).not.toHaveAttribute('cx', beforeDrag!)
  await expect(
    page.getByRole('button', {name: 'Apply and return'}),
  ).toHaveCount(0)
  const live = await details()
  expect(live.sample.x).not.toBeCloseTo(1)
  await page
    .locator('.cs-action-inspector')
    .getByRole('button', {name: 'Back', exact: true})
    .click()
  await expect(action).toHaveCount(0)
  const edited = await details()
  expect(edited.sample).toEqual(live.sample)
  expect(
    edited.channels[0].keys[0].componentCurves['scale.x'].interpolation,
  ).toBe('bezier')
  expect(edited.sample.x).not.toBeCloseTo(1)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  expect((await details()).sample.x).not.toBeCloseTo(edited.sample.x)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  expect((await details()).sample.x).toBeCloseTo(1)
})

test('A7-A12 motion tools edit a live rig, sample a transition and bake editable keys', async ({
  page,
}) => {
  await page.waitForFunction(async () =>
    (await window.takeoverHost.api.assets.list({kind: 'animation'})).some(
      (a) => a.name === 'Mixamo Locomotion - Walking',
    ),
  )
  const setup = await page.evaluate(async () => {
    const api = window.takeoverHost.api
    const result = await api.pipe.execute({
      script: [
        'length(3)',
        'seek(0)',
        'actor=model("Male")',
        'actor | auto_key(action="enable") | pose_status()',
        'actor | keyframe("position.x",0,0) | keyframe("position.x",1,1) | linear("position.x") | display_path(action="show")',
        'actor | animate("Mixamo Locomotion - Walking") | animate("Mixamo Locomotion - Walking",start=1.1)',
      ].join('\n'),
    })
    return {
      objectId: result.objects.actor,
      ids: result.stripIds,
      status: result.motion?.[1].data,
    }
  })
  expect(setup.status).toMatchObject({enabled: true, positions: []})
  const {objectId, ids} = setup
  const path = await page.evaluate(async (objectId) => {
    const {motion} = window.takeoverHost.api
    await motion.autoKey({objectId, action: 'disable'})
    const moved = await motion.movePoint({
      objectId,
      position: 1,
      value: {x: 1.5},
    })
    await motion.pathDisplay({objectId, action: 'hide'})
    await motion.contact({
      objectId,
      action: 'add',
      limb: 'rightHand',
      startMs: 300,
      endMs: 700,
      fadeMs: 100,
    })
    return {
      path: moved.data,
      contacts: (await motion.contacts({objectId})).data,
    }
  }, objectId)
  expect(path.contacts.contacts).toHaveLength(1)
  expect(path.path.keys).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        position: 1,
        value: expect.objectContaining({x: 1.5}),
      }),
    ]),
  )
  await expect
    .poll(async () =>
      page.evaluate(
        async ({objectId, ids}) => {
          const api = window.takeoverHost.api
          try {
            return (
              await api.motion.align({
                objectId,
                fromStripId: ids[0],
                toStripId: ids[1],
                blendMs: 150,
              })
            ).data.blendMs
          } catch (e) {
            if (String(e).includes('not ready')) return null
            throw e
          }
        },
        {objectId, ids},
      ),
    )
    .toBe(150)
  const baked = await page.evaluate(async (objectId) => {
    const {api} = window.takeoverHost
    const {data} = await api.motion.bake({objectId, fps: 12})
    const stripId = data.stripIds[0]
    const script =
      'actor=object(' +
      JSON.stringify(objectId) +
      ') | refine_action(stripId=' +
      JSON.stringify(stripId) +
      ',operation="simplify",tolerance=0.001)'
    const plan = await api.pipe.validate({script})
    const result = await api.pipe.execute({
      script,
      expectedRevision: plan.revision,
    })
    return {data, refined: result.motion?.[0].data}
  }, objectId)
  expect(baked.data.frames).toBe(37)
  expect(baked.data.boneCount).toBeGreaterThan(0)
  expect(baked.refined).toMatchObject({operation: 'simplify'})
})

test('A7-A12 Pipe example follows a curve, layers a wave, contacts a platform and undoes the bake', async ({
  page,
}) => {
  const script = await readFile(
    resolve(__dirname, '../../pipe/contact-walk.pipe'),
    'utf8',
  )
  await page.waitForFunction(async () =>
    (await window.takeoverHost.api.assets.list({kind: 'animation'})).some(
      (a) => a.name === 'Mixamo Male Injured - Injured Wave Idle',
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
  expect(result.clipIds).toHaveLength(1)
  expect(result.motion?.[1].data.contacts).toMatchObject([
    {targetId: result.objects.platform, limb: 'rightHand'},
  ])
  const objectId = result.objects.actor
  const trackIds = () =>
    page.evaluate(
      async (objectId) =>
        (
          await window.takeoverHost.api.animationStrips.list({objectId})
        ).tracks.map((t) => t.id),
      objectId,
    )
  const before = await trackIds()
  expect(before).toHaveLength(2)
  await expect
    .poll(async () =>
      page.evaluate(async (objectId) => {
        const {api} = window.takeoverHost
        try {
          const output = await api.pipe.execute({
            script:
              'actor=object(' +
              JSON.stringify(objectId) +
              ') | bake_motion(fps=12)',
          })
          return output.motion?.[0].data.frames
        } catch (e) {
          if (String(e).includes('wait for the animation')) return null
          throw e
        }
      }, objectId),
    )
    .toBe(85)
  expect(await trackIds()).toHaveLength(4)
  await page.evaluate(() => window.takeoverHost.api.history.undo())
  expect(await trackIds()).toEqual(before)
})

test('Scene Pipe creates and edits a semantic wall and preflights a follow-up', async ({
  page,
}) => {
  const script = await readFile(
    resolve(__dirname, '../../../examples/pipe/wall-door.pipe'),
    'utf8',
  )
  const result = await page.evaluate(async (script) => {
    const {api} = window.takeoverHost
    const plan = await api.pipe.validate({script})
    const output = await api.pipe.execute({
      script,
      expectedRevision: plan.revision,
    })
    const objectId = output.objects.wall
    const inspection = await api.modeling.inspect({objectId})
    const followup = `wall = object("${objectId}") | resize("opening01","width",1.4)`
    const preflight = await api.pipe.validate({script: followup})
    return {plan, output, inspection, preflight}
  }, script)
  expect(result.plan.modelingPlans?.[0]).toMatchObject({scope: 'scene'})
  expect(result.output.features?.[0]).toMatchObject({
    matches: [{owner: 'opening01'}],
  })
  expect(result.inspection.modifiers).toEqual(
    expect.arrayContaining([
      expect.objectContaining({id: 'opening01', width: 1.2}),
    ]),
  )
  expect(result.preflight.modelingPlans?.[0]).toMatchObject({
    scope: 'scene',
    targets: [result.output.objects.wall],
  })
})
