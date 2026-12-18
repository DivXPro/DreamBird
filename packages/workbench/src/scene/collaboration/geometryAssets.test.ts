import {createSharedAuthority} from './authority'
import {createSharedClient} from './client'
import {encodeGeometryReply, geometryCache} from './geometryTransport'
import {createHash} from 'node:crypto'
import {
  clearPackedGeometryCache,
  createGeometryRetention,
  fitsExpandedScene,
  geometryId,
  geometryIds,
  packGeometry,
  unpackGeometry,
} from './geometryAssets'

function mesh(size: number, offset = 0) {
  const vertices = Array.from({length: size + 2}, (_, i) => [
    i > 0 ? i / 7 : offset,
    0,
    (i % 17) / 10,
    0,
    1,
    0,
    0,
    1,
  ])
  const triangles = Array.from({length: size}, (_, i) => [i, i + 1, i + 2, 0])
  return {
    base: {kind: 'mesh', data: [vertices, triangles, [['面']]]},
    modifiers: [{kind: 'scale', id: 'op1', enabled: true, amount: 1.25}],
  }
}

function pack<T>(value: T) {
  const resources = new Map<string, Uint8Array>()
  const packed = packGeometry(value, (id, bytes) => {
    expect(resources.has(id)).toBe(false)
    resources.set(id, bytes)
  })
  return {packed, resources}
}

test('SHA-256 interoperates with the runtime for padded and full blocks', () => {
  for (const size of [0, 3, 55, 56, 63, 64, 65, 4096]) {
    const bytes = Uint8Array.from(
      {length: size + 1},
      (_, i) => i % 251,
    ).subarray(1)
    expect(geometryId(bytes)).toBe(
      createHash('sha256').update(bytes).digest('hex'),
    )
  }
})

test('round-trips formatted documents in snapshots, deltas and history exactly', () => {
  const document = JSON.stringify(mesh(2048), null, 1)
    .replace('"vertices"', '"verti\\u0063es"')
    .replace('1.25', '1.2500')
    .replace('0.14285714285714285', '1.4285714285714285e-1')
  const original = {
    state: {modelingDocument: document, modelingParams: {width: 2}},
    delta: {put: {Box: {modelingDocument: document}}},
    undo: [{modelingDocument: [document], before: {document}}],
  }
  const {packed, resources} = pack(original)
  const wire = JSON.stringify(packed)
  expect(wire.length).toBeLessThan(document.length / 4)
  expect(wire).toContain('modelingParams')
  expect(wire).toContain('1.2500')
  const read = JSON.parse(wire)
  expect(unpackGeometry(read, (id) => resources.get(id)!)).toEqual(original)
  expect(new Set(geometryIds(read))).toEqual(new Set(resources.keys()))
  expect(
    packGeometry(read, () => {
      throw new Error('duplicate extraction')
    }),
  ).toBe(read)
})

test('shares unchanged geometry blocks after a localized edit and validates their digests', () => {
  const baseline = pack({modelingDocument: JSON.stringify(mesh(8192))})
  const changed = pack({modelingDocument: JSON.stringify(mesh(8192, 0.5))})
  const shared = [...changed.resources.keys()].filter((id) =>
    baseline.resources.has(id),
  )
  expect(shared.length).toBe(changed.resources.size - 1)
  expect(shared.length).toBeGreaterThan(8)

  expect(() =>
    unpackGeometry(changed.packed, (id) => {
      const bytes = changed.resources.get(id)!.slice()
      bytes[10] ^= 1
      return bytes
    }),
  ).toThrow('Invalid binary geometry resource')
  expect(() => unpackGeometry(changed.packed, () => undefined!)).toThrow(
    'Invalid binary geometry resource',
  )
})

test('extracts legacy Base64 import bytes and restores nested modeling source strings', () => {
  const raw = Buffer.allocUnsafe(4 * 1024 * 1024)
  for (let i = 0; i < raw.length; i++) raw[i] = i % 251
  const source = {
    base: {kind: 'box'},
    modifiers: [
      {kind: 'recipe', asset: {data: raw.toString('base64'), format: 'glb'}},
    ],
  }
  const outer = mesh(128)
  const original = {
    modelingDocument: JSON.stringify({
      ...outer,
      base: {...outer.base, editableSource: JSON.stringify(source)},
    }),
  }
  const {packed, resources} = pack(original)
  expect(JSON.stringify(packed).length).toBeLessThan(32 * 1024)
  expect(
    [...resources.values()]
      .filter((bytes) => bytes[0] === 2)
      .reduce((total, bytes) => total + bytes.length - 5, 0),
  ).toBe(raw.length)
  expect(
    unpackGeometry(
      JSON.parse(JSON.stringify(packed)),
      (id) => resources.get(id)!,
    ),
  ).toEqual(original)
})

