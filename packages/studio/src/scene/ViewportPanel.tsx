import {Button, Input, Checkbox} from './ui/controls'
import {Select, SelectItem} from './ui/select'
import {Magnet, SlidersHorizontal} from '@phosphor-icons/react'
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
      if (e.repeat || transforming || grabInProgress()) return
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
    <SelectItem key={key} value={key}>
      {label(key)}
    </SelectItem>
  )
  const pivot = (
    <Select
      aria-label={label('pivot')}
      title={label('pivot') + ' · ' + label(settings.pivot)}
      value={settings.pivot}
      onValueChange={(nextValue) =>
        patch({pivot: nextValue as typeof settings.pivot})
      }
    >
      {['median', 'active', 'cursor', 'individual'].map(option)}
    </Select>
  )
  const orientation = (
    <Select
      aria-label={label('orientation')}
      title={label('orientation') + ' · ' + label(settings.orientation)}
      value={settings.orientation}
      onValueChange={(nextValue) =>
        patch({orientation: nextValue as typeof settings.orientation})
      }
    >
      {['global', 'local'].map(option)}
    </Select>
  )
  return (
    <>
      <Button
        type="button"
        className="cs-viewport-panel-toggle"
        aria-label={label('toggle')}
        aria-keyshortcuts="N"
        title={label('toggle') + ' · N'}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <SlidersHorizontal size={17} aria-hidden />
      </Button>
      <div className="cs-viewport-settings-strip">
        {pivot}
        {orientation}
        <Button
          type="button"
          aria-label={label('snap')}
          title={label('snap') + ' · Shift+Tab'}
          aria-keyshortcuts="Shift+Tab"
          aria-pressed={settings.snap}
          onClick={() => patch({snap: !settings.snap})}
        >
          <Magnet size={16} aria-hidden />
        </Button>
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
            <Checkbox
              checked={settings.snap}
              onCheckedChange={(isChecked) => patch({snap: isChecked})}
            />
            {label('snap')}
          </label>
          <label>
            {label('snapTarget')}
            <Select
              value={settings.snapTarget}
              onValueChange={(nextValue) =>
                patch({
                  snapTarget: nextValue as typeof settings.snapTarget,
                })
              }
            >
              {(['increment', 'vertex', 'edge', 'face'] as const).map((v) => (
                <SelectItem key={v} value={v}>
                  {label(v)}
                </SelectItem>
              ))}
            </Select>
          </label>
          <label>
            {label('step')}
            <Input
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
              <Input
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
          <Button type="button" onClick={() => patch({cursor: [0, 0, 0]})}>
            {label('resetCursor')}
          </Button>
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
