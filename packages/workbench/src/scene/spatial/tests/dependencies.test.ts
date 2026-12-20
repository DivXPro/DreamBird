import {
  Bone,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  Skeleton,
  SkinnedMesh,
} from 'three'
import type {Object3D} from 'three'
import {
  createSpatialCommandEngine,
  parseSpatialProposal,
} from '../commandEngine'
import {assertFresh, createSpatialSnapshot, dependencies} from '../snapshot'
import type {SpatialCaptureEnvelope} from '../dto'

function capture(roots: Object3D, revision = 1): SpatialCaptureEnvelope {
  const snapshot = createSpatialSnapshot(roots, {
    sceneVersion: String(revision),
    id: (node) => {
      if (node.name === 'actor') return 'actor'
      if (node.name === 'floor') return 'floor'
      return node.name || node.uuid
    },
    authority: {
      sceneId: 'dependency-test',
      resource: (mesh) => ({
        id: `resource:${mesh.name}`,
        geometryRevision: 'geometry-1',
        materialRevision: 'material-1',
      }),
    },
  })
  return Object.freeze({
    snapshot,
    cursor: Object.freeze({
      scene: 'dependency-test',
      incarnation: 'incarnation-1',
      revision,
    }),
    items: Object.freeze([
      Object.freeze({
        uid: 'floor',
        dynamic: false,
        positive: true,
        operations: Object.freeze(['position', 'rotate', 'scale']),
      }),
      Object.freeze({
        uid: 'actor',
        dynamic: false,
        positive: true,
        operations: Object.freeze(['position', 'rotate', 'scale']),
      }),
    ]),
  })
}

test('长蒙皮版本在依赖中稳定压缩，仍可解析并对姿势变化判定过期', async () => {
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0, 1, 0]), 3),
  )
  geometry.setAttribute(
    'skinIndex',
    new BufferAttribute(
      new Uint16Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
      4,
    ),
  )
  geometry.setAttribute(
    'skinWeight',
    new BufferAttribute(
      new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
      4,
    ),
  )
  const bones = Array.from({length: 128}, (_, index) => {
    const bone = new Bone()
    bone.name = `bone-${index}`
    bone.position.set(index * 0.01, 0, 0)
    return bone
  })
  const actor = new SkinnedMesh(geometry, new MeshBasicMaterial())
  actor.name = 'actor'
  actor.position.y = 2
  actor.add(...bones)
  const skeleton = new Skeleton(bones)
  actor.bind(skeleton)
  const floor = new Mesh(new BoxGeometry(4, 1, 4), new MeshBasicMaterial())
  floor.name = 'floor'
  floor.position.y = -0.5
  const roots = new Group()
  roots.add(floor, actor)
  roots.updateMatrixWorld(true)

  const first = capture(roots)
  const object = first.snapshot.objects.find((item) => item.id === 'actor')
  expect(object?.geometryVersion.length).toBeGreaterThan(1024)
  const firstDependencies = dependencies(first.snapshot)
  const firstVersion = firstDependencies.objects.find(
    (item) => item.id === 'actor',
  )?.geometryVersion
  expect(firstVersion).toMatch(/^sha256:[0-9a-f]{64}$/)
  expect(dependencies(first.snapshot)).toEqual(firstDependencies)

  let revision = 1
  const engine = createSpatialCommandEngine({
    capture: () => capture(roots, revision),
  })
  const solved = await engine.solve({
    operation: 'alignObjects',
    input: {objectIds: ['actor', 'floor'], axis: 'x', anchor: 'center'},
    expectedRevision: 1,
  })
  expect(solved.status).toBe('COMPLETE')
  expect(solved.proposal).toBeDefined()
  const parsed = parseSpatialProposal(solved.proposal)
  expect(
    parsed.dependencies.objects.find((item) => item.id === 'actor')
      ?.geometryVersion,
  ).toBe(firstVersion)

  bones[4].position.x += 0.25
  roots.updateMatrixWorld(true)
  revision = 2
  const changed = capture(roots, revision)
  expect(() => assertFresh(parsed.dependencies, changed.snapshot)).toThrow(
    expect.objectContaining({code: 'STALE_SNAPSHOT'}),
  )
})

test('短几何、变换和材质版本在依赖中保持原值', () => {
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial())
  const snapshot = createSpatialSnapshot(mesh, {
    authority: {
      sceneId: 'short-version',
      resource: () => ({
        id: 'resource:cube',
        geometryRevision: 'g1',
        materialRevision: 'm1',
      }),
    },
    id: () => 'cube',
    sceneVersion: '1',
  })
  const object = snapshot.objects[0]!
  const ref = dependencies(snapshot).objects[0]!
  expect(object.geometryVersion.length).toBeLessThanOrEqual(1024)
  expect(ref.geometryVersion).toBe(object.geometryVersion)
  expect(ref.transformVersion).toBe(object.transformVersion)
  expect(ref.materialVersion).toBe(object.materialVersion)
})
