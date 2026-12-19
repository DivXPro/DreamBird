import React from 'react'
import {captureTargets} from './sharedKeyframe'
import {getOutlineEditing} from '@dreamerbird/workbench/projectUserEditing'
import {propertyLiteral} from '@dreamerbird/workbench/propEditors/propertyLiteral'
import styled from 'styled-components'

import type {PropTypeConfig_AllSimples} from '@dreamerbird/core/types/public'
import type {ISimplePropEditorReactProps} from '@dreamerbird/workbench/propEditors/simpleEditors/ISimplePropEditorReactProps'
import {simplePropEditorByPropType} from '@dreamerbird/workbench/propEditors/simpleEditors/simplePropEditorByPropType'
import {getCustomPropEditor} from '@dreamerbird/workbench/propEditors/customPropEditors'
import type {
  EditingOptionsTree,
  PrimitivePropEditingOptions,
} from './useSingleKeyframeInlineEditorPopover'
import last from 'lodash-es/last'
import {useTempTransactionEditingTools} from './useTempTransactionEditingTools'
import {__private} from '@dreamerbird/core'
import {usePropLabel} from '@dreamerbird/workbench/i18n'
const {valueInProp} = __private.propTypeUtils

const SingleKeyframePropEditorContainer = styled.div`
  display: flex;
  align-items: stretch;
  min-width: 200px;

  select {
    min-width: 100px;
  }
`
const SingleKeyframePropLabel = styled.div`
  font-style: normal;
  font-weight: 400;
  font-size: 11px;
  line-height: 13px;
  letter-spacing: 0.01em;
  padding: 6px 6px 6px 0;

  width: 40%;

  color: var(--theatre-ui-secondary, #919191);

  overflow: hidden;
`

const INDENT_PX = 10

/**
 * Given a propConfig, this function gives the corresponding prop editor for
 * use in the dope sheet inline prop editor on a keyframe.
 * {@link DeterminePropEditorForDetail} does the same thing for the details panel. The main difference
 * between this function and {@link DeterminePropEditorForDetail} is that this
 * one shows prop editors *without* keyframe navigation controls (that look
 * like `< ・ >`).
 *
 * @param p - propConfig object for any type of prop.
 */
export function DeterminePropEditorForKeyframeTree(
  p: EditingOptionsTree & {autoFocusInput?: boolean; indent: number},
) {
  if (p.type === 'sheetObject') {
    return (
      <>
        <SingleKeyframePropLabel
          style={{paddingLeft: `${p.indent * INDENT_PX}px`}}
        >
          {p.sheetObject.address.objectKey}
        </SingleKeyframePropLabel>
        {p.children.map((c, i) => (
          <DeterminePropEditorForKeyframeTree
            key={i}
            {...c}
            autoFocusInput={p.autoFocusInput && i === 0}
            indent={p.indent + 1}
          />
        ))}
      </>
    )
  } else if (p.type === 'propWithChildren') {
    const label = usePropLabel(p.propConfig.label) ?? last(p.pathToProp)
    return (
      <>
        <SingleKeyframePropLabel
          style={{paddingLeft: `${p.indent * INDENT_PX}px`}}
        >
          {label}
        </SingleKeyframePropLabel>
        {p.children.map((c, i) => (
          <DeterminePropEditorForKeyframeTree
            key={i}
            {...c}
            autoFocusInput={p.autoFocusInput && i === 0}
            indent={p.indent + 1}
          />
        ))}
      </>
    )
  } else {
    return (
      <PrimitivePropEditor
        {...p}
        autoFocusInput={p.autoFocusInput}
        indent={p.indent}
      />
    )
  }
}

const SingleKeyframeSimplePropEditorContainer = styled.div`
  display: flex;
  align-items: center;
  width: 60%;
`

function PrimitivePropEditor(
  p: PrimitivePropEditingOptions & {autoFocusInput?: boolean; indent: number},
) {
  const label = usePropLabel(p.propConfig.label) ?? last(p.pathToProp)
  const editingTools = useEditingToolsForKeyframeEditorPopover(p)

  if (p.propConfig.type === 'enum') {
    // notice: enums are not implemented, yet.
    return <></>
  } else {
    // 与 DeterminePropEditorForDetail 同一接法:propConfig.editor 声明且宿主
    // 已注册 → 自定义编辑器;未注册静默回落内置。obj 透传给自定义编辑器
    // (姿势编辑器靠它定位对象解析骨架族);写值走帧事务(改该帧,非播放头)
    const PropEditor = (getCustomPropEditor(p.propConfig.editor) ??
      simplePropEditorByPropType[p.propConfig.type]) as React.FC<
      ISimplePropEditorReactProps<PropTypeConfig_AllSimples>
    >
    return (
      <SingleKeyframePropEditorContainer>
        <SingleKeyframePropLabel>
          <span style={{paddingLeft: `${p.indent * INDENT_PX}px`}}>
            {label}
          </span>
        </SingleKeyframePropLabel>
        <SingleKeyframeSimplePropEditorContainer>
          <PropEditor
            editingTools={editingTools}
            propConfig={p.propConfig}
            value={valueInProp(p.keyframe.value, p.propConfig)}
            autoFocus={p.autoFocusInput}
            obj={p.sheetObject}
            readOnly={editingTools.readOnly ?? false}
          />
        </SingleKeyframeSimplePropEditorContainer>
      </SingleKeyframePropEditorContainer>
    )
  }
}

// These editing tools are distinct from the editing tools used in the
// prop editors in the details panel: These editing tools edit the value of a keyframe
// while the details editing tools edit the value of the sequence at the playhead
// (potentially creating a new keyframe).
function useEditingToolsForKeyframeEditorPopover(
  props: PrimitivePropEditingOptions,
) {
  const obj = props.sheetObject
  const local = useTempTransactionEditingTools(({stateEditors}, value) => {
    const newKeyframe = {...props.keyframe, value}
    stateEditors.coreByProject.historic.sheetsById.sequence.replaceKeyframes({
      ...obj.address,
      trackId: props.trackId,
      keyframes: [newKeyframe],
      snappingFunction: obj.sheet.getSequence().closestGridPosition,
    })
  }, obj)
  // Capture the actual frame, including its revision. A field in a popup
  // edits that frame even when the playhead is parked somewhere else.
  const capture = React.useMemo(() => {
    if (!local.readOnly || props.propConfig.type === 'enum') return
    return captureTargets(
      [
        {
          leaf: {
            sheetObject: obj,
            propConf: props.propConfig,
            pathToProp: props.pathToProp,
          },
          keyframe: props.keyframe,
        },
      ],
      true,
    )
  }, [obj, local.readOnly, props.keyframe, props.trackId])
  if (!capture) return local
  const {api, ready, base, entries} = capture
  const valid = () => ready() && api.revision() === base
  const {object, operation, property, id} = entries[0]
  const shared: typeof local = {
    ...local,
    sharedProperty: true,
    readOnly: !valid(),
    beginNumericEdit: () => valid,
    async createAsset(file) {
      const type = props.propConfig.type
      if (
        !valid() ||
        !(file instanceof File) ||
        (type !== 'file' && type !== 'image')
      )
        return null
      const uploaded = await getOutlineEditing(
        obj.address.projectId,
      )?.uploadPropertyAsset?.(file, type)
      return valid() ? uploaded ?? null : null
    },
    permanentlySetValue(value) {
      if (!valid()) return
      void api.submit(
        [
          {
            object,
            operation,
            args: ['key', property, id, propertyLiteral(value)],
          },
        ],
        base,
      )
    },
  }
  return shared
}
