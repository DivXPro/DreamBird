import React from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {pointerEventsAutoInNormalMode} from '@dreamerbird/workbench/css'
import styled from 'styled-components'

const Form = styled.form`
  ${pointerEventsAutoInNormalMode};
  display: grid;
  gap: 6px;
  margin: 2px 8px 6px calc(8px + var(--depth) * 16px);
  padding: 8px;
  border: 1px solid var(--theatre-panel-border);
  border-radius: 6px;
  background: var(--theatre-input-bg);

  label {
    display: grid;
    gap: 4px;
  }

  input,
  select {
    min-width: 0;
    width: 100%;
  }

  button,
  input,
  select {
    border: 1px solid var(--theatre-panel-border);
    border-radius: 4px;
    padding: 4px;
    color: inherit;
    background: var(--theatre-panel-bg);
  }

  button:disabled {
    opacity: 0.5;
  }

  p {
    margin: 0;
  }
`

const Actions = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
`

export type OutlineStructureOperation =
  | 'name'
  | 'duplicate'
  | 'parent'
  | 'makeIndependent'

export type OutlineStructureDraft = {
  operation: OutlineStructureOperation
  value: string
  candidates?: readonly {uid: string; key: string}[]
  guard: () => boolean
  valid: (value: string) => boolean
  save: (value: string) => void
}

export function OutlineStructureEditor({
  draft,
  onChange,
  onDismiss,
}: {
  draft: OutlineStructureDraft
  onChange: (value: string) => void
  onDismiss: () => void
}) {
  const t = useT()
  const {operation, value, candidates, guard, valid, save} = draft
  const label = t('shared.structure.' + operation)
  const enabled = guard()
  return (
    <Form
      aria-label={label}
      onSubmit={(event) => {
        event.preventDefault()
        if (!guard() || !valid(value)) return
        onDismiss()
        save(value)
      }}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape') onDismiss()
      }}
    >
      {(operation === 'name' || operation === 'duplicate') && (
        <label>
          {t('shared.structureObjectName')}
          <input
            data-testid="shared-structure-value"
            autoFocus
            disabled={!enabled}
            maxLength={64}
            value={value}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => onChange(event.target.value)}
          />
        </label>
      )}
      {operation === 'parent' && (
        <label>
          {label}
          <select
            data-testid="shared-structure-value"
            autoFocus
            disabled={!enabled}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          >
            <option value="">{t('shared.structureRoot')}</option>
            {candidates?.map(({uid, key}) => (
              <option key={uid} value={uid}>
                {key}
              </option>
            ))}
          </select>
        </label>
      )}
      {operation === 'makeIndependent' && <p>{label}</p>}
      {operation === 'name' && <p>{t('shared.structureHistory')}</p>}
      <Actions>
        <button
          type="submit"
          data-testid="shared-structure-confirm"
          autoFocus={operation === 'makeIndependent'}
          disabled={!enabled || !valid(value)}
        >
          {t('shared.structureConfirm')}
        </button>
        <button type="button" onClick={onDismiss}>
          {t('shared.structureCancel')}
        </button>
      </Actions>
    </Form>
  )
}
