import type {Dimensions, Offset, Shape} from './document'

// Keep a single generation of editable inputs. Never restore placement IDs,
// arbitrary static overrides or object links from a modeling document.
export type MeshSource = {
  key: string
  document: string
  size: Dimensions
  position: Offset
  rotation: Offset
  scale: Offset
  color?: string
  // M22 stores face roles. Editable sources store all original IDs and the
  // corresponding IDs in the joined mesh, including wires and isolated points.
  elements?: number[]
  roles: number[]
}
export type MeshSources = {parts: MeshSource[]; stamp: number}

export function independent(shape: Shape) {
  return !shape.effects?.some((e) => 'source' in e && e.source)
}

export function validSources(
  value: unknown,
  decode: (document: string) => Shape | undefined,
): value is MeshSources {
  const sources = value as MeshSources
  const vector = (v: Offset) =>
    !!v && Object.keys(v).length === 3 && [v.x, v.y, v.z].every(Number.isFinite)
  if (
    !sources ||
    Object.keys(sources).length !== 2 ||
    !Number.isInteger(sources.stamp) ||
    !Array.isArray(sources.parts) ||
    sources.parts.length < 2 ||
    sources.parts.length > 64
  )
    return false
  const joined = new Set<number>()
  return sources.parts.every((part) => {
    if (
      !part ||
      Object.keys(part).length !==
        (part.color === undefined ? 7 : 8) +
          Number(part.elements !== undefined) ||
      (part.elements === undefined) !==
        (sources.parts[0]?.elements === undefined) ||
      typeof part.key !== 'string' ||
      !part.key ||
      part.key in Object.prototype ||
      (part.color === undefined) !== (sources.parts[0].color === undefined) ||
      typeof part.document !== 'string' ||
      !vector(part.position) ||
      !vector(part.rotation) ||
      !vector(part.scale) ||
      !part.scale.x ||
      !part.scale.y ||
      !part.scale.z ||
      !part.size ||
      Object.keys(part.size).length !== 3 ||
      ![part.size.width, part.size.height, part.size.depth].every(
        (n) => Number.isFinite(n) && n >= 0.001 && n <= 10000,
      ) ||
      (part.color !== undefined &&
        (typeof part.color !== 'string' ||
          !/^#[0-9a-f]{6}$/i.test(part.color))) ||
      !Array.isArray(part.roles) ||
      !part.roles.length ||
      !part.roles.every((n) => Number.isSafeInteger(n) && n >= 0)
    )
      return false
    if (part.elements !== undefined) {
      if (
        !Array.isArray(part.elements) ||
        part.elements.length !== part.roles.length ||
        new Set(part.roles).size !== part.roles.length ||
        part.roles.some((id) => id <= 0 || id >= 0xffffffff)
      )
        return false
      for (const id of part.elements) {
        if (
          !Number.isInteger(id) ||
          id <= 0 ||
          id >= 0xffffffff ||
          joined.has(id)
        )
          return false
        joined.add(id)
      }
    }
    try {
      // Reject nesting before decode recurses into an embedded document.
      if (JSON.parse(part.document).base.sources !== undefined) return false
      const shape = decode(part.document)
      return (
        !!shape &&
        (!!part.elements || (!shape.wires && !shape.editable)) &&
        independent(shape)
      )
    } catch {
      return false
    }
  })
}

// A stale-data check, not an authorization mechanism. Size and rotation are
// checked separately because placement translation can safely be propagated.
export function meshStamp(shape: Shape, parts: MeshSource[]) {
  const text = JSON.stringify([
    shape.editable ?? (shape.kind === 'mesh' && shape.data),
    shape.offset,
    parts,
  ])
  let hash = 2166136261
  for (let i = 0; i < text.length; i++)
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  return hash >>> 0
}

export function translatedSources(
  shape: Shape,
  value: Record<string, unknown>,
  islands: number[][],
  patchStart: number,
  color: string | undefined,
) {
  const sources = shape.sources
  if (
    !sources ||
    shape.effects?.length ||
    sources.stamp !== meshStamp(shape, sources.parts) ||
    sources.parts.length !== islands.length
  )
    return
  const first = sources.parts[0]
  const equal = (a: Offset, b: Offset) =>
    a.x === b.x && a.y === b.y && a.z === b.z
  const size = value.modelingParams as Dimensions
  if (
    !equal(first.rotation, value.rotation as Offset) ||
    !equal(first.scale, value.scale as Offset) ||
    first.size.width !== size.width ||
    first.size.height !== size.height ||
    first.size.depth !== size.depth ||
    (first.color && color !== '#ffffff')
  )
    return
  // Each output must contain exactly the faces of one original object.
  // Partial face selections or additional islands need geometry separation.
  // Separating by selection puts the selected island last. Validate by
  // original patch ranges, leaving the active placement on its original part.
  if (shape.editable) {
    // A partial selection can contain all faces but omit a loose point or
    // shared edge. Require exact IDs before restoring a parameter stack.
    const groups = new Map(
      islands.map((ids) => [Math.min(...ids), new Set(ids)]),
    )
    if (groups.size !== islands.length) return
    for (const {elements} of sources.parts) {
      if (!elements) return
      const group = groups.get(Math.min(...elements))
      if (
        !group ||
        group.size !== elements.length ||
        !elements.every((id) => group.has(id))
      )
        return
    }
  } else {
    const bySource = [...islands].sort((a, b) => a[0] - b[0])
    let start = patchStart
    for (const [i, part] of sources.parts.entries()) {
      const end = start + part.roles.length
      if (
        bySource[i].length !== part.roles.length ||
        bySource[i].some((role) => role < start || role >= end)
      )
        return
      start = end
    }
  }
  const now = value.position as Offset
  return sources.parts.map((part) => ({
    ...part,
    position: {
      x: part.position.x + (now.x - first.position.x),
      y: part.position.y + (now.y - first.position.y),
      z: part.position.z + (now.z - first.position.z),
    },
  }))
}
