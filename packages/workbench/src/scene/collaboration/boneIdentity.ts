import {Matrix4, PropertyBinding, Quaternion, Vector3} from 'three'
import type {PoseEntry} from '../assetLibrary/types'
import {hashString} from '../assetLibrary/hash'
import {ensure, identifier, tuple} from './domainPipe'

type Node = {
  name?: string
  children?: number[]
  translation?: number[]
  rotation?: number[]
  scale?: number[]
  matrix?: number[]
}
type Graph = {
  nodes: Node[]
  scenes: {nodes: number[]; name?: string}[]
  scene?: number
  skins?: {joints: number[]}[]
  animations?: {channels: {target: {node: number}}[]}[]
}

// Bind by GLTFParser's node association, not the loader's traversal-dependent
// name suffix. Preserve unambiguous legacy track and pose names.
export function jointBindings(doc: Graph) {
  const used = new Set<string>()
  const labels = doc.nodes.map((n) =>
    PropertyBinding.sanitizeNodeName(n.name || ''),
  )
  const duplicate = new Set<string>()
  const sceneName = doc.scenes[doc.scene ?? 0].name
  if (sceneName) used.add(PropertyBinding.sanitizeNodeName(sceneName))
  for (const label of labels) {
    if (used.has(label)) duplicate.add(label)
    used.add(label)
  }
  const result = new Map<number, string>()
  for (const node of new Set(doc.skins?.flatMap((s) => s.joints))) {
    ensure(Number.isSafeInteger(node) && doc.nodes[node], 'Invalid joint node')
    let label = labels[node]
    if (!identifier(label) || duplicate.has(label)) {
      label = '__joint_' + node
      while (used.has(label)) label += '_'
      used.add(label)
    }
    result.set(node, label)
  }
  return result
}
export function modelBoneNames(doc: Graph) {
  return Array.from(jointBindings(doc).values())
}

export type BoneIdentity = {
  id: string
  name: string
  binding: string
  node: number
  path: string
  parent: string | null
  topology: string
  semantic: string
  ambiguousPath: boolean
  required: boolean
  rotation: number[]
  position: number[]
  scale: number[]
  parentRotation: number[]
  parentScale: number[]
}
export type Skeleton = {id: string; bones: BoneIdentity[]}

function semantic(label: string) {
  const key = label
    .toLowerCase()
    .replace(/^mixamorig\d*[:_]?/, '')
    .replace(/[^a-z0-9]/g, '')
  const side =
    key.match(/^(left|right)/)?.[1] ??
    (/[._ -]l$/i.test(label) ? 'left' : /[._ -]r$/i.test(label) ? 'right' : '')
  const part = /[._ -][lr]$/i.test(label)
    ? key.slice(0, -1)
    : key.replace(/^(left|right)/, '')
  const aliases: Record<string, string> = {
    pelvis: 'hips',
    hip: 'hips',
    thigh: 'upleg',
    upperleg: 'upleg',
    calf: 'leg',
    shin: 'leg',
    lowerleg: 'leg',
    upperarm: 'arm',
    lowerarm: 'forearm',
    wrist: 'hand',
    ankle: 'foot',
    clavicle: 'shoulder',
  }
  return side + (Object.hasOwn(aliases, part) ? aliases[part] : part)
}

// IDs exclude asset digests, node indices, mesh wrappers and child ordering.
// Equal sibling labels need an occurrence discriminator; those paths never
// qualify for automatic matching or migration on their own.
function finish(bones: BoneIdentity[]): Skeleton {
  ensure(
    bones.length > 0 &&
      bones.length <= 1024 &&
      new Set(bones.map((b) => b.id)).size === bones.length,
    'Invalid skeleton size or duplicate ID',
  )
  const children = new Map<string, string[]>()
  for (const bone of [...bones].reverse()) {
    bone.topology = hashString(
      JSON.stringify(children.get(bone.id)?.sort() ?? []),
    )
    if (bone.parent) {
      const siblings = children.get(bone.parent) ?? []
      siblings.push(bone.topology)
      children.set(bone.parent, siblings)
    }
  }
  return {
    id: 'skeleton-' + hashString(JSON.stringify(bones.map((b) => b.id).sort())),
    bones,
  }
}

