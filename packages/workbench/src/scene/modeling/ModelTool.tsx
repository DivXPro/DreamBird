import {createImport} from './importBytes'
import {decode as decodeSource} from './document'
import {topologyFromPacket, topologyShape} from './editable'
import {ToolOptions, ToolCancel, ToolIcon} from './ModelToolbar'
import {UploadSimple, Code} from '@phosphor-icons/react'
import {ModelPanel} from './ModelPanel'
import {Button} from '../ui/controls'
import {BasicNumberInput} from '../../runtime'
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
import {BooleanTools, RecipeEditor, submitGeometry} from './Modifiers'
import {ModifierEditor, useLiveSolidEdit} from './ModifierEditor'
import {ExportModel, GeometryTools, type RecipeAsset} from './GeometryTools'
import {DirectEdit, type Viewport} from './DirectEdit'
import {Sketch} from './Sketch'
import {hasRoom, type ToolRequest} from './operators'
import {dimensions, type Shape, type Solid} from './document'
import {continuation} from './continuation'
import type {SolidController} from './commands'
import type {Member} from './multiEdit'
import type {FaceSelection} from './selection'
import {sharedUiEditing} from '../collaboration/sharedUiEditing'
import {changeModeling} from './sharedModeling'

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
    shared: sharedUiEditing(controller.object),
    sharedRevision: sharedUiEditing(controller.object)?.revision(),
    time: controller.object.sheet.sequence.position,
    stamp: controller.linkStamp(),
  }))
  const {shape, size, revision} = source
  const [imported, setImported] = useState<RecipeAsset>()
  const asset = request.group === 'recipe' ? request.asset : imported
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [failureDetail, setFailureDetail] = useState<string>()
  const fail = (detail?: string) => {
    setFailed(true)
    setFailureDetail(detail)
  }
  const dismiss = () => {
    setFailed(false)
    setFailureDetail(undefined)
    close()
  }
  const edit = 'edit' in request ? request.edit : undefined
  const sketch = request.group === 'base' && shape.kind === 'profile'
  const current = () =>
    controller.revision() === revision &&
    controller.object.sheet.sequence.position === source.time &&
    controller.linkStamp() === source.stamp
  const submit = async (solid: Solid) => {
    const live =
      request.group === 'pattern' || (request.group === 'base' && !sketch)
    if (saving || !current() || (!live && !controller.isExact())) return false
    setFailed(false)
    setFailureDetail(undefined)
    setSaving(true)
    let ok: boolean
    let caught: string | undefined
    try {
      ok = await changeModeling(
        controller,
        solid,
        revision,
        source.sharedRevision,
      )
    } catch (error) {
      if (!live) throw error
      ok = false
      caught = error instanceof Error ? error.message : undefined
    } finally {
      setSaving(false)
    }
    if (ok) {
      source.resume?.()
      close()
    } else fail(caught ?? controller.read().detail)
    return ok
  }
  const apply = (next: Shape) => submit({shape: next, size})
  const run = async (next?: Shape) => {
    if (!next) {
      fail(controller.read().detail)
      return false
    }
    return apply(next)
  }
  const base = useLiveSolidEdit(controller, revision, submit)
  const displayed = base.sample ?? source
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
      onDismiss={saving ? undefined : dismiss}
      onKeyDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        if (e.defaultPrevented || saving) return
        e.preventDefault()
        dismiss()
      }}
    >
      {request.group === 'base' && (
        <div className="cs-base-adjust">
          {[...dimensions, 'bevel' as const].map((key) => {
            const updated = (value: number): Solid =>
              key === 'bevel'
                ? {
                    size,
                    shape: {
                      ...shape,
                      bevel: value || undefined,
                      bevelDisabled: undefined,
                    },
                  }
                : {shape, size: {...size, [key]: value}}
            const min = key === 'bevel' ? 0 : 0.001
            const label = t('pg.modeling.' + key)
            return (
              <label key={key} className="cs-adjust-dimension">
                {label}
                <BasicNumberInput
                  cancelOnEscape
                  projectId={controller.projectId}
                  aria-label={label}
                  className="cs-modifier-scrub"
                  name={key}
                  readOnly={saving || !current()}
                  value={
                    key === 'bevel'
                      ? displayed.shape.bevel ?? 0
                      : displayed.size[key]
                  }
                  inputMode="decimal"
                  range={[min, 10000]}
                  isValid={(n) => n >= min && n <= 10000}
                  nudge={({deltaX}) => deltaX * 0.01}
                  dragSnapSteps={[0.1, 0.01]}
                  temporarilySetValue={(n) => base.edit(updated(n), false)}
                  permanentlySetValue={(n) => base.edit(updated(n), true)}
                  discardTemporaryValue={base.discard}
                />
              </label>
            )
          })}
        </div>
      )}
      {request.group === 'pattern' && (
        <ModifierEditor
          toolbar={!edit}
          initial={request.edit}
          initialPattern={request.initialOp}
          shape={shape}
          size={size}
          disabled={!current() || saving}
          save={apply}
          controller={controller}
          revision={revision}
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
                onAsset={async (format, bytes) => {
                  if (!source.shared)
                    return setImported(createImport(format, bytes))
                  if (!current()) return fail()
                  setSaving(true)
                  try {
                    if (
                      await submitGeometry(
                        controller,
                        source.shared,
                        source.sharedRevision,
                        shape,
                        format,
                        bytes,
                      )
                    )
                      close()
                    else fail(controller.read().detail)
                  } finally {
                    setSaving(false)
                  }
                }}
              />
            )}
            {(request.group === 'recipe' || asset) && (
              <RecipeEditor
                shape={shape}
                editing={request.group === 'recipe' ? request.edit : undefined}
                asset={edit?.kind === 'recipe' ? edit.asset : asset}
                readOnly={!current()}
                run={run}
                close={dismiss}
                failureDetail={failureDetail}
              />
            )}
          </ToolOptions>
        </>
      )}
      {failed && (
        <div role="alert">{failureDetail || t('pg.modeling.rejected')}</div>
      )}
      {request.group !== 'base' &&
        request.group !== 'pattern' &&
        !(edit && request.group === 'recipe') && (
          <ToolCancel disabled={saving} onClick={dismiss} />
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
  const shared = sharedUiEditing(controller.object)
  const [source] = useState(() => ({
    ...controller.read(),
    revision: controller.revision(),
    time: controller.object.sheet.sequence.position,
    packet: controller.packet(),
    sharedRevision: shared?.revision(),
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
        !(shared ? controller.isExact() : controller.canPaste()) ||
        controller.object.sheet.sequence.position !== source.time
      )
        throw Error('Stale conversion')
      if (shared) {
        const operation = restore ? 'restoreTopology' : 'convertTopology'
        if (
          !(await shared.submit(
            [{object: controller.object, operation, args: []}],
            source.sharedRevision!,
          ))
        )
          throw Error('Conversion failed')
        close()
        return
      }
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
