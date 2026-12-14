import {SaazBack} from '@dreamerbird/saaz'
import {registerStudio} from '@dreamerbird/studio/registration'
// This fixture has no other peers. Skip the background presence heartbeat
// and its 15-second expiry timer while keeping real transactions and history.
const presence = jest
  .spyOn(SaazBack.prototype, 'subscribe')
  .mockResolvedValue(() => {})
registerStudio()
import theatre, {
  getCoreTicker,
  getProject,
  getStudioSync,
  types as t,
} from '@dreamerbird/core'
import {
  globals,
  getCoreRafDriver,
} from '@dreamerbird/studio/integration-tests/sceneCoreFixtures'
import getStudio from '@dreamerbird/studio/getStudio'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {Matrix4, Mesh, Vector3} from 'three'
import {getRegistry, readRegistry} from '../PlacementManager'
import {
  appendEffect,
  box,
  decode,
  encode,
  initialSize,
  type Shape,
} from './document'
import {bindKernel, patchStart} from './kernel'
import {bindSolid} from './commands'
import {bindMesh} from './mesh'
import {faceSelection} from './selection'
import {ModelingRuntime} from './runtime'
import {meshParts} from './meshParts'
import {meshObjectCommand} from './meshObjects'

const studio = getStudio()!
void theatre.init({studio: true, usePersistentStorage: false})
afterAll(() => {
  getCoreRafDriver().stop?.()
  presence.mockRestore()
})
const solve = bindKernel(
  new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
  ),
)
const cube = solve(initialSize)
const source = {world: new Matrix4(), packet: cube, roles: [0]}
function replay(shape: Shape) {
  const restored = decode(encode(shape))
  expect(restored).toEqual(shape)
  return solve(initialSize, restored)
}
test('join in active local coordinates, bridge across shells, weld an edge and separate by connected islands', () => {
  const world = new Matrix4().makeRotationY(0.7).setPosition(0, 2, 5)
  const other = world
    .clone()
    .multiply(new Matrix4().makeTranslation(4, 0, 0))
    .multiply(new Matrix4().makeScale(-1, 1, 1))
  const shape = meshParts(
    [
      {...source, world},
      {...source, world: other},
    ],
    'join',
  )!.shapes[0]
  const packet = replay(shape)
  expect(packet.indices).toHaveLength(72)
  expect(new Set(packet.triangleToFace).size).toBe(12)
  const points = (x: number) => [x, 0, -0.5, x, 1, -0.5, x, 0, 0.5, x, 1, 0.5]
  const bridged = replay(
    appendEffect(shape, {
      kind: 'bridge',
      anchors: [...points(0.5), ...points(3.5)],
      firstSize: 4,
    }),
  )
  expect(meshParts([{...source, packet: bridged}], 'loose')).toBeUndefined()
  expect(
    replay(
      appendEffect(shape, {kind: 'weld', anchors: [-0.5, 0, 0.5, 0.5, 0, 0.5]}),
    ).indices,
  ).toHaveLength(66)
  const parts = meshParts([{...source, packet}], 'loose')!.shapes
  expect(parts.map((p) => replay(p).indices.length)).toEqual([36, 36])
})
test('reject invalid indices, overlapping triangles and empty selections', () => {
  const shape = meshParts([source, source], 'join')!.shapes[0]
  expect(() => solve(initialSize, shape)).toThrow()
  if (shape.kind !== 'mesh') throw Error()
  shape.data[1][0][0] = 9999
  expect(decode(encode(shape))).toBeUndefined()
  expect(meshParts([{...source, roles: []}], 'selected')).toBeUndefined()
  expect(meshParts([source], 'duplicate', [0, 0, 0])).toBeUndefined()
})

