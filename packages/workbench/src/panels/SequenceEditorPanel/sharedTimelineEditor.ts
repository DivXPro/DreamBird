import {__private, type ISheetObject} from '@dreamerbird/core'
import type Sheet from '@dreamerbird/core/sheets/Sheet'
import {Atom, val} from '@dreamerbird/dataverse'
import {usePrism} from '@dreamerbird/react'
import {outlineSelection} from '@dreamerbird/workbench/selectors'
import {useI18n} from '@dreamerbird/workbench/i18n'
import {useLayoutEffect, useSyncExternalStore, type ComponentType} from 'react'
import {revealAdditionalSequenceRows} from './additionalRows'

export type CreationKind = 'keyframe' | 'action_create' | 'action_key'
export type SharedTimelineEditorProps = {
  object: ISheetObject
  kind: CreationKind
  close: () => void
}
type Registration = {
  Editor: ComponentType<SharedTimelineEditorProps>
  subscribe: (listener: () => void) => () => void
  available: (object: ISheetObject) => CreationKind[]
  ready: () => boolean
  selection: () => unknown
}
const registrations = new Atom<ReadonlyMap<string, Registration>>(new Map())
const creation = new Atom<
  | {
      object: ISheetObject
      registration: Registration
      kind: CreationKind
      selection: unknown
      label: string
    }
  | undefined
>(undefined)

function selected(sheet: Sheet) {
  const registration = val(registrations.pointer).get(sheet.address.projectId)
  if (!registration) return
  const selection = outlineSelection.getValue()
  const [obj] = selection
  if (
    selection.length === 1 &&
    __private.instanceTypes.isSheetObject(obj) &&
    obj.sheet === sheet
  )
    return {object: obj.publicApi, registration}
}
const emptySubscribe = () => () => {}
export function useTimelineCreation(sheet: Sheet | undefined) {
  const target = usePrism(() => sheet && selected(sheet), [sheet])
  const selection = usePrism(() => target?.registration.selection(), [target])
  useLayoutEffect(() => {
    const current = creation.get()
    if (
      current &&
      (current.object !== target?.object || current.selection !== selection)
    )
      creation.set(undefined)
  }, [target, selection])
  const zh = useI18n().language.startsWith('zh')
  const snapshot = useSyncExternalStore(
    target?.registration.subscribe ?? emptySubscribe,
    () =>
      target
        ? [
            target.registration.ready(),
            ...target.registration.available(target.object),
          ].join(',')
        : '',
  )
  const [ready, ...kinds] = snapshot.split(',')
  const labels = {
    keyframe: zh ? '新建关键帧' : 'Create keyframe',
    action_create: zh ? '新建动作片段' : 'Create action strip',
    action_key: zh ? '新建动作关键帧' : 'Create action keyframe',
  }
  return {
    commands: target
      ? (Object.keys(labels) as CreationKind[])
          .filter((kind) => kinds.includes(kind))
          .map((kind) => ({
            label: labels[kind],
            disabled: ready !== 'true',
            run: () => {
              if (
                !sheet ||
                selected(sheet)?.object !== target.object ||
                !target.registration.ready()
              )
                return
              revealAdditionalSequenceRows(target.object)
              creation.set({
                ...target,
                kind,
                label: labels[kind],
                selection: target.registration.selection(),
              })
            },
          }))
      : [],
  }
}
export function timelineCreation(sheet: Sheet) {
  const request = val(creation.pointer)
  if (
    !request ||
    selected(sheet)?.object !== request.object ||
    request.registration !==
      val(registrations.pointer).get(sheet.address.projectId) ||
    request.registration.selection() !== request.selection
  )
    return
  return {
    ...request,
    close: () => {
      if (creation.get() === request) creation.set(undefined)
    },
  }
}
export function registerSharedTimelineEditor(
  projectId: string,
  registration: Registration,
) {
  registrations.set(new Map(registrations.get()).set(projectId, registration))
  return () => {
    if (registrations.get().get(projectId) !== registration) return
    if (creation.get()?.registration === registration) creation.set(undefined)
    const next = new Map(registrations.get())
    next.delete(projectId)
    registrations.set(next)
  }
}
