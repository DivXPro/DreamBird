import type * as Commands from './commands'
import {pushFace} from './operations'
import {box, decode, encode, initialSize} from './document'
import {modelingWorkerProtocol, InvalidGeometry, type Packet} from './kernel'
import {ModelingRuntime} from './runtime'

// The controller owns generation checks and history. Keep the runtime real
// for failure paths, and let stale promises settle out of order for drag tests.
let mockStudio: unknown
let mockCancel: (() => void) | undefined
jest.mock('@dreamerbird/core', () => ({
  getWorkbenchSync: () => mockStudio,
  privateAPI: () => ({subUnitsPerUnit: 24}),
}))
jest.mock('../../runtime', () => ({
  getProjectUserEditing: () => ({
    readOnly: false,
    guard: () => () => true,
    onCancel: (cancel: () => void) => {
      mockCancel = cancel
      return () => {
        if (mockCancel === cancel) mockCancel = undefined
      }
    },
  }),
}))
jest.mock('../agent/propAccess', () => ({isPropSequenced: () => false}))
const {bindSolid} = jest.requireActual<typeof Commands>('./commands')

const solid = (width: number) => ({shape: box, size: {...initialSize, width}})
const packet = (width: number) =>
  ({positions: new Float32Array([width, 0, 0])}) as Packet

function mount(
  runtime: ModelingRuntime,
  seeded = true,
  resolve?: Parameters<typeof bindSolid>[6],
  authored = false,
) {
  const value = {
    modelingDocument: encode(box),
    modelingParams: {...initialSize},
  }
  let changed: ((snapshot: typeof value) => void) | undefined
  const object = {
    address: {projectId: 'test', objectKey: 'Wall'},
    sheet: {sequence: {position: 0}},
    value,
    props: {modelingParams: {width: 'width'}, modelingDocument: 'document'},
    onValuesChange: (listener: typeof changed) => {
      changed = listener
      return () => {
        changed = undefined
      }
    },
  }
  const set = jest.fn((field: 'width' | 'document', next: number | string) => {
    if (field === 'document') value.modelingDocument = String(next)
    else value.modelingParams = {...value.modelingParams, [field]: Number(next)}
  })
  const transaction = jest.fn((write: (api: {set: typeof set}) => void) => {
    write({set})
    changed?.(value)
  })
  mockStudio = {selection: [object], transaction}
  const apply = jest.fn()
  const settle = jest.fn()
  const seed = packet(1)
  const controller = bindSolid(
    object as unknown as Parameters<typeof bindSolid>[0],
    runtime,
    apply,
    settle,
    true,
    seeded ? {...solid(1), mesh: seed, authored} : undefined,
    resolve,
  )
  function undo(width: number) {
    value.modelingParams = {...initialSize, width}
    changed?.(value)
  }
  return {controller, apply, transaction, value, undo, seed, settle}
}

function deferredRuntime() {
  const runtime = new ModelingRuntime({enabled: true})
  const replies: {
    resolve: (packet: Packet) => void
    reject: (reason: Error) => void
  }[] = []
  jest.spyOn(runtime, 'evaluate').mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        replies.push({resolve, reject})
      }),
  )
  return {runtime, replies}
}

test('120 overlapping drags settle newest first, then stale replies leave the single confirmation intact', async () => {
  const {runtime, replies} = deferredRuntime()
  const {controller, transaction, apply, value} = mount(runtime)
  try {
    const previews = Array.from({length: 120}, (_, i) =>
      controller.previewEdit(solid(i + 2), controller.revision()),
    )
    expect(replies).toHaveLength(120)
    const latest = packet(121)
    replies[119].resolve(latest)
    expect(await previews[119]).toBe(true)
    expect(apply).toHaveBeenLastCalledWith(latest)
    expect(transaction).not.toHaveBeenCalled()
    const saving = controller.change(solid(121), true)
    const exact = packet(121)
    replies[120].resolve(exact)
    expect(await saving).toBe(true)
    for (let i = 118; i >= 0; i--) {
      if (i % 2) replies[i].reject(new Error('stale failure'))
      else replies[i].resolve(packet(i + 2))
    }
    expect((await Promise.all(previews)).filter(Boolean)).toEqual([true])
    expect(apply).toHaveBeenCalledTimes(3)
    expect(controller.packet()).toBe(exact)
    expect(controller.isExact()).toBe(true)
    expect(transaction).toHaveBeenCalledTimes(1)
    expect(value.modelingParams.width).toBe(121)
  } finally {
    controller.dispose()
    runtime.dispose()
  }
})

