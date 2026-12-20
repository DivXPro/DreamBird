import {isEditorOnly} from '../editorOnly'
import {geometryId} from '../modeling/geometryId'
import {
  Bone,
  InstancedMesh,
  Matrix4,
  Mesh,
  Object3D,
  Skeleton,
  SkinnedMesh,
  Vector3,
} from 'three'
import type {BufferGeometry, Texture} from 'three'
import {createGeometryCache, signature, treeFor} from './cache'
import {validMatrix} from './geometry'
import {boneView, materialView} from './readonly'
import type {Budget} from './types'
import {
  check,
  SpatialError,
  budget,
  scopedBudget,
  chargeCandidates,
} from './types'
import type {SpatialNode, SpatialObject, SpatialSnapshot} from './types'

const dependencyVersionLengthLimit = 1024

function encodeDependencyVersion(value: string): Uint8Array {
  if (typeof TextEncoder === 'function') return new TextEncoder().encode(value)
  const bytes: number[] = []
  for (let index = 0; index < value.length; index++) {
    let code = value.charCodeAt(index)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00)
        index++
      } else code = 0xfffd
    } else if (code >= 0xdc00 && code <= 0xdfff) code = 0xfffd
    if (code < 0x80) bytes.push(code)
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    else if (code < 0x10000)
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      )
    else
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      )
  }
  return Uint8Array.from(bytes)
}

function dependencyVersion(value: string): string {
  if (value.length <= dependencyVersionLengthLimit) return value
  return `sha256:${geometryId(encodeDependencyVersion(value))}`
}

