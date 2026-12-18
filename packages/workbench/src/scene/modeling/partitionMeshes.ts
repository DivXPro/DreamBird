import {Color, type Matrix4} from 'three'
import {decode, encode, type Solid, type Offset} from './document'
import {patchStart, type Packet} from './kernel'
import {
  ambiguousSources,
  meshStamp,
  maxSourceDepth,
  sourceDepth,
  sourceIssue,
  translatedSources,
  type MeshSource,
  type SourceIssue,
} from './meshSources'
import {meshParts, type MeshCommand} from './meshParts'
import {editableParts} from './editableParts'
import type {ElementSet} from './editable'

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

export function partitionMeshes(
  snapshots: {
    solid: Solid
    sourceId: string
    key: string
    packet: Packet
    world: Matrix4
    roles: number[]
    ids: number[]
    pick?: {mode: string; parts?: number[][]} | null
    selection?: ElementSet
    value: Record<string, unknown>
    material: ReturnType<typeof material>
  }[],
  mode: Exclude<MeshCommand, 'duplicate'> | 'sources',
  bakeTint: boolean,
  reject: (reason: SourceIssue) => false,
) {
  const {shape, size} = snapshots[0].solid
  const source = snapshots[0].value
  const body = snapshots[0].material
  const editable = snapshots.some(
    (s) => s.packet.editable || s.packet.wires || s.selection,
  )
  let solids: Solid[]
  let restored: MeshSource[] | undefined
  let selected: number[] = []
  let remaps: Record<string, number>[] = []
  const result =
    mode === 'sources'
      ? {selected: [], shapes: [], originalRoles: []}
      : (editable ? editableParts : meshParts)(
          snapshots.map((s) => ({
            ...s,
            selection: s.selection,
            tint: bakeTint ? new Color(s.material!.color) : undefined,
          })),
          mode,
        )
  if (!result) return false
  selected = result.selected
  if ('remaps' in result) remaps = result.remaps as Record<string, number>[]
  if (mode === 'join') {
    const joined = result.shapes[0]
    const parts = snapshots.map(({solid, sourceId, key}, i): MeshSource => {
      const {value, material} = snapshots[i]
      const {shape, size} = solid

      return {
        sourceId,
        ...(shape.sources ? {sources: shape.sources} : {}),
        key,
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
      return reject(sourceIssue(shape, source, body?.color) ?? 'MISSING_SOURCE')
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
            (role) => role >= patchStart && role < patchStart + roles.length,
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

  return {solids, restored, selected, remaps}
}
