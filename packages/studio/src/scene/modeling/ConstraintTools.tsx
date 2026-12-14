import {cancelOnRightClick, confirmOnEnter} from './modalInput'
import React, {useEffect, useLayoutEffect, useRef, useState} from 'react'
import type {SolidController} from './commands'
import {useToolPreview} from './useToolPreview'
import {useT} from '@dreamerbird/studio/i18n'
import {DetailPanelButton as Button} from '../../runtime'
import type {Viewport} from './DirectEdit'
import {BooleanPick, previewDialogStyle} from './BooleanPick'
import {appendEffect, validEffect, type Shape, type Axis} from './document'
import {constraintModes, hasRoom} from './operators'
import {relativeBounds, type Constraint} from './topology'

const field: React.CSSProperties = {
  width: '100%',
  minWidth: 0,
  boxSizing: 'border-box',
  color: 'inherit',
  background: 'var(--theatre-ui-hover,#343637)',
  padding: 4,
  border: '1px solid #8884',
  borderRadius: 4,
}

export function ConstraintTools({
  controller,
  viewport,
  shape,
  readOnly,
  apply,
  initialOp,
  edit: initial,
  modal,
}: {
  controller: SolidController
  viewport: Viewport
  shape: Shape
  readOnly: boolean
  initialOp?: Constraint['mode']
  edit?: Constraint
  modal?: boolean
  apply: (shape: Shape) => Promise<boolean>
}) {
  const t = useT()
  const [tools, setTools] = useState(viewport.operands)
  const [id, setId] = useState(initial?.id ?? '')
  const [source, setSource] = useState(initial?.source ?? '')
  const [mode, setMode] = useState<Constraint['mode']>(
    initial?.mode ?? initialOp ?? 'above',
  )
  const [axis, setAxis] = useState<Axis>(initial?.axis ?? 'Y')
  const [gap, setGap] = useState(String(initial?.gap ?? 0))
  const [failed, setFailed] = useState(false)
  const [draft, setDraft] = useState<{shape: Shape; id: string; gap: number}>()
  const constraints =
    shape.effects?.filter((e): e is Constraint => e.kind === 'constraint') ?? []
  const selected = constraints.find((e) => e.id === id)
  function edit(key: string) {
    const e = constraints.find((item) => item.id === key)
    setId(key)
    setSource(e?.source ?? '')
    setAxis(e?.axis ?? 'Y')
    setMode(e?.mode ?? 'above')
    setGap(String(e?.gap ?? 0))
    setFailed(false)
  }
  async function submit(preview = false) {
    setFailed(false)
    const tool = viewport.operands().find((b) => b.id === source)
    if (!tool || (id && !selected)) {
      setFailed(true)
      return
    }
    const values = {
      kind: 'constraint' as const,
      source,
      axis,
      mode,
      gap: Number(gap),
      bounds: relativeBounds(viewport.mesh, tool.mesh),
    }
    if (!validEffect({...values, id: id || 'op1', enabled: true})) {
      setFailed(true)
      return
    }
    const next = selected
      ? {
          ...shape,
          effects: shape.effects?.map((e) =>
            e.id === id ? {...selected, ...values} : e,
          ),
        }
      : appendEffect(shape, values)
    const effect = id || next.effects![next.effects!.length - 1].id
    if (preview) setDraft({shape: next, id: effect, gap: values.gap})
    else if (await apply(next)) edit('')
    else setFailed(true)
  }
  return (
    <details
      data-constraint-tools
      open={modal || undefined}
      onToggle={() => setTools(viewport.operands())}
      style={{padding: '6px 8px'}}
    >
      <summary style={{cursor: 'pointer'}}>
        {t('pg.modeling.constraint')}
      </summary>
      {draft && (
        <ConstraintPreview
          controller={controller}
          viewport={viewport}
          draft={draft}
          close={() => {
            setDraft(undefined)
            if (!modal) edit('')
          }}
        />
      )}
      <fieldset
        disabled={readOnly}
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0,1fr)',
          gap: 6,
          border: 0,
          padding: '6px 0',
          margin: 0,
          minWidth: 0,
        }}
      >
        {!modal && !!constraints.length && (
          <select
            aria-label={t('pg.modeling.constraint')}
            style={field}
            value={id}
            onChange={(e) => edit(e.target.value)}
          >
            <option value="">{t('pg.modeling.constraintNew')}</option>
            {constraints.map((c) => (
              <option key={c.id} value={c.id}>
                {'#' +
                  c.id.slice(2) +
                  ' · ' +
                  c.axis +
                  ' · ' +
                  t('pg.modeling.constraint.' + c.mode)}
              </option>
            ))}
          </select>
        )}
        <select
          style={field}
          value={source}
          onFocus={() => setTools(viewport.operands())}
          onChange={(e) => setSource(e.target.value)}
          aria-label={t('pg.modeling.constraintSource')}
        >
          <option value="">{t('pg.modeling.constraintSource')}</option>
          {tools.map((b) => (
            <option key={b.id} value={b.id}>
              {b.key}
            </option>
          ))}
        </select>
        {!modal && (
          <BooleanPick
            viewport={viewport}
            disabled={readOnly}
            onPick={(item) => {
              setTools(viewport.operands())
              setSource(item.id)
            }}
          />
        )}
        <div style={{display: 'grid', gridTemplateColumns: '54px 1fr', gap: 6}}>
          <select
            style={field}
            aria-label={t('pg.modeling.axis')}
            value={axis}
            onChange={(e) => setAxis(e.target.value as Axis)}
          >
            {['X', 'Y', 'Z'].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
          <select
            style={field}
            aria-label={t('pg.modeling.constraintMode')}
            value={mode}
            onChange={(e) => setMode(e.target.value as Constraint['mode'])}
          >
            {constraintModes.map((v) => (
              <option key={v} value={v}>
                {t('pg.modeling.constraint.' + v)}
              </option>
            ))}
          </select>
        </div>
        <label>
          {t('pg.modeling.constraintGap')} (m)
          <input
            style={field}
            type="number"
            step="any"
            value={gap}
            onChange={(e) => setGap(e.target.value)}
          />
        </label>
        <Button
          type="button"
          disabled={!source || readOnly || (!id && !hasRoom(shape))}
          onClick={() => void submit(true)}
        >
          {t('pg.modeling.previewStep')}
        </Button>
        <Button
          type="button"
          onClick={() => void submit(false)}
          disabled={
            !source ||
            !gap.trim() ||
            !Number.isFinite(+gap) ||
            Math.abs(+gap) > 10000 ||
            (!id && !hasRoom(shape))
          }
        >
          {t('pg.modeling.apply')}
        </Button>
        {failed && <div role="alert">{t('pg.modeling.linkError')}</div>}
      </fieldset>
    </details>
  )
}

