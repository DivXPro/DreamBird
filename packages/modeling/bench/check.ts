import assert from 'node:assert/strict'
import {Vector3, Ray} from 'three'
import type {Packet} from '../../workbench/src/scene/modeling/kernel'

// Compare geometry without imposing a winding-independent triangulation order.
export function check(mesh: Packet, volume: number, door: boolean) {
  const {positions, indices, triangleToFace, edgeEndpoints, normals, uv} = mesh
  const point = (i: number) => new Vector3().fromArray(positions, 3 * i)
  const key = (i: number) => point(i).toArray().join(',')
  const attributes = Array.from({length: positions.length / 3}, (_, i) =>
    [
      key(i),
      ...normals.subarray(3 * i, 3 * i + 3),
      ...uv.subarray(2 * i, 2 * i + 2),
    ].join(','),
  ).sort()
  const features: string[] = []
  for (let i = 0; i < edgeEndpoints.length; i += 2)
    features.push(
      [key(edgeEndpoints[i]), key(edgeEndpoints[i + 1])].sort().join('|'),
    )
  const oriented = new Set<string>()
  const surface = new Map<number, number>()
  const ray = new Ray(new Vector3(0, 1, 1), new Vector3(0, 0, -1))
  let signed = 0
  triangleToFace.forEach((id, i) => {
    const tri = indices.subarray(3 * i, 3 * i + 3)
    const [a, b, c] = Array.from(tri, point)
    if (door)
      assert.equal(ray.intersectTriangle(a, b, c, false, new Vector3()), null)
    const cross = new Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a))
    const area = cross.length() / 2
    assert(area > 0)
    signed += a.dot(cross) / 6
    surface.set(id, (surface.get(id) ?? 0) + area)
    const normal = cross.normalize()
    tri.forEach((v, j) => {
      assert(normal.dot(new Vector3().fromArray(normals, 3 * v)) > 0.999999)
      const edge = key(v) + '|' + key(tri[(j + 1) % 3])
      assert(!oriented.has(edge))
      oriented.add(edge)
    })
  })
  for (const e of oriented)
    assert(oriented.has(e.split('|').reverse().join('|')))
  assert(
    Math.abs(signed - volume) <= 1e-6,
    'volume mismatch: ' + signed + ' / ' + volume,
  )
  const faces = [...surface]
    .sort(([i], [j]) => i - j)
    .map(([id, a]) => [id, +a.toFixed(7)])
  return {
    vertices: attributes.length,
    triangles: indices.length / 3,
    edges: features.length,
    volume: +signed.toFixed(8),
    faces,
    attributes,
    features: features.sort(),
  }
}
