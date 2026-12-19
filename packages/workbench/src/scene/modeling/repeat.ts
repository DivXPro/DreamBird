import {duplicateFaces} from './duplicate'
import {Matrix3, Vector3} from 'three'
import {readSettings} from '../viewportSettings'
import {sharedUiEditing} from '../collaboration/sharedUiEditing'
import {modifierEdit, submitModeling} from './sharedModeling'
import {changeTogether} from './commands'
import type {Viewport} from './DirectEdit'
import {appendEffect, type Effect} from './document'
import {applyMeshStep, meshReferences, type MeshStep} from './meshStep'
import {meshEditSession} from './meshSession'
import {beginGroupGesture, type Member} from './multiEdit'
import {
  hasRoom,
  meshEditActions,
  toolsFor,
  type Action,
  type Label,
} from './operators'
import type {FaceSelection} from './selection'
import type {SolidTools} from './useSolidTools'
import {previewSession, type ToolStatus} from './useToolPreview'

function step(edit: Effect): MeshStep | undefined {
  switch (edit.kind) {
    case 'move':
      return {tool: 'G', delta: edit.delta, radius: edit.radius}
    case 'faceDetail':
      return {
        tool: edit.depth ? 'E' : 'I',
        inset: edit.inset,
        depth: edit.depth,
      }
    case 'fillet':
      return {tool: 'B', radius: edit.radius, segments: edit.segments}
    case 'edgeBevel':
    case 'bevelEdges':
      return {tool: 'V', width: edit.width}
    case 'shell':
      return {tool: 'H', thickness: edit.thickness}
    case 'loopCut':
      return {tool: 'L', ratio: edit.ratio}
    case 'split':
      return {tool: 'T'}
    case 'weld':
      return {tool: 'J'}
    case 'bridge':
      return {tool: 'F'}
    default:
      return undefined
  }
}

type Values = Record<string, number>
export function fields(edit: Effect): Values | undefined {
  switch (edit.kind) {
    case 'faceDetail': {
      const {depth, inset} = edit
      return depth ? {depth, inset} : {inset, depth}
    }
    case 'move': {
      const [X, Y, Z] = edit.delta
      return {X, Y, Z}
    }
    case 'scale':
      return {factor: edit.factor}
    case 'rotate':
      return {angle: edit.angle}
    case 'fillet':
      return {radius: edit.radius, segments: edit.segments}
    case 'edgeBevel':
    case 'bevelEdges':
      return {width: edit.width}
    case 'shell':
      return {thickness: edit.thickness}
    case 'loopCut':
      return {ratio: edit.ratio}
    default:
      return undefined
  }
}

function operation(edit: Effect) {
  return edit.kind === 'meshEdit'
    ? edit.op
    : edit.kind === 'bevelEdges'
      ? 'edgeBevel'
      : edit.kind
}

// Batch identity is allocated by changeTogether. Equal ids, values or tool
// names on separate objects never constitute an operation to replay.
function previous(members: Member[]) {
  const batch = members[0]?.controller.lastBatch()
  if ((batch?.count ?? 1) !== members.length) return
  const edits: Effect[] = []
  for (const {controller} of members) {
    const edit = controller.lastEdit()
    if (
      controller.inspecting() ||
      controller.lastBatch() !== batch ||
      !edit ||
      !('enabled' in edit) ||
      !edit.enabled ||
      (edits.length > 0 && operation(edits[0]) !== operation(edit))
    )
      return
    edits.push(edit)
  }
  return edits
}

function eligible(members: Member[], edit: Effect, canvas: HTMLCanvasElement) {
  const picks = members.map((m) => m.faces.read())
  if (
    !picks.every((p) => p?.pinned) ||
    !members.every((m) => hasRoom(m.controller.read().shape))
  )
    return false
  const selected = picks.flatMap((p) => (p ? [p] : []))
  if (edit.kind === 'duplicateFaces')
    return selected.every(
      (p) => p.mode === 'face' && !!p.count && p.count <= 64,
    )
  if (edit.kind === 'meshEdit')
    return meshEditActions(
      (k) => k,
      selected,
      () => {},
    ).some((a) => a.id === 'mesh.' + edit.op)
  const tool =
    edit.kind === 'rotate'
      ? 'R'
      : edit.kind === 'scale'
        ? 'S'
        : step(edit)?.tool
  return (
    !!tool &&
    selected.every((p) =>
      toolsFor(
        p,
        members.length > 1 || readSettings(canvas).pivot === 'cursor',
      ).includes(tool),
    )
  )
}

export function repeatActions(tools: SolidTools, label: Label): Action[] {
  if (!tools.viewport) return []
  const members = tools.members ?? [tools]
  const edits = previous(members)
  if (!edits?.length) return []
  const edit = edits[0]
  const picks = members.map((m) => m.faces.read())
  const actions: Action[] = []
  function add(repeat: boolean) {
    actions.push({
      id: repeat ? 'operator.repeat' : 'operator.adjust',
      label: label(repeat ? 'repeatLast' : 'adjustLast'),
      chord: repeat ? 'Shift+R' : 'F9',
      run: () => {
        const current = previous(members)
        if (
          !current ||
          current.some(
            (e, i) => e !== edits![i] || members[i].faces.read() !== picks[i],
          )
        )
          return
        tools.open({group: 'repeatEdit', edit, repeat})
      },
    })
  }
  if (members.length > 1 && fields(edit)) add(false)
  if (eligible(members, edit, tools.viewport.canvas)) add(true)
  return actions
}

