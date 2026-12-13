import {Group, MathUtils, Quaternion, Vector3} from 'three'
import {
  applyCharacterFollowPath,
  resolveShotCameraPathOrientation,
  sampleShotCameraPath,
} from './followPath'
import {buildCharacterPathSampler} from './characterPaths/sampler'
import {buildPathSampler, IDENTITY_PATH_TRANSFORM} from './pathModel'
import {PATH_PRESETS, presetPoints} from './pathPresets'

const cameraPath = buildPathSampler(
  [
    {key: 'Start', position: {x: 0, y: 0, z: 0}, tilt: Math.PI / 4},
    {key: 'End', position: {x: 0, y: 0, z: -10}, tilt: Math.PI / 4},
  ],
  IDENTITY_PATH_TRANSFORM,
)!
const cameraUp = new Vector3(0, 1, 0)
const circlePoints = presetPoints(
  PATH_PRESETS.find(({id}) => id === 'circle')!,
  {x: 0, y: 0, z: 0},
).map((position, index) => ({
  key: String(index),
  position,
  ...(index === 0 ? {closed: true} : {}),
}))

test('two cameras apply shared and independent progress with separate influence', () => {
  const shared = sampleShotCameraPath(cameraPath.sample, 0.25, {})
  expect(shared?.position.z).toBeCloseTo(-2.5)
  const independent = sampleShotCameraPath(cameraPath.sample, 0.25, {
    position: {x: 2, y: 4, z: 2},
    pathProgressMode: 'independent',
    pathProgress: 0.5,
    pathOffset: 0.25,
    pathInfluence: 0.5,
  })
  expect(independent?.frame.position.z).toBeCloseTo(-7.5)
  expect(independent?.position.x).toBeCloseTo(1)
  expect(independent?.position.y).toBeCloseTo(2)
  expect(independent?.position.z).toBeCloseTo(-2.75)
  expect(
    sampleShotCameraPath(cameraPath.sample, 0.25, {pathInfluence: 0}),
  ).toBeNull()
})

test('camera points negative Z along the tangent and combines tilt with roll', () => {
  const path = sampleShotCameraPath(cameraPath.sample, 0.5, {})!
  const rotation = resolveShotCameraPathOrientation(
    {pathOrient: true, pathRoll: 45},
    path,
    path.position,
    cameraUp,
    null,
  )!
  const forward = new Vector3(0, 0, -1).applyQuaternion(rotation)
  expect(forward.dot(path.frame.tangent)).toBeCloseTo(1)
  const up = cameraUp.clone().applyQuaternion(rotation)
  expect(up.x).toBeCloseTo(-1)
  expect(up.y).toBeCloseTo(0)
  const withoutTilt = resolveShotCameraPathOrientation(
    {pathOrient: true, pathTilt: false},
    path,
    path.position,
    cameraUp,
    null,
  )!
  expect(cameraUp.clone().applyQuaternion(withoutTilt).y).toBeCloseTo(1)
})

test('aim target takes precedence over the tangent and receives weighted roll', () => {
  const path = sampleShotCameraPath(cameraPath.sample, 0.5, {
    pathInfluence: 0.5,
  })!
  const aim = path.position.clone().add(new Vector3(1, 0, 0))
  const values = {pathOrient: true, pathRoll: 90}
  const rotation = resolveShotCameraPathOrientation(
    values,
    path,
    path.position,
    cameraUp,
    aim,
  )!
  expect(new Vector3(0, 0, -1).applyQuaternion(rotation).x).toBeCloseTo(1)
  expect(cameraUp.clone().applyQuaternion(rotation).y).toBeCloseTo(Math.SQRT1_2)
  expect(
    resolveShotCameraPathOrientation(
      values,
      null,
      path.position,
      cameraUp,
      null,
    ),
  ).toBeNull()
})

test('character keeps horizontal orientation by default and follows slope upon request', () => {
  const tangent = new Vector3(1, 1, 0).normalize()
  const path = {
    position: new Vector3(2, 4, 6),
    tangent,
    tilt: Math.PI / 4,
    orient: true,
    yaw: Math.PI / 2,
  }
  const forward = new Vector3(0, 0, 1)
  const character = new Group()
  applyCharacterFollowPath(character, path, 0.5, false)
  expect(character.position.toArray()).toEqual([1, 2, 3])
  expect(forward.clone().applyQuaternion(character.quaternion).y).toBeCloseTo(0)
  applyCharacterFollowPath(character, path, 1, true)
  expect(character.position.toArray()).toEqual([2, 4, 6])
  expect(
    forward.clone().applyQuaternion(character.quaternion).dot(tangent),
  ).toBeCloseTo(1)
  const up = cameraUp.clone().applyQuaternion(character.quaternion)
  expect(up.z).toBeCloseTo(Math.SQRT1_2)
})

