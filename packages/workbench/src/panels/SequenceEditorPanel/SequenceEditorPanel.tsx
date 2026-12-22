import SelectedKeyframeSidebar, {
  hasSelectedKeyframes,
} from './selectedKeyframeSidebar'
import {timelineCreation} from './sharedTimelineEditor'
import {usePanelInteraction} from '@dreamerbird/workbench/panels/usePanelInteraction'
import {outlineSelection, timelineSheet} from '@dreamerbird/workbench/selectors'
import {usePrism, useVal} from '@dreamerbird/react'
import {valToAtom} from '@dreamerbird/utils/valToAtom'
import {prism, val} from '@dreamerbird/dataverse'
import React, {useEffect, useLayoutEffect, useState} from 'react'
import styled, {css} from 'styled-components'

import DopeSheet from './DopeSheet/DopeSheet'
import GraphEditor from './GraphEditor/GraphEditor'
import type {PanelDims} from './layout/layout'
import {sequenceEditorPanelLayout} from './layout/layout'
import RightOverlay from './RightOverlay/RightOverlay'
import BasePanel, {
  usePanel,
} from '@dreamerbird/workbench/panels/BasePanel/BasePanel'
import type {PanelPosition} from '@dreamerbird/core/types/private'
import PanelWrapper from '@dreamerbird/workbench/panels/BasePanel/PanelWrapper'
import FrameStampPositionProvider from './FrameStampPositionProvider'
import TransportBar, {transportBarHeight} from './TransportBar'
import {timelineView} from './timelineView'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import type Sheet from '@dreamerbird/core/sheets/Sheet'
import GraphEditorToggle from './GraphEditorToggle'
import {panelZIndexes} from '@dreamerbird/workbench/panels/BasePanel/common'
import {usePresenceListenersOnRootElement} from '@dreamerbird/workbench/uiComponents/usePresence'
import {pointerEventsAutoInNormalMode} from '@dreamerbird/workbench/css'
import type {UIPanelId} from '@dreamerbird/core/types/private'
import {__private} from '@dreamerbird/core'
import {useT} from '@dreamerbird/workbench/i18n'
import {useProjectReadOnly} from '@dreamerbird/workbench/projectUserEditing'
import {
  additionalRowCountsAsTrack,
  getAdditionalSequenceRows,
  getSequenceEditorView,
  onRevealAdditionalSequenceRows,
} from './additionalRows'
import {
  type SafeAreaInsets,
  timelineSafeArea,
  useSafeAreaInsets,
} from './safeArea'
const {isSheetObject} = __private.instanceTypes

const dockChrome = css`
  z-index: ${panelZIndexes.sequenceEditorPanel};
  background: var(--theatre-panel-bg-95);
  box-shadow: 0 -1px var(--theatre-panel-border);
`

const Container = styled(PanelWrapper)`
  ${dockChrome};
`

const LeftBackground = styled.div`
  background-color: var(--theatre-panel-bg-99);
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  z-index: -1;
  pointer-events: none;
`

// 工具条之下是原布局的全部内容:内部组件都按绝对定位排,套一层偏移容器
// 就不用动 tree/layout 里那套纵向坐标
const ContentBody = styled.div<{
  $sidebarWidth: number
  $offset?: number
}>`
  position: absolute;
  left: 0;
  right: 0;
  bottom: ${timelineSafeArea.bottom};
  top: ${({$offset = transportBarHeight}) => $offset}px;
  box-sizing: border-box;
  padding-left: ${timelineSafeArea.left};
  padding-right: ${timelineSafeArea.right};
  overflow: clip;
  display: grid;
  grid-template-columns: minmax(0, 1fr) ${({$sidebarWidth}) => $sidebarWidth}px;
`

const TimelineArea = styled.div`
  & .cs-strip-row-header[data-active],
  & .cs-strip-row-track[data-active] {
    background-color: rgba(92, 190, 155, 0.12);
  }

  position: relative;
  min-width: 0;
  min-height: 0;
`

const EmptyTimelineHint = styled.p`
  position: absolute;
  top: 50%;
  right: 0;
  transform: translateY(-50%);
  margin: 0;
  padding-inline: 12px;
  color: var(--theatre-ui-muted, #9b9b9b);
  font-size: 12px;
  line-height: 1.4;
  text-align: center;
  pointer-events: none;
`

const EditorTimelineArea = styled(TimelineArea)`
  overflow: auto;
  overscroll-behavior: contain;
  background: var(--theatre-panel-bg-99);
`