test('Esc restores the last commit, undo wins over confirmation and a deleted mount cannot paint after reopen', async () => {
  const {runtime, replies} = deferredRuntime()
  const {controller, transaction, apply, undo, seed} = mount(runtime)
  try {
    const preview = controller.change(solid(2), false)
    replies[0].resolve(packet(2))
    await preview
    const cancelled = controller.change(solid(3), true)
    mockCancel!()
    replies[1].resolve(packet(3))
    expect(await cancelled).toBe(false)
    expect(apply).toHaveBeenLastCalledWith(seed)
    expect(controller.isExact()).toBe(true)
    const pending = controller.change(solid(4), true)
    undo(5)
    const restored = packet(5)
    replies[3].resolve(restored)
    await controller.awaitExact()
    replies[2].resolve(packet(4))
    expect(await pending).toBe(false)
    expect(controller.packet()).toBe(restored)
    expect(apply).toHaveBeenLastCalledWith(restored)
    const deleting = controller.change(solid(6), true)
    controller.dispose()
    apply.mockClear()
    const reopened = mount(runtime, false)
    try {
      const fresh = packet(1)
      replies[5].resolve(fresh)
      await reopened.controller.awaitExact()
      // Gesture cleanup may arrive after the placement has unmounted.
      controller.cancel()
      replies[4].resolve(packet(6))
      expect(await deleting).toBe(false)
      expect(apply).not.toHaveBeenCalled()
      expect(reopened.apply.mock.calls).toEqual([[fresh]])
      expect(reopened.controller.isExact()).toBe(true)
      expect(reopened.transaction).not.toHaveBeenCalled()
      expect(transaction).not.toHaveBeenCalled()
    } finally {
      reopened.controller.dispose()
    }
  } finally {
    controller.dispose()
    runtime.dispose()
  }
})

function workerRuntime(enabled = true) {
  const workers: {
    terminate: jest.Mock
    postMessage: jest.Mock
    onmessage: jest.Mock
  }[] = []
  const runtime = new ModelingRuntime({
    enabled,
    wasmUrl: 'local.wasm',
    workerFactory: () => {
      const worker = {
        terminate: jest.fn(),
        postMessage: jest.fn(),
        onmessage: jest.fn(),
      }
      workers.push(worker)
      return worker as unknown as Worker
    },
  })
  return {runtime, workers}
}

test.each([
  'timeout',
  'RangeError: WebAssembly.Memory(): out of memory',
  'TypeError: Failed to fetch',
  'ReferenceError: WebAssembly is not defined',
])('a worker fault (%s) blocks writes until a clean rebuild', async (error) => {
  jest.useFakeTimers()
  const {runtime, workers} = workerRuntime()
  const {controller, transaction, apply, value, seed} = mount(runtime)
  try {
    const edit = controller.change(solid(2), true)
    if (error === 'timeout') jest.advanceTimersByTime(30_000)
    else
      workers[0].onmessage({
        data: {id: 1, protocol: modelingWorkerProtocol, invalid: false, error},
      })
    expect(await edit).toBe(false)
    expect(controller.read().status).toBe('failed')
    expect(controller.canPaste()).toBe(false)
    expect(controller.available()).toBe(false)
    expect(await controller.change(solid(3), true)).toBe(false)
    expect(controller.packet()).toBe(seed)
    expect(value).toEqual({
      modelingDocument: encode(box),
      modelingParams: initialSize,
    })
    expect(transaction).not.toHaveBeenCalled()
    expect(workers[0].terminate).toHaveBeenCalledTimes(1)
    controller.retry()
    const recovered = packet(1)
    workers[0].onmessage({
      data: {id: 2, protocol: modelingWorkerProtocol, mesh: packet(999)},
    })
    workers[1].onmessage({
      data: {id: 2, protocol: modelingWorkerProtocol, mesh: recovered},
    })
    await controller.awaitExact()
    expect(controller.packet()).toBe(recovered)
    expect(apply).toHaveBeenLastCalledWith(recovered)
    expect(controller.isExact()).toBe(true)
    const next = controller.change(solid(4), true)
    workers[1].onmessage({
      data: {id: 3, protocol: modelingWorkerProtocol, mesh: packet(4)},
    })
    expect(await next).toBe(true)
    expect(transaction).toHaveBeenCalledTimes(1)
  } finally {
    controller.dispose()
    runtime.dispose()
    jest.useRealTimers()
  }
})

