import {
  box,
  booleanOps,
  initialSize,
  maxEffects,
  patternKinds,
  type Effect,
} from './document'
import {
  adjustment,
  constraintModes,
  creationActions,
  gestureActions,
  meshEditActions,
  toolActions,
  type Action,
} from './operators'
import {primitiveKinds} from './primitiveModel'
import {drawTools} from './profileDrawModel'
import {surfaceTools} from './modifierTools'
import {editableMeshActions, editableTool} from './editableMeshTools'
import {modelActions} from './useSolidActions'
import {deformTools, solidTools} from './viewportControls'
import type {FaceSelection} from './selection'
import type {SolidController} from './commands'
import type {Viewport} from './DirectEdit'
import {recipes, operationFromFields} from './recipes'

const label = (key: string) => key
const face = {
  xray: false,
  mode: 'face' as const,
  pinned: true,
  count: 1,
  epoch: 1,
  anchors: [0, 0, 0, 0, 1, 0, 1, 0, 0],
  parts: [[0, 0, 0, 0, 1, 0, 1, 0, 0]],
}
const ids = (actions: Action[]) => actions.map((item) => item.id)
const find = (actions: Action[], id: string) =>
  actions.find((item) => item.id === id)!

test('every creation and modeling operator selects its own editor preset', () => {
  const create = jest.fn()
  const open = jest.fn()
  const actions = [
    ...creationActions(label, 'primitive', primitiveKinds, create),
    ...toolActions(label, box, face, true, open),
    ...gestureActions(label, face, false, true, jest.fn()),
  ]
  expect(new Set(ids(actions)).size).toBe(actions.length)
  for (const op of primitiveKinds) {
    find(actions, 'add.' + op).run()
    expect(create).toHaveBeenLastCalledWith('primitive', op)
  }
  for (const [prefix, group, tools] of [
    ['mesh', 'modify', solidTools],
    ['mesh', 'deform', deformTools],
    ['profile', 'profile', drawTools],
    ['surface', 'surface', surfaceTools],
    ['pattern', 'pattern', patternKinds],
    ['boolean', 'boolean', booleanOps],
    ['constraint', 'constraint', constraintModes],
  ] as const) {
    for (const op of tools) {
      find(actions, prefix + '.' + op).run()
      expect(open).toHaveBeenLastCalledWith({group, initialOp: op})
    }
  }
})

test('context filters by pinned selection, pivot, stack capacity and peer availability', () => {
  const actions = ids(toolActions(label, box, null, false, jest.fn()))
  expect(actions).toContain('surface.vcolor')
  expect(actions).not.toContain('surface.mat')
  expect(actions).not.toContain('boolean.union')
  expect(actions).not.toContain('constraint.min')
  const vertex = {...face, mode: 'vertex' as const, anchors: [0, 0, 0]}
  expect(
    ids(gestureActions(label, vertex, false, true, jest.fn())),
  ).not.toContain('transform.rotate')
  expect(ids(gestureActions(label, vertex, true, true, jest.fn()))).toContain(
    'transform.rotate',
  )
  expect(gestureActions(label, vertex, true, false, jest.fn())).toEqual([])
  const full = {...box, effects: Array(maxEffects).fill({kind: 'recipe'})}
  expect(ids(toolActions(label, full, face, true, jest.fn()))).toEqual([])
})

test('every structured recipe, paint, constraint and imported recipe can be adjusted in place', () => {
  const base = {id: 'op5', enabled: true}
  const steps: Effect[] = [
    ...recipes.map((r, i) => ({...base, ...operationFromFields(i, r.fields)})),
    {
      ...base,
      kind: 'recipe',
      code: 'result = base',
      asset: {format: 'obj', data: 'YWJj'},
    },
    {
      ...base,
      kind: 'constraint',
      source: 'peer',
      mode: 'min',
      axis: 'Y',
      gap: 1,
      bounds: [0, 0, 0, 1, 1, 1],
    },
    {
      ...base,
      kind: 'facePaint',
      anchors: face.anchors,
      parts: [3],
      color: [0, 1, 0],
      material: true,
    },
  ]
  for (const step of steps) {
    expect(adjustment(step)).toMatchObject({edit: step})
    expect(adjustment({...step, enabled: false})).toBeUndefined()
  }
  expect(adjustment({...base, kind: 'split', anchors: []})).toBeUndefined()
})

