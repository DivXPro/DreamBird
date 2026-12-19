import {registerKeyframeEditing} from '@dreamerbird/workbench/projectUserEditing'
import {captureSharedKeyframes, captureSharedPaste} from './sharedKeyframe'

type Target = Parameters<typeof captureSharedKeyframes>[0][number]
const captureSharedKeyframe = (target: Target) =>
  captureSharedKeyframes([target], target.keyframe.position, 10, (time) => time)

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
    properties: {
      camera: ['position.x'],
      path: ['progress'],
      transform_key: ['scale.y'],
    },
    forObject: (obj) => ({
      accepts: (op) =>
        op ===
        (
          {Main: operation, Rail: 'path', Box: 'transform_key'} as Record<
            string,
            string
          >
        )[obj.address.objectKey],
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

test('shared dots reject foreign tracks, flattened paths and nonnumeric keys', () => {
  const f = fixture('camera')
  try {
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

test('mixed native keys move as one revision-pinned batch in collision-safe order and delete together', () => {
  const f = fixture('camera')
  try {
    function target(
      objectKey: string,
      pathToProp: string[],
      id: string,
      position: number,
    ) {
      return {
        keyframe: {...f.target.keyframe, id, position},
        leaf: {
          ...f.target.leaf,
          pathToProp,
          sheetObject: {publicApi: {address: {...f.object.address, objectKey}}},
        },
      } as unknown as Target
    }
    const keys = [
      f.target,
      target('Main', ['position', 'x'], 'second', 2),
      target('Rail', ['progress'], 'first', 3),
      target('Box', ['scale', 'y'], 'first', 4),
    ]
    const capture = () => captureSharedKeyframes(keys, 2, 5, Math.round)
    const shared = capture()!
    f.advance()
    for (const time of [0, 4]) {
      const drag = shared.drag(jest.fn())
      drag.preview(time)
      drag.end(true)
    }
    expect(f.submit).not.toHaveBeenCalled()
    for (const time of [3, 1]) {
      const drag = shared.drag(jest.fn())
      drag.preview(time)
      drag.end(true)
    }
    shared.remove()
    const order = ['camera', 'camera', 'path', 'transform_key']
    expect(f.submit).toHaveBeenCalledTimes(3)
    expect(
      (f.submit as jest.Mock).mock.calls.map(([edits, base]) => [
        base,
        edits.map((edit: {operation: string}) => edit.operation),
        edits.map((edit: {args: unknown[]}) => edit.args[3]),
      ]),
    ).toEqual([
      [7, [...order].reverse(), [5, 4, 3, 2]],
      [7, order, [0, 1, 2, 3]],
      [7, order, [undefined, undefined, undefined, undefined]],
    ])
    keys.push(target('Unsupported', ['progress'], 'other', 1))
    expect(capture()).toBeUndefined()
    expect(
      captureSharedKeyframes(Array(65).fill(f.target), 1, 5, Math.round),
    ).toBeUndefined()
  } finally {
    f.unregister()
  }
})

test('paste maps every clipboard track, preserves curves, and cannot cross sessions', () => {
  const f = fixture('camera')
  const handles = [0.25, 0, 0.75, 1]
  const first = {
    ...f.target,
    keyframe: {
      ...f.target.keyframe,
      handles,
      connectedRight: false,
      type: 'hold',
    },
  } as Target
  const second = {
    keyframe: {...first.keyframe, position: 3, type: 'bezier'},
    leaf: {
      ...first.leaf,
      pathToProp: ['progress'],
      sheetObject: {
        publicApi: {address: {...f.object.address, objectKey: 'Rail'}},
      },
    },
  } as unknown as Target
  const leaves = [first.leaf, second.leaf]
  try {
    const capture = captureSharedKeyframes([first, second], 4, 10, Math.round)!
    capture.copy()
    expect(f.submit).not.toHaveBeenCalled()
    expect(captureSharedPaste([first.leaf], 5, 10, Math.round)).toBeUndefined()
    captureSharedPaste(leaves, 10, 10, Math.round)!()
    expect(f.submit).not.toHaveBeenCalled()
    const paste = captureSharedPaste(leaves, 5, 10, Math.round)!
    f.advance()
    paste()
    expect(f.submit).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          operation: 'camera',
          args: [
            'paste_key',
            'position.x',
            expect.any(String),
            5,
            0.5,
            'hold',
            handles,
            false,
          ],
        }),
        expect.objectContaining({
          operation: 'path',
          args: [
            'paste_key',
            'progress',
            expect.any(String),
            7,
            0.5,
            'bezier',
            handles,
            false,
          ],
        }),
      ],
      7,
    )
    capture.duplicate()
    expect(f.submit).toHaveBeenCalledTimes(2)
  } finally {
    f.unregister()
  }
  const replacement = fixture('camera')
  try {
    expect(captureSharedPaste(leaves, 5, 10, Math.round)).toBeUndefined()
  } finally {
    replacement.unregister()
  }
})

test('pose dots use the skeletal key operation even when transforms are also editable', () => {
  const f = fixture('camera')
  const submit = jest.fn(async () => true)
  const release = registerKeyframeEditing(f.object.address.projectId, {
    properties: {
      camera: [],
      path: [],
      transform_key: ['position.x'],
      pose_key: ['pose'],
    },
    forObject: () => ({
      accepts: (op) => op === 'transform_key' || op === 'pose_key',
      revision: () => 9,
      ready: () => true,
      submit,
    }),
  })
  try {
    const target = {
      ...f.target,
      leaf: {
        ...f.target.leaf,
        pathToProp: ['pose'],
        propConf: {type: 'string'},
      },
      keyframe: {
        ...f.target.keyframe,
        value: '{"kind":"custom","bones":{"Head":{"rotation":[0,1,0,0]}}}',
      },
    } as unknown as Target
    captureSharedKeyframe(target)!.remove()
    expect(submit).toHaveBeenCalledWith(
      [
        {
          object: f.object,
          operation: 'pose_key',
          args: ['delete_key', 'pose', 'first'],
        },
      ],
      9,
    )
  } finally {
    release()
    f.unregister()
  }
})

test('standalone RGBA keys preserve their value and easing on copy, move and delete', () => {
  const f = fixture('path')
  const submit = jest.fn(async () => true)
  const release = registerKeyframeEditing(f.object.address.projectId, {
    properties: {camera: [], path: [], transform_key: []},
    forObject: () => ({
      accepts: (op) => op === 'property',
      revision: () => 8,
      ready: () => true,
      submit,
    }),
  })
  try {
    const target = {
      ...f.target,
      leaf: {...f.target.leaf, pathToProp: ['tint'], propConf: {type: 'rgba'}},
      keyframe: {
        ...f.target.keyframe,
        value: {r: 1, g: 0, b: 0, a: 1},
        type: 'hold',
        handles: [0, 0, 1, 1],
        connectedRight: false,
      },
    } as unknown as Target
    const capture = captureSharedKeyframe(target)!
    capture.copy()
    captureSharedPaste([target.leaf], 4, 10, Math.round)!()
    expect(submit).toHaveBeenCalledWith(
      [
        {
          object: f.object,
          operation: 'property',
          args: [
            'paste_key',
            'tint',
            expect.any(String),
            4,
            [1, 0, 0, 1],
            'hold',
            [0, 0, 1, 1],
            false,
          ],
        },
      ],
      8,
    )
    const drag = capture.drag(jest.fn())
    drag.preview(2)
    drag.end(true)
    expect(submit).toHaveBeenLastCalledWith(
      [
        {
          object: f.object,
          operation: 'property',
          args: ['move_key', 'tint', 'first', 2],
        },
      ],
      8,
    )
    capture.remove()
    expect(submit).toHaveBeenLastCalledWith(
      [
        {
          object: f.object,
          operation: 'property',
          args: ['delete_key', 'tint', 'first'],
        },
      ],
      8,
    )
  } finally {
    release()
    f.unregister()
  }
})
