import {driverResources} from './domainDrivers'
import {
  ensure,
  identifier,
  transformProperties,
  validateEdit,
} from './domainPipe'
import {fields, update, type SceneIndex, type Item} from './domainScene'
import {editSequence} from './domainSequence'
import type {SharedDomainContext} from './domainTexture'
import type {SharedChange, SharedEdit} from './shared'
import {
  createRuntimeRegistry,
  exact,
  runtimeId,
  runtimeVersion,
  scalar,
  validOutput,
  type RuntimeManifest,
} from './runtimeRegistry'

export {
  RuntimeRegistry,
  createRuntimeRegistry,
  type RuntimeGrant,
  type RuntimeHostRequest,
  type RuntimeManifest,
  type RuntimeProgram,
} from './runtimeRegistry'
const defaults = createRuntimeRegistry()
export function runtimeCatalog(context?: SharedDomainContext) {
  return (context?.runtime ?? defaults).catalog()
}
type Parameters = {
  extension: string
  version: string
  target: string
  seed: number
  inputs: Record<string, number>
  start: number
  end: number
  fps: number
}
type Stored = Parameters & {
  instanceId: string
  mode: RuntimeManifest['mode']
  property: string
  baked: boolean
  enabled: boolean
  samples: {time: number; value: number}[]
}
export type RuntimeRecord = Stored & {missing: boolean}
export type RuntimeCommand =
  | ({action: 'run'} & Parameters)
  | {action: 'pause' | 'replay' | 'bake' | 'remove'}
const parameters = [
  'extension',
  'version',
  'target',
  'seed',
  'inputs',
  'start',
  'end',
  'fps',
]
function timeline(p: Parameters) {
  ensure(
    runtimeId(p.extension) &&
      runtimeVersion(p.version) &&
      identifier(p.target) &&
      Number.isInteger(p.seed) &&
      p.seed >= 0 &&
      p.seed <= 0xffffffff,
    'Invalid runtime identity or seed',
  )
  ensure(
    scalar(p.start) &&
      scalar(p.end) &&
      p.start >= 0 &&
      p.end > p.start &&
      Number.isInteger(p.fps) &&
      p.fps >= 1 &&
      p.fps <= 120,
    'Invalid runtime timeline',
  )
  const count = Math.ceil((p.end - p.start) * p.fps - 1e-9)
  ensure(count >= 1 && count <= 600, 'Runtime requires 2 to 601 samples')
  ensure(
    fields(p.inputs) &&
      Object.keys(p.inputs).length <= 32 &&
      Object.entries(p.inputs).every(
        ([key, value]) => runtimeId(key) && scalar(value),
      ),
    'Invalid runtime inputs',
  )
  return Array.from({length: count + 1}, (_, i) =>
    i === count ? p.end : p.start + i / p.fps,
  )
}
function checkRecord(r: Stored) {
  exact(r, [
    ...parameters,
    'instanceId',
    'mode',
    'property',
    'baked',
    'enabled',
    'samples',
  ])
  const times = timeline(r)
  ensure(
    runtimeId(r.instanceId) &&
      ['deterministic', 'authoritative', 'visual-only'].includes(r.mode) &&
      transformProperties.includes(r.property) &&
      typeof r.enabled === 'boolean' &&
      typeof r.baked === 'boolean' &&
      (!r.baked || (!r.enabled && r.mode !== 'visual-only')),
    'Invalid runtime record',
  )
  ensure(
    Array.isArray(r.samples) && r.samples.length === times.length,
    'Invalid runtime sample count',
  )
  for (const [i, s] of r.samples.entries()) {
    exact(s, ['time', 'value'])
    ensure(
      s.time === times[i] && validOutput(r.property, s.value),
      'Invalid runtime sample',
    )
  }
}
function records(raw: unknown): Stored[] {
  if (raw === undefined) return []
  ensure(
    typeof raw === 'string' && raw.length <= 4 * 1024 * 1024,
    'Runtime storage limit exceeded',
  )
  const rows: Stored[] = JSON.parse(raw)
  ensure(
    Array.isArray(rows) && rows.length <= 64,
    'Runtime instance limit exceeded',
  )
  const ids = new Set<string>()
  for (const r of rows) {
    checkRecord(r)
    ensure(!ids.has(r.instanceId), 'Duplicate runtime instance')
    ids.add(r.instanceId)
  }
  return rows
}
function readable(raw: unknown) {
  try {
    return records(raw)
  } catch {
    return []
  }
}
export function readRuntimePlayback(raw: unknown) {
  return readable(raw).filter((r) => r.enabled && !r.baked)
}
export function listRuntime(
  state: unknown,
  context?: SharedDomainContext | RuntimeManifest[],
): RuntimeRecord[] {
  const catalog = Array.isArray(context) ? context : runtimeCatalog(context)
  const project = state as SceneIndex['project']
  return readable(
    project?.sheetsById?.Scene?.staticOverrides?.byObject?.Placements?.runtime,
  ).map((r) => ({
    ...r,
    missing: !catalog.some(
      (m) =>
        m.id === r.extension &&
        m.version === r.version &&
        m.mode === r.mode &&
        m.property === r.property,
    ),
  }))
}
/** Seek directly, even backwards. Recorded outputs remain playable offline. */
export function sampleRuntime(
  record: Stored,
  seconds: number,
): number | undefined {
  const {samples, start, end, fps} = record
  if (!Number.isFinite(seconds) || seconds < start || seconds > end) return
  const i = Math.min(Math.floor((seconds - start) * fps), samples.length - 2)
  const a = samples[i],
    b = samples[i + 1]
  return (
    a.value + (b.value - a.value) * ((seconds - a.time) / (b.time - a.time))
  )
}
function command(uid: string, payload: unknown): SharedEdit {
  return {
    uid,
    source:
      'target | runtime_extension(' +
      JSON.stringify(JSON.stringify(payload)) +
      ')',
  }
}
export function runtimeEdit(
  instanceId: string,
  action: RuntimeCommand,
): SharedEdit {
  ensure(runtimeId(instanceId), 'Invalid runtime instance')
  return command('runtime:' + instanceId, action)
}
/** Store the actual committed output in redo history. Never rerun an adapter. */
export function runtimeForward(state: unknown, edit: SharedEdit): SharedEdit {
  const op = validateEdit(edit)
  if (
    op.text !== 'runtime_extension' ||
    JSON.parse(String(op.args[0])).action !== 'run'
  )
    return edit
  const objects = (state as SceneIndex['project']).sheetsById.Scene
    .staticOverrides.byObject
  const record = records(objects.Placements.runtime).find(
    (r) => 'runtime:' + r.instanceId === edit.uid,
  )
  ensure(record, 'Missing committed runtime output')
  return command(edit.uid, {action: 'restore', record})
}
function baseValue(item: Item, property: string) {
  const [group, axis] = property.split('.')
  const props = item.props[group]
  const value =
    (fields(props) ? props[axis] : undefined) ??
    (group === 'position'
      ? item.position['xyz'.indexOf(axis)]
      : group === 'scale'
        ? 1
        : 0)
  ensure(validOutput(property, value), 'Invalid runtime base value')
  return value
}
/** Keep a live recording bound to one stable target. The authority checks
 * the final transaction, including edits issued outside the runtime SDK. */
