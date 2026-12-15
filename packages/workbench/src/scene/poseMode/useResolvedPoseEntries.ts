import {useEffect, useMemo, useState} from 'react'
import {getLibrary, useLibraryEntries} from '../assetLibrary/library'
import type {PoseEntry} from '../assetLibrary/types'
import {parsePoseValue} from './poseValue'

type ResolvedPose = PoseEntry & {canonicalId?: string}

export function useResolvedPoseEntries(value: string): PoseEntry[] {
  const entries = useLibraryEntries('pose') as PoseEntry[]
  const parsed = parsePoseValue(value)
  const id = parsed?.kind === 'lib' ? parsed.id : undefined
  const missing =
    id && !entries.some((entry) => entry.id === id) ? id : undefined
  const [resolved, setResolved] = useState<ResolvedPose | undefined>()
  useEffect(() => {
    let cancelled = false
    setResolved(undefined)
    if (missing) {
      void getLibrary()
        .getEntry(missing)
        .then((entry) => {
          if (!cancelled && entry?.kind === 'pose') setResolved(entry)
        })
        .catch(() => {})
    }
    return () => {
      cancelled = true
    }
  }, [missing])
  return useMemo(() => {
    if (!missing || resolved?.id !== missing) return entries
    return [
      ...entries.filter((entry) => entry.id !== resolved.canonicalId),
      resolved,
    ]
  }, [entries, missing, resolved])
}
