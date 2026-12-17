import {decode, dimensions, initialSize, validSize} from '../modeling/document'

export type StaticPosition = [number, number, number]
export type StaticTarget = {
  uid: string
  name?: string
  position: StaticPosition
}

type Fields = Record<string, unknown>
type Candidate = StaticTarget & {key: string}

function fields(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function only(value: unknown, keys: readonly string[]): value is Fields {
  return fields(value) && Object.keys(value).every((key) => keys.includes(key))
}

function identifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    !!value &&
    value.trim() === value &&
    !(value in Object.prototype) &&
    value !== 'prototype'
  )
}

function vector(
  value: unknown,
): value is Partial<Record<'x' | 'y' | 'z', number>> {
  return (
    only(value, ['x', 'y', 'z']) && Object.values(value).every(Number.isFinite)
  )
}

// Camera targets and anchor parents can also appear in keyframes.
function collectBindings(value: unknown, blocked: Set<string>) {
  if (typeof value === 'string') {
    if (value.startsWith('model:')) blocked.add(value.slice(6))
    if (value.startsWith('bone:')) blocked.add(value.slice(5).split('#')[0])
  } else if (value && typeof value === 'object') {
    for (const child of Object.values(value)) collectBindings(child, blocked)
  }
}

function candidates(state: unknown): Candidate[] {
  if (
    !only(state, ['definitionVersion', 'revisionHistory', 'sheetsById']) ||
    !fields(state.sheetsById)
  )
    return []
  const scene = state.sheetsById.Scene
  if (
    !only(scene, ['staticOverrides', 'sequence']) ||
    !only(scene.staticOverrides, ['byObject'])
  )
    return []
  const objects = scene.staticOverrides.byObject
  if (
    !fields(objects) ||
    !only(objects.Placements, ['list']) ||
    typeof objects.Placements.list !== 'string'
  )
    return []
  const sequence = scene.sequence
  if (
    sequence !== undefined &&
    (!only(sequence, ['type', 'length', 'subUnitsPerUnit', 'tracksByObject']) ||
      sequence.type !== 'PositionalSequence' ||
      !fields(sequence.tracksByObject))
  )
    return []
  const tracks = sequence?.tracksByObject as Fields | undefined
  if (tracks && 'Placements' in tracks) return []

  let entries: unknown
  try {
    entries = JSON.parse(objects.Placements.list)
  } catch {
    return []
  }
  if (!Array.isArray(entries)) return []

  const keys = new Set<string>()
  const ids = new Set<string>()
  const blocked = new Set<string>()
  collectBindings(objects, blocked)
  collectBindings(tracks, blocked)
  const result: Candidate[] = []
  for (const entry of entries) {
    if (!fields(entry)) return []
    const {key, procedural} = entry
    if (!identifier(key) || keys.has(key)) return []
    keys.add(key)
    // Local files, library assets and legacy primitives have no stable UID.
    if (procedural === undefined) continue
    if (!fields(procedural)) return []
    const {uid, sourceId, resourceId} = procedural
    if (identifier(uid)) {
      if (ids.has(uid)) return []
      ids.add(uid)
    }
    if (identifier(sourceId)) blocked.add(sourceId)
    if (identifier(resourceId)) blocked.add(resourceId)
    const props = objects[key]
    if (!fields(props) || typeof props.modelingDocument !== 'string') return []
    const shape = decode(props.modelingDocument)
    // Unknown geometry could depend on another placement's transform.
    if (!shape) return []
    for (const effect of shape.effects ?? []) {
      if (
        (effect.kind === 'boolean' || effect.kind === 'constraint') &&
        effect.source
      ) {
        blocked.add(effect.source)
      }
    }

    if (
      !identifier(uid) ||
      (tracks && key in tracks) ||
      !only(entry, ['key', 'position', 'procedural']) ||
      !only(procedural, ['schema', 'uid']) ||
      procedural.schema !== 1 ||
      shape.kind === 'mesh' ||
      shape.bindings ||
      shape.wires ||
      shape.effects?.length ||
      !only(props, [
        'position',
        'rotation',
        'scale',
        'modelingDocument',
        'modelingParams',
        'materialOverrides',
      ]) ||
      !vector(entry.position) ||
      Object.keys(entry.position).length !== 3 ||
      (props.position !== undefined && !vector(props.position)) ||
      [props.rotation, props.scale].some(
        (v) => v !== undefined && !vector(v),
      ) ||
      (props.modelingParams !== undefined &&
        !only(props.modelingParams, dimensions)) ||
      !validSize({...initialSize, ...props.modelingParams})
    )
      continue

    // The registry is the immutable spawn point. Theatre overrides individual axes.
    const {x, y, z} = {...entry.position, ...props.position}
    if (x !== undefined && y !== undefined && z !== undefined)
      result.push({key, uid, position: [x, y, z]})
  }
  return result.filter(
    ({key, uid}) =>
      !blocked.has(key) &&
      !blocked.has(uid) &&
      !blocked.has('embedded:' + uid) &&
      !blocked.has(JSON.stringify([key, uid])),
  )
}

export function namedStaticTargets(state: unknown): StaticTarget[] {
  return candidates(state).map(({uid, key, position}) => ({
    uid,
    name: key,
    position,
  }))
}

export function staticTargets(state: unknown): StaticTarget[] {
  return candidates(state).map(({uid, position}) => ({uid, position}))
}

export function moveStaticTarget(
  state: unknown,
  uid: string,
  position: StaticPosition,
): unknown {
  if (
    !Array.isArray(position) ||
    position.length !== 3 ||
    ![position[0], position[1], position[2]].every(Number.isFinite)
  )
    throw new Error('Invalid absolute position')
  const target = candidates(state).find((t) => t.uid === uid)
  if (!target) throw new Error('Invalid static placement')
  const {key} = target
  const project = state as {
    sheetsById: {Scene: {staticOverrides: {byObject: Record<string, Fields>}}}
  }
  const {sheetsById} = project
  const {Scene} = sheetsById
  const {byObject} = Scene.staticOverrides
  const [x, y, z] = position
  const moved = {...byObject[key], position: {x, y, z}}
  const staticOverrides = {byObject: {...byObject, [key]: moved}}
  return {
    ...project,
    sheetsById: {...sheetsById, Scene: {...Scene, staticOverrides}},
  }
}
