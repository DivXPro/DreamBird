import {val} from '@dreamerbird/dataverse'
import type {Pointer} from '@dreamerbird/dataverse'
import type {$FixMe} from '@dreamerbird/core/types/public'
import type {SerializableValue} from '@dreamerbird/core/types/public'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {getDetailSection} from '@dreamerbird/workbench/propEditors/detailSections'
import {
  getOutlineEditing,
  isProjectReadOnly,
  type OutlineEditing,
} from '@dreamerbird/workbench/projectUserEditing'
import {fingerprintOfConfig} from './fingerprint'

/**
 * 对象剪贴板:会话内有效的对象快照(静态值 + 模板结构指纹)。
 * 粘贴以指纹把关——只有同构模板的对象才允许粘贴(spec §2)。
 */
export type ObjectSnapshot = {
  fingerprint: string
  values: Record<string, SerializableValue>
}

let clipboard: ObjectSnapshot | undefined
// No scene data is retained or transmitted for a shared copy. Replacing
// the connection drops access even when the new project has the same ID.
const sources = new WeakMap<
  OutlineEditing,
  {
    snapshot: ObjectSnapshot
    uid: string
    base: number
    seconds: number
    operations: string[]
  }
>()
const sharedSnapshots = new WeakSet<ObjectSnapshot>()

function sharedTarget(obj: SheetObject, editor: OutlineEditing) {
  const {sheetId, sheetInstanceId, objectKey} = obj.address
  if (
    sheetId !== 'Scene' ||
    sheetInstanceId !== editor.sheetInstanceId ||
    (editor.owns && !editor.owns(obj.publicApi)) ||
    !editor.ready()
  )
    return
  const target = editor.target(objectKey)
  if (!target) return
  const operations = ['paste_object', 'paste_snapshot'].filter(
    (op) => target.operations.includes(op) && editor.accepts(target.uid, op),
  )
  if (operations.length) return {uid: target.uid, operations}
}

export function snapshotSheetObject(obj: SheetObject): ObjectSnapshot {
  const props = obj.template.staticConfig.props
  const values: Record<string, SerializableValue> = {}
  for (const key of Object.keys(props)) {
    const v = val((obj.propsP as $FixMe)[key])
    // 快照要脱开引用,JSON 克隆即可(值均为 SerializableValue)
    values[key] = JSON.parse(JSON.stringify(v))
  }
  return {fingerprint: fingerprintOfConfig(obj.template.staticConfig), values}
}

export function readObjectClipboard(): ObjectSnapshot | undefined {
  return clipboard
}

export function canCopySheetObject(obj: SheetObject): boolean {
  // Never propagate an unknown document or an invalid interpolated frame.
  const allowed = getDetailSection(obj.publicApi)?.canCopy?.()
  if (
    allowed === false ||
    ('modelingDocument' in obj.template.staticConfig.props && !allowed)
  )
    return false
  const editor = getOutlineEditing(obj.address?.projectId)
  return !editor || !!sharedTarget(obj, editor)
}

export function copySheetObject(obj: SheetObject): void {
  clipboard = undefined
  if (!canCopySheetObject(obj)) return
  const editor = getOutlineEditing(obj.address?.projectId)
  if (!editor) {
    clipboard = snapshotSheetObject(obj)
    return
  }
  const target = sharedTarget(obj, editor)
  const base = editor.revision()
  if (!target || base < 0) return
  clipboard = {
    fingerprint: fingerprintOfConfig(obj.template.staticConfig),
    values: {},
  }
  sources.set(editor, {
    snapshot: clipboard,
    ...target,
    base,
    seconds: target.operations.includes('paste_snapshot')
      ? obj.sheet.getSequence().position
      : 0,
  })
  sharedSnapshots.add(clipboard)
}

function sharedPaste(target: SheetObject, editor: OutlineEditing) {
  const source = sources.get(editor)
  const dest = sharedTarget(target, editor)
  if (
    !source ||
    !dest ||
    dest.uid === source.uid ||
    source.base !== editor.revision()
  )
    return
  const operation = dest.operations.find(
    (op) => source.operations.includes(op) && editor.accepts(source.uid, op),
  )
  if (!operation) return
  const guard = getDetailSection(target.publicApi)?.canPasteShared
  if (
    guard
      ? !guard()
      : operation === 'paste_object' ||
        'modelingDocument' in target.template.staticConfig.props
  )
    return
  const args =
    operation === 'paste_object'
      ? [source.uid]
      : [
          source.uid,
          source.seconds,
          target.sheet.getSequence().positionSnappedToGrid,
        ]
  return {uid: dest.uid, operation, args}
}

export function canPasteSnapshot(
  target: SheetObject,
  snap?: ObjectSnapshot,
): boolean {
  // 省略第二参才回落到模块剪贴板;显式传 undefined 表示"无快照",禁粘
  const effective = arguments.length < 2 ? clipboard : snap
  if (
    !effective ||
    effective.fingerprint !== fingerprintOfConfig(target.template.staticConfig)
  )
    return false
  const editor = getOutlineEditing(target.address?.projectId)
  if (editor) {
    return (
      sources.get(editor)?.snapshot === effective &&
      !!sharedPaste(target, editor)
    )
  }
  if (
    sharedSnapshots.has(effective) ||
    isProjectReadOnly(target.address?.projectId)
  )
    return false
  // Check at menu open and again inside the paste handler. An unmounted
  // modeling target no longer has a controller to authorize this write.
  const allowed = getDetailSection(target.publicApi)?.canPaste?.()
  if (allowed === false || ('modelingDocument' in effective.values && !allowed))
    return false
  return true
}

/** 纯写入逻辑:test 注入 setProp 收集调用;生产传事务 api 的 set */
export function pasteSnapshot(
  setProp: (pointer: Pointer<$FixMe>, value: $FixMe) => void,
  target: SheetObject,
  snap: ObjectSnapshot,
): void {
  for (const [key, value] of Object.entries(snap.values)) {
    setProp((target.propsP as $FixMe)[key] as Pointer<$FixMe>, value)
  }
}

/** 事务内整体写入;指纹不匹配返回 false 不做事 */
export function pasteSheetObject(target: SheetObject): boolean {
  if (!canPasteSnapshot(target)) return false
  const editor = getOutlineEditing(target.address.projectId)
  if (editor) {
    const command = sharedPaste(target, editor)
    const source = sources.get(editor)
    if (!command || !source) return false
    void editor.submit([command], source.base)
    return true
  }
  const snap = clipboard!
  getWorkbench().transaction(({set}) => {
    pasteSnapshot(set, target, snap)
  })
  return true
}
