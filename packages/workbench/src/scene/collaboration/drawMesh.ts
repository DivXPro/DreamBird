import type {Call} from '../agent/pipe/parser'
import {emptyTopology, topologyShape} from '../modeling/editable'
import {
  initialSize,
  box,
  validSize,
  decode,
  encode,
  type Solid,
} from '../modeling/document'
import {createSolid} from '../modeling/edits'
import {validOperation} from '../modeling/recipes'
import {editSolid, evaluatePart} from './domainModeling'
import {ensure} from './domainPipe'

// Rebuild the solid from the sketch inputs. A client cannot provide a
// document, a file, a historical mesh, or an arbitrary modifier stack.
export function drawMesh(call: Call) {
  const {options} = call
  let solid: Solid
  let position = {x: 0, y: 0, z: 0}
  let rotation: typeof position | undefined
  if (options.has('draw')) {
    const commands = String(options.get('draw'))
    solid = editSolid(
      {shape: topologyShape(emptyTopology()), size: initialSize},
      {...call, text: 'meshEdit', args: [commands], options: new Map()},
    )
    const record = solid.shape.editable
    ensure(record?.vertices.length, '绘制需要顶点')
    const [x, y, z] = record.vertices[0].position
    position = {x, y, z}
    for (const v of record.vertices) {
      const [a, b, c] = v.position
      v.position = [a - x, b - y, c - z]
    }
  } else if (options.has('profile')) {
    const {size, origin, points, operation} = JSON.parse(
      String(options.get('profile')),
    )
    ensure(validSize(size) && !(points && operation), '无效建模尺寸')
    if (origin) {
      const {x, y, z} = origin
      position = {x, y, z}
      if (origin.rotation) {
        const {x, y, z} = origin.rotation
        rotation = {x, y, z}
      }
      ensure(
        [...Object.values(position), ...Object.values(rotation ?? {})].every(
          Number.isFinite,
        ),
        '无效放置变换',
      )
    }
    const {width, height, depth} = size
    if (points) {
      ensure(Array.isArray(points) && points.length >= 3, '无效轮廓')
      solid = createSolid({
        kind: 'profileExtrusion',
        id: 'profile',
        plane: 'XZ',
        points,
        height,
      })
    } else {
      solid = {shape: box, size: {width, height, depth}}
      if (operation !== undefined) {
        ensure(validOperation(operation), '无效建模操作')
        solid.shape = {
          ...box,
          effects: [
            {
              kind: 'operation',
              id: 'op1',
              enabled: true,
              op: operation.op,
              params: operation.params,
            },
          ],
        }
      }
    }
  } else return
  const modelingDocument = encode(solid.shape)
  const shape = decode(modelingDocument)
  ensure(shape, '无效建模文档')
  evaluatePart({shape, size: solid.size})
  return {
    position,
    props: {
      modelingDocument,
      modelingParams: solid.size,
      position,
      ...(rotation && {rotation}),
    },
  }
}
