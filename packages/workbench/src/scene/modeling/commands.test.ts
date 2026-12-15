import {bindSolid} from './commands'
import {appendEffect, box, encode, initialSize} from './document'
import type {Packet} from './kernel'
import {ModelingRuntime} from './runtime'

jest.mock('../../runtime', () => ({
  getProjectUserEditing: () => ({readOnly: true, onCancel: () => () => {}}),
}))
jest.mock('../agent/propAccess', () => ({}))

test('read-only linked solids ignore stale replies, block stale captures and recover after tool removal', async () => {
  const shape = appendEffect(box, {
    kind: 'boolean',
    operation: 'difference',
    source: 'tool',
    triangles: Array(36).fill(0),
  })
  const value = {modelingDocument: encode(shape), modelingParams: initialSize}
  const obj = {
    address: {projectId: 'test'},
    value,
    onValuesChange: () => () => {},
  } as unknown as Parameters<typeof bindSolid>[0]
  const runtime = new ModelingRuntime()
  const worker = jest.spyOn(runtime, 'evaluate')
  const applied = jest.fn()
  const fallback = {} as Packet
  const latest = {} as Packet
  let stamp = 'first'
  const controller = bindSolid(
    obj,
    runtime,
    applied,
    jest.fn(),
    true,
    {shape, size: initialSize, mesh: fallback},
    () => ({shape, stamp, missing: stamp === 'missing'}),
  )
  try {
    const revision = controller.revision()
    expect(controller.isExact()).toBe(false)
    worker.mockResolvedValueOnce({} as Packet).mockResolvedValueOnce(latest)
    controller.syncLinks()
    stamp = 'second'
    await Promise.resolve()
    expect(controller.isExact()).toBe(false)
    await Promise.resolve()
    expect(applied.mock.calls).toEqual([[fallback], [latest]])
    expect(controller.isExact()).toBe(true)
    controller.syncLinks()
    expect(worker).toHaveBeenCalledTimes(2)

    stamp = 'empty'
    worker.mockRejectedValueOnce(new Error('empty result'))
    controller.syncLinks()
    await Promise.resolve()
    await Promise.resolve()
    expect(controller.read().linkError).toBe(true)
    expect(controller.isExact()).toBe(false)
    controller.syncLinks()
    expect(worker).toHaveBeenCalledTimes(3)
    stamp = 'second'
    controller.syncLinks()
    expect(controller.isExact()).toBe(true)
    expect(applied).toHaveBeenCalledTimes(2)

    stamp = 'missing'
    worker.mockResolvedValueOnce(fallback)
    controller.syncLinks()
    await Promise.resolve()
    expect(controller.read().missingTool).toBe(true)
    expect(applied).toHaveBeenLastCalledWith(fallback)
    expect(controller.isExact()).toBe(true)
    stamp = 'restored'
    worker.mockResolvedValueOnce(latest)
    controller.syncLinks()
    await Promise.resolve()
    expect(controller.read().missingTool).toBe(false)
    expect(applied).toHaveBeenLastCalledWith(latest)
    expect(controller.revision()).toBe(revision)
    expect(value.modelingDocument).toBe(encode(shape))
  } finally {
    controller.dispose()
    runtime.dispose()
  }
})