test('extracts small indexed and editable meshes and keeps modifier parameters in JSON', () => {
  const indexed = JSON.stringify(mesh(1))
  const triangles = Array.from({length: 36}, (_, i) => i * 1.25)
  const anchors = [12.25, 34.5, 56.75]
  const editable = JSON.stringify({
    base: {
      kind: 'mesh',
      editable: {
        nextId: 6,
        vertices: [{id: 1, position: [5.125, 0, 0]}],
        edges: [{id: 4, vertices: [1, 2]}],
        faces: [{id: 5, vertices: [1, 2, 3]}],
      },
    },
    modifiers: [
      {kind: 'boolean', triangles},
      {kind: 'move', anchors},
    ],
  }).replace('"vertices"', '"verti\\u0063es"')
  const input = {
    before: {document: indexed},
    delta: {modelingDocument: editable},
  }
  const {packed, resources} = pack(input)
  expect(resources.size).toBe(5)
  const wire = JSON.stringify(packed)
  expect(wire).toContain(JSON.stringify(anchors))
  expect(wire).not.toContain(JSON.stringify(triangles))
  expect(wire).not.toContain('5.125')
  expect(unpackGeometry(JSON.parse(wire), (id) => resources.get(id)!)).toEqual(
    input,
  )
})

test('stores raw import bytes across blocks and restores escaped history sources', () => {
  const raw = Uint8Array.from({length: 65543}, (_, i) => i % 256)
  const data = Array.from(raw, (byte) =>
    String.fromCharCode(0x100 + byte),
  ).join('')
  const escaped = data.slice(0, 65534) + '\\u01fE\\u01FF' + data.slice(65536)
  const small = {kind: 'recipe', asset: {format: 'stl', data: 'raw:Ħ'}}
  const source = JSON.stringify({
    base: {kind: 'box'},
    modifiers: [
      {kind: 'recipe', asset: {format: 'glb', data: 'raw:' + data}},
      small,
    ],
  }).replace(data, escaped)
  const input = {
    undo: [
      {
        document: JSON.stringify({
          base: {...mesh(1).base, sources: {parts: [{document: source}]}},
          modifiers: [],
        }),
      },
    ],
    label: {document: JSON.stringify({other: {data: 'raw:ǫ', vertices: [1]}})},
  }
  const {packed, resources} = pack(input)
  const resourceBytes = [...resources.values()].flatMap((bytes) => {
    if (bytes[0] === 3) return Array.from(bytes.subarray(5))
    if (bytes[0] === 4)
      return Array.from(bytes.subarray(5, 5 + (bytes.length - 5) / 2))
    return []
  })
  expect(resourceBytes).toEqual([...raw, 38])
  const wire = JSON.stringify(packed)
  expect(wire.length).toBeLessThan(2048)
  expect(wire).not.toContain('Ħ')
  expect(packed.label).toBe(input.label)
  expect(unpackGeometry(packed, (id) => resources.get(id)!)).toEqual(input)
})

test('extracts small legacy imports and rejects invalid raw import bytes', () => {
  const input = (data: string) => ({
    modelingDocument: JSON.stringify({
      base: {kind: 'box'},
      modifiers: [{kind: 'recipe', asset: {format: 'obj', data}}],
    }),
  })
  const original = input('YQ==')
  const {packed, resources} = pack(original)
  expect([...resources.values()]).toEqual([Uint8Array.of(2, 4, 0, 0, 0, 97)])
  expect(unpackGeometry(packed, (id) => resources.get(id)!)).toEqual(original)
  expect(() => pack(input('raw:bad'))).toThrow(
    'Invalid binary geometry resource',
  )
})

test('supports 65,536 triangles and rejects malformed references', () => {
  const original = {modelingDocument: JSON.stringify(mesh(65536))}
  expect(original.modelingDocument.length).toBeLessThan(4 * 1024 * 1024)
  const {packed, resources} = pack(original)
  expect(unpackGeometry(packed, (id) => resources.get(id)!)).toEqual(original)
  const reference = {
    modelingDocument: {$geometry: 1, units: 1024, parts: [['bad']]},
  }
  expect(() => geometryIds(reference)).toThrow(
    'Invalid binary geometry resource',
  )
})

test('keeps cached geometry isolated from callback and reference mutations', () => {
  const original = {modelingDocument: JSON.stringify(mesh(512))}
  const first = packGeometry(original, (_id, bytes) => bytes.fill(0))
  const reference = first.modelingDocument as unknown as {parts: unknown[]}
  reference.parts.length = 0
  const second = pack(original)
  expect(
    unpackGeometry(second.packed, (id) => second.resources.get(id)!),
  ).toEqual(original)
})

