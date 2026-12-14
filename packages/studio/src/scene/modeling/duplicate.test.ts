import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {Mesh, PerspectiveCamera, Vector2} from 'three'
import {bindKernel, InvalidGeometry} from './kernel'
import {bindMesh} from './mesh'
import {
  box,
  decode,
  encode,
  initialSize,
  appendEffect,
  type Shape,
} from './document'
import {faceSelection} from './selection'
import {beginGesture, solveGesture} from './gesture'
import type {SolidController} from './commands'
import {duplicateFaces, transformWires, deleteWires} from './duplicate'
import {resultSelection} from './continuation'
import {wireIds} from './wires'
import {referenceSelection} from './references'

const solve = bindKernel(
  new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
  ),
)

test('M21 copied polygons retain their own editable construction paths as the box changes', () => {
  const mesh = new Mesh()
  const source = solve(initialSize)
  bindMesh(mesh, source)
  const faces = faceSelection(mesh, () => {})
  faces.resume('face', [1, 5], false)
  const shape = duplicateFaces(box, faces.read()!, source, [3, 0, 0])
  const copy = solve(initialSize, decode(encode(shape)))
  expect(copy.caps).toHaveLength(2)
  expect(copy.indices.length).toBe(source.indices.length + 12)
  const pick = resultSelection(
    source,
    copy,
    faces.capture()!,
    shape.effects![0],
  )
  faces.stop()
  bindMesh(mesh, copy)
  faces.resume('face', pick.ids, false)
  const references = referenceSelection(copy, faces.read()!.anchors!)
  expect(references.refs?.every((r) => r.endsWith('/op1:duplicate:1'))).toBe(
    true,
  )
  const moved = appendEffect(shape, {
    kind: 'move',
    ...references,
    delta: [0, 0.5, 0],
  })
  const document = decode(encode(moved))
  expect(document).toEqual(moved)
  const resized = solve({...initialSize, width: 2}, document)
  expect(Math.max(...resized.positions)).toBe(4)
  expect(Math.max(...resized.positions.filter((_, i) => i % 3 === 1))).toBe(1.5)
  expect(Math.min(...resized.positions.filter((_, i) => i % 3 === 0))).toBe(-1)
  faces.stop()
})

test('M21 invalid copy cannot silently replace the source mesh', () => {
  const mesh = new Mesh()
  const packet = solve(initialSize)
  bindMesh(mesh, packet)
  const faces = faceSelection(mesh, () => {})
  faces.resume('face', [1], false)
  const pick = faces.read()!
  expect(duplicateFaces(box, pick, packet, [0, 0, 0])).toBe(box)
  const raw = JSON.parse(encode(duplicateFaces(box, pick, packet, [2, 0, 0])))
  raw.modifiers[0].parts = [3]
  expect(decode(JSON.stringify(raw))).toBeUndefined()
  const bad = duplicateFaces(
    box,
    {...pick, parts: [[9, 0, 0, 9, 1, 0, 9, 0, 1]]},
    packet,
    [1, 0, 0],
  )
  expect(() => solve(initialSize, bad)).toThrow(InvalidGeometry)
  faces.stop()
})

test('M21 loose edges rotate and scale around the selection without changing surface indices', () => {
  const shape: Shape = {
    ...box,
    wires: {
      vertices: [
        [2, 0, 0],
        [4, 0, 0],
        [6, 1, 1],
      ],
      edges: [[0, 1]],
    },
  }
  const mesh = new Mesh()
  const packet = solve(initialSize, shape)
  bindMesh(mesh, packet)
  const faces = faceSelection(mesh, () => {})
  faces.resume('edge', wireIds(packet, 'edge', [0]), false)
  const camera = new PerspectiveCamera(45, 1, 0.1, 100)
  camera.position.z = 10
  const canvas = {
    getBoundingClientRect: () => ({left: 0, top: 0, width: 800, height: 800}),
  } as HTMLCanvasElement
  const controller = {
    read: () => ({size: initialSize, shape}),
    object: {sheet: {sequence: {position: 0}}},
    isExact: () => true,
    packet: () => packet,
    revision: () => '',
    linkStamp: () => '',
  } as unknown as SolidController
  for (const tool of ['R', 'S'] as const) {
    const gesture = beginGesture(tool, controller, faces, canvas, camera)!
    const next = solveGesture(gesture, {
      cursor: new Vector2(),
      digits: tool === 'R' ? '90' : '2',
      axis: tool === 'R' ? 'Z' : 'X',
      fine: false,
      snap: false,
      segments: 4,
    })
    const result = transformWires(gesture, next.solid.shape)!
    expect(solve(initialSize, result).indices).toEqual(packet.indices)
    expect(result.effects).toBeUndefined()
    expect(result.wires?.vertices).toEqual(
      tool === 'R'
        ? [
            [3, -1, 0],
            [3, 1, 0],
            [6, 1, 1],
          ]
        : [
            [1, 0, 0],
            [5, 0, 0],
            [6, 1, 1],
          ],
    )
  }
  expect(deleteWires(shape, 'deleteVertices', [0])?.wires).toEqual({
    vertices: [
      [4, 0, 0],
      [6, 1, 1],
    ],
    edges: [],
  })
  faces.stop()
})
