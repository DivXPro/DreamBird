import {onChange} from '@dreamerbird/core'
import type {ISheetObject} from '@dreamerbird/core'
import {privateAPI} from '@dreamerbird/core'
import {getStudio as getStudioInternal} from '@dreamerbird/studio/runtime'
import {useEffect} from 'react'
import {useProjectUserEditing} from './projectUserEditing'

/**
 * 控制点名单本应只做静态覆盖;被误上关键帧后取当前值摊平成静态,阻止
 * 随播放头漂移。只读镜像期间只展示轨道值,绝不把镜像快照回写成静态覆盖。
 */
export function useKeepPointsPropStatic(meta: ISheetObject<{points: string}>) {
  const editing = useProjectUserEditing(meta.address?.projectId)
  useEffect(() => {
    const internal = privateAPI(meta)
    const tracks = internal.template.getMapOfValidSequenceTracks_forStudio()
    let observedTrackId: ReturnType<typeof tracks.getValue>['points']
    const unsubscribeEditing = editing.subscribe(() => {
      if (!editing.readOnly) observedTrackId = tracks.getValue().points
    })
    let cancelled = false
    let untap: (() => void) | undefined
    void getStudioInternal().initialized.then(() => {
      if (cancelled) return
      const flatten = () => {
        const trackId = tracks.getValue().points
        if (trackId === observedTrackId) return
        observedTrackId = trackId
        if (editing.readOnly || typeof trackId !== 'string') return
        getStudioInternal().transaction(({stateEditors}) => {
          stateEditors.coreByProject.historic.sheetsById.sequence.setPrimitivePropAsStatic(
            {
              ...internal.address,
              pathToProp: ['points'],
              value: meta.value.points,
            },
          )
        }, false)
      }
      untap = onChange(tracks, flatten)
    })
    return () => {
      cancelled = true
      untap?.()
      unsubscribeEditing()
    }
  }, [editing, meta])
}
