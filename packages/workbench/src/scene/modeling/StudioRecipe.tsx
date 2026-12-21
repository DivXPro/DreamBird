import React, {useEffect, useId, useRef, useState} from 'react'
import {Tabs} from '@base-ui/react/tabs'
import {Check, Code, Warning, X} from '@phosphor-icons/react'
import {ModelDialog} from '../ui/dialog'
import {Button, Input} from '../ui/controls'
import {PropertyPanelField} from '../../uiComponents/propertyPanel'
import {Select, SelectItem, SelectGroup} from '../ui/select'
import {RecipeScriptEditor} from './RecipeScriptEditor'
import {useT} from '@dreamerbird/workbench/i18n'
import {
  hasFileAccess,
  presetFields,
  recipeCode,
  recipes,
  operationCode,
  operationFromFields,
  validRecipeCode,
  type Operation,
} from './recipes'

export type RecipeValue = Operation | {kind: 'recipe'; code: string}

type RecipeDraft = {
  selected: number
  templateIndex: number
  fields: Record<string, string>
  code: string
}

const recipeGroups = [
  'primitive',
  'profile',
  'modify',
  'deform',
  'surface',
  'selection',
] as const

function draftFromInitial(
  initial?: string,
  initialOperation?: Operation,
): RecipeDraft {
  if (initialOperation) {
    const index = recipes.findIndex(
      (recipe) => recipe.name === initialOperation.op,
    )
    return {
      selected: index,
      templateIndex: index,
      fields: Object.fromEntries(
        Object.entries(initialOperation.params).map(([key, value]) => [
          key,
          JSON.stringify(value),
        ]),
      ),
      code: operationCode(initialOperation),
    }
  }
  if (initial) {
    const matched = presetFields(initial)
    return {
      selected: matched.index,
      templateIndex: matched.index,
      fields: matched.fields,
      code: initial,
    }
  }
  return {selected: -1, templateIndex: -1, fields: {}, code: 'result = base\n'}
}

function fieldUnit(recipeName: string | undefined, key: string) {
  if (key === 'angle') return '°'
  if (key === 'amount') {
    if (recipeName === 'bend' || recipeName === 'twist') return '°'
    if (recipeName === 'taper') return undefined
    return 'm'
  }
  if (
    [
      'radius',
      'height',
      'top',
      'tube',
      'outer',
      'inner',
      'module',
      'pitch',
      'bore',
      'depth',
      'offset',
      'thickness',
      'size',
      'width',
      'spacing',
    ].includes(key)
  )
    return 'm'
  return undefined
}

