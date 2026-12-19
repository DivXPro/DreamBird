export function debounceBackgroundTask(task: () => void, delayMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined

  function cancel() {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
  }

  function flush() {
    if (timer === undefined) return
    cancel()
    task()
  }

  function schedule() {
    cancel()
    timer = setTimeout(flush, delayMs)
    if (typeof timer === 'object' && typeof timer.unref === 'function') {
      timer.unref()
    }
  }

  return {schedule, cancel, flush}
}
