import type {SequenceEditorPanelLayout} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/layout'
import type {SequenceEditorTree_SheetObject} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/tree'
import {usePrism} from '@dreamerbird/react'
import type {Pointer} from '@dreamerbird/dataverse'
import React from 'react'
import {decideRowByPropType} from './PropWithChildrenRow'
import RightRow from './Row'
import {collectAggregateKeyframesInPrism} from './collectAggregateKeyframes'
import AggregatedKeyframeTrack from './AggregatedKeyframeTrack/AggregatedKeyframeTrack'

const RightSheetObjectRow: React.FC<{
  leaf: SequenceEditorTree_SheetObject
  layoutP: Pointer<SequenceEditorPanelLayout>
}> = ({leaf, layoutP}) => {
  return usePrism(() => {
    const aggregatedKeyframes = collectAggregateKeyframesInPrism(leaf)

    const node = (
      <>
        <AggregatedKeyframeTrack
          layoutP={layoutP}
          aggregatedKeyframes={aggregatedKeyframes}
          viewModel={leaf}
        />
        {leaf.additionalRows.map(
          ({content}) =>
            content.renderObjectOverlay && (
              <React.Fragment key={content.id}>
                {content.renderObjectOverlay(layoutP)}
              </React.Fragment>
            ),
        )}
      </>
    )

    return (
      <RightRow leaf={leaf} node={node} isCollapsed={leaf.isCollapsed}>
        {[
          ...leaf.children.map((leaf) => decideRowByPropType(leaf, layoutP)),
          ...leaf.additionalRows
            .filter((row) => row.shouldRender)
            .map((additional) => (
              <RightRow
                key={`additional:${additional.content.id}`}
                leaf={additional}
                node={<>{additional.content.renderTrack(layoutP)}</>}
                isCollapsed={false}
              />
            )),
        ]}
      </RightRow>
    )
  }, [leaf, layoutP])
}

export default RightSheetObjectRow