test('an Agent worker failure makes the model unavailable, but a stale write guard only cancels the edit', async () => {
  const {runtime, replies} = deferredRuntime()
  const {controller, transaction} = mount(runtime)
  try {
    const stale = controller.change(
      solid(2),
      true,
      controller.revision(),
      () => {
        throw new Error('revision conflict')
      },
    )
    replies[0].resolve(packet(2))
    await expect(stale).rejects.toThrow('revision conflict')
    expect(controller.isExact()).toBe(true)
    const failed = controller.change(
      solid(3),
      true,
      controller.revision(),
      () => {},
    )
    replies[1].reject(new Error('worker failed'))
    await expect(failed).rejects.toThrow('worker failed')
    expect(controller.read().status).toBe('failed')
    expect(controller.canPaste()).toBe(false)
    expect(controller.available()).toBe(false)
    expect(transaction).not.toHaveBeenCalled()
  } finally {
    controller.dispose()
    runtime.dispose()
  }
})

test('disabled modeling can render a saved solid but cannot request edits', async () => {
  const {runtime, workers} = workerRuntime(false)
  const {controller, transaction, settle} = mount(runtime, false)
  try {
    workers[0].onmessage({
      data: {id: 1, protocol: modelingWorkerProtocol, mesh: packet(1)},
    })
    await controller.awaitExact()
    expect(controller.isExact()).toBe(true)
    expect(controller.editable).toBe(false)
    expect(controller.canPaste()).toBe(false)
    expect(settle).toHaveBeenCalledTimes(1)
    expect(await controller.change(solid(2), true)).toBe(false)
    expect(workers[0].postMessage).toHaveBeenCalledTimes(1)
    expect(transaction).not.toHaveBeenCalled()
  } finally {
    controller.dispose()
    runtime.dispose()
  }
})

test('a runtime shutdown settles an interrupted confirmation without leaving the controller saving', async () => {
  const {runtime} = workerRuntime()
  const {controller, transaction, seed} = mount(runtime)
  try {
    const pending = controller.change(solid(2), true)
    expect(controller.read().status).toBe('saving')
    runtime.dispose()
    expect(await pending).toBe(false)
    expect(controller.isExact()).toBe(true)
    expect(controller.packet()).toBe(seed)
    expect(transaction).not.toHaveBeenCalled()
  } finally {
    controller.dispose()
    runtime.dispose()
  }
})

test('an offline first load settles without a mesh or a write, then retries the saved input', async () => {
  const {runtime, workers} = workerRuntime()
  const {controller, settle, apply, transaction, value} = mount(runtime, false)
  try {
    workers[0].onmessage({
      data: {
        id: 1,
        protocol: modelingWorkerProtocol,
        error: 'TypeError: Failed to fetch',
      },
    })
    await controller.awaitExact()
    expect(settle).toHaveBeenCalledTimes(1)
    expect(controller.packet()).toBeUndefined()
    expect(controller.read().status).toBe('failed')
    expect(await controller.change(solid(2), true)).toBe(false)
    expect(apply).not.toHaveBeenCalled()
    expect(transaction).not.toHaveBeenCalled()
    expect(value.modelingDocument).toBe(encode(box))
    controller.retry()
    const saved = packet(1)
    workers[1].onmessage({
      data: {id: 2, protocol: modelingWorkerProtocol, mesh: saved},
    })
    await controller.awaitExact()
    expect(controller.isExact()).toBe(true)
    expect(apply.mock.calls).toEqual([[saved]])
  } finally {
    controller.dispose()
    runtime.dispose()
  }
})

