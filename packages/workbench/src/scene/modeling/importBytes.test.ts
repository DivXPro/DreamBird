import {
  box,
  decode,
  detachShape,
  encode,
  initialSize,
  remainingImportBytes,
} from './document'
import {applyEdits} from './edits'
import {
  bindImport,
  createImport,
  inlineBytes,
  readAssetBytes,
  separateImports,
} from './importBytes'
import {maxImportBytes} from './limits'
import {importCommand, solidImportOps} from '../collaboration/importTransport'

function imported(bytes: Uint8Array) {
  const {args, upload} = importCommand('op1', 'obj', bytes)
  const ops = solidImportOps({
    uid: 'box',
    source: 'target | modeling(' + JSON.stringify(args[0]) + ')',
    upload,
  })
  return applyEdits({shape: box, size: initialSize}, ops)
}

test('live imports retain immutable bytes across edits, Worker transfer and solid-v1 reopen', () => {
  const bytes = new Uint8Array([0, 34, 255])
  const original = imported(bytes)
  const saved = encode(original.shape)
  expect(saved).toContain(inlineBytes(bytes))
  bytes.fill(42)
  const {shape} = applyEdits(original, [
    {op: 'setEnabled', id: 'op1', enabled: false},
  ])
  expect(JSON.stringify(shape)).not.toContain('raw:')
  expect(remainingImportBytes(shape)).toBe(maxImportBytes - 3)
  const effect = shape.effects![0]
  if (effect.kind !== 'recipe' || !effect.asset) throw Error()
  expect(effect.asset.data).toMatch(/^sha256:[a-f0-9]{64}$/)
  const {imports} = separateImports(shape)
  const transfer = imports.get(effect.asset.data)!
  expect([...transfer]).toEqual([0, 34, 255])
  structuredClone(transfer, {transfer: [transfer.buffer]})
  expect([...readAssetBytes(effect.asset)]).toEqual([0, 34, 255])
  expect(encode(decode(saved)!)).toBe(saved)
  expect(decode(saved)).toEqual(original.shape)
})

test('an address alone cannot borrow bytes from another scene', () => {
  const {shape} = imported(new Uint8Array([1]))
  const clone = structuredClone(shape)
  expect(detachShape(clone)).toBeUndefined()
  expect(decode(encode(clone))).toBeUndefined()
  expect(() => separateImports(clone)).toThrow()
  const effect = clone.effects![0]
  if (effect.kind !== 'recipe' || !effect.asset) throw Error()
  expect(() => bindImport(effect.asset!, new Uint8Array([2]))).toThrow()
  expect(() =>
    applyEdits({shape: box, size: initialSize}, [
      {op: 'append', modifier: effect},
    ]),
  ).toThrow()
})

test('native import previews own their bytes and can be persisted without a worker', () => {
  const bytes = new Uint8Array([1, 2, 3])
  const asset = createImport('obj', bytes)
  bytes.fill(4)
  expect([...readAssetBytes(asset)]).toEqual([1, 2, 3])
  const shape = applyEdits({shape: box, size: initialSize}, [
    {
      op: 'append',
      modifier: {
        kind: 'recipe',
        id: 'op1',
        enabled: true,
        code: 'result = base',
        asset,
      },
    },
  ]).shape
  expect(decode(encode(shape))).toEqual(shape)
})
