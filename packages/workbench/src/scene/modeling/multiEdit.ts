import {editableSelection, type Motion} from './editableGesture'
import {groupPlaneEdits} from './groupPlaneCut'
import {Matrix3, Vector3, type Camera, type Vector2} from 'three'
import {readSettings} from '../viewportSettings'
import {appendEffect, type Solid} from './document'
import {beginGesture, centroid, type Gesture} from './gesture'
import type {FaceSelection} from './selection'
import type {SolidController} from './commands'
import {groupStepTools, type Tool} from './operators'
import {applyMeshStep, type MeshStep} from './meshStep'

export type Member = {controller: SolidController; faces: FaceSelection}
export type MeshGesture = Gesture & {
  members?: Gesture[]
  resume?: (duplicateDelta?: number[]) => void
}

// A shared picker owns mode and focus only. Each mesh keeps its own feature IDs,
// selection history, depth pass and topology epoch.
export function groupSelection(members: Member[]) {
  const pickers = members.map((m) => m.faces)
  let active = pickers[0]
  let previous: ReturnType<FaceSelection['read']>[] = []
  let selection: ReturnType<FaceSelection['read']> = null
  const faces: FaceSelection = {
    get mesh() {
      return active.mesh
    },
    read() {
      const picks = pickers.map((f) => f.read())
      if (picks.every((pick, i) => previous[i] === pick)) return selection
      previous = picks
      const first = picks[0]
      if (!first || !picks.every((p) => p?.mode === first.mode))
        return (selection = null)
      // Only the toolbar consumes this summary. Per-object local coordinates
      // are read from their original pickers when beginning a gesture.
      const count = picks.reduce((n, p) => n + (p?.count ?? 0), 0)
      const anchors = picks.flatMap((p) => (p?.pinned ? p.anchors ?? [] : []))
      selection = {
        mode: first.mode,
        epoch: first.epoch,
        xray: first.xray,
        count,
        pinned: count > 0,
        anchors,
      }
      return selection
    },
    subscribe(listener) {
      const cleanup = pickers.map((f) => f.subscribe(listener))
      return () => cleanup.forEach((off) => off())
    },
    // Buffer IDs and roles are local to a mesh, never concatenate them.
    capture: () => undefined,
    resume: () => {},
    selectedRoles: () => [],
    selectRoles: () => false,
    selectedElementIds: () => [],
    selectElementIds: () => false,
    visibility: (action) =>
      pickers.map((f) => f.visibility(action)).some(Boolean),
    linked: () => pickers.map((f) => f.linked()).some(Boolean),
    probe(...args) {
      let nearest:
        | {
            picker: FaceSelection
            hit: NonNullable<ReturnType<FaceSelection['probe']>>
          }
        | undefined
      for (const picker of pickers) {
        const hit = picker.probe(...args)
        if (
          hit &&
          (!nearest ||
            hit.distanceSq < nearest.hit.distanceSq ||
            (hit.distanceSq === nearest.hit.distanceSq && picker === active))
        )
          nearest = {picker, hit}
      }
      if (!nearest) return
      const {picker, hit} = nearest
      return {
        distanceSq: hit.distanceSq,
        linked() {
          if (!hit.linked()) return false
          active = picker
          return true
        },
        select(action, extend) {
          if (!hit.select(action, extend)) return false
          active = picker
          if (action === 'replace')
            for (const f of pickers) if (f !== picker) f.select('none')
          return true
        },
      }
    },
    pickLinked(...args) {
      return faces.probe(...args)?.linked() ?? false
    },
    stop: () => pickers.forEach((f) => f.stop()),
    toggle(mode = 'face') {
      if (faces.read()?.mode === mode) return faces.stop()
      for (const f of pickers) if (f.read()?.mode !== mode) f.toggle(mode)
      if (!faces.read()) return faces.stop()
      const xray = active.read()?.xray
      for (const f of pickers) if (f.read()?.xray !== xray) f.toggleXray()
    },
    select(action) {
      let changed = false
      for (const f of pickers) if (f.select(action)) changed = true
      return changed
    },
    toggleXray(enabled = !active.read()?.xray) {
      return pickers.map((f) => f.toggleXray(enabled)).every(Boolean)
    },
    pick(gl, scene, camera, rect, action, radius, extend) {
      if (radius === undefined)
        return pickers
          .map((f) => f.pick(gl, scene, camera, rect, action))
          .some(Boolean)
      const hit = faces.probe(gl, scene, camera, rect, radius)
      if (hit) return hit.select(action, extend)
      // A miss clears features, never the selected objects.
      if (action === 'replace') faces.select('none')
      return true
    },
    hit(event, pin, additive) {
      for (const f of pickers) {
        if (event?.object === f.mesh) active = f
        if (event?.object === f.mesh || !additive) f.hit(event, pin, additive)
      }
    },
    snapshot() {
      const restore = pickers.map((f) => f.snapshot())
      return () => restore.forEach((fn) => fn())
    },
    showPreviewEdges: () => pickers.forEach((f) => f.showPreviewEdges()),
  }
  return {faces, active: () => active}
}

