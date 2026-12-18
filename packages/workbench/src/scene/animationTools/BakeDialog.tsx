import type {SharedUiEditing} from '../collaboration/sharedUiEditing'
import {privateAPI} from '@dreamerbird/core'
import React, {useState} from 'react'
import {revealAdditionalSequenceRows} from '../../runtime'
import {AnimationStripDialog} from '../animationStrips/AnimationStripDialog'
import {selectAnimationStrip} from '../animationStrips/stripSelection'
import type {AnimationTracksObject} from '../animationStrips/storage'
import {Button, Input} from '../ui/controls'
import {bakeObject} from './bake'
import {local} from './bakeLabel'

export function BakeDialog({
  object,
  shared,
  onClose,
}: {
  shared?: SharedUiEditing
  object: AnimationTracksObject
  onClose(): void
}) {
  const [base] = useState(() => shared?.revision())
  const [pending, setPending] = useState(false)
  const label = local('烘焙动画', 'Bake animation')
  const [fps, setFps] = useState(() =>
    String(privateAPI(object.sheet.sequence).subUnitsPerUnit),
  )
  const [error, setError] = useState('')
  return (
    <AnimationStripDialog
      label={label}
      onClose={onClose}
      className="cs-strip-add-dialog"
    >
      <header>
        <strong>{label}</strong>
        <span>{object.address.objectKey}</span>
      </header>
      <form
        onSubmit={async (event) => {
          event.preventDefault()
          try {
            if (pending) return
            let payload = ''
            const {stripIds} = bakeObject(
              object,
              Number(fps),
              shared
                ? (value) => {
                    payload = value
                  }
                : undefined,
            )
            if (shared) {
              setPending(true)
              try {
                if (
                  base === undefined ||
                  !shared.ready() ||
                  !(await shared.submit(
                    [{object, operation: 'bake_animation', args: [payload]}],
                    base,
                  ))
                )
                  throw new Error(
                    local(
                      '烘焙提交失败，请重新打开',
                      'Bake rejected. Reopen the dialog.',
                    ),
                  )
              } finally {
                setPending(false)
              }
            }
            revealAdditionalSequenceRows(object)
            selectAnimationStrip(object.address, stripIds[stripIds.length - 1]!)
            onClose()
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e))
          }
        }}
      >
        <div className="cs-strip-add-fields">
          <p>
            {local(
              '将整个序列的路径、混合和 IK 结果写入可编辑片段。移除烘焙片段可恢复原动画。',
              'Sample paths, blends and IK across the sequence into editable strips. Remove the baked strips to restore the original animation.',
            )}
          </p>
          <label>
            {local('采样帧率', 'Frames per second')}
            <Input
              type="number"
              min={1}
              max={240}
              step={1}
              required
              value={fps}
              onChange={(event) => setFps(event.currentTarget.value)}
            />
          </label>
          {error && <p role="alert">{error}</p>}
        </div>
        <footer>
          <Button type="button" onClick={onClose}>
            {local('取消', 'Cancel')}
          </Button>
          <Button disabled={pending} type="submit">
            {label}
          </Button>
        </footer>
      </form>
    </AnimationStripDialog>
  )
}
