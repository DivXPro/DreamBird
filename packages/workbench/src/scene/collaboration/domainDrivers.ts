import {isRootMotionSettings} from '../rootMotion/types'
import {parseCharacterPathTimeline} from '../characterPaths/timeline'
import {animation} from './domainAnimation'
import {ensure, identifier} from './domainPipe'
import {
  modelBindings,
  nativeTrackValues,
  type SceneFields,
} from './domainReferences'
import {fields, type Item, type SceneIndex} from './domainScene'

export function driverIndex(
  objects: Record<string, SceneFields>,
  tracks: SceneFields,
  items: Map<string, Item>,
  placements: ReadonlySet<string>,
  paths: Set<string>,
  cameras: Set<string>,
  anchors: Set<string>,
) {
  const models = new Map([...items.values()].map((item) => [item.key, item]))
  const keys = new Set([...placements, ...paths, ...cameras, ...anchors])
  const unidentified = new Set(
    [...placements].filter((key) => !models.has(key)),
  )
  const referencedModels = new Set<string>()
  // The legacy key can survive even when a stable id overrides it.
  const legacyPaths = new Set<string>()
  for (const props of Object.values(objects)) {
    if (typeof props?.characterPathKey === 'string')
      legacyPaths.add(props.characterPathKey)
  }
  const sources = new Map<string, Set<string>>()
  const consumers = new Map<string, Set<string>>()
  const invalid = new Set<string>()
  const malformed = new Set<string>()
  const byId = new Map<string, string>()
  let unknownPathBindings = false
  if (objects.Paths?.list)
    for (const {characterPathId, pathKey} of JSON.parse(
      String(objects.Paths.list),
    )) {
      if (characterPathId === undefined) continue
      ensure(
        identifier(characterPathId) && !byId.has(characterPathId),
        '路径标识冲突',
      )
      byId.set(characterPathId, pathKey)
    }

  const link = (owner: string, input: string | undefined) => {
    if (!input || !keys.has(input)) {
      invalid.add(owner)
      return
    }
    const inputs = sources.get(owner) ?? new Set<string>()
    inputs.add(input)
    sources.set(owner, inputs)
    const owners = consumers.get(input) ?? new Set<string>()
    owners.add(owner)
    consumers.set(input, owners)
  }
  const targetLink = (owner: string, target: unknown) => {
    if (!target) return
    if (typeof target !== 'string') {
      invalid.add(owner)
      return
    }
    if (target.startsWith('anchor:'))
      link(owner, anchors.has(target.slice(7)) ? target.slice(7) : undefined)
    else if (target.startsWith('camera:'))
      link(owner, cameras.has(target.slice(7)) ? target.slice(7) : undefined)
    else if (target.startsWith('model:') || target.startsWith('bone:')) {
      for (const model of modelBindings(target)) {
        const key = placements.has(model) ? model : items.get(model)?.key
        if (key) referencedModels.add(key)
        link(owner, key)
      }
    } else invalid.add(owner)
  }

  const pathLink = (key: string, value: unknown) => {
    if (!value) return
    link(key, typeof value === 'string' && paths.has(value) ? value : undefined)
  }
  const trackValues = (
    key: string,
    property: string,
    handle: (value: unknown) => void,
  ) => {
    try {
      for (const value of nativeTrackValues(tracks[key], property))
        handle(value)
    } catch {
      malformed.add(key)
      invalid.add(key)
      if (property === 'pathKey' || property.startsWith('characterPath'))
        unknownPathBindings = true
    }
  }
  const clips = (key: string, value: unknown) => {
    if (value === '' || value === undefined) return
    ensure(typeof value === 'string', '无效角色路径片段')
    const timeline = parseCharacterPathTimeline(value)
    ensure(timeline.kind !== 'invalid', '无效角色路径片段')
    for (const clip of timeline.document.clips) link(key, byId.get(clip.pathId))
  }
  const contacts = (key: string, value: unknown) => {
    if (value === '' || value === undefined) return
    ensure(typeof value === 'string', '无效接触数据')
    const rows: unknown = JSON.parse(value)
    ensure(Array.isArray(rows) && rows.every(fields), '无效接触数据')
    for (const contact of rows) targetLink(key, contact.targetId)
  }
  for (const key of keys) {
    const props = objects[key] ?? {}
    if (cameras.has(key)) {
      pathLink(key, props.pathKey)
      trackValues(key, 'pathKey', (value) => pathLink(key, value))
    }
    targetLink(key, props.aimTarget)
    targetLink(key, props.parent)
    for (const property of ['aimTarget', 'parent'])
      trackValues(key, property, (value) => targetLink(key, value))
    const model = models.get(key)
    if (model?.entry.parentUid) link(key, items.get(model.entry.parentUid)?.key)
    try {
      if (props.characterPathId)
        link(key, byId.get(String(props.characterPathId)))
      else pathLink(key, props.characterPathKey)
      clips(key, props.characterPathClips)
    } catch {
      invalid.add(key)
      malformed.add(key)
      unknownPathBindings = true
    }
    trackValues(key, 'characterPathId', (value) => {
      if (value) link(key, byId.get(String(value)))
    })
    trackValues(key, 'characterPathKey', (value) => pathLink(key, value))
    trackValues(key, 'characterPathClips', (value) => clips(key, value))
    try {
      contacts(key, props.animationContacts)
    } catch {
      invalid.add(key)
      malformed.add(key)
    }
    trackValues(key, 'animationContacts', (value) => contacts(key, value))
    for (const target of modelBindings(tracks[key])) {
      link(key, placements.has(target) ? target : items.get(target)?.key)
    }
  }
  return {
    models,
    sources,
    consumers,
    invalid,
    malformed,
    byId,
    unknownPathBindings,
    unidentified,
    referencedModels,
    legacyPaths,
  }
}

