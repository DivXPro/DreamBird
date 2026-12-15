import {collapsedTimelineHeight} from '@dreamerbird/workbench/panels/SequenceEditorPanel/TransportBar'
import OutlinePanel from '@dreamerbird/workbench/panels/OutlinePanel/OutlinePanel'
import DetailPanel from '@dreamerbird/workbench/panels/DetailPanel/DetailPanel'
import React, {useState} from 'react'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {useVal} from '@dreamerbird/react'
import ExtensionPaneWrapper from '@dreamerbird/workbench/panels/BasePanel/ExtensionPaneWrapper'
import SequenceEditorPanel from '@dreamerbird/workbench/panels/SequenceEditorPanel/SequenceEditorPanel'

const PanelsRoot: React.FC<{
  outlineCollapsed?: boolean
  compactInspector?: React.ComponentProps<
    typeof DetailPanel
  >['compactInspector']
}> = ({outlineCollapsed, compactInspector}) => {
  const [sequenceDockTop, setSequenceDockTop] = useState<number>()
  const panes = useVal(getWorkbench().paneManager.allPanesD)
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
