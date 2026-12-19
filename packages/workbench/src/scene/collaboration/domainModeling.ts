import {placementWorld} from './domainParent'
import type {Item, SceneIndex} from './domainScene'
import {ensure} from './domainPipe'
import {geometryLimits} from '../modeling/budget'
import {multiTopologyBatch} from '../agent/commands/topology'
import type {Call} from '../agent/pipe/parser'
import {pointPath} from '../modeling/pointPath'
import {presetFields} from '../modeling/recipes'
import {applyEdits, maxBatch} from '../modeling/edits'
import {Matrix4, Vector3} from 'three'
import {
  appendEffect,
  type BooleanOp,
  decode,
  encode,
  type Solid,
} from '../modeling/document'
import {topologyShape, topologyFromPacket} from '../modeling/editable'
import {bindKernel, bindTopology} from '../modeling/kernel'
import {independent} from '../modeling/meshSources'

function modeling(instance: WebAssembly.Instance) {
  return {evaluate: bindKernel(instance, 0), edit: bindTopology(instance)}
}
let kernel: ReturnType<typeof modeling> | undefined

export function configureSharedModeling(instance: WebAssembly.Instance) {
  kernel = modeling(instance)
}

export function hasSharedModeling() {
  return kernel !== undefined
}

export function evaluatePart(solid: Solid) {
  if (!kernel || !independent(solid.shape)) throw new Error('需要独立网格')
  return kernel.evaluate(solid.size, solid.shape)
}

export function evaluateTerrain(index: SceneIndex, item: Item, solid: Solid) {
  ensure(kernel, '宿主未加载建模内核')
  const resolved = resolveModelingInputs(index, item, 1, () => {}).resolved(
    solid,
  )
  return kernel.evaluate(resolved.size, resolved.shape)
}

export class StaleTopologyError extends Error {}

// PointPlacement emits one transaction containing vertex creation, edges
// and an optional fill. Validate each chunk with the public schema and send
// the entire path to the kernel once (one generation, no intermediate writes).
function topologyInput(input: unknown) {
  if (!Array.isArray(input) || input.length <= maxBatch)
    return multiTopologyBatch(input)
  ensure(
    input.length <= 1024 &&
      input.every((item) =>
        ['createVertex', 'connect', 'fill'].includes(item?.op),
      ),
    '超出绘制命令限制',
  )
  return Array.from({length: Math.ceil(input.length / maxBatch)}, (_, i) =>
    multiTopologyBatch(input.slice(i * maxBatch, (i + 1) * maxBatch)),
  ).flat()
}
export function editSolid(
  current: Solid,
  call: Call,
  resolver?: ReturnType<typeof resolveModelingInputs>,
  importOps?: unknown,
): Solid {
  const api = kernel
  if (!api) throw new Error('宿主未加载建模内核')
  const [first, second, third] = call.args
  const solve = (solid: Solid) => {
    if (!resolver && !independent(solid.shape))
      throw new Error('修改器依赖需要宿主求值')
    return api.evaluate(
      solid.size,
      resolver?.resolved(solid).shape ?? solid.shape,
    )
  }
  if (call.text === 'convertTopology' || call.text === 'restoreTopology') {
    const {shape: source, size} = current
    const shape =
      call.text === 'restoreTopology'
        ? decode(source.editableSource ?? '')
        : topologyShape(topologyFromPacket(solve(current)), source)
    if (!shape) throw new Error('缺少有效的拓扑来源')
    const next = {size, shape}
    solve(next)
    return next
  }
  if (call.text === 'meshEdit') {
    if (!current.shape.editable && !independent(current.shape))
      throw new Error('关联几何无法转换为可编辑网格')
    const mesh = current.shape.editable ?? topologyFromPacket(solve(current))
    const expectedGeneration = Number(
      call.options.get('generation') ?? mesh.generation,
    )
    if (expectedGeneration !== mesh.generation)
      throw new StaleTopologyError('网格代际已变化，请重新选择网格元素')
    const commands = topologyInput(JSON.parse(String(first))).flatMap(
      (command) => {
        if (command.op !== 'polyline') return [command]
        const path = command.points.map((point) => ({
          point: new Vector3().fromArray(point),
        }))
        if (command.closed) path.push(path[0])
        return pointPath(mesh, path, true).commands
      },
    )
    const result = api.edit({
      mesh,
      expectedGeneration,
      commands,
    })
    if (result.mesh.generation !== mesh.generation + 1)
      throw new Error('网格代际不匹配')
    const next = {
      size: current.size,
      shape: topologyShape(result.mesh, current.shape),
    }
    solve(next)
    return next
  }
  const ops =
    call.text === 'bevel'
      ? [
          {
            op: 'append',
            modifier: {
              id: 'bevel',
              kind: 'chamfer',
              enabled: true,
              width: first,
            },
          },
        ]
      : call.text === 'resize'
        ? [{op: 'setParam', id: first, field: second, value: third}]
        : importOps ?? JSON.parse(String(first))
  if (
    !Array.isArray(ops) ||
    ops.some(
      (item) =>
        ((item.op === 'setParam' || item.op === 'bindParam') &&
          item.field === 'code' &&
          (item.op !== 'setParam' ||
            typeof item.value !== 'string' ||
            item.value.length > 8192 ||
            presetFields(item.value).index < 0 ||
            !current.shape.effects?.some(
              (e) => e.id === item.id && e.kind === 'recipe' && !e.asset,
            ))) ||
        (item.op === 'append' &&
          (item.modifier?.kind === 'boolean' ||
            (item.modifier?.kind === 'constraint' &&
              typeof item.modifier.relativeTo !== 'string') ||
            (item.modifier?.kind === 'recipe' &&
              (item.modifier.asset
                ? item.modifier.code !== 'result = base'
                : typeof item.modifier.code !== 'string' ||
                  item.modifier.code.length > 8192 ||
                  presetFields(item.modifier.code).index < 0)))),
    )
  )
    throw new Error('修改器依赖需要宿主求值')
  // Freeze only the selected link, using the live host-side cutter even
  // when this modifier is currently disabled. Never accept client triangles.
  if (ops.length === 1 && ops[0]?.op === 'freeze') {
    const {id} = ops[0]
    const effect = current.shape.effects?.find((e) => e.id === id)
    ensure(
      resolver &&
        typeof id === 'string' &&
        Object.keys(ops[0]).length === 2 &&
        effect?.kind === 'boolean' &&
        effect.source,
      '需要关联布尔修改器',
    )
    const {source, ...snapshot} = effect
    const triangles = resolver.triangles(JSON.parse(source)[1])
    const next = {
      ...current,
      shape: {
        ...current.shape,
        effects: current.shape.effects?.map((e) =>
          e === effect ? {...snapshot, triangles} : e,
        ),
      },
    }
    solve(next)
    return next
  }
  const next = applyEdits(current, ops, solve, resolver?.link)
  solve(next)
  return next
}

