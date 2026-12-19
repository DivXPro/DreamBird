import {
  assetFailure,
  assetMessages,
  projectId,
  type AssetCode,
} from './assetValidation'
import {
  catalogContext,
  rawProjectAssets,
  type StoredAsset,
} from './domainAssets'
import {readScene, fields, update, type SceneIndex} from './domainScene'
import {ensure, identifier} from './domainPipe'
import {compatibleReplacement, replacement} from './modelReplacement'
import {materialTextureReads, type SharedDomainContext} from './domainTexture'
import type {SharedChange} from './shared'
import {decode} from '../modeling/document'
import {rebaseBoneMappings} from './boneMapping'

export type RepairAction = 'retry' | 'cache' | 'backup' | 'history' | 'replace'
export type AssetIssue = {
  id: string
  kind: string
  code: AssetCode
  message: string
  references: string[]
  actions: RepairAction[]
}

type RecoveryState = {
  assetFailures?: Record<string, AssetCode>
  assetRepairs?: Record<
    string,
    {action: string; revision?: number; attempt: number}
  >
}

function references(state: unknown, invalid?: Set<string>) {
  const refs = new Map<string, Set<string>>()
  const add = (id: unknown, uid: string) => {
    if (!identifier(id)) return
    let found = refs.get(id)
    if (!found) refs.set(id, (found = new Set()))
    found.add(uid)
  }
  const scene = (state as SceneIndex['project'])?.sheetsById?.Scene
  const objects = scene?.staticOverrides?.byObject
  if (objects && typeof objects.Placements?.list === 'string') {
    let entries: SceneIndex['entries']
    try {
      entries = JSON.parse(objects.Placements.list)
    } catch {
      return refs
    }
    if (Array.isArray(entries))
      for (const entry of entries) {
        const uid = entry?.procedural?.uid ?? entry?.uid ?? entry?.key
        if (!identifier(uid)) continue
        if (
          entry.libraryEntryId &&
          projectId.test(entry.libraryEntryId) &&
          !entry.libraryEntryId.startsWith('model-')
        )
          invalid?.add(entry.libraryEntryId)
        add(entry.libraryEntryId, uid)
        add(entry.assetId, uid)
        add(entry.textureId, uid)
        if (entry.procedural) add('geometry-' + uid, uid)
        const props = objects[entry.key] ?? {}
        if (
          identifier(props.animation) &&
          projectId.test(props.animation) &&
          !props.animation.startsWith('animation-')
        ) {
          add(props.animation, uid)
          invalid?.add(props.animation)
        }
        // Nested pose and strip documents are JSON strings. Only scan fields
        // that can reference library assets; never scan names or GLB bytes.
        const text = JSON.stringify([
          props.animation,
          props.animationTracks,
          props.pose,
          props.defaultPose,
          props.gestureL,
          props.gestureR,
          props.materialOverrides,
          scene.sequence?.tracksByObject?.[entry.key],
        ])
        for (const id of text.match(
          /(?:animation|pose|texture|file)-[a-f0-9]{64}/g,
        ) ?? [])
          add(id, uid)
      }
  }
  return refs
}

/** Non-mutating. Does not depend on mounting a library or a WebGL renderer. */
export function scanAssetHealth(
  state: unknown,
  context?: SharedDomainContext,
): AssetIssue[] {
  const invalid = new Set<string>()
  const refs = references(state, invalid)
  const issues = new Map<string, AssetIssue>()
  const seen = new Map<string, string>()
  function report(id: string, code: AssetCode, kind = id.split('-')[0]) {
    const actions: RepairAction[] =
      code === 'INVALID_REFERENCE' || kind === 'invalid' || kind === 'library'
        ? []
        : ['retry', 'cache', 'backup', 'history']
    if (actions.length && kind === 'model' && refs.has(id))
      actions.push('replace')
    issues.set(id, {
      id,
      kind,
      code,
      message: assetMessages[code],
      references: [...(refs.get(id) ?? [])],
      actions,
    })
  }
  const raw = (state as {libraryAssets?: unknown})?.libraryAssets
  if (raw !== undefined && !Array.isArray(raw))
    report('libraryAssets', 'INVALID_METADATA', 'library')
  for (const [i, asset] of rawProjectAssets(state).entries()) {
    const id = identifier(asset?.entry?.id) ? asset.entry.id : 'invalid-' + i
    const reason = seen.has(id) ? 'DUPLICATE' : assetFailure(asset)
    seen.set(id, asset?.entry?.kind)
    if (reason) report(id, reason)
  }
  for (const [id, code] of Object.entries(
    (state as RecoveryState)?.assetFailures ?? {},
  ))
    report(id, Object.hasOwn(assetMessages, code) ? code : 'INVALID_BYTES')
  for (const id of refs.keys()) {
    if (issues.has(id)) continue
    if (invalid.has(id)) {
      report(id, 'INVALID_REFERENCE')
      continue
    }
    if (projectId.test(id) && !seen.has(id)) report(id, 'MISSING')
    if (
      /^texture-[a-f0-9]{64}$/.test(id) &&
      context?.textures &&
      !context.textures.has(id)
    )
      report(id, 'MISSING')
    if (
      /^file-[a-f0-9]{64}$/.test(id) &&
      context?.files &&
      !context.files.has(id)
    )
      report(id, 'MISSING')
  }
  return [...issues.values()]
}

