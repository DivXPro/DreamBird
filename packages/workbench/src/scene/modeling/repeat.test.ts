import {
  registerSharedUiEditing,
  type SharedUiEdit,
} from '../collaboration/sharedUiEditing'
import {booleanDraft, modifierEdit} from './sharedModeling'
import {applyEdits} from './edits'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {Mesh, PerspectiveCamera} from 'three'
import type * as Commands from './commands'
import type * as Selection from './selection'
import type * as Replay from './repeat'
import type {SolidTools} from './useSolidTools'
import {
  appendEffect,
  box,
  decode,
  encode,
  initialSize,
  type Effect,
} from './document'
import {bindKernel} from './kernel'
import {bindMesh} from './mesh'
import {applyMeshStep, meshReferences} from './meshStep'
import {groupSelection} from './multiEdit'
import {ModelingRuntime} from './runtime'
import {continuation} from './continuation'

jest.mock('../boxSelectPicking', () => ({}))
jest.mock('../../runtime', () => ({
  getProjectUserEditing: () => ({
    readOnly: false,
    guard: () => () => true,
    onCancel: () => () => {},
  }),
}))
jest.mock('../agent/propAccess', () => ({isPropSequenced: () => false}))
jest.mock('@dreamerbird/core', () => ({getWorkbenchSync: () => mockStudio}))
const {bindSolid, changeTogether} =
  jest.requireActual<typeof Commands>('./commands')
const {faceSelection} = jest.requireActual<typeof Selection>('./selection')
const {repeatActions, repeatSession} =
  jest.requireActual<typeof Replay>('./repeat')
const mockStudio = {
  selection: [] as object[],
  transaction: jest.fn((write) =>
    write({
      set: (value: {modelingDocument: string}, document: string) => {
        value.modelingDocument = document
      },
    }),
  ),
}
const solve = bindKernel(
  new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
  ),
)
const raf = globalThis.requestAnimationFrame
const caf = globalThis.cancelAnimationFrame
beforeEach(() => {
  Object.assign(globalThis, {
    requestAnimationFrame: (fn: FrameRequestCallback) => {
      queueMicrotask(() => fn(0))
      return 1
    },
    cancelAnimationFrame: jest.fn(),
  })
  mockStudio.transaction.mockClear()
})
afterEach(() => {
  Object.assign(globalThis, {
    requestAnimationFrame: raf,
    cancelAnimationFrame: caf,
  })
})
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
async function setup(
  count = 1,
  independent = false,
  tool: 'G' | 'R' | 'S' | 'E' | 'subdivideEdges' = 'E',
) {
  const runtime = new ModelingRuntime({enabled: true})
  const evaluate = jest
    .spyOn(runtime, 'evaluate')
    .mockImplementation(async (_, size, _draft, shape) => solve(size, shape))
  const members = Array.from({length: count}, () => {
    const value = {modelingDocument: encode(box), modelingParams: initialSize}
    const obj = {
      address: {projectId: 'test'},
      value,
      props: {modelingDocument: value},
      sheet: {sequence: {position: 0}},
      onValuesChange: () => () => {},
    } as unknown as Parameters<typeof bindSolid>[0]
    const mesh = new Mesh()
    const packet = solve(initialSize)
    bindMesh(mesh, packet)
    const faces = faceSelection(mesh, () => {})
    const controller = bindSolid(
      obj,
      runtime,
      (packet) => bindMesh(mesh, packet),
      () => {},
      true,
      {shape: box, size: initialSize, mesh: packet},
    )
    return {faces, controller}
  })
  mockStudio.selection = members.map((m) => m.controller.object)
  const faces = count === 1 ? members[0].faces : groupSelection(members).faces
  members.forEach(({faces}, i) => {
    if (tool === 'E') faces.resume('face', [i ? 5 : 1], false)
    else if (tool === 'subdivideEdges') faces.resume('edge', [1], false)
    else {
      faces.toggle('vertex')
      faces.select('all')
    }
  })
  const resume = continuation(members)
  const changes = members.map(({controller, faces}) => {
    const pick = faces.read()!
    const refs = meshReferences(
      faces.mesh,
      pick,
      tool === 'subdivideEdges' ? 'T' : tool,
    )
    const shape =
      tool === 'subdivideEdges'
        ? appendEffect(box, {kind: 'meshEdit', op: tool, amount: 2, ...refs})
        : tool === 'R'
          ? appendEffect(box, {kind: 'rotate', axis: 'Y', angle: 15, ...refs})
          : tool === 'S'
            ? appendEffect(box, {
                kind: 'scale',
                axis: 'XYZ',
                factor: 1.25,
                ...refs,
              })
            : applyMeshStep(
                box,
                pick,
                refs,
                tool === 'G'
                  ? {tool, delta: [0, 0.25, 0]}
                  : {tool, depth: 0.08, inset: 0},
              )
    return {
      controller,
      revision: controller.revision(),
      solid: {size: initialSize, shape},
    }
  })
  faces.stop()
  if (independent)
    for (const item of changes)
      expect(await changeTogether([item], true, () => true)).toBe(true)
  else expect(await changeTogether(changes, true, () => true)).toBe(true)
  resume()
  const open = jest.fn()
  const viewport = {
    canvas: {
      getBoundingClientRect: () => ({width: 800, height: 600, left: 0, top: 0}),
    } as HTMLCanvasElement,
    mesh: members[0].faces.mesh,
    camera: () => new PerspectiveCamera(),
    operands: () => [],
  }
  const tools = {
    ...members[0],
    faces,
    viewport,
    members: count > 1 ? members : undefined,
    open,
  } as unknown as SolidTools
  const actions = () => repeatActions(tools, (k) => k)
  const edit = members[0].controller.lastEdit() as Effect
  const session = (repeat: boolean) =>
    repeatSession(members, faces, viewport, edit, repeat, jest.fn(), jest.fn())!
  return {members, actions, faces, session, open, evaluate}
}

