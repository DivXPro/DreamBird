import {useSyncExternalStore} from 'react'
import {useT} from '@dreamerbird/studio/i18n'
import {patchSettings, useViewportSettings} from '../viewportSettings'
import type {SolidTools} from './useSolidTools'
import type {FaceSelection} from './selection'
import type {SolidController} from './commands'
import {addOpening} from './document'
import {
  adjustment,
  gestureActions,
  openingActions,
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
    if (!['surface', 'meshEdit', 'knife'].includes(request.group)) faces.stop()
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
    actions.push(
      ...gestureActions(
        label,
        pinned ?? faces.read(),
        settings.pivot === 'cursor',
        tools.room,
        tools.start,
      ).filter(
        (a) => !tools.multi || (!!a.gesture && 'GRS'.includes(a.gesture)),
      ),
    )
    if (tools.viewport && !tools.multi)
      actions.push(
        ...modelActions(label, controller, faces, tools.viewport, tools.open),
      )
  }
  return {actions, count: pinned?.count ?? 0}
}
