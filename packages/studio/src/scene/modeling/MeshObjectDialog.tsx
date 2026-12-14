import {ModelDialog} from '../ui/dialog'
import {Button, Input} from '../ui/controls'
import React, {useState} from 'react'
import {useT} from '@dreamerbird/studio/i18n'
import {meshObjectCommand} from './meshObjects'
import type {Member} from './multiEdit'
import type {MeshCommand} from './meshParts'

export function MeshObjectDialog({
  members,
  initialOp,
  close,
}: {
  members: Member[]
  initialOp: MeshCommand | 'separate'
  close: () => void
}) {
  const t = useT()
  const label = (op: string) => t('pg.modeling.mesh.' + op)
  const [delta, set] = useState(['0.1', '0', '0'])
  const [error, fail] = useState(false)
  const [busy, mark] = useState(false)
  const choice = initialOp === 'separate'
  const hasWires =
    initialOp !== 'duplicate' &&
    members.some(({controller}) => !!controller.read().shape.wires)
  const canSeparate =
    members[0].faces.read()?.mode === 'face' && members[0].faces.read()?.pinned
  async function run(mode: MeshCommand) {
    if (busy || hasWires) return
    mark(true)
    const ok = await meshObjectCommand(members, mode, [
      Number(delta[0]),
      Number(delta[1]),
      Number(delta[2]),
    ])
    if (ok) close()
    else {
      fail(true)
      mark(false)
    }
  }
  return (
    <ModelDialog
      focusInput
      data-mesh-objects={initialOp}
      aria-label={label(initialOp)}
      className="cs-gesture cs-operator-menu cs-operator-adjust"
      style={{position: 'fixed', maxWidth: 340, margin: 'auto', inset: 0}}
      onDismiss={() => {
        if (!busy) close()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form
        style={{display: 'grid', gap: 10, padding: 12}}
        onSubmit={(e) => {
          e.preventDefault()
          void run(choice ? (canSeparate ? 'selected' : 'loose') : initialOp)
        }}
      >
        <strong>
          {label(initialOp)} {members.length > 1 && ' × ' + members.length}
        </strong>
        {initialOp !== 'duplicate' && (
          <span>{label(hasWires ? 'looseWarning' : 'bakeNotice')}</span>
        )}
        {initialOp === 'duplicate' &&
          delta.map((value, i) => (
            <label key={i}>
              {'XYZ'[i]} (m){' '}
              <Input
                aria-label={'XYZ'[i]}
                type="number"
                step="any"
                value={value}
                required
                disabled={busy}
                onChange={(e) =>
                  set(delta.map((v, j) => (i === j ? e.target.value : v)))
                }
              />
            </label>
          ))}
        {error && <span role="alert">{label('unavailable')}</span>}
        <div className="cs-sketch-tools" style={{flexWrap: 'wrap'}}>
          {choice ? (
            <>
              <Button
                type="button"
                disabled={busy || hasWires || !canSeparate}
                onClick={() => void run('selected')}
              >
                {label('selected')}
              </Button>
              <Button
                type="button"
                disabled={busy || hasWires}
                onClick={() => void run('loose')}
              >
                {label('loose')}
              </Button>
            </>
          ) : (
            <Button data-primary disabled={busy || hasWires}>
              {t('pg.modeling.apply')}
            </Button>
          )}
          <Button type="button" disabled={busy} onClick={close}>
            {t('pg.modeling.cancel')}
          </Button>
        </div>
      </form>
    </ModelDialog>
  )
}
