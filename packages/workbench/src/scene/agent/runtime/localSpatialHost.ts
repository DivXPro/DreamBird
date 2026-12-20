import {val} from '@dreamerbird/core'
import {Euler, Matrix4, Mesh, Quaternion, Vector3} from 'three'
import type {Object3D, WebGLRenderer} from 'three'
import type {Texture} from 'three'
import type {ISheetObject} from '@dreamerbird/core'
import {getExportRenderContext} from '../../videoExport/exportRenderContext'
import {getShotCameraObjects} from '../../cameraRegistry'
import {getGizmoTargetEntry, getGizmoTargets} from '../../PlacementManager'
import type {SpatialCamera} from '../../spatial/camera'
import {assertSpatialProposalFresh} from '../../spatial/commandEngine'
import type {
  SpatialApplyHostResult,
  SpatialCommandHost,
} from '../../spatial/commandEngine'
import type {SpatialCaptureEnvelope} from '../../spatial/dto'
import {createGeometryCache, signature} from '../../spatial/cache'
import {createSpatialSnapshot} from '../../spatial/snapshot'
import type {Budget, SpatialSnapshot} from '../../spatial/types'
import {SpatialError, check} from '../../spatial/types'
import type {AgentRuntime} from '../runtime'
import {resolveSceneObjectId} from './objectRuntime'
import {
  assertStaticPropsWritable,
  isPropSequenced,
  setStaticPropsBatch,
  type StaticPropsPatch,
} from '../propAccess'

type KnownTarget = {
  id: string
  sheetObject: ISheetObject<any>
  node: Object3D
  transformable: boolean
}

const incarnations = new WeakMap<AgentRuntime, string>()

function incarnationFor(runtime: AgentRuntime): string {
  let value = incarnations.get(runtime)
  if (!value) {
    value =
      typeof crypto?.randomUUID === 'function'
        ? crypto.randomUUID()
        : `local-${Date.now()}-${Math.random().toString(36).slice(2)}`
    incarnations.set(runtime, value)
  }
  return value
}

function liveTime(runtime: AgentRuntime): number {
  const time = val(runtime.sheet.sequence.pointer.position)
  check(
    typeof time === 'number' && Number.isFinite(time),
    'INVALID_STATE',
    '场景采样时间无效',
  )
  return time
}

function sceneId(runtime: AgentRuntime): string {
  const address = runtime.sheet.address as {
    projectId?: unknown
    sheetId?: unknown
  }
  return JSON.stringify([
    address.projectId ?? 'project',
    address.sheetId ?? 'sheet',
  ])
}

function components(value: unknown): {x: number; y: number; z: number} {
  const source = value as Partial<{x: number; y: number; z: number}> | undefined
  return {x: source?.x ?? 0, y: source?.y ?? 0, z: source?.z ?? 0}
}

function isDynamic(sheetObject: ISheetObject<any>): boolean {
  const props = (sheetObject.value ?? {}) as Record<string, unknown>
  if (
    [
      'animation',
      'animationTracks',
      'animationRootMotion',
      'animationContacts',
      'pose',
      'poseOverride',
      'characterPathClips',
      'characterPathId',
      'characterPathProgress',
      'characterPathOffset',
      'aimTarget',
      'pathKey',
      'pathProgress',
      'pathInfluence',
      'pathOffset',
      'pathOrient',
      'pathTilt',
      'parent',
    ].some((key) => Boolean(props[key]))
  )
    return true
  return (['position', 'rotation', 'scale'] as const).some((key) =>
    isPropSequenced(sheetObject, key),
  )
}

function positiveScale(sheetObject: ISheetObject<any>): boolean {
  const props = (sheetObject.value ?? {}) as Record<string, unknown>
  if (props.scale === undefined) return true
  const scale = components(props.scale)
  return (
    Number.isFinite(scale.x) &&
    Number.isFinite(scale.y) &&
    Number.isFinite(scale.z) &&
    Math.min(scale.x, scale.y, scale.z) > 0
  )
}