export function glbSkeleton(doc: Graph, animation: boolean): Skeleton {
  const bindings = jointBindings(doc)
  const required = new Set(
    doc.animations?.[0]?.channels.map((c) => c.target.node),
  )
  const bones: BoneIdentity[] = []
  const occurrences = new Map<string, number>()
  const counts = new Map<string, number>()
  const keys: string[] = []
  function visit(
    node: number,
    parent: BoneIdentity | undefined,
    world: Matrix4,
  ) {
    const def = doc.nodes[node]
    const p = new Vector3(),
      q = new Quaternion(),
      s = new Vector3(1, 1, 1)
    const local = new Matrix4()
    if (def.matrix) local.fromArray(tuple(def.matrix, 16)).decompose(p, q, s)
    else {
      if (def.translation) p.fromArray(tuple(def.translation, 3))
      if (def.rotation) q.fromArray(tuple(def.rotation, 4))
      if (def.scale) s.fromArray(tuple(def.scale, 3))
      local.compose(p, q, s)
    }
    const next = world.clone().multiply(local)
    ensure(
      Math.abs(q.length() - 1) < 1e-4 &&
        next.elements.every(Number.isFinite) &&
        Math.abs(next.determinant()) > 1e-18,
      'Invalid skeleton rest transform',
    )
    if (
      bindings.has(node) ||
      (animation &&
        (required.has(node) || (!bindings.size && def.name !== 'AnimationRig')))
    ) {
      const name = def.name || ''
      ensure(name.length <= 256, 'Invalid joint label')
      const key = JSON.stringify([parent?.id, name])
      const ordinal = occurrences.get(key) ?? 0
      occurrences.set(key, ordinal + 1)
      keys.push(key)
      const id = 'bone-' + hashString(JSON.stringify([key, ordinal]))
      const rotation = new Quaternion(),
        scale = new Vector3()
      world.decompose(new Vector3(), rotation, scale)
      parent = {
        id,
        node,
        name,
        path:
          (parent?.path ?? '') +
          '/' +
          (name || '#') +
          (ordinal ? '[' + ordinal + ']' : ''),
        binding: animation ? 'joint_' + node : bindings.get(node)!,
        topology: '',
        semantic: semantic(name),
        parent: parent?.id ?? null,
        ambiguousPath: !name,
        required: !animation || required.has(node),
        rotation: q.normalize().toArray(),
        position: p.toArray(),
        scale: s.toArray(),
        parentRotation: rotation.normalize().toArray(),
        parentScale: scale.toArray(),
      }
      counts.set(id, bones.length)
      bones.push(parent)
      ensure(
        bones.length <= 1024 && parent.path.length <= 4096,
        'Skeleton too large',
      )
    }
    for (const child of def.children ?? []) visit(child, parent, next)
  }
  for (const node of doc.scenes[doc.scene ?? 0].nodes)
    visit(node, undefined, new Matrix4())
  for (const [i, bone] of bones.entries()) {
    bone.ambiguousPath ||=
      occurrences.get(keys[i])! > 1 ||
      !!(bone.parent && bones[counts.get(bone.parent)!].ambiguousPath)
  }
  ensure(
    animation
      ? bones.filter((b) => b.required).length === required.size
      : bindings.size === bones.length,
    'Unreachable joint',
  )
  return finish(bones)
}

export function poseSkeleton(entry: PoseEntry): Skeleton {
  const rest =
    entry.coordinateSystem?.space === 'skeleton'
      ? entry.coordinateSystem.bones
      : undefined
  const names = Array.from(
    new Set([...Object.keys(rest ?? {}), ...Object.keys(entry.bones)]),
  ).sort()
  const bones = new Map<string, BoneIdentity>()
  const visiting = new Set<string>()
  function add(name: string): BoneIdentity {
    const previous = bones.get(name)
    if (previous) return previous
    ensure(
      identifier(name) && !visiting.has(name) && visiting.size < 256,
      'Invalid pose hierarchy',
    )
    visiting.add(name)
    const transform = rest?.[name]
    if (rest)
      ensure(
        transform &&
          Math.abs(Math.hypot(...transform.rotation) - 1) < 1e-4 &&
          Math.abs(Math.hypot(...transform.parentRotation) - 1) < 1e-4,
        'Missing or invalid pose rest transform',
      )
    const parent = transform?.parent ? add(transform.parent) : undefined
    const key = JSON.stringify([parent?.id, name])
    const bone: BoneIdentity = {
      id: 'bone-' + hashString(JSON.stringify([key, 0])),
      node: names.indexOf(name),
      name,
      binding: name,
      path: (parent?.path ?? '') + '/' + name,
      parent: parent?.id ?? null,
      semantic: semantic(name),
      topology: '',
      ambiguousPath: false,
      required: Object.hasOwn(entry.bones, name),
      rotation: transform?.rotation ?? [0, 0, 0, 1],
      position: transform?.position ?? [0, 0, 0],
      scale: [1, 1, 1],
      parentRotation: transform?.parentRotation ?? [0, 0, 0, 1],
      parentScale: [1, 1, 1],
    }
    bones.set(name, bone)
    visiting.delete(name)
    return bone
  }
  for (const name of names) add(name)
  return finish([...bones.values()])
}
