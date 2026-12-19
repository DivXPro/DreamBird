import {hasBoneMapping} from './boneMapping'
import {checkGesture} from './domainGesture'
import {projectModels} from './domainAssets'
import {mixPoseBones} from '../poseMode/mixPoseBones'
import {editSequence} from './domainSequence'
import {serializeCustomPose, parsePoseValue} from '../poseMode/poseValue'
import {
  isTransformKeys,
  sampleNumericKeys,
  type TransformCurve,
} from '../animationStrips/transformKeys'
import {ownsTransformAxis} from '../animationStrips/model'
import {animation, pose} from './domainAnimation'
import {checkMaterials} from './domainClipboard'
import {driverResources} from './domainDrivers'
import {placementWorld} from './domainParent'
import {evaluateSnapshot} from './domainModeling'
import {ensure, identifier, validSequenceValue} from './domainPipe'
import {posePreset, registeredPreset} from './domainPosePreset'
import {
  fields,
  readScene,
  update,
  type Item,
  type SceneIndex,
} from './domainScene'
import {materialTextureReads, type SharedDomainContext} from './domainTexture'
import {readKeys} from './domainTransformConversion'
import type {SharedChange} from './shared'

function native(index: SceneIndex, item: Item) {
  const data = index.tracks[item.key]
  if (data === undefined) return []
  ensure(
    fields(data) && fields(data.trackIdByPropPath) && fields(data.trackData),
    '无效原生轨道',
  )
  const paths = Object.entries(data.trackIdByPropPath)
  const tracks = data.trackData
  ensure(
    new Set(paths.map(([, id]) => id)).size === paths.length &&
      Object.keys(tracks).length === paths.length,
    '重复或孤立轨道',
  )
  return paths.map(([path, id]) => {
    ensure(identifier(id) && Object.hasOwn(tracks, id), '无效轨道标识')
    const [property, axis] = JSON.parse(path)
    const keys = readKeys(tracks[id])
    if (property === 'pose') {
      const numeric = keys.map((k) => ({...k, value: 0}))
      ensure(
        isTransformKeys([{property: 'position', axis: 'x', keys: numeric}]) &&
          keys.every(
            (k) =>
              k.position <= (index.scene.sequence?.length ?? 0) &&
              validSequenceValue('pose_key', 'pose', k.value),
          ),
        '无效姿势轨道',
      )
      return {id, property: 'pose' as const, keys}
    }
    const curve: TransformCurve = {property, axis, keys}
    ensure(
      isTransformKeys([curve]) &&
        keys.every(
          (k) =>
            k.position <= (index.scene.sequence?.length ?? 0) &&
            validSequenceValue('transform_key', property + '.' + axis, k.value),
        ),
      '无效变换轨道',
    )
    return {id, ...curve}
  })
}

// Document-local tracks and clips belong to the destination. Actions, assets
// and textures remain references, just as they do in a Studio property copy.
function records(item: Item, uid: string) {
  return (animation(item.props.animationTracks)?.tracks ?? []).flatMap((t) => [
    'track:' + JSON.stringify([uid, t.id]),
    ...t.strips.map((s) => 'clip:' + JSON.stringify([uid, s.id])),
  ])
}

function channels(item: Item) {
  return [
    'transform:' + item.uid,
    'material:' + item.material,
    'textureBinding:' + item.material,
    ...(item.solid ? ['mesh:' + item.mesh, 'modifiers:' + item.mesh] : []),
    ...(item.entry.assetId || item.entry.libraryEntryId
      ? ['skeleton:' + item.skeleton, 'pose:' + item.uid]
      : []),
  ]
}

function inspect(
  index: SceneIndex,
  item: Item,
  reads: string[],
  context?: SharedDomainContext,
) {
  ensure(item.operations.includes('paste_snapshot'), '对象属性不支持快照')
  const {entry, props} = item
  if (entry.parentUid) placementWorld(index, item, true)

  const model = entry.assetId ?? entry.libraryEntryId
  reads.push(...channels(item), ...materialTextureReads(item))
  driverResources(index, [item.key], reads, [])
  if (model) {
    ensure(identifier(model), '无效模型')
    reads.push('asset:' + model)
  }
  for (const name of ['pose', 'defaultPose', 'gestureL', 'gestureR']) {
    const raw = props[name]
    if (raw === undefined || raw === '') continue
    if (name === 'gestureL' || name === 'gestureR') {
      checkGesture(item, name, raw, context, reads)
      continue
    }
    ensure(typeof raw === 'string', '无效姿势')
    const pose = parsePoseValue(raw)
    ensure(pose, '无效姿势')
    if (pose.kind === 'lib') {
      ensure(identifier(pose.id), '无效姿势引用')
      reads.push('asset:' + pose.id)
    } else {
      const bones = posePreset(JSON.stringify(pose.bones))
      if (entry.poseRigId) registeredPreset(item, bones, true, context)
    }
  }
  const doc = animation(props.animationTracks)
  for (const action of doc?.actions ?? []) reads.push('action:' + action.id)
  for (const track of doc?.tracks ?? []) {
    ensure(
      !('locked' in track && track.locked) &&
        (track.kind === 'object' || model),
      '动画轨道锁定或不兼容',
    )
    for (const strip of track.strips) {
      ensure(!('locked' in strip && strip.locked), '动画块已锁定')
      if (!strip.baked && track.kind !== 'object') {
        const catalog = context?.animationCatalog
        const clip = catalog?.clips.get(strip.assetId)
        ensure(
          model &&
            catalog &&
            clip &&
            (clip.rig === catalog.modelRigs.get(model) ||
              hasBoneMapping(index.project, model, strip.assetId)) &&
            strip.sourceOutMs <= clip.durationMs,
          '动作未登记或骨架不匹配',
        )
      }
    }
  }
  const curves = native(index, item)
  if (entry.poseRigId)
    for (const curve of curves) {
      if (curve.property !== 'pose') continue
      for (const key of curve.keys)
        registeredPreset(item, pose(key.value), true, context)
    }
  return curves
}

