import {getSequenceLengthEditing} from '@dreamerbird/workbench/projectUserEditing'

type Address = {projectId: string; sheetId: string; sheetInstanceId: string}

// Capture the connection and revision at pointer-down or opening the field.
// Never reinterpret a stale shared gesture as a local transaction.
export function beginSharedLengthEdit(address: Address) {
  const editor = getSequenceLengthEditing(address.projectId)
  if (
    !editor ||
    address.sheetId !== 'Scene' ||
    address.sheetInstanceId !== editor.sheetInstanceId ||
    !editor.ready()
  )
    return
  const base = editor.revision()
  let finished = false
  const valid = () =>
    !finished &&
    getSequenceLengthEditing(address.projectId) === editor &&
    editor.ready() &&
    editor.revision() === base
  return {
    valid,
    commit(length: number) {
      if (!valid() || !Number.isFinite(length) || length <= 0) return
      finished = true
      void editor.submit(length, base)
    },
  }
}
export type SharedLengthEdit = NonNullable<
  ReturnType<typeof beginSharedLengthEdit>
>