let count = 0
async function setup(n = 1) {
  const project = getProject('mesh-objects-' + ++count, {
    state: {
      definitionVersion: globals.currentProjectStateDefinitionVersion,
      sheetsById: {
        Scene: {
          staticOverrides: {byObject: {}},
          sequence: {
            type: 'PositionalSequence',
            length: 10,
            subUnitsPerUnit: 30,
            tracksByObject: {},
          },
        },
      },
    } as never,
  })
  getCoreTicker().tick()
  await project.ready
  const sheet = project.sheet('Scene')
  const registry = getRegistry(sheet)
  const runtime = new ModelingRuntime({enabled: true})
  const evaluate = jest
    .spyOn(runtime, 'evaluate')
    .mockImplementation(async (_, size, _preview, shape) => solve(size, shape))
  const props = {
    modelingDocument: t.string(''),
    modelingParams: t.compound(initialSize),
    position: {x: 0, y: 0, z: 0},
    rotation: {x: 0, y: 0, z: 0},
    scale: {x: 1, y: 1, z: 1},
  }
  const placements = Array.from({length: n}, (_, i) => ({
    key: 'Cube' + i,
    procedural: {schema: 1, uid: 'part' + i},
    position: {x: 3 * i, y: 2, z: 0},
  }))
  const objects = placements.map(({key}) => sheet.object(key, props))
  // Keep these values subscribed for the lifetime of the fixture so cold
  // reads do not leave Theatre's delayed keep-hot timers after disposal.
  const stops = [registry, ...objects].map((obj) =>
    obj.onValuesChange(() => {}),
  )
  studio.transaction(({set}) => {
    set(registry.props.list, JSON.stringify(placements))
    objects.forEach((obj, i) => {
      set(obj.props.position, placements[i].position)
      set(obj.props.modelingDocument, encode(box))
    })
  })
  getStudioSync()!.setSelection(objects)
  const members = objects.map((obj) => {
    const mesh = new Mesh()
    const faces = faceSelection(mesh, () => {})
    const controller = bindSolid(
      obj as unknown as Parameters<typeof bindSolid>[0],
      runtime,
      (packet) => {
        faces.stop()
        bindMesh(mesh, packet)
        mesh.position.copy(obj.value.position)
      },
      () => {},
      true,
      {shape: box, size: initialSize, mesh: cube},
    )
    return {controller, faces}
  })
  return {
    sheet,
    objects,
    members,
    registry,
    props,
    evaluate,
    stops,
    dispose() {
      members.forEach((m) => m.controller.dispose())
      stops.forEach((stop) => stop())
      runtime.dispose()
      getStudioSync()!.setSelection([])
      studio.releaseProject(project.address.projectId)
    },
  }
}
test('one undo restores joined placements and their original documents', async () => {
  const {members, objects, registry, dispose} = await setup(2)
  try {
    expect(await meshObjectCommand(members, 'join')).toBe(true)
    expect(readRegistry(registry)).toHaveLength(1)
    expect(decode(objects[0].value.modelingDocument)?.kind).toBe('mesh')
    expect(objects[1].value.modelingDocument).toBe('')
    studio.undo()
    expect(readRegistry(registry)).toHaveLength(2)
    expect(objects.map((o) => o.value.modelingDocument)).toEqual([
      encode(box),
      encode(box),
    ])
    studio.redo()
    expect(readRegistry(registry)).toHaveLength(1)
  } finally {
    dispose()
  }
})
test('duplicate reselects the new patch, separate preserves the transform and has one undo step', async () => {
  const {members, objects, sheet, registry, props, dispose, stops} =
    await setup()
  try {
    const {faces} = members[0]
    faces.toggle('face')
    faces.selectRoles([0])
    expect(await meshObjectCommand(members, 'duplicate', [0, 0, 1])).toBe(true)
    expect(faces.selectedRoles()).toEqual([patchStart + 6])
    const duplicate = objects[0].value.modelingDocument
    expect(await meshObjectCommand(members, 'selected')).toBe(true)
    const [, part] = readRegistry(registry)
    const created = sheet.object(part.key, props)
    stops.push(created.onValuesChange(() => {}))
    expect(created.value.position).toEqual(objects[0].value.position)
    const packet = replay(decode(created.value.modelingDocument)!)
    expect(packet.indices).toHaveLength(6)
    expect(new Vector3().fromArray(packet.positions).z).toBe(1.5)
    studio.undo()
    expect(objects[0].value.modelingDocument).toBe(duplicate)
    expect(readRegistry(registry)).toHaveLength(1)
    expect(created.value.modelingDocument).toBe('')
  } finally {
    dispose()
  }
})
test('stale transform during join leaves the sheet intact', async () => {
  const {members, objects, registry, evaluate, dispose} = await setup(2)
  try {
    const pending = meshObjectCommand(members, 'join')
    members[1].faces.mesh.position.x++
    expect(await pending).toBe(false)
    expect(evaluate).toHaveBeenCalled()
    expect(readRegistry(registry)).toHaveLength(2)
    expect(objects[0].value.modelingDocument).toBe(encode(box))
  } finally {
    dispose()
  }
})
test('join cannot silently discard a sequenced transform', async () => {
  const {members, objects, registry, evaluate, dispose} = await setup(2)
  try {
    studio.transaction(({stateEditors}) =>
      stateEditors.coreByProject.historic.sheetsById.sequence.setPrimitivePropAsSequenced(
        {
          ...objects[1].address,
          pathToProp: ['position', 'x'],
        },
      ),
    )
    expect(await meshObjectCommand(members, 'join')).toBe(false)
    expect(evaluate).not.toHaveBeenCalled()
    expect(readRegistry(registry)).toHaveLength(2)
  } finally {
    dispose()
  }
})
test('failed detached surface validation does not write the other half', async () => {
  const {members, objects, registry, evaluate, dispose} = await setup()
  try {
    members[0].faces.toggle('face')
    members[0].faces.selectRoles([0])
    evaluate.mockRejectedValueOnce(new Error('Invalid mesh'))
    expect(await meshObjectCommand(members, 'selected')).toBe(false)
    expect(readRegistry(registry)).toHaveLength(1)
    expect(objects[0].value.modelingDocument).toBe(encode(box))
    expect(members[0].controller.isExact()).toBe(true)
  } finally {
    dispose()
  }
})

