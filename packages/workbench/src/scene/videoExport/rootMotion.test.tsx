/*
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions":["node","node-addons"]}
 */

import {mkdirSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {bake, bakeObject, registerBakeSource} from '../animationTools/bake'
import {prepareActionSession} from '../animationStrips/actionSession'
import {getCoreTicker, val} from '@dreamerbird/core'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import type * as PrevisExporter from './previsExporter'
import {
  contact,
  registerContactModel,
  restoreContacts,
  solveAt,
} from '../animationTools/contact'
import theatre, {getProject, getWorkbenchSync, types} from '@dreamerbird/core'
import {IDBFactory} from 'fake-indexeddb'
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {
  AnimationClip,
  Bone,
  BoxGeometry,
  Group,
  Matrix4,
  Mesh,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Vector3,
  VectorKeyframeTrack,
} from 'three'
import {GLTFLoader, type GLTF} from 'three-stdlib'
import {TextDecoder, TextEncoder} from 'util'
import {
  getAnimationStripSnapshot,
  registerAnimationStripExport,
} from '../animationStrips/exportSession'
import type {AnimationStrip, AnimationTrack} from '../animationStrips/model'
import {
  animationTracksProp,
  removeAnimationStrip,
} from '../animationStrips/storage'
import {useAnimationStrips} from '../animationStrips/useAnimationStrips'
import {getLibrary} from '../assetLibrary/library'
import {rigIdOf} from '../assetLibrary/rig'
import {getPathMeta} from '../CameraPath'
import {characterPathPropConfig} from '../characterPaths'
import {addCharacterPathClip} from '../characterPaths/storage'
import {getPathsRegistry, removePathFromRegistry} from '../pathRegistry'
import {createPlacementTransform} from '../placementTransform'
import {getExportAnimationTime} from './exportAnimationClock'
import type {ExportRenderContext} from './exportRenderContext'

Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  indexedDB: new IDBFactory(),
  TextDecoder,
  TextEncoder,
})
// jsdom 20 predates AbortSignal.throwIfAborted, used by geometry validation.
AbortSignal.prototype.throwIfAborted ??= function () {
  if (this.aborted) throw this.reason
}
require('@dreamerbird/workbench/registration').registerStudio()
void theatre.init({workbench: true, usePersistentStorage: false})

// Intercept the draw after the seek, strip sampler, placement, IK and final matrix update.
const draw = jest.fn()
const encode = jest.fn()
jest.doMock('./sceneCapture', () => ({
  beginExportSceneState: () => () => {},
  ExportFrameRenderer: class {
    render() {
      draw()
      return new Uint8Array(4)
    }
    dispose() {}
  },
  encodePng: async () => new Blob(),
}))
jest.doMock('./videoEncoding', () => ({
  WebCodecsH264Writer: {
    create: async () => ({
      addFrame: encode,
      finish: async () => ({data: new Uint8Array(1), mimeType: 'video/mp4'}),
      abort() {},
    }),
  },
}))
const {startStillExport, startVideoExport} =
  require('./previsExporter') as typeof PrevisExporter

function character() {
  const pelvis = new Bone()
  pelvis.name = 'Hips'
  pelvis.position.y = 1
  const model = new Group().add(pelvis)
  const actor = new Group().add(model)
  actor.name = 'Actor'
  const ankles = ['Left', 'Right'].map((side) => {
    const hip = new Bone(),
      knee = new Bone(),
      ankle = new Bone()
    hip.name = side + 'UpLeg'
    knee.name = side + 'Leg'
    ankle.name = side + 'Foot'
    hip.position.x = side === 'Left' ? -0.1 : 0.1
    knee.position.set(0, -0.45, 0.12)
    ankle.position.set(0, -0.45, -0.12)
    pelvis.add(hip)
    hip.add(knee)
    knee.add(ankle)
    return ankle
  })
  return {actor, model, joints: [actor, pelvis, ...ankles]}
}

