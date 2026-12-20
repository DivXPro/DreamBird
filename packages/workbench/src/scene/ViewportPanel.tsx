import {registerShortcuts} from './interaction'
import {Button, Input, Checkbox} from './ui/controls'
import {Select, SelectItem} from './ui/select'
import {Tooltip} from './ui/tooltip'
import {
  type Icon,
  CaretDown,
  CirclesFour,
  Crosshair,
  PersonSimpleWalk,
  Cube,
  Globe,
  Intersect,
  Magnet,
  SelectionForeground,
  SlidersHorizontal,
} from '@phosphor-icons/react'
import React, {useEffect, useState} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {
  type ViewportSettings,
  patchSettings,
  readSettings,
  useViewportSettings,
  useTransformStatus,
} from './viewportSettings'
import {viewportChord} from './viewportKeymap'
import {grabInProgress} from './modalGrab'

const pivotIcons: Record<ViewportSettings['pivot'], Icon> = {
  median: Intersect,
  active: SelectionForeground,
  cursor: Crosshair,
  individual: CirclesFour,
}
const orientationIcons: Record<ViewportSettings['orientation'], Icon> = {
  global: Globe,
  local: Cube,
}

export type ViewportFreeRoamControls = {
  active: boolean
  disabled?: boolean
  onToggle: () => void
}

export type ViewportPanelProps = {
  canvas: HTMLCanvasElement | null
  freeRoam?: ViewportFreeRoamControls
}

export function ViewportPanel({
  viewport,
  disabled = false,
  children,
}: {
  disabled?: boolean
  viewport?: ViewportPanelProps
  children: (
    controls: React.ReactNode,
    panel: React.ReactNode,
  ) => React.ReactNode
}) {
  const {canvas = null} = viewport ?? {}
  const enabled = !!viewport && !disabled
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
    return registerShortcuts('viewport', keydown)
  }, [canvas, transforming, enabled])
  if (!viewport) return children(null, null)
  const patch = (value: Parameters<typeof patchSettings>[1]) => {
    if (canvas) patchSettings(canvas, value)
  }
  const label = (key: string) => t(`pg.viewport.${key}`)
  const custom =
    settings.pivot !== 'median' || settings.orientation !== 'global'
  const summary = [label(settings.pivot), label(settings.orientation)].join(
    ' · ',
  )
  const snapTarget = (toolbar: boolean) => (
    <Select
      disabled={disabled}
      aria-label={label('snapTarget')}
      aria-description={label(settings.snapTarget)}
      title={label('snapTarget') + ' · ' + label(settings.snapTarget)}
      toolbarIcon={toolbar ? CaretDown : undefined}
      tabIndex={toolbar ? -1 : undefined}
      className={toolbar ? 'cs-snap-target' : undefined}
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
  )
  const selector = (kind: 'pivot' | 'orientation', toolbar: boolean) => {
    const icons: Record<string, Icon> =
      kind === 'pivot' ? pivotIcons : orientationIcons
    const current = settings[kind]
    return (
      <Select
        disabled={disabled}
        tabIndex={toolbar ? -1 : undefined}
        aria-label={label(kind)}
        aria-description={label(current)}
        title={label(kind) + ' · ' + label(current)}
        toolbarIcon={toolbar ? icons[current] : undefined}
        value={current}
        onValueChange={(value) => {
          if (Object.hasOwn(icons, value)) patch({[kind]: value})
        }}
      >
        {Object.entries(icons).map(([key, icon]) => (
          <SelectItem key={key} value={key} icon={icon}>
            {label(key)}
          </SelectItem>
        ))}
      </Select>
    )
  }
  return (
    <>
      {children(
        <div
          className="cs-toolbar-group cs-viewport-settings-strip"
          role="group"
          aria-label={label('settings')}
        >
          {selector('pivot', true)}
          {selector('orientation', true)}
          <div className="cs-snap-control">
            <Button
              className="cs-toolbar-button"
              type="button"
              tabIndex={-1}
              disabled={disabled}
              aria-label={label('snap')}
              title={label('snap') + ' · Shift+Tab'}
              aria-keyshortcuts="Shift+Tab"
              aria-pressed={settings.snap}
              onClick={() => patch({snap: !settings.snap})}
            >
              <Magnet size={16} aria-hidden />
            </Button>
            {snapTarget(true)}
          </div>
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
              tabIndex={-1}
              aria-label={label('toggle')}
              aria-description={summary}
              aria-keyshortcuts="N"
              disabled={disabled}
              aria-expanded={enabled && open}
              onClick={() => setOpen(!open)}
            >
              <SlidersHorizontal size={16} aria-hidden />
            </Button>
          </Tooltip>
          {viewport.freeRoam && (
            <Tooltip
              content={
                <>
                  {t(
                    viewport.freeRoam.active
                      ? 'pg.freeRoam.exitHint'
                      : 'pg.freeRoam.enterHint',
                  )}
                  <span>
                    {t(
                      viewport.freeRoam.active
                        ? 'pg.freeRoam.exit'
                        : 'pg.freeRoam.hint',
                    )}
                  </span>
                </>
              }
            >
              <Button
                type="button"
                className="cs-toolbar-button cs-free-roam-toggle"
                tabIndex={-1}
                disabled={
                  !viewport.freeRoam.active &&
                  (viewport.freeRoam.disabled || disabled)
                }
                aria-label={t(
                  viewport.freeRoam.active
                    ? 'pg.freeRoam.exit'
                    : 'pg.freeRoam.enter',
                )}
                aria-pressed={viewport.freeRoam.active}
                onClick={viewport.freeRoam.onToggle}
              >
                <PersonSimpleWalk size={16} aria-hidden />
              </Button>
            </Tooltip>
          )}
        </div>,
        enabled && open && (
          <aside className="cs-viewport-panel" aria-label={label('settings')}>
            <h3>{label('settings')}</h3>
            <label>
              {label('pivot')}
              {selector('pivot', false)}
            </label>
            <label>
              {label('orientation')}
              {selector('orientation', false)}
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
              {snapTarget(false)}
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
