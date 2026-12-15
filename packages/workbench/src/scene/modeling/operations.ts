import {profile, type Solid, type Opening, type Offset} from './document'
import {bevelStart, profileSideStart} from './kernel'

export type FacePick = {
  point: [number, number, number]
  normal: [number, number, number]
  role: number
}
export type Handle = 'move' | 'width' | 'height'

export function moveOpening(
  cut: Opening,
  kind: Handle,
  dx: number,
  dy: number,
): Opening {
  if (kind === 'move')
    return {
      ...cut,
      centerX: cut.centerX + dx,
      bottom: Math.max(0, cut.bottom + dy),
    }
  return kind === 'width'
    ? {...cut, width: cut.width + 2 * dx}
    : {...cut, height: cut.height + dy}
}

// All distances are relative to the drag start. Moving the local geometry
// avoids rewriting transform keys or changing the object's animation pivot.
export function pushFace(
  solid: Solid,
  {role, normal}: FacePick,
  distance: number,
): Solid {
  if (solid.shape.kind === 'mesh' || distance === 0 || role >= bevelStart)
    return solid
  const {shape} = solid
  const size = {...solid.size}
  const offset: Offset = {x: 0, y: 0, z: 0, ...shape.offset}
  if (shape.kind === 'profile' && role >= profileSideStart) {
    const i = role - profileSideStart
    const points = shape.points.map((p, j) =>
      j === i || j === (i + 1) % shape.points.length
        ? {...p, x: p.x + normal[0] * distance, z: p.z + normal[2] * distance}
        : p,
    )
    return {size: profile(points, size.height).size, shape: {...shape, points}}
  }
  if (role === 4 || role === 5) {
    size.height += distance
    if (role === 5) offset.y -= distance
  }
  if (shape.kind === 'profile') return {size, shape: {...shape, offset}}
  let openings = shape.openings
  if (role === 5)
    openings = openings?.map((c) =>
      c.bottom === 0
        ? {...c, height: c.height + distance}
        : {...c, bottom: c.bottom + distance},
    )
  if (role < 2) {
    size.depth += distance
    offset.z += (normal[2] * distance) / 2
  } else if (role === 2 || role === 3) {
    const dx = (normal[0] * distance) / 2
    size.width += distance
    offset.x += dx
    openings = openings?.map((c) => ({...c, centerX: c.centerX - dx}))
  } else if (role >= 6) {
    const target = openings?.filter((c) => c.enabled)[
      Math.floor((role - 6) / 4)
    ]
    openings = openings?.map((c) => {
      if (c !== target) return c
      switch ((role - 6) % 4) {
        case 0:
        case 1:
          return {
            ...c,
            width: c.width - distance,
            centerX: c.centerX + (normal[0] * distance) / 2,
          }
        case 2:
          return {...c, height: c.height - distance}
        default:
          return {
            ...c,
            bottom: c.bottom + distance,
            height: c.height - distance,
          }
      }
    })
  }
  return {size, shape: {...shape, openings, offset}}
}
