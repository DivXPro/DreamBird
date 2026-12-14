import {expect, test, type Page} from '@playwright/test'
import type {RootState} from '@react-three/fiber'
import type {BufferAttribute, Mesh, MeshStandardMaterial} from 'three'
import {captureFailedModel, attachJSON} from '../devEnv/modeling-evidence'

test.afterEach(captureFailedModel)

const fixture = '/src/testFixtures/takeover.html?modeling&bake'
type WallSample = {
  height: number
  volume: number
  uuid: string
  version: number
  origin: number[]
  extent: number[]
  color: string
}

declare global {
  interface Window {
    measureWall(): WallSample
  }
}

async function open(page: Page) {
  await page.goto(fixture)
  await page.waitForFunction(() => Boolean(window.takeoverHost))
  await page.evaluate(() => window.takeoverHost.api.ready)
  await expect(page.locator('.cs-first-screen')).toHaveCount(0, {
    timeout: 60_000,
  })
}

async function createWall(page: Page) {
  await open(page)
  return page.evaluate(async () => {
    const {modeling, paths} = window.takeoverHost.api
    const wall = await modeling.create({
      name: 'Doorway',
      base: {
        kind: 'box',
        id: 'box',
        size: [4, 3, 0.25],
        anchor: 'bottomCenter',
      },
    })
    await modeling.apply({
      objectId: wall.objectId,
      expectedRevision: wall.revision,
      expectedInputHash: wall.inputHash,
      ops: [
        {
          op: 'append',
          modifier: {
            kind: 'rectOpening',
            id: 'opening01',
            enabled: true,
            face: {owner: 'box', role: 'front', cardinality: 'one'},
            centerX: 0,
            bottom: 0,
            height: 2.25,
            width: 1,
          },
        },
      ],
    })
    const {pathId} = await paths.createPreset({preset: 'circle'})
    return {objectId: wall.objectId, pathId}
  })
}

// Use the existing camera-path test hook to read the actual R3F scene. Compute
// the signed volume from indexed triangles independently of the model document.
async function observeWall(page: Page, pathId: string) {
  await page.waitForFunction((key) => {
    const paths = (
      window as typeof window & {
        __cameraPathLines?: Record<
          string,
          {pathRoot: {__r3f: {root: {getState(): RootState}}}}
        >
      }
    ).__cameraPathLines
    const scene = paths?.[key]?.pathRoot.__r3f.root.getState().scene
    const wall = scene?.getObjectByName('body') as Mesh | undefined
    if (!wall?.visible || !wall.geometry.index) return false
    window.measureWall = () => {
      const {geometry, matrixWorld} = wall
      wall.updateWorldMatrix(true, false)
      const position = geometry.getAttribute('position') as BufferAttribute
      const index = geometry.index!
      const a = wall.position.clone(),
        b = a.clone(),
        c = a.clone()
      let sixVolume = 0
      for (let i = 0; i < index.count; i += 3) {
        a.fromBufferAttribute(position, index.getX(i))
        b.fromBufferAttribute(position, index.getX(i + 1))
        c.fromBufferAttribute(position, index.getX(i + 2))
        sixVolume += a.dot(b.cross(c))
      }
      const bounds = geometry.boundingBox!
      return {
        height: bounds.max.y - bounds.min.y,
        volume: sixVolume / 6,
        uuid: geometry.uuid,
        version: position.version,
        origin: a.setFromMatrixPosition(matrixWorld).toArray(),
        extent: bounds.clone().applyMatrix4(matrixWorld).getSize(a).toArray(),
        color: (wall.material as MeshStandardMaterial).color.getHexString(),
      }
    }
    return true
  }, pathId.slice('path:'.length))
}

