import {useLayoutEffect, useRef, useState} from 'react'
import type {SolidController} from './commands'
import type {Solid} from './document'

export type ToolStatus = 'idle' | 'pending' | 'ready' | 'invalid' | 'saving'

// One owner per modal tool. A confirmation while evaluating refers to that
// exact sample. In particular, a late worker result cannot validate a newer
// invalid draft or turn a cancelled drag into a history entry.
export function toolSession(
  controller: SolidController,
  close: () => void,
  report: (status: ToolStatus) => void,
) {
  const {size, shape} = controller.read()
  const initial: Solid = {size, shape}
  const revision = controller.revision()
  const stamp = controller.linkStamp()
  const time = controller.object.sheet.sequence.position
  const current = () =>
    controller.revision() === revision &&
    controller.linkStamp() === stamp &&
    controller.object.sheet.sequence.position === time
  let frame = 0,
    serial = 0
  let status: ToolStatus = 'idle'
  let latest: Solid | undefined
  let confirming = false,
    ended = false
  function set(next: ToolStatus) {
    status = next
    report(next)
  }
  // React can run an effect setup again after a development-only cleanup.
  // Invalidate outstanding replies across that boundary as well.
  function activate() {
    if (!ended) return
    ended = false
    confirming = false
    latest = undefined
    set('idle')
  }
  function dispose() {
    if (ended) return
    ended = true
    serial++
    cancelAnimationFrame(frame)
    if (
      controller.revision() === revision &&
      status !== 'idle' &&
      status !== 'saving'
    )
      controller.cancel()
  }
  function cancel() {
    if (ended) return
    dispose()
    close()
  }
  function check() {
    if (
      !current() ||
      ['failed', 'unsupported', 'loading'].includes(controller.read().status)
    )
      cancel()
  }
  function commit() {
    if (ended || !latest || status === 'saving') return
    if (!current()) return cancel()
    if (status === 'pending') {
      confirming = true
      return
    }
    if (status !== 'ready') return
    set('saving')
    const done = (ok: boolean) => {
      if (ended) return
      if (!ok && current()) {
        confirming = false
        set('invalid')
        return
      }
      ended = true
      close()
    }
    void controller.change(latest, true, revision).then(done, () => done(false))
  }
  function preview(next: Solid | undefined) {
    if (ended || status === 'saving' || confirming) return
    if (!current()) return cancel()
    cancelAnimationFrame(frame)
    const ticket = ++serial
    latest = next
    if (!next) {
      controller.cancel()
      set('invalid')
      return
    }
    set('pending')
    frame = requestAnimationFrame(() => {
      if (!current()) return cancel()
      const done = (ok: boolean) => {
        if (ended || ticket !== serial) return
        if (!current()) return cancel()
        set(ok ? 'ready' : 'invalid')
        if (confirming && ok) commit()
        else confirming = false
      }
      void controller.previewEdit(next, revision).then(done, () => done(false))
    })
  }
  return {
    initial,
    revision,
    preview,
    commit,
    cancel,
    check,
    dispose,
    activate,
    frozen: () => ended || confirming || status === 'saving',
  }
}

export function useToolPreview(controller: SolidController, close: () => void) {
  const closeRef = useRef(close)
  closeRef.current = close
  const [status, report] = useState<ToolStatus>('idle')
  const [session] = useState(() =>
    toolSession(controller, () => closeRef.current(), report),
  )
  useLayoutEffect(() => {
    session.activate()
    const stop = controller.subscribe(session.check)
    window.addEventListener('blur', session.cancel)
    return () => {
      stop()
      window.removeEventListener('blur', session.cancel)
      session.dispose()
    }
  }, [controller, session])
  return {...session, status}
}