const TimelineSidebar = styled.aside`
  font-size: var(--cs-label-size, 12px);
  color: var(--theatre-text-primary);
  & [data-animation-track-properties],
  & [data-timeline-create] > header,
  & .timeline-keyframe-sidebar > strong {
    position: sticky;
    top: 0;
    z-index: 3;
    display: grid;
    gap: 6px;
    background: var(--theatre-panel-bg, #202325);
    padding: 6px 12px;
    border-bottom: 1px solid var(--theatre-panel-border);
  }
  & [data-animation-track-properties] > header,
  & [data-timeline-create] > header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 26px;
  }
  && [data-studio-strip-properties] > header,
  && [data-animation-track-properties] > header {
    position: static;
  }
  && [data-animation-track-properties] > header {
    padding: 0;
    border: 0;
    background: transparent;
  }
  & .track-options:not([hidden]) {
    display: grid;
    gap: 6px;
  }
  & .track-toggle {
    display: flex;
    gap: 6px;
    align-items: center;
    font: inherit;
    color: inherit;
    border: 0;
    background: transparent;
    padding: 0;
    width: 18px;
    height: 26px;
  }
  & .track-toggle span {
    width: 12px;
    font-size: 16px;
  }
  & .track-options > label,
  & .timeline-keyframe-sidebar__fields label {
    display: grid;
    grid-template-columns: minmax(0, 38fr) minmax(0, 62fr);
    gap: 6px;
    align-items: center;
  }
  & .timeline-keyframe-sidebar__frame,
  & .timeline-keyframe-sidebar__fields {
    display: grid;
    gap: 6px;
    grid-template-columns: minmax(0, 1fr);
  }
  & .timeline-keyframe-sidebar__frame {
    padding: 10px 12px;
    border-bottom: 1px solid var(--theatre-panel-border);
  }
  & .timeline-keyframe-sidebar__frame > span {
    overflow-wrap: anywhere;
  }
  & .timeline-keyframe-sidebar :is(button, select, input),
  & [data-timeline-create] > header button,
  & [data-animation-track-properties] select {
    box-sizing: border-box;
    color: inherit;
    background: var(--theatre-input-bg, #303132);
    font: inherit;
    border: 1px solid var(--theatre-panel-border);
    height: 26px;
    min-width: 0;
    border-radius: 4px;
    padding: 0 6px;
  }
  & .timeline-keyframe-sidebar > button {
    margin: 8px 12px;
  }
  & button {
    cursor: pointer;
  }
  & [data-timeline-create] > header button {
    width: 26px;
  }
  &[hidden] {
    display: none;
  }
  min-width: 0;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  background: var(--theatre-panel-bg-99);
  border-left: 1px solid var(--theatre-panel-border, #555);
`

// 收拢后的停靠条:贴屏幕底边撑满,只剩一行工具条
const CollapsedDock = styled.div`
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding-bottom: ${timelineSafeArea.bottom};
  overflow: clip;
  ${dockChrome};
  ${pointerEventsAutoInNormalMode};
`

export const zIndexes = (() => {
  const s = {
    rightBackground: 0,
    scrollableArea: 0,
    rightOverlay: 0,
    lengthIndicatorCover: 0,
    lengthIndicatorStrip: 0,
    playhead: 0,
    currentFrameStamp: 0,
    marker: 0,
    horizontalScrollbar: 0,
  }

  // sort the z-indexes
  let i = -1
  for (const key of Object.keys(s)) {
    s[key] = i
    i++
  }

  return s
})()

const defaultPosition: PanelPosition = {
  edges: {
    left: {from: 'screenLeft', distance: 0},
    right: {from: 'screenRight', distance: 0},
    top: {from: 'screenBottom', distance: 0.4},
    bottom: {from: 'screenBottom', distance: 0},
  },
}

const minDims = {width: 800, height: 200}

/** 场景里是否已有任何关键帧轨道(与时间轴树的口径一致:不含 hideFromOutline
 *  的纯数据对象)——一条都没有时,时间轴默认收拢成一行工具条 */
function useHasAnyTracks(sheet: Sheet | undefined): boolean {
  return usePrism(() => {
    if (!sheet) return false
    for (const obj of Object.values(val(sheet.objectsP))) {
      if (!obj || obj.template.hideFromOutline) continue
      const trackSetups = val(
        obj.template.getMapOfValidSequenceTracks_forStudio(),
      )
      if (Object.keys(trackSetups).length > 0) return true
      if (
        getAdditionalSequenceRows(obj.publicApi).some(
          additionalRowCountsAsTrack,
        )
      )
        return true
    }
    return false
  }, [sheet])
}

function selectedRows(sheet: Sheet) {
  if (val(timelineView(sheet).pointer.keyframesOnly)) return []
  const selected = outlineSelection
    .getValue()
    .find(
      (item): item is SheetObject =>
        isSheetObject(item) && item.sheet === sheet,
    )
  return selected ? getAdditionalSequenceRows(selected.publicApi) : []
}

