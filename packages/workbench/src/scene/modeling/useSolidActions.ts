import {independent} from './meshSources'
import {isPropSequenced} from '../agent/propAccess'
import {useSyncExternalStore} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {patchSettings, useViewportSettings} from '../viewportSettings'
import type {SolidTools} from './useSolidTools'
import type {FaceSelection} from './selection'
import type {SolidController} from './commands'
import {repeatActions} from './repeat'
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
      void controller
        .change(
          {shape: {...shape, openings: [...cuts, next]}, size},
          true,
          revision,
        )
        .then((ok) => {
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
  const pinned = useSyncExternalStore(faces?.subscribe ?? idle, () =>
    faces?.read()?.pinned ? faces.read() : null,
  )
  useSyncExternalStore(
    controller?.subscribe ?? idle,
    () => controller?.revision(),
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
    actions.push(...repeatActions(tools, label))
    const editing = faces.read()
    const editableTopology = !!controller.read().shape.editable
    const currentShape = controller.read().shape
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
    if (!tools.multi && editableTopology && pinned) {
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
        !editableTopology &&
        tools.members &&
        tools.members.every((m) => hasRoom(m.controller.read().shape))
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
    const picks = tools.members?.map((m) => m.faces.read())
    const participants = picks?.flatMap((p) => (p?.pinned ? [p] : []))
    const editingBase = tools.members
      ? tools.members.some(
          (m) => m.faces.read()?.pinned && m.controller.read().shape.editable,
        )
      : editableTopology
    const singleFaces = (participants ?? [pinned]).every(
      (pick) => pick?.mode === 'face' && pick.count === 1,
    )
    actions.push(
      ...gestureActions(
        label,
        pinned ?? faces.read(),
        settings.pivot === 'cursor',
        tools.room,
        tools.start,
        participants,
      ).filter(
        (action) =>
          !editingBase ||
          (action.gesture === 'E' && singleFaces) ||
          [
            'transform.translate',
            'transform.rotate',
            'transform.resize',
          ].includes(action.id),
      ),
    )
    if (tools.members && picks && participants) {
      const members = tools.members
      const fresh = () =>
        members.every(
          ({controller, faces}, i) =>
            controller.isExact() &&
            !controller.inspecting() &&
            faces.read() === picks[i],
        )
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
