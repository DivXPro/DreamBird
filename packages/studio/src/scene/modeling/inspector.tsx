import React, {useEffect, useSyncExternalStore} from 'react'
import {useT} from '@dreamerbird/studio/i18n'
import {BasicNumberInput, PropertyNumberField} from '../../runtime'
import {useProjectReadOnly, useProjectUserEditing} from '../projectUserEditing'
import type {BoxController} from './commands'
import {dimensions} from './document'

export function BoxInspector({controller}: {controller: BoxController}) {
  const t = useT()
  const {size, status} = useSyncExternalStore(
    controller.subscribe,
    controller.read,
  )
  const locked = useProjectReadOnly(useProjectUserEditing(controller.projectId))
  const readOnly = locked || !controller.editable || status !== 'ready'
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') controller.cancel()
    }
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('keydown', escape, true)
      controller.cancel()
    }
  }, [controller])
  if (status === 'unsupported')
    return <div role="status">{t('pg.modeling.unsupported')}</div>
  return (
    <>
      {dimensions.map((field) => {
        const label = t('pg.modeling.' + field)
        return (
          <label
            key={field}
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
                name={field}
                projectId={controller.projectId}
                suffix="m"
                value={size[field]}
                inputMode="decimal"
                range={[0.001, 10000]}
                readOnly={readOnly}
                dragSnapSteps={[0.1, 0.01]}
                nudge={({deltaX}) => deltaX * 0.01}
                isValid={(value) => value >= 0.001 && value <= 10000}
                temporarilySetValue={(value) =>
                  void controller.change(field, value, false)
                }
                discardTemporaryValue={controller.cancel}
                permanentlySetValue={(value) =>
                  void controller.change(field, value, true)
                }
              />
            </PropertyNumberField>
          </label>
        )
      })}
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
