import React, {useEffect, useState} from 'react'
import {useT} from '@dreamerbird/studio/i18n'
import {
  patchSettings,
  readSettings,
  useViewportSettings,
  useTransformStatus,
} from './viewportSettings'
import {viewportChord} from './viewportKeymap'
import {grabInProgress} from './modalGrab'

export function ViewportPanel({
  canvas,
  mode,
}: {
  canvas: HTMLCanvasElement | null
  mode?: string
}) {
  const t = useT()
  const settings = useViewportSettings(canvas)
  const status = useTransformStatus(canvas)
  const transforming = !!status
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (
        e.repeat ||
        transforming ||
        grabInProgress() ||
        document.querySelector('dialog[open]')
      )
        return
      const chord = viewportChord(e)
      if (chord === 'N') {
        e.preventDefault()
        setOpen((value) => !value)
      } else if (
        chord === 'Shift+Tab' &&
        canvas &&
        (e.target === document.body || e.target === canvas)
      ) {
        e.preventDefault()
        patchSettings(canvas, {snap: !readSettings(canvas).snap})
      }
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [canvas, transforming])
  const patch = (value: Parameters<typeof patchSettings>[1]) => {
    if (canvas) patchSettings(canvas, value)
  }
  const label = (key: string) => t(`pg.viewport.${key}`)
  const option = (key: string) => (
    <option key={key} value={key}>
      {label(key)}
    </option>
  )
  const pivot = (
    <select
      aria-label={label('pivot')}
      value={settings.pivot}
      onChange={(event) =>
        patch({pivot: event.target.value as typeof settings.pivot})
      }
    >
      {['median', 'active', 'cursor', 'individual'].map(option)}
    </select>
  )
  const orientation = (
    <select
      aria-label={label('orientation')}
      value={settings.orientation}
      onChange={(event) =>
        patch({orientation: event.target.value as typeof settings.orientation})
      }
    >
      {['global', 'local'].map(option)}
    </select>
  )
  return (
    <>
      <button
        type="button"
        className="cs-viewport-panel-toggle"
        aria-label={label('toggle')}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        N
      </button>
      <div className="cs-viewport-settings-strip">
        {pivot}
        {orientation}
        <button
          type="button"
          aria-pressed={settings.snap}
          onClick={() => patch({snap: !settings.snap})}
        >
          {label('snap')}
        </button>
      </div>
      {open && (
        <aside className="cs-viewport-panel" aria-label={label('settings')}>
          <h3>{label('settings')}</h3>
          <label>
            {label('pivot')}
            {pivot}
          </label>
          <label>
            {label('orientation')}
            {orientation}
          </label>
          <label className="cs-viewport-check">
            <input
              type="checkbox"
              checked={settings.snap}
              onChange={(e) => patch({snap: e.target.checked})}
            />
            {label('snap')}
          </label>
          <label>
            {label('snapTarget')}
            <select
              value={settings.snapTarget}
              onChange={(e) =>
                patch({
                  snapTarget: e.target.value as typeof settings.snapTarget,
                })
              }
            >
              {(['increment', 'vertex', 'edge', 'face'] as const).map((v) => (
                <option key={v} value={v}>
                  {label(v)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {label('step')}
            <input
              type="number"
              min="0.001"
              step="any"
              value={settings.step}
              onChange={(e) => {
                const n = e.currentTarget.valueAsNumber
                if (Number.isFinite(n) && n > 0) patch({step: n})
              }}
            />
          </label>
          <h3>{label('cursorWorld')}</h3>
          {(['X', 'Y', 'Z'] as const).map((axis, index) => (
            <label key={axis}>
              {axis}
              <input
                aria-label={`${label('cursorWorld')} ${axis}`}
                type="number"
                step="any"
                value={settings.cursor[index]}
                onChange={(e) => {
                  const n = e.currentTarget.valueAsNumber
                  if (Number.isFinite(n)) {
                    const cursor: [number, number, number] = [
                      ...settings.cursor,
                    ]
                    cursor[index] = n
                    patch({cursor})
                  }
                }}
              />
            </label>
          ))}
          <button type="button" onClick={() => patch({cursor: [0, 0, 0]})}>
            {label('resetCursor')}
          </button>
          <small>{label('placeCursor')}</small>
        </aside>
      )}
      <div className="cs-viewport-status" role="status">
        {status ? (
          <>
            {label(status.mode)} {status.axis || ''} {status.value}{' '}
            {status.snap ? ` · ${label('snap')}` : ''}
            {status.fine ? ` · ${label('fine')}` : ''}
          </>
        ) : (
          <>
            {mode ? label(mode) : label('ready')} · {label(settings.pivot)} ·{' '}
            {label(settings.orientation)}
            {settings.snap ? ` · ${label('snap')}` : ''}
          </>
        )}
      </div>
    </>
  )
}