export function duplicateSnapshot(
  index: SceneIndex,
  item: Item,
  uid: string,
  key: string,
  context?: SharedDomainContext,
): SharedChange {
  const reads: string[] = []
  inspect(index, item, reads, context)
  ensure(!index.objects.Placements.locked, '对象注册表已锁定')
  const entry = structuredClone(item.entry)
  if (entry.libraryEntryId)
    ensure(
      context?.models?.size &&
        (context.models.has(entry.libraryEntryId) ||
          projectModels(index.project).some(
            (m) => m.entry.id === entry.libraryEntryId,
          )),
      '模型资源未登记',
    )
  ensure(
    !/^(camera|path|anchor|collection|scene|property):/.test(uid),
    '保留的对象标识',
  )
  const embedded = 'embedded:' + uid
  ensure(
    ![...index.items.values()].some((other) => other.skeleton === embedded),
    '骨架标识冲突',
  )
  entry.key = key
  delete entry.materialId
  delete entry.skeletonId
  if (entry.procedural) {
    delete entry.uid
    entry.procedural = {schema: 1, uid}
  } else entry.uid = uid
  const created = [
    'object:' + uid,
    ...channels({
      ...item,
      uid,
      mesh: embedded,
      material: embedded,
      skeleton: embedded,
    }),
    ...records(item, uid),
  ]
  const state = update(index, {
    ...index.objects,
    [key]: structuredClone(item.props),
    Placements: {
      ...index.objects.Placements,
      list: JSON.stringify([...index.entries, entry]),
    },
  })
  const scene = state.sheetsById.Scene
  if (scene.sequence && Object.hasOwn(index.tracks, item.key)) {
    scene.sequence = {
      ...scene.sequence,
      tracksByObject: {
        ...index.tracks,
        [key]: structuredClone(index.tracks[item.key]),
      },
    }
    created.push('sequence:' + key)
  }
  if (index.sources.get(item)?.length) {
    // Re-index with the new owner before evaluating. This also checks that
    // the persisted key/UID pairs and the complete dependency graph agree.
    const next = readScene(state)
    const copy = next.items.get(uid)
    ensure(
      copy?.solid && copy.operations.includes('duplicate'),
      '副本的修改器依赖失效',
    )
    created.push('binding:' + uid)
    driverResources(next, [key], reads, [])
    evaluateSnapshot(next, copy)
  }
  return {
    state,
    reads,
    writes: ['scene:registry', ...created],
    created,
    exclusive: true,
  }
}

