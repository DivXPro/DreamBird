import {getKeyframeEditing} from '@dreamerbird/workbench/projectUserEditing'
import type {ISingleKeyframeEditorProps} from './SingleKeyframeEditor'

type Target = Pick<
  ISingleKeyframeEditorProps,
  'leaf' | 'selection' | 'keyframe'
>

// Take the identity and revision from the start of the gesture. Never turn
// an aggregate selection into a partial edit of the pressed keyframe.
export function captureSharedKeyframe({leaf, selection, keyframe}: Target) {
  const object = leaf.sheetObject.publicApi
  const {objectKey, sheetId, sheetInstanceId} = object.address
  const {id, position} = keyframe
  if (
    sheetId !== 'Scene' ||
    sheetInstanceId !== 'default' ||
    leaf.propConf.type !== 'number' ||
    typeof keyframe.value !== 'number'
  )
    return
  if (selection) {
    const tracks = selection.byObjectKey[objectKey]?.byTrackId
    const frames = tracks?.[leaf.trackId]?.byKeyframeId
    if (
      !tracks ||
      !frames?.[id] ||
      Object.keys(selection.byObjectKey).length !== 1 ||
      Object.keys(tracks).length !== 1 ||
      Object.keys(frames).length !== 1
    )
      return
  }
  const editor = getKeyframeEditing(object.address.projectId)
  if (!editor) return
  const api = editor.forObject(object)
  if (!api?.ready()) return
  const operation = api.accepts('path')
    ? 'path'
    : api.accepts('camera')
      ? 'camera'
      : undefined
  const property = leaf.pathToProp.join('.')
  if (
    !operation ||
    !editor.properties[operation].includes(property) ||
    leaf.pathToProp.length !== property.split('.').length
  )
    return
  const base = api.revision()
  if (base < 0) return
  const submit = (args: unknown[]) => {
    if (
      getKeyframeEditing(object.address.projectId) !== editor ||
      !api.ready() ||
      !api.accepts(operation)
    )
      return
    void api.submit([{object, operation, args}], base)
  }
  return {
    remove: () => submit(['delete_key', property, id]),
    drag(setPreview: (time: number | undefined) => void) {
      let pending = position
      return {
        preview(time: number) {
          pending = time
          setPreview(time)
        },
        end(moved: boolean) {
          setPreview(undefined)
          if (
            moved &&
            Number.isFinite(pending) &&
            pending >= 0 &&
            pending !== position
          )
            submit(['move_key', property, id, pending])
        },
      }
    },
  }
}
