import {cancelOnRightClick, confirmOnEnter} from './modalInput'
import React, {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {createPortal} from 'react-dom'
import {useT} from '@dreamerbird/studio/i18n'
import type {Viewport} from './DirectEdit'
import type {SolidController} from './commands'
import type {FaceSelection} from './selection'
import {appendEffect, type Effect} from './document'
import {surfaceTools as names} from './modifierTools'
import {operationFromFields, recipes} from './recipes'
import {referenceSelection} from './references'
import {topologyOf} from './mesh'
import {useToolPreview} from './useToolPreview'

const ranges: Record<string, [number, number, number]> = {
  levels: [1, 4, 1],
  crease: [0, 180, 1],
  ratio: [0.01, 1, 0.01],
  size: [0.001, 2, 0.001],
  angle: [0, 180, 1],
  margin: [0, 0.2, 0.001],
}
const field: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  color: 'inherit',
  background: 'var(--theatre-ui-hover,#343637)',
  padding: 4,
  border: '1px solid #8884',
  borderRadius: 4,
}

export function SurfaceTools({
  viewport,
  controller,
  faces,
  initialOp,
  edit,
  close,
}: {
  viewport: Viewport
  controller: SolidController
  faces: FaceSelection
  initialOp?: (typeof names)[number]
  edit?: Extract<Effect, {kind: 'operation' | 'facePaint'}>
  close: () => void
}) {
  const t = useT()
  const dialog = useRef<HTMLDialogElement>(null)
  const {preview, commit, cancel, status, initial, revision} = useToolPreview(
    controller,
    close,
  )
  const [restore] = useState(() => faces.snapshot())
  const [context] = useState(() => ({
    stamp: controller.linkStamp(),
    time: controller.object.sheet.sequence.position,
  }))
  const [picked] = useState(() => {
    if (edit) {
      if (edit.kind !== 'facePaint') return
      const {anchors, refs, parts} = edit
      return {anchors, refs, parts}
    }
    const pick = faces.read()
    if (pick?.mode !== 'face' || !pick.pinned || !pick.parts?.length)
      return undefined
    const anchors = pick.parts.flat()
    return {
      ...referenceSelection(topologyOf(viewport.mesh.geometry), anchors),
      parts: pick.parts.map((p) => p.length / 3),
    }
  })
  const [index, setIndex] = useState(() => {
    const op =
      edit?.kind === 'operation'
        ? edit.op
        : edit?.kind === 'facePaint'
          ? edit.material
            ? 'mat'
            : 'vcolor'
          : initialOp ?? names[0]
    return recipes.findIndex((r) => r.name === op)
  })
  const [fields, setFields] = useState<Record<string, string>>(() =>
    edit?.kind === 'operation'
      ? Object.fromEntries(
          Object.entries(edit.params).map(([key, value]) => [
            key,
            JSON.stringify(value),
          ]),
        )
      : {...recipes[index].fields},
  )
  const [color, setColor] = useState(() => {
    const rgb = edit?.kind === 'facePaint' ? edit.color : edit?.params.color
    return Array.isArray(rgb)
      ? '#' +
          rgb
            .map((v) =>
              Math.round(Number(v) * 255)
                .toString(16)
                .padStart(2, '0'),
            )
            .join('')
      : '#808080'
  })
  useSyncExternalStore(controller.subscribe, controller.read)
  const recipe = recipes[index]
  function update(i: number, values: Record<string, string>, hex: string) {
    setIndex(i)
    setFields(values)
    setColor(hex)
    try {
      const name = recipes[i].name
      const rgb = [1, 3, 5].map((n) => parseInt(hex.slice(n, n + 2), 16) / 255)
      const effect =
        (name === 'mat' || name === 'vcolor') && picked
          ? {
              kind: 'facePaint' as const,
              ...picked,
              color: rgb,
              material: name === 'mat',
            }
          : name === 'mat'
            ? undefined
            : operationFromFields(
                i,
                name === 'vcolor'
                  ? {...values, color: `(${rgb.join(',')})`}
                  : values,
              )
      if (!effect) return preview(undefined)
      const shape = edit
        ? {
            ...initial.shape,
            effects: initial.shape.effects?.map((e) =>
              e.id === edit.id ? {...effect, id: e.id, enabled: e.enabled} : e,
            ),
          }
        : appendEffect(initial.shape, effect)
      preview({...initial, shape})
    } catch {
      preview(undefined)
    }
  }
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    faces.stop()
    if (edit) preview(initial)
    else update(index, fields, color)
    return () => {
      if (el.open) el.close()
      if (
        controller.revision() === revision &&
        controller.linkStamp() === context.stamp &&
        controller.object.sheet.sequence.position === context.time
      )
        restore()
    }
  }, [])
  const uv = viewport.mesh.geometry.getAttribute('uv')
  const indices = viewport.mesh.geometry.index
  const lines: string[] = []
  if (recipe.name === 'unwrap' && uv && indices) {
    for (let i = 0; i + 2 < indices.count; i += 3) {
      const points = [0, 1, 2].map((j) => {
        const n = indices.getX(i + j)
        return `${(uv.getX(n) * 180 + 10).toFixed(2)},${(
          190 -
          uv.getY(n) * 180
        ).toFixed(2)}`
      })
      lines.push('M' + points.join('L') + 'Z')
    }
  }
  return createPortal(
    <dialog
      ref={dialog}
      className="cs-gesture"
      onContextMenu={cancelOnRightClick}
      onKeyDown={confirmOnEnter(commit)}
      onCancel={(e) => {
        e.preventDefault()
        cancel()
      }}
      style={{
        position: 'fixed',
        left: viewport.canvas.getBoundingClientRect().left + 16,
        top: viewport.canvas.getBoundingClientRect().top + 16,
        margin: 0,
        color: 'var(--cs-theme-text,#e5e6e7)',
        background: 'var(--cs-theme-surface,#181a1d)',
        border: '1px solid #8886',
        borderRadius: 6,
        padding: 12,
        minWidth: 220,
        maxHeight: 'calc(100vh - 64px)',
        overflow: 'auto',
      }}
    >
      <div data-surface-tools style={{display: 'grid', gap: 8}}>
        <select
          aria-label={t('pg.modeling.recipeGroup.surface')}
          style={field}
          value={recipe.name}
          disabled={!!edit}
          onChange={(e) => {
            const i = recipes.findIndex((r) => r.name === e.target.value)
            update(i, {...recipes[i].fields}, color)
          }}
        >
          {names.map((name) => {
            return (
              <option
                key={name}
                value={name}
                disabled={name === 'mat' && !picked}
              >
                {t('pg.modeling.surface.' + name)}
              </option>
            )
          })}
        </select>
        {recipe.name === 'mat' || recipe.name === 'vcolor' ? (
          <input
            type="color"
            aria-label={t('pg.modeling.recipeField.color')}
            value={color}
            onChange={(e) => update(index, fields, e.target.value)}
          />
        ) : (
          Object.entries(fields).map(([key, value]) => (
            <label key={key}>
              {t('pg.modeling.recipeField.' + key)}
              {(key === 'weighted' || key === 'crease') && (
                <input
                  type="checkbox"
                  checked={value !== 'false'}
                  onChange={(e) =>
                    update(
                      index,
                      {
                        ...fields,
                        [key]: e.target.checked
                          ? key === 'crease'
                            ? '45'
                            : 'true'
                          : 'false',
                      },
                      color,
                    )
                  }
                />
              )}
              {key !== 'weighted' &&
                (key !== 'crease' || value !== 'false') && (
                  <input
                    style={field}
                    value={value}
                    onChange={(e) =>
                      update(index, {...fields, [key]: e.target.value}, color)
                    }
                  />
                )}
              {ranges[key] && Number.isFinite(Number(value)) && (
                <input
                  type="range"
                  aria-label={t('pg.modeling.recipeField.' + key)}
                  min={ranges[key][0]}
                  max={ranges[key][1]}
                  step={ranges[key][2]}
                  value={Number(value)}
                  onChange={(e) =>
                    update(index, {...fields, [key]: e.target.value}, color)
                  }
                />
              )}
            </label>
          ))
        )}
        {recipe.name === 'unwrap' && (
          <svg
            data-uv-preview
            aria-label="UV"
            viewBox="0 0 200 200"
            width="200"
            height="200"
            style={{background: '#151718'}}
          >
            <rect
              x="10"
              y="10"
              width="180"
              height="180"
              fill="none"
              stroke="#888"
            />
            <path
              d={lines.join('')}
              fill="none"
              stroke="#7ac7d4"
              strokeWidth="0.5"
            />
          </svg>
        )}
        {status === 'invalid' && (
          <span role="alert">{t('pg.modeling.rejected')}</span>
        )}
        <div className="cs-sketch-tools" style={{display: 'flex', gap: 6}}>
          <button
            type="button"
            data-primary
            disabled={status !== 'ready' && status !== 'pending'}
            onClick={commit}
          >
            {t('pg.modeling.apply')}
          </button>
          <button type="button" onClick={cancel}>
            {t('pg.modeling.cancel')}
          </button>
        </div>
      </div>
    </dialog>,
    document.body,
  )
}
