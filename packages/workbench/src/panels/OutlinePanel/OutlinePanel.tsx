import React, {useEffect, useLayoutEffect, useRef, useState} from 'react'
import styled from 'styled-components'
import {panelZIndexes} from '@dreamerbird/workbench/panels/BasePanel/common'
import ProjectsList from './ProjectsList/ProjectsList'
import {useVal} from '@dreamerbird/react'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import useHotspot from '@dreamerbird/workbench/uiComponents/useHotspot'
import {Atom, prism, val} from '@dreamerbird/dataverse'
import {pointerEventsAutoInNormalMode} from '@dreamerbird/workbench/css'
import {useT} from '@dreamerbird/workbench/i18n'
import {PersistenceStatusBanner} from '@dreamerbird/workbench/uiComponents/PersistenceStatusBanner'
import {timelineSheet} from '@dreamerbird/workbench/selectors'
import {collapsedTimelineHeight} from '@dreamerbird/workbench/panels/SequenceEditorPanel/TransportBar'

const headerHeight = `44px`
export const outlineContentId = 'theatre-outline-content'

const Container = styled.div<{
  $pin: boolean
  $dockTop?: number
}>`
  ${pointerEventsAutoInNormalMode};
  background-color: var(--theatre-panel-bg-95);
  border: 1px solid var(--theatre-panel-border);
  border-radius: var(--theatre-panel-radius);
  position: absolute;
  left: 12px;
  width: min(220px, 29vw);
  z-index: ${panelZIndexes.outlinePanel};

  --outliner-top: calc(${headerHeight} + 8px);
  top: var(--outliner-top);
  height: fit-content;
  --outliner-available-height: ${({$dockTop}) =>
    $dockTop === undefined
      ? `max(0px, calc(100% - var(--outliner-top) - ${collapsedTimelineHeight} - 12px))`
      : `max(0px, calc(${$dockTop - 12}px - var(--outliner-top)))`};
  max-height: var(--outliner-available-height);
  overflow-y: scroll;
  overflow-x: hidden;
  padding: 0 5px 5px;
  box-sizing: border-box;
  user-select: none;

  &::-webkit-scrollbar {
    display: none;
  }

  scrollbar-width: none;

  display: ${({$pin}) => ($pin ? 'block' : 'none')};

  &:hover {
    display: block;
  }

  @media (max-width: 859px) {
    --outliner-top: 94px;
  }
`

const Content = styled.div`
  // Create a small buffer on the bottom to aid selecting the bottom item in a long, scrolling list
  &::after {
    content: '';
    display: block;
    height: 20px;
  }
`

const TreeViewport = styled.div`
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
`

const TreeContents = styled.div`
  width: max-content;
  min-width: 100%;
`

const ScrollTrack = styled.div`
  position: sticky;
  bottom: 0;
  z-index: 2;
  height: 10px;
  touch-action: none;
`

const ScrollThumb = styled.div`
  ${pointerEventsAutoInNormalMode};
  position: absolute;
  top: 2px;
  height: 6px;
  border-radius: 3px;
  background: var(--theatre-ui-secondary, #929a97);
  cursor: pointer;
  touch-action: none;
`