export type SnapshotOptions = Budget & {
  authority?: {
    sceneId: string
    resource: (mesh: Mesh) => {
      id: string
      geometryRevision: string
      materialRevision: string
    }
  }
  sceneVersion?: string
  time?: number
  cache?: ReturnType<typeof createGeometryCache>
  previous?: SpatialSnapshot
  id?: (node: Object3D) => string
  include?: (node: Object3D) => boolean
  onInvalid?: 'throw' | 'collect'
  signal?: AbortSignal
}
function freezeMatrix(matrix: Matrix4) {
  Object.freeze(matrix.elements)
  return Object.freeze(matrix)
}
function textureVersion(texture?: Texture | null) {
  if (!texture) return ''
  return [
    texture.uuid,
    texture.version,
    texture.channel,
    texture.wrapS,
    texture.wrapT,
    texture.flipY,
    texture.matrixAutoUpdate
      ? [
          texture.offset.toArray(),
          texture.repeat.toArray(),
          texture.center.toArray(),
          texture.rotation,
        ]
      : texture.matrix.elements,
  ].join(',')
}
function localOf(node: Object3D) {
  return node.matrixAutoUpdate
    ? new Matrix4().compose(node.position, node.quaternion, node.scale)
    : node.matrix.clone()
}
export function worldOf(node: Object3D) {
  const chain = new Set<Object3D>()
  let result = new Matrix4()
  for (let n: Object3D | null = node; n; n = n.parent) {
    check(!chain.has(n), 'INVALID_INPUT', '循环父级')
    chain.add(n)
    if (!n.matrixWorldAutoUpdate) {
      result.premultiply(n.matrixWorld)
      break
    }
    result.premultiply(localOf(n))
  }
  return result
}
function evaluate(mesh: Mesh, world: Matrix4, tick: (n: number) => void) {
  const bones = new Map<string, Vector3>()
  const pose = mesh.morphTargetInfluences?.join(',') ?? ''
  if (!(mesh instanceof SkinnedMesh))
    return {bones, pose, model: pose ? mesh : undefined}
  check(
    mesh.skeleton &&
      mesh.geometry.attributes.skinIndex &&
      mesh.geometry.attributes.skinWeight,
    'INVALID_GEOMETRY',
    '缺少骨骼或权重',
  )
  const {skinIndex, skinWeight, position} = mesh.geometry.attributes
  const count = mesh.skeleton.bones.length
  check(
    count > 0 &&
      mesh.skeleton.boneInverses.length === count &&
      position &&
      [skinIndex, skinWeight].every(
        (a) => a.count === position.count && a.itemSize === 4,
      ),
    'INVALID_GEOMETRY',
    '蒙皮属性或骨骼数量无效',
  )
  for (let i = 0; i < position.count; i++) {
    if ((i & 8191) === 0) tick(0)
    let total = 0
    for (let j = 0; j < 4; j++) {
      const weight = skinWeight.getComponent(i, j),
        bone = skinIndex.getComponent(i, j)
      check(
        Number.isFinite(weight) &&
          weight >= 0 &&
          (!weight || (Number.isInteger(bone) && bone >= 0 && bone < count)),
        'INVALID_GEOMETRY',
        '骨骼索引或权重无效',
      )
      total += weight
    }
    check(total > 0, 'INVALID_GEOMETRY', '顶点缺少有效骨骼权重')
  }
  const evaluated = new SkinnedMesh(mesh.geometry, mesh.material)
  evaluated.bindMatrix.copy(mesh.bindMatrix)
  evaluated.bindMatrixInverse
    .copy(mesh.bindMode === 'attached' ? world : mesh.bindMatrix)
    .invert()
  evaluated.morphTargetInfluences = mesh.morphTargetInfluences?.slice()
  const matrices: string[] = []
  const list = mesh.skeleton.bones.map((bone, i) => {
    check(
      bone && mesh.skeleton.boneInverses[i],
      'INVALID_GEOMETRY',
      '骨骼引用失效',
    )
    const b = new Bone()
    b.matrixWorld.copy(worldOf(bone))
    bones.set(bone.name, new Vector3().setFromMatrixPosition(b.matrixWorld))
    matrices.push(
      b.matrixWorld.elements.join(','),
      mesh.skeleton.boneInverses[i].elements.join(','),
    )
    return b
  })
  evaluated.skeleton = new Skeleton(list, mesh.skeleton.boneInverses)
  return {
    bones,
    pose: [
      pose,
      mesh.bindMatrix.elements,
      evaluated.bindMatrixInverse.elements,
      ...matrices,
    ].join('/'),
    model: evaluated,
  }
}
export function createSpatialSnapshot(
  input: Object3D | BufferGeometry | readonly Object3D[],
  options: SnapshotOptions = {},
): SpatialSnapshot {
  const {
    sceneVersion = '0',
    time = 0,
    cache = createGeometryCache(),
    id = (n) => n.userData.spatialId ?? n.uuid,
    onInvalid = 'throw',
  } = options
  check(
    Number.isFinite(time) && typeof sceneVersion === 'string',
    'INVALID_INPUT',
    '采样时间或修订号无效',
  )
  const authority = options.authority
  if (authority)
    check(
      typeof authority.sceneId === 'string' &&
        authority.sceneId.length > 0 &&
        options.id &&
        options.sceneVersion &&
        typeof authority.resource === 'function',
      'INVALID_INPUT',
      '跨进程校验需要稳定对象键、场景键和修订号',
    )
  const prior =
    options.previous && new Map(options.previous.objects.map((o) => [o.id, o]))
  const previousInstances = options.previous?.objects.some(
    (o) => o.instanceId !== undefined,
  )
    ? new Map(options.previous.nodes.map((n) => [n.id, n.world]))
    : undefined
  const scope = scopedBudget(options),
    tick = budget(scope)
  const nodes: SpatialNode[] = []
  const objects: SpatialObject[] = [],
    issues: SpatialError[] = []
  const ids = new Set<string>()
  function register(key: string) {
    check(
      typeof key === 'string' && key.length && !ids.has(key),
      'INVALID_INPUT',
      '对象标识重复或无效 ' + key,
    )
    check(ids.size < 100000, 'BUDGET_EXCEEDED', '对象数量超限')
    chargeCandidates(scope, 1)
    ids.add(key)
  }
  function visit(
    node: Object3D,
    ancestors: string[],
    parentVisible: boolean,
    parentWorld?: Matrix4,
  ) {
    check(!options.signal?.aborted, 'ABORTED', '快照已取消')
    check(ancestors.length < 512, 'BUDGET_EXCEEDED', '层级过深')
    if (
      isEditorOnly(node) ||
      node.userData.editorHelper ||
      node.type.endsWith('Helper') ||
      options.include?.(node) === false
    )
      return
    const key = id(node)
    register(key)
    const visible = parentVisible && node.visible
    const local = localOf(node)
    const world =
      parentWorld && node.matrixWorldAutoUpdate
        ? parentWorld.clone().multiply(local)
        : worldOf(node)
    try {
      validMatrix(local)
      validMatrix(world)
      freezeMatrix(local)
      freezeMatrix(world)
    } catch (error) {
      if (onInvalid === 'throw' || !(error instanceof SpatialError)) throw error
      issues.push(new SpatialError(error.code, error.message, key))
      return
    }
    nodes.push(
      Object.freeze({
        id: key,
        matrixWorldAutoUpdate: node.matrixWorldAutoUpdate,
        parentId: ancestors[ancestors.length - 1],
        type: node.type,
        visible,
        local,
        world,
      }),
    )
    if (node instanceof Mesh) {
      try {
        const {bones: positions, model, pose} = evaluate(node, world, tick)
        const bones = boneView(positions)
        const source: BufferGeometry = node.geometry
        const revision = authority?.resource(node)
        if (authority)
          check(
            revision &&
              [
                revision.id,
                revision.geometryRevision,
                revision.materialRevision,
              ].every((x) => typeof x === 'string' && x.length > 0),
            'INVALID_INPUT',
            '资源修订无效',
          )
        const geometryId =
          revision?.id ?? source.userData.resourceId ?? source.uuid
        check(
          typeof geometryId === 'string' && geometryId.length,
          'INVALID_INPUT',
          '资源标识无效',
        )
        const cacheVersion = [
          revision?.geometryRevision,
          source.userData.version,
          signature(source),
          pose,
        ].join(':')
        const baseVersion = revision
          ? JSON.stringify([revision.geometryRevision, pose])
          : cacheVersion
        const instances = node instanceof InstancedMesh
        const morph =
          instances && node.morphTexture
            ? new Mesh(source, node.material)
            : undefined
        const poses = new Map<string, BufferGeometry>()
        const base = morph
          ? undefined
          : cache.read(source, cacheVersion, model, scope)
        if (base?.userData.degenerate)
          issues.push(
            new SpatialError(
              'DEGENERATE_GEOMETRY',
              String(base.userData.degenerate),
              key,
            ),
          )
        const materialVersion = revision
          ? revision.materialRevision
          : (Array.isArray(node.material) ? node.material : [node.material])
              .map((m) =>
                [
                  'isBufferGeometry' in input ? input.uuid : m.uuid,
                  m.version,
                  m.opacity,
                  m.alphaTest,
                  m.transparent,
                  m.alphaHash,
                  m.visible,
                  m.side,
                  m.colorWrite,
                  'map' in m && textureVersion(m.map),
                  'alphaMap' in m && textureVersion(m.alphaMap),
                ].join(','),
              )
              .join('/')
        const materials = Object.freeze(
          (Array.isArray(node.material) ? node.material : [node.material]).map(
            (m) => materialView(m, scope),
          ),
        )
        const parents = Object.freeze(
          instances ? [...ancestors, key] : ancestors,
        )
        const count = instances ? node.count : 1
        check(
          Number.isSafeInteger(count) && count >= 0 && count <= 100000,
          'BUDGET_EXCEEDED',
          '实例数超限',
        )
        const sameParent =
          instances && previousInstances?.get(key)?.equals(world)
        if (instances) tick(0, count * 8)
        const scratch = instances ? new Matrix4() : local
        for (let i = 0; i < count; i++) {
          const instance = scratch,
            objectId = instances ? key + '#' + i : key
          if (instances) {
            register(objectId)
            node.getMatrixAt(i, instance)
          }
          let geometryVersion = baseVersion
          let geometry = base
          if (morph && instances) {
            check(
              morph.morphTargetInfluences?.length,
              'INVALID_GEOMETRY',
              '实例缺少变形目标',
            )
            node.getMorphAt(i, morph)
            check(
              morph.morphTargetInfluences.every(Number.isFinite),
              'INVALID_GEOMETRY',
              '实例变形权重无效',
            )
            geometryVersion += ':' + morph.morphTargetInfluences.join(',')
            geometry = poses.get(geometryVersion)
            if (!geometry) {
              check(
                (poses.size + 1) * source.attributes.position.count <= 15000000,
                'BUDGET_EXCEEDED',
                '实例变形总顶点超限',
              )
              geometry = cache.read(source, geometryVersion, morph, scope)
              poses.set(geometryVersion, geometry)
            }
          }
          check(geometry, 'INVALID_GEOMETRY', '实例缺少几何')
          const evaluatedGeometry = geometry
          const prev = prior?.get(objectId)
          const sameLocal = prev?.local.equals(instance)
          const reuseWorld =
            sameParent &&
            sameLocal &&
            prev?.instanceId === i &&
            prev.parentId === key
          const matrix = reuseWorld
            ? prev.world
            : instances
              ? world.clone().multiply(instance)
              : world
          if (
            prev &&
            sameLocal &&
            prev.geometry === geometry &&
            (reuseWorld || prev.world.equals(matrix)) &&
            prev.geometryId === geometryId &&
            prev.geometryVersion === geometryVersion &&
            prev.materialVersion === materialVersion &&
            prev.visible === visible &&
            prev.type === node.type &&
            prev.instanceId === (instances ? i : undefined) &&
            parents.length === prev.ancestors.length &&
            parents.every((a, i) => a === prev.ancestors[i])
          ) {
            objects.push(prev)
            continue
          }
          if (instances && !reuseWorld) {
            validMatrix(matrix)
            freezeMatrix(matrix)
          }
          if (instances) tick(0, 256)
          const bounds = geometry.boundingBox!.clone()
          const e = matrix.elements
          if (
            e[0] === 1 &&
            e[5] === 1 &&
            e[10] === 1 &&
            e[1] === 0 &&
            e[2] === 0 &&
            e[4] === 0 &&
            e[6] === 0 &&
            e[8] === 0 &&
            e[9] === 0
          ) {
            bounds.translate(new Vector3(e[12], e[13], e[14]))
          } else bounds.applyMatrix4(matrix)
          Object.freeze(bounds.min)
          Object.freeze(bounds.max)
          Object.freeze(bounds)
          objects.push(
            Object.freeze({
              id: objectId,
              type: node.type,
              geometryId,
              geometryVersion,
              instanceId: instances ? i : undefined,
              parentId: parents[parents.length - 1],
              ancestors: Object.freeze(parents),
              local:
                prev && sameLocal
                  ? prev.local
                  : instances
                    ? freezeMatrix(instance.clone())
                    : local,
              world: matrix,
              transformVersion: matrix.elements.join(','),
              visible,
              materialVersion,
              bones,
              materials,
              geometry,
              get bvh() {
                return treeFor(evaluatedGeometry)
              },
              bounds,
            }),
          )
        }
      } catch (e) {
        if (
          !(e instanceof SpatialError) ||
          onInvalid === 'throw' ||
          ![
            'INVALID_TRANSFORM',
            'INVALID_GEOMETRY',
            'UNSUPPORTED_GEOMETRY',
          ].includes(e.code)
        )
          throw e
        issues.push(new SpatialError(e.code, e.message, key))
      }
    }
    for (const child of node.children)
      visit(child, [...ancestors, key], visible, world)
  }
  if ('isBufferGeometry' in input) {
    const mesh = new Mesh(input)
    mesh.uuid = input.uuid
    mesh.userData.spatialId = input.uuid
    visit(mesh, [], true)
  } else
    for (const root of input instanceof Object3D ? [input] : input) {
      const ancestors: string[] = []
      const chain = new Set<Object3D>()
      let visible = true
      for (let parent = root.parent; parent; parent = parent.parent) {
        check(!chain.has(parent), 'INVALID_INPUT', '循环父级')
        chain.add(parent)
        ancestors.unshift(id(parent))
        visible &&= parent.visible && !isEditorOnly(parent)
      }
      visit(root, ancestors, visible)
    }
  objects.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  tick(0)
  return Object.freeze({
    sceneId: authority?.sceneId,
    sceneVersion,
    time,
    nodes: Object.freeze(nodes),
    objects: Object.freeze(objects),
    issues: Object.freeze(issues),
  })
}
export function dependencies(snapshot: SpatialSnapshot) {
  return {
    sceneId: snapshot.sceneId,
    sceneVersion: snapshot.sceneVersion,
    time: snapshot.time,
    nodes: [...snapshot.nodes]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((n) => ({
        id: n.id,
        parentId: n.parentId,
        manual: !n.matrixWorldAutoUpdate,
        local: n.local.elements,
        world: n.world.elements,
        visible: n.visible,
      })),
    objects: snapshot.objects.map(
      ({
        id,
        geometryId,
        geometryVersion,
        transformVersion,
        materialVersion,
        ancestors,
        visible,
        parentId,
      }) => ({
        id,
        geometryId,
        geometryVersion: dependencyVersion(geometryVersion),
        transformVersion: dependencyVersion(transformVersion),
        materialVersion: dependencyVersion(materialVersion),
        ancestors,
        visible,
        parentId,
      }),
    ),
  }
}
export type SpatialDependencies = ReturnType<typeof dependencies>
export function assertFresh(
  ref: SpatialDependencies,
  current: SpatialSnapshot,
) {
  check(
    JSON.stringify(ref) === JSON.stringify(dependencies(current)),
    'STALE_SNAPSHOT',
    '对象、几何、采样时间或版本已变化',
  )
}
