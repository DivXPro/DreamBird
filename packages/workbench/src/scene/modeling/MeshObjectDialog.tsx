import {duplicateFaces} from './duplicate'
import {changeModeling} from './sharedModeling'
import {MathUtils} from 'three'
import {getRegistry, readRegistry} from '../PlacementManager'
import {sharedUiEditing} from '../collaboration/sharedUiEditing'
import {CubeFocus} from '@phosphor-icons/react'
import {ToolApply, ToolCancel, ToolIcon} from './ModelToolbar'
import {ModelPanel} from './ModelPanel'
import {Button, Input} from '../ui/controls'
import React, {useState} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {material, meshObjectCommand} from './meshObjects'
import {sourceIssue, type SourceIssue} from './meshSources'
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
  const [error, fail] = useState<string>()
  const [busy, mark] = useState(false)
  const choice = initialOp === 'separate'
  const {controller} = members[0]
  const shared = sharedUiEditing(controller.object)
  const [base] = useState(() => shared?.revision())
  const {shape} = controller.read()
  const value = controller.object.value
  const issue =
    choice && shape.sources
      ? sourceIssue(shape, value, material(value)?.color)
      : undefined
  const pick = members[0].faces.read()
  const packet = members[0].controller.packet()
  const canSeparate =
    pick?.pinned && (pick.mode === 'face' || packet?.editable || packet?.wires)
  async function run(mode: MeshCommand | 'sources') {
    if (busy) return
    mark(true)
    let reason: SourceIssue | undefined
    const submit = async () => {
      if (!shared || base === undefined) return false
      if (mode === 'duplicate') {
        if (!packet || !pick?.pinned || pick.mode !== 'face') return false
        const next = duplicateFaces(shape, pick, packet, delta.map(Number))
        if (next === shape) return false
        return changeModeling(
          controller,
          {shape: next, size: controller.read().size},
          controller.revision(),
          base,
        )
      }
      const entries = readRegistry(getRegistry(controller.object.sheet))
      const args =
        mode === 'join'
          ? [
              JSON.stringify(
                members
                  .slice(1)
                  .map(
                    (m) =>
                      entries.find(
                        (e) => e.key === m.controller.object.address.objectKey,
                      )?.procedural?.uid,
                  ),
              ),
            ]
          : [mode, MathUtils.generateUUID()]
      if (mode === 'selected')
        args.push(
          JSON.stringify({
            mode: pick?.mode,
            ids:
              packet?.editable || packet?.wires
                ? members[0].faces.selectedElementIds()
                : members[0].faces.selectedRoles(),
          }),
        )
      return shared.submit(
        [
          {
            object: controller.object,
            operation: mode === 'join' ? 'joinMeshes' : 'separateMesh',
            args,
          },
        ],
        base,
      )
    }
    const ok = shared
      ? await submit().catch(() => false)
      : await meshObjectCommand(
          members,
          mode,
          [Number(delta[0]), Number(delta[1]), Number(delta[2])],
          {
            onIssue: (issue) => {
              reason = issue
            },
          },
        )
    if (ok) close()
    else {
      fail(reason ?? 'unavailable')
      mark(false)
    }
  }
  return (
    <ModelPanel
      tool={initialOp}
      dock="toolbar"
      focusInput
      data-mesh-objects={initialOp}
      aria-label={label(initialOp)}
      className="cs-gesture cs-operator-menu cs-operator-adjust"
      onDismiss={() => {
        if (!busy) close()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void run(choice ? (canSeparate ? 'selected' : 'loose') : initialOp)
        }}
      >
        <ToolIcon icon={CubeFocus} label={label(initialOp)} />
        {members.length > 1 && ' × ' + members.length}
        {initialOp !== 'duplicate' && (
          <div className="cs-context-hint">{label('bakeNotice')}</div>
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
        {(error || issue) && <span role="alert">{label(error ?? issue!)}</span>}
        <div className="cs-sketch-tools" style={{flexWrap: 'wrap'}}>
          {choice ? (
            <>
              {shape.sources && (
                <Button
                  type="button"
                  data-mesh-sources=""
                  disabled={busy || !!issue}
                  onClick={() => void run('sources')}
                >
                  {label('sources')}
                </Button>
              )}
              <Button
                type="button"
                disabled={busy || !canSeparate}
                onClick={() => void run('selected')}
              >
                {label('selected')}
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={() => void run('loose')}
              >
                {label('loose')}
              </Button>
            </>
          ) : (
            <ToolApply type="submit" disabled={busy} />
          )}
          <ToolCancel disabled={busy} onClick={close} />
        </div>
      </form>
    </ModelPanel>
  )
}
