import {bindEdit} from '../agent/editCommands'
import {applySharedEdits, sharedTargets} from './domain'
import {domainFixture} from './domainFixture'
import {readScene} from './domainScene'

const command = (uid: string, operation: string, ...args: unknown[]) =>
  bindEdit(uid, {operation, args})
function stage() {
  const state = domainFixture()
  const {objects} = readScene(state)
  objects.Cameras = {list: JSON.stringify([{cameraKey: 'A'}, {cameraKey: 'B'}])}
  objects.Paths = {
    list: JSON.stringify([
      {pathKey: 'Rail', characterPathId: 'a'},
      {pathKey: 'Way', characterPathId: 'b'},
    ]),
  }
  objects.Anchors = {list: JSON.stringify(['Left', 'Right'])}
  objects.A = {fov: 32, aimTarget: 'anchor:Left'}
  objects.B = {fov: 38}
  objects.Left = {position: {x: 4}}
  objects.Right = {position: {y: 5}}
  objects.Rail = {
    points: JSON.stringify([
      {key: 'P1', position: {x: 1, y: 0, z: 0}},
      {key: 'P2', position: {x: 3, y: 0, z: 0}},
    ]),
    progress: 0.25,
  }
  objects.Way = {points: '[]'}
  objects.CustomA = {color: {r: 1, g: 0, b: 0, a: 1}, size: {width: 5}}
  objects.CustomB = {color: {r: 0, g: 0, b: 0, a: 1}, size: {width: 1}}
  return state
}
const paste = (src: string, dst: string) =>
  command(dst, 'paste_snapshot', src, 1, 3)
test('same-kind resource snapshots retain registry identities and resolve camera drivers', () => {
  const state = stage()
  expect(
    sharedTargets(state).find((t) => t.uid === 'camera:A')?.operations,
  ).toContain('paste_snapshot')
  const result = applySharedEdits(state, [
    paste('camera:A', 'camera:B'),
    paste('anchor:Left', 'anchor:Right'),
    paste('path:Rail', 'path:Way'),
    paste('property:CustomA', 'property:CustomB'),
  ])
  const {objects} = readScene(result.state)
  expect(objects.B).toEqual(objects.A)
  expect(objects.Right).toEqual(objects.Left)
  expect(objects.Way).toEqual(objects.Rail)
  expect(objects.CustomB).toEqual(objects.CustomA)
  expect(result.reads).toContain('anchor:Left')
  expect(result.writes).toContain('binding:camera:B')
  expect(readScene(state).objects.B).toEqual({fov: 38})
})
test('numeric camera keys are copied at the selected time and pasted into the existing curve', () => {
  const state = stage()
  delete readScene(state).objects.A.aimTarget
  const result = applySharedEdits(state, [
    command('camera:A', 'camera', 'add_key', 'fov', 'a', 1, 49),
    command('camera:B', 'camera', 'add_key', 'fov', 'b', 2, 35),
    paste('camera:A', 'camera:B'),
  ])
  expect(readScene(result.state).tracks.B).toMatchObject({
    trackData: {
      'curve-fov': {
        keyframes: {
          byId: {b: {value: 35}, 'paste-3': {position: 3, value: 49}},
        },
      },
    },
  })
})
test('invalid, locked, mismatched and driver-bound snapshots fail atomically', () => {
  const state = stage()
  const {objects} = readScene(state)
  objects.A.fov = 290
  objects.Way.locked = true
  objects.Right.parent = 'model:Actor'
  objects.CustomA.modelingDocument = 'no'
  for (const op of [
    paste('camera:A', 'camera:B'),
    paste('camera:A', 'path:Rail'),
    paste('path:Rail', 'path:Way'),
    paste('anchor:Left', 'anchor:Right'),
    paste('property:CustomA', 'property:CustomB'),
  ])
    expect(() => applySharedEdits(state, [op])).toThrow()
})

test('standalone curves copy Oklab RGBA and hold text, booleans and registered image references', () => {
  const state = stage()
  const {objects} = readScene(state)
  const source = 'property:CustomA',
    dest = 'property:CustomB'
  const context = {textures: new Set(['first', 'second'])}
  const edits = []
  for (const key of ['CustomA', 'CustomB'])
    Object.assign(objects[key], {
      label: 'base',
      active: true,
      photo: {type: 'image', id: 'first'},
    })
  const fields = [
    ['color', [1, 0, 0, 1], [0, 0, 1, 0]],
    ['label', 'before', 'after'],
    ['active', true, false],
    ['photo', 'first', 'second'],
  ]
  for (const [field, start, end] of fields) {
    edits.push(
      command(source, 'property', 'add_key', field, 'begin', 0, start),
      command(source, 'property', 'add_key', field, 'end', 2, end),
      command(dest, 'property', 'add_key', field, 'target', 3, end),
    )
  }
  const init = applySharedEdits(state, edits, context)
  expect(() => applySharedEdits(init.state, [paste(source, dest)])).toThrow()
  const result = applySharedEdits(init.state, [paste(source, dest)], context)
  const data = readScene(result.state).tracks.CustomB as {
    trackData: Record<string, {keyframes: {byId: {target: {value: unknown}}}}>
  }
  const value = (name: string) =>
    data.trackData['curve-' + name].keyframes.byId.target.value
  expect(value('label')).toBe('before')
  expect(value('active')).toBe(true)
  expect(value('photo')).toEqual({type: 'image', id: 'first'})
  const color = value('color') as {r: number; g: number; a: number}
  expect(color.r).toBeCloseTo(0.55, 2)
  expect(color.g).toBeCloseTo(0.326, 2)
  expect(color.a).toBeCloseTo(0.5)
  expect(result.reads).toEqual(
    expect.arrayContaining(['texture:first', 'texture:second']),
  )
})