test('expanded JSON accounts for repeated geometry and UTF-8 quoting before joining strings', () => {
  const value = 'a'.repeat(1024 * 1024 - 3)
  const items = Array(128).fill(value)
  expect(fitsExpandedScene(items)).toBe(false)
  expect(fitsExpandedScene(items.slice(1))).toBe(true)
  expect(fitsExpandedScene(Array(512).fill(value))).toBe(false)
  expect(fitsExpandedScene(Array(43).fill('界'.repeat(1024 * 1024)))).toBe(
    false,
  )
  expect(fitsExpandedScene(Array(64).fill('"'.repeat(1024 * 1024)))).toBe(false)
})

test('references must include a real binary block, directly or through an embedded document', () => {
  const empty = {$geometry: 1, units: 1024, parts: ['x'.repeat(1024)]}
  for (const modelingDocument of [empty, {...empty, parts: [empty]}]) {
    expect(() => geometryIds({modelingDocument})).toThrow()
    expect(() =>
      unpackGeometry({modelingDocument}, () => new Uint8Array()),
    ).toThrow()
  }
})

test('host metadata with a geometry key remains ordinary data alongside packed meshes', () => {
  const original = {
    document: {$geometry: 42, enabled: true},
    editableSource: {$geometry: 1, label: 'custom'},
    modelingDocument: JSON.stringify(mesh(4)),
  }
  const {packed, resources} = pack(original)
  expect(resources.size).toBeGreaterThan(0)
  expect(
    unpackGeometry(
      JSON.parse(JSON.stringify(packed)),
      (id) => resources.get(id)!,
    ),
  ).toEqual(original)
  expect(geometryIds(packed)).toHaveLength(resources.size)
})

test('private document readers survive cache eviction and expose detached legacy snapshots', async () => {
  const document = JSON.stringify({
    base: mesh(1024).base,
    modifiers: [
      {
        kind: 'recipe',
        asset: {format: 'obj', data: 'raw:' + 'Ħ'.repeat(70000)},
      },
    ],
  })
  const state = {modelingDocument: document}
  const scope = createGeometryRetention()
  const manifest = packGeometry(
    state,
    (_, bytes) => bytes.fill(0),
    undefined,
    scope,
  )
  expect(
    Object.getOwnPropertyDescriptor(state, 'modelingDocument')?.get,
  ).toBeDefined()
  expect(JSON.stringify(manifest)).not.toContain('Ħ'.repeat(20))
  scope.release()
  await Promise.resolve()
  expect(structuredClone(state)).toEqual({modelingDocument: document})
  const copy = JSON.parse(JSON.stringify(state))
  copy.modelingDocument = ''
  scope.release()
  clearPackedGeometryCache()
  expect(state.modelingDocument).toBe(document)
  scope.release()
})

test('packing an owned document reuses its blocks without reading the legacy string', () => {
  const state = {modelingDocument: JSON.stringify(mesh(512))}
  const scope = createGeometryRetention()
  const document = state.modelingDocument
  const saved = packGeometry(state, () => {}, undefined, scope)
  scope.release()
  clearPackedGeometryCache()
  const guarded = new Proxy(state, {
    get(target, key, receiver) {
      if (key === 'modelingDocument') throw Error('expanded legacy geometry')
      return Reflect.get(target, key, receiver)
    },
  })
  const next = pack(guarded)
  expect(next.packed).toEqual(saved)
  for (const bytes of next.resources.values()) bytes.fill(0)
  expect(state.modelingDocument).toBe(document)
  Object.defineProperty(state, 'modelingDocument', {value: 'replacement'})
  expect(pack(state).packed.modelingDocument).toBe('replacement')
})

