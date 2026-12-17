import type {Dimensions, Offset, Shape} from './document'

// Store child sources outside the embedded document to avoid exponential
// escaping on repeated joins. Never restore placement IDs,
// arbitrary static overrides or object links from a modeling document.
export type MeshSource = {
  key: string
  sourceId?: string
  sources?: MeshSources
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

export const maxSourceDepth = 16
export function sourceDepth(sources?: MeshSources): number {
  return sources
    ? 1 + Math.max(...sources.parts.map((p) => sourceDepth(p.sources)))
    : 0
}

// A nested join inherits its active input's geometry ID. Only leaves
// contribute identities, so A in (A+B)+C is counted once.
export function ambiguousSources(
  parts: MeshSource[],
  seen = new Set<string>(),
): boolean {
  return parts.some(({sourceId, sources}) => {
    const active = sources?.parts[0].sourceId
    if (sources && active)
      return active !== sourceId || ambiguousSources(sources.parts, seen)
    if (!sourceId) return false // Legacy parts only have a positional mapping.
    if (seen.has(sourceId)) return true
    seen.add(sourceId)
    return false
  })
}

export function independent(shape: Shape) {
  return !shape.effects?.some((e) => 'source' in e && e.source)
}

export function validSources(
  value: unknown,
  decode: (document: string) => Shape | undefined,
  depth = 1,
): value is MeshSources {
  const sources = value as MeshSources
  const vector = (v: Offset) =>
    !!v && Object.keys(v).length === 3 && [v.x, v.y, v.z].every(Number.isFinite)
  if (
    depth > maxSourceDepth ||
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
          Number(part.elements !== undefined) +
          Number(part.sourceId !== undefined) +
          Number(part.sources !== undefined) ||
      (part.sourceId !== undefined &&
        (typeof part.sourceId !== 'string' || !part.sourceId)) ||
      (part.sourceId === undefined) !==
        (sources.parts[0]?.sourceId === undefined) ||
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
        (part.sources === undefined ||
          (shape.kind === 'mesh' &&
            !!part.sourceId &&
            validSources(part.sources, decode, depth + 1))) &&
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
    ...(shape.wires || shape.editableSource
      ? [shape.wires, shape.editableSource]
      : []),
  ])
  let hash = 2166136261
  for (let i = 0; i < text.length; i++)
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  return hash >>> 0
}

export type SourceIssue =
  | 'MISSING_SOURCE'
  | 'SOURCE_CHANGED'
  | 'TRANSFORM_CHANGED'
  | 'AMBIGUOUS_SOURCE'
  | 'DOCUMENT_LIMIT'

export function sourceIssue(
  shape: Shape,
  value: Record<string, unknown>,
  color: string | undefined,
): SourceIssue | undefined {
  const sources = shape.sources
  if (!sources) return 'MISSING_SOURCE'
  const {parts} = sources
  if (shape.effects?.length || sources.stamp !== meshStamp(shape, parts))
    return 'SOURCE_CHANGED'
  const first = parts[0]
  if (ambiguousSources(parts)) return 'AMBIGUOUS_SOURCE'
  const equal = (a: Offset, b: Offset) =>
    !!b && a.x === b.x && a.y === b.y && a.z === b.z
  const size = value.modelingParams as Dimensions
  if (
    !equal(first.rotation, value.rotation as Offset) ||
    !equal(first.scale, value.scale as Offset) ||
    first.size.width !== size.width ||
    first.size.height !== size.height ||
    first.size.depth !== size.depth ||
    (first.color && color !== '#ffffff')
  )
    return 'TRANSFORM_CHANGED'
  // A source may itself contain many disconnected islands. For an exact
  // one-level split, verify coverage against the complete control mesh.
  if (shape.editable) {
    const {vertices, edges, faces} = shape.editable
    const ids = new Set(parts.flatMap((p) => p.elements ?? []))
    if (
      ids.size !== vertices.length + edges.length + faces.length ||
      ![...vertices, ...edges, ...faces].every((e) => ids.has(e.id))
    )
      return 'MISSING_SOURCE'
  } else if (
    shape.kind !== 'mesh' ||
    first.elements ||
    shape.data[2].length !== parts.reduce((n, p) => n + p.roles.length, 0)
  )
    return 'MISSING_SOURCE'
}

export function translatedSources(
  shape: Shape,
  value: Record<string, unknown>,
  islands: number[][] | undefined,
  patchStart: number,
  color: string | undefined,
) {
  const sources = shape.sources
  if (!sources || sourceIssue(shape, value, color)) return
  const first = sources.parts[0]
  if (islands) {
    if (sources.parts.length !== islands.length) return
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
