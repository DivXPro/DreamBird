import {verifyAssetUpload} from './domainAssets'
import {geometryId} from './geometryAssets'
import {bindImport, inlineBytes} from '../modeling/importBytes'
import {maxImportBytes} from '../modeling/limits'
import type {SharedEdit, SharedRequest} from './shared'

export const importMime = 'application/vnd.dreambird.import-v1'
const maxFrame = 8 * 1024 * 1024
const prefix = 'target | modeling('
type Format = 'obj' | 'glb' | 'stl'

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid binary import')
}

export function importCommand(id: string, format: Format, upload: Uint8Array) {
  check(
    upload instanceof Uint8Array &&
      upload.length > 0 &&
      upload.length <= maxImportBytes,
  )
  const asset = {format, data: 'sha256:' + geometryId(upload)}
  const modifier = {
    id,
    enabled: true,
    kind: 'recipe',
    code: 'result = base',
    asset,
  }
  return {
    operation: 'modeling' as const,
    args: [JSON.stringify([{op: 'append', modifier}])],
    upload,
  }
}

function parseImport({source, upload}: SharedEdit) {
  check(
    upload instanceof Uint8Array &&
      upload.length > 0 &&
      upload.length <= maxImportBytes,
  )
  check(source.startsWith(prefix) && source.endsWith(')'))
  const ops = JSON.parse(JSON.parse(source.slice(prefix.length, -1)))
  check(Array.isArray(ops) && ops.length === 1 && ops[0].op === 'append')
  const m = ops[0].modifier
  check(
    m.kind === 'recipe' &&
      m.code === 'result = base' &&
      ['obj', 'glb', 'stl'].includes(m.asset.format) &&
      Object.keys(m.asset).length === 2,
  )
  return ops
}

export function checkImport(edit: SharedEdit) {
  if (/^\s*target\s*\|\s*import_asset\s*\(/.test(edit.source)) {
    verifyAssetUpload(edit)
    return []
  }
  const ops = parseImport(edit)
  check(ops[0].modifier.asset.data === 'sha256:' + geometryId(edit.upload!))
  return ops
}

// Bind a private copy and verify its digest before applying the edit.
export function solidImportOps(edit: SharedEdit) {
  const ops = parseImport(edit)
  bindImport(ops[0].modifier.asset, edit.upload!)
  return ops
}

// Compatibility with request signatures persisted by earlier authorities.
export function resolveImport(edit: SharedEdit): SharedEdit {
  const {uid, source, upload} = edit
  if (upload === undefined) return {uid, source}
  const ops = checkImport(edit)
  ops[0].modifier.asset.data = inlineBytes(upload)
  return {uid, source: prefix + JSON.stringify(JSON.stringify(ops)) + ')'}
}

function edits(request: SharedRequest) {
  if (request.kind === 'commit') return request.edits
  if (
    (request.kind === 'acquire' || request.kind === 'preflight') &&
    request.intent.kind === 'edit'
  )
    return request.intent.edits
}

export function encodeImportRequest(request: SharedRequest) {
  const commands = edits(request)
  if (!commands?.some((e) => e.upload !== undefined)) return
  const buffers: Uint8Array[] = []
  let total = 0
  const metadata = commands.map(({uid, source, upload}) => {
    if (upload === undefined) return {uid, source}
    check(
      upload instanceof Uint8Array &&
        upload.length > 0 &&
        upload.length <= maxImportBytes,
    )
    total += upload.length
    check(total <= maxFrame)
    buffers.push(upload)
    return {uid, source, byteLength: upload.length}
  })
  const compact =
    request.kind === 'commit'
      ? {...request, edits: metadata}
      : {...request, intent: {kind: 'edit', edits: metadata}}
  const header = new TextEncoder().encode(
    JSON.stringify({protocol: 4, request: compact}),
  )
  let offset = 4 + header.length
  check(offset + total <= maxFrame)
  const frame = new Uint8Array(offset + total)
  new DataView(frame.buffer).setUint32(0, header.length)
  frame.set(header, 4)
  for (const bytes of buffers) {
    frame.set(bytes, offset)
    offset += bytes.length
  }
  return frame
}

export function decodeImportRequest(frame: Uint8Array): {
  protocol: 4
  request: SharedRequest
} {
  check(frame.length > 4 && frame.length <= maxFrame)
  let offset = 4 + new DataView(frame.buffer, frame.byteOffset, 4).getUint32(0)
  check(offset < frame.length)
  const body = JSON.parse(
    new TextDecoder('utf-8', {fatal: true}).decode(frame.subarray(4, offset)),
  )
  check(body.protocol === 4)
  const commands = edits(body.request)
  check(Array.isArray(commands))
  for (const edit of commands as (SharedEdit & {byteLength?: number})[]) {
    check(edit.upload === undefined)
    const n = edit.byteLength
    if (n === undefined) continue
    check(
      Number.isSafeInteger(n) &&
        n > 0 &&
        n <= maxImportBytes &&
        offset + n <= frame.length,
    )
    edit.upload = frame.subarray(offset, offset + n)
    delete edit.byteLength
    offset += n
  }
  check(offset === frame.length)
  return body
}