test('binary snapshots reuse verified chunks without expanding or trusting stale projects', () => {
  const state = {modelingDocument: JSON.stringify(mesh(2048))}
  const snapshot = {
    state,
    scene: 'scene',
    incarnation: 'project',
    revision: 1,
    versions: {},
  }
  const encode = (known: string[]) =>
    new Uint8Array(encodeGeometryReply({ok: true, snapshot}, known)!)
  const cache = geometryCache()
  const cold = encode([])
  const bad = cold.slice()
  bad[bad.length - 1] ^= 1
  expect(() => cache().decode(bad.buffer)).toThrow('checksum')
  expect(cache().known).toEqual([])
  cache().decode(cold.buffer)
  cold.fill(0)
  const hot = cache()
  const frame = encode(hot.known)
  const result = hot.decode(frame.buffer)
  if (!result.ok || !result.snapshot) throw Error('Missing snapshot')
  const copy = result.snapshot.state as typeof state
  const guarded = new Proxy(copy, {
    get(target, key, receiver) {
      if (key === 'modelingDocument') throw Error('premature expansion')
      return Reflect.get(target, key, receiver)
    },
  })
  expect(geometryIds(pack(guarded).packed)).toEqual(hot.known)
  const manifest = JSON.parse(new TextDecoder().decode(frame.subarray(4)))
  manifest.value.snapshot.state.modelingDocument.units++
  const bytes = new TextEncoder().encode(JSON.stringify(manifest))
  const invalid = new Uint8Array(4 + bytes.length)
  new DataView(invalid.buffer).setUint32(0, bytes.length)
  invalid.set(bytes, 4)
  expect(() => hot.decode(invalid.buffer)).toThrow('Invalid binary geometry')
  cache.clear()
  expect(() => hot.decode(frame.buffer)).toThrow('Expired')
  expect(() => cache().decode(frame.buffer)).toThrow('Missing geometry')
  expect(structuredClone(copy)).toEqual(state)
  copy.modelingDocument = 'replacement'
  expect(pack(copy).packed.modelingDocument).toBe('replacement')
})

test('hot snapshots skip cached block decoding and clear drops decoded text', () => {
  const state = {modelingDocument: JSON.stringify(mesh(512))}
  const snapshot = {
    state,
    scene: 'scene',
    incarnation: 'project',
    revision: 1,
    versions: {},
  }
  const cache = geometryCache()
  const cold = new Uint8Array(encodeGeometryReply({ok: true, snapshot}, [])!)
  const numbers = jest.spyOn(DataView.prototype, 'getFloat64')
  try {
    cache().decode(cold.buffer)
    expect(numbers).toHaveBeenCalled()
    const hot = cache()
    const frame = new Uint8Array(
      encodeGeometryReply({ok: true, snapshot}, hot.known)!,
    )
    numbers.mockClear()
    expect(hot.decode(frame.buffer)).toEqual({ok: true, snapshot})
    expect(numbers).not.toHaveBeenCalled()
    cache.clear()
    cache().decode(cold.buffer)
    expect(numbers).toHaveBeenCalled()
  } finally {
    numbers.mockRestore()
  }
})

test('authority copies and restores retained documents without re-decoding blocks', () => {
  const document = JSON.stringify(mesh(512))
  const item = {modelingDocument: document, metadata: {name: 'original'}}
  const options = {
    scene: 'stage',
    state: [[item], item],
    now: () => 1,
    ttl: 100,
  }
  const first = createSharedAuthority(options)
  clearPackedGeometryCache()
  const numbers = jest.spyOn(DataView.prototype, 'getFloat64')
  try {
    const record = first.record()
    const restored = createSharedAuthority({...options, restore: record})
    const next = createSharedAuthority({...options, restore: restored.record()})
    const detached = next.record()
    const [nested, other] = detached.state as [[typeof item], typeof item]
    nested[0].metadata.name = 'changed'
    nested[0].modelingDocument = 'replacement'
    expect(geometryIds(pack(detached).packed).length).toBeGreaterThan(0)
    expect(numbers).not.toHaveBeenCalled()
    expect(other).toEqual(item)
    expect(numbers).toHaveBeenCalled()
    expect(structuredClone(next.record().state)).toEqual(options.state)
    expect(JSON.parse(JSON.stringify(record.state))).toEqual(options.state)
  } finally {
    numbers.mockRestore()
  }
})

test('client freezes retained geometry without invoking its reader or skipping host metadata', async () => {
  const state = {
    modelingDocument: JSON.stringify(mesh(512)),
    metadata: {modelingDocument: {name: 'host'}},
  }
  const snapshot = {
    state,
    scene: 'stage',
    incarnation: 'run',
    revision: 1,
    versions: {},
  }
  const frame = new Uint8Array(encodeGeometryReply({ok: true, snapshot}, [])!)
  const result = geometryCache()().decode(frame.buffer)
  if (!result.ok || !result.snapshot) throw Error('Missing snapshot')
  const target = result.snapshot.state as typeof state
  const guarded = new Proxy(target, {
    get(owner, key, receiver) {
      if (key === 'modelingDocument') throw Error('premature expansion')
      return Reflect.get(owner, key, receiver)
    },
  })
  result.snapshot.state = guarded
  const client = createSharedClient({transport: {send: async () => result}})
  expect((await client.refresh()).ok).toBe(true)
  expect(client.view().snapshot?.state).toBe(guarded)
  expect(Object.isFrozen(target)).toBe(true)
  expect(Object.isFrozen(target.metadata.modelingDocument)).toBe(true)
  expect(() => {
    target.modelingDocument = 'changed'
  }).toThrow()
  expect(target.modelingDocument).toBe(state.modelingDocument)
  await client.close()
})
