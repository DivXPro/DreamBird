import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import type { Mesh} from 'three';
import {BoxGeometry, Triangle, Vector3} from 'three'
import {bindKernel, faceRoles} from './kernel'
import {boxDocument, initialSize, supportsBox, validSize} from './document'
import {bindMesh, createSolidGroup, faceAt, topologyOf} from './mesh'

const moduleBytes = readFileSync(join(__dirname, 'kernel.wasm'))
function createKernel() {
  return new WebAssembly.Instance(new WebAssembly.Module(moduleBytes))
}

test('WASM rectangle extrusion matches the wall reference and six oriented semantic faces', () => {
  const evaluate = bindKernel(createKernel())
  const mesh = createSolidGroup().children[0] as Mesh
  const packet = evaluate({width: 4, height: 3, depth: 0.25})
  bindMesh(mesh, packet)
  const geometry = mesh.geometry
  const reference = new BoxGeometry(4, 3, 0.25).translate(0, 1.5, 0)
  reference.computeBoundingBox()
  expect(geometry.boundingBox).toEqual(reference.boundingBox)
  const epoch = topologyOf(geometry)!.epoch
  let area = 0,
    volume = 0
  for (let i = 0; i < 12; i++) {
    const [a, b, c] = Array.from(
      packet.indices.slice(i * 3, i * 3 + 3),
      (index) => new Vector3().fromArray(packet.positions, index * 3),
    )
    const triangle = new Triangle(a, b, c)
    expect(triangle.getArea()).toBeGreaterThan(0)
    area += triangle.getArea()
    volume += a.dot(b.clone().cross(c)) / 6
    expect(
      triangle
        .getNormal(new Vector3())
        .dot(
          new Vector3().fromArray(packet.normals, packet.indices[i * 3] * 3),
        ),
    ).toBe(1)
    expect(faceAt(geometry, epoch, i)).toBe(faceRoles[Math.floor(i / 2)])
    const [u, v] = Array.from(
      packet.edgeEndpoints.slice(2 * i, 2 * i + 2),
      (index) => new Vector3().fromArray(packet.positions, index * 3),
    )
    expect(u.sub(v).toArray().filter(Boolean)).toHaveLength(1)
  }
  expect(area).toBeCloseTo(27.5)
  expect(volume).toBeCloseTo(3)
  const material = mesh.material
  for (let i = 1; i <= 100; i++)
    bindMesh(mesh, evaluate({...initialSize, width: i}))
  expect(geometry.boundingBox!.max.x).toBe(50)
  expect(mesh.geometry).toBe(geometry)
  expect(mesh.material).toBe(material)
  expect(faceAt(geometry, epoch, 0)).toBeUndefined()
  expect(packet.positions[0]).toBe(-2)
})

test('ABI rejects invalid values independently and releases its fixed slot after growth', () => {
  const instance = createKernel()
  const evaluate = bindKernel(instance)
  const {memory, evaluate_box, release} = instance.exports as unknown as {
    memory: WebAssembly.Memory
    evaluate_box: (x: number, y: number, z: number) => number
    release: () => void
  }
  for (const width of [-1, 0, 0.00099, NaN, Infinity, 10000.1]) {
    expect(validSize({...initialSize, width})).toBe(false)
    expect(evaluate_box(width, 1, 1)).toBe(0)
    expect(() => evaluate({...initialSize, width})).toThrow()
  }
  memory.grow(1)
  release()
  release()
  expect(
    evaluate({width: 10000, height: 0.001, depth: 10000}).positions[0],
  ).toBe(-5000)
})

test('documents fail closed on unknown semantics, fields or modifiers', () => {
  expect(supportsBox(boxDocument)).toBe(true)
  for (const patch of [
    {schema: 2},
    {semantics: 'solid-v2'},
    {modifiers: [{}]},
    {extra: true},
    {unit: 'cm'},
  ])
    expect(
      supportsBox(JSON.stringify({...JSON.parse(boxDocument), ...patch})),
    ).toBe(false)
  expect(supportsBox('{')).toBe(false)
})
