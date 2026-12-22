import {renameTrack} from '../animationStrips/renameTrack'
import {editRepair, assertQuarantine} from './assetHealth'
import {editBoneMapping} from './boneMapping'
import {
  editRuntime,
  runtimeCatalog,
  validateRuntimeBindings,
} from './runtimeExtensions'
import {animatedDimension, initialSize, dimensions} from '../modeling/document'
import {pasteSceneSnapshot, withSnapshotTargets} from './domainSceneSnapshot'
import {bakeAnimation} from './domainBake'
import {convertTransform} from './domainTransformConversion'
import {editContact} from './domainContact'
import {editPoseTimeline} from './domainPoseTimeline'
import {
  applyPosePreset,
  posePreset,
  poseRestore,
  registeredPreset,
} from './domainPosePreset'
import {serializeCustomPose} from '../poseMode/poseValue'
import {editBoneAnimation} from './domainBoneAnimation'
import {editTree} from './domainTree'
import {
  applyTransition,
  transitionInputs,
} from '../animationTools/transitionStructure'
import {forgetOverrides, forgetScene} from './domainForget'
import {editLength} from './domainLength'
import {editCollection} from './domainOutline'
import {setDisplayName} from './domainReferences'
import {DEFAULT_ANCHOR_POSITION, reparentAnchor} from './domainAnchor'
import {editLibraryAsset, catalogContext, projectAssets} from './domainAssets'
import {solidImportOps} from './importTransport'
import {encode, type BooleanOp} from '../modeling/document'
import {
  maxTransactionEdits,
  maxTransactionSourceUnits,
  maxTransactionUploadBytes,
} from './transactionLimits'
import type {SharedEdit, SharedChange, SharedStatus} from './shared'
import {
  readScene,
  batchSceneReader,
  fields,
  update,
  type Item,
  type SceneIndex,
} from './domainScene'
import {
  validateEdit,
  transformProperties,
  sharedCapabilities,
  sharedModelingOperations,
  sharedOperation,
  ensure,
} from './domainPipe'
import {
  animation,
  actionInverseEdit,
  createAction,
  removeStrip,
  editAnimation,
  forkAction,
  pose,
  sharedActionDocuments,
} from './domainAnimation'
import {findAnimationStrip} from '../animationStrips/model'
import {
  composePose,
  editLimitedPose,
  hasSharedIK,
  mirrorPose,
  solvePose,
} from './domainIK'
import {
  applyStack,
  combineSolids,
  resolveModelingInputs,
  editSolid,
  hasSharedModeling,
  evaluatePart,
  sameSolid,
} from './domainModeling'
import {driverResources} from './domainDrivers'
import {editPath, pathPoints, pathSample, pathTransform} from './domainPath'
import {canDeleteResource, changeRegistry} from './domainRegistry'
import {editGesture} from './domainGesture'
import {editProperty, propertyCommand, propertyTargets} from './domainProperty'
import {editSequence} from './domainSequence'
import {editPathClip} from './domainPathClip'
import {editCamera} from './domainCamera'
import {pasteSnapshot} from './domainSnapshot'
import {pasteObject} from './domainClipboard'
import {editParent, placementWorld} from './domainParent'
import {
  editTexture,
  materialSlot,
  materialTextureReads,
  type SharedDomainContext,
} from './domainTexture'
import {structure} from './domainStructure'

export {
  sharedCapabilities,
  sharedModelingOperations,
  sharedOperation,
} from './domainPipe'
export {
  configureSharedTextures,
  type SharedDomainContext,
} from './domainTexture'
export {upgradeSharedScene} from './domainScene'
export {configureSharedModeling} from './domainModeling'
export {configureSharedIK} from './domainIK'
export type {SharedRig} from './domainIK'
export {sharedRigFromGlb} from './domainAssets'

// Status is polled frequently. Do not decode GLBs or copy geometry here.
export function hasProjectAnimations(
  state: unknown,
  context?: SharedDomainContext,
) {
  const catalog = context?.animationCatalog
  let models = !!catalog?.modelRigs.size
  let clips = !!catalog?.clips.size
  if (models && clips) return true
  if (!context?.models?.size) return false
  for (const {entry} of projectAssets(state)) {
    if (entry.kind === 'model' && entry.boneCount) models = true
    if (entry.kind === 'animation') clips = true
    if (models && clips) return true
  }
  return false
}

export function sharedRuntimeCapabilities(
  context?: SharedDomainContext,
  grant?: SharedStatus['access']['grant'],
) {
  // Only advertise target names. Property schemas, validators and asset
  // catalogs remain authoritative on the host.
  const propertyKeys = Array.from(context?.properties?.keys() ?? []).filter(
    (key) =>
      !grant ||
      ((grant.operations.includes('*') ||
        grant.operations.includes('property')) &&
        (grant.resources.includes('*') ||
          [
            'object:property:' + key,
            'property:' + key,
            'sequence:' + key,
          ].every((resource) => grant.resources.includes(resource)))),
  )
  return {
    ...(context?.runtime &&
      (!grant ||
        grant.operations.includes('*') ||
        grant.operations.includes('runtime_extension')) && {
        runtimeCatalog: [...runtimeCatalog(context)],
      }),
    modeling: hasSharedModeling(),
    ik: hasSharedIK(),
    ...(propertyKeys.length ? {propertyKeys} : {}),
  }
}