test('repeat rebinds each extrusion to its own new cap in one transaction', async () => {
  const {members, actions, faces, session} = await setup(2)
  expect(actions().map((a) => a.chord)).toEqual(['F9', 'Shift+R'])
  const replay = session(true)
  const resume = continuation(members)
  faces.stop()
  replay.preview({})
  replay.commit()
  await settle()
  expect(replay.committed()).toBe(true)
  resume()
  expect(mockStudio.transaction).toHaveBeenCalledTimes(2)
  for (const {controller, faces} of members) {
    const effects = controller.read().shape.effects!
    expect(effects).toHaveLength(2)
    expect(effects[1]).toMatchObject({
      kind: 'faceDetail',
      id: 'op2',
      depth: 0.08,
    })
    expect(effects[1]).not.toEqual({...effects[0], id: 'op2'})
    expect(faces.read()?.pinned).toBe(true)
  }
})

test('adjust replaces both original steps, and cancellation restores both documents', async () => {
  const {members, faces, session} = await setup(2)
  const adjust = session(false)
  faces.stop()
  adjust.preview({depth: 0.24, inset: 0})
  await settle()
  for (const {controller} of members)
    expect(controller.read().shape.effects?.[0]).toMatchObject({depth: 0.24})
  adjust.cancel()
  for (const {controller} of members)
    expect(controller.read().shape.effects?.[0]).toMatchObject({depth: 0.08})
  const next = session(false)
  next.preview({depth: 0.12, inset: 0})
  next.commit()
  await settle()
  expect(mockStudio.transaction).toHaveBeenCalledTimes(2)
  for (const {controller} of members)
    expect(controller.read().shape.effects).toEqual([
      expect.objectContaining({id: 'op1', depth: 0.12}),
    ])
})

test('single has no duplicate F9 and a stale toolbar cannot replay previous picks', async () => {
  const {actions, faces, open} = await setup()
  const previous = actions()
  expect(previous.map((a) => a.chord)).toEqual(['Shift+R'])
  faces.resume('edge', [1], false)
  previous[0].run()
  expect(open).not.toHaveBeenCalled()
  expect(actions()).toEqual([])
})

test('independent commits with identical ids and values cannot be grouped', async () => {
  const {actions} = await setup(2, true)
  expect(actions()).toEqual([])
})

test('a timeline change while awaiting exact confirmation rolls back every preview', async () => {
  const {members, faces, session, evaluate} = await setup(2)
  const replay = session(true)
  faces.stop()
  replay.preview({})
  await settle()
  expect(members.every((m) => !m.controller.isExact())).toBe(true)
  let resolve!: () => void
  evaluate.mockImplementationOnce(async (_, size, _draft, shape) => {
    await new Promise<void>((done) => {
      resolve = done
    })
    return solve(size, shape)
  })
  replay.commit()
  members[1].controller.object.sheet.sequence.position = 1
  resolve()
  await settle()
  expect(replay.committed()).toBe(false)
  expect(members.every((m) => m.controller.isExact())).toBe(true)
  expect(mockStudio.transaction).toHaveBeenCalledTimes(1)
})

