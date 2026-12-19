import {useSharedUiEditing} from '../collaboration/sharedUiEditing'
import {val} from '@dreamerbird/dataverse'
import {progressRamp} from './progress'
import React from 'react'
import {Button} from '../ui/controls'
import {selectAnimationStrip} from '../animationStrips/stripSelection'
import type {ISheet, ISheetObject} from '@dreamerbird/core'
import type {PropTypeConfig_AllSimples} from '@dreamerbird/core'
import {usePrism} from '@dreamerbird/react'
import {useT} from '@dreamerbird/workbench/i18n'
import {
  getWorkbench,
  registerCustomPropEditor,
  unregisterCustomPropEditor,
  type ISimplePropEditorReactProps,
  revealAdditionalSequenceRows,
} from '../../runtime'
import {pathObjectName} from '../CameraPath'
import {PickerMenu} from '../PickerMenu'
import {useProjectReadOnly, useProjectUserEditing} from '../projectUserEditing'
import {
  createCharacterPathId,
  CHARACTER_PATH_EDITOR,
  CHARACTER_PATH_ORIENTATION_EDITOR,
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
  missing,
  disabled,
  onPick,
}: {
  sheet: ISheet
  projectId?: CharacterPathObject['address']['projectId']
  label: string
  placeholder: string
  pathKey?: string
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
  const shared = useSharedUiEditing(character, 'path_clip')
  const base = shared?.revision()
  const timeline = usePrism(
    () => parseCharacterPathTimeline(character.value.characterPathClips),
    [character],
  )
  if (timeline.kind === 'invalid')
    return <span role="alert">{t('pg.strips.unreadable')}</span>
  const reveal = () => {
    const state = parseCharacterPathTimeline(character.value.characterPathClips)
    if (state.kind === 'clips') {
      const clips = state.document.clips
      const time = character.sheet.sequence.position * 1000
      const active = clips.filter((c) => c.startMs <= time).pop() ?? clips[0]!
      selectAnimationStrip(character.address, active.id, 'path')
    }
    revealAdditionalSequenceRows(character as ISheetObject<any>)
  }
  if (timeline.kind === 'clips')
    return (
      <Button className="cs-picker-trigger" onClick={reveal}>
        {t('pg.characterPath.track')} ({timeline.document.clips.length})
      </Button>
    )
  const placeholder = t('pg.characterPath.bind')
  return (
    <CharacterPathPicker
      sheet={character.sheet}
      projectId={shared ? undefined : projectId}
      label={placeholder}
      placeholder={placeholder}
      disabled={readOnly && !shared?.ready()}
      onPick={(pathKey) => {
        if (shared && base !== undefined) {
          if (!shared.ready() || shared.revision() !== base || !pathKey) return
          const patch = {
            action: 'add',
            pathKey,
            startMs: 0,
            endMs: val(character.sheet.sequence.pointer.length) * 1000,
            orient: null,
            progressCurve: progressRamp(),
          }
          void shared
            .submit(
              [
                {
                  object: character,
                  operation: 'path_clip',
                  args: [createCharacterPathId('clip'), JSON.stringify(patch)],
                },
              ],
              base,
            )
            .then((ok) => {
              if (ok) reveal()
            })
          return
        }
        const result = setCharacterPathBinding(character, {pathKey})
        if (!result.ok) return result.message
        if (pathKey) reveal()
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
  const shared = useSharedUiEditing(object, 'path_orientation')
  const base = shared?.revision()
  if (!object) return null
  return (
    <CharacterPathOrientationPicker
      label={t('pg.characterPath.defaultOrientation')}
      value={value === true}
      projectId={shared ? undefined : projectId}
      disabled={readOnly && !shared?.ready()}
      onPick={(value) => {
        if (value === null) return
        if (shared && base !== undefined) {
          if (shared.ready() && shared.revision() === base)
            void shared.submit(
              [{object, operation: 'path_orientation', args: [value]}],
              base,
            )
          return
        }
        const address = {...object.address, pathToProp: ['characterPathOrient']}
        getWorkbench()?.transaction(({stateEditors}) => {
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
