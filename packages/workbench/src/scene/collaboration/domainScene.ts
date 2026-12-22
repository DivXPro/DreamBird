import {projectModels, upgradeProjectModelSlots} from './domainAssets'
import type {SharedDomainContext} from './domainTexture'
import {slotHash} from '../materials/slotHash'
import {PRIMITIVE_KINDS} from '../primitives'
import {
  decode,
  animatedDimension,
  dimensions,
  initialSize,
  validSize,
  type Offset,
  type Solid,
} from '../modeling/document'
import {independent} from '../modeling/meshSources'
import type {StaticPosition} from './staticMove'
import {animation, pose} from './domainAnimation'
import {canRemoveEmptyBoneTrack} from '../animationStrips/model'
import {parse as parseContacts} from '../animationTools/contactData'
import {
  ensure,
  identifier,
  transformProperties,
  validSequenceValue,
} from './domainPipe'
import {parseCharacterPathTimeline} from '../characterPaths/timeline'
import {driverIndex} from './domainDrivers'
import {allowsStaticPathClips} from './domainPathClip'
import {
  assertAcyclic,
  modelBindings,
  nativeTrackValues,
  outlineTargets,
  registryKeys,
} from './domainReferences'
import type {SharedRig} from './domainIK'

type Fields = Record<string, unknown>
type Entry = {
  key: string
  uid?: string
  parentUid?: string
  assetId?: string
  loadAttempt?: number
  libraryEntryId?: string
  primitive?: string
  skeletonId?: string
  poseRigId?: string
  rig?: SharedRig
  materialId?: string
  materialSlots?: string[]
  textureId?: string
  position: Offset
  procedural?: {
    schema: number
    uid?: string
    sourceId?: string
    resourceId?: string
  }
}
type Project = {
  sheetsById: {
    Scene: {
      staticOverrides: {byObject: Record<string, Fields>}
      sequence?: {
        length?: number
        subUnitsPerUnit?: number
        type: string
        tracksByObject: Fields
      }
    }
  }
}
export type Item = {
  key: string
  uid: string
  entry: Entry
  props: Fields
  position: StaticPosition
  mesh: string
  material: string
  skeleton: string
  solid?: Solid
  operations: string[]
}