const first: AnimationStrip = {
  id: 'approach',
  assetId: 'Walk',
  startMs: 0,
  sourceInMs: 0,
  sourceOutMs: 1000,
  rootMotion: {mode: 'auto'},
}
const step: AnimationStrip = {
  ...first,
  id: 'step',
  assetId: 'Step',
  startMs: 1000,
  repeat: 2,
  rootMotion: {
    mode: 'auto',
    footPlacement: {mode: 'lock', surface: 'scene', lockSpace: 'surface'},
  },
}

let projectId = 0
async function setup(strips: AnimationStrip[], layers: AnimationTrack[] = []) {
  const project = getProject('root-motion-export-' + ++projectId)
  await project.ready
  const sheet = project.sheet('Scene')
  const object = sheet.object('Actor', {
    animationTracks: animationTracksProp,
    animationContacts: types.string('', {hidden: true}),
    ...characterPathPropConfig,
  })
  const studio = getWorkbenchSync(true)!
  studio.transaction(({set}) =>
    set(
      object.props.animationTracks,
      JSON.stringify({
        version: 2,
        tracks: [{id: 'legs', kind: 'bone', strips}, ...layers],
      }),
    ),
  )
  const {model, actor, joints} = character()
  const library = getLibrary()
  jest.spyOn(library, 'getEntry').mockImplementation(async (id) => ({
    id,
    kind: 'animation' as const,
    name: id,
    rig: rigIdOf(model),
    blobId: id,
    contentHash: id,
    duration: 1,
    createdAt: 0,
  }))
  jest.spyOn(library, 'getBlobUrl').mockImplementation(async (id) => id)
  jest
    .spyOn(GLTFLoader.prototype, 'loadAsync')
    .mockImplementation(async (name) => {
      if (name === 'Removed') throw new Error('missing file')
      return {
        scene: new Group(),
        animations: [
          new AnimationClip(name, 1, [
            new VectorKeyframeTrack(
              'Hips.position',
              [0, 1],
              [0, 1, 0, 0, 1, 0.2],
            ),
          ]),
        ],
      } as GLTF
    })
  const root = createRoot(document.createElement('div'))
  let layer!: ReturnType<typeof useAnimationStrips>
  const invalidate = () => {}
  function Register() {
    layer = useAnimationStrips(
      object,
      model,
      undefined,
      invalidate,
      'Actor',
      true,
    )
    return null
  }
  await act(async () => root.render(<Register />))
  const transform = createPlacementTransform()
  const floor = new Mesh(new BoxGeometry(1, 0.1, 1))
  const scene = new Scene().add(actor, floor)
  const sample = jest.fn((timeMs: number) => {
    const t = (timeMs - 1000) / 1000
    return new Matrix4()
      .makeRotationY(0.25 * t)
      .setPosition(t * 0.02, 0.05 * t, 0.2 + t * 0.1)
  })
  const {sequence} = sheet
  const advance = () => {
    const clock = getExportAnimationTime()
    const ms = (clock ?? sequence.position) * 1000
    const frame = layer.frameAt(
      ms,
      clock !== null,
      object.value.animationTracks,
    )
    frame.apply(() => {})
    transform(
      actor,
      object.value,
      frame.sampleObject(),
      frame.path,
      object.value.characterPathInfluence,
      true,
      true,
      frame.motion,
    )
    sample(ms).decompose(floor.position, floor.quaternion, floor.scale)
    scene.updateMatrixWorld(true)
    frame.feet?.(actor, new Set([floor]), undefined, new Map([[floor, sample]]))
  }
  const read = (nodes = joints) =>
    nodes.map((joint) => ({
      name: joint.name,
      position: new Vector3().setFromMatrixPosition(joint.matrixWorld),
      rotation: new Quaternion()
        .setFromRotationMatrix(joint.matrixWorld)
        .normalize(),
    }))
  const camera = new PerspectiveCamera()
  const context: ExportRenderContext = {
    scene,
    renderer: {} as never,
    advance,
    invalidate,
    getCamera: () => camera,
    getCanvasSize: () => ({width: 640, height: 360}),
    getFrameloop: () => 'demand',
    setFrameloop() {},
  }
  const args = {
    context,
    sequence,
    camera,
    options: {
      width: 640,
      height: 360,
      renderMode: 'styled',
      clayColor: '#D8D8D8',
      background: 'neutral',
    },
    fps: 4,
    range: {startMs: 1250, endMs: 2750},
  } as const
  return {
    args,
    model,
    actor,
    object,
    sheet,
    studio,
    advance,
    read,
    sample,
    floor,
    async dispose() {
      await act(async () => root.unmount())
      floor.geometry.dispose()
      if (!Array.isArray(floor.material)) floor.material.dispose()
    },
  }
}

