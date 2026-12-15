import {Mesh} from 'three'
import {featureKey, featureLayer} from './featurePicking'
import {bindMesh} from './mesh'
import type {Packet} from './kernel'

test('editable element identity distinguishes coincident vertices and edges', () => {
  const point: [number, number, number] = [0, 0, 0]
  const vertex = {anchors: [0, 0, 0], point}
  expect(featureKey('vertex', {...vertex, elementId: 1})).not.toBe(
    featureKey('vertex', {...vertex, elementId: 2}),
  )
  const edge = {anchors: [0, 0, 0, 1, 0, 0], point}
  expect(featureKey('edge', {...edge, elementId: 3})).not.toBe(
    featureKey('edge', {...edge, elementId: 4}),
  )
  // Older packets continue to use their positional keys.
  expect(featureKey('vertex', vertex)).toBe('0,0,0')
})

test('the selectable cage retains coincident vertex identities', () => {
  const mesh = new Mesh()
  bindMesh(mesh, {
    positions: new Float32Array([0, 0, 0, 0, 0, 0]),
    normals: new Float32Array(6),
    uv: new Float32Array(4),
    indices: new Uint32Array(),
    triangleToFace: new Uint32Array(),
    edgeEndpoints: new Uint32Array(),
    vertexIds: new Uint32Array([1, 2]),
    wires: {vertices: 2, edges: 0, isolated: new Uint32Array([0, 1])},
  } as Packet)
  const layer = featureLayer(mesh, 'vertex')!
  const vertices = layer.all()
  expect(vertices.map((v) => v.elementId)).toEqual([1, 2])
  expect(layer.ids(vertices)).toEqual([1, 2])
  layer.dispose()
})