export function sharedTargets(
  state: unknown,
  context?: SharedDomainContext,
  propertyKeys?: readonly string[],
) {
  try {
    const index = readScene(state)
    const placements = [...index.items.values()]
      .filter((item) => item.operations.length)
      .map(({uid, key, position, operations}) => ({
        uid,
        key,
        position,
        operations,
      }))
    return [
      ...placements,
      ...withSnapshotTargets([
        ...sceneResourceTargets(index),
        ...propertyTargets(index, context, propertyKeys),
      ]),
    ]
  } catch {
    return []
  }
}

function sceneResourceTargets(index: SceneIndex) {
  const targets = []
  for (const [type, keys] of [
    ['path', index.paths],
    ['camera', index.cameras],
    ['anchor', index.anchors],
  ] as const)
    for (const key of keys) {
      if (type === 'path' && index.drivers.unknownPathBindings) continue
      const uid = type + ':' + key
      if (
        uid.length > 256 ||
        index.items.has(uid) ||
        index.drivers.invalid.has(key)
      )
        continue
      const props = index.objects[key] ?? {}
      if (props.locked) continue
      try {
        if (type === 'path') pathPoints(props.points)
        const {x, y, z} =
          type !== 'path'
            ? {
                ...(type === 'anchor'
                  ? DEFAULT_ANCHOR_POSITION
                  : {x: 8, y: 3, z: 8}),
                ...(fields(props.position) ? props.position : {}),
              }
            : pathTransform(props).position
        ensure(
          typeof x === 'number' &&
            typeof y === 'number' &&
            typeof z === 'number' &&
            [x, y, z].every(Number.isFinite),
          '无效场景资源位置',
        )
        const position: [number, number, number] = [x, y, z]
        const operations: string[] = [type]
        if (
          type === 'anchor' &&
          (props.parent || Object.hasOwn(index.tracks, key))
        )
          operations.length = 0
        if (type === 'anchor' && !Object.hasOwn(index.tracks, key))
          operations.push('anchor_parent')
        if (index.writableOutline) operations.push('display_name')
        if (!operations.length) continue
        if (canDeleteResource(index, type, key))
          operations.push(type + '_delete')
        targets.push({uid, key, position, operations})
      } catch {
        continue
      }
    }
  return targets
}

function editSceneResource(
  index: SceneIndex,
  uid: string,
  op: ReturnType<typeof validateEdit>,
  readBatch: typeof readScene,
  context?: SharedDomainContext,
): SharedChange {
  const [field] = op.args
  const type = op.text
  ensure(type === 'path' || type === 'camera', '无效场景资源类型')
  const target = sceneResourceTargets(index).find(
    (item) => item.uid === uid && item.operations.includes(type),
  )
  ensure(target, '场景资源不支持此操作')
  const {key} = target
  const reads: string[] = []
  const writes = [type + ':' + key]
  const sequence =
    propertyCommand(op) ||
    ['key', 'move_key', 'paste_key', 'add_key', 'delete_key', 'curve'].includes(
      String(field),
    )
  const property = String(sequence ? op.args[1] : field)
  const axis = transformProperties.includes(property)
  const props = index.objects[key] ?? {}
  const track = index.tracks[key]
  const animated = fields(track) ? track.trackIdByPropPath : undefined
  const driven = (name: string) =>
    fields(animated) && Object.hasOwn(animated, JSON.stringify(name.split('.')))
  let canRestore = true
  if (axis) {
    const group = property.split('.')[0]
    canRestore = !driven(group)
    if (field !== 'delete_key') ensure(canRestore, '变换属性已受动画驱动')
    if (type === 'camera') {
      const follows = props.pathKey || driven('pathKey')
      canRestore =
        canRestore &&
        (group === 'position'
          ? !follows
          : !props.aimTarget &&
            !driven('aimTarget') &&
            !(follows && (props.pathOrient || driven('pathOrient'))))
      if (field !== 'delete_key')
        ensure(canRestore, '摄像机变换已受路径或目标驱动')
    }
  }
  if (sequence) {
    driverResources(index, [key], reads, writes)
    writes.push('sequence:' + key)
    return {
      ...(propertyCommand(op)
        ? editProperty(index, key, uid, op, reads)
        : editSequence(index, key, op, uid, canRestore)),
      reads,
      writes,
      exclusive: false,
    }
  }
  const storedField =
    type === 'path' && property !== 'progress' && !axis ? 'points' : property
  ensure(!driven(storedField), '静态属性受原生关键帧驱动')
  driverResources(index, [key], reads, writes)
  let next: Record<string, unknown>
  if (axis) {
    const [group, component] = property.split('.')
    const previous = props[group] ?? {}
    ensure(
      fields(previous) && Object.values(previous).every(Number.isFinite),
      '无效变换组件',
    )
    next = {...props, [group]: {...previous, [component]: op.args[1]}}
  } else
    next =
      type === 'path'
        ? editPath(props, op)
        : editCamera(index, key, op, context)
  if (
    type === 'path' &&
    storedField !== 'progress' &&
    (pathPoints(next.points).length > 1 || index.drivers.consumers.has(key))
  )
    pathSample(next)
  if (type === 'camera' && (field === 'pathKey' || field === 'aimTarget'))
    writes.push('binding:' + uid)
  const state = update(index, {...index.objects, [key]: next})
  driverResources(readBatch(state), [key], reads, writes)
  if (
    type === 'path' &&
    storedField === 'points' &&
    typeof props.points === 'string'
  ) {
    const previous = {
      uid,
      source: 'target | path("points",' + JSON.stringify(props.points) + ')',
    }
    try {
      validateEdit(previous)
      if (
        pathPoints(props.points).length > 1 ||
        index.drivers.consumers.has(key)
      )
        pathSample(props)
      return {
        state,
        reads,
        writes,
        exclusive: false,
        inverse: [previous],
        reversibleObjects: true,
      }
    } catch {
      // A legacy path that exceeds the command budget or has no valid
      // sampler can still be repaired, but is a history boundary.
      return {state, reads, writes, exclusive: false}
    }
  }
  return {state, reads, writes, exclusive: false, reversibleObjects: true}
}