afterEach(() => {
  draw.mockReset()
  encode.mockClear()
  jest.restoreAllMocks()
})

test('manual contact overrides automatic foot placement only inside its interval during export', async () => {
  const {args, object, actor, model, read, advance, dispose} = await setup([
    first,
    step,
  ])
  const unregister = registerContactModel('Actor', {
    object,
    instance: model,
    group: actor,
  })
  const goal = new Vector3(-0.1, 0.28, 0.35)
  try {
    contact(
      'Actor',
      {limb: 'leftFoot', point: goal, startMs: 1500, endMs: 2250},
      false,
    )
    const context = {
      ...args.context,
      advance() {
        restoreContacts(model)
        advance()
        solveAt(
          'Actor',
          (getExportAnimationTime() ?? args.sequence.position) * 1000,
        )
      },
    }
    const locked: number[] = []
    draw.mockImplementation(() => {
      const ms = args.sequence.position * 1000
      const ankle = read().find((j) => j.name === 'LeftFoot')!
      if (ankle.position.distanceTo(goal) < 0.001) locked.push(ms)
    })
    await startVideoExport({...args, context}).done
    expect(locked).toEqual([1500, 1750, 2000])
  } finally {
    unregister()
    await dispose()
  }
})

test('mid-stride still and video match reverse preview seeks across a loop, including a rotating support', async () => {
  const {args, object, read, advance, sample, floor, dispose} = await setup([
    first,
    step,
  ])
  const {sequence, context} = args
  const times = [1250, 1500, 1750, 2000, 2250, 2500]
  const validateSupport = jest.fn()
  const unregister = registerAnimationStripExport(
    {sheet: object.sheet},
    async () => ({
      state: {kind: 'legacy'},
      clips: new Map(),
      validatePaths: validateSupport,
    }),
  )
  try {
    const preview = new Map<number, ReturnType<typeof read>>()
    for (const ms of [...times].reverse()) {
      sequence.position = ms / 1000
      advance()
      context.scene.updateMatrixWorld(true)
      const joints = read()
      expect(joints[0]!.position.z).toBeCloseTo((0.2 * ms) / 1000, 5)
      const inverse = floor.matrixWorld.clone().invert()
      for (const ankle of joints.slice(2)) {
        const anchor = new Vector3(
          ankle.name === 'LeftFoot' ? -0.1 : 0.1,
          0.15,
          0,
        )
        expect(
          ankle.position.clone().applyMatrix4(inverse).distanceTo(anchor),
        ).toBeLessThanOrEqual(0.001)
        expect(ankle.rotation.angleTo(floor.quaternion)).toBeLessThanOrEqual(
          Math.PI / 1800,
        )
      }
      preview.set(ms, joints)
    }
    sequence.position = 0.625
    const captured: number[] = []
    sample.mockClear()
    draw.mockImplementation(() => {
      const ms = sequence.position * 1000
      captured.push(ms)
      expect(getAnimationStripSnapshot(object)?.clips.has('Walk')).toBe(true)
      const expected = preview.get(ms)!
      for (const [index, pose] of read().entries()) {
        const baseline = expected[index]!
        expect(pose.position.distanceTo(baseline.position)).toBeLessThanOrEqual(
          0.001,
        )
        expect(pose.rotation.angleTo(baseline.rotation)).toBeLessThanOrEqual(
          Math.PI / 1800,
        )
      }
    })
    await startStillExport({...args, timeMs: 2250}).done
    const result = await startVideoExport(args).done
    expect(result.durationMs).toBe(1500)
    expect(captured).toEqual([2250, ...times])
    expect(validateSupport.mock.calls).toEqual([[1000], [1000]])
    expect(encode).toHaveBeenCalledTimes(times.length)
    expect(sample.mock.calls.filter(([ms]) => ms === 1000)).toHaveLength(
      captured.length * 2,
    )
    expect(getAnimationStripSnapshot(object)).toBeUndefined()
    expect(sequence.position).toBe(0.625)
  } finally {
    unregister()
    await dispose()
  }
})

