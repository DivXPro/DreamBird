import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {bindTopology, bindTopologyFrame, InvalidGeometry} from './kernel'
import {encodeTopology, decodeTopology} from './topologyBinary'
import {decode, encode} from './document'
import {
  topologyShape,
  type EditableRecord,
  type EditableRequest,
} from './editable'

const instance = new WebAssembly.Instance(
  new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
)
const edit = bindTopology(instance)
const transfer = bindTopologyFrame(instance)

function legacy(request: EditableRequest) {
  const api = instance.exports as unknown as {
    memory: WebAssembly.Memory
    reserve_recipe(length: number): number
    evaluate_editable(): number
    response_ptr(): number
    response_bytes(): number
    release(): void
  }
  try {
    const input = new TextEncoder().encode(JSON.stringify(request))
    const offset = api.reserve_recipe(input.length)
    new Uint8Array(api.memory.buffer, offset, input.length).set(input)
    expect(api.evaluate_editable()).toBe(1)
    return JSON.parse(
      new TextDecoder().decode(
        new Uint8Array(
          api.memory.buffer,
          api.response_ptr(),
          api.response_bytes(),
        ),
      ),
    )
  } finally {
    api.release()
  }
}

const triangle: EditableRecord = {
  version: 1,
  generation: 8,
  nextId: 8,
  vertices: [
    {id: 1, position: [0, 0, 0], weights: [0.125, 0.875]},
    {id: 2, position: [1.0625, 0, 0], color: [0.5, 0, 1, 1]},
    {id: 3, position: [0, 1, 0]},
  ],
  edges: [
    {id: 4, vertices: [1, 2], sharp: false, seam: true, crease: 0.25},
    {id: 5, vertices: [2, 3]},
    {id: 6, vertices: [3, 1]},
  ],
  faces: [
    {
      id: 7,
      vertices: [1, 2, 3],
      material: 2,
      smooth: true,
      source: '边界',
      tags: ['face'],
      uv: [
        [0, 0],
        [1, 0],
        [0, 1],
      ],
      normals: [
        [0, 0, 1],
        [0, 0, 1],
        [0, 0, 1],
      ],
      colors: [
        [1, 0, 0, 1],
        [0, 1, 0, 1],
        [0, 0, 1, 1],
      ],
    },
  ],
}
it('matches the JSON ABI through edit, frame transfer, save and reopen', () => {
  const request: EditableRequest = {
    mesh: triangle,
    expectedGeneration: 8,
    commands: [{op: 'extrude', face: 7, delta: [0, 0, 0.125]}],
  }
  const expected = legacy(request)
  expect(edit(request)).toStrictEqual(expected)
  const frame = encodeTopology(request)
  const moved = structuredClone(frame, {transfer: [frame.buffer]})
  expect(frame.byteLength).toBe(0)
  const response = transfer(moved)
  const mesh = decode(encode(topologyShape(expected.mesh)))!.editable!
  const inspect: EditableRequest = {
    mesh,
    expectedGeneration: 9,
    commands: [{op: 'inspect'}],
  }
  expect(edit(inspect)).toStrictEqual(legacy(inspect))
  expect(decodeTopology(response)).toStrictEqual(expected)
})
it('rejects bad frames and stale generations without poisoning subsequent requests', () => {
  const request = {
    mesh: triangle,
    expectedGeneration: 8,
    commands: [{op: 'inspect'} as const],
  }
  const frame = encodeTopology(request)
  expect(() => transfer(frame.subarray(0, frame.length - 1))).toThrow(
    InvalidGeometry,
  )
  expect(() =>
    transfer(encodeTopology({...request, expectedGeneration: 7})),
  ).toThrow(/stale generation/)
  expect(() => encodeTopology({bad: NaN})).toThrow()
  expect(() => encodeTopology({source: '\ud800'})).toThrow()
  expect(decodeTopology(encodeTopology('🐦'))).toBe('🐦')
  expect(() => decodeTopology(new Uint8Array([...frame, 0]))).toThrow()
  expect(() => decodeTopology(frame.subarray(1))).toThrow()
  expect(decodeTopology(transfer(frame))).toStrictEqual(legacy(request))
})
it('round trips precise coordinates, large generations and unsigned IDs', () => {
  const values = [
    0.12345678912345678,
    -1.25,
    0xffffffff,
    Number.MAX_SAFE_INTEGER - 1,
  ]
  expect(decodeTopology(encodeTopology(values))).toEqual(values)
})

it('compares complete key bytes on cache collisions and rejects malformed keys', () => {
  const row = {id: 1, it: 2, 边: 3, 面: 4, '': 5, ['x'.repeat(33)]: 6}
  const frame = encodeTopology(Array(50).fill(row))
  expect(decodeTopology(frame)).toStrictEqual(Array(50).fill(row))
  const collision = encodeTopology({id: 1, it: 2})
  // Last byte of the second key precedes the five-byte uint32 value.
  collision[collision.length - 6] = 'd'.charCodeAt(0)
  expect(() => decodeTopology(collision)).toThrow()
  collision[collision.length - 6] = 0xff
  expect(() => decodeTopology(collision)).toThrow()
})

