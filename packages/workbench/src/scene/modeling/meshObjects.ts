import {
  getWorkbenchSync,
  privateAPI,
  type ObjectAddressKey,
  val,
} from '@dreamerbird/core'
import {MathUtils, Color} from 'three'
import {getWorkbench} from '../../runtime'
import {
  getRegistry,
  readRegistry,
  uniquePlacedModelKey,
} from '../PlacementManager'
import {
  decode,
  encode,
  maxDocumentUnits,
  type Offset,
  type Solid,
} from './document'
import {patchStart} from './kernel'
import {
  ambiguousSources,
  independent,
  meshStamp,
  maxSourceDepth,
  sourceDepth,
  sourceIssue,
  type SourceIssue,
  translatedSources,
  type MeshSource,
} from './meshSources'
import {continuation} from './continuation'
import {duplicateFaces} from './duplicate'
import {meshParts, type MeshCommand} from './meshParts'
import {editableParts} from './editableParts'
import type {ElementSet} from './editable'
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
    !value.parent &&
    !value.aimTarget &&
    independent(controller.read().shape) &&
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

// The procedural renderer has one body material. Different base colors
// can share it by multiplying the linear corner colors and using white tint.
// Other material differences cannot be represented by a single draw call.
export function material(value: Record<string, unknown>) {
  const overrides = value.materialOverrides as
    | Record<string, {color: string}>
    | undefined
  const rows = Object.entries(overrides ?? {})
  if (rows.length !== 1) return
  const [slot, {color, ...rest}] = rows[0]
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return
  return {slot, color, common: JSON.stringify([slot, rest])}
}

