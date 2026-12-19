import {debounceBackgroundTask} from './debounceBackgroundTask'

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

test('background expiry is coalesced without keeping the worker alive', async () => {
  const runtime = process as typeof process & {
    getActiveResourcesInfo(): string[]
  }
  const timers = () =>
    runtime.getActiveResourcesInfo().filter((type) => type === 'Timeout').length
  let calls = 0
  const task = debounceBackgroundTask(() => calls++, 10)
  const before = timers()
  task.schedule()
  task.schedule()
  expect(timers()).toBe(before)
  expect(calls).toBe(0)
  await wait(30)
  expect(calls).toBe(1)
})

test('teardown cancels expiration and flushing cannot repeat it', async () => {
  let calls = 0
  const task = debounceBackgroundTask(() => calls++, 10)
  task.schedule()
  task.cancel()
  task.flush()
  expect(calls).toBe(0)
  task.schedule()
  task.flush()
  expect(calls).toBe(1)
  await wait(30)
  expect(calls).toBe(1)
})
