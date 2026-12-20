import {BufferGeometry, MeshBasicMaterial, Texture} from 'three'
import type {Material, BufferAttribute, Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import type {Budget} from './types'
import {chargeBytes, SpatialError} from './types'

const sources = new WeakMap<BufferGeometry, BufferGeometry>()
const trees = new WeakMap<MeshBVH, MeshBVH>()
export function backing(g: BufferGeometry) {
  return sources.get(g) ?? g
}
function attribute(a: BufferAttribute) {
  const view = Object.create(Object.getPrototypeOf(a)) as BufferAttribute
  Object.assign(view, a)
  // TypedArray 无法原地冻结。标量查询直接读私有缓冲，显式访问 array 才复制。
  Object.defineProperty(view, 'array', {get: () => a.array.slice()})
  for (const name of [
    'getX',
    'getY',
    'getZ',
    'getW',
    'getComponent',
    'clone',
  ] as const) {
    Object.defineProperty(view, name, {value: a[name].bind(a)})
  }
  return Object.freeze(view)
}
export function geometryView(raw: BufferGeometry) {
  const view = new BufferGeometry()
  sources.set(view, raw)
  for (const [key, a] of Object.entries(raw.attributes))
    view.setAttribute(key, attribute(a as BufferAttribute))
  if (raw.index) view.setIndex(attribute(raw.index))
  view.boundingBox = raw.boundingBox!.clone()
  Object.freeze(view.boundingBox.min)
  Object.freeze(view.boundingBox.max)
  Object.freeze(view.boundingBox)
  view.groups = raw.groups.map((g) => Object.freeze({...g}))
  view.drawRange = Object.freeze({...raw.drawRange})
  if (raw.userData.degenerate)
    view.userData.degenerate = raw.userData.degenerate
  if (raw.userData.triangleToFace)
    Object.defineProperty(view.userData, 'triangleToFace', {
      get: () => raw.userData.triangleToFace.slice(),
    })
  Object.defineProperty(view, 'clone', {
    value: () => {
      const copy = raw.clone()
      copy.userData = {...raw.userData}
      if (raw.userData.triangleToFace)
        copy.userData.triangleToFace = raw.userData.triangleToFace.slice()
      return copy
    },
  })
  Object.freeze(view.groups)
  Object.freeze(view.attributes)
  Object.freeze(view.userData)
  return Object.freeze(view)
}
export function treeView(raw: MeshBVH, geometry: BufferGeometry) {
  const view = Object.create(MeshBVH.prototype) as MeshBVH
  trees.set(view, raw)
  const safe = [
    'raycast',
    'raycastFirst',
    'shapecast',
    'getBoundingBox',
    'closestPointToPoint',
    'intersectsBox',
    'intersectsSphere',
    'resolveTriangleIndex',
  ]
  for (const name of safe) {
    const method = Reflect.get(raw, name)
    if (typeof method === 'function')
      Object.defineProperty(view, name, {value: method.bind(raw)})
  }
  Object.defineProperties(view, {
    geometry: {value: geometry},
    indirect: {value: true},
    _roots: {get: () => MeshBVH.serialize(raw).roots},
    _indirectBuffer: {get: () => Reflect.get(raw, '_indirectBuffer').slice()},
    refit: {
      value: () => {
        throw new SpatialError('INVALID_INPUT', '快照索引只读')
      },
    },
    bvhcast: {
      value: (
        other: MeshBVH,
        ...args: Parameters<MeshBVH['bvhcast']> extends [MeshBVH, ...infer R]
          ? R
          : never
      ) => raw.bvhcast(trees.get(other) ?? other, ...args),
    },
  })
  return Object.freeze(view)
}
export function boneView(
  source: Map<string, Vector3>,
): ReadonlyMap<string, Vector3> {
  for (const point of source.values()) Object.freeze(point)
  const view: ReadonlyMap<string, Vector3> = {
    get size() {
      return source.size
    },
    has: (key) => source.has(key),
    get: (key) => source.get(key),
    entries: () => source.entries(),
    keys: () => source.keys(),
    values: () => source.values(),
    [Symbol.iterator]: () => source[Symbol.iterator](),
    forEach(callback, self) {
      source.forEach((v, k) => callback.call(self, v, k, view))
    },
  }
  return Object.freeze(view)
}

// Texture.copy 会递增共享 source 的版本，先隔离纹理源。
function detachedTexture(texture: Texture, scope?: Budget) {
  const proxy = Object.create(texture) as Texture
  proxy.source = new Texture().source
  const image = texture.image as {data?: Uint8Array} | null
  if (image?.data && ArrayBuffer.isView(image.data)) {
    if (scope) chargeBytes(scope, image.data.byteLength)
    proxy.source.data = {...image, data: image.data.slice()}
  } else proxy.source.data = image
  proxy.userData = {}
  return proxy.clone()
}
const privateMasks = new WeakSet<Texture>()
export function releaseMask(texture?: Texture | null) {
  if (texture && privateMasks.has(texture)) texture.dispose()
}
const maskCosts = new WeakMap<Material, number>()
export function maskBytes(material: Material) {
  return maskCosts.get(material) ?? 0
}
export function materialView(
  source: Material & {map?: Texture | null; alphaMap?: Texture | null},
  scope: Budget,
) {
  const view = new MeshBasicMaterial()
  view.name = source.name
  view.side = source.side
  view.visible = source.visible
  view.colorWrite = source.colorWrite
  view.transparent = source.transparent
  view.alphaTest = source.alphaTest
  view.alphaHash = source.alphaHash
  view.opacity = source.opacity
  for (const key of ['map', 'alphaMap'] as const) {
    const texture = source[key]
    if (!texture || !source.alphaTest) continue
    const isolated = detachedTexture(texture, scope)
    const image = isolated.image as {
      data?: Uint8Array
      width?: number
      height?: number
    } | null
    const pixels = (image?.width ?? 0) * (image?.height ?? 0)
    maskCosts.set(
      view,
      maskBytes(view) + Math.max(image?.data?.byteLength ?? 0, 4 * pixels),
    )
    Object.defineProperty(view, key, {
      get: () => {
        const copy = detachedTexture(isolated)
        privateMasks.add(copy)
        return copy
      },
    })
  }
  Object.freeze(view.color)
  return Object.freeze(view)
}
