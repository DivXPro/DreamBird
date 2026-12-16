import {setKeyframe, setSegmentCurve} from '../agent/keyframeTracks'
import {readMotion, sampleMotion} from './trajectoryModel'

jest.doMock('../../UI/UINonSSRBits', () => ({
  default: class {
    render() {}
  },
}))
async function setup() {
  const {setupTestSheet} = await import('../../integration-tests/testUtils')
  const {objPublicAPI: object, studio} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })
  const {sheet} = object
  studio.transaction(({set}) => set(object.props.position.z, -4))
  for (const axis of ['x', 'y']) {
    setKeyframe(sheet, object, ['position', axis], {
      position: 1,
      value: 0,
      sequenced: false,
    })
    setKeyframe(sheet, object, ['position', axis], {
      position: 3,
      value: 6,
      sequenced: true,
    })
  }
  setKeyframe(sheet, object, ['position', 'y'], {
    position: 2,
    value: 10,
    sequenced: true,
  })
  setSegmentCurve(sheet, object, ['position', 'x'], 1, 3, 'hold')
  return {object, studio, sequence: sheet.sequence}
}

test('motion path samples the union of keyed times with hold, Bézier and static components, without moving time', async () => {
  const {object, sequence} = await setup()
  const {keys, samples} = sampleMotion(readMotion(object))
  expect(keys.map((k) => k.position)).toEqual([1, 2, 3])
  expect(keys[1]).toEqual({
    position: 2,
    axes: ['y'],
    value: {x: 0, y: 10, z: -4},
  })
  expect(keys[2]).toMatchObject({jump: true, value: {x: 6, y: 6, z: -4}})
  expect(samples.find((s) => s.position === 1.5)?.value.y).toBeCloseTo(5)
  expect(sequence.position).toBe(2)
  const preview = sampleMotion(readMotion(object), {position: 1, value: {x: 3}})
  expect(preview.keys[1].value.x).toBe(3)
  expect(sampleMotion(readMotion(object)).keys).toEqual(keys)
})

test('motion commands validate without effects and edit existing axes in a single undo step', async () => {
  const {object, studio, sequence} = await setup()
  jest.doMock('../PlacementManager', () => ({
    findPlacementObject: () => object,
  }))
  const {trajectory} = await import('./trajectory')
  const move = {action: 'move', position: 1, value: {x: 9, y: -5}}
  const before = trajectory('model', {}, false)
  const x = object.props.position.x
  const firstKey = sequence.getKeyframes(x)[0]
  expect(trajectory('model', move, true)).toEqual(before)
  expect(() => trajectory('model', {...move, position: 2}, false)).toThrow()
  expect(() =>
    trajectory('model', {...move, value: {x: 9, z: 3}}, false),
  ).toThrow()
  expect(() => trajectory('model', {...move, value: {x: NaN}}, false)).toThrow()
  expect(trajectory('model', {}, false)).toEqual(before)
  const after = trajectory('model', move, false)
  expect(after.keys[0].value).toEqual({x: 9, y: -5, z: -4})
  expect(after.at).toBe(2)
  expect(sequence.getKeyframes(x)[0]).toEqual({...firstKey, value: 9})
  studio.undo()
  expect(trajectory('model', {}, false)).toEqual(before)
  studio.redo()
  expect(trajectory('model', {}, false)).toEqual(after)
  const select = {action: 'select', position: 3}
  expect(trajectory('model', select, true)).toEqual(after)
  expect(trajectory('model', select, false)).toMatchObject({
    at: 3,
    visible: true,
  })
  expect(trajectory('model', {action: 'hide'}, false).visible).toBe(false)
})
