import {useLayoutEffect, useRef, useState} from 'react'
import type {SolidController} from './commands'
import type {Solid} from './document'
import {sharedUiEditing} from '../collaboration/sharedUiEditing'
import {changeModeling} from './sharedModeling'

export type ToolStatus = 'idle' | 'pending' | 'ready' | 'invalid' | 'saving'

// One owner per modal tool. A confirmation while evaluating refers to that
// exact sample. In particular, a late worker result cannot validate a newer
// invalid draft or turn a cancelled drag into a history entry.
export function toolSession(
  controller: SolidController,
  close: () => void,
  report: (status: ToolStatus) => void,
  submit?: (base: number) => Promise<boolean>,
) {
  const {size, shape} = controller.read()
  const initial: Solid = {size, shape}
  const revision = controller.revision()
  const stamp = controller.linkStamp()
  const shared = sharedUiEditing(controller.object)
  const base = shared?.revision()
  const time = controller.object.sheet.sequence.position
  const current = () =>
    controller.revision() === revision &&
    controller.linkStamp() === stamp &&
    (!shared || shared.accepts('modeling')) &&
    controller.object.sheet.sequence.position === time
  const session = previewSession<Solid>(
    current,
    () => {
      if (controller.revision() === revision) controller.cancel()
    },
    (next, exact) => {
      if (shared)
        return exact
          ? submit
            ? submit(base!)
            : changeModeling(controller, next, revision, base)
          : controller.previewEdit(next, revision, true)
      return exact
        ? controller.change(next, true, revision)
        : controller.previewEdit(next, revision)
    },
    close,
    report,
  )
  function check() {
    if (
      !current() ||
      ['failed', 'unsupported', 'loading'].includes(controller.read().status)
    )
      session.cancel()
  }
  return {initial, revision, check, ...session}
}

export function previewSession<T>(
  current: () => boolean,
  rollback: () => void,
  change: (next: T, exact: boolean, active: () => boolean) => Promise<boolean>,
  close: () => void,
  report: (status: ToolStatus) => void,
  cancelSaving = false,
) {
  let frame = 0,
    serial = 0
  let status: ToolStatus = 'idle'
  let latest: T | undefined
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
    if (status !== 'idle' && (status !== 'saving' || cancelSaving)) rollback()
  }
  function cancel() {
    if (ended) return
    dispose()
    close()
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
    void change(latest, true, () => !ended).then(done, () => done(false))
  }
  function preview(next: T | undefined) {
    if (ended || status === 'saving' || confirming) return
    if (!current()) return cancel()
    cancelAnimationFrame(frame)
    const ticket = ++serial
    latest = next
    if (!next) {
      rollback()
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
      void change(next, false, () => !ended && ticket === serial).then(
        done,
        () => done(false),
      )
    })
  }
  return {
    preview,
    commit,
    cancel,
    dispose,
    activate,
    frozen: () => ended || confirming || status === 'saving',
  }
}

export function useToolPreview(
  controller: SolidController,
  close: () => void,
  submit?: (base: number) => Promise<boolean>,
) {
  const closeRef = useRef(close)
  closeRef.current = close
  const [status, report] = useState<ToolStatus>('idle')
  const [session] = useState(() =>
    toolSession(controller, () => closeRef.current(), report, submit),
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
