import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import type {Mesh} from 'three'
import {bindKernel, InvalidGeometry, outputFormats} from './kernel'
import {
  appendEffect,
  box,
  initialSize,
  decode,
  encode,
  type Shape,
} from './document'
import {recipes, recipeCode} from './recipes'
import {bindMesh, createSolidGroup} from './mesh'
import {applyEdits} from './edits'

const wasm = new WebAssembly.Module(
  readFileSync(join(__dirname, 'kernel.wasm')),
)
const solve = bindKernel(new WebAssembly.Instance(wasm))
const add = (code: string, shape: Shape = box) =>
  appendEffect(shape, {kind: 'recipe', code})

test.each(recipes)(
  'Workbench replays $name through the bundled kernel',
  (r) => {
    const shape = add(recipeCode(r, r.fields))
    const restored = decode(encode(shape))
    expect(restored).toEqual(shape)
    const packet = solve(initialSize, restored)
    expect(packet.indices.length).toBeGreaterThan(0)
    expect(packet.colors?.length).toBe(packet.positions.length)
    expect(packet.uv.every(Number.isFinite)).toBe(true)
  },
)
test('inspect uses metres and compares the second mesh in the local frame', () => {
  const mesh = solve(initialSize, box)
  const peer = Array.from(mesh.indices).flatMap((i) => [
    mesh.positions[i * 3] + 3,
    mesh.positions[i * 3 + 1],
    mesh.positions[i * 3 + 2],
  ])
  const packet = solve(initialSize, box, {format: 'json', height: 0.5, peer})
  const report = JSON.parse(Buffer.from(packet.artifact!).toString())
  expect(report).toMatchObject({
    metrics: {volume: 1, surface_area: 6, watertight: true},
    section: {area: 1, perimeter: 4},
    clearance: {min_distance: 2, intersecting: false},
  })
  expect(report.features.planes.length).toBeGreaterThan(0)
  expect(report.contact).toBeDefined()
  expect(report.lint).toBeDefined()
  expect(solve(initialSize, box).artifact).toBeUndefined()
})
test('export signatures and embedded mesh round trips', () => {
  for (const format of outputFormats) {
    const data = Buffer.from(
      solve(initialSize, add('result = base'), {format}).artifact!,
    )
    if (format === 'json') continue
    if (format === 'png') expect(data.readUInt32BE()).toBe(0x89504e47)
    else if (format === 'stl') expect(data.readUInt32LE(80)).toBe(12)
    else
      expect(
        data.toString('utf8', 0, 20).startsWith(
          {
            svg: '<svg',
            glb: 'glTF',
            obj: '#',
            step: 'ISO-10303-21',
            '3mf': 'PK',
          }[format],
        ),
      ).toBe(true)
    if (format === 'glb' || format === 'obj' || format === 'stl') {
      const shape = appendEffect(box, {
        kind: 'recipe',
        code: 'result = base',
        asset: {format, data: data.toString('base64')},
      })
      const result = solve(initialSize, decode(encode(shape)), {format: 'json'})
      expect(
        JSON.parse(Buffer.from(result.artifact!).toString()).metrics.volume,
      ).toBeCloseTo(1)
    }
  }
})
test('adjacent recipes retain color on replay, the viewport can revert to an uncolored mesh', () => {
  const shape = add(
    'result = base | unwrap()',
    add('result = base | vcolor(color=(1,0,0))'),
  )
  const mesh = createSolidGroup().children[0] as Mesh
  for (let i = 0; i < 2; i++) {
    const packet = solve(initialSize, shape)
    bindMesh(mesh, packet)
    expect(
      Array.from(mesh.geometry.getAttribute('color').array.slice(0, 3)),
    ).toEqual([1, 0, 0])
    structuredClone(packet, {transfer: [packet.positions.buffer]})
  }
  bindMesh(mesh, solve(initialSize))
  expect(mesh.geometry.hasAttribute('color')).toBe(false)
})
test('rejects invalid edits and untrusted inputs without corrupting the next evaluation', () => {
  expect(WebAssembly.Module.imports(wasm)).toEqual([])
  for (const code of [
    'result = load("path.obj")',
    ' '.repeat(8193),
    '',
    'result = base\0',
  ]) {
    expect(decode(encode(add(code)))).toBeUndefined()
  }
  for (const code of [
    'result = broken()',
    'units("mm")\nresult = base',
    'other = base',
  ]) {
    expect(() => solve(initialSize, add(code))).toThrow(InvalidGeometry)
  }
  const modifier = {
    kind: 'recipe',
    id: 'op1',
    enabled: true,
    code: 'result = base',
  }
  const edited = applyEdits({shape: box, size: initialSize}, [
    {op: 'append', modifier},
    {
      op: 'setParam',
      id: modifier.id,
      field: 'code',
      value: 'result = sphere(0.5)',
    },
  ])
  expect(solve(initialSize, edited.shape).indices.length).toBeGreaterThan(36)
})

test('Pipe variables, checkpoints and placement use the original upstream solid', () => {
  const program = [
    'r = 0.5',
    'checkpoint("start")',
    'base = sphere(r)',
    'rollback("start")',
    'result = cyl(r / 2, 0.25) | on(base)',
  ].join('\n')
  const {artifact} = solve(initialSize, add(program), {format: 'json'})
  const {metrics} = JSON.parse(Buffer.from(artifact!).toString())
  expect(metrics.bbox_min).toEqual([-0.25, -0.25, 1])
  expect(metrics.bbox_max).toEqual([0.25, 0.25, 1.25])
})

test('closed and tapered sweeps, capped oblique cuts, crease and bore detection', () => {
  const profile = '[(-0.1,-0.1),(0.1,-0.1),(0.1,0.1),(-0.1,0.1)]'
  const report = (expression: string) => {
    const {artifact} = solve(initialSize, add('result = ' + expression), {
      format: 'json',
    })
    return JSON.parse(Buffer.from(artifact!).toString())
  }
  expect(
    report(
      'sweep(' + profile + ',[(0,0,0),(2,0,0),(2,2,0),(0,2,0)],closed=true)',
    ).metrics.genus,
  ).toBe(1)
  expect(
    report(
      'sweep(' + profile + ',[(0,0,0),(0,0,1),(0,0,2)],scale_end=0.5,twist=30)',
    ).metrics.watertight,
  ).toBe(true)
  expect(
    report('base | bisect(normal=(1,1,1),offset=0.2,clear_inner=true)').metrics
      .volume,
  ).toBeCloseTo(0.614, 3)
  expect(report('base | subsurf(1,crease=45)').metrics.volume).toBeCloseTo(1)
  expect(
    report('base | cut(cyl(0.1,2), at=[(-0.25,0,0),(0.25,0,0)])').features
      .cylinders,
  ).toEqual([
    expect.objectContaining({kind: 'bore'}),
    expect.objectContaining({kind: 'bore'}),
  ])
})

test('a non-solid OBJ needs repair in the same recipe', () => {
  const asset = {
    format: 'obj' as const,
    data: Buffer.from(
      'v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1 2 3 4\n',
    ).toString('base64'),
  }
  const shape = (code: string) =>
    appendEffect(box, {kind: 'recipe', code, asset})
  expect(() => solve(initialSize, shape('result = base'))).toThrow(
    InvalidGeometry,
  )
  expect(
    solve(initialSize, shape('result = base | solidify(0.1)')).indices.length,
  ).toBe(36)
})
