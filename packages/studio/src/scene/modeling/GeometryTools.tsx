import React, {useRef, useState} from 'react'
import {useT} from '@dreamerbird/studio/i18n'
import {DetailPanelButton as Button} from '../../runtime'
import type {SolidController} from './commands'
import type {Viewport} from './DirectEdit'
import type {Effect} from './document'
import {InvalidGeometry, outputFormats, type GeometryRequest} from './kernel'
import {snapshot} from './topology'

export type RecipeAsset = NonNullable<
  Extract<Effect, {kind: 'recipe'}>['asset']
>
const control: React.CSSProperties = {
  width: '100%',
  minWidth: 0,
  boxSizing: 'border-box',
  color: 'inherit',
  background: 'var(--theatre-ui-hover,#343637)',
  padding: 4,
  border: '1px solid #8884',
  borderRadius: 4,
}

function download(format: GeometryRequest['format'], data: Uint8Array) {
  const url = URL.createObjectURL(
    new Blob([data.slice().buffer], {type: 'application/octet-stream'}),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = 'studio.' + format
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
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
  expanded,
}: {
  controller: SolidController
  revision: string
  viewport: Viewport
  disabled: boolean
  expanded?: boolean
  onAsset: (asset: RecipeAsset) => void
}) {
  const t = useT()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [height, setHeight] = useState('0')
  const [peer, setPeer] = useState('')
  const [tools, setTools] = useState(viewport.operands)
  const [report, setReport] = useState<Report>()
  const [format, setFormat] = useState<GeometryRequest['format']>('step')
  async function load(file: File) {
    const ext = file.name.split('.').pop()?.toLowerCase()
    setBusy(true)
    setError('')
    try {
      if (
        !file.size ||
        file.size > 180 * 1024 ||
        (ext !== 'glb' && ext !== 'obj' && ext !== 'stl')
      )
        throw new Error()
      const bytes = new Uint8Array(await file.arrayBuffer())
      let bin = ''
      for (let i = 0; i < bytes.length; i += 8192)
        bin += String.fromCharCode(...bytes.subarray(i, i + 8192))
      if (controller.revision() === revision && controller.isExact())
        onAsset({format: ext, data: btoa(bin)})
    } catch {
      setError(t('pg.modeling.recipeLimit'))
    } finally {
      setBusy(false)
    }
  }
  async function output(kind: GeometryRequest['format'], inspect = false) {
    setBusy(true)
    setReport(undefined)
    setError('')
    try {
      const compare = kind === 'json' && peer
      const points = () => {
        const other = viewport.operands().find((o) => o.key === peer)
        return other ? snapshot(viewport.mesh, other.mesh) : undefined
      }
      if (
        kind === 'json' &&
        (!height.trim() || !Number.isFinite(Number(height)))
      )
        throw new InvalidGeometry()
      const bytes = await controller.geometry(
        {
          format: kind,
          height: Number(height),
        },
        compare ? points : undefined,
      )
      if (controller.revision() !== revision) return
      if (inspect) {
        const text = new TextDecoder().decode(bytes)
        setReport({...JSON.parse(text), text, revision})
      } else download(kind, bytes)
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
      <div style={{padding: '4px 8px'}}>
        <input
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
          {t('pg.modeling.recipeImport')}
        </Button>{' '}
        <small>{t('pg.modeling.recipeLimit')}</small>
      </div>
      <details
        data-geometry-tools
        open={expanded || undefined}
        onToggle={() => setTools(viewport.operands())}
        style={{padding: '6px 8px'}}
      >
        <summary style={{cursor: 'pointer'}}>
          {t('pg.modeling.recipeReport')} · {t('pg.modeling.recipeOutput')}
        </summary>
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
            <input
              style={control}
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
          <select
            style={control}
            disabled={busy}
            aria-label={t('pg.modeling.recipePeer')}
            value={peer}
            onFocus={() => setTools(viewport.operands())}
            onChange={(e) => {
              setPeer(e.target.value)
              setReport(undefined)
            }}
          >
            <option value="">{t('pg.modeling.recipePeer')}</option>
            {tools.map((o) => (
              <option key={o.key} value={o.key}>
                {o.key}
              </option>
            ))}
          </select>
          <Button
            type="button"
            disabled={busy}
            onClick={() => void output('json', true)}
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
                      style={{display: 'flex', justifyContent: 'space-between'}}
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
          <select
            style={control}
            disabled={busy}
            value={format}
            aria-label={t('pg.modeling.recipeOutput')}
            onChange={(e) =>
              setFormat(e.target.value as GeometryRequest['format'])
            }
          >
            {outputFormats.map((f) => (
              <option key={f} value={f}>
                {f.toUpperCase()}
              </option>
            ))}
          </select>
          <Button
            type="button"
            disabled={busy}
            onClick={() => void output(format)}
          >
            {t('pg.modeling.recipeOutput')}
          </Button>
        </div>
      </details>
      {error && (
        <div role="alert" style={{padding: 8}}>
          {error}
        </div>
      )}
    </>
  )
}
