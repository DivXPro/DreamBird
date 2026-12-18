import type {Mesh, Object3D, Scene, WebGLRenderer} from 'three'
import {
  Box3,
  Color,
  DoubleSide,
  MeshBasicMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Quaternion,
  Vector3,
} from 'three'
import {observationRoots} from './observationRoots'
import {AgentApiError} from '../agent/errors'
import {ExportFrameRenderer} from './sceneCapture'

type View = {
  camera: OrthographicCamera | PerspectiveCamera
  label: string
  sector: number
  hits: Map<number, number>
}
const vec = (x = 0, y = 0, z = 0) => new Vector3(x, y, z)
const radians = Math.PI / 180
const center = (box: Box3) => box.getCenter(vec())
const size = (box: Box3) => box.getSize(vec())
function direction(az: number, el: number) {
  return vec().setFromSphericalCoords(1, (90 - el) * radians, az * radians)
}

// Fit the projected bounds independently, including very flat and very tall parts.
export function orthographic(
  box: Box3,
  dir: Vector3,
  aspect: number,
  label: string,
  clip?: number,
): View {
  const radius = Math.max(size(box).length(), 0.001)
  const target = center(box)
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.001, 4 * radius)
  camera.position.copy(target).addScaledVector(dir, 2 * radius)
  if (Math.abs(dir.y) > 0.9999) camera.up.set(0, 0, -1)
  camera.lookAt(target)
  camera.updateMatrixWorld()
  const projected = box.clone().applyMatrix4(camera.matrixWorldInverse)
  const span = size(projected)
  const half = Math.max(span.y, span.x / aspect, 0.001) * 0.57
  camera.top = half
  camera.bottom = -half
  camera.left = -half * aspect
  camera.right = half * aspect
  if (clip !== undefined) camera.near = Math.max(0.001, 2 * radius - clip)
  camera.updateProjectionMatrix()
  return {
    camera,
    label,
    sector:
      Math.abs(dir.y) > 0.95
        ? 8
        : Math.round((Math.atan2(dir.x, dir.z) * 4) / Math.PI + 8) % 8,
    hits: new Map(),
  }
}

// Greedy complementary coverage. Cap the contribution of large surfaces so
// a foreground wall cannot win over all the smaller props behind it.
export function chooseViews(views: View[], required: View[], limit = 9) {
  const result = [...required]
  const counts = new Map<number, number>()
  const covered = new Set<number>(),
    seen = new Set<number>()
  function record(v: View) {
    for (const id of v.hits.keys()) {
      if (!seen.has(id * 10 + v.sector))
        counts.set(id, (counts.get(id) ?? 0) + 1)
      covered.add(id)
      seen.add(id * 10 + v.sector)
    }
  }
  result.forEach(record)
  while (result.length < limit) {
    let best: View | undefined,
      score = 0
    for (const v of views) {
      if (result.includes(v)) continue
      let gain = 0
      for (const [id, count] of v.hits) {
        const novelty = !covered.has(id)
          ? 4
          : (counts.get(id) ?? 0) >= 3 || seen.has(id * 10 + v.sector)
            ? 0
            : 1
        gain += novelty * Math.min(1, Math.sqrt(count) / 6)
      }
      if (gain > score) {
        best = v
        score = gain
      }
    }
    if (
      !best ||
      (result.length >= 4 && score < Math.max(0.35, covered.size * 0.12))
    )
      break
    record(best)
    result.push(best)
  }
  return result
}

type Part = {root: Object3D; box: Box3; meshes: Mesh[]}
function collect(scene: Scene) {
  scene.updateMatrixWorld(true)
  const parts = new Map<Object3D, Part>()
  scene.traverseVisible((node) => {
    if (!(node as Mesh).isMesh) return
    let root: Object3D | null = node
    while (root && !observationRoots.has(root)) root = root.parent
    if (!root) return
    const part = parts.get(root) ?? {
      root,
      box: new Box3(),
      meshes: [] as Mesh[],
    }
    part.meshes.push(node as Mesh)
    parts.set(root, part)
  })
  return [...parts.values()].filter(
    (p) => !p.box.setFromObject(p.root, true).isEmpty(),
  )
}

