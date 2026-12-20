import {byteString} from '../modeling/importBytes'
import {geometryId} from '../modeling/geometryId'
export {geometryId} from '../modeling/geometryId'
import {maxImportBytes, maxRuntimeDocumentUnits} from '../modeling/limits'

const blockUnits = 64 * 1024
const blockItems = 512
const maxReferences = 8192
const maxDocumentDepth = 8
const maxSceneDepth = 128
const maxCacheUnits = 16 * 1024 * 1024
const maxPackCacheBytes = 32 * 1024 * 1024
const maxPackCacheEntries = 12
const headerBytes = 5

type Put = (id: string, bytes: Uint8Array) => void
type Get = (id: string) => Uint8Array
type PutBlock = (bytes: Uint8Array) => string
type Part = string | string[] | Reference
type Reference = {$geometry: 1; units: number; parts: Part[]}
type Packed = {
  document: Reference
  blocks: Map<string, Uint8Array>
  bytes: number
}

const packedDocuments = new Map<string, Packed>()
let packedBytes = 0

// This memo contains only deterministic encoding results. Eviction never
// invalidates a manifest, a transport cache or another editor's active edit.
export function clearPackedGeometryCache() {
  packedDocuments.clear()
  packedBytes = 0
}

const fields = new Set([
  'modelingDocument',
  'document',
  'editableSource',
  'modelBytes',
  'historyBlock',
])
const importFormats = new Set<unknown>(['glb', 'obj', 'stl'])
const dictionary = [
  '"id"',
  '"position"',
  '"vertices"',
  '"edges"',
  '"faces"',
  '"material"',
  '"uvs"',
  '"smooth"',
  '"normal"',
  '"color"',
  'true',
  'false',
  'null',
]
const dictionaryCodes = new Map(dictionary.map((word, i) => [word, 131 + i]))

function invalid(): never {
  throw new Error('Invalid binary geometry resource')
}

function blockHeader(view: DataView, kind: number, units: number) {
  view.setUint8(0, kind)
  view.setUint32(1, units, true)
}

