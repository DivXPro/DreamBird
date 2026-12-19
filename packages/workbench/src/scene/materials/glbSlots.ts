import {PropertyBinding} from 'three'
import {slotKey} from './slotHash'

type ModelDocument = {
  scene?: number
  scenes: {name?: string; nodes: number[]}[]
  nodes: {
    name?: string
    mesh?: number
    children?: number[]
    camera?: number
    extensions?: Record<string, unknown>
  }[]
  meshes: {name?: string; primitives: {mode?: number}[]}[]
  skins?: {joints: number[]}[]
}

// Mirror GLTFLoader's scene traversal. A primitive becomes one Mesh with
// one material. A multi-primitive mesh becomes a Group of Mesh children.
// Source geometry is never decoded just to authorize a material edit.
export function glbSlots(doc: ModelDocument) {
  const scene = doc.scenes[doc.scene ?? 0]
  const joints = new Set(doc.skins?.flatMap((s) => s.joints))
  const names = new Map<string, number>()
  const unique = (name: string) => {
    if (name.length > 1024) throw new Error('Invalid model label')
    const base = PropertyBinding.sanitizeNodeName(name)
    const n = names.get(base) ?? 0
    names.set(base, n + 1)
    return n ? base + '_' + n : base
  }
  if (scene.name) unique(scene.name)
  const uses = new Map<number, number>()
  for (const node of doc.nodes)
    if (node.mesh !== undefined)
      uses.set(node.mesh, (uses.get(node.mesh) ?? 0) + 1)
  const meshes = new Map<number, string[]>()
  const instances = new Map<number, number>()
  const slots: string[] = []
  const seen = new Set<number>()
  const labels = new Map<number, string>()
  function reserve(i: number) {
    if (seen.has(i)) throw new Error('Invalid model hierarchy')
    seen.add(i)
    const node = doc.nodes[i]
    if (node.name) labels.set(i, unique(node.name))
    for (const child of node.children ?? []) reserve(child)
  }
  for (const root of scene.nodes) reserve(root)
  function visit(i: number, path: string) {
    const node = doc.nodes[i]
    const attachments =
      Number(node.camera !== undefined) +
      Number(!!node.extensions?.KHR_lights_punctual)
    let offset = joints.has(i) || attachments > 1 ? attachments : 0
    if (node.mesh !== undefined) {
      const index = node.mesh
      const mesh = doc.meshes[index]
      const group = mesh.primitives.length > 1
      if (
        mesh.primitives.length > 256 ||
        mesh.primitives.length + slots.length > 256
      )
        throw new Error('Too many material slots')
      const wrapped = joints.has(i) || attachments > 0
      const prefix = wrapped ? path + '/0' : path
      const instance = instances.get(index) ?? 0
      instances.set(index, instance + 1)
      let labelsForMesh = meshes.get(index)
      if (!labelsForMesh) {
        labelsForMesh = mesh.primitives.map(() =>
          unique(mesh.name || 'mesh_' + index),
        )
        meshes.set(index, labelsForMesh)
      }
      if (group || wrapped)
        offset = wrapped ? 1 + attachments : mesh.primitives.length
      mesh.primitives.forEach(({mode = 4}, j) => {
        if (mode < 4 || mode > 6) return
        const id = (group ? prefix + '/' + j : prefix) + ':0'
        const label = labelsForMesh![j]
        const meshName = group
          ? label
          : (!wrapped && labels.get(i)) ||
            ((uses.get(index) ?? 0) > 1
              ? label + '_instance_' + instance
              : label)
        slots.push(slotKey(id, meshName))
      })
    }
    node.children?.forEach((child, k) =>
      visit(child, path + '/' + (k + offset)),
    )
  }
  scene.nodes.forEach((root, i) => visit(root, String(i)))
  return slots
}