test('F9 stays available on a full stack and refuses a stale dialog invocation', () => {
  const step = {
    id: 'op32',
    enabled: true,
    kind: 'operation',
    op: 'smooth',
    params: {angle: 35, weighted: true},
  } as const
  let revision = 'before'
  const controller = {
    read: () => ({
      shape: {...box, effects: Array(maxEffects).fill(step)},
      size: initialSize,
    }),
    revision: () => revision,
    lastEdit: () => step,
    isExact: () => true,
    inspecting: () => false,
  } as unknown as SolidController
  const faces = {read: () => null, stop: jest.fn()} as unknown as FaceSelection
  const viewport = {operands: () => []} as unknown as Viewport
  const open = jest.fn()
  const adjust = find(
    modelActions(label, controller, faces, viewport, open),
    'operator.adjust',
  )
  expect(adjust.chord).toEqual('F9')
  adjust.run()
  expect(open).toHaveBeenCalledWith({group: 'surface', edit: step})
  revision = 'after'
  adjust.run()
  expect(open).toHaveBeenCalledTimes(1)
})

test('mesh commands check each local selection instead of adding counts across objects', () => {
  const open = jest.fn()
  const two = {...face, count: 2}
  const single = meshEditActions(label, [face, two], open)
  expect(ids(single)).toEqual(['mesh.deleteFaces'])
  single[0].run()
  expect(open).toHaveBeenCalledWith({
    group: 'meshEdit',
    initialOp: 'deleteFaces',
  })
  expect(ids(meshEditActions(label, [two, two], open))).toContain(
    'mesh.dissolveFaces',
  )
  const vertex = {...face, mode: 'vertex' as const, anchors: [1, 2, 3]}
  expect(ids(meshEditActions(label, [vertex, vertex], open))).not.toContain(
    'mesh.mergeDistance',
  )
  expect(meshEditActions(label, [vertex, face], open)).toEqual([])
  expect(meshEditActions(label, [], open)).toEqual([])
  expect(meshEditActions(label, [face, {...face, count: 65}], open)).toEqual([])
})

test('group gestures intersect member choices and keep single-object tools out', () => {
  const two = {...face, count: 2}
  const choices = (members: (typeof face)[], room = true) =>
    gestureActions(label, two, false, room, jest.fn(), members).map(
      (a) => a.gesture,
    )
  expect(choices([face, two])).toEqual(['G', 'R', 'S', 'K', 'E', 'I'])
  expect(choices([two, two])).toContain('F')
  expect(choices([face, face])).toContain('H')
  expect(choices([face, face])).not.toContain('F')
  expect(choices([face, face], false)).toEqual([])
})

test('editable operators check each mesh independently before exposing a shortcut or menu entry', () => {
  const open = jest.fn()
  const edge = (count: number) => ({...face, mode: 'edge' as const, count})
  const actions = editableMeshActions(label, [edge(4), edge(8)], true, open)
  expect(ids(actions)).toEqual(
    expect.arrayContaining(['mesh.gridFill', 'mesh.edgeSlide', 'mesh.fill']),
  )
  expect(ids(actions)).not.toContain('mesh.bridge')
  expect(find(actions, 'mesh.bevel').chord).toBe('Ctrl+B')
  expect(find(actions, 'mesh.dissolveEdges').chord).toBe('Ctrl+X')
  expect(find(actions, 'mesh.fill').chord).toBe('F')
  find(actions, 'mesh.gridFill').run()
  expect(open).toHaveBeenCalledWith({group: 'meshEdit', initialOp: 'gridFill'})
  expect(
    ids(editableMeshActions(label, [edge(3), edge(5)], true, open)),
  ).not.toContain('mesh.gridFill')
  expect(editableMeshActions(label, [face, edge(4)], true, open)).toHaveLength(
    0,
  )
})

test('editable advanced tools preserve options and allow uneven boundary loops', () => {
  const bevel = editableTool('bevel')!
  expect(
    bevel.command('edge', [1, 2], 0.2, {segments: 3, profile: 0.7}),
  ).toEqual({
    op: 'bevel',
    edges: [1, 2],
    amount: 0.2,
    segments: 3,
    profile: 0.7,
  })
  const bridge = editableTool('bridge')!
  expect(bridge.accepts('edge', 7)).toBe(true)
  expect(bridge.command('edge', [1, 2], NaN, {cuts: 2, twist: -1})).toEqual({
    op: 'bridge',
    edges: [1, 2],
    cuts: 2,
    twist: -1,
  })
  expect(
    editableTool('gridFill')!.command('edge', [1, 2], NaN, {
      span: 2,
      offset: -1,
    }),
  ).toEqual({
    op: 'gridFill',
    edges: [1, 2],
    span: 2,
    offset: -1,
  })
  expect(
    editableTool('extrudeIndividual')!.command('face', [3, 4], 0.5, {}),
  ).toEqual({
    op: 'extrude',
    faces: [3, 4],
    mode: 'individual',
    distance: 0.5,
  })
})
