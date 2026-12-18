import {ModelingRuntime} from './runtime'
import {initialSize} from './document'
import {modelingWorkerProtocol} from './kernel'

function setup() {
  const worker = {
    postMessage: jest.fn(),
    terminate: jest.fn(),
    onmessage: jest.fn(),
    onerror: jest.fn(),
  }
  const runtime = new ModelingRuntime({
    workerFactory: () => worker as unknown as Worker,
    wasmUrl: 'test.wasm',
  })
  const answer = (id: number) =>
    worker.onmessage({data: {id, protocol: modelingWorkerProtocol, mesh: {id}}})
  return {runtime, worker, answer}
}

test('only latest preview survives and exact requests go first', async () => {
  const {runtime, worker, answer} = setup()
  const a = {},
    b = {}
  const first = runtime.evaluate(a, initialSize, true)
  const second = runtime.evaluate(a, initialSize, true)
  const last = runtime.evaluate(a, initialSize, true)
  const exact = runtime.evaluate(b, initialSize)
  expect(await first).toBeUndefined()
  expect(await second).toBeUndefined()
  answer(1)
  expect(worker.postMessage.mock.calls[1][0].id).toBe(4)
  answer(1)
  answer(4)
  expect(await exact).toEqual({id: 4})
  answer(3)
  expect(await last).toEqual({id: 3})
  expect(worker.postMessage).toHaveBeenCalledTimes(3)
  runtime.dispose()
})

test('watchdog rejects queued work, a terminated worker cannot answer for a new session', async () => {
  jest.useFakeTimers()
  try {
    const {runtime, worker, answer} = setup()
    const first = runtime.evaluate({}, initialSize)
    const next = runtime.evaluate({}, initialSize)
    const old = worker.onmessage
    jest.advanceTimersByTime(5001)
    await expect(first).rejects.toThrow('timed out')
    await expect(next).rejects.toThrow('timed out')
    expect(worker.terminate).toHaveBeenCalledTimes(1)
    const fresh = runtime.evaluate({}, initialSize)
    old({data: {protocol: modelingWorkerProtocol, id: 1, mesh: {id: 1}}})
    answer(3)
    expect(await fresh).toEqual({id: 3})
    runtime.dispose()
  } finally {
    jest.useRealTimers()
  }
})

test('startup failure, cancellation and shutdown settle all callers', async () => {
  const blocked = new ModelingRuntime({
    workerFactory: () => {
      throw new Error('CSP')
    },
  })
  await expect(blocked.evaluate({}, initialSize)).rejects.toThrow('CSP')
  const {runtime} = setup()
  const obj = {}
  const first = runtime.evaluate(obj, initialSize)
  const next = runtime.evaluate({}, initialSize)
  runtime.cancel(obj)
  expect(await first).toBeUndefined()
  runtime.dispose()
  expect(await next).toBeUndefined()
})

test('crossing diagnostics reject only the invalid request and allow the next job to finish', async () => {
  const {runtime, worker, answer} = setup()
  const bad = runtime.evaluate({}, initialSize)
  const next = runtime.evaluate({}, initialSize)
  worker.onmessage({
    data: {
      id: 1,
      protocol: modelingWorkerProtocol,
      invalid: true,
      crossing: [0, 2],
    },
  })
  await expect(bad).rejects.toMatchObject({crossing: [0, 2]})
  answer(2)
  expect(await next).toEqual({id: 2})
  expect(worker.terminate).not.toHaveBeenCalled()
  runtime.dispose()
})

test('invalid modifier includes its stable ID and a previous protocol cannot commit a result', async () => {
  const {runtime, worker} = setup()
  const bad = runtime.evaluate({}, initialSize)
  worker.onmessage({
    data: {
      id: 1,
      protocol: modelingWorkerProtocol,
      invalid: true,
      effectId: 'op3',
    },
  })
  await expect(bad).rejects.toMatchObject({effectId: 'op3'})
  expect(worker.terminate).not.toHaveBeenCalled()
  const stale = runtime.evaluate({}, initialSize)
  worker.onmessage({
    data: {id: 2, protocol: modelingWorkerProtocol - 1, mesh: {id: 2}},
  })
  await expect(stale).rejects.toThrow('Invalid modeling reply')
  expect(worker.terminate).toHaveBeenCalledTimes(1)
  runtime.dispose()
})

test('120 drag samples keep the last preview, ignore late replies and never revive a cancelled edit', async () => {
  const {runtime, worker, answer} = setup()
  const target = {}
  try {
    const drags = Array.from({length: 120}, (_, i) =>
      runtime.evaluate(target, {...initialSize, width: i + 1}, true),
    )
    expect(worker.postMessage).toHaveBeenCalledTimes(1)
    answer(1)
    expect(worker.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({id: 120, size: {...initialSize, width: 120}}),
    )
    answer(120)
    const cancelled = runtime.evaluate(target, initialSize, true)
    runtime.cancel(target)
    const reopened = runtime.evaluate({}, initialSize)
    answer(121)
    answer(1)
    answer(120)
    answer(122)
    const results = await Promise.all(drags)
    expect(results.slice(0, -1).every((r) => r === undefined)).toBe(true)
    expect(results.at(-1)).toEqual({id: 120})
    expect(await cancelled).toBeUndefined()
    expect(await reopened).toEqual({id: 122})
    expect(worker.postMessage).toHaveBeenCalledTimes(4)
  } finally {
    runtime.dispose()
  }
  expect(worker.terminate).toHaveBeenCalledTimes(1)
})