test('retains the last valid gesture mesh after a rejected preview and cancels without a transaction', async () => {
  const {runtime, replies} = deferredRuntime()
  const {controller, apply, seed, transaction} = mount(runtime)
  try {
    const rev = controller.revision()
    const first = controller.previewEdit(solid(2), rev)
    const good = packet(2)
    replies[0].resolve(good)
    expect(await first).toBe(true)
    const bad = controller.previewEdit(solid(3), rev)
    replies[1].reject(new InvalidGeometry())
    expect(await bad).toBe(false)
    expect(await controller.previewEdit(solid(-1), rev)).toBe(false)
    expect(apply).toHaveBeenLastCalledWith(good)
    expect(controller.read().size.width).toBe(2)
    expect(controller.isExact()).toBe(false)
    controller.cancel()
    expect(apply).toHaveBeenLastCalledWith(seed)
    expect(controller.isExact()).toBe(true)
    expect(transaction).not.toHaveBeenCalled()
  } finally {
    controller.dispose()
    runtime.dispose()
  }
})

test('modifier inspection isolates upstream geometry from history and drops a stale response', async () => {
  const {runtime, replies} = deferredRuntime()
  const {controller, apply, seed, transaction, undo} = mount(runtime)
  try {
    const rev = controller.revision()
    const inspect = controller.inspect(solid(2), rev)
    const prefix = packet(2)
    replies[0].resolve(prefix)
    expect(await inspect).toBe(true)
    expect(controller.packet()).toBe(seed)
    expect(controller.inspecting()).toBe(true)
    expect(controller.isExact()).toBe(false)
    expect(apply).toHaveBeenLastCalledWith(prefix)
    controller.cancel()
    expect(apply).toHaveBeenLastCalledWith(seed)
    expect(controller.isExact()).toBe(true)
    const stale = controller.inspect(solid(3), rev)
    undo(4)
    const fresh = packet(4)
    replies[2].resolve(fresh)
    replies[1].resolve(packet(3))
    expect(await stale).toBe(false)
    expect(controller.inspecting()).toBe(false)
    expect(apply).toHaveBeenLastCalledWith(fresh)
    expect(transaction).not.toHaveBeenCalled()
  } finally {
    controller.dispose()
    runtime.dispose()
  }
})

test('failed saved geometry can inspect upstream, cancel to the same failure and repair in one edit', async () => {
  const {runtime, replies} = deferredRuntime()
  const {controller, transaction, apply} = mount(runtime, false)
  try {
    replies[0].reject(new InvalidGeometry(undefined, 'op1'))
    await controller.awaitExact()
    const failed = controller.read()
    expect(failed).toMatchObject({status: 'failed', failedStep: 'op1'})
    const rev = controller.revision()
    const inspect = controller.inspect(solid(2), rev)
    replies[1].resolve(packet(2))
    expect(await inspect).toBe(true)
    controller.cancel()
    expect(controller.read()).toEqual(failed)
    expect(controller.packet()).toBeUndefined()
    expect(transaction).not.toHaveBeenCalled()
    const repair = controller.inspect(solid(2), rev)
    replies[2].resolve(packet(2))
    expect(await repair).toBe(true)
    const submit = controller.change(solid(3), true, rev)
    const fixed = packet(3)
    replies[3].resolve(fixed)
    expect(await submit).toBe(true)
    expect(controller.isExact()).toBe(true)
    expect(controller.inspecting()).toBe(false)
    expect(apply).toHaveBeenLastCalledWith(fixed)
    expect(transaction).toHaveBeenCalledTimes(1)
  } finally {
    controller.dispose()
    runtime.dispose()
  }
})

test('moving a linked cutter invalidates an in-flight inspection and an already visible edit before confirmation', async () => {
  const {runtime, replies} = deferredRuntime()
  let stamp = ''
  const {controller, apply, seed, transaction} = mount(
    runtime,
    true,
    (shape) => ({shape, stamp, missing: false}),
  )
  try {
    const rev = controller.revision()
    const inspect = controller.inspect(solid(2), rev)
    stamp = 'moved'
    replies[0].resolve(packet(2))
    expect(await inspect).toBe(false)
    expect(controller.inspecting()).toBe(false)
    expect(apply).toHaveBeenLastCalledWith(seed)
    stamp = ''
    const preview = controller.previewEdit(solid(2), rev)
    replies[1].resolve(packet(2))
    expect(await preview).toBe(true)
    stamp = 'another epoch'
    expect(await controller.change(solid(2), true, rev)).toBe(false)
    expect(replies).toHaveLength(2)
    expect(apply).toHaveBeenLastCalledWith(seed)
    expect(transaction).not.toHaveBeenCalled()
  } finally {
    controller.dispose()
    runtime.dispose()
  }
})