export function assertQuarantine(previous: unknown, next: unknown) {
  const ids = Object.keys(
    (previous as RecoveryState)?.assetFailures ?? {},
  ).filter((id) => id.startsWith('geometry-'))
  if (!ids.length) return
  const before = readScene(previous),
    after = readScene(next)
  for (const id of ids) {
    const source = before.items.get(id.slice(9)),
      target = after.items.get(id.slice(9))
    ensure(
      source &&
        target &&
        source.key === target.key &&
        JSON.stringify(source.entry) === JSON.stringify(target.entry) &&
        JSON.stringify(source.props) === JSON.stringify(target.props),
      '隔离的几何体需先恢复才能编辑',
    )
  }
}

export function editRepair(
  index: SceneIndex,
  uid: string,
  payload: string,
  context?: SharedDomainContext,
): SharedChange {
  const id = uid.slice(6)
  ensure(uid.startsWith('asset:') && identifier(id), '无效资产标识')
  const options: unknown = JSON.parse(payload)
  ensure(
    fields(options) &&
      Object.keys(options).every((key) =>
        ['action', 'revision', 'replacementId'].includes(key),
      ),
    '无效恢复选项',
  )
  const {action, revision, replacementId} = options
  ensure(
    (action === 'retry' ||
      action === 'cache' ||
      action === 'backup' ||
      action === 'history' ||
      action === 'replace') &&
      (revision === undefined ||
        (action === 'history' &&
          typeof revision === 'number' &&
          Number.isSafeInteger(revision) &&
          revision >= 0)) &&
      (action === 'replace'
        ? identifier(replacementId)
        : replacementId === undefined),
    '无效恢复参数',
  )
  const previous = index.project as RecoveryState
  const issue = scanAssetHealth(index.project, context).find((i) => i.id === id)
  const assets = rawProjectAssets(index.project)
  const current = assets.find((a) => a?.entry?.id === id)
  const geometry = id.startsWith('geometry-')
    ? index.items.get(id.slice(9))
    : undefined
  ensure(
    issue || (action === 'history' && (current || geometry?.solid)),
    '资产未登记或无需恢复',
  )
  const objects = {...index.objects}
  const writes = [uid],
    reads: string[] = []
  let nextAssets = assets
  const failures = {...previous.assetFailures}
  delete failures[id]
  const repairs = {...previous.assetRepairs}
  const attempt = (repairs[id]?.attempt ?? 0) + 1
  ensure(Number.isSafeInteger(attempt), '无效恢复次数')
  const users = issue?.references ?? [
    ...(references(index.project).get(id) ?? []),
  ]
  const replacing = action === 'replace'
  if (replacing) {
    ensure(
      issue?.kind === 'model' &&
        identifier(replacementId) &&
        id !== replacementId &&
        users.length,
      '需要有效替换模型',
    )
    context = catalogContext(index.project, context)
    const model = replacement(index, replacementId, context)
    reads.push('asset:' + replacementId)
    writes.push('asset:' + replacementId)
    for (const user of users) {
      const item = index.items.get(user)
      ensure(
        item &&
          item.operations.includes('replace_model') &&
          (item.entry.libraryEntryId === id || item.entry.assetId === id),
        '模型不可替换',
      )
      compatibleReplacement(index, item, model, context)
      reads.push(
        ...materialTextureReads(item),
        'binding:' + user,
        'sequence:' + item.key,
        'pose:' + user,
        'animation:' + user,
      )
      writes.push(
        'mesh:' + item.mesh,
        'skeleton:' + item.skeleton,
        'material:' + item.material,
      )
    }
    nextAssets = assets.filter((a) => a?.entry?.id !== id)
  } else {
    const recover = context?.assetRecovery
    ensure(recover, '恢复来源不可用')
    // Retry only bounded, independently verified sources. A historical
    // version may change authored content and needs an explicit request.
    const sources: Exclude<RepairAction, 'replace'>[] =
      action === 'retry' ? ['retry', 'cache', 'backup'] : [action]
    let success = false
    for (const source of sources) {
      let result: unknown
      try {
        result = recover(id, source, revision)
      } catch {
        continue
      }
      if (geometry?.solid) {
        if (typeof result !== 'string' || !decode(result)) continue
        const owners = [...index.items.values()].filter(
          (owner) => owner.mesh === geometry.mesh,
        )
        // All aliases must resolve to the same document before publishing
        // any repair markers. Otherwise try the next independent source.
        try {
          if (
            owners.some((owner) => {
              const alias = 'geometry-' + owner.uid
              return (
                Object.hasOwn(failures, alias) &&
                recover(alias, source, revision) !== result
              )
            })
          )
            continue
        } catch {
          continue
        }
        for (const owner of owners) {
          ensure(owner.solid && !owner.props.locked, '几何体已锁定')
          const alias = 'geometry-' + owner.uid
          if (Object.hasOwn(failures, alias)) {
            const aliasAttempt = (repairs[alias]?.attempt ?? 0) + 1
            ensure(Number.isSafeInteger(aliasAttempt), '无效恢复次数')
            repairs[alias] = {
              action: source,
              attempt: aliasAttempt,
              ...(revision === undefined ? {} : {revision}),
            }
            delete failures[alias]
            users.push(owner.uid)
          }
          objects[owner.key] = {...owner.props, modelingDocument: result}
          writes.push('object:' + owner.uid, 'asset:' + alias)
        }
        writes.push('mesh:' + geometry.mesh, 'modifiers:' + geometry.mesh)
      } else if (/^(texture|file)-[a-f0-9]{64}$/.test(id)) {
        if (result !== id) continue
        writes.push((id.startsWith('texture-') ? 'texture:' : 'file:') + id)
      } else {
        const restored = result as StoredAsset
        if (
          !projectId.test(id) ||
          restored?.entry?.id !== id ||
          assetFailure(restored)
        )
          continue
        const copy = structuredClone(restored)
        if (current && source !== 'history') {
          if (identifier(current.entry.name))
            copy.entry.name = current.entry.name
          if (
            'boneMappings' in current &&
            'bones' in copy &&
            current.boneMappings
          )
            copy.boneMappings = current.boneMappings
        }
        nextAssets = assets.filter((a) => a?.entry?.id !== id)
        nextAssets.splice(
          current ? assets.indexOf(current) : nextAssets.length,
          0,
          copy,
        )
      }
      repairs[id] = {
        action: source,
        attempt,
        ...(revision === undefined ? {} : {revision}),
      }
      success = true
      break
    }
    ensure(success, '没有通过完整性校验的恢复来源')
  }
  for (const user of users) {
    const item = index.items.get(user)
    if (!item) continue
    const next = (item.entry.loadAttempt ?? 0) + 1
    ensure(Number.isSafeInteger(next), '无效载入次数')
    item.entry.loadAttempt = next
    writes.push('scene:registry', 'object:' + user)
  }
  if (writes.includes('scene:registry'))
    objects.Placements = {
      ...objects.Placements,
      list: JSON.stringify(index.entries),
    }
  let state = {
    ...update(index, objects),
    assetFailures: failures,
    assetRepairs: repairs,
    ...(nextAssets === assets ? {} : {libraryAssets: nextAssets}),
  }
  if (replacing && identifier(replacementId))
    state = rebaseBoneMappings(index.project, state, id, replacementId)
  readScene(state)
  ensure(!scanAssetHealth(state).some((i) => i.id === id), '恢复后资产校验失败')
  return {
    state,
    reads,
    writes,
    exclusive: true,
    ...(replacing && current ? {removed: [uid]} : {}),
  }
}
