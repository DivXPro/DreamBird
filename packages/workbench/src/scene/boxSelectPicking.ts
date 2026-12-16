import {
  Camera,
  Color,
  LinearSRGBColorSpace,
  Matrix4,
  MeshBasicMaterial,
  Vector3,
  WebGLRenderTarget,
} from 'three'
import type {Material, Mesh, Object3D, Scene, WebGLRenderer} from 'three'
import type {BoxSelectRect} from './boxSelect'
import {isEditorOnly} from './editorOnly'
import {getPathStroke} from './pathStroke'

// A face pick must be centred on one CSS pixel. At an integer pointer
// position all four neighbouring pixel centres are outside a radius of 0.5.
export function featurePickBox(x: number, y: number, face: boolean) {
  const radius = face ? 0.5 : 8
  return {
    radius,
    rect: {
      left: face ? Math.floor(x) : x - radius,
      top: face ? Math.floor(y) : y - radius,
      width: 2 * radius,
      height: 2 * radius,
    },
  }
}

function projectedInBox(
  node: Object3D,
  camera: Camera,
  width: number,
  height: number,
  box: BoxSelectRect,
): boolean {
  const projected = node.getWorldPosition(new Vector3()).project(camera)
  const x = ((projected.x + 1) / 2) * width
  const y = ((1 - projected.y) / 2) * height
  return (
    projected.z >= -1 &&
    projected.z <= 1 &&
    x >= box.left &&
    x <= box.left + box.width &&
    y >= box.top &&
    y <= box.top + box.height
  )
}

type PickMesh = {mesh: Mesh; id: number; helper: boolean}

function collectMeshes(
  scene: Scene,
  camera: Camera,
  ids: ReadonlyMap<Object3D, number> = new Map(),
) {
  const geometryIds = new Set<number>()
  const visibleRoots = new Map<number, Object3D>()
  const meshes: PickMesh[] = []
  const visit = (node: Object3D, parentId: number, parentIsHelper: boolean) => {
    if (!node.visible) return
    const ownId = ids.get(node)
    const id = ownId ?? parentId
    const helper =
      ownId === undefined && (parentIsHelper || (!id && isEditorOnly(node)))
    if (node.layers.test(camera.layers)) {
      if (ownId !== undefined) visibleRoots.set(ownId, node)
      const renderable = node as Mesh & {
        isLine?: boolean
        isPoints?: boolean
        isSprite?: boolean
      }
      if (renderable.isSprite) {
        meshes.push({mesh: renderable, id: 0, helper: true})
      } else if (
        renderable.isMesh ||
        renderable.isLine ||
        renderable.isPoints
      ) {
        if (id) geometryIds.add(id)
        meshes.push({mesh: renderable, id, helper})
      }
    }
    for (const child of node.children) visit(child, id, helper)
  }
  visit(scene, 0, false)

  return {meshes, geometryIds, visibleRoots}
}

export function selectObjectsInBox<T>(
  targets: ReadonlyArray<readonly [T, Object3D]>,
  scene: Scene,
  camera: Camera,
  gl: WebGLRenderer,
  box: BoxSelectRect,
): T[] {
  if (targets.length === 0) return []
  const {width, height} = gl.domElement.getBoundingClientRect()
  const ids = new Map(targets.map(([, node], index) => [node, index + 1]))
  const {meshes, geometryIds, visibleRoots} = collectMeshes(scene, camera, ids)
  camera.updateWorldMatrix(true, false)
  const picked = new Set<number>()
  for (const [id, node] of visibleRoots) {
    if (
      !geometryIds.has(id) &&
      projectedInBox(node, camera, width, height, box)
    ) {
      picked.add(id)
    }
  }
  if (geometryIds.size > 0) {
    for (const id of readBoxIds(gl, scene, camera, meshes, box).ids)
      picked.add(id)
  }
  return targets.flatMap(([target], index) =>
    picked.has(index + 1) ? [target] : [],
  )
}

// A feature layer supplies its own per-primitive colors. Other visible
// surfaces still write depth, including other placements in front of the mesh.
export function pickFeatureIds(
  gl: WebGLRenderer,
  scene: Scene,
  camera: Camera,
  mesh: Mesh,
  layer: Object3D,
  box: BoxSelectRect,
  radius?: number,
) {
  const {meshes} = collectMeshes(scene, camera)
  const body = meshes.find((item) => item.mesh === mesh)
  if (
    !body ||
    body.helper ||
    (!Array.isArray(mesh.material) && !mesh.material.visible)
  )
    return {ids: [], distanceSq: Infinity}
  // Colored triangles replace the original surface. Points and lines need
  // the original surface as a depth mask to reject the back of the solid.
  if (layer.type === 'Mesh') body.helper = true
  camera.updateWorldMatrix(true, false)
  mesh.add(layer)
  try {
    return readBoxIds(gl, scene, camera, meshes, box, radius)
  } finally {
    mesh.remove(layer)
  }
}