// A loaded scene can contain other models while the requested procedural
// mesh is still being evaluated. Use the same visible bounds as capture.
export function observationReady(scene: Scene, command: string) {
  const parts = collect(scene)
  if (!/^(angle|object|focus) /.test(command)) return parts.length > 0
  const id = command.slice(command.indexOf('model:'))
  return parts.some(({root}) => observationRoots.get(root) === id)
}

function evaluate(
  scene: Scene,
  renderer: WebGLRenderer,
  parts: Part[],
  views: View[],
) {
  const probe = new ExportFrameRenderer(renderer, 48, 48, 0)
  const override = scene.overrideMaterial,
    background = scene.background
  const materials = new Map<Mesh, Mesh['material']>()
  const ids: MeshBasicMaterial[] = []
  try {
    scene.overrideMaterial = null
    scene.background = new Color(0)
    parts.forEach((part, index) => {
      const material = new MeshBasicMaterial({
        color: index + 1,
        side: DoubleSide,
        toneMapped: false,
        fog: false,
      })
      ids.push(material)
      for (const mesh of part.meshes) {
        materials.set(mesh, mesh.material)
        mesh.material = material
      }
    })
    for (const view of views) {
      const pixels = probe.render(scene, view.camera)
      for (let i = 0; i < pixels.length; i += 4) {
        // Ignore the outer eighth on each side. Objects visible only as
        // thin slivers at the frame boundary do not count as coverage.
        const x = (i / 4) % 48
        const y = Math.floor(i / (4 * 48))
        if (x < 6 || x >= 42 || y < 6 || y >= 42) continue
        const id = pixels[i] * 65536 + pixels[i + 1] * 256 + pixels[i + 2]
        if (id > 0 && id <= parts.length)
          view.hits.set(id, (view.hits.get(id) ?? 0) + 1)
      }
      for (const [id, count] of view.hits) {
        if (count < 5) view.hits.delete(id)
      }
    }
  } finally {
    for (const [mesh, material] of materials) mesh.material = material
    scene.overrideMaterial = override
    scene.background = background
    ids.forEach((m) => m.dispose())
    probe.dispose()
  }
}

