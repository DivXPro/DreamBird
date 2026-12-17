import {
  decode,
  dimensions,
  initialSize,
  modifierStack,
  validSize,
  type Dimensions,
} from '../modeling/document'

/** Only these references and the embedded controls belong to a snapshot. */
export type GeometryReference = Readonly<{
  placementId: string
  resourceId: string
  sourceId: string
  transform?: string
}>
export type GeometryResource = Readonly<{
  resourceId: string
  document: string
  params: Readonly<Dimensions>
}>
export type GeometryScene = {
  placements: readonly GeometryReference[]
  resources: readonly GeometryResource[]
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {}
}

function id(value: unknown) {
  return typeof value === 'string' && value.length ? value : undefined
}

/** Read static M31-A data in place. The Theatre key locates a document only.
 * Legacy copies may have the same sourceId, which never implies instancing. */
export function readSceneGeometry(snapshot: unknown): GeometryScene {
  const placements: GeometryReference[] = []
  const resources: GeometryResource[] = []
  const sheet = record(record(record(snapshot).sheetsById).Scene)
  const objects = record(record(sheet.staticOverrides).byObject)
  const list = record(objects.Placements).list
  if (typeof list !== 'string') return {placements, resources}
  try {
    const entries: unknown = JSON.parse(list)
    if (!Array.isArray(entries)) return {placements, resources}
    for (const entry of entries) {
      const {key, procedural, position} = record(entry)
      const info = record(procedural)
      const placementId = id(info.uid)
      if (!placementId || typeof key !== 'string') continue
      const resourceId = id(info.resourceId) ?? 'embedded:' + placementId
      const {modelingDocument, modelingParams, ...props} = record(objects[key])
      placements.push({
        placementId,
        resourceId,
        sourceId: id(info.sourceId) ?? placementId,
        transform: JSON.stringify([position, props]),
      })
      if (info.schema !== 1 || typeof modelingDocument !== 'string') continue
      const params = {...initialSize}
      for (const dim of dimensions) {
        const n = record(modelingParams)[dim]
        if (n !== undefined) params[dim] = typeof n === 'number' ? n : NaN
      }
      resources.push({resourceId, document: modelingDocument, params})
    }
  } catch {
    // A broken placement list must not prevent recovering the original file.
    return {placements: [], resources: []}
  }
  return {placements, resources}
}

export class GeometryReferenceError extends Error {
  constructor(
    readonly placementId: string,
    readonly resourceId?: string,
    readonly dependencyId?: string,
  ) {
    super(
      'Unavailable geometry: ' +
        [placementId, resourceId, dependencyId].filter(Boolean).join(' / '),
    )
    this.name = 'GeometryReferenceError'
  }
}

type ModifierVersion = Readonly<{
  id: string
  parameters: number
  output: number
  dependency?: GeometryInput
}>

export type GeometryInput = GeometryReference &
  GeometryResource &
  Readonly<{
    generation: number
    version: number
    modifiers: readonly ModifierVersion[]
    reads: readonly Readonly<{resourceId: string; version: number}>[]
  }>

// Existing constraints and booleans encode [Theatre key, uid]. Resolving the
// key alone could silently redirect an operation to a replacement placement.
function linkedPlacement(source?: string) {
  if (!source?.startsWith('[')) return source
  try {
    const pair: unknown = JSON.parse(source)
    if (Array.isArray(pair)) return id(pair[1]) ?? source
  } catch {
    // Explicit fixture IDs can also be arbitrary strings.
  }
  return source
}

function describe(document: string) {
  const shape = decode(document)
  if (!shape) return
  const {modifiers, ...control} = JSON.parse(document)
  const stack = modifierStack(shape).map((m, i) => ({
    id: m.id,
    parameters: JSON.stringify(modifiers[i]),
    source:
      (m.kind === 'constraint' || m.kind === 'boolean') && m.enabled
        ? linkedPlacement(m.source)
        : undefined,
  }))
  return {
    control: JSON.stringify(control),
    generation: shape.editable?.generation ?? 0,
    stack,
    linked: stack.some((m) => !!m.source),
  }
}

