import {activePanel, registerShortcuts} from '../interaction'
import {
  ArrowsOutCardinal,
  ArrowClockwise,
  ArrowsOut,
  CornersOut,
  BoundingBox,
  Scissors,
  ArrowsOutLineVertical,
  CubeFocus,
} from '@phosphor-icons/react'
import {ModelToolbar, ToolHint, ToolIcon, ToolOptions} from './ModelToolbar'
import {ModelPanel} from './ModelPanel'
import {Button, Checkbox, Input, Slider} from '../ui/controls'
import {editTopology, type Influence} from './editable'
import {transformWires} from './duplicate'
import {patchSettings, setTransformStatus} from '../viewportSettings'
import {editNumber} from '../viewportKeymap'
import React, {useLayoutEffect, useRef, useState} from 'react'
import {Vector2, Vector3} from 'three'
import {operator} from './operators'
import {previewSession, type ToolStatus} from './useToolPreview'
import {changeTogether, topologyOptions} from './commands'
import {
  sharedUiEditing,
  type SharedUiEdit,
} from '../collaboration/sharedUiEditing'
import {modifierEdit, topologyEdit, submitModeling} from './sharedModeling'
import {groupEdits, type GestureEdit, type MeshGesture} from './multiEdit'
import {resolveEditableGesture} from './editableGesture'
import {useT} from '@dreamerbird/workbench/i18n'
import {
  axes,
  solveGesture,
  gestureBasis,
  constrainGesture,
  unit,
  type GestureInput,
} from './gesture'

const gestureIcons: Partial<Record<MeshGesture['tool'], typeof CubeFocus>> = {
  G: ArrowsOutCardinal,
  R: ArrowClockwise,
  S: ArrowsOut,
  B: CornersOut,
  I: BoundingBox,
  K: Scissors,
  E: ArrowsOutLineVertical,
}

