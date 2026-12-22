import {inspectorChange} from './inspectorChange'
import React, {useMemo, useState} from 'react'
import {Select, SelectItem} from '../ui/select'
import {useT} from '@dreamerbird/workbench/i18n'
import {Button, Input} from '../ui/controls'
import {PropertyPanelSection} from '../../runtime'
import type {SolidController} from './commands'
import type {FaceSelection} from './selection'
import {queryFeatures} from './featureQuery'
import {modelingBudget} from './budget'
import {applyEdits} from './edits'
import type {Solid} from './document'

export function SemanticTools({
  controller,
  faces,
  readOnly,
}: {
  controller: SolidController
  faces: FaceSelection
  readOnly: boolean
}) {
  const t = useT()
  const label = (key: string) => t('pg.modeling.semantic.' + key)
  const [kind, setKind] = useState<'face' | 'edge' | 'feature'>('face')
  const [owner, setOwner] = useState('')
  const [role, setRole] = useState('')
  const [adjacent, setAdjacent] = useState('')
  const [target, setTarget] = useState('')
  const [field, setField] = useState('width')
  const [expression, setExpression] = useState('')
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<{
    revision: string
    ids: number[]
    description: string
  } | null>(null)
  const [bindingPreview, setBindingPreview] = useState<{
    revision: string
    solid: Solid
    edit: ReturnType<typeof inspectorChange>
  } | null>(null)
  const packet = controller.packet()
  const shape = controller.read().shape
  const budget = useMemo(
    () => packet && modelingBudget(shape, packet),
    [shape, packet],
  )
  const targets =
    shape.kind === 'box'
      ? [
          ...(shape.openings ?? []).map((c) => c.id),
          ...(shape.bevel === undefined ? [] : ['bevel']),
        ]
      : []
  const fields =
    target === 'bevel' ? ['width'] : ['width', 'height', 'centerX', 'bottom']
  const candidate =
    bindingPreview?.solid.shape.kind === 'box'
      ? bindingPreview.solid.shape
      : undefined
  const amount =
    target === 'bevel'
      ? candidate?.bevel
      : candidate?.openings?.find((c) => c.id === target)?.[
          field as 'width' | 'height' | 'centerX' | 'bottom'
        ]
  const query = () => {
    if (!packet) return
    const result = queryFeatures(packet, controller.read().shape, {
      kind,
      owner: owner || undefined,
      role: role || undefined,
      adjacent: (kind === 'edge' && adjacent) || undefined,
      cardinality: 'many',
    })
    setError(result.diagnostic ? label(result.diagnostic.code) : '')
    setPreview({
      revision: controller.revision(),
      ids: result.matches.flatMap((m) =>
        typeof m.id === 'number' ? [m.id] : [],
      ),
      description: result.matches
        .slice(0, 20)
        .map((m) => `${m.owner}: ${m.role} (#${m.id})`)
        .join(', '),
    })
  }
  const apply = async () => {
    if (!preview || preview.revision !== controller.revision()) {
      setError(label('stale'))
      return
    }
    if (!packet) return
    const slots =
      kind === 'face'
        ? preview.ids.flatMap((id) => {
            const index = packet.triangleToFace.indexOf(id)
            return index < 0 ? [] : [index + 1]
          })
        : preview.ids
    if (kind !== 'feature') faces.resume(kind, slots, false)
  }
  const previewBinding = () => {
    try {
      const revision = controller.revision()
      const solid = applyEdits(controller.read(), [
        {
          op: 'bindParam',
          id: target,
          field,
          expression: expression.trim() || null,
        },
      ])
      setBindingPreview({revision, solid, edit: inspectorChange(controller)})
      setError('')
    } catch (e) {
      setBindingPreview(null)
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  const bind = async () => {
    if (
      !bindingPreview ||
      bindingPreview.revision !== controller.revision() ||
      !(await bindingPreview.edit.apply(bindingPreview.solid))
    )
      setError(label('stale'))
    else {
      setError('')
      setBindingPreview(null)
    }
  }

  return (
    <PropertyPanelSection
      data-property-section="semantic"
      title={label('title')}
      className="cs-semantic"
    >
      <div className="cs-model-hint">{label('help')}</div>
      {budget && (
        <div className="cs-model-hint">
          {label('budget')}: {budget.documentUnits.toLocaleString()} /{' '}
          {budget.maxDocumentUnits.toLocaleString()} · {label('triangles')}:{' '}
          {budget.triangles.toLocaleString()} /{' '}
          {budget.maxTriangles.toLocaleString()} · {label('import')}:{' '}
          {(budget.maxImportBytes / (1024 * 1024)).toLocaleString()} MiB
        </div>
      )}
      <div className="cs-modifier-fields">
        {controller.read().shape.bindings?.map((binding) => (
          <Button
            key={`${binding.id}:${binding.field}`}
            onClick={() => {
              setTarget(binding.id)
              setField(binding.field)
              setExpression(binding.expression)
              setBindingPreview(null)
            }}
          >
            {binding.id}.{binding.field} = {binding.expression}
          </Button>
        ))}
        <label>
          {label('kind')}{' '}
          <Select
            aria-label={label('kind')}
            value={kind}
            onValueChange={(value) => {
              setKind(value as 'face' | 'edge' | 'feature')
              setPreview(null)
            }}
          >
            <SelectItem value="face">{label('face')}</SelectItem>
            <SelectItem value="edge">{label('edge')}</SelectItem>
            <SelectItem value="feature">{label('feature')}</SelectItem>
          </Select>
        </label>
        <label>
          {label('owner')}{' '}
          <Input
            value={owner}
            onChange={(e) => {
              setOwner(e.currentTarget.value)
              setPreview(null)
            }}
          />
        </label>
        <label>
          {label('role')}{' '}
          <Input
            value={role}
            onChange={(e) => {
              setRole(e.currentTarget.value)
              setPreview(null)
            }}
          />
        </label>
        {kind === 'edge' && (
          <label>
            {label('adjacent')}{' '}
            <Input
              value={adjacent}
              onChange={(e) => {
                setAdjacent(e.currentTarget.value)
                setPreview(null)
              }}
            />
          </label>
        )}
        <Button onClick={query} disabled={!packet}>
          {label('preview')}
        </Button>
        {preview && (
          <div aria-live="polite">
            {preview.description || label('noMatch')}{' '}
            {kind !== 'feature' && (
              <Button
                disabled={!preview.ids.length || readOnly}
                onClick={apply}
              >
                {label('select')}
              </Button>
            )}
          </div>
        )}
        {!!targets.length && (
          <>
            <label>
              {label('target')}
              <Select
                aria-label={label('target')}
                value={target}
                onValueChange={(v) => {
                  setTarget(String(v))
                  setField('width')
                  setBindingPreview(null)
                }}
              >
                {targets.map((id) => (
                  <SelectItem key={id} value={id}>
                    {id}
                  </SelectItem>
                ))}
              </Select>
            </label>
            <label>
              {label('field')}
              <Select
                aria-label={label('field')}
                value={field}
                onValueChange={(v) => {
                  setField(String(v))
                  setBindingPreview(null)
                }}
              >
                {fields.map((id) => (
                  <SelectItem key={id} value={id}>
                    {id}
                  </SelectItem>
                ))}
              </Select>
            </label>
            <label>
              {label('expression')}{' '}
              <Input
                value={expression}
                onChange={(e) => {
                  setExpression(e.currentTarget.value)
                  setBindingPreview(null)
                }}
                placeholder="box.width / 2"
              />
            </label>
            <Button
              disabled={readOnly || !targets.includes(target) || !field}
              onClick={previewBinding}
            >
              {label('calculate')}
            </Button>
            {bindingPreview && (
              <div aria-live="polite">
                {target}.{field} = {expression || '∅'} → {amount} m{' '}
                <Button onClick={bind} disabled={readOnly}>
                  {label('bind')}
                </Button>
              </div>
            )}
          </>
        )}
        {error && <div role="alert">{error}</div>}
      </div>
    </PropertyPanelSection>
  )
}