export function driverResources(
  index: SceneIndex,
  roots: string[],
  reads: string[],
  writes: string[],
) {
  const {drivers, paths, cameras, anchors} = index
  const visited = new Set<string>()
  let terrainRead = false
  function input(key: string, dependencies: string[]) {
    const model = drivers.models.get(key)
    const props = index.objects[key]
    for (const target of [props?.parent, props?.aimTarget]) {
      if (typeof target !== 'string' || !target.startsWith('bone:')) continue
      const owner = drivers.models.get(target.slice(5, target.lastIndexOf('#')))
      if (owner) reads.push('pose:' + owner.uid, 'skeleton:' + owner.skeleton)
    }
    if (index.tracks[key]) reads.push('sequence:' + key)
    if (model) {
      reads.push(
        'object:' + model.uid,
        'binding:' + model.uid,
        'transform:' + model.uid,
      )
      const asset = model.entry.assetId ?? model.entry.libraryEntryId
      if (asset) reads.push('asset:' + asset)
      if (identifier(model.props.animation))
        reads.push('asset:' + model.props.animation)
      for (const field of ['gestureL', 'gestureR', 'pose', 'defaultPose']) {
        for (const value of [
          model.props[field],
          ...nativeTrackValues(index.tracks[key], field),
        ]) {
          if (typeof value !== 'string' || !value.startsWith('{')) continue
          let ref
          try {
            ref = JSON.parse(value)
          } catch {
            continue
          }
          if (ref?.kind === 'lib' && identifier(ref.id))
            reads.push('asset:' + ref.id)
        }
      }
      let terrain = false
      if (
        model.props.animation &&
        typeof model.props.animationRootMotion === 'string'
      ) {
        let settings: unknown
        try {
          settings = JSON.parse(model.props.animationRootMotion)
        } catch {
          settings = undefined
        }
        terrain =
          isRootMotionSettings(settings) &&
          settings.footPlacement?.surface === 'scene'
      }
      for (const track of animation(model.props.animationTracks)?.tracks ??
        []) {
        reads.push('track:' + JSON.stringify([model.uid, track.id]))
        for (const strip of track.strips) {
          if (strip.rootMotion?.footPlacement?.surface === 'scene')
            terrain = true
          reads.push('clip:' + JSON.stringify([model.uid, strip.id]))
          if (strip.actionId) reads.push('action:' + strip.actionId)
          if (!strip.baked) reads.push('asset:' + strip.assetId)
        }
      }
      // A scene-grounded foot can rest on any static surface. Include
      // surface geometry and upstream transforms in the same preflight.
      if (terrain && !terrainRead) {
        terrainRead = true
        for (const surface of drivers.models.values()) {
          if (surface === model) continue
          dependencies.push(surface.key)
          reads.push('mesh:' + surface.mesh, 'modifiers:' + surface.mesh)
        }
      }
    } else {
      const type = paths.has(key)
        ? 'path'
        : cameras.has(key)
          ? 'camera'
          : 'anchor'
      reads.push('object:' + type + ':' + key, type + ':' + key)
      if (anchors.has(key)) reads.push('binding:anchor:' + key)
      if (cameras.has(key)) reads.push('binding:camera:' + key)
    }
  }
  const changed = new Set(roots)
  const pending = [...roots]
  for (const key of pending) {
    const dependencies = [key]
    for (const current of dependencies) {
      if (visited.has(current)) continue
      ensure(!drivers.unidentified.has(current), '场景驱动对象缺少稳定标识')
      ensure(!drivers.invalid.has(current), '场景驱动引用缺失或格式无效')
      visited.add(current)
      input(current, dependencies)
      dependencies.push(...(drivers.sources.get(current) ?? []))
      const model = drivers.models.get(current)
      if (!model) continue
      for (const source of index.sources.get(model) ?? []) {
        reads.push(
          'mesh:' + source.mesh,
          'modifiers:' + source.mesh,
          'modifiers:' + model.mesh,
        )
        dependencies.push(source.key)
      }
    }
    for (const owner of drivers.consumers.get(key) ?? []) {
      const model = drivers.models.get(owner)
      if (model) writes.push('transform:' + model.uid)
      else if (cameras.has(owner)) writes.push('camera:' + owner)
      else if (anchors.has(owner)) writes.push('anchor:' + owner)
      if (changed.has(owner)) continue
      changed.add(owner)
      pending.push(owner)
    }
    const model = drivers.models.get(key)
    if (!model) continue
    if (index.sources.get(model)?.length) writes.push('mesh:' + model.mesh)
    for (const consumer of index.consumers.get(model) ?? []) {
      writes.push('mesh:' + consumer.mesh)
      if (changed.has(consumer.key)) continue
      changed.add(consumer.key)
      pending.push(consumer.key)
    }
  }
}
