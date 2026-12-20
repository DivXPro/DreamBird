import {
  AlphaFormat,
  BackSide,
  Color,
  DoubleSide,
  FrontSide,
  Frustum,
  Matrix3,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  MirroredRepeatWrapping,
  RepeatWrapping,
  NoBlending,
  Ray,
  RedFormat,
  RGFormat,
  RGBAFormat,
  Scene,
  UVMapping,
  Vector2,
  Vector3,
  Vector4,
  WebGLCoordinateSystem,
  WebGLRenderTarget,
} from 'three'
import type {
  BufferGeometry,
  Intersection,
  Material,
  WebGLRenderer,
  Texture,
} from 'three'
import {maskBytes, releaseMask} from '../readonly'
import {geometryBytes, treeFor} from '../cache'
import {
  budget,
  chargeBytes,
  chargeCandidates,
  scopedBudget,
  SpatialError,
} from '../types'
import type {Budget, SpatialIndex, SpatialObject} from '../types'
import {
  copyCamera,
  drawTriangleCount,
  projectedBounds,
  raySegment,
  requireInput,
  screenRect,
} from './projection'
import type {CameraView, ScreenRect, SpatialCamera} from './projection'

export type VisibilityOptions = Budget & {
  renderer?: WebGLRenderer
  width?: number
  height?: number
}

type BudgetTick = ReturnType<typeof budget>
type ReferenceMembers = readonly (readonly number[])[]

type MaskMaterial = Material & {map?: Texture | null; alphaMap?: Texture | null}

const participates = (source: Material): boolean =>
  source.visible &&
  source.colorWrite &&
  source.opacity > 0 &&
  (source.alphaTest > 0 || (!source.transparent && !source.alphaHash))

export function checkCancellation(signal: AbortSignal | undefined) {
  if (signal?.aborted) throw new SpatialError('ABORTED', '计算已取消')
}

