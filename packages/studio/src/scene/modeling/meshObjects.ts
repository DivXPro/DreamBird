import {
  getStudioSync,
  privateAPI,
  type ObjectAddressKey,
  val,
} from '@dreamerbird/core'
import {MathUtils} from 'three'
import {getStudio} from '../../runtime'
import {
  getRegistry,
  readRegistry,
  uniquePlacedModelKey,
} from '../PlacementManager'
import {decode, encode} from './document'
import {meshParts, type MeshCommand} from './meshParts'
import type {Member} from './multiEdit'
import type {PreparedEdit} from './commands'

function world({faces}: Member) {
  faces.mesh.updateWorldMatrix(true, false)
  return faces.mesh.matrixWorld.clone()
}

// Removing a placement must never remove an animation, nor turn a moving
// source into a frozen frame. Duplicating in-place keeps placement tracks.
function staticSource({controller}: Member) {
  const obj = controller.object
  const value: Record<string, unknown> = obj.value
  return (
    !value.animationTracks &&
    !value.characterPathId &&
    !value.characterPathClips &&
    !Object.keys(
      privateAPI(obj)
        .template.getMapOfValidSequenceTracks_forStudio()
        .getValue(),
    ).length
  )
}

export async function meshObjectCommand(
  members: Member[],
  mode: MeshCommand,
  delta?: [number, number, number],
): Promise<boolean> {
  const studio = getStudioSync()
  if (!studio || !members.length) return false
  const {controller, faces} = members[0]
  const obj = controller.object
  const sheet = obj.sheet
  const time = sheet.sequence.position
  const duplicate = mode === 'duplicate'
  const keys = members.map((m) => m.controller.object.address.objectKey)
  if (new Set(keys).size !== members.length) return false
  const snapshots = members.map((member) => ({
    packet: member.controller.packet()!,
    world: world(member),
    roles: member.faces.selectedRoles(),
    pick: member.faces.read(),
    values: JSON.stringify(member.controller.object.value),
  }))
  const source: Record<string, unknown> = obj.value
  const current = () =>
    sheet.sequence.position === time &&
    studio.selection.length === members.length &&
    members.every((member, i) => {
      const {controller, faces} = member
      const before = snapshots[i]
      const value: Record<string, unknown> = controller.object.value
      return (
        controller.object.sheet === sheet &&
        studio.selection.includes(controller.object) &&
        !controller.inspecting() &&
        !!before.packet &&
        controller.packet() === before.packet &&
        faces.read() === before.pick &&
        world(member).equals(before.world) &&
        JSON.stringify(value) === before.values &&
        JSON.stringify(value.materialOverrides) ===
          JSON.stringify(source.materialOverrides) &&
        (duplicate || staticSource(member))
      )
    })
  let prepared: PreparedEdit | undefined
  try {
    if (!current() || !members.every((m) => m.controller.canPaste()))
      return false
    if (
      (duplicate || mode === 'selected') &&
      (faces.read()?.mode !== 'face' || !faces.read()?.pinned)
    )
      return false
    const result = meshParts(snapshots, mode, delta)
    if (!result) return false
    const {shapes, selected} = result
    const size = controller.read().size
    const documents = shapes.map(encode)
    if (!documents.every(decode)) return false
    // Check all detached surfaces before staging the active object's edit.
    for (const shape of shapes.slice(1)) {
      if (!(await controller.evaluatePart({shape, size})) || !current())
        return false
    }
    if (
      !(await controller.change(
        {shape: shapes[0], size},
        true,
        controller.revision(),
        undefined,
        true,
        (edit) => {
          prepared = edit
        },
      )) ||
      !prepared ||
      !prepared.current() ||
      !current() ||
      !members.slice(1).every((m) => m.controller.canPaste())
    )
      return false
    const edit = prepared
    if (duplicate) {
      studio.transaction(edit.write)
    } else {
      const registry = getRegistry(sheet)
      const entries = readRegistry(registry)
      const base = entries.find((entry) => entry.key === keys[0])!
      if (
        !keys.every((key) =>
          entries.some((e) => e.key === key && e.procedural?.schema === 1),
        )
      )
        return false
      const removed = keys.slice(1)
      // A reference outside the batch cannot be retargeted without changing
      // its meaning. Keep the original placement and its dependants intact.
      if (removed.length) {
        const ids = new Set(
          removed.map((key) =>
            JSON.stringify([
              key,
              entries.find((e) => e.key === key)?.procedural?.uid ?? '',
            ]),
          ),
        )
        const targets = new Set(removed.map((key) => 'model:' + key))
        const overrides = val(
          privateAPI(obj).template.project.pointers.historic.sheetsById[
            obj.address.sheetId
          ].staticOverrides.byObject,
        )
        for (const [key, values] of Object.entries(overrides ?? {})) {
          if (!values || keys.some((k) => k === key)) continue
          if (
            (typeof values.parent === 'string' && targets.has(values.parent)) ||
            (typeof values.aimTarget === 'string' &&
              targets.has(values.aimTarget))
          )
            return false
          if (typeof values.modelingDocument !== 'string') continue
          const dependent = decode(values.modelingDocument)
          if (
            dependent?.effects?.some(
              (e) => 'source' in e && e.source && ids.has(e.source),
            )
          )
            return false
        }
      }
      const list = entries.filter((e) => !removed.some((key) => key === e.key))
      const added = documents.slice(1).map((document) => {
        const key = uniquePlacedModelKey(
          sheet,
          base.key,
          list.map((e) => e.key),
        )
        list.push({
          ...base,
          key,
          procedural: {schema: 1, uid: MathUtils.generateUUID()},
        })
        return {objectKey: key as ObjectAddressKey, document}
      })
      // The new objects are not mounted yet. Write their static values by
      // address, together with the registry, the active edit and any removals.
      getStudio().transaction((api) => {
        edit.write(api)
        const sheets = api.stateEditors.coreByProject.historic.sheetsById
        const overrides = sheets.staticOverrides.byObject
        for (const objectKey of removed) {
          const address = {...sheet.address, objectKey}
          sheets.forgetObject(address)
          api.stateEditors.studio.historic.projects.stateByProjectId.outline.removeObjectFromAllCollections(
            address,
          )
        }
        for (const {objectKey, document} of added) {
          const address = {...sheet.address, objectKey}
          overrides.setValueOfPrimitiveProp({
            ...address,
            pathToProp: ['modelingDocument'],
            value: document,
          })
          for (const field of [
            'modelingParams',
            'position',
            'rotation',
            'scale',
            'materialOverrides',
          ]) {
            const value = source[field]
            if (value && typeof value === 'object')
              overrides.setValueOfCompoundProp({
                ...address,
                pathToProp: [field],
                value: JSON.parse(JSON.stringify(value)),
              })
          }
        }
        api.set(registry.props.list, JSON.stringify(list))
      })
    }
    prepared = undefined
    edit.finish()
    if (mode === 'join') studio.setSelection([obj])
    if (duplicate) {
      if (!faces.read()) faces.toggle('face')
      faces.selectRoles(selected)
    }
    return true
  } catch {
    return false
  } finally {
    if (prepared) {
      prepared.rollback()
      controller.cancel()
    }
  }
}