function encodeArrayBlock(text: string) {
  const bytes = new Uint8Array(headerBytes + text.length * 3)
  const view = new DataView(bytes.buffer)
  blockHeader(view, 1, text.length)
  let offset = headerBytes
  const literal = (start: number, end: number) => {
    for (let i = start; i < end; i++) {
      const code = text.charCodeAt(i)
      if (code < 128) {
        bytes[offset++] = code
      } else {
        bytes[offset++] = 130
        view.setUint16(offset, code, true)
        offset += 2
      }
    }
  }
  let end = 0
  for (const match of text.matchAll(
    /"[^"\\]*(?:\\[\s\S][^"\\]*)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/g,
  )) {
    const start = match.index!
    const token = match[0]
    literal(end, start)
    end = start + token.length
    const code = dictionaryCodes.get(token)
    if (code !== undefined) {
      bytes[offset++] = code
      continue
    }
    const number = Number(token)
    if (
      Number.isFinite(number) &&
      String(number) === token &&
      token.length > 1
    ) {
      if (
        Number.isInteger(number) &&
        number >= -0x40000000 &&
        number < 0x40000000
      ) {
        bytes[offset++] = 128
        let encoded = number < 0 ? -2 * number - 1 : 2 * number
        while (encoded >= 128) {
          bytes[offset++] = (encoded & 127) | 128
          encoded >>>= 7
        }
        bytes[offset++] = encoded
        continue
      }
      if (token.length >= 9) {
        bytes[offset++] = 129
        view.setFloat64(offset, number, true)
        offset += 8
        continue
      }
    }
    literal(start, end)
  }
  literal(end, text.length)
  return bytes.slice(0, offset)
}

function encodeAssetBlock(text: string) {
  const binary = atob(text)
  const bytes = new Uint8Array(headerBytes + binary.length)
  blockHeader(new DataView(bytes.buffer), 2, text.length)
  for (let i = 0; i < binary.length; i++)
    bytes[headerBytes + i] = binary.charCodeAt(i)
  return bytes
}

function rawAssetBlocks(
  text: string,
  start: number,
  end: number,
  store: PutBlock,
) {
  const ids: string[] = []
  while (start < end) {
    const blockEnd = Math.min(start + blockUnits, end)
    const raw = new Uint8Array(blockEnd - start)
    let escapes: Uint8Array | undefined
    let count = 0
    let next = start
    while (next < blockEnd) {
      if (text[next] === '\\') {
        if (next + 6 > blockEnd) break
        const hex = text.slice(next + 4, next + 6)
        raw[count] = Number.parseInt(hex, 16)
        escapes ??= new Uint8Array(raw.length)
        escapes[count] =
          1 + (/[A-F]/.test(hex[0]) ? 1 : 0) + (/[A-F]/.test(hex[1]) ? 2 : 0)
        next += 6
      } else {
        raw[count] = text.charCodeAt(next) - 0x100
        next++
      }
      count++
    }
    const bytes = new Uint8Array(headerBytes + count * (escapes ? 2 : 1))
    blockHeader(new DataView(bytes.buffer), escapes ? 4 : 3, next - start)
    bytes.set(raw.subarray(0, count), headerBytes)
    if (escapes) bytes.set(escapes.subarray(0, count), headerBytes + count)
    ids.push(store(bytes))
    start = next
  }
  return ids
}

// Used only by the trusted record codec. Preserve the exact Pipe spelling
// for replay. Split raw asset runs on the same boundaries as document assets
// so undo and redo can share their content-addressed chunks with the scene.
export function packHistorySource(source: string, put: Put): Reference {
  if (source.length > maxRuntimeDocumentUnits) invalid()
  const store = (bytes: Uint8Array) => {
    const id = geometryId(bytes)
    put(id, bytes)
    return id
  }
  let offset = 0
  const parts: Part[] = []
  const literal = (end: number) => {
    if (end === offset) return
    if (end - offset <= 512 && !source.slice(offset, end).includes('raw:')) {
      parts.push(source.slice(offset, end))
      offset = end
      return
    }
    const ids: string[] = []
    while (offset < end) {
      const next = Math.min(end, offset + blockUnits)
      ids.push(store(encodeArrayBlock(source.slice(offset, next))))
      offset = next
    }
    parts.push(ids)
  }
  for (const match of source.matchAll(/raw:[\u0100-\u01ff]+/g)) {
    const start = match.index! + 4
    literal(start)
    offset = start + match[0].length - 4
    parts.push(rawAssetBlocks(source, start, offset, store))
  }
  literal(source.length)
  if (parts.length > maxReferences) invalid()
  return {$geometry: 1, units: source.length, parts}
}

function decodeEscapedAsset(bytes: Uint8Array, units: number) {
  const count = (bytes.length - headerBytes) / 2
  if (!Number.isInteger(count) || !count || count > units) invalid()
  const text: string[] = []
  let length = 0
  for (let i = 0; i < count; i++) {
    const raw = bytes[headerBytes + i]
    const escape = bytes[headerBytes + count + i]
    if (escape > 4) invalid()
    if (escape) {
      const hex = raw.toString(16).padStart(2, '0')
      const first = (escape - 1) & 1 ? hex[0].toUpperCase() : hex[0]
      const second = (escape - 1) & 2 ? hex[1].toUpperCase() : hex[1]
      text.push('\\u01' + first + second)
      length += 6
    } else {
      text.push(String.fromCharCode(0x100 + raw))
      length++
    }
  }
  if (length !== units) invalid()
  return text.join('')
}

function decodeBlock(bytes: Uint8Array) {
  if (bytes.length < headerBytes || bytes.length > headerBytes + blockUnits * 3)
    invalid()
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const units = view.getUint32(1, true)
  if (!units || units > blockUnits) invalid()
  if (bytes[0] === 4) return decodeEscapedAsset(bytes, units)
  if (bytes[0] === 3) {
    if (bytes.length !== headerBytes + units) invalid()
    return byteString(bytes.subarray(headerBytes), 0x100)
  }
  if (bytes[0] === 2) {
    const raw = bytes.subarray(headerBytes)
    if (raw.length > (blockUnits / 4) * 3) invalid()
    const text = btoa(byteString(raw, 0))
    if (text.length !== units) invalid()
    return text
  }
  if (bytes[0] !== 1) invalid()
  let offset = headerBytes
  let count = 0
  const text: string[] = []
  const number = (token: number) => {
    if (token === 129) {
      const value = view.getFloat64(offset, true)
      offset += 8
      if (!Number.isFinite(value)) invalid()
      return value
    }
    let encoded = 0
    for (let factor = 1; factor <= 2 ** 28; factor *= 128) {
      const byte = bytes[offset++]
      if (byte === undefined) invalid()
      encoded += (byte & 127) * factor
      if (byte < 128 && encoded < 0x80000000)
        return encoded % 2 ? -(encoded + 1) / 2 : encoded / 2
    }
    return invalid()
  }
  while (offset < bytes.length) {
    const token = bytes[offset++]
    let value: string | undefined
    if (token < 128) value = String.fromCharCode(token)
    else if (token === 128 || token === 129) value = String(number(token))
    else if (token === 130) {
      value = String.fromCharCode(view.getUint16(offset, true))
      offset += 2
    } else value = dictionary[token - 131]
    if (value === undefined) invalid()
    count += value.length
    if (count > units) invalid()
    text.push(value)
  }
  if (count !== units) invalid()
  return text.join('')
}

function quotedEnd(text: string, start: number) {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '"') return i + 1
    if (text[i] === '\\') i++
  }
  return invalid()
}

