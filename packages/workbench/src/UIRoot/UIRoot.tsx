import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {usePrism, useVal} from '@dreamerbird/react'
import {val} from '@dreamerbird/dataverse'
import React, {useEffect, useLayoutEffect, useState} from 'react'
import {detailPanelView} from '@dreamerbird/workbench/panels/DetailPanel/DetailPanelPortal'
import {outlineSelection} from '@dreamerbird/workbench/selectors'
import {__private} from '@dreamerbird/core'
import styled, {createGlobalStyle} from 'styled-components'
import PanelsRoot from './PanelsRoot'
import GlobalToolbar from '@dreamerbird/workbench/toolbars/GlobalToolbar/GlobalToolbar'
import useRefAndState from '@dreamerbird/workbench/utils/useRefAndState'
import {PortalContext} from 'reakit'
import type {$IntentionalAny} from '@dreamerbird/core/types/public'
import useKeyboardShortcuts from './useKeyboardShortcuts'
import PointerEventsHandler from '@dreamerbird/workbench/uiComponents/PointerEventsHandler'
import {MountAll} from '@dreamerbird/workbench/utils/renderInPortalInContext'
import {PortalLayer, ProvideStyles} from '@dreamerbird/workbench/css'
import {
  createTheatreInternalLogger,
  TheatreLoggerLevel,
} from '@dreamerbird/utils/logger'
import {ProvideLogger} from '@dreamerbird/workbench/uiComponents/useLogger'
import {Notifier} from '@dreamerbird/workbench/notify'
import {useChordialCaptureEvents} from '@dreamerbird/workbench/uiComponents/chordial/useChodrial'
import {ChordialOverlay} from '@dreamerbird/workbench/uiComponents/chordial/ChordialOverlay'
import {I18nProvider} from '@dreamerbird/workbench/i18n'
import {StudioRootContext} from './StudioRootContext'

const MakeRootHostContainStatic =
  typeof window !== 'undefined'
    ? createGlobalStyle`
  :host {
    contain: strict;
  }
`
    : ({} as ReturnType<typeof createGlobalStyle>)

const Container = styled(PointerEventsHandler)`
  z-index: 50;
  position: fixed;
  inset: 0;

  &.hide-side-panels
    :is(.cs-studio-outline, .cs-studio-inspector, .cs-studio-outline-controls) {
    display: none !important;
  }

  &.invisible {
    pointer-events: none !important;
    opacity: 0;
    transform: translateX(1000000px);
  }
`

const INTERNAL_LOGGING = /Playground.+Theatre\.js/.test(
  (typeof document !== 'undefined' ? document?.title : null) ?? '',
)

export default function UIRoot(props: {
  containerShadow: ShadowRoot & HTMLElement
}) {
  const studio = getWorkbench()
  const [wideOutlineCollapsed, setWideOutlineCollapsed] = useState(false)
  const [stacked, setStacked] = useState(false)
  // Measure the actual Studio host, including embedded editors. Keep a
  // usable canvas between the two minimum widths (216 + 306 + 3 gaps).
  useLayoutEffect(() => {
    const host = props.containerShadow.host
    if (!host || typeof ResizeObserver === 'undefined') return
    const resize = new ResizeObserver(([entry]) => {
      if (entry) setStacked(entry.contentRect.width < 720)
    })
    resize.observe(host)
    return () => resize.disconnect()
  }, [props.containerShadow])
  const [openPanel, setOpenPanel] = useState<'outline' | 'inspector' | null>(
    'outline',
  )
  const inspected = usePrism(() => {
    if (!stacked || val(studio.ephemeralAtom.pointer.hiddenPanels.details))
      return
    return (
      val(detailPanelView.prism)?.title ??
      outlineSelection.getValue().find(__private.instanceTypes.isSheetObject)
    )
  }, [stacked, studio])
  useLayoutEffect(() => {
    if (stacked) setOpenPanel(inspected ? 'inspector' : 'outline')
  }, [stacked, inspected])
  const outlineCollapsed = stacked
    ? openPanel !== 'outline'
    : wideOutlineCollapsed
  const [portalLayerRef, portalLayer] = useRefAndState<HTMLDivElement>(
    undefined as $IntentionalAny,
  )
  const [rootRef, rootElement] = useRefAndState<HTMLDivElement | null>(null)

  const uiRootLogger = createTheatreInternalLogger()
  uiRootLogger.configureLogging({
    min: TheatreLoggerLevel.DEBUG,
    dev: INTERNAL_LOGGING,
    internal: INTERNAL_LOGGING,
  })
  const logger = uiRootLogger.getLogger().named('DreamBird UIRoot')

  const sidePanelsHidden = useKeyboardShortcuts()

  const visiblityState = useVal(studio.atomP.ahistoric.visibilityState)
  useEffect(() => {
    if (visiblityState === 'everythingIsHidden') {
      console.warn(
        `DreamBird Workbench is hidden. Use the keyboard shortcut 'alt + \\' to restore the studio, or call studio.ui.restore().`,
      )
    }
    return () => {}
  }, [visiblityState])

  const chordialRootRef = useChordialCaptureEvents()
  const setRootRefs = React.useCallback(
    (node: HTMLDivElement | null) => {
      chordialRootRef.current = node
      rootRef.current = node
    },
    [chordialRootRef, rootRef],
  )

  const inside = usePrism(() => {
    const visiblityState = val(studio.atomP.ahistoric.visibilityState)

    const initialised = val(studio.initializedP)

    return !initialised ? null : (
      <ProvideLogger logger={logger}>
        <MountExtensionComponents />
        <PortalContext.Provider value={portalLayer}>
          <I18nProvider>
            <ProvideStyles
              target={
                window.__IS_VISUAL_REGRESSION_TESTING === true
                  ? undefined
                  : props.containerShadow
              }
            >
              <>
                <MakeRootHostContainStatic />
                <Container
                  className={[
                    visiblityState === 'everythingIsHidden' && 'invisible',
                    sidePanelsHidden && 'hide-side-panels',
                    stacked && 'cs-stacked-panels',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  // @ts-ignore
                  ref={setRootRefs}
                >
                  <StudioRootContext.Provider value={rootElement}>
                    <PortalLayer ref={portalLayerRef} />
                    <ChordialOverlay />
                    <GlobalToolbar
                      outlineCollapsed={outlineCollapsed}
                      onToggleOutline={() => {
                        if (stacked)
                          setOpenPanel(outlineCollapsed ? 'outline' : null)
                        else setWideOutlineCollapsed((value) => !value)
                      }}
                    />
                    <PanelsRoot
                      outlineCollapsed={outlineCollapsed}
                      compactInspector={
                        stacked
                          ? {
                              collapsed: openPanel !== 'inspector',
                              toggle: () =>
                                setOpenPanel(
                                  openPanel === 'inspector'
                                    ? null
                                    : 'inspector',
                                ),
                            }
                          : undefined
                      }
                    />
                    <Notifier />
                  </StudioRootContext.Provider>
                </Container>
              </>
            </ProvideStyles>
          </I18nProvider>
        </PortalContext.Provider>
      </ProvideLogger>
    )
  }, [
    studio,
    portalLayerRef,
    portalLayer,
    rootElement,
    outlineCollapsed,
    stacked,
    openPanel,
    sidePanelsHidden,
  ])

  return inside
}

const MountExtensionComponents: React.FC<{}> = () => {
  return <MountAll />
}
