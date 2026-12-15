import type {ProjectId} from '@dreamerbird/core/types/public'
import {
  getProjectUserEditing,
  setProjectReadOnly,
} from '@dreamerbird/workbench/projectUserEditing'

describe('project user editing', () => {
  test('is per-project and reflects a lock immediately', () => {
    const a = 'read-only-a' as ProjectId
    const b = 'read-only-b' as ProjectId

    expect(getProjectUserEditing(a).readOnly).toBe(false)
    expect(getProjectUserEditing(b).readOnly).toBe(false)

    setProjectReadOnly(a, true)

    expect(getProjectUserEditing(a).readOnly).toBe(true)
    expect(getProjectUserEditing(b).readOnly).toBe(false)
    expect(getProjectUserEditing(b).guard()).toEqual(expect.any(Function))
    expect(getProjectUserEditing(b).guard()()).toBe(true)
    expect(getProjectUserEditing(a).guard()()).toBe(false)

    setProjectReadOnly(a, false)
  })

  test('notifies subscribers only when the value changes', () => {
    const projectId = 'read-only-subscribe' as ProjectId
    const listener = jest.fn()
    const unsubscribe = getProjectUserEditing(projectId).subscribe(listener)

    setProjectReadOnly(projectId, true)
    setProjectReadOnly(projectId, true)
    setProjectReadOnly(projectId, false)

    expect(listener).toHaveBeenCalledTimes(2)

    unsubscribe()
    setProjectReadOnly(projectId, true)
    expect(listener).toHaveBeenCalledTimes(2)

    setProjectReadOnly(projectId, false)
  })

  test('cancels active user gestures synchronously when locking', () => {
    const projectId = 'read-only-cancel' as ProjectId
    const events: string[] = []
    const editing = getProjectUserEditing(projectId)
    const unsubscribeCancel = editing.onCancel(() => events.push('cancel'))
    const unsubscribeSubscribe = editing.subscribe(() =>
      events.push('subscribe'),
    )

    setProjectReadOnly(projectId, true)

    expect(events).toEqual(['cancel', 'subscribe'])

    setProjectReadOnly(projectId, true)
    expect(events).toEqual(['cancel', 'subscribe'])

    unsubscribeCancel()
    unsubscribeSubscribe()
    setProjectReadOnly(projectId, false)
    setProjectReadOnly(projectId, true)
    expect(events).toEqual(['cancel', 'subscribe'])

    setProjectReadOnly(projectId, false)
  })

  test('invalidates continuations across both lock and re-enable', () => {
    const projectId = 'read-only-epoch' as ProjectId
    const editing = getProjectUserEditing(projectId)
    const beforeLock = editing.guard()

    setProjectReadOnly(projectId, true)
    expect(beforeLock()).toBe(false)

    setProjectReadOnly(projectId, false)
    expect(beforeLock()).toBe(false)

    const afterReenable = editing.guard()
    expect(afterReenable()).toBe(true)

    setProjectReadOnly(projectId, true)
    expect(afterReenable()).toBe(false)
    setProjectReadOnly(projectId, false)
  })
})