export function pasteSnapshot(
  index: SceneIndex,
  target: Item,
  args: readonly unknown[],
  context?: SharedDomainContext,
): SharedChange {
  const [uid, from, to] = args
  const source = index.items.get(String(uid))
  ensure(source && source !== target, '无效快照来源')
  const length = index.scene.sequence?.length ?? 0
  ensure(
    typeof from === 'number' &&
      typeof to === 'number' &&
      from <= length &&
      to <= length,
    '无效时间',
  )
  const reads: string[] = []
  const writes = channels(target)
  const sourceCurves = inspect(index, source, reads, context)
  const targetCurves = inspect(index, target, reads, context)
  const a = source.entry,
    b = target.entry
  ensure(
    !!source.solid === !!target.solid &&
      a.libraryEntryId === b.libraryEntryId &&
      a.assetId === b.assetId &&
      a.primitive === b.primitive &&
      a.poseRigId === b.poseRigId &&
      JSON.stringify(a.materialSlots) === JSON.stringify(b.materialSlots),
    '快照模板不兼容',
  )
  for (const item of [source, target]) {
    checkMaterials(
      item.props.materialOverrides,
      context,
      item.solid ? undefined : item.entry.materialSlots ?? [],
    )
    if (item.solid) evaluateSnapshot(index, item)
  }
  const props = structuredClone(source.props)
  const [x, y, z] = source.position
  props.position = {x, y, z}
  for (const curve of sourceCurves) {
    const {keys, property} = curve
    if (curve.property === 'pose') {
      const next = keys.findIndex((k) => k.position > from)
      if (next < 1) props.pose = keys[next === 0 ? 0 : keys.length - 1].value
      else {
        const left = keys[next - 1],
          right = keys[next]
        const weight = sampleNumericKeys(
          [
            {...left, value: 0},
            {...right, value: 1},
          ],
          from,
        )
        props.pose = serializeCustomPose(
          mixPoseBones(pose(left.value)!, pose(right.value)!, weight),
        )
      }
      continue
    }
    const {axis} = curve
    const sample = sampleNumericKeys(keys, from)
    ensure(
      validSequenceValue('transform_key', property + '.' + axis, sample),
      '无效插值',
    )
    const base = props[property]
    props[property] = {...(fields(base) ? base : {}), [axis]: sample}
  }
  const objects = {...index.objects, [target.key]: props}
  // Never silently change another placement through a shared resource.
  for (const other of index.items.values()) {
    if (other === target) continue
    const same = (key: string) =>
      JSON.stringify(props[key]) === JSON.stringify(target.props[key])
    if (other.mesh === target.mesh)
      ensure(same('modelingDocument') && same('modelingParams'), '请先分离网格')
    if (other.material === target.material)
      ensure(same('materialOverrides'), '共享材质不可覆盖')
    if (other.skeleton === target.skeleton)
      ensure(
        [
          'pose',
          'defaultPose',
          'animationTracks',
          'gestureL',
          'gestureR',
        ].every(same),
        '共享骨架不可覆盖',
      )
  }
  const state = update(index, objects)
  const scene = state.sheetsById.Scene
  if (targetCurves.length && scene.sequence) {
    const doc = animation(props.animationTracks)
    let tracks = index.tracks
    for (const curve of targetCurves) {
      const {property, keys} = curve
      const old = keys.find((k) => k.position === to)
      let keyId = 'paste-' + to
      const ids = new Set<string>(keys.map((k) => k.id))
      while (ids.has(keyId)) keyId += '-'
      const write = (text: string, path: string, value: unknown) => {
        ensure(
          typeof value === 'number' || typeof value === 'string',
          '无效属性值',
        )
        const command = {
          text,
          line: 1,
          column: 1,
          options: new Map(),
          args: old
            ? ['key', path, old.id, value]
            : ['add_key', path, keyId, to, value],
        }
        tracks = editSequence(
          {...index, tracks},
          target.key,
          command,
          target.uid,
          false,
        ).state.sheetsById.Scene.sequence.tracksByObject
      }
      if (curve.property === 'pose') {
        ensure(
          ![...index.items.values()].some(
            (i) => i !== target && i.skeleton === target.skeleton,
          ),
          '共享骨架不可覆盖',
        )
        write('pose_key', 'pose', props.pose)
        if (Object.hasOwn(target.props, 'pose')) props.pose = target.props.pose
        else delete props.pose
        continue
      }
      const {axis} = curve
      ensure(
        !doc?.tracks.some(
          (t) =>
            t.kind === 'object' &&
            t.strips.some((s) => ownsTransformAxis(s, curve)),
        ),
        '重复驱动变换',
      )
      const base = props[property]
      const value =
        (fields(base) ? base[axis] : undefined) ??
        (property === 'scale' ? 1 : 0)
      write('transform_key', property + '.' + axis, value)
      const kept = fields(base) ? {...base} : {}
      delete kept[axis]
      const original = target.props[property]
      if (fields(original) && Object.hasOwn(original, axis))
        kept[axis] = original[axis]
      if (Object.keys(kept).length) props[property] = kept
      else delete props[property]
    }
    scene.sequence = {...scene.sequence, tracksByObject: tracks}
    writes.push('sequence:' + target.key)
  }
  driverResources(index, [target.key], reads, writes)
  // Studio pastes local channels into the existing hierarchy. Rebuild and
  // evaluate the destination graph, including live operands, before publishing.
  const next = readScene(state)
  const pasted = next.items.get(target.uid)!
  if (pasted.entry.parentUid) placementWorld(next, pasted, true)
  if (next.sources.get(pasted)?.length) evaluateSnapshot(next, pasted)
  driverResources(next, [target.key], reads, writes)
  for (const owner of next.items.values()) {
    if (!writes.includes('mesh:' + owner.mesh) || owner === pasted) continue
    if (next.sources.get(owner)?.length) {
      ensure(!owner.props.locked, '修改器目标已锁定')
      evaluateSnapshot(next, owner)
    }
  }
  const before = new Set(records(target, target.uid)),
    after = new Set(records(source, target.uid))
  const previous = animation(target.props.animationTracks)
  const orphaned = new Set(previous?.actions?.map((action) => action.id))
  if (orphaned.size)
    for (const owner of next.items.values()) {
      for (const action of animation(owner.props.animationTracks)?.actions ??
        [])
        orphaned.delete(action.id)
    }
  for (const id of orphaned) before.add('action:' + id)
  writes.push(...before, ...after)
  return {
    state,
    reads,
    writes,
    exclusive: true,
    created: [...after].filter((k) => !before.has(k)),
    removed: [...before].filter((k) => !after.has(k)),
  }
}