function knownTargets(runtime: AgentRuntime): KnownTarget[] {
  const found = new Map<string, KnownTarget>()
  for (const [sheetObject, node] of getGizmoTargets()) {
    if (!sheetObject || !node || node.userData?.editorHelper) continue
    const id = resolveSceneObjectId(sheetObject)
    if (!id || found.has(id)) continue
    const entry = getGizmoTargetEntry(sheetObject)
    if (entry && entry.node !== node) continue
    const props = sheetObject.value
    if (!props || typeof props !== 'object') continue
    found.set(id, {
      id,
      sheetObject,
      node,
      transformable: entry?.transformable ?? true,
    })
  }
  return [...found.values()].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  )
}

function readAxis(
  value: unknown,
  field: string,
  objectId: string,
): [number, number, number] {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new SpatialError(
      'INVALID_TRANSFORM',
      `${field} 必须包含有限的 x、y、z`,
      objectId,
    )
  const axis = value as Record<string, unknown>
  if (
    typeof axis.x !== 'number' ||
    !Number.isFinite(axis.x) ||
    typeof axis.y !== 'number' ||
    !Number.isFinite(axis.y) ||
    typeof axis.z !== 'number' ||
    !Number.isFinite(axis.z)
  )
    throw new SpatialError(
      'INVALID_TRANSFORM',
      `${field} 必须包含有限的 x、y、z`,
      objectId,
    )
  return [axis.x, axis.y, axis.z]
}

function refreshStaticTargets(targets: readonly KnownTarget[]): void {
  const refreshed: Object3D[] = []
  for (const target of targets) {
    if (
      !target.transformable ||
      isDynamic(target.sheetObject) ||
      !target.node.matrixAutoUpdate ||
      !target.node.matrixWorldAutoUpdate
    )
      continue
    const props = target.sheetObject.value as
      | Record<string, unknown>
      | undefined
    if (!props || typeof props !== 'object') continue
    let touched = false
    if (props.position !== undefined) {
      const [x, y, z] = readAxis(
        props.position,
        `position(${target.id})`,
        target.id,
      )
      target.node.position.set(x, y, z)
      touched = true
    }
    if (props.rotation !== undefined) {
      const [x, y, z] = readAxis(
        props.rotation,
        `rotation(${target.id})`,
        target.id,
      )
      target.node.rotation.set(x, y, z, target.node.rotation.order)
      touched = true
    }
    if (props.scale !== undefined) {
      const [x, y, z] = readAxis(props.scale, `scale(${target.id})`, target.id)
      target.node.scale.set(x, y, z)
      touched = true
    }
    if (touched) refreshed.push(target.node)
  }
  for (const node of refreshed) node.updateWorldMatrix(true, true)
}

type CaptureState = {
  snapshot: SpatialSnapshot
  ids: Map<Object3D, string>
  targets: KnownTarget[]
  resources: Map<
    Mesh,
    {id: string; geometryRevision: string; materialRevision: string}
  >
}

type LocalCaptureCache = {
  cache: ReturnType<typeof createGeometryCache>
  previous?: SpatialSnapshot
  disposed: boolean
}

function textureRevision(texture: Texture | null | undefined): unknown {
  if (!texture) return null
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
  ]
}