test('partially weighted camera orientation remains continuous at the circle seam', () => {
  const circle = buildPathSampler(circlePoints, IDENTITY_PATH_TRANSFORM)!
  const seek = (progress: number, pathInfluence: number) => {
    const values = {pathOrient: true, pathInfluence}
    const path = sampleShotCameraPath(circle.sample, progress, values)!
    return resolveShotCameraPathOrientation(
      values,
      path,
      path.position,
      cameraUp,
      null,
    )!
  }
  const beforeSeam = seek(0.99999, 0.5)
  const afterSeam = seek(0.00001, 0.5)
  expect(beforeSeam.angleTo(afterSeam)).toBeLessThan(0.001)
  expect(seek(1, 0.5).angleTo(afterSeam)).toBeLessThan(0.001)
  expect(seek(0.99999, 0.5).angleTo(beforeSeam)).toBeLessThan(1e-7)
  expect(seek(0.49999, 0.5).angleTo(seek(0.50001, 0.5))).toBeLessThan(0.001)
  const tangent = circle.sample(0).tangent
  const forward = new Vector3(0, 0, -1).applyQuaternion(seek(0, 1))
  expect(forward.dot(tangent)).toBeCloseTo(1)
})

test.each([false, true])(
  'partially weighted character orientation crosses a half-turn while tilt is %s',
  (followTilt) => {
    const circle = buildCharacterPathSampler(
      circlePoints,
      IDENTITY_PATH_TRANSFORM,
    )!
    const forward = new Vector3(0, 0, 1)
    const seek = (progress: number, influence: number) => {
      const character = new Group()
      const path = {...circle.sample(progress, forward), orient: true}
      applyCharacterFollowPath(character, path, influence, followTilt)
      return character.quaternion
    }
    const beforeHalfTurn = seek(49.999, 0.5)
    const afterHalfTurn = seek(50.001, 0.5)
    expect(beforeHalfTurn.angleTo(afterHalfTurn)).toBeLessThan(0.001)
    expect(seek(50, 0.5).angleTo(afterHalfTurn)).toBeLessThan(0.001)
    expect(seek(49.999, 0.5).angleTo(beforeHalfTurn)).toBeLessThan(1e-7)
    expect(seek(99.999, 0.5).angleTo(seek(0.001, 0.5))).toBeLessThan(0.001)
    const tangent = circle.sample(50).tangent
    expect(
      forward.clone().applyQuaternion(seek(50, 1)).dot(tangent),
    ).toBeCloseTo(1)
  },
)

test.each([0.25, 0.5, 0.99, 0.999, 1])(
  'a camera facing away from a straight path rotates by its exact influence %s',
  (pathInfluence) => {
    const path = sampleShotCameraPath(cameraPath.sample, 0.5, {
      pathInfluence,
    })!
    path.frame.tangent.negate()
    const orientation = resolveShotCameraPathOrientation(
      {pathOrient: true, pathTilt: false},
      path,
      path.position,
      cameraUp,
      null,
    )!
    expect(
      MathUtils.radToDeg(orientation.angleTo(new Quaternion())),
    ).toBeCloseTo(180 * pathInfluence)
  },
)

test('a negative quarter-turn uses the shortest rotation arc', () => {
  const path = sampleShotCameraPath(cameraPath.sample, 0.5, {
    pathInfluence: 0.5,
  })!
  path.frame.tangent.set(1, 0, 0)
  const orientation = resolveShotCameraPathOrientation(
    {pathOrient: true, pathTilt: false},
    path,
    path.position,
    cameraUp,
    null,
  )!
  const forward = new Vector3(0, 0, -1).applyQuaternion(orientation)
  expect(forward.x).toBeCloseTo(Math.SQRT1_2)
  expect(forward.z).toBeCloseTo(-Math.SQRT1_2)
})

test.each([false, true])(
  'theatre base rotation does not change the model local forward axis, with tilt %s',
  (followTilt) => {
    const sampler = buildCharacterPathSampler(
      [
        {key: 'Start', position: {x: 0, y: 0, z: 0}},
        {key: 'End', position: {x: 10, y: 0, z: 0}},
      ],
      IDENTITY_PATH_TRANSFORM,
    )!
    const character = new Group()
    const forward = new Vector3(0, 0, 1)
    const path = {...sampler.sample(50, forward), orient: true}
    character.rotation.y = Math.PI / 2
    applyCharacterFollowPath(character, path, 1, followTilt)
    expect(forward.clone().applyQuaternion(character.quaternion).x).toBeCloseTo(
      1,
    )
    character.rotation.y = -Math.PI / 2
    applyCharacterFollowPath(character, path, 1, followTilt)
    expect(forward.clone().applyQuaternion(character.quaternion).x).toBeCloseTo(
      1,
    )
  },
)

test('camera and tilted model keep orientation through vertical path tangents', () => {
  const vertical = {
    ...IDENTITY_PATH_TRANSFORM,
    rotation: {x: Math.PI / 2, y: 0, z: 0},
  }
  const circle = buildPathSampler(circlePoints, vertical)!
  const characters = buildCharacterPathSampler(circlePoints, vertical)!
  const seek = (progress: number) => {
    const values = {pathOrient: true}
    const path = sampleShotCameraPath(circle.sample, progress, values)!
    const camera = resolveShotCameraPathOrientation(
      values,
      path,
      path.position,
      cameraUp,
      null,
    )!
    const model = new Group()
    applyCharacterFollowPath(
      model,
      {...characters.sample(progress * 100), orient: true},
      1,
      true,
    )
    return {camera, model: model.quaternion}
  }
  for (const progress of [0, 0.5]) {
    const before = seek(progress - 1e-5)
    const after = seek(progress + 1e-5)
    expect(before.camera.angleTo(after.camera)).toBeLessThan(0.001)
    expect(before.model.angleTo(after.model)).toBeLessThan(0.001)
  }
})
