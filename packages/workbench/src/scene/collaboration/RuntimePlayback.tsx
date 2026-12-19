import {onChange, type ISheet, type ISheetObject} from '@dreamerbird/core'
import {useVal} from '@dreamerbird/react'
import {useFrame, useThree} from '@react-three/fiber'
import {useLayoutEffect, useMemo, useRef} from 'react'
import type {Object3D} from 'three'
import type {PlacementEntry, getRegistry} from '../PlacementManager'
import {getExportAnimationTime} from '../videoExport/exportAnimationClock'
import {readRuntimePlayback, sampleRuntime} from './runtimeExtensions'

/** A render-only layer. Never writes sampled transforms back to Theatre. */
export function RuntimePlayback({
  sheet,
  registry,
  entries,
  targets,
}: {
  sheet: ISheet
  registry: ReturnType<typeof getRegistry>
  entries: PlacementEntry[]
  targets: () => Array<[ISheetObject<any>, Object3D]>
}) {
  const raw = useVal(registry.props.runtime)
  const recordings = useMemo(() => readRuntimePlayback(raw), [raw])
  const invalidate = useThree((state) => state.invalidate)
  const cleanup = useRef<Array<() => void>>([])
  const restore = () => {
    for (const fn of cleanup.current) fn()
    cleanup.current = []
  }
  useLayoutEffect(() => {
    if (!recordings.length) return
    const stop = onChange(sheet.sequence.pointer.position, () => invalidate())
    invalidate()
    return () => {
      stop()
      restore()
      invalidate()
    }
  }, [sheet, recordings, invalidate])
  // Restore before placement evaluation. Sample after animation but before contacts.
  useFrame(restore, -2.1)
  useFrame(() => {
    if (!recordings.length) return
    const seconds = getExportAnimationTime() ?? sheet.sequence.position
    const nodes = new Map<string, Object3D>()
    for (const [obj, node] of targets())
      if (obj.sheet === sheet) nodes.set(obj.address.objectKey, node)
    for (const r of recordings) {
      const value = sampleRuntime(r, seconds)
      if (value === undefined) continue
      const entry = entries.find(
        (e) => (e.procedural?.uid ?? e.uid) === r.target,
      )
      const node = entry && nodes.get(entry.key)
      if (!node) continue
      const [group, axis] = r.property.split('.') as [
        'position' | 'rotation' | 'scale',
        'x' | 'y' | 'z',
      ]
      const target = node[group]
      const original = target[axis]
      target[axis] = value
      cleanup.current.push(() => {
        if (target[axis] === value) target[axis] = original
      })
    }
  }, -1.95)
  return null
}
