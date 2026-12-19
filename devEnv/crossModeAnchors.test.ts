import {editCatalog} from '../examples/playground/src/editCatalog'
import {jointScene} from '../examples/playground/src/editScene'
import type {SharedDomainContext} from '../packages/workbench/src/scene/collaboration/domainTexture'
import {anchorGlbFixture} from '../packages/workbench/src/scene/collaboration/anchorGlbFixture'
import {geometryId} from '../packages/workbench/src/scene/modeling/geometryId'
import {createDelegatedAgentApi} from '../packages/workbench/src/scene/agent/delegatedAgent'
import {bindEdit} from '../packages/workbench/src/scene/agent/editCommands'
import {createSharedAuthority} from '../packages/workbench/src/scene/collaboration/authority'
import {createSharedClient} from '../packages/workbench/src/scene/collaboration/client'
import {applySharedEdits} from '../packages/workbench/src/scene/collaboration/domain'
import {projectAssets} from '../packages/workbench/src/scene/collaboration/domainAssets'
import {domainFixture} from '../packages/workbench/src/scene/collaboration/domainFixture'
import {readScene} from '../packages/workbench/src/scene/collaboration/domainScene'
import {createLocalEditClient} from '../packages/workbench/src/scene/collaboration/localEditClient'
import {modelCommand} from '../packages/workbench/src/scene/collaboration/projectModels'
import type {SharedActor} from '../packages/workbench/src/scene/collaboration/shared'
import {acceptsSharedOperation} from '../packages/workbench/src/scene/collaboration/sharedUiAccess'

const scene = 'cross-mode'
const objectId = 'anchor:Child'
const parent = 'bone:Imported#head'
const domainContext = {models: new Set(['figure'])}
const bind = (target: string, at: number) =>
  bindEdit(objectId, {operation: 'anchor_parent', args: [target, at]})

// A real one-second clip, with the head moving linearly along the z axis.
function motion(distance: number) {
  const json = JSON.stringify({
    asset: {version: '2.0'},
    scenes: [{nodes: [0]}],
    nodes: [{name: 'Head'}],
    buffers: [{byteLength: 32}],
    bufferViews: [{buffer: 0, byteLength: 32}],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 2,
        type: 'SCALAR',
        min: [0],
        max: [1],
      },
      {
        bufferView: 0,
        byteOffset: 8,
        componentType: 5126,
        count: 2,
        type: 'VEC3',
      },
    ],
    animations: [
      {
        channels: [{sampler: 0, target: {node: 0, path: 'translation'}}],
        samplers: [{input: 0, output: 1}],
      },
    ],
  })
  const bytes = new TextEncoder().encode(
    json.padEnd(Math.ceil(json.length / 4) * 4),
  )
  const glb = new ArrayBuffer(bytes.length + 60)
  new Uint32Array(glb, 0, 5).set([
    0x46546c67,
    2,
    glb.byteLength,
    bytes.length,
    0x4e4f534a,
  ])
  new Uint8Array(glb, 20).set(bytes)
  new Uint32Array(glb, bytes.length + 20, 2).set([32, 0x004e4942])
  new Float32Array(glb, bytes.length + 28).set([0, 1, 0, 2, 0, 0, 2, distance])
  const upload = new Uint8Array(glb)
  return bindEdit('animation-' + geometryId(upload), {
    operation: 'import_asset',
    args: ['Move ' + distance, 'third-party', 1000000, 0, 1],
    upload,
  })
}

function setup() {
  const model = modelCommand({
    glb: anchorGlbFixture(),
    name: 'Imported',
    rig: 'third-party',
    boneCount: 2,
    vertexCount: 3,
  })
  const {state} = applySharedEdits(
    domainFixture(),
    [
      bindEdit(model.uid, model),
      bindEdit('imported', {
        operation: 'place_model',
        args: [model.uid, [0, 0, 0]],
        options: {name: 'Imported'},
      }),
      bindEdit(objectId, {operation: 'anchor_create', args: [[2, 3, 4]]}),
    ],
    domainContext,
  )
  return {state, model}
}

function movingModel() {
  const {model, state: initial} = setup()
  const {objects} = readScene(initial)
  // Move the existing one-second linear action to the uploaded model.
  objects.Imported = {animationTracks: objects.Film.animationTracks}
  delete objects.Film.animationTracks
  return {model, initial}
}