test.each([
  [{...first, assetId: 'Removed'}, 'Removed'],
  [{...first, sourceOutMs: 1100}, 'Walk'],
] as const)(
  'fails before encoding when an earlier contributor is unavailable: %j',
  async (prior, assetId) => {
    const {args, object, dispose} = await setup([
      prior,
      {...step, startMs: 1100},
    ])
    try {
      await expect(startVideoExport(args).done).rejects.toMatchObject({
        code: 'RESOURCE_LOAD_FAILED',
        details: {objectKey: 'Actor', assetId, stripId: 'approach'},
      })
      expect(draw).not.toHaveBeenCalled()
      expect(encode).not.toHaveBeenCalled()
      expect(getAnimationStripSnapshot(object)).toBeUndefined()
    } finally {
      await dispose()
    }
  },
)

test.each(['manual', 'speed', 'distance'] as const)(
  'preflights only path segments required by %s synchronization',
  async (synchronization) => {
    const {args, sheet, object, studio, advance, read, dispose} = await setup([
      {
        ...first,
        repeat: 3,
        rootMotion: {mode: 'auto', synchronization},
      },
    ])
    try {
      const a = {pathKey: 'Approach'},
        b = {pathKey: 'Main'}
      let previous!: ReturnType<typeof addCharacterPathClip>
      await act(async () => {
        studio.transaction(({set}) => {
          set(object.props.characterPathInfluence, 0.5)
          set(getPathsRegistry(sheet).props.list, JSON.stringify([a, b]))
          for (const {pathKey} of [a, b]) {
            set(
              getPathMeta(sheet, pathKey).props.points,
              JSON.stringify([
                {key: 'A', position: {x: 0, y: 0, z: 0}},
                {key: 'B', position: {x: 0, y: 0, z: 0.2}},
              ]),
            )
          }
        })
        previous = addCharacterPathClip(object, {
          pathKey: a.pathKey,
          startMs: 0,
          endMs: 1000,
          orient: true,
        })
        addCharacterPathClip(object, {
          pathKey: b.pathKey,
          startMs: 1000,
          endMs: 3000,
          orient: true,
        })
      })
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
      args.sequence.position = 1.75
      advance()
      args.context.scene.updateMatrixWorld(true)
      const preview = read()
      // At 50% influence the actor blends 350 mm travel and 75 mm on path B.
      expect(preview[0]!.position.z).toBeCloseTo(0.2125, 4)
      draw.mockImplementationOnce(() => expect(read()).toEqual(preview))
      await startStillExport({...args, timeMs: 1750}).done
      expect(draw).toHaveBeenCalledTimes(1)
      draw.mockClear()
      warn.mockClear()
      await act(async () => {
        removePathFromRegistry(sheet, a)
      })
      const task = startStillExport({...args, timeMs: 1750})
      if (synchronization === 'manual') {
        await task.done
        expect(draw).toHaveBeenCalledTimes(1)
        expect(warn).toHaveBeenCalledWith('[exports.rootMotion]', [
          expect.objectContaining({
            code: 'SPEED_MISMATCH',
            stripId: 'approach',
          }),
        ])
        return
      }
      await expect(task.done).rejects.toMatchObject({
        code: 'RESOURCE_LOAD_FAILED',
        details: {
          objectKey: 'Actor',
          pathId: previous.pathId,
          clipId: previous.id,
        },
      })
      expect(draw).not.toHaveBeenCalled()
    } finally {
      await dispose()
    }
  },
)

