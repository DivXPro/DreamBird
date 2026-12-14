import React from 'react'
import type {ISheet, ISheetObject} from '@dreamerbird/core'
import type {PropTypeConfig_AllSimples} from '@dreamerbird/core'
import {usePrism} from '@dreamerbird/react'
import {useT} from '@dreamerbird/studio/i18n'
import {
  getStudio,
  registerCustomPropEditor,
  unregisterCustomPropEditor,
  type ISimplePropEditorReactProps,
  revealAdditionalSequenceRows,
} from '@dreamerbird/studio/runtime'
import {pathObjectName} from '../CameraPath'
import {PickerMenu} from '../PickerMenu'
import {useProjectReadOnly, useProjectUserEditing} from '../projectUserEditing'
import {
  CHARACTER_PATH_EDITOR,
  CHARACTER_PATH_ORIENTATION_EDITOR,
  evaluateCharacterPath,
  readCharacterPathChoices,
  readScenePaths,
  setCharacterPathBinding,
} from './index'
import {parseCharacterPathTimeline} from './timeline'
import type {characterPathPropConfig} from './index'

type CharacterPathObject = ISheetObject<typeof characterPathPropConfig>
type EditorProps = ISimplePropEditorReactProps<PropTypeConfig_AllSimples>

export function CharacterPathPicker({
  sheet,
  projectId,
  label,
  placeholder,
  pathKey,
  allowUnbind,
  missing,
  disabled,
  onPick,
}: {
  sheet: ISheet
  projectId?: CharacterPathObject['address']['projectId']
  label: string
  placeholder: string
  pathKey?: string
  allowUnbind?: boolean
  missing?: boolean
  disabled?: boolean
  onPick: (key: string) => string | void
}) {
  const t = useT()
  const {paths, usable} = usePrism(
    () => ({
      paths: readScenePaths(sheet),
      usable: new Set(
        readCharacterPathChoices(sheet).map((entry) => entry.pathKey),
      ),
    }),
    [sheet],
  )
  const options = paths.map(({pathKey: key}) => ({
    key,
    label: pathObjectName(key),
    disabled: !usable.has(key),
    hint: usable.has(key) ? undefined : t('pg.characterPath.clipMissing'),
  }))
  if (pathKey && !paths.some((entry) => entry.pathKey === pathKey)) {
    options.unshift({
      key: pathKey,
      label: pathObjectName(pathKey),
      disabled: true,
      hint: t('pg.characterPath.clipMissing'),
    })
  }
  return (
    <PickerMenu
      label={label}
      value={pathKey ? pathObjectName(pathKey) : placeholder}
      current={missing && usable.has(pathKey ?? '') ? undefined : pathKey}
      options={options}
      action={
        allowUnbind ? {key: '', label: t('pg.characterPath.unbind')} : undefined
      }
      message={
        missing
          ? t('pg.characterPath.missing')
          : usable.size === 0
            ? t('pg.characterPath.empty')
            : undefined
      }
      disabled={disabled}
      projectId={projectId}
      onPick={onPick}
    />
  )
}

function CharacterPathRow({character}: {character: CharacterPathObject}) {
  const t = useT()
  const projectId = character.address?.projectId
  const editing = useProjectUserEditing(projectId)
  const readOnly = useProjectReadOnly(editing)
  const {evaluation, hasClips} = usePrism(
    () => ({
      evaluation: evaluateCharacterPath(character.sheet, character.value),
      hasClips:
        parseCharacterPathTimeline(character.value.characterPathClips).kind ===
        'clips',
    }),
    [character],
  )
  if (hasClips) {
    return (
      <button
        type="button"
        className="cs-picker-trigger"
        onClick={() =>
          revealAdditionalSequenceRows(character as ISheetObject<any>)
        }
      >
        {t('pg.characterPath.track')}
      </button>
    )
  }
  const bound = evaluation.status !== 'unbound'
  const missing = evaluation.status === 'missing'
  const placeholder = t(
    missing ? 'pg.characterPath.repair' : 'pg.characterPath.bind',
  )
  return (
    <CharacterPathPicker
      sheet={character.sheet}
      projectId={projectId}
      label={bound ? t('pg.characterPath.settings') : placeholder}
      placeholder={placeholder}
      pathKey={bound ? evaluation.pathKey : undefined}
      allowUnbind={bound}
      missing={missing}
      disabled={readOnly}
      onPick={(pathKey) => {
        if (evaluation.status === 'active' && pathKey === evaluation.pathKey)
          return
        const result = setCharacterPathBinding(character, {pathKey})
        if (!result.ok) return result.message
        if (pathKey) {
          revealAdditionalSequenceRows(character as ISheetObject<any>)
        }
      }}
    />
  )
}

export function CharacterPathOrientationPicker({
  label,
  value,
  allowInheritance,
  projectId,
  disabled,
  onPick,
}: {
  label: string
  value: boolean | null
  allowInheritance?: boolean
  projectId?: CharacterPathObject['address']['projectId']
  disabled?: boolean
  onPick: (value: boolean | null) => void
}) {
  const t = useT()
  const options = [
    {key: 'follow', label: t('pg.characterPath.orient')},
    {key: 'model', label: t('pg.characterPath.useModelRotation')},
  ]
  if (allowInheritance) {
    options.unshift({
      key: 'inherit',
      label: t('pg.characterPath.inheritOrientation'),
    })
  }
  const current = value === null ? 'inherit' : value ? 'follow' : 'model'
  return (
    <PickerMenu
      label={label}
      value={options.find((option) => option.key === current)?.label ?? label}
      current={current}
      options={options}
      projectId={projectId}
      disabled={disabled}
      onPick={(key) => {
        if (key !== current) onPick(key === 'inherit' ? null : key === 'follow')
      }}
    />
  )
}

function CharacterPathOrientationEditor({obj, value}: EditorProps) {
  const t = useT()
  const object = obj?.publicApi
  const projectId = object?.address.projectId
  const readOnly = useProjectReadOnly(useProjectUserEditing(projectId))
  if (!object) return null
  return (
    <CharacterPathOrientationPicker
      label={t('pg.characterPath.defaultOrientation')}
      value={value === true}
      projectId={projectId}
      disabled={readOnly}
      onPick={(value) => {
        if (value === null) return
        const address = {...object.address, pathToProp: ['characterPathOrient']}
        getStudio()?.transaction(({stateEditors}) => {
          const editors = stateEditors.coreByProject.historic.sheetsById
          editors.sequence.setPrimitivePropAsStatic({...address, value})
          editors.staticOverrides.byObject.setValueOfPrimitiveProp({
            ...address,
            value,
          })
        })
      }}
    />
  )
}

export function CharacterPathEditor(props: EditorProps) {
  if (!props.obj || !('type' in props.editingTools)) return <></>
  return (
    <CharacterPathRow
      key={props.obj.address.objectKey}
      character={props.obj.publicApi as unknown as CharacterPathObject}
    />
  )
}

let mountedScenes = 0

export function registerCharacterPathEditor(): () => void {
  if (mountedScenes++ === 0) {
    registerCustomPropEditor(CHARACTER_PATH_EDITOR, CharacterPathEditor)
    registerCustomPropEditor(
      CHARACTER_PATH_ORIENTATION_EDITOR,
      CharacterPathOrientationEditor,
    )
  }
  return () => {
    if (--mountedScenes === 0) {
      unregisterCustomPropEditor(CHARACTER_PATH_EDITOR)
      unregisterCustomPropEditor(CHARACTER_PATH_ORIENTATION_EDITOR)
    }
  }
}