function applyOne(
  state: unknown,
  edit: SharedEdit,
  context: SharedDomainContext | undefined,
  readBatch: typeof readScene,
  standalone: boolean,
): SharedChange {
  const op = validateEdit(edit)
  if (!standalone)
    ensure(
      !['repair_asset', 'runtime_extension'].includes(op.text),
      'Runtime and repair requests require a separate transaction',
    )
  const {text, args} = op
  if (edit.upload !== undefined)
    ensure(text === 'modeling' || text === 'import_asset', '无效导入操作')
  const {uid} = edit
  const index = readBatch(state)
  if (text === 'runtime_extension')
    return editRuntime(index, uid, String(args[0]), context)
  if (text === 'repair_asset' || text === 'map_bones') {
    if (text === 'map_bones')
      ensure(context?.models?.size, 'Missing model catalog')
    return text === 'repair_asset'
      ? editRepair(index, uid, String(args[0]), context)
      : editBoneMapping(index, uid, String(args[0]), context)
  }
  context = catalogContext(state, context)
  if (['import_asset', 'rename_asset', 'delete_asset'].includes(text)) {
    ensure(context?.models?.size, 'Missing model catalog')
    return editLibraryAsset(index, edit, text, args)
  }
  if (text === 'property') {
    const key = uid.slice('property:'.length)
    const reads = ['object:' + uid]
    return {
      ...editProperty(index, key, uid, op, reads, context),
      reads,
      writes: ['sequence:' + key, uid],
      exclusive: false,
    }
  }
  if (text === 'forget_scene') return forgetScene(index)
  if (text === 'forget_object')
    return forgetOverrides(index, uid, String(args[0]))
  if (text === 'tree_layout') return editTree(index, args)
  if (text === 'sequence_length') return editLength(index, uid, op)
  if (text === 'collection') return editCollection(index, uid, op)
  if (
    text === 'anchor_delete' ||
    text === 'path_delete' ||
    text === 'camera_delete'
  ) {
    ensure(
      sceneResourceTargets(index).some(
        (target) => target.uid === uid && target.operations.includes(text),
      ),
      '场景资源不可删除',
    )
    return changeRegistry(index, uid, op)
  }
  if (
    text === 'anchor_create' ||
    text === 'path_create' ||
    text === 'camera_create'
  )
    return changeRegistry(index, uid, op)
  if (text === 'path' || text === 'camera')
    return editSceneResource(index, uid, op, readBatch, context)
  const item = index.items.get(uid)
  if (text === 'display_name') {
    const target =
      item ?? sceneResourceTargets(index).find((entry) => entry.uid === uid)
    ensure(target && target.operations.includes(text), '不支持显示名')
    const key = target.key
    const objects = {...index.objects}
    const previous = setDisplayName(objects, key, String(args[0]))
    return {
      state: update(index, objects),
      reads: ['object:' + uid],
      writes: ['outline:' + uid],
      exclusive: false,
      inverse: [
        {
          uid,
          source: 'target | display_name(' + JSON.stringify(previous) + ')',
        },
      ],
    }
  }
  if (text === 'anchor_parent') {
    const target = sceneResourceTargets(index).find(
      (entry) => entry.uid === uid && entry.operations.includes(text),
    )
    ensure(target, '无效锚点')
    const {key} = target
    const reads: string[] = []
    const writes = [uid, 'binding:' + uid]
    driverResources(index, [key], reads, writes)
    const state = update(index, {
      ...index.objects,
      [key]: reparentAnchor(
        index,
        uid,
        String(args[0]),
        context,
        Number(args[1] ?? 0),
      ),
    })
    driverResources(readBatch(state), [key], reads, writes)
    return {state, reads, writes, exclusive: false}
  }
  if (text === 'anchor') {
    const target = sceneResourceTargets(index).find(
      (entry) => entry.uid === uid && entry.operations.includes(text),
    )
    ensure(target, '无效锚点')
    const {key} = target
    const props = index.objects[key] ?? {}
    const position = props.position ?? {}
    ensure(
      fields(position) && Object.values(position).every(Number.isFinite),
      '无效锚点位置',
    )
    const reads: string[] = []
    const writes = [uid]
    driverResources(index, [key], reads, writes)
    return {
      state: update(index, {
        ...index.objects,
        [key]: {
          ...props,
          position: {...position, [String(args[0]).slice(-1)]: args[1]},
        },
      }),
      reads,
      writes,
      exclusive: false,
    }
  }
  if (text === 'bake_animation') {
    ensure(item && item.operations.includes(text), '对象不可烘焙')
    return bakeAnimation(index, item, args[0], context)
  }
  if (text === 'remove_strip') {
    ensure(item && item.operations.includes(text), '对象无法移除动画块')
    const change = removeStrip(index, item, String(args[0]))
    const reads = ['object:' + uid, 'binding:' + uid, 'transform:' + uid]
    const writes = [change.trackKey, ...change.removed]
    if (change.strip.actionId) writes.push('action:' + change.strip.actionId)
    if (!change.strip.baked) reads.push('asset:' + change.strip.assetId)
    if (change.bone) writes.push('skeleton:' + item.skeleton, 'pose:' + uid)
    if (index.drivers.consumers.has(item.key))
      driverResources(index, [item.key], reads, writes)
    return {
      state: update(index, {...index.objects, [item.key]: change.props}),
      reads,
      writes,
      removed: change.removed,
      exclusive: true,
    }
  }
  if (text === 'pack_transform' || text === 'unpack_transform') {
    ensure(
      item && item.operations.includes(text),
      '对象存在其他驱动或不支持变换转换',
    )
    return convertTransform(index, item, op)
  }
  if (
    text === 'insert_strip' ||
    text === 'add_bone_track' ||
    text === 'remove_bone_track'
  ) {
    ensure(item && item.operations.includes(text), '对象不支持骨骼动画')
    return editBoneAnimation(index, item, op, context)
  }
  if (text === 'action_create') {
    ensure(item && item.operations.includes(text), '对象不可新增动作')
    const change = createAction(index, item, op)
    const reads = ['object:' + uid, 'binding:' + uid, 'transform:' + uid]
    const writes = [
      ...change.created,
      'track:' + JSON.stringify([uid, change.trackId]),
    ]
    if (change.bone) writes.push('skeleton:' + item.skeleton, 'pose:' + uid)
    if (index.drivers.consumers.has(item.key))
      driverResources(index, [item.key], reads, writes)
    return {
      state: update(index, {
        ...index.objects,
        [item.key]: {...item.props, animationTracks: change.raw},
      }),
      reads,
      writes,
      created: change.created,
      exclusive: true,
    }
  }
  if (text === 'paste_snapshot') {
    if (!item)
      return pasteSceneSnapshot(
        index,
        uid,
        args,
        withSnapshotTargets([
          ...sceneResourceTargets(index),
          ...propertyTargets(index, context),
        ]),
        context,
      )
    return pasteSnapshot(index, item, args, context)
  }
  if (text === 'parent') {
    ensure(item && item.operations.includes(text), '对象不支持层级变换')
    return editParent(index, item, String(args[0]))
  }
  if (sharedCapabilities[text as keyof typeof sharedCapabilities] === 'scene')
    return structure(index, uid, item, op, context)
  ensure(item && item.operations.includes(text), '对象不可编辑或依赖未验证')
  if (text === 'rename_track') {
    const [id, name] = args.map(String)
    const {key, props} = item
    const field = id ? 'animationTracks' : 'characterPathClips'
    const raw = props[field]
    ensure(
      typeof raw === 'string' && (id || item.operations.includes('path_clip')),
      '轨道不可编辑',
    )
    const {previous, value} = renameTrack(raw, id, name)
    return {
      state: update(index, {
        ...index.objects,
        [key]: {...props, [field]: value},
      }),
      reads: ['object:' + uid],
      writes: [id ? 'track:' + JSON.stringify([uid, id]) : 'binding:' + uid],
      exclusive: false,
      inverse: [
        {
          uid,
          source:
            'target | rename_track(' +
            JSON.stringify(id) +
            ',' +
            JSON.stringify(previous) +
            ')',
        },
      ],
    }
  }
  if (text === 'gesture') return editGesture(index, item, op, context)
  if (text === 'paste_object')
    return pasteObject(index, item, String(args[0]), context)
  if (text === 'modeling_key') {
    const [action, property, id, at, value] = args
    const field = dimensions.find((k) => property === 'modelingParams.' + k)
    ensure(
      item.solid && field && animatedDimension(item.solid.shape, field),
      '尺寸通道不可动画',
    )
    const candidate =
      action === 'key'
        ? at
        : action === 'set' || action === 'make_static'
          ? id
          : action === 'reset'
            ? initialSize[field]
            : action === 'add_key' || action === 'paste_key'
              ? value
              : undefined
    if (typeof candidate === 'number') {
      evaluatePart({
        ...item.solid,
        size: {...item.solid.size, [field]: candidate},
      })
    }
    const reads = [
      'object:' + uid,
      'mesh:' + item.mesh,
      'modifiers:' + item.mesh,
    ]
    const writes = ['sequence:' + item.key, 'dimensions:' + uid]
    return {
      ...(propertyCommand(op)
        ? editProperty(index, item.key, uid, op, reads, context)
        : editSequence(index, item.key, op, uid)),
      reads,
      writes,
      exclusive: false,
    }
  }
  if (text === 'transform_key') {
    const reads: string[] = []
    const writes = ['sequence:' + item.key, 'transform:' + uid]
    driverResources(index, [item.key], reads, writes)
    return {
      ...(propertyCommand(op)
        ? editProperty(index, item.key, uid, op, reads)
        : editSequence(index, item.key, op, uid)),
      reads,
      writes,
      exclusive: false,
    }
  }
  if (text === 'pose_contact') return editContact(index, item, op)
  if (
    text === 'pose_clear' ||
    text === 'pose_key' ||
    text === 'pose_default' ||
    text === 'pose_discard'
  )
    return editPoseTimeline(index, item, op, context)
  if (text === 'path_clip' || text === 'path_orientation')
    return editPathClip(index, item, op)
  if (text === 'texture') return editTexture(index, item, op, context)
  const {key, props, mesh, material, skeleton} = item
  const objects = {...index.objects}
  const reads = ['object:' + uid],
    writes: string[] = []
  let inverse: SharedEdit[] | undefined
  const all = [...index.items.values()]
  const transform = 'transform:' + uid
  const inspected = new Set<Item>()
  function geometry(target: Item) {
    reads.push(
      'object:' + target.uid,
      'transform:' + target.uid,
      'mesh:' + target.mesh,
      'modifiers:' + target.mesh,
    )
  }
  function dependencies(target: Item, visiting: Set<Item>) {
    ensure(!visiting.has(target), '修改器循环引用')
    if (inspected.has(target)) return
    visiting.add(target)
    const parent = index.parents.get(target)
    if (parent) {
      reads.push(
        'object:' + parent.uid,
        'transform:' + parent.uid,
        'binding:' + target.uid,
      )
      dependencies(parent, visiting)
    }
    for (const source of index.sources.get(target) ?? []) {
      geometry(source)
      dependencies(source, visiting)
    }
    visiting.delete(target)
    inspected.add(target)
  }
  function geometryConsumers(roots: Item[]) {
    const seen = new Set(roots)
    const pending = [...roots]
    for (const owner of pending) {
      if (index.sources.get(owner)?.length) {
        reads.push('modifiers:' + owner.mesh)
        writes.push('mesh:' + owner.mesh)
      }
      dependencies(owner, new Set())
      for (const child of index.children.get(owner) ?? []) {
        reads.push('object:' + child.uid, 'binding:' + child.uid)
        writes.push('transform:' + child.uid)
        if (seen.has(child)) continue
        seen.add(child)
        pending.push(child)
      }
      for (const consumer of index.consumers.get(owner) ?? []) {
        geometry(consumer)
        writes.push('mesh:' + consumer.mesh)
        if (seen.has(consumer)) continue
        seen.add(consumer)
        pending.push(consumer)
      }
    }
  }
  if (text === 'position' || text === 'rotate' || text === 'scale') {
    const field = text === 'rotate' ? 'rotation' : text
    const factor = text === 'rotate' ? Math.PI / 180 : 1
    const selected = String(op.options.get('axes') ?? 'xyz')
    const previous = props[field]
    const old =
      text === 'position'
        ? item.position
        : ['x', 'y', 'z'].map(
            (axis) =>
              Number(
                (fields(previous) ? previous[axis] : undefined) ??
                  (text === 'scale' ? 1 : 0),
              ) / factor,
          )
    const axes = ['x', 'y', 'z'] as const
    const original = fields(previous) ? previous : {}
    const missing = axes
      .filter(
        (axis) => selected.includes(axis) && !Object.hasOwn(original, axis),
      )
      .join('')
    const inherit = String(op.options.get('inherit') ?? '')
    const values: Record<string, unknown> = {...original}
    for (const [i, axis] of [...selected].entries())
      values[axis] = Number(args[i]) * factor
    ensure(
      [...inherit].every((axis) => selected.includes(axis)),
      '无效继承轴',
    )
    for (const axis of axes) {
      if (!inherit.includes(axis)) continue
      const fallback =
        text === 'position'
          ? item.entry.position[axis]
          : text === 'scale'
            ? 1
            : 0
      ensure(values[axis] === fallback, '继承轴值与默认值不一致')
      delete values[axis]
    }
    // Preserve sparse authored channels instead of turning inherited values
    // into permanent overrides when undoing the first transform.
    const reset = missing ? ',inherit=' + JSON.stringify(missing) : ''
    const prior = old.filter((_, i) => selected.includes(axes[i])).join(',')
    const mask = selected === 'xyz' ? '' : ',axes=' + JSON.stringify(selected)
    inverse = [
      {uid, source: 'target | ' + text + '(' + prior + mask + reset + ')'},
    ]
    geometryConsumers([item])
    if (index.drivers.consumers.has(key) || props.animationContacts)
      driverResources(index, [key], reads, writes)
    writes.push(transform)
    const next = {...props}
    if (Object.keys(values).length) next[field] = values
    else delete next[field]
    objects[key] = next
  } else if (text === 'material') {
    const slot = materialSlot(item, op)
    const clear = (op.options.get('clear') ?? []) as string[]
    const scalars = [...op.options].filter(
      ([k]) => k !== 'slot' && k !== 'clear',
    )
    const changed = new Set([
      ...(args.length ? ['color'] : []),
      ...clear,
      ...scalars.map(([key]) => key),
    ])
    const candidates = new Set<string>()
    writes.push('material:' + material)
    for (const owner of all.filter((other) => other.material === material)) {
      ensure(owner.operations.includes(text), '共享材质存在不可编辑的实例')
      ensure(materialSlot(owner, op) === slot, '共享材质槽不一致')
      const asset = owner.entry.assetId ?? owner.entry.libraryEntryId
      if (asset) reads.push('asset:' + asset)
      reads.push('object:' + owner.uid)
      reads.push(...materialTextureReads(owner))
      const overrides = owner.props.materialOverrides ?? {}
      ensure(fields(overrides), '无效材质')
      const body = overrides[slot] ?? {}
      ensure(fields(body), '无效材质槽')
      const values: Record<string, unknown> = {
        ...body,
        ...(args.length ? {color: args[0]} : {}),
        ...Object.fromEntries(scalars),
      }
      for (const name of clear) delete values[name]
      const next = {...overrides}
      if (Object.keys(values).length) next[slot] = values
      else delete next[slot]
      const props = {...owner.props}
      if (Object.keys(next).length) props.materialOverrides = next
      else delete props.materialOverrides
      objects[owner.key] = props

      // Keep just the touched fields. A shared operation cannot restore
      // divergent old values on distinct owners, or missing vs empty slots.
      const reset = [...changed].filter((k) => !Object.hasOwn(body, k))
      const restore = [
        ...(args.length ? [JSON.stringify(body.color ?? '')] : []),
        'slot=' + JSON.stringify(slot),
      ]
      for (const k of changed) {
        if (k !== 'color' && Object.hasOwn(body, k))
          restore.push(k + '=' + JSON.stringify(body[k]))
      }
      if (reset.length) restore.push('clear=' + JSON.stringify(reset))
      const emptyContainer =
        (Object.hasOwn(owner.props, 'materialOverrides') &&
          !Object.keys(overrides).length) ||
        (Object.hasOwn(overrides, slot) && !Object.keys(body).length)
      candidates.add(
        emptyContainer ? '' : 'target | material(' + restore.join(',') + ')',
      )
    }
    if (candidates.size === 1) {
      const [source] = candidates
      // Unsupported legacy scalar values remain a history boundary.
      if (source) {
        try {
          validateEdit({uid, source})
          inverse = [{uid, source}]
        } catch {
          inverse = undefined
        }
      }
    }
  } else if (
    text === 'fk' ||
    text === 'ik' ||
    text === 'pose_preset' ||
    text === 'mirror_pose'
  ) {
    const preset =
      text === 'pose_preset' && args[0] !== '' ? posePreset(args[0]) : undefined
    const prior = new Set<string | undefined>()
    const restoreFor = (owner: Item) => {
      if (owner.entry.poseRigId || owner.entry.rig)
        return poseRestore(owner.props.pose)
      const old = pose(owner.props.pose)
      return old ? JSON.stringify(JSON.stringify(old)) : undefined
    }
    for (const owner of all.filter((other) => other.skeleton === skeleton)) {
      ensure(owner.operations.includes(text), '共享骨架受动画驱动或不可编辑')
      reads.push(
        'object:' + owner.uid,
        'transform:' + owner.uid,
        'binding:' + owner.uid,
      )
      const asset = owner.entry.assetId ?? owner.entry.libraryEntryId
      if (asset) reads.push('asset:' + asset)
      writes.push('pose:' + owner.uid, 'skeleton:' + skeleton)
      if (text === 'pose_preset' && owner.entry.poseRigId) {
        const {props, restore} = registeredPreset(
          owner,
          preset,
          op.options.has('replace'),
          context,
        )
        objects[owner.key] = props
        prior.add(restore)
        continue
      }
      if (text === 'pose_preset') {
        if (op.options.has('replace')) {
          ensure(owner.entry.rig, '需要已登记的骨架')
          const old = pose(owner.props.pose)
          for (const name of [
            ...Object.keys(old ?? {}),
            ...Object.keys(preset ?? {}),
          ])
            ensure(Object.hasOwn(owner.entry.rig.parents, name), '骨骼未登记')
          const props = {...owner.props}
          if (preset) {
            ensure(Object.keys(preset).length <= 512, '无效骨骼数目')
            props.pose = serializeCustomPose(preset)
          } else {
            ensure(old, '没有可撤销的姿势')
            delete props.pose
          }
          objects[owner.key] = props
          prior.add(poseRestore(owner.props.pose))
          continue
        }
        ensure(preset, '需要已登记的骨架')
        const {value, restore} = applyPosePreset(
          pose(owner.props.pose)!,
          preset,
          owner.entry.rig?.parents,
        )
        objects[owner.key] = {...owner.props, pose: value}
        prior.add(restore && JSON.stringify(restore))
        continue
      }
      if (text === 'mirror_pose') {
        const {value} = mirrorPose(
          owner.props.pose,
          owner.entry.rig,
          String(args[0]) as 'swap' | 'leftToRight' | 'rightToLeft',
        )
        objects[owner.key] = {...owner.props, pose: value}
        prior.add(restoreFor(owner))
        continue
      }
      let next: string
      if (text === 'fk') {
        next = editLimitedPose(
          owner.props.pose,
          owner,
          op,
          op.options.get('limits') === true,
        )
      } else {
        const bones = composePose(owner.props.pose, owner.entry.rig)
        ensure(bones, '需要已有自定义姿势')
        next = solvePose(
          bones,
          owner,
          String(args[0]),
          args[1],
          op.options.get('mode') === 'fullbody',
          op.options.has('targets')
            ? JSON.parse(String(op.options.get('targets')))
            : [],
          op.options.get('rotation'),
          op.options.get('limits') === true,
        )
      }
      objects[owner.key] = {...owner.props, pose: next}
      prior.add(restoreFor(owner))
    }
    if (prior.size === 1) {
      const [raw] = prior
      if (raw) {
        const back = {
          uid,
          source: 'target | pose_preset(' + raw + ')',
        }
        try {
          validateEdit(back)
          inverse = [back]
        } catch {
          // An unrepresentable legacy pose remains a history boundary.
        }
      }
    }
  } else if (sharedModelingOperations.has(text)) {
    ensure(item.solid, '缺少几何文档')
    const owners = all.filter((other) => other.mesh === mesh)
    writes.push('mesh:' + mesh, 'modifiers:' + mesh)
    for (const owner of owners) {
      ensure(
        owner.operations.includes(text) &&
          owner.solid &&
          sameSolid(item.solid, owner.solid),
        '共享几何不一致',
      )
      reads.push('object:' + owner.uid, 'transform:' + owner.uid)
    }
    geometryConsumers(owners)
    const driven = owners.filter((owner) =>
      index.drivers.consumers.has(owner.key),
    )
    if (driven.length)
      driverResources(
        index,
        driven.map((owner) => owner.key),
        reads,
        writes,
      )
    let next
    if (text === 'boolean') {
      const tool = index.items.get(String(args[0]))
      ensure(
        tool?.solid && tool.mesh !== mesh && owners.length === 1,
        '需要两个不同且目标已独立化的实体',
      )
      geometry(tool)
      dependencies(tool, new Set())
      const source = op.options.get('linked')
        ? JSON.stringify([tool.key, tool.uid])
        : undefined
      next = combineSolids(
        item.solid,
        tool.solid,
        placementWorld(index, item).world,
        placementWorld(index, tool).world,
        args[1] as BooleanOp,
        source,
      )
    } else
      next =
        text === 'applyModifiers'
          ? applyStack(item.solid)
          : editSolid(
              item.solid,
              op,
              resolveModelingInputs(index, item, owners.length, (source) => {
                geometry(source)
                dependencies(source, new Set())
              }),
              edit.upload === undefined ? undefined : solidImportOps(edit),
            )
    const document = encode(next.shape)
    for (const owner of owners)
      objects[owner.key] = {
        ...owner.props,
        modelingDocument: document,
        modelingParams: next.size,
      }
  } else if (text === 'action_fork') {
    const length = index.scene.sequence?.length
    ensure(
      typeof length === 'number' && Number.isFinite(length) && length > 0,
      '无效动画时间轴',
    )
    const raw = props.animationTracks
    const doc = animation(raw)
    const stripId = String(op.options.get('strip'))
    const found = doc && findAnimationStrip(doc, stripId)
    ensure(found?.strip.actionId, '需要可编辑动作')
    const next = forkAction(raw, op)
    const afterDoc = animation(next)
    const after = afterDoc && findAnimationStrip(afterDoc, stripId)
    ensure(after?.strip.actionId, '动作分叉失败')
    const asset = item.entry.assetId ?? item.entry.libraryEntryId
    reads.push('object:' + uid, 'binding:' + uid, 'transform:' + uid)
    if (asset) reads.push('asset:' + asset)
    geometryConsumers([item])
    writes.push(
      'action:' + found.strip.actionId,
      'action:' + after.strip.actionId,
      'track:' + JSON.stringify([uid, found.track.id]),
      'clip:' + JSON.stringify([uid, stripId]),
      'object:' + uid,
    )
    if (found.track.kind !== 'object')
      writes.push('skeleton:' + skeleton, 'pose:' + uid)
    if (index.drivers.consumers.has(key))
      driverResources(index, [key], reads, writes)
    const back = actionInverseEdit(uid, raw, next, op)
    if (back) inverse = [back]
    objects[key] = {...props, animationTracks: next}
  } else if (text.startsWith('action_')) {
    const {action, references} = sharedActionDocuments(index, item, op)
    const length = index.scene.sequence?.length
    ensure(
      typeof length === 'number' && Number.isFinite(length) && length > 0,
      '无效动画时间轴',
    )
    writes.push('action:' + action.id)
    for (const {owner, doc, tracks, op: command} of references) {
      const {uid, key, props, skeleton} = owner
      const beforeRaw = props.animationTracks
      reads.push('object:' + uid, 'binding:' + uid, 'transform:' + uid)
      const asset = owner.entry.assetId ?? owner.entry.libraryEntryId
      if (asset) reads.push('asset:' + asset)
      geometryConsumers([owner])
      if (index.drivers.consumers.has(key))
        driverResources(index, [key], reads, writes)
      for (const {track, strip} of tracks) {
        writes.push(
          'track:' + JSON.stringify([uid, track.id]),
          'clip:' + JSON.stringify([uid, strip.id]),
        )
        if (!strip.baked) reads.push('asset:' + strip.assetId)
        if (track.kind !== 'object')
          writes.push('skeleton:' + skeleton, 'pose:' + uid)
      }
      const afterRaw = editAnimation(doc, command, length * 1000)
      if (owner.uid === item.uid) {
        const back = actionInverseEdit(uid, beforeRaw, afterRaw, command)
        inverse = back ? [back] : undefined
      }
      objects[key] = {
        ...props,
        animationTracks: afterRaw,
      }
    }
  } else {
    const doc = animation(props.animationTracks)
    const length = index.scene.sequence?.length
    ensure(
      doc &&
        typeof length === 'number' &&
        Number.isFinite(length) &&
        length > 0,
      '无效动画时间轴',
    )
    reads.push('binding:' + uid, transform)
    geometryConsumers([item])
    if (index.drivers.consumers.has(key))
      driverResources(index, [key], reads, writes)
    if (doc.tracks.some((track) => track.kind !== 'object')) {
      for (const owner of all.filter((other) => other.skeleton === skeleton)) {
        reads.push('object:' + owner.uid, 'binding:' + owner.uid)
        const asset = owner.entry.assetId ?? owner.entry.libraryEntryId
        if (asset) reads.push('asset:' + asset)
      }
    }
    for (const track of doc.tracks) {
      writes.push('track:' + JSON.stringify([uid, track.id]))
      if (track.kind !== 'object')
        writes.push('skeleton:' + skeleton, 'pose:' + uid)
      for (const strip of track.strips) {
        writes.push('clip:' + JSON.stringify([uid, strip.id]))
        if (strip.actionId) writes.push('action:' + strip.actionId)
        if (!strip.baked) reads.push('asset:' + strip.assetId)
      }
    }
    if (text === 'align_strips') {
      reads.push('scene:sequence')
      const [fromStripId, toStripId, blendMs, phaseMs, offset] = args
      const [x, y, z, yaw] = offset as number[]
      const plan = transitionInputs(doc, {fromStripId, toStripId, blendMs})
      const aligned = applyTransition(doc, plan, Number(phaseMs), {
        x,
        y,
        z,
        yaw,
      })
      ensure(aligned.incomingEndMs <= length * 1000 + 1e-6, '过渡超出时间轴')
      objects[key] = {...props, animationTracks: aligned.raw}
      return {
        state: update(index, objects),
        reads,
        writes,
        exclusive: false,
        ...(aligned.created
          ? {created: ['track:' + JSON.stringify([uid, aligned.created])]}
          : {}),
      }
    }
    objects[key] = {
      ...props,
      animationTracks: editAnimation(doc, op, length * 1000),
    }
  }
  return {
    state: update(index, objects),
    reads,
    writes,
    exclusive: false,
    inverse,
  }
}