function arrayBlocks(text: string, start: number, itemDepth: number) {
  let depth = 0
  let items = 0
  const ends: number[] = []
  for (let i = start; i < text.length; i++) {
    const token = text[i]
    if (token === '"') i = quotedEnd(text, i) - 1
    else if (token === '[' || token === '{') depth++
    else if (token === ']' || token === '}') {
      if (--depth === 0) {
        ends.push(i + 1)
        return ends
      }
    } else if (
      token === ',' &&
      depth === itemDepth &&
      ++items % blockItems === 0
    ) {
      ends.push(i + 1)
    }
  }
  return invalid()
}

function base64Bytes(text: string, start: number, end: number) {
  const length = end - start
  if (!length || length % 4 !== 0) return 0
  const padding = text[end - 1] === '=' ? (text[end - 2] === '=' ? 2 : 1) : 0
  const base64 = /[\dA-Za-z+/]*/y
  base64.lastIndex = start
  base64.exec(text)
  if (base64.lastIndex !== end - padding) return 0
  // Unused padding bits must be zero so encoding the raw bytes reproduces the input.
  if (
    padding &&
    btoa(atob(text.slice(end - 4, end))) !== text.slice(end - 4, end)
  )
    return 0
  return (length / 4) * 3 - padding
}

function packDocument(
  text: string,
  field: string,
  store: PutBlock,
  depth: number,
): string | Reference {
  if (depth > maxDocumentDepth) invalid()
  if (text.length > maxRuntimeDocumentUnits) {
    if (field === 'modelingDocument') invalid()
    return text
  }
  if (field === 'historyBlock' && /^[\u0100-\u01ff]+$/.test(text))
    return {
      $geometry: 1,
      units: text.length,
      parts: [rawAssetBlocks(text, 0, text.length, store)],
    }
  if (field === 'modelBytes' && /^raw:[\u0100-\u01ff]+$/.test(text))
    return {
      $geometry: 1,
      units: text.length,
      parts: ['raw:', rawAssetBlocks(text, 4, text.length, store)],
    }
  let document: unknown
  try {
    document = JSON.parse(text)
  } catch {
    return text
  }
  if (
    !isRecord(document) ||
    !isRecord(document.base) ||
    !Array.isArray(document.modifiers)
  )
    return text

  const {base, modifiers} = document
  const arrays = new Set<unknown>()
  const imports = new Set<unknown>()
  const sources = new Set<unknown>()
  const addArray = (value: unknown) => {
    if (Array.isArray(value)) arrays.add(value)
  }
  if (base.kind === 'mesh') addArray(base.data)
  for (const topology of [base.editable, base.wires]) {
    if (!isRecord(topology)) continue
    for (const key of ['vertices', 'edges', 'faces']) addArray(topology[key])
  }
  for (const modifier of modifiers) {
    if (!isRecord(modifier)) continue
    if (modifier.kind === 'boolean') addArray(modifier.triangles)
    if (
      modifier.kind === 'recipe' &&
      isRecord(modifier.asset) &&
      importFormats.has(modifier.asset.format)
    )
      imports.add(modifier.asset)
  }
  const pending = [base.sources]
  while (pending.length) {
    const source = pending.pop()
    if (!isRecord(source) || !Array.isArray(source.parts)) continue
    for (const part of source.parts) {
      if (!isRecord(part)) continue
      if (typeof part.document === 'string') sources.add(part)
      pending.push(part.sources)
    }
  }
  if (
    !arrays.size &&
    !imports.size &&
    !sources.size &&
    typeof base.editableSource !== 'string'
  )
    return text

  const parts: Part[] = []
  let previous = 0
  const replace = (start: number, end: number, part: Part) => {
    if (start > previous) parts.push(text.slice(previous, start))
    parts.push(part)
    previous = end
  }
  const blocks = (
    start: number,
    ends: number[],
    encode: (value: string) => Uint8Array,
  ) => {
    const ids: string[] = []
    for (const end of ends) {
      while (start < end) {
        const next = Math.min(end, start + blockUnits)
        ids.push(store(encode(text.slice(start, next))))
        start = next
      }
    }
    return ids
  }

  let assets = 0
  const reserve = (bytes: number) => {
    assets += bytes
    if (assets > maxImportBytes) invalid()
  }
  const packAsset = (start: number, end: number, parsed: unknown) => {
    // The document parser already owns the decoded payload. Reuse it for
    // canonical strings and reparse only escaped or duplicate-key spellings.
    const data: string =
      typeof parsed === 'string' &&
      end - start - 2 === parsed.length &&
      text.startsWith(parsed, start + 1)
        ? parsed
        : JSON.parse(text.slice(start, end))
    if (data.startsWith('raw:')) {
      if (data.length <= 4 || /[^\u0100-\u01ff]/.test(data.slice(4))) invalid()
      reserve(data.length - 4)
      let rawStart = start + 1
      for (let i = 0; i < 4; i++) rawStart += text[rawStart] === '\\' ? 6 : 1
      replace(rawStart, end - 1, rawAssetBlocks(text, rawStart, end - 1, store))
      return
    }
    const bytes = base64Bytes(data, 0, data.length)
    if (!bytes) return
    reserve(bytes)
    const encode =
      end - start - 2 === data.length ? encodeAssetBlock : encodeArrayBlock
    replace(start + 1, end - 1, blocks(start + 1, [end - 1], encode))
  }
  const whitespace = /[\t\n\r ]*/y
  const primitive = /[^\t\n\r ,}\]]+/y
  const skipWhitespace = (start: number) => {
    whitespace.lastIndex = start
    whitespace.test(text)
    return whitespace.lastIndex
  }
  const scan = (
    entry: unknown,
    start: number,
    owner: unknown,
    key: string,
    level: number,
  ): number => {
    if (level > maxSceneDepth) invalid()
    start = skipWhitespace(start)
    const token = text[start]
    if (token === '[' && Array.isArray(entry) && arrays.has(entry)) {
      const ends = arrayBlocks(text, start, key === 'data' ? 2 : 1)
      const end = ends[ends.length - 1]
      replace(start, end, blocks(start, ends, encodeArrayBlock))
      return end
    }
    if (token === '"') {
      const end = quotedEnd(text, start)
      if (key === 'data' && imports.has(owner)) packAsset(start, end, entry)
      if (
        (key === 'editableSource' && owner === base) ||
        (key === 'document' && sources.has(owner))
      ) {
        const quoted = text.slice(start, end)
        const nested: string = JSON.parse(quoted)
        if (JSON.stringify(nested) === quoted) {
          const packed = packDocument(nested, key, store, depth + 1)
          if (typeof packed !== 'string') replace(start, end, packed)
        }
      }
      return end
    }
    if (token === '{' || token === '[') {
      const close = token === '{' ? '}' : ']'
      let next = skipWhitespace(start + 1)
      let index = 0
      while (text[next] !== close) {
        if (token === '{') {
          const end = quotedEnd(text, next)
          const property: string = JSON.parse(text.slice(next, end))
          const value = isRecord(entry) ? entry[property] : undefined
          next = scan(
            value,
            skipWhitespace(end) + 1,
            entry,
            property,
            level + 1,
          )
        } else {
          const value = Array.isArray(entry) ? entry[index++] : undefined
          next = scan(value, next, entry, '', level + 1)
        }
        next = skipWhitespace(next)
        if (text[next] === ',') next = skipWhitespace(next + 1)
      }
      return next + 1
    }
    primitive.lastIndex = start
    if (!primitive.test(text)) return invalid()
    return primitive.lastIndex
  }
  scan(document, 0, undefined, '', 0)
  if (!parts.length) return text
  if (previous < text.length) parts.push(text.slice(previous))
  return {$geometry: 1, units: text.length, parts}
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isReference(value: unknown): value is Reference {
  return (
    isRecord(value) &&
    Object.hasOwn(value, '$geometry') &&
    (Object.hasOwn(value, 'units') || Object.hasOwn(value, 'parts'))
  )
}