function ConstraintPreview({
  viewport,
  controller,
  draft,
  close,
}: {
  controller: SolidController
  viewport: Viewport
  draft: {shape: Shape; id: string; gap: number}
  close: () => void
}) {
  const t = useT()
  const dialog = useRef<HTMLDialogElement>(null)
  const [gap, setGap] = useState(String(draft.gap))
  const {initial, preview, commit, cancel, status} = useToolPreview(
    controller,
    close,
  )
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useEffect(() => {
    const value = Number(gap)
    const shape = {
      ...draft.shape,
      effects: draft.shape.effects?.map((effect) =>
        effect.id === draft.id && effect.kind === 'constraint'
          ? {...effect, gap: value}
          : effect,
      ),
    }
    preview(
      gap.trim() && Number.isFinite(value) && Math.abs(value) <= 10000
        ? {...initial, shape}
        : undefined,
    )
  }, [gap])
  return (
    <dialog
      style={previewDialogStyle(viewport)}
      ref={dialog}
      onContextMenu={cancelOnRightClick}
      onKeyDown={confirmOnEnter(commit)}
      onCancel={(event) => {
        event.preventDefault()
        cancel()
      }}
    >
      <label>
        {t('pg.modeling.constraintGap')} (m)
        <input
          type="number"
          step="any"
          value={gap}
          onChange={(event) => setGap(event.target.value)}
        />
      </label>
      <input
        type="range"
        aria-label={t('pg.modeling.constraintGap')}
        min={Math.max(-10000, draft.gap - 10)}
        max={Math.min(10000, draft.gap + 10)}
        step="0.01"
        value={Number(gap) || 0}
        onChange={(event) => setGap(event.target.value)}
      />
      {status === 'invalid' && (
        <div role="alert">{t('pg.modeling.failed')}</div>
      )}
      <Button type="button" onClick={cancel}>
        {t('pg.modeling.cancel')}
      </Button>
      <Button
        type="button"
        disabled={
          status === 'idle' || status === 'invalid' || status === 'saving'
        }
        onClick={commit}
      >
        {t('pg.modeling.apply')}
      </Button>
    </dialog>
  )
}
