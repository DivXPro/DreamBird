import React, {useLayoutEffect, useRef, useState} from 'react'
import {useT} from '@dreamerbird/studio/i18n'
import {RepeatEdit} from './RepeatEdit'
import {MeshObjectDialog} from './MeshObjectDialog'
import {MeshEdit} from './MeshEdit'
import {Knife} from './Knife'
import {ProfileDraw} from './ProfileDraw'
import {SurfaceTools} from './SurfaceTools'
import {OperationEdit} from './OperationEdit'
import {ConstraintTools} from './ConstraintTools'
import {BooleanTools, RecipeEditor} from './Modifiers'
import {ModifierEditor} from './ModifierEditor'
import {GeometryTools, type RecipeAsset} from './GeometryTools'
import {DirectEdit, type Viewport} from './DirectEdit'
import {Sketch} from './Sketch'
import {hasRoom, type ToolRequest} from './operators'
import {dimensions, validSize, type Shape, type Solid} from './document'
import {continuation} from './continuation'
import type {SolidController} from './commands'
import type {Member} from './multiEdit'
import type {FaceSelection} from './selection'

export type ModelToolRequest = ToolRequest

type Props = {
  request: ToolRequest
  members?: Member[]
  viewport: Viewport
  controller: SolidController
  faces: FaceSelection
  close: () => void
}

export function ModelTool({request, faces, members, ...props}: Props) {
  switch (request.group) {
    case 'repeatEdit':
      return (
        <RepeatEdit {...props} members={members} faces={faces} {...request} />
      )
    case 'meshObjects':
      return (
        <MeshObjectDialog
          members={members ?? [{controller: props.controller, faces}]}
          initialOp={request.initialOp}
          close={props.close}
        />
      )
    case 'meshEdit':
      return (
        <MeshEdit {...props} members={members} faces={faces} {...request} />
      )
    case 'knife':
      return <Knife {...props} faces={faces} members={members} />
    case 'profile':
      return (
        <ProfileDraw
          initialTool={request.initialOp}
          editId={request.edit?.id}
          {...props}
        />
      )
    case 'surface':
      return (
        <SurfaceTools
          faces={faces}
          initialOp={request.initialOp}
          edit={request.edit}
          {...props}
        />
      )
    case 'modify':
    case 'deform':
      return <OperationEdit {...props} {...request} />
    case 'opening':
      return <DirectEdit {...props} target={{id: request.id}} />
    default:
      return <OperatorForm request={request} faces={faces} {...props} />
  }
}

// A shortcut and an inspector edit must address exactly the same step. Keep
// the revision and existing editors together, including imported recipe data.
function OperatorForm({request, viewport, controller, close, faces}: Props) {
  const t = useT()
  const ref = useRef<HTMLDialogElement>(null)
  const [source] = useState(() => ({
    resume:
      request.group === 'pattern' && request.edit && faces.read()
        ? continuation([{controller, faces}])
        : undefined,
    ...controller.read(),
    revision: controller.revision(),
    time: controller.object.sheet.sequence.position,
    stamp: controller.linkStamp(),
  }))
  const {shape, size, revision} = source
  const [asset, setAsset] = useState<RecipeAsset>()
  const [draft, setDraft] = useState<Solid>({shape, size})
  const [failed, fail] = useState(false)
  const edit = 'edit' in request ? request.edit : undefined
  const sketch = request.group === 'base' && shape.kind === 'profile'
  useLayoutEffect(() => {
    const el = ref.current
    el?.showModal()
    return () => el?.close()
  }, [])
  const current = () =>
    controller.revision() === revision &&
    controller.object.sheet.sequence.position === source.time &&
    controller.linkStamp() === source.stamp
  const submit = async (solid: Solid) => {
    if (!current() || !controller.isExact()) return false
    const ok = await controller.change(solid, true, revision)
    if (ok) {
      source.resume?.()
      close()
    } else fail(true)
    return ok
  }
  const apply = (next: Shape) => submit({shape: next, size})
  const run = (next?: Shape) => {
    if (next) void apply(next)
    else fail(true)
  }
  if (sketch) return <Sketch initial={source} submit={submit} close={close} />
  const title = t(
    'pg.modeling.' +
      (edit || request.group === 'base'
        ? 'adjustLast'
        : request.group === 'pattern'
          ? 'generator'
          : request.group === 'geometry'
            ? asset
              ? 'recipeImport'
              : 'recipeReport'
            : request.group),
  )
  return (
    <dialog
      className="cs-operator-menu cs-operator-adjust"
      ref={ref}
      data-adjust-last={
        edit?.id ?? (request.group === 'base' ? 'base' : undefined)
      }
      data-operator-form={request.group}
      aria-label={title}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        close()
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        if (e.defaultPrevented) return
        e.preventDefault()
        close()
      }}
    >
      <strong>{title}</strong>
      {request.group === 'base' && (
        <div style={{display: 'grid', gap: 6, padding: 8}}>
          {[...dimensions, 'bevel' as const].map((key) => (
            <label
              key={key}
              style={{display: 'flex', justifyContent: 'space-between'}}
            >
              {t('pg.modeling.' + key)}
              <input
                type="number"
                name={key}
                min={key === 'bevel' ? 0 : 0.001}
                step="any"
                value={
                  key === 'bevel' ? draft.shape.bevel ?? 0 : draft.size[key]
                }
                onChange={(e) => {
                  const value = Number(e.target.value)
                  setDraft(
                    key === 'bevel'
                      ? {
                          ...draft,
                          shape: {
                            ...draft.shape,
                            bevel: value || undefined,
                            bevelDisabled: undefined,
                          },
                        }
                      : {...draft, size: {...draft.size, [key]: value}},
                  )
                }}
              />
            </label>
          ))}
          <button
            type="button"
            disabled={!validSize(draft.size)}
            onClick={() => void submit(draft)}
          >
            {t('pg.modeling.apply')}
          </button>
        </div>
      )}
      {request.group === 'pattern' && (
        <ModifierEditor
          initial={request.edit}
          initialPattern={request.initialOp}
          shape={shape}
          size={size}
          disabled={!current()}
          save={apply}
          close={close}
        />
      )}
      {request.group === 'boolean' && (
        <BooleanTools
          modal
          controller={controller}
          viewport={viewport}
          shape={shape}
          readOnly={!current()}
          run={run}
          initialOp={request.initialOp}
        />
      )}
      {request.group === 'constraint' && (
        <ConstraintTools
          modal
          controller={controller}
          viewport={viewport}
          shape={shape}
          readOnly={!current()}
          apply={apply}
          initialOp={request.initialOp}
          edit={request.edit}
        />
      )}
      {request.group === 'geometry' && !asset && (
        <GeometryTools
          expanded
          viewport={viewport}
          controller={controller}
          revision={revision}
          disabled={!current() || !hasRoom(shape)}
          onAsset={setAsset}
        />
      )}
      {(request.group === 'recipe' || asset) && (
        <RecipeEditor
          shape={shape}
          editing={request.group === 'recipe' ? request.edit : undefined}
          asset={edit?.kind === 'recipe' ? edit.asset : asset}
          readOnly={!current()}
          run={run}
          close={close}
        />
      )}
      {failed && <div role="alert">{t('pg.modeling.rejected')}</div>}
      {!asset && request.group !== 'recipe' && request.group !== 'pattern' && (
        <button type="button" onClick={close}>
          {t('pg.modeling.cancel')}
        </button>
      )}
    </dialog>
  )
}