test('F9 follows an authored box through previews and confirmation, but not undo or agent writes', async () => {
  const {runtime, replies} = deferredRuntime()
  const {controller, undo} = mount(runtime, true, undefined, true)
  try {
    const seed = controller.lastEdit()
    expect(seed).toEqual({kind: 'base', id: 'base'})
    const preview = controller.previewEdit(solid(2), controller.revision())
    replies[0].resolve(packet(2))
    await preview
    expect(controller.lastEdit()).toBeUndefined()
    controller.cancel()
    expect(controller.lastEdit()).toBe(seed)
    const apply = controller.change(solid(3), true)
    replies[1].resolve(packet(3))
    expect(await apply).toBe(true)
    expect(controller.lastEdit()).toEqual(seed)
    expect(controller.lastEdit()).not.toBe(seed)
    undo(1)
    replies[2].resolve(packet(1))
    await Promise.resolve()
    expect(controller.lastEdit()).toBeUndefined()
    const agent = controller.change(
      solid(4),
      true,
      controller.revision(),
      () => {},
    )
    replies[3].resolve(packet(4))
    expect(await agent).toBe(true)
    expect(controller.lastEdit()).toBeUndefined()
  } finally {
    controller.dispose()
    runtime.dispose()
  }
})

test('viewport size edits and replay resolve saved expressions without baking animation into history', async () => {
  const {runtime, replies} = deferredRuntime()
  const {controller, transaction, value, undo} = mount(runtime)
  try {
    const shape = {
      kind: 'box' as const,
      openings: [
        {
          id: 'opening01',
          width: 0.1,
          height: 0.7,
          bottom: 0,
          centerX: 0,
          enabled: true,
        },
      ],
      bindings: [
        {id: 'opening01', field: 'width', expression: '(box.width - 2) / 8'},
      ],
    }
    const stored = encode(shape)
    value.modelingDocument = stored
    undo(4)
    replies[0].resolve(packet(4))
    await controller.awaitExact()
    expect(controller.read().shape).toMatchObject({openings: [{width: 0.25}]})
    expect(value.modelingDocument).toBe(stored)
    expect(transaction).not.toHaveBeenCalled()

    const gesture = pushFace(
      controller.read(),
      {role: 6, point: [0, 0, 0], normal: [1, 0, 0]},
      0.05,
    )
    expect(await controller.change(gesture, true)).toBe(false)
    expect(controller.read()).toMatchObject({
      failedStep: 'opening01',
      detail: expect.stringContaining('opening01.width'),
      shape: {openings: [{width: 0.25, centerX: 0}]},
    })
    expect(transaction).not.toHaveBeenCalled()
    expect(replies).toHaveLength(1)

    const change = controller.change(
      {...solid(6), shape: controller.read().shape},
      true,
    )
    replies[1].resolve(packet(6))
    expect(await change).toBe(true)
    expect(controller.read().shape).toMatchObject({openings: [{width: 0.5}]})
    expect(decode(value.modelingDocument)).toEqual(controller.read().shape)
    expect(transaction).toHaveBeenCalledTimes(1)

    value.modelingDocument = stored
    undo(4)
    replies[2].resolve(packet(4))
    await controller.awaitExact()
    expect(controller.read().shape).toMatchObject({openings: [{width: 0.25}]})
    undo(2)
    expect(controller.read()).toMatchObject({
      status: 'failed',
      failedStep: 'opening01',
      detail: expect.stringContaining('opening01.width'),
    })
    expect(replies).toHaveLength(3)
    undo(3)
    replies[3].resolve(packet(3))
    await controller.awaitExact()
    expect(controller.read().shape).toMatchObject({openings: [{width: 0.125}]})
    expect(value.modelingDocument).toBe(stored)
    expect(transaction).toHaveBeenCalledTimes(1)
  } finally {
    controller.dispose()
    runtime.dispose()
  }
})
