import {val} from '@dreamerbird/dataverse'
import {
  animationStripSelectionB,
  animationObjectAddressKey,
  selectAnimationStrip,
} from '../animationStrips/stripSelection'
import {animation} from './domainAnimation'
import type {InspectorProps} from '../../panels/DetailPanel/sharedInspector'
import {useI18n} from '@dreamerbird/workbench/i18n'
import React, {useSyncExternalStore} from 'react'
import styled from 'styled-components'
import {RuntimePanel} from './RuntimePanel'
import {SharedProperties} from './SharedProperties'
import {registerSharedInspector} from '../../panels/DetailPanel/sharedInspector'
import {
  registerSharedTimelineEditor,
  type CreationKind,
} from '../../panels/SequenceEditorPanel/sharedTimelineEditor'
import type {SharedWorkbench} from './sharedUi'

const Sections = styled.div`
  &:empty {
    display: none;
  }

  --control-size: var(--cs-control-height, 26px);
  --row-gap: var(--cs-field-gap, 6px);
  font-size: var(--cs-label-size, 12px);
  & [data-shared-properties],
  & form,
  & fieldset,
  & details[open] > div {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--row-gap);
    min-width: 0;
  }
  & fieldset {
    border: 0;
    padding: 0;
    margin: 0;
  }
  & [data-shared-properties] {
    margin: var(--row-gap) 0;
  }
  & [data-property-group='path'],
  & [data-property-group='material'],
  & [data-property-group='transform'] {
    padding: 0 8px;
    box-sizing: border-box;
  }
  && div.cs-shared-options button[data-selected='true'] {
    color: var(--theatre-text-primary, #eee);
    background: rgba(83, 185, 154, 0.18);
    border-color: rgba(100, 200, 165, 0.48);
  }
  & div.cs-shared-options {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--row-gap);
  }
  & summary {
    cursor: pointer;
    line-height: var(--control-size);
  }
  & label {
    display: grid;
    grid-template-columns: minmax(0, 38fr) minmax(0, 62fr);
    align-items: center;
    gap: var(--row-gap);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  & :is(input:not([type='hidden'], [type='checkbox']), select, button) {
    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
    width: 100%;
    height: var(--control-size);
    min-height: var(--control-size);
    border: 1px solid var(--theatre-panel-border, #414243);
    border-radius: 4px;
    padding: 0 6px;
    font: inherit;
    line-height: 1.25;
    color: var(--theatre-text-primary, #eee);
    background: var(--theatre-input-bg, #303132);
    color-scheme: var(--cs-color-scheme, dark);
  }
  & button {
    height: auto;
    white-space: normal;
    padding: 4px 6px;
    cursor: pointer;
  }
  & button:hover:not(:disabled),
  && button[aria-pressed='true'] {
    background: var(--theatre-ui-input, #414345);
    border-color: var(--theatre-accent, #66c8a8);
    color: var(--theatre-accent, #66c8a8);
  }
  & button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  & input[type='number'] {
    appearance: textfield;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  & input::-webkit-inner-spin-button,
  & input::-webkit-outer-spin-button {
    appearance: none;
    margin: 0;
  }
  & input[type='file'] {
    padding: 2px;
  }
  & .cs-shared-coordinates {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    gap: var(--row-gap);
    align-items: center;
  }
  & .cs-shared-coordinates label {
    grid-template-columns: auto minmax(0, 1fr);
    gap: 4px;
  }
  & .cs-shared-point-table {
    width: 100%;
    table-layout: fixed;
    border-spacing: 2px 4px;
  }
  & .cs-shared-point-table :is(th, td) {
    font-weight: 400;
    padding: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  & .cs-shared-point-table th:first-child {
    width: 14%;
  }
  & .cs-shared-point-table th:last-child {
    width: 22%;
  }
  & .cs-shared-point-table label {
    display: block;
  }
  & .cs-shared-point-table :is(button, input) {
    padding: 0 2px;
  }
  & code {
    display: block;
    overflow-wrap: anywhere;
  }

  & [data-testid='runtime-instance'] + [data-testid='runtime-instance'] {
    margin-top: var(--cs-field-gap, 6px);
  }
`

const TimelineFields = styled(Sections)`
  box-sizing: border-box;
  width: 100%;
  padding: 10px 12px;
  font-size: 12px;
  white-space: normal;
  color: var(--theatre-text-primary);
  background: var(--theatre-panel-bg);
  & input,
  & select {
    width: 100%;
  }
`

function EditorContents({
  shared,
  object,
  section,
  nativePath,
  created,
}: Omit<InspectorProps, 'section'> & {
  section: InspectorProps['section'] | CreationKind
  created?: (strip: string) => void
  shared: SharedWorkbench
}) {
  const view = useSyncExternalStore(shared.subscribe, shared.view)
  const zh = useI18n().language.startsWith('zh')
  const target = object && shared.targetForObject(object)
  if (object && !target) return null
  const disabled =
    !view.online || view.editing || !!view.pending || !!view.lease
  if (section === 'object' || section === 'scene') {
    const uid = target?.operations.includes('transform_key')
      ? target.uid
      : undefined
    return (
      <Sections>
        <RuntimePanel
          key={uid}
          shared={shared}
          view={view}
          target={uid}
          disabled={disabled}
          zh={zh}
        />
      </Sections>
    )
  }
  if (!target) return null
  const Container = created ? TimelineFields : Sections
  return (
    <Container>
      <SharedProperties
        key={target.uid}
        section={section}
        created={created}
        shared={shared}
        view={view}
        currentValues={object?.value}
        uid={target.uid}
        disabled={disabled}
        nativePath={nativePath}
        zh={zh}
      />
    </Container>
  )
}

export function registerSharedEditors(
  projectId: string,
  shared: SharedWorkbench,
) {
  const unregisterInspector = registerSharedInspector(projectId, (props) => (
    <EditorContents {...props} shared={shared} />
  ))
  const unregisterTimeline = registerSharedTimelineEditor(projectId, {
    subscribe: shared.subscribe,
    ready: shared.ready,
    selection: () => val(animationStripSelectionB.prism),
    available(object) {
      const target = shared.targetForObject(object)
      if (!target) return []
      const result: CreationKind[] = []
      if (['path', 'camera'].some((op) => shared.acceptsTarget(target.uid, op)))
        result.push('keyframe')
      if (shared.acceptsTarget(target.uid, 'action_create'))
        result.push('action_create')
      const selection = animationStripSelectionB.get()
      if (
        selection?.kind === 'animation' &&
        selection.stripId &&
        selection.objectAddressKey ===
          animationObjectAddressKey(object.address) &&
        shared.acceptsTarget(target.uid, 'action_key')
      ) {
        const doc = animation(object.value.animationTracks)
        if (
          doc?.tracks.some((track) =>
            track.strips.some(
              (strip) => strip.id === selection.stripId && strip.actionId,
            ),
          )
        )
          result.push('action_key')
      }
      return result
    },
    Editor: ({object, kind, close}) => (
      <EditorContents
        object={object}
        section={kind}
        shared={shared}
        nativePath={false}
        created={(strip) => {
          close()
          if (strip) selectAnimationStrip(object.address, strip)
        }}
      />
    ),
  })
  return () => {
    unregisterTimeline()
    unregisterInspector()
  }
}
