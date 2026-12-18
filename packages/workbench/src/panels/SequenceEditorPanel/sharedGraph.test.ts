import type {BasicKeyframe} from '@dreamerbird/core/types/public'
import {registerKeyframeEditing} from '@dreamerbird/workbench/projectUserEditing'
import {captureCurves, captureGraphDrag} from './sharedGraph'
import type {SequenceEditorTree_PrimitiveProp} from './layout/tree'

function fixture() {
  const projectId = 'graph-test'
  const address = {
    projectId,
    sheetId: 'Scene',
    sheetInstanceId: 'default',
    objectKey: 'Cube',
  }
  const object = {address}
  const leaf = {
    sheetObject: {publicApi: object},
    trackId: 'curve-position.x',
    propConf: {type: 'number'},
    pathToProp: ['position', 'x'],
  } as unknown as SequenceEditorTree_PrimitiveProp
  const submit = jest.fn(async () => true)
  const previewFrames = jest.fn()
  let revision = 12
  let ready = true
  const unregister = registerKeyframeEditing(projectId, {
    properties: {camera: [], path: [], transform_key: ['position.x']},
    forObject: () => ({
      accepts: (op) => op === 'transform_key',
      ready: () => ready,
      revision: () => revision,
      submit,
    }),
  })
  const frames = ['a', 'b', 'c'].map(
    (id, i): BasicKeyframe => ({
      id: id as BasicKeyframe['id'],
      position: i,
      value: i,
      handles: [0.1, 0.2, 0.8, 0.9],
      type: 'bezier',
      connectedRight: true,
    }),
  )
  const connections = frames.slice(1).map((right, i) => ({
    ...leaf.sheetObject.publicApi.address,
    trackId: leaf.trackId,
    left: frames[i],
    right,
  }))
  return {
    frames,
    leaf,
    connections,
    submit,
    unregister,
    drag: () =>
      captureGraphDrag(
        {...leaf, propConfig: leaf.propConf, previewFrames},
        frames,
      )!,
    previewFrames,
    advance: () => revision++,
    revoke: () => {
      ready = false
    },
  }
}

test('numeric graph drag submits move, value and adjacent speed handle in one pinned batch', () => {
  const f = fixture()
  try {
    const [a, b] = f.frames
    const drag = f.drag()
    drag.preview([{...b, value: 4}])
    drag.preview([
      {...a, handles: [0.1, 0.2, 0.8, 0.6]},
      {...b, position: 1.5, value: 5},
    ])
    expect(f.submit).not.toHaveBeenCalled()
    f.advance()
    drag.end(true)
    expect(f.previewFrames).toHaveBeenLastCalledWith()
    expect(f.submit).toHaveBeenCalledTimes(1)
    expect(f.submit).toHaveBeenCalledWith(
      [
        ['curve', 'position.x', 'a', 'bezier', [0.1, 0.2, 0.8, 0.6]],
        ['move_key', 'position.x', 'b', 1.5],
        ['key', 'position.x', 'b', 5],
      ].map((args) => ({
        object: f.leaf.sheetObject.publicApi,
        operation: 'transform_key',
        args,
      })),
      12,
    )
  } finally {
    f.unregister()
  }
})

test('cancelled, invalid, or revoked graph gestures leave no edits', () => {
  const f = fixture()
  try {
    const change = {...f.frames[0], value: 4}
    const drag = f.drag()
    drag.preview([change])
    drag.end(false)
    const invalid = f.drag()
    invalid.preview([change])
    invalid.preview([{...change, value: Infinity}])
    invalid.end(true)
    const revoked = f.drag()
    revoked.preview([change])
    f.revoke()
    revoked.end(true)
    expect(f.submit).not.toHaveBeenCalled()
  } finally {
    f.unregister()
  }
})

test('overlapping curve selection combines both handles and never overwrites the other side', () => {
  const f = fixture()
  try {
    const curve = captureCurves([f.leaf], [...f.connections, f.connections[0]])!
    curve.submit([0.3, 0.4, 0.6, 0.7])
    const edit = (id: string, handles: number[]) => ({
      object: f.leaf.sheetObject.publicApi,
      operation: 'transform_key',
      args: ['curve', 'position.x', id, 'bezier', handles],
    })
    expect(f.submit).toHaveBeenCalledWith(
      [
        edit('a', [0.1, 0.2, 0.3, 0.4]),
        edit('b', [0.6, 0.7, 0.3, 0.4]),
        edit('c', [0.6, 0.7, 0.8, 0.9]),
      ],
      12,
    )
    expect(f.frames[1].handles).toEqual([0.1, 0.2, 0.8, 0.9])
    expect(
      captureCurves(
        [f.leaf],
        [
          f.connections[0],
          {...f.connections[1], trackId: 'unknown' as typeof f.leaf.trackId},
        ],
      ),
    ).toBeUndefined()
    f.unregister()
    curve.submit(null)
    expect(f.submit).toHaveBeenCalledTimes(1)
  } finally {
    f.unregister()
  }
})
