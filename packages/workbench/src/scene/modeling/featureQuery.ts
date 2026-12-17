import {modifierStack, type Axis, type Shape} from './document'
import {
  bevelStart,
  faceRoles,
  patchStart,
  profileSideStart,
  type Packet,
} from './kernel'
import {referenceBinder} from './references'

export type FeatureQuery = {
  kind: 'face' | 'edge' | 'feature'
  owner?: string
  role?: string
  adjacent?: string
  axis?: Axis
  tag?: string
  cardinality?: 'one' | 'many'
}

export type FeatureMatch = {
  kind: FeatureQuery['kind']
  id: number | string
  owner: string
  role: string
  anchors?: number[]
  refs?: string[]
  selector?: string
  tags?: string[]
  axis?: Axis
  roles?: string[]
}

export type FeatureResult = {
  matches: FeatureMatch[]
  diagnostic?: {
    code: 'noMatch' | 'ambiguous' | 'invalidQuery'
    message: string
  }
}

export function validFeatureQuery(value: unknown): value is FeatureQuery {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const q = value as FeatureQuery
  const name = (s: unknown) =>
    s === undefined || (typeof s === 'string' && s.length <= 128 && !!s.trim())
  return (
    Object.keys(q).every((k) =>
      [
        'kind',
        'owner',
        'role',
        'adjacent',
        'tag',
        'axis',
        'cardinality',
      ].includes(k),
    ) &&
    ['face', 'edge', 'feature'].includes(q.kind) &&
    name(q.owner) &&
    name(q.role) &&
    name(q.adjacent) &&
    name(q.tag) &&
    (q.cardinality === undefined ||
      q.cardinality === 'one' ||
      q.cardinality === 'many') &&
    (q.kind !== 'feature' || q.tag === undefined) &&
    (q.kind === 'edge' || (q.adjacent === undefined && q.axis === undefined)) &&
    (q.axis === undefined || ['X', 'Y', 'Z'].includes(q.axis))
  )
}

function accepts(q: FeatureQuery, m: FeatureMatch) {
  return (
    (!q.owner || q.owner === m.owner) &&
    (!q.role || hasRole(m, q.role)) &&
    (!q.tag || m.tags?.includes(q.tag))
  )
}

function hasRole(m: FeatureMatch, role: string) {
  return m.role === role || (m.owner === 'result' && m.tags?.includes(role))
}

// Modified faces get patch IDs. Recover a jamb only when all four original
// corners survived the same operations and belong to the same opening/copy.
function openingPatch(refs?: string[]) {
  if (refs?.length !== 4) return
  const match = /^(opening\d+):[0-7](\/.*)$/.exec(refs[0])
  if (!match || /:(corner|mid)\b/.test(match[2])) return
  const [, owner, suffix] = match
  const side = ['0246', '1357', '2367', '0145'].findIndex((corners) =>
    [...corners].every((index) => refs.includes(owner + ':' + index + suffix)),
  )
  if (side >= 0) return {owner, role: faceRoles[6 + side]}
}

