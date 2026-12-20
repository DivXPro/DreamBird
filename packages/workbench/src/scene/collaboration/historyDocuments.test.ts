import {packGeometry, unpackGeometry} from './geometryAssets'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {bindEdit} from '../agent/editCommands'
import {importCommand} from './importTransport'
import {configureSharedModeling, createLocalEditBus} from './protocol'
import {domainFixture} from './domainFixture'
import {expandHistory} from './historyDocuments'
import {
  exportProjectArchive,
  importProjectArchive,
  packAuthorityGeometry,
  restoreAuthorityGeometry,
} from './geometryArchive'
import type {AuthorityRecord} from './authority'

configureSharedModeling(
  new WebAssembly.Instance(
    new WebAssembly.Module(
      readFileSync(join(__dirname, '../modeling/kernel.wasm')),
    ),
  ),
)
const settings = {scene: 'assets', actorId: 'editor'}
function open(restore?: AuthorityRecord) {
  return createLocalEditBus({...settings, state: domainFixture(), restore})
}
function imported() {
  const bytes = new TextEncoder().encode(
    'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n',
  )
  return bindEdit('box', importCommand('op1', 'obj', bytes))
}
test('真实 OBJ 历史按内容引用、归档后跨重启撤销重做、分支替换回收', async () => {
  const bus = open()
  const original = bus.snapshot().state
  expect(await bus.submit([imported()], 0)).toMatchObject({ok: true})
  const after = bus.snapshot().state
  const saved = bus.record()
  expect(Object.keys(saved.historyDocuments!)).toHaveLength(1)
  expect(JSON.stringify(saved.histories)).not.toMatch(/raw:|upload/)
  expect(
    JSON.stringify([saved.historyBlocks, saved.historyDocuments]),
  ).not.toMatch(/raw:|upload/)
  expect(JSON.stringify(bus.snapshot())).not.toContain('historyDocuments')
  const chunks = new Map<string, Uint8Array>()
  const manifest = packGeometry(saved, (id, bytes) => chunks.set(id, bytes))
  expect(JSON.stringify(manifest)).not.toMatch(/[\u0100-\u01ff]{12}/)
  expect(unpackGeometry(manifest, (id) => chunks.get(id)!)).toEqual(saved)
  const backup = exportProjectArchive(saved)
  expect(importProjectArchive(backup)).toEqual(saved)
  const legacy = expandHistory(saved)
  expect(JSON.stringify(legacy.histories)).toContain('raw:')
  expect(open(legacy).record()).toEqual(saved)
  const reopened = open(JSON.parse(JSON.stringify(saved)))
  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(original)
  const blocks = new Map<string, Uint8Array>()
  const packed = packAuthorityGeometry(reopened.record(), (id, bytes) =>
    blocks.set(id, bytes),
  )
  expect(blocks.size).toBeGreaterThan(0)
  expect(JSON.stringify(packed.histories)).not.toContain('raw:')
  const restored = open(
    restoreAuthorityGeometry(packed, (id) => blocks.get(id)!),
  )
  expect(await restored.redo()).toMatchObject({ok: true})
  expect(restored.snapshot().state).toEqual(after)
  expect(await restored.undo()).toMatchObject({ok: true})
  expect(
    await restored.submit(
      [{uid: 'box', source: 'target | position(4,1,0)'}],
      3,
    ),
  ).toMatchObject({ok: true})
  expect(restored.record().historyDocuments).toBeUndefined()
  expect(restored.record().historyBlocks).toBeUndefined()
  expect((await restored.redo()).ok).toBe(false)
})
test('拒绝丢失或损坏的引用和归档块，原记录仍可恢复', async () => {
  const bus = open()
  expect((await bus.submit([imported()], 0)).ok).toBe(true)
  const saved = bus.record()
  expect(() => open({...saved, historyDocuments: {}})).toThrow()
  const corrupt = structuredClone(saved)
  corrupt.historyBlocks![Object.keys(corrupt.historyBlocks!)[0]] += ' '
  expect(() => open(corrupt)).toThrow()
  const packed = packAuthorityGeometry(saved, () => {})
  expect(() =>
    restoreAuthorityGeometry(packed, () => new Uint8Array(8)),
  ).toThrow()
  expect((await open(saved).undo()).ok).toBe(true)
})
test('相同导入文档在多步历史共享资源，丢弃一个重做分支后仍可恢复另一步', async () => {
  const bus = open()
  expect((await bus.submit([imported()], 0)).ok).toBe(true)
  const record = bus.record()
  const lamp = {...imported(), uid: 'lamp'}
  expect((await bus.submit([lamp], 1)).ok).toBe(true)
  const both = bus.record()
  expect(
    Object.keys(both.historyBlocks!).filter((id) => id in record.historyBlocks!)
      .length,
  ).toBeGreaterThan(0)
  const restored = open(importProjectArchive(exportProjectArchive(both)))
  expect((await restored.undo()).ok).toBe(true)
  expect(restored.snapshot().state).toEqual(record.state)
  expect(
    (
      await restored.submit(
        [{uid: 'lamp', source: 'target | position(9,0,0)'}],
        3,
      )
    ).ok,
  ).toBe(true)
  expect(restored.record().historyBlocks).toEqual(record.historyBlocks)
  const fresh = open(restored.record())
  expect((await fresh.undo()).ok).toBe(true)
  expect((await fresh.undo()).ok).toBe(true)
  expect(fresh.snapshot().state).toEqual(open().snapshot().state)
})