// Resolve the live geometry in dependency order without overwriting the
// persisted fallback snapshots. Cache only inside this single evaluation.
export function resolveModelingInputs(
  index: SceneIndex,
  target: Item,
  owners: number,
  read: (item: Item) => void,
) {
  const cache = new Map<Item, Solid>()
  const visiting = new Set<Item>()
  function inputs(owner: Item, id: string) {
    const source = index.items.get(id)
    ensure(
      source?.solid &&
        owner.solid &&
        source.mesh !== owner.mesh &&
        source.mesh !== target.mesh &&
        owners === 1,
      '约束需要独立目标和有效来源',
    )
    read(source)
    const solid = cache.get(source) ?? resolved(source.solid, source)
    cache.set(source, solid)
    return {
      source: JSON.stringify([source.key, source.uid]),
      args: [
        owner.solid,
        solid,
        placementWorld(index, owner, true).world,
        placementWorld(index, source, true).world,
      ] as const,
    }
  }
  function link(id: string) {
    const input = inputs(target, id)
    return {source: input.source, bounds: constraintBounds(...input.args)}
  }
  function resolved(solid: Solid, owner = target): Solid {
    if (independent(solid.shape)) return solid
    ensure(!visiting.has(owner), '修改器循环引用')
    visiting.add(owner)
    const effects = solid.shape.effects?.map((effect) => {
      if (!('source' in effect) || !effect.source || !effect.enabled)
        return effect
      const {args} = inputs(owner, JSON.parse(effect.source)[1])
      if (effect.kind === 'constraint')
        return {...effect, bounds: constraintBounds(...args)}
      return {...effect, triangles: booleanTriangles(...args)}
    })
    visiting.delete(owner)
    return {...solid, shape: {...solid.shape, effects}}
  }
  function triangles(id: string) {
    return booleanTriangles(...inputs(target, id).args)
  }
  return {link, resolved, triangles}
}