function copyReference(value: Reference): Reference {
  return {
    ...value,
    parts: value.parts.map((part) => {
      if (typeof part === 'string') return part
      if (Array.isArray(part)) return part.slice()
      return copyReference(part)
    }),
  }
}

function readReference(
  value: Reference,
  read: (id: string) => string | undefined,
  depth: number,
  unpack: boolean,
): string[] {
  if (
    depth > maxDocumentDepth ||
    value.$geometry !== 1 ||
    Object.keys(value).length !== 3 ||
    !Number.isSafeInteger(value.units) ||
    value.units < 1 ||
    value.units > maxRuntimeDocumentUnits ||
    !Array.isArray(value.parts) ||
    !value.parts.length ||
    value.parts.length > maxReferences
  )
    invalid()

  let count = 0
  let references = 0
  const text: string[] = []
  const append = (part: string) => {
    count += part.length
    if (count > value.units) invalid()
    text.push(part)
  }
  for (const part of value.parts) {
    if (typeof part === 'string') {
      if (unpack) append(part)
    } else if (Array.isArray(part)) {
      references += part.length
      if (references > maxReferences || !part.length) invalid()
      for (const id of part) {
        if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) invalid()
        const block = read(id)
        if (unpack) append(block!)
      }
    } else if (isReference(part)) {
      references++
      const nested = readReference(part, read, depth + 1, unpack)
      if (unpack) append(JSON.stringify(nested.join('')))
    } else invalid()
  }
  if (!references || (unpack && count !== value.units)) invalid()
  return text
}

