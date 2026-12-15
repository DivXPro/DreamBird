import {Button, Input, Checkbox} from './ui/controls'
import {Select, SelectItem} from './ui/select'
import {Tooltip} from './ui/tooltip'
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

export type ViewportPanelProps = {
  canvas: HTMLCanvasElement | null
}

// Keep settings and keyboard ownership stable when their controls move
// between the scene row and the selection row.
export function ViewportPanel({
  viewport,
  children,
}: {
  viewport?: ViewportPanelProps
  children: (
    controls: React.ReactNode,
    panel: React.ReactNode,
  ) => React.ReactNode
}) {
  const {canvas = null} = viewport ?? {}
  const enabled = !!viewport
  const t = useT()
  const settings = useViewportSettings(canvas)
  const status = useTransformStatus(canvas)
  const transforming = !!status
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!enabled) {
      setOpen(false)
      return
    }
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
  }, [canvas, transforming, enabled])
  if (!enabled) return children(null, null)
  const patch = (value: Parameters<typeof patchSettings>[1]) => {
    if (canvas) patchSettings(canvas, value)
  }
  const label = (key: string) => t(`pg.viewport.${key}`)
  const custom =
    settings.pivot !== 'median' || settings.orientation !== 'global'
  const summary = [label(settings.pivot), label(settings.orientation)].join(
    ' · ',
  )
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
      {children(
        <div
          className="cs-toolbar-group cs-viewport-settings-strip"
          role="group"
          aria-label={label('settings')}
        >
          {pivot}
          {orientation}
          <Button
            className="cs-toolbar-button"
            type="button"
            aria-label={label('snap')}
            title={label('snap') + ' · Shift+Tab'}
            aria-keyshortcuts="Shift+Tab"
            aria-pressed={settings.snap}
            onClick={() => patch({snap: !settings.snap})}
          >
            <Magnet size={16} aria-hidden />
          </Button>
          <Tooltip
            content={
              <>
                {label('toggle')}
                <span>{summary}</span>
              </>
            }
          >
            <Button
              type="button"
              className="cs-toolbar-button cs-viewport-panel-toggle"
              data-custom-transform={custom || undefined}
              aria-label={label('toggle')}
              aria-description={summary}
              aria-keyshortcuts="N"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              <SlidersHorizontal size={16} aria-hidden />
            </Button>
          </Tooltip>
        </div>,
        open && (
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
        ),
      )}
      <div
        className="cs-viewport-hud"
        data-active={transforming || undefined}
        aria-hidden={!transforming}
      >
        {status && status.mode !== 'gesture' && (
          <span role="status">
            {label(status.mode)} {status.axis} {status.value}
          </span>
        )}
        {(status?.mode !== 'gesture' || !status.fixed) && (
          <>
            <span data-active={status?.snap || undefined}>
              <kbd>Ctrl</kbd> {label('snap')}
            </span>
            <span data-active={status?.fine || undefined}>
              <kbd>Shift</kbd> {label('fine')}
            </span>
          </>
        )}
        {(status?.mode === 'gesture' || status?.modal) && (
          <>
            <span>
              <kbd>Enter</kbd> {t('pg.lib.confirm')}
            </span>
            <span>
              <kbd>Esc</kbd> {t('pg.modeling.cancel')}
            </span>
          </>
        )}
      </div>
    </>
  )
}
