import {AnimationMixer, LoopOnce, PropertyBinding} from 'three'
import type {AnimationClip, Object3D} from 'three'
import {clone} from 'three/examples/jsm/utils/SkeletonUtils.js'
import {isEditorOnly} from '../../editorOnly'
import {createSpatialSnapshot} from '../snapshot'
import type {SnapshotOptions} from '../snapshot'
import {check} from '../types'

export function sampleAnimationSnapshot(
  root: Object3D,
  clip: AnimationClip,
  time: number,
  options: Omit<SnapshotOptions, 'time'> = {},
) {
  check(!options.signal?.aborted, 'ABORTED', '动画采样已取消')
  check(
    Number.isFinite(time) &&
      time >= 0 &&
      time <= clip.duration &&
      clip.tracks.length > 0,
    'INVALID_INPUT',
    '动画时间超出片段范围',
  )
  check(
    clip.tracks.every((track) =>
      /\.(position|quaternion|rotation|scale|morphTargetInfluences)(\[[^\]]+\])?$/.test(
        track.name,
      ),
    ),
    'UNSUPPORTED_GEOMETRY',
    '仅支持变换、骨骼和变形目标轨道',
  )
  const seen = new Set<Object3D>()
  const queue = [root]
  while (queue.length) {
    const node = queue.pop()!
    check(
      !seen.has(node) && seen.size < 100000,
      'INVALID_INPUT',
      '循环层级或节点超限',
    )
    seen.add(node)
    for (const child of node.children) queue.push(child)
  }
  const copy = clone(root)
  function match(source: Object3D, target: Object3D) {
    target.uuid = source.uuid
    if (isEditorOnly(source)) target.userData.editorHelper = true
    source.children.forEach((node, i) => match(node, target.children[i]))
  }
  match(root, copy)
  for (const track of clip.tracks) {
    const path = PropertyBinding.parseTrackName(track.name)
    const target = PropertyBinding.findNode(copy, path.nodeName)
    check(target, 'OBJECT_NOT_FOUND', '动画轨道引用失效 ' + track.name)
    if (path.objectName === 'bones') {
      const bones =
        'skeleton' in target && (target.skeleton as {bones: Object3D[]})
      check(
        bones &&
          bones.bones.some(
            (bone, i) =>
              bone.name === path.objectIndex || String(i) === path.objectIndex,
          ),
        'OBJECT_NOT_FOUND',
        '骨骼轨道引用失效 ' + track.name,
      )
    }
  }
  const mixer = new AnimationMixer(copy)
  try {
    const action = mixer.clipAction(clip)
    action.setLoop(LoopOnce, 1)
    action.clampWhenFinished = true
    action.play()
    mixer.setTime(time)
    // 只让克隆沿原父链读取变换和可见性，避免改动父级 children。
    copy.parent = root.parent
    return createSpatialSnapshot(copy, {...options, time})
  } finally {
    copy.parent = null
    mixer.stopAllAction()
    mixer.uncacheRoot(copy)
  }
}
