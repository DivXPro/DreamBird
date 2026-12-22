import {usePanelInteraction} from '@dreamerbird/workbench/panels/usePanelInteraction'
import {outlineSelection} from '@dreamerbird/workbench/selectors'
import {objectDisplayNameOf} from '@dreamerbird/workbench/panels/OutlinePanel/outlineOps/displayName'
import {usePrism, useVal} from '@dreamerbird/react'
import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react'
import styled from 'styled-components'
import {panelZIndexes} from '@dreamerbird/workbench/panels/BasePanel/common'
import {pointerEventsAutoInNormalMode} from '@dreamerbird/workbench/css'
import ObjectDetails from './ObjectDetails'
import {detailPanelView} from './DetailPanelPortal'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import useHotspot from '@dreamerbird/workbench/uiComponents/useHotspot'
import {Atom, prism, val} from '@dreamerbird/dataverse'
import useLockSet from '@dreamerbird/workbench/uiComponents/useLockSet'
import {usePresenceListenersOnRootElement} from '@dreamerbird/workbench/uiComponents/usePresence'
import {__private} from '@dreamerbird/core'
import {collapsedTimelineHeight} from '@dreamerbird/workbench/panels/SequenceEditorPanel/TransportBar'
import ChevronDown from '@dreamerbird/workbench/uiComponents/icons/ChevronDown'
import {useI18n, useT} from '@dreamerbird/workbench/i18n'
import {sharedInspectors} from './sharedInspector'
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

  &[data-scene-properties]:not(:has([data-runtime-panel])) {
    display: none;
  }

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
  --detail-row-height: calc(
    var(--cs-control-height, 28px) + var(--cs-group-gap, 8px)
  );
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
  font-size: var(--cs-label-size, 13px);

  @media (max-height: 780px) {
    --detail-row-height: calc(
      var(--cs-control-height, 27px) + var(--cs-field-gap, 6px)
    );
  }
`

export const contextMenuShownContext = createContext<
  ReturnType<typeof useLockSet>
>([false, () => () => {}])

type DetailPanelProps = {
  sequenceDockTop?: number
  compactInspector?: {collapsed: boolean; toggle: () => void}
}
const DetailPanel: React.FC<DetailPanelProps> = ({
  sequenceDockTop,
  compactInspector,
}) => {
  const pin = useVal(getWorkbench().atomP.ahistoric.pinDetails) !== false
  const hidden = useVal(
    getWorkbench().ephemeralAtom.pointer.hiddenPanels.details,
  )
  const view = useVal(detailPanelView.prism)
  const inspectors = useVal(sharedInspectors.prism)
  const [wideCollapsed, setWideCollapsed] = useState(false)
  const collapsed = compactInspector?.collapsed ?? wideCollapsed
  useLayoutEffect(() => {
    if (view) setWideCollapsed(false)
  }, [view])
  const t = useT()
  const zh = useI18n().language.startsWith('zh')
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
  usePanelInteraction(containerElt, 'inspector')

  return usePrism(() => {
    if (hidden) return null

    const obj = outlineSelection.getValue().find(isSheetObject)
    const SceneInspector =
      inspectors.size === 1 ? [...inspectors.values()][0] : undefined
    const sceneTitle = zh ? '场景属性' : 'Scene properties'
    const panel =
      view ??
      (obj && {
        title: obj,
        subtitle: `${obj.sheet.address.sheetId}: ${obj.sheet.address.sheetInstanceId}`,
      }) ??
      (SceneInspector ? {title: sceneTitle, subtitle: undefined} : undefined)
    if (panel) {
      const {title, subtitle} = panel
      const shownName =
        typeof title === 'string'
          ? title
          : objectDisplayNameOf(
              val(
                getWorkbench().atomP.historic.projects.stateByProjectId[
                  title.address.projectId
                ].outlineNamesByObjectAddress,
              ),
              title.address,
            )
      return (
        <Container
          data-scene-properties={!view && !obj ? '' : undefined}
          className="cs-studio-inspector"
          data-testid="DetailPanel-Object"
          $pin={!!view || showDetailsPanel}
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
              onClick={
                compactInspector?.toggle ??
                (() => setWideCollapsed((value) => !value))
              }
            >
              <ChevronDown />
            </InspectorToggle>
            <Heading title={shownName}>{shownName}</Heading>
            <SheetPath title={subtitle}>{subtitle}</SheetPath>
          </Header>
          <Body id={inspectorContentId} hidden={collapsed}>
            {view ? (
              <div ref={view.mount} />
            ) : obj ? (
              <ObjectDetails objects={[obj]} nativePath={false} />
            ) : (
              SceneInspector && (
                <SceneInspector
                  section="scene"
                  object={undefined}
                  nativePath={false}
                />
              )
            )}
          </Body>
        </Container>
      )
    }
    return null
  }, [
    view,
    inspectors,
    zh,
    showDetailsPanel,
    hidden,
    sequenceDockTop,
    collapsed,
    toggleLabel,
    compactInspector,
  ])
}

export default function DetailPanelWithContext(props: DetailPanelProps) {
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