function stage() {
  const {model, initial} = movingModel()
  const animations = [motion(1), motion(3)]
  const {state} = applySharedEdits(
    initial,
    [
      ...animations,
      ...animations.flatMap((clip, i) => [
        bindEdit('imported', {
          operation: 'add_bone_track',
          args: ['track' + i],
        }),
        bindEdit('imported', {
          operation: 'insert_strip',
          args: ['track' + i, 'clip' + i, clip.uid, 0, 1000, 1],
        }),
      ]),
      bindEdit('imported', {
        operation: 'blend_track',
        args: ['track1'],
        options: {weight: 0.5},
      }),
    ],
    domainContext,
  )
  return {
    state,
    dependencies: [model, ...animations].map((item) => 'asset:' + item.uid),
  }
}

async function connect(
  state: unknown,
  mode: string,
  resources = ['*'],
  operations = ['anchor_parent'],
  context: SharedDomainContext = domainContext,
) {
  if (mode === 'local')
    return createLocalEditClient({
      scene,
      actorId: 'me',
      state,
      domainContext: context,
    })
  const authority = createSharedAuthority({
    scene,
    state,
    domainContext: context,
    now: () => 1,
    ttl: 30,
  })
  const actor: SharedActor =
    mode === 'agent'
      ? {
          scene,
          id: 'bot',
          session: 'bot',
          type: 'agent',
          delegation: {
            from: 'me',
            expires: 100,
            operations,
            resources,
            maxEdits: 2,
          },
        }
      : {scene, id: 'me', session: 'me', type: 'human'}
  const client = createSharedClient({
    transport: {
      async send(request) {
        return authority.handle(actor, request)
      },
    },
  })
  await client.join()
  return client
}

test.each(['local', 'shared', 'agent'])(
  '%s preserves world position when binding and releasing a moving imported model',
  async (mode) => {
    const {state} = stage()
    const client = await connect(state, mode)
    try {
      const snapshot = () => client.view().snapshot!
      expect(
        acceptsSharedOperation(
          client.view().status,
          objectId,
          'anchor_parent',
          snapshot().state,
        ),
      ).toBe(true)
      const api = mode === 'agent' ? createDelegatedAgentApi(client) : undefined
      if (api)
        await api.anchors.setParent({
          objectId,
          parent,
          at: 0.25,
          expectedRevision: 0,
        })
      else
        expect(await client.submit([bind(parent, 0.25)], 0)).toMatchObject({
          ok: true,
        })
      expect(readScene(snapshot().state).objects.Child).toMatchObject({
        parent,
        // Armature translation x=2 and scale=2. The blended head advances
        // (1+3)/2 units per second relative to that armature.
        position: {x: -0.125, y: -1.5, z: 1.5},
      })
      if (api)
        await api.anchors.clearParent({objectId, at: 0.75, expectedRevision: 1})
      else
        expect(await client.submit([bind('', 0.75)], 1)).toMatchObject({
          ok: true,
        })
      expect(readScene(snapshot().state).objects.Child).toMatchObject({
        parent: '',
        position: {x: 2.5, y: 3, z: 6},
      })
      expect(snapshot().revision).toBe(2)
    } finally {
      await client.close()
    }
  },
)

test('delegation requires geometry, both mixed clips, object action and pose', async () => {
  const {state, dependencies} = stage()
  await requireDependencies(state, parent, [
    ...dependencies,
    'action:travel',
    'pose:imported',
  ])
})

async function requireDependencies(
  state: unknown,
  target: string,
  dependencies: string[],
  context: SharedDomainContext = domainContext,
) {
  const {reads, writes} = applySharedEdits(state, [bind(target, 0.25)], context)
  expect(reads).toEqual(expect.arrayContaining(dependencies))
  for (const missing of [undefined, ...dependencies]) {
    const client = await connect(
      state,
      'agent',
      [...reads, ...writes].filter((id) => id !== missing),
      ['anchor_parent'],
      context,
    )
    try {
      const api = createDelegatedAgentApi(client)
      const result = api.anchors.setParent({
        objectId,
        parent: target,
        at: 0.25,
        expectedRevision: 0,
      })
      if (missing)
        await expect(result).rejects.toMatchObject({code: 'FORBIDDEN'})
      else await expect(result).resolves.toMatchObject({revision: 1})
      expect(client.view().snapshot!.revision).toBe(missing ? 0 : 1)
    } finally {
      await client.close()
    }
  }
}

test('a legacy animation reference also requires the project clip grant', async () => {
  const clip = motion(2)
  const {state} = applySharedEdits(setup().state, [clip], domainContext)
  readScene(state).objects.Imported.animation = clip.uid
  await requireDependencies(state, parent, ['asset:' + clip.uid])
})

