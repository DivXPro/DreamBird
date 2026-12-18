import {geometryLimits} from '../modeling/budget'
import {multiTopologyBatch} from '../agent/commands/topology'
import type {Call} from '../agent/pipe/parser'
import {applyEdits} from '../modeling/edits'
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

export class StaleTopologyError extends Error {}

export function editSolid(current: Solid, call: Call): Solid {
  const api = kernel
  if (!api) throw new Error('宿主未加载建模内核')
  const [first, second, third] = call.args
  const solve = (solid: Solid) => {
    if (!independent(solid.shape)) throw new Error('修改器依赖需要宿主求值')
    return api.evaluate(solid.size, solid.shape)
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
    const commands = multiTopologyBatch(JSON.parse(String(first))).map(
      (command) => {
        if (command.op === 'polyline') throw new Error('暂不支持折线建模')
        return command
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
        : JSON.parse(String(first))
  if (
    !Array.isArray(ops) ||
    ops.some(
      (item) =>
        ((item.op === 'setParam' || item.op === 'bindParam') &&
          item.field === 'code') ||
        (item.op === 'append' &&
          (['constraint', 'boolean'].includes(item.modifier?.kind) ||
            (item.modifier?.kind === 'recipe' &&
              (!item.modifier.asset ||
                item.modifier.code !== 'result = base')))),
    )
  )
    throw new Error('修改器依赖需要宿主求值')
  const next = applyEdits(current, ops, solve)
  solve(next)
  return next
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
