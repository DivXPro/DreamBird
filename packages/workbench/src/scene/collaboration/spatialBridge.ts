import type {SpatialGuard} from './spatialGuard'
import {bindEdit, transformCommands} from '../agent/editCommands'
import {readScene} from './domainScene'
import {layout} from './domainTree'
import {evaluateSnapshot} from './domainModeling'
import {
  maxTransactionEdits,
  maxTransactionSourceUnits,
  transactionSourceUnits,
} from './transactionLimits'
import type {TransactionBus} from './editBus'
import type {SharedSnapshot, SharedCursor, SharedResult} from './shared'

export type SpatialProposal = {
  guard: SpatialGuard
  cursor: SharedCursor
  transforms: readonly {
    uid: string
    props: Record<string, Record<string, number>>
  }[]
}
export function describeSpatialScene(snapshot: SharedSnapshot) {
  const {scene, incarnation, revision, versions} = snapshot
  if (!scene || !incarnation || !Number.isSafeInteger(revision) || revision < 0)
    throw new Error('无效场景版本')
  const index = readScene(snapshot.state)
  const hidden = new Set(layout(index.objects).hidden)
  const stamp = (key: string) => {
    const v = versions[key]
    return [key, v?.generation ?? 0, v?.revision ?? 0]
  }
  const items = [...index.items.values()]
    .sort((a, b) => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0))
    .map((item) => {
      const {uid, key, entry, props, mesh, material, position} = item
      const resource = entry.assetId ?? entry.libraryEntryId ?? mesh
      const dynamic =
        index.bindings.has(key) ||
        index.bindings.has(uid) ||
        !!index.drivers.sources.get(key)?.size ||
        index.drivers.invalid.has(key) ||
        !!props.characterPathClips ||
        Object.hasOwn(index.tracks, key) ||
        !!(
          props.animationTracks ||
          props.pose ||
          props.animation ||
          props.animationContacts ||
          props.parent
        )
      return {
        uid,
        key,
        parent: entry.parentUid,
        primitive: entry.primitive,
        position,
        rotation: props.rotation,
        scale: props.scale,
        visible: !hidden.has(key),
        dynamic,
        operations: [...item.operations],
        resource,
        objectRevision: JSON.stringify(
          [
            'object:' + uid,
            'binding:' + uid,
            'skeleton:' + item.skeleton,
            'transform:' + uid,
          ].map(stamp),
        ),
        geometryRevision: JSON.stringify(
          ['mesh:' + mesh, 'modifiers:' + mesh, 'asset:' + resource].map(stamp),
        ),
        materialRevision: JSON.stringify(
          ['material:' + material, 'texture:' + entry.textureId].map(stamp),
        ),
        packet: item.solid ? () => evaluateSnapshot(index, item) : undefined,
      }
    })
  return {cursor: {scene, incarnation, revision}, items}
}
export type SpatialSceneDescription = ReturnType<typeof describeSpatialScene>
export async function dispatchSpatialProposal(
  bus: TransactionBus,
  proposal: SpatialProposal,
  mode: 'preflight' | 'begin' | 'submit',
): Promise<SharedResult> {
  if (!bus.spatial)
    return {ok: false, code: 'DISABLED', message: '当前总线不支持空间事务'}
  if (
    !proposal?.cursor ||
    typeof proposal.guard?.live !== 'boolean' ||
    !Array.isArray(proposal.transforms) ||
    !['preflight', 'begin', 'submit'].includes(mode)
  )
    return {ok: false, code: 'INVALID', message: '无效空间请求'}
  const {cursor, transforms} = proposal
  if (
    !transforms.length ||
    transforms.length > maxTransactionEdits ||
    transforms.some((t) => !t?.uid) ||
    new Set(transforms.map((t) => t.uid)).size !== transforms.length
  )
    return {ok: false, code: 'INVALID', message: '无效空间批次'}
  let edits
  try {
    edits = transforms.flatMap(({uid, props}) =>
      transformCommands(uid, props).map((cmd) => bindEdit(uid, cmd)),
    )
  } catch {
    return {ok: false, code: 'INVALID', message: '无效变换'}
  }
  if (
    !edits.length ||
    edits.length > maxTransactionEdits ||
    transactionSourceUnits(edits) > maxTransactionSourceUnits
  )
    return {ok: false, code: 'INVALID', message: '空间事务超过预算'}
  return bus.spatial(edits, cursor, mode, proposal.guard)
}
