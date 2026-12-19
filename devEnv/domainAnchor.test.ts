import {
  bindEdit,
  type EditCommand,
} from '../packages/workbench/src/scene/agent/editCommands'
import {applySharedEdits} from '../packages/workbench/src/scene/collaboration/domain'
import {anchorWorld} from '../packages/workbench/src/scene/collaboration/domainAnchor'
import {domainFixture} from '../packages/workbench/src/scene/collaboration/domainFixture'
import {readScene} from '../packages/workbench/src/scene/collaboration/domainScene'
import {Vector3} from 'three'
import {editCatalog} from '../examples/playground/src/editCatalog'
import {jointScene} from '../examples/playground/src/editScene'

const target = 'anchor:Child'
const bind = (parent: string, at = 0) =>
  bindEdit(target, {operation: 'anchor_parent', args: [parent, at]})
const add = bindEdit(target, {operation: 'anchor_create', args: [[2, 3, 4]]})
const edit = (
  uid: string,
  operation: EditCommand['operation'],
  ...args: unknown[]
) => bindEdit(uid, {operation, args})
test('host-calibrated primitive, procedural, skeletal and model pivots preserve position on reparent', () => {
  const context = editCatalog()
  const state = applySharedEdits(jointScene(), [add]).state
  let next = state
  for (const parent of [
    'model:Box A',
    'model:Actor',
    'bone:Actor#head',
    'bone:Actor#handR',
    '',
  ]) {
    const change = applySharedEdits(next, [bind(parent)], context)
    if (parent.startsWith('bone:'))
      expect(change.reads).toEqual(
        expect.arrayContaining(['pose:actor', 'skeleton:rig-16a71e249f45355b']),
      )
    next = change.state
    expect(
      anchorWorld(readScene(next), target, context).distanceTo(
        new Vector3(2, 3, 4),
      ),
    ).toBeLessThan(1e-8)
  }
  expect(() => applySharedEdits(state, [bind('bone:Actor#head')])).toThrow()
  expect(() =>
    applySharedEdits(state, [bind('bone:Actor#bad')], context),
  ).toThrow()
  expect(() =>
    bindEdit(target, {
      operation: 'anchor_parent',
      args: ['model:Actor', [0, 0, 0]],
    }),
  ).toThrow()
  const primitive = applySharedEdits(domainFixture(), [
    add,
    bindEdit('fresh', {
      operation: 'place_primitive',
      args: ['box', [1, 0, 0]],
      options: {name: 'Block'},
    }),
    bind('model:Block'),
  ])
  expect(readScene(primitive.state).objects.Child.position).toEqual({
    x: 1,
    y: 2.5,
    z: 4,
  })
})
test('sample camera tracks and path progress at authority time, including aim dependencies', () => {
  const state = applySharedEdits(jointScene(), [
    add,
    edit('anchor:Aim', 'anchor_create', [1, 1, 2]),
    edit('camera:Shot', 'camera', 'aimTarget', 'anchor:Aim'),
    edit('path:Rail', 'path', 'add_key', 'progress', 'a', 0, 0),
    edit('path:Rail', 'path', 'add_key', 'progress', 'b', 2, 1),
  ]).state
  const bound = applySharedEdits(state, [bind('camera:Shot', 2)])
  expect(bound.reads).toEqual(
    expect.arrayContaining(['anchor:Aim', 'camera:Shot', 'sequence:Rail']),
  )
  expect(
    anchorWorld(readScene(bound.state), target, undefined, 2).distanceTo(
      new Vector3(2, 3, 4),
    ),
  ).toBeLessThan(1e-8)
  expect(
    anchorWorld(readScene(bound.state), target, undefined, 0).distanceTo(
      new Vector3(2, 3, 4),
    ),
  ).toBeGreaterThan(0.1)
  expect(() => applySharedEdits(state, [bind('camera:Shot', 1000)])).toThrow()
})

test('skeletal parents sample authored pose keys in the host skeleton', () => {
  const context = editCatalog()
  const state = jointScene()
  const pose = String(readScene(state).objects.Actor.pose)
  const next = JSON.parse(pose)
  next.bones.mixamorigHips.position[1] += 1
  const bound = applySharedEdits(
    state,
    [
      add,
      edit('actor', 'pose_key', 'add_key', 'pose', 'rest', 0, pose),
      edit(
        'actor',
        'pose_key',
        'add_key',
        'pose',
        'high',
        2,
        JSON.stringify(next),
      ),
      bind('bone:Actor#head', 2),
    ],
    context,
  )
  const index = readScene(bound.state)
  expect(anchorWorld(index, target, context, 2).y).toBeCloseTo(3)
  expect(anchorWorld(index, target, context, 0).y).toBeCloseTo(2)
})

test('verified finger gestures leave the wrist anchor unchanged', () => {
  const catalog = editCatalog()
  const context = {...catalog, models: catalog.registeredModels}
  const state = applySharedEdits(jointScene(), [add]).state
  const gesture = [...context.animationCatalog.gestures.values()].find(
    (entry) =>
      entry.name.endsWith('· 右手') || entry.name.endsWith('· Right Hand'),
  )!
  expect(gesture).toBeDefined()
  const set = edit(
    'actor',
    'gesture',
    'set',
    'gestureR',
    JSON.stringify({kind: 'lib', id: gesture.id}),
  )
  const changed = applySharedEdits(state, [set], context).state
  const keyed = applySharedEdits(
    state,
    [
      edit(
        'actor',
        'gesture',
        'add_key',
        'gestureR',
        'right',
        1,
        JSON.stringify({kind: 'lib', id: gesture.id}),
      ),
    ],
    context,
  ).state
  const wrist = 'bone:Actor#handR'
  expect(() => applySharedEdits(keyed, [bind(wrist, 1)], context)).not.toThrow()
  expect(anchorWorld(readScene(changed), wrist, context)).toEqual(
    anchorWorld(readScene(state), wrist, context),
  )
  expect(() => applySharedEdits(changed, [bind(wrist)], context)).not.toThrow()
  expect(() =>
    applySharedEdits(changed, [bind(wrist)], {
      ...context,
      animationCatalog: {...context.animationCatalog, gestures: new Map()},
    }),
  ).toThrow()
})

test('authority samples animated bone parents at the requested time and rejects invalid matrices', () => {
  const state = applySharedEdits(jointScene(), [add]).state
  const parent = 'bone:Actor#head'
  const catalog = editCatalog()
  const context = {
    ...catalog,
    animationCatalog: {
      ...catalog.animationCatalog,
      sampleAnchorWorld: ({
        uid,
        target,
        seconds,
      }: {
        uid: string
        target: string
        seconds: number
      }) => {
        expect(uid).toBe('actor')
        expect(target).toBe(parent)
        return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, seconds, 0, 0, 1]
      },
    },
  }
  const change = applySharedEdits(state, [bind(parent, 2)], context)
  const index = readScene(change.state)
  expect(anchorWorld(index, target, context, 2).toArray()).toEqual([2, 3, 4])
  expect(anchorWorld(index, target, context, 1).toArray()).toEqual([1, 3, 4])
  expect(change.reads).toContain('pose:actor')
  for (const matrix of [
    [],
    Array(16).fill(0),
    [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, NaN, 0, 0, 1],
  ]) {
    expect(() =>
      applySharedEdits(state, [bind(parent, 2)], {
        ...context,
        animationCatalog: {
          ...context.animationCatalog,
          sampleAnchorWorld: () => matrix,
        },
      }),
    ).toThrow()
  }
})
