import {Button, Input, Textarea} from '../ui/controls'
import {Select, SelectItem, SelectGroup} from '../ui/select'
import React, {useState} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import {
  hasFileAccess,
  presetFields,
  recipeCode,
  recipes,
  operationCode,
  operationFromFields,
  type Operation,
} from './recipes'

export function StudioRecipe({
  initial,
  initialOperation,
  apply,
  cancel,
  disabled = false,
}: {
  initial?: string
  initialOperation?: Operation
  apply: (value: Operation | {kind: 'recipe'; code: string}) => void
  cancel: () => void
  disabled?: boolean
}) {
  const t = useT()
  const [preset] = useState(() =>
    initialOperation
      ? {
          index: recipes.findIndex((r) => r.name === initialOperation.op),
          fields: Object.fromEntries(
            Object.entries(initialOperation.params).map(([k, v]) => [
              k,
              JSON.stringify(v),
            ]),
          ),
        }
      : presetFields(initial ?? ''),
  )
  const [selected, select] = useState(preset.index)
  const [fields, setFields] = useState<Record<string, string>>(preset.fields)
  const [code, setCode] = useState(
    initialOperation
      ? operationCode(initialOperation)
      : initial ?? 'result = base\n',
  )
  let structured: Operation | undefined
  if (selected >= 0) {
    try {
      structured = operationFromFields(selected, fields)
    } catch {}
  }
  const recipe = recipes[selected]
  const choose = (index: number) => {
    select(index)
    if (index < 0) return
    const next = {...recipes[index].fields}
    setFields(next)
    setCode(operationCode(operationFromFields(index, next)))
  }
  const change = (key: string, value: string) => {
    const next = {...fields, [key]: value}
    setFields(next)
    try {
      setCode(operationCode(operationFromFields(selected, next)))
    } catch {
      setCode(recipeCode(recipe, next))
    }
  }

  return (
    <div data-studio-recipe style={{display: 'grid', gap: 8, minWidth: 0}}>
      <fieldset
        disabled={disabled}
        style={{
          display: 'grid',
          gap: 8,
          minWidth: 0,
          border: 0,
          padding: 0,
          margin: 0,
        }}
      >
        <label>
          {t('pg.modeling.recipePreset')}
          <Select
            value={selected}
            onValueChange={(nextValue) => choose(Number(nextValue))}
            className="cs-ui-input cs-model-field"
          >
            <SelectItem value={-1}>{t('pg.modeling.recipeCustom')}</SelectItem>
            {[
              'primitive',
              'profile',
              'modify',
              'deform',
              'surface',
              'selection',
            ].map((group) => (
              <SelectGroup
                key={group}
                label={t('pg.modeling.recipeGroup.' + group)}
              >
                {recipes.map(
                  (item, index) =>
                    item.group === group && (
                      <SelectItem key={item.name} value={index}>
                        {item.name}
                      </SelectItem>
                    ),
                )}
              </SelectGroup>
            ))}
          </Select>
        </label>
        {recipe && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns:
                'repeat(auto-fit, minmax(min(100%, 180px), 1fr))',
              gap: 6,
            }}
          >
            {Object.entries(fields).map(([key, value]) => (
              <label key={key} style={{minWidth: 0}}>
                {key === 'axis'
                  ? t('pg.modeling.axis')
                  : t('pg.modeling.recipeField.' + key)}
                {key === 'axis' ? (
                  <Select
                    className="cs-ui-input cs-model-field"
                    value={value.replace(/"/g, '')}
                    onValueChange={(nextValue) =>
                      change(key, JSON.stringify(nextValue))
                    }
                  >
                    {['x', 'y', 'z'].map((v) => (
                      <SelectItem key={v} value={v}>
                        {v.toUpperCase()}
                      </SelectItem>
                    ))}
                  </Select>
                ) : (
                  <Input
                    aria-label={t('pg.modeling.recipeField.' + key)}
                    value={value}
                    onChange={(e) => change(key, e.target.value)}
                    className="cs-ui-input cs-model-field"
                  />
                )}
              </label>
            ))}
          </div>
        )}
        <label>
          {t('pg.modeling.recipeScript')}
          <Textarea
            value={code}
            onChange={(e) => {
              setCode(e.target.value)
              select(-1)
            }}
            spellCheck={false}
            maxLength={8192}
            rows={6}
            className="cs-ui-input cs-model-field"
            style={{resize: 'vertical', fontFamily: 'monospace'}}
          />
        </label>
        <small>{t('pg.modeling.recipeHint')}</small>
        {selected >= 0 && !structured && (
          <div role="alert">{t('pg.modeling.rejected')}</div>
        )}
        {hasFileAccess(code) && (
          <div role="alert">{t('pg.modeling.recipeNoLoad')}</div>
        )}
      </fieldset>
      <div style={{display: 'flex', flexWrap: 'wrap', gap: 6}}>
        <Button
          type="button"
          disabled={
            disabled ||
            !code.trim() ||
            code.length > 8192 ||
            hasFileAccess(code) ||
            (selected >= 0 && !structured)
          }
          onClick={() => apply(structured ?? {kind: 'recipe', code})}
        >
          {t('pg.modeling.apply')}
        </Button>
        <Button type="button" onClick={cancel}>
          {t('pg.modeling.cancel')}
        </Button>
      </div>
    </div>
  )
}