test('warns once for an unresolved root and preserves the preview fallback and saved settings', async () => {
  const {args, object, advance, read, dispose} = await setup([
    {...first, repeat: 3, rootMotion: {mode: 'auto', rootBone: 'Missing'}},
  ])
  try {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    const saved = object.value.animationTracks
    args.sequence.position = 1.25
    advance()
    args.context.scene.updateMatrixWorld(true)
    const preview = read()
    draw.mockImplementationOnce(() => expect(read()).toEqual(preview))
    const result = await startVideoExport(args).done
    expect(result?.warnings).toEqual(warn.mock.calls[0]?.[1])
    expect(draw).toHaveBeenCalledTimes(6)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith('[exports.rootMotion]', [
      expect.objectContaining({
        code: 'ROOT_UNRESOLVED',
        objectId: 'model:Actor',
        stripId: 'approach',
      }),
    ])
    expect(object.value.animationTracks).toBe(saved)
  } finally {
    await dispose()
  }
})

test.each([
  {mask: undefined, expectedTravel: 0.275},
  {mask: 'right_arm' as const, expectedTravel: 0.3},
])(
  'layer transitions ($mask) match reverse preview seeks in still and video exports despite an unavailable muted clip',
  async ({mask, expectedTravel}) => {
    const {args, object, advance, read, dispose} = await setup(
      [{...first, repeat: 3}],
      [
        {
          id: 'overlay',
          kind: 'bone',
          influence: 0.5,
          strips: [
            {
              ...step,
              mask,
              blendInMs: 500,
              blendOutMs: 500,
              rootMotion: {mode: 'inPlace'},
            },
          ],
        },
        {
          id: 'muted',
          kind: 'bone',
          mute: true,
          strips: [{...step, id: 'unavailable', assetId: 'Removed'}],
        },
      ],
    )
    try {
      const preview = new Map<number, ReturnType<typeof read>>()
      const times = [1250, 1500, 1750, 2000, 2250, 2500]
      for (const ms of [...times].reverse()) {
        args.sequence.position = ms / 1000
        advance()
        args.context.scene.updateMatrixWorld(true)
        preview.set(ms, read())
      }
      expect(preview.get(1500)![0]!.position.z).toBeCloseTo(expectedTravel, 5)
      draw.mockImplementation(() => {
        expect(getAnimationStripSnapshot(object)?.clips.has('Removed')).toBe(
          false,
        )
        expect(read()).toEqual(preview.get(args.sequence.position * 1000))
      })
      await startStillExport({...args, timeMs: 1500}).done
      await startVideoExport(args).done
      expect(draw).toHaveBeenCalledTimes(7)
    } finally {
      await dispose()
    }
  },
)

async function setupPathBake(overlay = first) {
  const fixture = await setup(
    [first, step],
    [
      {
        id: 'blend',
        kind: 'bone',
        influence: 0.25,
        strips: [{...overlay, id: 'overlay', repeat: 3}],
      },
    ],
  )
  const {studio, object, sheet} = fixture
  await act(async () => {
    const pathKey = 'Curve'
    studio.transaction(({set}) => {
      set(object.props.characterPathInfluence, 0.5)
      set(getPathsRegistry(sheet).props.list, JSON.stringify([{pathKey}]))
      set(
        getPathMeta(sheet, pathKey).props.points,
        JSON.stringify([
          {key: 'A', position: {x: 0, y: 0, z: 0}},
          {key: 'B', position: {x: 0.2, y: 0, z: 0.3}},
        ]),
      )
    })
    addCharacterPathClip(object, {
      pathKey,
      startMs: 0,
      endMs: 3000,
      orient: true,
    })
  })
  return fixture
}

