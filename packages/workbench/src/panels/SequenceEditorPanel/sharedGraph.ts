import type {BasicKeyframe} from '@dreamerbird/core/types/public'
import {
  captureNumericTargets,
  type NumericTarget,
} from './DopeSheet/Right/BasicKeyframedTrack/KeyframeEditor/sharedKeyframe'
import type {KeyframeConnectionWithAddress} from './DopeSheet/selections'
import type {SequenceEditorTree_PrimitiveProp} from './layout/tree'

type Frame = BasicKeyframe
type Leaf = NumericTarget['leaf']

// A gesture may update adjacent handles as well as the key under the cursor.
// Diff against the captured track, never against an optimistic preview.
function captureChanges(targets: NumericTarget[]) {
  const batch = captureNumericTargets(targets)
  if (!batch) return
  const {api, entries, ready, base, editor} = batch
  function submit(frames: Frame[]) {
    if (!ready() || frames.length !== entries.length) return
    const edits: Parameters<typeof api.submit>[0] = []
    for (const [i, frame] of frames.entries()) {
      const {object, operation, property, id, keyframe} = entries[i]
      if (
        frame.id !== id ||
        !Number.isFinite(frame.value) ||
        !Number.isFinite(frame.position) ||
        !frame.handles.every(Number.isFinite)
      )
        return
      function add(action: string, ...args: unknown[]) {
        edits.push({object, operation, args: [action, property, id, ...args]})
      }
      if (frame.position !== keyframe.position) add('move_key', frame.position)
      if (frame.value !== keyframe.value) add('key', frame.value)
      if (
        frame.type !== keyframe.type ||
        frame.handles.some((n, j) => n !== keyframe.handles[j])
      )
        add('curve', frame.type ?? 'bezier', frame.handles)
    }
    if (edits.length && edits.length <= editor.maxEdits)
      return api.submit(edits, base)
  }
  return {submit, ready}
}

export function captureGraphDrag(
  props: Pick<Leaf, 'sheetObject' | 'pathToProp'> & {
    propConfig: Leaf['propConf']
    previewFrames: (frames?: Frame[]) => void
  },
  originals: Frame[],
) {
  const leaf = {...props, propConf: props.propConfig}
  const captured = captureChanges(
    originals.map((keyframe) => ({keyframe, leaf})),
  )
  if (!captured) return
  let pending: Frame[] | undefined
  return {
    preview(changes: Frame[]) {
      pending = undefined
      if (
        !changes.every(
          (frame) =>
            originals.some((f) => f.id === frame.id) &&
            Number.isFinite(frame.value) &&
            Number.isFinite(frame.position) &&
            frame.handles.every(Number.isFinite),
        )
      ) {
        props.previewFrames()
        return
      }
      pending = originals.map((f) => changes.find((k) => k.id === f.id) ?? f)
      props.previewFrames(pending)
    },
    end(moved: boolean) {
      const frames = pending
      pending = undefined
      props.previewFrames()
      if (moved && frames) return captured.submit(frames)
    },
  }
}

// Neighbouring selected segments share a key. Merge their two handle edits
// before submitting so neither segment overwrites the other.
export function captureCurves(
  leaves: SequenceEditorTree_PrimitiveProp[],
  connections: KeyframeConnectionWithAddress[],
) {
  const targets: NumericTarget[] = []
  const pairs = []
  for (const {
    projectId,
    sheetId,
    objectKey,
    trackId,
    left,
    right,
  } of connections) {
    const leaf = leaves.find((row) => {
      const address = row.sheetObject.publicApi.address
      return (
        address.projectId === projectId &&
        address.sheetId === sheetId &&
        address.objectKey === objectKey &&
        row.trackId === trackId
      )
    })
    if (!leaf || !left.connectedRight) return
    function include(keyframe: Frame) {
      const index = targets.findIndex(
        (t) => t.leaf === leaf && t.keyframe.id === keyframe.id,
      )
      return index < 0 ? targets.push({leaf: leaf!, keyframe}) - 1 : index
    }
    pairs.push([include(left), include(right)])
  }
  const captured = captureChanges(targets)
  if (!captured) return
  const segments = pairs
  return {
    ready: captured.ready,
    submit(handles: Frame['handles'] | null) {
      const frames = targets.map(
        ({keyframe}): Frame => ({...keyframe, handles: [...keyframe.handles]}),
      )
      for (const [left, right] of segments) {
        frames[left].type = handles ? 'bezier' : 'hold'
        if (!handles) continue
        frames[left].handles[2] = handles[0]
        frames[left].handles[3] = handles[1]
        frames[right].handles[0] = handles[2]
        frames[right].handles[1] = handles[3]
      }
      return captured.submit(frames)
    },
  }
}