function pixelMask(
  renderer: WebGLRenderer,
  camera: SpatialCamera,
  view: CameraView,
  objects: readonly SpatialObject[],
  groupIds: ReferenceMembers,
  width: number,
  height: number,
  tick: BudgetTick,
) {
  const gl = renderer.getContext()
  requireInput(
    !gl.isContextLost() &&
      width <= renderer.capabilities.maxTextureSize &&
      height <= renderer.capabilities.maxTextureSize,
    'WebGL 标识渲染目标不可用',
  )
  const scene = new Scene()
  const textureMatrices = new Map<Texture, Matrix3>()
  const materials: Material[] = []
  const geometries = new Map<BufferGeometry, BufferGeometry>()
  const meshes = objects.map((object, i) => {
    const id = i + 1
    const replacements = object.materials.map((source: MaskMaterial) => {
      const material = new MeshBasicMaterial({
        color: new Color().setRGB(
          (id & 255) / 255,
          ((id >> 8) & 255) / 255,
          ((id >> 16) & 255) / 255,
        ),
        map: source.alphaTest > 0 ? source.map : null,
        alphaMap: source.alphaTest > 0 ? source.alphaMap : null,
        alphaTest: source.alphaTest,
        opacity: source.alphaTest > 0 ? source.opacity : 1,
        side: source.side,
        blending: NoBlending,
        toneMapped: false,
      })
      material.visible = participates(source)
      for (const texture of [material.map, material.alphaMap]) {
        if (texture?.matrixAutoUpdate && !textureMatrices.has(texture)) {
          textureMatrices.set(texture, texture.matrix.clone())
        }
      }
      material.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <map_fragment>',
            [
              '#ifdef USE_MAP',
              'diffuseColor.a *= texture2D(map, vMapUv).a;',
              '#endif',
            ].join('\n'),
          )
          .replace(
            '#include <opaque_fragment>',
            'gl_FragColor = vec4(diffuse, 1.0);',
          )
          .replace('#include <colorspace_fragment>', '')
      }
      materials.push(material)
      return material
    })
    if (replacements.length === 0) return null
    let geometry = geometries.get(object.geometry)
    if (!geometry) {
      geometry = object.geometry.clone()
      geometries.set(object.geometry, geometry)
    }
    const mesh = new Mesh(
      geometry,
      replacements.length === 1 ? replacements[0] : replacements,
    )
    mesh.matrix.copy(object.world)
    mesh.matrixAutoUpdate = false
    mesh.frustumCulled = false
    scene.add(mesh)
    return mesh
  })
  const renderCamera = copyCamera(camera)
  renderCamera.updateProjectionMatrix = () => {
    const projection = renderCamera.projectionMatrix.copy(
      camera.projectionMatrix,
    )
    if (camera.reversedDepth !== renderCamera.reversedDepth) {
      const depth = new Matrix4()
      depth.elements[10] = camera.reversedDepth ? -2 : -0.5
      depth.elements[14] = camera.reversedDepth ? 1 : 0.5
      projection.premultiply(depth)
    }
    renderCamera.projectionMatrixInverse.copy(projection).invert()
  }
  renderCamera.updateProjectionMatrix()
  renderCamera.matrix.copy(view.world)
  renderCamera.matrixWorld.copy(view.world)
  renderCamera.matrixWorldInverse.copy(view.world).invert()
  renderCamera.matrixAutoUpdate = false
  renderCamera.matrixWorldAutoUpdate = false
  renderCamera.layers.enableAll()

  const target = new WebGLRenderTarget(width, height)
  const previousTarget = renderer.getRenderTarget()
  const cubeFace = renderer.getActiveCubeFace()
  const mipLevel = renderer.getActiveMipmapLevel()
  const clearColor = renderer.getClearColor(new Color())
  const clearAlpha = renderer.getClearAlpha()
  const {autoClear, autoClearColor, autoClearDepth, autoClearStencil} = renderer
  const xr = renderer.xr.enabled
  const shadow = renderer.shadowMap.enabled
  const sortObjects = renderer.sortObjects
  const clipping = renderer.clippingPlanes
  const renderInfo = {...renderer.info.render}
  const pixels = new Uint8Array(width * height * 4)
  const capture = () => {
    tick(0)
    renderer.render(scene, renderCamera)
    tick(0)
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels)
  }
  const decode = (
    destination: Uint32Array | Uint8Array,
    reference: boolean,
  ) => {
    for (let y = 0; y < height; y++) {
      tick(0)
      for (let x = 0; x < width; x++) {
        const offset = ((height - y - 1) * width + x) * 4
        const id =
          pixels[offset] |
          (pixels[offset + 1] << 8) |
          (pixels[offset + 2] << 16)
        destination[y * width + x] = reference ? Number(id !== 0) : id
      }
    }
  }
  const owners = new Uint32Array(width * height)
  const viewport = renderer.getCurrentViewport(new Vector4())
  const scissor = new Vector4().fromArray(gl.getParameter(gl.SCISSOR_BOX))
  const scissorTest = gl.isEnabled(gl.SCISSOR_TEST)
  try {
    renderer.autoClear = true
    renderer.autoClearColor = true
    renderer.autoClearDepth = true
    renderer.autoClearStencil = false
    renderer.xr.enabled = false
    renderer.shadowMap.enabled = false
    renderer.sortObjects = false
    renderer.clippingPlanes = []
    renderer.setRenderTarget(target)
    renderer.setClearColor(0, 0)
    capture()
    decode(owners, false)
    for (const mesh of meshes) {
      if (mesh) mesh.visible = false
    }
    const references = groupIds.map((ids) => {
      const reference = new Uint8Array(width * height)
      if (ids.length === 0) return reference
      const members = ids.map((id) => meshes[id - 1])
      for (const mesh of members) if (mesh) mesh.visible = true
      capture()
      decode(reference, true)
      for (const mesh of members) if (mesh) mesh.visible = false
      return reference
    })
    return {owners, references, approximations: [] as string[]}
  } finally {
    try {
      if (previousTarget) {
        const previousViewport = previousTarget.viewport.clone()
        const previousScissor = previousTarget.scissor.clone()
        const previousScissorTest = previousTarget.scissorTest
        previousTarget.viewport.copy(viewport)
        previousTarget.scissor.copy(scissor)
        previousTarget.scissorTest = scissorTest
        try {
          renderer.setRenderTarget(previousTarget, cubeFace, mipLevel)
        } finally {
          previousTarget.viewport.copy(previousViewport)
          previousTarget.scissor.copy(previousScissor)
          previousTarget.scissorTest = previousScissorTest
        }
      } else {
        renderer.setRenderTarget(null, cubeFace, mipLevel)
      }
    } finally {
      renderer.setClearColor(clearColor, clearAlpha)
      renderer.autoClear = autoClear
      renderer.autoClearColor = autoClearColor
      renderer.autoClearDepth = autoClearDepth
      renderer.autoClearStencil = autoClearStencil
      renderer.xr.enabled = xr
      renderer.shadowMap.enabled = shadow
      renderer.sortObjects = sortObjects
      renderer.clippingPlanes = clipping
      Object.assign(renderer.info.render, renderInfo)
      target.dispose()
      textureMatrices.forEach((matrix, texture) => texture.matrix.copy(matrix))
      materials.forEach((material: MaskMaterial) => {
        releaseMask(material.map)
        releaseMask(material.alphaMap)
        material.dispose()
      })
      geometries.forEach((geometry) => geometry.dispose())
    }
  }
}

