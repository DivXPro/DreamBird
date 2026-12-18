import {
  insertPointAfter,
  extendPathPoint,
  nextPointKey,
  serializePathPoints,
  withClosed,
  withoutPoint,
  type PathPointEntry,
  type Vec3Like,
} from '../pathModel'
import {presetPoints, type PathPreset} from '../pathPresets'

export function presetDocument(preset: PathPreset, center: Vec3Like) {
  return serializePathPoints(
    withClosed(
      presetPoints(preset, center).map((position, i) => ({
        key: 'P' + (i + 1),
        position,
      })),
      preset.closed,
    ),
  )
}

export function editPathPoints(
  entries: PathPointEntry[],
  action: 'insert' | 'append' | 'delete',
  key?: string,
) {
  const index = entries.findIndex((e) => e.key === key)
  if (action !== 'append' && index < 0) return
  if (action === 'delete') {
    if (entries.length < 2) return
    const next = withoutPoint(entries, key!)
    return {
      json: serializePathPoints(
        next.length < 3 ? withClosed(next, false) : next,
      ),
      selected: undefined,
    }
  }
  if (entries.length >= 256) return
  const next =
    action === 'insert'
      ? insertPointAfter(entries, key!)
      : [
          ...entries,
          {
            key: nextPointKey(entries),
            position: entries.length
              ? extendPathPoint(entries)
              : {x: 0, y: 0, z: 0},
          },
        ]
  if (next.length !== entries.length + 1) return
  return {
    json: serializePathPoints(next),
    selected: next[action === 'insert' ? index + 1 : entries.length].key,
  }
}