function readBoxIds(
  gl: WebGLRenderer,
  scene: Scene,
  camera: Camera,
  meshes: PickMesh[],
  box: BoxSelectRect,
  radius?: number,
) {
  const {width, height} = gl.domElement.getBoundingClientRect()
  const left = Math.max(0, Math.floor(box.left))
  const top = Math.max(0, Math.floor(box.top))
  const right = Math.min(Math.ceil(width), Math.ceil(box.left + box.width))
  const bottom = Math.min(Math.ceil(height), Math.ceil(box.top + box.height))
  const pickWidth = right - left
  const pickHeight = bottom - top
  if (pickWidth < 1 || pickHeight < 1) return {ids: [], distanceSq: Infinity}

  const crop = new Matrix4().makeScale(
    width / pickWidth,
    height / pickHeight,
    1,
  )
  crop.setPosition(
    (width - 2 * left) / pickWidth - 1,
    1 - (height - 2 * top) / pickHeight,
    0,
  )
  const pickCamera = new Camera().copy(camera, false)
  pickCamera.matrixWorldAutoUpdate = false
  pickCamera.projectionMatrix.premultiply(crop)
  pickCamera.projectionMatrixInverse.copy(pickCamera.projectionMatrix).invert()
  const pixels = readBoxPixels(
    gl,
    scene,
    pickCamera,
    meshes,
    pickWidth,
    pickHeight,
  )
  const ids = new Set<number>()
  let nearest = 0
  let best = radius === undefined ? Infinity : radius * radius
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const id =
      pixels[offset] | (pixels[offset + 1] << 8) | (pixels[offset + 2] << 16)
    if (!id) continue
    if (radius === undefined) {
      ids.add(id)
      continue
    }
    // readRenderTargetPixels starts at the lower left, in CSS pixels.
    const pixel = offset / 4
    const x = left + (pixel % pickWidth) + 0.5 - (box.left + box.width / 2)
    const y =
      bottom - Math.floor(pixel / pickWidth) - 0.5 - (box.top + box.height / 2)
    const d = x * x + y * y
    if (d <= best) {
      best = d
      nearest = id
    }
  }
  // Per-mesh pick buffers use local IDs. Compare pixel distances across
  // buffers before committing a point pick to any mesh.
  return {
    ids: nearest ? [nearest] : [...ids],
    distanceSq: nearest ? best : Infinity,
  }
}

function readBoxPixels(
  gl: WebGLRenderer,
  scene: Scene,
  camera: Camera,
  meshes: PickMesh[],
  width: number,
  height: number,
) {
  const target = new WebGLRenderTarget(width, height)
  const pixels = new Uint8Array(width * height * 4)
  const materials = new Map<string, MeshBasicMaterial>()
  const hidden = new MeshBasicMaterial({visible: false})
  const materialFor = (original: Material, id: number) => {
    if (!original.visible) return hidden
    const key = `${id}:${original.side}`
    let variant = materials.get(key)
    if (variant) return variant
    variant = new MeshBasicMaterial({
      color: new Color().setRGB(
        (id & 0xff) / 255,
        ((id >> 8) & 0xff) / 255,
        ((id >> 16) & 0xff) / 255,
        LinearSRGBColorSpace,
      ),
      side: original.side,
      toneMapped: false,
      fog: false,
    })
    materials.set(key, variant)
    return variant
  }
  const prevTarget = gl.getRenderTarget()
  const prevFace = gl.getActiveCubeFace()
  const prevLevel = gl.getActiveMipmapLevel()
  const prevAutoClear = gl.autoClear
  const prevShadows = gl.shadowMap.enabled
  const prevClear = gl.getClearColor(new Color())
  const prevAlpha = gl.getClearAlpha()
  const prevBackground = scene.background
  const prevOverride = scene.overrideMaterial
  const originals: Array<{mesh: Mesh; material: Mesh['material']}> = []
  try {
    for (const {mesh, id, helper} of meshes) {
      const original = mesh.material
      originals.push({mesh, material: original})
      // LineSegments2 的顶点是着色器展开前的单位矩形。ID 渲染改用
      // 父节点的真实折线及 drawRange，否则原点旁的空白也会被选中。
      if (helper || (mesh.parent && getPathStroke(mesh.parent) === mesh)) {
        mesh.material = hidden
        continue
      }
      const source = getPathStroke(mesh)?.material ?? original
      mesh.material = Array.isArray(source)
        ? source.map((material) => materialFor(material, id))
        : materialFor(source, id)
    }
    gl.shadowMap.enabled = false
    gl.setRenderTarget(target)
    gl.setClearColor(0x000000, 1)
    gl.autoClear = false
    gl.clear(true, true, false)
    scene.background = null
    scene.overrideMaterial = null
    gl.render(scene, camera)
    gl.readRenderTargetPixels(target, 0, 0, width, height, pixels)
  } finally {
    for (const {mesh, material} of originals) mesh.material = material
    gl.setRenderTarget(prevTarget, prevFace, prevLevel)
    gl.setClearColor(prevClear, prevAlpha)
    gl.autoClear = prevAutoClear
    gl.shadowMap.enabled = prevShadows
    scene.background = prevBackground
    scene.overrideMaterial = prevOverride
    for (const material of materials.values()) material.dispose()
    hidden.dispose()
    target.dispose()
  }
  return pixels
}
