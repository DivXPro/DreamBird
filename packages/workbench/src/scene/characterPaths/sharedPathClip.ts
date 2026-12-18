import type {SharedUiEditing} from '../collaboration/sharedUiEditing'
import type {CharacterPathTrackObject, CharacterPathClipInput} from './storage'

type Patch =
  | Partial<CharacterPathClipInput>
  | {action: 'remove'}
  | ({action: 'add'} & CharacterPathClipInput)

// Bind every drag, numeric edit or menu action to its original connection.
export function capturePathClip(
  editor: SharedUiEditing,
  object: CharacterPathTrackObject,
  id: string,
) {
  const base = editor.revision()
  const ready = () => base >= 0 && editor.ready() && editor.accepts('path_clip')
  const started = ready()
  return (patch: Patch) => {
    if (!started || !ready()) return Promise.resolve(false)
    return editor.submit(
      [{object, operation: 'path_clip', args: [id, JSON.stringify(patch)]}],
      base,
    )
  }
}
