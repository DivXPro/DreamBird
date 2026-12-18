import assert from 'node:assert/strict'
import {readFileSync, writeFileSync} from 'node:fs'
import * as sdk from '@dreamerbird/workbench/collaboration'
const {
  createSharedAuthority,
  exportProjectArchive,
  importProjectArchive,
  sharedTargets,
} = sdk
const actor = {scene: 'stage', id: 'alice', type: 'human', session: 'a'}
const state = JSON.parse(readFileSync(process.argv[4]))
const options = {scene: 'stage', state, now: () => 100, ttl: 50}
const old = process.argv[2] === 'old'
const authority = createSharedAuthority(
  old
    ? options
    : {...options, restore: JSON.parse(readFileSync(process.argv[3]))},
)
function execute(intent, id) {
  const lease = authority.handle(actor, {
    kind: 'acquire',
    base: authority.record().revision,
    intent,
    incarnation: authority.record().incarnation,
  })
  assert.equal(lease.ok, true, JSON.stringify(lease))
  const result = authority.handle(actor, {
    kind: 'commit',
    id: lease.lease.id,
    fence: lease.lease.fence,
    requestId: id,
  })
  assert.equal(result.ok, true, JSON.stringify(result))
}
const move = (x) => ({
  kind: 'edit',
  edits: [{uid: 'box', source: 'target | position(' + x + ', 0, 0)'}],
})
const position = () =>
  sharedTargets(authority.record().state).find((t) => t.uid === 'box').position
if (old) {
  execute(move(3), 'old')
  assert.deepEqual(position(), [3, 0, 0])
  writeFileSync(process.argv[3], JSON.stringify(authority.record()))
} else {
  assert.deepEqual(position(), [3, 0, 0])
  execute(move(5), 'new')
  assert.deepEqual(position(), [5, 0, 0])
  execute({kind: 'undo'}, 'undo')
  assert.deepEqual(position(), [3, 0, 0])
  const reopened = createSharedAuthority({
    ...options,
    restore: importProjectArchive(exportProjectArchive(authority.record())),
  })
  assert.deepEqual(
    sharedTargets(reopened.record().state).find((t) => t.uid === 'box')
      .position,
    [3, 0, 0],
  )
  assert.equal(reopened.record().revision, authority.record().revision)
}