function wrapTexel(coordinate: number, size: number, wrap: Texture['wrapS']) {
  const index = Math.floor(coordinate * size)
  if (wrap === RepeatWrapping) return ((index % size) + size) % size
  if (wrap === MirroredRepeatWrapping) {
    const period = 2 * size
    const reflected = ((index % period) + period) % period
    return reflected < size ? reflected : period - 1 - reflected
  }
  return Math.min(size - 1, Math.max(0, index))
}

function textureSamples(
  texture: Texture,
  useGreen: boolean,
  approximations: Set<string>,
) {
  const image = texture.image as {
    width?: number
    height?: number
    data?: Uint8Array | Uint8ClampedArray
  } | null
  const stride =
    texture.format === RGBAFormat ? 4 : texture.format === RGFormat ? 2 : 1
  let data: Uint8Array | Uint8ClampedArray | undefined
  let channels = stride
  if (
    image?.data instanceof Uint8Array ||
    image?.data instanceof Uint8ClampedArray
  ) {
    data = image.data
  } else if (typeof document !== 'undefined' && image?.width && image?.height) {
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const ctx = canvas.getContext('2d')
    if (ctx) {
      try {
        ctx.drawImage(image as CanvasImageSource, 0, 0)
        data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
        channels = 4
      } catch {
        approximations.add('unreadable-alpha-texture')
      }
    }
  }
  if (
    !data ||
    !image?.width ||
    !image.height ||
    texture.mapping !== UVMapping
  ) {
    approximations.add('unreadable-alpha-texture')
    return () => 1
  }
  const channel = useGreen
    ? channels >= 2
      ? 1
      : -1
    : channels === 4
      ? 3
      : texture.format === AlphaFormat
        ? 0
        : -1
  if (channel === -1) {
    if (useGreen && texture.format === RedFormat) return () => 0
    return () => 1
  }
  const uvMatrix = texture.matrixAutoUpdate
    ? new Matrix3().setUvTransform(
        texture.offset.x,
        texture.offset.y,
        texture.repeat.x,
        texture.repeat.y,
        texture.rotation,
        texture.center.x,
        texture.center.y,
      )
    : texture.matrix
  const samples = data
  const {width, height} = image
  if (
    texture.minFilter !== NearestFilter ||
    texture.magFilter !== NearestFilter
  ) {
    approximations.add('alpha-textures-sampled-at-texel-centers')
  }
  return (uv: Vector2) => {
    uv.applyMatrix3(uvMatrix)
    const x = wrapTexel(uv.x, width, texture.wrapS)
    const row = wrapTexel(uv.y, height, texture.wrapT)
    const y = texture.flipY ? height - 1 - row : row
    return (samples[(y * width + x) * channels + channel] ?? 255) / 255
  }
}