function geometryMatches(packet: Packet, shape: Shape, q: FeatureQuery) {
  const {positions, indices, triangleToFace, edgeEndpoints, vertexIds} = packet
  const openings =
    shape.kind === 'box' ? shape.openings?.filter((o) => o.enabled) : undefined
  const bind = referenceBinder(packet.editable ? undefined : packet)
  const point = (i: number) => positions.subarray(3 * i, 3 * i + 3)
  // Render corners split across normal and UV seams. Editable IDs also
  // distinguish independent vertices that currently share a position.
  const edgeQuery = q.kind === 'edge'
  const keys: string[] = []
  const key = (i: number) =>
    (keys[i] ??= vertexIds ? String(vertexIds[i]) : point(i).join())
  const pair = (a: string, b: string) => (a < b ? a + '|' + b : b + '|' + a)
  const boundaries = new Map<string, number[]>()
  if (edgeQuery) {
    for (let i = 0; i < edgeEndpoints.length; i += 2)
      boundaries.set(pair(key(edgeEndpoints[i]), key(edgeEndpoints[i + 1])), [])
  }
  // An edge query needs face labels only, except for generated openings
  // whose surviving corners establish the original construction identity.
  const vertices = new Map<number, Map<string, number> | undefined>()
  triangleToFace.forEach((id, i) => {
    let face = vertices.get(id)
    if (!vertices.has(id)) {
      if (!edgeQuery || (openings?.length && id >= patchStart)) face = new Map()
      vertices.set(id, face)
    }
    for (let j = 0; j < 3; j++) {
      const v = indices[3 * i + j]
      const k = key(v)
      face?.set(k, v)
      if (edgeQuery) {
        const next = key(indices[3 * i + ((j + 1) % 3)])
        const sides = boundaries.get(pair(k, next))
        if (sides && !sides.includes(id)) sides.push(id)
      }
    }
  })
  const counts = new Map<string, number>()
  if (!edgeQuery)
    for (const tags of Object.values(packet.tags ?? {}))
      for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)

  const faces = new Map<number, FeatureMatch>()
  for (const [id, points] of vertices) {
    const selection =
      points && bind([...points.values()].flatMap((v) => Array.from(point(v))))
    const tags = packet.tags?.[id]
    let owner: string = shape.kind
    let role: string
    let selector: string | undefined
    if (packet.editable) role = 'face-' + id
    else if (id >= patchStart) {
      const source = openingPatch(selection?.refs)
      owner = source?.owner ?? 'result'
      role = source?.role ?? 'patch-' + (id - patchStart)
      if (!edgeQuery && !selection?.refs)
        selector = tags?.find(
          (t) => /^[a-z][a-z0-9_]{0,47}$/.test(t) && counts.get(t) === 1,
        )
    } else if (id >= bevelStart) {
      owner = 'bevel'
      role = 'bevel-' + (id - bevelStart)
    } else if (id >= profileSideStart) role = 'edge-' + (id - profileSideStart)
    else if (id >= 6) {
      owner = openings?.[Math.floor((id - 6) / 4)]?.id ?? owner
      role = faceRoles[6 + ((id - 6) % 4)]
    } else role = faceRoles[id]
    faces.set(id, {
      kind: 'face',
      id,
      owner,
      role,
      ...(!edgeQuery && selection),
      ...(tags ? {tags: [...tags]} : {}),
      ...(selector ? {selector} : {}),
    })
  }
  if (q.kind === 'face') return [...faces.values()].filter((m) => accepts(q, m))

  const matches: FeatureMatch[] = []
  for (let i = 0; i < edgeEndpoints.length; i += 2) {
    const a = edgeEndpoints[i],
      b = edgeEndpoints[i + 1]
    const sides = boundaries
      .get(pair(key(a), key(b)))!
      .map((id) => faces.get(id)!)
    if (!sides.length) continue
    const roles = sides.map((m) => m.role)
    const tags = [...new Set(sides.flatMap((m) => m.tags ?? []))]
    if (q.tag && !tags.includes(q.tag)) continue
    if (q.owner && !sides.some((m) => m.owner === q.owner)) continue
    if (
      !sides.some(
        (m) =>
          (!q.role || hasRole(m, q.role)) &&
          (!q.adjacent ||
            sides.some((other) => other !== m && hasRole(other, q.adjacent!))),
      )
    )
      continue
    const anchors = [...point(a), ...point(b)]
    const axes = (['X', 'Y', 'Z'] as const).filter(
      (_, j) => anchors[j] !== anchors[j + 3],
    )
    const axis = axes.length === 1 ? axes[0] : undefined
    if (q.axis && q.axis !== axis) continue
    const owner =
      sides.find((m) => m.owner.startsWith('opening'))?.owner ??
      sides.find((m) => m.owner !== shape.kind)?.owner ??
      sides[0].owner
    matches.push({
      kind: 'edge',
      id: i / 2 + 1,
      owner,
      role: roles.join('+'),
      roles,
      tags,
      ...(axis ? {axis} : {}),
      ...bind(anchors),
    })
  }
  return matches
}

export function queryFeatures(
  packet: Packet,
  shape: Shape,
  query: FeatureQuery,
): FeatureResult {
  if (!validFeatureQuery(query))
    return {
      matches: [],
      diagnostic: {
        code: 'invalidQuery',
        message:
          'Use a face, edge or feature query. Only edges accept adjacent or axis. Tags apply to faces and edges.',
      },
    }
  const matches =
    query.kind === 'feature'
      ? modifierStack(shape)
          .filter((m) => m.enabled !== false)
          .map(
            ({id, kind}): FeatureMatch => ({
              kind: 'feature',
              id,
              owner: id,
              role: kind,
            }),
          )
          .filter((m) => accepts(query, m))
      : geometryMatches(packet, shape, query)
  if (!matches.length)
    return {
      matches,
      diagnostic: {
        code: 'noMatch',
        message:
          'No match for ' +
          JSON.stringify(query) +
          '. Check the owner and role on the active shape.',
      },
    }
  if (matches.length > 1 && query.cardinality !== 'many')
    return {
      matches,
      diagnostic: {
        code: 'ambiguous',
        message:
          matches.length +
          ' matches for ' +
          JSON.stringify(query) +
          '. Narrow the filters or set cardinality to many.',
      },
    }
  return {matches}
}