test('join leaves externally referenced placements intact', async () => {
  const {members, objects, sheet, registry, props, dispose} = await setup(2)
  try {
    const linked = sheet.object('Peer', props)
    const shape = appendEffect(box, {
      kind: 'constraint',
      axis: 'Y',
      mode: 'above',
      gap: 1,
      source: JSON.stringify(['Cube1', 'part1']),
      bounds: [0, 0, 0, 1, 1, 1],
    })
    expect(decode(encode(shape))).toBeDefined()
    studio.transaction(({set}) =>
      set(linked.props.modelingDocument, encode(shape)),
    )
    expect(await meshObjectCommand(members, 'join')).toBe(false)
    expect(readRegistry(registry)).toHaveLength(2)
    expect(objects[0].value.modelingDocument).toBe(encode(box))
  } finally {
    dispose()
  }
})

test('separation retains UVs, linear vertex colors, tags and the mesh offset', () => {
  const packet = {
    ...cube,
    offset: {x: 1, y: 2, z: 3},
    colors: new Float32Array(cube.positions.length).fill(0.2),
    tags: {0: ['blue']},
  }
  const [, shape] = meshParts([{...source, packet}], 'selected')!.shapes
  const result = replay(shape)
  expect(result.offset).toEqual(packet.offset)
  expect(result.tags?.[patchStart]).toEqual(['blue'])
  expect(result.colors).toHaveLength(result.positions.length)
  for (const c of result.colors!) expect(c).toBeCloseTo(0.2)
  const uv = (data: Float32Array) =>
    Array.from({length: data.length / 2}, (_, i) =>
      data.subarray(i * 2, i * 2 + 2).join(),
    ).sort()
  expect(uv(result.uv)).toEqual(uv(cube.uv.slice(0, 8)))
})
