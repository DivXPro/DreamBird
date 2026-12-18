import {multiTopologyBatch} from '../agent/commands/topology'
import type {Call} from '../agent/pipe/parser'
import {applyEdits} from '../modeling/edits'
import {encode, type Solid} from '../modeling/document'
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

export function editSolid(current: Solid, call: Call): Solid {
  const api = kernel
  if (!api) throw new Error('宿主未加载建模内核')
  const [first, second, third] = call.args
  const solve = (solid: Solid) => {
    if (!independent(solid.shape)) throw new Error('修改器依赖需要宿主求值')
    return api.evaluate(solid.size, solid.shape)
  }
  if (call.text === 'meshEdit') {
    if (!current.shape.editable && !independent(current.shape))
      throw new Error('关联几何无法转换为可编辑网格')
    const mesh = current.shape.editable ?? topologyFromPacket(solve(current))
    const commands = multiTopologyBatch(JSON.parse(String(first))).map(
      (command) => {
        if (command.op === 'polyline') throw new Error('暂不支持折线建模')
        return command
      },
    )
    const result = api.edit({
      mesh,
      expectedGeneration: mesh.generation,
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
        item.op === 'append' &&
        ['recipe', 'constraint', 'boolean'].includes(item.modifier?.kind),
    )
  )
    throw new Error('修改器依赖需要宿主求值')
  const next = applyEdits(current, ops, solve)
  solve(next)
  return next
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
