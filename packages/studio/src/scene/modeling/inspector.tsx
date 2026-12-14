import {OpeningHandles} from './OpeningHandles'
import type {FaceSelection} from './selection'
import React, {useEffect, useState, useSyncExternalStore} from 'react'
import {useT} from '@dreamerbird/studio/i18n'
import {
  BasicNumberInput,
  PropertyNumberField,
  DetailPanelButton,
} from '../../runtime'
import {useProjectReadOnly, useProjectUserEditing} from '../projectUserEditing'
import type {SolidController} from './commands'
import {box, dimensions, type Solid, type Opening} from './document'
import {Sketch} from './Sketch'

export function SolidInspector({
  controller,
  faces,
}: {
  controller: SolidController
  faces: FaceSelection
}) {
  const t = useT()
  const {size, shape, status, invalid} = useSyncExternalStore(
    controller.subscribe,
    controller.read,
  )
  const picking = useSyncExternalStore(faces.subscribe, faces.read)
  const role = picking?.role
  const faceLabel =
    role === undefined
      ? ''
      : role >= 16
        ? '#' + (role - 15)
        : ['+Z', '−Z', '+X', '−X', '+Y', '−Y', '+X', '−X', '−Y', '+Y'][role]
  const locked = useProjectReadOnly(useProjectUserEditing(controller.projectId))
  const readOnly = locked || !controller.editable || status !== 'ready'
  const [draft, setDraft] = useState<{initial: Solid; revision: string}>()
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (faces.read()) {
          faces.stop()
          event.stopImmediatePropagation()
        }
        controller.cancel()
      }
    }
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('keydown', escape, true)
      faces.stop()
      controller.cancel()
    }
  }, [controller, faces])
  useEffect(() => {
    if (locked) {
      faces.stop()
      setDraft(undefined)
    }
  }, [locked, faces])
  if (status === 'unsupported')
    return <div role="status">{t('pg.modeling.unsupported')}</div>
  function field(
    name: string,
    value: number,
    update: (value: number) => Solid,
    min = 0.001,
  ) {
    const label = t('pg.modeling.' + name)
    return (
      <label
        key={name}
        style={{
          display: 'grid',
          gridTemplateColumns: '42% 1fr',
          alignItems: 'center',
          paddingInline: 8,
          minHeight: 'var(--detail-row-height)',
        }}
      >
        {label}
        <PropertyNumberField>
          <BasicNumberInput
            cancelOnEscape
            aria-label={label}
            name={name}
            projectId={controller.projectId}
            suffix="m"
            value={value}
            inputMode="decimal"
            range={[min, 10000]}
            readOnly={readOnly}
            dragSnapSteps={[0.1, 0.01]}
            nudge={({deltaX}) => deltaX * 0.01}
            isValid={(v) => v >= min && v <= 10000}
            temporarilySetValue={(v) =>
              void controller.change(update(v), false)
            }
            discardTemporaryValue={controller.cancel}
            permanentlySetValue={(v) => void controller.change(update(v), true)}
          />
        </PropertyNumberField>
      </label>
    )
  }
  const cut = shape.kind === 'box' ? shape.opening : undefined
  const withCut = (opening: Opening): Solid => ({
    size,
    shape: {kind: 'box', opening},
  })
  const addCut = (window: boolean) => {
    const bottom = window ? Math.min(0.9, size.height * 0.3) : 0
    const width = Math.min(1, size.width * 0.6),
      height = Math.min(
        window ? 1.2 : 2.25,
        size.height * (window ? 0.4 : 0.75),
      )
    void controller.change(
      withCut({width, height, centerX: 0, bottom, enabled: true}),
      true,
    )
  }
  const actions: React.CSSProperties = {
    display: 'flex',
    gap: 5,
    padding: '5px 8px',
  }
  return (
    <>
      <div style={actions}>
        <DetailPanelButton
          type="button"
          disabled={readOnly}
          aria-pressed={!!picking}
          onClick={faces.toggle}
          style={{borderColor: picking ? 'var(--theatre-accent)' : undefined}}
        >
          {t('pg.modeling.face')}
          {role !== undefined ? ' · ' + faceLabel : ''}
        </DetailPanelButton>
      </div>
      {dimensions
        .filter((k) => shape.kind === 'box' || k === 'height')
        .map((k) =>
          field(k, size[k], (v) => ({shape, size: {...size, [k]: v}})),
        )}
      {shape.kind === 'profile' ? (
        <div style={actions}>
          <DetailPanelButton
            type="button"
            disabled={readOnly}
            onClick={() =>
              setDraft({
                initial: {shape, size},
                revision: controller.revision(),
              })
            }
          >
            {t('pg.modeling.edit')}
          </DetailPanelButton>
        </div>
      ) : cut ? (
        <>
          <div style={actions}>
            <label
              style={{flex: 1, display: 'flex', alignItems: 'center', gap: 5}}
            >
              <input
                type="checkbox"
                disabled={readOnly}
                checked={cut.enabled}
                onChange={() =>
                  void controller.change(
                    withCut({...cut, enabled: !cut.enabled}),
                    true,
                  )
                }
              />
              {t('pg.modeling.opening')}
            </label>
            <DetailPanelButton
              type="button"
              disabled={readOnly}
              onClick={() => void controller.change({shape: box, size}, true)}
            >
              {t('pg.modeling.remove')}
            </DetailPanelButton>
          </div>
          {cut.enabled && (
            <OpeningHandles
              controller={controller}
              size={size}
              cut={cut}
              readOnly={readOnly}
            />
          )}
          {field('cutWidth', cut.width, (v) => withCut({...cut, width: v}))}
          {field('cutHeight', cut.height, (v) => withCut({...cut, height: v}))}
          {field(
            'centerX',
            cut.centerX,
            (v) => withCut({...cut, centerX: v}),
            -10000,
          )}
          {field('bottom', cut.bottom, (v) => withCut({...cut, bottom: v}), 0)}
        </>
      ) : (
        <div style={actions}>
          <DetailPanelButton
            type="button"
            disabled={
              readOnly || !!(picking?.pinned && role !== undefined && role > 1)
            }
            onClick={() => addCut(false)}
          >
            {t('pg.modeling.door')}
          </DetailPanelButton>
          <DetailPanelButton
            type="button"
            disabled={
              readOnly || !!(picking?.pinned && role !== undefined && role > 1)
            }
            onClick={() => addCut(true)}
          >
            {t('pg.modeling.window')}
          </DetailPanelButton>
        </div>
      )}
      {draft && !locked && (
        <Sketch
          initial={draft.initial}
          close={() => setDraft(undefined)}
          submit={(solid) => controller.change(solid, true, draft.revision)}
        />
      )}
      {invalid && (
        <div role="alert" style={{padding: 8}}>
          {t('pg.modeling.invalid')}
        </div>
      )}
      {status === 'failed' && (
        <div role="alert">
          {t('pg.modeling.failed')}{' '}
          <button type="button" onClick={controller.retry}>
            {t('pg.modeling.retry')}
          </button>
        </div>
      )}
    </>
  )
}
