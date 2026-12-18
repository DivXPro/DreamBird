import {
  getWorkbenchSync,
  privateAPI,
  val,
  type ISheetObject,
} from '@dreamerbird/core'
import type {Bone, Object3D} from 'three'
import {getProjectUserEditing, getSequenceEditorView} from '../../runtime'
import type {
  ActionEditorBoneTransform,
  ActionEditorChannel,
  ActionEditorKey,
} from '../actionEditor/keys'
import {readBoneTransform} from '../animationStrips/actionSampling'
import {
  bakedPosePrefix,
  inlineObjectActionId,
  parseAnimationTracks,
  type AnimationTracks,
} from '../animationStrips/model'
import {createId} from '../animationStrips/storage'
import {AgentApiError} from '../agent/errors'
import {local} from './bakeLabel'

type Source = {
  object: ISheetObject<any>
  group: Object3D
  instance: Object3D
  ready(): boolean
  evaluate(seconds: number): void
  solve(): void
  prepare(): () => void
}

const placements = new Map<string, Source>()

export function registerBakeSource(id: string, source: Source) {
  placements.set(id, source)
  return () => {
    if (placements.get(id) === source) placements.delete(id)
  }
}

type Capture = (payload: string) => void
export function bakeObject(
  object: ISheetObject<any>,
  fps: number,
  capture?: Capture,
) {
  const id = [...placements].find(([, source]) => source.object === object)?.[0]
  return sampleAnimation(id ?? '', {fps}, false, {capture})
}

export function bake(
  id: string,
  options: Record<string, unknown>,
  validateOnly: boolean,
  guard?: () => void,
) {
  // The motion command dispatcher always supplies its revision guard as
  // the fourth argument. It must never select the shared sampling path.
  return sampleAnimation(id, options, validateOnly, {guard})
}