function alphaTest(source: MaskMaterial, approximations: Set<string>) {
  if (!participates(source)) return () => false
  if (source.alphaTest === 0) return () => true
  const maps = [source.map, source.alphaMap].flatMap((texture, i) =>
    texture
      ? [{texture, sample: textureSamples(texture, i === 1, approximations)}]
      : [],
  )
  return (hit: Intersection, object: SpatialObject) => {
    let alpha = source.opacity
    for (const {texture, sample} of maps) {
      const attribute = object.geometry.getAttribute(
        texture.channel === 0 ? 'uv' : `uv${texture.channel}`,
      )
      const face = hit.face
      const weights = hit.barycoord
      if (!attribute || !face || !weights) {
        const uv =
          texture.channel === 0
            ? hit.uv
            : texture.channel === 1
              ? hit.uv1
              : undefined
        alpha *= sample(uv?.clone() ?? new Vector2())
        continue
      }
      alpha *= sample(
        new Vector2(
          attribute.getX(face.a) * weights.x +
            attribute.getX(face.b) * weights.y +
            attribute.getX(face.c) * weights.z,
          attribute.getY(face.a) * weights.x +
            attribute.getY(face.b) * weights.y +
            attribute.getY(face.c) * weights.z,
        ),
      )
    }
    return alpha >= source.alphaTest
  }
}

type MaskCandidate = ReturnType<typeof maskCandidate>

function maskCandidate(object: SpatialObject, approximations: Set<string>) {
  return {
    object,
    inverse: object.world.clone().invert(),
    materials: object.materials.map((material) => ({
      side: material.side,
      passes: alphaTest(material, approximations),
    })),
  }
}

function nearestMaskHit(
  candidate: MaskCandidate,
  ray: Ray,
  maximum: number,
  localRay: Ray,
  worldHit: Vector3,
) {
  const {object, inverse, materials} = candidate
  localRay.copy(ray).applyMatrix4(inverse)
  let distance = Infinity
  for (const hit of object.bvh.raycast(localRay, DoubleSide)) {
    if (!hit.face || hit.faceIndex == null) continue
    const firstIndex = hit.faceIndex * 3
    const range = object.geometry.drawRange
    if (firstIndex < range.start || firstIndex + 2 >= range.start + range.count)
      continue
    const isFront = hit.face.normal.dot(localRay.direction) < 0
    const accepts = (index: number) => {
      const material = materials[index]
      return (
        material &&
        (material.side === DoubleSide ||
          (isFront
            ? material.side === FrontSide
            : material.side === BackSide)) &&
        material.passes(hit, object)
      )
    }
    const rendered =
      materials.length === 1
        ? accepts(0)
        : object.geometry.groups.some(
            (group) =>
              firstIndex >= group.start &&
              firstIndex + 2 < group.start + group.count &&
              accepts(group.materialIndex ?? 0),
          )
    if (!rendered) continue
    const worldDistance = worldHit
      .copy(hit.point)
      .applyMatrix4(object.world)
      .sub(ray.origin)
      .dot(ray.direction)
    if (worldDistance <= maximum) distance = Math.min(distance, worldDistance)
  }
  return distance
}

export function landmarkOccluder(
  index: SpatialIndex,
  ray: Ray,
  maximum: number,
  exclude: string,
) {
  const localRay = new Ray()
  const worldHit = new Vector3()
  const approximations = new Set<string>()
  let distance = maximum
  let objectId: string | null = null
  index.visit(
    (bounds) =>
      ray.intersectsBox(bounds) &&
      bounds.distanceToPoint(ray.origin) <= distance,
    (object) => {
      if (
        object.id === exclude ||
        !object.visible ||
        !object.materials.some(participates)
      )
        return
      const next = nearestMaskHit(
        maskCandidate(object, approximations),
        ray,
        distance,
        localRay,
        worldHit,
      )
      if (
        next < distance ||
        (next === distance && objectId !== null && object.id < objectId)
      ) {
        distance = next
        objectId = object.id
      }
    },
  )
  return {objectId, approximations: [...approximations]}
}

