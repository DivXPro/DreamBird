import {RuntimePanel} from './RuntimePanel'
import React, {useState} from 'react'
import {useT, useI18n} from '@dreamerbird/workbench/i18n'
import type {EditCommand} from '../agent/editCommands'
import {Button, Input} from '../ui/controls'
import type {SceneIndex} from './domainScene'
import {parseOutline} from '../sceneOutline'
import {SharedProperties} from './SharedProperties'
import type {SharedWorkbench} from './sharedUi'

const operations = [
  'name',
  'display_name',
  'duplicate',
  'parent',
  'makeIndependent',
  'delete',
  'camera_delete',
  'path_delete',
] as const
type Operation = (typeof operations)[number] | 'mesh'
type Draft = {operation: Operation; uid: string; base: number; value: string}

function command({operation, uid, value}: Draft): EditCommand {
  switch (operation) {
    case 'mesh':
      return {uid, operation, args: [], options: {name: value}}
    case 'duplicate':
      return {uid, operation, args: [crypto.randomUUID(), value]}
    case 'display_name':
    case 'name':
    case 'parent':
      return {uid, operation, args: [value]}
    default:
      return {uid, operation, args: []}
  }
}

export function SharedStructure({
  shared,
  view,
  disabled,
}: {
  shared: SharedWorkbench
  view: ReturnType<SharedWorkbench['view']>
  disabled: boolean
}) {
  const t = useT()
  const zh = useI18n().language.startsWith('zh')
  const [newPath, setNewPath] = useState(
    () => 'path:Pos Path ' + crypto.randomUUID().slice(0, 8),
  )
  const [newCamera, setNewCamera] = useState(
    () => 'camera:Shot Camera ' + crypto.randomUUID().slice(0, 8),
  )
  const [selected, select] = useState('')
  const [newMesh, setNewMesh] = useState(() => crypto.randomUUID())
  const [draft, setDraft] = useState<Draft>()
  const target = view.targets.find(({uid}) => uid === selected)
  const uid = target?.uid ?? ''
  const outline = (view.snapshot?.state as SceneIndex['project'] | undefined)
    ?.sheetsById?.Scene?.staticOverrides?.byObject?.['Workbench / Outline']
  const data = typeof outline?.data === 'string' ? outline.data : ''
  const names = React.useMemo(() => parseOutline(data).names, [data])
  const displayName =
    target && Object.hasOwn(names, target.key) ? names[target.key] : ''
  const parents = target?.operations.includes('parent')
    ? shared.structureParents(uid)
    : undefined
  const label = (operation: Operation) =>
    t(
      'shared.structure.' +
        (operation === 'path_delete' || operation === 'camera_delete'
          ? 'delete'
          : operation),
    )
  const named = draft && ['mesh', 'name', 'duplicate'].includes(draft.operation)
  const invalid =
    draft &&
    ((draft.operation === 'display_name' &&
      (draft.value === displayName || draft.value.trim() !== draft.value)) ||
      (named &&
        (!draft.value ||
          draft.value.trim() !== draft.value ||
          view.targets.some(({key}) => key === draft.value))) ||
      (draft.operation === 'parent' &&
        (!parents || draft.value === parents.current)))
  const start = (operation: Operation, id: string) => {
    if (disabled || !shared.acceptsTarget(id, operation)) return
    if (operation === 'mesh') setNewMesh(crypto.randomUUID())
    setDraft({
      operation,
      uid: id,
      base: view.revision,
      value:
        operation === 'display_name'
          ? displayName
          : operation === 'name'
            ? target!.key
            : operation === 'parent'
              ? parents?.current ?? ''
              : '',
    })
  }
  return (
    <section className="cs-shared-details" aria-label={t('shared.structure')}>
      <label>
        {t('shared.structureTarget')}{' '}
        <select
          className="cs-ui-input"
          data-testid="shared-structure-target"
          value={uid}
          disabled={view.editing}
          onChange={(event) => {
            const next = event.target.value
            select(next)
            setDraft(undefined)
            if (next) shared.select(next)
          }}
        >
          <option value="">{t('shared.structureSelectTarget')}</option>
          {view.targets.map((item) => (
            <option key={item.uid} value={item.uid}>
              {Object.hasOwn(names, item.key) && names[item.key]
                ? names[item.key] + ' (' + item.key + ')'
                : item.key}
            </option>
          ))}
        </select>
      </label>
      <RuntimePanel
        key={uid}
        shared={shared}
        disabled={disabled}
        view={view}
        target={target?.operations.includes('transform_key') ? uid : undefined}
        zh={zh}
      />
      <section className="cs-shared-draft-actions">
        <Button
          data-testid="shared-structure-mesh"
          disabled={disabled || !shared.acceptsTarget(newMesh, 'mesh')}
          onClick={() => start('mesh', newMesh)}
        >
          {t('shared.structure.mesh')}
        </Button>
        <Button
          data-testid="shared-structure-path"
          disabled={disabled || !shared.acceptsTarget(newPath, 'path_create')}
          onClick={() => {
            if (view.drawingPath) shared.drawPath()
            else {
              shared.drawPath(newPath, true)
              setNewPath('path:Pos Path ' + crypto.randomUUID().slice(0, 8))
            }
          }}
        >
          {view.drawingPath
            ? zh
              ? '取消绘制'
              : 'Cancel drawing'
            : zh
              ? '绘制新路径（回车确认）'
              : 'Draw new path (Enter to apply)'}
        </Button>
        <Button
          data-testid="shared-structure-camera"
          disabled={
            disabled || !shared.acceptsTarget(newCamera, 'camera_create')
          }
          onClick={() => {
            void shared.submitTarget(
              {uid: newCamera, operation: 'camera_create', args: []},
              view.revision,
            )
            setNewCamera(
              'camera:Shot Camera ' + crypto.randomUUID().slice(0, 8),
            )
          }}
        >
          {zh ? '新增摄像机' : 'Add camera'}
        </Button>
        {operations
          .filter((operation) => target?.operations.includes(operation))
          .map((operation) => (
            <Button
              key={operation}
              data-testid={'shared-structure-' + operation}
              disabled={disabled || !shared.acceptsTarget(uid, operation)}
              onClick={() => start(operation, uid)}
            >
              {label(operation)}
            </Button>
          ))}
      </section>
      {draft && (draft.operation === 'mesh' || draft.uid === uid) && (
        <form
          aria-label={label(draft.operation)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || view.editing) return
            event.stopPropagation()
            setDraft(undefined)
          }}
          onSubmit={(event) => {
            event.preventDefault()
            if (
              disabled ||
              invalid ||
              !shared.acceptsTarget(draft.uid, draft.operation)
            )
              return
            setDraft(undefined)
            void shared.submitTarget(command(draft), draft.base)
          }}
        >
          <section>
            {(named || draft.operation === 'display_name') && (
              <label>
                {draft.operation === 'display_name'
                  ? label(draft.operation)
                  : t('shared.structureObjectName')}{' '}
                <Input
                  data-testid="shared-structure-value"
                  value={draft.value}
                  maxLength={draft.operation === 'display_name' ? 120 : 64}
                  required={named}
                  disabled={view.editing}
                  onChange={(event) =>
                    setDraft({...draft, value: event.target.value})
                  }
                />
              </label>
            )}
            {draft.operation === 'parent' && (
              <label>
                {t('shared.structure.parent')}{' '}
                <select
                  className="cs-ui-input"
                  data-testid="shared-structure-value"
                  value={draft.value}
                  disabled={view.editing}
                  onChange={(event) =>
                    setDraft({...draft, value: event.target.value})
                  }
                >
                  <option value="">{t('shared.structureRoot')}</option>
                  {parents?.candidates.map((item) => (
                    <option key={item.uid} value={item.uid}>
                      {item.key}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {draft.operation !== 'display_name' && (
              <p>{t('shared.structureHistory')}</p>
            )}
          </section>
          <section className="cs-shared-draft-actions">
            <Button
              type="submit"
              data-testid="shared-structure-confirm"
              disabled={
                disabled ||
                invalid ||
                !shared.acceptsTarget(draft.uid, draft.operation)
              }
            >
              {t('shared.structureConfirm')}
            </Button>
            <Button
              data-testid="shared-structure-cancel"
              disabled={view.editing}
              onClick={() => setDraft(undefined)}
            >
              {t('shared.structureCancel')}
            </Button>
          </section>
        </form>
      )}
      {uid && <SharedProperties key={uid} shared={shared} uid={uid} />}
    </section>
  )
}
