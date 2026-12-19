import {propertyLiteral} from '@dreamerbird/workbench/propEditors/propertyLiteral'
import {nanoid} from 'nanoid/non-secure'
import {
  getKeyframeEditing,
  type KeyframeOperation,
} from '@dreamerbird/workbench/projectUserEditing'
import type {ISingleKeyframeEditorProps} from './SingleKeyframeEditor'

type Target = Pick<ISingleKeyframeEditorProps, 'leaf' | 'keyframe'>

type Clipboard = Array<{
  objectKey: string
  property: string
  keyframe: Target['keyframe']
}>

// Clipboard ownership follows the session, even if another connection reuses
// the project ID. Only immutable frame data is retained, never a scene object.
const clipboards = new WeakMap<
  NonNullable<ReturnType<typeof getKeyframeEditing>>,
  Clipboard
>()

export function captureSharedPaste(
  leaves: Target['leaf'][],
  playhead: number,
  length: number,
  grid: (position: number) => number,
  destination?: (string | number)[],
) {
  if (!leaves.length) return
  const editor = getKeyframeEditing(
    leaves[0].sheetObject.publicApi.address.projectId,
  )
  const clipboard = editor && clipboards.get(editor)
  if (!editor || !clipboard) return
  const paths = clipboard.map(({objectKey, property}) => [
    objectKey,
    ...property.split('.'),
  ])
  const common = [...paths[0]]
  while (
    common.length &&
    paths.some((path) => !common.every((part, i) => part === path[i]))
  )
    common.pop()
  const targets: Target[] = []
  for (const [i, {keyframe}] of clipboard.entries()) {
    const suffix = paths[i].slice(common.length)
    const wanted = destination ? [...destination, ...suffix] : paths[i]
    const matches =
      destination && !suffix.length
        ? leaves
        : leaves.filter(
            (leaf) =>
              JSON.stringify([
                leaf.sheetObject.publicApi.address.objectKey,
                ...leaf.pathToProp,
              ]) === JSON.stringify(wanted),
          )
    if (!matches.length || targets.length + matches.length > editor.maxEdits)
      return
    for (const leaf of matches) targets.push({leaf, keyframe})
  }
  return captureSharedKeyframes(targets, playhead, length, grid)?.duplicate
}

const operations: KeyframeOperation[] = [
  'path',
  'camera',
  'transform_key',
  'modeling_key',
]

// Resolve every key before offering an edit. A missing key, unsupported track,
// or changed session must never reduce the gesture to a smaller selection.
export type NumericTarget = {
  leaf: Pick<Target['leaf'], 'sheetObject' | 'propConf' | 'pathToProp'>
  keyframe: Target['keyframe']
}

export function captureNumericTargets(targets: NumericTarget[]) {
  return captureTargets(targets, false)
}

export function captureTargets(targets: NumericTarget[], allowTyped: boolean) {
  if (!targets.length) return
  const projectId = targets[0].leaf.sheetObject.publicApi.address.projectId
  const editor = getKeyframeEditing(projectId)
  if (!editor || targets.length > editor.maxEdits) return
  const seen = new Set<string>()
  const entries = []
  for (const {leaf, keyframe} of targets) {
    const object = leaf.sheetObject.publicApi
    const {sheetId, sheetInstanceId} = object.address
    const property = leaf.pathToProp.join('.')
    const stringKey =
      allowTyped &&
      leaf.propConf.type === 'string' &&
      typeof keyframe.value === 'string'
    if (
      object.address.projectId !== projectId ||
      sheetId !== 'Scene' ||
      sheetInstanceId !== 'default' ||
      (!allowTyped &&
        (leaf.propConf.type !== 'number' ||
          !Number.isFinite(keyframe.value))) ||
      (leaf.propConf.type === 'number' && !Number.isFinite(keyframe.value)) ||
      !Number.isFinite(keyframe.position)
    )
      return
    const api = editor.forObject(object)
    if (!api?.ready()) return
    const operation = api.accepts('property')
      ? 'property'
      : stringKey
        ? (['pose_key', 'gesture'] as const).find(
            (op) =>
              editor.properties[op]?.includes(property) && api.accepts(op),
          )
        : operations.find(
            (op) =>
              api.accepts(op) && editor.properties[op]?.includes(property),
          )
    if (
      !operation ||
      (operation !== 'property' &&
        !stringKey &&
        leaf.propConf.type !== 'number') ||
      (operation !== 'property' &&
        !editor.properties[operation]?.includes(property)) ||
      leaf.pathToProp.length !== property.split('.').length
    )
      return
    const address = JSON.stringify([
      object.address.objectKey,
      property,
      keyframe.id,
    ])
    if (seen.has(address)) return
    seen.add(address)
    entries.push({
      object,
      operation,
      property,
      api,
      keyframe,
      id: keyframe.id,
      position: keyframe.position,
    } as const)
  }
  const api = entries[0].api
  const base = api.revision()
  if (base < 0 || entries.some((entry) => entry.api.revision() !== base)) return

  const capturedEntries = entries
  const ready = () =>
    getKeyframeEditing(projectId) === editor &&
    capturedEntries.every(
      (entry) => entry.api.ready() && entry.api.accepts(entry.operation),
    )
  return {editor, projectId, entries, api, base, ready}
}

export function captureSharedKeyframes(
  targets: Target[],
  origin: number,
  length: number,
  grid: (position: number) => number,
) {
  const captured = captureTargets(targets, true)
  if (!captured) return
  const {projectId, editor, api, entries, base, ready} = captured
  const orderedEntries = entries.sort((a, b) => a.position - b.position)
  function submit(action: 'delete_key' | 'move_key' | 'paste_key', delta = 0) {
    if (!ready()) return
    // The authority validates each step of one atomic batch. Vacate selected
    // destinations first, retaining its collision checks for stationary keys.
    const ordered =
      action === 'move_key' && delta > 0
        ? [...orderedEntries].reverse()
        : orderedEntries
    const edits = []
    for (const {
      object,
      operation,
      property,
      id,
      position,
      keyframe,
    } of ordered) {
      const args: unknown[] = [
        action,
        property,
        action === 'paste_key' ? nanoid(16) : id,
      ]
      if (action !== 'delete_key') {
        const time = grid(position + delta)
        if (!Number.isFinite(time) || time < 0 || time > length) return
        args.push(time)
        if (action === 'paste_key')
          args.push(
            propertyLiteral(keyframe.value),
            keyframe.type ?? 'bezier',
            keyframe.handles,
            keyframe.connectedRight,
          )
      }
      edits.push({object, operation, args})
    }
    return api.submit(edits, base)
  }
  return {
    copy() {
      if (getKeyframeEditing(projectId) === editor)
        clipboards.set(
          editor,
          orderedEntries.map(({object, property, keyframe}) => ({
            objectKey: object.address.objectKey,
            property,
            keyframe,
          })),
        )
    },
    duplicate: () =>
      submit('paste_key', grid(origin) - orderedEntries[0].position),
    remove: () => submit('delete_key'),
    drag(setPreview: (delta: number | undefined) => void) {
      let pending = origin
      return {
        preview(time: number) {
          pending = time
          setPreview(time - origin)
        },
        end(moved: boolean) {
          setPreview(undefined)
          if (
            moved &&
            Number.isFinite(pending) &&
            pending >= 0 &&
            pending !== origin
          )
            return submit('move_key', pending - origin)
        },
      }
    },
  }
}
