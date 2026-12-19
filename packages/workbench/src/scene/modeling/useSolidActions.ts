import {independent} from './meshSources'
import {isPropSequenced} from '../agent/propAccess'
import {useSyncExternalStore} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {patchSettings, useViewportSettings} from '../viewportSettings'
import type {SolidTools} from './useSolidTools'
import type {FaceSelection} from './selection'
import type {SolidController} from './commands'
import {repeatActions} from './repeat'
import {editableMeshActions} from './editableMeshTools'
import {lastMeshBatch} from './meshSession'
import {addOpening, dimensions} from './document'
import {
  adjustment,
  hasRoom,
  gestureActions,
  openingActions,
  meshEditActions,
  selectionActions,
  toolActions,
  type Action,
  type Label,
  type ToolRequest,
} from './operators'
import type {Viewport} from './DirectEdit'
import {changeModeling} from './sharedModeling'
import {sharedUiEditing} from '../collaboration/sharedUiEditing'

const idle = () => () => {}

// Inspector, F3, context menus, and toolbar share the same live binding.
// Recheck the binding when invoked, since a menu can outlive a mesh epoch.
export function modelActions(
  label: Label,
  controller: SolidController,
  faces: FaceSelection,
  viewport: Viewport,
  open: (tool: ToolRequest) => void,
  selectOpening?: (id: string) => void,
): Action[] {
  const {shape, size} = controller.read()
  const revision = controller.revision()
  const pick = faces.read()
  const current = () =>
    controller.revision() === revision &&
    controller.isExact() &&
    !controller.inspecting()
  const show = (request: ToolRequest) => {
    if (!current()) return
    if (
      !(request.group === 'pattern' && request.edit) &&
      !['surface', 'meshEdit', 'knife'].includes(request.group)
    )
      faces.stop()
    open(request)
  }
  const actions = toolActions(
    label,
    shape,
    pick,
    viewport.operands().length > 0,
    show,
  )
  const last = controller.lastEdit()
  const adjust: ToolRequest | undefined =
    last?.kind === 'base'
      ? {group: 'base'}
      : last?.kind === 'opening'
        ? {group: 'opening', id: last.id}
        : last && adjustment(last)
  if (last && adjust)
    actions.unshift({
      id: 'operator.adjust',
      label: label('adjustLast'),
      chord: 'F9',
      run: () => {
        if (controller.lastEdit() === last) show(adjust)
      },
    })
  actions.push(
    ...openingActions(label, shape, pick, (window) => {
      if (!current() || shape.kind !== 'box') return
      const cuts = shape.openings ?? []
      const next = addOpening(
        size,
        cuts,
        window,
        pick?.pinned ? pick.localX : undefined,
        shape.effects,
      )
      void changeModeling(
        controller,
        {shape: {...shape, openings: [...cuts, next]}, size},
        revision,
        sharedUiEditing(controller.object)?.revision(),
      ).then((ok) => {
        if (ok) selectOpening?.(next.id)
      })
    }),
  )
  return actions
}

