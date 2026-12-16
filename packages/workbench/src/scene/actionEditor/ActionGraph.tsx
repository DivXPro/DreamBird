import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {CornersOut} from '@phosphor-icons/react'
import {useT} from '@dreamerbird/workbench/i18n'
import {Button, Input} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import {
  ACTION_EDITOR_COMPONENTS,
  channelId,
  type ActionEditorChannel,
  type ActionEditorComponent,
  type ActionEditorKey,
  type ActionEditorKeyRef,
  type ActionEditorObjectChannel,
} from './keys'
import {
  componentGroup,
  componentValue,
  editGraphChannel,
  graphSamples,
  segmentHandles,
  type GraphEdit,
} from './graph'
import type {ActionEditorSession} from './session'

type Props = {session: ActionEditorSession; locked?: boolean}

const groups = ['position', 'quaternion', 'scale'] as const
const colors = {x: '#eb7776', y: '#70c197', z: '#75a7f6', w: '#c79bf4'}
const axis = (component: ActionEditorComponent) =>
  component.slice(-1) as keyof typeof colors
const round = (x: number) => Number(x.toPrecision(5))

export function ActionGraph({session, locked}: Props) {
  const t = useT()
  const {channels, selectedKey, selectedBone} = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
  )
  const [track, setTrack] = useState('')
  const tracks = useMemo(() => {
    const available = [...channels]
    if (selectedBone) {
      const source = session.getChannel({kind: 'bone', boneName: selectedBone})
      if (source?.keys.length && !available.includes(source))
        available.unshift(source)
    }
    return available.flatMap((channel) => {
      const parts = channel.kind === 'bone' ? groups : [channel.kind]
      return parts.map((group) => ({
        id: channelId(channel) + '/' + group,
        channel,
        group,
      }))
    })
  }, [session, channels, selectedBone])
  useEffect(() => {
    const id = selectedKey
      ? channelId(selectedKey)
      : selectedBone
        ? 'bone:' + selectedBone
        : undefined
    if (!id) return
    setTrack(
      (current) =>
        tracks.find(
          (item) => item.id === current && channelId(item.channel) === id,
        )?.id ??
        tracks.find((item) => channelId(item.channel) === id)?.id ??
        current,
    )
  }, [selectedKey, selectedBone, tracks])
  const active = tracks.find((item) => item.id === track) ?? tracks[0]
  if (!active) return <p>{t('pg.actionEditor.graphEmpty')}</p>
  return (
    <GraphPlot
      key={active.id}
      session={session}
      locked={locked}
      channel={active.channel}
      group={active.group}
      trackPicker={
        <Select
          aria-label={t('pg.actionEditor.graphTrack')}
          value={active.id}
          onValueChange={(id) => {
            setTrack(id)
            const target = tracks.find((item) => item.id === id)?.channel
            if (!target) return
            if (selectedKey && channelId(selectedKey) !== channelId(target))
              session.selectKeys([])
            session.selectBone(target.kind === 'bone' ? target.boneName : null)
          }}
          disabled={locked}
        >
          {tracks.map(({id, channel, group}) => (
            <SelectItem value={id} key={id}>
              {channel.kind === 'bone' && channel.boneName + ' · '}
              {group === 'quaternion'
                ? t('pg.actionEditor.graphRotation')
                : t(`pg.actionEditor.${group}`)}
            </SelectItem>
          ))}
        </Select>
      }
    />
  )
}

type View = {start: number; span: number; top: number; range: number}

function fit(
  channel: ActionEditorChannel,
  components: ActionEditorComponent[],
  duration: number,
): View {
  let min = Infinity
  let max = -Infinity
  for (const component of components) {
    channel.keys.forEach((key, index) => {
      const value = componentValue(key.value, component)
      min = Math.min(min, value)
      max = Math.max(max, value)
      const next = channel.keys[index + 1]
      if (
        !next ||
        (key.componentCurves?.[component] ?? key).interpolation !== 'bezier'
      )
        return
      const [, dy1, , dy2] = segmentHandles(key, next, component)
      const end = componentValue(next.value, component)
      min = Math.min(min, value + dy1, end + dy2)
      max = Math.max(max, value + dy1, end + dy2)
    })
  }
  const range = (max - min || 1) * 1.4
  return {start: 0, span: duration, top: (min + max + range) / 2, range}
}