export function fields(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
const skeletalPaths = new Map(
  ['pose', 'gestureL', 'gestureR'].map((name) => [
    JSON.stringify([name]),
    name,
  ]),
)

// A pose or gesture track drives bones, not the placement's transform.
// Only classify a complete set of validated native tracks this way.
function skeletalTracksOnly(data: unknown) {
  if (
    !fields(data) ||
    !fields(data.trackIdByPropPath) ||
    !fields(data.trackData)
  )
    return false
  const paths = Object.entries(data.trackIdByPropPath)
  const ids = new Set(Object.keys(data.trackData))
  if (!paths.length || paths.length !== ids.size) return false
  try {
    return paths.every(([path, id]) => {
      const name = skeletalPaths.get(path)
      return (
        name &&
        identifier(id) &&
        ids.delete(id) &&
        nativeTrackValues(data, name).every((value) =>
          validSequenceValue(
            name === 'pose' ? 'pose_key' : 'gesture',
            name,
            value,
          ),
        )
      )
    })
  } catch {
    return false
  }
}

function placementPoseField(name: string, value: unknown) {
  if (typeof value !== 'string') return false
  if (name === 'pose' || name === 'defaultPose') return !value || !!pose(value)
  if (name === 'animationContacts') return !!parseContacts(value)
  if (name === 'gestureL' || name === 'gestureR')
    return validSequenceValue('gesture', name, value)
  if (name !== 'poseAdjustments') return false
  if (!value) return true
  try {
    const edits: unknown = JSON.parse(value)
    return (
      fields(edits) &&
      Object.entries(edits).every(
        ([at, json]) =>
          Number.isFinite(Number(at)) &&
          Number(at) >= 0 &&
          validSequenceValue('pose_key', 'pose', json),
      )
    )
  } catch {
    return false
  }
}

function vector(value: unknown) {
  return (
    fields(value) &&
    Object.entries(value).every(
      ([k, v]) => ['x', 'y', 'z'].includes(k) && Number.isFinite(v),
    )
  )
}
// A transaction rebuilds the dependency index at each step. Keep validated
// document data only for this synchronous batch. Exact string identity by
// value also catches edits that reuse the same key, generation and length.
export function batchSceneReader(rigs?: ReadonlyMap<string, SharedRig>) {
  const cache = new Map<string, Solid['shape']>()
  let units = 0
  function readDocument(text: string) {
    if (text.length < 1024) return decode(text)
    const existing = cache.get(text)
    if (existing) return existing
    const shape = decode(text)
    if (shape && cache.size < 16 && units + text.length <= 8 * 1024 * 1024) {
      cache.set(text, shape)
      units += text.length
    }
    return shape
  }
  return (state: unknown) => indexScene(state, readDocument, false, rigs)
}

export function readScene(
  state: unknown,
  rigs?: ReadonlyMap<string, SharedRig>,
) {
  return indexScene(state, decode, false, rigs)
}

function indexScene(
  state: unknown,
  readDocument: typeof decode,
  upgrading = false,
  rigs?: ReadonlyMap<string, SharedRig>,
) {
  const project = state as Project
  const scene = project?.sheetsById?.Scene
  const objects = scene?.staticOverrides?.byObject
  const list = objects?.Placements?.list
  ensure(typeof list === 'string', '缺少对象注册表')
  const entries: Entry[] = JSON.parse(list)
  const tracks = scene.sequence?.tracksByObject ?? {}
  ensure(
    Array.isArray(entries) &&
      (!scene.sequence ||
        (scene.sequence.type === 'PositionalSequence' &&
          fields(scene.sequence.tracksByObject))) &&
      !('Placements' in tracks),
    '无效的场景',
  )
  const keys = new Set<string>()
  const items = new Map<string, Item>()
  const bindings = modelBindings([objects, tracks, entries])
  const paths = registryKeys(objects.Paths?.list, 'pathKey')
  const cameras = registryKeys(objects.Cameras?.list, 'cameraKey')
  const anchors = registryKeys(objects.Anchors?.list, undefined)
  const registered = new Set([
    'Placements',
    'Paths',
    'Cameras',
    'Anchors',
    'Workbench / Outline',
  ])
  for (const key of [...paths, ...cameras, ...anchors]) {
    ensure(!registered.has(key), '场景注册表名称冲突')
    registered.add(key)
  }
  const skeletonOwners = new Map<string, number>()
  for (const id of entries.map((e) => e?.skeletonId)) {
    if (id) skeletonOwners.set(id, (skeletonOwners.get(id) ?? 0) + 1)
  }
  for (const entry of entries) {
    ensure(
      identifier(entry?.key) &&
        !keys.has(entry.key) &&
        !registered.has(entry.key),
      '注册表名称冲突',
    )
    const {key, procedural} = entry
    if (!entry.rig && entry.poseRigId) {
      const rig =
        (entry.libraryEntryId ? rigs?.get(entry.libraryEntryId) : undefined) ??
        (entry.assetId ? rigs?.get(entry.assetId) : undefined) ??
        rigs?.get(entry.poseRigId)
      if (rig) entry.rig = rig
    }
    keys.add(key)
    const uid = procedural?.uid ?? entry.uid
    const props = objects[key] ?? {}
    ensure(fields(props), '无效对象属性')
    let solid: Solid | undefined
    if (procedural !== undefined) {
      const document = props.modelingDocument
      const shape =
        typeof document === 'string' ? readDocument(document) : undefined
      const size = {
        ...initialSize,
        ...(fields(props.modelingParams) ? props.modelingParams : {}),
      }
      ensure(
        procedural?.schema === 1 && shape && validSize(size),
        '无效几何文档',
      )
      solid = {shape, size}
    }
    if (uid === undefined) {
      ensure(
        !entry.parentUid &&
          !procedural?.resourceId &&
          !entry.skeletonId &&
          !entry.materialId &&
          (!props.animationTracks || (upgrading && !procedural)) &&
          !solid?.shape.effects?.some(
            (e) =>
              (e.kind === 'boolean' || e.kind === 'constraint') && e.source,
          ),
        '关联对象缺少稳定标识',
      )
      continue
    }
    ensure(
      identifier(uid) && !items.has(uid) && (!entry.uid || entry.uid === uid),
      '对象标识冲突',
    )
    for (const id of [
      procedural?.resourceId,
      entry.skeletonId,
      entry.poseRigId,
      entry.materialId,
      entry.textureId,
      entry.parentUid,
    ])
      ensure(id === undefined || identifier(id), '无效资源标识')
    const {x, y, z} = {
      ...entry.position,
      ...(fields(props.position) ? props.position : {}),
    }
    ensure(
      vector(entry.position) && [x, y, z].every(Number.isFinite),
      '无效对象位置',
    )
    const item: Item = {
      key,
      uid,
      entry,
      props,
      position: [x, y, z],
      solid,
      operations: [],
      mesh: procedural?.resourceId ?? 'embedded:' + uid,
      material: entry.materialId ?? 'embedded:' + uid,
      skeleton: entry.skeletonId ?? 'embedded:' + uid,
    }
    items.set(uid, item)
    if (
      !props.locked &&
      (entry.libraryEntryId ||
        entry.assetId ||
        entry.primitive ||
        entry.procedural)
    ) {
      item.operations.push('retry_model')
      // Binding compatibility depends on the selected replacement.
      if (!entry.procedural) item.operations.push('replace_model')
    }
    const doc = animation(props.animationTracks)
    if (props.animationTracks !== undefined && props.animationTracks !== '')
      ensure(doc, '无法分析动作引用')
    if (
      !props.locked &&
      !entry.parentUid &&
      !props.parent &&
      !props.aimTarget &&
      !props.characterPathId &&
      !props.characterPathKey &&
      (typeof props.characterPathClips === 'string' ||
        (props.characterPathClips === undefined &&
          (entry.assetId || entry.libraryEntryId))) &&
      allowsStaticPathClips(tracks[key])
    ) {
      const timeline = parseCharacterPathTimeline(props.characterPathClips)
      if (timeline.kind !== 'invalid' && !timeline.legacy) {
        if (paths.size || props.characterPathClips !== undefined)
          item.operations.push('path_clip')
        if (!doc && timeline.kind === 'clips')
          item.operations.push('rename_track')
        if (entry.libraryEntryId || entry.assetId)
          item.operations.push('path_orientation')
      }
    }
    if (!props.locked && doc) item.operations.push('rename_track')
    const bound = bindings.has(key) || bindings.has(uid)
    if (
      !props.locked &&
      !bound &&
      entry.libraryEntryId &&
      !entry.primitive &&
      !entry.assetId &&
      !entry.procedural &&
      !props.poseOverride &&
      (!entry.skeletonId || skeletonOwners.get(entry.skeletonId) === 1)
    )
      item.operations.push('gesture')
    if (
      props.locked ||
      props.parent ||
      props.aimTarget ||
      props.characterPathId ||
      props.characterPathClips ||
      props.characterPathKey ||
      props.characterPathProgress !== undefined ||
      props.characterPathOffset !== undefined
    )
      continue
    if (
      [props.position, props.rotation, props.scale].some(
        (v) => v !== undefined && !vector(v),
      )
    )
      continue
    const hasNative = key in tracks
    // The authority resolves snapshots from these stored channels. Unknown
    // controls and live drivers cannot be inferred from a matching UI shape.
    const nativeTracks = tracks[key]
    const skeletalOnly =
      hasNative &&
      !solid &&
      !!(entry.assetId || entry.libraryEntryId) &&
      skeletalTracksOnly(nativeTracks)
    if (
      !bound &&
      [solid, entry.assetId, entry.libraryEntryId, entry.primitive].filter(
        Boolean,
      ).length === 1 &&
      Object.keys(props).every(
        (name) =>
          [
            'position',
            'rotation',
            'scale',
            'materialOverrides',
            'animationTracks',
          ].includes(name) ||
          (solid && ['modelingDocument', 'modelingParams'].includes(name)) ||
          ((entry.assetId || entry.libraryEntryId) &&
            ['pose', 'defaultPose', 'gestureL', 'gestureR'].includes(name)) ||
          (name === 'characterPathClips' && props[name] === ''),
      ) &&
      (!hasNative ||
        (fields(nativeTracks) &&
          fields(nativeTracks.trackIdByPropPath) &&
          Object.keys(nativeTracks.trackIdByPropPath).every(
            (path) =>
              ((entry.assetId || entry.libraryEntryId) &&
                path === '["pose"]') ||
              transformProperties.some(
                (axis) => JSON.stringify(axis.split('.')) === path,
              ),
          )))
    )
      item.operations.push('paste_snapshot', 'duplicate')

    if (
      !bound &&
      !props.poseOverride &&
      !props.animation &&
      (!props.animationTracks || doc) &&
      (entry.assetId || entry.libraryEntryId) &&
      !entry.primitive &&
      !entry.procedural
    ) {
      if (
        props.pose ||
        props.poseAdjustments ||
        (fields(nativeTracks) &&
          fields(nativeTracks.trackIdByPropPath) &&
          Object.hasOwn(nativeTracks.trackIdByPropPath, '["pose"]'))
      )
        item.operations.push('pose_clear')
      if (props.poseAdjustments) item.operations.push('pose_discard')
      if (
        entry.poseRigId ||
        entry.rig ||
        pose(props.pose) ||
        pose(props.defaultPose)
      ) {
        item.operations.push('pose_default')
        if (
          scene.sequence?.length &&
          (!hasNative ||
            (fields(nativeTracks) &&
              fields(nativeTracks.trackIdByPropPath) &&
              !Object.hasOwn(
                nativeTracks.trackIdByPropPath,
                '["animationContacts"]',
              )))
        )
          item.operations.push('pose_contact')
        if (scene.sequence?.length) item.operations.push('pose_key')
      }
    }
    let mixedBone = false
    if (!bound && !props.animation && !entry.parentUid && scene.sequence) {
      // Conversions can coexist with unrelated native axes. The authority
      // verifies axis ownership and keyframe data on the affected curves.
      const data = tracks[key]
      const paths = !(key in tracks)
        ? []
        : fields(data) && fields(data.trackIdByPropPath)
          ? Object.keys(data.trackIdByPropPath)
          : undefined
      if (
        solid &&
        independent(solid.shape) &&
        !entry.procedural?.resourceId &&
        !doc &&
        dimensions.some((field) => animatedDimension(solid.shape, field)) &&
        paths?.every(
          (path) =>
            transformProperties.some(
              (axis) => JSON.stringify(axis.split('.')) === path,
            ) ||
            dimensions.some(
              (field) =>
                JSON.stringify(['modelingParams', field]) === path &&
                animatedDimension(solid.shape, field),
            ),
        )
      ) {
        item.operations.push('modeling_key')
        if (paths.some((path) => path.startsWith('["modelingParams",')))
          item.operations.push('transform_key')
      }
      if (
        (entry.assetId || entry.libraryEntryId) &&
        paths?.some((path) => skeletalPaths.has(path)) &&
        (!doc || doc.tracks.every((track) => track.kind !== 'object')) &&
        paths.every(
          (path) =>
            skeletalPaths.has(path) ||
            transformProperties.some(
              (axis) => JSON.stringify(axis.split('.')) === path,
            ),
        )
      )
        item.operations.push('transform_key')
      if (
        paths?.every((path) =>
          transformProperties.some(
            (axis) => JSON.stringify(axis.split('.')) === path,
          ),
        )
      ) {
        // Unpacking a baked object strip can leave its skeletal layer intact.
        mixedBone =
          paths.length > 0 &&
          !!doc &&
          doc.tracks.every((t) => t.kind !== 'object')
        if (mixedBone || (!doc && (!hasNative || paths.length)))
          item.operations.push('transform_key')
        if (paths.length) item.operations.push('pack_transform')
        if (
          doc?.tracks.some(
            (t) =>
              t.kind === 'object' &&
              t.strips.some((s) => s.actionId || s.transformKeys),
          )
        )
          item.operations.push('unpack_transform')
      }
    }
    if (hasNative && !mixedBone && !skeletalOnly) continue
    if (
      (!hasNative || skeletalOnly) &&
      !bound &&
      !props.animation &&
      !props.poseOverride &&
      !props.poseAdjustments &&
      (!props.animationTracks || doc) &&
      !entry.parentUid &&
      scene.sequence?.length
    ) {
      item.operations.push('action_create')
      if (!doc?.tracks.some((t) => t.strips.some((s) => s.baked)))
        item.operations.push('bake_animation')
      if (
        !entry.procedural &&
        !entry.primitive &&
        !!entry.libraryEntryId !== !!entry.assetId
      ) {
        item.operations.push('add_bone_track', 'insert_strip')
        if (doc?.tracks.some(canRemoveEmptyBoneTrack))
          item.operations.push('remove_bone_track')
      }
    }
    if (doc) {
      const strips = doc.tracks.flatMap((track) => track.strips)
      if (!bound) {
        if (strips.length) item.operations.push('move_strip', 'remove_strip')
        const skeletalTracks = doc.tracks.filter(
          (track) => track.kind !== 'object',
        )
        if (skeletalTracks.flatMap((track) => track.strips).length >= 2)
          item.operations.push('align_strips')
        if (skeletalTracks.length) item.operations.push('blend_track')
        if (skeletalTracks.some((track) => track.strips.length))
          item.operations.push('blend_strip', 'root_motion')
        if (strips.some((strip) => strip.actionId))
          item.operations.push(
            'action_move',
            'action_key',
            'action_delete',
            'action_fork',
          )
      }
    } else if (props.animationTracks) continue
    if (hasNative && !skeletalOnly) continue
    const authoredPose = pose(props.pose)
    const emptyPose =
      !authoredPose &&
      entry.poseRigId &&
      entry.libraryEntryId &&
      (props.pose === undefined || props.pose === '')
    if (
      !bound &&
      (!skeletalOnly ||
        (fields(nativeTracks) &&
          fields(nativeTracks.trackIdByPropPath) &&
          !Object.hasOwn(nativeTracks.trackIdByPropPath, '["pose"]'))) &&
      (entry.assetId || entry.libraryEntryId) &&
      (authoredPose || emptyPose) &&
      !props.poseOverride &&
      !props.poseAdjustments &&
      !props.animation &&
      !doc?.tracks.some(
        (track) => track.kind !== 'object' && track.strips.length,
      )
    ) {
      item.operations.push('pose_preset')
      if (authoredPose || (emptyPose && entry.rig?.rest))
        item.operations.push(
          'fk',
          ...(entry.rig ? ['ik'] : []),
          ...(entry.rig?.rest ? ['mirror_pose'] : []),
        )
    }
    if (
      !solid &&
      (entry.assetId || entry.libraryEntryId || entry.primitive) &&
      Array.isArray(entry.materialSlots) &&
      entry.materialSlots.length > 0 &&
      entry.materialSlots.length <= 256 &&
      new Set(entry.materialSlots).size === entry.materialSlots.length &&
      entry.materialSlots.every(
        (key) => identifier(key) && /^[a-zA-Z0-9_-]+$/.test(key),
      )
    )
      item.operations.push('material', 'texture')
    // Non-procedural placements have transforms but no control cage.
    // A legacy local source must resolve to the registered file.
    const source = props.source
    const localFile =
      identifier(entry.assetId) &&
      (source === undefined ||
        (fields(source) &&
          source.type === 'file' &&
          source.id === entry.assetId))
    const placement =
      !solid &&
      [entry.libraryEntryId, entry.primitive, entry.assetId].filter(
        (value) => value !== undefined,
      ).length === 1 &&
      (identifier(entry.libraryEntryId) ||
        localFile ||
        PRIMITIVE_KINDS.some((kind) => kind === entry.primitive))
    if (!solid && !placement) continue
    if (
      !Object.keys(props).every(
        (k) =>
          [
            'position',
            'rotation',
            'scale',
            'animationTracks',
            'materialOverrides',
          ].includes(k) ||
          (localFile && k === 'source') ||
          (placement
            ? placementPoseField(k, props[k]) ||
              ([
                'characterPathOrient',
                'characterPathModelOrient',
                'characterPathTilt',
              ].includes(k) &&
                typeof props[k] === 'boolean') ||
              (k === 'characterPathInfluence' && Number.isFinite(props[k])) ||
              (k === 'characterPathClips' && props.characterPathClips === '')
            : k === 'modelingDocument' || k === 'modelingParams'),
      )
    )
      continue
    if (!bound && !doc) {
      item.operations.push('position', 'rotate')
      if (
        !fields(props.scale) ||
        Object.values(props.scale).every((value) => Number(value) > 0)
      )
        item.operations.push('scale')
    }
    if (!solid) {
      if (!bound && !doc) item.operations.push('delete')
      if (item.operations.includes('scale')) item.operations.push('parent')
      continue
    }
    item.operations.push('material', 'modeling')
    item.operations.push('texture')
    const linked = !independent(solid.shape)
    if (!linked) item.operations.push('meshEdit', 'resize')
    if (!linked && !solid.shape.editable)
      item.operations.push('convertTopology')
    if (!linked && solid.shape.editableSource)
      item.operations.push('restoreTopology')
    if (!linked && solid.shape.kind === 'box' && !solid.shape.bevel)
      item.operations.push('bevel')
    if (
      !linked &&
      (solid.shape.bevel ||
        solid.shape.effects?.length ||
        (solid.shape.kind === 'box' && solid.shape.openings?.length))
    )
      item.operations.push('applyModifiers')
    if (doc) continue
    if (procedural?.resourceId) item.operations.push('makeIndependent')
    if (!entry.parentUid && !bound && !item.operations.includes('duplicate'))
      item.operations.push('duplicate')
    if (!bound) item.operations.push('delete', 'name')
    if (
      !bound &&
      !linked &&
      !entry.primitive &&
      !entry.assetId &&
      !entry.libraryEntryId &&
      (!fields(props.scale) ||
        Object.values(props.scale).every((value) => Number(value) > 0))
    )
      item.operations.push('parent', 'boolean')
  }
  const sources = new Map<Item, Item[]>()
  const consumers = new Map<Item, Item[]>()
  for (const item of items.values()) {
    const inputs = modifierInputs(item, items)
    sources.set(item, inputs)
    for (const input of inputs) {
      const owners = consumers.get(input) ?? []
      owners.push(item)
      consumers.set(input, owners)
    }
  }
  // A duplicate retains every live reference, including disabled effects.
  // Propagate locks once so the menu and the authority agree on nested inputs.
  const lockedInputs = new Set(
    [...items.values()].filter((item) => item.props.locked),
  )
  for (const input of lockedInputs)
    for (const owner of consumers.get(input) ?? []) lockedInputs.add(owner)
  const parents = new Map<Item, Item>()
  const children = new Map<Item, Item[]>()
  for (const item of items.values()) {
    if (!item.entry.parentUid) continue
    const parent = items.get(item.entry.parentUid)
    ensure(
      parent &&
        (parent.solid || parent.operations.includes('parent')) &&
        (item.solid || item.operations.includes('parent')),
      '模型父级引用失效',
    )
    parents.set(item, parent)
    children.set(parent, [...(children.get(parent) ?? []), item])
  }
  for (const item of items.values()) {
    if (
      item.solid &&
      item.operations.includes('parent') &&
      !children.has(item) &&
      !consumers.has(item) &&
      !item.entry.parentUid &&
      !item.entry.procedural?.resourceId &&
      !item.entry.materialId
    )
      item.operations.push('joinMeshes', 'separateMesh')
    if (
      item.operations.includes('joinMeshes') &&
      item.operations.includes('scale') &&
      !item.entry.textureId &&
      !item.entry.procedural?.sourceId &&
      !item.solid?.shape.sources &&
      !item.props.animationTracks
    )
      item.operations.push('paste_object')
    if (children.has(item))
      item.operations = item.operations.filter((op) => op !== 'delete')
    if (lockedInputs.has(item))
      item.operations = item.operations.filter((op) => op !== 'duplicate')
    if (consumers.has(item))
      item.operations = item.operations.filter((op) => op !== 'modeling_key')
    if (consumers.has(item))
      item.operations = item.operations.filter(
        (op) => op !== 'name' && op !== 'delete',
      )
  }
  const drivers = driverIndex(
    objects,
    tracks,
    items,
    keys,
    paths,
    cameras,
    anchors,
  )
  assertAcyclic([...keys, ...paths, ...cameras, ...anchors], (key) => {
    const item = drivers.models.get(key)
    const inputs = item
      ? (sources.get(item) ?? []).map((source) => source.key)
      : []
    return [...inputs, ...(drivers.sources.get(key) ?? [])]
  })
  const displayNames = new Set<string>()
  let outline: Set<string> | undefined
  try {
    outline = outlineTargets(
      objects['Workbench / Outline']?.data,
      [project, scene],
      displayNames,
    )
  } catch {
    outline = undefined
  }
  const writableOutline =
    !!outline &&
    !objects['Workbench / Outline']?.locked &&
    !Object.hasOwn(tracks, 'Workbench / Outline')
  for (const item of items.values()) {
    if (
      !item.solid &&
      !item.props.locked &&
      !item.entry.parentUid &&
      !item.entry.materialId &&
      !item.entry.skeletonId &&
      !drivers.invalid.has(item.key) &&
      !drivers.consumers.has(item.key) &&
      !drivers.sources.get(item.key)?.size &&
      item.operations.includes('delete')
    )
      item.operations.push('forget_object')
    if (writableOutline && item.operations.length && !item.props.locked)
      item.operations.push('display_name')
    if (displayNames.has(item.key))
      item.operations = item.operations.filter(
        (op) => op !== 'name' && (op !== 'delete' || writableOutline),
      )
    if (drivers.invalid.has(item.key))
      item.operations = item.operations.filter(
        (op) =>
          !(
            item.props.animationContacts &&
            ['position', 'rotate', 'scale', 'delete'].includes(op)
          ) &&
          op !== 'path_clip' &&
          op !== 'transform_key' &&
          op !== 'modeling_key' &&
          op !== 'pack_transform' &&
          op !== 'unpack_transform',
      )
    if (
      !outline ||
      outline.has(item.key) ||
      drivers.malformed.size ||
      drivers.referencedModels.has(item.key)
    )
      item.operations = item.operations.filter(
        (op) => op !== 'name' && op !== 'delete',
      )
  }
  return {
    project,
    scene,
    objects,
    entries,
    items,
    keys,
    tracks,
    sources,
    consumers,
    parents,
    children,
    bindings,
    paths,
    cameras,
    anchors,
    drivers,
    outline,
    writableOutline,
    displayNames,
  }
}
export type SceneIndex = ReturnType<typeof readScene>

// PlacedPrimitive mounts a group with exactly one direct mesh child.
export function primitiveSlots(kind: string) {
  return ['Primitive_' + kind + '_' + slotHash('0:0')]
}

export function upgradeSharedScene(
  state: unknown,
  context?: SharedDomainContext,
) {
  state = upgradeProjectModelSlots(state)
  const imported = new Map(
    projectModels(state).map((model) => [model.entry.id, model.materialSlots]),
  )
  // Only this first pass may defer checking legacy animation metadata.
  // Reindex the complete project with its new identities before returning.
  const index = indexScene(state, decode, true)
  let changed = false
  for (const entry of index.entries) {
    if (
      entry.primitive &&
      PRIMITIVE_KINDS.some((kind) => kind === entry.primitive) &&
      !entry.procedural &&
      !entry.assetId &&
      !entry.libraryEntryId &&
      entry.materialSlots === undefined
    ) {
      entry.materialSlots = primitiveSlots(entry.primitive)
      changed = true
    }
    if (
      entry.libraryEntryId &&
      !entry.assetId &&
      !entry.primitive &&
      !entry.procedural &&
      entry.materialSlots === undefined
    ) {
      const id = entry.libraryEntryId
      const slots =
        imported.get(id) ??
        (context?.models?.has(id) ? context.modelSlots?.get(id) : undefined)
      if (slots?.length) {
        entry.materialSlots = [...slots]
        changed = true
      }
    }
    if (entry.poseRigId && !entry.rig && context?.animationCatalog?.rigs) {
      const rigs = context.animationCatalog.rigs
      const source = entry.libraryEntryId ?? entry.assetId
      const rig =
        (source ? rigs.get(source) : undefined) ?? rigs.get(entry.poseRigId)
      if (rig) {
        entry.rig = rig
        changed = true
      }
    }
    if (entry.procedural?.uid !== undefined || entry.uid !== undefined) continue
    const target = entry.procedural ?? entry
    target.uid = crypto.randomUUID()
    changed = true
  }
  if (!changed) return state
  const upgraded = update(index, {
    ...index.objects,
    Placements: {
      ...index.objects.Placements,
      list: JSON.stringify(index.entries),
    },
  })
  readScene(upgraded)
  return upgraded
}

function modifierInputs(item: Item, items: Map<string, Item>): Item[] {
  const result: Item[] = []
  for (const effect of item.solid?.shape.effects ?? []) {
    if (
      (effect.kind !== 'boolean' && effect.kind !== 'constraint') ||
      !effect.source
    )
      continue
    const source = effect.source
    const pair = JSON.parse(source)
    ensure(
      Array.isArray(pair) &&
        pair.length === 2 &&
        identifier(pair[0]) &&
        identifier(pair[1]) &&
        source === JSON.stringify(pair),
      '无效修改器引用',
    )
    const [key, id] = pair
    const input = items.get(id)
    ensure(input?.solid && input.key === key, '修改器引用失效')
    result.push(input)
  }
  return result
}

export function update(index: SceneIndex, objects: Record<string, Fields>) {
  const {scene, project} = index
  return {
    ...project,
    sheetsById: {
      ...project.sheetsById,
      Scene: {
        ...scene,
        staticOverrides: {...scene.staticOverrides, byObject: objects},
      },
    },
  }
}
