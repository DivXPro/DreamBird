import {Group, Matrix4, PerspectiveCamera, Quaternion, Vector3} from 'three'
import {constrain, identityDelta, resolveTransform} from './modalTransform'
import {captureSelectionTransform} from './selectionTransform'
import {pathPivot, transformPathPoint} from './pathTransform'
import {readSettings} from './viewportSettings'

const settings = readSettings({} as HTMLCanvasElement)
const z = new Vector3(0, 0, 1)
const quarter = new Quaternion().setFromAxisAngle(z, Math.PI / 2)
const point = (x: number, y = 0, z = 0) => ({x, y, z})

test('same axis cycles global, local, clear and a signed distance follows that orientation', () => {
  const first = constrain(undefined, 0, false, false)
  const second = constrain(first, 0, false, false)
  expect(first?.local).toBe(false)
  expect(second?.local).toBe(true)
  expect(constrain(second, 0, false, false)).toBeUndefined()
  const {delta, axis} = resolveTransform({
    mode: 'translate',
    basis: quarter,
    view: z,
    translation: new Vector3(),
    constraint: second,
    angle: 0,
    scale: 1,
    digits: '-2',
    fine: false,
    snap: false,
    step: 1,
  })
  expect(axis).toBe('X′')
  expect(delta.translation.y).toBeCloseTo(-2)
})

test('a camera and model rotate around the median once even when a child is selected', () => {
  const parent = new Group()
  parent.rotation.z = Math.PI / 2
  const camera = new PerspectiveCamera()
  parent.add(camera)
  camera.position.set(0, 1, 0)
  const model = new Group()
  const child = new Group()
  model.add(child)
  model.position.x = 1
  const snapshot = captureSelectionTransform([camera, model, child], settings)
  expect(snapshot.orbiting).toEqual([camera, model])
  const delta = {...identityDelta(), rotation: quarter}
  const updates = snapshot.apply('rotate', delta)
  expect(updates).toHaveLength(2)
  expect(updates[0]!.position?.x).toBeCloseTo(-1)
  expect(updates[1]!.position?.y).toBeCloseTo(1)
  expect('rotation' in updates[0]! && updates[0].rotation?.z).toBeCloseTo(
    Math.PI / 2,
  )
  camera.position.x = 99
  expect(snapshot.apply('rotate', delta)[0]!.position?.x).toBeCloseTo(-1)
})

test('active, individual and cursor pivots preserve each local scale baseline', () => {
  const a = new Group()
  a.position.x = 1
  const b = new Group()
  b.position.x = 3
  b.scale.y = 2
  expect(
    captureSelectionTransform([a, b], {...settings, pivot: 'active'}).orbiting,
  ).toEqual([b])
  expect(
    captureSelectionTransform([a, b], {...settings, pivot: 'individual'})
      .orbiting,
  ).toEqual([])
  const apply = (pivot: 'active' | 'individual' | 'cursor') =>
    captureSelectionTransform([a, b], {...settings, pivot}).apply('scale', {
      ...identityDelta(),
      scale: new Vector3(2, 2, 2),
    })[1]!
  expect(apply('active').position?.x).toBe(5)
  expect(apply('individual').position).toBeUndefined()
  const scaled = apply('cursor')
  expect(scaled.position?.x).toBe(6)
  expect('scale' in scaled && scaled.scale?.y).toBe(4)
})

test('path handles rotate through a nonuniform path transform, with separate free handle edits', () => {
  const matrix = new Matrix4().makeScale(2, 1, 1).setPosition(3, 4, 0)
  const entry = {
    key: 'P1',
    position: point(1),
    handleType: 'free' as const,
    handles: {left: point(-1), right: point(2)},
  }
  const pivot = pathPivot(matrix, entry.position, undefined, 'rotate', settings)
  const result = transformPathPoint(
    [entry],
    0,
    undefined,
    matrix,
    pivot,
    'rotate',
    {...identityDelta(), rotation: quarter},
  )
  expect(result[0]!.handles?.left.y).toBeCloseTo(-2)
  expect(result[0]!.handles?.right.y).toBeCloseTo(4)
  const one = transformPathPoint([entry], 0, 'right', matrix, pivot, 'scale', {
    ...identityDelta(),
    scale: new Vector3(3, 3, 3),
  })
  expect(one[0]!.handles?.right.x).toBe(6)
  expect(one[0]!.handles?.left).toEqual(entry.handles.left)
  expect(entry.handles.right.x).toBe(2)
})