type Drag = {
  source: ActionEditorChannel
  view: View
  x: number
  y: number
  key?: ActionEditorKey
  handle?: string
  edit?: GraphEdit
  moved?: boolean
}

const left = 51
const clamp = (value: number, limit: number) =>
  Math.max(0, Math.min(limit, value))

function GraphPlot({
  session,
  locked,
  channel,
  group,
  trackPicker,
}: Props & {
  channel: ActionEditorChannel
  group: ActionEditorObjectChannel
  trackPicker: React.ReactNode
}) {
  const t = useT()
  const {selectedKey, selectedKeys, localTimeMs} = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
  )
  const {durationMs, framesPerSecond} = session
  const components = useMemo(
    () => ACTION_EDITOR_COMPONENTS.filter((c) => componentGroup(c) === group),
    [group],
  )
  const [component, setComponent] = useState(components[0]!)
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<Drag | null>(null)
  const [height, setHeight] = useState(156)
  const [width, setWidth] = useState(560)
  const [manual, setManual] = useState<View>()
  const [draft, setDraft] = useState<ActionEditorChannel>()
  const [invalid, setInvalid] = useState(false)
  const shown = draft ?? channel
  const view = useMemo(
    () => manual ?? fit(channel, components, durationMs),
    [channel, components, durationMs, manual],
  )
  const {start, span, top, range} = view
  const x = (ms: number) => left + ((ms - start) / span) * width
  const y = (value: number) => ((top - value) / range) * height
  const value = (key: ActionEditorKey) => componentValue(key.value, component)
  const samples = useMemo(
    () => graphSamples(shown, group, start, start + span, width),
    [shown, group, start, span, width],
  )
  const active =
    selectedKey && channelId(selectedKey) === channelId(channel)
      ? selectedKey
      : undefined
  const index = shown.keys.findIndex((key) => key.id === active?.keyId)
  const current = shown.keys[index]
  const next = shown.keys[index + 1]
  const override = current?.componentCurves?.[component]
  const mode = override?.interpolation ?? current?.interpolation ?? 'linear'
  const keyRef = (key: ActionEditorKey): ActionEditorKeyRef =>
    channel.kind === 'bone'
      ? {kind: channel.kind, boneName: channel.boneName, keyId: key.id}
      : {kind: channel.kind, keyId: key.id}

  useLayoutEffect(() => {
    const node = svg.current!
    const resize = () => {
      setWidth(Math.max(100, (node.clientWidth || 627) - left - 16))
      setHeight(Math.max(90, (node.clientHeight || 178) - 22))
    }
    resize()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(resize)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const node = svg.current!
    function zoom(event: WheelEvent) {
      if (locked || drag.current) return
      event.preventDefault()
      const rect = node.getBoundingClientRect()
      const dx = clamp((event.clientX - rect.left - left) / width, 1)
      const dy = clamp((event.clientY - rect.top) / height, 1)
      const factor = Math.exp(Math.sign(event.deltaY) * 0.18)
      if (span * factor < durationMs / 500 || span * factor > durationMs * 4)
        return
      setManual({
        start: start + span * dx * (1 - factor),
        span: span * factor,
        top: top - range * dy * (1 - factor),
        range: range * factor,
      })
    }
    node.addEventListener('wheel', zoom, {passive: false})
    return () => node.removeEventListener('wheel', zoom)
  }, [locked, width, height, start, span, top, range, durationMs])

  function cancel() {
    drag.current = null
    setDraft(undefined)
    setInvalid(false)
  }
  useEffect(cancel, [locked, channel, component])
  function begin(event: React.PointerEvent<SVGSVGElement>) {
    if (locked || event.button !== 0 || drag.current) return
    const {graphKey, graphHandle} = (event.target as SVGElement).dataset
    const key = shown.keys.find((item) => item.id === graphKey)
    if (key && !graphHandle) {
      const toggle = event.ctrlKey || event.metaKey || event.shiftKey
      session.selectKey(keyRef(key), toggle)
      if (toggle) return
    }
    event.currentTarget.focus()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    drag.current = {
      source: channel,
      key,
      handle: graphHandle,
      x: event.clientX,
      y: event.clientY,
      view,
    }
  }
  function move(event: React.PointerEvent<SVGSVGElement>) {
    const state = drag.current
    if (!state || locked || state.source !== channel) return
    const {view, key, handle} = state
    const dx = event.clientX - state.x
    const dy = event.clientY - state.y
    if (!state.moved && Math.hypot(dx, dy) < 2) return
    state.moved = true
    const dt = (dx / width) * view.span
    const dv = (-dy / height) * view.range
    if (!key) {
      setManual({...view, start: view.start - dt, top: view.top - dv})
      return
    }
    if (handle) {
      const end =
        channel.keys[channel.keys.findIndex((item) => item.id === key.id) + 1]!
      const handles = [...segmentHandles(key, end, component)] as [
        number,
        number,
        number,
        number,
      ]
      const offset = handle === 'in' ? 2 : 0
      handles[offset] = clamp(
        handles[offset] + dt / (end.timeMs - key.timeMs),
        1,
      )
      handles[offset + 1] += dv
      state.edit = {curve: {interpolation: 'bezier', handles}}
    } else {
      const timeMs =
        Math.abs(dx) < 2
          ? key.timeMs
          : session.snapTime(clamp(key.timeMs + dt, durationMs))
      state.edit = {value: value(key) + dv, timeMs}
    }
    const edited = editGraphChannel(
      channel,
      key.id,
      component,
      state.edit,
      durationMs,
    )
    setInvalid(!edited)
    setDraft(edited)
  }
  function end(event: React.PointerEvent<SVGSVGElement>) {
    const state = drag.current
    cancel()
    if (!state || locked || state.source !== channel) return
    const {edit, key, moved} = state
    if (key && edit) {
      if ('value' in edit)
        session.setKeyComponent(keyRef(key), component, edit.value, edit.timeMs)
      else session.setComponentCurve(keyRef(key), component, edit.curve)
    } else if (!key && !moved) {
      const fraction =
        (event.clientX -
          event.currentTarget.getBoundingClientRect().left -
          left) /
        width
      session.seek(session.snapTime(clamp(start + fraction * span, durationMs)))
    }
  }

  return (
    <div className="db-action-graph">
      <div className="ae-controls">
        {trackPicker}
        {components.map((c) => (
          <Button
            key={c}
            aria-pressed={component === c}
            disabled={locked}
            onClick={() => setComponent(c)}
          >
            <span style={{color: colors[axis(c)]}}>
              {axis(c).toUpperCase()}
            </span>
          </Button>
        ))}
        <Input
          key={JSON.stringify([
            current?.id,
            component,
            current && value(current),
          ])}
          aria-label={t('pg.actionEditor.graphValue')}
          title={t('pg.actionEditor.graphValue')}
          disabled={!current || locked}
          type="number"
          step="any"
          defaultValue={current ? value(current) : ''}
          onBlur={(event) => {
            if (
              active &&
              current &&
              !locked &&
              event.currentTarget.valueAsNumber !== value(current)
            ) {
              session.setKeyComponent(
                active,
                component,
                event.currentTarget.valueAsNumber,
              )
              event.currentTarget.value = String(value(current))
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && current)
              event.currentTarget.value = String(value(current))
            if (event.key === 'Enter' || event.key === 'Escape') {
              event.stopPropagation()
              event.currentTarget.blur()
            }
          }}
        />
        {(['linear', 'hold', 'bezier'] as const).map((interpolation) => (
          <Button
            key={interpolation}
            disabled={!current || !next || locked}
            aria-pressed={!!current && !!next && mode === interpolation}
            onClick={() =>
              active &&
              current &&
              next &&
              session.setComponentCurve(
                active,
                component,
                interpolation === 'bezier'
                  ? {
                      interpolation,
                      handles: segmentHandles(current, next, component),
                    }
                  : {interpolation},
              )
            }
          >
            {t(`pg.actionEditor.${interpolation}`)}
          </Button>
        ))}
        <Button
          disabled={!override || locked}
          onClick={() => active && session.setComponentCurve(active, component)}
        >
          {t('pg.actionEditor.graphInherit')}
        </Button>
        <Button
          title={t('pg.actionEditor.graphFit')}
          aria-label={t('pg.actionEditor.graphFit')}
          onClick={() => setManual(undefined)}
        >
          <CornersOut size={15} />
        </Button>
      </div>
      <svg
        ref={svg}
        width="100%"
        height="100%"
        tabIndex={0}
        aria-label={t('pg.actionEditor.graphHint')}
        onPointerDown={begin}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && drag.current) {
            event.stopPropagation()
            cancel()
          }
        }}
      >
        <title>{t('pg.actionEditor.graphHint')}</title>
        {[0.1, 0.3, 0.5, 0.7, 0.9].map((f) => (
          <g key={f}>
            <line x1={left} x2={left + width} y1={height * f} y2={height * f} />
            <text x={left - 7} textAnchor="end" y={height * f + 3}>
              {round(top - range * f)}
            </text>
          </g>
        ))}
        {Array.from(
          {length: Math.max(2, Math.floor(width / 80) + 1)},
          (_, i) => {
            const f = i / Math.max(1, Math.floor(width / 80))
            const px = left + width * f
            const time = round(
              ((start + span * f) * (framesPerSecond ?? 1)) / 1000,
            )
            return (
              <g key={i}>
                <line x1={px} x2={px} y1={0} y2={height} />
                <text
                  textAnchor={f === 1 ? 'end' : 'middle'}
                  x={px}
                  y={height + 14}
                >
                  {time}
                  {framesPerSecond ? 'f' : 's'}
                </text>
              </g>
            )
          },
        )}
        <svg
          x={left - 8}
          y={0}
          width={width + 16}
          height={height}
          viewBox={`${left - 8} 0 ${width + 16} ${height}`}
        >
          <line
            x1={x(localTimeMs)}
            x2={x(localTimeMs)}
            y1={0}
            y2={height}
            className="ae-graph-time"
          />
          {[...components.filter((c) => c !== component), component].map(
            (c) => (
              <polyline
                key={c}
                data-curve={c}
                fill="none"
                stroke={colors[axis(c)]}
                strokeWidth={component === c ? 2 : 1.2}
                opacity={component === c ? 1 : 0.5}
                points={samples
                  .map(
                    (sample) =>
                      x(sample.timeMs) +
                      ',' +
                      y(componentValue(sample.value, c)),
                  )
                  .join(' ')}
              />
            ),
          )}
          {shown.keys.map((key, i) => {
            const end = shown.keys[i + 1]
            const isSelected = selectedKeys.some(
              (ref) =>
                channelId(ref) === channelId(channel) && ref.keyId === key.id,
            )
            const label = t('pg.actionEditor.keyAt', {
              channel: component,
              time: String(key.timeMs / 1000),
            })
            return (
              <g key={key.id}>
                {end &&
                  (i === index || i + 1 === index) &&
                  (key.componentCurves?.[component] ?? key).interpolation ===
                    'bezier' &&
                  (['out', 'in'] as const).map((side) => {
                    const [x1, y1, x2, y2] = segmentHandles(key, end, component)
                    const outgoing = side === 'out'
                    const anchor = outgoing ? key : end
                    const cx = x(
                      key.timeMs +
                        (end.timeMs - key.timeMs) * (outgoing ? x1 : x2),
                    )
                    const cy = y(value(anchor) + (outgoing ? y1 : y2))
                    return (
                      <g key={side}>
                        <line
                          className="ae-graph-tangent"
                          x1={x(anchor.timeMs)}
                          y1={y(value(anchor))}
                          x2={cx}
                          y2={cy}
                        />
                        <circle
                          data-graph-key={key.id}
                          data-graph-handle={side}
                          cx={cx}
                          cy={cy}
                          r={4}
                          fill="var(--ae-accent)"
                        >
                          <title>
                            {t(
                              outgoing
                                ? 'pg.actionEditor.graphOut'
                                : 'pg.actionEditor.graphIn',
                            )}
                          </title>
                        </circle>
                      </g>
                    )
                  })}
                <circle
                  data-graph-key={key.id}
                  cx={x(key.timeMs)}
                  cy={y(value(key))}
                  r={isSelected ? 5.5 : 4.5}
                  tabIndex={locked ? -1 : 0}
                  role="button"
                  aria-label={label}
                  aria-pressed={isSelected}
                  onKeyDown={(event) => {
                    if (
                      !locked &&
                      (event.key === 'Enter' || event.key === ' ')
                    ) {
                      event.preventDefault()
                      event.stopPropagation()
                      session.selectKey(keyRef(key), event.shiftKey)
                    }
                  }}
                  fill={
                    isSelected ? 'var(--ae-accent)' : colors[axis(component)]
                  }
                >
                  <title>
                    {label} · {round(value(key))}
                  </title>
                </circle>
              </g>
            )
          })}
        </svg>
      </svg>
      {invalid && <p role="alert">{t('pg.actionEditor.moveError')}</p>}
    </div>
  )
}
