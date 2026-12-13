import type {ISheetObject} from '@dreamerbird/core'
import {Atom} from '@dreamerbird/dataverse'
import type {ReactNode} from 'react'
import {useLayoutEffect, useState} from 'react'
import {createPortal} from 'react-dom'

type Panel = {
  title: Pick<ISheetObject, 'address'> | string
  subtitle: string
  mount: (element: HTMLDivElement | null) => void
}

export const detailPanelView = new Atom<Panel | null>(null)

export function DetailPanelPortal({
  title,
  subtitle,
  children,
}: Pick<Panel, 'title' | 'subtitle'> & {children: ReactNode}) {
  const [host, mount] = useState<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const view = {title, subtitle, mount}
    detailPanelView.set(view)
    return () => {
      if (detailPanelView.get() === view) detailPanelView.set(null)
    }
  }, [title, subtitle])
  return host && createPortal(children, host)
}
