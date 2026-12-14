import {Bone, Group, Quaternion, Vector3} from 'three'
import {applyPose, capturePose} from '../assetLibrary/pose'
import {captureRestCoordinates, convertSkeletonPose} from './poseCoordinates'

function model(hipsAngle: number, handAngle: number) {
  const root = new Group()
  const hips = new Bone()
  hips.name = 'hips'
  hips.rotation.z = hipsAngle
  root.add(hips)
  const hand = new Bone()
  hand.name = 'hand'
  hand.position.y = 2
  hand.rotation.y = handAngle
  hips.add(hand)
  root.updateWorldMatrix(true, true)
  return {root, hips, hand}
}

test('converts a posed hierarchy between different rest axes', () => {
  const source = model(0.3, -0.5)
  const target = model(-0.8, 0.4)
  const sourceRest = captureRestCoordinates(source.root)
  const targetRest = captureRestCoordinates(target.root)
  const sourceRestWorld = source.hand.getWorldQuaternion(new Quaternion())
  const targetRestWorld = target.hand.getWorldQuaternion(new Quaternion())
  source.hips.rotateX(0.6)
  source.hand.rotateZ(-0.9)
  source.root.updateWorldMatrix(true, true)
  const sourcePosedWorld = source.hand.getWorldQuaternion(new Quaternion())
  const result = convertSkeletonPose(
    capturePose(source.root),
    sourceRest,
    targetRest,
  )!
  applyPose(target.root, result)
  target.root.updateWorldMatrix(true, true)
  const expected = sourcePosedWorld
    .multiply(sourceRestWorld.invert())
    .multiply(targetRestWorld)
  expect(
    target.hand.getWorldQuaternion(new Quaternion()).angleTo(expected),
  ).toBeCloseTo(0, 5)
})

test('converts an isolated hand channel without changing its ancestors or position', () => {
  const source = model(0, 0)
  const target = model(Math.PI / 2, 0)
  const from = captureRestCoordinates(source.root)
  const to = captureRestCoordinates(target.root)
  const q = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.5)
  const result = convertSkeletonPose({hand: {rotation: q.toArray()}}, from, to)!
  expect(Object.keys(result)).toEqual(['hand'])
  expect(result.hand.position).toBeUndefined()
  const expected = new Quaternion().setFromAxisAngle(new Vector3(0, -1, 0), 0.5)
  expect(
    new Quaternion().fromArray(result.hand.rotation!).angleTo(expected),
  ).toBeCloseTo(0, 5)
})

test('saving a pose keeps the original rest skeleton after the model is posed', async () => {
  const {savePoseFromInstance} = await import('./savePose')
  const character = model(0.3, -0.5)
  const rest = captureRestCoordinates(character.root)
  character.hips.rotateX(0.7)
  const library = {
    putEntry: jest.fn().mockResolvedValue(undefined),
    listEntries: jest.fn().mockResolvedValue([]),
    listBlobIds: jest.fn().mockResolvedValue([]),
  }
  const entry = await savePoseFromInstance({
    library: library as never,
    instance: character.root,
    name: 'saved',
  })
  expect(entry?.coordinateSystem).toEqual(rest)
  expect(entry?.bones.hips.rotation).not.toEqual(rest.bones.hips.rotation)
  expect(library.putEntry).toHaveBeenCalledWith(entry)
})