export function applySharedEdits(
  state: unknown,
  edits: SharedEdit[],
  context?: SharedDomainContext,
): SharedChange {
  ensure(
    Array.isArray(edits) && edits.length && edits.length <= maxTransactionEdits,
    `事务需包含 1 至 ${maxTransactionEdits} 个操作`,
  )
  let sourceUnits = 0
  let uploadBytes = 0
  for (const edit of edits) {
    ensure(typeof edit?.source === 'string', '无效编辑来源')
    sourceUnits += edit.source.length
    ensure(sourceUnits <= maxTransactionSourceUnits, '事务源码超过大小预算')
    if (edit.upload !== undefined) {
      ensure(edit.upload instanceof Uint8Array, '无效上传')
      uploadBytes += edit.upload.byteLength
      ensure(uploadBytes <= maxTransactionUploadBytes, '事务上传超过大小预算')
    }
  }
  const original = state
  const reads = new Set<string>(),
    writes = new Set<string>()
  const created: string[] = [],
    removed: string[] = []
  let inverse: SharedEdit[] | undefined = []
  let exclusive = false
  const operations = edits.map((edit) => sharedOperation(edit))
  let reversibleObjects = supportsObjectSnapshot(operations)
  const effective = catalogContext(state, context)
  const readBatch = batchSceneReader(effective?.animationCatalog?.rigs)
  for (const [i, edit] of edits.entries()) {
    const change = applyOne(
      state,
      edit,
      effective,
      readBatch,
      edits.length === 1,
    )
    for (const key of change.reads) reads.add(key)
    for (const key of change.writes) writes.add(key)
    created.push(...(change.created ?? []))
    removed.push(...(change.removed ?? []))
    exclusive ||= change.exclusive
    if (
      (operations[i] === 'camera' || operations[i] === 'path') &&
      !change.reversibleObjects
    )
      reversibleObjects = false
    if (change.inverse) inverse?.unshift(...change.inverse)
    else inverse = undefined
    state = change.state
  }
  const finalIndex = readBatch(state)
  if (finalIndex.objects.Placements.runtime)
    validateRuntimeBindings(readBatch(original), finalIndex)
  if (
    !edits[0].uid.startsWith('asset:') ||
    validateEdit(edits[0]).text !== 'repair_asset'
  )
    assertQuarantine(original, state)
  for (const key of created) writes.add(key)
  for (const key of removed) writes.add(key)
  for (const key of writes) reads.delete(key)
  return {
    state,
    reads: [...reads].sort(),
    writes: [...writes].sort(),
    exclusive,
    ...(inverse ? {inverse} : {}),
    ...(created.length ? {created} : {}),
    ...(removed.length ? {removed} : {}),
    ...(reversibleObjects && !inverse ? {reversibleObjects: true} : {}),
  }
}