function buildCapture(
  runtime: AgentRuntime,
  options: {
    time?: number
    budget: Budget
  },
  state: LocalCaptureCache,
): CaptureState {
  const targets = knownTargets(runtime)
  refreshStaticTargets(targets)
  const byNode = new Map<Object3D, KnownTarget>()
  for (const target of targets) byNode.set(target.node, target)
  const included = new Set<Object3D>()
  const seenSubtree = new Set<Object3D>()
  for (const target of targets) {
    for (let node: Object3D | null = target.node; node; node = node.parent)
      included.add(node)
    const stack = [target.node]
    while (stack.length) {
      const node = stack.pop()!
      if (seenSubtree.has(node)) continue
      seenSubtree.add(node)
      included.add(node)
      for (const child of node.children) stack.push(child)
    }
  }
  const topRoots: Object3D[] = []
  for (const target of targets)
    for (let node: Object3D | null = target.node; node; node = node.parent) {
      if (!node.parent) {
        if (!topRoots.includes(node)) topRoots.push(node)
        break
      }
    }
  topRoots.sort((a, b) => (a.uuid < b.uuid ? -1 : a.uuid > b.uuid ? 1 : 0))
  const ids = new Map<Object3D, string>()
  const resources = new Map<
    Mesh,
    {id: string; geometryRevision: string; materialRevision: string}
  >()
  function visit(
    node: Object3D,
    path: number[],
    baseId: string | undefined,
    relative: number[],
  ) {
    if (!included.has(node)) return
    const known = byNode.get(node)
    const id =
      known?.id ??
      (baseId ? `${baseId}/@${relative.join('.')}` : `__node/${path.join('.')}`)
    ids.set(node, id)
    const nextBase = known?.id ?? baseId
    const nextRelative = known ? [] : relative
    if (node instanceof Mesh) {
      const owner = nextBase ?? `node:${node.uuid}`
      const pathKey = nextRelative.join('.')
      const materials = Array.isArray(node.material)
        ? node.material
        : [node.material]
      resources.set(node, {
        id: JSON.stringify([owner, pathKey]),
        geometryRevision: JSON.stringify([
          node.geometry.uuid,
          signature(node.geometry),
          node.geometry.userData.version,
        ]),
        materialRevision: JSON.stringify(
          materials.map((material) => {
            const textured = material as typeof material & {
              map?: Texture | null
              alphaMap?: Texture | null
            }
            return [
              material.uuid,
              material.version,
              material.opacity,
              material.alphaTest,
              material.transparent,
              material.alphaHash,
              material.visible,
              material.side,
              material.colorWrite,
              textureRevision(textured.map),
              textureRevision(textured.alphaMap),
            ]
          }),
        ),
      })
    }
    node.children.forEach((child, index) =>
      visit(child, [...path, index], nextBase, [...nextRelative, index]),
    )
  }
  topRoots.forEach((root, index) => visit(root, [index], undefined, []))
  const snapshot = createSpatialSnapshot(topRoots, {
    ...options.budget,
    time: options.time ?? 0,
    sceneVersion: String(runtime.revision),
    cache: state.cache,
    previous: state.previous,
    id: (node) => {
      const id = ids.get(node)
      check(id, 'INVALID_INPUT', '场景节点缺少稳定标识')
      return id
    },
    include: (node) => included.has(node),
    authority: {
      sceneId: JSON.stringify([sceneId(runtime), incarnationFor(runtime)]),
      resource: (mesh) => {
        const resource = resources.get(mesh)
        check(resource, 'INVALID_INPUT', '网格缺少资源版本')
        return resource
      },
    },
  })
  state.previous = snapshot
  return {snapshot, ids, targets, resources}
}

function envelope(
  runtime: AgentRuntime,
  capture: CaptureState,
  revision: number,
  time: number,
): SpatialCaptureEnvelope {
  const nodes = new Map(capture.snapshot.nodes.map((node) => [node.id, node]))
  const items = capture.targets.flatMap((target) => {
    const node = nodes.get(target.id)
    if (!node) return []
    const dynamic = isDynamic(target.sheetObject)
    return [
      Object.freeze({
        uid: target.id,
        parent: node.parentId,
        dynamic,
        positive: positiveScale(target.sheetObject),
        operations: Object.freeze(
          dynamic || !target.transformable
            ? []
            : ['position', 'rotate', 'scale'],
        ),
      }),
    ]
  })
  return Object.freeze({
    snapshot: capture.snapshot,
    cursor: Object.freeze({
      scene: sceneId(runtime),
      incarnation: incarnationFor(runtime),
      revision,
    }),
    items: Object.freeze(items),
  })
}