test('bakes path, layer blending and foot IK into editable strips in one undo', async () => {
  const {args, object, sheet, model, actor, advance, read, dispose} =
    await setupPathBake()
  const {sequence} = sheet
  const solve = jest.fn()
  const restore = jest.fn()
  const unregister = registerBakeSource('Actor', {
    object,
    instance: model,
    group: actor,
    ready: () => true,
    prepare: () => restore,
    evaluate: advance,
    solve,
  })
  try {
    sequence.position = 1.75
    advance()
    args.context.scene.updateMatrixWorld(true)
    const before = read()
    const original = object.value.animationTracks
    expect(() => bake('Actor', {fps: 0}, false)).toThrow()
    expect(bake('Actor', {fps: 4}, true)).toMatchObject({
      boneCount: 7,
      stripIds: [],
    })
    expect(solve).not.toHaveBeenCalled()
    solve.mockImplementationOnce(() => {
      throw new Error('IK failed')
    })
    expect(() => bake('Actor', {fps: 4}, false)).toThrow('IK failed')
    expect(restore).toHaveBeenCalledTimes(1)
    expect(sequence.position).toBe(1.75)
    expect(object.value.animationTracks).toBe(original)
    const capture = jest.fn()
    const draft = bakeObject(object, 4, capture)
    expect(
      JSON.parse(capture.mock.calls[0][0]).layers.map(
        (layer: {id: string}) => layer.id,
      ),
    ).toEqual(draft.stripIds)
    expect(object.value.animationTracks).toBe(original)
    expect(() =>
      bake('Actor', {fps: 4}, false, () => {
        throw new Error('stale')
      }),
    ).toThrow('stale')
    expect(object.value.animationTracks).toBe(original)
    let ids: string[] = []
    await act(async () => {
      const guard = jest.fn()
      ids = bake('Actor', {fps: 4}, false, guard).stripIds
      expect(guard).toHaveBeenCalledWith()
      getCoreTicker().tick()
    })
    expect(ids).toHaveLength(2)
    expect(sequence.position).toBe(1.75)
    expect(restore).toHaveBeenCalledTimes(4)
    const open = await prepareActionSession(object, ids[1]!)
    const editor = open()
    expect(editor.getSnapshot().channels).toHaveLength(7)
    editor.exit()
    const check = () => {
      for (const [i, joint] of read().entries()) {
        expect(joint.position.distanceTo(before[i]!.position)).toBeLessThan(
          0.0001,
        )
        expect(joint.rotation.angleTo(before[i]!.rotation)).toBeLessThan(0.0001)
      }
    }
    advance()
    args.context.scene.updateMatrixWorld(true)
    check()
    draw.mockImplementationOnce(check)
    await startStillExport({...args, timeMs: 1750}).done
    expect(draw).toHaveBeenCalledTimes(1)
    await act(async () => {
      getWorkbench().undo()
      getCoreTicker().tick()
    })
    expect(object.value.animationTracks).toBe(original)
    await act(async () => {
      getWorkbench().redo()
      getCoreTicker().tick()
      for (const id of ids) removeAnimationStrip(object, id)
      getCoreTicker().tick()
    })
    const restored = JSON.parse(object.value.animationTracks)
    expect(restored.tracks).toEqual(JSON.parse(original).tracks)
    expect(restored.actions).toEqual([])
  } finally {
    unregister()
    await dispose()
  }
})

