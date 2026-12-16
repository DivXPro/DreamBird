import type {
  ProjectId,
  SheetId,
  SheetInstanceId,
} from '@dreamerbird/core/types/public'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import type Sheet from '@dreamerbird/core/sheets/Sheet'
import {val} from '@dreamerbird/dataverse'
import {outlineSelection} from '@dreamerbird/workbench/selectors'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'

export function selectedObjectKeys(sheet: Sheet): string[] {
  return val(outlineSelection).flatMap((item) =>
    'sheet' in item && item.sheet === sheet ? [item.address.objectKey] : [],
  )
}

export function menuTargets(object: SheetObject): string[] {
  const selected = selectedObjectKeys(object.sheet)
  return selected.includes(object.address.objectKey)
    ? selected
    : [object.address.objectKey]
}

/** 显示名写入;空串/纯空白 = 清除(spec §3) */
export function setObjectDisplayName(
  projectId: ProjectId,
  addressKey: string,
  name: string,
): void {
  getWorkbench().transaction(({stateEditors}) => {
    stateEditors.studio.historic.projects.stateByProjectId.outline.setObjectDisplayName(
      {projectId, addressKey, name},
    )
  })
}

export function createCollection(
  projectId: ProjectId,
  sheetId: SheetId,
  sheetInstanceId: SheetInstanceId,
  id: string,
  name: string,
  members: string[] = [],
): void {
  getWorkbench().transaction(({stateEditors}) => {
    const outline =
      stateEditors.studio.historic.projects.stateByProjectId.outline
    outline.addCollection({
      projectId,
      sheetId,
      sheetInstanceId,
      id,
      name,
    })
    for (const objectKey of members)
      outline.addCollectionMember({
        projectId,
        sheetId,
        sheetInstanceId,
        collectionId: id,
        objectKey,
      })
  })
}

export function renameCollection(
  projectId: ProjectId,
  id: string,
  name: string,
): void {
  getWorkbench().transaction(({stateEditors}) => {
    stateEditors.studio.historic.projects.stateByProjectId.outline.renameCollection(
      {projectId, id, name},
    )
  })
}

/** 解散集合:只删分组,成员对象不动(spec §4) */
export function deleteCollection(projectId: ProjectId, id: string): void {
  getWorkbench().transaction(({stateEditors}) => {
    stateEditors.studio.historic.projects.stateByProjectId.outline.deleteCollection(
      {
        projectId,
        id,
      },
    )
  })
}

export function moveObjectsToCollection(
  object: SheetObject,
  collectionId?: string,
) {
  const {projectId, sheetId, sheetInstanceId} = object.address
  const keys = menuTargets(object)
  getWorkbench().transaction(({stateEditors}) => {
    const outline =
      stateEditors.studio.historic.projects.stateByProjectId.outline
    for (const objectKey of keys) {
      const address = {projectId, sheetId, sheetInstanceId, objectKey}
      if (collectionId) outline.addCollectionMember({...address, collectionId})
      else outline.removeObjectFromAllCollections(address)
    }
  })
}

/** 对象真删后清掉同 sheet 所有集合名单残留(spec §4;渲染求交是另一道兜底) */
export function pruneObjectFromOutlineCollections(
  projectId: ProjectId,
  sheetId: SheetId,
  sheetInstanceId: SheetInstanceId,
  objectKey: string,
): void {
  getWorkbench().transaction(({stateEditors}) => {
    stateEditors.studio.historic.projects.stateByProjectId.outline.removeObjectFromAllCollections(
      {projectId, sheetId, sheetInstanceId, objectKey},
    )
  })
}

/**
 * 内置默认删除:forgetObject 清持久数据(静态覆盖/轨道),
 * 并清掉集合名单残留。forgetObject 对"从没写过持久数据"的对象会踩
 * saaz draft 老坑(TypeError),跳过即可——这类对象本来就没留痕。
 */
export function deleteOutlineObject(sheetObject: SheetObject): void {
  const studio = getWorkbench()
  try {
    studio.transaction(({stateEditors}) => {
      stateEditors.coreByProject.historic.sheetsById.forgetObject(
        sheetObject.address,
      )
    })
  } catch (err) {
    console.warn('[outline] forgetObject 跳过(对象无持久数据)', err)
  }
  pruneObjectFromOutlineCollections(
    sheetObject.address.projectId,
    sheetObject.address.sheetId,
    sheetObject.address.sheetInstanceId,
    sheetObject.address.objectKey,
  )
}
