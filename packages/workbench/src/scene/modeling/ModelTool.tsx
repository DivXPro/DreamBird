import {decode as decodeSource} from './document'
import {topologyFromPacket, topologyShape} from './editable'
import {ToolOptions, ToolCancel, ToolIcon} from './ModelToolbar'
import {UploadSimple, Code} from '@phosphor-icons/react'
import {ModelPanel} from './ModelPanel'
import {Button, Input} from '../ui/controls'
import React, {useState} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {RepeatEdit} from './RepeatEdit'
import {MeshObjectDialog} from './MeshObjectDialog'
import {MeshEdit} from './MeshEdit'
import {EditableTopologyPanel} from './EditableTopologyPanel'
import {Knife} from './Knife'
import {ProfileDraw} from './ProfileDraw'
import {SurfaceTools} from './SurfaceTools'
import {OperationEdit} from './OperationEdit'
import {ConstraintTools} from './ConstraintTools'
import {BooleanTools, RecipeEditor} from './Modifiers'
import {ModifierEditor} from './ModifierEditor'
import {ExportModel, GeometryTools, type RecipeAsset} from './GeometryTools'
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
    case 'convertTopology':
      return (
        <ConvertTopology controller={props.controller} close={props.close} />
      )
    case 'editableTopology':
      return (
        <EditableTopologyPanel
          viewport={props.viewport}
          intent={request.intent}
          controller={props.controller}
          faces={faces}
          close={props.close}
        />
      )
    case 'exportModel':
      return <ExportModel controller={props.controller} close={props.close} />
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
  const [imported, setImported] = useState<RecipeAsset>()
  const asset = request.group === 'recipe' ? request.asset : imported
  const [draft, setDraft] = useState<Solid>({shape, size})
  const [saving, setSaving] = useState(false)
  const [failed, fail] = useState(false)
  const edit = 'edit' in request ? request.edit : undefined
  const sketch = request.group === 'base' && shape.kind === 'profile'
  const current = () =>
    controller.revision() === revision &&
    controller.object.sheet.sequence.position === source.time &&
    controller.linkStamp() === source.stamp
  const submit = async (solid: Solid) => {
    if (saving || !current() || !controller.isExact()) return false
    setSaving(true)
    const ok = await controller.change(solid, true, revision)
    setSaving(false)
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
            ? 'recipeImport'
            : request.group),
  )
  return (
    <ModelPanel
      tool={request.group}
      dock={edit || request.group === 'base' ? 'last' : 'toolbar'}
      className="cs-operator-menu cs-operator-adjust"
      data-adjust-last={
        edit?.id ?? (request.group === 'base' ? 'base' : undefined)
      }
      data-operator-form={request.group}
      aria-label={title}
      aria-busy={saving}
      onDismiss={saving ? undefined : close}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (
          e.key === 'Enter' &&
          !e.nativeEvent.isComposing &&
          request.group === 'base' &&
          e.target instanceof HTMLInputElement &&
          validSize(draft.size)
        ) {
          e.preventDefault()
          void submit(draft)
        }
      }}
      onContextMenu={(e) => {
        if (e.defaultPrevented || saving) return
        e.preventDefault()
        close()
      }}
    >
      {request.group === 'base' && (
        <div className="cs-base-adjust">
          {[...dimensions, 'bevel' as const].map((key) => (
            <label key={key} className="cs-adjust-dimension">
              {t('pg.modeling.' + key)}
              <Input
                className="cs-ui-input cs-model-field"
                type="number"
                disabled={saving}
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
          <div className="cs-tool-actions">
            <Button type="button" disabled={saving} onClick={close}>
              {t('pg.modeling.cancel')}
            </Button>
            <Button
              type="button"
              data-primary
              disabled={saving || !validSize(draft.size)}
              onClick={() => void submit(draft)}
            >
              {t('pg.modeling.apply')}
            </Button>
          </div>
        </div>
      )}
      {request.group === 'pattern' && (
        <ModifierEditor
          toolbar={!edit}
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
          standalone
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
          standalone
          controller={controller}
          viewport={viewport}
          shape={shape}
          readOnly={!current()}
          apply={apply}
          initialOp={request.initialOp}
          edit={request.edit}
        />
      )}
      {(request.group === 'geometry' || request.group === 'recipe') && (
        <>
          {!edit && (
            <ToolIcon
              icon={asset || request.group === 'recipe' ? Code : UploadSimple}
              label={title}
            />
          )}
          <ToolOptions label={title} defaultOpen>
            {request.group === 'geometry' && !asset && (
              <GeometryTools
                importOnly
                viewport={viewport}
                controller={controller}
                revision={revision}
                disabled={!current() || !hasRoom(shape)}
                onAsset={setImported}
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
          </ToolOptions>
        </>
      )}
      {failed && <div role="alert">{t('pg.modeling.rejected')}</div>}
      {request.group !== 'base' &&
        request.group !== 'pattern' &&
        !(edit && request.group === 'recipe') && (
          <ToolCancel disabled={saving} onClick={close} />
        )}
    </ModelPanel>
  )
}

// Conversion is an explicit history entry. Merely opening an older document
// never serializes a new base or changes a parametric modifier.
function ConvertTopology({
  controller,
  close,
}: Pick<Props, 'controller' | 'close'>) {
  const t = useT()
  const [source] = useState(() => ({
    ...controller.read(),
    revision: controller.revision(),
    time: controller.object.sheet.sequence.position,
    packet: controller.packet(),
  }))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const restore = source.shape.editableSource
  async function run() {
    if (busy) return
    setBusy(true)
    try {
      if (
        !source.packet ||
        source.packet !== controller.packet() ||
        !controller.canPaste() ||
        controller.object.sheet.sequence.position !== source.time
      )
        throw Error('Stale conversion')
      const shape = restore
        ? decodeSource(restore)
        : topologyShape(topologyFromPacket(source.packet), source.shape)
      if (
        !shape ||
        !(await controller.change(
          {shape, size: source.size},
          true,
          source.revision,
        ))
      )
        throw Error('Conversion failed')
      close()
    } catch {
      setBusy(false)
      setFailed(true)
    }
  }
  const label = t(
    restore ? 'pg.modeling.mesh.restoreSource' : 'pg.modeling.mesh.convert',
  )
  return (
    <ModelPanel
      tool="convertTopology"
      dock="toolbar"
      aria-label={label}
      onDismiss={busy ? undefined : close}
      onConfirm={run}
    >
      {failed && <span role="alert">{t('pg.modeling.mesh.unavailable')}</span>}
      <Button disabled={busy} onClick={run}>
        {label}
      </Button>
      <ToolCancel disabled={busy} onClick={close} />
    </ModelPanel>
  )
}
