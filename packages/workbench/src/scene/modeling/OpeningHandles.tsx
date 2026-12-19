import {inspectorChange} from './inspectorChange'
import {beginInteraction} from '../interaction'
import React, {useEffect, useRef} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {moveOpening, type Handle} from './operations'
import type {SolidController} from './commands'
import {fits, type Dimensions, type Opening} from './document'

// Front elevation in local metres. The numeric fields remain available for
// keyboard input, small openings and walls with extreme aspect ratios.
export function OpeningHandles({
  controller,
  size,
  cut,
  cuts,
  readOnly,
}: {
  controller: SolidController
  size: Dimensions
  cut: Opening
  cuts: Opening[]
  readOnly: boolean
}) {
  const t = useT()
  const drag = useRef<{
    id: number
    revision: string
    end: () => void
    update: (e: React.PointerEvent, exact: boolean) => void
  } | null>(null)
  const scale = Math.min(260 / size.width, 108 / size.height)
  const cx = 140 + cut.centerX * scale
  const w = cut.width * scale
  const h = cut.height * scale
  const y = 62 + (size.height / 2 - cut.bottom - cut.height) * scale
  function cancel() {
    if (!drag.current) return
    drag.current.end()
    drag.current = null
    controller.cancel()
  }
  useEffect(() => {
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('blur', cancel)
      cancel()
    }
  }, [controller])
  function start(e: React.PointerEvent<SVGElement>, kind: Handle) {
    if (readOnly || drag.current || !e.isPrimary || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const svg = e.currentTarget.ownerSVGElement!
    const inverse = svg.getScreenCTM()!.inverse()
    const origin = new DOMPoint(e.clientX, e.clientY).matrixTransform(inverse)
    const revision = controller.revision()
    const edit = inspectorChange(controller)
    const owner = beginInteraction({
      mode: 'mesh',
      tool: 'mesh.opening',
      region: 'inspector',
      cancel,
    })
    if (!owner) return
    svg.setPointerCapture(e.pointerId)
    let latest = cuts
    drag.current = {
      id: e.pointerId,
      end: owner.end,
      revision,
      update(event, exact) {
        const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(
          inverse,
        )
        const snap = (delta: number) =>
          Math.round((delta / scale) * (event.shiftKey ? 100 : 10)) /
          (event.shiftKey ? 100 : 10)
        const dx = snap(p.x - origin.x),
          dy = snap(origin.y - p.y)
        const next = moveOpening(cut, kind, dx, dy)
        const updated = cuts.map((c) => (c.id === next.id ? next : c))
        if (fits(size, updated)) latest = updated
        void edit.apply(
          {
            shape: {...controller.read().shape, kind: 'box', openings: latest},
            size,
          },
          exact,
        )
      },
    }
  }
  function move(e: React.PointerEvent, exact: boolean) {
    const current = drag.current
    if (!current || current.id !== e.pointerId) return
    if (readOnly || controller.revision() !== current.revision) return cancel()
    if (exact) {
      drag.current = null
      current.end()
    }
    current.update(e, exact)
  }
  return (
    <svg
      onPointerMove={(e) => move(e, false)}
      onPointerUp={(e) => move(e, true)}
      onLostPointerCapture={cancel}
      onPointerCancel={cancel}
      viewBox="0 0 280 124"
      role="img"
      aria-label={t('pg.modeling.opening')}
      style={{
        width: '100%',
        height: 124,
        display: 'block',
        touchAction: 'none',
        userSelect: 'none',
      }}
    >
      <rect
        x={140 - (size.width * scale) / 2}
        y={62 - (size.height * scale) / 2}
        width={size.width * scale}
        height={size.height * scale}
        fill="currentColor"
        fillOpacity={0.13}
        stroke="currentColor"
        strokeOpacity={0.38}
      />
      {cuts
        .filter((c) => c.enabled && c.id !== cut.id)
        .map((c) => (
          <rect
            key={c.id}
            x={140 + (c.centerX - c.width / 2) * scale}
            y={62 + (size.height / 2 - c.bottom - c.height) * scale}
            width={c.width * scale}
            height={c.height * scale}
            stroke="currentColor"
            strokeOpacity={0.6}
            fill="currentColor"
            fillOpacity={0.06}
          />
        ))}
      <g
        fill="var(--theatre-accent,#85dfc2)"
        pointerEvents={readOnly ? 'none' : 'auto'}
      >
        <rect
          data-handle="move"
          x={cx - w / 2}
          y={y}
          width={w}
          height={h}
          fillOpacity={0.22}
          stroke="currentColor"
          cursor="move"
          onPointerDown={(e) => start(e, 'move')}
        >
          <title>
            {t('pg.modeling.centerX')} · {t('pg.modeling.bottom')}
          </title>
        </rect>
        <circle
          data-handle="width"
          cx={cx + w / 2}
          cy={y + h / 2}
          r={5}
          cursor="ew-resize"
          onPointerDown={(e) => start(e, 'width')}
        >
          <title>{t('pg.modeling.cutWidth')}</title>
        </circle>
        <circle
          data-handle="height"
          cx={cx}
          cy={y}
          r={5}
          cursor="ns-resize"
          onPointerDown={(e) => start(e, 'height')}
        >
          <title>{t('pg.modeling.cutHeight')}</title>
        </circle>
      </g>
    </svg>
  )
}