// A string-keyed memo is fast for repeated synchronous packing but must not
// pin expanded imports between requests. A retained reader primes it again.
function remember(key: string, packed: Packed) {
  const {bytes} = packed
  if (packedDocuments.has(key)) return
  if (bytes <= maxPackCacheBytes) {
    if (!packedDocuments.size) queueMicrotask(clearPackedGeometryCache)
    while (
      packedBytes + bytes > maxPackCacheBytes ||
      packedDocuments.size >= maxPackCacheEntries
    ) {
      const oldest = packedDocuments.keys().next().value!
      packedBytes -= packedDocuments.get(oldest)!.bytes
      packedDocuments.delete(oldest)
    }
    packedDocuments.set(key, packed)
    packedBytes += bytes
  }
}
// Only readers installed here can resolve to private packed data. Replacing
// the property (including by a spread) automatically invalidates this path.
const retainedReaders = new WeakMap<() => unknown, Packed>()
const installers = new WeakMap<
  object,
  (owner: object, packed: Packed, text?: string) => void
>()
function expandDocument(packed: Packed) {
  const blocks = new Map<string, string>()
  return readReference(
    packed.document,
    (id) => {
      const cached = blocks.get(id)
      if (cached !== undefined) return cached
      const block = decodeBlock(packed.blocks.get(id)!)
      blocks.set(id, block)
      return block
    },
    0,
    true,
  ).join('')
}

function retainedDocument(owner: object) {
  const get = Object.getOwnPropertyDescriptor(owner, 'modelingDocument')?.get
  return get && retainedReaders.get(get)
}

// Only an authenticated reader is known to produce an immutable string.
// Ordinary host fields with this name must still be recursively frozen.
export function hasRetainedDocument(owner: object) {
  return !!retainedDocument(owner)
}

function omitDocument(owner: object) {
  return Object.fromEntries(
    Object.keys(owner).map((key) => [
      key,
      key === 'modelingDocument' ? '' : (owner as Record<string, unknown>)[key],
    ]),
  )
}

