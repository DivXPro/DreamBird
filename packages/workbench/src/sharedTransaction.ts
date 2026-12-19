import {__private} from '@dreamerbird/core'
import type {ITransactionAPI} from '@dreamerbird/core/types/public'
import type {Pointer} from '@dreamerbird/dataverse'
import {getPointerParts} from '@dreamerbird/dataverse'
import pointerDeep from '@dreamerbird/utils/pointerDeep'
import {nanoid} from 'nanoid/non-secure'
import get from 'lodash-es/get'
import {
  getOutlineEditing,
  type OutlineCommand,
  type OutlineEditing,
} from './projectUserEditing'
import {
  capturePropertyEdit,
  propertyLiteral,
} from './propEditors/propertyKeyframes'

const {isSheetObject} = __private.instanceTypes
const {getPropConfigByPath} = __private.propTypeUtils

// The public callback runs once, synchronously. Keep the private Studio
// transaction protected and submit the collected commands only after it exits.
export function publicTransaction(
  run: (callback: (local: ITransactionAPI) => void) => void,
  callback: (api: ITransactionAPI) => void,
) {
  let batch: {editor: OutlineEditing; base: number} | undefined
  let localWrite = false
  const edits: OutlineCommand[] = []
  const guards: (() => boolean)[] = []
  const pending = new Map<
    string,
    {sequenced: boolean; id?: string; literal?: unknown; count: number}
  >()
  let open = true
  let rejected = false
  function reject(): never {
    rejected = true
    throw new Error('Shared project changes require an authorized edit bus')
  }
  function route(projectId: string) {
    if (!open || rejected) reject()
    const editor = getOutlineEditing(projectId)
    if (!editor) {
      if (batch) reject()
      localWrite = true
      return
    }
    if (localWrite || !editor.ready()) reject()
    batch ??= {editor, base: editor.revision()}
    if (batch.editor !== editor || batch.base !== editor.revision()) reject()
    return editor
  }
  run((local) => {
    function write(
      pointer: Pointer<any>,
      action: 'set' | 'unset' | 'add_track' | 'make_static',
      value?: unknown,
    ) {
      const {root, path} = getPointerParts(pointer)
      if (!isSheetObject(root)) reject()
      const editor = route(root.address.projectId)
      if (!editor) {
        if (action === 'set') return local.set(pointer, value)
        if (action === 'unset') return local.unset(pointer)
        if (action === 'add_track') return local.sequenceProp(pointer)
        return local.unsequenceProp(pointer)
      }
      if (editor.owns && !editor.owns(root.publicApi)) reject()
      const config = getPropConfigByPath(root.template.staticConfig, path)
      if (!config) reject()
      if (config.type === 'compound') {
        if (
          action === 'set' &&
          (!value || typeof value !== 'object' || Array.isArray(value))
        )
          reject()
        const keys =
          action === 'set'
            ? Object.keys(value as object)
            : Object.keys(config.props)
        if (!keys.length) reject()
        for (const key of keys) {
          if (!Object.hasOwn(config.props, key)) reject()
          write(
            pointerDeep(pointer, [key]),
            action,
            action === 'set'
              ? (value as Record<string, unknown>)[key]
              : undefined,
          )
        }
        return
      }
      const captured = capturePropertyEdit(root, [pointer])
      if (!captured) reject()
      const {entries, uid, operation, time, valid} = captured
      guards.push(valid)
      const {property, key} = entries[0]
      const identity = JSON.stringify([uid, property])
      const state = pending.get(identity) ?? {
        sequenced:
          typeof get(
            root.template.getMapOfValidSequenceTracks_forStudio().getValue(),
            path,
          ) === 'string',
        id: key?.id,
        literal: undefined as unknown,
        count: root.sheet.getSequence().publicApi.getKeyframes(pointer).length,
      }
      pending.set(identity, state)
      const add = (...args: unknown[]) => {
        if (edits.length >= 64) reject()
        edits.push({uid, operation, args})
      }
      if (action === 'add_track') {
        if (!state.sequenced) add('add_track', property)
        state.sequenced = true
      } else if (action === 'make_static') {
        if (state.sequenced)
          add(
            'make_static',
            property,
            state.literal ?? propertyLiteral(root.getValueByPointer(pointer)),
          )
        state.count = 0
        state.sequenced = false
        state.id = undefined
      } else if (action === 'unset') {
        if (!state.sequenced) add('reset', property)
        else if (state.id) {
          add('delete_key', property, state.id)
          if (--state.count === 0) state.sequenced = false
        }
        state.literal = undefined
        state.id = undefined
      } else {
        const literal = propertyLiteral(value)
        state.literal = literal
        if (!state.sequenced) add('set', property, literal)
        else if (state.id) add('key', property, state.id, literal)
        else {
          state.id = nanoid(16)
          state.count++
          add('add_key', property, state.id, time, literal)
        }
      }
    }
    try {
      const result: unknown = callback({
        set: (pointer, value) => write(pointer as Pointer<any>, 'set', value),
        unset: (pointer) => write(pointer as Pointer<any>, 'unset'),
        sequenceProp: (pointer) => write(pointer as Pointer<any>, 'add_track'),
        unsequenceProp: (pointer) =>
          write(pointer as Pointer<any>, 'make_static'),
        forgetObject(object) {
          const {projectId, objectKey, sheetId, sheetInstanceId} =
            object.address
          const editor = route(projectId)
          if (!editor) return local.forgetObject(object)
          const target = editor.target(objectKey)
          if (
            !__private.instanceTypes.isSheetObjectPublicAPI(object) ||
            !target ||
            (editor.owns && !editor.owns(object)) ||
            sheetId !== 'Scene' ||
            sheetInstanceId !== editor.sheetInstanceId ||
            !editor.accepts(target.uid, 'forget_object')
          )
            reject()
          guards.push(
            () => getOutlineEditing(projectId) === editor && editor.ready(),
          )
          edits.push({
            uid: target.uid,
            operation: 'forget_object',
            args: [objectKey],
          })
          pending.clear()
        },
        forgetSheet(sheet) {
          const {projectId, sheetId, sheetInstanceId} = sheet.address
          const editor = route(projectId)
          if (!editor) return local.forgetSheet(sheet)
          if (
            !__private.instanceTypes.isSheetPublicAPI(sheet) ||
            sheetId !== 'Scene' ||
            sheetInstanceId !== editor.sheetInstanceId ||
            !editor.accepts('scene:Scene', 'forget_scene') ||
            (editor.ownsSheet && !editor.ownsSheet(sheet))
          )
            reject()
          guards.push(
            () => getOutlineEditing(projectId) === editor && editor.ready(),
          )
          edits.push({uid: 'scene:Scene', operation: 'forget_scene', args: []})
          pending.clear()
        },
      })
      if (rejected || (batch && result instanceof Promise)) reject()
    } finally {
      open = false
    }
  })
  if (batch && edits.length) {
    if (!guards.every((check) => check())) reject()
    return batch.editor.submit(edits, batch.base)
  }
}