test('M4 V08 exact wall volume over 48 linear frames and cancellation restores the playhead', async ({
  page,
}) => {
  const {objectId, pathId} = await createWall(page)
  await page.evaluate(async (objectId) => {
    const {sequence, keyframes} = window.takeoverHost.api
    await sequence.setLength({length: 2})
    const propPath = ['modelingParams', 'height']
    await keyframes.set({objectId, propPath, at: 0, value: 3})
    await keyframes.set({objectId, propPath, at: 2, value: 4})
    // FPS and curve handles are project settings with no Agent setter.
    // This fixture contains exactly one keyed property.
    const state = structuredClone(window.takeoverHost.getCommittedSceneState())
    for (const sheet of Object.values(state.sheetsById)) {
      if (sheet?.sequence) sheet.sequence.subUnitsPerUnit = 24
    }
    sessionStorage.setItem(
      'takeover-modeling',
      JSON.stringify(state, (key, value) =>
        key === 'handles' && Array.isArray(value) && value.length === 4
          ? [2 / 3, 2 / 3, 1 / 3, 1 / 3]
          : value,
      ),
    )
  }, objectId)
  await open(page)
  await observeWall(page, pathId)
  const frames = await page.evaluate(async (objectId) => {
    const {sequence, modeling} = window.takeoverHost.api
    const samples = []
    for (let frame = 0; frame < 48; frame++) {
      const time = await sequence.seekFrame({frame})
      const model = await modeling.inspect({objectId})
      if (model.base.kind !== 'box') throw Error('Expected wall')
      samples.push({
        frame: time.currentFrame,
        fps: time.fps,
        height: model.base.size[1],
        warnings: model.warnings,
        mesh: window.measureWall(),
      })
    }
    return samples
  }, objectId)
  await attachJSON(test.info(), 'wall-48-frames', frames)
  expect(frames).toHaveLength(48)
  for (const [frame, sample] of frames.entries()) {
    const h = 3 + frame / 48
    expect(sample).toMatchObject({frame, fps: 24, warnings: []})
    expect(sample.height).toBeCloseTo(h, 6)
    expect(sample.mesh.height).toBeCloseTo(h, 6)
    expect(sample.mesh.volume).toBeCloseTo(h - 0.5625, 6)
  }
  const cancelled = await page.evaluate(async () => {
    const {sequence, cameras, exports, jobs} = window.takeoverHost.api
    const camera = await cameras.create({fromCurrentView: true})
    await sequence.seekFrame({frame: 36})
    const job = await exports.startVideo({
      cameraId: camera.objectId,
      fps: 24,
      output: {width: 320, height: 180},
    })
    let status = await jobs.get(job)
    while (status.state === 'running' && status.progress === 0) {
      await new Promise((resolve) => setTimeout(resolve, 5))
      status = await jobs.get(job)
    }
    if (status.state !== 'running') throw Error(JSON.stringify(status))
    return (await jobs.cancel(job)).state
  })
  expect(cancelled).toBe('cancelled')
  await expect
    .poll(() =>
      page.evaluate(() => window.takeoverHost.api.sequence.getState()),
    )
    .toMatchObject({playing: false, currentFrame: 36})
  await expect
    .poll(() => page.evaluate(() => window.measureWall().height))
    .toBeCloseTo(3.75, 6)
})

