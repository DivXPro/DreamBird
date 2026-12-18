import {visitFace} from './featurePicking'
import type { BufferAttribute} from 'three';
import {Mesh} from 'three'
import {bindMesh, topologyOf} from './mesh'

function triangle() {
  return {
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array(9),
    colors: new Float32Array(9),
    uv: new Float32Array(6),
    indices: new Uint32Array([0, 1, 2]),
    triangleToFace: new Uint32Array([1]),
    edgeEndpoints: new Uint32Array([0, 1]),
  }
}

test('offset-only binds keep GPU buffers and bounds but advance picking epoch', () => {
  const mesh = new Mesh()
  bindMesh(mesh, triangle())
  const geometry = mesh.geometry
  const bounds = jest.spyOn(geometry, 'computeBoundingSphere')
  bindMesh(mesh, {...triangle(), offset: {x: 3, y: 2, z: 1}})
  expect(mesh.position.x).toBe(3)
  expect(topologyOf(geometry)?.epoch).toBe(2)
  for (const a of [...Object.values(geometry.attributes), geometry.index])
    expect((a as BufferAttribute).version).toBe(0)
  expect(bounds).not.toHaveBeenCalled()
})

test('updates union before rendering and cancellation restores exact packet bits', () => {
  const mesh = new Mesh()
  const original = triangle()
  bindMesh(mesh, original)
  const p = triangle()
  const g = mesh.geometry
  const attr = g.getAttribute('position') as BufferAttribute
  p.positions[7] = 3
  bindMesh(mesh, p)
  expect(attr.updateRanges).toEqual([{start: 7, count: 1}])
  expect(g.boundingBox?.max.y).toBe(3)
  p.positions[1] = -0
  p.indices.reverse()
  p.colors[6] = 1
  bindMesh(mesh, p)
  expect(attr.updateRanges).toEqual([{start: 1, count: 7}])
  expect(attr.array[1]).toBe(-0)
  expect(g.index?.array).toEqual(p.indices)
  expect(original.positions[7]).toBe(1)
  attr.clearUpdateRanges()
  bindMesh(mesh, original)
  expect(attr.array).toEqual(original.positions)
  expect(g.getAttribute('color').array).toEqual(original.colors)
  expect(g.boundingBox?.max.y).toBe(1)
})

test('face links cover disjoint triangles and expire on array reuse', () => {
  const mesh = new Mesh()
  const packet = {
    ...triangle(),
    triangleToFace: new Uint32Array([0xffffffff, 8, 0xffffffff]),
  }
  const hits: number[] = []
  bindMesh(mesh, packet)
  visitFace(topologyOf(mesh.geometry)!, 0xffffffff, (i) => hits.push(i))
  expect(hits).toEqual([0, 2])
  packet.triangleToFace.reverse()
  packet.triangleToFace[0] = 8
  bindMesh(mesh, packet)
  visitFace(topologyOf(mesh.geometry)!, 8, (i) => hits.push(i))
  expect(hits).toEqual([0, 2, 0, 1])
})