export function beginGroupGesture(
  tool: Tool,
  members: Member[],
  group: ReturnType<typeof groupSelection>,
  canvas: HTMLCanvasElement,
  camera: Camera,
  mouse?: Vector2,
): MeshGesture | undefined {
  const transform = 'GRS'.includes(tool)
  if (tool !== 'K' && !transform && !groupStepTools.some((t) => t === tool))
    return
  const selected =
    tool === 'K' ? [...members] : members.filter((m) => m.faces.read()?.pinned)
  if (!selected.length) return
  const index = selected.findIndex((m) => m.faces === group.active())
  if (index > 0) selected.unshift(...selected.splice(index, 1))
  const {pivot, cursor} = readSettings(canvas)
  let shared: Vector3 | undefined
  if (transform && selected.length > 1) {
    let weight = 0
    shared = new Vector3()
    for (const {controller, faces} of selected) {
      faces.mesh.updateWorldMatrix(true, false)
      const record = controller.read().shape.editable
      const pick = faces.read()!
      const editable =
        record &&
        editableSelection(record, pick.mode, faces.selectedElementIds())
      const anchors = record ? editable?.anchors : pick.anchors
      if (!anchors?.length) return
      if (pivot === 'active') {
        shared
          .copy(editable?.active ?? centroid(pick.parts?.at(-1) ?? anchors))
          .applyMatrix4(faces.mesh.matrixWorld)
        break
      }
      shared.addScaledVector(
        centroid(anchors).applyMatrix4(faces.mesh.matrixWorld),
        anchors.length,
      )
      weight += anchors.length
    }
    if (weight) shared.divideScalar(weight)
    if (pivot === 'cursor') shared.fromArray(cursor)
  }
  const gestures: Gesture[] = []
  for (const {controller, faces} of selected) {
    const gesture = beginGesture(
      tool,
      controller,
      faces,
      canvas,
      camera,
      mouse,
      shared,
      gestures[0],
    )
    if (!gesture) return
    gestures.push(gesture)
  }
  if (tool === 'G' && gestures[0].settings.snapTarget !== 'increment') {
    // An unpinned member may consist entirely of loose points and edges,
    // which the ordinary scene surface raycast cannot see.
    for (const member of members) {
      if (selected.includes(member)) continue
      const packet = member.controller.packet()
      if (!packet || !member.controller.isExact()) continue
      const {mesh} = member.faces
      mesh.updateWorldMatrix(true, false)
      gestures[0].addSource(mesh, mesh.matrixWorld, packet, [])
    }
  }
  return {
    ...gestures[0],
    faces: group.faces,
    restore: group.faces.snapshot(),
    members: gestures,
  }
}

// Solve the drag once (including snapping). Conjugate that same transform into
// every other mesh's frozen local frame, retaining its own topology references.
export type GestureEdit = {
  controller: SolidController
  revision: string
  solid: Solid
  motion?: Motion
}
export function groupEdits(
  g: MeshGesture,
  primary: Solid,
  step?: MeshStep,
  motion?: Motion,
): GestureEdit[] {
  if (motion?.kind === 'slide')
    return g.members!.map(({controller, revision, size, shape}) => ({
      controller,
      revision,
      solid: {size, shape},
      motion,
    }))
  const effect = motion ?? primary.shape.effects!.at(-1)!
  if (effect.kind === 'planeCut') return groupPlaneEdits(g, effect)
  return g.members!.map(
    ({controller, revision, refs, shape, size, origin, basis, pick}, i) => {
      if (!i) return {controller, revision, solid: primary, motion}
      // Repeat the numeric operation, never the primary mesh's anchors,
      // face partitions, effect id or active pivot.
      if (step && step.tool !== 'G') {
        if (shape.editable && step.tool === 'E')
          return {
            controller,
            revision,
            solid: {size, shape},
            motion: {kind: 'extrude', depth: step.depth},
          }
        return {
          controller,
          revision,
          solid: {size, shape: applyMeshStep(shape, pick, refs, step)},
        }
      }
      if (
        effect.kind !== 'move' &&
        effect.kind !== 'rotate' &&
        effect.kind !== 'scale'
      )
        throw new Error('Invalid group transform')
      const common = {
        ...refs,
        ...(effect.radius !== undefined ? {radius: effect.radius} : {}),
      }
      const frame = new Matrix3()
      if (effect.kind !== 'move' && effect.basis) frame.fromArray(effect.basis)
      const op =
        effect.kind === 'move'
          ? {
              kind: effect.kind,
              ...common,
              delta: new Vector3()
                .fromArray(effect.delta)
                .applyMatrix3(g.basis)
                .applyMatrix3(basis.clone().invert())
                .toArray(),
            }
          : {
              ...common,
              ...(origin ? {pivot: origin} : {}),
              basis: frame
                .multiply(g.basis.clone().invert())
                .multiply(basis)
                .toArray(),
              ...(effect.kind === 'rotate'
                ? {kind: effect.kind, axis: effect.axis, angle: effect.angle}
                : {
                    kind: effect.kind,
                    axis: effect.axis,
                    factor: effect.factor,
                  }),
            }
      if (shape.editable)
        return {controller, revision, solid: {size, shape}, motion: op}
      return {
        controller,
        revision,
        solid: {size, shape: appendEffect(shape, op)},
      }
    },
  )
}