export function validateRuntimeBindings(before: SceneIndex, after: SceneIndex) {
  for (const r of readRuntimePlayback(after.objects.Placements.runtime)) {
    const item = after.items.get(r.target)
    const previous = before.items.get(r.target)
    ensure(
      item &&
        item.operations.includes('transform_key') &&
        r.end <= (after.scene.sequence?.length ?? 0),
      'Pause or remove the runtime before changing its target or duration',
    )
    if (previous)
      ensure(
        baseValue(previous, r.property) === baseValue(item, r.property),
        'Pause the runtime before editing its driven property',
      )
    const owner = after.tracks[item.key]
    if (fields(owner) && fields(owner.trackIdByPropPath))
      ensure(
        !Object.hasOwn(
          owner.trackIdByPropPath,
          JSON.stringify(r.property.split('.')),
        ),
        'Runtime property already has native keyframes',
      )
  }
}

function keyframes(index: SceneIndex, item: Item, r: Stored, remove: boolean) {
  ensure(
    item.operations.includes('transform_key') && r.mode !== 'visual-only',
    'Runtime track is not writable',
  )
  const owner = index.tracks[item.key]
  if (!remove && fields(owner) && fields(owner.trackIdByPropPath))
    ensure(
      !Object.hasOwn(
        owner.trackIdByPropPath,
        JSON.stringify(r.property.split('.')),
      ),
      'Runtime bake would overwrite an existing track',
    )
  let scene = index.scene
  for (const [i, {time, value}] of r.samples.entries()) {
    const id = 'runtime-' + r.instanceId + '-' + i
    const args = remove
      ? ['delete_key', r.property, id]
      : ['add_key', r.property, id, time, value]
    const op = validateEdit({
      uid: item.uid,
      source:
        'target | transform_key(' +
        args.map((x) => JSON.stringify(x)).join(',') +
        ')',
    })
    const result = editSequence(
      {...index, scene, tracks: scene.sequence!.tracksByObject},
      item.key,
      op,
      item.uid,
    )
    ensure(result.inverse, 'Runtime bake cannot be reversed')
    scene = {
      ...scene,
      sequence: {
        ...scene.sequence!,
        tracksByObject: result.state.sheetsById.Scene.sequence.tracksByObject,
      },
    }
  }
  return scene
}

