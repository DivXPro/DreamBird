import {beginInteraction, invokeOperator} from '../interaction'
import {ToolApply, ToolCancel} from './ModelToolbar'
import {ModelPanel} from './ModelPanel'
import {Button, Checkbox} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import {confirmOnEnter} from './modalInput'
import React, {useEffect, useLayoutEffect, useState} from 'react'
import type {SolidController} from './commands'
import {booleanDraft} from './sharedModeling'
import {booleanOps, type BooleanOp} from './document'
import {snapshot} from './topology'
import {useToolPreview} from './useToolPreview'
import {Raycaster, Vector2, type Object3D} from 'three'
import {useT} from '@dreamerbird/workbench/i18n'
import type {Viewport} from './DirectEdit'

/** Capture one viewport click without changing the scene selection. */
export function BooleanPick({
  viewport,
  disabled,
  standalone = false,
  onPick,
}: {
  viewport: Viewport
  disabled: boolean
  standalone?: boolean
  onPick: (operand: ReturnType<Viewport['operands']>[number]) => void
}) {
  const t = useT()
  const [active, setActive] = useState(standalone)
  const pick = React.useRef(onPick)
  pick.current = onPick
  useLayoutEffect(() => {
    if (!active || disabled) return
    // Standalone Boolean already owns a ModelPanel. The inspector picker
    // acquires its own short-lived interaction until the next hit.
    const owner = standalone
      ? undefined
      : beginInteraction({
          tool: 'mesh.booleanPick',
          mode: 'mesh',
          region: 'viewport',
          cancel: () => setActive(false),
        })
    if (!standalone && !owner) {
      setActive(false)
      return
    }
    const {canvas} = viewport
    const click = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0) return
      const rect = canvas.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const ray = new Raycaster()
      ray.setFromCamera(
        new Vector2(
          ((event.clientX - rect.left) / rect.width) * 2 - 1,
          -((event.clientY - rect.top) / rect.height) * 2 + 1,
        ),
        viewport.camera(),
      )
      // Only the registered solid mesh is a cutter. Descendants can be
      // transient selection overlays, and Raycaster ignores visibility.
      const operands = viewport.operands().filter(({mesh}) => {
        for (let node: Object3D | null = mesh; node; node = node.parent)
          if (!node.visible) return false
        return true
      })
      const [hit] = ray.intersectObjects(
        operands.map((item) => item.mesh),
        false,
      )
      const operand = hit && operands.find((item) => item.mesh === hit.object)
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!operand) return
      owner?.end()
      if (!standalone) setActive(false)
      pick.current(operand)
    }
    const context = (event: MouseEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (standalone) invokeOperator('mesh.cancel')
      else owner?.cancel()
    }
    canvas.addEventListener('pointerdown', click, true)
    canvas.addEventListener('contextmenu', context, true)
    return () => {
      canvas.removeEventListener('pointerdown', click, true)
      canvas.removeEventListener('contextmenu', context, true)
      owner?.end()
    }
  }, [active, disabled, standalone, viewport])
  if (standalone) return null
  return (
    <Button
      type="button"
      disabled={disabled}
      aria-pressed={active}
      onClick={() => setActive(!active)}
    >
      {t('pg.modeling.pickInViewport')}
    </Button>
  )
}

export function BooleanPreview({
  viewport,
  controller,
  operand,
  operation: initialOperation,
  linked: initialLinked,
  close,
}: {
  viewport: Viewport
  controller: SolidController
  operand: ReturnType<Viewport['operands']>[number]
  operation: BooleanOp
  linked: boolean
  close: () => void
}) {
  const t = useT()
  const [operation, setOperation] = useState(initialOperation)
  const [linked, setLinked] = useState(initialLinked)
  const {initial, preview, commit, cancel, status} = useToolPreview(
    controller,
    close,
  )
  const [triangles] = useState(() => snapshot(viewport.mesh, operand.mesh))
  useLayoutEffect(() => {
    const visible = operand.mesh.visible
    operand.mesh.visible = false
    return () => {
      operand.mesh.visible = visible
    }
  }, [operand])
  useEffect(() => {
    preview(
      triangles
        ? {
            ...initial,
            shape: booleanDraft(
              initial.shape,
              operation,
              triangles,
              operand.id,
              linked,
            ),
          }
        : undefined,
    )
  }, [operation, linked, triangles])
  return (
    <ModelPanel
      tool="boolean"
      onConfirm={commit}
      dock="toolbar"
      aria-label={t('pg.modeling.boolean')}
      className="cs-model-preview"
      onKeyDown={confirmOnEnter(commit)}
      onDismiss={() => {
        cancel()
      }}
    >
      <Select
        className="cs-ui-input"
        value={operation}
        aria-label={t('pg.modeling.boolean')}
        onValueChange={(nextValue) => setOperation(nextValue as BooleanOp)}
      >
        {booleanOps.map((op) => (
          <SelectItem key={op} value={op}>
            {t('pg.modeling.' + op)}
          </SelectItem>
        ))}
      </Select>
      <label>
        <Checkbox
          checked={linked}
          onCheckedChange={(isChecked) => setLinked(isChecked)}
        />
        {t('pg.modeling.live')}
      </label>
      {status === 'invalid' && (
        <div role="alert">{t('pg.modeling.failed')}</div>
      )}
      <ToolApply
        disabled={
          status === 'idle' || status === 'invalid' || status === 'saving'
        }
        onClick={commit}
      />
      <ToolCancel onClick={cancel} />
    </ModelPanel>
  )
}
