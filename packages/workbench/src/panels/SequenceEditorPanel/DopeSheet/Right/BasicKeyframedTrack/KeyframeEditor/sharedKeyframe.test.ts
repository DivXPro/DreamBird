import {registerKeyframeEditing} from '@dreamerbird/workbench/projectUserEditing'
import {captureSharedKeyframe} from './sharedKeyframe'

type Target = Parameters<typeof captureSharedKeyframe>[0]

function fixture(operation: 'camera' | 'path') {
  const projectId = 'shared-dot-test'
  const object = {
    address: {
      projectId,
      sheetId: 'Scene',
      sheetInstanceId: 'default',
      objectKey: 'Main',
    },
  }
  const target = {
    keyframe: {id: 'first', position: 1, value: 0.5},
    leaf: {
      sheetObject: {publicApi: object},
      pathToProp: operation === 'camera' ? ['position', 'x'] : ['progress'],
      propConf: {type: 'number'},
      trackId: 'track',
    },
  } as unknown as Target
  const submit = jest.fn(async () => true)
  let revision = 7
  let ready = true
  const unregister = registerKeyframeEditing(projectId, {
    properties: {camera: ['position.x'], path: ['progress']},
    forObject: (obj) => ({
      accepts: (op) => obj.address.objectKey === 'Main' && op === operation,
      revision: () => revision,
      ready: () => ready,
      submit,
    }),
  })
  return {
    target,
    object,
    submit,
    unregister,
    advance() {
      revision++
    },
    disable() {
      ready = false
    },
  }
}

test('shared camera dragging previews locally and submits one snapped component at the captured revision', () => {
  const f = fixture('camera')
  try {
    const preview = jest.fn()
    const drag = captureSharedKeyframe(f.target)!.drag(preview)
    drag.preview(1.1)
    drag.preview(2.25)
    expect(f.submit).not.toHaveBeenCalled()
    f.advance()
    drag.end(true)
    expect(preview).toHaveBeenLastCalledWith(undefined)
    expect(f.submit).toHaveBeenCalledTimes(1)
    expect(f.submit).toHaveBeenCalledWith(
      [
        {
          object: f.object,
          operation: 'camera',
          args: ['move_key', 'position.x', 'first', 2.25],
        },
      ],
      7,
    )
    expect(f.target.keyframe.position).toBe(1)
  } finally {
    f.unregister()
  }
})

test('path deletion pins menu-open revision and ignores cancelled, unchanged and disconnected gestures', () => {
  const f = fixture('path')
  try {
    const captured = captureSharedKeyframe(f.target)!
    for (const [time, moved] of [
      [2, false],
      [1, true],
      [NaN, true],
    ] as const) {
      const drag = captured.drag(jest.fn())
      drag.preview(time)
      drag.end(moved)
    }
    expect(f.submit).not.toHaveBeenCalled()
    f.advance()
    captured.remove()
    expect(f.submit).toHaveBeenCalledWith(
      [
        {
          object: f.object,
          operation: 'path',
          args: ['delete_key', 'progress', 'first'],
        },
      ],
      7,
    )
    f.disable()
    captured.remove()
    expect(captureSharedKeyframe(f.target)).toBeUndefined()
    f.unregister()
    captured.remove()
    expect(f.submit).toHaveBeenCalledTimes(1)
  } finally {
    f.unregister()
  }
})

test('shared dots reject multi-selection, foreign tracks, flattened paths and nonnumeric keys', () => {
  const f = fixture('camera')
  try {
    const byKeyframeId: Record<string, boolean> = {first: true}
    const selection = {
      byObjectKey: {Main: {byTrackId: {track: {byKeyframeId}}}},
    } as unknown as Target['selection']
    expect(captureSharedKeyframe({...f.target, selection})).toBeDefined()
    byKeyframeId.other = true
    expect(captureSharedKeyframe({...f.target, selection})).toBeUndefined()
    for (const pathToProp of [['position.x'], ['progress'], ['aimTarget']]) {
      expect(
        captureSharedKeyframe({
          ...f.target,
          leaf: {...f.target.leaf, pathToProp},
        }),
      ).toBeUndefined()
    }
    expect(
      captureSharedKeyframe({
        ...f.target,
        keyframe: {...f.target.keyframe, value: '3'},
      }),
    ).toBeUndefined()
    expect(f.submit).not.toHaveBeenCalled()
  } finally {
    f.unregister()
  }
})

test('a replacement session cannot receive a gesture from the previous scene', () => {
  const previous = fixture('camera')
  const captured = captureSharedKeyframe(previous.target)!
  const drag = captured.drag(jest.fn())
  drag.preview(2)
  previous.unregister()
  const replacement = fixture('camera')
  try {
    drag.end(true)
    captured.remove()
    expect(previous.submit).not.toHaveBeenCalled()
    expect(replacement.submit).not.toHaveBeenCalled()
  } finally {
    replacement.unregister()
  }
})