export function useSolidActions(tools?: SolidTools) {
  const t = useT()
  const label = (key: string) => t('pg.modeling.' + key)
  const faces = tools?.faces
  const controller = tools?.controller
  const sharedReady = useSyncExternalStore(
    tools?.shared?.subscribe ?? idle,
    () => tools?.shared?.ready() ?? false,
  )
  const pinned = useSyncExternalStore(faces?.subscribe ?? idle, () =>
    faces?.read()?.pinned ? faces.read() : null,
  )
  useSyncExternalStore(
    controller?.subscribe ?? idle,
    () => controller?.revision(),
  )
  useSyncExternalStore(
    controller?.subscribe ?? idle,
    () => controller?.lastEdit(),
  )
  useSyncExternalStore(faces?.subscribe ?? idle, () => faces?.read()?.xray)
  const settings = useViewportSettings(tools?.viewport?.canvas ?? null)
  const actions: Action[] = []
  if (
    tools &&
    faces &&
    controller &&
    !tools.gesture &&
    !tools.request &&
    !tools.inspecting
  ) {
    actions.push(...selectionActions(label, faces))
    if (!tools.shared || (sharedReady && tools.shared.accepts('modeling')))
      actions.push(...repeatActions(tools, label))
    const editing = faces.read()
    const editableTopology = !!controller.read().shape.editable
    const currentShape = controller.read().shape
    const meshCommand = (
      initialOp: 'join' | 'separate' | 'loose' | 'duplicate',
      chord?: string,
    ) =>
      actions.push({
        id: 'mesh.' + initialOp,
        label: label('mesh.' + initialOp),
        chord,
        run: () => tools.open({group: 'meshObjects', initialOp}),
      })
    if (
      !tools.multi &&
      editableTopology &&
      pinned &&
      (!tools.shared || (sharedReady && tools.shared.accepts('meshEdit')))
    ) {
      const open = (intent: 'fill' | 'merge' | 'delete') => () =>
        tools.open({group: 'editableTopology', intent})
      if (
        (pinned.mode === 'vertex' && (pinned.count ?? 0) >= 2) ||
        (pinned.mode === 'edge' && (pinned.count ?? 0) >= 3)
      )
        actions.push({
          id: 'mesh.topologyFill',
          label: label(
            pinned.mode === 'vertex' && pinned.count === 2
              ? 'mesh.connect'
              : 'fill',
          ),
          chord: 'F',
          run: open('fill'),
        })
      if (pinned.mode === 'vertex' && (pinned.count ?? 0) >= 2)
        actions.push({
          id: 'mesh.topologyMerge',
          label: label('weld'),
          chord: 'M',
          run: open('merge'),
        })
      actions.push({
        id: 'mesh.topologyDelete',
        label: label(
          pinned.mode === 'vertex'
            ? 'deleteVertices'
            : pinned.mode === 'edge'
              ? 'deleteEdges'
              : 'mesh.onlyFaces',
        ),
        chord: 'X',
        run: open('delete'),
      })
    }
    if (editing) {
      actions.push(
        {
          id: 'select.linkedMouse',
          label: label('linkedMouse'),
          chord: 'L',
          run: tools.pickLinked,
        },
        {
          id: 'select.linked',
          label: label('linkedSelection'),
          chord: 'Ctrl+L',
          run: () => faces.linked(),
        },
      )
      for (const [op, chord] of [
        ['hide', 'H'],
        ['isolate', 'Shift+H'],
        ['unhide', 'Alt+H'],
      ] as const) {
        if (pinned || op === 'unhide')
          actions.push({
            id: 'mesh.' + op,
            label: label('mesh.' + op),
            chord,
            run: () => faces.visibility(op),
          })
      }
      if (
        tools.members &&
        (!tools.shared ||
          (sharedReady &&
            tools.members.every(
              (m) => sharedUiEditing(m.controller.object)?.accepts('modeling'),
            ))) &&
        tools.members.every(
          (m) =>
            !m.controller.read().shape.editable &&
            hasRoom(m.controller.read().shape),
        )
      )
        actions.push({
          id: 'mesh.knife',
          label: label('knife'),
          chord: 'K',
          run: () => tools.open({group: 'knife'}),
        })
    }
    const canvas = tools.viewport?.canvas
    if (canvas && faces.read())
      actions.push({
        id: 'transform.proportional',
        label: label('proportional'),
        chord: 'O',
        active: !!settings.proportional,
        run: () =>
          patchSettings(canvas, {proportional: !settings.proportional}),
      })
    if (tools.shared) {
      if (sharedReady && tools.shared.accepts('modeling')) {
        const last = tools.members && lastMeshBatch(tools.members)?.[0]
        if (last && tools.members) {
          const group = tools.members
          actions.push({
            id: 'operator.adjust',
            chord: 'F9',
            label: label('adjustLast'),
            run: () => {
              if (lastMeshBatch(group)?.[0] === last)
                tools.open({group: 'meshEdit', initialOp: last.op, edit: last})
            },
          })
        }
      }
      if (
        sharedReady &&
        !editing &&
        tools.multi &&
        tools.shared.accepts('joinMeshes')
      )
        meshCommand('join', 'Ctrl+J')
      if (
        sharedReady &&
        editing &&
        !tools.multi &&
        tools.shared.accepts('separateMesh')
      ) {
        meshCommand('separate', 'P')
        meshCommand('loose')
      }
      if (!sharedReady) return {actions, count: pinned?.count ?? 0}
      const members = tools.members ?? [{controller, faces}]
      const participants = members.filter((m) => m.faces.read()?.pinned)
      const picks = participants.map((m) => m.faces.read()!)
      const open = (request: ToolRequest) => tools.open(request)
      const accepts = (operation: string) =>
        participants.every(
          ({controller}) =>
            sharedUiEditing(controller.object)?.accepts(operation),
        )
      const editable = (participants.length ? participants : members).every(
        ({controller}) => controller.read().shape.editable,
      )
      if (
        !tools.multi &&
        pinned &&
        tools.shared.accepts(editableTopology ? 'meshEdit' : 'modeling')
      ) {
        if (pinned.mode === 'face' && !editableTopology)
          meshCommand('duplicate')
        actions.push({
          id: 'mesh.duplicateMove',
          label: label('mesh.duplicateMove'),
          chord: 'Shift+D',
          run: () => tools.start('G', true),
        })
      }
      if (editable && accepts('meshEdit')) {
        actions.push(...editableMeshActions(label, picks, tools.multi, open))
        if (members.every((m) => m.controller.read().shape.editable)) {
          const singleFace = picks.every(
            (pick) => pick.mode === 'face' && pick.count === 1,
          )
          actions.push(
            ...gestureActions(
              label,
              pinned ?? faces.read(),
              settings.pivot === 'cursor',
              true,
              tools.start,
              tools.multi ? picks : undefined,
            ).filter(
              ({gesture}) =>
                ['G', 'R', 'S'].includes(gesture ?? '') ||
                (gesture === 'E' && singleFace),
            ),
          )
        }
      } else if (
        participants.every(
          ({controller}) => !controller.read().shape.editable,
        ) &&
        accepts('modeling')
      ) {
        if (tools.multi && tools.room)
          actions.push(...meshEditActions(label, picks, open))
        if (
          editing &&
          members.every(
            (m) =>
              !m.controller.read().shape.editable &&
              sharedUiEditing(m.controller.object)?.accepts('modeling'),
          )
        ) {
          actions.push(
            ...gestureActions(
              label,
              pinned ?? faces.read(),
              settings.pivot === 'cursor',
              tools.room,
              tools.start,
              tools.multi ? picks : undefined,
            ),
          )
        }
      }
      if (!tools.multi && editableTopology && tools.shared.accepts('meshEdit'))
        actions.push({
          id: 'mesh.editableTopology',
          label: label('mesh.base'),
          run: () => open({group: 'editableTopology'}),
        })
      const conversion = editableTopology
        ? 'restoreTopology'
        : 'convertTopology'
      if (
        !tools.multi &&
        !editing &&
        tools.shared.accepts(conversion) &&
        (!editableTopology || currentShape.editableSource) &&
        independent(currentShape)
      )
        actions.push({
          id: 'mesh.convert',
          label: label(
            editableTopology ? 'mesh.restoreSource' : 'mesh.convert',
          ),
          run: () => open({group: 'convertTopology'}),
        })
      if (
        tools.viewport &&
        !tools.multi &&
        (!editing || !editableTopology) &&
        tools.shared.accepts('modeling')
      ) {
        const allowBoolean = tools.shared.accepts('boolean')
        actions.push(
          ...modelActions(
            label,
            controller,
            faces,
            tools.viewport,
            open,
          ).filter((action) => action.toolGroup !== 'boolean' || allowBoolean),
        )
      }
      if (
        !tools.multi &&
        !editing &&
        currentShape.kind === 'profile' &&
        tools.shared.accepts('modeling')
      )
        actions.push({
          id: 'mesh.editProfile',
          label: label('draw'),
          run: () => open({group: 'base'}),
        })
      return {actions, count: pinned?.count ?? 0}
    }
    if (
      !tools.multi &&
      !editing &&
      (!editableTopology || currentShape.editableSource) &&
      independent(currentShape) &&
      controller.canPaste?.() &&
      !dimensions.some((k) =>
        isPropSequenced(controller.object, 'modelingParams.' + k),
      )
    ) {
      actions.push({
        id: 'mesh.convert',
        label: label(editableTopology ? 'mesh.restoreSource' : 'mesh.convert'),
        run: () => tools.open({group: 'convertTopology'}),
      })
    }
    if (!tools.multi && controller.read().shape.editable)
      actions.push({
        id: 'mesh.editableTopology',
        label: label('mesh.base'),
        run: () => tools.open({group: 'editableTopology'}),
      })
    if (!editing && tools.multi) meshCommand('join', 'Ctrl+J')
    if (editing) {
      if (!tools.multi) {
        meshCommand('separate', 'P')
        meshCommand('loose')
        if (pinned?.mode === 'face' && !editableTopology)
          meshCommand('duplicate')
        if (pinned)
          actions.push({
            id: 'mesh.duplicateMove',
            label: label('mesh.duplicateMove'),
            chord: 'Shift+D',
            run: () => tools.start('G', true),
          })
      }
    }
    const members = tools.members ?? [{controller, faces}]
    const picks = members.map((m) => m.faces.read())
    const participants = picks.flatMap((p) => (p?.pinned ? [p] : []))
    const selected = members.filter((_, i) => picks[i]?.pinned)
    const fresh = () =>
      members.every(
        ({controller, faces}, i) =>
          controller.isExact() &&
          !controller.inspecting() &&
          faces.read() === picks[i],
      )
    const editingBase = tools.multi
      ? selected.some((m) => m.controller.read().shape.editable)
      : editableTopology
    const allEditable =
      editingBase &&
      selected.every(
        (m) =>
          m.controller.read().shape.editable && m.controller.packet()?.editable,
      )
    if (allEditable) {
      actions.push(
        ...editableMeshActions(label, participants, tools.multi, (request) => {
          if (fresh()) tools.open(request)
        }),
      )
    }
    const singleFaces = participants.every(
      (pick) => pick.mode === 'face' && pick.count === 1,
    )
    actions.push(
      ...gestureActions(
        label,
        pinned ?? faces.read(),
        settings.pivot === 'cursor',
        tools.room || allEditable,
        tools.start,
        tools.multi ? participants : undefined,
      )
        .filter(
          (action) =>
            (!editingBase &&
              (action.gesture !== 'K' ||
                members.every((m) => !m.controller.read().shape.editable))) ||
            (action.gesture === 'E' && allEditable && singleFaces) ||
            [
              'transform.translate',
              'transform.rotate',
              'transform.resize',
            ].includes(action.id),
        )
        .map((action) =>
          action.gesture === 'E' && allEditable
            ? {...action, label: label('extrude')}
            : action,
        ),
    )
    if (tools.members) {
      if (tools.room && !editingBase) {
        actions.push(
          ...meshEditActions(label, participants, (request) => {
            if (fresh()) tools.open(request)
          }),
        )
      }
      const last = lastMeshBatch(members)?.[0]
      if (last)
        actions.push({
          id: 'operator.adjust',
          chord: 'F9',
          label: label('adjustLast'),
          run: () => {
            if (lastMeshBatch(members)?.[0] === last)
              tools.open({group: 'meshEdit', initialOp: last.op, edit: last})
          },
        })
    }
    if (tools.viewport && !tools.multi && !editableTopology)
      actions.push(
        ...modelActions(label, controller, faces, tools.viewport, tools.open),
      )
  }
  return {actions, count: pinned?.count ?? 0}
}
