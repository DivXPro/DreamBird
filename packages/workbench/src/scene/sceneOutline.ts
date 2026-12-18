import {onChange, types, val, type ISheet} from '@dreamerbird/core'
import {privateAPI} from '@dreamerbird/core'
import type {ObjectAddressKey} from '@dreamerbird/core/types/public'
import type {StudioHistoricStateProject} from '@dreamerbird/core/types/private/studio'
import type {Pointer} from '@dreamerbird/dataverse'
import {getWorkbench} from '../runtime'

export type SceneCollection = {id: string; name: string; members: string[]}
type SceneOutline = {
  names: Record<string, string>
  collections: SceneCollection[]
}

const registryKey = 'Workbench / Outline'
const emptyOutline = (): SceneOutline => ({names: {}, collections: []})

function registry(sheet: ISheet) {
  return sheet.object(
    registryKey,
    {data: types.string('')},
    {hideFromOutline: true},
  )
}

export function parseOutline(data: string): SceneOutline {
  if (!data) return emptyOutline()
  try {
    const state = JSON.parse(data) as SceneOutline
    return {
      names: Object.fromEntries(
        Object.entries(state.names).filter(
          ([, name]) => typeof name === 'string',
        ),
      ),
      collections: state.collections.filter(
        ({id, name, members}) =>
          typeof id === 'string' &&
          typeof name === 'string' &&
          Array.isArray(members) &&
          members.every((key) => typeof key === 'string'),
      ),
    }
  } catch {
    return emptyOutline()
  }
}

export function readSavedSceneOutline(sheet: ISheet): SceneOutline {
  const existing = privateAPI(sheet).getObject(registryKey as ObjectAddressKey)
  return parseOutline(existing?.publicApi.value.data ?? '')
}

function studioOutlinePointer(
  sheet: ISheet,
): Pointer<StudioHistoricStateProject> {
  const studio = getWorkbench() as ReturnType<typeof getWorkbench> & {
    atomP: {
      historic: {
        projects: {
          stateByProjectId: Record<string, Pointer<StudioHistoricStateProject>>
        }
      }
    }
  }
  return studio.atomP.historic.projects.stateByProjectId[
    sheet.address.projectId
  ]!
}

export function readSceneOutline(sheet: ISheet): SceneOutline {
  const {projectId, sheetId, sheetInstanceId} = sheet.address
  const state = val(studioOutlinePointer(sheet))
  const names = Object.entries(
    state?.outlineNamesByObjectAddress ?? {},
  ).flatMap(([key, name]) => {
    if (typeof name !== 'string') return []
    const address = JSON.parse(key)
    return address.projectId === projectId &&
      address.sheetId === sheetId &&
      address.sheetInstanceId === sheetInstanceId
      ? [[address.objectKey as string, name] as const]
      : []
  })
  return {
    names: Object.fromEntries(names),
    collections: (state?.outlineCollections ?? [])
      .filter(
        (collection) =>
          collection.sheetId === sheetId &&
          collection.sheetInstanceId === sheetInstanceId,
      )
      .map(({id, name, members}) => ({id, name, members: [...members]})),
  }
}

function encode({names, collections}: SceneOutline): string {
  return JSON.stringify({
    names: Object.fromEntries(
      Object.entries(names).sort(([left], [right]) =>
        left.localeCompare(right),
      ),
    ),
    collections: collections.map(({id, name, members}) => ({
      id,
      name,
      members: [...members].sort(),
    })),
  })
}

type Transaction = Parameters<
  Parameters<ReturnType<typeof getWorkbench>['transaction']>[0]
>[0]

function writeNativeOutline(
  {stateEditors}: Transaction,
  sheet: ISheet,
  before: SceneOutline,
  next: SceneOutline,
) {
  const {projectId, sheetId, sheetInstanceId} = sheet.address
  const outline = stateEditors.studio.historic.projects.stateByProjectId.outline
  for (const key of new Set([
    ...Object.keys(before.names),
    ...Object.keys(next.names),
  ])) {
    const name = Object.hasOwn(next.names, key) ? next.names[key] ?? '' : ''
    if (name === before.names[key]) continue
    outline.setObjectDisplayName({
      projectId,
      addressKey: JSON.stringify({
        projectId,
        sheetId,
        sheetInstanceId,
        objectKey: key,
      }),
      name,
    })
  }
  const prior = new Map(before.collections.map((item) => [item.id, item]))
  const desired = new Map(next.collections.map((item) => [item.id, item]))
  for (const item of before.collections) {
    const match = desired.get(item.id)
    if (!match) {
      outline.deleteCollection({projectId, id: item.id})
      continue
    }
    for (const key of item.members) {
      if (!match.members.includes(key))
        outline.removeCollectionMember({
          projectId,
          collectionId: item.id,
          objectKey: key,
        })
    }
  }
  for (const item of next.collections) {
    const previous = prior.get(item.id)
    if (!previous)
      outline.addCollection({
        projectId,
        sheetId,
        sheetInstanceId,
        id: item.id,
        name: item.name,
      })
    else if (previous.name !== item.name)
      outline.renameCollection({projectId, id: item.id, name: item.name})
    for (const key of item.members) {
      if (!previous?.members.includes(key)) {
        outline.addCollectionMember({
          projectId,
          sheetId,
          sheetInstanceId,
          collectionId: item.id,
          objectKey: key,
        })
      }
    }
  }
}

export function saveSceneOutline(
  sheet: ISheet,
  before: SceneOutline,
  next: SceneOutline,
) {
  if (encode(before) === encode(next)) return
  const persisted = registry(sheet)
  getWorkbench().transaction((tx) => {
    writeNativeOutline(tx, sheet, before, next)
    tx.set(persisted.props.data, encode(next))
  })
}

/** Keep the native Workbench tree and the host's portable scene state in sync. */
export function bindSceneOutline(sheet: ISheet): () => void {
  const persisted = registry(sheet)
  const initial = persisted.value.data
  let lastSaved = initial
  function restore(data: string) {
    lastSaved = data
    const before = readSceneOutline(sheet)
    const next = parseOutline(data)
    if (encode(before) !== encode(next)) {
      getWorkbench().transaction(
        (tx) => writeNativeOutline(tx, sheet, before, next),
        false,
      )
    }
  }
  if (initial) restore(initial)
  const pointer = studioOutlinePointer(sheet)
  function persistOutline() {
    const data = persisted.value.data
    if (data !== lastSaved) {
      restore(data)
      return
    }
    const native = encode(readSceneOutline(sheet))
    if (native !== encode(parseOutline(data))) {
      lastSaved = native
      getWorkbench().transaction(
        ({set}) => set(persisted.props.data, native),
        false,
      )
    }
  }
  persistOutline()
  const offNames = onChange(pointer.outlineNamesByObjectAddress, persistOutline)
  const offCollections = onChange(pointer.outlineCollections, persistOutline)
  const offPersisted = onChange(persisted.props.data, (data) => {
    if (data !== lastSaved) restore(data)
  })
  return () => {
    offNames()
    offCollections()
    offPersisted()
  }
}
