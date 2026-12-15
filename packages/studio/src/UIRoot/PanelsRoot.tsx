import {collapsedTimelineHeight} from '@dreamerbird/studio/panels/SequenceEditorPanel/TransportBar'
import OutlinePanel from '@dreamerbird/studio/panels/OutlinePanel/OutlinePanel'
import DetailPanel from '@dreamerbird/studio/panels/DetailPanel/DetailPanel'
import React, {useState} from 'react'
import getStudio from '@dreamerbird/studio/getStudio'
import {useVal} from '@dreamerbird/react'
import ExtensionPaneWrapper from '@dreamerbird/studio/panels/BasePanel/ExtensionPaneWrapper'
import SequenceEditorPanel from '@dreamerbird/studio/panels/SequenceEditorPanel/SequenceEditorPanel'

const PanelsRoot: React.FC<{
  outlineCollapsed?: boolean
  compactInspector?: React.ComponentProps<
    typeof DetailPanel
  >['compactInspector']
}> = ({outlineCollapsed, compactInspector}) => {
  const [sequenceDockTop, setSequenceDockTop] = useState<number>()
  const panes = useVal(getStudio().paneManager.allPanesD)
  const paneEls = Object.entries(panes).map(([instanceId, paneInstance]) => {
    return (
      <ExtensionPaneWrapper
        key={`pane-${instanceId}`}
        paneInstance={paneInstance!}
      />
    )
  })

  return (
    <>
      {paneEls}
      <div
        className="cs-side-panels"
        style={
          {
            '--cs-stack-end':
              sequenceDockTop === undefined
                ? 'calc(100% - ' + collapsedTimelineHeight + ')'
                : sequenceDockTop + 'px',
          } as React.CSSProperties
        }
      >
        <OutlinePanel
          sequenceDockTop={sequenceDockTop}
          collapsed={outlineCollapsed}
        />
        <DetailPanel
          sequenceDockTop={sequenceDockTop}
          compactInspector={compactInspector}
        />
      </div>
      <SequenceEditorPanel onDockTopChange={setSequenceDockTop} />
    </>
  )
}

export default PanelsRoot