function sampleAnimation(
  id: string,
  options: Record<string, unknown>,
  validateOnly: boolean,
  {capture, guard}: {capture?: Capture; guard?: () => void},
) {
  const source = placements.get(id)
  if (!source)
    throw new AgentApiError(
      'OBJECT_NOT_FOUND',
      local('模型尚未就绪', 'The model is not ready'),
    )
  const {object, instance, group} = source
  const {sequence} = object.sheet
  const {fps = privateAPI(sequence).subUnitsPerUnit} = options
  if (typeof fps !== 'number' || !Number.isInteger(fps) || fps < 1 || fps > 240)
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      local('帧率须为 1 至 240 的整数', 'Use a whole frame rate from 1 to 240'),
    )
  const studio = getWorkbenchSync()
  const editing = getProjectUserEditing(object.address.projectId)
  if (
    !studio ||
    (editing.readOnly && !capture) ||
    val(sequence.pointer.playing) ||
    getSequenceEditorView(sequence) ||
    !source.ready()
  )
    throw new AgentApiError(
      'INVALID_STATE',
      local(
        '请先暂停播放、退出编辑并等待动画加载完成',
        'Pause playback, finish editing and wait for the animation to load',
      ),
    )
  const canApply = capture ? () => true : editing.guard()
  const raw = val(object.props.animationTracks) as string
  const state = parseAnimationTracks(raw)
  if (state.kind === 'invalid')
    throw new AgentApiError(
      'INVALID_STATE',
      local('动画轨道损坏', 'Unreadable animation tracks'),
    )
  const original = state.kind === 'tracks' ? state.document : undefined
  if (
    original?.tracks.some((track) => track.strips.some((strip) => strip.baked))
  )
    throw new AgentApiError(
      'INVALID_STATE',
      local('请先移除已有的烘焙片段', 'Remove the existing baked strips first'),
    )

  const durationMs = val(sequence.pointer.length) * 1000
  const frames = Math.ceil((durationMs * fps) / 1000 - 1e-9) + 1
  const bones: Object3D[] = []
  instance.traverse((node) => {
    if ((node as Bone).isBone) bones.push(node)
  })
  if (
    bones.some((b) => !b.name) ||
    new Set(bones.map((b) => b.name)).size !== bones.length
  )
    throw new AgentApiError(
      'INVALID_STATE',
      local('每根骨骼需要唯一名称', 'Bones must have unique, non-empty names'),
    )
  const keyCount = frames * (bones.length + 3)
  if (!(frames >= 2) || keyCount > 250000)
    throw new AgentApiError(
      'PAYLOAD_TOO_LARGE',
      local(
        '关键帧过多，请降低帧率或缩短序列',
        'Too many keys. Reduce the frame rate or shorten the sequence.',
      ),
    )
  const result = {fps, durationMs, frames, keyCount, boneCount: bones.length}
  if (validateOnly) return {...result, stripIds: [] as string[]}

  const root: ActionEditorKey<ActionEditorBoneTransform>[] = []
  const pose = bones.map(({name}) => ({
    kind: 'bone' as const,
    boneName: name,
    keys: [] as ActionEditorKey<ActionEditorBoneTransform>[],
  }))
  const scene = [...placements.values()].filter(
    (p) => p.object.sheet === object.sheet,
  )
  const position = sequence.position
  const restore: Array<() => void> = []
  try {
    for (const p of scene) restore.push(p.prepare())
    for (let i = 0; i < frames; i++) {
      const timeMs = i === frames - 1 ? durationMs : (i * 1000) / fps
      sequence.position = timeMs / 1000
      // Same order as the viewport: all transforms, then terrain and IK.
      for (const p of scene) p.evaluate(timeMs / 1000)
      source.solve()
      const key = (node: Object3D) => ({
        id: String(i),
        timeMs,
        value: readBoneTransform(node),
      })
      root.push(key(group))
      bones.forEach((node, n) => pose[n]!.keys.push(key(node)))
    }
  } finally {
    sequence.position = position
    for (const reset of restore) reset()
  }
  const document: AnimationTracks = {
    version: 2,
    tracks: [...(original?.tracks ?? [])],
    actions: [...(original?.actions ?? [])],
  }
  const stripIds: string[] = []
  function append(
    kind: 'object' | 'bone',
    assetId: string,
    channels: ActionEditorChannel[],
  ) {
    const actionId = createId()
    const id = createId()
    document.actions!.push({id: actionId, channels})
    document.tracks.push({
      id: createId(),
      kind,
      ...(kind === 'bone' && original?.tracks.some((t) => t.solo && !t.mute)
        ? {solo: true}
        : {}),
      strips: [
        {
          id,
          actionId,
          assetId,
          baked: true,
          startMs: 0,
          sourceInMs: 0,
          sourceOutMs: durationMs,
          sourceDurationMs: durationMs,
        },
      ],
    })
    stripIds.push(id)
  }
  append('object', inlineObjectActionId, [
    {
      kind: 'position',
      keys: root.map((k) => ({...k, value: k.value.position})),
    },
    {
      kind: 'quaternion',
      keys: root.map((k) => ({...k, value: k.value.quaternion})),
    },
    {kind: 'scale', keys: root.map((k) => ({...k, value: k.value.scale}))},
  ])
  if (pose.length) append('bone', bakedPosePrefix + durationMs, pose)
  const encoded = JSON.stringify(document)
  if (parseAnimationTracks(encoded).kind !== 'tracks')
    throw new AgentApiError(
      'INVALID_STATE',
      local('烘焙结果无效', 'Invalid baked animation'),
    )
  guard?.()
  if (!canApply() || val(object.props.animationTracks) !== raw)
    throw new AgentApiError(
      'REVISION_CONFLICT',
      local('动画已变更，请重试', 'The animation changed. Try again.'),
    )
  if (capture) {
    const layers = document.tracks.slice(-stripIds.length).map((track) => {
      const {id, actionId} = track.strips[0]
      return {
        id,
        trackId: track.id,
        actionId,
        channels: document.actions!.find((a) => a.id === actionId)!.channels,
      }
    })
    capture(JSON.stringify({fps, layers}))
  } else
    studio.transaction(({set}) => set(object.props.animationTracks, encoded))
  return {...result, stripIds}
}