function OutlineTree({label}: {label: string}) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const contentsRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{start: number; scroll: number} | null>(null)
  const [scroll, setScroll] = useState({width: 0, content: 0, left: 0})

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    const contents = contentsRef.current
    if (!viewport || !contents) return
    const update = () =>
      setScroll({
        width: viewport.clientWidth,
        content: viewport.scrollWidth,
        left: viewport.scrollLeft,
      })
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(viewport)
    observer?.observe(contents)
    if (!observer) window.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    update()
    return () => {
      observer?.disconnect()
      if (!observer) window.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
    }
  }, [])

  const maxScroll = Math.max(0, scroll.content - scroll.width)
  const thumbWidth = Math.min(
    scroll.width,
    Math.max(24, (scroll.width * scroll.width) / (scroll.content || 1)),
  )
  const travel = scroll.width - thumbWidth
  const thumbLeft = maxScroll > 0 ? (scroll.left / maxScroll) * travel : 0

  return (
    <>
      <TreeViewport ref={viewportRef} id="theatre-outline-tree">
        <TreeContents ref={contentsRef}>
          <ProjectsList />
        </TreeContents>
      </TreeViewport>
      {maxScroll > 0 && (
        <ScrollTrack>
          <ScrollThumb
            role="scrollbar"
            aria-label={label}
            aria-controls="theatre-outline-tree"
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={maxScroll}
            aria-valuenow={Math.round(scroll.left)}
            tabIndex={0}
            style={{width: thumbWidth, left: thumbLeft}}
            onPointerDown={(event) => {
              dragRef.current = {
                start: event.clientX,
                scroll: viewportRef.current?.scrollLeft ?? 0,
              }
              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onPointerMove={(event) => {
              if (!dragRef.current || !viewportRef.current || travel <= 0)
                return
              viewportRef.current.scrollLeft =
                dragRef.current.scroll +
                ((event.clientX - dragRef.current.start) / travel) * maxScroll
            }}
            onPointerUp={() => {
              dragRef.current = null
            }}
            onPointerCancel={() => {
              dragRef.current = null
            }}
            onKeyDown={(event) => {
              if (!viewportRef.current) return
              if (event.key === 'ArrowRight')
                viewportRef.current.scrollLeft += 40
              else if (event.key === 'ArrowLeft')
                viewportRef.current.scrollLeft -= 40
              else if (event.key === 'Home') viewportRef.current.scrollLeft = 0
              else if (event.key === 'End')
                viewportRef.current.scrollLeft = maxScroll
              else return
              event.preventDefault()
            }}
          />
        </ScrollTrack>
      )}
    </>
  )
}

const SceneName = styled.div`
  display: none;
`

const Header = styled.div`
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  min-height: 35px;
  margin: 0 -5px 5px;
  padding: 0 10px;
  color: var(--theatre-text-primary);
  font-weight: 600;
  background: var(--theatre-panel-bg-95);
  border-bottom: 1px solid var(--theatre-panel-border);
`

const OutlinePanel: React.FC<{
  sequenceDockTop?: number
  collapsed?: boolean
}> = ({sequenceDockTop, collapsed = false}) => {
  const t = useT()
  const pin = useVal(getWorkbench().atomP.ahistoric.pinOutline) ?? true
  const show = useVal(shouldShowOutlineD)
  const active = useHotspot('left')
  const hidden = useVal(
    getWorkbench().ephemeralAtom.pointer.hiddenPanels.outline,
  )
  const logoHidden = useVal(
    getWorkbench().ephemeralAtom.pointer.leftStripHidden,
  )
  const sceneName =
    useVal(timelineSheet)?.address.sheetId ?? t('workspace.objects')

  useLayoutEffect(() => {
    isOutlinePanelHotspotActiveB.set(active)
  }, [active])

  // cleanup
  useEffect(() => {
    return () => {
      isOutlinePanelHoveredB.set(false)
      isOutlinePanelHotspotActiveB.set(false)
    }
  }, [])

  if (hidden) return null

  return (
    <Container
      className="cs-studio-outline"
      data-cs-outline-visible={pin || show ? '' : undefined}
      role="region"
      aria-label={t('workspace.objects')}
      $pin={pin || show}
      $dockTop={sequenceDockTop}
      onMouseEnter={() => {
        isOutlinePanelHoveredB.set(true)
      }}
      onMouseLeave={() => {
        isOutlinePanelHoveredB.set(false)
      }}
    >
      <SceneName
        className="cs-studio-outline-title"
        data-cs-outline-logo={logoHidden ? undefined : ''}
        title={sceneName}
      >
        {sceneName}
      </SceneName>
      <Content
        className="cs-studio-outline-content"
        id={outlineContentId}
        hidden={collapsed}
      >
        <Header>{t('workspace.objects')}</Header>
        <PersistenceStatusBanner />
        <OutlineTree label={t('workspace.objects')} />
      </Content>
    </Container>
  )
}

export default OutlinePanel

const isOutlinePanelHotspotActiveB = new Atom<boolean>(false)
const isOutlinePanelHoveredB = new Atom<boolean>(false)

export const shouldShowOutlineD = prism<boolean>(() => {
  const isHovered = val(isOutlinePanelHoveredB.prism)
  const isHotspotActive = val(isOutlinePanelHotspotActiveB.prism)

  return isHovered || isHotspotActive
})