export async function meshObjectCommand(
  members: Member[],
  mode: MeshCommand | 'sources',
  delta?: [number, number, number],
  options: {
    preflight?: (target: Solid) => void
    selection?: ElementSet
    guard?: () => boolean
    onIssue?: (reason: SourceIssue) => void
    created?: string[]
    remaps?: Record<string, number>[]
  } = {},
): Promise<boolean> {
  const studio = getWorkbenchSync()
  if (!studio || !members.length) return false
  const {controller, faces} = members[0]
  const obj = controller.object
  const sheet = obj.sheet
  const time = sheet.sequence.position
  const duplicate = mode === 'duplicate'
  const keys = members.map((m) => m.controller.object.address.objectKey)
  if (
    new Set(keys).size !== members.length ||
    (mode !== 'join' && members.length !== 1)
  )
    return false
  const registry = getRegistry(sheet)
  const beforeList = registry.value.list
  const entries = readRegistry(registry)
  const reject = (reason: SourceIssue) => {
    options.onIssue?.(reason)
    return false
  }
  const snapshots = members.map((member) => ({
    packet: member.controller.packet()!,
    world: world(member),
    roles: member.faces.selectedRoles(),
    pick: member.faces.read(),
    ids: member.faces.selectedElementIds(),
    values: JSON.stringify(member.controller.object.value),
    value: member.controller.object.value as Record<string, unknown>,
    material: material(member.controller.object.value),
  }))
  const source = snapshots[0].value
  const body = snapshots[0].material
  const bakeTint = snapshots.some(
    ({value}) =>
      JSON.stringify(value.materialOverrides) !==
      JSON.stringify(source.materialOverrides),
  )
  const current = () =>
    (options.guard?.() ?? true) &&
    (duplicate || registry.value.list === beforeList) &&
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
        (duplicate || staticSource(member))
      )
    })
  let prepared: PreparedEdit | undefined
  try {
    if (!current() || !members.every((m) => m.controller.canPaste()))
      return false
    const editable =
      snapshots.some((s) => s.packet.editable || s.packet.wires) ||
      !!options.selection
    if (
      (duplicate && (faces.read()?.mode !== 'face' || !faces.read()?.pinned)) ||
      (mode === 'selected' &&
        !options.selection &&
        (!faces.read()?.pinned || (!editable && faces.read()?.mode !== 'face')))
    )
      return false
    if (
      bakeTint &&
      (!body || !snapshots.every((s) => s.material?.common === body.common))
    )
      return false
    const {size, shape} = controller.read()
    let solids: Solid[]
    let restored: MeshSource[] | undefined
    let selected: number[] = []
    let remaps: Record<string, number>[] = []
    let created: string[] = []
    const resume = duplicate
      ? continuation(members)
      : continuation([members[0]], (_before, after, pick) => {
          const ids: number[] = []
          const wanted = new Set(selected)
          if (pick.mode === 'face')
            after.triangleToFace.forEach((role, index) => {
              if (wanted.delete(role)) ids.push(index + 1)
            })
          if (pick.mode === 'edge')
            after.edgeIds?.forEach((id, i) => {
              if (wanted.delete(id)) ids.push(i + 1)
            })
          if (pick.mode === 'vertex' && after.vertexIds) {
            const endpoints = after.edgeEndpoints
            endpoints.forEach((v, i) => {
              if (wanted.delete(after.vertexIds![v])) ids.push(i + 1)
            })
            after.wires?.isolated.forEach((v, i) => {
              if (wanted.delete(after.vertexIds![v]))
                ids.push(endpoints.length + i + 1)
            })
          }
          return {...pick, ids}
        })
    if (duplicate) {
      const next = duplicateFaces(
        shape,
        snapshots[0].pick!,
        snapshots[0].packet,
        delta ?? [0.1, 0, 0],
      )
      if (next === shape) return false
      solids = [{shape: next, size}]
    } else {
      const result =
        mode === 'sources'
          ? {selected: [], shapes: [], originalRoles: []}
          : (editable ? editableParts : meshParts)(
              snapshots.map((s) => ({
                ...s,
                selection: options.selection,
                tint: bakeTint ? new Color(s.material!.color) : undefined,
              })),
              mode,
            )
      if (!result) return false
      selected = result.selected
      if ('remaps' in result) remaps = result.remaps as Record<string, number>[]
      if (mode === 'join') {
        const joined = result.shapes[0]
        const parts = members.map(({controller}, i): MeshSource => {
          const {value, material} = snapshots[i]
          const {shape, size} = controller.read()
          const placement = entries.find((e) => e.key === keys[i])?.procedural
          return {
            sourceId:
              placement?.sourceId ?? placement?.uid ?? MathUtils.generateUUID(),
            ...(shape.sources ? {sources: shape.sources} : {}),
            key: keys[i],
            document: encode({...shape, sources: undefined}),
            size,
            position: value.position as Offset,
            rotation: value.rotation as Offset,
            scale: value.scale as Offset,
            roles: result.originalRoles[i],
            ...(editable
              ? {elements: result.originalRoles[i].map((id) => remaps[i][id])}
              : {}),
            ...(bakeTint ? {color: material!.color} : {}),
          }
        })
        if (ambiguousSources(parts)) return reject('AMBIGUOUS_SOURCE')
        joined.sources = {parts, stamp: meshStamp(joined, parts)}
        if (sourceDepth(joined.sources) > maxSourceDepth)
          return reject('DOCUMENT_LIMIT')
      } else {
        restored = translatedSources(
          shape,
          source,
          mode === 'sources' ? undefined : result.originalRoles,
          patchStart,
          body?.color,
        )
        if (mode === 'sources' && !restored)
          return reject(
            sourceIssue(shape, source, body?.color) ?? 'MISSING_SOURCE',
          )
        if (restored) {
          const roles = restored[0].roles
          if (restored[0].elements) {
            remaps = restored.map((part) =>
              Object.fromEntries(
                part.elements!.map((id, i) => [id, part.roles[i]]),
              ),
            )
            const original = decode(restored[0].document)!
            const legacyRoles = new Map(
              shape.editable?.faces.map((f) => [f.id, Number(f.source)]),
            )
            selected = snapshots[0].ids
              .filter((id) => id in remaps[0])
              .map((id) =>
                original.editable ? remaps[0][id] : legacyRoles.get(id) ?? -1,
              )
          } else {
            selected = snapshots[0].roles
              .filter(
                (role) =>
                  role >= patchStart && role < patchStart + roles.length,
              )
              .map((role) => roles[role - patchStart])
          }
        }
      }
      solids = restored
        ? restored.map((part) => ({
            shape: {
              ...decode(part.document)!,
              ...(part.sources ? {sources: part.sources} : {}),
            },
            size: part.size,
          }))
        : result.shapes.map((shape) => ({shape, size}))
    }
    const documents = solids.map(({shape}) => encode(shape))
    if (documents.some((doc) => doc.length > maxDocumentUnits))
      return reject('DOCUMENT_LIMIT')
    if (!documents.every(decode)) return false
    // Check all detached surfaces before staging the active object's edit.
    for (const part of solids.slice(1)) {
      if (!(await controller.evaluatePart(part)) || !current()) return false
    }
    const removed = keys.slice(1)
    if (!duplicate) {
      if (
        !keys.every((key) =>
          entries.some((e) => e.key === key && e.procedural?.schema === 1),
        )
      )
        return false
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
    }
    // Plan detached geometry without staging a viewport edit or allocating placements.
    if (options.preflight) {
      if (!current() || !members.every((m) => m.controller.canPaste()))
        return false
      options.preflight(solids[0])
      return true
    }
    if (
      !(await controller.change(
        solids[0],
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
      const base = entries.find((entry) => entry.key === keys[0])!
      const list = entries.filter((e) => !removed.some((key) => key === e.key))
      const activeId =
        restored?.[0].sourceId ?? solids[0].shape.sources?.parts[0].sourceId
      if (activeId && base.procedural && activeId !== base.procedural.uid)
        base.procedural.sourceId = activeId
      const added = documents.slice(1).map((document, index) => {
        const part = restored?.[index + 1]
        const placement = part ?? source
        const position = placement.position as Offset
        const key = uniquePlacedModelKey(
          sheet,
          part?.key ?? base.key,
          list.map((e) => e.key),
        )
        list.push({
          ...base,
          position,
          key,
          procedural: {
            schema: 1,
            uid: MathUtils.generateUUID(),
            ...(part?.sourceId ? {sourceId: part.sourceId} : {}),
          },
        })
        return {
          objectKey: key as ObjectAddressKey,
          document,
          values: {
            modelingParams: solids[index + 1].size,
            position,
            rotation: placement.rotation,
            scale: placement.scale,
            materialOverrides: source.materialOverrides,
          },
          color: part?.color,
        }
      })
      created = added.map((p) => p.objectKey)
      // The new objects are not mounted yet. Write their static values by
      // address, together with the registry, the active edit and any removals.
      getWorkbench().transaction((api) => {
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
        const tint = (objectKey: ObjectAddressKey, color?: string) => {
          if (body && color)
            overrides.setValueOfPrimitiveProp({
              ...sheet.address,
              objectKey,
              pathToProp: ['materialOverrides', body.slot, 'color'],
              value: color,
            })
        }
        tint(keys[0], bakeTint ? '#ffffff' : restored?.[0].color)
        for (const {objectKey, document, values, color} of added) {
          const address = {...sheet.address, objectKey}
          overrides.setValueOfPrimitiveProp({
            ...address,
            pathToProp: ['modelingDocument'],
            value: document,
          })
          for (const [field, value] of Object.entries(values)) {
            if (value && typeof value === 'object')
              overrides.setValueOfCompoundProp({
                ...address,
                pathToProp: [field],
                value: JSON.parse(JSON.stringify(value)),
              })
          }
          tint(objectKey, color)
        }
        api.set(registry.props.list, JSON.stringify(list))
      })
    }
    prepared = undefined
    edit.finish()
    if (mode === 'join') studio.setSelection([obj])
    resume()
    options.created?.push(...created)
    options.remaps?.push(...remaps)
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