export function StudioRecipe({
  initial,
  initialOperation,
  apply,
  cancel,
  disabled = false,
  variant = 'operator',
  failureDetail,
}: {
  initial?: string
  initialOperation?: Operation
  apply: (value: RecipeValue) => boolean | Promise<boolean>
  cancel: () => void
  disabled?: boolean
  variant?: 'item' | 'operator'
  failureDetail?: string
}) {
  const t = useT()
  const baseId = useId()
  const dialogTitleId = useId()
  const mounted = useRef(true)
  const [initialDraft] = useState(() =>
    draftFromInitial(initial, initialOperation),
  )
  const [selected, select] = useState(initialDraft.selected)
  const [templateIndex, setTemplateIndex] = useState(initialDraft.templateIndex)
  const [fields, setFields] = useState<Record<string, string>>(
    initialDraft.fields,
  )
  const [code, setCode] = useState(initialDraft.code)
  const [tab, setTab] = useState<'parameters' | 'script'>('script')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerSnapshot, setDrawerSnapshot] = useState<RecipeDraft>()
  const [pending, setPending] = useState(false)
  const [applyFailed, setApplyFailed] = useState(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  let structured: Operation | undefined
  if (selected >= 0) {
    try {
      structured = operationFromFields(selected, fields)
    } catch {}
  }
  const recipe = recipes[selected]
  const template = recipes[templateIndex]
  const parameterIssue = selected >= 0 && !structured
  const codeIssue = hasFileAccess(code)
    ? t('pg.modeling.recipeNoLoad')
    : validRecipeCode(code)
      ? undefined
      : t('pg.modeling.recipeInvalidCode')
  const issue = parameterIssue
    ? t('pg.modeling.rejected')
    : selected >= 0
      ? undefined
      : codeIssue
  const value: RecipeValue | undefined = parameterIssue
    ? undefined
    : structured ?? (validRecipeCode(code) ? {kind: 'recipe', code} : undefined)
  const dirty =
    selected !== initialDraft.selected ||
    templateIndex !== initialDraft.templateIndex ||
    code !== initialDraft.code ||
    JSON.stringify(fields) !== JSON.stringify(initialDraft.fields)

  const update = (patch?: Partial<RecipeDraft>) => {
    setApplyFailed(false)
    if (!patch) return
    if (patch.selected !== undefined) select(patch.selected)
    if (patch.fields !== undefined) setFields(patch.fields)
    if (patch.code !== undefined) setCode(patch.code)
    if (patch.templateIndex !== undefined) setTemplateIndex(patch.templateIndex)
  }
  const choose = (index: number) => {
    if (index < 0) {
      update({selected: -1})
      setTab('script')
      return
    }
    const item = recipes[index]
    if (!item) return
    const next = {...item.fields}
    update({
      selected: index,
      templateIndex: index,
      fields: next,
      code: recipeCode(item, next),
    })
  }
  const change = (key: string, next: string) => {
    const values = {...fields, [key]: next}
    setApplyFailed(false)
    setFields(values)
    if (selected >= 0 && recipe) setCode(recipeCode(recipe, values))
  }
  const restoreTemplate = () => {
    if (!template) return
    const defaults = {...template.fields}
    update({
      selected: templateIndex,
      fields: defaults,
      code: recipeCode(template, defaults),
    })
  }
  const restoreDefaults = () => {
    if (recipe) {
      const defaults = {...recipe.fields}
      update({fields: defaults, code: recipeCode(recipe, defaults)})
      return
    }
    if (template) {
      restoreTemplate()
      return
    }
    update({selected: -1, code: 'result = base\n'})
  }
  const currentDraft = (): RecipeDraft => ({
    selected,
    templateIndex,
    fields: {...fields},
    code,
  })
  const openDrawer = () => {
    setDrawerSnapshot(currentDraft())
    setTab('script')
    setApplyFailed(false)
    setDrawerOpen(true)
  }
  const discardDrawer = () => {
    if (pending) return
    if (drawerSnapshot) {
      select(drawerSnapshot.selected)
      setTemplateIndex(drawerSnapshot.templateIndex)
      setFields(drawerSnapshot.fields)
      setCode(drawerSnapshot.code)
    }
    setDrawerSnapshot(undefined)
    setDrawerOpen(false)
    setApplyFailed(false)
  }
  const submit = async () => {
    if (!value || disabled || pending) return
    setPending(true)
    setApplyFailed(false)
    try {
      const ok = await apply(value)
      if (!mounted.current) return
      if (ok) {
        setDrawerOpen(false)
        setDrawerSnapshot(undefined)
      } else setApplyFailed(true)
    } catch {
      if (mounted.current) setApplyFailed(true)
    } finally {
      if (mounted.current) setPending(false)
    }
  }

  const presetOptions = (includeCustom: boolean) => [
    ...(includeCustom
      ? [
          <SelectItem key="custom" value={-1}>
            {t('pg.modeling.recipeCustom')}
          </SelectItem>,
        ]
      : []),
    ...recipeGroups.map((group) => (
      <SelectGroup key={group} label={t('pg.modeling.recipeGroup.' + group)}>
        {recipes.map(
          (item, index) =>
            item.group === group && (
              <SelectItem key={item.name} value={index}>
                {item.name}
              </SelectItem>
            ),
        )}
      </SelectGroup>
    )),
  ]
  const parameterFields = (
    prefix: string,
    location: 'inline' | 'dialog' | 'operator',
  ) => (
    <div className="cs-recipe-fields">
      <PropertyPanelField
        className="cs-recipe-field"
        label={t('pg.modeling.recipePreset')}
        htmlFor={`${prefix}-preset`}
      >
        <Select
          id={`${prefix}-preset`}
          value={selected}
          disabled={disabled || pending}
          onValueChange={(nextValue) => {
            const next = Number(nextValue)
            if (next < 0) {
              choose(next)
              if (location === 'dialog') setTab('script')
              else openDrawer()
              return
            }
            choose(next)
          }}
          className="cs-ui-input cs-model-field cs-recipe-input"
        >
          {presetOptions(true)}
        </Select>
      </PropertyPanelField>
      {recipe &&
        Object.entries(fields).map(([key, current]) => {
          const fieldLabel =
            key === 'axis'
              ? t('pg.modeling.axis')
              : t('pg.modeling.recipeField.' + key)
          const id = `${prefix}-${key}`
          return (
            <PropertyPanelField
              key={key}
              className="cs-recipe-field"
              label={fieldLabel}
              htmlFor={id}
              unit={fieldUnit(recipe?.name, key)}
            >
              {key === 'axis' ? (
                <Select
                  id={id}
                  className="cs-ui-input cs-model-field cs-recipe-input"
                  value={current.replace(/"/g, '')}
                  disabled={disabled || pending}
                  onValueChange={(nextValue) =>
                    change(key, JSON.stringify(nextValue))
                  }
                >
                  {['x', 'y', 'z'].map((axis) => (
                    <SelectItem key={axis} value={axis}>
                      {axis.toUpperCase()}
                    </SelectItem>
                  ))}
                </Select>
              ) : (
                <Input
                  id={id}
                  name={key}
                  disabled={disabled || pending}
                  value={current}
                  onChange={(event) => change(key, event.currentTarget.value)}
                  className="cs-ui-input cs-model-field cs-recipe-input"
                />
              )}
            </PropertyPanelField>
          )
        })}
    </div>
  )
  const diagnostics = (
    <div
      className="cs-recipe-diagnostics"
      data-state={issue ? 'invalid' : 'valid'}
      role={issue ? 'alert' : 'status'}
    >
      {issue ? (
        <Warning size={14} weight="fill" aria-hidden />
      ) : (
        <Check size={14} weight="bold" aria-hidden />
      )}
      <span>
        {t(
          issue
            ? 'pg.modeling.recipeValidationFailed'
            : 'pg.modeling.recipeValidationPassed',
        )}
      </span>
      {issue && <span className="cs-recipe-diagnostic-detail">{issue}</span>}
    </div>
  )
  const failure = (announce: boolean) =>
    applyFailed ? (
      <div className="cs-recipe-error" role={announce ? 'alert' : undefined}>
        {failureDetail || t('pg.modeling.rejected')}
      </div>
    ) : null
  const drawer = drawerOpen && (
    <ModelDialog
      className="cs-recipe-dialog"
      aria-labelledby={dialogTitleId}
      onDismiss={discardDrawer}
    >
      <div className="cs-recipe-sheet">
        <header className="cs-recipe-sheet-header">
          <div>
            <h2 id={dialogTitleId}>{t('pg.modeling.recipeEditorTitle')}</h2>
            <p>
              {t('pg.modeling.recipePreset')} ·{' '}
              {recipe?.name ?? t('pg.modeling.recipeCustom')}
            </p>
          </div>
          <Button
            className="cs-recipe-close"
            aria-label={t('pg.modeling.close')}
            disabled={pending}
            onClick={discardDrawer}
          >
            <X size={16} aria-hidden />
          </Button>
        </header>
        <Tabs.Root
          value={tab}
          onValueChange={(next) =>
            setTab(next === 'parameters' ? 'parameters' : 'script')
          }
          className="cs-recipe-tabs"
        >
          <Tabs.List
            className="cs-recipe-tab-list"
            aria-label={t('pg.modeling.recipeEditorMode')}
          >
            <Tabs.Tab className="cs-recipe-tab" value="parameters">
              {t('pg.modeling.recipeParametersTab')}
            </Tabs.Tab>
            <Tabs.Tab className="cs-recipe-tab" value="script">
              {t('pg.modeling.recipeScriptTab')}
            </Tabs.Tab>
          </Tabs.List>
          <div className="cs-recipe-sheet-content">
            <Tabs.Panel value="parameters" className="cs-recipe-tab-panel">
              {parameterFields(`${baseId}-dialog`, 'dialog')}
              <p className="cs-recipe-note">
                {t('pg.modeling.recipePresetHint')}
              </p>
            </Tabs.Panel>
            <Tabs.Panel value="script" className="cs-recipe-tab-panel">
              <div className="cs-recipe-template-row">
                <label htmlFor={`${baseId}-template`}>
                  {t('pg.modeling.recipeTemplate')}
                </label>
                <Select
                  id={`${baseId}-template`}
                  value={selected}
                  disabled={disabled || pending}
                  onValueChange={(nextValue) => choose(Number(nextValue))}
                  className="cs-ui-input cs-model-field cs-recipe-input"
                >
                  {presetOptions(true)}
                </Select>
                <span>{t('pg.modeling.recipeTemplateHint')}</span>
                <Button
                  type="button"
                  disabled={disabled || pending || !template}
                  onClick={restoreTemplate}
                >
                  {t('pg.modeling.recipeRestoreTemplate')}
                </Button>
              </div>
              <RecipeScriptEditor
                value={code}
                label={t('pg.modeling.recipeScript')}
                meta={t('pg.modeling.recipeScriptBudget')}
                disabled={disabled || pending}
                onChange={(next) => {
                  setApplyFailed(false)
                  select(-1)
                  setCode(next)
                }}
              />
              {diagnostics}
            </Tabs.Panel>
          </div>
        </Tabs.Root>
        {failure(true)}
        <footer className="cs-recipe-sheet-footer">
          <p>{t('pg.modeling.recipeKernelHint')}</p>
          <Button type="button" disabled={pending} onClick={discardDrawer}>
            {t('pg.modeling.cancel')}
          </Button>
          <Button
            className="cs-recipe-primary"
            disabled={!value || disabled || pending}
            onClick={() => void submit()}
          >
            {t('pg.modeling.apply')}
          </Button>
        </footer>
      </div>
    </ModelDialog>
  )

  if (variant === 'item') {
    return (
      <>
        <div className="cs-recipe-editor cs-recipe-inline" data-studio-recipe>
          {parameterFields(`${baseId}-inline`, 'inline')}
          <p className="cs-recipe-note">{t('pg.modeling.recipeManagedHint')}</p>
          {issue && selected >= 0 && (
            <div className="cs-recipe-error" role="alert">
              {issue}
            </div>
          )}
          {failure(false)}
          <div className="cs-recipe-actions">
            <Button
              className="cs-recipe-advanced-button"
              disabled={pending}
              onClick={openDrawer}
            >
              <Code size={14} aria-hidden />
              {t('pg.modeling.recipeEditor')}
            </Button>
            {dirty && (
              <Button
                className="cs-recipe-primary"
                disabled={!value || disabled || pending}
                onClick={() => void submit()}
              >
                {t('pg.modeling.apply')}
              </Button>
            )}
            <button
              type="button"
              className="cs-recipe-link"
              disabled={disabled || pending || !dirty}
              onClick={restoreDefaults}
            >
              {t('pg.modeling.recipeRestoreDefaults')}
            </button>
          </div>
        </div>
        {drawer}
      </>
    )
  }

  return (
    <>
      <div className="cs-recipe-editor" data-studio-recipe>
        {parameterFields(`${baseId}-operator`, 'operator')}
        {!recipe && (
          <p className="cs-recipe-note">{t('pg.modeling.recipeManagedHint')}</p>
        )}
        {issue && (
          <div className="cs-recipe-error" role="alert">
            {issue}
          </div>
        )}
        <div className="cs-recipe-actions">
          <Button disabled={pending} onClick={openDrawer}>
            <Code size={14} aria-hidden />
            {t('pg.modeling.recipeEditor')}
          </Button>
          <Button
            className="cs-recipe-primary"
            disabled={!value || disabled || pending}
            onClick={() => void submit()}
          >
            {t('pg.modeling.apply')}
          </Button>
          <Button disabled={pending} onClick={cancel}>
            {t('pg.modeling.cancel')}
          </Button>
        </div>
      </div>
      {drawer}
    </>
  )
}
