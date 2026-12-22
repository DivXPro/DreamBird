import {rebaseBoneMappings} from './boneMapping'
import {duplicateSnapshot} from './domainSnapshot'
import {
  ModelEditError,
  replacement,
  compatibleReplacement,
} from './modelReplacement'
import {retargetTree} from './domainTree'
import {Matrix4} from 'three'
import {
  material as meshMaterial,
  partitionMeshes,
} from '../modeling/partitionMeshes'
import {placementWorld} from './domainParent'
import {drawMesh} from './drawMesh'
import {evaluatePart} from './domainModeling'
import {fields} from './domainScene'
import {encode} from '../modeling/document'
import {emptyTopology, topologyShape} from '../modeling/editable'
import type {ElementSet} from '../modeling/editable'
import type {Call} from '../agent/pipe/parser'
import type {SceneIndex, Item} from './domainScene'
import {primitiveSlots, readScene, update} from './domainScene'
import {checkStructuralReferences, removeDisplayName} from './domainReferences'
import {ensure} from './domainPipe'
import {materialTextureReads, type SharedDomainContext} from './domainTexture'

const owned = (uid: string, mesh: string, material: string) => [
  'object:' + uid,
  'transform:' + uid,
  'mesh:' + mesh,
  'modifiers:' + mesh,
  'material:' + material,
]
export function structure(
  index: SceneIndex,
  uid: string,
  item: Item | undefined,
  op: Call,
  context?: SharedDomainContext,
) {
  const {entries, keys, tracks} = index
  const objects = {...index.objects}
  const created: string[] = [],
    removed: string[] = []
  const writes = ['scene:registry', 'object:' + uid]
  const reads: string[] = []
  let reimport: [string, string] | undefined
  function checkResource(
    valid: boolean,
    reason: 'objectNameConflict' | 'resourceConflict',
    message: string,
  ) {
    if (!valid) throw new ModelEditError(reason, message)
  }
  const name = (v: unknown) => {
    const key = String(v)
    checkResource(
      key.length > 0 &&
        key.length <= 64 &&
        key.trim() === key &&
        !keys.has(key) &&
        !(key in objects) &&
        !(key in tracks) &&
        !key.includes('/') &&
        !['Key Light', 'Placements', 'Cameras', 'Paths', 'Anchors'].includes(
          key,
        ),
      'objectNameConflict',
      '对象名称冲突',
    )
    return key
  }
  const fresh = (id: string) => {
    const key = 'embedded:' + id
    checkResource(
      !index.items.has(id) &&
        ![...index.items.values()].some(
          (other) => other.mesh === key || other.material === key,
        ),
      'resourceConflict',
      '资源标识冲突',
    )
    return key
  }
  if (op.text === 'replace_model' || op.text === 'retry_model') {
    ensure(item && item.operations.includes(op.text), 'Unavailable model')
    const entry = item.entry
    const old = entry.assetId ?? entry.libraryEntryId
    if (old) reads.push('asset:' + old)
    const attempt = (entry.loadAttempt ?? 0) + 1
    ensure(Number.isSafeInteger(attempt), 'Invalid attempt')
    entry.loadAttempt = attempt
    if (op.text === 'replace_model') {
      const id = String(op.args[0])
      const model = replacement(index, id, context)
      reads.push('asset:' + id)
      writes.push(
        'mesh:' + item.mesh,
        'skeleton:' + item.skeleton,
        'material:' + item.material,
      )
      compatibleReplacement(index, item, model, context)
      if (old && id !== old) reimport = [old, id]
      reads.push(
        ...materialTextureReads(item),
        'sequence:' + item.key,
        'pose:' + uid,
        'animation:' + uid,
        'binding:' + uid,
      )
    }
  } else if (op.text === 'place_primitive') {
    const key = name(op.options.get('name'))
    const id = fresh(uid)
    checkResource(
      ![...index.items.values()].some((owner) => owner.skeleton === id),
      'resourceConflict',
      '骨架标识冲突',
    )
    const primitive = String(op.args[0])
    const [x, y, z] = op.args[1] as number[]
    const materialSlots = primitiveSlots(primitive)
    entries.push({key, uid, primitive, materialSlots, position: {x, y, z}})
    objects[key] = {}
    created.push(...owned(uid, id, id))
  } else if (op.text === 'place_model') {
    const libraryEntryId = String(op.args[0])
    const {imported, rig, slots} = replacement(index, libraryEntryId, context)
    const rigDefinition = rig
      ? context?.animationCatalog?.rigs?.get(libraryEntryId) ??
        context?.animationCatalog?.rigs?.get(rig)
      : undefined
    const key = name(op.options.get('name'))
    const id = fresh(uid)
    checkResource(
      ![...index.items.values()].some((owner) => owner.skeleton === id),
      'resourceConflict',
      '骨架标识冲突',
    )
    const [x, y, z] = op.args[1] as number[]
    const catalog = context?.animationCatalog
    entries.push({
      key,
      uid,
      libraryEntryId,
      ...(slots?.length ? {materialSlots: [...slots]} : {}),
      position: {x, y, z},
      ...(rig && (imported?.bones.length || catalog?.rigBones?.get(rig)?.size)
        ? {poseRigId: rig}
        : {}),
      ...(rigDefinition ? {rig: rigDefinition} : {}),
    })
    // Keep an explicit row so undoing the first transform restores the
    // exact project, including the absence of authored transform channels.
    objects[key] = {}
    reads.push('asset:' + libraryEntryId)
    created.push(...owned(uid, id, id))
  } else if (op.text === 'mesh') {
    const id = fresh(uid)
    const key = name(op.options.get('name'))
    const drawing = drawMesh(op)
    entries.push({
      key,
      position: drawing?.position ?? {x: 0, y: 0, z: 0},
      procedural: {schema: 1, uid},
    })
    objects[key] = drawing?.props ?? {
      modelingDocument: encode(topologyShape(emptyTopology())),
    }
    created.push(...owned(uid, id, id))
  } else {
    ensure(
      item &&
        (item.solid ||
          op.text === 'duplicate' ||
          (op.text === 'delete' &&
            (item.entry.libraryEntryId ||
              item.entry.primitive ||
              item.entry.assetId))),
      '缺少结构编辑目标',
    )
    if (op.text === 'delete' || op.text === 'name') {
      checkStructuralReferences(index, item, op.text === 'delete')
      ensure(!index.consumers.get(item)?.length, '对象仍被修改器引用')
    }
    ensure(item.operations.includes(op.text), '暂不支持此结构变化')
    const {entry, props, key, mesh, material} = item
    const all = [...index.items.values()]
    if (op.text === 'joinMeshes' || op.text === 'separateMesh') {
      const join = op.text === 'joinMeshes'
      const mode = join
        ? 'join'
        : (op.args[0] as 'selected' | 'loose' | 'sources')
      const rawSelection =
        mode === 'selected' ? JSON.parse(String(op.args[2])) : undefined
      const legacy =
        rawSelection &&
        typeof rawSelection === 'object' &&
        'mode' in rawSelection
          ? (rawSelection as {mode: string; ids: number[]})
          : undefined
      const elements: ElementSet | undefined = legacy
        ? undefined
        : rawSelection && typeof rawSelection === 'object'
          ? {
              ...(rawSelection.vertices?.length
                ? {vertices: rawSelection.vertices}
                : {}),
              ...(rawSelection.edges?.length
                ? {edges: rawSelection.edges}
                : {}),
              ...(rawSelection.faces?.length
                ? {faces: rawSelection.faces}
                : {}),
            }
          : undefined
      const selection = legacy
      const ids: string[] = join
        ? [uid, ...JSON.parse(String(op.args[0]))]
        : [uid]
      const snapshots = ids.map((id) => {
        const owner = index.items.get(id)
        ensure(
          owner?.solid &&
            owner.operations.includes(op.text) &&
            owner.operations.includes('delete') &&
            !all.some(
              (other) =>
                other !== owner &&
                (other.mesh === owner.mesh ||
                  other.material === owner.material),
            ) &&
            owner.entry.textureId === entry.textureId,
          '网格必须独立且无动画、层级或外部引用，贴图必须相同',
        )
        checkStructuralReferences(index, owner, true)
        const {solid, props} = owner
        const packet = evaluatePart(solid)
        const world = placementWorld(index, owner).world
        if (packet.offset)
          world.multiply(
            new Matrix4().makeTranslation(
              packet.offset.x,
              packet.offset.y,
              packet.offset.z,
            ),
          )
        const [x, y, z] = owner.position
        const value = {
          ...props,
          position: {x, y, z},
          rotation: {
            x: 0,
            y: 0,
            z: 0,
            ...(fields(props.rotation) ? props.rotation : {}),
          },
          scale: {
            x: 1,
            y: 1,
            z: 1,
            ...(fields(props.scale) ? props.scale : {}),
          },
        }
        reads.push(
          ...owned(id, owner.mesh, owner.material),
          ...materialTextureReads(owner),
        )
        return {
          solid,
          packet,
          world,
          value,
          sourceId: owner.entry.procedural!.sourceId ?? id,
          key: owner.key,
          material: meshMaterial(props),
          roles:
            elements?.faces ??
            (selection?.mode === 'face' ? selection.ids : []),
          pick: selection,
          selection: elements,
          ids: elements
            ? [
                ...new Set([
                  ...(elements.vertices ?? []),
                  ...(elements.edges ?? []),
                  ...(elements.faces ?? []),
                ]),
              ]
            : selection?.ids ?? [],
          owner,
        }
      })
      const bakeTint = snapshots.some(
        (s) =>
          JSON.stringify(s.owner.props.materialOverrides) !==
          JSON.stringify(props.materialOverrides),
      )
      const body = snapshots[0].material
      ensure(
        !bakeTint ||
          (body && snapshots.every((s) => s.material?.common === body.common)),
        '材质通道不兼容',
      )
      const result = partitionMeshes(snapshots, mode, bakeTint, (reason) => {
        throw new Error(reason)
      })
      ensure(result, '无法合并或拆分网格')
      const {solids, restored} = result
      for (const {owner} of snapshots.slice(1)) {
        entries.splice(entries.indexOf(owner.entry), 1)
        removeDisplayName(index, objects, owner.key, owner.uid, writes)
        delete objects[owner.key]
        removed.push(...owned(owner.uid, owner.mesh, owner.material))
      }
      writes.push(...owned(uid, mesh, material))
      const base = snapshots[0].value
      for (const [i, solid] of solids.entries()) {
        evaluatePart(solid)
        const part = restored?.[i]
        const transform = part ?? base
        const color = bakeTint ? '#ffffff' : part?.color
        const row: Record<string, unknown> = {
          ...props,
          modelingDocument: encode(solid.shape),
          modelingParams: solid.size,
          position: transform.position,
          scale: transform.scale,
          rotation: transform.rotation,
        }
        if (color) {
          ensure(body && fields(props.materialOverrides), '无法还原材质')
          const overrides = props.materialOverrides
          const channel = overrides[body.slot]
          ensure(fields(channel), '无效材质')
          row.materialOverrides = {
            ...overrides,
            [body.slot]: {...channel, color},
          }
        }
        if (!i) {
          objects[key] = row
          const sourceId =
            part?.sourceId ?? solid.shape.sources?.parts[0].sourceId
          if (sourceId) entry.procedural!.sourceId = sourceId
          continue
        }
        const newUid = String(op.args[1]) + ':' + i
        const id = fresh(newUid)
        const prefix = (part?.key ?? key).slice(0, 50)
        let copy = prefix
        for (
          let n = 1;
          keys.has(copy) || copy in objects || copy in tracks;
          n++
        )
          copy = prefix + ' ' + n
        name(copy)
        entries.push({
          ...entry,
          uid: undefined,
          key: copy,
          position: transform.position,
          procedural: {
            schema: 1,
            uid: newUid,
            ...(part && {sourceId: part.sourceId}),
          },
        })
        objects[copy] = row
        created.push(...owned(newUid, id, id))
      }
    } else if (op.text === 'duplicate') {
      const [newUid, newKey] = op.args.map(String)
      fresh(newUid)
      return duplicateSnapshot(index, item, newUid, name(newKey), context)
    } else if (op.text === 'makeIndependent') {
      const id = 'embedded:' + uid
      ensure(!all.some((other) => other.mesh === id), '网格标识冲突')
      delete entry.procedural!.resourceId
      reads.push('mesh:' + mesh, 'modifiers:' + mesh)
      created.push('mesh:' + id, 'modifiers:' + id)
      if (!all.some((other) => other !== item && other.mesh === mesh))
        removed.push('mesh:' + mesh, 'modifiers:' + mesh)
    } else {
      ensure(
        entries.every(
          (other) => !other.procedural || other.procedural.uid || other.uid,
        ),
        '旧对象缺少可验证的标识',
      )
      if (op.text === 'name') {
        const next = name(op.args[0])
        retargetTree(index, objects, key, next, writes)
        entry.key = next
        objects[next] = props
      } else {
        if (!item.solid) {
          const asset = entry.libraryEntryId ?? entry.assetId
          if (asset) reads.push('asset:' + asset)
          reads.push('binding:' + uid)
          reads.push(...materialTextureReads(item))
          if (
            props.pose ||
            props.defaultPose ||
            props.poseAdjustments ||
            props.animationContacts ||
            props.gestureL ||
            props.gestureR ||
            key in tracks
          ) {
            removed.push('pose:' + uid)
            const shared = all.some(
              (other) => other !== item && other.skeleton === item.skeleton,
            )
            if (!shared) removed.push('skeleton:' + item.skeleton)
          }
        }
        removeDisplayName(index, objects, key, uid, writes)
        entries.splice(entries.indexOf(entry), 1)
        removed.push('object:' + uid, 'transform:' + uid)
        if (!all.some((other) => other !== item && other.mesh === mesh))
          removed.push('mesh:' + mesh, 'modifiers:' + mesh)
        if (!all.some((other) => other !== item && other.material === material))
          removed.push('material:' + material)
      }
      delete objects[key]
    }
  }
  objects.Placements = {...objects.Placements, list: JSON.stringify(entries)}
  let state = update(index, objects)
  if (reimport) {
    const migrated = rebaseBoneMappings(index.project, state, ...reimport)
    if (migrated !== state) writes.push('asset:' + reimport[1])
    state = migrated
  }
  if (op.text === 'delete' && item && item.key in tracks) {
    const scene = state.sheetsById.Scene
    ensure(scene.sequence && !item.solid, '无效模型动画轨道')
    const tracksByObject = {...tracks}
    delete tracksByObject[item.key]
    scene.sequence = {...scene.sequence, tracksByObject}
    removed.push('sequence:' + item.key)
  }
  if (['name', 'delete', 'joinMeshes', 'separateMesh'].includes(op.text)) {
    const {drivers} = readScene(state)
    ensure(
      [...drivers.invalid].every((key) => index.drivers.invalid.has(key)),
      '结构变化会留下悬空场景引用',
    )
  }
  return {
    state,
    reads,
    writes: [...writes, ...created, ...removed],
    exclusive: true,
    created,
    removed,
  }
}
