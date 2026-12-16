import {
  sampleActionEditorChannels,
  copyQuaternion,
  defaultActionHandles,
  isActionEditorComponent,
  isActionEditorChannels,
  isQuaternion,
  validComponentCurve,
  type ActionEditorChannel,
  type ActionEditorComponent,
  type ActionEditorComponentCurve,
  type ActionEditorHandles,
  type ActionEditorKey,
  type ActionEditorObjectChannel,
} from './keys'

export type GraphEdit =
  | {value: number; timeMs?: number}
  | {curve: ActionEditorComponentCurve | undefined}

export function componentGroup(component: ActionEditorComponent) {
  return component.split('.')[0] as ActionEditorObjectChannel
}

export function componentValue(
  value: ActionEditorKey['value'],
  component: ActionEditorComponent,
) {
  const group = componentGroup(component)
  const vector = 'position' in value ? value[group] : value
  const axis = component.split('.')[1] as 'x' | 'y' | 'z' | 'w'
  return axis === 'w'
    ? 'w' in vector && typeof vector.w === 'number'
      ? vector.w
      : 0
    : vector[axis]
}

export function segmentHandles(
  key: ActionEditorKey,
  next: ActionEditorKey,
  component: ActionEditorComponent,
): ActionEditorHandles {
  const curve = key.componentCurves?.[component]
  if (curve?.interpolation === 'bezier') return curve.handles
  const [x1, y1, x2, y2] = key.handles ?? defaultActionHandles
  const difference =
    componentValue(next.value, component) - componentValue(key.value, component)
  return [x1, y1 * difference, x2, (y2 - 1) * difference]
}

/** Shared by the transient drag and the committed action. Never mutate a
 * channel in place: both the key index and undo history retain references. */
export function editGraphChannel(
  channel: ActionEditorChannel,
  keyId: string,
  component: ActionEditorComponent,
  edit: GraphEdit,
  durationMs: number,
): ActionEditorChannel | undefined {
  const key = channel.keys.find((item) => item.id === keyId)
  if (!key || !isActionEditorComponent(component)) return
  const group = componentGroup(component)
  if (channel.kind !== 'bone' && group !== channel.kind) return
  const updated = {...key}
  if ('value' in edit) {
    if (!Number.isFinite(edit.value)) return
    const bone = 'position' in key.value ? key.value : undefined
    const vector = bone ? bone[group] : key.value
    const axis = component.split('.')[1]!
    const edited = {...vector, [axis]: edit.value}
    if (group === 'quaternion' && !isQuaternion(edited)) return
    const value = isQuaternion(edited) ? copyQuaternion(edited) : edited
    updated.value = bone ? {...bone, [group]: value} : value
    if (edit.timeMs !== undefined) updated.timeMs = edit.timeMs
  } else {
    const {curve} = edit
    const curves = {...key.componentCurves}
    if (curve === undefined) delete curves[component]
    else {
      if (!validComponentCurve(curve)) return
      curves[component] =
        curve.interpolation === 'bezier'
          ? {interpolation: curve.interpolation, handles: [...curve.handles]}
          : {interpolation: curve.interpolation}
    }
    if (Object.keys(curves).length) updated.componentCurves = curves
    else delete updated.componentCurves
  }
  if (JSON.stringify(updated) === JSON.stringify(key)) return channel
  const keys = channel.keys
    .map((item) => (item === key ? updated : item))
    .sort((a, b) => a.timeMs - b.timeMs)
  const result = [{...channel, keys}]
  return isActionEditorChannels(result, durationMs) ? result[0] : undefined
}

export function graphSamples(
  channel: ActionEditorChannel,
  group: ActionEditorObjectChannel,
  start: number,
  end: number,
  width: number,
) {
  // Sample through the actual action evaluator, including normalized rotations.
  // Include exact keys and both limits of a step, even on dense baked tracks.
  const times = new Set<number>()
  const step = ((end - start) / width) * 2
  for (let i = 0; i <= width / 2; ++i) times.add(start + step * i)
  times.add(end)
  channel.keys.forEach((key, i) => {
    if (key.timeMs < start || key.timeMs > end) return
    times.add(key.timeMs)
    const prev = channel.keys[i - 1]
    if (prev) {
      const epsilon = Math.min(step / 1000, (key.timeMs - prev.timeMs) / 1000)
      times.add(key.timeMs - epsilon)
      times.add((key.timeMs + prev.timeMs) / 2)
    }
  })
  return [...times]
    .sort((a, b) => a - b)
    .map((timeMs) => {
      const {object, bones} = sampleActionEditorChannels([channel], timeMs)
      const value =
        channel.kind === 'bone'
          ? bones[channel.boneName]![group]
          : object[group]!
      return {timeMs, value}
    })
}
