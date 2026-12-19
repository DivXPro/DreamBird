import type {Call} from '../agent/pipe/parser'
import {parse, valid, type Contact} from '../animationTools/contactData'
import {ensure} from './domainPipe'
import {readScene, update, type SceneIndex, type Item} from './domainScene'
import {driverResources} from './domainDrivers'
import type {SharedChange} from './shared'

// The client resolves a world-space pin or a target-local offset at capture
// time. The authority validates it against the current driver graph.
export function editContact(
  index: SceneIndex,
  item: Item,
  op: Call,
): SharedChange {
  const [id, raw] = op.args as [string, string]
  const {uid, key, skeleton, props} = item
  const rows = parse(String(props.animationContacts ?? ''))
  ensure(
    rows && new Set(rows.map((row) => row.contactId)).size === rows.length,
    '无效接触数据',
  )
  const existing = rows.findIndex((row) => row.contactId === id)
  if (!raw) {
    ensure(existing >= 0, '接触约束不存在')
    rows.splice(existing, 1)
  } else {
    const row: Contact = JSON.parse(raw)
    ensure(
      existing < 0 &&
        rows.length < 512 &&
        valid(row) &&
        id === row.contactId &&
        Object.keys(row).every((k) =>
          [
            'contactId',
            'limb',
            'startMs',
            'endMs',
            'targetId',
            'point',
            'weight',
            'fadeMs',
          ].includes(k),
        ) &&
        Object.keys(row.point).length === 3 &&
        row.endMs <= Number(index.scene.sequence?.length) * 1000 &&
        (!row.targetId || index.drivers.models.has(row.targetId.slice(6))) &&
        !rows.some(
          (c) =>
            c.limb === row.limb &&
            c.startMs < row.endMs &&
            c.endMs > row.startMs,
        ),
      '接触约束无效或重叠',
    )
    rows.push(row)
    rows.sort((a, b) => a.startMs - b.startMs)
  }
  const state = update(index, {
    ...index.objects,
    [key]: {
      ...props,
      animationContacts: rows.length ? JSON.stringify(rows) : '',
    },
  })
  const reads: string[] = []
  const writes = ['skeleton:' + skeleton, 'pose:' + uid, 'sequence:' + key]
  for (const owner of index.items.values()) {
    if (owner.skeleton !== skeleton) continue
    ensure(owner.operations.includes('pose_contact'), '共享骨架不可编辑')
    reads.push(
      'object:' + owner.uid,
      'binding:' + owner.uid,
      'transform:' + owner.uid,
    )
  }
  driverResources(index, [key], reads, writes)
  driverResources(readScene(state), [key], reads, writes)
  return {state, reads, writes, exclusive: false}
}