const SequenceEditorPanel: React.FC<{
  onDockTopChange?: (top: number | undefined) => void
}> = ({onDockTopChange}) => {
  const safeArea = useSafeAreaInsets()
  // 收拢状态只是临时 UI 态,不进历史(不想产生撤销步)、不持久化。
  // null = 用户没手动切换过,跟随默认:没有任何关键帧轨道时收拢,有轨道时展开;
  // 一旦用户点过收拢/展开按钮,就以用户的选择为准
  const [collapsedOverride, setCollapsedOverride] = useState<boolean | null>(
    null,
  )
  const sheet = useVal(timelineSheet)
  useEffect(
    () =>
      onRevealAdditionalSequenceRows(() => {
        if (sheet)
          timelineView(sheet).setByPointer((p) => p.keyframesOnly, false)
        setCollapsedOverride(false)
      }),
    [sheet],
  )
  const hasAnyTracks = useHasAnyTracks(sheet)
  const editorView = usePrism(
    () =>
      sheet ? getSequenceEditorView(sheet.getSequence().publicApi) : undefined,
    [sheet],
  )
  const collapsed = !editorView && (collapsedOverride ?? !hasAnyTracks)

  const collapsedTools = usePrism(
    () =>
      collapsed && sheet
        ? selectedRows(sheet)
            .find((row) => row.renderToolbar)
            ?.renderToolbar?.()
        : null,
    [collapsed, sheet],
  )

  const [dock, setDock] = useState<HTMLDivElement | null>(null)
  usePanelInteraction(dock, 'timeline')
  if (collapsed) {
    return (
      <CollapsedDock ref={setDock} data-panel-id="sequenceEditor">
        <TransportBar
          sheet={sheet}
          tools={collapsedTools}
          collapsed
          onToggle={() => setCollapsedOverride(false)}
        />
      </CollapsedDock>
    )
  }

  return (
    <BasePanel
      panelId={'sequenceEditor' as UIPanelId}
      defaultPosition={defaultPosition}
      minDims={minDims}
      docked="bottom"
      defaultDockHeight={300}
    >
      <Content
        sheet={sheet}
        hasAnyTracks={hasAnyTracks}
        onCollapse={() => setCollapsedOverride(true)}
        onDockTopChange={onDockTopChange}
        editorView={editorView}
        safeArea={safeArea}
      />
    </BasePanel>
  )
}