function detachedReader(packed: Packed) {
  let text: string | undefined
  const get = () => (text ??= expandDocument(packed))
  retainedReaders.set(get, packed)
  return get
}

// Preserve the authority's JSON copy semantics (including omitted undefined
// fields). Track locations out of band so user metadata cannot forge a reader.
// A copied reader holds immutable blocks only, never the transaction's scope.
export function copyGeometrySnapshot<T>(
  value: T,
  retention?: ReturnType<typeof createGeometryRetention>,
): T {
  // The replacer visits parents before children. Track only the current
  // ancestry and save paths for actual readers, not every row in the audit.
  const parents: object[] = []
  const path: string[] = []
  const pending: {path: string[]; packed: Packed}[] = []
  const json = JSON.stringify(value, function (key, entry: unknown) {
    if (!entry || typeof entry !== 'object') return entry
    while (parents.length && parents[parents.length - 1] !== this) {
      parents.pop()
      path.pop()
    }
    path.push(key)
    const packed = !Array.isArray(entry) && retainedDocument(entry)
    if (
      packed &&
      Object.prototype.propertyIsEnumerable.call(entry, 'modelingDocument')
    ) {
      pending.push({path: path.slice(1), packed})
      const copy = omitDocument(entry)
      parents.push(copy)
      return copy
    }
    parents.push(entry)
    return entry
  })
  const result = JSON.parse(json)
  const install = retention && installers.get(retention)
  for (const {path, packed} of pending) {
    let owner = result
    for (const key of path) owner = owner[key]
    if (install) install(owner, packed)
    else installDocument(owner, detachedReader(packed))
  }
  return result as T
}

// Private authority records only. A transaction can read the same document
// repeatedly. Drop its expanded text at the end, keeping only owned blocks.
// Public copies have independent readers and serialize as ordinary JSON.
export function createGeometryRetention() {
  const expanded = new Map<Packed, string>()
  const sizes = new Map<string, number>()
  function install(owner: object, packed: Packed, text?: string) {
    const descriptor = Object.getOwnPropertyDescriptor(
      owner,
      'modelingDocument',
    )
    if (!descriptor?.configurable || descriptor.get) return
    if (text !== undefined) {
      expanded.set(packed, text)
      // Reuse the exact UTF-8 measurement made just before packing.
      const size = sizes.get(text)
      if (size !== undefined) expandedBytes.set(packed, size)
    }
    const get = reader(packed)
    retainedReaders.set(get, packed)
    Object.defineProperty(owner, 'modelingDocument', {
      enumerable: true,
      configurable: true,
      get,
    })
  }
  function reader(packed: Packed) {
    return () => {
      let text = expanded.get(packed)
      if (text === undefined) {
        text = expandDocument(packed)
        expanded.set(packed, text)
        remember('1' + text, packed)
      }
      return text
    }
  }
  const scope = {
    fits(value: unknown) {
      sizes.clear()
      return measureExpandedScene(value, sizes) <= maxSceneBytes
    },
    release() {
      expanded.clear()
      sizes.clear()
    },
  }
  installers.set(scope, install)
  return scope
}

// A binary snapshot still exposes a writable, enumerable string property.
// Keep the verified pieces separate until a legacy reader asks for the text.
class LazyDocument {
  constructor(readonly get: () => string) {}
}

function installDocument(result: object, get: () => string) {
  Object.defineProperty(result, 'modelingDocument', {
    configurable: true,
    enumerable: true,
    get,
    set(this: object, value: unknown) {
      Object.defineProperty(this, 'modelingDocument', {
        configurable: true,
        enumerable: true,
        writable: true,
        value,
      })
    },
  })
}

