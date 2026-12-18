import {useI18n} from '@dreamerbird/workbench/i18n'
import {useSharedUiEditing} from '../collaboration/sharedUiEditing'
import React, {useState, useSyncExternalStore} from 'react'
import {useAnimationEntriesById} from '../assetLibrary/library'
import {
  playableTracks,
  type AnimationStrip,
  type AnimationTracks,
} from '../animationStrips/model'
import type {AnimationTracksObject} from '../animationStrips/storage'
import {Button, Input} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import {alignObject} from './align'

const noSubscription = () => () => {}

export function TransitionAlignment({
  object,
  document,
  strip,
  readOnly,
  canEdit,
}: {
  object: AnimationTracksObject
  document: AnimationTracks
  strip: AnimationStrip
  readOnly: boolean
  canEdit: () => boolean
}) {
  const shared = useSharedUiEditing(object, 'align_strips')
  const ready = useSyncExternalStore(
    shared?.subscribe ?? noSubscription,
    () => !!shared?.ready(),
  )
  const [pending, setPending] = useState(false)
  const [draft, setDraft] = useState<{
    editor: typeof shared
    revision: number | undefined
  }>()
  function change() {
    setDraft(
      (current) => current ?? {editor: shared, revision: shared?.revision()},
    )
    setResult(undefined)
  }
  const disabled = pending || (shared ? !ready : readOnly)
  const zh = useI18n().language.startsWith('zh')
  const assets = useAnimationEntriesById()
  const [selected, setSelected] = useState('')
  const [blend, setBlend] = useState('')
  const [window, setWindow] = useState('350')
  const [result, setResult] = useState<
    ReturnType<typeof alignObject> | 'error'
  >()
  const candidates = playableTracks(document)
    .filter((t) => t.kind !== 'object')
    .flatMap((t) => t.strips)
    .filter((s) => s.startMs < strip.startMs)
    .sort((a, b) => b.startMs - a.startMs)
  const from = candidates.find((s) => s.id === selected) ?? candidates[0]
  if (!from) return null
  return (
    <details>
      <summary>{zh ? '自动对齐动作过渡' : 'Align transition'}</summary>
      <label>
        {zh ? '前一片段' : 'Previous strip'}
        <Select
          disabled={disabled}
          value={from.id}
          onValueChange={(id) => {
            setSelected(id)
            change()
          }}
        >
          {candidates.map((s) => (
            <SelectItem value={s.id} key={s.id}>
              {(s.startMs / 1000).toFixed(2)}s ·{' '}
              {assets.get(s.assetId)?.name ?? s.assetId}
            </SelectItem>
          ))}
        </Select>
      </label>
      <label>
        {zh ? '过渡时长 (ms)' : 'Blend (ms)'}
        <Input
          disabled={disabled}
          type="number"
          min={1}
          value={blend}
          placeholder={zh ? '自动' : 'Auto'}
          onChange={(e) => {
            setBlend(e.target.value)
            change()
          }}
        />
      </label>
      <label>
        {zh ? '步态搜索范围 (ms)' : 'Phase search (ms)'}
        <Input
          disabled={disabled}
          type="number"
          min={0}
          value={window}
          onChange={(e) => {
            setWindow(e.target.value)
            change()
          }}
        />
      </label>
      <div className="hint">
        {zh
          ? '移动并裁剪当前片段，匹配根位置、朝向和支撑脚。'
          : 'Moves and trims this strip to match root position, heading and planted feet.'}
      </div>
      <Button
        type="button"
        disabled={disabled}
        onClick={async () => {
          if (disabled || (!shared && !canEdit())) return
          const base = shared?.revision()
          if (draft && (draft.editor !== shared || draft.revision !== base)) {
            setDraft(undefined)
            setResult('error')
            return
          }
          try {
            if (shared && !shared.ready()) return
            const plan = alignObject(
              object,
              {
                fromStripId: from.id,
                toStripId: strip.id,
                blendMs: blend ? Number(blend) : undefined,
                phaseWindowMs: Number(window),
              },
              !!shared,
            )
            if (shared) {
              const {x, y, z, yaw} = plan.offset
              setPending(true)
              const ok = await shared.submit(
                [
                  {
                    object,
                    operation: 'align_strips',
                    args: [
                      plan.fromStripId,
                      plan.toStripId,
                      plan.blendMs,
                      plan.phaseMs,
                      [x, y, z, yaw],
                    ],
                  },
                ],
                base!,
              )
              if (!ok) throw new Error('Alignment rejected')
            }
            setResult(plan)
          } catch {
            setResult('error')
          } finally {
            setDraft(undefined)
            setPending(false)
          }
        }}
      >
        {zh ? '对齐到前一片段' : 'Align to previous strip'}
      </Button>
      {result && (
        <div role="status" className="hint">
          {result === 'error' ? (
            zh ? (
              '请检查素材、过渡时长和轨道。仅支持两个已加载的全身替换片段。'
            ) : (
              'Check clip availability, duration and tracks. Use two loaded full-body replace strips.'
            )
          ) : (
            <>
              {zh ? '过渡' : 'Blend'} {Math.round(result.blendMs)} ms ·
              {zh ? ' 裁剪' : ' Trim'} {Math.round(result.phaseMs)} ms ·
              {zh ? ' 匹配支撑脚' : ' Matched feet'} {result.matchedFeet.length}
            </>
          )}
        </div>
      )}
    </details>
  )
}
