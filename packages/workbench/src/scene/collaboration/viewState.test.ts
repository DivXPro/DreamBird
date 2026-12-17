import {createSessionView} from './viewState'

describe('session view state', () => {
  it('isolates sessions and snapshots from caller mutations', () => {
    const a = createSessionView()
    const b = createSessionView()
    const camera = {position: [1, 2, 3]}
    const selection = ['box']
    const old = a.getSnapshot()
    a.update({
      camera,
      selection,
      playhead: 4,
      tool: 'move',
      brush: {size: 3},
      cageVisible: false,
      precision: 2,
      gesture: {drag: true},
    })
    camera.position[0] = 9
    selection.push('other')
    expect(a.getSnapshot().camera).toEqual({position: [1, 2, 3]})
    expect(a.getSnapshot().selection).toEqual(['box'])
    expect(Object.isFrozen(a.getSnapshot().camera)).toBe(true)
    expect(old.playhead).toBe(0)
    expect(b.getSnapshot()).toEqual(old)
  })

  it('notifies subscribers and cleans up on disposal', () => {
    const view = createSessionView({gesture: {drag: true}})
    const listener = jest.fn()
    const unsubscribe = view.subscribe(listener)
    view.update({playhead: 2})
    expect(listener).toHaveBeenCalledWith(view.getSnapshot())
    unsubscribe()
    view.update({playhead: 3})
    expect(listener).toHaveBeenCalledTimes(1)
    view.dispose()
    view.dispose()
    expect(view.getSnapshot().gesture).toBeNull()
    expect(() => view.update({playhead: 4})).toThrow()
    expect(() => view.subscribe(listener)).toThrow()
  })

  it('rejects invalid patches atomically', () => {
    const view = createSessionView()
    const listener = jest.fn()
    view.subscribe(listener)
    const before = view.getSnapshot()
    expect(() => view.update({playhead: NaN})).toThrow()
    expect(() => view.update({precision: -1})).toThrow()
    expect(() => view.update({camera: {bad: Infinity}})).toThrow()
    const cycle: any = {}
    cycle.self = cycle
    expect(() => view.update({gesture: cycle})).toThrow()
    expect(view.getSnapshot()).toBe(before)
    expect(listener).not.toHaveBeenCalled()
  })
})
