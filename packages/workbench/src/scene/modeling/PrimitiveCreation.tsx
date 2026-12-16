import {ToolOptions, ToolHint} from './ModelToolbar'
import {CursorClick} from '@phosphor-icons/react'
import {confirmOnEnter} from './modalInput'
import {ModelCount} from './ModelCount'
import {CreationCanvas, ModelPanel} from './ModelPanel'
import {Input} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {primitiveLabels, primitiveNames} from './primitiveLabels'
import {
  Euler,
  Matrix4,
  Vector2,
  Vector3,
  type PerspectiveCamera,
  type Object3D,
} from 'three'
import {
  groundProjection,
  pickPlane,
  workplane,
  type GroundPoint,
  type PlacementOrigin,
} from './ground'
import {
  primitiveKinds,
  defaultSegments,
  segmentRange,
  primitiveAdjustment,
  primitiveSolid,
  type PrimitiveKind,
} from './primitiveModel'
import type {Solid} from './document'
import type {Packet} from './kernel'
import type {ModelingRuntime} from './runtime'

export function PrimitiveCreation({
  initialKind = 'cyl',
  camera,
  canvas,
  runtime,
  surfaces,
  submit,
  close,
}: {
  initialKind?: PrimitiveKind
  camera: PerspectiveCamera | null
  canvas: HTMLCanvasElement | null
  runtime: ModelingRuntime
  surfaces: () => ReadonlySet<Object3D>
  submit: (
    solid: Solid,
    origin?: PlacementOrigin,
    active?: () => boolean,
  ) => Promise<boolean>
  close: () => void
}) {
  const t = primitiveLabels()
  const translate = useT()
  const [text, setText] = useState('TEXT')
  const [kind, setKind] = useState<PrimitiveKind>(initialKind)
  const [plane, setPlane] = useState('XZ')
  const [normal, setNormal] = useState([0, 1, 0])
  const [offset, setOffset] = useState(0)
  const [picked, setPicked] = useState<Matrix4>()
  const [center, setCenter] = useState<GroundPoint>()
  const [size, setSize] = useState(1)
  const [height, setHeight] = useState(1)
  const [segments, setSegments] = useState(defaultSegments(initialKind))
  const [stage, setStage] = useState(0)
  const flatSize = kind === 'sphere' || kind === 'icosphere' || kind === 'torus'
  const {minSegments, maxSegments} = segmentRange(kind)
  const [heightY, setHeightY] = useState(0)
  const [packet, setPacket] = useState<Packet>()
  const [packetSolid, setPacketSolid] = useState<Solid>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [bounds, setBounds] = useState<DOMRect>()
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const target = useRef({})
  const pending = useRef<Promise<Packet | undefined> | null>(null)
  const committing = useRef(false)
  const dragStart = useRef<{x: number; y: number} | null>(null)
  const cancel = () => {
    alive.current = false
    runtime.cancel(target.current)
    close()
  }
  const validPlane =
    Number.isFinite(offset) &&
    (plane !== 'custom' ||
      (normal.every(Number.isFinite) && normal.some((v) => v !== 0)))
  const frame = useMemo(() => {
    if (plane === 'pick' && picked) return picked
    const n =
      plane === 'XY'
        ? new Vector3(0, 0, 1)
        : plane === 'YZ'
          ? new Vector3(1, 0, 0)
          : plane === 'custom'
            ? new Vector3(...(normal as [number, number, number]))
            : new Vector3(0, 1, 0)
    if (
      !Number.isFinite(n.lengthSq()) ||
      n.lengthSq() < 1e-12 ||
      !Number.isFinite(offset)
    )
      return new Matrix4()
    n.normalize()
    return workplane(n.clone().multiplyScalar(offset), n)
  }, [plane, normal, offset, picked])
  const projection =
    camera && bounds && frame
      ? groundProjection(camera, bounds.width, bounds.height, frame)
      : undefined
  const solid = useMemo(() => {
    try {
      return primitiveSolid(
        kind,
        {width: size, depth: size, height},
        segments,
        text,
      )
    } catch {
      return undefined
    }
  }, [kind, size, height, segments, text])
  useEffect(() => {
    if (!canvas) return
    const resize = () => setBounds(canvas.getBoundingClientRect())
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    window.addEventListener('scroll', resize, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', resize, true)
    }
  }, [canvas])
  useEffect(() => {
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('blur', cancel)
    }
  }, [close])
  useLayoutEffect(() => {
    const identity = target.current
    if (!solid || !center) {
      setPacket(undefined)
      return
    }
    let current = true
    setPacket(undefined)
    const job = runtime.evaluate(identity, solid.size, true, solid.shape)
    pending.current = job
    job.then(
      (p) => {
        if (current && p) {
          setPacket(p)
          setPacketSolid(solid)
          setError('')
        }
      },
      () => {
        if (current) {
          setPacket(undefined)
          setError(t.failed)
        }
      },
    )
    return () => {
      current = false
      pending.current = null
      runtime.cancel(identity)
    }
  }, [runtime, solid, center, t.failed])
  const adjustment = useMemo(
    () => (packet ? primitiveAdjustment(packet) : new Vector3()),
    [packet],
  )
  const origin = (adjustment: Vector3): PlacementOrigin | undefined => {
    if (!center || !frame) return
    const pos = new Vector3(
      center.x + adjustment.x,
      adjustment.y,
      center.z + adjustment.z,
    ).applyMatrix4(frame)
    const rotation = new Euler().setFromRotationMatrix(frame, 'XYZ')
    return {
      x: pos.x,
      y: pos.y,
      z: pos.z,
      rotation: {x: rotation.x, y: rotation.y, z: rotation.z},
    }
  }
  // A quick final click may arrive before the last preview. Wait for that
  // exact evaluation, never the previous frame or a later tool session.
  async function finish() {
    const job = pending.current
    if (!job || !solid || !center || !validPlane || committing.current) return
    if (
      kind !== 'text3d' &&
      (!Number.isInteger(segments) ||
        segments < minSegments ||
        segments > maxSegments)
    )
      return
    committing.current = true
    setBusy(true)
    try {
      const result = await job
      if (!alive.current || job !== pending.current) return
      if (!result) throw Error('Missing primitive preview')
      const placed = await submit(
        solid,
        origin(primitiveAdjustment(result)),
        () => alive.current,
      )
      if (!alive.current) return
      if (placed) close()
      else setError(t.failed)
    } catch {
      if (alive.current) setError(t.failed)
    } finally {
      committing.current = false
      if (alive.current) setBusy(false)
    }
  }
  function finishRadius(y: number) {
    if (flatSize) return void finish()
    setHeightY(y + height * 80)
    setStage(2)
  }
  if (!bounds || !camera || !projection || !frame) return null
  const locate = (e: React.PointerEvent) =>
    projection.locate(e.clientX - bounds.left, e.clientY - bounds.top)
  const preview = (() => {
    if (!packet || !center || packetSolid !== solid) return ''
    const transform = new Matrix4().multiplyMatrices(
      frame,
      new Matrix4().makeTranslation(
        center.x + adjustment.x,
        adjustment.y,
        center.z + adjustment.z,
      ),
    )
    const pos = packet.positions,
      indices = packet.indices
    const result: string[] = []
    // Limit display work; the full kernel mesh is used for the committed object.
    const stride = Math.max(3, Math.ceil(indices.length / 6000 / 3) * 3)
    for (let i = 0; i + 2 < indices.length; i += stride) {
      const points = [indices[i], indices[i + 1], indices[i + 2]].map(
        (index) => {
          const p = new Vector3(
            pos[index * 3] + (packet.offset?.x ?? 0),
            pos[index * 3 + 1] + (packet.offset?.y ?? 0),
            pos[index * 3 + 2] + (packet.offset?.z ?? 0),
          )
            .applyMatrix4(transform)
            .project(camera)
          return `${((1 + p.x) * bounds.width) / 2},${
            ((1 - p.y) * bounds.height) / 2
          }`
        },
      )
      result.push(`M${points.join('L')}Z`)
    }
    return result.join('')
  })()

  const hint =
    plane === 'pick' && !picked
      ? translate('pg.modeling.pickHint')
      : t.hints[stage]
  const distance = (
    title: string,
    value: number,
    update: (v: number) => void,
    min?: number,
  ) => (
    <label className="cs-modifier-number">
      <span>{title === t.height ? 'H' : title === t.size ? '↔' : title}</span>
      <span className="cs-modifier-value">
        <DistanceInput title={title} value={value} min={min} update={update} />
        <span aria-hidden>m</span>
      </span>
    </label>
  )
  return (
    <ModelPanel
      tool="primitive"
      dock="toolbar"
      className="cs-operator-menu cs-operator-adjust cs-creation-settings"
      data-primitive-creation
      aria-label={t.title}
      aria-busy={busy}
      onDismiss={cancel}
      onConfirm={finish}
      onKeyDown={confirmOnEnter(finish)}
    >
      <CreationCanvas bounds={bounds}>
        <svg
          data-primitive-overlay
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: bounds.width,
            height: bounds.height,
            cursor: 'crosshair',
          }}
          onPointerMove={(e) => {
            if (busy) return
            if (stage === 1 && center) {
              const p = locate(e)
              if (p)
                setSize(
                  Math.max(
                    0.01,
                    2 * Math.hypot(p.x - center.x, p.z - center.z),
                  ),
                )
            } else if (stage === 2)
              setHeight(Math.max(0.01, (heightY - e.clientY) / 80))
          }}
          onPointerDown={(e) => {
            if (e.button !== 0 || !validPlane || busy) return
            e.preventDefault()
            if (stage === 0) {
              if (plane === 'pick' && !picked) {
                const result = pickPlane(
                  camera,
                  new Vector2(
                    (2 * (e.clientX - bounds.left)) / bounds.width - 1,
                    1 - (2 * (e.clientY - bounds.top)) / bounds.height,
                  ),
                  surfaces(),
                )
                if (result) setPicked(result)
                return
              }
              const p = locate(e)
              if (p) {
                setCenter(p)
                dragStart.current = {x: e.clientX, y: e.clientY}
                e.currentTarget.setPointerCapture(e.pointerId)
                setStage(1)
              }
            } else if (stage === 1) finishRadius(e.clientY)
            else void finish()
          }}
          onPointerUp={(e) => {
            const start = dragStart.current
            dragStart.current = null
            if (
              start &&
              stage === 1 &&
              Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4
            )
              finishRadius(e.clientY)
          }}
          onPointerCancel={() => {
            dragStart.current = null
            setCenter(undefined)
            setStage(0)
          }}
          onWheel={(e) => {
            if (busy || !e.deltaY) return
            if (kind === 'text3d') return
            setSegments((n) =>
              Math.max(
                minSegments,
                Math.min(
                  maxSegments,
                  (Number.isFinite(n) ? n : defaultSegments(kind)) +
                    (e.deltaY < 0 ? 1 : -1),
                ),
              ),
            )
          }}
        >
          <path
            d={preview}
            fill="#79baff"
            fillOpacity={0.25}
            stroke="#a9d4ff"
            strokeWidth={0.7}
          />
        </svg>
      </CreationCanvas>
      <Select
        data-primitive-kind
        title={t.kind}
        aria-label={t.kind}
        disabled={busy}
        value={kind}
        onValueChange={(value) => {
          const next = value as PrimitiveKind
          setKind(next)
          setSegments(defaultSegments(next))
          if (stage === 2 && ['sphere', 'icosphere', 'torus'].includes(next))
            setStage(1)
        }}
        className="cs-ui-input cs-model-field"
      >
        {primitiveKinds.map((k, index) => (
          <SelectItem key={k} value={k}>
            {primitiveNames()[index]}
          </SelectItem>
        ))}
      </Select>

      <Select
        data-primitive-plane
        title={t.plane}
        aria-label={t.plane}
        disabled={busy}
        value={plane}
        onValueChange={(value) => {
          setPlane(value)
          setPicked(undefined)
          setCenter(undefined)
          setStage(0)
        }}
        className="cs-ui-input cs-model-field"
      >
        {['XZ', 'XY', 'YZ', 'custom', 'pick'].map((p) => (
          <SelectItem key={p} value={p}>
            {p === 'custom' ? t.custom : p === 'pick' ? t.pick : p}
          </SelectItem>
        ))}
      </Select>
      {distance(t.size, size, setSize, 0.01)}
      <ToolOptions
        secondary={!flatSize && distance(t.height, height, setHeight, 0.01)}
      >
        {plane === 'custom' && (
          <div className="cs-creation-vector">
            {normal.map((value, i) => (
              <label key={i} className="cs-modifier-value">
                <span data-axis={'XYZ'[i]}>{'XYZ'[i]}</span>
                <Input
                  aria-label={t.plane + ' ' + 'XYZ'[i]}
                  type="number"
                  step="0.1"
                  value={value}
                  onChange={(e) => {
                    const next = [...normal]
                    next[i] = Number(e.currentTarget.value)
                    setNormal(next)
                    setCenter(undefined)
                    setStage(0)
                  }}
                />
              </label>
            ))}
          </div>
        )}
        {plane !== 'pick' &&
          distance(translate('pg.modeling.offset'), offset, (v) => {
            setOffset(v)
            setCenter(undefined)
            setStage(0)
          })}
        {kind === 'text3d' ? (
          <label className="cs-modifier-row">
            <span>{translate('pg.modeling.recipeField.text')}</span>
            <Input
              className="cs-ui-input cs-model-field"
              maxLength={128}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        ) : (
          <ModelCount
            name="segments"
            data-primitive-segments
            label={t.segments}
            min={minSegments}
            max={maxSegments}
            value={segments}
            disabled={busy}
            onChange={setSegments}
          />
        )}
      </ToolOptions>
      <ToolHint>
        {!validPlane || error ? (
          <div role="alert">
            {error || translate('pg.modeling.normal') + ' ≠ (0, 0, 0)'}
          </div>
        ) : (
          hint && (
            <div className="cs-creation-hint" role="status">
              <CursorClick size={16} aria-hidden />
              {busy ? translate('pg.modeling.evaluating') : hint}
              {!!stage && !busy && <span>Enter · {t.apply}</span>}
              {!busy && <span>Esc · {t.cancel}</span>}
            </div>
          )
        )}
      </ToolHint>
    </ModelPanel>
  )
}

// Pointer projection yields long fractions. Round only the resting display,
// never the value used for preview, editing or the final mesh.
function DistanceInput({
  title,
  value,
  min,
  update,
}: {
  title: string
  value: number
  min?: number
  update: (value: number) => void
}) {
  const [focused, setFocused] = useState(false)
  return (
    <Input
      aria-label={title}
      type="number"
      min={min}
      step="0.1"
      value={
        focused || Math.abs(value) < 0.0001 ? value : Number(value.toFixed(4))
      }
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChange={(e) => update(Number(e.currentTarget.value))}
    />
  )
}