export function repeatSession(
  members: Member[],
  faces: FaceSelection,
  viewport: Viewport,
  edit: Effect,
  repeat: boolean,
  close: () => void,
  report: (status: ToolStatus) => void,
) {
  const edits = previous(members)
  if (
    !edits ||
    edits[0] !== edit ||
    (repeat ? !eligible(members, edit, viewport.canvas) : !fields(edit))
  )
    return
  if (edit.kind === 'meshEdit') {
    const session = meshEditSession(members, edit.op, undefined, close, report)
    return {
      ...session,
      preview: (_values?: Values) =>
        session.preview(edit.amount === undefined ? {} : {amount: edit.amount}),
    }
  }
  // Recompute shared and individual origins on the current selection. Never
  // copy the old pivot masks or face partitions onto another feature set.
  const transform = repeat && (edit.kind === 'rotate' || edit.kind === 'scale')
  const gestures = transform
    ? beginGroupGesture(
        edit.kind === 'rotate' ? 'R' : 'S',
        members,
        {
          faces,
          active: () => members.find((m) => m.faces.mesh === faces.mesh)!.faces,
        },
        viewport.canvas,
        viewport.camera(),
      )?.members
    : undefined
  if (transform && !gestures) return
  const shared = sharedUiEditing(members[0].controller.object)
  const base = shared?.revision()
  const frames = members.map(({controller, faces}, i) => {
    const {shape, size} = controller.read()
    const revision = controller.revision()
    const stamp = controller.linkStamp()
    const time = controller.object.sheet.sequence.position
    const original = edits[i]
    const pick = faces.read()
    let next = shape
    let basis: Matrix3 | undefined
    if (repeat && pick && original.kind === 'duplicateFaces') {
      next = duplicateFaces(shape, pick, controller.packet()!, original.delta)
    } else if (repeat && pick) {
      const gesture = gestures?.find((g) => g.controller === controller)
      if (
        gesture &&
        (original.kind === 'rotate' || original.kind === 'scale')
      ) {
        const {pivot, refs, anchors, ...operation} = original
        next = appendEffect(shape, {
          ...operation,
          ...gesture.refs,
          ...(gesture.origin ? {pivot: gesture.origin} : {}),
        })
      } else {
        const input = step(original)!
        next = applyMeshStep(
          shape,
          pick,
          meshReferences(faces.mesh, pick, input.tool),
          input,
        )
      }
    } else if (original.kind === 'move' && members.length > 1) {
      faces.mesh.updateWorldMatrix(true, false)
      basis = new Matrix3().setFromMatrix4(faces.mesh.matrixWorld)
    }
    return {
      controller,
      revision,
      original,
      before: {shape, size},
      size,
      next,
      basis,
      current: () =>
        controller.revision() === revision &&
        controller.linkStamp() === stamp &&
        controller.object.sheet.sequence.position === time,
    }
  })
  const current = () =>
    frames.every((f) => f.current()) &&
    (!shared || (shared.revision() === base && shared.accepts('modeling')))
  const rollback = () =>
    frames.forEach((f) => {
      if (f.controller.revision() === f.revision) f.controller.cancel()
    })
  let committed = false
  const session = previewSession<Values>(
    current,
    rollback,
    async (values, exact, active) => {
      // A round trip through two local frames can introduce tiny nonzero
      // components. Opening F9 and accepting the defaults must be a no-op.
      const unchanged =
        !repeat &&
        Object.entries(fields(edit)!).every(
          ([key, value]) => values[key] === value,
        )
      const changes = frames.map(
        ({controller, revision, original, next, size, basis}, index) => {
          let shape = next
          if (!repeat && !unchanged) {
            let replacement: Effect = {...original, ...values}
            if (original.kind === 'move') {
              const delta = new Vector3(values.X, values.Y, values.Z)
              if (index && basis)
                delta
                  .applyMatrix3(frames[0].basis!)
                  .applyMatrix3(basis.clone().invert())
              replacement = {...original, delta: delta.toArray()}
            }
            shape = {
              ...next,
              effects: next.effects?.map((e) =>
                e.id === original.id ? replacement : e,
              ),
            }
          }
          return {controller, revision, solid: {shape, size}}
        },
      )
      let ok: boolean
      if (shared && exact) {
        if (!active() || !current()) return false
        if (unchanged) {
          rollback()
          return true
        }
        const commands = []
        for (const [i, {controller, solid}] of changes.entries()) {
          const cmd = modifierEdit(
            controller.object,
            frames[i].before,
            solid,
            controller.packet(),
          )
          if (!cmd) return false
          commands.push(cmd)
        }
        ok = await submitModeling(shared, commands, base!, changes)
        if (!ok && active()) rollback()
      } else
        ok = await changeTogether(
          changes,
          exact,
          () => active() && current(),
          undefined,
          !!shared,
        )
      if (ok && exact) committed = true
      if (!ok && active() && !current()) rollback()
      return ok
    },
    close,
    report,
    true,
  )
  return {
    ...session,
    current,
    committed: () => committed,
    subscribe() {
      const off = members.map(({controller}) =>
        controller.subscribe(() => {
          if (
            !session.frozen() &&
            (!current() || controller.read().status !== 'ready')
          )
            session.cancel()
        }),
      )
      return () => off.forEach((fn) => fn())
    },
  }
}