function plan(
  scene: Scene,
  renderer: WebGLRenderer,
  parts: Part[],
  command: string,
  aspect: number,
) {
  const [mode, az, el] = command.split(' ')
  const target = parts.find(
    (p) =>
      observationRoots.get(p.root) === command.slice(command.indexOf('model:')),
  )
  if (['angle', 'object', 'focus'].includes(mode) && !target)
    throw new AgentApiError(
      'OBJECT_NOT_FOUND',
      'Observation target unavailable',
    )
  const bounds = parts.reduce((b, p) => b.union(p.box), new Box3())
  if (bounds.isEmpty())
    throw new AgentApiError('SCENE_UNAVAILABLE', 'No visible models')
  const box = target ? target.box.clone() : bounds
  const pivot = center(box),
    span = size(box)
  const isolated = mode === 'object' || mode === 'angle'
  if (mode === 'focus') box.expandByScalar(Math.max(0.25, span.length() * 0.4))
  const rotation = isolated
    ? target!.root.getWorldQuaternion(new Quaternion())
    : new Quaternion()
  const make = (a: number, e: number, label: string, clip?: number) =>
    orthographic(
      box,
      direction(a, e).applyQuaternion(rotation),
      aspect,
      label,
      clip,
    )
  if (mode === 'angle') return [make(+az, +el, az + ' / ' + el)]
  if (isolated)
    return [
      make(0, 0, 'Front'),
      make(90, 0, 'Right'),
      make(0, 90, 'Top'),
      make(45, 35.264, 'ISO'),
    ]
  if (mode === 'focus') {
    // Place the near plane just outside the target, not through its center.
    const focusView = (a: number, e: number, label: string) => {
      const d = direction(a, e)
      const depth =
        (Math.abs(d.x) * span.x +
          Math.abs(d.y) * span.y +
          Math.abs(d.z) * span.z) /
        2
      return make(a, e, label, depth + 0.01)
    }
    return [
      focusView(0, 90, 'Focus / top'),
      focusView(0, 0, 'Focus / front'),
      focusView(90, 0, 'Focus / right'),
      focusView(225, 30, 'Focus / ISO'),
    ]
  }
  const cut = Math.min(1.2, span.y * 0.55)
  const floor = make(0, 90, 'Plan / cut', cut - span.y / 2)
  if (mode === 'floorplan') return [floor]
  const sides = ['Front', 'Right', 'Back', 'Left'].map((label, i) =>
    make(i * 90, 0, label),
  )
  if (mode === 'structure')
    return [
      floor,
      make(0, 90, 'Top'),
      ...sides,
      make(45, 35, 'Outer A'),
      make(225, 35, 'Outer B'),
    ]
  if (mode === 'elevations')
    return sides.map((v, i) => make(i * 90, 0, v.label + ' / inside', 0))
  const candidates: View[] = []
  const required =
    mode === 'interior'
      ? [floor]
      : [floor, make(45, 35, 'Outer A'), make(225, 35, 'Outer B')]
  if (mode !== 'interior') candidates.push(...sides)
  for (let a = 0; a < 360; a += 45) {
    candidates.push(
      make(a, 32, 'Cut ' + a, span.y * 0.18),
      make(a, 0, 'Section ' + a, 0),
    )
  }
  // Sample empty cells at eye level. Reject solid occupied positions; a
  // single enclosing architectural mesh is handled by the section views.
  const obstacles = parts.filter((p) => !p.box.containsBox(box))
  for (const x of [-0.36, 0, 0.36])
    for (const z of [-0.36, 0, 0.36]) {
      if (!x && !z) continue
      const pos = vec(
        pivot.x + x * span.x,
        box.min.y + Math.min(1.6, span.y * 0.65),
        pivot.z + z * span.z,
      )
      if (
        pos.distanceTo(pivot) < 0.05 ||
        obstacles.some((p) => p.box.distanceToPoint(pos) < 0.06)
      )
        continue
      const camera = new PerspectiveCamera(
        78,
        aspect,
        0.025,
        Math.max(1, size(bounds).length() * 3),
      )
      camera.position.copy(pos)
      camera.lookAt(pivot)
      const sector = Math.round((Math.atan2(x, z) * 4) / Math.PI + 8) % 8
      candidates.push({
        camera,
        sector,
        label: 'Eye ' + sector * 45,
        hits: new Map(),
      })
    }
  evaluate(scene, renderer, parts, [...required, ...candidates])
  // Include an interior perspective when it can actually see multiple
  // objects, even if their silhouettes already appeared in the plan.
  const eyes = candidates.filter(
    (v) => v.camera instanceof PerspectiveCamera && v.hits.size >= 2,
  )
  const initial = chooseViews(eyes, [], 2)
  const selected = chooseViews(candidates, [...required, ...initial])
  // Fill a spare cell with a level elevation for height comparisons.
  if (selected.length === 3 || selected.length === 5) {
    const level = candidates
      .filter(
        (v) =>
          !selected.includes(v) &&
          v.hits.size &&
          (sides.includes(v) || v.label.startsWith('Section')),
      )
      .sort((a, b) => b.hits.size - a.hits.size)[0]
    if (level) selected.push(level)
  }
  return selected
}

// Draw actual triangle intersections, including openings and merged walls.
// A near-plane cut alone can leave a solid object looking completely absent.
function planContours(
  ctx: CanvasRenderingContext2D,
  parts: Part[],
  camera: OrthographicCamera,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  const height = camera.position.y - camera.near
  const vertices = [vec(), vec(), vec()]
  const point = vec()
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  ctx.strokeStyle = '#202837'
  ctx.lineWidth = 1.6
  for (const part of parts) {
    if (part.box.min.y > height || part.box.max.y < height) continue
    for (const mesh of part.meshes) {
      const {index, attributes} = mesh.geometry
      if (!attributes.position || 'isInstancedMesh' in mesh) continue
      const count = index ? index.count : attributes.position.count
      ctx.beginPath()
      for (let i = 0; i + 2 < count; i += 3) {
        for (let j = 0; j < 3; j++)
          mesh
            .getVertexPosition(index ? index.getX(i + j) : i + j, vertices[j])
            .applyMatrix4(mesh.matrixWorld)
        let first = true
        for (let j = 0; j < 3; j++) {
          const a = vertices[j],
            b = vertices[(j + 1) % 3]
          if (a.y < height === b.y < height) continue
          point.lerpVectors(a, b, (height - a.y) / (b.y - a.y)).project(camera)
          const px = x + ((point.x + 1) * w) / 2,
            py = y + ((1 - point.y) * h) / 2
          if (first) ctx.moveTo(px, py)
          else ctx.lineTo(px, py)
          first = false
        }
      }
      ctx.stroke()
    }
  }
  ctx.restore()
}