function cpuMask(
  view: CameraView,
  objects: readonly SpatialObject[],
  groupIds: ReferenceMembers,
  width: number,
  height: number,
  tick: BudgetTick,
) {
  const approximations = new Set<string>()
  const references = groupIds.map(() => new Uint8Array(width * height))
  const byOwner = new Map<number, Uint8Array[]>()
  groupIds.forEach((ids, i) => {
    for (const id of ids) {
      const memberships = byOwner.get(id) ?? []
      memberships.push(references[i])
      byOwner.set(id, memberships)
    }
  })
  const owners = new Uint32Array(width * height)
  const origin = new Vector3()
  const far = new Vector3()
  const direction = new Vector3()
  const worldHit = new Vector3()
  const ray = new Ray(origin, direction)
  const localRay = new Ray()
  const ndc = new Vector2()
  const candidates = objects.map((object, i) => ({
    ...maskCandidate(object, approximations),
    id: i + 1,
    references: byOwner.get(i + 1),
  }))
  for (let y = 0; y < height; y++) {
    tick(0)
    for (let x = 0; x < width; x++) {
      const offset = y * width + x
      ndc.set(((x + 0.5) * 2) / width - 1, 1 - ((y + 0.5) * 2) / height)
      raySegment(view, ndc, origin, far)
      direction.subVectors(far, origin)
      const length = direction.length()
      direction.divideScalar(length)
      let closest = length
      for (const candidate of candidates) {
        const {object, id, references: memberships} = candidate
        if (!ray.intersectsBox(object.bounds)) continue
        const distance = nearestMaskHit(
          candidate,
          ray,
          length,
          localRay,
          worldHit,
        )
        if (!Number.isFinite(distance)) continue
        if (memberships)
          for (const reference of memberships) reference[offset] = 1
        if (distance <= closest) {
          closest = distance
          owners[offset] = id
        }
      }
    }
  }
  return {
    owners,
    references,
    approximations: [...approximations],
  }
}

function proxyGeometryBytes(objects: readonly SpatialObject[]) {
  let bytes = 0
  for (const g of new Set(objects.map((o) => o.geometry)))
    bytes += geometryBytes(g)
  return bytes
}

function measuredVisibility(
  camera: SpatialCamera,
  view: CameraView,
  all: readonly SpatialObject[],
  subjects: readonly (readonly SpatialObject[])[],
  options: VisibilityOptions,
) {
  const tick = budget(options)
  const {renderer, width = 128, height = 128} = options
  requireInput(
    Number.isInteger(width) &&
      Number.isInteger(height) &&
      width > 0 &&
      height > 0 &&
      width * height * Math.max(1, subjects.length) <= 8_388_608,
    '可见性分析分辨率或主体数量无效',
  )
  chargeCandidates(options, all.length)
  const frustum = new Frustum().setFromProjectionMatrix(
    view.viewProjection,
    WebGLCoordinateSystem,
    camera.reversedDepth,
  )
  const objects = all.filter(
    (object) =>
      object.visible &&
      frustum.intersectsBox(object.bounds) &&
      object.materials.some(participates),
  )
  if (!renderer && objects.length * width * height > 100000000)
    throw new SpatialError('BUDGET_EXCEEDED', 'CPU 可见性射线候选数量超限')
  if (objects.length > 0xffffff)
    throw new SpatialError('INVALID_INPUT', '可见对象数量超出标识遮罩容量')
  const ownerIds = new Map(objects.map((object, i) => [object.id, i + 1]))
  const groupIds = subjects.map((group) =>
    group.flatMap((object) => {
      const id = ownerIds.get(object.id)
      return id === undefined ? [] : [id]
    }),
  )
  const anyMembers = groupIds.some((ids) => ids.length > 0)
  const masks = () => {
    for (const object of objects)
      for (const material of object.materials) {
        const bytes = maskBytes(material)
        if (bytes) chargeBytes(options, bytes * (renderer ? 3 : 2))
      }
    const bytesPerPixel = (renderer ? 16 : 4) + subjects.length
    chargeBytes(
      options,
      bytesPerPixel * width * height +
        (renderer ? proxyGeometryBytes(objects) : 0),
    )
    const triangles = objects.map((object) =>
      drawTriangleCount(object.geometry),
    )
    tick(triangles.reduce((sum, count) => sum + count, 0))
    if (renderer) {
      for (const ids of groupIds) {
        tick(ids.reduce((sum, id) => sum + triangles[id - 1], 0))
      }
      return pixelMask(
        renderer,
        camera,
        view,
        objects,
        groupIds,
        width,
        height,
        tick,
      )
    }
    for (const object of objects) treeFor(object.geometry, tick)
    return cpuMask(view, objects, groupIds, width, height, tick)
  }
  const {owners, references, approximations} = anyMembers
    ? masks()
    : {owners: new Uint32Array(), references: [], approximations: []}
  const countPixels = (subject: readonly SpatialObject[], i: number) => {
    const ids = groupIds[i]
    const membership = ids.length > 1 ? new Set(ids) : null
    const reference = references[i]
    const occluders = new Map<number, number>()
    let visiblePixels = 0
    let referencePixels = 0
    let left = width
    let top = height
    let right = 0
    let bottom = 0
    for (let offset = 0; offset < owners.length; offset++) {
      if (offset % 4096 === 0) tick(0)
      const owner = owners[offset]
      const member = membership ? membership.has(owner) : owner === ids[0]
      if (reference[offset]) {
        referencePixels++
        if (owner !== 0 && !member)
          occluders.set(owner, (occluders.get(owner) ?? 0) + 1)
      }
      if (!member) continue
      visiblePixels++
      const x = offset % width
      const y = Math.floor(offset / width)
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x + 1)
      bottom = Math.max(bottom, y + 1)
    }
    const projected = projectedBounds(view, subject, tick)
    const screening: ScreenRect | null =
      visiblePixels > 0
        ? screenRect(left / width, top / height, right / width, bottom / height)
        : null
    return {
      visiblePixels,
      referencePixels,
      coverage: visiblePixels / (width * height),
      referenceCoverage: referencePixels / (width * height),
      occlusion:
        referencePixels > 0
          ? Math.max(0, 1 - visiblePixels / referencePixels)
          : null,
      screenBounds: projected.bounds,
      visibleScreenBounds: screening,
      cropped: projected.cropped,
      occluders: [...occluders]
        .map(([owner, pixels]) => ({
          objectId: objects[owner - 1].id,
          pixels,
          fraction: pixels / referencePixels,
        }))
        .sort(
          (a, b) => b.pixels - a.pixels || a.objectId.localeCompare(b.objectId),
        ),
    }
  }
  return {
    method: renderer ? ('webgl' as const) : ('cpu' as const),
    width,
    height,
    approximations,
    subjects: subjects.map(countPixels),
  }
}

