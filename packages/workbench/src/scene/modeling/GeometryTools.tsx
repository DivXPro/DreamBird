import {geometryLimits} from './budget'
import {ModelDialog} from '../ui/dialog'
import {Button, Input, Disclosure} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import {UploadSimple} from '@phosphor-icons/react'
import React, {useRef, useState} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import type {SolidController} from './commands'
import type {Viewport} from './DirectEdit'
import {remainingImportBytes, type Effect} from './document'
import {InvalidGeometry} from './kernel'
import {snapshot} from './topology'

export type RecipeAsset = NonNullable<
  Extract<Effect, {kind: 'recipe'}>['asset']
>

function download(format: 'glb' | 'obj', data: Uint8Array) {
  const url = URL.createObjectURL(
    new Blob([data.slice().buffer], {type: 'application/octet-stream'}),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = 'studio.' + format
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export function ExportModel({
  controller,
  close,
}: {
  controller: SolidController
  close: () => void
}) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const title = t('pg.modeling.recipeOutput')
  async function output(format: 'glb' | 'obj') {
    setBusy(true)
    setError('')
    try {
      download(format, await controller.geometry({format}))
      close()
    } catch (e) {
      setError(
        (e instanceof InvalidGeometry && e.detail) || t('pg.modeling.failed'),
      )
      setBusy(false)
    }
  }
  return (
    <ModelDialog
      className="cs-operator-menu"
      aria-label={title}
      aria-busy={busy}
      dismissOnOutside
      onDismiss={busy ? undefined : close}
    >
      <div style={{display: 'grid', gap: 8, padding: 10}}>
        <strong>{title}</strong>
        {(['glb', 'obj'] as const).map((format) => (
          <Button
            key={format}
            disabled={busy}
            onClick={() => void output(format)}
          >
            {format.toUpperCase()}
          </Button>
        ))}
        {error && <div role="alert">{error}</div>}
        <Button disabled={busy} onClick={close}>
          {t('pg.modeling.cancel')}
        </Button>
      </div>
    </ModelDialog>
  )
}

type Report = {
  text: string
  revision: string
  metrics: {volume: number; surface_area: number}
  section: {area: number}
  clearance?: {min_distance: number}
}
function summary(report: Report) {
  return [
    ['Volume', report.metrics.volume, 'm³'],
    ['Area', report.metrics.surface_area, 'm²'],
    ['CrossSection', report.section.area, 'm²'],
    ['Clearance', report.clearance?.min_distance, 'm'],
  ] as const
}
export function GeometryTools({
  controller,
  revision,
  viewport,
  disabled,
  onAsset,
  importOnly,
}: {
  controller: SolidController
  revision: string
  viewport: Viewport
  disabled: boolean
  importOnly?: boolean
  onAsset: (
    format: RecipeAsset['format'],
    bytes: Uint8Array,
  ) => void | Promise<void>
}) {
  const t = useT()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [height, setHeight] = useState('0')
  const [peer, setPeer] = useState('')
  const [tools, setTools] = useState(viewport.operands)
  const [report, setReport] = useState<Report>()
  const importLimit = t('pg.modeling.recipeLimit', {
    size: `${geometryLimits.maxImportBytes / (1024 * 1024)} MiB`,
  })
  async function load(file: File) {
    const ext = file.name.split('.').pop()?.toLowerCase()
    setBusy(true)
    setError('')
    try {
      if (
        !file.size ||
        file.size > geometryLimits.maxImportBytes ||
        (ext !== 'glb' && ext !== 'obj' && ext !== 'stl')
      )
        throw new Error()
      const remaining = remainingImportBytes(controller.read().shape)
      if (file.size > remaining) {
        setError(
          t('pg.modeling.recipeLimit', {
            size: remaining.toLocaleString() + ' B',
          }),
        )
        return
      }
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (controller.revision() === revision && controller.isExact())
        await onAsset(ext, bytes)
    } catch {
      setError(importLimit)
    } finally {
      setBusy(false)
    }
  }
  async function inspect() {
    setBusy(true)
    setReport(undefined)
    setError('')
    try {
      const points = () => {
        const other = viewport.operands().find((o) => o.key === peer)
        return other ? snapshot(viewport.mesh, other.mesh) : undefined
      }
      if (!height.trim() || !Number.isFinite(Number(height)))
        throw new InvalidGeometry()
      const bytes = await controller.geometry(
        {
          format: 'json',
          height: Number(height),
        },
        peer ? points : undefined,
      )
      if (controller.revision() !== revision) return

      const text = new TextDecoder().decode(bytes)
      setReport({...JSON.parse(text), text, revision})
    } catch (e) {
      setError(
        (e instanceof InvalidGeometry && e.detail) || t('pg.modeling.failed'),
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="cs-model-import">
        <Input
          ref={input}
          hidden
          type="file"
          accept=".glb,.obj,.stl"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void load(file)
          }}
        />
        <Button
          type="button"
          disabled={disabled || busy}
          onClick={() => input.current?.click()}
        >
          <UploadSimple size={16} aria-hidden />
          {t('pg.modeling.recipeImport')}
        </Button>{' '}
        <small>{importLimit}</small>
      </div>
      {!importOnly && (
        <Disclosure
          data-geometry-tools
          onOpenChange={() => setTools(viewport.operands())}
          className="cs-model-section"
          label={t('pg.modeling.recipeReport')}
        >
          <div
            style={{
              display: 'grid',
              gap: 6,
              gridTemplateColumns: 'minmax(0,1fr)',
              paddingTop: 6,
            }}
          >
            <label>
              {t('pg.modeling.recipeSection')} (m)
              <Input
                className="cs-ui-input cs-model-field"
                type="number"
                step="any"
                value={height}
                disabled={busy}
                onChange={(e) => {
                  setHeight(e.target.value)
                  setReport(undefined)
                }}
              />
            </label>
            <Select
              className="cs-ui-input cs-model-field"
              disabled={busy}
              aria-label={t('pg.modeling.recipePeer')}
              value={peer}
              onFocus={() => setTools(viewport.operands())}
              onValueChange={(nextValue) => {
                setPeer(nextValue)
                setReport(undefined)
              }}
            >
              <SelectItem value="">{t('pg.modeling.recipePeer')}</SelectItem>
              {tools.map((o) => (
                <SelectItem key={o.key} value={o.key}>
                  {o.key}
                </SelectItem>
              ))}
            </Select>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void inspect()}
            >
              {t('pg.modeling.recipeReport')}
            </Button>
            {report?.revision === revision && (
              <>
                {summary(report).map(
                  ([label, value, unit]) =>
                    typeof value === 'number' && (
                      <div
                        key={label}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                        }}
                      >
                        <span>{t('pg.modeling.recipe' + label)}</span>
                        <strong>
                          {Number(value.toPrecision(6))} {unit}
                        </strong>
                      </div>
                    ),
                )}
                <pre
                  style={{
                    maxHeight: 220,
                    overflow: 'auto',
                    userSelect: 'text',
                    margin: 0,
                  }}
                >
                  {report.text.slice(0, 32000)}
                  {report.text.length > 32000 ? '…' : ''}
                </pre>
              </>
            )}
          </div>
        </Disclosure>
      )}
      {error && (
        <div role="alert" style={{padding: 8}}>
          {error}
        </div>
      )}
    </>
  )
}
