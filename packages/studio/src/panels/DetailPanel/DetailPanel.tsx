import {outlineSelection} from '@dreamerbird/studio/selectors'
import {objectDisplayNameOf} from '@dreamerbird/studio/panels/OutlinePanel/outlineOps/displayName'
import {usePrism, useVal} from '@dreamerbird/react'
import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react'
import styled from 'styled-components'
import {panelZIndexes} from '@dreamerbird/studio/panels/BasePanel/common'
import {pointerEventsAutoInNormalMode} from '@dreamerbird/studio/css'
import ObjectDetails from './ObjectDetails'
import getStudio from '@dreamerbird/studio/getStudio'
import useHotspot from '@dreamerbird/studio/uiComponents/useHotspot'
import {Atom, prism, val} from '@dreamerbird/dataverse'
import useLockSet from '@dreamerbird/studio/uiComponents/useLockSet'
import {usePresenceListenersOnRootElement} from '@dreamerbird/studio/uiComponents/usePresence'
import {__private} from '@dreamerbird/core'
import {collapsedTimelineHeight} from '@dreamerbird/studio/panels/SequenceEditorPanel/TransportBar'
import ChevronDown from '@dreamerbird/studio/uiComponents/icons/ChevronDown'
import {useT} from '@dreamerbird/studio/i18n'
const {isSheetObject} = __private.instanceTypes

const panelTop = 52
const inspectorContentId = 'theatre-inspector-content'

const Container = styled.div<{$pin: boolean; $dockTop?: number}>`
  ${pointerEventsAutoInNormalMode};
  background-color: var(--theatre-panel-bg);
  position: fixed;
  right: 12px;
  --inspector-top: ${panelTop}px;
  top: var(--inspector-top);
  width: min(306px, calc(100% - 24px));
  height: fit-content;
  --timeline-top: ${({$dockTop}) =>
    $dockTop === undefined
      ? `calc(100% - ${collapsedTimelineHeight})`
      : `${$dockTop}px`};
  max-height: max(0px, calc(var(--timeline-top) - var(--inspector-top) - 12px));
  flex-direction: column;
  overflow: hidden;
  z-index: ${panelZIndexes.propsPanel};

  border: 1px solid var(--theatre-panel-border);
  border-radius: min(var(--theatre-panel-radius), 8px);
  box-sizing: border-box;

  display: ${({$pin}) => ($pin ? 'flex' : 'none')};

  &:hover {
    display: flex;
  }

  @media (max-width: 859px) {
    --inspector-top: 94px;
    width: min(294px, calc(100% - 24px));
  }
`

const InspectorToggle = styled.button`
  display: none;
`

const Header = styled.div`
  min-height: 38px;
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding-inline: 12px;
  user-select: none;

  > span {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
`

const Heading = styled.span`
  flex: 1;
  color: var(--theatre-text-primary);
  font-size: 14px;
  font-weight: 600;
`

const SheetPath = styled.span`
  max-width: 48%;
  color: var(--theatre-text-muted);
`

const Body = styled.div`
  ${pointerEventsAutoInNormalMode};
  --detail-row-height: 36px;
  --detail-group-bg: color-mix(
    in srgb,
    var(--theatre-panel-bg),
    var(--theatre-text-primary) 4%
  );
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior-y: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--theatre-panel-border) transparent;
  padding: 0 8px 8px;
  user-select: none;
  font-size: 13px;

  @media (max-height: 780px) {
    --detail-row-height: 33px;
  }
`

export const contextMenuShownContext = createContext<
  ReturnType<typeof useLockSet>
>([false, () => () => {}])

const DetailPanel: React.FC<{sequenceDockTop?: number}> = ({
  sequenceDockTop,
}) => {
  const pin = useVal(getStudio().atomP.ahistoric.pinDetails) !== false
  const hidden = useVal(getStudio().ephemeralAtom.pointer.hiddenPanels.details)
  const [collapsed, setCollapsed] = useState(false)
  const t = useT()
  const toggleLabel = t(
    collapsed ? 'workspace.inspector.expand' : 'workspace.inspector.collapse',
  )

  const hotspotActive = useHotspot('right')

  useLayoutEffect(() => {
    isDetailPanelHotspotActiveB.set(hotspotActive)
  }, [hotspotActive])

  // cleanup
  useEffect(() => {
    return () => {
      isDetailPanelHoveredB.set(false)
      isDetailPanelHotspotActiveB.set(false)
    }
  }, [])

  const [isContextMenuShown] = useContext(contextMenuShownContext)

  const showDetailsPanel = pin || hotspotActive || isContextMenuShown

  const [containerElt, setContainerElt] = useState<null | HTMLDivElement>(null)
  usePresenceListenersOnRootElement(containerElt)

  return usePrism(() => {
    if (hidden) return null

    const selection = outlineSelection.getValue()

    const obj = selection.find(isSheetObject)

    if (obj) {
      // 显示名与大纲行同一来源(覆盖名 ?? objectKey),保证两处一致
      const address = obj.address
      const namesByAddress = val(
        getStudio().atomP.historic.projects.stateByProjectId[address.projectId]
          .outlineNamesByObjectAddress,
      )
      const shownName = objectDisplayNameOf(namesByAddress, address)
      const sheetPath = `${obj.sheet.address.sheetId}: ${obj.sheet.address.sheetInstanceId}`
      return (
        <Container
          className="cs-studio-inspector"
          data-testid="DetailPanel-Object"
          $pin={showDetailsPanel}
          $dockTop={sequenceDockTop}
          ref={setContainerElt}
          onMouseEnter={() => {
            isDetailPanelHoveredB.set(true)
          }}
          onMouseLeave={() => {
            isDetailPanelHoveredB.set(false)
          }}
        >
          <Header
            className="cs-studio-inspector-header"
            data-cs-inspector-collapsed={collapsed ? '' : undefined}
          >
            <InspectorToggle
              className="cs-studio-inspector-toggle"
              type="button"
              aria-controls={inspectorContentId}
              aria-expanded={!collapsed}
              aria-label={toggleLabel}
              title={toggleLabel}
              onClick={() => setCollapsed((value) => !value)}
            >
              <ChevronDown />
            </InspectorToggle>
            <Heading title={shownName}>{shownName}</Heading>
            <SheetPath title={sheetPath}>{sheetPath}</SheetPath>
          </Header>
          <Body id={inspectorContentId} hidden={collapsed}>
            <ObjectDetails objects={[obj]} />
          </Body>
        </Container>
      )
    }
    // 无选中物体时不显示面板(项目行选中也不再弹 ProjectDetails 空面板,
    // 2026-10-16 用户定夺:整块去掉,Export to JSON 入口随之移除)
    return null
  }, [showDetailsPanel, hidden, sequenceDockTop, collapsed, toggleLabel])
}

export default function DetailPanelWithContext(props: {
  sequenceDockTop?: number
}) {
  const lockSet = useLockSet()

  return (
    <contextMenuShownContext.Provider value={lockSet}>
      <DetailPanel {...props} />
    </contextMenuShownContext.Provider>
  )
}

const isDetailPanelHotspotActiveB = new Atom<boolean>(false)
const isDetailPanelHoveredB = new Atom<boolean>(false)

export const shouldShowDetailD = prism<boolean>(() => {
  const isHovered = val(isDetailPanelHoveredB.prism)
  const isHotspotActive = val(isDetailPanelHotspotActiveB.prism)

  return isHovered || isHotspotActive
})