const objectSnapshotEdits = new Set([
  ...sharedModelingOperations,
  'makeIndependent',
  'anchor',
  'anchor_parent',
  'anchor_create',
  'anchor_delete',
  'camera',
  'camera_create',
  'camera_delete',
  'path',
  'path_create',
  'path_delete',
  'duplicate',
  'parent',
  'place_primitive',
  'place_model',
  'delete',
  'align_strips',
  'blend_track',
  'blend_strip',
  'add_bone_track',
  'remove_bone_track',
  'insert_strip',
  'move_strip',
  'remove_strip',
  'pack_transform',
  'unpack_transform',
  'bake_animation',
])
const objectRowEdits = new Set([
  ...objectSnapshotEdits,
  'position',
  'rotate',
  'scale',
  'material',
  'texture',
  'display_name',
  'property',
])

export function supportsObjectSnapshot(operations: string[]) {
  return (
    operations.some((operation) => objectSnapshotEdits.has(operation)) &&
    operations.every((operation) => objectRowEdits.has(operation))
  )
}

export function reversibleSharedChange(change: SharedChange): boolean {
  return (
    change.reversibleObjects === true ||
    (!!change.inverse?.length &&
      !change.exclusive &&
      !change.created?.length &&
      !change.removed?.length)
  )
}
