import {Euler, Group, Matrix4, Mesh, Quaternion, Vector3} from 'three'
import type {Object3D} from 'three'
import {clone} from 'three/examples/jsm/utils/SkeletonUtils.js'
import {createPrimitive, PRIMITIVE_KINDS} from '../primitives'
import type {PrimitiveKind} from '../primitives'
import type {
  SpatialProposal,
  SpatialSceneDescription,
} from '../collaboration/spatialBridge'
import {modelingMesh} from './adapters/modeling'
import {assertFresh, createSpatialSnapshot, dependencies} from './snapshot'
import {budget, check, scopedBudget} from './types'
import type {Budget, SpatialSnapshot} from './types'
import {validMatrix} from './geometry'
type Item = SpatialSceneDescription['items'][number]
export type SpatialCaptureOptions = Budget & {
  time?: number
  readTime?: () => number
  spatialRevision?: string
  resolve?: (
    item: Readonly<Item>,
    time: number,
  ) => {content: Object3D; revision: string; local?: Matrix4} | undefined
}
function components(input: unknown, fallback: number) {
  const value = input as Record<string, number> | undefined
  return new Vector3(
    value?.x ?? fallback,
    value?.y ?? fallback,
    value?.z ?? fallback,
  )
}
export function captureSharedSpatialSnapshot(
  description: SpatialSceneDescription,
  options: SpatialCaptureOptions = {},
) {
  const {cursor, items} = description
  const time = options.readTime ? options.readTime() : options.time ?? 0
  check(
    Array.isArray(items) && items.length <= 100000,
    'BUDGET_EXCEEDED',
    '对象超限',
  )
  check(
    cursor?.scene &&
      cursor.incarnation &&
      Number.isSafeInteger(cursor.revision) &&
      cursor.revision >= 0 &&
      Number.isFinite(time),
    'INVALID_INPUT',
    '无效快照版本或时间',
  )
  check(
    items.length > 0 && new Set(items.map((i) => i.uid)).size === items.length,
    'INVALID_INPUT',
    '空场景或重复身份',
  )

  const scope = scopedBudget(options),
    tick = budget(scope)
  const groups = new Map<string, Group>()
  const ids = new Map<Object3D, string>()
  const resources = new Map<
    Object3D,
    {id: string; geometryRevision: string; materialRevision: string}
  >()
  const roots: Group[] = []
  let remaining = 100000 - items.length
  const packets = new Map<string, Mesh>()

  for (const item of items) {
    tick(0)
    const group = new Group()
    groups.set(item.uid, group)
    ids.set(group, item.uid)
    group.position.fromArray(item.position)
    const rotation = components(item.rotation, 0)
    group.rotation.set(rotation.x, rotation.y, rotation.z)
    group.scale.copy(components(item.scale, 1))
    group.visible = item.visible
    const supplied = options.resolve?.(item, time)
    check(
      !item.dynamic || supplied?.local,
      'UNSUPPORTED_GEOMETRY',
      '动态对象需要已求值局部矩阵',
      item.uid,
    )
    let content: Object3D
    if (supplied) {
      check(
        typeof supplied.revision === 'string' &&
          supplied.revision.trim().length > 0,
        'INVALID_INPUT',
        '缺少资产版本',
        item.uid,
      )
      if (supplied.local) {
        check(
          item.dynamic ||
            supplied.local.equals(
              new Matrix4().compose(
                group.position,
                group.quaternion,
                group.scale,
              ),
            ),
          'INVALID_TRANSFORM',
          '静态对象局部矩阵与权威状态不一致',
          item.uid,
        )
        validMatrix(supplied.local)
        group.matrixAutoUpdate = false
        group.matrix.copy(supplied.local)
      }
      const seen = new Set<Object3D>()
      function inspect(node: Object3D, depth: number) {
        tick(0)
        check(
          --remaining >= 0 && depth < 510,
          'BUDGET_EXCEEDED',
          '外部模型过大',
        )
        check(
          node?.isObject3D && !seen.has(node),
          'INVALID_GEOMETRY',
          '外部模型层级无效',
        )
        seen.add(node)
        node.children.forEach((child) => inspect(child, depth + 1))
      }
      inspect(supplied.content, 0)
      content = clone(supplied.content)
    } else if (item.packet) {
      let model = packets.get(item.resource)
      if (!model) {
        const packet = item.packet()
        tick(
          0,
          packet.positions.byteLength +
            packet.indices.byteLength +
            packet.uv.byteLength +
            packet.triangleToFace.byteLength,
        )
        model = modelingMesh(
          packet,
          item.uid,
          item.resource,
          item.geometryRevision,
        )
        if (packet.offset) {
          const {x, y, z} = packet.offset
          model.position.set(x, y, z)
        }
        packets.set(item.resource, model)
      }
      content = model.clone()
    } else {
      check(
        PRIMITIVE_KINDS.includes(item.primitive as PrimitiveKind),
        'UNSUPPORTED_GEOMETRY',
        '需要宿主提供已加载的资产',
        item.uid,
      )
      content = createPrimitive(item.primitive as PrimitiveKind)
    }
    group.add(content)
    let meshes = 0
    function visit(node: Object3D, path: string, depth: number) {
      tick(0)
      check(depth < 510, 'BUDGET_EXCEEDED', '模型层级超限')
      ids.set(node, JSON.stringify([item.uid, path]))
      if (node instanceof Mesh) {
        meshes++
        resources.set(node, {
          id: JSON.stringify([item.resource, path]),
          geometryRevision: JSON.stringify([
            item.geometryRevision,
            supplied && [
              node.geometry.attributes.position &&
                ('data' in node.geometry.attributes.position
                  ? node.geometry.attributes.position.data.version
                  : node.geometry.attributes.position.version),
              node.geometry.index?.version,
              node.geometry.drawRange,
              node.geometry.groups,
            ],
            supplied?.revision,
          ]),
          materialRevision: JSON.stringify([
            item.materialRevision,
            supplied?.revision,
          ]),
        })
      }
      node.children.forEach((child, i) =>
        visit(child, path + '/' + i, depth + 1),
      )
    }
    visit(content, '0', 0)
    check(meshes > 0, 'INVALID_GEOMETRY', '模型无网格', item.uid)
  }
  for (const item of items) {
    const group = groups.get(item.uid)!
    if (item.parent) {
      const parent = groups.get(item.parent)
      check(parent && parent !== group, 'INVALID_INPUT', '无效父级')
      parent.add(group)
    } else roots.push(group)
  }
  const snapshot = createSpatialSnapshot(roots, {
    ...scope,
    time,
    sceneVersion: String(cursor.revision),
    id: (n) => ids.get(n)!,
    authority: {
      sceneId: JSON.stringify([
        cursor.scene,
        cursor.incarnation,
        ...(options.spatialRevision === undefined
          ? []
          : [options.spatialRevision]),
      ]),
      resource: (m) => resources.get(m)!,
    },
  })
  const captured = new Set(snapshot.nodes.map((n) => n.id))
  check(
    items.every((item) => captured.has(item.uid)),
    'INVALID_GEOMETRY',
    '对象层级不完整',
  )
  const read: (() => SpatialSnapshot) | undefined =
    options.resolve || options.readTime
      ? (): SpatialSnapshot =>
          captureSharedSpatialSnapshot(description, options).snapshot
      : undefined
  return {
    read,
    spatialRevision: options.spatialRevision,
    snapshot,
    cursor: Object.freeze({...cursor}),
    items: Object.freeze(
      items.map(({uid, parent, dynamic, scale, operations}) =>
        Object.freeze({
          uid,
          parent,
          dynamic,
          positive: Math.min(...components(scale, 1).toArray()) > 0,
          operations: Object.freeze([...operations]),
        }),
      ),
    ),
  }
}
type Plan = {objectId: string; world: Matrix4}
type Suggestion = {dependencies: ReturnType<typeof dependencies>} & (
  | {status: string; plans: readonly Plan[]}
  | ({status: string} & Plan)
)
export function createSpatialProposal(
  capture: ReturnType<typeof captureSharedSpatialSnapshot>,
  suggestion: Suggestion,
): SpatialProposal & {dependencies: ReturnType<typeof dependencies>} {
  const {snapshot, cursor, items} = capture
  assertFresh(suggestion.dependencies, snapshot)
  check(
    'plans' in suggestion
      ? suggestion.status === 'COMPLETE'
      : suggestion.status === 'placed',
    'NO_SOLUTION',
    '仅可提交完整方案',
  )
  const plans = 'plans' in suggestion ? suggestion.plans : [suggestion]
  check(plans.length <= 1024, 'BUDGET_EXCEEDED', '变换数量超限')
  const worlds = new Map(plans.map((p) => [p.objectId, p.world]))
  check(
    worlds.size === plans.length && plans.length > 0,
    'INVALID_INPUT',
    '无效空间批次',
  )
  const nodes = new Map(snapshot.nodes.map((n) => [n.id, n]))
  const targets = new Map(items.map((item) => [item.uid, item]))
  function finalWorld(uid: string): Matrix4 {
    const n = nodes.get(uid)!
    return (
      worlds.get(uid) ??
      (n.parentId ? finalWorld(n.parentId).clone().multiply(n.local) : n.world)
    )
  }
  const transforms: SpatialProposal['transforms'][number][] = []
  for (const {objectId: uid, world} of plans) {
    const item = targets.get(uid)
    check(
      item && !item.dynamic,
      'UNSUPPORTED_GEOMETRY',
      '只允许静态业务对象',
      uid,
    )
    check(item.positive, 'INVALID_TRANSFORM', '原始缩放不支持写入', uid)
    validMatrix(world)
    const local = item.parent
      ? finalWorld(item.parent).clone().invert().multiply(world)
      : world
    const position = new Vector3(),
      rotation = new Quaternion(),
      scale = new Vector3()
    local.decompose(position, rotation, scale)
    const test = new Matrix4().compose(position, rotation, scale)
    check(
      Math.min(...scale.toArray()) > 0 &&
        test.elements.every(
          (v, i) =>
            Math.abs(v - local.elements[i]) <= 1e-8 * Math.max(1, Math.abs(v)),
        ),
      'INVALID_TRANSFORM',
      '不支持镜像或剪切写入',
      uid,
    )
    const before = nodes.get(uid)!.local
    const props: Record<string, Record<string, number>> = {}
    const oldPosition = new Vector3(),
      oldRotation = new Quaternion(),
      oldScale = new Vector3()
    before.decompose(oldPosition, oldRotation, oldScale)
    function patch(field: string, next: Vector3, old: Vector3) {
      for (const axis of ['x', 'y', 'z'] as const)
        if (Math.abs(next[axis] - old[axis]) > 1e-10)
          (props[field] ??= {})[axis] = next[axis]
    }
    patch('position', position, oldPosition)
    patch('scale', scale, oldScale)
    if (1 - Math.abs(rotation.dot(oldRotation)) > 1e-14) {
      const {x, y, z} = new Euler().setFromQuaternion(rotation, 'XYZ')
      props.rotation = {x, y, z}
    }
    check(
      Object.keys(props).every((k) =>
        item.operations.includes(k === 'rotation' ? 'rotate' : k),
      ),
      'UNSUPPORTED_GEOMETRY',
      '场景不允许该变换',
      uid,
    )
    if (Object.keys(props).length) transforms.push({uid, props})
  }
  check(transforms.length > 0, 'INVALID_INPUT', '方案未改变变换')
  const {read, spatialRevision} = capture
  const expected = read ? dependencies(snapshot) : undefined
  const guard = Object.freeze({
    live: !!read,
    revision: spatialRevision,
    ...(read &&
      expected && {
        verify: () => {
          assertFresh(expected, read())
          return true
        },
      }),
  })
  return {cursor, transforms, guard, dependencies: dependencies(snapshot)}
}
