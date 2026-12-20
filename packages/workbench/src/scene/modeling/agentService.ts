import {
  editTopology,
  topologyFromPacket,
  topologyShape,
  type EditableCommand,
} from './editable'
import {
  independent,
  sourceDepth,
  sourceIssue,
  type SourceIssue,
} from './meshSources'
import {getPlacementEntryForObject} from '../PlacementManager'
import {material, meshObjectCommand} from './meshObjects'
import type {
  TopologyOp,
  TopologyReport,
  TopologyTarget,
} from '../agent/commands/topology'
import {formatSceneObjectId, parseSceneObjectId} from '../agent/objectIds'
import {Vector3, Euler} from 'three'
import {workplane, type PlacementOrigin} from './ground'
import {pointPath} from './pointPath'
import {primitiveAdjustment} from './primitiveModel'
import {privateAPI} from '@dreamerbird/core'
import {hashString} from '../assetLibrary/hash'
import {AgentApiError} from '../agent/errors'
import {isPropSequenced} from '../agent/propAccess'
import type {ProjectUserEditing} from '../projectUserEditing'
import {dimensions, type Offset, type Solid} from './document'
import {inputHash} from './edits'
import {InvalidGeometry} from './kernel'
import {ensureExactGeometry, getSolid} from './output'
import {snapshot, relativeBounds, resolveLinks} from './topology'
import {changeTogether, type Seed} from './commands'
import type {ModelingRuntime} from './runtime'

type Placement = (
  seed: Seed,
  guard: () => boolean,
  includeDemoModel: boolean,
  position?: PlacementOrigin,
  options?: {name?: string},
) => {key: string; persisted: Promise<void>}
type Request = {solid: Solid; guard: () => void}
export type ModelingServiceOptions = {
  runtime: ModelingRuntime
  editing: ProjectUserEditing
  lease?: () => object | undefined
  canEdit: () => boolean
  place: Placement
  includeDemoModel: boolean
}