function walk(
  value: unknown,
  field: string,
  visit: (value: unknown, field: string, owner?: object) => unknown,
  depth: number,
  owner?: object,
  emit?: (packed: Packed) => Reference,
): unknown {
  if (depth > maxSceneDepth) invalid()
  if (fields.has(field) && (typeof value === 'string' || isReference(value)))
    return visit(value, field, owner)
  if (Array.isArray(value)) {
    let changed = false
    const next = value.map((entry) => {
      const result = walk(entry, field, visit, depth + 1, undefined, emit)
      changed ||= result !== entry
      return result
    })
    return changed ? next : value
  }
  if (!isRecord(value)) return value
  let changed = false
  const entries = Object.keys(value).map((key) => {
    if (emit && key === 'modelingDocument') {
      const retained = retainedDocument(value)
      if (retained) {
        changed = true
        return [key, emit(retained)] as const
      }
    }
    const entry = value[key]
    const childField =
      field === 'historyBlocks' && /^[a-f0-9]{64}$/.test(key)
        ? 'historyBlock'
        : key
    const result = walk(entry, childField, visit, depth + 1, value, emit)
    changed ||= result !== entry
    return [key, result] as const
  })
  if (!changed) return value
  const result = Object.fromEntries(entries)
  const document = result.modelingDocument
  if (document instanceof LazyDocument) {
    installDocument(result, document.get)
  }
  return result
}

export function packGeometry<T>(
  value: T,
  put: Put,
  // An interested consumer may skip already-held immutable chunks before
  // their defensive copy. It still receives all references in the manifest.
  skip?: (id: string) => boolean,
  retention?: ReturnType<typeof createGeometryRetention>,
): T {
  const known = new Set<string>()
  function emit(packed: Packed) {
    for (const [id, bytes] of packed.blocks) {
      if (known.has(id)) continue
      if (!skip?.(id)) put(id, bytes.slice())
      known.add(id)
    }
    return copyReference(packed.document)
  }
  return walk(
    value,
    '',
    (entry, field, owner) => {
      if (typeof entry !== 'string') return entry
      const key =
        (field === 'historyBlock'
          ? '3'
          : field === 'modelBytes'
            ? '2'
            : field === 'modelingDocument'
              ? '1'
              : '0') + entry
      let packed = packedDocuments.get(key)
      if (packed) {
        packedDocuments.delete(key)
        packedDocuments.set(key, packed)
      } else {
        const blocks = new Map<string, Uint8Array>()
        let bytes = entry.length * 2
        const document = packDocument(
          entry,
          field,
          (block) => {
            const id = geometryId(block)
            if (!blocks.has(id)) {
              bytes += block.byteLength
              blocks.set(id, block)
            }
            return id
          },
          0,
        )
        if (typeof document === 'string') return document
        // Detach sliced metadata strings from the original document.
        packed = {document: JSON.parse(JSON.stringify(document)), blocks, bytes}
        remember(key, packed)
      }
      if (owner && retention && field === 'modelingDocument')
        installers.get(retention)?.(owner, packed, entry)
      return emit(packed)
    },
    0,
    undefined,
    emit,
  ) as T
}

// Only this module can obtain the bytes behind a verified handle. Neither
// a transferred frame nor a persistence callback can mutate a retained block.
export type VerifiedBlock = {readonly id: string; readonly length: number}
const verifiedBytes = new WeakMap<VerifiedBlock, Uint8Array>()
export function verifyGeometryBlock(
  id: string,
  bytes: Uint8Array,
): VerifiedBlock {
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.length > headerBytes + blockUnits * 3
  )
    return invalid()
  const owned = new Uint8Array(bytes)
  if (geometryId(owned) !== id) throw new Error('Geometry checksum mismatch')
  const handle = Object.freeze({id, length: owned.length})
  verifiedBytes.set(handle, owned)
  return handle
}