test('closing during a delayed draft cannot publish a later packet or transaction', async () => {
  const {members, faces, session, evaluate} = await setup()
  const replay = session(true)
  faces.stop()
  let resolve!: () => void
  evaluate.mockImplementationOnce(async (_, size, _draft, shape) => {
    await new Promise<void>((done) => {
      resolve = done
    })
    return solve(size, shape)
  })
  replay.preview({})
  replay.commit()
  await settle()
  replay.cancel()
  resolve()
  await settle()
  expect(members[0].controller.isExact()).toBe(true)
  expect(members[0].controller.read().shape.effects).toHaveLength(1)
  expect(mockStudio.transaction).toHaveBeenCalledTimes(1)
})

test.each(['G', 'R', 'S', 'subdivideEdges'] as const)(
  '%s replays with fresh references and unchanged parameters',
  async (tool) => {
    const {members, actions, faces, session} = await setup(1, false, tool)
    expect(actions().map((a) => a.chord)).toEqual(['Shift+R'])
    const replay = session(true)
    faces.stop()
    replay.preview({})
    replay.commit()
    await settle()
    const {controller} = members[0]
    expect(replay.committed()).toBe(true)
    const effects = controller.read().shape.effects!
    expect(effects[1]).toMatchObject(
      tool === 'G'
        ? {kind: 'move', delta: [0, 0.25, 0]}
        : tool === 'R'
          ? {kind: 'rotate', axis: 'Y', angle: 15}
          : tool === 'S'
            ? {kind: 'scale', axis: 'XYZ', factor: 1.25}
            : {kind: 'meshEdit', op: tool, amount: 2},
    )
    expect(effects[1].id).not.toBe(effects[0].id)
  },
)

test('accepting unchanged F9 parameters preserves the original batch without a transaction', async () => {
  const {members, session, faces} = await setup(2, false, 'G')
  const batch = members[0].controller.lastBatch()
  const adjust = session(false)
  faces.stop()
  adjust.preview({X: 0, Y: 0.25, Z: 0})
  adjust.commit()
  await settle()
  expect(adjust.committed()).toBe(true)
  expect(mockStudio.transaction).toHaveBeenCalledTimes(1)
  for (const {controller} of members) expect(controller.lastBatch()).toBe(batch)
})

test.each([true, false])(
  'Boolean preview addresses cutter UID and linked=%s without sending triangles',
  async (linked) => {
    const {members} = await setup()
    const {controller} = members[0]
    const before = controller.read()
    const next = booleanDraft(
      before.shape,
      'difference',
      [1, 2, 3],
      '["Lamp","lamp"]',
      linked,
    )
    expect(
      modifierEdit(controller.object, before, {...before, shape: next}),
    ).toEqual({
      object: controller.object,
      operation: 'boolean',
      args: ['lamp', 'difference'],
      options: {linked},
    })
  },
)

test.each(['G', 'E'] as const)(
  'shared repeat %s submits both members at one revision without a local transaction',
  async (tool) => {
    const {members, session, faces, actions} = await setup(2, false, tool)
    let revision = 11
    const submit = jest.fn(async (edits: SharedUiEdit[], base: number) => {
      expect(base).toBe(revision)
      expect(edits).toHaveLength(2)
      for (const [i, edit] of edits.entries()) {
        const {controller} = members[i]
        const {modelingDocument, modelingParams} = controller.object.value
        const next = applyEdits(
          {shape: decode(modelingDocument)!, size: modelingParams},
          JSON.parse(String(edit.args[0])),
          () => controller.packet(),
        )
        Object.assign(controller.object.value, {
          modelingDocument: encode(next.shape),
        })
      }
      revision++
      return true
    })
    const off = registerSharedUiEditing('test', {
      ready: () => true,
      revision: () => revision,
      accepts: (op) => !!op,
      subscribe: () => () => {},
      submit,
    })
    try {
      const replay = session(true)
      const resume = continuation(members)
      faces.stop()
      replay.preview({})
      replay.commit()
      await settle()
      resume()
      expect(submit).toHaveBeenCalledTimes(1)
      expect(replay.committed()).toBe(true)
      expect(mockStudio.transaction).toHaveBeenCalledTimes(1)
      expect(actions().map((a) => a.chord)).toContain('Shift+R')
    } finally {
      off()
    }
  },
)