import type {ObservationQuality} from './previsTypes'

export function observationLayout(
  count: number,
  quality: ObservationQuality = 'standard',
) {
  if (!Number.isInteger(count) || count < 1 || count > 9)
    throw new RangeError('Invalid observation view count')
  const side = {draft: 256, standard: 512, high: 768}[quality]
  const cols =
    count === 4 ? 2 : count === 7 || count === 8 ? 4 : Math.min(count, 3)
  const rows = Math.ceil(count / cols)
  // For five or seven views, use the extra cell for a wider plan, preserving scale.
  const extra = cols * rows - count
  const tiles = Array.from({length: count}, (_, i) => {
    const slot = i === 0 ? 0 : i + extra
    return {
      x: (slot % cols) * side,
      y: Math.floor(slot / cols) * side,
      w: side * (i === 0 ? 1 + extra : 1),
      h: side,
    }
  })
  return {width: cols * side, height: rows * side, tiles}
}

export function renderObservation(
  scene: Scene,
  renderer: WebGLRenderer,
  command: string,
  quality: ObservationQuality = 'standard',
) {
  const background = scene.background
  const parts = collect(scene)
  const hidden: Object3D[] = []
  const isolated = /^(object|angle) /.test(command)
  const id = command.slice(command.indexOf('model:'))
  const allowed = new Set(
    parts
      .filter((p) => !isolated || observationRoots.get(p.root) === id)
      .flatMap((p) => p.meshes),
  )
  scene.traverseVisible((node) => {
    const obj = node as Mesh & {
      isLine?: boolean
      isPoints?: boolean
      isSprite?: boolean
    }
    if (
      (obj.isMesh && !allowed.has(obj)) ||
      obj.isLine ||
      obj.isPoints ||
      obj.isSprite
    )
      hidden.push(node)
  })
  try {
    scene.background = new Color(0x485766)
    hidden.forEach((o) => (o.visible = false))
    const views = plan(scene, renderer, parts, command, 1)
    const {width, height, tiles} = observationLayout(views.length, quality)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')!
    const renderers = new Map<number, ExportFrameRenderer>()
    try {
      views.forEach((v, i) => {
        const {x, y, w, h} = tiles[i]
        if (w !== h && v.camera instanceof OrthographicCamera) {
          v.camera.left *= w / h
          v.camera.right *= w / h
          v.camera.updateProjectionMatrix()
        }
        let tile = renderers.get(w)
        if (!tile) {
          tile = new ExportFrameRenderer(renderer, w, h)
          renderers.set(w, tile)
        }
        const image = ctx.createImageData(w, h)
        image.data.set(tile.render(scene, v.camera))
        ctx.putImageData(image, x, y)
        if (v.label === 'Plan / cut' && v.camera instanceof OrthographicCamera)
          planContours(ctx, parts, v.camera, x, y, w, h)
        ctx.fillStyle = '#17191c'
        ctx.fillRect(x, y, w, 1)
        ctx.fillRect(x, y, 1, h)
        ctx.font = '12px sans-serif'
        ctx.fillRect(x, y, ctx.measureText(v.label).width + 10, 17)
        ctx.fillStyle = 'white'
        ctx.fillText(v.label, x + 5, y + 13)
      })
      return {
        width,
        height,
        pixels: new Uint8Array(
          ctx.getImageData(0, 0, width, height).data.buffer,
        ),
      }
    } finally {
      renderers.forEach((tile) => tile.dispose())
    }
  } finally {
    scene.background = background
    hidden.forEach((o) => (o.visible = true))
  }
}
