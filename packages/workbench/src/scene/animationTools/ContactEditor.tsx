import React, {useState} from 'react'
import type {ISheetObject} from '@dreamerbird/core'
import {useVal} from '@dreamerbird/react'
import {useI18n} from '@dreamerbird/workbench/i18n'
import {readPlacementEntries} from '../PlacementManager'
import {
  useProjectReadOnly,
  useProjectUserEditing,
  useUserEditDialog,
} from '../projectUserEditing'
import {Button, Input} from '../ui/controls'
import {Select, SelectItem} from '../ui/select'
import {ModelDialog} from '../ui/dialog'
import {useSharedDialogGuard} from '../collaboration/useSharedDialogGuard'
import {
  useSharedUiEditing,
  type SharedUiEditing,
} from '../collaboration/sharedUiEditing'
import {contact, limbs} from './contact'

export function ContactEditor({
  object,
  id,
}: {
  object: ISheetObject<any>
  id: string
}) {
  const {language} = useI18n()
  const zh = language.startsWith('zh')
  const title = zh ? 'IK 接触约束' : 'IK contacts'
  const shared = useSharedUiEditing(object, 'pose_contact')
  const editing = useSharedDialogGuard(
    useProjectUserEditing(object.address.projectId),
    shared,
    'pose_contact',
  )
  const readOnly = useProjectReadOnly(editing)
  const dialog = useUserEditDialog(editing)
  return (
    <>
      <button
        className="cs-pose-pose-row-button"
        type="button"
        disabled={readOnly}
        aria-label={title}
        title={title}
        onClick={dialog.show}
      >
        IK
      </button>
      {dialog.open && !readOnly && (
        <ModelDialog
          className="cs-operator-menu"
          aria-label={title}
          onDismiss={dialog.close}
          dismissOnOutside
        >
          <Panel
            {...{object, id, zh, title, shared}}
            close={dialog.close}
            canApply={dialog.canApply}
          />
        </ModelDialog>
      )}
    </>
  )
}

function Panel({
  shared,
  object,
  id,
  zh,
  title,
  close,
  canApply,
}: {
  object: ISheetObject<any>
  id: string
  shared?: SharedUiEditing
  zh: boolean
  title: string
  close: () => void
  canApply: () => boolean
}) {
  const names = zh
    ? {leftHand: '左手', rightHand: '右手', leftFoot: '左脚', rightFoot: '右脚'}
    : {
        leftHand: 'Left hand',
        rightHand: 'Right hand',
        leftFoot: 'Left foot',
        rightFoot: 'Right foot',
      }
  const world = zh ? '世界坐标' : 'World'
  const [limb, setLimb] = useState('leftHand')
  const [targetId, setTarget] = useState('')
  const [error, setError] = useState(false)
  const [start] = useState(() =>
    Math.round(object.sheet.sequence.position * 1000),
  )
  const json = useVal(object.props.animationContacts)
  const rows = React.useMemo(() => {
    try {
      return contact(id, {action: 'list'}, true).contacts
    } catch {
      return undefined
    }
  }, [id, json])
  function apply(options: Record<string, unknown>) {
    if (!canApply()) return
    try {
      if (shared) {
        const removing = options.action === 'remove'
        const result = contact(id, options, true)
        const added = result.contacts.find(
          (row) => !rows?.some((old) => old.contactId === row.contactId),
        )
        if (!removing && !added) throw new Error('Missing contact')
        const args = removing
          ? [options.contactId, '']
          : [added!.contactId, JSON.stringify(added)]
        void shared
          .submit(
            [{object, operation: 'pose_contact', args}],
            shared.revision(),
          )
          .then(
            (ok) => (ok ? close() : setError(true)),
            () => setError(true),
          )
        return
      }
      contact(id, options, false)
      setError(false)
    } catch {
      setError(true)
    }
  }
  const targets = readPlacementEntries(object.sheet).filter(
    (entry) => entry.key !== id,
  )
  return (
    <form
      style={{
        display: 'grid',
        gap: 8,
        padding: 10,
        gridTemplateColumns: 'minmax(0,1fr)',
      }}
      onSubmit={(event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        apply({
          limb,
          targetId: targetId || undefined,
          startMs: Number(data.get('start')),
          endMs: Number(data.get('end')),
          fadeMs: Number(data.get('fade')),
          weight: Number(data.get('weight')) / 100,
        })
      }}
    >
      <strong>{title}</strong>
      <Select
        aria-label={zh ? '手脚' : 'Limb'}
        value={limb}
        onValueChange={setLimb}
      >
        {limbs.map((value) => (
          <SelectItem key={value} value={value}>
            {names[value]}
          </SelectItem>
        ))}
      </Select>
      <Select
        aria-label={zh ? '跟随目标' : 'Follow target'}
        value={targetId}
        onValueChange={setTarget}
      >
        <SelectItem value="">{world}</SelectItem>
        {targets.map((entry) => (
          <SelectItem key={entry.key} value={'model:' + entry.key}>
            {entry.key}
          </SelectItem>
        ))}
      </Select>
      <div style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8}}>
        {(
          [
            ['start', zh ? '开始 (ms)' : 'Start (ms)', start],
            ['end', zh ? '结束 (ms)' : 'End (ms)', start + 1000],
            ['fade', zh ? '淡入淡出 (ms)' : 'Fade (ms)', 0],
            ['weight', zh ? '权重 (%)' : 'Weight (%)', 100],
          ] as const
        ).map(([name, label, value]) => (
          <label key={name} style={{display: 'grid', minWidth: 0}}>
            {label}
            <Input
              name={name}
              type="number"
              required
              min={0}
              max={name === 'weight' ? 100 : undefined}
              defaultValue={value}
            />
          </label>
        ))}
      </div>
      <Button type="submit" disabled={!rows}>
        {zh ? '固定当前位置' : 'Pin current position'}
      </Button>
      {(error || !rows) && (
        <div role="alert">
          {zh
            ? '无法保存。请检查目标、时间范围和同一肢体的重叠区间。'
            : 'Check the target, time range and overlapping contacts on this limb.'}
        </div>
      )}
      {rows?.map((row) => (
        <div
          key={row.contactId}
          style={{display: 'flex', alignItems: 'center', gap: 6}}
        >
          <span style={{flex: 1, overflowWrap: 'anywhere'}}>
            {names[row.limb]} · {row.targetId?.slice(6) ?? world}
            <br />
            {row.startMs}–{row.endMs} ms · {Math.round(row.weight * 100)}%
          </span>
          <Button
            onClick={() => apply({action: 'remove', contactId: row.contactId})}
          >
            {zh ? '移除' : 'Remove'}
          </Button>
        </div>
      ))}
      <Button onClick={close}>{zh ? '关闭' : 'Close'}</Button>
    </form>
  )
}