export function editRuntime(
  index: SceneIndex,
  uid: string,
  payload: string,
  context?: SharedDomainContext,
): SharedChange {
  const instanceId = uid.slice('runtime:'.length)
  ensure(
    uid.startsWith('runtime:') &&
      runtimeId(instanceId) &&
      payload.length <= 128 * 1024,
    'Invalid runtime request',
  )
  const p = JSON.parse(payload)
  const {action} = p
  const rows = records(index.objects.Placements.runtime)
  const current = rows.find((r) => r.instanceId === instanceId)
  const others = rows.filter((r) => r !== current)
  const history = context?.runtimePhase === 'history'
  let record: Stored
  let inverse: SharedEdit
  let scene = index.scene
  if (action === 'run' || action === 'restore') {
    ensure(
      !current && rows.length < 64,
      'Runtime instance already exists or capacity reached',
    )
    if (action === 'restore') {
      ensure(history, 'Runtime restore is history-only')
      exact(p, ['action', 'record'])
      record = p.record as Stored
      checkRecord(record)
      ensure(record.instanceId === instanceId, 'Runtime instance mismatch')
    } else {
      exact(p, ['action', ...parameters])
      const {action: _, ...params} = p as {action: string} & Parameters
      const times = timeline(params)
      const item = index.items.get(params.target)
      ensure(
        item &&
          item.operations.includes('transform_key') &&
          params.end <= (scene.sequence?.length ?? 0),
        'Invalid runtime target or duration',
      )
      const {manifest, evaluate} = (context?.runtime ?? defaults).resolve(
        params.extension,
        params.version,
        params.target,
        params.inputs,
      )
      const {mode, property} = manifest
      ensure(
        mode !== 'authoritative' ||
          context?.runtimePhase === 'preview' ||
          context?.runtimePhase === 'commit',
        'Authoritative runtime requires a commit phase',
      )
      const base = manifest.reads.length ? baseValue(item, property) : 1
      const samples =
        context?.runtimePhase === 'preview' && mode === 'authoritative'
          ? times.map((time) => ({time, value: base}))
          : evaluate(times, params.seed, base)
      record = {
        ...params,
        instanceId,
        mode,
        property,
        samples,
        baked: false,
        enabled: true,
      }
    }
    inverse = command(uid, {action: 'remove'})
  } else {
    exact(p, ['action'])
    ensure(current, 'Unknown runtime instance')
    record = {...current}
    if (action === 'remove') inverse = command(uid, {action: 'restore', record})
    else if (action === 'bake' || action === 'unbake') {
      const undo = action === 'unbake'
      const item = index.items.get(record.target)
      ensure(
        item && record.baked === undo && (undo ? history : record.enabled),
        'Invalid runtime bake',
      )
      scene = keyframes(index, item, record, undo)
      record.baked = !undo
      record.enabled = undo
      inverse = command(uid, {action: undo ? 'bake' : 'unbake'})
    } else {
      ensure(
        (action === 'pause' || action === 'replay') && !record.baked,
        'Unknown runtime action or already baked',
      )
      inverse = command(uid, {action: record.enabled ? 'replay' : 'pause'})
      record.enabled = action === 'replay'
    }
  }
  const reads = ['object:' + record.target, 'transform:' + record.target]
  const writes = [uid]
  const item = index.items.get(record.target)
  if (record.mode !== 'visual-only' && (!record.baked || action === 'bake')) {
    writes.push('transform:' + record.target)
    if (item) driverResources(index, [item.key], reads, writes)
  }
  if (action === 'bake' || action === 'unbake')
    writes.push('sequence:' + item!.key)
  if (action !== 'remove') {
    ensure(
      !record.enabled ||
        !others.some(
          (r) =>
            r.enabled &&
            r.target === record.target &&
            r.property === record.property,
        ),
      'Runtime channel already in use',
    )
    others.push(record)
  }
  const placements = {...index.objects.Placements}
  if (others.length) {
    const json = JSON.stringify(
      others.sort((a, b) => (a.instanceId < b.instanceId ? -1 : 1)),
    )
    ensure(json.length <= 4 * 1024 * 1024, 'Runtime storage limit exceeded')
    placements.runtime = json
  } else delete placements.runtime
  return {
    state: update(
      {...index, scene},
      {...index.objects, Placements: placements},
    ),
    reads,
    writes,
    exclusive: false,
    inverse: [inverse],
  }
}
