import {nanoid} from 'nanoid/non-secure'
import React, {useMemo, useState} from 'react'
import {channelId, type ActionEditorKey} from '../actionEditor/keys'
import {sourceTimeAt} from '../animationStrips/model'
import {animationStripSelectionB} from '../animationStrips/stripSelection'
import {animation, pose} from './domainAnimation'
import {readScene} from './domainScene'
import type {SharedWorkbench} from './sharedUi'

type Choice = {value: string; label: string}
type FieldsProps = {
  shared: SharedWorkbench
  uid: string
  operation: string
  zh: boolean
}

const choice = (value: string, label?: string): Choice => ({
  value,
  label: label ?? value,
})

function Select({
  name,
  label,
  choices,
  onChange,
  value,
  required,
}: {
  name: string
  label: string
  choices: Choice[]
  onChange?: (value: string) => void
  value?: string
  required?: boolean
}) {
  return (
    <label>
      {label}
      <select
        className="cs-ui-input"
        name={name}
        required={required}
        value={value}
        onChange={onChange && ((event) => onChange(event.currentTarget.value))}
      >
        {choices.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </select>
    </label>
  )
}

function NumberField({
  name,
  label,
  initial,
  max,
  required,
}: {
  name: string
  label: string
  initial?: number
  max?: number
  required?: boolean
}) {
  return (
    <label>
      {label}
      <input
        className="cs-ui-input"
        type="number"
        name={name}
        min={0}
        max={max}
        step="any"
        defaultValue={initial}
        required={required}
      />
    </label>
  )
}

function channelChoices(zh: boolean) {
  return [
    choice('position', zh ? '位置' : 'Position'),
    choice('quaternion', zh ? '四元数旋转' : 'Quaternion rotation'),
    choice('scale', zh ? '缩放' : 'Scale'),
  ]
}

function components(value: ActionEditorKey['value']): number[] {
  if ('position' in value)
    return [
      ...components(value.position),
      ...components(value.quaternion),
      ...components(value.scale),
    ]
  return 'w' in value
    ? [value.x, value.y, value.z, value.w]
    : [value.x, value.y, value.z]
}

function defaultComponents(channel: string) {
  if (channel.startsWith('bone:')) return [0, 0, 0, 0, 0, 0, 1, 1, 1, 1]
  if (channel === 'quaternion') return [0, 0, 0, 1]
  if (channel === 'scale') return [1, 1, 1]
  return [0, 0, 0]
}

function ValueField({
  zh,
  value,
  name = 'value',
}: {
  zh: boolean
  value: number[]
  name?: string
}) {
  const [parts, setParts] = useState(value.map(String))
  const groups =
    name === 'handles'
      ? [2, 2]
      : value.length === 10
        ? [3, 4, 3]
        : [value.length]
  let offset = 0
  return (
    <>
      <input type="hidden" name={name} value={parts.join(',')} />
      {groups.map((count, i) => {
        const start = offset
        offset += count
        const title =
          name === 'handles'
            ? (zh ? ['左控制柄', '右控制柄'] : ['Left handle', 'Right handle'])[
                i
              ]
            : groups.length > 1
              ? (zh
                  ? ['位置', '旋转', '缩放']
                  : ['Position', 'Rotation', 'Scale'])[i]
              : ''
        return (
          <React.Fragment key={i}>
            {title && <span>{title}</span>}
            <div className="cs-shared-coordinates">
              {parts.slice(start, offset).map((v, j) => (
                <label key={j}>
                  {'XYZW'[j]}
                  <input
                    type="number"
                    step="any"
                    required
                    value={v}
                    onChange={(e) => {
                      const updated = parts.slice()
                      updated[start + j] = e.target.value
                      setParts(updated)
                    }}
                  />
                </label>
              ))}
            </div>
          </React.Fragment>
        )
      })}
    </>
  )
}
export function TimelineActionFields({
  shared,
  uid,
  operation,
  zh,
}: FieldsProps) {
  const snapshot = shared.view().snapshot?.state
  const scene = useMemo(
    () => (snapshot ? readScene(snapshot) : undefined),
    [snapshot, uid],
  )
  const item = scene?.items.get(uid)
  const duration = scene?.scene.sequence?.length
  const document = useMemo(() => animation(item?.props.animationTracks), [item])
  const sequence = shared.studio.sceneProps.project.sheet('Scene').sequence
  const [playhead] = useState(() =>
    Number(sequence.closestGridPosition(sequence.position).toFixed(9)),
  )
  const [newTrack] = useState(() => nanoid(16))
  const [newStrip] = useState(() => nanoid(16))
  const [newAction] = useState(() => nanoid(16))
  const [newKey] = useState(() => nanoid(16))
  const [trackChoice, setTrack] = useState('')
  const selection = animationStripSelectionB.get()
  const stripChoice = selection?.kind === 'animation' ? selection.stripId : null
  const [channelChoice, setChannel] = useState('')

  const [interpolation, setInterpolation] = useState('')
  const tracks = document?.tracks ?? []
  const strips = tracks.flatMap((track) =>
    track.strips.map((strip) => ({
      track,
      strip,
      action: document?.actions?.find(({id}) => id === strip.actionId),
    })),
  )
  const objectChannels = channelChoices(zh)
  const boneNames = Object.keys(
    item?.entry.rig?.parents ?? pose(item?.props.pose) ?? {},
  )
  const boneChannels = boneNames.map((name) => choice('bone:' + name, name))
  const trackName = (track: (typeof tracks)[number]) => {
    if (track.name) return track.name
    const object = track.kind === 'object'
    const type = object ? (zh ? '物体变换' : 'Transform') : zh ? '骨骼' : 'Bone'
    const number =
      tracks.filter((t) => (t.kind === 'object') === object).indexOf(track) + 1
    return type + ' ' + number
  }
  const trackLabel = zh ? '轨道' : 'Track'
  const channelLabel = zh ? '通道' : 'Channel'
  const noResource = choice('', zh ? '无可用项目' : 'No available items')
  const unchanged = choice('', zh ? '保留当前值' : 'Keep current value')
  if (operation === 'action_create') {
    const {assetId, libraryEntryId, primitive, procedural} = item?.entry ?? {}
    const channels =
      !primitive && !procedural && !!assetId !== !!libraryEntryId
        ? [...objectChannels, ...boneChannels]
        : objectChannels
    const channel =
      channels.find(({value}) => value === channelChoice)?.value ??
      channels[0]!.value
    const tracksForChannel = tracks.filter(
      ({kind}) => (kind !== 'object') === channel.startsWith('bone:'),
    )
    const track =
      tracksForChannel.find(({id}) => id === trackChoice)?.id ?? newTrack
    return (
      <>
        <Select
          name="channel"
          label={channelLabel}
          choices={channels}
          value={channel}
          onChange={setChannel}
          required
        />
        <Select
          name="trackChoice"
          label={trackLabel}
          choices={[
            choice('', zh ? '新建轨道' : 'New track'),
            ...tracksForChannel.map((t) => choice(t.id, trackName(t))),
          ]}
          value={track === newTrack ? '' : track}
          onChange={setTrack}
        />
        <input name="track" type="hidden" value={track} />
        <input name="strip" type="hidden" value={newStrip} />
        <input name="action" type="hidden" value={newAction} />
        <NumberField
          name="start"
          label={zh ? '开始（秒）' : 'Start (s)'}
          initial={playhead}
          max={duration}
          required
        />
        <NumberField
          name="duration"
          label={zh ? '时长（秒）' : 'Duration (s)'}
          initial={Math.min(1, (duration ?? 0) - playhead) || undefined}
          max={duration}
          required
        />
        <ValueField key={channel} zh={zh} value={defaultComponents(channel)} />
      </>
    )
  }

  const actionStrips = strips.filter(({action}) => action)
  const selected = actionStrips.find(({strip}) => strip.id === stripChoice)
  const channels = selected?.action?.channels ?? []
  const availableChannels =
    selected?.track.kind === 'object' ? objectChannels : boneChannels
  const channelIds = channels.map(channelId)
  const choices = [
    ...channelIds.map(
      (id) =>
        availableChannels.find((c) => c.value === id) ??
        choice(id, id.replace(/^bone:/, '')),
    ),
    ...availableChannels.filter((c) => !channelIds.includes(c.value)),
  ]
  const channel =
    choices.find((c) => c.value === channelChoice)?.value ??
    choices[0]?.value ??
    ''
  const keys =
    channels.find((entry) => channelId(entry) === channel)?.keys ?? []
  const fallback = selected ? sourceTimeAt(selected.strip, playhead * 1000) : 0
  const closest = keys.reduce<ActionEditorKey | undefined>(
    (prior, key) =>
      !prior ||
      Math.abs(key.timeMs - fallback) < Math.abs(prior.timeMs - fallback)
        ? key
        : prior,
    undefined,
  )
  if (!selected) return null
  return (
    <>
      <input name="strip" type="hidden" value={selected.strip.id} />
      <Select
        name="channel"
        label={channelLabel}
        choices={choices.length ? choices : [noResource]}
        value={channel}
        onChange={setChannel}
        required
      />
      <NumberField
        name="time"
        label={zh ? '动作时间（秒）' : 'Action time (s)'}
        initial={Number((fallback / 1000).toFixed(9))}
        max={
          (selected.strip.sourceDurationMs ?? selected.strip.sourceOutMs) / 1000
        }
        required
      />
      <ValueField
        key={channel}
        zh={zh}
        value={closest ? components(closest.value) : defaultComponents(channel)}
      />
      <Select
        name="scope"
        label={zh ? '作用范围' : 'Scope'}
        choices={[
          choice('strip', zh ? '当前动画块' : 'Current strip'),
          choice(
            'all',
            zh ? '共享此动作的所有动画块' : 'All strips sharing this action',
          ),
        ]}
      />

      <input name="keyId" type="hidden" value={newKey} />
      <Select
        name="interpolation"
        label={zh ? '插值' : 'Interpolation'}
        choices={[
          unchanged,
          choice('linear', zh ? '线性' : 'Linear'),
          choice('hold', zh ? '保持' : 'Hold'),
          choice('bezier', zh ? '贝塞尔' : 'Bezier'),
        ]}
        value={interpolation}
        onChange={setInterpolation}
      />
      {interpolation === 'bezier' ? (
        <ValueField zh={zh} name="handles" value={[0.25, 0.25, 0.75, 0.75]} />
      ) : (
        <input name="handles" type="hidden" value="" />
      )}
    </>
  )
}
