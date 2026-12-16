import {wireIds, wireIndices} from './wires'
import type {SolidController} from './commands'
import type {Effect} from './document'
import type {Packet} from './kernel'
import type {Member} from './multiEdit'
import type {FaceSelection} from './selection'
import type {Mode} from './topology'

// Picking IDs are one-based offsets into the current feature buffer. Resolve
// each editable ID once, preserving active order even across packet rebuilds.
function editableIds(p: Packet, mode: Mode) {
  if (mode === 'face') return p.triangleToFace
  if (mode === 'edge') return p.edgeIds!
  return [...p.edgeEndpoints, ...(p.wires?.isolated ?? [])].map(
    (i) => p.vertexIds![i],
  )
}

function slotIndex(packet: Packet, mode: Mode) {
  const slots = new Map<number, number>()
  editableIds(packet, mode).forEach((id, i) => {
    if (!slots.has(id)) slots.set(id, i + 1)
  })
  return slots
}

export function editableSlots(packet: Packet, mode: Mode, ids: number[]) {
  if (!packet.editable) return []
  const slots = slotIndex(packet, mode)
  return ids.flatMap((id) => slots.get(id) ?? [])
}

function editableResult(
  before: Packet,
  after: Packet,
  pick: Selection,
  duplicate: boolean,
): Selection {
  const prev = editableIds(before, pick.mode)
  const slots = slotIndex(after, pick.mode)
  if (duplicate) {
    for (const id of prev) slots.delete(id)
    return {...pick, ids: [...slots.values()]}
  }
  return {
    ...pick,
    ids: pick.ids.flatMap((slot) => slots.get(prev[slot - 1]) ?? []),
  }
}

export type Selection = NonNullable<ReturnType<FaceSelection['capture']>>
const vertex = (p: Packet, i: number) =>
  p.positions.subarray(i * 3, i * 3 + 3).join()

