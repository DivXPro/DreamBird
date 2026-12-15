import {Bone, Euler, Group, Matrix4, Quaternion, Vector3} from 'three'
import {createPoseWriter} from './assetLibrary/pose'
import {createPlacementTransform} from './placementTransform'
import {buildCharacterPathSampler} from './characterPaths/sampler'
import {IDENTITY_PATH_TRANSFORM} from './pathModel'
import type {CharacterPathEvaluation} from './characterPaths'

class Model extends Group {
  updates = 0
  updateMatrixWorld(force?: boolean) {
    this.updates++
    super.updateMatrixWorld(force)
  }
}

test('refreshes descendants only when the world transform or the pose changes', () => {
  const parent = new Group()
  const group = new Group()
  const model = new Model()
  const head = new Bone()
  head.name = 'Head'
  parent.add(group)
  group.add(model)
  model.add(head)
  const update = createPlacementTransform()
  const writePose = createPoseWriter(model)
  const values = {position: {x: 1, y: 2, z: 3}}
  const world = () =>
    new Vector3().setFromMatrixPosition(head.matrixWorld).toArray()
  const tick = (dirty: boolean) =>
    update(group, values, undefined, undefined, 1, true, dirty)
  tick(false)
  tick(false)
  expect(model.updates).toBe(1)
  expect(world()).toEqual([1, 2, 3])
  parent.position.x = 4
  tick(false)
  expect(world()).toEqual([5, 2, 3])
  expect(model.updates).toBe(2)
  values.position.z = 8
  tick(false)
  expect(world()).toEqual([5, 2, 8])
  group.position.setScalar(100)
  group.updateMatrixWorld(true)
  tick(false)
  expect(world()).toEqual([5, 2, 8])
  const result = writePose({
    Head: {position: [0, 3, 0]},
    Nose: {position: [0, 0, 1]},
  })
  expect(result).toEqual({applied: 1, missed: ['Nose']})
  tick(true)
  expect(world()).toEqual([5, 5, 8])
  const count = model.updates
  tick(false)
  expect(model.updates).toBe(count)
  const next = new Group()
  const child = new Model()
  parent.add(next)
  next.add(child)
  update(next, values, undefined, undefined, 1, true, false)
  expect(child.updates).toBe(1)
})

test('applies the resolved path, action and base channels without accumulating across seeks', () => {
  const group = new Group()
  const model = new Model()
  group.add(model)
  const update = createPlacementTransform()
  const position = {x: 2, y: 0, z: 0}
  const rotation = {x: 0, y: 0.1, z: 0}
  const action = {
    position: {x: 11, y: 1, z: 0},
    quaternion: {x: 0, y: 1, z: 0, w: 0},
    scale: {x: 2, y: 3, z: 4},
  }
  const sampler = buildCharacterPathSampler(
    [
      {key: 'start', position: {x: 0, y: 0, z: 0}},
      {key: 'end', position: {x: 10, y: 0, z: 0}},
    ],
    IDENTITY_PATH_TRANSFORM,
  )!
  const path: CharacterPathEvaluation = {
    status: 'active',
    pathId: 'p',
    pathKey: 'Path',
    orient: true,
    holding: false,
    progress: 100,
    clip: {
      id: 'clip',
      pathId: 'p',
      pathKey: 'Path',
      startMs: 0,
      endMs: 1000,
      orient: true,
      progressCurve: [
        {time: 0, value: 0, interpolation: 'linear'},
        {time: 1, value: 100, interpolation: 'linear'},
      ],
    },
    ...sampler.sample(100, {x: 0, z: 1}),
  }
  const tick = (
    sample: CharacterPathEvaluation | undefined,
    influence: number,
  ) =>
    update(group, {position, rotation}, action, sample, influence, true, false)
  tick(path, 0.5)
  expect(group.position.x).toBeCloseTo(6)
  const angle = (0.1 + Math.PI / 2) / 2
  const expected = new Matrix4().compose(
    new Vector3(6, 0, 0),
    new Quaternion().setFromEuler(new Euler(0, angle, 0)),
    new Vector3(2, 3, 4),
  )
  const checkMatrix = () =>
    model.matrixWorld.elements.forEach((v, i) =>
      expect(v).toBeCloseTo(expected.elements[i]!, 10),
    )
  checkMatrix()
  tick(path, 0.5)
  expect(model.updates).toBe(1)
  tick({...path, orient: false}, 1)
  expect(group.quaternion.toArray()).toEqual([0, 1, 0, 0])
  tick(path, 0)
  expect(group.position.x).toBe(11)
  const missing = {status: 'missing', pathId: 'gone'} as const
  tick(missing, 1)
  expect(group.position.x).toBe(2)
  expect(group.rotation.y).toBeCloseTo(0.1)
  tick({...missing, clipId: 'clip'}, 1)
  expect(group.position.x).toBe(11)
  tick(path, 0.5)
  checkMatrix()
  update(group, {}, undefined, undefined, 1, true, false)
  expect(model.matrixWorld.equals(new Matrix4())).toBe(true)
})

test('scales and rotates root travel exactly once, respecting authored channels and path weights', () => {
  const update = createPlacementTransform()
  const group = new Group()
  const values = {
    position: {x: 1, y: 2, z: 3},
    rotation: {x: 0, y: Math.PI / 2, z: 0},
    scale: {x: 2, y: 2, z: 2},
  }
  const motion = {
    samples: new Map(),
    displacement: {x: 0, y: 1, z: 3, yaw: Math.PI / 4},
  }
  const path = {
    status: 'active',
    orient: false,
    position: new Vector3(11, 4, 5),
  } as CharacterPathEvaluation
  const tick = (weight: number, keys = false) =>
    update(group, values, undefined, path, weight, true, false, motion, 0.5, {
      x: keys,
      y: false,
      z: false,
      yaw: keys,
    })
  tick(0)
  expect(group.position.x).toBeCloseTo(4)
  expect(group.position.y).toBeCloseTo(3)
  expect(
    group.quaternion.angleTo(
      new Quaternion().setFromAxisAngle(
        new Vector3(0, 1, 0),
        (3 * Math.PI) / 4,
      ),
    ),
  ).toBeCloseTo(0)
  tick(1)
  expect(group.position.toArray()).toEqual([11, 4, 5])
  tick(0.5)
  expect(group.position.x).toBeCloseTo(7.5)
  tick(0, true)
  expect(group.position.x).toBeCloseTo(1)
  expect(group.position.y).toBeCloseTo(3)
  expect(group.rotation.y).toBeCloseTo(Math.PI / 2)
  tick(0)
  expect(group.position.x).toBeCloseTo(4)
})