// Scope decoded text to a single connection or archive load. Bound both
// characters and entries independently of the transport's byte budget.
export function createGeometryDecoder() {
  const texts = new Map<string, string>()
  let units = 0
  function read(id: string, bytes: Uint8Array) {
    const previous = texts.get(id)
    if (previous !== undefined) {
      texts.delete(id)
      texts.set(id, previous)
      return previous
    }
    const text = decodeBlock(bytes)
    while (units + text.length > maxCacheUnits || texts.size >= 1024) {
      const oldest = texts.keys().next().value!
      units -= texts.get(oldest)!.length
      texts.delete(oldest)
    }
    texts.set(id, text)
    units += text.length
    return text
  }
  function decode<T>(value: T, get: (id: string) => VerifiedBlock): T {
    let expandedUnits = 0
    return walk(
      value,
      '',
      (entry, field, owner) => {
        if (!isReference(entry)) return entry
        expandedUnits += entry.units
        if (expandedUnits > maxSceneBytes)
          throw new RangeError('Geometry exceeds the scene size limit')
        const blocks = new Map<string, Uint8Array>()
        let size = 0
        const parts = readReference(
          entry,
          (id) => {
            const block = get(id)
            const bytes = verifiedBytes.get(block)
            if (!bytes || block.id !== id) return invalid()
            if (!blocks.has(id)) {
              blocks.set(id, bytes)
              size += bytes.length
            }
            return read(id, bytes)
          },
          0,
          true,
        )
        if (!owner || field !== 'modelingDocument') return parts.join('')
        const reader = lazyReader(parts)
        retainedReaders.set(reader, {
          document: copyReference(entry),
          blocks,
          bytes: size + entry.units * 2,
        })
        return new LazyDocument(reader)
      },
      0,
    ) as T
  }
  return {
    decode,
    clear() {
      texts.clear()
      units = 0
    },
  }
}

function lazyReader(parts: string[]) {
  return () => {
    if (parts.length > 1) parts = [parts.join('')]
    return parts[0]
  }
}

export function unpackGeometry<T>(value: T, get: Get): T {
  const blocks = new Map<string, string>()
  let cacheUnits = 0
  let expandedUnits = 0
  const read = (id: string) => {
    const previous = blocks.get(id)
    if (previous !== undefined) return previous
    const bytes = get(id)
    if (
      !(bytes instanceof Uint8Array) ||
      bytes.length > headerBytes + blockUnits * 3 ||
      geometryId(bytes) !== id
    )
      return invalid()
    const text = decodeBlock(bytes)
    if (cacheUnits + text.length <= maxCacheUnits) {
      cacheUnits += text.length
      blocks.set(id, text)
    }
    return text
  }
  return walk(
    value,
    '',
    (entry) => {
      if (!isReference(entry)) return entry
      expandedUnits += entry.units
      if (expandedUnits > maxSceneBytes)
        throw new RangeError('Geometry exceeds the scene size limit')
      return readReference(entry, read, 0, true).join('')
    },
    0,
  ) as T
}

export function geometryIds(value: unknown): string[] {
  const ids = new Set<string>()
  walk(
    value,
    '',
    (entry) => {
      if (isReference(entry))
        readReference(
          entry,
          (id) => {
            ids.add(id)
            return undefined
          },
          0,
          false,
        )
      return entry
    },
    0,
  )
  return [...ids]
}

export const maxSceneBytes = 128 * 1024 * 1024

const expandedBytes = new WeakMap<Packed, number>()
// Count repeated references without first allocating the entire legacy snapshot.
export function fitsExpandedScene(value: unknown) {
  return expandedSceneBytes(value) <= maxSceneBytes
}

// Exact JSON byte count up to the scene limit, also used for smaller delta budgets.
export function expandedSceneBytes(value: unknown) {
  return measureExpandedScene(value, new Map())
}

function measureExpandedScene(value: unknown, sizes: Map<string, number>) {
  const encoder = new TextEncoder()
  let extra = 0
  const remainder = JSON.stringify(value, (_, entry: unknown) => {
    if (isRecord(entry)) {
      const packed = retainedDocument(entry)
      if (
        packed &&
        Object.prototype.propertyIsEnumerable.call(entry, 'modelingDocument')
      ) {
        let size = expandedBytes.get(packed)
        if (size === undefined) {
          const get = Object.getOwnPropertyDescriptor(
            entry,
            'modelingDocument',
          )!.get!
          size = encoder.encode(JSON.stringify(get.call(entry))).length - 2
          expandedBytes.set(packed, size)
        }
        extra += size
        return omitDocument(entry)
      }
    }
    if (typeof entry !== 'string' || entry.length < 1024) return entry
    if (extra + entry.length > maxSceneBytes) {
      extra = maxSceneBytes + 1
      return ''
    }
    let size = sizes.get(entry)
    if (size === undefined) {
      size = encoder.encode(JSON.stringify(entry)).length - 2
      sizes.set(entry, size)
    }
    extra += size
    return ''
  })
  return extra > maxSceneBytes
    ? Infinity
    : extra + encoder.encode(remainder).length
}