// IDs address the render buffers of exactly one revision. Only Rust's exact
// deformation correspondence may carry an existing vertex to a new position.
export function resultSelection(
  before: Packet,
  after: Packet,
  pick: Selection,
  edit?: Effect,
): Selection {
  const empty = (mode: Mode = pick.mode): Selection => ({
    mode,
    ids: [],
    xray: pick.xray,
  })
  const faces = (roles: Set<number>) => {
    const result = empty('face')
    after.triangleToFace.forEach((role, i) => {
      if (roles.delete(role)) result.ids.push(i + 1)
    })
    return result
  }
  if (
    pick.mode !== 'face' &&
    before.wires &&
    after.wires &&
    before.wires.vertices === after.wires.vertices &&
    before.wires.edges === after.wires.edges
  ) {
    const indices = wireIndices(before, pick.mode, pick.ids)
    if (indices.length && indices.every((i) => i >= 0))
      return {...pick, ids: wireIds(after, pick.mode, indices)}
    if (indices.some((i) => i >= 0)) {
      const surface = resultSelection(
        before,
        after,
        {...pick, ids: pick.ids.filter((_, i) => indices[i] < 0)},
        edit,
      )
      if (surface.mode === pick.mode)
        surface.ids.push(
          ...wireIds(
            after,
            pick.mode,
            indices.filter((i) => i >= 0),
          ),
        )
      return surface
    }
  }
  if (!edit) return empty()
  if (edit.kind === 'faceDetail' || edit.kind === 'duplicateFaces')
    return faces(new Set(after.caps))
  const operation = edit.kind === 'meshEdit' ? edit.op : edit.kind
  const old = new Set<string>()
  const remember = () => {
    for (let i = 0; i < before.positions.length / 3; i++)
      old.add(vertex(before, i))
  }
  if (['fillet', 'bevelEdges', 'edgeBevel'].includes(operation)) {
    remember()
    const generated = new Set(after.triangleToFace)
    after.indices.forEach((v, i) => {
      if (old.has(vertex(after, v)))
        generated.delete(after.triangleToFace[Math.floor(i / 3)])
    })
    return faces(generated)
  }
  if (
    ['loopCut', 'split', 'subdivideEdges', 'planeCut', 'knife'].includes(
      operation,
    )
  ) {
    remember()
    const result = empty('edge')
    const both =
      operation === 'loopCut' ||
      operation === 'planeCut' ||
      operation === 'knife'
    const e = after.edgeEndpoints
    for (let i = 0; i < e.length; i += 2) {
      const a = !old.has(vertex(after, e[i]))
      const b = !old.has(vertex(after, e[i + 1]))
      if (both ? a && b : a || b) result.ids.push(i / 2 + 1)
    }
    return result
  }
  if (
    !['move', 'scale', 'rotate', 'vertexSlide', 'edgeSlide'].includes(operation)
  )
    return empty()
  const moved = new Map(
    after.remap?.map(([a, b]) => [vertex(before, a), vertex(after, b)]),
  )
  const mapped = (v: number) => {
    const from = vertex(before, v)
    return moved.get(from) ?? from
  }
  const result = empty()
  if (pick.mode === 'face') {
    const polygons = (p: Packet, key: (i: number) => string) => {
      const sets = new Map<number, Set<string>>()
      p.triangleToFace.forEach((role, i) => {
        let set = sets.get(role)
        if (!set) sets.set(role, (set = new Set()))
        for (let j = 3 * i; j < 3 * i + 3; j++) set.add(key(p.indices[j]))
      })
      return new Map(
        Array.from(sets, ([role, set]) => [
          role,
          Array.from(set).sort().join('|'),
        ]),
      )
    }
    const source = polygons(before, mapped)
    const target = polygons(after, (i) => vertex(after, i))
    const byKey = new Map<string, number>()
    after.triangleToFace.forEach((role, i) => {
      const key = target.get(role)!
      if (!byKey.has(key)) byKey.set(key, i + 1)
    })
    result.ids = pick.ids.flatMap(
      (id) => byKey.get(source.get(before.triangleToFace[id - 1])!) ?? [],
    )
    return result
  }
  const stride = pick.mode === 'vertex' ? 1 : 2
  const key = (p: Packet, id: number, convert: (v: number) => string) => {
    const i = (id - 1) * stride
    const a = convert(p.edgeEndpoints[i])
    return stride === 1
      ? a
      : [a, convert(p.edgeEndpoints[i + 1])].sort().join('|')
  }
  const keys = pick.ids.map((id) => key(before, id, mapped))
  const wanted = new Set(keys)
  const found = new Map<string, number>()
  for (
    let i = 1;
    wanted.size && i <= after.edgeEndpoints.length / stride;
    i++
  ) {
    const k = key(after, i, (v) => vertex(after, v))
    if (wanted.delete(k)) found.set(k, i)
  }
  result.ids = keys.flatMap((k) => found.get(k) ?? [])
  return result
}

