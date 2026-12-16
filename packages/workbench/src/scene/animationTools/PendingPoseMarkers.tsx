import React from 'react'
import {privateAPI, val, type ISheetObject} from '@dreamerbird/core'
import {usePrism, useVal} from '@dreamerbird/react'
import type {Pointer} from '@dreamerbird/dataverse'
import {useI18n} from '@dreamerbird/workbench/i18n'
import type {SequenceEditorPanelLayout} from '../../runtime'
import {pendingPoses} from './autoKey'

// Keep the object row available for aggregate keyframes. Hollow markers along
// its lower edge only seek, never turn a preview into an animation key.
export function PendingPoseMarkers({
  object,
  layout,
}: {
  object: ISheetObject<any>
  layout: Pointer<SequenceEditorPanelLayout>
}) {
  const padding = useVal(layout.scaledSpace.leftPadding)
  const {language} = useI18n()
  const positions = usePrism(() => {
    val(object.props.poseAdjustments)
    return Object.keys(pendingPoses(object))
      .map(Number)
      .sort((a, b) => a - b)
  }, [object])
  return (
    <>
      {positions.map((position) => {
        const label = privateAPI(
          object.sheet.sequence,
        ).positionFormatter.formatForPlayhead(position)
        const title = language.startsWith('zh')
          ? '未插帧的姿势 · ' + label
          : 'Pending pose · ' + label
        return (
          <button
            type="button"
            key={position}
            aria-label={title}
            title={title}
            style={{
              position: 'absolute',
              bottom: 1,
              left: `calc(${padding}px + var(--unitSpaceToScaledSpaceMultiplier) * ${position}px - 4px)`,
              width: 8,
              height: 8,
              padding: 0,
              background: 'var(--theatre-ui-surface)',
              border: '1px solid var(--theatre-ui-keyframe-selected, #ffc567)',
              transform: 'rotate(45deg)',
              cursor: 'pointer',
              zIndex: 2,
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              object.sheet.sequence.position = position
            }}
          />
        )
      })}
    </>
  )
}