// Use monotonic process-local revisions. Restoring identical bytes through undo
// must never revive a ticket issued before the intervening edit.
export function createGeometryIndex() {
  let revision = 0
  let inputs = new Map<string, GeometryInput>()
  let errors = new Map<string, GeometryReferenceError>()
  type Stage = {index: number; parameters: string; stamp: ModifierVersion}
  type Chain = {
    transform?: string
    control: string
    params: Readonly<Dimensions>
    version: number
    stages: Map<string, Stage>
  }
  let previous = new Map<string, Chain>()
  // Keep summaries only for current embedded documents. An unrelated commit
  // or a second instance must not decode or reserialize a large control mesh.
  let documents = new Map<string, ReturnType<typeof describe>>()

  function update(scene: GeometryScene) {
    const placements = new Map<string, GeometryReference>()
    const resources = new Map<string, GeometryResource | undefined>()
    inputs = new Map()
    errors = new Map()
    for (const ref of scene.placements) {
      if (placements.has(ref.placementId)) {
        errors.set(
          ref.placementId,
          new GeometryReferenceError(ref.placementId, ref.resourceId),
        )
      }
      placements.set(ref.placementId, ref)
    }
    for (const resource of scene.resources) {
      const old = resources.get(resource.resourceId)
      const conflict =
        resources.has(resource.resourceId) &&
        (!old ||
          old.document !== resource.document ||
          dimensions.some((k) => old.params[k] !== resource.params[k]))
      resources.set(resource.resourceId, conflict ? undefined : resource)
    }
    const next = new Map<string, Chain>()
    const summaries = new Map<string, ReturnType<typeof describe>>()
    const visiting = new Set<string>()
    function visit(placementId: string): GeometryInput | undefined {
      const ref = placements.get(placementId)
      if (!ref || errors.has(placementId) || visiting.has(placementId)) return
      const cached = inputs.get(placementId)
      if (cached) return cached
      const {resourceId} = ref
      const resource = resources.get(resourceId)
      function missing(dependencyId?: string) {
        errors.set(
          placementId,
          new GeometryReferenceError(placementId, resourceId, dependencyId),
        )
        return undefined
      }
      if (!resource || !validSize(resource.params)) return missing()
      const {document, params} = resource
      if (!documents.has(document)) documents.set(document, describe(document))
      const summary = documents.get(document)
      summaries.set(document, summary)
      if (!summary) return missing()
      const {control, generation, linked, stack} = summary
      // Relative transforms matter only for linked booleans and constraints.
      const key = JSON.stringify([resourceId, linked ? placementId : null])
      const prior = next.get(key) ?? previous.get(key)
      const stages = new Map<string, Stage>()
      let changed =
        prior?.control !== control ||
        dimensions.some((k) => params[k] !== prior.params[k])
      visiting.add(placementId)
      for (const [i, modifier] of stack.entries()) {
        const {source, parameters} = modifier
        const dependency = source ? visit(source) : undefined
        if (source && !dependency) {
          visiting.delete(placementId)
          return missing(source)
        }
        const old = prior?.stages.get(modifier.id)
        const stamp = old?.stamp
        const same = old?.parameters === parameters
        changed ||=
          !same ||
          old?.index !== i ||
          stamp?.dependency?.version !== dependency?.version ||
          stamp?.dependency?.transform !== dependency?.transform ||
          (!!source && prior?.transform !== ref.transform)
        stages.set(modifier.id, {
          index: i,
          parameters,
          stamp: Object.freeze({
            id: modifier.id,
            parameters: same ? stamp!.parameters : ++revision,
            output: changed ? ++revision : stamp!.output,
            dependency,
          }),
        })
      }
      visiting.delete(placementId)
      const version =
        changed || prior?.stages.size !== stages.size
          ? ++revision
          : prior.version
      const size = Object.freeze({...params})
      next.set(key, {
        transform: ref.transform,
        control,
        params: size,
        version,
        stages,
      })
      const reads = new Map<
        string,
        Readonly<{resourceId: string; version: number}>
      >()
      reads.set(resourceId, Object.freeze({resourceId, version}))
      for (const {stamp} of stages.values()) {
        for (const read of stamp.dependency?.reads ?? [])
          reads.set(read.resourceId, read)
      }
      const input = Object.freeze({
        reads: Object.freeze([...reads.values()]),
        ...ref,
        document,
        params: size,
        generation,
        version,
        modifiers: Object.freeze(Array.from(stages.values(), (m) => m.stamp)),
      })
      inputs.set(placementId, input)
      return input
    }
    for (const placementId of placements.keys()) visit(placementId)
    documents = summaries
    previous = next
  }
  return {
    update,
    find: (placementId: string) => inputs.get(placementId),
    resolve(placementId: string) {
      const input = inputs.get(placementId)
      if (!input)
        throw errors.get(placementId) ?? new GeometryReferenceError(placementId)
      return input
    },
  }
}