function geometryError(error: unknown): never {
  if (error instanceof AgentApiError) throw error
  if (error instanceof InvalidGeometry)
    throw new AgentApiError('INVALID_ARGUMENT', 'Invalid modeling geometry', {
      details: {
        nodeId: error.effectId,
        reason: 'INVALID_GEOMETRY',
        crossing: error.crossing,
        detail: error.detail,
      },
    })
  throw new AgentApiError(
    'RESOURCE_LOAD_FAILED',
    'Could not evaluate the solid',
    {details: {reason: String(error)}},
  )
}
export function modelingService(latest: () => ModelingServiceOptions) {
  function capabilities() {
    const {runtime, canEdit, lease} = latest()
    const readOnlyReason = !runtime.config.enabled
      ? 'MODELING_DISABLED'
      : !canEdit() && !lease?.()
        ? 'READ_ONLY'
        : undefined
    return {backend: 'rust-wasm', ...(readOnlyReason ? {readOnlyReason} : {})}
  }
  function writeGuard(guard: () => void) {
    const {runtime, editing} = latest()
    const lease = latest().lease?.()
    const allowed = lease ? () => latest().lease?.() === lease : editing.guard()
    return () => {
      guard()
      if (runtime !== latest().runtime)
        throw new AgentApiError('SCENE_UNAVAILABLE', 'Modeling runtime changed')
      const {readOnlyReason} = capabilities()
      if (readOnlyReason === 'MODELING_DISABLED')
        throw new AgentApiError('CAPABILITY_UNAVAILABLE', readOnlyReason)
      if (readOnlyReason || !allowed())
        throw new AgentApiError('FORBIDDEN', 'Modeling is read-only')
    }
  }
  function mounted(key: string) {
    const result = latest().runtime.mounted.get(key)
    if (!result)
      throw new AgentApiError('OBJECT_NOT_FOUND', 'Native solid not mounted', {
        details: {key},
      })
    return result
  }
  function get(key: string) {
    const {controller} = mounted(key)
    controller.refresh()
    const mesh = controller.packet()
    if (!mesh || !controller.isExact())
      throw new AgentApiError('INVALID_STATE', 'No exact solid available', {
        details: {key, reason: controller.read().status},
      })
    const stamp = controller.linkStamp(),
      hash = inputHash(controller.read())
    const placement = getPlacementEntryForObject(controller.object)?.procedural
    return {
      placementId: placement?.uid,
      sourceId: placement?.sourceId ?? placement?.uid,
      controller,
      mesh,
      inputHash: stamp ? hashString(hash + ':' + stamp) : hash,
    }
  }
  function checkDimensions(
    key: string,
    solid: Solid,
    controller: ReturnType<typeof get>['controller'],
  ) {
    const previous = controller.read()
    for (const k of dimensions) {
      const field = 'modelingParams.' + k
      if (
        previous.size[k] !== solid.size[k] &&
        isPropSequenced(controller.object, field)
      )
        throw new AgentApiError(
          'INVALID_STATE',
          'Use keyframes.set for animated dimensions',
          {details: {key, field}},
        )
    }
  }
  async function apply({
    solid,
    guard,
    key,
    expectedInputHash,
  }: Request & {key: string; expectedInputHash: string}) {
    const check = writeGuard(guard)
    check()
    const {controller, inputHash: currentHash} = get(key)
    if (currentHash !== expectedInputHash)
      throw new AgentApiError('REVISION_CONFLICT', 'Solid changed', {
        details: {currentHash},
      })
    checkDimensions(key, solid, controller)
    try {
      const ok = await controller.change(
        solid,
        true,
        controller.revision(),
        () => {
          check()
          if (mounted(key).controller !== controller)
            throw new AgentApiError('REVISION_CONFLICT', 'Placement replaced')
        },
      )
      if (!ok) {
        check()
        if (controller.read().invalid)
          throw new InvalidGeometry(
            undefined,
            controller.read().failedStep,
            controller.read().detail,
          )
        throw new AgentApiError(
          'REVISION_CONFLICT',
          'Solid changed while applying edits',
        )
      }
    } catch (error) {
      geometryError(error)
    }
  }
  function topologyError(error: unknown): never {
    if (error instanceof AgentApiError) throw error
    const detail = error instanceof Error ? error.message : String(error)
    const match = /command (\d+):/.exec(detail)
    if (!match && /protocol|timed out|wasm|worker|fetch/i.test(detail))
      return geometryError(error)
    throw new AgentApiError('INVALID_ARGUMENT', detail, {
      details: {
        reason: 'INVALID_TOPOLOGY',
        field: match ? 'ops' : 'topology',
        ...(match ? {index: Number(match[1])} : {}),
      },
    })
  }
  function controlMesh({mesh, controller}: ReturnType<typeof get>) {
    try {
      return controller.read().shape.editable ?? topologyFromPacket(mesh)
    } catch (e) {
      return topologyError(e)
    }
  }
  async function inspectTopology(key: string, signal?: AbortSignal) {
    const target = get(key)
    const record = controlMesh(target)
    try {
      const {mesh, diagnostics} = await editTopology(
        record,
        [{op: 'validate'}],
        record.generation,
        {...latest().runtime.config, signal},
      )
      const current = get(key)
      if (
        current.inputHash !== target.inputHash ||
        current.controller !== target.controller
      )
        throw new AgentApiError(
          'REVISION_CONFLICT',
          'Object changed during topology inspection',
        )
      return {mesh, diagnostics}
    } catch (error) {
      signal?.throwIfAborted()
      return topologyError(error)
    }
  }
  function topologyTarget(
    {key, expectedInputHash, expectedGeneration}: Omit<TopologyTarget, 'ops'>,
    check: () => void,
    signal?: AbortSignal,
  ) {
    const current = get(key)
    if (current.inputHash !== expectedInputHash)
      throw new AgentApiError('REVISION_CONFLICT', '建模输入已变化', {
        details: {
          field: 'expectedInputHash',
          currentHash: current.inputHash,
          reason: 'INPUT_HASH_MISMATCH',
        },
      })
    const previous = current.controller.read()
    if (
      !previous.shape.editable &&
      (!independent(previous.shape) ||
        dimensions.some((k) =>
          isPropSequenced(current.controller.object, 'modelingParams.' + k),
        ))
    )
      throw new AgentApiError(
        'INVALID_STATE',
        'Cannot convert a linked or animated base to an editable mesh',
      )
    const record = controlMesh(current)
    const assertCurrent = () => {
      signal?.throwIfAborted()
      check()
      const target = get(key)
      if (
        target.controller !== current.controller ||
        target.inputHash !== expectedInputHash ||
        record.generation !== expectedGeneration
      )
        throw new AgentApiError(
          'REVISION_CONFLICT',
          'Topology changed. Inspect again.',
          {
            details: {
              field: 'expectedGeneration',
              currentGeneration: record.generation,
              currentHash: target.inputHash,
            },
          },
        )
    }
    assertCurrent()
    return {current, previous, record, assertCurrent}
  }
  async function prepareTopology(
    {record, previous, assertCurrent}: ReturnType<typeof topologyTarget>,
    ops: TopologyOp[],
    signal?: AbortSignal,
  ) {
    const first = ops[0]
    let result
    let shape
    const path =
      first.op === 'polyline'
        ? first.points.map((point) => ({
            point: new Vector3(...(point as [number, number, number])),
          }))
        : undefined
    const expanded = path
      ? pointPath(
          record,
          first.op === 'polyline' && first.closed ? [...path, path[0]] : path,
          true,
        )
      : undefined
    try {
      result = await editTopology(
        record,
        expanded?.commands ?? (ops as EditableCommand[]),
        record.generation,
        {...latest().runtime.config, signal},
      )
      shape = topologyShape(result.mesh, previous.shape)
    } catch (error) {
      assertCurrent()
      if (expanded && error instanceof Error) {
        error = new Error(error.message.replace(/command \d+:/, 'command 0:'))
      }
      return topologyError(error)
    }
    assertCurrent()
    const {
      mesh: {generation},
      selection,
      remap,
      diagnostics,
    } = result
    return {
      solid: {...previous, shape},
      report: {
        generation,
        selection: expanded
          ? {...selection, vertices: expanded.vertices}
          : selection,
        remap,
        diagnostics,
      },
    }
  }
  async function applyTopology({
    key,
    expectedInputHash,
    expectedGeneration,
    ops,
    guard,
    signal,
    preflight,
  }: {
    key: string
    expectedInputHash: string
    expectedGeneration: number
    ops: TopologyOp[]
    guard: () => void
    preflight?: (solid: Solid) => void
    signal?: AbortSignal
  }): Promise<TopologyReport> {
    const check = writeGuard(guard)
    check()
    const target = topologyTarget(
      {key, expectedInputHash, expectedGeneration},
      check,
      signal,
    )
    const first = ops[0]
    if (first.op === 'separate' || first.op === 'join') {
      const participants = [{key, target}]
      if (first.op === 'join') {
        const seen = new Set([key])
        for (const entry of first.targets) {
          const ref = parseSceneObjectId(entry.objectId)
          if (ref.kind !== 'model' || seen.has(ref.key))
            throw new AgentApiError(
              'INVALID_ARGUMENT',
              'Expected distinct model IDs',
              {
                details: {field: 'targets', objectId: entry.objectId},
              },
            )
          seen.add(ref.key)
          try {
            participants.push({
              key: ref.key,
              target: topologyTarget({...entry, key: ref.key}, check, signal),
            })
          } catch (error) {
            if (error instanceof AgentApiError)
              throw new AgentApiError(error.code, error.message, {
                details: {
                  ...(error.details as object),
                  objectId: entry.objectId,
                },
              })
            throw error
          }
        }
      }
      const created: string[] = []
      const remaps: Record<string, number>[] = []
      const selection = 'selection' in first ? first.selection : undefined
      let issue: SourceIssue | undefined
      const ok = await meshObjectCommand(
        participants.map((p) => mounted(p.key)),
        first.op === 'join'
          ? 'join'
          : 'mode' in first
            ? first.mode
            : 'selected',
        undefined,
        {
          preflight,
          selection,
          created,
          remaps,
          onIssue: (reason) => {
            issue = reason
          },
          guard: () => {
            signal?.throwIfAborted()
            check()
            return participants.every(
              (p) => mounted(p.key).controller === p.target.current.controller,
            )
          },
        },
      )
      if (!ok) {
        for (const p of participants) p.target.assertCurrent()
        throw new AgentApiError(
          'INVALID_STATE',
          issue
            ? 'Cannot restore join sources. Keep the current mesh or undo the intervening edits.'
            : 'Select only the participating static objects. Check geometry, references and materials.',
          {
            details: {
              key,
              field: 'base.sources',
              reason: issue ?? 'INVALID_PLACEMENT',
            },
          },
        )
      }
      return {
        created: created.map((key) => formatSceneObjectId('model', key)),
        remaps,
      }
    }
    const {solid, report} = await prepareTopology(target, ops, signal)
    if (preflight) {
      preflight(solid)
      return report
    }
    await apply({
      key,
      solid,
      expectedInputHash,
      guard: () => {
        signal?.throwIfAborted()
        check()
      },
    })
    return report
  }

  async function applyTopologyMulti(
    targets: TopologyTarget[],
    guard: () => void,
    signal?: AbortSignal,
  ) {
    const check = writeGuard(guard)
    check()
    let index = 0
    try {
      // Capture every placement up front, even when two meshes use the same
      // local element IDs. A replaced controller invalidates the whole batch.
      const snapshots = targets.map((target, i) => {
        index = i
        return topologyTarget(target, check, signal)
      })
      const edits = []
      const reports = []
      for (const [i, snapshot] of snapshots.entries()) {
        index = i
        const {solid, report} = await prepareTopology(
          snapshot,
          targets[i].ops,
          signal,
        )
        const {controller} = snapshot.current
        edits.push({controller, revision: controller.revision(), solid})
        reports.push(report)
      }
      for (const [i, snapshot] of snapshots.entries()) {
        index = i
        snapshot.assertCurrent()
      }
      const checkBatch = () => {
        signal?.throwIfAborted()
        check()
        for (const [i, {key}] of targets.entries()) {
          index = i
          if (mounted(key).controller !== snapshots[i].current.controller)
            throw new AgentApiError('REVISION_CONFLICT', 'Placement replaced')
        }
        index = -1
      }
      checkBatch()
      if (!(await changeTogether(edits, true, () => true, checkBatch)))
        throw new AgentApiError(
          'REVISION_CONFLICT',
          'Topology changed while applying edits',
        )
      return reports
    } catch (error) {
      signal?.throwIfAborted()
      if (index >= 0 && error instanceof AgentApiError)
        throw new AgentApiError(error.code, error.message, {
          details: {
            ...(error.details as object),
            targetIndex: index,
            objectId: formatSceneObjectId('model', targets[index].key),
          },
          retryable: error.retryable,
        })
      return geometryError(error)
    }
  }
  return {
    inspectSources({
      controller,
      placementId,
      sourceId,
    }: ReturnType<typeof get>) {
      const {shape} = controller.read()
      const value = controller.object.value
      const sources = shape.sources
      return {
        ...(placementId ? {placementId} : {}),
        ...(sourceId ? {sourceId} : {}),
        ...(sources
          ? {
              sources: {
                depth: sourceDepth(sources),
                units: JSON.stringify(sources).length,
                parts: sources.parts.map(({key, sourceId}) => ({
                  key,
                  ...(sourceId ? {sourceId} : {}),
                })),
                issue: sourceIssue(shape, value, material(value)?.color),
              },
            }
          : {}),
      }
    },
    inspectTopology,
    checkDimensions,
    applyTopology,
    applyTopologyMulti,
    capabilities,
    writeGuard,
    get,
    async referenceFrame(key: string, prefix: Solid) {
      const {scene, controller} = mounted(key)
      if (
        controller.isExact() &&
        inputHash(controller.read()) === inputHash(prefix)
      )
        return controller.packet()
      const target = getSolid(scene, key)
      if (!target)
        throw new AgentApiError('INVALID_STATE', 'No exact solid available')
      try {
        const shape = resolveLinks(scene, target.mesh, prefix.shape, true).shape
        const packet = await latest().runtime.evaluate(
          {},
          prefix.size,
          false,
          shape,
        )
        if (!packet) throw new InvalidGeometry()
        return packet
      } catch (error) {
        return geometryError(error)
      }
    },
    cutter(key: string, otherKey: string) {
      const {scene} = mounted(key)
      const target = getSolid(scene, key)
      const tool = getSolid(scene, otherKey)
      tool?.controller.refresh()
      const triangles =
        target && tool?.controller.isExact() && snapshot(target.mesh, tool.mesh)
      if (!tool || !triangles)
        throw new AgentApiError(
          'INVALID_STATE',
          'Choose another exact solid as the Boolean operand',
        )
      return {source: tool.id, triangles}
    },
    constraint(key: string, otherKey: string) {
      const {scene} = mounted(key)
      const target = getSolid(scene, key),
        other = getSolid(scene, otherKey)
      if (!target || !other || target === other || !other.controller.isExact())
        throw new AgentApiError('INVALID_STATE', 'Choose another ready solid')
      try {
        return {
          source: other.id,
          bounds: relativeBounds(target.mesh, other.mesh),
        }
      } catch (error) {
        geometryError(error)
      }
    },
    async analyze(key: string, height: number, peerKey?: string) {
      try {
        const {scene, controller} = mounted(key)
        const points = () => {
          if (!peerKey) return
          const target = getSolid(scene, key)
          const other = getSolid(scene, peerKey)
          const data =
            target &&
            other?.controller.isExact() &&
            snapshot(target.mesh, other.mesh)
          if (!data)
            throw new AgentApiError(
              'INVALID_STATE',
              'Comparison requires two exact solids',
            )
          return data
        }
        const bytes = await controller.geometry(
          {format: 'json', height},
          peerKey ? points : undefined,
        )
        return JSON.parse(new TextDecoder().decode(bytes)) as Record<
          string,
          unknown
        >
      } catch (error) {
        geometryError(error)
      }
    },
    async ensure(key: string, signal?: AbortSignal) {
      const {scene, controller} = mounted(key)
      const sequence = controller.object.sheet.sequence
      // Inspect shares the current viewport evaluation. Cancelling a read must
      // not leave the inspector waiting for a mesh that will never arrive.
      signal?.throwIfAborted()
      await ensureExactGeometry(
        scene,
        Math.round(sequence.position * privateAPI(sequence).subUnitsPerUnit),
        undefined,
        key,
      )
      signal?.throwIfAborted()
    },
    async create({
      solid,
      guard,
      name,
      position,
      normal,
    }: Request & {name?: string; position?: Offset; normal?: Offset}) {
      const check = writeGuard(guard)
      check()
      const {runtime, place, includeDemoModel} = latest()
      try {
        const mesh = await runtime.evaluate({}, solid.size, false, solid.shape)
        check()
        if (!mesh)
          throw new AgentApiError('SCENE_UNAVAILABLE', 'Modeling cancelled')
        // React may mount in another tick. Recheck the same revision inside
        // the placement effect, and relay any conflict back to this request.
        let rejected: unknown
        let origin: PlacementOrigin | undefined = position
        if (
          position &&
          (normal || solid.shape.effects?.[0]?.kind === 'operation')
        ) {
          const frame = workplane(
            new Vector3().copy(position),
            normal ? new Vector3().copy(normal) : new Vector3(0, 1, 0),
          )
          const pivot =
            solid.shape.effects?.[0]?.kind === 'operation'
              ? primitiveAdjustment(mesh)
              : new Vector3()
          const {x, y, z} = pivot.applyMatrix4(frame)
          const rotation = new Euler().setFromRotationMatrix(frame, 'XYZ')
          origin = {
            x,
            y,
            z,
            rotation: {x: rotation.x, y: rotation.y, z: rotation.z},
          }
        }
        const ticket = place(
          {...solid, mesh},
          () => {
            try {
              check()
              return true
            } catch (error) {
              rejected = error
              return false
            }
          },
          includeDemoModel,
          origin,
          {name},
        )
        try {
          await ticket.persisted
        } catch (error) {
          throw rejected ?? error
        }
        const {controller} = mounted(ticket.key)
        controller.refresh()
        await controller.awaitExact()
        get(ticket.key)
        return ticket.key
      } catch (error) {
        return geometryError(error)
      }
    },
    apply,
  }
}
export type ModelingHandlers = ReturnType<typeof modelingService>
