import React from 'react'
import {usePrism} from '@dreamerbird/react'
import type {ChodrialElement, ChordialOpts} from './chordialInternals'
import {contextActor, contextStatus} from './contextActor'
import ContextMenu from '@dreamerbird/workbench/uiComponents/simpleContextMenu/ContextMenu/ContextMenu'
import {val} from '@dreamerbird/dataverse'

export const ContextOverlay: React.FC<{}> = () => {
  const s = usePrism(():
    | undefined
    | {
        originalMouseEvent: MouseEvent
        opts: ChordialOpts
        element: ChodrialElement
        canSelect?: () => boolean
      } => {
    const status = val(contextStatus)
    if (!status) return undefined
    const optsFn = val(status.element.atom.pointer.optsFn)
    const opts = optsFn()
    return {...status, opts}
  }, [])

  if (!s) return null

  return (
    <ContextMenu
      items={s.opts.items}
      displayName={s.opts.menuTitle ?? s.opts.title}
      clickPoint={s.originalMouseEvent}
      canSelect={s.canSelect}
      onRequestClose={() => {
        contextActor.send({type: 'requestClose', element: s.element})
      }}
    />
  )
}
