import React from 'react'
import {Vector2, type Vector3} from 'three'
import type {localProjection} from './ground'
import type {patternGuides} from './patternHandles'

export function PatternOverlay({
  projection,
  model,
  index,
  begin,
  rect,
  mirror,
  topInset,
  parameter,
}: {
  projection: ReturnType<typeof localProjection>
  model: ReturnType<typeof patternGuides>
  index: number
  begin: (e: React.PointerEvent<SVGElement>, i: number) => void
  rect: DOMRect
  mirror: boolean
  topInset: number
  parameter: string
}) {
  const {handles, guides} = model
  const chosen = handles[index]
  if (!chosen) return null
  const {project, axisDrag} = projection
  const point = project(chosen.point)
  // Keep a selected control reachable even when it projects under the
  // toolbar or outside the viewport. Connect the proxy to the true point.
  const pin = point
    .clone()
    .clamp(
      new Vector2(24, topInset),
      new Vector2(rect.width - 24, rect.height - 24),
    )
  const arrow = axisDrag(chosen.point, chosen.direction)
    .tangent.clone()
    .setLength(40)
  const start = pin.clone().sub(arrow)
  const end = pin.clone().add(arrow)
  const points = (line: Vector3[]) =>
    line.map((p) => project(p).toArray().join(',')).join(' ')
  return (
    <>
      <g
        pointerEvents="none"
        strokeDasharray="5 4"
        strokeWidth={1.5}
        fillOpacity={mirror ? 0.12 : 0}
      >
        {guides.map((line, i) => (
          <polyline
            key={i}
            fill={mirror && i === 0 ? undefined : 'none'}
            points={points(line)}
          />
        ))}
        <line x1={point.x} y1={point.y} x2={pin.x} y2={pin.y} />
      </g>
      {handles.map((h, i) => {
        if (i === index) return null
        const p = project(h.point)
        return (
          <circle
            key={i}
            data-control={i}
            cx={p.x}
            cy={p.y}
            r={7}
            fill="#273539"
            cursor="grab"
            onPointerDown={(e) => begin(e, i)}
          />
        )
      })}
      <g cursor="grab" onPointerDown={(e) => begin(e, index)}>
        <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} strokeWidth={3} />
        <path
          d="M 0 0 L -10 -5 L -10 5 Z"
          transform={`translate(${end.x},${end.y}) rotate(${
            (arrow.angle() * 180) / Math.PI
          })`}
        />
        <circle
          data-tool="modifier"
          data-parameter={parameter}
          data-control={index}
          cx={pin.x}
          cy={pin.y}
          r={12}
          fill="#223332"
        />
        <circle cx={pin.x} cy={pin.y} r={4} pointerEvents="none" />
      </g>
    </>
  )
}