// The input and projection stay relative to the start of the gesture.
// Preview packets can change the object offset or replace the entire mesh.
export function GestureDialog({
  gesture: g,
  close,
}: {
  gesture: MeshGesture
  close: (slide?: 'edgeSlide' | 'vertexSlide') => void
}) {
  const t = useT()
  const {controller, tool, pivot, rect} = g
  const typeValue = useRef<(digits: string) => void>(() => {})
  const setInfluence = useRef<(patch: Influence) => void>(() => {})
  const [popup, setPopup] = useState<HTMLDivElement | null>(null)
  const proportional = g.transform && !g.duplicate && g.settings.proportional
  const allEditable = (g.members ?? [g]).every((m) => m.editable)
  const [separateOrigins] = useState(
    () =>
      proportional &&
      (tool === 'R' || tool === 'S') &&
      g.settings.pivot === 'individual' &&
      (g.members ?? [g]).some((m) => (m.editable?.islands().length ?? 0) > 1),
  )
  const normalExtrusion =
    tool === 'E' && (g.members ?? [g]).some((m) => m.editable)
  const [input, set] = useState<GestureInput>({
    axis: g.axis,
    digits: '',
    cursor: g.start,
    snap: g.transform && g.settings.snap,
    fine: false,
    segments: 4,
    // A mixed group shares the legacy smooth, spatial falloff.
    influence: allEditable ? g.settings.influence : {},
    radius: proportional ? g.settings.radius ?? 1 : undefined,
  })
  const [status, report] = useState<ToolStatus>('idle')
  const inputRef = useRef(input)
  const sessionRef = useRef<{commit(): void; cancel(): void} | null>(null)
  const closeRef = useRef(close)
  closeRef.current = close
  const constrained = 'GRSK'.includes(tool)
  const slideOp = input.slide
    ? g.pick.mode === 'edge'
      ? 'edgeSlide'
      : 'vertexSlide'
    : undefined
  const label = t(
    'pg.modeling.' +
      (slideOp ??
        (g.duplicate
          ? 'mesh.duplicateMove'
          : normalExtrusion
            ? 'extrude'
            : operator(tool).label)),
  )
  const companion =
    proportional && !input.slide
      ? 'proportional'
      : tool === 'B'
        ? 'segments'
        : tool === 'E' && !normalExtrusion
          ? 'inset'
          : tool === 'I'
            ? 'raise'
            : undefined
  const [result, setResult] = useState(() => solveGesture(g, input))
  const bevelRadius = result.step?.tool === 'B' ? result.step.radius : 0
  const local = input.local ?? g.settings.orientation === 'local'
  const inverse = gestureBasis(g, input).clone().invert()
  const fixed = 'TJF'.includes(tool)
  useLayoutEffect(() => {
    setTransformStatus(g.canvas, {
      mode: 'gesture',
      fixed,
      snap: input.snap,
      fine: input.fine,
    })
  }, [g.canvas, fixed, input.snap, input.fine])
  useLayoutEffect(() => () => setTransformStatus(g.canvas, null), [g.canvas])
  const axis = input.axis
  const radius =
    input.radius &&
    g.proj
      .project(
        g.center
          .clone()
          .add(
            new Vector3(input.radius, 0, 0).applyMatrix3(
              g.view.clone().invert(),
            ),
          ),
      )
      .distanceTo(pivot)
  const guides = axes
    .filter((a) => (input.plane ? a !== input.plane : a === axis))
    .map((a) => ({
      axis: a,
      guide: g.proj
        .axisDrag(g.center, unit(a).applyMatrix3(inverse))
        .tangent.normalize()
        .multiplyScalar(rect.width + rect.height),
    }))
  useLayoutEffect(() => {
    const el = popup
    if (!el || activePanel() !== el) return
    const view = el.ownerDocument.defaultView!
    const members = g.members ?? [g]
    const shared = sharedUiEditing(controller.object)
    const base = shared?.revision()
    let slide: 'edgeSlide' | 'vertexSlide' | undefined
    const current = () =>
      members.every(
        (m) =>
          m.controller.revision() === m.revision &&
          m.controller.linkStamp() === m.stamp &&
          m.controller.object.sheet.sequence.position === m.time &&
          (!shared ||
            sharedUiEditing(m.controller.object)?.accepts(
              m.editable ? 'meshEdit' : 'modeling',
            )),
      )
    let committed = false
    let resultStep: ReturnType<typeof solveGesture>['step']
    const finish = () => {
      g.faces.stop()
      if (members.every((m) => m.controller.isExact())) {
        if (current()) g.restore()
        else if (committed)
          g.resume?.(
            g.duplicate && resultStep?.tool === 'G'
              ? resultStep.delta
              : undefined,
          )
      }
      closeRef.current(slide)
    }
    const progress = (next: ToolStatus) => {
      if (next === 'ready') g.faces.showPreviewEdges()
      if (next === 'saving') g.faces.stop()
      report(next)
    }
    let pending: AbortController | undefined
    const session = previewSession<ReturnType<typeof solveGesture>>(
      current,
      () => {
        pending?.abort()
        for (const m of members)
          if (m.controller.revision() === m.revision) m.controller.cancel()
      },
      async ({solid, step, motion, influence}, exact, active) => {
        const edits: GestureEdit[] = g.members
          ? groupEdits(g, solid, step, motion)
          : [{controller, solid, revision: g.revision, motion}]
        const commands: SharedUiEdit[] = []
        if (edits.some((e) => e.motion)) {
          pending?.abort()
          const request = (pending = new AbortController())
          try {
            await Promise.all(
              edits.map(async (edit, i) => {
                if (!edit.motion) return
                edit.solid = await resolveEditableGesture(
                  members[i],
                  edit.motion,
                  {
                    ...topologyOptions(edit.controller.object),
                    signal: request.signal,
                    influence,
                  },
                  (source, commandsForMesh, generation, options) => {
                    if (shared && exact)
                      commands[i] = topologyEdit(
                        edit.controller.object,
                        commandsForMesh,
                        generation ?? source.generation,
                      )
                    return editTopology(
                      source,
                      commandsForMesh,
                      generation,
                      options,
                    )
                  },
                )
              }),
            )
          } catch {
            request.abort()
            if (active())
              for (const m of members)
                if (m.controller.revision() === m.revision)
                  m.controller.cancel()
            return false
          }
          if (!active() || !current()) return false
        }
        if (g.transform && !g.duplicate) {
          for (const edit of edits) {
            const member = members.find((m) => m.controller === edit.controller)
            if (!member?.wirePick) continue
            const shape = transformWires(member, edit.solid.shape)
            if (!shape) {
              edits.length = 0
              break
            }
            edit.solid = {...edit.solid, shape}
          }
        }
        if (!edits.length)
          for (const m of members)
            if (m.controller.revision() === m.revision) m.controller.cancel()
        if (shared && exact) {
          for (const [index, edit] of edits.entries()) {
            if (commands[index]) continue
            const before = members.find((m) => m.controller === edit.controller)
            if (!before || before.editable) return false
            const command = modifierEdit(
              edit.controller.object,
              {shape: before.shape, size: before.size},
              edit.solid,
              edit.controller.packet(),
            )
            if (!command) return false
            commands[index] = command
          }
        }
        const ok =
          shared && exact
            ? commands.length > 0 &&
              commands.length === edits.length &&
              current() &&
              active() &&
              (await submitModeling(shared, commands, base!, edits))
            : await changeTogether(
                edits,
                exact,
                () => active() && current(),
                undefined,
                !!shared,
              )
        if (!ok && shared && exact && active())
          for (const m of members)
            if (m.controller.revision() === m.revision) m.controller.cancel()
        committed = ok && exact
        if (committed) resultStep = step
        return ok
      },
      finish,
      progress,
      true,
    )
    sessionRef.current = session
    const {cancel, commit: accept} = session
    function update(next: GestureInput) {
      if (session.frozen()) return
      if (!current()) return cancel()
      inputRef.current = next
      set(next)
      const solved = solveGesture(g, next)
      setResult(solved)
      const {solid} = solved
      const invalid =
        (next.digits && !Number.isFinite(Number(next.digits))) ||
        ((tool === 'P' || (g.duplicate && !g.editable)) &&
          solid.shape === g.shape)
      session.preview(invalid ? undefined : solved)
    }
    typeValue.current = (digits) => update({...inputRef.current, digits})
    setInfluence.current = (patch) => {
      const prev = inputRef.current
      const influence = {...prev.influence, ...patch}
      patchSettings(g.canvas, {influence})
      update({...prev, influence})
    }
    function adjust(step: number) {
      const prev = inputRef.current
      if (prev.radius !== undefined) {
        const radius = Math.min(
          10000,
          Math.max(0.001, Number((prev.radius * 1.2 ** step).toPrecision(5))),
        )
        patchSettings(g.canvas, {radius})
        update({...prev, radius})
      }
      if (tool === 'B')
        update({
          ...prev,
          segments: Math.min(16, Math.max(1, (prev.segments ?? 4) + step)),
        })
      if ((tool === 'E' && !normalExtrusion) || tool === 'I')
        update({
          ...prev,
          companion: Math.max(
            0,
            Number(
              (
                (prev.companion ?? 0) +
                step * (prev.fine ? 0.001 : 0.01)
              ).toFixed(4),
            ),
          ),
        })
    }
    const wheel = (e: WheelEvent) => {
      if (
        (inputRef.current.radius === undefined &&
          (!'BEI'.includes(tool) || normalExtrusion)) ||
        !e.deltaY
      )
        return
      e.preventDefault()
      adjust(-Math.sign(e.deltaY))
    }
    const snapping = (ctrl: boolean) =>
      (g.transform && g.settings.snap) !== ctrl
    function constrain(a: (typeof axes)[number], shift: boolean) {
      update(constrainGesture(g, inputRef.current, a, shift))
    }
    const key = (e: KeyboardEvent) => {
      if (
        activePanel() !== el ||
        (!e.composedPath().includes(el) &&
          e.target !== document.body &&
          e.target !== window) ||
        e.isComposing ||
        e.metaKey ||
        e.altKey ||
        (e.ctrlKey &&
          e.key !== 'Escape' &&
          e.key !== 'Enter' &&
          e.key !== 'Control' &&
          e.key !== 'Shift' &&
          !axes.some((a) => a === e.key.toUpperCase()))
      )
        return
      const prev = inputRef.current
      const name = e.key.toUpperCase()
      const constraint = axes.find((k) => k === name)
      if (
        (e.key === 'Escape' &&
          el.querySelector('.cs-context-options[data-open]')) ||
        ((e.key === ' ' || e.key === 'Enter') &&
          e.target instanceof Element &&
          e.target.closest('.cs-context-options,[data-tool-settings]')) ||
        e.key === 'Tab' ||
        (e.target instanceof HTMLInputElement &&
          !['Escape', 'Enter'].includes(e.key))
      )
        return
      if (
        e.key === 'Enter' &&
        e.target instanceof HTMLButtonElement &&
        e.target.matches(':focus-visible') &&
        !prev.digits
      )
        return
      e.stopImmediatePropagation()
      e.preventDefault()
      if (e.key === 'Escape') cancel()
      else if (e.key === 'Enter') accept()
      else if (
        name === 'G' &&
        tool === 'G' &&
        !g.duplicate &&
        !prev.slide &&
        !g.wirePick &&
        !e.repeat &&
        !session.frozen() &&
        g.pick.mode !== 'face'
      ) {
        if (allEditable) {
          update({
            slide: prev.cursor,
            cursor: prev.cursor,
            digits: '',
            fine: prev.fine,
            snap: prev.snap,
          })
        } else if (members.every((m) => !m.editable)) {
          slide = g.pick.mode === 'edge' ? 'edgeSlide' : 'vertexSlide'
          cancel()
        }
      } else if (fixed) return
      else if (name === 'ARROWUP' || name === 'ARROWDOWN')
        adjust(name === 'ARROWUP' ? 1 : -1)
      else if (constraint && constrained && !prev.slide) {
        if (!e.repeat) constrain(constraint, e.shiftKey)
      } else if (e.key === 'Control' || e.key === 'Shift')
        update({...prev, snap: snapping(e.ctrlKey), fine: e.shiftKey})
      else {
        const digits = editNumber(prev.digits, e.key)
        if (digits !== undefined) update({...prev, digits})
      }
    }
    const release = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Shift')
        update({
          ...inputRef.current,
          snap: snapping(e.ctrlKey),
          fine: e.shiftKey,
        })
    }
    const move = (e: PointerEvent) => {
      if (
        e.target !== el &&
        !(
          e.target instanceof SVGElement &&
          e.target.closest('svg')?.parentElement === el
        )
      )
        return
      const prev = inputRef.current
      if (prev.digits || fixed) return
      update({
        ...prev,
        cursor: new Vector2(e.clientX - rect.left, e.clientY - rect.top),
        snap: snapping(e.ctrlKey),
        fine: e.shiftKey,
      })
    }
    const choose = (e: MouseEvent) => {
      const action = (e.target as Element).closest('button')?.dataset.action
      if (action === 'more' || action === 'less')
        adjust(action === 'more' ? 1 : -1)
      else if (
        e.target === el ||
        (e.target instanceof SVGElement &&
          e.target.closest('svg')?.parentElement === el)
      )
        accept()
      else {
        const axis = axes.find((a) => a === action)
        if (axis) constrain(axis, e.shiftKey)
      }
    }
    const context = (e: MouseEvent) => {
      e.preventDefault()
      // macOS dispatches contextmenu instead of click for a snapped primary click.
      if (e.ctrlKey && e.button === 0) choose(e)
      else cancel()
    }
    const blur = (e: Event) => {
      if (e.target === view) cancel()
    }
    const unsubscribers = members.map((m) =>
      m.controller.subscribe(() => {
        if (
          !session.frozen() &&
          (!current() || m.controller.read().status !== 'ready')
        )
          cancel()
      }),
    )
    el.focus()
    const offKey = registerShortcuts('capture', key)
    view.addEventListener('keyup', release, true)
    view.addEventListener('blur', blur)
    view.addEventListener('resize', cancel)
    el.addEventListener('wheel', wheel, {passive: false})
    el.addEventListener('pointermove', move)
    el.addEventListener('click', choose)
    el.addEventListener('contextmenu', context)
    if (fixed || tool === 'K' || tool === 'L' || (g.duplicate && g.editable))
      update(inputRef.current)
    return () => {
      unsubscribers.forEach((off) => off())
      session.dispose()
      sessionRef.current = null
      offKey()
      view.removeEventListener('keyup', release, true)
      view.removeEventListener('blur', blur)
      view.removeEventListener('resize', cancel)
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('click', choose)
      el.removeEventListener('contextmenu', context)
    }
  }, [
    popup,
    g,
    controller,
    rect,
    tool,
    constrained,
    normalExtrusion,
    allEditable,
    fixed,
  ])
  return (
    <ModelPanel
      tool={g.duplicate ? 'duplicateMove' : operator(tool).id.split('.')[1]}
      onDismiss={() => {
        if (sessionRef.current) sessionRef.current.cancel()
        else closeRef.current()
      }}
      onConfirm={() => sessionRef.current?.commit()}
      dock="viewport"
      className="cs-sketch cs-gesture"
      data-viewport
      data-gesture={tool}
      data-mesh-edit={slideOp}
      data-duplicate={g.duplicate || undefined}
      data-mesh-targets={g.members?.length}
      data-status={status}
      aria-label={label}
      ref={setPopup}
      style={{
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      }}
    >
      <svg aria-hidden="true">
        {guides.map(({guide, axis}) => (
          <line
            key={axis}
            x1={pivot.x - guide.x}
            x2={pivot.x + guide.x}
            y1={pivot.y - guide.y}
            y2={pivot.y + guide.y}
            stroke={{X: '#ff7979', Y: '#52de99', Z: '#6aa7ff'}[axis]}
            strokeWidth={1.5}
          />
        ))}
        <line
          x1={pivot.x}
          y1={pivot.y}
          x2={input.cursor.x}
          y2={input.cursor.y}
          stroke="#fff"
          strokeDasharray="5 4"
        />
        {radius !== undefined && Number.isFinite(radius) && (
          <circle
            cx={pivot.x}
            cy={pivot.y}
            r={radius}
            stroke="#d8e8ff"
            fill="none"
            strokeDasharray="4 3"
          />
        )}
        <circle cx={pivot.x} cy={pivot.y} r={4} stroke="white" fill="#1b2629" />
        {result.target && (
          <circle
            cx={result.target.x}
            cy={result.target.y}
            r={8}
            stroke="#80ffe2"
            strokeWidth={2}
            fill="none"
          />
        )}
      </svg>
      {result.value && (status === 'ready' || status === 'pending') && (
        <div
          aria-hidden
          className="cs-gesture-measure"
          style={{
            left: input.cursor.x,
            top: Math.max(12, Math.min(rect.height - 12, input.cursor.y)),
          }}
          data-flip={input.cursor.x > rect.width / 2 || undefined}
        >
          {tool === 'G' && !input.slide
            ? result.statusValue + ' m'
            : result.statusValue}
        </div>
      )}
      <ModelToolbar label={label}>
        <ToolIcon label={label} icon={gestureIcons[tool] ?? CubeFocus} />
        {'EI'.includes(tool) && (
          <span className="cs-gesture-label">
            {t(tool === 'E' ? 'pg.modeling.extrude' : 'pg.modeling.inset')}
          </span>
        )}
        {slideOp && <span className="cs-gesture-label">{label}</span>}
        {constrained &&
          !input.slide &&
          axes.map((a) => (
            <Button
              key={a}
              data-action={a}
              aria-pressed={input.plane ? input.plane !== a : axis === a}
            >
              {a}
            </Button>
          ))}
        {input.plane && (
          <span data-plane={input.plane}>Shift+{input.plane}</span>
        )}
        {g.transform && (axis || input.plane) && (
          <span data-orientation={local ? 'local' : 'global'}>
            {t(local ? 'pg.viewport.local' : 'pg.viewport.global')}
          </span>
        )}
        {tool === 'B' ? (
          <>
            <Slider
              aria-label={label}
              min={0}
              max={Math.max(1, bevelRadius)}
              step={0.001}
              value={bevelRadius}
              onValueChange={(v) => typeValue.current(String(v))}
            />
            <Input
              type="number"
              step={0.01}
              min={0}
              aria-label={t('pg.modeling.radius')}
              value={input.digits || bevelRadius}
              onChange={(e) => typeValue.current(e.currentTarget.value)}
            />{' '}
            m
          </>
        ) : (
          <output>{result.value}</output>
        )}
        {companion && (
          <>
            <span className="cs-companion-label">
              {t('pg.modeling.' + companion)}
            </span>
            <Button data-action="less" aria-label="− ↓">
              −
            </Button>
            <output aria-label={t('pg.modeling.' + companion)}>
              {tool === 'B'
                ? input.segments
                : (input.radius ?? input.companion ?? 0) + ' m'}
            </output>
            <Button data-action="more" aria-label="+ ↑">
              +
            </Button>
          </>
        )}
        {input.radius !== undefined && allEditable && (
          <ToolOptions>
            <label>
              <Checkbox
                checked={!!input.influence?.connected}
                onCheckedChange={(connected) =>
                  setInfluence.current({connected})
                }
              />
              {t('pg.modeling.connectedOnly')}
            </label>
            <div role="group" aria-label={t('pg.modeling.falloff')}>
              {(['smooth', 'linear', 'constant'] as const).map((falloff) => (
                <Button
                  key={falloff}
                  data-falloff={falloff}
                  aria-pressed={
                    (input.influence?.falloff ?? 'smooth') === falloff
                  }
                  onClick={() => setInfluence.current({falloff})}
                >
                  {t('pg.modeling.falloff.' + falloff)}
                </Button>
              ))}
            </div>
          </ToolOptions>
        )}
        {input.snap && (
          <span>
            {t(
              g.transform
                ? 'pg.viewport.' +
                    (tool === 'G' && !input.slide
                      ? g.settings.snapTarget
                      : 'increment')
                : 'pg.modeling.snapGrid',
            )}
          </span>
        )}
        <ToolHint>
          {g.duplicate && <span>{t('pg.modeling.mesh.duplicateHelp')}</span>}
          {status === 'invalid' && (
            <div role="alert">
              {t(
                separateOrigins
                  ? 'pg.modeling.sharedPivotRequired'
                  : 'pg.modeling.rejected',
              )}
            </div>
          )}
          {status === 'pending' &&
            (input.digits || tool === 'K' || tool === 'L') && (
              <span>{t('pg.modeling.evaluating')}</span>
            )}
        </ToolHint>
      </ModelToolbar>
    </ModelPanel>
  )
}
