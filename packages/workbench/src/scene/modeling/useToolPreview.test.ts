/*
 * @jest-environment jsdom
 */
import {toolSession} from './useToolPreview'
import type {SolidController} from './commands'
import {box, initialSize} from './document'

const sample = (width: number) => ({shape: box, size: {...initialSize, width}})
function mount() {
  const sequence = {position: 0}
  const frames: FrameRequestCallback[] = []
  const workers: ((ok: boolean) => void)[] = []
  jest
    .spyOn(window, 'requestAnimationFrame')
    .mockImplementation((cb) => frames.push(cb))
  jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    if (id) frames[id - 1] = () => {}
  })
  const controller = {
    read: () => ({...sample(1), status: 'ready'}),
    object: {sheet: {sequence}},
    linkStamp: () => '',
    revision: () => 'baseline',
    change: jest.fn().mockResolvedValue(true),
    cancel: jest.fn(),
    previewEdit: jest.fn(
      () => new Promise<boolean>((resolve) => workers.push(resolve)),
    ),
  }
  const close = jest.fn()
  const report = jest.fn()
  const session = toolSession(
    controller as unknown as SolidController,
    close,
    report,
  )
  return {session, controller, frames, workers, sequence, report, close}
}
afterEach(() => jest.restoreAllMocks())
test('coalesces pointer samples and confirms only the pending valid draft once', async () => {
  const {session, controller, frames, workers, close} = mount()
  session.preview(sample(2))
  session.preview(sample(3))
  frames.forEach((cb) => cb(0))
  expect(controller.previewEdit).toHaveBeenCalledTimes(1)
  session.preview(sample(4))
  frames[2](1)
  session.commit()
  session.preview(sample(5))
  workers[0](true)
  await Promise.resolve()
  expect(controller.change).not.toHaveBeenCalled()
  workers[1](true)
  await Promise.resolve()
  session.commit()
  expect(controller.change).toHaveBeenCalledTimes(1)
  expect(controller.change).toHaveBeenCalledWith(sample(4), true, 'baseline')
  await Promise.resolve()
  expect(close).toHaveBeenCalledTimes(1)
})
test.each(['time', 'cancel', 'invalid', 'dispose'])(
  'late results after %s never write history',
  async (reason) => {
    const {session, controller, frames, workers, sequence} = mount()
    session.preview(sample(2))
    frames[0](0)
    if (reason === 'invalid') session.preview(undefined)
    else if (reason === 'time') sequence.position++
    else if (reason === 'cancel') session.cancel()
    else session.dispose()
    workers[0](true)
    await Promise.resolve()
    session.commit()
    expect(controller.change).not.toHaveBeenCalled()
    expect(controller.cancel).toHaveBeenCalled()
  },
)
test('an invalid pending confirmation does not auto-accept a later repair', async () => {
  const {session, controller, frames, workers, report} = mount()
  session.preview(sample(3))
  frames[0](0)
  session.commit()
  workers[0](false)
  await Promise.resolve()
  expect(report).toHaveBeenLastCalledWith('invalid')
  session.preview(sample(4))
  frames[1](1)
  workers[1](true)
  await Promise.resolve()
  expect(report).toHaveBeenLastCalledWith('ready')
  expect(controller.change).not.toHaveBeenCalled()
})