export function visibility(
  camera: SpatialCamera,
  view: CameraView,
  all: readonly SpatialObject[],
  subjects: readonly SpatialObject[],
  options: VisibilityOptions,
) {
  const result = measuredVisibility(
    camera,
    view,
    all,
    subjects.map((object) => [object]),
    scopedBudget(options),
  )
  return {
    ...result,
    subjects: result.subjects.map((metrics, index) => ({
      objectId: subjects[index].id,
      ...metrics,
    })),
  }
}

export function groupVisibility(
  camera: SpatialCamera,
  view: CameraView,
  index: SpatialIndex,
  subject: string | readonly string[],
  options: VisibilityOptions,
) {
  const scoped = scopedBudget(options)
  const tick = budget(scoped)
  const requestedIds = [
    ...new Set(typeof subject === 'string' ? [subject] : subject),
  ]
  requireInput(
    requestedIds.length > 0 &&
      requestedIds.every((id) => typeof id === 'string' && id.length > 0),
    '至少指定一个有效的组或对象标识',
  )
  const all = index.objects
  const requested = new Set(requestedIds)
  const found = new Set<string>()
  index.nodes.forEach(({id}, i) => {
    if (i % 1024 === 0) tick(0)
    if (requested.has(id)) found.add(id)
  })
  const members = all.filter((object, i) => {
    if (i % 1024 === 0) tick(0)
    let member = requested.has(object.id)
    if (member) found.add(object.id)
    for (const parentId of object.ancestors) {
      if (!requested.has(parentId)) continue
      found.add(parentId)
      member = true
    }
    return member
  })
  for (const id of requestedIds) {
    if (!found.has(id)) throw new SpatialError('OBJECT_NOT_FOUND', id, id)
  }
  const visibleMembers = members.filter(
    (object) => object.visible && object.materials.some(participates),
  )
  const {
    subjects: [metrics],
    ...format
  } = measuredVisibility(camera, view, all, [visibleMembers], scoped)
  return {
    ...format,
    requestedIds,
    objectIds: members.map((object) => object.id),
    ...metrics,
  }
}