test('M4 V09 a wall, baked GLB, IK character and path camera share the same scene and video', async ({
  page,
}) => {
  const wall = await createWall(page)
  const result = await page.evaluate(async ({objectId, pathId}) => {
    const {
      modeling,
      assets,
      cameras,
      selection,
      jobs,
      models,
      poses,
      exports,
      scene,
    } = window.takeoverHost.api
    async function finish(job: {jobId: string}) {
      let status = await jobs.get(job)
      while (status.state === 'running') {
        await new Promise((resolve) => setTimeout(resolve, 25))
        status = await jobs.get(job)
      }
      if (status.state !== 'succeeded') throw Error(JSON.stringify(status))
      return status.result
    }
    const baked = (await finish(
      await modeling.bakeAsset({objectId, frame: 0, name: 'Static doorway'}),
    )) as {assetId: string}
    const copy = await models.create({
      assetId: baked.assetId,
      position: {x: 5, y: 0, z: 0},
    })
    const male = (await assets.list({kind: 'model'})).find(
      (entry) => entry.name === 'Male',
    )
    if (!male) throw Error('Missing catalog character')
    const actor = await models.create({
      assetId: male.id,
      position: {x: 0, y: 0, z: 1},
    })
    const camera = await cameras.create({fromCurrentView: true})
    const shot = {objectId: camera.objectId}
    await cameras.bindPath({
      ...shot,
      pathId,
      progressMode: 'independent',
      progress: 0.25,
    })
    await poses.session.start({objectId: actor.objectId})
    const hand = (await poses.session.listIkPoints()).points.find(
      (point) => point.pointId === 'armL',
    )
    if (!hand) throw Error('Missing left hand IK control')
    const moved = await poses.session.setIkTarget({
      pointId: hand.pointId,
      position: {...hand.position, y: hand.position.y + 0.15},
    })
    await poses.session.commit()
    const picked = []
    for (const id of [copy.objectId, actor.objectId, objectId]) {
      await selection.selectObject({objectId: id})
      picked.push((await selection.get()).objectIds.includes(id))
    }
    const video = (await finish(
      await exports.startVideo({
        cameraId: camera.objectId,
        fps: 24,
        range: {startMs: 0, endMs: 125},
        output: {width: 320, height: 180},
      }),
    )) as {size: number}
    const {objects} = await scene.getSnapshot()
    return {
      dy: moved.point.position.y - hand.position.y,
      picked,
      bytes: video.size,
      mounted: [objectId, actor.objectId, copy.objectId].map(
        (id) => objects.find((o) => o.id === id)?.mounted,
      ),
      path: await cameras.getPath(shot),
      warnings: (await modeling.inspect({objectId})).warnings,
    }
  }, wall)
  expect(result.dy).toBeGreaterThan(0.01)
  expect(result.picked).toEqual([true, true, true])
  expect(result.mounted).toEqual([true, true, true])
  expect(result.path).toMatchObject({
    status: 'bound',
    pathId: wall.pathId,
    progress: 0.25,
  })
  expect(result.warnings).toEqual([])
  expect(result.bytes).toBeGreaterThan(0)
})

test('M4 V10 a nonuniformly scaled wall retains its pivot and mesh across material and camera edits', async ({
  page,
}) => {
  const {objectId, pathId} = await createWall(page)
  await observeWall(page, pathId)
  const read = () => page.evaluate(() => window.measureWall())
  const before = await read()
  await page.evaluate(async (objectId) => {
    const {objects, selection} = window.takeoverHost.api
    await objects.update({
      objectId,
      props: {position: {x: 1, y: 2, z: 3}, scale: {x: 2, y: 0.5, z: 3}},
    })
    await selection.selectObject({objectId})
  }, objectId)
  const placement = {
    origin: [1, 2, 3],
    extent: [8, 1.5, 0.75],
    uuid: before.uuid,
  }
  await expect.poll(read).toMatchObject({...placement, version: before.version})
  const width = page.locator('input[name=cutWidth]')
  await expect(width).toHaveValue('1 m')
  await width.scrollIntoViewIfNeeded()
  const box = (await width.boundingBox())!
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 40, y, {steps: 10})
  await page.mouse.up()
  await expect(width).not.toHaveValue('1 m')
  await expect(width).toHaveJSProperty('readOnly', false)
  const inspected = await page.evaluate(
    (objectId) => window.takeoverHost.api.modeling.inspect({objectId}),
    objectId,
  )
  const meters = Number(
    inspected.modifiers.find((m) => m.id === 'opening01')?.width,
  )
  expect(meters).toBeGreaterThan(1)
  const edited = await read()
  expect(edited.version).toBeGreaterThan(before.version)
  expect(edited.volume).toBeCloseTo(3 - meters * 0.5625, 6)
  expect(edited).toMatchObject(placement)
  const hash = await page.evaluate(async (objectId) => {
    const {materials, cameras, modeling} = window.takeoverHost.api
    const [slot] = await materials.list({objectId})
    await materials.update({
      objectId,
      slotId: slot!.slotId,
      values: {color: '#336699'},
    })
    const first = await cameras.create({fromCurrentView: true})
    const second = await cameras.create({fromCurrentView: true})
    for (const shot of [first, second])
      await cameras.setActive({objectId: shot.objectId})
    return (await modeling.inspect({objectId})).inputHash
  }, objectId)
  expect(hash).toBe(inspected.inputHash)
  await expect.poll(read).toEqual({...edited, color: '336699'})
})