test('T6 full-sequence playback, baking and export agree through path, IK, seams and undo', async () => {
  // The top layer owns foot placement. Keep its IK active during the blend.
  const {args, object, model, actor, advance, read, dispose} =
    await setupPathBake({...first, rootMotion: step.rootMotion})
  const {sequence, context} = args
  const fps = 30
  const endMs = val(sequence.pointer.length) * 1000
  const last = Math.round((endMs * fps) / 1000)
  const frames = Array.from({length: last + 1}, (_, i) => i)
  const nodes: (Group | Bone)[] = [actor]
  model.traverse((node) => {
    if (node instanceof Bone) nodes.push(node)
  })
  const seek = (frame: number) => {
    sequence.position = frame / fps
    advance()
    context.scene.updateMatrixWorld(true)
    return read(nodes)
  }
  const unregister = registerBakeSource('Actor', {
    object,
    instance: model,
    group: actor,
    ready: () => true,
    prepare: () => () => {},
    evaluate: advance,
    // The fixture applies the runtime foot solver in advance().
    solve() {},
  })
  try {
    const original = object.value.animationTracks
    const preview = frames.map(seek)
    expect(nodes).toHaveLength(8)
    expect(preview[fps * 2]![0]!.position.x).toBeGreaterThan(0.01)
    const ankle = nodes.findIndex((node) => node.name === 'LeftFoot')
    expect(
      preview[fps * 2]![ankle]!.rotation.angleTo(
        preview[fps * 2]![0]!.rotation,
      ),
    ).toBeGreaterThan(0.01)

    const metrics: Array<{
      name: string
      value: number
      unit: string
      limit?: number
    }> = [
      {
        name: 'Sequence samples including endpoint',
        value: frames.length,
        unit: 'frames',
      },
      {name: 'Transforms per sample', value: nodes.length, unit: 'nodes'},
    ]
    type Pose = ReturnType<typeof read>
    function compare(
      name: string,
      baseline: Pose[],
      indices: number[],
      poses: Pose[],
      limit: number,
    ) {
      expect(poses).toHaveLength(indices.length)
      let mm = 0,
        deg = 0
      for (const [i, frame] of indices.entries()) {
        const reference = baseline[frame]!
        for (const [j, actual] of poses[i]!.entries()) {
          const expected = reference[j]!
          mm = Math.max(
            mm,
            1000 * actual.position.distanceTo(expected.position),
          )
          // atan2 preserves tiny angles and treats q and -q as the same pose.
          const delta = expected.rotation
            .clone()
            .invert()
            .multiply(actual.rotation)
          deg = Math.max(
            deg,
            (360 / Math.PI) *
              Math.atan2(
                Math.hypot(delta.x, delta.y, delta.z),
                Math.abs(delta.w),
              ),
          )
        }
      }
      metrics.push(
        {name: name + ' max position error', value: mm, unit: 'mm', limit},
        {
          name: name + ' max angular error',
          value: deg,
          unit: 'deg',
          limit: 0.1,
        },
      )
    }
    async function capture() {
      const poses: Pose[] = []
      const position = sequence.position
      draw.mockImplementation(() => {
        expect(sequence.position).toBeCloseTo(poses.length / fps, 8)
        poses.push(read(nodes))
      })
      encode.mockClear()
      await startVideoExport({...args, fps, range: {startMs: 0, endMs}}).done
      expect(encode).toHaveBeenCalledTimes(last)
      // The video range is half-open. Capture the final bake key as a still.
      await startStillExport({...args, timeMs: endMs}).done
      expect(sequence.position).toBe(position)
      return poses
    }
    const seams = [fps, fps * 2, fps * 3].flatMap((frame) => [
      frame + 1,
      frame - 1,
      frame,
      frame,
      last,
      0,
      frame,
    ])
    compare('Playback seeks', preview, seams, seams.map(seek), 0.1)
    const video = await capture()
    compare('Playback vs export', preview, frames, video, 0.1)
    await act(async () => {
      expect(bake('Actor', {fps}, false).frames).toBe(frames.length)
      getCoreTicker().tick()
    })
    expect(object.value.animationTracks).not.toBe(original)
    const baked = frames.map(seek)
    compare('Playback vs bake', preview, frames, baked, 1)
    compare('Baked seeks', baked, seams, seams.map(seek), 0.1)
    const bakedVideo = await capture()
    compare('Bake vs baked export', baked, frames, bakedVideo, 0.1)
    compare('Original vs baked export', video, frames, bakedVideo, 1)
    await act(async () => {
      getWorkbench().undo()
      getCoreTicker().tick()
    })
    expect(object.value.animationTracks).toBe(original)
    compare('Playback after undo', preview, frames, frames.map(seek), 0.1)
    const dir = process.env.SCENE_REPORT_DIR
    if (dir) {
      mkdirSync(dir, {recursive: true})
      writeFileSync(join(dir, 't6.json'), JSON.stringify(metrics, null, 2))
    }
    expect(
      metrics.filter(
        ({value, limit}) => limit !== undefined && !(value <= limit),
      ),
    ).toEqual([])
  } finally {
    unregister()
    await dispose()
  }
}, 30000)
