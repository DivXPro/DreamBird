import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {bindEdit} from '../agent/editCommands'
import {importCommand} from './importTransport'
import {configureSharedModeling, createLocalEditBus} from './protocol'
import {domainFixture} from './domainFixture'
import {expandHistory} from './historyDocuments'
import {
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
  expect(JSON.stringify(bus.snapshot())).not.toContain('historyDocuments')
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
  expect((await restored.redo()).ok).toBe(false)
})
test('拒绝丢失或损坏的引用和归档块，原记录仍可恢复', async () => {
  const bus = open()
  expect((await bus.submit([imported()], 0)).ok).toBe(true)
  const saved = bus.record()
  expect(() => open({...saved, historyDocuments: {}})).toThrow()
  const corrupt = structuredClone(saved)
  Object.values(corrupt.historyDocuments!)[0].modelingDocument += ' '
  expect(() => open(corrupt)).toThrow()
  const packed = packAuthorityGeometry(saved, () => {})
  expect(() =>
    restoreAuthorityGeometry(packed, () => new Uint8Array(8)),
  ).toThrow()
  expect((await open(saved).undo()).ok).toBe(true)
})
