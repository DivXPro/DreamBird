import React, {useState} from 'react'
import {useT} from '@dreamerbird/studio/i18n'
import {DetailPanelButton as Button} from '../../runtime'
import {hasFileAccess, presetFields, recipeCode, recipes} from './recipes'

export function StudioRecipe({
  initial,
  apply,
  cancel,
  disabled = false,
}: {
  initial?: string
  apply: (code: string) => void
  cancel: () => void
  disabled?: boolean
}) {
  const t = useT()
  const [preset] = useState(() => presetFields(initial ?? ''))
  const [selected, select] = useState(preset.index)
  const [fields, setFields] = useState<Record<string, string>>(preset.fields)
  const [code, setCode] = useState(initial ?? 'result = base\n')
  const recipe = recipes[selected]
  const choose = (index: number) => {
    select(index)
    if (index < 0) return
    const next = {...recipes[index].fields}
    setFields(next)
    setCode(recipeCode(recipes[index], next))
  }
  const change = (key: string, value: string) => {
    const next = {...fields, [key]: value}
    setFields(next)
    setCode(recipeCode(recipe, next))
  }
  const style: React.CSSProperties = {
    display: 'block',
    width: '100%',
    boxSizing: 'border-box',
    background: 'var(--theatre-ui-hover,#343637)',
    color: 'inherit',
    padding: 4,
    borderRadius: 4,
    border: '1px solid #8884',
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
          <select
            value={selected}
            onChange={(e) => choose(Number(e.target.value))}
            style={style}
          >
            <option value={-1}>{t('pg.modeling.recipeCustom')}</option>
            {[
              'primitive',
              'profile',
              'modify',
              'deform',
              'surface',
              'selection',
            ].map((group) => (
              <optgroup
                key={group}
                label={t('pg.modeling.recipeGroup.' + group)}
              >
                {recipes.map(
                  (item, index) =>
                    item.group === group && (
                      <option key={item.name} value={index}>
                        {item.name}
                      </option>
                    ),
                )}
              </optgroup>
            ))}
          </select>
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
                {t('pg.modeling.recipeField.' + key)}
                <input
                  aria-label={t('pg.modeling.recipeField.' + key)}
                  value={value}
                  onChange={(e) => change(key, e.target.value)}
                  style={style}
                />
              </label>
            ))}
          </div>
        )}
        <label>
          {t('pg.modeling.recipeScript')}
          <textarea
            value={code}
            onChange={(e) => {
              setCode(e.target.value)
              select(-1)
            }}
            spellCheck={false}
            maxLength={8192}
            rows={6}
            style={{...style, resize: 'vertical', fontFamily: 'monospace'}}
          />
        </label>
        <small>{t('pg.modeling.recipeHint')}</small>
        {hasFileAccess(code) && (
          <div role="alert">{t('pg.modeling.recipeNoLoad')}</div>
        )}
      </fieldset>
      <div style={{display: 'flex', flexWrap: 'wrap', gap: 6}}>
        <Button
          type="button"
          disabled={disabled || !code.trim() || hasFileAccess(code)}
          onClick={() => apply(code)}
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