test.each(['set', 'add_key'])(
  'gesture %s requires access to the referenced pose',
  async (action) => {
    const catalog = editCatalog()
    const context = {...catalog, models: catalog.registeredModels}
    const gesture = [...catalog.animationCatalog.gestures.values()].find(
      (entry) =>
        entry.name.endsWith('· 右手') || entry.name.endsWith('· Right Hand'),
    )!
    const value = JSON.stringify({kind: 'lib', id: gesture.id})
    const {state} = applySharedEdits(
      jointScene(),
      [
        bindEdit(objectId, {operation: 'anchor_create', args: [[2, 3, 4]]}),
        bindEdit('actor', {
          operation: 'gesture',
          args:
            action === 'set'
              ? [action, 'gestureR', value]
              : [action, 'gestureR', 'frame', 0.25, value],
        }),
      ],
      context,
    )
    await requireDependencies(
      state,
      'bone:Actor#handR',
      ['asset:' + gesture.id],
      context,
    )
  },
)

test.each(['local', 'shared', 'agent'])(
  '%s updates animation access on importing and deleting the only project clip',
  async (mode) => {
    const {state} = setup()
    const client = await connect(
      state,
      mode,
      ['*'],
      ['import_asset', 'delete_asset', 'insert_strip'],
    )
    try {
      const clip = motion(2)
      const canInsert = () =>
        acceptsSharedOperation(
          client.view().status,
          'imported',
          'insert_strip',
          client.view().snapshot?.state,
        )
      expect(canInsert()).toBe(false)
      expect(await client.submit([clip], 0)).toMatchObject({ok: true})
      await client.inspectFresh()
      expect(canInsert()).toBe(true)
      expect(
        await client.submit(
          [bindEdit(clip.uid, {operation: 'delete_asset', args: []})],
          1,
        ),
      ).toMatchObject({ok: true})
      await client.inspectFresh()
      expect(canInsert()).toBe(false)
    } finally {
      await client.close()
    }
  },
)

test.each(['local', 'shared', 'agent'])(
  '%s freezes camera aim at the release time on a mixed skeleton',
  async (mode) => {
    const camera = 'camera:Lens'
    // At 750 ms, the two layers place Head at (2.75, 6, 3), directly
    // along the camera's negative z axis. At 250 ms it is off axis.
    const {state} = applySharedEdits(
      stage().state,
      [
        bindEdit(camera, {
          operation: 'camera_create',
          args: [
            [2.75, 6, 12],
            [1, 1, 1],
          ],
        }),
      ],
      domainContext,
    )
    const client = await connect(state, mode, ['*'], ['camera'])
    try {
      const api = mode === 'agent' ? createDelegatedAgentApi(client) : undefined
      for (const [expectedRevision, target] of [parent, ''].entries()) {
        const at = target ? 0.25 : 0.75
        if (api)
          await api.cameras.setAimTarget({
            objectId: camera,
            target,
            at,
            expectedRevision,
          })
        else
          expect(
            await client.submit(
              [
                bindEdit(camera, {
                  operation: 'camera',
                  args: ['aimTarget', target, at],
                }),
              ],
              expectedRevision,
            ),
          ).toMatchObject({ok: true})
        const lens = readScene(client.view().snapshot!.state).objects.Lens
        expect(lens.aimTarget).toBe(target)
        if (!target) {
          const rotation = lens.rotation as {x: number; y: number; z: number}
          for (const axis of ['x', 'y', 'z'] as const)
            expect(rotation[axis]).toBeCloseTo(0, 8)
        }
      }
    } finally {
      await client.close()
    }
  },
)

test('a moving imported model also supports inline actions with no animation files', () => {
  const {initial} = movingModel()
  const {state} = applySharedEdits(
    initial,
    [bind('model:Imported', 0.25), bind('', 0.75)],
    domainContext,
  )
  expect(readScene(state).objects.Child.position).toEqual({x: 2.5, y: 3, z: 4})
})

test('a restored project with a damaged clip cannot bind using a cached matrix', () => {
  const {state} = stage()
  const edits = [bind(parent, 0.25)]
  expect(() => applySharedEdits(state, edits, domainContext)).not.toThrow()
  const clip = projectAssets(state).find(
    ({entry}) => entry.kind === 'animation',
  )
  if (!clip || !('modelBytes' in clip)) throw Error('Missing fixture clip')
  clip.modelBytes += 'x'
  expect(() => applySharedEdits(state, edits, domainContext)).toThrow()
  expect(readScene(state).objects.Child.parent).toBeFalsy()
})