const Content: React.FC<{
  sheet: Sheet | undefined
  hasAnyTracks: boolean
  onCollapse: () => void
  onDockTopChange?: (top: number | undefined) => void
  editorView: ReturnType<typeof getSequenceEditorView>
  safeArea: SafeAreaInsets
}> = ({
  sheet,
  hasAnyTracks,
  onCollapse,
  onDockTopChange,
  editorView,
  safeArea,
}) => {
  const t = useT()
  const readOnly = useProjectReadOnly(sheet?.address.projectId)
  const emptyHint =
    !hasAnyTracks && !readOnly ? t('workspace.timeline.emptyHint') : undefined
  const {dims} = usePanel()
  useLayoutEffect(() => {
    onDockTopChange?.(sheet ? dims.top : undefined)
  }, [sheet, dims.top, onDockTopChange])
  useLayoutEffect(() => () => onDockTopChange?.(undefined), [onDockTopChange])
  const [containerNode, setContainerNode] = useState<null | HTMLDivElement>(
    null,
  )
  usePresenceListenersOnRootElement(containerNode)
  usePanelInteraction(containerNode, 'timeline')
  return usePrism(() => {
    if (!sheet) return <></>
    const contentWidth = Math.max(
      0,
      dims.width - safeArea.left - safeArea.right,
    )

    if (editorView) {
      return (
        <Container ref={setContainerNode}>
          <ContentBody
            $sidebarWidth={Math.min(320, Math.floor(contentWidth * 0.45))}
            $offset={0}
          >
            <EditorTimelineArea data-sequence-editor-tracks="">
              {editorView.timeline}
            </EditorTimelineArea>
            <TimelineSidebar data-sequence-editor-sidebar="">
              {editorView.sidebar}
            </TimelineSidebar>
          </ContentBody>
        </Container>
      )
    }

    const rows = selectedRows(sheet)
    const request = timelineCreation(sheet)
    const Creator = request?.registration.Editor
    const selectedKeys = hasSelectedKeyframes(sheet)
    const sidebar = rows.map((row) => row.renderSidebar?.()).find(Boolean)
    const tools = rows.find((row) => row.renderToolbar)?.renderToolbar?.()
    const sidebarWidth =
      request || selectedKeys || sidebar
        ? Math.min(312, Math.floor(contentWidth * 0.45))
        : 0
    const panelSize = prism.memo(
      'panelSize',
      (): PanelDims => {
        // 顶部让出工具条一行,其余交给原布局
        const width = contentWidth - sidebarWidth
        const height = Math.max(
          0,
          dims.height - transportBarHeight - safeArea.bottom,
        )
        return {
          width: width,
          height: height,

          widthWithoutBorder: Math.max(0, width - 2),
          heightWithoutBorder: Math.max(0, height - 4),

          screenX: dims.left + safeArea.left,
          screenY: dims.top + transportBarHeight,
        }
      },
      [dims, sidebarWidth, contentWidth, safeArea.bottom, safeArea.left],
    )

    const panelSizeP = valToAtom('panelSizeP', panelSize).pointer

    // We make a unique key based on the sheet's address, so that
    // <Left /> and <Right />
    // don't have to listen to changes in sheet
    const key = prism.memo('key', () => JSON.stringify(sheet.address), [sheet])

    const layoutP = prism
      .memo(
        'layout',
        () => {
          return sequenceEditorPanelLayout(sheet, panelSizeP)
        },
        [sheet, panelSizeP],
      )
      .getValue()

    // 注意:tree.children 为空(全场景还没有任何关键帧轨道)不再隐藏面板——
    // 时间轴常驻,空轨道时就只显示 sheet 行和工具条
    const containerRef = prism.memo(
      'containerRef',
      () => {
        const wheel = preventHorizontalWheelEvents()
        return (node: HTMLDivElement | null) => {
          wheel(node)
          setContainerNode(node)
        }
      },
      [],
    )

    const graphEditorAvailable = val(layoutP.graphEditorDims.isAvailable)
    const graphEditorOpen = val(layoutP.graphEditorDims.isOpen)
    const leftWidth = val(layoutP.leftDims.width)

    return (
      <Container
        ref={containerRef}
        onPointerDownCapture={(event) => {
          if (!(event.target instanceof Element)) return
          if (event.target.closest('[data-sequence-editor-tracks]'))
            request?.close()
          if (
            !event.target.closest(
              '.cs-strip-row-track,.cs-strip-row-header,.cs-strip-row-span,[data-strip-track-id]',
            )
          )
            return
          val(layoutP.selectionAtom).set({current: undefined})
        }}
      >
        <TransportBar
          sheet={sheet}
          tools={tools}
          layoutP={layoutP}
          collapsed={false}
          onToggle={onCollapse}
        />
        <ContentBody $sidebarWidth={sidebarWidth} $offset={transportBarHeight}>
          <TimelineArea data-sequence-editor-tracks="">
            <LeftBackground style={{width: leftWidth}} />
            <FrameStampPositionProvider layoutP={layoutP}>
              <DopeSheet key={key + '-dopeSheet'} layoutP={layoutP} />
              {graphEditorOpen && (
                <GraphEditor key={key + '-graphEditor'} layoutP={layoutP} />
              )}
              {graphEditorAvailable && <GraphEditorToggle layoutP={layoutP} />}
              <RightOverlay layoutP={layoutP} />
            </FrameStampPositionProvider>
            {emptyHint && (
              <EmptyTimelineHint style={{left: leftWidth}}>
                {emptyHint}
              </EmptyTimelineHint>
            )}
          </TimelineArea>
          <TimelineSidebar
            hidden={!sidebarWidth}
            data-sequence-editor-sidebar={sidebarWidth ? '' : undefined}
          >
            {request && Creator ? (
              <div
                key={request.kind + request.object.address.objectKey}
                data-timeline-create={request.kind}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    request.close()
                  }
                }}
              >
                <header>
                  <strong>{request.label}</strong>
                  <button
                    type="button"
                    aria-label={t('shared.timeline.close')}
                    onClick={request.close}
                  >
                    ×
                  </button>
                </header>
                <Creator
                  object={request.object}
                  kind={request.kind}
                  close={request.close}
                />
              </div>
            ) : (
              !selectedKeys && sidebar
            )}
            <div hidden={!!request}>
              <SelectedKeyframeSidebar layoutP={layoutP} />
            </div>
          </TimelineSidebar>
        </ContentBody>
      </Container>
    )
  }, [dims, containerNode, sheet, onCollapse, editorView, safeArea, emptyHint])
}

export default SequenceEditorPanel

const preventHorizontalWheelEvents = () => {
  let lastNode: null | HTMLElement = null
  const listenerOptions = {
    passive: false,
    capture: false,
  }

  const receiveWheelEvent = (event: WheelEvent) => {
    if (Math.abs(event.deltaY) < Math.abs(event.deltaX)) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  return (node: HTMLElement | null) => {
    if (lastNode !== node && lastNode) {
      lastNode.removeEventListener('wheel', receiveWheelEvent, listenerOptions)
    }
    lastNode = node
    if (node) {
      node.addEventListener('wheel', receiveWheelEvent, listenerOptions)
    }
  }
}