function captureLocal(
  runtime: AgentRuntime,
  request: {
    expectedRevision?: number
    time?: number
    budget: Budget
  },
  state: LocalCaptureCache,
): SpatialCaptureEnvelope {
  check(!state.disposed, 'DISPOSED', '本地空间宿主已释放')
  runtime.assertCurrent()
  if (
    request.expectedRevision !== undefined &&
    runtime.revision !== request.expectedRevision
  )
    throw new SpatialError(
      'STALE_SNAPSHOT',
      `场景版本已变化: expected ${request.expectedRevision}, actual ${runtime.revision}`,
    )
  const currentTime = liveTime(runtime)
  const targets = knownTargets(runtime)
  if (
    request.time !== undefined &&
    Math.abs(request.time - currentTime) > 1e-9 &&
    targets.some(({sheetObject}) => isDynamic(sheetObject))
  )
    throw new SpatialError(
      'CAPABILITY_UNAVAILABLE',
      '本地宿主只对当前已求值动画姿势提供精确快照',
    )
  const capture = buildCapture(
    runtime,
    {
      time: request.time ?? currentTime,
      budget: {
        ...request.budget,
        ...(request.time === undefined ? {time: currentTime} : {}),
      },
    },
    state,
  )
  const result = envelope(
    runtime,
    capture,
    runtime.revision,
    request.time ?? currentTime,
  )
  runtime.assertCurrent()
  return result
}

function localCamera(
  runtime: AgentRuntime,
  id: string,
  time?: number,
): SpatialCamera | undefined {
  const key = id.startsWith('camera:') ? id.slice('camera:'.length) : id
  const value = getShotCameraObjects().get(key)
  if (!value || !('isCamera' in value)) return undefined
  if (time !== undefined && Math.abs(time - liveTime(runtime)) > 1e-9)
    throw new SpatialError(
      'CAPABILITY_UNAVAILABLE',
      '本地宿主只解析当前时间已求值的摄影机',
    )
  return value as SpatialCamera
}

function renderer(): WebGLRenderer | undefined {
  return getExportRenderContext()?.renderer
}

export type LocalSpatialHost = Omit<SpatialCommandHost, 'apply'> & {
  apply: NonNullable<SpatialCommandHost['apply']>
  dispose(): void
  cacheStats(): ReturnType<ReturnType<typeof createGeometryCache>['stats']>
}

