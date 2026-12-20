/* eslint-disable import/no-extraneous-dependencies */
import {registerStudio} from '@dreamerbird/workbench/registration'

registerStudio()

import theatre, {
  getCoreTicker,
  getProject,
  onChange,
  privateAPI,
  types as t,
} from '@dreamerbird/core'
import type {ISheetObject} from '@dreamerbird/core'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {globals} from '@dreamerbird/workbench/integration-tests/sceneCoreFixtures'
import {BoxGeometry, Mesh, MeshBasicMaterial} from 'three'
import type {Mesh as ThreeMesh} from 'three'
import {PLACEMENTS_REGISTRY_KEY, registerGizmoTarget} from '../PlacementManager'
import {AgentCommandRegistry} from './registry'
import type {CommandContext, SceneObjectId} from './types'
import {createAgentRuntime} from './runtime'
import {
  registerSceneSheetObject,
  unregisterSceneSheetObject,
} from './runtime/objectRuntime'
import {createLocalSpatialHost} from './runtime/localSpatialHost'
import {registerSpatialCommands} from './commands/spatial'
import {registerPipeCommands} from './commands/pipe'

const studio = getWorkbench()!
void theatre.init({workbench: true, usePersistentStorage: false})

let projectSeq = 0

const context = (signal?: AbortSignal): CommandContext => ({
  requestId: 'spatial-real-studio',
  signal: signal ?? new AbortController().signal,
})

function undoStackOf(): unknown[] {
  const value = studio as unknown as {
    _store?: {_saaz?: unknown}
    _saaz?: unknown
  }
  const saaz = (value._store?._saaz ?? value._saaz) as
    | {
        _atom?: {
          get?: () => {undoRedo?: {stack: unknown[]; cursor: number}}
        }
      }
    | undefined
  const history = saaz?._atom?.get?.()?.undoRedo
  return history?.stack.slice(history.cursor) ?? []
}

function vector(x: number, y: number, z: number) {
  return t.compound({
    x: t.number(x),
    y: t.number(y),
    z: t.number(z),
  })
}

type NodeSpec = {
  key: string
  position: [number, number, number]
  size: [number, number, number]
  dynamic?: boolean
  transformable?: boolean
  aimTarget?: string
  pathKey?: string
}

