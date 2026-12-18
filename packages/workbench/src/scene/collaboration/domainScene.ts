import {
  decode,
  initialSize,
  validSize,
  type Offset,
  type Solid,
} from '../modeling/document'
import {independent} from '../modeling/meshSources'
import type {StaticPosition} from './staticMove'
import {animation, pose} from './domainAnimation'
import {canRemoveEmptyBoneTrack} from '../animationStrips/model'
import {ensure, identifier, transformProperties} from './domainPipe'
import {parseCharacterPathTimeline} from '../characterPaths/timeline'
import {driverIndex} from './domainDrivers'
import {allowsStaticPathClips} from './domainPathClip'
import {
  assertAcyclic,
  modelBindings,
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
export function batchSceneReader() {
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
  return (state: unknown) => indexScene(state, readDocument)
}

export function readScene(state: unknown) {
  return indexScene(state, decode)
}

function indexScene(state: unknown, readDocument: typeof decode) {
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
  for (const entry of entries) {
    ensure(
      identifier(entry?.key) &&
        !keys.has(entry.key) &&
        !registered.has(entry.key),
      '注册表名称冲突',
    )
    const {key, procedural} = entry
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
          !props.animationTracks &&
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
          (entry.assetId || entry.libraryEntryId) &&
          paths.size)) &&
      allowsStaticPathClips(tracks[key])
    ) {
      const timeline = parseCharacterPathTimeline(props.characterPathClips)
      if (timeline.kind !== 'invalid' && !timeline.legacy)
        item.operations.push('path_clip')
    }
    const bound = bindings.has(key) || bindings.has(uid)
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
    if (hasNative && !mixedBone) continue
    if (
      !hasNative &&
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
          item.operations.push('action_move', 'action_key', 'action_delete')
      }
    } else if (props.animationTracks) continue
    if (hasNative) continue
    if (
      !bound &&
      (entry.assetId || entry.libraryEntryId) &&
      (pose(props.pose) ||
        (entry.poseRigId &&
          entry.libraryEntryId &&
          props.pose === undefined)) &&
      !props.poseOverride &&
      !props.poseAdjustments &&
      !props.animation &&
      !doc?.tracks.some(
        (track) => track.kind !== 'object' && track.strips.length,
      )
    ) {
      item.operations.push('pose_preset')
      if (pose(props.pose))
        item.operations.push('fk', ...(entry.rig ? ['ik'] : []))
    }
    if (
      !solid &&
      (entry.assetId || entry.libraryEntryId) &&
      Array.isArray(entry.materialSlots) &&
      entry.materialSlots.length > 0 &&
      entry.materialSlots.length <= 256 &&
      new Set(entry.materialSlots).size === entry.materialSlots.length &&
      entry.materialSlots.every(
        (key) => identifier(key) && /^[a-zA-Z0-9_-]+$/.test(key),
      )
    )
      item.operations.push('material', 'texture')
    // A library placement has a transform but no procedural control cage.
    // Keep the existing driver, track and lock checks above for both types.
    const library =
      !solid &&
      identifier(entry.libraryEntryId) &&
      entry.primitive === undefined &&
      entry.assetId === undefined &&
      entry.parentUid === undefined
    if (!solid && !library) continue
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
          (library
            ? (k === 'pose' && !!pose(props.pose)) ||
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
    if (!entry.parentUid && !bound) item.operations.push('duplicate')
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
  const parents = new Map<Item, Item>()
  const children = new Map<Item, Item[]>()
  for (const item of items.values()) {
    if (!item.entry.parentUid) continue
    const parent = items.get(item.entry.parentUid)
    ensure(parent?.solid && item.solid, '模型父级引用失效')
    parents.set(item, parent)
    children.set(parent, [...(children.get(parent) ?? []), item])
  }
  for (const item of items.values()) {
    if (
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
    if (sources.get(item)?.length)
      item.operations = item.operations.filter((op) => op !== 'duplicate')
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
    if (writableOutline && item.operations.length && !item.props.locked)
      item.operations.push('display_name')
    if (displayNames.has(item.key))
      item.operations = item.operations.filter(
        (op) => op !== 'name' && (op !== 'delete' || writableOutline),
      )
    if (drivers.invalid.has(item.key))
      item.operations = item.operations.filter(
        (op) =>
          op !== 'path_clip' &&
          op !== 'transform_key' &&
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

export function upgradeSharedScene(state: unknown) {
  const index = readScene(state)
  let changed = false
  for (const entry of index.entries) {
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