export function createLocalSpatialHost(
  runtime: AgentRuntime,
): LocalSpatialHost {
  const state: LocalCaptureCache = {
    cache: createGeometryCache(),
    disposed: false,
  }
  function assertUsable() {
    check(!state.disposed, 'DISPOSED', '本地空间宿主已释放')
    runtime.assertCurrent()
  }
  return {
    capture: (request) => captureLocal(runtime, request, state),
    camera(id, time) {
      assertUsable()
      return localCamera(runtime, id, time)
    },
    renderer() {
      assertUsable()
      return renderer()
    },
    async apply(
      rawProposal,
      request,
      context,
    ): Promise<SpatialApplyHostResult> {
      assertUsable()
      if (request.mode === 'begin')
        throw new SpatialError(
          'CAPABILITY_UNAVAILABLE',
          '本地 Agent 宿主仅支持预检或原子提交',
        )
      const proposal = rawProposal
      const fresh = captureLocal(
        runtime,
        {
          expectedRevision: request.expectedRevision,
          budget: {
            timeoutMs: 5000,
            ...(context.signal === undefined ? {} : {signal: context.signal}),
          },
        },
        state,
      )
      assertSpatialProposalFresh(proposal, fresh)
      assertUsable()
      if (context.signal?.aborted)
        throw new SpatialError('ABORTED', '空间执行已取消')
      const nodes = new Map(fresh.snapshot.nodes.map((node) => [node.id, node]))
      const targets = new Map(fresh.items.map((item) => [item.uid, item]))
      const desired = new Map(
        proposal.objects.map((object) => [
          object.objectId,
          new Matrix4().fromArray(object.world),
        ]),
      )
      const changed = new Map(
        proposal.transforms.map((transform) => [transform.uid, transform]),
      )
      const mounted = new Map(
        knownTargets(runtime).map((target) => [target.id, target.sheetObject]),
      )
      function finalWorld(uid: string): Matrix4 {
        const direct = changed.has(uid) ? desired.get(uid) : undefined
        if (direct) return direct.clone()
        const node = nodes.get(uid)
        check(node, 'OBJECT_NOT_FOUND', `快照节点不存在 ${uid}`, uid)
        return node.parentId
          ? finalWorld(node.parentId).multiply(node.local)
          : node.world.clone()
      }
      const patches: StaticPropsPatch[] = []
      for (const transform of proposal.transforms) {
        const node = nodes.get(transform.uid)
        const item = targets.get(transform.uid)
        check(node && item, 'OBJECT_NOT_FOUND', `对象不存在 ${transform.uid}`)
        check(!item.dynamic, 'UNSUPPORTED_GEOMETRY', '动态对象不可写入')
        check(item.positive, 'INVALID_TRANSFORM', '原始缩放不支持写入')
        const world = desired.get(transform.uid)!
        const parent = node.parentId
          ? finalWorld(node.parentId).invert()
          : new Matrix4()
        const local = parent.multiply(world)
        const position = new Vector3()
        const rotation = new Quaternion()
        const scale = new Vector3()
        local.decompose(position, rotation, scale)
        const roundTrip = new Matrix4().compose(position, rotation, scale)
        check(
          Math.min(scale.x, scale.y, scale.z) > 0 &&
            local.elements.every(
              (value, index) =>
                Math.abs(value - roundTrip.elements[index]) <=
                1e-8 *
                  Math.max(
                    1,
                    Math.abs(value),
                    Math.abs(roundTrip.elements[index]),
                  ),
            ),
          'INVALID_TRANSFORM',
          '空间执行不支持镜像、非正缩放或剪切',
          transform.uid,
        )
        const sheetObject = mounted.get(transform.uid)
        check(sheetObject, 'OBJECT_NOT_FOUND', `对象未挂载 ${transform.uid}`)
        const euler = new Euler().setFromQuaternion(rotation, 'XYZ')
        const props: Record<string, unknown> = {}
        if (transform.props.position)
          props.position = {x: position.x, y: position.y, z: position.z}
        if (transform.props.rotation)
          props.rotation = {x: euler.x, y: euler.y, z: euler.z}
        if (transform.props.scale)
          props.scale = {x: scale.x, y: scale.y, z: scale.z}
        assertStaticPropsWritable(sheetObject, props)
        patches.push({sheetObject, props})
      }
      if (request.mode === 'preflight') {
        assertUsable()
        return {
          status: 'previewed',
          revision: fresh.cursor.revision,
          result: {valid: true, objects: patches.length},
          capture: fresh,
        }
      }
      assertUsable()
      runtime.assertRevision(request.expectedRevision)
      setStaticPropsBatch(patches)
      assertUsable()
      const committedRevision = await runtime.nextRevision()
      assertUsable()
      const committed = captureLocal(
        runtime,
        {budget: {timeoutMs: 5000}},
        state,
      )
      assertUsable()
      check(
        committed.cursor.revision >= committedRevision,
        'INVALID_STATE',
        '空间提交后的场景版本落后于本地提交回执',
      )
      return {
        status: 'committed',
        revision: committed.cursor.revision,
        result: {scope: 'local', reversible: true, objects: patches.length},
        capture: committed,
      }
    },
    dispose() {
      if (state.disposed) return
      state.disposed = true
      state.previous = undefined
      state.cache.dispose()
    },
    cacheStats: () => state.cache.stats(),
  }
}