it('preserves IDs, attributes and selection semantics for position-only edits', () => {
  const translate = (x: number): EditableRequest => ({
    mesh: triangle,
    expectedGeneration: 8,
    commands: [
      {
        op: 'transform',
        selection: {vertices: [1]},
        matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1],
      },
    ],
  })
  expect(() => edit(translate(-100001))).toThrow(InvalidGeometry)
  const result = edit(translate(-0.125))
  expect(result.remap).toEqual({})
  expect(result.selection).toEqual({vertices: [], edges: [], faces: []})
  expect(result.mesh).toStrictEqual({
    ...triangle,
    generation: 9,
    vertices: [
      {...triangle.vertices[0], position: [-0.125, 0, 0]},
      ...triangle.vertices.slice(1),
    ],
  })
})

it('isolates clients sharing a kernel across same-generation inputs', () => {
  const other = bindTopology(instance)
  const request: EditableRequest = {
    mesh: triangle,
    expectedGeneration: 8,
    commands: [{op: 'inspect'}],
  }
  const peer: EditableRequest = {
    ...request,
    mesh: {
      ...triangle,
      faces: [{...triangle.faces[0], source: 'peer'}],
    },
  }
  const first = edit(request)
  expect(other(peer)).toStrictEqual(legacy(peer))
  expect(() => other({...peer, expectedGeneration: 9})).toThrow(InvalidGeometry)
  expect(other(peer)).toStrictEqual(legacy(peer))
  expect(edit(request)).toStrictEqual(first)
  expect(first).toStrictEqual(legacy(request))
})

it('checks the request shape before the generation on both ABIs', () => {
  const api = instance.exports as unknown as {
    memory: WebAssembly.Memory
    reserve_recipe(length: number): number
    evaluate_editable(): number
    evaluate_editable_binary(): number
    response_ptr(): number
    response_bytes(): number
    release(): void
  }
  for (const binary of [false, true]) {
    try {
      const input = new TextEncoder().encode(binary ? 'DBT1\0' : 'null')
      const offset = api.reserve_recipe(input.length)
      new Uint8Array(api.memory.buffer, offset, input.length).set(input)
      expect(
        binary ? api.evaluate_editable_binary() : api.evaluate_editable(),
      ).toBe(0)
      expect(
        new TextDecoder().decode(
          new Uint8Array(
            api.memory.buffer,
            api.response_ptr(),
            api.response_bytes(),
          ),
        ),
      ).toContain('expected object')
    } finally {
      api.release()
    }
  }
})

it('packs mixed-width tuples in one pass across DBT1 buffer boundaries', () => {
  let reads = 0
  const pair = [0, -0.125]
  Object.defineProperty(pair, 0, {
    get() {
      reads++
      return 0xffffffff
    },
  })
  const frame = encodeTopology({v: pair})
  expect(reads).toBe(1)
  expect(Array.from(frame)).toEqual([
    68, 66, 84, 49, 7, 1, 0, 0, 0, 1, 0, 0, 0, 118, 6, 2, 0, 0, 0, 3, 255, 255,
    255, 255, 4, 0, 0, 0, 0, 0, 0, 192, 191,
  ])
  expect(decodeTopology(frame)).toEqual({v: [0xffffffff, -0.125]})
  for (let n = 980; n < 1025; n++) {
    const record = {
      ['z'.repeat(n)]: [1, 0.5, -4, Number.MAX_SAFE_INTEGER, {边: [3, 5]}],
    }
    expect(decodeTopology(encodeTopology(record))).toStrictEqual(record)
  }
})

it('rejects truncated, non-finite and excessively nested numeric tuples', () => {
  const frame = encodeTopology([42, 0.5])
  for (let length = 9; length < frame.length; length++)
    expect(() => decodeTopology(frame.subarray(0, length))).toThrow()
  new DataView(frame.buffer).setFloat64(frame.byteLength - 8, Infinity, true)
  expect(() => decodeTopology(frame)).toThrow()
  expect(() => encodeTopology([1, NaN])).toThrow()
  let leaf: unknown = 5
  for (let i = 0; i < 32; i++) leaf = [leaf]
  expect(decodeTopology(encodeTopology(leaf))).toEqual(leaf)
  expect(() => encodeTopology([leaf])).toThrow()
  const nested = encodeTopology(leaf)
  const beyond = new Uint8Array(nested.length + 5)
  beyond.set(nested.subarray(0, 9))
  beyond.set(nested.subarray(4), 9)
  expect(() => decodeTopology(beyond)).toThrow()
})