function constraintBounds(
  target: Solid,
  tool: Solid,
  targetWorld: Matrix4,
  toolWorld: Matrix4,
) {
  if (!kernel) throw new Error('宿主未加载建模内核')
  const positions = kernel.evaluate(tool.size, tool.shape).positions
  const world = (matrix: Matrix4, solid: Solid) => {
    const {x, y, z} = solid.shape.offset ?? {x: 0, y: 0, z: 0}
    return matrix.clone().multiply(new Matrix4().makeTranslation(x, y, z))
  }
  const relative = world(targetWorld, target)
    .invert()
    .multiply(world(toolWorld, tool))
  const min = new Vector3(Infinity, Infinity, Infinity)
  const max = new Vector3(-Infinity, -Infinity, -Infinity)
  const point = new Vector3()
  for (let i = 0; i < positions.length; i += 3) {
    point.fromArray(positions, i).applyMatrix4(relative)
    min.min(point)
    max.max(point)
  }
  const bounds: [number, number, number, number, number, number] = [
    min.x,
    min.y,
    min.z,
    max.x,
    max.y,
    max.z,
  ]
  if (!bounds.every(Number.isFinite)) throw new Error('无效约束边界')
  return bounds
}

function booleanTriangles(
  target: Solid,
  tool: Solid,
  targetWorld: Matrix4,
  toolWorld: Matrix4,
) {
  if (!kernel) throw new Error('宿主未加载建模内核')
  const packet = kernel.evaluate(tool.size, tool.shape)
  if (
    packet.wires ||
    packet.indices.length > geometryLimits.maxTriangles * 3 ||
    (packet.editable && !packet.editable.diagnostics.solid)
  )
    throw new Error('布尔输入需要封闭网格')
  function world(matrix: Matrix4, solid: Solid) {
    const {x, y, z} = solid.shape.offset ?? {x: 0, y: 0, z: 0}
    return matrix.clone().multiply(new Matrix4().makeTranslation(x, y, z))
  }
  const relative = world(targetWorld, target)
    .invert()
    .multiply(world(toolWorld, tool))
  const triangles: number[] = []
  const point = new Vector3()
  const order = relative.determinant() < 0 ? [0, 2, 1] : [0, 1, 2]
  for (let i = 0; i < packet.indices.length; i += 3)
    for (const j of order) {
      point
        .fromArray(packet.positions, 3 * packet.indices[i + j])
        .applyMatrix4(relative)
      triangles.push(
        Math.fround(point.x),
        Math.fround(point.y),
        Math.fround(point.z),
      )
    }
  return triangles
}

export function combineSolids(
  target: Solid,
  tool: Solid,
  targetWorld: Matrix4,
  toolWorld: Matrix4,
  operation: BooleanOp,
  source?: string,
): Solid {
  if (!kernel || !independent(target.shape) || !independent(tool.shape))
    throw new Error('布尔输入需要独立几何')
  const triangles = booleanTriangles(target, tool, targetWorld, toolWorld)
  const shape = decode(
    encode(
      appendEffect(target.shape, {
        kind: 'boolean',
        operation,
        triangles,
        ...(source && {source}),
      }),
    ),
  )
  if (!shape) throw new Error('布尔结果超过文档限制')
  kernel.evaluate(target.size, shape)
  return {size: target.size, shape}
}

export function applyStack(solid: Solid): Solid {
  if (!kernel || !independent(solid.shape))
    throw new Error('无法安全应用修改器')
  const mesh = topologyFromPacket(kernel.evaluate(solid.size, solid.shape))
  const shape = topologyShape(mesh)
  if (solid.shape.offset) shape.offset = solid.shape.offset
  kernel.evaluate(solid.size, shape)
  return {size: solid.size, shape}
}

export function sameSolid(a: Solid, b: Solid) {
  return (
    encode(a.shape) === encode(b.shape) &&
    a.size.width === b.size.width &&
    a.size.height === b.size.height &&
    a.size.depth === b.size.depth
  )
}

// Clipboard snapshots retain modifier references. Validate their live mesh in
// the destination coordinate system without baking it into the stored document.
export function evaluateSnapshot(index: SceneIndex, item: Item) {
  ensure(kernel && item.solid, '宿主未加载建模内核')
  const owners = [...index.items.values()].filter(
    (owner) => owner.mesh === item.mesh,
  )
  const resolver = resolveModelingInputs(
    index,
    item,
    owners.length,
    (source) => {
      ensure(!source.props.locked, '修改器来源已锁定')
    },
  )
  const solid = resolver.resolved(item.solid)
  kernel.evaluate(solid.size, solid.shape)
}