type Side = {
  revision: string
  pick: Selection
  stamp: string
  objectMode?: boolean
}
type Transition = {from: Side; to: Side; time: number}
const histories = new WeakMap<SolidController, Transition[]>()
function restore(faces: FaceSelection, pick: Selection) {
  faces.resume(pick.mode, pick.ids, pick.xray)
}
export function continuation(
  members: Member[],
  custom?: (
    before: Packet,
    after: Packet,
    pick: Selection,
    controller: SolidController,
  ) => Selection,
  initialMode?: Mode,
) {
  const frames = members.flatMap(({controller, faces}) => {
    // The first drawing transaction can start in object mode. Preserve this
    // distinction so undo leaves edit mode and redo selects the new vertices.
    const current = faces.capture()
    const pick =
      current ?? (initialMode && {mode: initialMode, ids: [], xray: false})
    const packet = controller.packet()
    if (!pick || !packet) return []
    return [
      {
        controller,
        faces,
        packet,
        time: controller.object.sheet.sequence.position,
        from: {
          revision: controller.revision(),
          pick,
          objectMode: !current,
          stamp: controller.linkStamp(),
        },
      },
    ]
  })
  return (duplicateDelta?: number[]) => {
    if (
      !frames.length ||
      !frames.every(
        (f) =>
          f.controller.isExact() &&
          f.time === f.controller.object.sheet.sequence.position,
      )
    )
      return
    const output = frames.map(({controller, packet, from}) => {
      const revision = controller.revision()
      if (revision === from.revision) return from.pick
      const after = controller.packet()!
      if (custom) return custom(packet, after, from.pick, controller)
      if (packet.editable && after.editable)
        return editableResult(packet, after, from.pick, !!duplicateDelta)
      const {mode} = from.pick
      if (duplicateDelta && mode !== 'face' && after.wires) {
        const kind = mode === 'edge' ? 'edges' : 'vertices'
        const start = packet.wires?.[kind] ?? 0
        const indices = Array.from(
          {length: after.wires[kind] - start},
          (_, i) => start + i,
        )
        return {...from.pick, ids: wireIds(after, mode, indices)}
      }
      const edit = controller.lastEdit()
      return resultSelection(
        packet,
        controller.packet()!,
        from.pick,
        edit && 'enabled' in edit ? edit : undefined,
      )
    })
    const mode = output.find((p) => p.ids.length)?.mode ?? output[0].mode
    frames.forEach(({controller, faces, time, from}, i) => {
      const pick =
        output[i].mode === mode ? output[i] : {...output[i], mode, ids: []}
      restore(faces, pick)
      const to = {
        revision: controller.revision(),
        stamp: controller.linkStamp(),
        pick,
      }
      if (from.revision === to.revision) return
      const history = histories.get(controller) ?? []
      history.push({from, to, time})
      // Keep no geometry buffers alive beyond the modal session.
      let bytes = 0
      for (let j = history.length - 1; j >= 0; j--) {
        const {from, to} = history[j]
        bytes +=
          2 * (from.revision.length + to.revision.length) +
          8 * (from.pick.ids.length + to.pick.ids.length)
        if (bytes > 8 * 1024 * 1024 || history.length - j > 64) {
          history.splice(0, j + 1)
          break
        }
      }
      histories.set(controller, history)
    })
  }
}

// Restore only a known adjacent change on the same mounted object, timeline
// and linked-source state. Ordinary selection changes never enter history.
export function followSelectionHistory(members: Member[]) {
  const previous = members.map((m) => m.controller.revision())
  const loading = new Set<number>()
  const stops = members.map(({controller}, i) =>
    controller.subscribe(() => {
      if (controller.read().status === 'loading') {
        loading.add(i)
        return
      }
      if (!controller.isExact()) return
      if (!loading.size) {
        previous[i] = controller.revision()
        return
      }
      if (!members.every((m) => m.controller.isExact())) return
      const picks = members.map(({controller: c, faces}, j) => {
        const next = c.revision(),
          prev = previous[j]
        previous[j] = next
        if (!loading.has(j)) return faces.capture()
        const records = histories.get(c) ?? []
        for (let k = records.length - 1; k >= 0; k--) {
          const {from, to, time} = records[k]
          if (time !== c.object.sheet.sequence.position) continue
          const side =
            from.revision === prev && to.revision === next
              ? to
              : to.revision === prev && from.revision === next
                ? from
                : undefined
          if (side && side.stamp === c.linkStamp())
            return side.objectMode ? null : side.pick
        }
      })
      // Unchanged peers have no revision transition of their own. Empty
      // selections follow the mode of the undo/redo participants, just as
      // they followed the operation that produced the new selection.
      const mode = picks.find((_, j) => loading.has(j))?.mode
      if (mode)
        picks.forEach((pick, j) => {
          if (!loading.has(j) && pick && !pick.ids.length)
            picks[j] = {...pick, mode}
        })
      loading.clear()
      if (picks.length === 1 && picks[0] === null) {
        members[0].faces.stop()
        return
      }
      if (picks.some((p) => !p || p.mode !== picks[0]?.mode)) return
      members.forEach((m, j) => restore(m.faces, picks[j]!))
    }),
  )
  return () => stops.forEach((stop) => stop())
}
