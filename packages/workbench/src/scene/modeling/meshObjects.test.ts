import {SaazBack} from '@dreamerbird/saaz'
import {registerStudio} from '@dreamerbird/workbench/registration'
// This fixture has no other peers. Skip the background presence heartbeat
// and its 15-second expiry timer while keeping real transactions and history.
const presence = jest
  .spyOn(SaazBack.prototype, 'subscribe')
  .mockResolvedValue(() => {})
registerStudio()
import theatre, {
  getCoreTicker,
  getProject,
  getWorkbenchSync,
  types as t,
} from '@dreamerbird/core'
import {
  globals,
  getCoreRafDriver,
} from '@dreamerbird/workbench/integration-tests/sceneCoreFixtures'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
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
import {editableParts} from './editableParts'
import {topologyShape, type EditableRecord} from './editable'
import {meshObjectCommand} from './meshObjects'
import {ambiguousSources, meshStamp, sourceIssue} from './meshSources'

const studio = getWorkbench()!
void theatre.init({workbench: true, usePersistentStorage: false})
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
    materialOverrides: {body: {color: '#aaaaaa', roughness: 0.7}},
    parent: '',
    aimTarget: '',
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
  getWorkbenchSync()!.setSelection(objects)
  function mount(obj: (typeof objects)[number]) {
    const shape = decode(obj.value.modelingDocument)!
    const size = obj.value.modelingParams
    const mesh = new Mesh()
    const faces = faceSelection(mesh, () => {})
    const controller = bindSolid(
      obj as unknown as Parameters<typeof bindSolid>[0],
      runtime,
      (packet) => {
        faces.stop()
        bindMesh(mesh, packet)
        mesh.position.copy(obj.value.position)
        mesh.scale.copy(obj.value.scale)
        const {x, y, z} = obj.value.rotation
        mesh.rotation.set(x, y, z)
      },
      () => {},
      true,
      {shape, size, mesh: solve(size, shape)},
    )
    return {controller, faces}
  }
  const members = objects.map(mount)
  return {
    reload(index: number) {
      members[index].controller.dispose()
      members[index] = mount(objects[index])
    },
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
      getWorkbenchSync()!.setSelection([])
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
    expect(await meshObjectCommand(members, 'duplicate', [0, 0, 0])).toBe(false)
    expect(await meshObjectCommand(members, 'duplicate', [0, 0, 1])).toBe(true)
    expect(members[0].controller.read().shape.effects?.at(-1)?.kind).toBe(
      'duplicateFaces',
    )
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

test('loose parts restore source stacks, local transforms, color and selection across reload and translation', async () => {
  const {members, objects, registry, sheet, props, stops, reload, dispose} =
    await setup(2)
  try {
    const a = {...box, bevel: 0.06}
    const b = appendEffect(box, {
      kind: 'linearArray',
      axis: 'X',
      spacing: 4,
      count: 2,
    })
    b.effects![0].enabled = false
    const size = {...initialSize, height: 2.2}
    const rotation = {x: 0, y: 0.4, z: 0}
    const scale = {x: 1.2, y: 1, z: 1}
    studio.transaction(({set}) => {
      set(objects[0].props.materialOverrides.body.color, '#ff0000')
      set(objects[1].props.materialOverrides.body.color, '#008000')
      set(objects[1].props.rotation, rotation)
      set(objects[1].props.scale, scale)
    })
    expect(
      await members[0].controller.change({shape: a, size: initialSize}, true),
    ).toBe(true)
    expect(await members[1].controller.change({shape: b, size}, true)).toBe(
      true,
    )
    members[0].faces.toggle('face')
    members[0].faces.selectRoles([0])
    expect(await meshObjectCommand(members, 'join')).toBe(true)
    const joined = objects[0].value.modelingDocument
    expect(decode(joined)?.sources?.parts.map((p) => p.document)).toEqual([
      encode(a),
      encode(b),
    ])
    const selection = members[0].faces.selectedRoles()
    expect(selection).toHaveLength(1)
    expect(objects[0].value.materialOverrides.body.color).toBe('#ffffff')
    const colors = members[0].controller.packet()!.colors!
    expect(colors).toContain(1)
    expect(colors.some((v) => Math.abs(v - 0.21586) < 0.00001)).toBe(true)
    studio.transaction(({set}) => set(objects[0].props.position.x, 4))
    reload(0)
    const [active] = members
    active.faces.toggle('face')
    active.faces.selectRoles(selection)
    expect(await meshObjectCommand([active], 'loose')).toBe(true)
    const [, entry] = readRegistry(registry)
    const other = sheet.object(entry.key, props)
    stops.push(other.onValuesChange(() => {}))
    expect(objects[0].value.modelingDocument).toBe(encode(a))
    expect(other.value.modelingDocument).toBe(encode(b))
    expect(other.value.modelingParams).toEqual(size)
    expect(other.value.rotation).toEqual(rotation)
    expect(other.value.scale).toEqual(scale)
    expect(other.value.position).toEqual({x: 7, y: 2, z: 0})
    expect(other.value.materialOverrides.body.color).toBe('#008000')
    expect(objects[0].value.materialOverrides.body.color).toBe('#ff0000')
    expect(active.faces.selectedRoles()).toEqual([0])
    studio.undo()
    expect(readRegistry(registry)).toHaveLength(1)
    expect(objects[0].value.modelingDocument).toBe(joined)
    expect(objects[0].value.materialOverrides.body.color).toBe('#ffffff')
  } finally {
    dispose()
  }
})

test('incompatible material channels, linked placement and stale registry reject joins atomically', async () => {
  const {members, objects, registry, dispose} = await setup(2)
  try {
    studio.transaction(({set}) =>
      set(objects[1].props.materialOverrides.body.roughness, 0.2),
    )
    expect(await meshObjectCommand(members, 'join')).toBe(false)
    studio.transaction(({set}) => {
      set(objects[1].props.materialOverrides.body.roughness, 0.7)
      set(objects[1].props.parent, 'model:Cube0')
    })
    expect(await meshObjectCommand(members, 'join')).toBe(false)
    studio.transaction(({set}) => set(objects[1].props.parent, ''))
    const pending = meshObjectCommand(members, 'join')
    const changed = JSON.stringify(readRegistry(registry).reverse())
    studio.transaction(({set}) => set(registry.props.list, changed))
    expect(await pending).toBe(false)
    expect(registry.value.list).toBe(changed)
    expect(objects.map((obj) => obj.value.modelingDocument)).toEqual([
      encode(box),
      encode(box),
    ])
  } finally {
    dispose()
  }
})

test('modified joined geometry remains authoritative and malformed provenance is rejected', async () => {
  const {members, objects, registry, dispose} = await setup(2)
  try {
    expect(await meshObjectCommand(members, 'join')).toBe(true)
    const document = objects[0].value.modelingDocument
    const corrupt = JSON.parse(document)
    const part = corrupt.base.sources.parts[1]
    part.document = document
    expect(decode(JSON.stringify(corrupt))).toBeUndefined()
    part.document = encode(box)
    part.rotation.extra = true
    expect(decode(JSON.stringify(corrupt))).toBeUndefined()
    const shape = decode(document)!
    if (shape.kind !== 'mesh') throw Error()
    for (const v of shape.data[0]) v[0] += 1
    expect(
      await members[0].controller.change({shape, size: initialSize}, true),
    ).toBe(true)
    expect(await meshObjectCommand([members[0]], 'loose')).toBe(true)
    expect(readRegistry(registry)).toHaveLength(2)
    expect(decode(objects[0].value.modelingDocument)?.kind).toBe('mesh')
    expect(members[0].controller.packet()!.positions[0]).toBe(
      cube.positions[0] + 1,
    )
  } finally {
    dispose()
  }
})

test.each([true, false])(
  'separating a whole shell restores original documents (active selected %s)',
  async (first) => {
    const {members, objects, registry, props, sheet, stops, dispose} =
      await setup(2)
    try {
      const shape = {...box, bevel: 0.03}
      expect(
        await members[1].controller.change({shape, size: initialSize}, true),
      ).toBe(true)
      expect(await meshObjectCommand(members, 'join')).toBe(true)
      const active = members[0]
      active.faces.toggle('face')
      const roles = new Set(active.controller.packet()!.triangleToFace)
      active.faces.selectRoles(
        [...roles].filter((role) => role < patchStart + 6 === first),
      )
      expect(await meshObjectCommand([active], 'selected')).toBe(true)
      const [, entry] = readRegistry(registry)
      const other = sheet.object(entry.key, props)
      stops.push(other.onValuesChange(() => {}))
      expect(objects[0].value.modelingDocument).toBe(encode(box))
      expect(other.value.modelingDocument).toBe(encode(shape))
      expect(active.faces.read()?.mode).toBe('face')
      expect(active.faces.selectedRoles()).toHaveLength(first ? 6 : 0)
    } finally {
      dispose()
    }
  },
)

test('join never discards live modifiers', async () => {
  const {members, registry, dispose} = await setup(2)
  try {
    const shapes = [
      appendEffect(box, {
        kind: 'constraint',
        source: JSON.stringify(['Peer', 'peer1']),
        mode: 'above',
        axis: 'Y',
        gap: 0,
        bounds: [0, 0, 0, 1, 1, 1],
      }),
    ]
    for (const shape of shapes) {
      expect(
        await members[1].controller.change({shape, size: initialSize}, true),
      ).toBe(true)
      expect(await meshObjectCommand(members, 'join')).toBe(false)
      expect(readRegistry(registry)).toHaveLength(2)
      expect(members[1].controller.read().shape).toEqual(shape)
    }
  } finally {
    dispose()
  }
})

const markedWire: EditableRecord = {
  version: 1,
  generation: 3,
  nextId: 24,
  vertices: [
    {
      id: 1,
      position: [0, 0, 0],
      color: [0.1, 0.4, 0.9, 1],
      weights: [0.25, 0.75],
    },
    {id: 2, position: [1, 0, 0]},
    {id: 3, position: [1, 1, 0]},
    {id: 4, position: [1, 1, 1]},
  ],
  edges: [
    {id: 5, vertices: [1, 2]},
    {id: 6, vertices: [2, 3]},
    {id: 7, vertices: [3, 1], sharp: true},
    {id: 8, vertices: [3, 4], crease: 0.75, seam: true},
  ],
  faces: [
    {
      id: 22,
      vertices: [1, 2, 3],
      material: 11,
      source: 'wall',
      tags: ['front'],
      smooth: true,
      uv: [
        [0, 0],
        [1, 0],
        [1, 1],
      ],
      normals: [
        [0, 0, 1],
        [0, 0, 1],
        [0, 0, 1],
      ],
      colors: [
        [1, 0, 0, 1],
        [0, 1, 0, 1],
        [0, 0, 1, 1],
      ],
    },
  ],
}

test('join assigns IDs per source, preserves reflected corners and keeps coincident shells separate', () => {
  const original = topologyShape(markedWire)
  const packet = solve(initialSize, original)
  const a = {...source, roles: [22], packet}
  const joined = editableParts(
    [a, {...a, world: new Matrix4().makeScale(-2, 1, 1)}],
    'join',
  )!
  const mesh = joined.shapes[0].editable!
  expect(mesh.vertices).toHaveLength(8)
  expect(mesh.vertices[0].position).toEqual(mesh.vertices[4].position)
  expect(mesh.vertices[5].position).toEqual([-2, 0, 0])
  expect(mesh.vertices[4].weights).toEqual([0.25, 0.75])
  expect(joined.remaps[0][1]).toBe(1)
  expect(joined.remaps[1][1]).toBe(24)
  expect(joined.selected).toEqual([22, joined.remaps[1][22]])
  expect(mesh.edges[7]).toMatchObject({crease: 0.75, seam: true})
  expect(mesh.faces[1]).toMatchObject({
    material: 11,
    source: 'wall',
    tags: ['front'],
    smooth: true,
    uv: [
      [1, 1],
      [1, 0],
      [0, 0],
    ],
    colors: [
      [0, 0, 1, 1],
      [0, 1, 0, 1],
      [1, 0, 0, 1],
    ],
  })
  const parts = editableParts(
    [{...a, packet: replay(joined.shapes[0])}],
    'loose',
  )!
  expect(parts.shapes.map((shape) => shape.editable!.edges.length)).toEqual([
    4, 4,
  ])
  expect(parts.shapes[0].editable!.faces).toEqual(markedWire.faces)
  expect(original.editable).toEqual(markedWire)
})

test('separating a face duplicates only the shared endpoint of its wire and rejects stale selections', async () => {
  const {members, objects, registry, props, sheet, stops, dispose} =
    await setup()
  try {
    const shape = topologyShape(markedWire)
    expect(
      await members[0].controller.change({shape, size: initialSize}, true),
    ).toBe(true)
    const before = objects[0].value.modelingDocument
    expect(
      await meshObjectCommand(members, 'selected', undefined, {
        selection: {faces: [22, 23]},
      }),
    ).toBe(false)
    expect(
      await meshObjectCommand(members, 'selected', undefined, {
        selection: {faces: [22]},
        guard: () => false,
      }),
    ).toBe(false)
    expect(objects[0].value.modelingDocument).toBe(before)
    const created: string[] = []
    const remaps: Record<string, number>[] = []
    expect(
      await meshObjectCommand(members, 'selected', undefined, {
        selection: {faces: [22]},
        created,
        remaps,
      }),
    ).toBe(true)
    const [, other] = readRegistry(registry)
    expect(created).toEqual([other.key])
    const part = sheet.object(other.key, props)
    stops.push(part.onValuesChange(() => {}))
    const rest = decode(objects[0].value.modelingDocument)!.editable!
    expect(rest.edges).toEqual(markedWire.edges.slice(-1))
    expect(rest.vertices.map((v) => v.id)).toEqual([3, 4])
    expect(decode(part.value.modelingDocument)!.editable!.faces).toEqual(
      markedWire.faces,
    )
    expect(remaps.map((m) => m[3])).toEqual([3, 3])
    studio.undo()
    expect(objects[0].value.modelingDocument).toBe(before)
    expect(readRegistry(registry)).toHaveLength(1)
  } finally {
    dispose()
  }
})

test('legacy wire and isolated point join in world space, restore the whole source on selection after reload', async () => {
  const {members, objects, registry, props, sheet, stops, reload, dispose} =
    await setup(2)
  try {
    const shape = {
      ...box,
      wires: {
        vertices: [
          [1, 1, 0],
          [2, 1, 0],
          [3, 1, 0],
        ],
        edges: [[0, 1]],
      },
    }
    expect(
      await members[1].controller.change({shape, size: initialSize}, true),
    ).toBe(true)
    expect(await meshObjectCommand(members, 'join')).toBe(true)
    const document = objects[0].value.modelingDocument
    const joined = decode(document)!
    const record = joined.editable!
    expect(record.vertices.slice(-3).map((v) => v.position)).toEqual([
      [4, 1, 0],
      [5, 1, 0],
      [6, 1, 0],
    ])
    expect(record.edges).toHaveLength(25)
    const ids = new Set(joined.sources!.parts[1].elements!)
    reload(0)
    const selection = {
      vertices: record.vertices.filter((v) => ids.has(v.id)).map((v) => v.id),
    }
    expect(
      await meshObjectCommand([members[0]], 'selected', undefined, {selection}),
    ).toBe(true)
    const [, other] = readRegistry(registry)
    const part = sheet.object(other.key, props)
    stops.push(part.onValuesChange(() => {}))
    expect(objects[0].value.modelingDocument).toBe(encode(box))
    expect(part.value.modelingDocument).toBe(encode(shape))
    expect(part.value.position).toEqual({x: 3, y: 2, z: 0})
    studio.undo()
    expect(objects[0].value.modelingDocument).toBe(document)
  } finally {
    dispose()
  }
})

test('isolated editable points can join a wire-only placement without welding, then split by connected component', async () => {
  const {members, objects, registry, props, sheet, stops, reload, dispose} =
    await setup(2)
  try {
    const point = topologyShape({
      ...markedWire,
      vertices: [{id: 1, position: [3, 0, 0]}],
      edges: [],
      faces: [],
    })
    const wire = topologyShape({
      ...markedWire,
      vertices: markedWire.vertices.slice(0, 2),
      edges: markedWire.edges.slice(0, 1),
      faces: [],
    })
    for (const [i, shape] of [point, wire].entries()) {
      expect(
        await members[i].controller.change({shape, size: initialSize}, true),
      ).toBe(true)
    }
    expect(await meshObjectCommand(members, 'join')).toBe(true)
    const document = objects[0].value.modelingDocument
    const joined = decode(document)!
    const record = joined.editable!
    expect(record.vertices.map((v) => v.position)).toEqual([
      [3, 0, 0],
      [3, 0, 0],
      [4, 0, 0],
    ])
    expect(record.edges[0].vertices).toEqual([24, 25])
    const bad = JSON.parse(document)
    bad.base.sources.parts[1].elements[0] = 1
    expect(decode(JSON.stringify(bad))).toBeUndefined()
    reload(0)
    expect(await meshObjectCommand([members[0]], 'loose')).toBe(true)
    expect(objects[0].value.modelingDocument).toBe(encode(point))
    const [, other] = readRegistry(registry)
    const part = sheet.object(other.key, props)
    stops.push(part.onValuesChange(() => {}))
    expect(part.value.modelingDocument).toBe(encode(wire))
  } finally {
    dispose()
  }
})

test('a local edit on a mixed join invalidates source restoration and remains authoritative', async () => {
  const {members, objects, registry, props, sheet, stops, dispose} =
    await setup(2)
  try {
    const shape = topologyShape(markedWire)
    expect(
      await members[1].controller.change({shape, size: initialSize}, true),
    ).toBe(true)
    expect(await meshObjectCommand(members, 'join')).toBe(true)
    const edited = decode(objects[0].value.modelingDocument)!
    edited.editable!.vertices.at(-1)!.position[2] = 2
    edited.editable!.generation++
    expect(
      await members[0].controller.change(
        {shape: edited, size: initialSize},
        true,
      ),
    ).toBe(true)
    expect(await meshObjectCommand([members[0]], 'loose')).toBe(true)
    const [, other] = readRegistry(registry)
    const part = sheet.object(other.key, props)
    stops.push(part.onValuesChange(() => {}))
    const result = decode(part.value.modelingDocument)!
    expect(result.sources).toBeUndefined()
    expect(result.editable!.vertices.at(-1)!.position).toEqual([4, 1, 2])
    expect(result.editable!.edges.at(-1)).toMatchObject({
      crease: 0.75,
      seam: true,
    })
    expect(result.editable!.faces[0].material).toBe(11)
    expect(part.value.position).toEqual(objects[0].value.position)
  } finally {
    dispose()
  }
})

test('restore one join level after a reload and translation, retaining attributes and original geometry IDs', async () => {
  const {members, objects, registry, sheet, props, stops, reload, dispose} =
    await setup(3)
  try {
    const a = {...box, bevel: 0.04}
    const b = topologyShape(markedWire)
    const c = appendEffect(box, {
      kind: 'linearArray',
      axis: 'X',
      spacing: 3,
      count: 2,
    })
    const rotation = {x: 0, y: 0.4, z: 0}
    const scale = {x: 1.3, y: 1, z: 1}
    const size = {...initialSize, height: 2}
    studio.transaction(({set}) => {
      set(objects[0].props.materialOverrides.body.color, '#ff0000')
      set(objects[1].props.materialOverrides.body.color, '#008000')
      set(objects[2].props.materialOverrides.body.color, '#0000ff')
      set(objects[1].props.rotation, rotation)
      set(objects[1].props.scale, scale)
    })
    for (const [i, shape] of [a, b, c].entries()) {
      expect(
        await members[i].controller.change(
          {shape, size: i === 1 ? size : initialSize},
          true,
        ),
      ).toBe(true)
    }
    getWorkbenchSync()!.setSelection(objects.slice(0, 2))
    expect(await meshObjectCommand(members.slice(0, 2), 'join')).toBe(true)
    const d = objects[0].value.modelingDocument
    getWorkbenchSync()!.setSelection([objects[0], objects[2]])
    expect(await meshObjectCommand([members[0], members[2]], 'join')).toBe(true)
    const f = objects[0].value.modelingDocument
    const parts = decode(f)!.sources!.parts
    expect(parts[0].sources).toEqual(decode(d)?.sources)
    expect(ambiguousSources(parts)).toBe(false)
    expect(ambiguousSources([parts[0], {...parts[1], sourceId: 'part1'}])).toBe(
      true,
    )
    for (const doc of [d, f]) {
      const shape = decode(doc)!
      const stripped = encode({...shape, sources: undefined})
      expect(doc.length - stripped.length).toBe(
        ',"sources":'.length + JSON.stringify(shape.sources).length,
      )
    }
    studio.transaction(({set}) => set(objects[0].props.position.x, 5))
    reload(0)
    expect(await meshObjectCommand([members[0]], 'sources')).toBe(true)
    expect(objects[0].value.modelingDocument).toBe(d)
    studio.undo()
    expect(objects[0].value.modelingDocument).toBe(f)
    expect(readRegistry(registry)).toHaveLength(1)
    studio.redo()
    expect(objects[0].value.modelingDocument).toBe(d)
    reload(0)
    getWorkbenchSync()!.setSelection([objects[0]])
    expect(await meshObjectCommand([members[0]], 'sources')).toBe(true)
    expect(objects[0].value.modelingDocument).toBe(encode(a))
    expect(objects[0].value.materialOverrides.body.color).toBe('#ff0000')
    const [, windowFrame, doorFrame] = readRegistry(registry)
    for (const [entry, index] of [
      [windowFrame, 2],
      [doorFrame, 1],
    ] as const) {
      const object = sheet.object(entry.key, props)
      stops.push(object.onValuesChange(() => {}))
      expect(entry.procedural?.uid).not.toBe('part' + index)
      expect(entry.procedural?.sourceId).toBe('part' + index)
      expect(object.value.modelingDocument).toBe(encode(index === 1 ? b : c))
      expect(object.value.position).toEqual({x: 5 + 3 * index, y: 2, z: 0})
      expect(object.value.materialOverrides.body.color).toBe(
        index === 1 ? '#008000' : '#0000ff',
      )
      if (index === 1) {
        expect(object.value.modelingParams).toEqual(size)
        expect(object.value.rotation).toEqual(rotation)
        expect(object.value.scale).toEqual(scale)
      }
    }
  } finally {
    dispose()
  }
})

test('explicit source split rejects absent or changed sources without falling back to geometry', async () => {
  const {members, objects, registry, dispose} = await setup(2)
  const onIssue = jest.fn()
  try {
    getWorkbenchSync()!.setSelection([objects[0]])
    expect(
      await meshObjectCommand([members[0]], 'sources', undefined, {onIssue}),
    ).toBe(false)
    expect(onIssue).toHaveBeenLastCalledWith('MISSING_SOURCE')
    getWorkbenchSync()!.setSelection(objects)
    expect(await meshObjectCommand(members, 'join')).toBe(true)
    const shape = decode(objects[0].value.modelingDocument)!
    if (shape.kind !== 'mesh') throw Error()
    for (const v of shape.data[0]) v[0] += 1
    expect(
      await members[0].controller.change({shape, size: initialSize}, true),
    ).toBe(true)
    expect(
      await meshObjectCommand([members[0]], 'sources', undefined, {onIssue}),
    ).toBe(false)
    expect(onIssue).toHaveBeenLastCalledWith('SOURCE_CHANGED')
    expect(objects[0].value.modelingDocument).toBe(encode(shape))
    expect(readRegistry(registry)).toHaveLength(1)
  } finally {
    dispose()
  }
})

test('one-layer legacy documents round-trip without an identity migration', async () => {
  const {members, objects, dispose} = await setup(2)
  try {
    expect(await meshObjectCommand(members, 'join')).toBe(true)
    const joined = decode(objects[0].value.modelingDocument)!
    const sources = joined.sources!
    for (const part of sources.parts) delete part.sourceId
    sources.stamp = meshStamp(joined, sources.parts)
    const legacy = encode(joined)
    expect(encode(decode(legacy)!)).toBe(legacy)
    const value = objects[0].value
    expect(sourceIssue(joined, value, undefined)).toBeUndefined()
    expect(
      sourceIssue(joined, {...value, scale: {x: 2, y: 1, z: 1}}, undefined),
    ).toBe('TRANSFORM_CHANGED')
    for (const part of sources.parts) part.sourceId = 'same-source'
    sources.stamp = meshStamp(joined, sources.parts)
    expect(sourceIssue(joined, value, undefined)).toBe('AMBIGUOUS_SOURCE')
  } finally {
    dispose()
  }
})

test('over-budget source metadata never results in a destructive join', async () => {
  const {members, objects, registry, dispose} = await setup(2)
  try {
    const entries = readRegistry(registry)
    entries[1].procedural!.sourceId = 's'.repeat(4 * 1024 * 1024)
    studio.transaction(({set}) =>
      set(registry.props.list, JSON.stringify(entries)),
    )
    const onIssue = jest.fn()
    expect(await meshObjectCommand(members, 'join', undefined, {onIssue})).toBe(
      false,
    )
    expect(onIssue).toHaveBeenCalledWith('DOCUMENT_LIMIT')
    expect(readRegistry(registry)).toEqual(entries)
    expect(objects.map((obj) => obj.value.modelingDocument)).toEqual([
      encode(box),
      encode(box),
    ])
  } finally {
    dispose()
  }
})