async function setup(nodes: readonly NodeSpec[]) {
  const project = getProject(`agent-spatial-real-${++projectSeq}`, {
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
  const placements = sheet.object(
    PLACEMENTS_REGISTRY_KEY,
    {list: t.string('[]')},
    {hideFromOutline: true},
  )
  placements.initialValue = {
    list: JSON.stringify(nodes.map((node) => ({key: node.key}))),
  }

  const entries = nodes.map((node) => {
    const [x, y, z] = node.position
    const props = {
      position: vector(x, y, z),
      rotation: vector(0, 0, 0),
      scale: vector(1, 1, 1),
      ...(node.dynamic ? {animation: t.string('active')} : {}),
      ...(node.aimTarget === undefined
        ? {}
        : {aimTarget: t.string(node.aimTarget)}),
      ...(node.pathKey === undefined ? {} : {pathKey: t.string(node.pathKey)}),
    }
    const object = sheet.object(node.key, props) as ISheetObject<any>
    const mesh: ThreeMesh = new Mesh(
      new BoxGeometry(...node.size),
      new MeshBasicMaterial(),
    )
    const id = `model:${node.key}` as SceneObjectId
    registerSceneSheetObject(id, object)
    const unregisterGizmo = registerGizmoTarget(object, mesh, {
      transformable: node.transformable ?? true,
    })
    return {
      id,
      key: node.key,
      object,
      mesh,
      unregister() {
        unregisterGizmo()
        unregisterSceneSheetObject(id, object)
        mesh.geometry.dispose()
        ;(mesh.material as MeshBasicMaterial).dispose()
      },
    }
  })
  function sync() {
    for (const entry of entries) {
      const value = entry.object.value as {
        position: {x: number; y: number; z: number}
        rotation: {x: number; y: number; z: number}
        scale: {x: number; y: number; z: number}
      }
      entry.mesh.position.set(
        value.position.x,
        value.position.y,
        value.position.z,
      )
      entry.mesh.rotation.set(
        value.rotation.x,
        value.rotation.y,
        value.rotation.z,
      )
      entry.mesh.scale.set(value.scale.x, value.scale.y, value.scale.z)
      entry.mesh.updateMatrixWorld(true)
    }
  }
  sync()

  const runtime = createAgentRuntime({
    project,
    sheet,
    library: {} as never,
    getWorkbench: () => studio as never,
    subscribeHistoric: (listener) =>
      onChange(privateAPI(project).pointers.historic, () => listener()),
  })
  runtime.markReady()
  const host = createLocalSpatialHost(runtime)
  const registry = new AgentCommandRegistry(project)
  registerSpatialCommands(registry, host)
  registerPipeCommands(registry, runtime)
  const call = (name: string, args: unknown, signal?: AbortSignal) =>
    registry.execute(name, args, context(signal)) as Promise<any>

  return {
    project,
    sheet,
    runtime,
    host,
    registry,
    entries,
    byKey: new Map(entries.map((entry) => [entry.key, entry])),
    call,
    undo() {
      studio.undo()
      getCoreTicker().tick()
    },
    dispose() {
      host.dispose()
      runtime.dispose()
      for (const entry of entries) entry.unregister()
    },
  }
}

afterEach(() => {
  jest.restoreAllMocks()
})

test('真实 Studio 网格只读查询、落地建议、预检与单步受控提交均无越权副作用', async () => {
  const scene = await setup([
    {key: 'Ground', position: [0, -0.1, 0], size: [12, 0.2, 12]},
    {key: 'Box', position: [0, 5, 0], size: [2, 2, 2]},
  ])
  try {
    const box = scene.byKey.get('Box')!
    const geometryBefore = Array.from(
      box.mesh.geometry.attributes.position.array as Float32Array,
    )
    const material = box.mesh.material as MeshBasicMaterial
    const materialBefore = {
      uuid: material.uuid,
      version: material.version,
      opacity: material.opacity,
      transparent: material.transparent,
    }
    const matrixWorldBefore = box.mesh.matrixWorld.toArray()
    const stackBefore = undoStackOf().length
    const timeBefore = scene.sheet.sequence.position

    const queried = await scene.call('spatial.query', {
      operation: 'raycast',
      input: {
        ray: {
          origin: {x: 0, y: 10, z: 0},
          direction: {x: 0, y: -1, z: 0},
        },
        options: {include: ['model:Box']},
      },
      expectedRevision: scene.runtime.revision,
    })
    expect(queried).toMatchObject({
      status: 'ok',
      command: 'spatial.query',
      operation: 'raycast',
      revision: scene.runtime.revision,
      result: {
        objectId: 'model:Box',
        geometryId: expect.any(String),
      },
    })
    expect(queried.result.distance).toBeCloseTo(4, 6)

    const solved = await scene.call('spatial.solve', {
      operation: 'dropToGround',
      input: {objectId: 'model:Box'},
      expectedRevision: queried.revision,
    })
    expect(solved.status).toBe('placed')
    expect(solved.proposal).toMatchObject({
      kind: 'spatial-proposal',
      status: 'placed',
      changed: true,
      cursor: {
        scene: expect.any(String),
        incarnation: expect.any(String),
        revision: queried.revision,
      },
      objects: [{objectId: 'model:Box'}],
      transforms: [{uid: 'model:Box'}],
    })
    expect(solved.proposal.transforms).toHaveLength(1)
    expect(solved.proposal.transforms[0].props.position.y).toBeCloseTo(1, 6)
    expect(solved.proposal.objects[0].world[12]).toBeCloseTo(0, 8)
    expect(solved.proposal.objects[0].world[13]).toBeCloseTo(1, 6)
    expect(solved.proposal.objects[0].world[14]).toBeCloseTo(0, 8)
    expect(solved.proposal.objects[0].supportId).toBe('model:Ground')
    expect(box.object.value.position).toEqual({x: 0, y: 5, z: 0})
    expect(box.mesh.position.toArray()).toEqual([0, 5, 0])
    expect(box.mesh.matrixWorld.toArray()).toEqual(matrixWorldBefore)
    expect({
      uuid: material.uuid,
      version: material.version,
      opacity: material.opacity,
      transparent: material.transparent,
    }).toEqual(materialBefore)
    expect(undoStackOf()).toHaveLength(stackBefore)
    expect(scene.sheet.sequence.position).toBe(timeBefore)

    const previewed = await scene.call('spatial.apply', {
      proposal: solved.proposal,
      expectedRevision: solved.revision,
      mode: 'preflight',
    })
    expect(previewed).toMatchObject({
      status: 'previewed',
      revision: solved.revision,
      result: {valid: true, objects: 1},
    })
    expect(box.object.value.position).toEqual({x: 0, y: 5, z: 0})
    expect(box.mesh.matrixWorld.toArray()).toEqual(matrixWorldBefore)
    expect(material.version).toBe(materialBefore.version)
    expect(undoStackOf()).toHaveLength(stackBefore)

    const committed = await scene.call('spatial.apply', {
      proposal: solved.proposal,
      expectedRevision: solved.revision,
      mode: 'submit',
    })
    expect(committed).toMatchObject({
      status: 'committed',
      revision: solved.revision + 1,
      result: {scope: 'local', reversible: true, objects: 1},
    })
    expect(box.object.value.position.x).toBe(0)
    expect(box.object.value.position.y).toBeCloseTo(1, 6)
    expect(box.object.value.position.z).toBe(0)
    expect(box.mesh.position.y).toBeCloseTo(1, 6)
    expect(box.mesh.matrixWorld.elements[13]).toBeCloseTo(1, 6)
    expect(undoStackOf()).toHaveLength(stackBefore + 1)
    expect(
      Array.from(box.mesh.geometry.attributes.position.array as Float32Array),
    ).toEqual(geometryBefore)

    scene.undo()
    expect(box.object.value.position.y).toBeCloseTo(5, 8)
    const restored = await scene.call('spatial.query', {
      operation: 'getWorldBounds',
      input: {objectId: 'model:Box'},
      expectedRevision: scene.runtime.revision,
    })
    expect(restored.result.aabb.min.y).toBeCloseTo(4, 6)
    expect(restored.result.aabb.max.y).toBeCloseTo(6, 6)
    expect(box.mesh.position.y).toBeCloseTo(5, 8)
    expect(box.mesh.matrixWorld.elements[13]).toBeCloseTo(5, 8)

    const locked = await setup([
      {key: 'Ground', position: [0, -0.1, 0], size: [12, 0.2, 12]},
      {
        key: 'Locked',
        position: [0, 5, 0],
        size: [2, 2, 2],
        transformable: false,
      },
    ])
    try {
      const rejected = locked.call('spatial.solve', {
        operation: 'dropToGround',
        input: {objectId: 'model:Locked'},
        expectedRevision: locked.runtime.revision,
      })
      await expect(rejected).rejects.toMatchObject({
        code: 'CAPABILITY_UNAVAILABLE',
        details: {spatialCode: 'UNSUPPORTED_GEOMETRY'},
      })
      expect(locked.byKey.get('Locked')!.object.value.position.y).toBe(5)
    } finally {
      locked.dispose()
    }
  } finally {
    scene.dispose()
  }
}, 30000)

test('多对象批量提案只写目标对象、单步撤销，过期与取消路径不落事务', async () => {
  const scene = await setup([
    {key: 'A', position: [5, 2, 0], size: [2, 2, 2]},
    {key: 'B', position: [6, 2, 1], size: [2, 2, 2]},
    {key: 'C', position: [7, 3, 2], size: [2, 2, 2]},
    {key: 'Bystander', position: [9, 4, 3], size: [2, 2, 2]},
  ])
  try {
    const before = {
      A: scene.byKey.get('A')!.object.value.position,
      B: scene.byKey.get('B')!.object.value.position,
      C: scene.byKey.get('C')!.object.value.position,
      Bystander: scene.byKey.get('Bystander')!.object.value.position,
    }
    const stackBefore = undoStackOf().length
    const solved = await scene.call('spatial.solve', {
      operation: 'arrangeGrid',
      input: {
        objectIds: ['model:A', 'model:B', 'model:C'],
        columns: 2,
        axes: ['x', 'z'],
        spacing: {x: 1, y: 0, z: 1},
        cellSize: {x: 2, y: 2, z: 2},
        origin: {x: 0, y: 0, z: 0},
      },
      expectedRevision: scene.runtime.revision,
    })
    expect(solved.status).toBe('COMPLETE')
    expect(solved.proposal.transforms.length).toBeGreaterThanOrEqual(2)
    expect(
      solved.proposal.objects.map(
        (object: {objectId: string}) => object.objectId,
      ),
    ).toEqual(['model:A', 'model:B', 'model:C'])
    expect(scene.byKey.get('A')!.object.value.position).toEqual(before.A)
    expect(scene.byKey.get('B')!.object.value.position).toEqual(before.B)
    expect(scene.byKey.get('C')!.object.value.position).toEqual(before.C)
    expect(undoStackOf()).toHaveLength(stackBefore)

    const committed = await scene.call('spatial.apply', {
      proposal: solved.proposal,
      expectedRevision: solved.revision,
      mode: 'submit',
    })
    expect(committed.status).toBe('committed')
    expect(undoStackOf()).toHaveLength(stackBefore + 1)
    expect(scene.byKey.get('Bystander')!.object.value.position).toEqual(
      before.Bystander,
    )
    const positionAfter = scene.byKey.get('A')!.object.value.position
    expect(positionAfter).not.toEqual(before.A)

    const stackAfterCommit = undoStackOf().length
    await expect(
      scene.call('spatial.apply', {
        proposal: solved.proposal,
        expectedRevision: solved.revision,
        mode: 'submit',
      }),
    ).rejects.toMatchObject({
      code: 'REVISION_CONFLICT',
      details: {
        spatialCode: 'STALE_SNAPSHOT',
      },
    })
    expect(undoStackOf()).toHaveLength(stackAfterCommit)
    expect(scene.byKey.get('A')!.object.value.position).toEqual(positionAfter)

    const next = await scene.call('spatial.solve', {
      operation: 'arrangeGrid',
      input: {
        objectIds: ['model:A', 'model:B', 'model:C'],
        columns: 2,
        axes: ['x', 'z'],
        spacing: {x: 1, y: 0, z: 1},
        cellSize: {x: 2, y: 2, z: 2},
        origin: {x: 10, y: 0, z: 10},
      },
      expectedRevision: committed.revision,
    })
    expect(next.proposal.transforms.length).toBeGreaterThan(0)

    const controller = new AbortController()
    controller.abort()
    await expect(
      scene.call(
        'spatial.apply',
        {
          proposal: next.proposal,
          expectedRevision: next.revision,
          mode: 'submit',
        },
        controller.signal,
      ),
    ).rejects.toMatchObject({
      code: 'JOB_CANCELLED',
      details: {spatialCode: 'ABORTED'},
    })
    expect(undoStackOf()).toHaveLength(stackAfterCommit)
    expect(scene.byKey.get('A')!.object.value.position).toEqual(positionAfter)

    await expect(
      scene.call('spatial.apply', {
        proposal: next.proposal,
        expectedRevision: next.revision,
        mode: 'begin',
      }),
    ).rejects.toMatchObject({
      code: 'CAPABILITY_UNAVAILABLE',
      details: {spatialCode: 'CAPABILITY_UNAVAILABLE'},
    })
    expect(undoStackOf()).toHaveLength(stackAfterCommit)
    expect(scene.byKey.get('A')!.object.value.position).toEqual(positionAfter)

    scene.undo()
    expect(scene.byKey.get('A')!.object.value.position).toEqual(before.A)
    expect(scene.byKey.get('B')!.object.value.position).toEqual(before.B)
    expect(scene.byKey.get('C')!.object.value.position).toEqual(before.C)
    expect(scene.byKey.get('Bystander')!.object.value.position).toEqual(
      before.Bystander,
    )
  } finally {
    scene.dispose()
  }
}, 30000)

test('动态姿势时间、共享工程保护、代次替换和宿主释放均在写入前拒绝', async () => {
  const scene = await setup([
    {key: 'Ground', position: [0, -0.1, 0], size: [12, 0.2, 12]},
    {key: 'Box', position: [0, 5, 0], size: [2, 2, 2]},
    {key: 'Animated', position: [4, 5, 0], size: [2, 2, 2], dynamic: true},
  ])
  try {
    await expect(
      scene.call('spatial.query', {
        operation: 'getWorldBounds',
        input: {objectId: 'model:Animated'},
        time: 2,
        expectedRevision: scene.runtime.revision,
      }),
    ).rejects.toMatchObject({
      code: 'CAPABILITY_UNAVAILABLE',
      details: {spatialCode: 'CAPABILITY_UNAVAILABLE'},
    })
    await expect(
      scene.call('spatial.solve', {
        operation: 'dropToGround',
        input: {objectId: 'model:Animated'},
        expectedRevision: scene.runtime.revision,
      }),
    ).rejects.toMatchObject({
      code: 'CAPABILITY_UNAVAILABLE',
      details: {
        spatialCode: 'UNSUPPORTED_GEOMETRY',
        objectId: 'model:Animated',
      },
    })
    expect(scene.byKey.get('Animated')!.object.value.position.y).toBe(5)

    const solved = await scene.call('spatial.solve', {
      operation: 'dropToGround',
      input: {objectId: 'model:Box'},
      expectedRevision: scene.runtime.revision,
    })
    const stackBefore = undoStackOf().length

    const nextRuntime = scene.runtime.activate()
    nextRuntime.markReady()
    await expect(
      scene.host.apply(
        solved.proposal,
        {
          expectedRevision: solved.revision,
          mode: 'submit',
        },
        {signal: new AbortController().signal},
      ),
    ).rejects.toMatchObject({
      code: 'API_DISPOSED',
      details: {reason: 'GENERATION_SUPERSEDED'},
    })
    expect(scene.byKey.get('Box')!.object.value.position.y).toBe(5)
    expect(undoStackOf()).toHaveLength(stackBefore)
  } finally {
    scene.dispose()
  }

  const protectedScene = await setup([
    {key: 'Ground', position: [0, -0.1, 0], size: [12, 0.2, 12]},
    {key: 'Box', position: [0, 5, 0], size: [2, 2, 2]},
  ])
  try {
    const {protectSharedProject} = await import('./registry')
    protectSharedProject(protectedScene.project)
    const bounds = await protectedScene.call('spatial.query', {
      operation: 'getWorldBounds',
      input: {objectId: 'model:Box'},
      expectedRevision: protectedScene.runtime.revision,
    })
    expect(bounds).toMatchObject({
      status: 'ok',
      result: {
        conservative: false,
        aabb: {
          min: {x: -1, y: 4, z: -1},
          max: {x: 1, y: 6, z: 1},
        },
        obb: {center: {x: 0, y: 5, z: 0}},
      },
    })
    expect(bounds.result.sphere.radius).toBeCloseTo(Math.sqrt(3), 6)
    const solved = await protectedScene.call('spatial.solve', {
      operation: 'dropToGround',
      input: {objectId: 'model:Box'},
      expectedRevision: protectedScene.runtime.revision,
    })
    const stackBefore = undoStackOf().length
    await expect(
      protectedScene.call('spatial.apply', {
        proposal: solved.proposal,
        expectedRevision: solved.revision,
        mode: 'submit',
      }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
      details: {command: 'spatial.apply', action: 'useSharedClient'},
    })
    expect(protectedScene.byKey.get('Box')!.object.value.position.y).toBe(5)
    expect(undoStackOf()).toHaveLength(stackBefore)
  } finally {
    protectedScene.dispose()
  }

  const disposedRuntime = await setup([
    {key: 'Ground', position: [0, -0.1, 0], size: [12, 0.2, 12]},
    {key: 'Box', position: [0, 5, 0], size: [2, 2, 2]},
  ])
  try {
    const solved = await disposedRuntime.call('spatial.solve', {
      operation: 'dropToGround',
      input: {objectId: 'model:Box'},
      expectedRevision: disposedRuntime.runtime.revision,
    })
    const stackBefore = undoStackOf().length
    disposedRuntime.runtime.dispose()
    await expect(
      disposedRuntime.host.apply(
        solved.proposal,
        {
          expectedRevision: solved.revision,
          mode: 'submit',
        },
        {signal: new AbortController().signal},
      ),
    ).rejects.toMatchObject({code: 'API_DISPOSED'})
    await expect(
      disposedRuntime.call('spatial.query', {
        operation: 'getWorldBounds',
        input: {objectId: 'model:Box'},
        expectedRevision: solved.revision,
      }),
    ).rejects.toMatchObject({code: 'API_DISPOSED'})
    expect(disposedRuntime.byKey.get('Box')!.object.value.position.y).toBe(5)
    expect(undoStackOf()).toHaveLength(stackBefore)
  } finally {
    disposedRuntime.dispose()
  }

  const disposable = await setup([
    {key: 'Ground', position: [0, -0.1, 0], size: [12, 0.2, 12]},
    {key: 'Box', position: [0, 5, 0], size: [2, 2, 2]},
  ])
  try {
    await disposable.call('spatial.query', {
      operation: 'getWorldBounds',
      input: {objectId: 'model:Box'},
      expectedRevision: disposable.runtime.revision,
    })
    expect(disposable.host.cacheStats().size).toBeGreaterThan(0)
    expect(disposable.host.cacheStats().bytes).toBeGreaterThan(0)
    disposable.host.dispose()
    expect(disposable.host.cacheStats()).toMatchObject({
      disposed: true,
      size: 0,
      bytes: 0,
    })
    disposable.host.dispose()
    expect(disposable.host.cacheStats()).toMatchObject({
      disposed: true,
      size: 0,
      bytes: 0,
    })
    await expect(
      disposable.call('spatial.query', {
        operation: 'getWorldBounds',
        input: {objectId: 'model:Box'},
        expectedRevision: disposable.runtime.revision,
      }),
    ).rejects.toMatchObject({
      code: 'API_DISPOSED',
      details: {spatialCode: 'DISPOSED'},
    })
  } finally {
    disposable.dispose()
  }
}, 30000)

test('静态权威变换在查询、求解、提交和撤销后刷新节点，动态与绑定目标保持原节点姿势', async () => {
  const scene = await setup([
    {key: 'Ground', position: [0, -0.1, 0], size: [12, 0.2, 12]},
    {key: 'Box', position: [0, 5, 0], size: [2, 2, 2]},
    {key: 'Animated', position: [4, 5, 0], size: [2, 2, 2], dynamic: true},
    {
      key: 'Aimed',
      position: [5, 5, 0],
      size: [2, 2, 2],
      aimTarget: 'model:Box',
    },
    {key: 'Bound', position: [6, 5, 0], size: [2, 2, 2], pathKey: 'Route'},
  ])
  try {
    const box = scene.byKey.get('Box')!
    const driven = [
      scene.byKey.get('Animated')!,
      scene.byKey.get('Aimed')!,
      scene.byKey.get('Bound')!,
    ]
    const propsBefore = {
      position: {...box.object.value.position},
      rotation: {...box.object.value.rotation},
      scale: {...box.object.value.scale},
    }
    const geometryBefore = Array.from(
      box.mesh.geometry.attributes.position.array as Float32Array,
    )
    const material = box.mesh.material as MeshBasicMaterial
    const materialBefore = {
      uuid: material.uuid,
      version: material.version,
      opacity: material.opacity,
    }
    const timeBefore = scene.sheet.sequence.position
    const stackBefore = undoStackOf().length

    box.mesh.position.set(0, 50, 0)
    box.mesh.updateMatrixWorld(true)
    driven[0].mesh.position.set(4, 25, 0)
    driven[0].mesh.updateMatrixWorld(true)
    driven[1].mesh.position.set(5, 25, 0)
    driven[1].mesh.updateMatrixWorld(true)
    driven[2].mesh.position.set(6, 25, 0)
    driven[2].mesh.updateMatrixWorld(true)

    const hit = await scene.call('spatial.query', {
      operation: 'raycast',
      input: {
        ray: {
          origin: {x: 0, y: 10, z: 0},
          direction: {x: 0, y: -1, z: 0},
        },
        options: {include: ['model:Box']},
      },
      expectedRevision: scene.runtime.revision,
    })
    expect(hit.result.distance).toBeCloseTo(4, 6)
    expect(box.mesh.position.y).toBeCloseTo(5, 8)
    expect(box.mesh.matrixWorld.elements[13]).toBeCloseTo(5, 8)

    for (const entry of driven) {
      const bounds = await scene.call('spatial.query', {
        operation: 'getWorldBounds',
        input: {objectId: entry.id},
        expectedRevision: scene.runtime.revision,
      })
      expect(bounds.result.aabb.min.y).toBeCloseTo(24, 6)
      expect(bounds.result.aabb.max.y).toBeCloseTo(26, 6)
      expect(entry.mesh.position.y).toBe(25)
    }

    box.mesh.position.set(0, 50, 0)
    box.mesh.updateMatrixWorld(true)
    const solved = await scene.call('spatial.solve', {
      operation: 'dropToGround',
      input: {objectId: 'model:Box', maxDistance: 4.5},
      expectedRevision: scene.runtime.revision,
    })
    expect(solved.status).toBe('placed')
    expect(solved.proposal.transforms[0].props.position.y).toBeCloseTo(1, 6)
    expect(box.mesh.position.y).toBeCloseTo(5, 8)
    expect(box.object.value).toMatchObject(propsBefore)
    expect(undoStackOf()).toHaveLength(stackBefore)
    expect(material.version).toBe(materialBefore.version)
    expect(scene.sheet.sequence.position).toBe(timeBefore)

    const applied = await scene.host.apply(
      solved.proposal,
      {
        expectedRevision: solved.revision,
        mode: 'submit',
      },
      {signal: new AbortController().signal},
    )
    expect(applied).toMatchObject({
      status: 'committed',
      revision: solved.revision + 1,
      result: {scope: 'local', reversible: true, objects: 1},
    })
    expect(applied.capture.cursor.revision).toBe(applied.revision)
    const capturedNode = applied.capture.snapshot.nodes.find(
      (node) => node.id === 'model:Box',
    )!
    expect(capturedNode.local.elements[13]).toBeCloseTo(1, 6)
    expect(capturedNode.world.elements[13]).toBeCloseTo(1, 6)
    const capturedObject = applied.capture.snapshot.objects.find(
      (object) => object.id === 'model:Box',
    )!
    expect(capturedObject.bounds.min.y).toBeCloseTo(0, 6)
    expect(capturedObject.bounds.max.y).toBeCloseTo(2, 6)
    expect(box.object.value.position.y).toBeCloseTo(1, 6)
    expect(box.mesh.position.y).toBeCloseTo(1, 6)
    expect(box.mesh.matrixWorld.elements[13]).toBeCloseTo(1, 6)
    expect(undoStackOf()).toHaveLength(stackBefore + 1)
    expect({
      uuid: material.uuid,
      version: material.version,
      opacity: material.opacity,
    }).toEqual(materialBefore)
    expect(
      Array.from(box.mesh.geometry.attributes.position.array as Float32Array),
    ).toEqual(geometryBefore)

    scene.undo()
    expect(box.object.value.position.y).toBeCloseTo(5, 8)
    expect(box.mesh.position.y).toBeCloseTo(1, 6)
    const restored = await scene.call('spatial.query', {
      operation: 'getWorldBounds',
      input: {objectId: 'model:Box'},
      expectedRevision: scene.runtime.revision,
    })
    expect(restored.result.aabb.min.y).toBeCloseTo(4, 6)
    expect(restored.result.aabb.max.y).toBeCloseTo(6, 6)
    expect(box.mesh.position.y).toBeCloseTo(5, 8)
    expect(box.mesh.matrixWorld.elements[13]).toBeCloseTo(5, 8)
    for (const entry of driven) expect(entry.mesh.position.y).toBe(25)
  } finally {
    scene.dispose()
  }
}, 30000)

test('Scene Pipe 使用真实空间命令完成查询、求解、预检、提交与过期拒绝', async () => {
  const scene = await setup([
    {key: 'Ground', position: [0, -0.1, 0], size: [12, 0.2, 12]},
    {key: 'Box', position: [0, 5, 0], size: [2, 2, 2]},
  ])
  try {
    const queryScript = [
      'spatial_query("raycast", "{\\"ray\\":{\\"origin\\":{\\"x\\":0,\\"y\\":10,\\"z\\":0},\\"direction\\":{\\"x\\":0,\\"y\\":-1,\\"z\\":0}},\\"options\\":{\\"include\\":[\\"model:Box\\"]}}")',
      'spatial_solve("dropToGround", "{\\"objectId\\":\\"model:Box\\"}")',
    ].join('\n')
    const stackBefore = undoStackOf().length
    const plan = await scene.call('pipe.validate', {script: queryScript})
    expect(plan).toMatchObject({
      revision: scene.runtime.revision,
      steps: 2,
      spatial: [
        {command: 'spatial.query', status: 'ok'},
        {command: 'spatial.solve', status: 'placed'},
      ],
    })
    expect(scene.byKey.get('Box')!.object.value.position.y).toBe(5)
    expect(undoStackOf()).toHaveLength(stackBefore)

    const solvedPipe = await scene.call('pipe.execute', {
      script: queryScript,
      expectedRevision: scene.runtime.revision,
    })
    expect(solvedPipe.spatial).toHaveLength(2)
    const solved = solvedPipe.spatial[1]
    expect(solved.proposal.objects[0].world[13]).toBeCloseTo(1, 8)
    expect(scene.byKey.get('Box')!.object.value.position.y).toBe(5)
    expect(undoStackOf()).toHaveLength(stackBefore)

    const preflightScript =
      'spatial_apply(' +
      JSON.stringify(JSON.stringify(solved)) +
      ', mode="preflight")'
    const previewed = await scene.call('pipe.execute', {
      script: preflightScript,
      expectedRevision: solvedPipe.revision,
    })
    expect(previewed).toMatchObject({
      revision: solvedPipe.revision,
      spatial: [{command: 'spatial.apply', status: 'previewed'}],
    })
    expect(scene.byKey.get('Box')!.object.value.position.y).toBe(5)
    expect(undoStackOf()).toHaveLength(stackBefore)

    const bareScript =
      'spatial_apply(' +
      JSON.stringify(JSON.stringify(solved.proposal)) +
      ', mode="submit")'
    const submitted = await scene.call('pipe.execute', {
      script: bareScript,
      expectedRevision: solvedPipe.revision,
    })
    expect(submitted.spatial[0]).toMatchObject({
      command: 'spatial.apply',
      status: 'committed',
    })
    expect(submitted.revision).toBe(submitted.spatial[0].revision)
    expect(submitted.revision).toBe(solvedPipe.revision + 1)
    expect(scene.runtime.revision).toBe(submitted.revision)
    expect(scene.byKey.get('Box')!.object.value.position.y).toBeCloseTo(1, 8)
    expect(undoStackOf()).toHaveLength(stackBefore + 1)

    scene.undo()
    expect(scene.byKey.get('Box')!.object.value.position.y).toBeCloseTo(5, 8)
    const secondSolve = await scene.call('pipe.execute', {
      script: queryScript,
      expectedRevision: scene.runtime.revision,
    })
    const secondResult = secondSolve.spatial[1]
    const fullResultScript =
      'spatial_apply(' +
      JSON.stringify(JSON.stringify(secondResult)) +
      ', mode="submit")'
    const secondSubmit = await scene.call('pipe.execute', {
      script: fullResultScript,
      expectedRevision: secondSolve.revision,
    })
    expect(secondSubmit.revision).toBe(secondSubmit.spatial[0].revision)
    expect(scene.runtime.revision).toBe(secondSubmit.revision)
    expect(scene.byKey.get('Box')!.object.value.position.y).toBeCloseTo(1, 8)
    expect(undoStackOf()).toHaveLength(stackBefore + 1)

    const stackAfterSubmit = undoStackOf().length
    await expect(
      scene.call('pipe.execute', {
        script:
          'spatial_apply(' +
          JSON.stringify(JSON.stringify(secondResult)) +
          ', mode="submit")',
        expectedRevision: secondSubmit.revision,
      }),
    ).rejects.toMatchObject({
      code: 'REVISION_CONFLICT',
      details: {
        completed: 0,
        command: 'spatial_apply',
        cause: {spatialCode: 'STALE_SNAPSHOT'},
      },
    })
    expect(scene.byKey.get('Box')!.object.value.position.y).toBeCloseTo(1, 8)
    expect(undoStackOf()).toHaveLength(stackAfterSubmit)

    for (const status of ['PARTIAL', 'UNKNOWN', 'NO_SOLUTION']) {
      const rejectedResult = {
        command: 'spatial.solve',
        status,
        proposal: solved.proposal,
      }
      await expect(
        scene.call('pipe.execute', {
          script:
            'spatial_apply(' +
            JSON.stringify(JSON.stringify(rejectedResult)) +
            ', mode="submit")',
          expectedRevision: scene.runtime.revision,
        }),
      ).rejects.toMatchObject({
        code: 'INVALID_STATE',
        details: {completed: 0, cause: {status}},
      })
    }
    expect(undoStackOf()).toHaveLength(stackAfterSubmit)

    await expect(
      scene.call('pipe.execute', {
        script:
          'spatial_apply(' +
          JSON.stringify(
            JSON.stringify({command: 'spatial.solve', status: 'COMPLETE'}),
          ) +
          ', mode="submit")',
        expectedRevision: scene.runtime.revision,
      }),
    ).rejects.toMatchObject({
      code: 'INVALID_STATE',
      details: {completed: 0, command: 'spatial_apply'},
    })

    const unchanged = {...solved.proposal, changed: false, transforms: []}
    await expect(
      scene.call('pipe.execute', {
        script:
          'spatial_apply(' +
          JSON.stringify(JSON.stringify(unchanged)) +
          ', mode="submit")',
        expectedRevision: scene.runtime.revision,
      }),
    ).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
      details: {completed: 0, command: 'spatial_apply'},
    })

    await expect(
      scene.call('pipe.execute', {
        script:
          'spatial_query("getWorldBounds", "{\\"objectId\\":\\"model:Box\\"}", budgetJson="{\\"maxCandidates\\":1}")',
        expectedRevision: scene.runtime.revision,
      }),
    ).rejects.toMatchObject({
      code: 'INVALID_STATE',
      details: {completed: 0, cause: {spatialCode: 'BUDGET_EXCEEDED'}},
    })

    await expect(
      scene.call('pipe.execute', {
        script:
          'spatial_query("analyzeVisibility", "{\\"camera\\":{\\"kind\\":\\"perspective\\",\\"position\\":{\\"x\\":0,\\"y\\":5,\\"z\\":10},\\"lookAt\\":{\\"x\\":0,\\"y\\":5,\\"z\\":0},\\"fov\\":50,\\"aspect\\":1,\\"near\\":0.1,\\"far\\":100},\\"objectIds\\":[\\"model:Box\\"],\\"renderer\\":true}")',
        expectedRevision: scene.runtime.revision,
      }),
    ).rejects.toMatchObject({
      code: 'CAPABILITY_UNAVAILABLE',
      details: {
        completed: 0,
        cause: {spatialCode: 'CAPABILITY_UNAVAILABLE'},
      },
    })
    expect(undoStackOf()).toHaveLength(stackAfterSubmit)
  } finally {
    scene.dispose()
  }
}, 30000)
